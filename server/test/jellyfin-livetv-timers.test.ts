/** Jellyfin apps: Live TV timers (one-off recordings): defaults, scheduling, padding, conflicts, permissions. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { scheduleRecording } = await import('../src/services/dvr.ts');
const { getSettings, updateSettings } = await import('../src/services/settings.ts');
const { toGuid, vibeIdOf } = await import('../src/services/jellyfin/ids.ts');
const { at, liveFixture } = await import('./fixtures/jellyfin/live.ts');

const app = await buildApp();
after(async () => {
  updateSettings({ liveTvSourceMode: 'failover' } as any);
  await app.close();
});
const fx = await liveFixture(app, 'jlt', { separate: true });
const fx1 = await liveFixture(app, 'jlt1', { maxConnections: 1, separate: true });
const pg = (k: keyof typeof fx.prog) => toGuid('program', fx.prog[k]);
const cg = (k: keyof typeof fx.ch) => toGuid('channel', fx.ch[k]);

test('Defaults → POST → list → programme shows it → cancel', async () => {
  const d = (await fx.get(`/LiveTv/Timers/Defaults?programId=${pg('sportsLater')}`)).json();
  for (const k of ['Id', 'Type', 'ServerId', 'ChannelId', 'ChannelName', 'ProgramId', 'Name', 'Overview', 'StartDate', 'EndDate', 'ServiceName', 'Priority', 'PrePaddingSeconds', 'PostPaddingSeconds', 'IsPrePaddingRequired', 'IsPostPaddingRequired', 'KeepUntil', 'RecordAnyTime', 'SkipEpisodesInLibrary', 'RecordAnyChannel', 'KeepUpTo', 'RecordNewOnly', 'Days', 'DayPattern']) assert.ok(k in d, k); // SeriesTimerInfoDto
  assert.equal(d.PrePaddingSeconds, getSettings().dvr.paddingBeforeMin * 60);
  assert.equal((await fx.post('/LiveTv/Timers', d)).statusCode, 204);
  const list = (await fx.get('/LiveTv/Timers')).json();
  for (const k of ['Items', 'TotalRecordCount', 'StartIndex']) assert.ok(k in list, k); // TimerInfoDtoQueryResult
  const t = list.Items.find((x: any) => x.ProgramId === pg('sportsLater'));
  for (const k of ['Id', 'Type', 'ChannelId', 'ProgramId', 'Name', 'StartDate', 'EndDate', 'Status', 'PrePaddingSeconds', 'PostPaddingSeconds', 'SeriesTimerId', 'ProgramInfo', 'KeepUntil', 'Priority']) assert.ok(k in t, k); // TimerInfoDto
  assert.match(t.Id, /^[0-9a-f]{32}$/);
  assert.equal(t.Status, 'New');
  assert.equal(t.StartDate, db.get<{ start: string }>('SELECT start FROM programs WHERE id = ?', fx.prog.sportsLater)!.start);
  assert.equal((await fx.get(`/LiveTv/Programs/${pg('sportsLater')}`)).json().TimerId, t.Id);
  assert.equal((await fx.del(`/LiveTv/Timers/${t.Id}`)).statusCode, 204);
  assert.ok(!(await fx.get('/LiveTv/Timers')).json().Items.some((x: any) => x.Id === t.Id));
  assert.equal(db.get<{ status: string }>('SELECT status FROM recordings WHERE id = ?', vibeIdOf(t.Id, 'timer'))!.status, 'cancelled');
});
test('padding: seconds round up to minutes on create; editing padding moves start and end', async () => {
  const d = (await fx.get(`/LiveTv/Timers/Defaults?programId=${pg('kidsLater')}`)).json();
  await fx.post('/LiveTv/Timers', { ...d, PrePaddingSeconds: 90, PostPaddingSeconds: 0 });
  const t = (await fx.get('/LiveTv/Timers')).json().Items.find((x: any) => x.ProgramId === pg('kidsLater'));
  assert.equal(t.PrePaddingSeconds, 120);
  assert.equal(t.PostPaddingSeconds, 0);
  assert.equal((await fx.post(`/LiveTv/Timers/${t.Id}`, { ...t, PostPaddingSeconds: 600, Priority: 10 })).statusCode, 204);
  const row = db.get<{ end: string; priority: number }>('SELECT end, priority FROM recordings WHERE id = ?', vibeIdOf(t.Id, 'timer'))!;
  assert.equal(Date.parse(row.end), Date.parse(t.EndDate) + 600_000);
  assert.equal(row.priority, 10);
});
test('a conflict shows as ConflictedNotOk', async () => {
  // fx1 (one-tuner source): two recordings at the same time on its two channels.
  await fx1.post('/LiveTv/Timers', (await fx1.get(`/LiveTv/Timers/Defaults?programId=${toGuid('program', fx1.prog.sportsLater)}`)).json());
  db.insert('programs', { id: 'jlt-clash', source_id: fx1.src, epg_channel_id: 'jlt1.two.tv', title: 'Clash', start: at(3), end: at(4) });
  await fx1.post('/LiveTv/Timers', (await fx1.get(`/LiveTv/Timers/Defaults?programId=${toGuid('program', 'jlt-clash')}`)).json());
  // Only fx1's channels: the main fixture's timers are visible too (others' recordings on channels one may watch).
  const mine = [toGuid('channel', fx1.ch.one), toGuid('channel', fx1.ch.two)];
  const items = (await fx1.get('/LiveTv/Timers')).json().Items.filter((t: any) => mine.includes(t.ChannelId));
  assert.deepEqual(items.map((t: any) => t.Status).sort(), ['ConflictedNotOk', 'New']);
});
test('without DVR: empty list, writes refused (Review Focus 3)', async () => {
  assert.deepEqual((await fx.get('/LiveTv/Timers', fx.tok.liveOnly)).json().Items, []);
  const d = (await fx.get(`/LiveTv/Timers/Defaults?programId=${pg('seriesLater')}`, fx.tok.liveOnly)).json();
  assert.equal((await fx.post('/LiveTv/Timers', d, fx.tok.liveOnly)).statusCode, 403);
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) n FROM recordings WHERE program_id = ?', fx.prog.seriesLater)!.n, 0);
});
test('another person’s timer: visible read-only, never cancelled (Review Focus 5)', async () => {
  const rec = scheduleRecording(fx.user.viewer, { channelId: fx.ch.one, programId: fx.prog.seriesLater });
  const g = toGuid('timer', rec.id);
  assert.equal((await fx.del(`/LiveTv/Timers/${g}`, fx.tok.viewer2)).statusCode, 403);
  assert.equal((await fx.post(`/LiveTv/Timers/${g}`, { Priority: 1 }, fx.tok.viewer2)).statusCode, 403);
  assert.equal(db.get<{ status: string }>('SELECT status FROM recordings WHERE id = ?', rec.id)!.status, 'scheduled');
  assert.equal((await fx.get(`/LiveTv/Timers/${toGuid('timer', 'nope')}`)).statusCode, 404);
});
test('stale or ended programmes (Review Focus 2)', async () => {
  const stale = toGuid('program', 'gone-programme');
  assert.equal((await fx.get(`/LiveTv/Timers/Defaults?programId=${stale}`)).statusCode, 404);
  const before = db.get<{ n: number }>('SELECT COUNT(*) n FROM recordings')!.n;
  assert.equal((await fx.post('/LiveTv/Timers', { ChannelId: cg('one'), ProgramId: stale })).statusCode, 404);
  assert.equal((await fx.post('/LiveTv/Timers', { ChannelId: cg('one'), ProgramId: pg('ended') })).statusCode, 400);
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) n FROM recordings')!.n, before);
  assert.equal((await fx.get('/LiveTv/Timers/Defaults')).statusCode, 404);
  assert.equal((await fx.get(`/LiveTv/Timers/Defaults?programId=${cg('one')}`)).statusCode, 404);
  assert.equal((await fx.del(`/LiveTv/Timers/${cg('one')}`)).statusCode, 404);
});
test('posting the whole DTO back unchanged is a no-op, even while recording', async () => {
  // Inserted directly: scheduleRecording on an airing programme would start a real recorder.
  const p = db.get<any>('SELECT * FROM programs WHERE id = ?', fx.prog.twoNow);
  const rec = { id: 'jlt-inprog' };
  db.insert('recordings', { id: rec.id, channel_id: fx.ch.two, channel_name: 'Two', program_id: p.id, title: p.title, start: p.start, end: p.end, status: 'recording', created_by: fx.user.viewer.id, created_at: new Date().toISOString() });
  try {
    const t = (await fx.get(`/LiveTv/Timers/${toGuid('timer', rec.id)}`)).json();
    assert.equal((await fx.post(`/LiveTv/Timers/${t.Id}`, t)).statusCode, 204);
    assert.equal((await fx.post(`/LiveTv/Timers/${t.Id}`, { ...t, PrePaddingSeconds: 'x', PostPaddingSeconds: null })).statusCode, 204);
    const bad = await fx.post(`/LiveTv/Timers/${t.Id}`, { ...t, PostPaddingSeconds: t.PostPaddingSeconds + 600, Priority: 3 });
    assert.equal(bad.statusCode, 400);
    assert.notEqual(db.get<{ priority: number }>('SELECT priority FROM recordings WHERE id = ?', rec.id)!.priority, 3, 'nothing half-updated');
  } finally { db.run("UPDATE recordings SET status = 'cancelled' WHERE id = ?", rec.id); }
});
test('malformed timer input never gives a 500', async () => {
  for (const body of [{ StartIndex: -5, Limit: -1, MinStartDate: 'x', ChannelIds: [5, null] }, { ChannelId: 5, ProgramId: null, PrePaddingSeconds: 'x' }]) {
    assert.ok((await fx.post('/LiveTv/Timers', body)).statusCode < 500);
  }
  assert.ok((await fx.get('/LiveTv/Timers?channelId=x&isActive=maybe&StartIndex=-5&Limit=-1')).statusCode < 500);
});
