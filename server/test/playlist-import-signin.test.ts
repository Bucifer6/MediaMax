// Playlist transfer: each user signs in to their own Spotify / Tidal / Google / Plex account, lists their playlists and
// reads the ones they tick. Tokens live in memory for the session only; one user can never use another's session.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

/* --------------------------------- stub --------------------------------- */

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> } | undefined;
type Handler = (req: http.IncomingMessage, u: URL, body: string) => Reply;
const routes: Handler[] = [];
const calls: { method: string; path: string; u: URL; headers: http.IncomingHttpHeaders; body: string }[] = [];
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const u = new URL(req.url ?? '/', 'http://x');
    calls.push({ method: req.method ?? 'GET', path: u.pathname, u, headers: req.headers, body });
    let r: Reply;
    for (const h of routes) if ((r = h(req, u, body))) break;
    r ??= { status: 404, body: { error: 'nope' } };
    const reply = r;
    const send = () => void res.writeHead(reply.status ?? 200, { 'content-type': 'application/json', ...(reply.headers ?? {}) }).end(reply.body === undefined ? '' : JSON.stringify(reply.body));
    if (reply.headers?.['x-delay']) setTimeout(send, 500);
    else send();
  });
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
process.env.MEDIAMAX_SPOTIFY_API_BASE = `${BASE}/spotify`;
process.env.MEDIAMAX_SPOTIFY_ACCOUNTS_API_BASE = `${BASE}/spaccounts`;
process.env.MEDIAMAX_TIDAL_API_BASE = `${BASE}/tidal`;
process.env.MEDIAMAX_TIDAL_AUTH_API_BASE = `${BASE}/tidallogin`;
process.env.MEDIAMAX_TIDAL_TOKEN_API_BASE = `${BASE}/tidalauth`;
process.env.MEDIAMAX_GOOGLE_OAUTH_API_BASE = `${BASE}/goauth`;
process.env.MEDIAMAX_YOUTUBE_API_BASE = `${BASE}/yt/v3`;
process.env.MEDIAMAX_YOUTUBE_WEB_BASE = `${BASE}/ytweb`;
process.env.MEDIAMAX_PLEX_TV_URL = `${BASE}/plextv`;
process.env.MEDIAMAX_ALLOW_PRIVATE_URLS = '1'; // the stub "public" Plex server is on 127.0.0.1
after(() => new Promise<void>((r) => server.close(() => r())));

const auth = await import('../src/services/auth.ts');
const { updateSettings } = await import('../src/services/settings.ts');
const { setProviderHttpOptions } = await import('../src/services/metadata/http.ts');
const { UpstreamError } = await import('../src/services/import/common.ts');
const si = await import('../src/services/playlistImport/signin.ts');
for (const id of ['spotify', 'spotifyAccounts', 'tidal', 'tidalAuth', 'tidalToken', 'googleOauth', 'youtube', 'youtubeWeb']) setProviderHttpOptions(id, { minIntervalMs: 0 });

const ana = await auth.createUser({ username: 'pisign-ana', password: 'pass1234' });
const bob = await auth.createUser({ username: 'pisign-bob', password: 'pass1234' });
const ORIGIN = 'http://lan-address:8096';

updateSettings({
  publicUrl: 'https://media.example',
  playlistImport: {
    enabled: true,
    spotify: { clientId: 'sp-client', clientSecret: null },
    tidal: { clientId: 'td-client', clientSecret: 'td-secret' },
    google: { clientId: 'g-client', clientSecret: 'g-secret', apiKey: null },
  },
} as any);

let clock = Date.now();
beforeEach(() => {
  si._resetSignIn();
  routes.length = 0;
  calls.length = 0;
  clock = Date.now();
  si._setNow(() => clock);
});

const q = (u: string) => new URL(u).searchParams;
const b64url = (b: Buffer) => b.toString('base64url');
const form = (s: string) => new URLSearchParams(s);
const callsTo = (path: string) => calls.filter((c) => c.path === path);
const bearer = (c: { headers: http.IncomingHttpHeaders }) => c.headers.authorization;

/* ------------------------------ Spotify fixtures ------------------------------ */

const spTrack = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `sptrack${n}`, type: 'track', name: `Song ${n}`, duration_ms: 200000 + n, is_local: false,
  artists: [{ name: `Artist ${n}` }, { name: 'Guest' }], album: { name: `Album ${n}` }, external_ids: { isrc: `GBAAA${String(n).padStart(7, '0')}` }, ...extra,
});

function spotifyRoutes(o: { likedStatus?: number; liked?: number } = {}) {
  routes.push((req, u, body) => {
    if (u.pathname === '/spaccounts/api/token' && req.method === 'POST') {
      const f = form(body);
      if (f.get('code') !== 'good-code') return { status: 400, body: { error: 'invalid_grant' } };
      return { body: { access_token: 'sp-token', token_type: 'Bearer', expires_in: 3600, refresh_token: 'sp-refresh' } };
    }
    if (!u.pathname.startsWith('/spotify/')) return undefined;
    if (req.headers.authorization !== 'Bearer sp-token') return { status: 401, body: { error: { status: 401 } } };
    const offset = Number(u.searchParams.get('offset') ?? 0);
    const limit = Number(u.searchParams.get('limit') ?? 20);
    if (u.pathname === '/spotify/v1/me') return { body: { id: 'me-sp' } };
    if (u.pathname === '/spotify/v1/me/tracks') {
      if (o.likedStatus) return { status: o.likedStatus, body: { error: { status: o.likedStatus, message: 'Forbidden' } } };
      const total = o.liked ?? 120;
      const items = Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, i) => ({ added_at: '2026-01-01T00:00:00Z', track: spTrack(1000 + offset + i) }));
      return { body: { items, total, offset, limit } };
    }
    if (u.pathname === '/spotify/v1/me/playlists') {
      const all = [
        { id: 'mine1', name: 'Mine', collaborative: false, owner: { id: 'me-sp' }, items: { total: 250 } },
        { id: 'collab1', name: 'Shared with friends', collaborative: true, owner: { id: 'friend' }, tracks: { total: 3 } },
        { id: 'theirs1', name: 'Today\'s Top Hits', collaborative: false, owner: { id: 'spotify' }, items: { total: 50 } },
      ];
      return { body: { items: all.slice(offset, offset + limit), total: all.length, offset, limit } };
    }
    const m = /^\/spotify\/v1\/playlists\/(\w+)\/items$/.exec(u.pathname);
    if (m) {
      if (m[1] === 'expiring' && offset >= 100) return { status: 401, body: { error: { status: 401, message: 'The access token expired' } } };
      if (m[1] === 'theirs1') return { status: 403, body: { error: { status: 403 } } };
      const total = 250;
      const items = Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, i) => {
        const n = offset + i;
        if (n === 5) return { item: { id: null, type: 'track', name: 'local.mp3', is_local: true, artists: [{ name: 'Me' }], album: { name: '' }, duration_ms: 1 } };
        if (n === 6) return { item: { id: 'ep1', type: 'episode', name: 'A podcast', duration_ms: 1 } };
        if (n === 7) return { item: null };
        // Older shape ("track" instead of "item") is accepted too.
        return n === 8 ? { track: spTrack(n) } : { item: spTrack(n) };
      });
      return { body: { items, total, offset, limit } };
    }
    const p = /^\/spotify\/v1\/playlists\/(\w+)$/.exec(u.pathname);
    if (p) return { body: { id: p[1], name: p[1] === 'expiring' ? 'Expiring' : 'Unlisted' } };
    return undefined;
  });
}

async function linkedSpotify(user = ana) {
  const s = await si.startSignIn(user, 'spotify', ORIGIN);
  assert.equal(s.kind, 'redirect');
  const state = q((s as any).url).get('state')!;
  await si.finishRedirect('spotify', state, 'good-code', null);
  return s.sessionId;
}

/* --------------------------------- Spotify --------------------------------- */

test('Spotify start: PKCE S256, the configured client id, all scopes, the public-URL redirect; finishing exchanges the code once', async () => {
  spotifyRoutes();
  const s = await si.startSignIn(ana, 'spotify', ORIGIN);
  assert.equal(s.kind, 'redirect');
  if (s.kind !== 'redirect') return;
  const u = new URL(s.url);
  assert.equal(u.origin + u.pathname, `${BASE}/spaccounts/authorize`);
  const p = u.searchParams;
  assert.equal(p.get('response_type'), 'code');
  assert.equal(p.get('client_id'), 'sp-client');
  assert.equal(p.get('code_challenge_method'), 'S256');
  assert.match(p.get('code_challenge')!, /^[\w-]{43}$/);
  assert.deepEqual(p.get('scope')!.split(' ').sort(), ['playlist-read-collaborative', 'playlist-read-private', 'user-library-read']);
  assert.equal(p.get('redirect_uri'), 'https://media.example/api/v1/playlist-import/callback/spotify');
  const state = p.get('state')!;
  assert.ok(Buffer.from(state, 'base64url').length >= 16, 'state carries at least 128 random bits');
  assert.ok(s.sessionId.length >= 43 && !s.url.includes(s.sessionId), 'session id is long and not in the URL');
  assert.deepEqual(await si.signInState(ana, s.sessionId), { linked: false });

  assert.deepEqual(await si.finishRedirect('spotify', state, 'good-code', null), { userId: ana.id, sessionId: s.sessionId });
  const tokenCall = callsTo('/spaccounts/api/token')[0];
  assert.match(String(tokenCall.headers['content-type']), /^application\/x-www-form-urlencoded/);
  const f = form(tokenCall.body);
  assert.equal(f.get('grant_type'), 'authorization_code');
  assert.equal(f.get('code'), 'good-code');
  assert.equal(f.get('client_id'), 'sp-client');
  assert.equal(f.get('redirect_uri'), 'https://media.example/api/v1/playlist-import/callback/spotify');
  assert.equal(b64url(crypto.createHash('sha256').update(f.get('code_verifier')!).digest()), p.get('code_challenge'), 'verifier matches the challenge');
  assert.equal(f.get('client_secret'), null, 'Spotify PKCE needs no secret');
  assert.ok(!tokenCall.headers.authorization);
  assert.deepEqual(await si.signInState(ana, s.sessionId), { linked: true });

  // state is single use.
  await assert.rejects(si.finishRedirect('spotify', state, 'good-code', null), (e: any) => e.statusCode === 400);
  assert.equal(callsTo('/spaccounts/api/token').length, 1);
});

test('the request origin is used when no public URL is set', async () => {
  updateSettings({ publicUrl: null } as any);
  try {
    const s = await si.startSignIn(ana, 'spotify', ORIGIN + '/');
    assert.equal(q((s as any).url).get('redirect_uri'), `${ORIGIN}/api/v1/playlist-import/callback/spotify`);
  } finally {
    updateSettings({ publicUrl: 'https://media.example' } as any);
  }
});

test('callback with a wrong state → 400 and no session linked', async () => {
  spotifyRoutes();
  const s = await si.startSignIn(ana, 'spotify', ORIGIN);
  const state = q((s as any).url).get('state')!;
  for (const bad of ['', 'x', state.slice(0, -1) + (state.endsWith('A') ? 'B' : 'A'), b64url(crypto.randomBytes(32))]) {
    await assert.rejects(si.finishRedirect('spotify', bad, 'good-code', null), (e: any) => e.statusCode === 400, bad);
  }
  // The right state for the wrong service is no good either.
  await assert.rejects(si.finishRedirect('tidal', state, 'good-code', null), (e: any) => e.statusCode === 400);
  assert.equal(callsTo('/spaccounts/api/token').length, 0);
  assert.deepEqual(await si.signInState(ana, s.sessionId), { linked: false });
  // The real state still works afterwards.
  await si.finishRedirect('spotify', state, 'good-code', null);
  assert.deepEqual(await si.signInState(ana, s.sessionId), { linked: true });
});

test('when the callback passes the starting browser\'s session id, a link finished elsewhere is refused and burnt', async () => {
  spotifyRoutes();
  const s = await si.startSignIn(ana, 'spotify', ORIGIN);
  const state = q((s as any).url).get('state')!;
  // Someone else's browser (no cookie, or another session's) follows the forwarded link.
  await assert.rejects(si.finishRedirect('spotify', state, 'good-code', null, null), (e: any) => e.statusCode === 400);
  assert.equal(callsTo('/spaccounts/api/token').length, 0, 'no code exchanged');
  const st = await si.signInState(ana, s.sessionId);
  assert.equal(st.linked, false);
  assert.match(st.error!, /same browser/);
  await assert.rejects(si.finishRedirect('spotify', state, 'good-code', null, s.sessionId), (e: any) => e.statusCode === 400, 'state was burnt');

  const t = await si.startSignIn(ana, 'spotify', ORIGIN);
  await assert.rejects(si.finishRedirect('spotify', q((t as any).url).get('state')!, 'good-code', null, s.sessionId), (e: any) => e.statusCode === 400);
  const u = await si.startSignIn(bob, 'spotify', ORIGIN);
  assert.deepEqual(await si.finishRedirect('spotify', q((u as any).url).get('state')!, 'good-code', null, u.sessionId), { userId: bob.id, sessionId: u.sessionId });
  assert.deepEqual(await si.signInState(bob, u.sessionId), { linked: true });
});

test('callback with error=access_denied → the session says "You didn\'t allow access"', async () => {
  spotifyRoutes();
  const s = await si.startSignIn(ana, 'spotify', ORIGIN);
  const r = await si.finishRedirect('spotify', q((s as any).url).get('state')!, null, 'access_denied');
  assert.equal(r.sessionId, s.sessionId);
  assert.deepEqual(await si.signInState(ana, s.sessionId), { linked: false, error: "You didn't allow access", code: 'denied' });
  assert.equal(callsTo('/spaccounts/api/token').length, 0);
  await assert.rejects(si.listSourcePlaylists(ana, s.sessionId), (e: any) => e.statusCode === 400);
});

test('a refused code exchange is reported on the session', async () => {
  spotifyRoutes();
  const s = await si.startSignIn(ana, 'spotify', ORIGIN);
  await si.finishRedirect('spotify', q((s as any).url).get('state')!, 'bad-code', null);
  const st = await si.signInState(ana, s.sessionId);
  assert.equal(st.linked, false);
  assert.match(st.error!, /Spotify sign-in failed/);
  assert.equal(st.code, 'failed');
});

test('Spotify list: Liked Songs first; playlists owned by someone else are listed unreadable with the reason', async () => {
  spotifyRoutes();
  const id = await linkedSpotify();
  const list = await si.listSourcePlaylists(ana, id);
  assert.deepEqual(list.map((p) => p.id), ['liked', 'mine1', 'collab1', 'theirs1']);
  assert.deepEqual(list[0], { id: 'liked', name: 'Liked Songs', trackCount: 120, readable: true });
  assert.deepEqual(list[1], { id: 'mine1', name: 'Mine', trackCount: 250, readable: true });
  assert.equal(list[2].readable, true, 'collaborative');
  assert.equal(list[2].trackCount, 3);
  assert.equal(list[3].readable, false);
  assert.match(list[3].reason!, /copy it into a playlist of your own/i);
  assert.match(list[3].reason!, /TuneMyMusic/);
  for (const c of calls.filter((x) => x.path.startsWith('/spotify/'))) assert.equal(bearer(c), 'Bearer sp-token');
  assert.ok(callsTo('/spotify/v1/me/playlists').every((c) => c.u.searchParams.get('limit') === '50'));
});

test('Spotify read: 250 items take three pages; local files and episodes are skipped', async () => {
  spotifyRoutes();
  const id = await linkedSpotify();
  await si.listSourcePlaylists(ana, id);
  const pl = await si.readSourcePlaylist(ana, id, 'mine1');
  const pages = callsTo('/spotify/v1/playlists/mine1/items');
  assert.equal(pages.length, 3);
  assert.deepEqual(pages.map((c) => c.u.searchParams.get('offset')), ['0', '100', '200']);
  assert.ok(pages.every((c) => c.u.searchParams.get('additional_types') === 'track' && c.u.searchParams.get('limit') === '100'));
  assert.equal(pl.id, 'mine1');
  assert.equal(pl.name, 'Mine');
  assert.equal(pl.tracks.length, 247);
  assert.ok(!pl.tracks.some((t) => t.title === 'local.mp3' || t.title === 'A podcast'));
  assert.deepEqual(pl.tracks[0], { key: 'sptrack0', title: 'Song 0', artists: ['Artist 0', 'Guest'], album: 'Album 0', durationMs: 200000, isrc: 'GBAAA0000000' });
  assert.ok(pl.tracks.some((t) => t.key === 'sptrack8'), 'older "track" shape');
  assert.ok(!pl.truncated);
});

test('Spotify liked: reading "liked" pages through /me/tracks', async () => {
  spotifyRoutes({ liked: 120 });
  const id = await linkedSpotify();
  const pl = await si.readSourcePlaylist(ana, id, 'liked');
  assert.equal(pl.id, 'liked');
  assert.equal(pl.name, 'Liked Songs');
  assert.equal(pl.tracks.length, 120);
  const pages = callsTo('/spotify/v1/me/tracks');
  assert.deepEqual(pages.map((c) => c.u.searchParams.get('offset')), ['0', '50', '100']);
  assert.ok(pages.every((c) => c.u.searchParams.get('limit') === '50'));
  assert.equal(pl.tracks[0].key, 'sptrack1000');
});

test('Spotify liked: a 403 on /me/tracks lists it unreadable with the YourLibrary.json way round', async () => {
  spotifyRoutes({ likedStatus: 403 });
  const id = await linkedSpotify();
  const list = await si.listSourcePlaylists(ana, id);
  assert.equal(list[0].id, 'liked');
  assert.equal(list[0].name, 'Liked Songs');
  assert.equal(list[0].readable, false);
  assert.match(list[0].reason!, /YourLibrary\.json/);
  assert.equal(list.length, 4, 'the playlists are still listed');
});

test('Spotify: a 401 mid-read → "Spotify sign-in has expired: sign in again"', async () => {
  spotifyRoutes();
  const id = await linkedSpotify();
  await assert.rejects(si.readSourcePlaylist(ana, id, 'expiring'), (e: any) => {
    assert.ok(e instanceof UpstreamError);
    assert.equal(e.message, 'Spotify sign-in has expired: sign in again');
    return true;
  });
});

/* ----------------------------------- Google ----------------------------------- */

function googleRoutes() {
  let polls = 0;
  routes.push((req, u, body) => {
    if (u.pathname === '/goauth/device/code' && req.method === 'POST') {
      const f = form(body);
      assert.equal(f.get('client_id'), 'g-client');
      assert.equal(f.get('scope'), 'https://www.googleapis.com/auth/youtube.readonly');
      return { body: { device_code: 'dev-code-1', user_code: 'ABCD-EFGH', verification_url: 'https://www.google.com/device', expires_in: 1800, interval: 5 } };
    }
    if (u.pathname === '/goauth/token' && req.method === 'POST') {
      const f = form(body);
      if (f.get('device_code') !== 'dev-code-1' || f.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:device_code') return { status: 400, body: { error: 'invalid_grant' } };
      if (++polls === 1) return { status: 428, body: { error: 'authorization_pending', error_description: 'Precondition Required' } };
      return { body: { access_token: 'g-token', expires_in: 3599, token_type: 'Bearer', scope: 'https://www.googleapis.com/auth/youtube.readonly' } };
    }
    if (!u.pathname.startsWith('/yt/v3/')) return undefined;
    if (req.headers.authorization !== 'Bearer g-token') return { status: 401, body: { error: { code: 401 } } };
    if (u.searchParams.get('key')) return { status: 400, body: {} };
    if (u.pathname === '/yt/v3/channels') {
      assert.equal(u.searchParams.get('mine'), 'true');
      return { body: { items: [{ id: 'UC1', contentDetails: { relatedPlaylists: { likes: 'LL', uploads: 'UU1' } } }] } };
    }
    if (u.pathname === '/yt/v3/playlists' && u.searchParams.get('mine') === 'true') {
      return { body: { items: [{ id: 'PLgym', snippet: { title: 'Gym' }, contentDetails: { itemCount: 2 } }] } };
    }
    if (u.pathname === '/yt/v3/playlists') return { body: { items: [] } }; // LL is not returned by id
    if (u.pathname === '/yt/v3/playlistItems') {
      const list = u.searchParams.get('playlistId');
      if (list === 'LL') {
        const second = u.searchParams.get('pageToken') === 'p2';
        const vid = second ? 'vid2' : 'vid1';
        return { body: { items: [{ snippet: { title: second ? 'Adele - Hello (Official Video)' : 'Rolling in the Deep', videoOwnerChannelTitle: second ? 'AdeleVEVO' : 'Adele - Topic', resourceId: { videoId: vid } } }], nextPageToken: second ? undefined : 'p2' } };
      }
      if (list === 'PLgym') return { body: { items: [{ snippet: { title: 'Eye of the Tiger', videoOwnerChannelTitle: 'Survivor - Topic', resourceId: { videoId: 'vid3' } } }] } };
      return { status: 404, body: {} };
    }
    if (u.pathname === '/yt/v3/videos') return { body: { items: u.searchParams.get('id')!.split(',').map((id) => ({ id, contentDetails: { duration: 'PT3M45S' } })) } };
    return undefined;
  });
}

test('Google device flow: authorization_pending, then a token → linked; polls respect the interval', async () => {
  googleRoutes();
  const s = await si.startSignIn(ana, 'youtube', ORIGIN);
  assert.equal(s.kind, 'device');
  if (s.kind !== 'device') return;
  assert.equal(s.userCode, 'ABCD-EFGH');
  assert.equal(s.verificationUrl, 'https://www.google.com/device');
  assert.ok(Date.parse(s.expiresAt) > clock);
  assert.deepEqual(await si.signInState(ana, s.sessionId), { linked: false });
  assert.equal(callsTo('/goauth/token').length, 1);
  // Asked again too soon: Google is not polled.
  clock += 2000;
  assert.deepEqual(await si.signInState(ana, s.sessionId), { linked: false });
  assert.equal(callsTo('/goauth/token').length, 1);
  clock += 4000;
  assert.deepEqual(await si.signInState(ana, s.sessionId), { linked: true });
  const f = form(callsTo('/goauth/token')[1].body);
  assert.equal(f.get('client_secret'), 'g-secret', 'sent when configured');
  assert.match(String(callsTo('/goauth/token')[1].headers['content-type']), /^application\/x-www-form-urlencoded/);
  // Linked sessions are not polled again.
  assert.deepEqual(await si.signInState(ana, s.sessionId), { linked: true });
  assert.equal(callsTo('/goauth/token').length, 2);
});

test('Google: access_denied while polling → "You didn\'t allow access"', async () => {
  routes.push((req, u) => {
    if (u.pathname === '/goauth/device/code') return { body: { device_code: 'd2', user_code: 'X', verification_url: 'https://www.google.com/device', expires_in: 1800, interval: 5 } };
    if (u.pathname === '/goauth/token') return { status: 403, body: { error: 'access_denied' } };
    return undefined;
  });
  const s = await si.startSignIn(ana, 'youtube', ORIGIN);
  assert.deepEqual(await si.signInState(ana, s.sessionId), { linked: false, error: "You didn't allow access", code: 'denied' });
});

test('Google: an expired device code and any other refusal carry stable codes for the page to translate', async () => {
  let err = 'expired_token';
  routes.push((req, u) => {
    if (u.pathname === '/goauth/device/code') return { body: { device_code: 'd3', user_code: 'X', verification_url: 'https://www.google.com/device', expires_in: 1800, interval: 5 } };
    if (u.pathname === '/goauth/token') return { status: 400, body: { error: err } };
    return undefined;
  });
  const s = await si.startSignIn(ana, 'youtube', ORIGIN);
  assert.deepEqual(await si.signInState(ana, s.sessionId), { linked: false, error: 'The sign-in code has expired: start again', code: 'expired' });
  err = 'invalid_client';
  const t = await si.startSignIn(ana, 'youtube', ORIGIN);
  const st = await si.signInState(ana, t.sessionId);
  assert.equal(st.code, 'failed');
  assert.match(st.error!, /Google sign-in failed \(invalid_client\)/);
});

async function linkedGoogle() {
  googleRoutes();
  const s = await si.startSignIn(ana, 'youtube', ORIGIN);
  await si.signInState(ana, s.sessionId);
  clock += 6000;
  assert.equal((await si.signInState(ana, s.sessionId)).linked, true);
  return s.sessionId;
}

test('Google list: liked videos first (relatedPlaylists.likes), reading it pages through the likes playlist', async () => {
  const id = await linkedGoogle();
  const list = await si.listSourcePlaylists(ana, id);
  assert.deepEqual(list.map((p) => [p.id, p.name, p.readable]), [['liked', 'Liked Songs', true], ['PLgym', 'Gym', true]]);
  assert.equal(list[1].trackCount, 2);
  const liked = await si.readSourcePlaylist(ana, id, 'liked');
  assert.equal(liked.id, 'liked');
  assert.equal(liked.name, 'Liked Songs');
  assert.deepEqual(liked.tracks.map((t) => [t.key, t.artists[0], t.title]), [['vid1', 'Adele', 'Rolling in the Deep'], ['vid2', 'Adele', 'Hello']]);
  const pages = callsTo('/yt/v3/playlistItems');
  assert.equal(pages.length, 2);
  assert.ok(pages.every((c) => c.u.searchParams.get('playlistId') === 'LL'));
  const gym = await si.readSourcePlaylist(ana, id, 'PLgym');
  assert.equal(gym.name, 'Gym');
  assert.equal(gym.tracks[0].title, 'Eye of the Tiger');
});

test('Google list: no liked list from the service → listed unreadable with a reason', async () => {
  routes.push((_req, u) => (u.pathname === '/yt/v3/channels' ? { status: 403, body: { error: { code: 403 } } } : undefined));
  const id = await linkedGoogle();
  const list = await si.listSourcePlaylists(ana, id);
  assert.equal(list[0].id, 'liked');
  assert.equal(list[0].readable, false);
  assert.ok(list[0].reason);
  assert.equal(list[1].id, 'PLgym');
});

/* ----------------------------------- Tidal ----------------------------------- */

const tdTrack = (id: string, artist: string, album: string, extra: Record<string, unknown> = {}) => [
  { id, type: 'tracks', attributes: { title: `Track ${id}`, duration: 'PT3M5S', isrc: `ISRC${id}`, ...extra }, relationships: { artists: { data: [{ id: `a-${artist}`, type: 'artists' }] }, albums: { data: [{ id: `al-${album}`, type: 'albums' }] } } },
  { id: `a-${artist}`, type: 'artists', attributes: { name: artist } },
  { id: `al-${album}`, type: 'albums', attributes: { title: album } },
];

function tidalRoutes(o: { likedStatus?: number } = {}) {
  routes.push((req, u, body) => {
    if (u.pathname === '/tidalauth/v1/oauth2/token' && req.method === 'POST') {
      const f = form(body);
      if (f.get('code') !== 'tidal-code') return { status: 400, body: { error: 'invalid_grant' } };
      return { body: { access_token: 'td-token', token_type: 'Bearer', expires_in: 86400, user_id: 99 } };
    }
    if (!u.pathname.startsWith('/tidal/')) return undefined;
    if (req.headers.authorization !== 'Bearer td-token') return { status: 401, body: { errors: [{ status: '401' }] } };
    const cursor = u.searchParams.get('page[cursor]');
    if (u.pathname === '/tidal/v2/users/me') return { body: { data: { id: 'tu1', type: 'users', attributes: { country: 'GB' } } } };
    if (u.pathname === '/tidal/v2/userCollections/tu1/relationships/tracks') {
      if (o.likedStatus) return { status: o.likedStatus, body: { errors: [{ status: String(o.likedStatus) }] } };
      if (!cursor) return { body: { data: [{ id: 't1', type: 'tracks' }], included: tdTrack('t1', 'Daft Punk', 'Discovery'), links: { self: '/userCollections/tu1/relationships/tracks', next: '/userCollections/tu1/relationships/tracks?countryCode=GB&page%5Bcursor%5D=c2' } } };
      // Second page: the track comes without its artist (fetched separately).
      if (cursor === 'c2') return { body: { data: [{ id: 't2', type: 'tracks' }], included: [], links: {} } };
    }
    if (u.pathname === '/tidal/v2/tracks') {
      assert.equal(u.searchParams.get('filter[id]'), 't2');
      return { body: { data: [tdTrack('t2', 'Air', 'Moon Safari')[0]], included: tdTrack('t2', 'Air', 'Moon Safari').slice(1) } };
    }
    if (u.pathname === '/tidal/v2/userCollections/tu1/relationships/playlists') {
      return { body: { data: [{ id: 'tp-1', type: 'playlists' }], included: [{ id: 'tp-1', type: 'playlists', attributes: { name: 'Road trip', numberOfItems: 3 } }], links: {} } };
    }
    if (u.pathname === '/tidal/v2/playlists/tp-1/relationships/items') {
      if (!cursor) return { body: { data: [{ id: 't3', type: 'tracks' }, { id: 'v1', type: 'videos' }], included: [...tdTrack('t3', 'Röyksopp', 'Melody A.M.', { version: 'Remastered' }), { id: 'v1', type: 'videos', attributes: { title: 'A video' } }], links: { next: '/playlists/tp-1/relationships/items?page%5Bcursor%5D=n2' } } };
      if (cursor === 'n2') return { body: { data: [{ id: 't4', type: 'tracks' }], included: tdTrack('t4', 'Moby', 'Play'), links: {} } };
    }
    if (u.pathname === '/tidal/v2/playlists/tp-1') return { body: { data: { id: 'tp-1', type: 'playlists', attributes: { name: 'Road trip' } } } };
    return undefined;
  });
}

async function linkedTidal() {
  tidalRoutes();
  const s = await si.startSignIn(ana, 'tidal', ORIGIN);
  await si.finishRedirect('tidal', q((s as any).url).get('state')!, 'tidal-code', null);
  return s;
}

test('Tidal: PKCE sign-in against the official API, secret sent when configured', async () => {
  const s = await linkedTidal();
  assert.equal(s.kind, 'redirect');
  const u = new URL((s as any).url);
  assert.equal(u.origin + u.pathname, `${BASE}/tidallogin/authorize`);
  assert.equal(u.searchParams.get('client_id'), 'td-client');
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.deepEqual(u.searchParams.get('scope')!.split(' ').sort(), ['collection.read', 'playlists.read']);
  assert.equal(u.searchParams.get('redirect_uri'), 'https://media.example/api/v1/playlist-import/callback/tidal');
  const f = form(callsTo('/tidalauth/v1/oauth2/token')[0].body);
  assert.equal(f.get('client_secret'), 'td-secret');
  assert.equal(b64url(crypto.createHash('sha256').update(f.get('code_verifier')!).digest()), u.searchParams.get('code_challenge'));
  assert.deepEqual(await si.signInState(ana, s.sessionId), { linked: true });
});

test('Tidal: liked first, playlists from the user collection; reading follows cursors', async () => {
  const s = await linkedTidal();
  const list = await si.listSourcePlaylists(ana, s.sessionId);
  assert.deepEqual(list.map((p) => [p.id, p.name, p.readable]), [['liked', 'Liked Songs', true], ['tp-1', 'Road trip', true]]);
  assert.equal(list[1].trackCount, 3);
  assert.equal(callsTo('/tidal/v2/userCollections/tu1/relationships/playlists')[0].u.searchParams.get('include'), 'playlists');

  const pl = await si.readSourcePlaylist(ana, s.sessionId, 'tp-1');
  assert.equal(pl.name, 'Road trip');
  assert.deepEqual(pl.tracks, [
    { key: 't3', title: 'Track t3 (Remastered)', artists: ['Röyksopp'], album: 'Melody A.M.', durationMs: 185000, isrc: 'ISRCt3' },
    { key: 't4', title: 'Track t4', artists: ['Moby'], album: 'Play', durationMs: 185000, isrc: 'ISRCt4' },
  ]);
  const pages = callsTo('/tidal/v2/playlists/tp-1/relationships/items');
  assert.equal(pages.length, 2);
  assert.equal(pages[0].u.searchParams.get('include'), 'items,items.artists,items.albums');
  assert.equal(pages[1].u.searchParams.get('page[cursor]'), 'n2');
  assert.ok(calls.filter((c) => c.path.startsWith('/tidal/')).every((c) => bearer(c) === 'Bearer td-token'));

  const liked = await si.readSourcePlaylist(ana, s.sessionId, 'liked');
  assert.equal(liked.id, 'liked');
  assert.equal(liked.name, 'Liked Songs');
  assert.deepEqual(liked.tracks.map((t) => [t.key, t.artists, t.album]), [['t1', ['Daft Punk'], 'Discovery'], ['t2', ['Air'], 'Moon Safari']]);
  assert.ok(callsTo('/tidal/v2/userCollections/tu1/relationships/tracks').length >= 2, 'paged through the liked endpoint');
});

test('Tidal: a refused collection lists liked unreadable', async () => {
  tidalRoutes({ likedStatus: 403 });
  const s = await si.startSignIn(ana, 'tidal', ORIGIN);
  await si.finishRedirect('tidal', q((s as any).url).get('state')!, 'tidal-code', null);
  const list = await si.listSourcePlaylists(ana, s.sessionId);
  assert.equal(list[0].id, 'liked');
  assert.equal(list[0].readable, false);
  assert.ok(list[0].reason);
});

/* ------------------------------------ Plex ------------------------------------ */

function plexRoutes(state: { linked: boolean }) {
  const PMS = `${BASE}/pms`;
  routes.push((req, u) => {
    if (u.pathname === '/plextv/api/v2/pins' && req.method === 'POST') return { body: { id: 5151, code: 'PL12', expiresAt: new Date(Date.now() + 900_000).toISOString() } };
    if (u.pathname === '/plextv/api/v2/pins/5151') return { body: { id: 5151, authToken: state.linked ? 'plex-account' : null } };
    if (u.pathname === '/plextv/api/v2/resources') {
      if (req.headers['x-plex-token'] !== 'plex-account') return { status: 401, body: {} };
      return { body: [{ name: 'Home Plex', clientIdentifier: 'mach-9', provides: 'server', owned: true, accessToken: 'srv-9', connections: [{ uri: PMS, local: false, relay: false }] }] };
    }
    if (!u.pathname.startsWith('/pms')) return undefined;
    if (u.pathname === '/pms/identity') return { body: { MediaContainer: { machineIdentifier: 'mach-9' } } };
    if (req.headers['x-plex-token'] !== 'srv-9') return { status: 401, body: {} };
    if (u.pathname === '/pms/playlists') {
      assert.equal(u.searchParams.get('playlistType'), 'audio');
      return { body: { MediaContainer: { totalSize: 1, Metadata: [{ ratingKey: '77', title: 'Dinner', playlistType: 'audio', leafCount: 2 }] } } };
    }
    if (u.pathname === '/pms/playlists/77/items') {
      return { body: { MediaContainer: { totalSize: 2, Metadata: [
        { ratingKey: '501', type: 'track', title: 'So What', grandparentTitle: 'Miles Davis', parentTitle: 'Kind of Blue', duration: 562000, Guid: [{ id: 'mbid://11111111-2222-3333-4444-555555555555' }], Media: [{ Part: [{ file: '/music/Miles Davis/Kind of Blue/01 So What.flac' }] }] },
        { ratingKey: '502', type: 'track', title: 'Blue in Green', grandparentTitle: 'Various', originalTitle: 'Bill Evans', parentTitle: 'Kind of Blue', duration: 337000, Media: [{ Part: [{ file: '/music/Miles Davis/Kind of Blue/03 Blue in Green.flac' }] }] },
      ] } } };
    }
    return undefined;
  });
}

test('Plex: PIN sign-in, audio playlists from the user\'s servers, items carry file paths and MBIDs', async () => {
  const state = { linked: false };
  plexRoutes(state);
  const s = await si.startSignIn(ana, 'plex', ORIGIN);
  assert.equal(s.kind, 'plex');
  if (s.kind !== 'plex') return;
  assert.equal(s.code, 'PL12');
  assert.match(s.authUrl, /^https:\/\/app\.plex\.tv\/auth#\?clientID=/);
  assert.deepEqual(await si.signInState(ana, s.sessionId), { linked: false });
  state.linked = true;
  assert.deepEqual(await si.signInState(ana, s.sessionId), { linked: true });
  const list = await si.listSourcePlaylists(ana, s.sessionId);
  assert.equal(list.length, 1, 'Plex has no liked list');
  assert.equal(list[0].name, 'Dinner');
  assert.equal(list[0].trackCount, 2);
  assert.equal(list[0].readable, true);
  const pl = await si.readSourcePlaylist(ana, s.sessionId, list[0].id);
  assert.equal(pl.name, 'Dinner');
  assert.deepEqual(pl.tracks.map((t) => t.filePath), ['/music/Miles Davis/Kind of Blue/01 So What.flac', '/music/Miles Davis/Kind of Blue/03 Blue in Green.flac']);
  assert.equal(pl.tracks[0].mbid, '11111111-2222-3333-4444-555555555555');
  assert.deepEqual(pl.tracks[0].artists, ['Miles Davis']);
  assert.deepEqual(pl.tracks[1].artists, ['Bill Evans']);
  assert.equal(pl.tracks[0].album, 'Kind of Blue');
  assert.equal(pl.tracks[0].durationMs, 562000);
  await assert.rejects(si.readSourcePlaylist(ana, s.sessionId, 'mach-x:77'), (e: any) => e.statusCode === 404 || e.statusCode === 400);
});

/* ------------------------------- sessions & users ------------------------------- */

test('another user cannot use the first user\'s session: 404 everywhere, and ending it does nothing', async () => {
  spotifyRoutes();
  const id = await linkedSpotify(ana);
  const is404 = (e: any) => e.statusCode === 404;
  await assert.rejects(si.signInState(bob, id), is404);
  await assert.rejects(si.listSourcePlaylists(bob, id), is404);
  await assert.rejects(si.readSourcePlaylist(bob, id, 'mine1'), is404);
  si.endSession(bob, id);
  assert.deepEqual(await si.signInState(ana, id), { linked: true });
  // An unknown id looks the same as someone else's.
  await assert.rejects(si.signInState(ana, 'nope'), is404);
  si.endSession(ana, id);
  await assert.rejects(si.signInState(ana, id), is404);
});

test('a session is gone after 30 minutes, and its state can no longer finish', async () => {
  spotifyRoutes();
  const id = await linkedSpotify();
  clock += 29 * 60_000;
  assert.deepEqual(await si.signInState(ana, id), { linked: true });
  clock += 61_000;
  await assert.rejects(si.signInState(ana, id), (e: any) => e.statusCode === 404);
  await assert.rejects(si.listSourcePlaylists(ana, id), (e: any) => e.statusCode === 404);

  const s = await si.startSignIn(ana, 'spotify', ORIGIN);
  clock += 31 * 60_000;
  await assert.rejects(si.finishRedirect('spotify', q((s as any).url).get('state')!, 'good-code', null), (e: any) => e.statusCode === 400);
  assert.equal(callsTo('/spaccounts/api/token').length, 1, 'only the first sign-in exchanged a code');
});

test('a sign-in session ends at 30 minutes even while an import reads from it; a read under way stops at its next request', async () => {
  spotifyRoutes();
  const id = await linkedSpotify();
  si.claimSession(ana, id);
  clock += 30 * 60_000;
  await assert.rejects(si.signInState(ana, id), (e: any) => e.statusCode === 404, 'gone at 30 minutes, though an import uses it');
  await assert.rejects(si.readSourcePlaylist(ana, id, 'mine1'), (e: any) => e.statusCode === 404);

  // The 30 minutes run out half way through reading a playlist: the token is wiped and the next page isn't asked for.
  clock = Date.now();
  const again = await linkedSpotify();
  si.claimSession(ana, again);
  let pages = 0;
  routes.unshift((_req, u) => {
    if (u.pathname !== '/spotify/v1/playlists/mine1/items') return undefined;
    if (++pages === 2) {
      clock += 30 * 60_000;
      void si.signInState(ana, again).catch(() => undefined); // anything that looks the session up drops it now
    }
    return undefined;
  });
  await assert.rejects(si.readSourcePlaylist(ana, again, 'mine1'), (e: any) => e.code === 'signin_expired');
  assert.equal(pages, 2, 'no request to Spotify once the session has ended');
});

test('a file or link session an import reads from outlives its 30 minutes (it holds no token); ending the import ends it', async () => {
  const file = si.openStaticSession(ana, 'file', [{ id: 'x', name: 'X', tracks: [] }]);
  const idle = si.openStaticSession(ana, 'file', [{ id: 'y', name: 'Y', tracks: [] }]);
  si.claimSession(ana, file);
  clock += 45 * 60_000;
  assert.deepEqual(await si.signInState(ana, file), { linked: true }, 'still there while the import reads from it');
  assert.equal((await si.readSourcePlaylist(ana, file, 'x')).name, 'X');
  await assert.rejects(si.signInState(ana, idle), (e: any) => e.statusCode === 404, 'one no import uses ends at 30 minutes');
  si.endSession(ana, file);
  await assert.rejects(si.signInState(ana, file), (e: any) => e.statusCode === 404);
});

test('a public address that is missing or not http(s) points at Server settings → General', async () => {
  updateSettings({ publicUrl: null } as any);
  try {
    await assert.rejects(si.startSignIn(ana, 'spotify', 'not a url'), (e: any) => e.statusCode === 400 && /Server settings → General → Public URL/.test(e.message));
  } finally {
    updateSettings({ publicUrl: 'https://media.example' } as any);
  }
});

test('at most 3 open sessions per user (static sessions count too): a 4th evicts the oldest one not in use by a job, unlinked first', async () => {
  spotifyRoutes();
  const live = (user: typeof ana, id: string) => si.signInState(user, id).then(() => true, (e: any) => (e.statusCode === 404 ? false : Promise.reject(e)));
  const linkedId = await linkedSpotify(); // oldest, signed in
  const pending = await si.startSignIn(ana, 'tidal', ORIGIN); // not signed in
  const file = si.openStaticSession(ana, 'file', [{ id: 'x', name: 'X', tracks: [] }]);
  const bobs = await si.startSignIn(bob, 'spotify', ORIGIN); // other users are not affected

  clock += 1000;
  const fourth = si.openStaticSession(ana, 'deezer', []);
  assert.equal(await live(ana, pending.sessionId), false, 'the unlinked sign-in goes first');
  assert.ok(await live(ana, linkedId) && await live(ana, file) && await live(ana, fourth));

  // A session a running job reads from is never evicted: the oldest idle one goes instead.
  si.claimSession(ana, linkedId);
  clock += 1000;
  const fifth = await si.startSignIn(ana, 'spotify', ORIGIN);
  assert.equal(await live(ana, file), false);
  assert.ok(await live(ana, linkedId), 'in use by a job');
  clock += 1000;
  si.openStaticSession(ana, 'file', []);
  assert.equal(await live(ana, fifth.sessionId), false, 'the unlinked one again, before older linked or static ones');
  assert.ok(await live(ana, fourth));
  assert.ok(await live(ana, linkedId));
  assert.ok(await live(bob, bobs.sessionId));
  si.endSession(ana, linkedId);
  assert.equal(await live(ana, linkedId), false);
});

test('a session in use by a job: claimed once, only by its owner, and only when signed in', async () => {
  spotifyRoutes();
  const id = await linkedSpotify();
  await assert.rejects(async () => si.claimSession(bob, id), (e: any) => e.statusCode === 404);
  assert.equal(si.claimSession(ana, id), 'spotify');
  await assert.rejects(async () => si.claimSession(ana, id), (e: any) => e.statusCode === 409);
  const pending = await si.startSignIn(ana, 'tidal', ORIGIN);
  await assert.rejects(async () => si.claimSession(ana, pending.sessionId), (e: any) => e.statusCode === 400);
});

test('a token exchange is never re-sent after a server error or a timeout (the code may have been used); 429 is retried', async () => {
  let n = 0;
  let mode: 'error' | 'slow' | 'limited' = 'error';
  routes.push((req, u) => {
    if (u.pathname !== '/spaccounts/api/token') return undefined;
    n++;
    if (mode === 'error') return { status: 502, body: { error: 'bad gateway' } };
    if (mode === 'limited' && n === 1) return { status: 429, body: {}, headers: { 'retry-after': '1' } };
    if (mode === 'slow') return { status: 200, body: { access_token: 'late' }, headers: { 'x-delay': '1' } };
    return { body: { access_token: 'sp-token' } };
  });
  const s1 = await si.startSignIn(ana, 'spotify', ORIGIN);
  await si.finishRedirect('spotify', q((s1 as any).url).get('state')!, 'good-code', null);
  assert.equal(n, 1, 'one exchange after a 502');
  assert.match((await si.signInState(ana, s1.sessionId)).error!, /did not answer/);
  assert.equal((await si.signInState(ana, s1.sessionId)).code, 'failed');

  // A plain GET is still retried after a 5xx.
  const { providerFetch } = await import('../src/services/metadata/http.ts');
  n = 0;
  await assert.rejects(providerFetch('spotifyAccounts', `${BASE}/spaccounts/api/token`, { ttlHours: 0 }));
  assert.equal(n, 3, 'GET retried');

  // A form POST that times out is not re-sent.
  n = 0;
  mode = 'slow';
  await assert.rejects(providerFetch('spotifyAccounts', `${BASE}/spaccounts/api/token`, { method: 'POST', form: { code: 'c' }, timeoutMs: 100 }));
  assert.equal(n, 1, 'form POST not retried after a timeout');

  // 429 with Retry-After: the request was turned away unprocessed, so it is sent again.
  n = 0;
  mode = 'limited';
  const s2 = await si.startSignIn(ana, 'spotify', ORIGIN);
  await si.finishRedirect('spotify', q((s2 as any).url).get('state')!, 'good-code', null);
  assert.equal(n, 2);
  assert.deepEqual(await si.signInState(ana, s2.sessionId), { linked: true });
});

test('static (link / file) sessions: list and read their playlists, owner only', async () => {
  const tracks = [{ key: 'k1', title: 'One', artists: ['A'] }, { key: 'k2', title: 'Two', artists: ['B'] }];
  const id = si.openStaticSession(ana, 'file', [{ id: 'Mix', name: 'Mix', tracks }, { id: 'liked', name: 'Liked Songs', tracks: tracks.slice(0, 1) }]);
  assert.deepEqual(await si.listSourcePlaylists(ana, id), [
    { id: 'Mix', name: 'Mix', trackCount: 2, readable: true },
    { id: 'liked', name: 'Liked Songs', trackCount: 1, readable: true },
  ]);
  assert.deepEqual((await si.readSourcePlaylist(ana, id, 'Mix')).tracks, tracks);
  assert.deepEqual(await si.signInState(ana, id), { linked: true });
  await assert.rejects(si.readSourcePlaylist(ana, id, 'Other'), (e: any) => e.statusCode === 404);
  await assert.rejects(si.listSourcePlaylists(bob, id), (e: any) => e.statusCode === 404);
  clock += 30 * 60_000 + 1;
  await assert.rejects(si.listSourcePlaylists(ana, id), (e: any) => e.statusCode === 404);
});

test('sign-in needs the feature on, an adult profile and the service set up', async () => {
  updateSettings({ playlistImport: { enabled: false } } as any);
  try {
    await assert.rejects(si.startSignIn(ana, 'spotify', ORIGIN), (e: any) => e.statusCode === 403);
  } finally {
    updateSettings({ playlistImport: { enabled: true } } as any);
  }
  await assert.rejects(si.startSignIn({ ...ana, isKids: true }, 'spotify', ORIGIN), (e: any) => e.statusCode === 403);
  updateSettings({ playlistImport: { spotify: { clientId: '' } } } as any);
  try {
    assert.equal(si.sourcesAvailable().spotify, false);
    await assert.rejects(si.startSignIn(ana, 'spotify', ORIGIN), (e: any) => e.statusCode === 400);
  } finally {
    updateSettings({ playlistImport: { spotify: { clientId: 'sp-client' } } } as any);
  }
  await assert.rejects(si.startSignIn(ana, 'deezer' as any, ORIGIN), (e: any) => e.statusCode === 400);
});

test('sourcesAvailable reports sign-in availability', () => {
  assert.deepEqual(si.sourcesAvailable(), { spotify: true, tidal: true, youtube: true, deezer: true, plex: true, file: true });
  updateSettings({ playlistImport: { tidal: { clientId: '' }, google: { clientId: '' } } } as any);
  try {
    assert.deepEqual(si.sourcesAvailable(), { spotify: true, tidal: false, youtube: false, deezer: true, plex: true, file: true });
  } finally {
    updateSettings({ playlistImport: { tidal: { clientId: 'td-client' }, google: { clientId: 'g-client' } } } as any);
  }
});

test('tokens never leave memory: nothing about the session lands in the database', async () => {
  spotifyRoutes();
  const id = await linkedSpotify();
  await si.listSourcePlaylists(ana, id);
  const { db } = await import('../src/db.ts');
  const dump = JSON.stringify(db.all('SELECT * FROM settings')) + JSON.stringify(db.all('SELECT key, body FROM metadata_cache'));
  assert.ok(!dump.includes('sp-token') && !dump.includes('sp-refresh') && !dump.includes(id));
});
