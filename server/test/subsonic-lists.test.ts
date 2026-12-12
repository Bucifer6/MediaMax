// Subsonic lists that clients can't page (getArtists / getIndexes / a library's getMusicDirectory) hold every artist;
// getAlbumList2 byYear filters before paging, by artist sorts by artist, recent / frequent use the tracks' plays;
// conversions per account are limited; unknown method names are refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { createUser } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');

const now = new Date().toISOString();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ssl-'));
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'ssl-lib', 'Music', 'music', JSON.stringify([dir]), now);
const mk = (id: string, type: string, extra: Record<string, unknown> = {}) =>
  db.insert('items', { id, library_id: 'ssl-lib', type, title: id, sort_title: id, added_at: now, updated_at: now, ...extra });
const ARTISTS = 520;
for (let i = 0; i < ARTISTS; i++) mk(`ssl-ar-${String(i).padStart(3, '0')}`, 'artist');
// Ten 1960s albums sort before three 1990s ones by year.
for (let i = 0; i < 10; i++) mk(`ssl-al-60s-${i}`, 'album', { parent_id: 'ssl-ar-000', year: 1960 + i });
for (const y of [1991, 1995, 1999]) mk(`ssl-al-${y}`, 'album', { parent_id: 'ssl-ar-001', year: y });
mk('ssl-al-2005', 'album', { parent_id: 'ssl-ar-002', year: 2005 });
const original = path.join(dir, 'song.flac');
fs.writeFileSync(original, 'ORIGINAL');
mk('ssl-track', 'track', { parent_id: 'ssl-al-1991', grandparent_id: 'ssl-ar-001' });
db.insert('media', { id: 'ssl-media', item_id: 'ssl-track', path: original, container: 'flac', bitrate: 900 });

await createUser({ username: 'ssl-user', password: 'pass1234' });
const app = await buildApp();
const sub = (method: string, q = '') => app.inject({ method: 'GET', url: `/rest/${method}.view?u=ssl-user&p=pass1234&f=json&v=1.16.1&c=test${q}` });
const body = async (method: string, q = '') => (await sub(method, q)).json()['subsonic-response'];

test('getArtists, getIndexes and a library directory list every artist (no paging in Subsonic)', async () => {
  const count = (r: { index?: { artist: unknown[] }[] }) => (r.index ?? []).reduce((a, g) => a + g.artist.length, 0);
  assert.equal(count((await body('getArtists')).artists), ARTISTS);
  assert.equal(count((await body('getIndexes')).indexes), ARTISTS);
  assert.equal((await body('getMusicDirectory', '&id=ssl-lib')).directory.child.length, ARTISTS);
});

test('getAlbumList2 byYear pages within the year range; fromYear > toYear lists newest first', async () => {
  const years = async (q: string) => ((await body('getAlbumList2', `&type=byYear${q}`)).albumList2.album ?? []).map((a: { year: number }) => a.year);
  assert.deepEqual(await years('&fromYear=1990&toYear=1999&size=2'), [1991, 1995]);
  assert.deepEqual(await years('&fromYear=1990&toYear=1999&size=2&offset=2'), [1999]);
  assert.deepEqual(await years('&fromYear=1999&toYear=1990&size=5'), [1999, 1995, 1991]);
});

test('getAlbumList2 alphabeticalByArtist sorts by the album artist', async () => {
  const list = (await body('getAlbumList2', '&type=alphabeticalByArtist&size=500')).albumList2.album as { artist: string }[];
  const artists = list.map((a) => a.artist);
  assert.deepEqual(artists, [...artists].sort());
  assert.equal(artists[0], 'ssl-ar-000');
});

test("getAlbumList2 recent and frequent rank albums by their tracks' plays", async () => {
  const uid = db.get<{ id: string }>('SELECT id FROM users WHERE username = ?', 'ssl-user')!.id;
  mk('ssl-t-60s', 'track', { parent_id: 'ssl-al-60s-0', grandparent_id: 'ssl-ar-000' });
  mk('ssl-t-2005', 'track', { parent_id: 'ssl-al-2005', grandparent_id: 'ssl-ar-002' });
  const play = (item: string, count: number, at: string) =>
    db.run('INSERT INTO user_data (user_id, item_id, played, play_count, last_played_at) VALUES (?, ?, 1, ?, ?)', uid, item, count, at);
  play('ssl-t-60s', 5, '2026-01-01T00:00:00.000Z');
  play('ssl-t-2005', 1, '2026-06-01T00:00:00.000Z');
  const ids = async (type: string) => ((await body('getAlbumList2', `&type=${type}`)).albumList2.album ?? []).map((a: { id: string }) => a.id);
  assert.deepEqual(await ids('recent'), ['ssl-al-2005', 'ssl-al-60s-0']);
  assert.deepEqual(await ids('frequent'), ['ssl-al-60s-0', 'ssl-al-2005']);
});

test('Subsonic conversions per account are limited; past the limit the original file is sent', async (t) => {
  const fake = path.join(dir, 'fake-ffmpeg.sh');
  fs.writeFileSync(fake, '#!/bin/sh\nsleep 1\nprintf CONVERTED\n', { mode: 0o755 });
  const real = config.ffmpeg;
  config.ffmpeg = fake;
  t.after(() => (config.ffmpeg = real));
  const stream = () => sub('stream', '&id=ssl-track&format=mp3');
  await sub('ping'); // remember the password check, so the requests below start together
  const res = await Promise.all([stream(), stream(), stream(), stream()]);
  const bodies = res.map((r) => r.body).sort();
  assert.deepEqual(bodies, ['CONVERTED', 'CONVERTED', 'CONVERTED', 'ORIGINAL']);
  // Finished conversions are counted off again.
  assert.equal((await stream()).body, 'CONVERTED');
});

test('names inherited from Object are not Subsonic methods', async () => {
  for (const m of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    const r = await sub(m);
    assert.equal(r.statusCode, 200, m);
    const b = r.json()['subsonic-response'];
    assert.equal(b.status, 'failed', m);
    assert.match(b.error.message, /not supported/, m);
  }
});
