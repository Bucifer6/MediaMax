// Weekly charts (once per server): Apple's most-played feed per country and Deezer's worldwide chart, matched to the
// library, with the album (MusicBrainz release group) of each song the library lacks. Sources are a mocked
// globalThis.fetch reached through the MEDIAMAX_*_API_BASE overrides; no real network calls.
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChartEntry } from '@mediamax/shared';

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

for (const id of ['musicbrainz', 'appleCharts', 'deezer']) setProviderHttpOptions(id, { minIntervalMs: 0, holdMs: 1 });

const OLD = new Date(Date.now() - 400 * 86400000).toISOString();
const LIB = 'ch-lib';
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB, 'Music', 'music', '[]', OLD);
function song(id: string, artist: string, title: string) {
  if (!db.get('SELECT 1 FROM items WHERE id = ?', `${id}-ar`)) {
    db.insert('items', { id: `${id}-ar`, library_id: LIB, type: 'artist', title: artist, sort_title: artist, added_at: OLD, updated_at: OLD });
    db.insert('items', { id: `${id}-al`, library_id: LIB, type: 'album', title: `${artist} album`, sort_title: artist, parent_id: `${id}-ar`, added_at: OLD, updated_at: OLD });
  }
  db.insert('items', { id, library_id: LIB, type: 'track', title, sort_title: title, parent_id: `${id}-al`, grandparent_id: `${id}-ar`, duration_ms: 200000, added_at: OLD, updated_at: OLD });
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
