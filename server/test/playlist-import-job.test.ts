// Playlist transfer, end to end through the HTTP API: a user uploads an export file (or signs in / pastes a link), ticks
// playlists and imports them; matched songs become a normal playlist, missing ones are reported; importing the same
// playlist again tops up the playlist it made before.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { PlaylistImportJob, ServerEvent } from '@mediamax/shared';

/* --------------------------------- stub --------------------------------- */

const tokenCalls: string[] = [];
/** Extra playlists in the Spotify listing, and what to do when the stub serves a page of one of them. */
let spExtra: { id: string; name: string }[] = [];
let onSpPage: (id: string) => void = () => undefined;
const oembedCalls: string[] = [];
/** The next oEmbed lookup of 'vid-busy' is turned away (429, Retry-After: 1 s). */
let busyOnce = false;
/** Video ids asked of the YouTube Data API (/videos). */
const dataApiIds: string[] = [];
/** A YouTube playlist page that answers only once `releaseSlow` is called (a link that takes long to read). */
let releaseSlow: () => void = () => undefined;
let slowGate: Promise<void> = Promise.resolve();
let slowStarted: () => void = () => undefined;
let slowSeen: Promise<void> = Promise.resolve();
const holdSlow = () => {
  slowGate = new Promise((r) => (releaseSlow = r));
  slowSeen = new Promise((r) => (slowStarted = r));
};
const stub = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const u = new URL(req.url ?? '/', 'http://x');
    const send = (status: number, data: unknown) => void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
    if (u.pathname === '/spaccounts/api/token' && req.method === 'POST') {
      tokenCalls.push(body);
      return new URLSearchParams(body).get('code') === 'good-code' ? send(200, { access_token: 'sp-token', token_type: 'Bearer', expires_in: 3600 }) : send(400, { error: 'invalid_grant' });
    }
    if (u.pathname === '/ytweb/youtubei/v1/browse' && body.includes('VLslowlist')) {
      slowStarted();
      return void slowGate.then(() => send(200, {
        metadata: { playlistMetadataRenderer: { title: 'Slow list' } },
        contents: [{ playlistVideoListRenderer: { contents: [{ playlistVideoRenderer: { videoId: 'v1', title: { runs: [{ text: 'Alpha - One' }] }, shortBylineText: { runs: [{ text: 'Alpha' }] }, lengthSeconds: '200' } }] } }],
      }));
    }
    if (u.pathname === '/spapi/v1/me') return send(200, { id: 'sp-me' });
    if (u.pathname === '/spapi/v1/me/tracks') return send(403, { error: { status: 403, message: 'Forbidden' } });
    if (u.pathname === '/spapi/v1/me/playlists') {
      const items = [{ id: 'gym1', name: 'Gym Mix', owner: { id: 'sp-me' }, items: { total: 2 } }, ...spExtra.map((p) => ({ ...p, owner: { id: 'sp-me' }, items: { total: 1 } }))];
      return send(200, { total: items.length, items });
    }
    const spItems = /^\/spapi\/v1\/playlists\/(\w+)\/items$/.exec(u.pathname);
    if (spItems && spExtra.some((p) => p.id === spItems[1])) {
      onSpPage(spItems[1]);
      const item = { id: 'sp1', type: 'track', name: 'One', artists: [{ name: 'Alpha' }], album: { name: 'A1' }, duration_ms: 200_000, is_local: false };
      return send(200, { items: [{ item }], total: 1, offset: 0, limit: 100 });
    }
    if (u.pathname === '/spapi/v1/playlists/gym1/items') return send(500, { error: { status: 500, message: 'oops' } });
    if (u.pathname === '/ytapi/videos') {
      dataApiIds.push(...(u.searchParams.get('id') ?? '').split(','));
      return send(200, { items: [] });
    }
    if (u.pathname === '/ytweb/oembed') {
      const v = new URL(u.searchParams.get('url') ?? '').searchParams.get('v');
      oembedCalls.push(v ?? '');
      if (v === 'vid-broken') return send(500, {});
      if (v === 'vid-busy' && busyOnce) {
        busyOnce = false;
        return void res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '1' }).end('{}');
      }
      if (v === 'vid-busy') return send(200, { title: 'Beta - Two (Official Video)', author_name: 'BetaVEVO' });
      if (v === 'vid-one') return send(200, { title: 'Alpha - One (Official Video)', author_name: 'AlphaVEVO' });
      if (v === 'vid-three') return send(200, { title: 'Three', author_name: 'Gamma - Topic' });
      return send(404, {});
    }
    send(404, { error: 'nope' });
  });
});
await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
process.env.MEDIAMAX_SPOTIFY_ACCOUNTS_API_BASE = `${BASE}/spaccounts`;
process.env.MEDIAMAX_SPOTIFY_API_BASE = `${BASE}/spapi`;
process.env.MEDIAMAX_YOUTUBE_WEB_BASE = `${BASE}/ytweb`;
process.env.MEDIAMAX_YOUTUBE_API_BASE = `${BASE}/ytapi`;

const { db } = await import('../src/db.ts');
const auth = await import('../src/services/auth.ts');
const profiles = await import('../src/services/profiles.ts');
const { updateSettings } = await import('../src/services/settings.ts');
const { events } = await import('../src/services/events.ts');
const { setProviderHttpOptions, holdWaitLimits } = await import('../src/services/metadata/http.ts');
const si = await import('../src/services/playlistImport/signin.ts');
const job = await import('../src/services/playlistImport/index.ts');
const { _longestSlice, _resetLongestSlice } = await import('../src/services/playlistImport/pace.ts');
const { buildApp } = await import('../src/app.ts');
for (const id of ['spotifyAccounts', 'spotify', 'youtubeWeb', 'youtube']) setProviderHttpOptions(id, { minIntervalMs: 0 });
const app = await buildApp();
after(async () => {
  await app.close();
  await new Promise<void>((r) => stub.close(() => r()));
});

updateSettings({
  publicUrl: 'https://media.example',
  playlistImport: {
    enabled: true,
    spotify: { clientId: 'sp-client', clientSecret: null },
    tidal: { clientId: 'td-client', clientSecret: null },
    google: { clientId: null, clientSecret: null, apiKey: null },
  },
} as any);

/* ------------------------------- library ------------------------------- */

const now = new Date().toISOString();
const lib = (id: string) => db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', id, id, 'music', '[]', now);
function ensure(row: Record<string, unknown>) {
  if (!db.get('SELECT 1 FROM items WHERE id = ?', row.id)) db.insert('items', { sort_title: row.title, added_at: now, updated_at: now, ...row });
}
function track(id: string, libId: string, title: string, artist: string, album: string, secs = 200) {
  const artistId = `${libId}:ar:${artist}`;
  const albumId = `${libId}:al:${artist}:${album}`;
  ensure({ id: artistId, library_id: libId, type: 'artist', title: artist });
  ensure({ id: albumId, library_id: libId, type: 'album', title: album, parent_id: artistId });
  db.insert('items', {
    id, library_id: libId, type: 'track', title, sort_title: title, parent_id: albumId, grandparent_id: artistId, duration_ms: secs * 1000,
    path: `/music/${id}.flac`, extra: JSON.stringify({ tags: { artist, title, album } }), added_at: now, updated_at: now,
  });
  db.run('INSERT INTO track_artists (track_id, position, name, artist_id, mbid, join_phrase) VALUES (?, ?, ?, ?, ?, ?)', id, 0, artist, null, null, '');
}
lib('pij-a');
lib('pij-other');
track('t-one', 'pij-a', 'One', 'Alpha', 'A1');
track('t-two', 'pij-a', 'Two', 'Beta', 'B1');
track('t-three', 'pij-a', 'Three', 'Gamma', 'C1');
track('t-fix-live', 'pij-a', 'Fix You (Live)', 'Coldplay', 'Live 2012');
track('t-hidden', 'pij-other', 'Hidden', 'Omega', 'O1');

const ana = await auth.createUser({ username: 'pij-ana', password: 'pass1234', libraryIds: ['pij-a'] });
const bob = await auth.createUser({ username: 'pij-bob', password: 'pass1234', libraryIds: ['pij-a'] });
const cat = await auth.createUser({ username: 'pij-cat', password: 'pass1234' });
const dan = await auth.createUser({ username: 'pij-dan', password: 'pass1234' });
const eve = await auth.createUser({ username: 'pij-eve', password: 'pass1234' });
const fay = await auth.createUser({ username: 'pij-fay', password: 'pass1234' });
const gus = await auth.createUser({ username: 'pij-gus', password: 'pass1234' });
const hal = await auth.createUser({ username: 'pij-hal', password: 'pass1234' });
lib('pij-hostile');
const ivy = await auth.createUser({ username: 'pij-ivy', password: 'pass1234', libraryIds: ['pij-hostile'] });
const admin = await auth.createUser({ username: 'pij-admin', password: 'pass1234', isAdmin: true });
const kidProfile = await profiles.createProfile(auth.getUser(ana.id)!, ana.id, { displayName: 'Kiddo', isKids: true });

const dev = (id: string) => ({ deviceId: id, deviceName: 'test', platform: 'web' as const });
const tok = (u: { id: string }) => auth.issueToken(u.id, dev(`dev-${u.id}`)).token;
const T = { ana: tok(ana), bob: tok(bob), cat: tok(cat), dan: tok(dan), eve: tok(eve), fay: tok(fay), gus: tok(gus), hal: tok(hal), ivy: tok(ivy), admin: tok(admin), kid: tok(kidProfile) };
const as = (t: string) => ({ authorization: `Bearer ${t}` });
const json = (t: string) => ({ ...as(t), 'content-type': 'application/json' });

function multipart(fileName: string, content: string) {
  const boundary = `----pij${Math.random().toString(16).slice(2)}`;
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: text/csv\r\n\r\n`),
    Buffer.from(content), Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload, 'content-type': `multipart/form-data; boundary=${boundary}` };
}

async function upload(t: string, fileName: string, content: string) {
  const m = multipart(fileName, content);
  return app.inject({ method: 'POST', url: '/api/v1/playlist-import/file', headers: { ...as(t), 'content-type': m['content-type'] }, payload: m.payload });
}
const run = (t: string, sessionId: string, playlistIds: unknown) =>
  app.inject({ method: 'POST', url: '/api/v1/playlist-import/run', headers: json(t), payload: { sessionId, playlistIds } });
const info = async (t: string) => (await app.inject({ method: 'GET', url: '/api/v1/playlist-import', headers: as(t) })).json();

async function waitDone(t: string): Promise<PlaylistImportJob> {
  for (let i = 0; i < 6000; i++) {
    const j = (await info(t)).job as PlaylistImportJob | null;
    if (j && j.state !== 'running') return j;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('import did not finish');
}

/** Upload a file, import every playlist in it, wait for the result. */
async function importFile(t: string, fileName: string, content: string): Promise<PlaylistImportJob> {
  const up = await upload(t, fileName, content);
  assert.equal(up.statusCode, 200, up.body);
  const { sessionId, playlists } = up.json();
  const r = await run(t, sessionId, playlists.map((p: { id: string }) => p.id));
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().state, 'running');
  return waitDone(t);
}

const playlistItems = (id: string) => db.all<{ item_id: string }>('SELECT item_id FROM collection_items WHERE collection_id = ? ORDER BY sort', id).map((r) => r.item_id);
const today = new Date().toISOString().slice(0, 10);

const CSV5 = 'artist,title,album\nAlpha,One,A1\nBeta,Two,B1\nZeta,Not Here,Z1\nGamma,Three,C1\nDelta,Four,D1\n';

beforeEach(() => {
  job._resetPlaylistImport();
  si._resetSignIn();
});

/* -------------------------------- tests -------------------------------- */

test('import a file: matched songs become a playlist in order, the rest are reported missing', async () => {
  const j = await importFile(T.ana, 'Road Trip.csv', CSV5);
  assert.equal(j.state, 'done');
  assert.equal(j.source, 'file');
  assert.equal(j.progress, 1);
  assert.equal(j.error, null);
  assert.equal(j.results.length, 1);
  const r = j.results[0];
  assert.equal(r.name, 'Road Trip');
  assert.equal(r.created, true);
  assert.equal(r.added, 3);
  assert.equal(r.matched, 3);
  assert.deepEqual(r.missing.map((m) => m.title), ['Not Here', 'Four']);
  assert.deepEqual(r.missing[0], { title: 'Not Here', artists: ['Zeta'], album: 'Z1', itemId: null, status: 'missing' });
  assert.equal(r.missingTotal, 2);
  assert.deepEqual(r.check, []);
  assert.equal(r.checkTotal, 0);
  const pl = db.get<any>('SELECT * FROM items WHERE id = ?', r.playlistId);
  assert.equal(pl.type, 'playlist');
  assert.equal(pl.owner_id, ana.id);
  assert.equal(pl.title, 'Road Trip');
  assert.equal(pl.overview, `Imported from a file on ${today}`);
  assert.deepEqual(playlistItems(r.playlistId!), ['t-one', 't-two', 't-three']);
});

test('re-import tops up: a song now in the library is appended; removed songs, the name and the order stay', async () => {
  const first = await importFile(T.bob, 'Top Up.csv', CSV5);
  const pid = first.results[0].playlistId!;
  // The user renames the playlist, removes "Two" and moves "Three" first.
  assert.equal((await app.inject({ method: 'PATCH', url: `/api/v1/playlists/${pid}`, headers: json(T.bob), payload: { title: 'My trip' } })).statusCode, 200);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/v1/playlists/${pid}/items/t-two`, headers: as(T.bob) })).statusCode, 200);
  assert.equal((await app.inject({ method: 'PUT', url: `/api/v1/playlists/${pid}/order`, headers: json(T.bob), payload: { itemIds: ['t-three', 't-one'] } })).statusCode, 200);
  track('t-four', 'pij-a', 'Four', 'Delta', 'D1');
  try {
    const again = await importFile(T.bob, 'Top Up.csv', CSV5);
    const r = again.results[0];
    assert.equal(r.playlistId, pid);
    assert.equal(r.created, false);
    assert.equal(r.added, 1);
    assert.equal(r.matched, 4);
    assert.deepEqual(r.missing.map((m) => m.title), ['Not Here']);
    assert.deepEqual(playlistItems(pid), ['t-three', 't-one', 't-four']);
    assert.equal(db.get<any>('SELECT title FROM items WHERE id = ?', pid).title, 'My trip');
    assert.equal(db.get<any>("SELECT COUNT(*) n FROM items WHERE type = 'playlist' AND owner_id = ?", bob.id).n, 1, 'no duplicate playlist');

    // Nothing new: nothing added, nothing comes back.
    const third = await importFile(T.bob, 'Top Up.csv', CSV5);
    assert.equal(third.results[0].added, 0);
    assert.deepEqual(playlistItems(pid), ['t-three', 't-one', 't-four']);

    // Deleting the playlist, then importing again: a new playlist with every song found.
    assert.equal((await app.inject({ method: 'DELETE', url: `/api/v1/playlists/${pid}`, headers: as(T.bob) })).statusCode, 200);
    const fresh = await importFile(T.bob, 'Top Up.csv', CSV5);
    const f = fresh.results[0];
    assert.notEqual(f.playlistId, pid);
    assert.equal(f.created, true);
    assert.equal(f.added, 4);
    assert.deepEqual(playlistItems(f.playlistId!), ['t-one', 't-two', 't-three', 't-four']);
    assert.equal(db.get<any>('SELECT title FROM items WHERE id = ?', f.playlistId).title, 'Top Up');
  } finally {
    db.run("DELETE FROM items WHERE id = 't-four'");
  }
});

test('duplicates within one source playlist are added once; a playlist with no matches creates nothing', async () => {
  const j = await importFile(T.cat, 'Dupes.csv', 'artist,title\nAlpha,One\nBeta,Two\nAlpha,One\nALPHA,one\n');
  const r = j.results[0];
  assert.deepEqual(playlistItems(r.playlistId!), ['t-one', 't-two']);
  assert.equal(r.added, 2);

  const none = await importFile(T.cat, 'Nothing.csv', 'artist,title\nNobody,Nothing\n');
  assert.equal(none.state, 'done');
  assert.equal(none.results[0].playlistId, null);
  assert.equal(none.results[0].created, false);
  assert.equal(none.results[0].added, 0);
  assert.equal(none.results[0].missing.length, 1);
  assert.equal(db.get<any>("SELECT COUNT(*) n FROM items WHERE type = 'playlist' AND owner_id = ? AND title = 'Nothing'", cat.id).n, 0);
});

test('songs outside the user\'s libraries count as missing', async () => {
  const j = await importFile(T.ana, 'Hidden.csv', 'artist,title\nOmega,Hidden\nAlpha,One\n');
  assert.deepEqual(j.results[0].missing.map((m) => m.title), ['Hidden']);
  assert.deepEqual(playlistItems(j.results[0].playlistId!), ['t-one']);
});

test('"check" matches are added and listed with their note; job.csv lists missing and check songs', async () => {
  const j = await importFile(T.dan, 'Mixed.csv', 'artist,title,album\nColdplay,Fix You,X&Y\nAlpha,One,A1\n"Band, The","=Evil ""Song""",Z\n');
  const r = j.results[0];
  assert.equal(r.check.length, 1);
  assert.equal(r.checkTotal, 1);
  assert.equal(r.check[0].status, 'check');
  assert.equal(r.check[0].itemId, 't-fix-live');
  assert.equal(r.check[0].note, 'version');
  assert.equal(r.matched, 2);
  assert.deepEqual(playlistItems(r.playlistId!), ['t-fix-live', 't-one']);

  const csv = await app.inject({ method: 'GET', url: '/api/v1/playlist-import/job.csv', headers: as(T.dan) });
  assert.equal(csv.statusCode, 200);
  assert.match(String(csv.headers['content-type']), /^text\/csv/);
  assert.match(String(csv.headers['content-disposition']), /attachment/);
  assert.ok(csv.body.startsWith('\uFEFF'), 'UTF-8 BOM for spreadsheets');
  const lines = csv.body.slice(1).trim().split(/\r\n/);
  assert.deepEqual(lines, [
    'playlist,status,artist,title,album',
    'Mixed,check,Coldplay,Fix You,X&Y',
    // Quotes and commas escaped; a cell a spreadsheet would run as a formula is defused.
    'Mixed,missing,"Band, The","\'=Evil ""Song""",Z',
  ]);
  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/playlist-import/job.csv', headers: as(T.eve) })).statusCode, 404);
});

test('CSV cells a spreadsheet would run as a formula are defused, after blanks and in full-width forms too', () => {
  for (const v of ['=1+1', '+1', '-1', '@SUM(A1)', ' =1+1', '\u3000 -2', '\t=x', '\r=x', '\uFF1DSUM(A1)', '\uFF0B1', '\uFF0D1', '\uFF20x', '  \uFF1Dx']) {
    assert.ok(job.csvCell(v).replace(/^"/, '').startsWith(`'`), JSON.stringify(v));
  }
  for (const v of ['plain', 'a=b', 'x-y', 'AC/DC', '']) assert.equal(job.csvCell(v), v);
  assert.equal(job.csvCell(' =a,"b"'), `"' =a,""b"""`);
});

test('progress goes out to the user\'s own devices; the finished job stays until dismissed; the session is ended', async () => {
  const mine: ServerEvent[] = [];
  const theirs: ServerEvent[] = [];
  const c1 = { id: 'c1', userId: eve.id, isAdmin: false, deviceRowId: 'd1', deviceName: 'D', platform: 'web' as const, remoteState: null, send: (e: ServerEvent) => mine.push(e) };
  const c2 = { ...c1, id: 'c2', userId: dan.id, deviceRowId: 'd2', send: (e: ServerEvent) => theirs.push(e) };
  events.add(c1);
  events.add(c2);
  try {
    const up = (await upload(T.eve, 'Ev.csv', CSV5)).json();
    await run(T.eve, up.sessionId, [up.playlists[0].id]);
    const j = await waitDone(T.eve);
    const ups = mine.filter((e): e is Extract<ServerEvent, { type: 'playlistImport.updated' }> => e.type === 'playlistImport.updated');
    assert.ok(ups.length >= 2, `${ups.length} events`);
    assert.equal(ups[0].job.state, 'running');
    const last = ups[ups.length - 1].job;
    assert.equal(last.state, 'done');
    assert.equal(last.progress, 1);
    for (const e of ups) assert.ok(e.job.progress >= 0 && e.job.progress <= 1);
    for (let i = 1; i < ups.length; i++) assert.ok(ups[i].job.progress >= ups[i - 1].job.progress, 'progress never goes back');
    assert.equal(theirs.filter((e) => e.type === 'playlistImport.updated').length, 0, 'no one else hears of it');
    assert.equal(j.id, last.id);

    // The session (and the file in it) is gone once the job ends.
    assert.equal((await app.inject({ method: 'GET', url: `/api/v1/playlist-import/sessions/${up.sessionId}/playlists`, headers: as(T.eve) })).statusCode, 404);

    // The result is kept (also across a restart of the job list) until dismissed.
    job._resetPlaylistImport();
    assert.equal((await info(T.eve)).job.id, j.id);
    assert.equal((await app.inject({ method: 'DELETE', url: '/api/v1/playlist-import/job', headers: as(T.eve) })).statusCode, 200);
    assert.equal((await info(T.eve)).job, null);
  } finally {
    events.remove(c1);
    events.remove(c2);
  }
});

test('a playlist that can\'t be read is reported and the others still import; only a total failure fails the job', async () => {
  const up = (await upload(T.cat, 'Partial.csv', CSV5)).json();
  let r = await run(T.cat, up.sessionId, ['Partial', 'Gone']);
  assert.equal(r.statusCode, 200);
  let j = await waitDone(T.cat);
  assert.equal(j.state, 'done');
  assert.equal(j.results.length, 2);
  assert.equal(j.results[0].added, 3);
  assert.equal(j.results[1].sourceId, 'Gone');
  assert.equal(j.results[1].playlistId, null);
  assert.match(j.results[1].error!, /not in this import/);

  const up2 = (await upload(T.cat, 'Partial.csv', CSV5)).json();
  r = await run(T.cat, up2.sessionId, ['Nope']);
  j = await waitDone(T.cat);
  assert.equal(j.state, 'failed');
  assert.ok(j.error);
});

test('another user can\'t run with my session or see my job', async () => {
  const up = (await upload(T.ana, 'Mine.csv', CSV5)).json();
  assert.equal((await run(T.bob, up.sessionId, ['Mine'])).statusCode, 404);
  assert.equal((await app.inject({ method: 'GET', url: `/api/v1/playlist-import/sessions/${up.sessionId}/playlists`, headers: as(T.bob) })).statusCode, 404);
  assert.equal((await app.inject({ method: 'GET', url: `/api/v1/playlist-import/signin/${up.sessionId}`, headers: as(T.bob) })).statusCode, 404);
  await run(T.ana, up.sessionId, ['Mine']);
  const mine = await waitDone(T.ana);
  assert.notEqual((await info(T.bob)).job?.id, mine.id);
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/v1/playlist-import/job', headers: as(T.bob) })).statusCode, 200);
  assert.equal((await info(T.bob)).job, null);
  assert.equal((await info(T.ana)).job.id, mine.id, 'dismissing your own job leaves others alone');
});

test('kids profiles and a server with playlist import off: refused (403)', async () => {
  const kid = await info(T.kid);
  assert.equal(kid.enabled, false);
  assert.equal(kid.job, null);
  assert.equal((await upload(T.kid, 'K.csv', CSV5)).statusCode, 403);
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/playlist-import/signin/spotify', headers: as(T.kid) })).statusCode, 403);
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/playlist-import/link', headers: json(T.kid), payload: { url: 'https://www.deezer.com/playlist/1' } })).statusCode, 403);
  assert.equal((await run(T.kid, 'x', ['y'])).statusCode, 403);

  const up = (await upload(T.ana, 'Off.csv', CSV5)).json();
  updateSettings({ playlistImport: { enabled: false } } as any);
  try {
    const i = await info(T.ana);
    assert.equal(i.enabled, false);
    assert.equal((await upload(T.ana, 'Off.csv', CSV5)).statusCode, 403);
    assert.equal((await run(T.ana, up.sessionId, ['Off'])).statusCode, 403);
    assert.equal((await app.inject({ method: 'GET', url: `/api/v1/playlist-import/sessions/${up.sessionId}/playlists`, headers: as(T.ana) })).statusCode, 403);
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/playlist-import/job.csv', headers: as(T.ana) })).statusCode, 403);
  } finally {
    updateSettings({ playlistImport: { enabled: true } } as any);
  }
  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/playlist-import' })).statusCode, 401);
});

test('one job per user (409), three server-wide (429)', async () => {
  let release!: () => void;
  job._setJobGate(new Promise<void>((r) => (release = r)));
  try {
    const a1 = (await upload(T.ana, 'A1.csv', CSV5)).json();
    const a2 = (await upload(T.ana, 'A2.csv', CSV5)).json();
    assert.equal((await run(T.ana, a1.sessionId, ['A1'])).statusCode, 200);
    const second = await run(T.ana, a2.sessionId, ['A2']);
    assert.equal(second.statusCode, 409);
    assert.equal((await info(T.ana)).job.state, 'running');
    for (const [t, name] of [[T.bob, 'B'], [T.cat, 'C']] as const) {
      const s = (await upload(t, `${name}.csv`, CSV5)).json();
      assert.equal((await run(t, s.sessionId, [name])).statusCode, 200);
    }
    const d = (await upload(T.dan, 'D.csv', CSV5)).json();
    assert.equal((await run(T.dan, d.sessionId, ['D'])).statusCode, 429);
    // A running job's session is never evicted by the per-user session cap.
    for (const n of ['x1', 'x2', 'x3', 'x4']) assert.equal((await upload(T.ana, `${n}.csv`, CSV5)).statusCode, 200);
    assert.equal((await app.inject({ method: 'DELETE', url: '/api/v1/playlist-import/job', headers: as(T.ana) })).statusCode, 409);
  } finally {
    release();
    job._setJobGate(null);
  }
  for (const t of [T.ana, T.bob, T.cat]) assert.equal((await waitDone(t)).state, 'done');
});

test('run bodies are checked: session id, a list of 1–50 playlist ids of at most 300 characters', async () => {
  const up = (await upload(T.eve, 'Body.csv', CSV5)).json();
  for (const ids of [[], 'Body', [1], [''], ['x'.repeat(301)], Array.from({ length: 51 }, (_, i) => `p${i}`), null]) {
    assert.equal((await run(T.eve, up.sessionId, ids)).statusCode, 400, JSON.stringify(ids)?.slice(0, 40));
  }
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/playlist-import/run', headers: json(T.eve), payload: { sessionId: 5, playlistIds: ['Body'] } })).statusCode, 400);
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/playlist-import/link', headers: json(T.eve), payload: { url: 42 } })).statusCode, 400);
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/playlist-import/link', headers: json(T.eve), payload: { url: 'https://example.com/x' } })).statusCode, 400);
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/playlist-import/link', headers: json(T.eve), payload: { url: 'x'.repeat(3000) } })).statusCode, 400);
  // Fifty is fine (ids not in the import are reported per playlist).
  const ok = await run(T.eve, up.sessionId, ['Body', ...Array.from({ length: 49 }, (_, i) => `p${i}`)]);
  assert.equal(ok.statusCode, 200);
  const j = await waitDone(T.eve);
  assert.equal(j.results.length, 50);
  assert.equal(j.results[0].added, 3);
});

test('an unreadable or empty upload is a 400; the file route lists what it found', async () => {
  assert.equal((await upload(T.eve, 'x.csv', 'hello world\n')).statusCode, 400);
  const up = await upload(T.eve, 'Two lists.csv', 'Track name,Artist name,Album,Playlist name\nOne,Alpha,A1,First\nTwo,Beta,B1,Second\nThree,Gamma,C1,Second\n');
  assert.equal(up.statusCode, 200);
  assert.deepEqual(up.json().playlists, [
    { id: 'First', name: 'First', trackCount: 1, readable: true },
    { id: 'Second', name: 'Second', trackCount: 2, readable: true },
  ]);
  const list = await app.inject({ method: 'GET', url: `/api/v1/playlist-import/sessions/${up.json().sessionId}/playlists`, headers: as(T.eve) });
  assert.deepEqual(list.json(), up.json().playlists);
});

test('Google Takeout files: the upload only lists the videos; the import job looks them up', async () => {
  oembedCalls.length = 0;
  const up = await upload(T.eve, 'Liked videos.csv', 'Video ID,Playlist Video Creation Timestamp\nvid-one,2020-01-01T00:00:00+00:00\nvid-gone,2020-01-01T00:00:00+00:00\nvid-three,2020-01-02T00:00:00+00:00\n');
  assert.equal(up.statusCode, 200, up.body);
  assert.deepEqual(up.json().playlists, [{ id: 'Liked videos', name: 'Liked videos', trackCount: 3, readable: true }]);
  assert.deepEqual(oembedCalls, [], 'no lookups during the upload');
  assert.equal((await run(T.eve, up.json().sessionId, ['Liked videos'])).statusCode, 200);
  const j = await waitDone(T.eve);
  assert.equal(j.state, 'done');
  assert.deepEqual(oembedCalls.sort(), ['vid-gone', 'vid-one', 'vid-three']);
  assert.deepEqual(playlistItems(j.results[0].playlistId!), ['t-one', 't-three']);

  // Every lookup failing (YouTube down) fails that playlist only, under its name.
  const bad = await upload(T.eve, 'Broken.csv', 'Video ID,Playlist Video Creation Timestamp\nvid-broken,2020-01-01T00:00:00+00:00\n');
  assert.equal((await run(T.eve, bad.json().sessionId, ['Broken'])).statusCode, 200);
  const jb = await waitDone(T.eve);
  assert.equal(jb.state, 'failed');
  assert.equal(jb.results[0].name, 'Broken');
  assert.match(jb.results[0].error!, /YouTube/);
});

test('YouTube turning a Takeout lookup away holds the lookups, and the import waits for it: no video is skipped', async () => {
  // The import job is not a request anyone waits on: it may wait for a held service as long as a background job.
  const saved = { ...holdWaitLimits };
  holdWaitLimits.request = 500;
  busyOnce = true;
  oembedCalls.length = 0;
  try {
    const up = await upload(T.eve, 'Busy videos.csv', 'Video ID,Playlist Video Creation Timestamp\nvid-one,2020-01-01T00:00:00+00:00\nvid-busy,2020-01-01T00:00:00+00:00\nvid-three,2020-01-02T00:00:00+00:00\n');
    assert.equal((await run(T.eve, up.json().sessionId, ['Busy videos'])).statusCode, 200);
    const j = await waitDone(T.eve);
    assert.equal(j.state, 'done');
    assert.equal(busyOnce, false, 'one lookup was turned away');
    assert.equal(oembedCalls.length, 4, 'each video looked up once, the refused one again after the hold');
    assert.deepEqual(playlistItems(j.results[0].playlistId!), ['t-one', 't-two', 't-three']);
  } finally {
    Object.assign(holdWaitLimits, saved);
    busyOnce = false;
    setProviderHttpOptions('youtubeWeb', null); // forget the hold
    setProviderHttpOptions('youtubeWeb', { minIntervalMs: 0 });
  }
});

test('Google Takeout without an API key: at most 2,500 videos a playlist are looked up and the result says so; a key lifts it', async () => {
  const csv = `Video ID,Playlist Video Creation Timestamp\n${Array.from({ length: 2600 }, (_, i) => `vid-n${i},2020-01-01T00:00:00+00:00`).join('\n')}\n`;
  oembedCalls.length = 0;
  const up = await upload(T.hal, 'Long videos.csv', csv);
  assert.equal(up.json().playlists[0].trackCount, 2600);
  assert.equal((await run(T.hal, up.json().sessionId, ['Long videos'])).statusCode, 200);
  const j = await waitDone(T.hal);
  assert.equal(oembedCalls.length, 2500);
  assert.equal(j.results[0].truncated, true);
  assert.equal(j.results[0].lookupLimit, 2500);

  updateSettings({ playlistImport: { enabled: true, spotify: { clientId: 'sp-client', clientSecret: null }, tidal: { clientId: 'td-client', clientSecret: null }, google: { clientId: null, clientSecret: null, apiKey: 'yt-key' } } } as any);
  try {
    oembedCalls.length = 0;
    dataApiIds.length = 0;
    const keyed = await upload(T.hal, 'Long videos.csv', csv);
    assert.equal((await run(T.hal, keyed.json().sessionId, ['Long videos'])).statusCode, 200);
    const k = await waitDone(T.hal);
    assert.equal(dataApiIds.length, 2600, 'all of them, 50 a request');
    assert.equal(oembedCalls.length, 0);
    assert.equal(k.results[0].truncated, undefined);
    assert.equal(k.results[0].lookupLimit, undefined);
  } finally {
    updateSettings({ playlistImport: { enabled: true, spotify: { clientId: 'sp-client', clientSecret: null }, tidal: { clientId: 'td-client', clientSecret: null }, google: { clientId: null, clientSecret: null, apiKey: null } } } as any);
  }
});

test('the file route says when a file had more playlists than are read', async () => {
  const csv = `Track name,Artist name,Album,Playlist name\n${Array.from({ length: 501 }, (_, i) => `Song ${i},Artist,Album,List ${i}`).join('\n')}\n`;
  const up = await upload(T.hal, 'Many.csv', csv);
  assert.equal(up.statusCode, 200, up.body);
  assert.equal(up.json().playlists.length, 500);
  assert.equal(up.json().playlistsCut, 500);
  assert.equal((await upload(T.hal, 'Few.csv', CSV5)).json().playlistsCut, undefined);
});

test('one link or file read at a time per user: a second one while the first is read is a 409', async () => {
  holdSlow();
  const first = app.inject({ method: 'POST', url: '/api/v1/playlist-import/link', headers: json(T.dan), payload: { url: 'https://www.youtube.com/playlist?list=slowlist' } });
  await slowSeen;
  const again = await app.inject({ method: 'POST', url: '/api/v1/playlist-import/link', headers: json(T.dan), payload: { url: 'https://www.youtube.com/playlist?list=slowlist' } });
  assert.equal(again.statusCode, 409);
  assert.equal(again.json().error, 'still_reading');
  const file = await upload(T.dan, 'x.csv', CSV5);
  assert.equal(file.statusCode, 409);
  assert.equal(file.json().error, 'still_reading');
  // Someone else isn't held up.
  assert.equal((await upload(T.fay, 'Fay.csv', CSV5)).statusCode, 200);
  releaseSlow();
  const done = await first;
  assert.equal(done.statusCode, 200, done.body);
  assert.deepEqual(done.json().playlists, [{ id: 'slowlist', name: 'Slow list', trackCount: 1, readable: true }]);
  // Finished (or failed): the next one goes through.
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/playlist-import/link', headers: json(T.dan), payload: { url: 'https://example.com/x' } })).statusCode, 400);
  assert.equal((await upload(T.dan, 'Dan.csv', CSV5)).statusCode, 200);
});

test('a source playlist over 10,000 songs: the first 10,000 are read and the result says so', async () => {
  let csv = 'artist,title\n';
  for (let i = 0; i < 10_005; i++) csv += `Nobody ${i},Song ${i}\n`;
  const j = await importFile(T.hal, 'Huge.csv', csv);
  const r = j.results[0];
  assert.equal(r.truncated, true);
  assert.equal(r.missingTotal, 10_000);
  const small = await importFile(T.hal, 'Small.csv', CSV5);
  assert.equal(small.results[0].truncated, undefined);
});

test('a liked list becomes "Liked Songs (<service>)" in the user\'s language; a re-import finds it again', async () => {
  const lib = JSON.stringify({ tracks: [{ artist: 'Alpha', album: 'A1', track: 'One', uri: 'spotify:track:1' }, { artist: 'Beta', album: 'B1', track: 'Two', uri: 'spotify:track:2' }] });
  const j = await importFile(T.ana, 'YourLibrary.json', lib);
  const r = j.results[0];
  assert.equal(r.sourceId, 'liked');
  assert.equal(r.name, 'Liked Songs (Spotify)');
  assert.equal(db.get<any>('SELECT title FROM items WHERE id = ?', r.playlistId).title, 'Liked Songs (Spotify)');
  const again = await importFile(T.ana, 'YourLibrary.json', lib);
  assert.equal(again.results[0].playlistId, r.playlistId);
  assert.equal(again.results[0].created, false);

  // In French for a French-speaking user.
  assert.equal((await app.inject({ method: 'PATCH', url: '/api/v1/auth/me', headers: json(T.bob), payload: { preferences: { uiLanguage: 'fr' } } })).statusCode, 200);
  const fr = await importFile(T.bob, 'YourLibrary.json', lib);
  assert.equal(fr.results[0].name, 'Titres likés (Spotify)');
});

test('a signed-in playlist that can\'t be read is reported under its own name, never its id', async () => {
  const start = (await app.inject({ method: 'POST', url: '/api/v1/playlist-import/signin/spotify', headers: as(T.cat) })).json();
  const cb = await app.inject({
    method: 'GET', url: `/api/v1/playlist-import/callback/spotify?state=${encodeURIComponent(new URL(start.url).searchParams.get('state')!)}&code=good-code`,
    headers: { cookie: `mm_pi_spotify=${start.sessionId}` },
  });
  assert.equal(cb.headers.location, `/playlists/import?session=${encodeURIComponent(start.sessionId)}`);
  const list = await app.inject({ method: 'GET', url: `/api/v1/playlist-import/sessions/${start.sessionId}/playlists`, headers: as(T.cat) });
  assert.equal(list.statusCode, 200, list.body);
  assert.deepEqual(list.json().map((p: { id: string; name: string }) => [p.id, p.name]), [['liked', 'Liked Songs'], ['gym1', 'Gym Mix']]);
  assert.equal((await run(T.cat, start.sessionId, ['liked', 'gym1'])).statusCode, 200);
  const j = await waitDone(T.cat);
  assert.equal(j.state, 'failed');
  assert.deepEqual(j.results.map((r) => [r.sourceId, r.name]), [['liked', 'Liked Songs (Spotify)'], ['gym1', 'Gym Mix']]);
  assert.ok(j.results.every((r) => r.error));
});

test('a sign-in ends at 30 minutes even during its import: the playlists not yet read are reported as ended, by name', async () => {
  spExtra = [{ id: 'early1', name: 'Early' }, { id: 'late1', name: 'Late' }];
  let clock = Date.now();
  si._setNow(() => clock);
  onSpPage = (id) => {
    if (id === 'early1') clock += 30 * 60_000; // the 30 minutes run out while the first playlist is read
  };
  try {
    const start = (await app.inject({ method: 'POST', url: '/api/v1/playlist-import/signin/spotify', headers: as(T.gus) })).json();
    await app.inject({
      method: 'GET', url: `/api/v1/playlist-import/callback/spotify?state=${encodeURIComponent(new URL(start.url).searchParams.get('state')!)}&code=good-code`,
      headers: { cookie: `mm_pi_spotify=${start.sessionId}` },
    });
    const list = await app.inject({ method: 'GET', url: `/api/v1/playlist-import/sessions/${start.sessionId}/playlists`, headers: as(T.gus) });
    assert.equal(list.statusCode, 200, list.body);
    assert.equal((await run(T.gus, start.sessionId, ['early1', 'late1'])).statusCode, 200);
    const j = await waitDone(T.gus);
    assert.deepEqual(j.results.map((r) => [r.name, r.error ?? null]), [['Early', null], ['Late', 'That import has ended: start again']]);
  } finally {
    spExtra = [];
    onSpPage = () => undefined;
    si._setNow(null);
  }
});

/* ------------------------------ sign-in routes ------------------------------ */

const cookieOf = (res: { headers: Record<string, unknown> }, name: string) => {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
  return list.find((c) => c.startsWith(`${name}=`)) ?? null;
};

test('redirect sign-in: a per-service browser cookie binds the callback to the browser that started it', async () => {
  tokenCalls.length = 0;
  const start = await app.inject({ method: 'POST', url: '/api/v1/playlist-import/signin/spotify', headers: as(T.ana) });
  assert.equal(start.statusCode, 200, start.body);
  const s = start.json();
  assert.equal(s.kind, 'redirect');
  const cookie = cookieOf(start, 'mm_pi_spotify')!;
  assert.ok(cookie, 'cookie set');
  assert.ok(cookie.startsWith(`mm_pi_spotify=${s.sessionId};`));
  for (const attr of ['HttpOnly', 'SameSite=Lax', 'Path=/api/v1/playlist-import', 'Max-Age=1800']) assert.ok(cookie.includes(attr), `${attr} in ${cookie}`);
  assert.ok(!/Secure/.test(cookie), 'not Secure over plain http');
  const state = new URL(s.url).searchParams.get('state')!;

  // A Tidal sign-in in parallel gets its own cookie (the Spotify one is not overwritten).
  const tidal = await app.inject({ method: 'POST', url: '/api/v1/playlist-import/signin/tidal', headers: { ...as(T.ana), 'x-forwarded-proto': 'https' } });
  assert.ok(cookieOf(tidal, 'mm_pi_tidal'));
  assert.equal(cookieOf(tidal, 'mm_pi_spotify'), null);

  // A forged callback with a junk state, sent through the user's browser, leaves its cookie alone.
  const junk = await app.inject({ method: 'GET', url: '/api/v1/playlist-import/callback/spotify?state=junk&code=x', headers: { cookie: `mm_pi_spotify=${s.sessionId}` } });
  assert.equal(junk.headers.location, '/playlists/import?error=expired');
  assert.equal(cookieOf(junk, 'mm_pi_spotify'), null, 'cookie not cleared by a state that matched nothing');

  // Another browser (no cookie, or a cookie of its own sign-in) follows the link: not linked, no code exchanged,
  // nothing secret in the redirect, and that browser's own cookie is left alone.
  const stray = await app.inject({ method: 'GET', url: `/api/v1/playlist-import/callback/spotify?state=${encodeURIComponent(state)}&code=good-code`, headers: { cookie: 'mm_pi_spotify=someone-elses-session' } });
  assert.equal(stray.statusCode, 302);
  assert.equal(stray.headers.location, '/playlists/import?error=other_browser');
  assert.equal(cookieOf(stray, 'mm_pi_spotify'), null);
  assert.equal(tokenCalls.length, 0);
  assert.equal((await app.inject({ method: 'GET', url: `/api/v1/playlist-import/signin/${s.sessionId}`, headers: as(T.ana) })).json().linked, false);

  // The starting browser, with its cookie: linked, sent back to the page with the session; the cookie is cleared.
  const again = (await app.inject({ method: 'POST', url: '/api/v1/playlist-import/signin/spotify', headers: as(T.ana) })).json();
  const ok = await app.inject({
    method: 'GET', url: `/api/v1/playlist-import/callback/spotify?state=${encodeURIComponent(new URL(again.url).searchParams.get('state')!)}&code=good-code`,
    headers: { cookie: `mm_pi_tidal=zzz; mm_pi_spotify=${again.sessionId}` },
  });
  assert.equal(ok.statusCode, 302);
  assert.equal(ok.headers.location, `/playlists/import?session=${encodeURIComponent(again.sessionId)}`);
  assert.match(cookieOf(ok, 'mm_pi_spotify')!, /^mm_pi_spotify=;.*Max-Age=0/);
  assert.equal(tokenCalls.length, 1);
  assert.equal((await app.inject({ method: 'GET', url: `/api/v1/playlist-import/signin/${again.sessionId}`, headers: as(T.ana) })).json().linked, true);

  // A refusal, a bad code or a used state: short error codes only (never the provider's text or a token).
  const denied = (await app.inject({ method: 'POST', url: '/api/v1/playlist-import/signin/spotify', headers: as(T.ana) })).json();
  const d = await app.inject({
    method: 'GET', url: `/api/v1/playlist-import/callback/spotify?state=${encodeURIComponent(new URL(denied.url).searchParams.get('state')!)}&error=access_denied&error_description=%3Cscript%3E`,
    headers: { cookie: `mm_pi_spotify=${denied.sessionId}` },
  });
  assert.equal(d.headers.location, '/playlists/import?error=denied');
  assert.match(cookieOf(d, 'mm_pi_spotify')!, /Max-Age=0/, 'a provider error for this browser\'s own state clears its cookie');
  const bad = (await app.inject({ method: 'POST', url: '/api/v1/playlist-import/signin/spotify', headers: as(T.ana) })).json();
  const b = await app.inject({
    method: 'GET', url: `/api/v1/playlist-import/callback/spotify?state=${encodeURIComponent(new URL(bad.url).searchParams.get('state')!)}&code=bad-code`,
    headers: { cookie: `mm_pi_spotify=${bad.sessionId}` },
  });
  assert.equal(b.headers.location, '/playlists/import?error=signin_failed');
  const used = await app.inject({ method: 'GET', url: `/api/v1/playlist-import/callback/spotify?state=${encodeURIComponent(state)}&code=good-code`, headers: { cookie: `mm_pi_spotify=${s.sessionId}` } });
  assert.equal(used.headers.location, '/playlists/import?error=expired');
  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/playlist-import/callback/plex?state=x' })).headers.location, '/playlists/import?error=expired');
});

test('GET /playlist-import: enabled, the sources the admin set up, and my job', async () => {
  const i = await info(T.fay);
  assert.equal(i.enabled, true);
  assert.deepEqual(i.sources, { spotify: true, tidal: true, youtube: false, deezer: true, plex: true, file: true });
  assert.equal(i.job, null);
});

/* ------------------------------- big results ------------------------------- */

test('big results stay small in the job: 100 songs per list with totals; the CSV has 50,000 rows and a note', async () => {
  const P = 6;
  const rows = ['Track name,Artist name,Album,Playlist name'];
  for (let p = 0; p < P; p++) for (let i = 0; i < 10_000; i++) rows.push(`Lost ${p}-${i},Nobody ${i},Gone,List ${p}`);
  const up = await upload(T.gus, 'Lost.csv', `${rows.join('\n')}\n`);
  assert.equal(up.statusCode, 200, up.body);
  const { sessionId, playlists } = up.json();
  assert.equal(playlists.length, P);
  const hj = monitorEventLoopDelay({ resolution: 10 });
  hj.enable();
  assert.equal((await run(T.gus, sessionId, playlists.map((x: { id: string }) => x.id))).statusCode, 200);
  const j = await waitDone(T.gus);
  hj.disable();
  const jobBlockMs = hj.max / 1e6;
  assert.ok(jobBlockMs < 150, `the job blocked the event loop ${jobBlockMs} ms`);
  assert.equal(j.state, 'done');
  for (const r of j.results) {
    assert.equal(r.playlistId, null);
    assert.equal(r.missing.length, job.PREVIEW);
    assert.equal(r.missingTotal, 10_000);
    assert.equal(r.checkTotal, 0);
  }

  const t0 = performance.now();
  const res = await app.inject({ method: 'GET', url: '/api/v1/playlist-import', headers: as(T.gus) });
  const getMs = performance.now() - t0;
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.job.results.length, P);
  assert.equal(body.job.results.reduce((n: number, r: any) => n + r.missing.length + r.check.length, 0), P * job.PREVIEW);
  assert.ok(res.body.length < 200_000, `GET body ${res.body.length} bytes`);

  const h = monitorEventLoopDelay({ resolution: 10 });
  h.enable();
  const t1 = performance.now();
  const csv = await app.inject({ method: 'GET', url: '/api/v1/playlist-import/job.csv', headers: as(T.gus) });
  const csvMs = performance.now() - t1;
  h.disable();
  const csvBlockMs = h.max / 1e6;
  console.log(`# results ${P} x 10,000 missing: GET ${getMs.toFixed(1)} ms (${res.body.length} bytes); CSV ${csvMs.toFixed(1)} ms (${csv.body.length} bytes), longest block ${csvBlockMs.toFixed(1)} ms; job longest block ${jobBlockMs.toFixed(1)} ms`);
  assert.ok(getMs < 50, `GET took ${getMs} ms`);
  assert.ok(csvBlockMs < 150, `CSV blocked the event loop ${csvBlockMs} ms`);
  const lines = csv.body.slice(1).replace(/\r\n$/, '').split('\r\n');
  assert.equal(lines.length, 1 + job.MAX_ROWS + 1);
  assert.equal(lines[1], 'List 0,missing,Nobody 0,Lost 0-0,Gone');
  assert.equal(lines[job.MAX_ROWS], 'List 4,missing,Nobody 9999,Lost 4-9999,Gone');
  assert.equal(lines[lines.length - 1], ',note,,10000 more songs were left out of this list,');

  // Dismissing drops the job and its rows.
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/v1/playlist-import/job', headers: as(T.gus) })).statusCode, 200);
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) n FROM settings WHERE key LIKE 'playlistImport:%' AND key LIKE ?", `%${gus.id}`)!.n, 0);
  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/playlist-import/job.csv', headers: as(T.gus) })).statusCode, 404);
});

/* ------------------------------- timing ------------------------------- */

test('a 5,000-song file against a 50,000-track library: under 15 s, never blocking the event loop for 150 ms', async () => {
  lib('pij-big');
  const N = 50_000;
  db.tx(() => {
    for (let a = 0; a < N / 10; a++) {
      const artistId = `pij-big-ar-${a}`;
      const albumId = `pij-big-al-${a}`;
      db.insert('items', { id: artistId, library_id: 'pij-big', type: 'artist', title: `Artist ${a}`, sort_title: `Artist ${a}`, added_at: now, updated_at: now });
      db.insert('items', { id: albumId, library_id: 'pij-big', type: 'album', title: `Album ${a}`, sort_title: `Album ${a}`, parent_id: artistId, added_at: now, updated_at: now });
      for (let t = 0; t < 10; t++) {
        const id = `pij-big-${a}-${t}`;
        const title = `Song ${t} of ${a}`;
        db.insert('items', { id, library_id: 'pij-big', type: 'track', title, sort_title: title, parent_id: albumId, grandparent_id: artistId, duration_ms: 200_000 + t * 1000, path: `/big/${id}.flac`,
          extra: JSON.stringify({ tags: { artist: `Artist ${a}`, title, album: `Album ${a}` } }), added_at: now, updated_at: now });
        db.run('INSERT INTO track_artists (track_id, position, name, artist_id, mbid, join_phrase) VALUES (?, ?, ?, ?, ?, ?)', id, 0, `Artist ${a}`, artistId, null, '');
      }
    }
  });
  const rows = ['artist,title,album'];
  for (let i = 0; i < 5000; i++) {
    const a = (i * 7) % (N / 10);
    rows.push(i % 10 === 9 ? `Nobody ${i},Lost ${i},X` : `Artist ${a},Song ${i % 10} of ${a},Album ${a}`);
  }
  const up = await upload(T.admin, 'Big.csv', `${rows.join('\n')}\n`);
  assert.equal(up.statusCode, 200);
  const { sessionId } = up.json();

  const h = monitorEventLoopDelay({ resolution: 10 });
  h.enable();
  const t0 = performance.now();
  assert.equal((await run(T.admin, sessionId, ['Big'])).statusCode, 200);
  const j = await waitDone(T.admin);
  const ms = performance.now() - t0;
  h.disable();
  const maxBlockMs = h.max / 1e6;
  console.log(`# 5,000 songs / 50,000 tracks: ${Math.round(ms)} ms, longest event-loop block ${maxBlockMs.toFixed(1)} ms`);
  assert.equal(j.state, 'done');
  const r = j.results[0];
  assert.equal(r.matched, 4500);
  assert.equal(r.missingTotal, 500);
  assert.equal(r.missing.length, job.PREVIEW);
  assert.equal(r.added, 4500);
  assert.equal(playlistItems(r.playlistId!).length, 4500);
  assert.ok(ms < 15_000, `took ${ms} ms`);
  assert.ok(maxBlockMs < 150, `event loop blocked ${maxBlockMs} ms`);
});

test('thousands of worst-case songs against a library of worst-case titles: the job never holds the event loop for 150 ms', async () => {
  const hostile = [
    (i: number) => [`a${i}`, `${'('.repeat(499)}`],
    (i: number) => [`${'ﷺ'.repeat(500)}${i}`, 'ﷺ'.repeat(500)],
    (i: number) => [`${'A feat. '.repeat(60)}${i}`, `${'x - '.repeat(120)}(${'[ft. '.repeat(90)}`],
    (i: number) => [`${' ('.repeat(249)}${i}`, `${'( - [ feat. '.repeat(45)}`],
  ];
  db.tx(() => {
    for (let i = 0; i < 3000; i++) {
      const [artist, title] = hostile[i % hostile.length](i);
      track(`pij-hostile-${i}`, 'pij-hostile', `${title}${i}`, artist, `${title} album`);
    }
  });
  const rows = ['artist,title,album'];
  for (let i = 0; i < 4000; i++) {
    const [artist, title] = hostile[i % hostile.length](i + 7);
    rows.push([artist, title, title].map((c) => c.replace(/,/g, ' ')).join(','));
  }
  const csv = `${rows.join('\n')}\n`;
  // A GC pause or a busy machine can stretch one run: a run over the limit is tried again (3 runs at most).
  let best = { slice: Infinity, block: Infinity, ms: 0 };
  for (let attempt = 0; attempt < 3; attempt++) {
    const up = await upload(T.ivy, 'Hostile.csv', csv);
    assert.equal(up.statusCode, 200, up.body);
    _resetLongestSlice();
    const h = monitorEventLoopDelay({ resolution: 10 });
    h.enable();
    const t0 = performance.now();
    assert.equal((await run(T.ivy, up.json().sessionId, ['Hostile'])).statusCode, 200);
    const j = await waitDone(T.ivy);
    const ms = performance.now() - t0;
    h.disable();
    assert.equal(j.state, 'done', JSON.stringify(j.results));
    // Songs cut to the same 500 characters are one song (duplicates within a playlist are added once).
    assert.ok(j.results[0].matched + j.results[0].missingTotal > 2000, JSON.stringify(j.results[0]).slice(0, 300));
    const got = { slice: _longestSlice(), block: h.max / 1e6, ms };
    if (Math.max(got.slice, got.block) < Math.max(best.slice, best.block)) best = got;
    if (Math.max(best.slice, best.block) < 150) break;
  }
  console.log(`# 4,000 worst-case songs / 3,000 worst-case tracks: ${Math.round(best.ms)} ms, longest slice ${best.slice.toFixed(1)} ms, longest block ${best.block.toFixed(1)} ms`);
  assert.ok(best.slice < 150, `ran ${best.slice} ms without a yield`);
  assert.ok(best.block < 150, `event loop blocked ${best.block} ms`);
});
