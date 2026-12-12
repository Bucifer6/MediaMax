// Subsonic: search3 searches each kind on its own (songs aren't lost behind films) and pages it; starred items, a
// playlist and an artist's albums come whole (no paging in Subsonic); a list's songs are read in one go; f=jsonp
// wraps the answer in the callback; XML leaves out characters XML can't carry.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { createUser } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');

const now = new Date().toISOString();
db.insert('libraries', { id: 'sm-music', name: 'Music', type: 'music', paths: '[]', created_at: now });
db.insert('libraries', { id: 'sm-films', name: 'Films', type: 'movies', paths: '[]', created_at: now });
const mk = (id: string, library: string, type: string, title: string, extra: Record<string, unknown> = {}) =>
  db.insert('items', { id, library_id: library, type, title, sort_title: title.toLowerCase(), added_at: now, updated_at: now, ...extra });
const SONGS = 2100;
db.tx(() => {
  for (let i = 0; i < 120; i++) mk(`sm-film-${i}`, 'sm-films', 'movie', `Love Story ${i}`);
  mk('sm-artist', 'sm-music', 'artist', 'Band');
  mk('sm-album', 'sm-music', 'album', 'Album', { parent_id: 'sm-artist' });
  for (let i = 0; i < 10; i++) mk(`sm-love-${i}`, 'sm-music', 'track', `Love Song ${i}`, { parent_id: 'sm-album', grandparent_id: 'sm-artist', duration_ms: 200000 });
  for (let i = 0; i < SONGS; i++) {
    mk(`sm-t-${i}`, 'sm-music', 'track', `Track ${String(i).padStart(4, '0')}`, { parent_id: 'sm-album', grandparent_id: 'sm-artist', duration_ms: 1000 });
    db.insert('media', { id: `sm-m-${i}`, item_id: `sm-t-${i}`, path: `/music/t${i}.flac`, container: 'flac' });
  }
  mk('sm-odd', 'sm-music', 'track', 'Bad\u0001Tag\u001fSong', { parent_id: 'sm-album', grandparent_id: 'sm-artist' });
});
const created = await createUser({ username: 'smuser', password: 'pw-123456' });
const app = await buildApp();
after(() => app.close());
const get = (method: string, q = '', f = 'json') => app.inject({ method: 'GET', url: `/rest/${method}.view?u=smuser&p=pw-123456&f=${f}&v=1.16.1&c=test${q}` });
const body = async (method: string, q = '') => (await get(method, q)).json()['subsonic-response'];

test('search3 finds songs on a server full of films, and pages each kind', async () => {
  const r = (await body('search3', '&query=love&songCount=20')).searchResult3;
  assert.deepEqual(r.song.map((s: { title: string }) => s.title), Array.from({ length: 10 }, (_, i) => `Love Song ${i}`));
  const page = (await body('search3', '&query=love&songCount=4&songOffset=8')).searchResult3;
  assert.deepEqual(page.song.map((s: { title: string }) => s.title), ['Love Song 8', 'Love Song 9']);
  const none = (await body('search3', '&query=band&artistCount=0&albumCount=0')).searchResult3;
  assert.deepEqual([none.artist ?? [], none.album ?? []], [[], []]);
  assert.deepEqual((await body('search3', '&query=band&albumCount=0&songCount=0')).searchResult3.artist.map((a: { id: string }) => a.id), ['sm-artist']);
  // "%" is a character to find, not "anything".
  assert.deepEqual((await body('search3', '&query=%25&songCount=5')).searchResult3.song ?? [], []);
});

test('starred songs, a long playlist and their songs come whole, read in a few queries', async () => {
  db.tx(() => {
    for (let i = 0; i < 520; i++) db.run('INSERT INTO user_data (user_id, item_id, favorite) VALUES (?, ?, 1)', created.id, `sm-t-${i}`);
    db.insert('items', { id: 'sm-list', library_id: null, type: 'playlist', title: 'Big', sort_title: 'big', owner_id: created.id, playlist_kind: 'music', added_at: now, updated_at: now });
    for (let i = 0; i < SONGS; i++) db.run('INSERT INTO collection_items (collection_id, item_id, sort) VALUES (?, ?, ?)', 'sm-list', `sm-t-${i}`, i);
  });
  assert.equal((await body('getStarred2')).starred2.song.length, 520);
  const realGet = db.get.bind(db);
  let perSong = 0;
  (db as any).get = (sql: string, ...args: unknown[]) => {
    if (/FROM media WHERE item_id = \?/.test(sql)) perSong++;
    return realGet(sql, ...args);
  };
  try {
    const list = (await body('getPlaylist', '&id=sm-list')).playlist;
    assert.equal(list.songCount, SONGS);
    assert.equal(list.entry.length, SONGS);
    assert.equal(list.entry[SONGS - 1].title, `Track ${SONGS - 1}`);
    assert.equal(list.entry[5].suffix, 'flac');
    assert.equal(list.entry[5].path, 't5.flac');
  } finally {
    (db as any).get = realGet;
  }
  assert.equal(perSong, 0, 'no query per song');
  // Removing by index reaches songs past the first 2000.
  assert.equal((await body('updatePlaylist', `&playlistId=sm-list&songIndexToRemove=${SONGS - 1}`)).status, 'ok');
  assert.equal((await body('getPlaylist', '&id=sm-list')).playlist.songCount, SONGS - 1);
});

test('f=jsonp wraps the answer in the callback; a callback that is not a plain name gets plain JSON', async () => {
  const r = await get('ping', '&callback=cb.done', 'jsonp');
  assert.match(String(r.headers['content-type']), /application\/javascript/);
  assert.match(r.body, /^cb\.done\(\{"subsonic-response":\{"status":"ok"/);
  assert.match(r.body, /\}\);$/);
  const bad = await get('ping', `&callback=${encodeURIComponent('alert(1);x')}`, 'jsonp');
  assert.match(String(bad.headers['content-type']), /application\/json/);
  assert.equal(bad.json()['subsonic-response'].status, 'ok');
});

test('XML answers leave out characters XML 1.0 does not allow', async () => {
  const r = await get('getSong', '&id=sm-odd', 'xml');
  assert.equal(r.statusCode, 200);
  assert.doesNotMatch(r.body, /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/); // eslint-disable-line no-control-regex
  assert.match(r.body, /title="BadTagSong"/);
});
