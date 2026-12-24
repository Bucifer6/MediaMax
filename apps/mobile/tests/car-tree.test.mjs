// The car's music lists (src/car/tree.ts): Albums, Songs, Song radio and the phone's downloads, which play with no
// connection.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CarTree } from '../src/car/tree.ts';

const song = (id, extra = {}) => ({ id, type: 'track', title: `Song ${id}`, parentTitle: 'Album', grandparentTitle: 'Artist', userData: { lastPlayedAt: null }, ...extra });
const album = (id) => ({ id, type: 'album', title: `Album ${id}`, parentTitle: 'Artist', userData: {} });

/** A fake client: answers what the lists ask for, records the calls; `down` makes every request fail (no signal). */
function fakeApi({ down = false } = {}) {
  const calls = [];
  const fail = () => Promise.reject(new Error('Network request failed'));
  const api = {
    calls,
    image: () => null,
    libraries: () => (calls.push('libraries'), down ? fail() : Promise.resolve([{ id: 'm', type: 'music' }])),
    channels: () => (calls.push('channels'), down ? fail() : Promise.resolve({ items: [], total: 0 })),
    items: (q) => {
      calls.push(`items:${q.type}:${q.sort}`);
      if (down) return fail();
      if (q.type === 'album') return Promise.resolve({ items: [album('a1'), album('a2')] });
      if (q.sort === 'lastPlayed') return Promise.resolve({ items: [song('r1', { userData: { lastPlayedAt: '2026-12-10' } }), song('never')] });
      return Promise.resolve({ items: [song('s1'), song('s2')] });
    },
    genreFamilies: () => (calls.push('genreFamilies'), down ? fail() : Promise.resolve([{ family: 'Rock', songs: 40 }])),
    item: (id) => (calls.push(`item:${id}`), down ? fail() : Promise.resolve(song(id))),
  };
  return api;
}

const tree = (api, { downloads = [], status = 'signed-in' } = {}) =>
  new CarTree({ api, status, musicEnabled: true, player: () => ({ currentId: null, queue: [], index: 0 }), downloadedSongs: () => downloads });

test('the Music tab has Albums, Songs and Song radio; Downloads only once the phone has downloaded songs', async () => {
  const ids = async (t) => (await t.children('tab:music')).map((n) => n.id);
  const without = await ids(tree(fakeApi()));
  for (const id of ['music:albums', 'music:songs', 'music:songradio']) assert.ok(without.includes(id), id);
  assert.ok(!without.includes('music:downloads'));
  assert.ok((await ids(tree(fakeApi(), { downloads: [song('d1')] }))).includes('music:downloads'));
});

test('Albums opens each album; Songs plays from the picked song in its list', async () => {
  const t = tree(fakeApi());
  assert.deepEqual((await t.children('music:albums')).map((n) => [n.id, n.browsable]), [['album:a1', true], ['album:a2', true]]);
  const songs = await t.children('music:songs');
  const req = await t.resolvePlay(songs[1].id);
  assert.equal(req.kind, 'queue');
  assert.deepEqual([req.items.map((x) => x.id), req.index], [['s1', 's2'], 1]);
});

test('Song radio lists recently played songs; picking one starts a radio from it', async () => {
  const t = tree(fakeApi());
  const rows = await t.children('music:songradio');
  assert.deepEqual(rows.map((n) => n.id), ['radio:r1'], 'only songs that were played');
  assert.deepEqual(await t.resolvePlay('radio:r1'), { kind: 'radio', seed: { id: 'r1', title: 'Song r1' } });
});

test('Mood radio: seven moods, then one item per big genre; each starts a radio by mood or family', async () => {
  const t = tree(fakeApi());
  assert.ok((await t.children('tab:music')).some((n) => n.id === 'music:moodradio'));
  const rows = await t.children('music:moodradio');
  assert.equal(rows.length, 8);
  assert.ok(rows.slice(0, 7).every((n) => n.id.startsWith('moodradio:') && n.playable));
  assert.deepEqual(rows[7].id, 'familyradio:Rock');
  assert.deepEqual(await t.resolvePlay('moodradio:party'), { kind: 'radio', mood: 'party' });
  assert.deepEqual(await t.resolvePlay('familyradio:Rock'), { kind: 'radio', families: ['Rock'] });
  assert.deepEqual(await t.resolvePlay('moodradio:nope'), { kind: 'none' });
});

test('Mood radio still lists the moods when the genre list will not load', async () => {
  const api = fakeApi();
  api.genreFamilies = () => Promise.reject(new Error('down'));
  assert.equal((await tree(api).children('music:moodradio')).length, 7);
});

test('downloads list and play with no connection (no request at all)', async () => {
  const api = fakeApi({ down: true });
  const t = tree(api, { downloads: [song('d1'), song('d2')] });
  const rows = await t.children('music:downloads');
  const req = await t.resolvePlay(rows[1].id);
  assert.deepEqual([req.kind, req.items.map((x) => x.id), req.index], ['queue', ['d1', 'd2'], 1]);
  assert.deepEqual(api.calls, []);
});

test('with no connection the car still offers the downloads; without any it says it cannot reach the server', async () => {
  const roots = async (o) => (await tree(fakeApi({ down: true }), o).children('root')).map((n) => n.id);
  assert.deepEqual(await roots({ downloads: [song('d1')] }), ['msg:offline', 'music:downloads']);
  assert.deepEqual(await roots({ downloads: [song('d1')], status: 'offline' }), ['msg:offline', 'music:downloads']);
  assert.deepEqual(await roots({ status: 'offline' }), ['msg:offline']);
  await assert.rejects(tree(fakeApi({ down: true })).children('root'), /Network request failed/);
});

test('Home offers real music playlists, playable songs, downloads and recent listening', async () => {
  const api = fakeApi();
  api.playlists = async (scope, kind) => {
    assert.deepEqual([scope, kind], ['mine', 'music']);
    return [{ id: 'road', title: 'Road', type: 'playlist', playlistKind: 'music' }, { id: 'films', type: 'playlist', playlistKind: 'video' }];
  };
  const t = tree(api, { downloads: [song('d1')] });
  const rows = await t.children('tab:home');
  for (const id of ['music:playlists', 'music:songs', 'music:downloads', 'playlist:road']) assert.ok(rows.find((r) => r.id === id), id);
  assert.ok(!rows.find((r) => r.id === 'playlist:films'));
  const pick = rows.find((r) => r.title === 'Song s2');
  const play = await t.resolvePlay(pick.id);
  assert.equal(play.index, 1);
  assert.deepEqual(play.items.map((s) => s.id), ['s1', 's2']);
  assert.ok(rows.some((r) => r.title === 'Song r1'));
});

test('offline car folders use local art and play the saved order without calling the server', async () => {
  const api = fakeApi({ down: true });
  const tracks = [song('b'), song('a')];
  const env = { api, status: 'offline', musicEnabled: true, player: () => ({ currentId: null, queue: [], index: 0 }),
    downloadedSongs: () => tracks, cover: (id) => 'file:///downloads/' + id + '.poster.jpg',
    downloadedLists: () => [{ list: { id: 'road', type: 'playlist', title: 'Road' }, tracks }] };
  const t = new CarTree(env);
  const [folder] = await t.children('music:downloads');
  assert.equal(folder.id, 'saved:road');
  const rows = await t.children(folder.id);
  assert.equal(rows[0].artworkUrl, 'file:///downloads/b.poster.jpg');
  assert.deepEqual(await t.resolvePlay(rows[1].id), { kind: 'queue', items: tracks, index: 1 });
  assert.deepEqual(api.calls, []);
  const gated = new CarTree({ ...env, needsProfilePick: true });
  assert.deepEqual(await gated.children('music:downloads'), []);
  assert.deepEqual(await gated.children(folder.id), []);
});

test('a song that is in the queue twice: its row plays that row, not the first copy', async () => {
  const player = { currentId: 'a', index: 1, queue: [song('b'), song('a'), song('c'), song('b'), song('c')] };
  const t = new CarTree({ api: fakeApi(), status: 'signed-in', musicEnabled: true, player: () => player, downloadedSongs: () => [] });
  assert.deepEqual(await t.resolvePlay('q:3:b'), { kind: 'jump', index: 3 });
  assert.deepEqual(await t.resolvePlay('q:0:b'), { kind: 'jump', index: 0 });
  // The queue changed since the car drew its list: the copy still to come, else the one there is.
  assert.deepEqual(await t.resolvePlay('q:1:b'), { kind: 'jump', index: 3 });
  player.index = 4;
  assert.deepEqual(await t.resolvePlay('q:2:b'), { kind: 'jump', index: 0 });
  assert.deepEqual(await t.resolvePlay('q:2:gone'), { kind: 'jump', index: 2 }, 'as before: the row');
  assert.deepEqual(await t.resolvePlay('q:9:gone'), { kind: 'none' });
});
