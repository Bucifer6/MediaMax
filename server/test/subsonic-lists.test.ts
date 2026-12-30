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
const { _subsonicAuthCache } = await import('../src/routes/subsonic.ts');
const { buildApp } = await import('../src/app.ts');
const { keyChecks } = await import('./key-checks.ts');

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

const ping = async (u: string, p: string, remoteAddress: string) => {
  const r = await app.inject({ method: 'GET', url: `/rest/ping.view?u=${u}&p=${p}&f=json&v=1.16.1&c=test`, remoteAddress });
  return r.json()['subsonic-response'] as { status: string; error?: { message: string } };
};

test('wrong passwords count per account and address: another address still signs in', async () => {
  _subsonicAuthCache.clear();
  for (let i = 0; i < 10; i++) assert.match((await ping('ssl-user', 'wrong', '10.30.0.1')).error!.message, /Wrong username or password/);
  assert.match((await ping('ssl-user', 'pass1234', '10.30.0.1')).error!.message, /Too many failed attempts/);
  assert.equal((await ping('ssl-user', 'pass1234', '10.30.0.2')).status, 'ok');
  // One IPv6 home (/64) counts as one address, for the account and in all.
  for (let i = 0; i < 10; i++) await ping('ssl-user', 'wrong', `2001:db8:30:1::${i + 1}`);
  assert.match((await ping('ssl-user', 'pass1234', '2001:db8:30:1::99')).error!.message, /Too many failed attempts/);
  for (let i = 0; i < _subsonicAuthCache.ipMax; i++) await ping(`nobody-${i}`, 'wrong', `2001:db8:30:2::${i + 1}`);
  assert.match((await ping('ssl-user', 'pass1234', '2001:db8:30:2::99')).error!.message, /Too many failed attempts/);
  assert.equal((await ping('ssl-user', 'pass1234', '2001:db8:30:3::1')).status, 'ok');
  _subsonicAuthCache.clear();
});

test('a failed sign-in costs one password check, whether the account exists or not', async () => {
  await createUser({ username: 'ssl-nopass' });
  const checks = await keyChecks();
  try {
    await ping('ssl-nobody', 'wrong', '10.30.1.1'); // the stand-in hash is made on first use
    for (const u of ['ssl-user', 'ssl-nobody', 'ssl-nopass']) {
      checks.count = 0;
      assert.equal((await ping(u, 'wrong', '10.30.1.1')).status, 'failed');
      assert.equal(checks.count, 1, u);
    }
  } finally {
    await checks.end();
    _subsonicAuthCache.clear();
  }
});

test('sign-ins that come together are checked in the order in which they came, whether the account exists or not', async () => {
  await ping('ssl-nobody', 'first', '10.30.1.2'); // the stand-in hash is made on first use
  const checks = await keyChecks();
  try {
    await Promise.all([ping('ssl-nobody', 'one', '10.30.1.2'), ping('ssl-user', 'two', '10.30.1.2'), ping('ssl-nobody', 'three', '10.30.1.2')]);
    assert.deepEqual(checks.checked, ['one', 'two', 'three']);
  } finally {
    await checks.end();
    _subsonicAuthCache.clear();
  }
});

test("getGenres and getScanStatus count only what the account may see", async () => {
  await createUser({ username: 'ssl-limited', password: 'pass1234', blockedTags: ['Barred'] } as never);
  db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'ssl-other', 'Other', 'music', '[]', now);
  await createUser({ username: 'ssl-one-lib', password: 'pass1234', libraryIds: ['ssl-lib'] });
  mk('ssl-g-1', 'track', { genres: JSON.stringify(['Barred', 'Only Barred']) });
  mk('ssl-g-2', 'track', { genres: JSON.stringify(['Open']) });
  mk('ssl-g-3', 'track', { library_id: 'ssl-other', genres: JSON.stringify(['Elsewhere']) });
  const as = async (u: string, method: string) => (await app.inject({ url: `/rest/${method}.view?u=${u}&p=pass1234&f=json&v=1.16.1&c=test` })).json()['subsonic-response'];
  const genres = async (u: string) => ((await as(u, 'getGenres')).genres.genre as { value: string; songCount: number }[]).map((g) => [g.value, g.songCount]);
  assert.deepEqual(await genres('ssl-user'), [['Barred', 1], ['Elsewhere', 1], ['Only Barred', 1], ['Open', 1]]);
  assert.deepEqual(await genres('ssl-limited'), [['Elsewhere', 1], ['Open', 1]]);
  assert.deepEqual(await genres('ssl-one-lib'), [['Barred', 1], ['Only Barred', 1], ['Open', 1]]);
  const count = async (u: string) => (await as(u, 'getScanStatus')).scanStatus.count as number;
  const all = db.get<{ n: number }>("SELECT COUNT(*) n FROM items WHERE type = 'track'")!.n;
  assert.deepEqual([await count('ssl-user'), await count('ssl-limited'), await count('ssl-one-lib')], [all, all - 1, all - 1]);
});

test('updatePlaylist keeps a name to 200 characters, as the Vibe apps do', async () => {
  const made = await body('createPlaylist', '&name=Mine');
  const id = made.playlist.id as string;
  assert.equal((await body('updatePlaylist', `&playlistId=${id}&name=${'n'.repeat(500)}`)).status, 'ok');
  assert.equal(db.get<{ title: string }>('SELECT title FROM items WHERE id = ?', id)!.title, 'n'.repeat(200));
  await body('updatePlaylist', `&playlistId=${id}&name=%20Road%20trip%20`);
  assert.equal((await body('getPlaylist', `&id=${id}`)).playlist.name, 'Road trip');
});
