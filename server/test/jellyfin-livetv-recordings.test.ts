/** Jellyfin apps: completed recordings (list, series folders, play, delete) through Vibe's DVR and library rules. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { scanLibrary } = await import('../src/services/scanner.ts');
const { stopAllSessions } = await import('../src/services/playback.ts');
const { updateSettings } = await import('../src/services/settings.ts');
const { toGuid } = await import('../src/services/jellyfin/ids.ts');
const { liveFixture } = await import('./fixtures/jellyfin/live.ts');

const app = await buildApp();
after(async () => {
  stopAllSessions();
  updateSettings({ liveTvSourceMode: 'failover' } as any);
  await app.close();
});
const fx = await liveFixture(app, 'jlr', { separate: true });

/* Recorded files in a DVR library, and an ordinary movies library. */
const recDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-jlr-rec-'));
const filmDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-jlr-film-'));
after(() => {
  fs.rmSync(recDir, { recursive: true, force: true });
  fs.rmSync(filmDir, { recursive: true, force: true });
});
const mk = (file: string) => assert.equal(spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=24:d=2', '-f', 'lavfi', '-i', 'sine=d=2', '-shortest', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', file]).status, 0);
const file1 = path.join(recDir, 'Detective - The Case.mp4');
const file2 = path.join(recDir, 'jlr-two.mp4');
const file3 = path.join(recDir, 'jlr-gore.mp4');
const filmFile = path.join(filmDir, 'Plain Film (2020).mp4');
for (const f of [file1, file2, file3, filmFile]) mk(f);
const libName = 'Recordings JLR';
const now = new Date().toISOString();
db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at, dvr) VALUES ('jlr-rec', ?, 'videos', ?, 0, ?, 1)", libName, JSON.stringify([recDir]), now);
db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('jlr-movies', 'Films JLR', 'movies', ?, 0, ?)", JSON.stringify([filmDir]), now);
await scanLibrary('jlr-rec');
await scanLibrary('jlr-movies');
const itemOf = (file: string) => db.get<{ item_id: string }>('SELECT item_id FROM media WHERE path = ?', file)!.item_id;
const item1 = itemOf(file1);
const item2 = itemOf(file2);
const goreItem = itemOf(file3);
const filmId = itemOf(filmFile);
db.run('UPDATE items SET genres = \'["gore"]\' WHERE id = ?', goreItem);

const ruleId = 'jlr-rule';
db.insert('recording_rules', { id: ruleId, title_match: 'Detective', channel_id: fx.ch.one, created_by: fx.user.viewer.id });
const prog = db.get<any>('SELECT * FROM programs WHERE id = ?', fx.prog.seriesLater);
const rec1 = 'jlr-rec1';
const rec2 = 'jlr-rec2';
const rec3 = 'jlr-rec3';
const done = (id: string, o: Record<string, unknown>) => db.insert('recordings', {
  id, channel_id: fx.ch.one, channel_name: 'One', status: 'completed', created_at: now, ...o,
});
done(rec1, { title: 'Detective', program_id: prog.id, rule_id: ruleId, item_id: item1, path: file1, start: new Date(Date.now() - 4 * 3_600_000).toISOString(), end: new Date(Date.now() - 3 * 3_600_000).toISOString(), created_by: fx.user.viewer.id });
done(rec2, { title: 'Two', item_id: item2, path: file2, start: new Date(Date.now() - 6 * 3_600_000).toISOString(), end: new Date(Date.now() - 5 * 3_600_000).toISOString(), created_by: fx.user.viewer.id });
done(rec3, { title: 'Gore', item_id: goreItem, path: file3, start: new Date(Date.now() - 2 * 3_600_000).toISOString(), end: new Date(Date.now() - 1 * 3_600_000).toISOString(), created_by: fx.user.admin.id });
db.run('UPDATE users SET blocked_tags = \'["gore"]\' WHERE id = ?', fx.user.viewer2.id);

test('completed recordings are library items with Live TV fields; CanDelete only for the owner', async () => {
  const res = await fx.get('/LiveTv/Recordings?Fields=CanDelete,PrimaryImageAspectRatio');
  const r = res.json();
  for (const k of ['Items', 'TotalRecordCount', 'StartIndex']) assert.ok(k in r, k); // BaseItemDtoQueryResult
  const one = r.Items.find((i: any) => i.Id === toGuid('item', item1));
  for (const k of ['Id', 'Name', 'Type', 'ChannelId', 'StartDate', 'EndDate', 'TimerId', 'Status', 'CanDelete', 'UserData', 'MediaType']) assert.ok(k in one, k);
  assert.equal(one.Status, 'Completed');
  assert.equal(one.CanDelete, true);
  assert.equal(one.SeriesTimerId, toGuid('seriestimer', ruleId));
  assert.equal(one.TimerId, toGuid('timer', rec1));
  assert.equal(one.ChannelId, toGuid('channel', fx.ch.one));
  assert.deepEqual(r.Items.map((i: any) => i.Id), [goreItem, item1, item2].map((id) => toGuid('item', id)), 'newest end first');
  assert.equal(r.Items.find((i: any) => i.Id === toGuid('item', goreItem)).CanDelete, false, 'the admin’s recording');
  const seen2 = (await fx.get('/LiveTv/Recordings', fx.tok.viewer2)).json().Items;
  assert.equal(seen2.find((i: any) => i.Id === toGuid('item', item1)).CanDelete, false);
  assert.ok(!seen2.some((i: any) => i.Id === toGuid('item', goreItem)), 'blocked tag hides it (Vibe’s parental rule)');
  assert.equal((await fx.get(`/Users/x/Items/${toGuid('item', item1)}`)).json().CanDelete, true);
  assert.equal((await fx.get(`/Users/x/Items/${toGuid('item', item1)}`, fx.tok.viewer2)).json().CanDelete, false);
  assert.equal((await fx.get(`/LiveTv/Recordings/${toGuid('timer', rec1)}`)).json().Id, toGuid('item', item1));
  assert.equal((await fx.get(`/LiveTv/Recordings/${toGuid('item', item1)}`)).json().TimerId, toGuid('timer', rec1));
  assert.equal((await fx.get(`/LiveTv/Recordings/${toGuid('item', goreItem)}`, fx.tok.viewer2)).statusCode, 404);
  const paged = (await fx.get('/LiveTv/Recordings?StartIndex=1&Limit=1')).json();
  assert.deepEqual([paged.Items.map((i: any) => i.Id), paged.TotalRecordCount, paged.StartIndex], [[toGuid('item', item1)], 3, 1]);
  assert.deepEqual((await fx.get(`/LiveTv/Recordings?seriesTimerId=${toGuid('seriestimer', ruleId)}`)).json().Items.map((i: any) => i.Id), [toGuid('item', item1)]);
  assert.deepEqual((await fx.get('/LiveTv/Recordings?IsSeries=true')).json().Items.map((i: any) => i.Id), [toGuid('item', item1)]);
  assert.equal((await fx.get(`/LiveTv/Recordings?channelId=${toGuid('channel', fx.ch.two)}`)).json().Items.length, 0);
});
test('without DVR, or as a Kids profile: nothing', async () => {
  assert.deepEqual((await fx.get('/LiveTv/Recordings', fx.tok.liveOnly)).json().Items, []);
  assert.deepEqual((await fx.get('/LiveTv/Recordings/Folders', fx.tok.liveOnly)).json().Items, []);
  assert.equal((await fx.get('/LiveTv/Recordings', fx.tok.kids)).statusCode, 403);
  assert.equal((await fx.del(`/LiveTv/Recordings/${toGuid('timer', rec2)}`, fx.tok.liveOnly)).statusCode, 403);
});
test('series folders group a rule’s recordings; the library folder holds them all', async () => {
  const res = (await fx.get('/LiveTv/Recordings/Folders')).json();
  for (const k of ['Items', 'TotalRecordCount', 'StartIndex']) assert.ok(k in res, k);
  const f = res.Items;
  assert.deepEqual(f.map((x: any) => [x.Name, x.Type]), [['Detective', 'Folder'], [libName, 'CollectionFolder']]);
  for (const k of ['Id', 'ServerId', 'Name', 'Type', 'CollectionType', 'IsFolder', 'ChildCount', 'ImageTags', 'BackdropImageTags']) assert.ok(k in f[0], k);
  assert.equal(f[0].ChildCount, 1);
  assert.deepEqual((await fx.get(`/Items?ParentId=${f[0].Id}`)).json().Items.map((i: any) => i.Id), [toGuid('item', item1)]);
  assert.equal((await fx.get(`/Items/${f[0].Id}`)).json().Type, 'Folder');
  assert.equal((await fx.get(`/Items?ParentId=${f[0].Id}`, fx.tok.viewer2)).json().TotalRecordCount, 0);
  assert.equal((await fx.get(`/Items/${f[0].Id}`, fx.tok.viewer2)).statusCode, 404);
});
test('a recording plays like any item; transcode permission still applies', async () => {
  db.run('UPDATE users SET allow_transcode = 0 WHERE id = ?', fx.user.viewer.id);
  try {
    const ms = (await fx.post(`/Items/${toGuid('item', item1)}/PlaybackInfo`, { DeviceProfile: { DirectPlayProfiles: [{ Type: 'Video', Container: 'mkv', VideoCodec: 'hevc' }], TranscodingProfiles: [{ Type: 'Video', Container: 'ts', Protocol: 'hls', VideoCodec: 'h264', AudioCodec: 'aac' }] } })).json().MediaSources[0];
    assert.equal(ms.SupportsDirectPlay, true);
    assert.ok(!ms.TranscodingUrl);
  } finally { db.run('UPDATE users SET allow_transcode = 1 WHERE id = ?', fx.user.viewer.id); }
});
test('deleting: someone else is refused; the owner deletes through /Items and /LiveTv/Recordings (Review Focus 5)', async () => {
  assert.equal((await fx.del(`/Items/${toGuid('item', item1)}`, fx.tok.viewer2)).statusCode, 403);
  assert.equal((await fx.del(`/Items/${toGuid('item', goreItem)}`, fx.tok.viewer2)).statusCode, 404, 'a recording the caller can’t see is not revealed');
  assert.ok(fs.existsSync(file1));
  assert.equal((await fx.del(`/Items/${toGuid('item', item1)}`)).statusCode, 204);
  assert.ok(!fs.existsSync(file1));
  assert.equal(db.get('SELECT 1 FROM recordings WHERE id = ?', rec1), undefined);
  assert.equal((await fx.get(`/Items/${toGuid('item', item1)}`)).statusCode, 404);
  assert.equal((await fx.del(`/LiveTv/Recordings/${toGuid('timer', rec2)}`)).statusCode, 204);
  assert.equal(db.get('SELECT 1 FROM recordings WHERE id = ?', rec2), undefined);
});
test('DELETE /Items never deletes a library title', async () => {
  const r = await fx.del(`/Items/${toGuid('item', filmId)}`, fx.tok.admin);
  assert.equal(r.statusCode, 403);
  assert.match(r.json().Message, /^Manage this in Vibe/);
  assert.ok(db.get('SELECT 1 FROM items WHERE id = ?', filmId));
  assert.equal((await fx.del(`/Items/${toGuid('item', 'no-such')}`)).statusCode, 404);
});
test('in-progress recordings show as programmes with their status', async () => {
  // Inserted directly: scheduleRecording on an airing programme runs tick(), which would start a real recorder.
  const p = db.get<any>('SELECT * FROM programs WHERE id = ?', fx.prog.newsNow);
  const rec = { id: 'jlr-inprog' };
  db.insert('recordings', { id: rec.id, channel_id: fx.ch.one, channel_name: 'One', program_id: p.id, title: p.title, start: p.start, end: p.end, status: 'recording', created_by: fx.user.viewer.id, created_at: new Date().toISOString() });
  const r = (await fx.get('/LiveTv/Recordings?IsInProgress=true')).json().Items;
  assert.deepEqual(r.map((x: any) => [x.Id, x.Status, x.TimerId]), [[toGuid('program', fx.prog.newsNow), 'InProgress', toGuid('timer', rec.id)]]);
  db.run("UPDATE recordings SET status = 'cancelled' WHERE id = ?", rec.id);
});
test('malformed recordings input never gives a 500', async () => {
  assert.ok((await fx.get('/LiveTv/Recordings?StartIndex=-5&Limit=-1&channelId=x&seriesTimerId=y&IsInProgress=maybe')).statusCode < 500);
  assert.ok((await fx.get('/LiveTv/Recordings?StartIndex=-5&Limit=-1&MinStartDate=x&ChannelIds=5')).statusCode < 500);
  assert.ok((await fx.del(`/LiveTv/Recordings/${'z'.repeat(32)}`)).statusCode < 500);
  assert.equal((await fx.del(`/Items/${toGuid('channel', fx.ch.one)}`)).statusCode, 404);
  assert.equal((await fx.del(`/Items/${toGuid('program', fx.prog.newsNow)}`)).statusCode, 404);
});
