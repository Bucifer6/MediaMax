/** Jellyfin apps: Live TV series timers (Vibe's recording rules): mapping, create, edit, delete, visibility. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { createRule, deleteRule, listRules } = await import('../src/services/dvr.ts');
const { updateSettings } = await import('../src/services/settings.ts');
const { toGuid, vibeIdOf } = await import('../src/services/jellyfin/ids.ts');
const { seriesTimerToRule } = await import('../src/services/jellyfin/dto/livetv.ts');
const { makeQuery } = await import('../src/routes/jellyfin/router.ts');
const { liveFixture } = await import('./fixtures/jellyfin/live.ts');

const app = await buildApp();
after(async () => {
  updateSettings({ liveTvSourceMode: 'failover' } as any);
  await app.close();
});
const fx = await liveFixture(app, 'jls', { separate: true });
const pg = (k: keyof typeof fx.prog) => toGuid('program', fx.prog[k]);
const cg = (k: keyof typeof fx.ch) => toGuid('channel', fx.ch[k]);

test('mapping: days, patterns, time window, any channel', () => {
  const q = (o: object) => makeQuery(new URLSearchParams(o as any).toString());
  const m = (o: object, ch: (g: string) => string | null = () => null, existing: any = null) => seriesTimerToRule(q(o), ch, existing);
  assert.deepEqual(m({ DayPattern: 'Weekdays' }).daysOfWeek, [1, 2, 3, 4, 5]);
  assert.deepEqual(m({ DayPattern: 'Weekends' }).daysOfWeek, [0, 6]);
  assert.equal(m({ DayPattern: 'Daily' }).daysOfWeek, null);
  assert.deepEqual(m({ Days: 'Sunday,Wednesday' }).daysOfWeek, [0, 3]);
  assert.equal(m({ RecordAnyTime: 'true', Days: 'Monday' }).daysOfWeek, null, 'any time ignores Days');
  assert.ok(!('daysOfWeek' in m({ Days: 'Funday' })), 'a Days list with no day names leaves the days alone');
  assert.equal(m({ RecordAnyChannel: 'true', ChannelId: 'a'.repeat(32) }, () => 'x').channelId, null);
  assert.ok(!('channelId' in m({ Name: 'Detective' })), 'no ChannelId and no RecordAnyChannel: channel left alone');
  assert.throws(() => m({ ChannelId: 'b'.repeat(32) }), /Channel not found/);
  const start = new Date(); start.setHours(23, 50, 0, 0);
  const w = m({ RecordAnyTime: 'false', StartDate: start.toISOString() });
  assert.deepEqual([w.timeFrom, w.timeTo], ['23:20', '00:20']);
  const kept = m({ RecordAnyTime: 'false', StartDate: start.toISOString() }, () => null, { timeFrom: '20:00', timeTo: '21:00' });
  assert.ok(!('timeFrom' in kept) && !('timeTo' in kept), 'an existing window is never moved');
  assert.deepEqual([m({ RecordAnyTime: 'true' }).timeFrom, m({ RecordAnyTime: 'true' }).timeTo], [null, null]);
  assert.throws(() => m({ RecordAnyTime: 'false', StartDate: 'x' }), /Invalid date/);
});
test('Defaults → POST SeriesTimers creates Vibe’s rule and schedules the airings', async () => {
  const d = (await fx.get(`/LiveTv/Timers/Defaults?programId=${pg('seriesLater')}`)).json();
  assert.equal((await fx.post('/LiveTv/SeriesTimers', { ...d, RecordAnyTime: true, KeepUpTo: 3, RecordNewOnly: false })).statusCode, 204);
  const rule = listRules(fx.user.viewer).find((r) => r.titleMatch === 'Detective')!;
  assert.equal(rule.channelId, fx.ch.one);
  assert.equal(rule.keepLatest, 3);
  const list = (await fx.get('/LiveTv/SeriesTimers')).json();
  for (const k of ['Items', 'TotalRecordCount', 'StartIndex']) assert.ok(k in list, k); // SeriesTimerInfoDtoQueryResult
  const st = list.Items.find((x: any) => x.Name === 'Detective');
  for (const k of ['Id', 'Type', 'ChannelId', 'Name', 'StartDate', 'EndDate', 'RecordAnyTime', 'RecordAnyChannel', 'RecordNewOnly', 'SkipEpisodesInLibrary', 'KeepUpTo', 'Days', 'DayPattern', 'KeepUntil', 'PrePaddingSeconds', 'PostPaddingSeconds', 'Priority']) assert.ok(k in st, k); // SeriesTimerInfoDto
  assert.equal(st.Id, toGuid('seriestimer', rule.id));
  assert.equal(st.StartDate, new Date(db.get<{ start: string }>('SELECT start FROM programs WHERE id = ?', fx.prog.seriesLater)!.start).toISOString(), 'the next airing, unpadded');
  assert.equal((await fx.get(`/LiveTv/Programs/${pg('seriesLater')}`)).json().SeriesTimerId, st.Id);
  assert.equal((await fx.get(`/LiveTv/Timers?seriesTimerId=${st.Id}`)).json().Items.length, 2);
});
test('editing and deleting a series timer', async () => {
  const st = (await fx.get('/LiveTv/SeriesTimers')).json().Items.find((x: any) => x.Name === 'Detective');
  assert.equal((await fx.post(`/LiveTv/SeriesTimers/${st.Id}`, { ...st, RecordNewOnly: true })).statusCode, 204);
  assert.equal(listRules(fx.user.viewer).find((r) => r.titleMatch === 'Detective')!.newOnly, true);
  assert.equal((await fx.del(`/LiveTv/SeriesTimers/${st.Id}`)).statusCode, 204);
  assert.ok(!listRules(fx.user.viewer).some((r) => r.titleMatch === 'Detective'));
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) n FROM recordings WHERE rule_id = ? AND status = 'scheduled'", vibeIdOf(st.Id, 'seriestimer'))!.n, 0);
});
test('posting a series timer back keeps its time window and channel', async () => {
  const rule = createRule(fx.user.viewer, { titleMatch: 'Nothing Airs', channelId: fx.ch.two, newOnly: false, keepLatest: null, paddingBeforeMin: 1, paddingAfterMin: 5, timeFrom: '20:00', timeTo: '21:00' });
  const st = (await fx.get(`/LiveTv/SeriesTimers/${toGuid('seriestimer', rule.id)}`)).json();
  assert.equal(st.RecordAnyTime, false);
  assert.equal((await fx.post(`/LiveTv/SeriesTimers/${st.Id}`, { ...st, RecordNewOnly: true })).statusCode, 204);
  assert.equal((await fx.post(`/LiveTv/SeriesTimers/${st.Id}`, { Name: 'Nothing Airs', KeepUpTo: 2 })).statusCode, 204);
  const after = listRules(fx.user.viewer).find((r) => r.id === rule.id)!;
  assert.deepEqual([after.timeFrom, after.timeTo, after.channelId, after.newOnly, after.keepLatest], ['20:00', '21:00', fx.ch.two, true, 2]);
  deleteRule(fx.user.viewer, rule.id);
});
test('a days-only rule (no time window) round-trips unchanged: GET, then POST the same DTO back', async () => {
  const rule = createRule(fx.user.viewer, { titleMatch: 'Weekday Show', channelId: fx.ch.two, newOnly: false, keepLatest: null, paddingBeforeMin: 1, paddingAfterMin: 5, daysOfWeek: [1, 3] });
  const st = (await fx.get(`/LiveTv/SeriesTimers/${toGuid('seriestimer', rule.id)}`)).json();
  assert.equal(st.RecordAnyTime, false, 'days narrow the rule, so it is not "any time"');
  assert.deepEqual(st.Days, ['Monday', 'Wednesday']);
  assert.equal((await fx.post(`/LiveTv/SeriesTimers/${st.Id}`, st)).statusCode, 204);
  assert.equal((await fx.post(`/LiveTv/SeriesTimers/${st.Id}`, { ...st, RecordNewOnly: true })).statusCode, 204);
  const after = listRules(fx.user.viewer).find((r) => r.id === rule.id)!;
  assert.deepEqual([after.daysOfWeek, after.timeFrom, after.timeTo, after.newOnly], [[1, 3], null, null, true]);
  // A Days list with no day names in it leaves the days alone rather than making the rule daily.
  assert.equal((await fx.post(`/LiveTv/SeriesTimers/${st.Id}`, { ...st, Days: [5, null, 'Funday'], DayPattern: null })).statusCode, 204);
  assert.deepEqual(listRules(fx.user.viewer).find((r) => r.id === rule.id)!.daysOfWeek, [1, 3]);
  deleteRule(fx.user.viewer, rule.id);
});
test('Priority from the defaults is Vibe’s 50', async () => {
  const d = (await fx.get(`/LiveTv/Timers/Defaults?programId=${pg('sportsLater')}`)).json();
  assert.equal(d.Priority, 50);
});
test('malformed series timer input never gives a 500', async () => {
  for (const body of [{ StartIndex: -5, Limit: -1, MinStartDate: 'x', ChannelIds: [5, null] }, { Name: 'Bad Days', ChannelId: cg('one'), Days: [5, null, 'Funday'], KeepUpTo: 'x', Priority: 'high' }]) {
    assert.ok((await fx.post('/LiveTv/SeriesTimers', body)).statusCode < 500);
  }
  assert.ok((await fx.get('/LiveTv/SeriesTimers?sortOrder=Sideways&StartIndex=-5&Limit=-1')).statusCode < 500);
});
test('any channel goes out as the empty GUID', async () => {
  const d = (await fx.get(`/LiveTv/Timers/Defaults?programId=${pg('movieNext')}`)).json();
  await fx.post('/LiveTv/SeriesTimers', { ...d, RecordAnyChannel: true });
  assert.equal((await fx.get('/LiveTv/SeriesTimers')).json().Items.find((x: any) => x.Name === 'Big Film').ChannelId, '0'.repeat(32));
});
test('someone else’s series timer is 404 and untouched; admins see every rule (Review Focus 5)', async () => {
  const st = (await fx.get('/LiveTv/SeriesTimers')).json().Items.find((x: any) => x.Name === 'Big Film');
  assert.ok(!(await fx.get('/LiveTv/SeriesTimers', fx.tok.viewer2)).json().Items.some((x: any) => x.Id === st.Id));
  for (const [m, u] of [['GET', ''], ['POST', ''], ['DELETE', '']] as const) {
    const r = m === 'GET' ? await fx.get(`/LiveTv/SeriesTimers/${st.Id}${u}`, fx.tok.viewer2) : m === 'POST' ? await fx.post(`/LiveTv/SeriesTimers/${st.Id}`, { Name: 'Hijack' }, fx.tok.viewer2) : await fx.del(`/LiveTv/SeriesTimers/${st.Id}`, fx.tok.viewer2);
    assert.equal(r.statusCode, 404, m);
  }
  assert.ok(listRules(fx.user.viewer).some((r) => r.titleMatch === 'Big Film'));
  assert.ok((await fx.get('/LiveTv/SeriesTimers', fx.tok.admin)).json().Items.some((x: any) => x.Id === st.Id));
});
test('without DVR: empty list, create refused; a one-letter name is Vibe’s 400', async () => {
  assert.deepEqual((await fx.get('/LiveTv/SeriesTimers', fx.tok.liveOnly)).json().Items, []);
  assert.equal((await fx.post('/LiveTv/SeriesTimers', { Name: 'News', ChannelId: cg('one') }, fx.tok.liveOnly)).statusCode, 403);
  assert.equal((await fx.post('/LiveTv/SeriesTimers', { Name: 'N', ChannelId: cg('one') })).statusCode, 400);
});
