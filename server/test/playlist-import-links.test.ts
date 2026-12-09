import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

type Handler = (req: http.IncomingMessage, u: URL, body: string) => { status?: number; body?: unknown; headers?: Record<string, string> } | undefined;
let handler: Handler = () => undefined;
const calls: { method: string; path: string; headers: http.IncomingHttpHeaders; body: string }[] = [];
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const u = new URL(req.url ?? '/', 'http://x');
    calls.push({ method: req.method ?? 'GET', path: u.pathname + u.search, headers: req.headers, body });
    const r = handler(req, u, body) ?? { status: 404, body: { error: 'nope' } };
    res.writeHead(r.status ?? 200, { 'content-type': 'application/json', ...(r.headers ?? {}) }).end(r.body === undefined ? '' : JSON.stringify(r.body));
  });
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
process.env.MEDIAMAX_DEEZER_API_BASE = `${BASE}/deezer`;
process.env.MEDIAMAX_DEEZER_LINK_BASE = `${BASE}/dlink`;
process.env.MEDIAMAX_YOUTUBE_WEB_BASE = BASE;
process.env.MEDIAMAX_YOUTUBE_API_BASE = `${BASE}/yt/v3`;
after(() => new Promise<void>((r) => server.close(() => r())));

const { readDeezerPlaylist } = await import('../src/services/playlistImport/deezer.ts');
const { readYouTubePlaylist, youTubeVideoTracks } = await import('../src/services/playlistImport/youtube.ts');
const { parsePlaylistLink: parseAny } = await import('../src/services/playlistImport/links.ts');
const { setProviderHttpOptions } = await import('../src/services/metadata/http.ts');
for (const id of ['deezer', 'deezerLink', 'youtubeWeb', 'youtube']) setProviderHttpOptions(id, { minIntervalMs: 0 });

const reset = (h: Handler) => {
  handler = h;
  calls.length = 0;
};

test('parsePlaylistLink: every accepted form and rejections', async () => {
  const p = parseAny;
  assert.deepEqual(await p('https://www.deezer.com/en/playlist/1234567'), { source: 'deezer', id: '1234567' });
  assert.deepEqual(await p('https://deezer.com/playlist/42'), { source: 'deezer', id: '42' });
  assert.deepEqual(await p('https://www.youtube.com/playlist?list=PLabc_-1'), { source: 'youtube', id: 'PLabc_-1' });
  assert.deepEqual(await p('https://music.youtube.com/playlist?list=OLAK5uy_x'), { source: 'youtube', id: 'OLAK5uy_x' });
  assert.deepEqual(await p('https://youtu.be/dQw4w9WgXcQ?list=PLxyz'), { source: 'youtube', id: 'PLxyz' });
  assert.deepEqual(await p('https://www.youtube.com/watch?v=abc&list=PLq'), { source: 'youtube', id: 'PLq' });
  assert.equal(await p('https://evil.example/playlist?list=x'), null);
  assert.equal(await p('https://evil.example/deezer.com/en/playlist/1'), null);
  assert.equal(await p('https://notyoutube.com/playlist?list=x'), null);
  assert.equal(await p('https://youtube.com.evil.example/playlist?list=x'), null);
  assert.equal(await p('https://www.youtube.com/playlist'), null);
  assert.equal(await p('ftp://www.deezer.com/en/playlist/1'), null);
  assert.equal(await p('not a url'), null);
});

test('parsePlaylistLink: Deezer short link follows one redirect, only to deezer.com', async () => {
  reset((_r, u) => {
    if (u.pathname === '/dlink/s/good') return { status: 302, headers: { location: 'https://www.deezer.com/us/playlist/777?utm=1' } };
    if (u.pathname === '/dlink/s/evil') return { status: 302, headers: { location: 'https://evil.example/en/playlist/1' } };
    if (u.pathname === '/dlink/s/none') return { status: 200, body: {} };
    return undefined;
  });
  // The stub base stands in for https://link.deezer.com.
  assert.deepEqual(await parseAny('https://link.deezer.com/s/good'), { source: 'deezer', id: '777' });
  assert.equal(await parseAny('https://link.deezer.com/s/evil'), null);
  assert.equal(await parseAny('https://link.deezer.com/s/none'), null);
  assert.equal(await parseAny('https://link.deezer.com.evil.example/s/good'), null);
});

const dzTrack = (n: number) => ({ id: 1000 + n, title: `Song ${n}`, duration: 200 + n, artist: { name: `Artist ${n}` }, album: { title: `Album ${n}` } });

test('Deezer: private playlist (error 800 and 403) -> bad request', async () => {
  const msg = /This Deezer playlist is private: make it public in Deezer, or upload an export file/;
  reset(() => ({ body: { error: { type: 'DataException', message: 'no data', code: 800 } } }));
  await assert.rejects(readDeezerPlaylist('5'), (e: any) => e.statusCode === 400 && msg.test(e.message));
  reset(() => ({ status: 403, body: { error: { code: 200 } } }));
  await assert.rejects(readDeezerPlaylist('5'), (e: any) => e.statusCode === 400 && msg.test(e.message));
});

test('Deezer: pages over two requests, 429 retried', async () => {
  let limited = false;
  reset((_r, u) => {
    if (u.pathname === '/deezer/playlist/9') return { body: { id: 9, title: 'Road trip', nb_tracks: 3 } };
    if (u.pathname === '/deezer/playlist/9/tracks') {
      if (!limited) {
        limited = true;
        return { status: 429, headers: { 'retry-after': '1' }, body: {} };
      }
      const idx = Number(u.searchParams.get('index') ?? 0);
      return { body: { data: idx === 0 ? [dzTrack(1), dzTrack(2)] : [dzTrack(3)], total: 3 } };
    }
    return undefined;
  });
  const t0 = Date.now();
  const pl = await readDeezerPlaylist('9');
  assert.ok(Date.now() - t0 >= 900);
  assert.equal(pl.id, '9');
  assert.equal(pl.name, 'Road trip');
  assert.deepEqual(pl.tracks.map((t) => t.key), ['1001', '1002', '1003']);
  assert.deepEqual(pl.tracks[0], { key: '1001', title: 'Song 1', artists: ['Artist 1'], album: 'Album 1', durationMs: 201000 });
  assert.equal(pl.truncated, undefined);
  assert.equal(calls.filter((c) => c.path.startsWith('/deezer/playlist/9/tracks')).length, 3);
});

const ytVideo = (id: string, title: string, by = 'Some Channel', secs = '180') => ({
  playlistVideoRenderer: { videoId: id, title: { runs: [{ text: title }] }, shortBylineText: { runs: [{ text: by }] }, lengthSeconds: secs },
});
const ytPage1 = () => ({
  metadata: { playlistMetadataRenderer: { title: 'My YT list' } },
  contents: { x: { playlistVideoListRenderer: { contents: [
    ytVideo('v1', 'Adele - Hello (Official Music Video)', 'AdeleVEVO', '295'),
    ytVideo('v2', '[Deleted video]', ''),
    ytVideo('v3', 'Hello', 'Adele - Topic', '200'),
    { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'TOK2' } } } },
  ] } } },
});
const ytPage2 = () => ({
  onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: [
    ytVideo('v4', 'Private video', ''),
    ytVideo('v5', 'Song Five', 'Band'),
  ] } }],
});

test('YouTube keyless: first page + continuation, titles cleaned, deleted/private skipped', async () => {
  reset((_r, u, body) => {
    if (u.pathname === '/youtubei/v1/browse') {
      const j = JSON.parse(body);
      if (j.browseId) { assert.equal(j.browseId, 'VLPL1'); assert.equal(j.context.client.clientName, 'WEB'); return { body: ytPage1() }; }
      assert.equal(j.continuation, 'TOK2');
      return { body: ytPage2() };
    }
    return undefined;
  });
  const pl = await readYouTubePlaylist('PL1', {});
  assert.equal(pl.id, 'PL1');
  assert.equal(pl.name, 'My YT list');
  assert.deepEqual(pl.tracks.map((t) => t.key), ['v1', 'v3', 'v5']);
  assert.equal(pl.tracks[0].title, 'Hello');
  assert.deepEqual(pl.tracks[0].artists, ['Adele']);
  assert.equal(pl.tracks[0].durationMs, 295000);
  assert.deepEqual(pl.tracks[1].artists, ['Adele']);
  assert.equal(calls.length, 2);
});

test('YouTube keyless: lockupViewModel entries are read', async () => {
  reset(() => ({ body: { metadata: { playlistMetadataRenderer: { title: 'L' } }, a: { playlistVideoListRenderer: { contents: [
    { lockupViewModel: { contentId: 'lk1', contentType: 'LOCKUP_CONTENT_TYPE_VIDEO', metadata: { lockupMetadataViewModel: { title: { content: 'Artist - Tune' },
      metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: 'Chan' } }] }] } } } } } },
  ] } } } }));
  const pl = await readYouTubePlaylist('PL2', {});
  assert.deepEqual(pl.tracks.map((t) => [t.key, t.title, t.artists]), [['lk1', 'Tune', ['Artist']]]);
});

const dataApi = (u: URL) => {
  if (u.pathname === '/yt/v3/playlists') return { body: { items: [{ snippet: { title: 'Data list' } }] } };
  if (u.pathname === '/yt/v3/playlistItems') {
    const tok = u.searchParams.get('pageToken');
    const item = (id: string, title: string, ch: string) => ({ snippet: { title, videoOwnerChannelTitle: ch, resourceId: { videoId: id } } });
    return tok ? { body: { items: [item('d3', 'Third', 'Z')] } } : { body: { items: [item('d1', 'Cher - Believe', 'CherVEVO'), item('d2', 'Private video', '')], nextPageToken: 'P2' } };
  }
  if (u.pathname === '/yt/v3/videos') {
    const ids = (u.searchParams.get('id') ?? '').split(',');
    return { body: { items: ids.map((id) => ({ id, snippet: { title: `T ${id}`, channelTitle: 'Ch' }, contentDetails: { duration: 'PT1H2M3S' } })) } };
  }
  return undefined;
};

test('YouTube: unrecognised keyless shape -> Data API when apiKey set, UpstreamError otherwise', async () => {
  reset((_r, u) => (u.pathname === '/youtubei/v1/browse' ? { body: { weird: true } } : dataApi(u)));
  await assert.rejects(readYouTubePlaylist('PL3', {}), (e: any) => e.statusCode === 502 && /YouTube/.test(e.message));
  const pl = await readYouTubePlaylist('PL3', { apiKey: 'KEY1' });
  assert.equal(pl.name, 'Data list');
  assert.deepEqual(pl.tracks.map((t) => t.key), ['d1', 'd3']);
  assert.equal(pl.tracks[0].title, 'Believe');
  assert.deepEqual(pl.tracks[0].artists, ['Cher']);
  assert.equal(pl.tracks[0].durationMs, 3723000);
  assert.ok(calls.some((c) => c.path.startsWith('/yt/v3/playlistItems') && c.path.includes('key=KEY1')));
});

test('YouTube: keyless HTTP error with apiKey falls back; accessToken goes straight to Data API with Bearer', async () => {
  reset((_r, u) => (u.pathname === '/youtubei/v1/browse' ? { status: 400, body: {} } : dataApi(u)));
  const pl = await readYouTubePlaylist('PL4', { apiKey: 'K' });
  assert.equal(pl.tracks.length, 2);
  reset((_r, u) => dataApi(u));
  const pl2 = await readYouTubePlaylist('PL4', { accessToken: 'TOK' });
  assert.equal(pl2.tracks.length, 2);
  assert.ok(!calls.some((c) => c.path.startsWith('/youtubei')));
  assert.ok(calls.every((c) => c.headers.authorization === 'Bearer TOK'));
});

test('YouTube keyless: 429 with Retry-After is retried and succeeds', async () => {
  let n = 0;
  reset((_r, u) => {
    if (u.pathname !== '/youtubei/v1/browse') return undefined;
    if (n++ === 0) return { status: 429, headers: { 'retry-after': '1' }, body: {} };
    return { body: { metadata: { playlistMetadataRenderer: { title: 'R' } }, a: { playlistVideoListRenderer: { contents: [ytVideo('r1', 'A - B')] } } } };
  });
  const pl = await readYouTubePlaylist('PL5', {});
  assert.equal(pl.tracks.length, 1);
  assert.equal(n, 2);
});

test('YouTube: playlists are capped at 10,000 tracks', async () => {
  reset((_r, _u, body) => {
    const j = JSON.parse(body);
    const start = j.continuation ? Number(j.continuation) : 0;
    const items: any[] = Array.from({ length: 5000 }, (_, i) => ytVideo(`c${start + i}`, `S${start + i}`));
    items.push({ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: String(start + 5000) } } } });
    return { body: { metadata: { playlistMetadataRenderer: { title: 'Big' } }, a: { playlistVideoListRenderer: { contents: items } } } };
  });
  const pl = await readYouTubePlaylist('PLBIG', {});
  assert.equal(pl.tracks.length, 10000);
  assert.equal(pl.truncated, true);
  assert.equal(calls.length, 2);
});

test('youTubeVideoTracks: keyless oEmbed skips unavailable, keeps order', async () => {
  reset((_r, u) => {
    if (u.pathname !== '/oembed') return undefined;
    const id = new URL(u.searchParams.get('url')!).searchParams.get('v');
    if (id === 'gone') return { status: 404, body: {} };
    if (id === 'priv') return { status: 401, body: {} };
    return { body: { title: id === 'a' ? 'Adele - Hello' : 'Plain', author_name: 'Chan' } };
  });
  const t = await youTubeVideoTracks(['a', 'gone', 'priv', 'b'], {});
  assert.deepEqual(t.map((x) => x.key), ['a', 'b']);
  assert.equal(t[0].title, 'Hello');
  assert.deepEqual(t[0].artists, ['Adele']);
  assert.equal(t[0].durationMs ?? null, null);
  assert.deepEqual(t[1].artists, ['Chan']);
});

test('youTubeVideoTracks: Data API in batches of 50 with durations', async () => {
  reset((_r, u) => {
    if (u.pathname !== '/yt/v3/videos') return undefined;
    const ids = (u.searchParams.get('id') ?? '').split(',');
    return { body: { items: ids.filter((i) => i !== 'v7').map((id) => ({ id, snippet: { title: `Art - ${id}`, channelTitle: 'C' }, contentDetails: { duration: 'PT3M5S' } })) } };
  });
  const ids = Array.from({ length: 120 }, (_, i) => `v${i}`);
  const t = await youTubeVideoTracks(ids, { apiKey: 'K' });
  assert.equal(calls.length, 3);
  assert.equal(t.length, 119);
  assert.equal(t[0].durationMs, 185000);
  assert.ok(!t.some((x) => x.key === 'v7'));
  reset((_r, u) => dataApi(u));
  await youTubeVideoTracks(['q'], { accessToken: 'T' });
  assert.equal(calls[0].headers.authorization, 'Bearer T');
});

test('parsePlaylistLink: crafted hosts and schemes are rejected', async () => {
  for (const u of ['https://deezer.com@evil.com/playlist/1', 'https://evildeezer.com/playlist/1', 'https://deezer.com.evil.com/playlist/1',
    'javascript:alert(1)', 'https://www.youtube.com.evil.com/playlist?list=PLx', 'https://evilyoutu.be/x?list=PLx']) {
    assert.equal(await parseAny(u), null, u);
  }
  reset((_r, u) => {
    if (u.pathname === '/dlink/s/chain') return { status: 302, headers: { location: 'https://link.deezer.com/s/other' } };
    if (u.pathname === '/dlink/s/js') return { status: 302, headers: { location: 'javascript:alert(1)' } };
    if (u.pathname === '/dlink/s/at') return { status: 302, headers: { location: 'https://deezer.com@evil.com/en/playlist/1' } };
    return undefined;
  });
  for (const p of ['chain', 'js', 'at']) assert.equal(await parseAny(`https://link.deezer.com/s/${p}`), null, p);
  assert.equal(calls.length, 3);
});

test('YouTube keyless: a self-referencing continuation terminates', async () => {
  reset(() => ({ body: { metadata: { playlistMetadataRenderer: { title: 'Loop' } }, a: { playlistVideoListRenderer: { contents: [
    ytVideo('l1', 'A - B'), { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'SAME' } } } }] } } } }));
  const pl = await readYouTubePlaylist('PLLOOP', {});
  assert.equal(pl.tracks.length, 2);
  assert.ok(calls.length <= 4);
  // Distinct tokens that never yield tracks stop after a few empty pages.
  let n = 0;
  reset((_r, _u, body) => ({ body: JSON.parse(body).browseId
    ? { metadata: { playlistMetadataRenderer: { title: 'E' } }, a: { playlistVideoListRenderer: { contents: [ytVideo('e1', 'X - Y'), { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 't0' } } } }] } } }
    : { onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: [{ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: `t${++n}` } } } }] } }] } }));
  const pl2 = await readYouTubePlaylist('PLEMPTY', {});
  assert.equal(pl2.tracks.length, 1);
  assert.ok(calls.length <= 5);
});

test('youTubeVideoTracks: per-video failures are skipped; all failing is an UpstreamError', async () => {
  reset((_r, u) => {
    if (u.pathname !== '/oembed') return undefined;
    const id = new URL(u.searchParams.get('url')!).searchParams.get('v');
    if (id === 'bad') return { status: 400, body: {} };
    return { body: { title: 'Fine', author_name: 'C' } };
  });
  assert.deepEqual((await youTubeVideoTracks(['a', 'bad', 'b'], {})).map((t) => t.key), ['a', 'b']);
  reset(() => ({ status: 400, body: {} }));
  assert.deepEqual(await youTubeVideoTracks(['x', 'y'], {}), []);
  reset(() => ({ status: 500, body: {} }));
  await assert.rejects(youTubeVideoTracks(['x'], {}), (e: any) => e.statusCode === 502 && /YouTube/.test(e.message));
  // Data API: one failing batch is skipped.
  reset((_r, u) => {
    const ids = (u.searchParams.get('id') ?? '').split(',');
    if (ids[0] === 'v0') return { status: 400, body: {} };
    return { body: { items: ids.map((id) => ({ id, snippet: { title: id, channelTitle: 'C' }, contentDetails: { duration: 'PT1M' } })) } };
  });
  const t = await youTubeVideoTracks(Array.from({ length: 60 }, (_, i) => `v${i}`), { apiKey: 'K' });
  assert.equal(t.length, 10);
});

test('YouTube Data API: truncated when the last page overflows the cap', async () => {
  reset((_r, u) => {
    if (u.pathname === '/yt/v3/playlists') return { body: { items: [{ snippet: { title: 'Huge' } }] } };
    if (u.pathname === '/yt/v3/playlistItems') {
      const tok = Number(u.searchParams.get('pageToken') ?? 0);
      // 50-item pages up to 9,950 items, then a 60-item final page without a token (10,010 in all).
      const last = tok === 9950;
      const items = Array.from({ length: last ? 60 : 50 }, (_, i) => ({ snippet: { title: `T${tok + i}`, resourceId: { videoId: `h${tok + i}` } } }));
      return { body: { items, nextPageToken: last ? undefined : String(tok + 50) } };
    }
    return { body: { items: [] } };
  });
  const pl = await readYouTubePlaylist('PLH', { accessToken: 'T' });
  assert.equal(pl.tracks.length, 10000);
  assert.equal(pl.truncated, true);
});
