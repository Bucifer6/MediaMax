/** Jellyfin apps: Live TV programmes and the guide (filters in every form the apps send, hidden channels, stale GUIDs). */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { createRule, deleteRule, scheduleRecording } = await import('../src/services/dvr.ts');
const { fromGuid, pruneJellyfinIds, toGuid } = await import('../src/services/jellyfin/ids.ts');
const { at, liveFixture } = await import('./fixtures/jellyfin/live.ts');

const app = await buildApp();
after(() => app.close());
const fx = await liveFixture(app, 'ltp');
const pg = (k: keyof typeof fx.prog) => toGuid('program', fx.prog[k]);
const cg = (k: keyof typeof fx.ch) => toGuid('channel', fx.ch[k]);
const names = (r: any) => r.json().Items.map((i: any) => i.Name);

const win = (h1: number, h2: number) => `MinEndDate=${encodeURIComponent(at(h1))}&MaxStartDate=${encodeURIComponent(at(h2))}`;
test('the guide window for some channels, in every list form (Review Focus 4)', async () => {
  const want = ['Evening News', 'Big Film', 'Match Day'];
  const dashed = (g: string) => `${g.slice(0, 8)}-${g.slice(8, 12)}-${g.slice(12, 16)}-${g.slice(16, 20)}-${g.slice(20)}`.toUpperCase();
  assert.deepEqual(names(await fx.get(`/LiveTv/Programs?channelIds=${cg('one')}&${win(0, 3.5)}&SortBy=StartDate`)), want);
  assert.deepEqual(names(await fx.get(`/LiveTv/Programs?channelIds=${dashed(cg('one'))}&${win(0, 3.5)}`)), want);
  const body = { ChannelIds: `${cg('one')},${cg('radio')}`, MinEndDate: at(0), MaxStartDate: at(3.5), SortBy: ['StartDate'] };
  assert.deepEqual(names(await fx.post('/LiveTv/Programs', body)), want);
  assert.deepEqual(names(await fx.post('/LiveTv/Programs', { ...body, ChannelIds: [cg('one'), cg('radio')] })), want);
});
test('channels sharing a guide key each get the programme; without ChannelIds it is listed once', async () => {
  const both = (await fx.get(`/LiveTv/Programs?channelIds=${cg('two')},${cg('twin')}&${win(0, 0.5)}`)).json().Items;
  assert.deepEqual(both.map((p: any) => p.ChannelId).sort(), [cg('two'), cg('twin')].sort());
  assert.equal(both[0].Id, both[1].Id);
  assert.equal((await fx.get(`/LiveTv/Programs?IsAiring=true`)).json().Items.filter((p: any) => p.Name === 'Two Now').length, 1);
});
test('aired and airing', async () => {
  assert.ok(!names(await fx.get('/LiveTv/Programs?HasAired=false')).includes('Old Show'));
  assert.deepEqual(names(await fx.get('/LiveTv/Programs?IsAiring=true')).sort(), ['Evening News', 'Two Now']);
  assert.ok(names(await fx.get('/LiveTv/Programs/Recommended?IsAiring=false&HasAired=false')).includes('Big Film'));
});
test('type flags: explicit false means not that (Swiftfin), true ones are OR-ed', async () => {
  const f = (s: string) => fx.get(`/LiveTv/Programs?HasAired=false&${s}`);
  assert.deepEqual([...new Set(names(await f('IsSeries=true&IsMovie=false&IsNews=false&IsKids=false&IsSports=false')))], ['Detective']);
  assert.deepEqual(names(await f('IsMovie=true&IsSports=true')).sort(), ['Big Film', 'Match Day']);
  assert.deepEqual(names(await f('IsMovie=false&IsSeries=false&IsNews=false&IsKids=false&IsSports=false')).sort(), ['Two Now']);
});
test('hidden channels never leak their programmes', async () => {
  assert.deepEqual(names(await fx.get(`/LiveTv/Programs?channelIds=${cg('hidden')}`)), []);
  assert.ok(!names(await fx.get('/LiveTv/Programs?IsAiring=true')).includes('Secret Show'));
  assert.equal((await fx.get(`/Items/${pg('hiddenNow')}`)).statusCode, 404);
  assert.equal((await fx.get(`/LiveTv/Programs/${pg('hiddenNow')}`)).statusCode, 404);
  assert.equal((await fx.get('/LiveTv/Programs', fx.tok.noLive)).statusCode, 403);
  assert.equal((await fx.get(`/Items/${pg('newsNow')}`, fx.tok.noLive)).statusCode, 404, 'no Live TV: programme GUIDs are 404');
});
test('another person’s series timer id leaks nothing', async () => {
  const rule = createRule(fx.user.viewer2, { titleMatch: 'Match Day', channelId: fx.ch.one, newOnly: false, keepLatest: null, paddingBeforeMin: 0, paddingAfterMin: 0 });
  assert.ok(names(await fx.get(`/LiveTv/Programs?seriesTimerId=${toGuid('seriestimer', rule.id)}`, fx.tok.viewer2)).includes('Match Day'));
  assert.deepEqual(names(await fx.get(`/LiveTv/Programs?seriesTimerId=${toGuid('seriestimer', rule.id)}`)), []);
  deleteRule(fx.user.viewer2, rule.id);
});
test('malformed input: clamps and 400s, never a 500', async () => {
  const q = await fx.get('/LiveTv/Programs?StartIndex=-5&Limit=-1&channelIds=nope');
  assert.ok(q.statusCode < 500, String(q.statusCode));
  assert.equal((await fx.get('/LiveTv/Programs?MinStartDate=x')).statusCode, 400);
  const b = await fx.post('/LiveTv/Programs', { StartIndex: -5, Limit: -1, MinStartDate: 'x', ChannelIds: [5, null] });
  assert.ok(b.statusCode < 500, String(b.statusCode));
  assert.equal((await fx.get('/LiveTv/Programs?HasAired=false&Limit=-1')).json().Items.length, 0);
});
test('a programme by GUID, with the timer a moment after scheduling', async () => {
  const p = (await fx.get(`/Items/${pg('movieNext')}`)).json();
  for (const k of ['Id', 'Type', 'ChannelId', 'StartDate', 'EndDate', 'IsMovie']) assert.ok(k in p, k);
  assert.equal(p.Type, 'Program');
  assert.ok(!p.TimerId);
  const rec = scheduleRecording(fx.user.viewer, { channelId: fx.ch.one, programId: fx.prog.movieNext });
  assert.equal((await fx.get(`/LiveTv/Programs/${pg('movieNext')}`)).json().TimerId, toGuid('timer', rec.id));
  assert.ok(!(await fx.get(`/LiveTv/Programs/${pg('movieNext')}`, fx.tok.liveOnly)).json().TimerId, 'no DVR, no timer ids');
});
test('a stale programme GUID is a 404 and is pruned (Review Focus 2)', async () => {
  const old = pg('kidsLater');
  // A guide refresh moved the start: the row is replaced by one with a new id.
  const row = db.get<any>('SELECT * FROM programs WHERE id = ?', fx.prog.kidsLater);
  db.run('DELETE FROM programs WHERE id = ?', fx.prog.kidsLater);
  db.insert('programs', { ...row, id: 'moved-kids', start: at(4.25) });
  assert.equal((await fx.get(`/Items/${old}`)).statusCode, 404);
  assert.equal((await fx.get(`/LiveTv/Programs/${old}`)).statusCode, 404);
  pruneJellyfinIds();
  assert.equal(fromGuid(old), null);
});
test('paging and totals', async () => {
  const r = (await fx.get('/LiveTv/Programs?HasAired=false&StartIndex=1&Limit=2')).json();
  assert.equal(r.Items.length, 2);
  assert.equal(r.StartIndex, 1);
  assert.ok(r.TotalRecordCount >= 7);
  assert.equal((await fx.get('/LiveTv/Programs?HasAired=false&Limit=2&EnableTotalRecordCount=false')).json().TotalRecordCount, 2);
});
