// Weekly charts (once per server): Apple's most-played feed per country and Deezer's worldwide chart, matched to the
// library, with the album (MusicBrainz release group) of each song the library lacks. Sources are a mocked
// globalThis.fetch reached through the MEDIAMAX_*_API_BASE overrides; no real network calls.
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { ArrInstance, ChartEntry, ChartMissingResponse } from '@mediamax/shared';

process.env.MEDIAMAX_APPLECHARTS_API_BASE = 'http://apple.test';
process.env.MEDIAMAX_DEEZER_API_BASE = 'http://deezer.test';
process.env.MEDIAMAX_MUSICBRAINZ_API_BASE = 'http://mb.test/ws/2';

const M = (c: string) => `${c.repeat(8)}-${c.repeat(4)}-4${c.repeat(3)}-8${c.repeat(3)}-${c.repeat(12)}`;
const RG = { three: M('3'), lost: M('4'), far: M('5') };
const appleSong = (name: string, artistName: string, art = `https://img.test/${name}/100x100bb.jpg`) => ({ id: name, name, artistName, artworkUrl100: art, kind: 'songs' });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let apple: Record<string, () => Response> = {};
let deezer: () => Response = () => json({ data: [] });
let mbMode: 'ok' | 'down' = 'ok';
let fetches: string[] = [];
const RECORDINGS: Record<string, string> = { 'song three': RG.three, 'lost song': RG.lost, 'far away': RG.far, 'unsure song': M('6') };
/** Songs MusicBrainz finds only with a low score (another song). */
const LOW_SCORE = new Set(['unsure song']);

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: unknown) => {
  const u = new URL(String(input instanceof Request ? input.url : input));
  fetches.push(u.toString());
  if (u.host === 'apple.test') {
    const cc = /^\/api\/v2\/([a-z]{2})\/music\/most-played\/100\/songs\.json$/.exec(u.pathname)?.[1];
    return cc && apple[cc] ? apple[cc]() : new Response('not here', { status: 404 });
  }
  if (u.host === 'deezer.test') return u.pathname === '/chart/0/tracks' && u.searchParams.get('limit') === '100' ? deezer() : new Response('{}', { status: 404 });
  if (u.host === 'mb.test' && u.pathname === '/ws/2/recording') {
    if (mbMode === 'down') return new Response('down', { status: 500 });
    const q = u.searchParams.get('query') ?? '';
    const title = /recording:"([^"]+)"/.exec(q)?.[1]?.toLowerCase() ?? '';
    const rg = RECORDINGS[title];
    return json({ recordings: rg ? [{ id: M('9'), score: LOW_SCORE.has(title) ? 80 : 100, title, releases: [{ id: M('8'), 'release-group': { id: rg, 'primary-type': 'Album' } }] }] : [] });
  }
  return new Response('{}', { status: 404 });
}) as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
});

const { db } = await import('../src/db.ts');
const { setProviderHttpOptions, clearCache } = await import('../src/services/metadata/http.ts');
const { getMusicSettings, updateMusicSettings } = await import('../src/services/music/settings.ts');
const { chartKeys, chartTitle, refreshCharts, storedChart } = await import('../src/services/music/charts.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const settings = await import('../src/services/settings.ts');
const { refreshFeatureMap } = await import('../src/services/music/featureMap.ts');
const { setEnforced } = await import('../src/services/dj/rules.ts');
const { publishGenerated, refreshMadeForYou } = await import('../src/services/music/publish.ts');
const { getItem, listContainers } = await import('../src/services/items.ts');
const { LibraryIndex, matchTrack } = await import('../src/services/playlistImport/match.ts');
const { buildApp } = await import('../src/app.ts');

for (const id of ['musicbrainz', 'appleCharts', 'deezer']) setProviderHttpOptions(id, { minIntervalMs: 0, holdMs: 1 });

const OLD = new Date(Date.now() - 400 * 86400000).toISOString();
const LIB = 'ch-lib';
/** A second music library, which some people may not open. */
const LIB2 = 'ch-lib2';
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB, 'Music', 'music', '[]', OLD);
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB2, 'More music', 'music', '[]', OLD);
function song(id: string, artist: string, title: string, lib = LIB) {
  if (!db.get('SELECT 1 FROM items WHERE id = ?', `${id}-ar`)) {
    db.insert('items', { id: `${id}-ar`, library_id: lib, type: 'artist', title: artist, sort_title: artist, added_at: OLD, updated_at: OLD });
    db.insert('items', { id: `${id}-al`, library_id: lib, type: 'album', title: `${artist} album`, sort_title: artist, parent_id: `${id}-ar`, added_at: OLD, updated_at: OLD });
  }
  db.insert('items', { id, library_id: lib, type: 'track', title, sort_title: title, parent_id: `${id}-al`, grandparent_id: `${id}-ar`, duration_ms: 200000, added_at: OLD, updated_at: OLD });
  db.insert('media', { id: `${id}-m`, item_id: id, path: `/music/${id}.mp3`, container: 'mp3', duration_ms: 200000, size: 1, mtime: 1 });
}
song('ch-one', 'Artist One', 'Song One');
song('ch-two', 'Artist Two', 'Song Two');
song('ch-world', 'Global Star', 'Everywhere');

const US_FEED = { feed: { title: 'Top Songs', results: [appleSong('Song One', 'Artist One'), appleSong('Song Two', 'Artist Two'), appleSong('Song Three', 'Artist Three')] } };
const mbAsked = () => fetches.filter((f) => f.startsWith('http://mb.test/')).length;
const countries = () => getMusicSettings().charts.countries;

beforeEach(() => {
  // Each test starts with no stored chart and the default countries.
  db.run('DELETE FROM music_charts');
  updateMusicSettings({ charts: { countries: ['us', 'gb', 'ro'] } });
  apple = { us: () => json(US_FEED) };
  deezer = () => json({ data: [] });
  mbMode = 'ok';
  fetches = [];
  clearCache('musicbrainz');
});

test('keys and titles: default countries then world, named by country', () => {
  assert.deepEqual(countries(), ['us', 'gb', 'ro']);
  assert.deepEqual(chartKeys(), ['us', 'gb', 'ro', 'world']);
  assert.deepEqual(chartKeys({ ...getMusicSettings(), charts: { countries: ['fr'] } }), ['fr', 'world']);
  assert.deepEqual(chartTitle('world'), { titleKey: 'music.made.topWorldwide' });
  assert.deepEqual(chartTitle('us'), { titleKey: 'music.made.topCountry', titleVars: { country: 'USA' } });
  assert.deepEqual(chartTitle('gb'), { titleKey: 'music.made.topCountry', titleVars: { country: 'UK' } });
  assert.deepEqual(chartTitle('ro'), { titleKey: 'music.made.topCountry', titleVars: { country: 'Romania' } });
  assert.doesNotMatch(JSON.stringify([chartTitle('us'), chartTitle('world')]), /billboard/i);
});

test('Apple feed: entries ranked, library songs matched, the missing one gets its release group', async () => {
  assert.equal(storedChart('us'), null);
  await refreshCharts();
  const c = storedChart('us');
  assert.ok(c);
  assert.equal(c.title, 'Top 100 USA');
  assert.ok(!Number.isNaN(Date.parse(c.fetchedAt)));
  assert.deepEqual(c.entries, [
    { rank: 1, title: 'Song One', artist: 'Artist One', album: null, coverUrl: 'https://img.test/Song One/100x100bb.jpg', itemId: 'ch-one', releaseGroup: null },
    { rank: 2, title: 'Song Two', artist: 'Artist Two', album: null, coverUrl: 'https://img.test/Song Two/100x100bb.jpg', itemId: 'ch-two', releaseGroup: null },
    { rank: 3, title: 'Song Three', artist: 'Artist Three', album: null, coverUrl: 'https://img.test/Song Three/100x100bb.jpg', itemId: null, releaseGroup: RG.three },
  ] satisfies ChartEntry[]);
  assert.equal(mbAsked(), 1, 'only the song the library lacks is looked up');
  assert.equal(storedChart('gb'), null, 'a country whose feed is missing stores nothing');
  // Next week: the stored release group is reused, MusicBrainz is not asked again.
  fetches = [];
  clearCache('musicbrainz');
  await refreshCharts();
  assert.equal(mbAsked(), 0);
  assert.equal(storedChart('us')!.entries[2].releaseGroup, RG.three);
});

test('Deezer chart is stored under world', async () => {
  deezer = () => json({
    data: [
      { id: 1, position: 1, title: 'Everywhere', duration: 200, artist: { name: 'Global Star' }, album: { title: 'Planet', cover_medium: 'https://img.test/planet.jpg' } },
      { id: 2, position: 2, title: 'Far Away', duration: 180, artist: { name: 'Nobody Here' }, album: { title: 'Distance', cover_medium: 'https://img.test/distance.jpg' } },
    ],
    total: 2,
  });
  await refreshCharts();
  const w = storedChart('world');
  assert.ok(w);
  assert.equal(w.title, 'Top Worldwide');
  assert.deepEqual(w.entries, [
    { rank: 1, title: 'Everywhere', artist: 'Global Star', album: 'Planet', coverUrl: 'https://img.test/planet.jpg', itemId: 'ch-world', releaseGroup: null },
    { rank: 2, title: 'Far Away', artist: 'Nobody Here', album: 'Distance', coverUrl: 'https://img.test/distance.jpg', itemId: null, releaseGroup: RG.far },
  ] satisfies ChartEntry[]);
});

test('a MusicBrainz failure stops the lookups for the run; the chart is still stored', async () => {
  await refreshCharts(); // stores Song Three's release group
  apple = { us: () => json(US_FEED), gb: () => json({ feed: { results: [appleSong('Lost Song', 'Someone'), appleSong('Song Four', 'Someone Else')] } }) };
  mbMode = 'down';
  fetches = [];
  await refreshCharts();
  const gb = storedChart('gb');
  assert.ok(gb);
  assert.deepEqual(gb.entries.map((e) => [e.title, e.itemId, e.releaseGroup]), [['Lost Song', null, null], ['Song Four', null, null]]);
  const mb = fetches.filter((f) => f.startsWith('http://mb.test/'));
  assert.ok(mb.length >= 1);
  assert.ok(mb.every((f) => decodeURIComponent(f.replace(/\+/g, ' ')).includes('Lost Song')), 'only the first song was asked (with retries), not the next');
  assert.equal(storedChart('us')!.entries[2].releaseGroup, RG.three, 'a stored release group is still reused');
  // Next run with MusicBrainz back: the missing release group is looked up.
  mbMode = 'ok';
  await refreshCharts();
  assert.equal(storedChart('gb')!.entries[0].releaseGroup, RG.lost);
});

test('source failure keeps the previous chart', async () => {
  await refreshCharts();
  const before = storedChart('us');
  assert.ok(before);
  const answers: [string, () => Response][] = [
    ['HTTP 500', () => new Response('oops', { status: 500 })],
    ['HTML', () => new Response('<html><body>Down for maintenance</body></html>', { status: 200, headers: { 'content-type': 'text/html' } })],
    ['empty list', () => json({ feed: { results: [] } })],
  ];
  for (const [what, answer] of answers) {
    apple = { us: answer };
    await refreshCharts();
    assert.deepEqual(storedChart('us'), before, what);
  }
  // The failures were not cached as answers: the feed is read again once it is back.
  apple = { us: () => json({ feed: { results: [appleSong('Song Two', 'Artist Two')] } }) };
  await refreshCharts();
  assert.deepEqual(storedChart('us')!.entries.map((e) => e.itemId), ['ch-two']);
});

test('a MusicBrainz match scoring below 90 gives no release group', async () => {
  apple = { us: () => json({ feed: { results: [appleSong('Unsure Song', 'Someone')] } }) };
  await refreshCharts();
  assert.equal(mbAsked(), 1);
  assert.deepEqual(storedChart('us')!.entries.map((e) => [e.title, e.releaseGroup]), [['Unsure Song', null]]);
});

test('feed fields: only https covers of a sane length, long names cut, songs without title or artist dropped', async () => {
  const long = `${'Very long title '.repeat(40)}end`;
  apple = {
    us: () => json({
      feed: {
        results: [
          appleSong('Plain Cover', 'Artist P', 'http://img.test/plain.jpg'),
          appleSong('Script Cover', 'Artist S', 'javascript:alert(1)'),
          appleSong(long, 'Artist L', `https://img.test/${'x'.repeat(1001)}.jpg`),
          appleSong('   ', 'Artist Blank'),
          appleSong('No Artist', '  '),
          appleSong('Good Cover', 'Artist G', ' https://img.test/good.jpg '),
        ],
      },
    }),
  };
  await refreshCharts();
  const entries = storedChart('us')!.entries;
  assert.deepEqual(entries.map((e) => [e.rank, e.artist, e.coverUrl]), [
    [1, 'Artist P', null],
    [2, 'Artist S', null],
    [3, 'Artist L', null],
    [6, 'Artist G', 'https://img.test/good.jpg'],
  ]);
  assert.equal(entries[3].title, 'Good Cover');
  assert.ok(entries[2].title.length <= 300 && entries[2].title.startsWith('Very long title'), 'a long title is cut to 300 characters');
});

test('settings: countries lower-cased, invalid dropped, at most 6', () => {
  const s = updateMusicSettings({ charts: { countries: ['US', 'xx1', 'de', 'fr', 'es', 'it', 'nl', 'se'] } });
  assert.deepEqual(s.charts.countries, ['us', 'de', 'fr', 'es', 'it', 'nl']);
  assert.deepEqual(countries(), ['us', 'de', 'fr', 'es', 'it', 'nl']);
  assert.deepEqual(chartKeys(), ['us', 'de', 'fr', 'es', 'it', 'nl', 'world']);
  // Other music settings leave the countries as they are.
  updateMusicSettings({ recognition: { enabled: true } });
  assert.deepEqual(countries(), ['us', 'de', 'fr', 'es', 'it', 'nl']);
});

/* ------------------------- chart playlists per person ------------------------- */

// A chart of 12: ranks 1 and 3–11 in the main library, rank 2 in the second library, rank 12 missing from both.
const HITS = Array.from({ length: 11 }, (_, i) => ({ id: `ch-hit${i + 1}`, artist: `Hit Artist ${i + 1}`, title: `Hit Song ${i + 1}` }));
for (const h of HITS) song(h.id, h.artist, h.title, h.id === 'ch-hit2' ? LIB2 : LIB);
const HIT_FEED = { feed: { results: [...HITS.map((h) => appleSong(h.title, h.artist)), appleSong('Song Three', 'Artist Three')] } };
const hitIds = (skip: string[] = []) => HITS.map((h) => h.id).filter((id) => !skip.includes(id));
refreshFeatureMap();

const app = await buildApp();
const auth = (id: string) => ({ authorization: `Bearer ${issueToken(id, { deviceId: `ch-${id}`, deviceName: 'test', platform: 'web' }).token}` });
let users = 0;
const DAY = 86400000;
/** Friday 18 December 2026 at noon, local time, and the Friday after. */
const FRI = new Date(2026, 11, 18, 12).getTime();
const NEXT_FRI = FRI + 7 * DAY;
/** A listener (a music play in the last days, so the Made for you pass includes them). */
async function listener(extra: Record<string, unknown> = {}) {
  const u = await createUser({ username: `ch-u${users++}`, password: 'pass1234', ...extra });
  db.insert('play_history', { user_id: u.id, item_id: 'ch-hit1', started_at: new Date(FRI - DAY).toISOString(), duration_ms: 200000, source: null });
  return u;
}
const playlistOf = (u: string, kind: string) => db.get<{ id: string }>("SELECT id FROM items WHERE type = 'playlist' AND owner_id = ? AND generated = ?", u, kind)?.id ?? null;
const membersOf = (id: string) => db.all<{ item_id: string }>('SELECT item_id FROM collection_items WHERE collection_id = ? ORDER BY sort', id).map((r) => r.item_id);
async function missing(userId: string, playlistId: string) {
  return app.inject({ method: 'GET', url: `/api/v1/music/charts/${playlistId}/missing`, headers: auth(userId) });
}
const LIDARR = { id: 'lidarr', kind: 'lidarr', name: 'Lidarr', url: 'http://lidarr.test', apiKey: 'k', enabled: true } as ArrInstance;

test('chart playlists: each person gets the songs they may hear in chart order, none with fewer than 10', async () => {
  updateMusicSettings({ charts: { countries: ['gb', 'us'] } });
  apple = { us: () => json(HIT_FEED), gb: () => json(HIT_FEED) };
  const all = await listener();
  const mainOnly = await listener({ libraryIds: [LIB] });
  const nine = await listener({ libraryIds: [LIB] });
  setEnforced(nine.id, { excludeArtists: ['Hit Artist 5'] }); // an admin restriction: 9 left

  await refreshMadeForYou(() => {}, FRI);

  assert.ok(storedChart('us'), 'the charts were fetched in the pass');
  const us = playlistOf(all.id, 'chart-us');
  assert.ok(us);
  assert.deepEqual(membersOf(us), hitIds(), 'every matched song, in chart order');
  const it = getItem(all, us, false);
  assert.equal(it.title, 'Top 100 USA');
  assert.equal(it.titleKey, 'music.made.topCountry');
  assert.deepEqual(it.titleVars, { country: 'USA' });
  assert.equal(getItem(all, playlistOf(all.id, 'chart-gb')!, false).title, 'Top 100 UK');
  assert.equal(playlistOf(all.id, 'chart-world'), null, 'no worldwide chart stored: no playlist');
  assert.doesNotMatch(JSON.stringify(listContainers(all, 'playlist', 'made').map((p) => [p.title, p.titleKey, p.titleVars])), /billboard/i);
  // Made for you order: New releases, then the genre mixes, then the charts in the configured order (countries, then
  // worldwide).
  publishGenerated(all.id, 'genre-rock', hitIds(), { order: 1 });
  publishGenerated(all.id, 'new-releases-songs', hitIds(), {});
  const made = listContainers(all, 'playlist', 'made').map((p) => p.generated);
  const at = (k: string) => made.indexOf(k as never);
  assert.ok(at('genre-rock') < at('chart-gb') && at('chart-gb') < at('chart-us'), made.join(','));
  assert.ok(at('new-releases-songs') < at('genre-rock'), made.join(','));

  // Without the second library: the song held there is left out.
  assert.deepEqual(membersOf(playlistOf(mainOnly.id, 'chart-us')!), hitIds(['ch-hit2']));
  // Nine songs they may hear: no playlist.
  assert.equal(playlistOf(nine.id, 'chart-us'), null);
  assert.equal(playlistOf(nine.id, 'chart-gb'), null);

  // Next Friday every source is down: the stored charts are kept, and so are the playlists.
  apple = {};
  await refreshMadeForYou(() => {}, NEXT_FRI);
  assert.equal(playlistOf(all.id, 'chart-us'), us, 'same playlist');
  assert.deepEqual(membersOf(us), hitIds());

  // A country taken out of the settings: its playlist goes for everyone at the next Friday run.
  updateMusicSettings({ charts: { countries: ['gb'] } });
  await refreshMadeForYou(() => {}, NEXT_FRI + 7 * DAY);
  assert.equal(playlistOf(all.id, 'chart-us'), null);
  assert.equal(playlistOf(mainOnly.id, 'chart-us'), null);
  assert.ok(playlistOf(all.id, 'chart-gb'));
});

test('the charts are fetched once per Friday, not for each pass', async () => {
  updateMusicSettings({ charts: { countries: ['us'] } });
  apple = { us: () => json(HIT_FEED) };
  const FRI3 = FRI + 21 * DAY;
  await listener();
  await refreshMadeForYou(() => {}, FRI3);
  const asked = () => fetches.filter((f) => f.startsWith('http://apple.test/')).length;
  assert.equal(asked(), 1);
  // A new listener later that Friday gets their chart playlists from the stored charts.
  const late = await listener();
  await refreshMadeForYou(() => {}, FRI3 + 3600000);
  assert.equal(asked(), 1, 'not fetched again');
  assert.deepEqual(membersOf(playlistOf(late.id, 'chart-us')!), hitIds());
});

test('missing from a chart: unmatched songs and the ones the person may not hear, with request status', async () => {
  updateMusicSettings({ charts: { countries: ['us'] } });
  apple = { us: () => json(HIT_FEED) };
  const all = await listener();
  const mainOnly = await listener({ libraryIds: [LIB] });
  await refreshMadeForYou(() => {}, FRI + 28 * DAY);
  const before = settings.getSettings();
  settings.updateSettings({ arr: [LIDARR], requests: { ...before.requests, enabled: true } });
  try {
    const mine = playlistOf(mainOnly.id, 'chart-us')!;
    let res = await missing(mainOnly.id, mine);
    assert.equal(res.statusCode, 200, res.body);
    let body: ChartMissingResponse = res.json();
    assert.deepEqual(body.entries.map((e) => [e.rank, e.title, e.itemId, e.releaseGroup, e.request]), [
      [2, 'Hit Song 2', null, null, { status: 'none', canRequest: false }], // in the library, but not for them: no id leaked
      [12, 'Song Three', null, RG.three, { status: 'none', canRequest: true }],
    ]);
    assert.ok(!res.body.includes('ch-hit2'), 'the id of a song they may not open is never sent');

    // Someone who may open everything misses only the song the library lacks.
    res = await missing(all.id, playlistOf(all.id, 'chart-us')!);
    assert.deepEqual((res.json() as ChartMissingResponse).entries.map((e) => e.rank), [12]);

    // Requested by someone else: shown as requested.
    db.insert('media_requests', { id: 'ch-req', media_type: 'album', tmdb_id: RG.three, title: 'Three', status: 'pending', requested_by: all.id, requested_at: new Date().toISOString() });
    body = (await missing(mainOnly.id, mine)).json();
    assert.deepEqual(body.entries[1].request, { status: 'requested', canRequest: false }, 'nothing more to ask for');
    // Once in the library: available.
    db.insert('items', { id: 'ch-three-al', library_id: LIB, type: 'album', title: 'Three', sort_title: 'three', external_ids: JSON.stringify({ musicbrainzReleaseGroup: RG.three }), added_at: OLD, updated_at: OLD });
    body = (await missing(mainOnly.id, mine)).json();
    assert.deepEqual(body.entries[1].request, { status: 'available', canRequest: false });
    db.run("DELETE FROM items WHERE id = 'ch-three-al'");
    // Delivered through the request into a library they can't open: not revealed (none), while someone who can open it
    // sees it as available.
    db.insert('items', { id: 'ch-three-al2', library_id: LIB2, type: 'album', title: 'Three', sort_title: 'three', added_at: OLD, updated_at: OLD });
    db.run("UPDATE media_requests SET status = 'available', item_id = 'ch-three-al2' WHERE id = 'ch-req'");
    res = await missing(mainOnly.id, mine);
    body = res.json();
    assert.deepEqual(body.entries[1].request, { status: 'none', canRequest: true });
    assert.ok(!res.body.includes('ch-three-al2'));
    const allBody: ChartMissingResponse = (await missing(all.id, playlistOf(all.id, 'chart-us')!)).json();
    assert.equal(allBody.entries[0].request.status, 'available');
    db.run("DELETE FROM items WHERE id = 'ch-three-al2'");

    // Without the right to request music: no button.
    db.run('UPDATE users SET request_perms = ? WHERE id = ?', JSON.stringify({ music: 'none' }), mainOnly.id);
    body = (await missing(mainOnly.id, mine)).json();
    assert.deepEqual(body.entries.map((e) => e.request.canRequest), [false, false]);

    // Only for the person's own chart playlist.
    assert.equal((await missing(all.id, mine)).statusCode, 404, "someone else's chart");
    const own = publishGenerated(mainOnly.id, 'on-repeat', hitIds(), {});
    assert.equal((await missing(mainOnly.id, own)).statusCode, 404, 'not a chart');
    assert.equal((await missing(mainOnly.id, 'nope')).statusCode, 404, 'no such playlist');
  } finally {
    settings.updateSettings({ arr: before.arr, requests: before.requests });
    db.run("DELETE FROM media_requests WHERE id = 'ch-req'");
  }
});

test('a chart song the library has but matched loosely (check) is in the chart playlist, not in the missing list', async () => {
  updateMusicSettings({ charts: { countries: ['us'] } });
  // Rank 1 is listed as a live version the library lacks; the studio track is the library's match, with status check.
  const feed = { feed: { results: [appleSong('Hit Song 1 (Live)', 'Hit Artist 1'), ...HITS.slice(1).map((h) => appleSong(h.title, h.artist)), appleSong('Song Three', 'Artist Three')] } };
  const index = await LibraryIndex.buildAll();
  const m = matchTrack(index, { key: '1', title: 'Hit Song 1 (Live)', artists: ['Hit Artist 1'], album: null, durationMs: null });
  assert.deepEqual([m.status, m.itemId], ['check', 'ch-hit1'], 'the case under test');
  apple = { us: () => json(feed) };
  const u = await listener();
  await refreshMadeForYou(() => {}, FRI + 35 * DAY);
  assert.equal(storedChart('us')!.entries[0].itemId, 'ch-hit1');
  const pl = playlistOf(u.id, 'chart-us');
  assert.ok(pl);
  assert.deepEqual(membersOf(pl), hitIds(), 'the loosely matched song is in the playlist, in chart order');
  const res = await missing(u.id, pl);
  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual((res.json() as ChartMissingResponse).entries.map((e) => e.rank), [12], 'only the song the library lacks');
});

test('a chart fetch that stores nothing does not use up the week: tried again the next day, at most once a day', async () => {
  updateMusicSettings({ charts: { countries: ['us'] } });
  apple = {}; // every source down (Deezer lists no songs either)
  const u = await listener();
  const FRI6 = FRI + 42 * DAY;
  const asked = () => fetches.filter((f) => f.startsWith('http://apple.test/')).length;
  await refreshMadeForYou(() => {}, FRI6);
  assert.equal(asked(), 1);
  assert.equal(storedChart('us'), null);
  assert.equal(playlistOf(u.id, 'chart-us'), null);
  await refreshMadeForYou(() => {}, FRI6 + 3600000);
  assert.equal(asked(), 1, 'not tried again the same day');
  // Saturday, the source is back: fetched, and the person's chart playlist is made though their chart step was done.
  apple = { us: () => json(HIT_FEED) };
  await refreshMadeForYou(() => {}, FRI6 + DAY);
  assert.equal(asked(), 2, 'tried again the next day');
  assert.ok(storedChart('us'));
  assert.deepEqual(membersOf(playlistOf(u.id, 'chart-us')!), hitIds());
  await refreshMadeForYou(() => {}, FRI6 + 2 * DAY);
  assert.equal(asked(), 2, 'the week is done once a chart was stored');
});
