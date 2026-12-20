// Plugin search providers: results in Search played like library items (songs in the music player, films and live
// channels in the video player). Permission, kinds, cleaning, user-bound tokens, POST /sources/start as a normal
// play session, reopening a remembered result by ref, play(id) on demand, and the HLS proxy (playlist rewrite).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const { createUser, getUser, issueToken } = await import('../src/services/auth.ts');
const src = await import('../src/services/sources.ts');
const { buildApp } = await import('../src/app.ts');

let playCalls = 0;
const media = http.createServer((req, res) => {
  if (req.url === '/live/index.m3u8') {
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
    return res.end('#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXTINF:4,\nseg1.ts\n#EXTINF:4,\nhttp://example.invalid/seg2.ts\n');
  }
  if (req.url === '/live/seg1.ts') {
    res.writeHead(200, { 'Content-Type': 'video/mp2t' });
    return res.end(Buffer.alloc(188, 0x47));
  }
  const body = Buffer.alloc(500, 3);
  res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': body.length });
  res.end(body);
});

let base = '';
let allowed: ReturnType<typeof getUser>;
let viewer: ReturnType<typeof getUser>;
const regs: (() => void)[] = [];

before(async () => {
  await new Promise<void>((r) => media.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(media.address() as AddressInfo).port}`;
  viewer = getUser((await createUser({ username: 'ss-viewer', password: 'pass1234' })).id);
  allowed = getUser((await createUser({ username: 'ss-allowed', password: 'pass1234', allowExternalSources: true })).id);
  const music = src.sourcesContext('test.music');
  music.api.registerSearchProvider({
    id: 'tunes', name: 'Tunes', kinds: ['track', 'channel'], allowPrivateUrls: true,
    search: async (q) => (q.text.startsWith('discover-only') && q.scope !== 'discover' ? [] : [
      { id: 'song-1', kind: 'track', title: `${q.text} song`, artist: 'Band', album: 'LP', durationMs: 200000, posterUrl: 'https://art/1.jpg' },
      { id: 'song-2', kind: 'track', title: 'Direct', url: `${base}/direct.mp3`, posterUrl: 'http://insecure/2.jpg' },
      { id: 'tv-1', kind: 'channel', title: 'News', url: `${base}/live/index.m3u8` },
      { id: 'bad', kind: 'podcast', title: 'Wrong kind' } as never,
      { id: '', kind: 'track', title: 'No id' },
    ].filter((r) => q.kinds.includes(r.kind as never) || r.kind === 'podcast')),
    play: async (id) => {
      playCalls++;
      return id === 'song-1' ? { url: `${base}/song-1.mp3` } : null;
    },
    item: async (id) => (id === 'song-1' ? { id, kind: 'track', title: 'Reopened song', durationMs: 200000 } : null),
    browse: async (q) => [
      {
        id: 'trending', title: 'Trending',
        results: [
          { id: 'song-1', kind: 'track', title: 'Hit', artist: 'Band', posterUrl: 'https://art/1.jpg' },
          { id: 'tv-1', kind: 'channel', title: 'News', url: `${base}/live/index.m3u8` },
          { id: '', kind: 'track', title: 'No id' },
        ].filter((r) => q.kinds.includes(r.kind as never)).slice(0, q.limit),
      },
      { id: 'bad id!', title: 'Bad id', results: [{ id: 's', kind: 'track', title: 'x' }] },
      { id: 'empty', title: 'Nothing playable', results: [] },
    ],
  });
  const broken = src.sourcesContext('test.broken-search');
  broken.api.registerSearchProvider({ id: 'b', name: 'Broken', kinds: ['movie'], search: async () => { throw new Error('down'); } });
  regs.push(music.unregister, broken.unregister);
});
after(() => {
  regs.forEach((u) => u());
  media.close();
});

test('search: only allowed users; invalid results dropped; kinds filter; failing provider reported; no URL leaks', async () => {
  await assert.rejects(() => src.searchSources(viewer, 'x', []), /not turned on external sources/);
  await assert.rejects(() => src.searchSources({ ...allowed, isKids: true }, 'x', []), /Kids/);
  const r = await src.searchSources(allowed, 'blue', []);
  assert.deepEqual(r.results.map((x) => x.title), ['blue song', 'Direct', 'News']);
  assert.deepEqual(r.errors, [{ provider: 'Broken', message: 'down' }]);
  const song = r.results[0];
  assert.equal(song.ref, 'test.music:tunes:song-1');
  assert.equal(song.subtitle, 'Band');
  assert.equal(song.album, 'LP');
  assert.equal(r.results[1].posterUrl, null, 'only https artwork');
  assert.equal(r.results[2].live, true, 'channels are live');
  assert.ok(!JSON.stringify(r).includes(base));
  const tracks = await src.searchSources(allowed, 'blue', ['track']);
  assert.deepEqual(tracks.results.map((x) => x.kind), ['track', 'track']);
  assert.deepEqual(tracks.errors, [], 'a provider without the kind is not asked');
});

test('POST /sources/start: a play session like a library item; play(id) only when played; reopen by ref', async () => {
  const app = await buildApp();
  const token = issueToken(allowed.id, { deviceId: 'ss-d', deviceName: 't', platform: 'web' }).token;
  const auth = { authorization: `Bearer ${token}` };
  const r = await src.searchSources(allowed, 'blue', ['track']);
  const before = playCalls;
  const start = await app.inject({ method: 'POST', url: '/api/v1/sources/start', headers: auth, payload: { token: r.results[0].token, startMs: 5000 } });
  assert.equal(start.statusCode, 200, start.body);
  const pi = start.json();
  assert.equal(playCalls, before + 1);
  assert.ok(pi.sessionId);
  assert.equal(pi.isHls, false);
  assert.equal(pi.mimeType, 'audio/mpeg');
  assert.equal(pi.startMs, 5000);
  assert.equal(pi.durationMs, 200000);
  assert.equal(pi.posterUrl, 'https://art/1.jpg');
  assert.match(pi.url, /^\/api\/v1\/sources\/play\/[\w-]+\?token=/);
  const bytes = await app.inject({ method: 'GET', url: pi.url });
  assert.equal(bytes.statusCode, 200);
  assert.equal(bytes.rawPayload.length, 500);
  const stop = await app.inject({ method: 'DELETE', url: `/api/v1/playback/sessions/${pi.sessionId}`, headers: auth });
  assert.equal(stop.statusCode, 200);
  // An unknown token with a ref: found again (from memory here).
  const again = await app.inject({ method: 'POST', url: '/api/v1/sources/start', headers: auth, payload: { token: 'expired', ref: r.results[0].ref } });
  assert.equal(again.statusCode, 200, again.body);
  assert.notEqual(again.json().sourceToken, 'expired');
  const gone = await app.inject({ method: 'POST', url: '/api/v1/sources/start', headers: auth, payload: { ref: 'test.music:tunes:nope' } });
  assert.equal(gone.statusCode, 404);
  const other = await app.inject({ method: 'POST', url: '/api/v1/sources/start', headers: { authorization: `Bearer ${issueToken(viewer.id, { deviceId: 'ss-v', deviceName: 't', platform: 'web' }).token}` }, payload: { ref: r.results[0].ref } });
  assert.equal(other.statusCode, 403);
  await app.close();
});

test('HLS: playlists are rewritten to the proxy (segments, keys), absolute and relative URIs alike', async () => {
  const app = await buildApp();
  const token = issueToken(allowed.id, { deviceId: 'ss-h', deviceName: 't', platform: 'web' }).token;
  const r = await src.searchSources(allowed, 'news', ['channel']);
  const start = await app.inject({ method: 'POST', url: '/api/v1/sources/start', headers: { authorization: `Bearer ${token}` }, payload: { token: r.results[0].token, startMs: 9000 } });
  const pi = start.json();
  assert.equal(pi.isHls, true);
  assert.equal(pi.startMs, 0, 'live: no start position');
  assert.equal(pi.durationMs, null);
  const list = await app.inject({ method: 'GET', url: pi.url });
  assert.equal(list.statusCode, 200);
  assert.match(String(list.headers['content-type']), /mpegurl/);
  assert.ok(!list.body.includes(base) && !list.body.includes('example.invalid'), 'no source URL reaches the player');
  const lines = list.body.split('\n').filter((l) => l && !l.startsWith('#'));
  assert.equal(lines.length, 2);
  assert.match(list.body, /URI="\/api\/v1\/sources\/hls\/[\w-]+\/0\?token=/);
  const seg = await app.inject({ method: 'GET', url: lines[0] });
  assert.equal(seg.statusCode, 200);
  assert.equal(seg.headers['content-type'], 'video/mp2t');
  assert.equal(seg.rawPayload.length, 188);
  assert.equal((await app.inject({ method: 'GET', url: lines[0].replace(/\/\d+\?/, '/999?') })).statusCode, 404);
  await app.close();
});

test('rewritePlaylist keeps tags and drops non-http URIs', () => {
  const out = src.rewritePlaylist('#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\nchunk.m4s\nfile:///etc/passwd\n', 'https://cdn/a/b.m3u8', (u) => `P(${u})`);
  assert.equal(out, '#EXTM3U\n#EXT-X-MAP:URI="P(https://cdn/a/init.mp4)"\nP(https://cdn/a/chunk.m4s)\n#\n');
});

test('browse rows (Discover → Music): cleaned, playable, per kind; search kinds in system info', async () => {
  await assert.rejects(() => src.browseSources(viewer, 'track'), /not turned on external sources/);
  const rows = await src.browseSources(allowed, 'track');
  // The bad row id and the empty row are dropped; only songs stay in a track row.
  assert.deepEqual(rows.map((r) => [r.id, r.title, r.providerName]), [['test.music:tunes:trending', 'Trending', 'Tunes']]);
  assert.deepEqual(rows[0].results.map((x) => [x.ref, x.kind, x.subtitle]), [['test.music:tunes:song-1', 'track', 'Band']]);
  assert.ok(rows[0].results[0].token, 'playable like a search result');
  assert.deepEqual((await src.browseSources(allowed, 'channel'))[0].results.map((x) => x.title), ['News']);
  assert.deepEqual(await src.browseSources(allowed, 'movie'), [], 'the movie provider has no browse');
  assert.deepEqual(await src.browseSources(allowed, 'podcast' as never), []);
  assert.deepEqual(src.searchKinds(), ['track', 'movie', 'channel']);

  const app = await buildApp();
  try {
    const info = (await app.inject({ method: 'GET', url: '/api/v1/system/info' })).json();
    assert.deepEqual(info.sourceSearchKinds, ['track', 'movie', 'channel']);
    const { token } = issueToken(allowed.id, { name: 't' });
    const res = await app.inject({ method: 'GET', url: '/api/v1/sources/browse?kind=track&limit=5', headers: { authorization: `Bearer ${token}` } });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json()[0].results[0].title, 'Hit');
    assert.ok(!res.body.includes(base), 'no stream URLs leak');
    // A plugin that keeps out of ordinary searches still answers a search made inside Discover.
    const plain = await app.inject({ method: 'GET', url: '/api/v1/sources/search?q=discover-only&kinds=track', headers: { authorization: `Bearer ${token}` } });
    assert.deepEqual(plain.json().results, []);
    const inDiscover = await app.inject({ method: 'GET', url: '/api/v1/sources/search?q=discover-only&kinds=track&scope=discover', headers: { authorization: `Bearer ${token}` } });
    assert.equal(inDiscover.json().results[0].title, 'discover-only song');
  } finally {
    await app.close();
  }
});
