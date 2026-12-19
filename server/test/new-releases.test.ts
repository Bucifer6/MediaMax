// New releases (Made for you, Fridays): recent MusicBrainz release groups by the artists a person listens to that the
// library doesn't have, stored per person, and GET /music/new-releases with the request status of each.
// MusicBrainz is a mocked globalThis.fetch; no real network calls.
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { ArrInstance, NewRelease, NewReleasesResponse } from '@mediamax/shared';

const realFetch = globalThis.fetch;
let mode: 'ok' | 'down' = 'ok';
let fetches: string[] = [];
const DAY = 86400000;
const NOW = Date.now();
const day = (ago: number) => new Date(NOW - ago * DAY).toISOString().slice(0, 10);
const M = (c: string) => `${c.repeat(8)}-${c.repeat(4)}-4${c.repeat(3)}-8${c.repeat(3)}-${c.repeat(12)}`;
const MBID = { a: M('a'), b: M('b'), d: M('d'), e: M('e') };
const RG = { single: M('1'), album: M('2'), owned: M('3'), old: M('4'), live: M('5'), future: M('6'), bAlbum: M('7'), eEp: M('8') };
const rg = (id: string, title: string, type: string, date: string, secondary: string[] = [], credit = 'Artist A') =>
  ({ id, title, 'primary-type': type, 'secondary-types': secondary, 'first-release-date': date, 'artist-credit': [{ name: credit, joinphrase: '' }] });
const RELEASES: Record<string, unknown[]> = {
  [MBID.a]: [
    rg(RG.album, 'Fresh Album', 'Album', day(10)),
    rg(RG.single, 'Fresh Single', 'Single', day(3)),
    rg(RG.owned, 'Already Here', 'Album', day(5)),
    rg(RG.old, 'Old Album', 'Album', day(40)),
    rg(RG.live, 'Live Somewhere', 'Album', day(7), ['Live']),
    rg(RG.future, 'Not Out Yet', 'Album', day(-20)),
  ],
  [MBID.b]: [rg(RG.bAlbum, 'B Side', 'Album', day(1), [], 'Artist B')],
  [MBID.d]: [rg(M('9'), 'D Thing', 'Album', day(1), [], 'Artist D')],
  [MBID.e]: [rg(RG.eEp, 'E Extended', 'EP', day(2), [], 'Artist E')],
};
globalThis.fetch = (async (input: unknown) => {
  const u = String(input instanceof Request ? input.url : input);
  fetches.push(u);
  if (mode === 'down') throw new Error('connect ECONNREFUSED');
  const url = new URL(u);
  if (url.host !== 'mb.test' || url.pathname !== '/ws/2/release-group') return new Response('{}', { status: 404 });
  const arid = /arid:([0-9a-f-]{36})/.exec(url.searchParams.get('query') ?? '')?.[1] ?? '';
  const list = RELEASES[arid] ?? [];
  return new Response(JSON.stringify({ count: list.length, 'release-groups': list }), { status: 200, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
});

const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const settings = await import('../src/services/settings.ts');
const { setProviderHttpOptions, clearCache, baseUrl } = await import('../src/services/metadata/http.ts');
const { refreshNewReleases } = await import('../src/services/music/newReleases.ts');
const { onFriday, CHARTS_FETCHED_KEY } = await import('../src/services/music/publish.ts');
// The weekly charts count as fetched: these passes make chart playlists from what is stored, without the network.
settings.setKv(CHARTS_FETCHED_KEY, '9999-12-31');
const { buildApp } = await import('../src/app.ts');

setProviderHttpOptions('musicbrainz', { base: 'http://mb.test/ws/2', minIntervalMs: 0 });
const app = await buildApp();
after(() => app.close());

const OLD = new Date(NOW - 400 * DAY).toISOString();
const LIB = 'nr-lib';
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB, 'Music', 'music', '[]', OLD);
function artist(id: string, mbid: string | null) {
  db.insert('items', { id, library_id: LIB, type: 'artist', title: `Artist ${id}`, sort_title: id, external_ids: JSON.stringify(mbid ? { musicbrainzArtist: mbid } : {}), added_at: OLD, updated_at: OLD });
  db.insert('items', { id: `${id}-al`, library_id: LIB, type: 'album', title: `${id} album`, sort_title: id, parent_id: id, added_at: OLD, updated_at: OLD });
  for (let t = 0; t < 3; t++) {
    const tid = `${id}-t${t}`;
    db.insert('items', { id: tid, library_id: LIB, type: 'track', title: tid, sort_title: tid, parent_id: `${id}-al`, grandparent_id: id, duration_ms: 180000, added_at: OLD, updated_at: OLD });
    db.insert('media', { id: `${tid}-m`, item_id: tid, path: `/music/${tid}.mp3`, container: 'mp3', duration_ms: 180000, size: 1, mtime: 1 });
  }
}
artist('nr-a', MBID.a);
artist('nr-b', MBID.b);
artist('nr-c', null); // no MusicBrainz id: never looked up
artist('nr-d', MBID.d); // only two plays: not followed
artist('nr-e', MBID.e); // liked, not played
// An album of A the library already has, by release-group MBID.
db.insert('items', { id: 'nr-owned', library_id: LIB, type: 'album', title: 'Already Here (Deluxe)', sort_title: 'already', parent_id: 'nr-a', external_ids: JSON.stringify({ musicbrainzReleaseGroup: RG.owned }), added_at: OLD, updated_at: OLD });

let n = 0;
const newUser = () => createUser({ username: `nr-u${n++}`, password: 'pass1234' });
function play(u: string, item: string, times: number, ageDays = 20) {
  for (let i = 0; i < times; i++) db.insert('play_history', { user_id: u, item_id: item, started_at: new Date(NOW - ageDays * DAY - i * 60000).toISOString(), duration_ms: 180000, source: null });
}
const stored = (u: string) => {
  const r = db.get<{ data: string; updated_at: string }>('SELECT data, updated_at FROM music_new_releases WHERE user_id = ?', u);
  return r ? { list: JSON.parse(r.data) as NewRelease[], updatedAt: r.updated_at } : null;
};
const mbFetches = (mbid: string) => fetches.filter((f) => decodeURIComponent(f).includes(`arid:${mbid}`)).length;

beforeEach(() => {
  mode = 'ok';
  fetches = [];
  clearCache('musicbrainz');
});

test('filters to 28 days and not owned', async () => {
  const u = await newUser();
  play(u.id, 'nr-a-t0', 3);
  play(u.id, 'nr-c-t0', 5);
  play(u.id, 'nr-d-t0', 2);
  play(u.id, 'nr-b-t0', 3, 200); // older than 180 days: not followed
  db.run('INSERT INTO user_data (user_id, item_id, favorite, favorited_at) VALUES (?, ?, 1, ?)', u.id, 'nr-e-t1', new Date(NOW - 30 * DAY).toISOString());
  const seen: number[] = [];
  await refreshNewReleases([u.id], (p) => seen.push(p), NOW);
  const s = stored(u.id);
  assert.ok(s);
  assert.deepEqual(s.list.map((r) => r.mbid), [RG.eEp, RG.single, RG.album], 'newest first; no old, owned, live or future release');
  assert.deepEqual(s.list[1], {
    mbid: RG.single, title: 'Fresh Single', artist: 'Artist A', artistId: 'nr-a', type: 'single', date: day(3),
    coverUrl: `${baseUrl('coverart')}/release-group/${RG.single}/front-250`,
  });
  assert.deepEqual([s.list[0].type, s.list[0].artistId, s.list[0].artist], ['ep', 'nr-e', 'Artist E'], 'a like is enough');
  assert.equal(mbFetches(MBID.d), 0, 'fewer than three plays: not looked up');
  assert.equal(mbFetches(MBID.b), 0, 'plays older than 180 days: not looked up');
  assert.equal(seen.at(-1), 100);
});

test('artist fetched once for two users', async () => {
  const u1 = await newUser();
  const u2 = await newUser();
  play(u1.id, 'nr-a-t0', 3);
  play(u2.id, 'nr-a-t1', 4);
  play(u2.id, 'nr-b-t0', 3);
  await refreshNewReleases([u1.id, u2.id], () => {}, NOW);
  assert.equal(mbFetches(MBID.a), 1);
  assert.equal(mbFetches(MBID.b), 1);
  assert.deepEqual(stored(u1.id)!.list.map((r) => r.mbid), [RG.single, RG.album]);
  assert.deepEqual(stored(u2.id)!.list.map((r) => r.mbid), [RG.bAlbum, RG.single, RG.album]);
  // The next run within a day reads its own cache.
  await refreshNewReleases([u1.id], () => {}, NOW);
  assert.equal(mbFetches(MBID.a), 1);
});

test("MusicBrainz down keeps last week's list", async () => {
  const u = await newUser();
  play(u.id, 'nr-a-t2', 3);
  await refreshNewReleases([u.id], () => {}, NOW);
  const before = stored(u.id)!;
  assert.equal(before.list.length, 2);
  clearCache('musicbrainz');
  mode = 'down';
  fetches = [];
  await refreshNewReleases([u.id], () => {}, NOW); // must not throw
  assert.equal(mbFetches(MBID.a), 3, 'tried (with the client retries), then gave up');
  assert.deepEqual(stored(u.id), before, 'the previous list and its date are kept');
  // Through the Friday hook of the Made for you task, too.
  await onFriday([u.id], () => {});
  assert.deepEqual(stored(u.id), before);
  // The hook does refresh once MusicBrainz is back.
  mode = 'ok';
  db.run('DELETE FROM music_new_releases WHERE user_id = ?', u.id);
  await onFriday([u.id], () => {});
  assert.deepEqual(stored(u.id)!.list.map((r) => r.mbid), [RG.single, RG.album]);
});

test('request status attached', async () => {
  const u = await newUser();
  const other = await newUser();
  play(u.id, 'nr-a-t0', 3);
  await refreshNewReleases([u.id], () => {}, NOW);
  db.insert('media_requests', { id: 'nr-req', media_type: 'album', tmdb_id: RG.album, title: 'Fresh Album', status: 'pending', requested_by: other.id, requested_at: new Date().toISOString() });
  const get = async (id: string): Promise<NewReleasesResponse> => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/music/new-releases', headers: { authorization: `Bearer ${issueToken(id, { deviceId: `nr-${id}`, deviceName: 'test', platform: 'web' }).token}` } });
    assert.equal(res.statusCode, 200, res.body);
    return res.json();
  };
  let r = await get(u.id);
  assert.deepEqual(r.releases.map((x) => [x.mbid, x.request]), [[RG.single, null], [RG.album, { status: 'pending' }]]);
  assert.equal(r.canRequest, false, 'no Lidarr set up');
  assert.equal(r.updatedAt, stored(u.id)!.updatedAt);
  const inst = { id: 'lidarr', kind: 'lidarr', name: 'Lidarr', url: 'http://lidarr.test', apiKey: 'k', enabled: true } as ArrInstance;
  const before = settings.getSettings();
  const perms = db.get<{ request_perms: string | null }>('SELECT request_perms FROM users WHERE id = ?', u.id)!.request_perms;
  try {
    settings.updateSettings({ arr: [inst], requests: { ...before.requests, enabled: true } });
    r = await get(u.id);
    assert.equal(r.canRequest, true);
    // No music access (the music feature off): nothing to request.
    const { updateBranding, getBranding } = await import('../src/services/branding.ts');
    const feats = getBranding().features;
    updateBranding({ features: { ...feats, music: false } });
    try {
      assert.equal((await get(u.id)).canRequest, false, 'no music access');
    } finally {
      updateBranding({ features: feats });
    }
    db.run("UPDATE users SET request_perms = ? WHERE id = ?", JSON.stringify({ music: 'none' }), u.id);
    assert.equal((await get(u.id)).canRequest, false, 'music requests not allowed');
  } finally {
    settings.updateSettings({ arr: before.arr, requests: before.requests });
    db.run('UPDATE users SET request_perms = ? WHERE id = ?', perms, u.id);
  }
  // Only the person's own list is ever returned.
  const o = await get(other.id);
  assert.deepEqual(o.releases, []);
  assert.equal(o.updatedAt, null);
});

test('releases older than 28 days are dropped when served', async () => {
  const { newReleaseSummary } = await import('../src/services/music/madeForYouView.ts');
  const u = await newUser();
  const rel = (mbid: string, date: string): NewRelease => ({ mbid, title: mbid, artist: 'A', artistId: 'nr-a', type: 'album', date, coverUrl: '' });
  const at = new Date(NOW - 30 * DAY).toISOString();
  db.run('INSERT INTO music_new_releases (user_id, data, updated_at) VALUES (?, ?, ?)', u.id, JSON.stringify([rel(RG.single, day(3)), rel(RG.old, day(40))]), at);
  const res = await app.inject({ method: 'GET', url: '/api/v1/music/new-releases', headers: { authorization: `Bearer ${issueToken(u.id, { deviceId: `nr-${u.id}`, deviceName: 'test', platform: 'web' }).token}` } });
  assert.deepEqual((res.json() as NewReleasesResponse).releases.map((r) => r.mbid), [RG.single]);
  assert.equal(newReleaseSummary(u.id)?.count, 1);
  db.run('UPDATE music_new_releases SET data = ? WHERE user_id = ?', JSON.stringify([rel(RG.old, day(40))]), u.id);
  assert.equal(newReleaseSummary(u.id), null, 'only stale entries: no card');
});

test('a failed Friday lookup is retried at the next hourly run', async () => {
  const { refreshMadeForYou, dueSteps } = await import('../src/services/music/publish.ts');
  const HOUR = 3600000;
  const u = await newUser();
  play(u.id, 'nr-a-t1', 3, 2);
  mode = 'down';
  await refreshMadeForYou(() => {}, NOW).catch(() => {});
  assert.equal(stored(u.id), null, 'nothing written');
  assert.ok(settings.getKv(`mfy:${u.id}:new-on-server.v2`, null), 'the other Friday step ran');
  assert.equal(settings.getKv(`mfy:${u.id}:new-releases`, null), null, 'New releases not marked done');
  assert.ok(dueSteps(u.id, NOW).includes('new-releases'), 'still due');
  mode = 'ok';
  clearCache('musicbrainz');
  await refreshMadeForYou(() => {}, NOW + HOUR).catch(() => {});
  assert.deepEqual(stored(u.id)?.list.map((r) => r.mbid), [RG.single, RG.album], 'retried and written');
  assert.ok(settings.getKv(`mfy:${u.id}:new-releases`, null));
  assert.ok(!dueSteps(u.id, NOW + HOUR).includes('new-releases'), 'done until next Friday');
});
