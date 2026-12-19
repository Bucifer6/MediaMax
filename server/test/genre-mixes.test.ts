// Made for you genre and region mixes: Latino, Hip Hop & Rap, Manele, Romanian, plus one per big genre the library has
// 100+ songs of. Candidates, the 50-song mix, the person's top 8, titles and order, and the Monday publish step.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { createUser } = await import('../src/services/auth.ts');
const { getItem, listContainers } = await import('../src/services/items.ts');
const { getFeatureMap, refreshFeatureMap } = await import('../src/services/music/featureMap.ts');
const { allowedTracks } = await import('../src/services/music/allowed.ts');
const { listeningProfile } = await import('../src/services/music/profile.ts');
const { SPECIAL_MIXES, mixKey, genreMixCandidates, genreMix, genreMixes } = await import('../src/services/music/genreMixes.ts');
const { publishGenerated, refreshMadeForYou, dueSteps, CHARTS_FETCHED_KEY } = await import('../src/services/music/publish.ts');
// The weekly charts count as fetched: these passes make chart playlists from what is stored, without the network.
(await import('../src/services/settings.ts')).setKv(CHARTS_FETCHED_KEY, '9999-12-31');
const { accentOf, coverArt } = await import('../src/services/music/covers.ts');
const { setEnforced } = await import('../src/services/dj/rules.ts');

const DAY = 86400000;
/** Local time on a December 2026 day (7 and 14 are Mondays). */
const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();
const NOW = at(7, 12);
const iso = (ms: number) => new Date(ms).toISOString();
const OLD = iso(NOW - 300 * DAY);
const LIB = 'gm-lib';
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB, 'Music', 'music', '[]', OLD);

const artistOf = new Map<string, string>();
/** `n` songs by `artist` tagged `genres` (none: untagged); `country` is the artist's stored country. */
function songs(artist: string, n: number, genres: string[], country?: string): string[] {
  db.insert('items', { id: artist, library_id: LIB, type: 'artist', title: `Artist ${artist}`, sort_title: artist, external_ids: JSON.stringify(country ? { country } : {}), added_at: OLD, updated_at: OLD });
  db.insert('items', { id: `${artist}-al`, library_id: LIB, type: 'album', title: `${artist} album`, sort_title: artist, parent_id: artist, genres: JSON.stringify(genres), added_at: OLD, updated_at: OLD });
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const id = `${artist}-t${i}`;
    db.insert('items', { id, library_id: LIB, type: 'track', title: id, sort_title: id, parent_id: `${artist}-al`, grandparent_id: artist, genres: JSON.stringify(genres), duration_ms: 180000, added_at: OLD, updated_at: OLD });
    db.insert('media', { id: `${id}-m`, item_id: id, path: `/music/${id}.mp3`, container: 'mp3', duration_ms: 180000, size: 1, mtime: 1 });
    artistOf.set(id, artist);
    ids.push(id);
  }
  return ids;
}
const many = (prefix: string, artists: number, per: number, genres: string[], country?: string) =>
  Array.from({ length: artists }, (_, a) => songs(`${prefix}${a}`, per, genres, country)).flat();

// Big families: Rock 120 songs, five more with 100 (Classical 102 with the Romantic songs below); Jazz only 40.
const rock = many('gm-rock', 24, 5, ['Rock']);
for (const g of ['Pop', 'Electronic', 'Metal', 'Country', 'Classical']) many(`gm-${g.toLowerCase()}`, 20, 5, [g]);
const country = Array.from({ length: 100 }, (_, i) => `gm-country${Math.floor(i / 5)}-t${i % 5}`);
const classical = Array.from({ length: 100 }, (_, i) => `gm-classical${Math.floor(i / 5)}-t${i % 5}`);
many('gm-jazz', 8, 5, ['Jazz']);
// The special mixes: Manele by Romanian artists, reggaeton, hip hop, a Romanian artist's untagged songs, Romanian hip
// hop by an artist of unknown country, and "Romantic" (Classical, not Romanian).
const manele = many('gm-manele', 10, 4, ['Manele'], 'RO');
const reggaeton = many('gm-latin', 10, 4, ['Reggaeton']);
many('gm-hiphop', 10, 4, ['Hip Hop']);
const roPlain = songs('gm-roplain', 5, [], 'ro');
const hhro = songs('gm-hhro', 3, ['Hip Hop Romanesc']);
const romantic = songs('gm-romantic', 2, ['Romantic']);
const manea = songs('gm-manea', 2, ['Manea']); // the singular, by an artist of unknown country
const hiphop = Array.from({ length: 40 }, (_, i) => `gm-hiphop${Math.floor(i / 4)}-t${i % 4}`);
refreshFeatureMap();

let n = 0;
const newUser = (extra: Record<string, unknown> = {}) => createUser({ username: `gm-u${n++}`, password: 'pass1234', ...extra });
type User = Awaited<ReturnType<typeof newUser>>;
const ctxFor = (user: User, now = NOW) => ({ user, allowed: allowedTracks(user), map: getFeatureMap(), now });
function play(u: string, item: string, ageDays: number, times = 1, now = NOW) {
  for (let i = 0; i < times; i++) db.insert('play_history', { user_id: u, item_id: item, started_at: iso(now - ageDays * DAY - i * 60000), duration_ms: 180000, source: null });
}
function like(u: string, item: string) {
  db.run('INSERT INTO user_data (user_id, item_id, favorite, favorited_at) VALUES (?, ?, 1, ?) ON CONFLICT(user_id, item_id) DO UPDATE SET favorite = 1', u, item, OLD);
}
const playlistOf = (u: string, kind: string) => db.get<{ id: string }>("SELECT id FROM items WHERE type = 'playlist' AND owner_id = ? AND generated = ?", u, kind)?.id ?? null;
const membersOf = (id: string) => db.all<{ item_id: string }>('SELECT item_id FROM collection_items WHERE collection_id = ? ORDER BY sort', id).map((r) => r.item_id);

test('mix keys: lower case, & as "and", spaces as dashes', () => {
  assert.deepEqual([...SPECIAL_MIXES], ['latin', 'hip-hop', 'manele', 'romanian']);
  assert.equal(mixKey('R&B & Soul'), 'r-and-b-and-soul');
  assert.equal(mixKey('Hip Hop'), 'hip-hop');
  assert.equal(mixKey('Funk & Disco'), 'funk-and-disco');
  assert.equal(mixKey('Latin'), 'latin');
});

test('candidates: Latino, Hip Hop, Manele, Romanian (country or tag), and families with 100+ songs', async () => {
  const u = await newUser();
  const c = genreMixCandidates(ctxFor(u));
  const has = (key: string, id: string) => (c.get(key) ?? []).includes(id);
  assert.ok(has('manele', manele[0]) && has('romanian', manele[0]), 'a manele song by a Romanian artist is in both');
  assert.ok(has('latin', reggaeton[0]), 'reggaeton is Latino');
  assert.ok(has('romanian', roPlain[0]) && !has('manele', roPlain[0]), "a Romanian artist's untagged song is Romanian only");
  assert.ok(has('romanian', hhro[0]) && has('hip-hop', hhro[0]), 'Romanian hip hop by its tag');
  assert.ok(!has('romanian', romantic[0]), '"Romantic" is not Romanian');
  assert.ok(has('manele', manea[0]) && has('romanian', manea[0]), '"Manea" is Manele, and Romanian');
  assert.equal(c.get('rock')?.length, 120);
  assert.ok(!c.has('jazz'), 'Jazz has 40 songs: no mix');
  assert.ok(!c.has('world'), 'Manele are World music, but 40 songs make no World mix');
  assert.equal(c.get('manele')?.length, 42);
  assert.equal(c.get('romanian')?.length, 50);

  // Only songs the person may hear.
  const noRock = await newUser();
  setEnforced(noRock.id, { excludeGenres: ['Rock'] });
  const c2 = genreMixCandidates(ctxFor(noRock));
  assert.ok(!(c2.get('rock') ?? []).length, 'no rock for someone who may not hear it');
  assert.equal(c2.get('pop')?.length, 100);
});

test('a mix: 50 songs, at most 3 per artist, at most a third favourites, nothing played this week; under 30: none', async () => {
  const u = await newUser();
  const pool = rock.slice(0, 100);
  for (const id of pool.slice(0, 40)) like(u.id, id);
  for (const id of pool.slice(40, 45)) play(u.id, id, 1, 3); // played yesterday
  const p = listeningProfile(u.id, NOW);
  const ctx = ctxFor(u);
  const mix = genreMix(p, ctx, pool);
  assert.equal(mix.length, 50);
  assert.equal(new Set(mix).size, 50);
  assert.ok(mix.every((id) => pool.includes(id)));
  const perArtist = new Map<string, number>();
  for (const id of mix) perArtist.set(artistOf.get(id)!, (perArtist.get(artistOf.get(id)!) ?? 0) + 1);
  assert.ok(Math.max(...perArtist.values()) <= 3, JSON.stringify([...perArtist]));
  const favs = mix.filter((id) => pool.slice(0, 45).includes(id)).length;
  assert.ok(favs <= 17 && favs > 0, `${favs} favourites`);
  assert.ok(pool.slice(40, 45).every((id) => !mix.includes(id)), 'songs played this week left out when others will do');
  assert.deepEqual(genreMix(p, ctx, pool), mix, 'stable for the day');
  assert.deepEqual(genreMix(p, ctx, pool.slice(0, 25)), []);
});

test("the person's mixes: 8 in their order, most played genre first; Manele and Romanian always among them", async () => {
  const u = await newUser();
  for (const id of country.slice(0, 20)) play(u.id, id, 10, 2);
  for (const id of hiphop.slice(0, 10)) play(u.id, id, 10, 1);
  const mixes = genreMixes(listeningProfile(u.id, NOW), ctxFor(u));
  assert.equal(mixes.length, 8);
  assert.equal(mixes[0].kind, 'genre-country');
  // Ranked: Country, Hip Hop (played), then by size: Rock (120), Classical (102), the 100s by key, Romanian (50),
  // Manele (42), Latino (40). Manele and Romanian keep their places, so Pop (100) and Latino drop out.
  assert.deepEqual(mixes.map((m) => m.kind), ['genre-country', 'genre-hip-hop', 'genre-rock', 'genre-classical', 'genre-electronic', 'genre-metal', 'genre-romanian', 'genre-manele']);
  for (const m of mixes) assert.ok(m.trackIds.length >= 30, `${m.kind}: ${m.trackIds.length}`);
  assert.equal(mixes[0].trackIds.length, 50);
});

test('titles (English stored; a key of its own for a special mix, "{name} Mix" for a big genre) and the person\'s order after Newly added and New releases', async () => {
  const u = await newUser();
  const ids = rock.slice(0, 5);
  publishGenerated(u.id, 'new-releases-songs', ids);
  publishGenerated(u.id, 'genre-latin', ids, { order: 2 });
  publishGenerated(u.id, 'on-repeat', ids);
  publishGenerated(u.id, 'genre-r-and-b-and-soul', ids, { order: 1 });
  publishGenerated(u.id, 'new-on-server', ids);
  publishGenerated(u.id, 'genre-hip-hop', ids, { order: 3 });
  const made = () => listContainers(u, 'playlist', 'made').map((it) => it.generated);
  assert.deepEqual(made(), ['on-repeat', 'new-on-server', 'new-releases-songs', 'genre-r-and-b-and-soul', 'genre-latin', 'genre-hip-hop']);
  // Next week's order replaces this week's.
  publishGenerated(u.id, 'genre-hip-hop', ids, { order: 1 });
  publishGenerated(u.id, 'genre-latin', ids, { order: 2 });
  publishGenerated(u.id, 'genre-r-and-b-and-soul', ids, { order: 3 });
  assert.deepEqual(made(), ['on-repeat', 'new-on-server', 'new-releases-songs', 'genre-hip-hop', 'genre-latin', 'genre-r-and-b-and-soul']);

  const item = (kind: string) => getItem(u, playlistOf(u.id, kind)!, false);
  assert.equal(item('genre-latin').title, 'Latino Mix', 'stored in English for older apps');
  assert.equal(item('genre-latin').titleKey, 'music.made.genreMix.latin');
  assert.equal(item('genre-latin').titleVars, undefined);
  assert.equal(item('genre-hip-hop').title, 'Hip Hop & Rap Mix');
  assert.equal(item('genre-hip-hop').titleKey, 'music.made.genreMix.hipHop');
  assert.equal(item('genre-r-and-b-and-soul').title, 'R&B & Soul Mix');
  assert.deepEqual([item('genre-r-and-b-and-soul').titleKey, item('genre-r-and-b-and-soul').titleVars], ['music.made.genreMix', { name: 'R&B & Soul' }]);

  // The apps translate in the viewer's language, whatever the owner's setting.
  const ro = await newUser();
  db.run('UPDATE users SET preferences = ? WHERE id = ?', JSON.stringify({ uiLanguage: 'ro' }), ro.id);
  publishGenerated(ro.id, 'genre-romanian', ids);
  publishGenerated(ro.id, 'genre-rock', ids);
  const roItem = (kind: string) => getItem(ro, playlistOf(ro.id, kind)!, false);
  assert.equal(roItem('genre-romanian').title, 'Romanian Mix');
  assert.deepEqual([roItem('genre-romanian').titleKey, roItem('genre-romanian').titleVars], ['music.made.genreMix.romanian', undefined]);
  assert.deepEqual(roItem('genre-rock').titleVars, { name: 'Rock' }, 'genre names are not translated');
  const { translator } = await import('../src/services/translate.ts');
  assert.equal(translator('ro')('music.made.genreMix.romanian'), 'Mix românesc');
  assert.equal(translator('es')('music.made.genreMix', { name: 'Rock' }), 'Mix de Rock');
});

test('covers: artist pictures and a colour of their own', () => {
  for (let a = 0; a < 4; a++) db.run('UPDATE items SET poster = ? WHERE id = ?', `gm-pic${a}`, `gm-pop${a}`);
  assert.deepEqual(coverArt('genre-pop', [], ['gm-pop0', 'gm-pop1', 'gm-pop2', 'gm-pop3']), ['gm-pic0', 'gm-pic1', 'gm-pic2', 'gm-pic3']);
  assert.notEqual(accentOf('genre-latin'), accentOf('genre-manele'));
  assert.equal(accentOf('genre-rock'), accentOf('genre-rock'));
  assert.match(accentOf('genre-some-family'), /^[0-9A-F]{6}$/);
});

test('published on Mondays; a mix that is gone next week is removed', async () => {
  const u = await newUser();
  for (const id of classical.slice(0, 20)) play(u.id, id, 3, 2);
  assert.ok(dueSteps(u.id, NOW).includes('genre-mixes'));
  await refreshMadeForYou(() => {}, NOW);
  const cls = playlistOf(u.id, 'genre-classical');
  const rk = playlistOf(u.id, 'genre-rock');
  assert.ok(cls && rk);
  assert.equal(membersOf(cls!).length, 50);
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) n FROM items WHERE owner_id = ? AND generated LIKE 'genre-%'", u.id)!.n, 8);
  const shown = () => listContainers(u, 'playlist', 'made').map((it) => it.generated).filter((k) => k?.startsWith('genre-'));
  const order = genreMixes(listeningProfile(u.id, NOW), ctxFor(u)).map((m) => m.kind);
  assert.deepEqual(shown(), order, "shown in the person's order");
  assert.equal(order[0], 'genre-classical');
  assert.ok(order.includes('genre-manele') && order.includes('genre-romanian'));
  assert.ok(!dueSteps(u.id, at(8, 12)).includes('genre-mixes'), 'weekly');

  // Next Monday they may no longer hear classical music: that mix goes, the others stay where they are.
  for (const id of classical.slice(0, 20)) play(u.id, id, 1, 1, at(14, 12));
  setEnforced(u.id, { excludeGenres: ['Classical'] });
  await refreshMadeForYou(() => {}, at(14, 12));
  assert.equal(playlistOf(u.id, 'genre-classical'), null);
  assert.equal(playlistOf(u.id, 'genre-rock'), rk, 'same id');
  assert.deepEqual(shown(), genreMixes(listeningProfile(u.id, at(14, 12)), ctxFor(u, at(14, 12))).map((m) => m.kind));
});
