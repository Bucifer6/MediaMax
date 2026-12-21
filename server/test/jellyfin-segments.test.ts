/** Jellyfin apps: media segments (skip intro and credits) from Vibe's markers, and HasSegments. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const { createUser, issueToken } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { scanLibrary } = await import('../src/services/scanner.ts');
const { stopAllSessions } = await import('../src/services/playback.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { toGuid } = await import('../src/services/jellyfin/ids.ts');
const { segmentDtos, hasSegments } = await import('../src/services/jellyfin/dto/segments.ts');

const app = await buildApp();
after(async () => {
  stopAllSessions();
  await app.close();
});

/* Two tiny real films in a library the viewer can open (no external ids: no crowd lookup), one in a library they can't. */
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-jfseg-'));
const secret = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-jfseg-x-'));
after(() => {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(secret, { recursive: true, force: true });
});
const mk = (file: string) => assert.equal(spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=24:d=4', '-f', 'lavfi', '-i', 'sine=d=4', '-shortest', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', file]).status, 0);
mk(path.join(root, 'Seg One (2021).mp4'));
mk(path.join(root, 'Seg Two (2022).mp4'));
mk(path.join(secret, 'Seg Secret (2021).mp4'));
const now = new Date().toISOString();
db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('jfs-movies', 'Movies', 'movies', ?, 0, ?)", JSON.stringify([root]), now);
db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('jfs-secret', 'Secret', 'movies', ?, 0, ?)", JSON.stringify([secret]), now);
await scanLibrary('jfs-movies');
await scanLibrary('jfs-secret');
const itemNamed = (lib: string, title: string) => db.get<{ id: string }>('SELECT id FROM items WHERE library_id = ? AND title = ?', lib, title)!.id;
const film = itemNamed('jfs-movies', 'Seg One');
const film2 = itemNamed('jfs-movies', 'Seg Two');
const hidden = db.get<{ id: string }>("SELECT id FROM items WHERE library_id = 'jfs-secret'")!.id;
const g = toGuid('item', film);
const hg = toGuid('item', hidden);
const hiddenMediaId = db.get<{ id: string }>('SELECT id FROM media WHERE item_id = ?', hidden)!.id;
db.run('UPDATE items SET markers = ? WHERE id = ?', JSON.stringify([
  { type: 'intro', startMs: 1000, endMs: 31000 },
  { type: 'credits', startMs: 5_000_000, endMs: 5_400_000 },
  { type: 'recap', startMs: 0, endMs: 0 },
  { type: 'bogus', startMs: 1, endMs: 2 },
]), film);
db.run("UPDATE items SET content_rating = 'R' WHERE id = ?", film);
db.run('UPDATE items SET markers = ? WHERE id = ?', JSON.stringify([{ type: 'intro', startMs: 0, endMs: 5000 }]), hidden);

const admin = await createUser({ username: 'jfs-admin', password: 'pass1234', isAdmin: true });
setJellyfinEnabled(true, admin);
const viewer = await createUser({ username: 'jfs-viewer', password: 'pass1234', libraryIds: ['jfs-movies'] } as any);
const pg = await createUser({ username: 'jfs-pg', password: 'pass1234', libraryIds: ['jfs-movies'], maxContentRating: 'PG' } as any);
const tok = issueToken(viewer.id, { deviceId: 'jfs-1', deviceName: 'TV', platform: 'androidtv' }).token;
const pgTok = issueToken(pg.id, { deviceId: 'jfs-2', deviceName: 'TV', platform: 'androidtv' }).token;

const hdr = (t = tok) => ({ 'x-emby-token': t });
const get = (url: string, t = tok) => app.inject({ url: `/jellyfin${url}`, headers: hdr(t) });
const post = (url: string, body: object, t = tok) =>
  app.inject({ method: 'POST', url: `/jellyfin${url}`, headers: { ...hdr(t), 'content-type': 'application/json' }, payload: JSON.stringify(body) });

const directProfile = {
  DirectPlayProfiles: [{ Type: 'Video', Container: 'mp4,m4v', VideoCodec: 'h264', AudioCodec: 'aac' }],
  TranscodingProfiles: [{ Container: 'ts', Type: 'Video', Protocol: 'hls', VideoCodec: 'h264', AudioCodec: 'aac' }],
  SubtitleProfiles: [{ Format: 'srt', Method: 'External' }, { Format: 'subrip', Method: 'External' }],
};

test('intro and credits become Intro and Outro, with ticks (Android TV: item GUID)', async () => {
  const res = await get(`/MediaSegments/${g}?includeSegmentTypes=Intro&includeSegmentTypes=Outro,Preview`);
  assert.equal(res.statusCode, 200, res.body);
  const r = res.json();
  for (const k of ['Items', 'TotalRecordCount', 'StartIndex']) assert.ok(k in r, k);
  assert.deepEqual(r.Items.map((s: any) => [s.Type, s.StartTicks, s.EndTicks]), [['Intro', 10_000_000, 310_000_000], ['Outro', 50_000_000_000, 54_000_000_000]]);
  for (const k of ['Id', 'ItemId', 'Type', 'StartTicks', 'EndTicks']) assert.ok(k in r.Items[0], k);
  assert.match(r.Items[0].Id, /^[0-9a-f]{32}$/);
  assert.equal(r.Items[0].ItemId, g);
  assert.equal((await get(`/MediaSegments/${g}`)).json().Items[0].Id, r.Items[0].Id); // stable
});

test('the website asks with MediaSource.Id, and only when HasSegments is true (G3)', async () => {
  const res = await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile });
  assert.equal(res.statusCode, 200, res.body);
  const ms = res.json().MediaSources[0];
  assert.equal(ms.HasSegments, true);
  assert.equal((await get(`/Items/${g}`)).json().MediaSources[0].HasSegments, true);
  assert.deepEqual((await get(`/MediaSegments/${ms.Id}?includeSegmentTypes=intro`)).json().Items.map((s: any) => s.Type), ['Intro']);
});

test('odd markers and filters: dropped, never a 500 (Review Focus 1)', async () => {
  assert.equal((await get(`/MediaSegments/${g}`)).json().TotalRecordCount, 2); // empty recap and bogus type dropped
  assert.deepEqual((await get(`/MediaSegments/${g}?includeSegmentTypes=Commercial`)).json().Items, []);
  db.run('UPDATE items SET markers = ? WHERE id = ?', '[]', film2);
  assert.deepEqual((await get(`/MediaSegments/${toGuid('item', film2)}`)).json().Items, []);
  assert.equal((await get(`/Items/${toGuid('item', film2)}`)).json().MediaSources[0].HasSegments, false);
});

test('hidden, unknown or wrong-kind GUIDs are 404', async () => {
  for (const id of [hg, toGuid('media', hiddenMediaId), 'f'.repeat(32), toGuid('library', 'jfs-movies'), toGuid('view', 'collections'), toGuid('view', 'livetv')])
    assert.equal((await get(`/MediaSegments/${id}`)).statusCode, 404, id);
});

test('a film above the user’s rating is 404 (Review Focus 3)', async () => {
  assert.equal((await get(`/MediaSegments/${g}`, pgTok)).statusCode, 404);
});

test('segmentDtos', () => {
  assert.deepEqual(segmentDtos('x', [{ type: 'credits', startMs: -5, endMs: 10 } as any], ['OUTRO']).map((s) => [s.Type, s.StartTicks]), [['Outro', 0]]);
  assert.equal(hasSegments([{ type: 'intro', startMs: 5, endMs: 5 } as any]), false);
  assert.equal(hasSegments([{ type: 'bogus', startMs: 1, endMs: 2 } as any]), false);
});
