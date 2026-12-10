// Settings → Import my watch history: a user brings their own Jellyfin / Plex history, signing in as themselves.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

/* ----------------------------- stub Jellyfin ----------------------------- */

const U_ME = '11111111222233334444555555555555';
const USER_TOKEN = 'jf-user-token-1';
const MATRIX = { Id: 'jm1', Name: 'The Matrix', Type: 'Movie', ProductionYear: 1999, ProviderIds: { Tmdb: '603' } };
const PILOT = { Id: 'je1', Name: 'Pilot', Type: 'Episode', SeriesId: 'jser1', SeriesName: 'Breaking Bad', ParentIndexNumber: 1, IndexNumber: 1, ProviderIds: {} };
const EP2 = { Id: 'je2', Name: 'Cat in the Bag', Type: 'Episode', SeriesId: 'jser1', SeriesName: 'Breaking Bad', ParentIndexNumber: 1, IndexNumber: 2, ProviderIds: {} };
const SERIES = { Id: 'jser1', Name: 'Breaking Bad', Type: 'Series', ProductionYear: 2008, ProviderIds: { Tvdb: '81189' } };
const UNKNOWN = { Id: 'jx', Name: 'Nowhere Film', Type: 'Movie', ProductionYear: 2001, ProviderIds: {} };
const ud = (o: Record<string, unknown>) => ({ Played: false, PlaybackPositionTicks: 0, PlayCount: 0, IsFavorite: false, ...o });
const jf = { signIns: 0, logouts: 0, bodies: [] as string[] };

const jellyfin = http.createServer((req, res) => {
  const u = new URL(req.url ?? '/', 'http://x');
  const send = (body: unknown, status = 200) => void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (u.pathname === '/Users/AuthenticateByName' && req.method === 'POST') {
      jf.signIns++;
      jf.bodies.push(body);
      const b = JSON.parse(body);
      if (b.Username !== 'me' || b.Pw !== 'secret-pw') return send({ message: 'bad' }, 401);
      return send({ AccessToken: USER_TOKEN, User: { Id: U_ME, Name: 'me' } });
    }
    const token = /Token="([^"]+)"/.exec(String(req.headers.authorization ?? req.headers['x-emby-authorization'] ?? ''))?.[1] ?? req.headers['x-emby-token'];
    if (token !== USER_TOKEN) return send({ message: 'unauthorized' }, 401);
    if (u.pathname === '/System/Info/Public') return send({ Id: 'jf-1', ServerName: 'Friend Jelly', Version: '10.10.3' });
    if (u.pathname === '/Sessions/Logout') {
      jf.logouts++;
      return void res.writeHead(204).end();
    }
    // Admin-only for a normal user.
    if (u.pathname === '/Users' || u.pathname === '/Library/VirtualFolders' || u.pathname.startsWith('/user_usage_stats')) return send({ message: 'forbidden' }, 403);
    const m = u.pathname.match(/^\/Users\/([^/]+)\/Items$/);
    if (m) {
      if (m[1] !== U_ME) return send({ message: 'forbidden' }, 403);
      if (u.searchParams.get('Ids')) return send({ Items: u.searchParams.get('Ids')!.split(',').map((id) => [SERIES].find((x) => x.Id === id)).filter(Boolean) });
      const f = u.searchParams.get('Filters');
      const list = f === 'IsPlayed'
        ? [{ ...MATRIX, UserData: ud({ Played: true, PlayCount: 2, LastPlayedDate: '2026-10-01T20:00:00Z' }) }, { ...PILOT, UserData: ud({ Played: true, PlayCount: 1 }) }, { ...UNKNOWN, UserData: ud({ Played: true }) }]
        : f === 'IsResumable' ? [{ ...EP2, UserData: ud({ PlaybackPositionTicks: 300000 * 10000, LastPlayedDate: '2026-10-02T20:00:00Z' }) }]
          : f === 'IsFavorite' ? [{ ...SERIES, UserData: ud({ IsFavorite: true }) }] : [];
      return send({ Items: list, TotalRecordCount: list.length });
    }
    send({ message: 'not found' }, 404);
  });
});
await new Promise<void>((r) => jellyfin.listen(0, '127.0.0.1', r));
const JF_URL = `http://127.0.0.1:${(jellyfin.address() as AddressInfo).port}`;

/* ----------------------------- stub plex.tv + PMS ----------------------------- */

/** `via`: which PIN the user completes (the typed 4-character code, or the one-click link's strong code). */
const plexState = { linked: false, via: 'link' as 'typed' | 'link', strongFails: false };
const pms = http.createServer((req, res) => {
  const u = new URL(req.url ?? '/', 'http://x');
  const send = (body: unknown, status = 200) => void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  if (u.pathname === '/identity') return send({ MediaContainer: { machineIdentifier: 'mach-1' } });
  if (req.headers['x-plex-token'] !== 'srv-token') return send({}, 401);
  if (u.pathname === '/') return send({ MediaContainer: { friendlyName: 'Home Plex', version: '1.40' } });
  if (u.pathname === '/library/sections') return send({ MediaContainer: { Directory: [{ key: '1', type: 'movie', title: 'Movies' }] } });
  if (u.pathname === '/library/sections/1/all') {
    const list = u.searchParams.get('unwatched') === '0'
      ? [{ ratingKey: '10', type: 'movie', title: 'The Matrix', year: 1999, Guid: [{ id: 'tmdb://603' }], viewCount: 3, lastViewedAt: 1_760_000_000 }]
      : u.searchParams.get('inProgress') === '1' ? [{ ratingKey: '11', type: 'movie', title: 'Heat', year: 1995, viewOffset: 600000, lastViewedAt: 1_760_000_500 }] : [];
    return send({ MediaContainer: { totalSize: list.length, Metadata: list } });
  }
  if (u.pathname === '/status/sessions/history/all') {
    assert.equal(u.searchParams.get('accountID'), '1');
    const list = [{ ratingKey: '10', type: 'movie', title: 'The Matrix', viewedAt: 1_760_000_000 }, { ratingKey: '10', type: 'movie', title: 'The Matrix', viewedAt: 1_750_000_000 }];
    return send({ MediaContainer: { totalSize: list.length, Metadata: list } });
  }
  send({}, 404);
});
await new Promise<void>((r) => pms.listen(0, '127.0.0.1', r));
const PMS_URL = `http://127.0.0.1:${(pms.address() as AddressInfo).port}`;
const plexTv = http.createServer((req, res) => {
  const u = new URL(req.url ?? '/', 'http://x');
  const send = (body: unknown, status = 200) => void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  if (u.pathname === '/api/v2/pins' && req.method === 'POST') {
    // app.plex.tv/auth only takes strong codes; a short one is for plex.tv/link.
    if (u.searchParams.get('strong') === 'true') return plexState.strongFails ? send({}, 500) : send({ id: 4343, code: 'strong-code-for-the-link-0123', expiresAt: new Date(Date.now() + 900_000).toISOString() });
    return send({ id: 4242, code: 'AB12', expiresAt: new Date(Date.now() + 900_000).toISOString() });
  }
  if (u.pathname === '/api/v2/pins/4242') return send({ id: 4242, authToken: plexState.linked && plexState.via === 'typed' ? 'account-token' : null });
  if (u.pathname === '/api/v2/pins/4343') return send({ id: 4343, authToken: plexState.linked && plexState.via === 'link' ? 'account-token' : null });
  if (u.pathname === '/api/v2/resources') {
    if (req.headers['x-plex-token'] !== 'account-token') return send({}, 401);
    return send([
      { name: 'Home Plex', clientIdentifier: 'mach-1', provides: 'server', owned: true, accessToken: 'srv-token', connections: [{ uri: PMS_URL, local: false, relay: false }] },
      { name: 'A player', clientIdentifier: 'p-1', provides: 'player' },
    ]);
  }
  send({}, 404);
});
await new Promise<void>((r) => plexTv.listen(0, '127.0.0.1', r));
process.env.MEDIAMAX_PLEX_TV_URL = `http://127.0.0.1:${(plexTv.address() as AddressInfo).port}`;

/* ----------------------------- fixtures ----------------------------- */

const { db } = await import('../src/db.ts');
const auth = await import('../src/services/auth.ts');
const { saveImportConfig } = await import('../src/services/import/common.ts');
const { updateSettings } = await import('../src/services/settings.ts');
const { _resetSelfImport } = await import('../src/services/import/self.ts');
const { buildApp } = await import('../src/app.ts');
const app = await buildApp();
after(async () => {
  await app.close();
  for (const s of [jellyfin, pms, plexTv]) await new Promise<void>((r) => s.close(() => r()));
});

const now = new Date().toISOString();
for (const [id, name, type] of [['sl-movies', 'Films', 'movies'], ['sl-tv', 'Television', 'shows']]) db.insert('libraries', { id, name, type, paths: '[]', created_at: now });
const item = (id: string, library_id: string, type: string, title: string, extra: Record<string, unknown> = {}) =>
  db.insert('items', { id, library_id, type, title, sort_title: title.toLowerCase(), added_at: now, updated_at: now, ...extra });
item('sm-matrix', 'sl-movies', 'movie', 'The Matrix', { year: 1999, external_ids: JSON.stringify({ tmdb: '603' }), duration_ms: 8_160_000 });
item('sm-heat', 'sl-movies', 'movie', 'Heat', { year: 1995 });
item('ss-bb', 'sl-tv', 'show', 'Breaking Bad', { year: 2008, external_ids: JSON.stringify({ tvdb: '81189' }) });
item('se-bb1', 'sl-tv', 'episode', 'Pilot', { grandparent_id: 'ss-bb', parent_idx: 1, idx: 1 });
item('se-bb2', 'sl-tv', 'episode', 'Cat in the Bag', { grandparent_id: 'ss-bb', parent_idx: 1, idx: 2 });

const admin = await auth.createUser({ username: 'selfadmin', password: 'pass1234', isAdmin: true });
// Only the TV library: the film they watched elsewhere must not be touched (or revealed).
const viewer = await auth.createUser({ username: 'tvonly', password: 'pass1234', libraryIds: ['sl-tv'] });
const owner = await auth.createUser({ username: 'plexowner', password: 'pass1234' });
const dev = (id: string) => ({ deviceId: id, deviceName: 'test', platform: 'web' as const });
const tok = (u: { id: string }, d: string) => auth.issueToken(u.id, dev(d)).token;
const as = (t: string) => ({ authorization: `Bearer ${t}`, 'content-type': 'application/json' });
const udRow = (userId: string, itemId: string) => db.get<any>('SELECT * FROM user_data WHERE user_id = ? AND item_id = ?', userId, itemId);

async function waitDone(t: string) {
  for (let i = 0; i < 400; i++) {
    const job = (await app.inject({ method: 'GET', url: '/api/v1/me/history-import', headers: as(t) })).json().job;
    if (job && job.status !== 'running') return job;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('import did not finish');
}

test('Jellyfin: signs in as the user, imports only what they may see here, signs out, never keeps the password', async () => {
  saveImportConfig('jellyfin', { url: JF_URL }, admin);
  const t = tok(viewer, 'v1');
  const info = (await app.inject({ method: 'GET', url: '/api/v1/me/history-import', headers: as(t) })).json();
  assert.equal(info.enabled, true);
  assert.equal(info.configured.jellyfin, true);

  const bad = await app.inject({ method: 'POST', url: '/api/v1/me/history-import/run', headers: as(t), payload: { source: 'jellyfin', username: 'me', password: 'wrong' } });
  assert.equal(bad.statusCode, 200);
  const failed = await waitDone(t);
  assert.equal(failed.status, 'error');
  assert.match(failed.error, /did not accept that username and password/);

  const res = await app.inject({ method: 'POST', url: '/api/v1/me/history-import/run', headers: as(t), payload: { source: 'jellyfin', username: 'me', password: 'secret-pw' } });
  assert.equal(res.statusCode, 200, res.body);
  const job = await waitDone(t);
  assert.equal(job.status, 'done', job.error);
  assert.equal(job.serverName, 'Friend Jelly');
  assert.equal(udRow(viewer.id, 'se-bb1')?.played, 1, 'watched episode');
  assert.ok(udRow(viewer.id, 'se-bb2')?.position_ms > 0, 'resume point');
  assert.equal(udRow(viewer.id, 'ss-bb')?.favorite, 1, 'favourite show');
  assert.equal(udRow(viewer.id, 'sm-matrix'), undefined, 'a film outside their libraries is not touched');
  assert.equal(job.watched, 1);
  assert.equal(job.resume, 1);
  assert.equal(job.favorites, 1);
  assert.ok(job.unmatched >= 2, 'the hidden film and the unknown one count as not imported');
  assert.ok(job.notes.some((n: string) => /Playback Reporting/.test(n)), 'play history unavailable to non-admins is explained');
  assert.equal(jf.logouts, 1, 'signed out after the import');
  assert.ok(!JSON.stringify(job).includes('secret-pw') && !JSON.stringify(job).includes(USER_TOKEN));
  // Re-running is safe: nothing is added twice.
  await app.inject({ method: 'POST', url: '/api/v1/me/history-import/run', headers: as(t), payload: { source: 'jellyfin', username: 'me', password: 'secret-pw' } });
  assert.equal((await waitDone(t)).status, 'done');
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) n FROM user_data WHERE user_id = ?', viewer.id)!.n, 3);
});

test('an address the admin did not set up must be public: the server network cannot be probed', async () => {
  const t = tok(viewer, 'v2');
  const before = jf.signIns;
  await app.inject({ method: 'POST', url: '/api/v1/me/history-import/run', headers: as(t), payload: { source: 'jellyfin', url: JF_URL.replace('127.0.0.1', 'localhost'), username: 'me', password: 'secret-pw' } });
  const job = await waitDone(t);
  assert.equal(job.status, 'error');
  assert.equal(jf.signIns, before, 'nothing was sent to a private address');
});

test('Plex: link a PIN, choose a server, import watched, resume and the owner\'s play history', async () => {
  process.env.MEDIAMAX_ALLOW_PRIVATE_URLS = '1'; // the stub "public" Plex address is on 127.0.0.1
  try {
    const t = tok(owner, 'p1');
    const pin = (await app.inject({ method: 'POST', url: '/api/v1/me/history-import/plex/pin', headers: as(t) })).json();
    assert.equal(pin.code, 'AB12');
    assert.match(pin.authUrl, /^https:\/\/app\.plex\.tv\/auth#\?clientID=/);
    // The one-click link carries the strong code (Plex's sign-in page refuses the 4-character one).
    assert.match(pin.authUrl, /&code=strong-code-for-the-link-0123&/);
    let st = (await app.inject({ method: 'GET', url: `/api/v1/me/history-import/plex/pin/${pin.pinId}`, headers: as(t) })).json();
    assert.equal(st.linked, false);
    // Another account cannot use this PIN.
    const other = tok(viewer, 'p2');
    assert.equal((await app.inject({ method: 'GET', url: `/api/v1/me/history-import/plex/pin/${pin.pinId}`, headers: as(other) })).statusCode, 400);
    plexState.linked = true;
    st = (await app.inject({ method: 'GET', url: `/api/v1/me/history-import/plex/pin/${pin.pinId}`, headers: as(t) })).json();
    assert.deepEqual(st, { linked: true, servers: [{ id: 'mach-1', name: 'Home Plex', owned: true }] });
    assert.ok(!JSON.stringify(st).includes('token'));

    const res = await app.inject({ method: 'POST', url: '/api/v1/me/history-import/run', headers: as(t), payload: { source: 'plex', pinId: pin.pinId, serverId: 'mach-1' } });
    assert.equal(res.statusCode, 200, res.body);
    const job = await waitDone(t);
    assert.equal(job.status, 'done', job.error);
    assert.equal(job.serverName, 'Home Plex');
    assert.equal(udRow(owner.id, 'sm-matrix')?.played, 1);
    assert.equal(udRow(owner.id, 'sm-matrix')?.play_count, 3);
    assert.ok(udRow(owner.id, 'sm-heat')?.position_ms === 600000);
    assert.equal(job.history, 2);
    assert.equal(db.get<{ n: number }>("SELECT COUNT(*) n FROM play_history WHERE user_id = ? AND method = 'import'", owner.id)!.n, 2);
    // The PIN is used up.
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/me/history-import/run', headers: as(t), payload: { source: 'plex', pinId: pin.pinId, serverId: 'mach-1' } })).statusCode, 400);
  } finally {
    delete process.env.MEDIAMAX_ALLOW_PRIVATE_URLS;
  }
});

test('Plex: the 4-character code typed at plex.tv/link signs in too; without a strong code the link opens plex.tv/link', async () => {
  process.env.MEDIAMAX_ALLOW_PRIVATE_URLS = '1';
  Object.assign(plexState, { linked: false, via: 'typed', strongFails: true });
  try {
    const t = tok(viewer, 'p3');
    const pin = (await app.inject({ method: 'POST', url: '/api/v1/me/history-import/plex/pin', headers: as(t) })).json();
    assert.equal(pin.code, 'AB12');
    assert.equal(pin.authUrl, 'https://plex.tv/link');
    const url = `/api/v1/me/history-import/plex/pin/${pin.pinId}`;
    assert.equal((await app.inject({ method: 'GET', url, headers: as(t) })).json().linked, false);
    plexState.linked = true;
    assert.equal((await app.inject({ method: 'GET', url, headers: as(t) })).json().linked, true);
  } finally {
    Object.assign(plexState, { via: 'link', strongFails: false });
    delete process.env.MEDIAMAX_ALLOW_PRIVATE_URLS;
  }
});

test('turned off by the admin, or a kids profile: refused; API keys cannot use it', async () => {
  const t = tok(viewer, 'v3');
  updateSettings({ allowSelfImport: false });
  try {
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/me/history-import', headers: as(t) })).json().enabled, false);
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/me/history-import/run', headers: as(t), payload: { source: 'jellyfin', username: 'me', password: 'x' } })).statusCode, 403);
  } finally {
    updateSettings({ allowSelfImport: true });
  }
  const key = auth.createApiKey(viewer.id, 'k').key;
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/me/history-import/plex/pin', headers: { 'x-api-key': key } })).statusCode, 403);
  _resetSelfImport();
});

test('sign-in attempts are limited per account', async () => {
  _resetSelfImport();
  const t = tok(viewer, 'v4');
  let last = 0;
  for (let i = 0; i < 11; i++) {
    const r = await app.inject({ method: 'POST', url: '/api/v1/me/history-import/run', headers: as(t), payload: { source: 'jellyfin', username: 'me', password: 'wrong' } });
    last = r.statusCode;
    if (r.statusCode === 200) await waitDone(t);
  }
  assert.equal(last, 429);
  _resetSelfImport();
});
