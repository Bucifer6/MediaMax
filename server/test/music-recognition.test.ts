// Music recognition: the canonical genre vocabulary, tag evidence, and the stay-in-one-kind-of-music gates.
// Later sections append to this file.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { resolveStyle, RELATED_FAMILIES, familyRelation, isChristmasTag } = await import('../src/services/music/genres.ts');
type Family = import('../src/services/music/genres.ts').Family;

test('vocabulary: aliases resolve to one style and family', () => {
  for (const raw of ['dnb', 'Drum & Bass', "Drum 'n' Bass", 'drum and bass', 'Drum n Bass'])
    assert.deepEqual(resolveStyle(raw), { style: 'Drum and Bass', family: 'Electronic' });
  assert.deepEqual(resolveStyle('Deep House'), { style: 'Deep House', family: 'Electronic' });
  assert.deepEqual(resolveStyle('Hard Rock'), { style: 'Hard Rock', family: 'Rock' });
  assert.deepEqual(resolveStyle('Rock'), { style: 'Rock', family: 'Rock' });
  assert.deepEqual(resolveStyle('Hip-Hop'), { style: 'Hip Hop', family: 'Hip Hop' });
  assert.deepEqual(resolveStyle('Muzică populară'), { style: 'Muzică populară', family: null }); // unknown: kept, no family
  assert.equal(resolveStyle('  ROCK ').style, 'Rock');
});
test('vocabulary: related families are symmetric and never self', () => {
  for (const [f, rel] of Object.entries(RELATED_FAMILIES)) for (const r of rel) {
    assert.notEqual(r, f);
    assert.ok(RELATED_FAMILIES[r].includes(f as Family), `${f} ↔ ${r}`);
  }
  assert.equal(familyRelation('Rock', 'Rock'), 'same');
  assert.equal(familyRelation('Rock', 'Electronic'), 'none');
  assert.equal(familyRelation(null, 'Rock'), 'none');
  assert.equal(familyRelation('Rock', null), 'none');
});
test('vocabulary: every required related pair holds in both directions', () => {
  const pairs: [Family, Family][] = [
    ['Rock', 'Metal'], ['Rock', 'Punk'], ['Rock', 'Blues'], ['Rock', 'Folk'], ['Pop', 'Electronic'], ['Pop', 'R&B & Soul'],
    ['R&B & Soul', 'Hip Hop'], ['R&B & Soul', 'Funk & Disco'], ['Funk & Disco', 'Electronic'], ['Jazz', 'Blues'], ['Jazz', 'R&B & Soul'],
    ['Folk', 'Country'], ['Latin', 'World'], ['Reggae', 'World'], ['Classical', 'Soundtrack'], ['Easy Listening', 'Jazz'],
  ];
  for (const [a, b] of pairs) {
    assert.equal(familyRelation(a, b), 'related', `${a} -> ${b}`);
    assert.equal(familyRelation(b, a), 'related', `${b} -> ${a}`);
  }
  const none: [Family, Family][] = [['Metal', 'Classical'], ['Hip Hop', 'Country'], ['Children', 'Metal'], ['Spoken Word', 'Pop'], ['Jazz', 'Electronic']];
  for (const [a, b] of none) {
    assert.equal(familyRelation(a, b), 'none', `${a} -> ${b}`);
    assert.equal(familyRelation(b, a), 'none', `${b} -> ${a}`);
  }
});
test('vocabulary: localised tags (ro, es, fr, it) resolve to the canonical style and family', () => {
  const cases: [string, string, Family][] = [
    ['musique classique', 'Classical', 'Classical'], ['Música clásica', 'Classical', 'Classical'], ['Musica classica', 'Classical', 'Classical'],
    ['Muzică clasică', 'Classical', 'Classical'], ['Muzica clasica', 'Classical', 'Classical'],
    ['Musique électronique', 'Electronic', 'Electronic'], ['musique electronique', 'Electronic', 'Electronic'],
    ['Música electrónica', 'Electronic', 'Electronic'], ['Musica elettronica', 'Electronic', 'Electronic'], ['Muzică electronică', 'Electronic', 'Electronic'],
    ['Bande originale', 'Soundtrack', 'Soundtrack'], ['Banda sonora', 'Soundtrack', 'Soundtrack'], ['Colonna sonora', 'Soundtrack', 'Soundtrack'],
    ['Coloană sonoră', 'Soundtrack', 'Soundtrack'], ['Coloana sonora', 'Soundtrack', 'Soundtrack'],
    ['Música infantil', "Children's Music", 'Children'], ['Musique pour enfants', "Children's Music", 'Children'], ['Muzică pentru copii', "Children's Music", 'Children'],
    ['Musica per bambini', "Children's Music", 'Children'],
    ['Música religiosa', 'Religious', 'Religious'], ['Musique religieuse', 'Religious', 'Religious'], ['Muzică religioasă', 'Religious', 'Religious'],
    ['Música cristiana', 'Christian', 'Religious'], ['Musique chrétienne', 'Christian', 'Religious'],
    ['Livre audio', 'Audiobook', 'Spoken Word'], ['Audiolibro', 'Audiobook', 'Spoken Word'], ['Carte audio', 'Audiobook', 'Spoken Word'],
    ['Musica jazz', 'Jazz', 'Jazz'], ['Música latina', 'Latin', 'Latin'], ['Musique du monde', 'World', 'World'], ['Musica del mondo', 'World', 'World'],
    ['Rock clásico', 'Classic Rock', 'Rock'], ['Rock classique', 'Classic Rock', 'Rock'], ['Musica leggera', 'Light Music', 'Easy Listening'], ['Música ligera', 'Light Music', 'Easy Listening'], ['Muzică ușoară', 'Light Music', 'Easy Listening'],
    ["Musique d'ambiance", 'Ambient', 'Electronic'], ["Musique d’ascenseur", 'Easy Listening', 'Easy Listening'], ["Musica d'atmosfera", 'Easy Listening', 'Easy Listening'],
    ["Children's", "Children's Music", 'Children'], ['Children’s Music', "Children's Music", 'Children'], ["Rock 'n' Roll", 'Rock and Roll', 'Rock'], ['Variété', 'Pop', 'Pop'],
  ];
  for (const [raw, style, family] of cases) assert.deepEqual(resolveStyle(raw), { style, family }, raw);
});
test('vocabulary: Christmas tags in five languages', () => {
  for (const t of ['Christmas', 'Xmas', 'Holiday', 'Christmas Music', 'Noël', 'Navidad', 'Natale', 'Crăciun', 'Weihnachten', 'colinde'])
    assert.ok(isChristmasTag(t), t);
  for (const t of ['Rock', 'Holiday House', 'Christian']) assert.ok(!isChristmasTag(t), t);
  // Spanish: villancico(s), navideño/a(s), whole words.
  for (const t of ['Villancicos', 'villancico', 'Música Navideña', 'Navideño', 'canciones navideñas', 'Navideños'])
    assert.ok(isChristmasTag(t), t);
  for (const t of ['Villancicosa', 'Navidenazo']) assert.ok(!isChristmasTag(t), t);
});

// ---------------------------------------------------------------------------------------------------------------------
// Fixture library shared by the feature-map / picker sections below (ids: `${artist}-al${n}-t${n}`).
const { db } = await import('../src/db.ts');
const { getFeatureMap, refreshFeatureMap } = await import('../src/services/music/featureMap.ts');
const { updateItem } = await import('../src/services/items.ts');
const { inChristmasSeason, christmasByText } = await import('../src/services/music/occasion.ts');
// Current-version analyses, so a request through the route never queues a background re-analysis of these fake files.
const { ANALYSIS_VERSION } = await import('../src/services/dj/analysis.ts');

const NOW_ISO = new Date(2026, 5, 1).toISOString();
const MR_LIB = 'mr-lib';
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', MR_LIB, 'Music', 'music', '[]', NOW_ISO);

const TIMBRE: Record<string, number[]> = { Rock: [1, 0.1, 0, 0], House: [0, 0, 1, 0.1], dnb: [0, 0.1, 0.2, 1], Jazz: [0, 1, 0.1, 0], Pop: [0.5, 0.5, 0.5, 0.1] };
const BPM: Record<string, number> = { Rock: 120, House: 122, dnb: 174, Jazz: 95, Pop: 110 };
const ENERGY: Record<string, number> = { Rock: 0.6, House: 0.65, dnb: 0.8, Jazz: 0.3, Pop: 0.6 };
let seq = 0;
function track(id: string, artist: string, album: string, genre: string, opts: { title?: string; albumTitle?: string; albumGenre?: string; unanalysed?: boolean; trackGenres?: string[] } = {}) {
  if (!db.get('SELECT 1 FROM items WHERE id = ?', artist)) db.insert('items', { id: artist, library_id: MR_LIB, type: 'artist', title: artist, sort_title: artist, added_at: NOW_ISO, updated_at: NOW_ISO });
  if (!db.get('SELECT 1 FROM items WHERE id = ?', album))
    db.insert('items', { id: album, library_id: MR_LIB, type: 'album', title: opts.albumTitle ?? album, sort_title: album, parent_id: artist, genres: JSON.stringify([opts.albumGenre ?? genre]), added_at: NOW_ISO, updated_at: NOW_ISO });
  db.insert('items', { id, library_id: MR_LIB, type: 'track', title: opts.title ?? id, sort_title: id, parent_id: album, grandparent_id: artist, genres: JSON.stringify(opts.trackGenres ?? [genre]), duration_ms: 180000, added_at: NOW_ISO, updated_at: NOW_ISO });
  db.insert('media', { id: `${id}-m`, item_id: id, path: `/music/${id}.mp3`, container: 'mp3', duration_ms: 180000, size: 1, mtime: 1 });
  if (!opts.unanalysed) {
    const base = TIMBRE[genre] ?? TIMBRE.Pop, k = seq++;
    db.insert('track_analysis', { item_id: id, version: ANALYSIS_VERSION, analyzed_at: NOW_ISO, timbre: JSON.stringify(base.map((v, i) => v + 0.05 * Math.sin(k * 7 + i * 3))), bpm: BPM[genre] ?? 110, energy: ENERGY[genre] ?? 0.6, camelot: '8B' });
  }
}
function genreLibrary(prefix: string, genre: string, tag: string, artists: number, albums: number, tracks: number, albumTitle: string, unanalysed?: (a: number, al: number) => boolean) {
  for (let a = 0; a < artists; a++) for (let al = 0; al < albums; al++) for (let t = 0; t < tracks; t++)
    track(`${prefix}${a}-al${al}-t${t}`, `${prefix}${a}`, `${prefix}${a}-al${al}`, genre, { trackGenres: [tag], albumGenre: tag, albumTitle: `${albumTitle} ${a}.${al}`, unanalysed: unanalysed?.(a, al) });
}
genreLibrary('rock', 'Rock', 'Rock', 3, 2, 10, 'Rock Album');
genreLibrary('house', 'House', 'House', 3, 2, 10, 'House Album', (a, al) => a === 2 && al === 1); // 10 unanalysed
genreLibrary('dnb', 'dnb', 'dnb', 2, 1, 15, 'Drum and Bass Album');
genreLibrary('jazz', 'Jazz', 'Jazz', 2, 1, 10, 'Jazz Album');
// Christmas albums: nothing in the title of a track says so except a few carols; the album title and "Pop" album genre.
for (let al = 0; al < 2; al++) for (let t = 0; t < 10; t++)
  track(`xmas-al${al}-t${t}`, 'xmas', `xmas-al${al}`, 'Pop', { albumTitle: al ? 'A Very Merry Christmas II' : 'A Very Merry Christmas', title: ['Jingle Bells', 'Silent Night'][t] ?? `Track ${t}`, unanalysed: true });
// An ordinary pop album with one carol by title and one by genre tag.
for (let t = 0; t < 7; t++) track(`pop-summer-t${t}`, 'pop-artist', 'pop-summer', 'Pop', { albumTitle: 'Summer Hits' });
track('pop-summer-last-christmas', 'pop-artist', 'pop-summer', 'Pop', { title: 'Last Christmas' });
track('pop-summer-holiday-tag', 'pop-artist', 'pop-summer', 'Pop', { trackGenres: ['Holiday'] });
// A rock track that looks like a carol but is not (override 'none').
track('rock-xmas-island', 'rock1', 'rock1-al0', 'Rock', { title: 'Christmas Island Blues' });
db.run("UPDATE items SET occasion = 'none' WHERE id = 'rock-xmas-island'");
track('mix-t0', 'mix', 'mix-al0', 'Pop', { trackGenres: ['Hip-Hop/Rap', 'Rock, Pop ; '] });
refreshFeatureMap();

test('Christmas: album rule, single carols, overrides', () => {
  const m = getFeatureMap();
  assert.ok(m.byId('xmas-al0-t3')!.christmas);                       // album title says Christmas
  assert.ok(m.byId('xmas-al1-t9')!.christmas);
  assert.ok(m.byId('pop-summer-last-christmas')!.christmas);          // title alone
  assert.ok(m.byId('pop-summer-holiday-tag')!.christmas);             // genre tag alone
  assert.ok(!m.byId('pop-summer-t0')!.christmas);                     // one carol on an ordinary album: album stays ordinary
  assert.ok(!m.byId('rock-xmas-island')!.christmas);                  // override 'none' wins
  assert.ok(!m.byId('rock0-al0-t0')!.christmas);
});
test('Christmas: an override on the album applies to its tracks; a track override beats the album', () => {
  try {
    updateItem('rock0-al0', { occasion: 'christmas' });
    updateItem('rock0-al0-t1', { occasion: 'none' });
    const m = getFeatureMap();
    assert.ok(m.byId('rock0-al0-t0')!.christmas);
    assert.ok(!m.byId('rock0-al0-t1')!.christmas);
    updateItem('rock0-al0', { occasion: null }); updateItem('rock0-al0-t1', { occasion: null });
    assert.ok(!getFeatureMap().byId('rock0-al0-t0')!.christmas);
    assert.throws(() => updateItem('rock0-al0', { occasion: 'easter' as never }), /occasion/);
  } finally {
    updateItem('rock0-al0', { occasion: null }); updateItem('rock0-al0-t1', { occasion: null });
  }
});
test('Christmas: a track override reloads in place; an album override of none stops the text rule', () => {
  updateItem('pop-summer-t0', { occasion: 'christmas' });
  assert.ok(getFeatureMap().byId('pop-summer-t0')!.christmas);
  assert.ok(!getFeatureMap().byId('pop-summer-t1')!.christmas);
  updateItem('pop-summer-t0', { occasion: null });
  assert.ok(!getFeatureMap().byId('pop-summer-t0')!.christmas);
  updateItem('xmas-al0', { occasion: 'none' });
  assert.ok(!getFeatureMap().byId('xmas-al0-t3')!.christmas);
  assert.ok(getFeatureMap().byId('xmas-al0-t0')!.christmas); // "Jingle Bells" still reads as a carol by its own title
  updateItem('xmas-al0', { occasion: null });
  assert.ok(getFeatureMap().byId('xmas-al0-t3')!.christmas);
});
test('Christmas: season boundaries (local time)', () => {
  assert.equal(inChristmasSeason(new Date(2026, 10, 30, 23, 59)), false);
  assert.equal(inChristmasSeason(new Date(2026, 11, 1, 0, 0)), true);
  assert.equal(inChristmasSeason(new Date(2027, 0, 6, 23, 59)), true);
  assert.equal(inChristmasSeason(new Date(2027, 0, 7, 0, 0)), false);
});
test('Christmas: keywords match whole words, ignoring case and diacritics', () => {
  assert.ok(christmasByText({ title: 'NOEL', genres: [] }));
  assert.ok(christmasByText({ albumTitle: 'Colinde de Crăciun', genres: [] }));
  assert.ok(christmasByText({ title: 'Jingle Bells (Remastered)', genres: [] }));
  assert.ok(!christmasByText({ title: 'Chrismasland Express', genres: ['Rock'] }));
  assert.ok(christmasByText({ title: 'Weihnachten', genres: [] }) && christmasByText({ title: 'Colinde', genres: [] }));
  for (const bad of ['Natalie', 'Noelle', 'Colindale', 'Holy Nighthawk']) assert.ok(!christmasByText({ title: bad, genres: ['Rock'] }), bad);
  assert.ok(christmasByText({ title: 'Villancico de la Estrella', genres: [] }) && christmasByText({ albumTitle: 'Canciones Navideñas', genres: [] }));
  assert.ok(christmasByText({ title: 'Fiesta navideña', genres: [] }) && christmasByText({ albumTitle: 'Villancicos Navideños', genres: [] }));
  for (const bad of ['Villancicosa', 'Navidenazo']) assert.ok(!christmasByText({ title: bad, genres: ['Pop'] }), bad);
});
test('feature map: styles and families resolved through the vocabulary', () => {
  const m = getFeatureMap();
  const t = m.byId('dnb0-al0-t0')!;
  assert.deepEqual(t.styles.map((s) => m.styleName(s)), ['Drum and Bass']);
  assert.equal(t.family, 'Electronic');
  assert.equal(m.styleFamily(t.styles[0]), 'Electronic');
  assert.equal(m.styleId('dnb'), t.styles[0]);
  assert.equal(m.styleId('no such style'), undefined);
});
test('feature map: compound tags split into styles; untagged tracks fall back to the album', () => {
  const m = getFeatureMap();
  const t = m.byId('mix-t0')!;
  assert.deepEqual(t.styles.map((s) => m.styleName(s)), ['Hip Hop', 'Rap', 'Rock', 'Pop']);
  assert.equal(t.family, 'Hip Hop');
  db.run("UPDATE items SET genres = '[]' WHERE id = 'rock2-al0-t0'");
  refreshFeatureMap();
  assert.deepEqual(getFeatureMap().byId('rock2-al0-t0')!.styles.map((s) => getFeatureMap().styleName(s)), ['Rock']);
});
test('feature map: a style keeps its id across a full rebuild (Your DJ sessions hold style ids)', () => {
  const before = getFeatureMap();
  const first = before.at(0);
  const names = [...new Set(Array.from({ length: before.size }, (_, i) => before.at(i).styles).flat())].map((s) => before.styleName(s));
  const idsBefore = names.map((n) => before.styleId(n));
  // The first track read now carries a style never seen, so a fresh numbering in query order would shift every id.
  const oldGenres = db.get<{ genres: string }>('SELECT genres FROM items WHERE id = ?', first.id)!.genres;
  db.run('UPDATE items SET genres = ? WHERE id = ?', '["Zydeco Polka Fusion"]', first.id);
  try {
    refreshFeatureMap();
    const after = getFeatureMap();
    assert.notEqual(after, before);
    assert.deepEqual(names.map((n) => after.styleId(n)), idsBefore);
    assert.deepEqual(idsBefore.map((id) => after.styleName(id!)), names);
  } finally {
    db.run('UPDATE items SET genres = ? WHERE id = ?', oldGenres, first.id);
    refreshFeatureMap();
  }
});

const { profileOf, blendProfiles, topFamily, styleSimilarity, ladderLevel, ladderMin, narrowByLadder, EMPTY_PROFILE } = await import('../src/services/music/similarity.ts');
type LadderLevel = import('../src/services/music/similarity.ts').LadderLevel;

test('similarity: style beats family beats related beats nothing', () => {
  const m = getFeatureMap();
  const p = profileOf(m, ['rock0-al0-t0']);
  const sameStyle = styleSimilarity(m, p, m.byId('rock1-al0-t0')!);
  const dnb = styleSimilarity(m, p, m.byId('dnb0-al0-t0')!);
  assert.ok(sameStyle > 0.9 && dnb === 0);
  assert.equal(ladderLevel(m, p, m.byId('rock1-al0-t0')!), 0);
  assert.equal(ladderLevel(m, p, m.byId('house0-al0-t0')!), 3);
  assert.equal(topFamily(p), 'Rock');
});
test('similarity: an empty profile puts everything on level 3 with similarity 0.5', () => {
  const m = getFeatureMap();
  assert.equal(ladderLevel(m, EMPTY_PROFILE, m.byId('rock0-al0-t0')!), 3);
  assert.equal(styleSimilarity(m, EMPTY_PROFILE, m.byId('rock0-al0-t0')!), 0.5);
});
test('ladder: narrows to the closest level with enough items, else widens', () => {
  const lv = (x: { l: LadderLevel }) => x.l;
  const items = [...Array(3)].map(() => ({ l: 0 as LadderLevel })).concat([...Array(10)].map(() => ({ l: 1 as LadderLevel })), [{ l: 3 as LadderLevel }]);
  assert.equal(narrowByLadder(items, lv, 8).level, 1);
  assert.equal(narrowByLadder(items, lv, 8).items.length, 13);      // levels ≤ 1
  assert.equal(narrowByLadder(items, lv, 50).level, 3);
  assert.equal(ladderMin(100), 8); assert.equal(ladderMin(2000), 50); assert.equal(ladderMin(400), 20);
});
test('profiles: blending keeps weights normalised; Christmas share', () => {
  const m = getFeatureMap();
  const b = blendProfiles(profileOf(m, ['rock0-al0-t0']), profileOf(m, ['jazz0-al0-t0']), 0.6);
  assert.ok(Math.abs([...b.families.values()].reduce((s, x) => s + x, 0) - 1) < 1e-9);
  assert.ok(b.families.get('Rock')! > b.families.get('Jazz')!);
  assert.equal(profileOf(m, ['xmas-al0-t0', 'xmas-al0-t1']).christmas, 1);
});
test('profileOf uses style weights', () => {
  const m = getFeatureMap();
  const house = m.styleId('House')!, rock = m.styleId('Rock')!;
  const base = { ...m.byId('rock0-al0-t0')!, id: 'weighted', artistId: null, christmas: false };
  // A stand-in map serving hand-built tracks; style families come from the real map.
  const fake = (t: object) => ({ byId: () => t, styleFamily: (s: number) => m.styleFamily(s) }) as unknown as typeof m;
  const weighted = { ...base, styles: [house, rock], styleWeights: [0.8, 0.2] };
  const p = profileOf(fake(weighted), ['weighted']);
  assert.ok(p.families.get('Electronic')! > 0.7, `${p.families.get('Electronic')}`);
  assert.ok(Math.abs(p.styles.get(house)! - 0.8) < 1e-9);
  // Hand-built fixtures without weights spread equally.
  const { styleWeights: _, ...unweighted } = weighted;
  assert.equal(profileOf(fake(unweighted), ['weighted']).families.get('Electronic'), 0.5);
  // styleSimilarity weighs each style's term the same way.
  const rockP = profileOf(m, ['rock0-al0-t0']);
  assert.ok(styleSimilarity(m, rockP, { styles: [house, rock], styleWeights: [0.2, 0.8] }) > styleSimilarity(m, rockP, { styles: [house, rock] }));
  assert.ok(styleSimilarity(m, rockP, { styles: [house, rock], styleWeights: [0.8, 0.2] }) < styleSimilarity(m, rockP, { styles: [house, rock] }));
});

// ---------------------------------------------------------------------------------------------------------------------
// Similarity-first radio and Endless (buildMix).
const { buildMix, orderTracks } = await import('../src/services/dj/mix.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
type DjMix = import('@mediamax/shared').DjMix;
const viewer = await createUser({ username: 'mr-viewer', password: 'pass1234' });
const V = { authorization: `Bearer ${issueToken(viewer.id, { deviceId: 'mr-v', deviceName: 'test', platform: 'web' }).token}` };

const fam = (id: string) => getFeatureMap().byId(id)!.family;
const ids = (mix: DjMix) => mix.tracks.map((t) => t.item.id);
test('radio from a rock song stays rock, even though house matches its key and tempo', () => {
  const mix = buildMix(viewer, { seedItemId: 'rock0-al0-t0', count: 20 });
  assert.ok(ids(mix).filter((id) => fam(id) === 'Rock').length >= 18, ids(mix).join());
});
test('unanalysed tracks get no free pass', () => {
  const mix = buildMix(viewer, { seedItemId: 'rock0-al0-t0', count: 20, mode: 'mix' });
  assert.ok(!ids(mix).some((id) => fam(id) === 'Electronic'));
  assert.ok(!ids(mix).some((id) => getFeatureMap().byId(id)!.christmas));
});
test('top-ups keep the anchor: explicit anchorIds, and the first 3 songs of the history for older apps', () => {
  const drift = ['rock0-al0-t0', 'rock0-al0-t1', 'rock0-al0-t2', 'jazz0-al0-t0', 'jazz0-al0-t1', 'jazz0-al0-t2'];
  for (const req of [{ anchorIds: ['rock0-al0-t0'], history: drift.slice(1) }, { history: drift }]) {
    const mix = buildMix(viewer, { ...req, count: 10 });
    assert.ok(ids(mix).filter((id) => fam(id) === 'Rock').length >= 8, JSON.stringify(req));
  }
});
test('mix mode beat-matches inside the similar group', () => {
  const mix = buildMix(viewer, { seedItemId: 'dnb0-al0-t0', count: 10, mode: 'mix' });
  assert.ok(ids(mix).every((id) => fam(id) === 'Electronic' && getFeatureMap().byId(id)!.styles.length));
  assert.ok(ids(mix).filter((id) => id.startsWith('dnb')).length >= 9);
});
test('Christmas: never in ordinary radio; a carol seed or occasion gives Christmas', () => {
  const rock = buildMix(viewer, { seedItemId: 'rock0-al0-t0', count: 100 });
  assert.ok(!ids(rock).some((id) => getFeatureMap().byId(id)!.christmas));
  for (const req of [{ seedItemId: 'xmas-al0-t0' }, { occasion: 'christmas' as const }]) {
    const x = buildMix(viewer, { ...req, count: 15 });
    assert.ok(ids(x).every((id) => getFeatureMap().byId(id)!.christmas), JSON.stringify(req));
  }
  const pop = buildMix(viewer, { seedItemId: 'pop-summer', count: 20 });            // album with one carol
  assert.ok(!ids(pop).some((id) => getFeatureMap().byId(id)!.christmas && id !== 'pop-summer-last-christmas'));
});
const xmasId = (id: string) => getFeatureMap().byId(id)!.christmas;
/**
 * A Christmas filter keeps filtering past the last carol: only carols, then (on a top-up) the carols played longest ago
 * come round again, never the rest of the library.
 */
function christmasOnlyToTheEnd(req: import('@mediamax/shared').DjMixRequest) {
  const all = ids(buildMix(viewer, { ...req, count: 60 }));
  assert.ok(all.length >= 15 && all.length < 60 && all.every(xmasId), all.join());
  const more = ids(buildMix(viewer, { ...req, history: all, count: 10 })); // carols used up: they come round again
  assert.ok(more.length === 10 && more.every(xmasId), more.join());
  assert.equal(new Set(more).size, more.length, 'no carol twice');
}
test('a genre filter of "Xmas" means Christmas music', () => {
  const x = buildMix(viewer, { genres: ['Xmas'], count: 10 });
  assert.ok(ids(x).length === 10 && ids(x).every((id) => getFeatureMap().byId(id)!.christmas));
  christmasOnlyToTheEnd({ genres: ['Xmas'] });
  // With other genres listed, Christmas is one of them (OR).
  const xj = ids(buildMix(viewer, { genres: ['Christmas', 'Jazz'], count: 60 }));
  assert.ok(xj.some(xmasId) && xj.some((id) => fam(id) === 'Jazz') && xj.every((id) => xmasId(id) || fam(id) === 'Jazz'), xj.join());
});
test('a play rule of "Christmas" means Christmas music, though no library genre is called that', () => {
  const x = buildMix(viewer, { rules: { includeGenres: ['Christmas'] }, count: 10 });
  assert.ok(ids(x).length === 10 && ids(x).every((id) => getFeatureMap().byId(id)!.christmas), ids(x).join());
  christmasOnlyToTheEnd({ rules: { includeGenres: ['Christmas'] } });
});
test('rules exclude the anchor style: plays within the rules, no error', () => {
  const mix = buildMix(viewer, { seedItemId: 'rock0-al0-t0', count: 10, genres: ['Jazz'] });
  assert.ok(ids(mix).every((id) => fam(id) === 'Jazz' || id === 'rock0-al0-t0'));
});
test('a seed album or artist outside the rules: only its start track plays, on top-ups too', () => {
  for (const seedItemId of ['rock0-al0', 'rock0']) {
    const req = { seedItemId, genres: ['Jazz'] };
    const first = ids(buildMix(viewer, { ...req, count: 8 }));
    assert.ok(first[0].startsWith('rock0-al'), first.join());
    assert.ok(first.slice(1).every((id) => fam(id) === 'Jazz'), first.join());
    const more = ids(buildMix(viewer, { ...req, history: first, count: 8 }));
    assert.ok(more.length === 8 && more.every((id) => fam(id) === 'Jazz'), more.join());
  }
});

/** A small library of its own: each track by its own artist on its own album, tagged `genre` (else untagged). */
function ownLibrary(lib: string, tracks: { id: string; title?: string; genre?: string; timbre?: number[]; bpm?: number; energy?: number }[]) {
  db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', lib, lib, 'music', '[]', NOW_ISO);
  for (const t of tracks) {
    const genres = JSON.stringify(t.genre ? [t.genre] : []);
    db.insert('items', { id: `${t.id}-ar`, library_id: lib, type: 'artist', title: `${t.id}-ar`, sort_title: `${t.id}-ar`, added_at: NOW_ISO, updated_at: NOW_ISO });
    db.insert('items', { id: `${t.id}-al`, library_id: lib, type: 'album', title: `${t.id}-al`, sort_title: `${t.id}-al`, parent_id: `${t.id}-ar`, genres, added_at: NOW_ISO, updated_at: NOW_ISO });
    db.insert('items', { id: t.id, library_id: lib, type: 'track', title: t.title ?? t.id, sort_title: t.id, parent_id: `${t.id}-al`, grandparent_id: `${t.id}-ar`, genres, duration_ms: 180000, added_at: NOW_ISO, updated_at: NOW_ISO });
    db.insert('media', { id: `${t.id}-m`, item_id: t.id, path: `/music/${t.id}.mp3`, container: 'mp3', duration_ms: 180000, size: 1, mtime: 1 });
    if (t.timbre) db.insert('track_analysis', { item_id: t.id, version: ANALYSIS_VERSION, analyzed_at: NOW_ISO, timbre: JSON.stringify(t.timbre), bpm: t.bpm ?? 110, energy: t.energy ?? 0.6, camelot: '8B' });
  }
  refreshFeatureMap();
}
test('untagged library still plays coherent sound', () => {
  // Cluster A sounds alike (and B the other way); nothing is tagged. Tempo and energy are the same, so only sound separates them.
  ownLibrary('mr-untagged', [...Array(20)].map((_, i) => {
    const a = i < 10;
    const base = a ? [1, 0.1, 0, 0] : [0, 0, 0.1, 1];
    return { id: `ut-${a ? 'a' : 'b'}${i % 10}`, timbre: base.map((v, d) => v + 0.05 * Math.sin(i * 7 + d * 3)) };
  }));
  const mix = buildMix(viewer, { libraryId: 'mr-untagged', seedItemId: 'ut-a0', count: 10 });
  assert.ok(ids(mix).filter((id) => id.startsWith('ut-a')).length >= 8, ids(mix).join());
});
test('tiny mixed library: radio still plays', () => {
  ownLibrary('mr-tiny', ['Rock', 'House', 'Jazz', 'Classical', 'Country'].map((genre, i) => ({ id: `tiny-${i}`, genre, timbre: [i, 1, 0, 0] })));
  const mix = buildMix(viewer, { libraryId: 'mr-tiny', seedItemId: 'tiny-0', count: 4 });
  assert.equal(ids(mix).length, 4);
});
test('Christmas asked for, fewer than CHRISTMAS_MIN songs: they come first, then the rest', () => {
  ownLibrary('mr-xmas-few', [...Array(10)].map((_, i) => (i < 4
    ? { id: `xf-carol${i}`, title: `Jingle Bells ${i}`, genre: 'Pop', timbre: [0.5, 0.5, 0.5, 0.1] }
    : { id: `xf-rock${i}`, genre: 'Rock', timbre: [1, 0.1, 0, 0] })));
  for (let run = 0; run < 5; run++) {
    const mix = ids(buildMix(viewer, { libraryId: 'mr-xmas-few', occasion: 'christmas', count: 10 }));
    assert.equal(mix.length, 10);
    assert.ok(mix.slice(0, 4).every((id) => id.startsWith('xf-carol')), mix.join());
  }
});
test('a filter that leaves only Christmas songs, Christmas not asked for: they still play rather than nothing', () => {
  const mix = ids(buildMix(viewer, { libraryId: 'mr-xmas-few', genres: ['Pop'], count: 10 }));
  assert.ok(mix.length === 4 && mix.every((id) => id.startsWith('xf-carol')), mix.join());
});
test('Christmas asked for, at least CHRISTMAS_MIN songs: only them until used up, then the hand-over', () => {
  ownLibrary('mr-xmas-many', [...Array(20)].map((_, i) => (i < 16
    ? { id: `xm-carol${i}`, title: `Silent Night ${i}`, genre: 'Pop', timbre: [0.5, 0.5, 0.5, 0.1 + i / 100] }
    : { id: `xm-rock${i}`, genre: 'Rock', timbre: [1, 0.1, 0, i / 100] })));
  const mix = ids(buildMix(viewer, { libraryId: 'mr-xmas-many', occasion: 'christmas', count: 20 }));
  assert.equal(mix.length, 20);
  assert.ok(mix.slice(0, 16).every((id) => id.startsWith('xm-carol')) && mix.slice(16).every((id) => id.startsWith('xm-rock')), mix.join());
});
test('POST /dj/mix echoes the anchor in request.anchorIds', async () => {
  const { buildApp } = await import('../src/app.ts');
  const app = await buildApp();
  try {
    const post = (url: string, headers: Record<string, string>, payload: object) => app.inject({ method: 'POST', url: `/api/v1${url}`, headers, payload });
    const r = await post('/dj/mix', V, { seedItemId: 'rock0-al0-t0', count: 5 });
    assert.equal(r.statusCode, 200, r.body);
    assert.deepEqual(r.json().request.anchorIds, ['rock0-al0-t0']);
  } finally {
    await app.close();
  }
});
const LIB = MR_LIB;
test('Play as mix: a whole library comes in style runs, related families next', () => {
  const { ids } = orderTracks(viewer, { source: { type: 'library', id: LIB }, limit: 200 });
  const fams = ids.map(fam);
  const changes = fams.filter((f, i) => i && f !== fams[i - 1]).length;
  assert.ok(changes <= 6, fams.join(' '));                                // runs, not a shuffle
  assert.ok(!ids.some((id) => getFeatureMap().byId(id)!.christmas));       // broad source: no carols
});
test('Play as mix: a Christmas album or an ordinary album is played whole', () => {
  assert.equal(orderTracks(viewer, { source: { type: 'album', id: 'xmas-al0' }, limit: 50 }).ids.length, 10);
  assert.ok(orderTracks(viewer, { source: { type: 'album', id: 'pop-summer' }, limit: 50 }).ids.includes('pop-summer-last-christmas'));
});
test('Play as mix: a broad source that is mostly Christmas keeps its carols; a mostly ordinary one leaves them out', () => {
  const artist = orderTracks(viewer, { source: { type: 'artist', id: 'xmas' }, limit: 50 }).ids;
  assert.ok(artist.length === 20 && artist.every(xmasId), artist.join());
  const lib = orderTracks(viewer, { source: { type: 'library', id: LIB }, limit: 500 }).ids;
  assert.ok(lib.length > 100 && !lib.some(xmasId));
  const pop = orderTracks(viewer, { source: { type: 'artist', id: 'pop-artist' }, limit: 50 }).ids; // 2 carols of 9
  assert.ok(pop.length === 7 && !pop.some(xmasId), pop.join());
});
test('Play as mix: a Christmas genre source keeps its carols', () => {
  assert.ok(orderTracks(viewer, { source: { type: 'genre', id: 'Holiday' }, limit: 50 }).ids.includes('pop-summer-holiday-tag'));
});

// ---------------------------------------------------------------------------------------------------------------------
// Your DJ keeps a current style: a listener who plays Rock in the evening (and a little Jazz in the morning).
const { startSession, moreSession, switchSession, requestSession, getSession, suggestions, startingProfile } = await import('../src/services/dj/session.ts');
const djRock = await createUser({ username: 'dj-rock', password: 'pass1234' });
{
  const DAY_MS = 86400000;
  const today = new Date();
  // 40 plays of 20 Rock tracks (2 each) spread over the last 30 days, at 18:00–20:00 local time.
  for (let k = 0; k < 40; k++) {
    const d = new Date(today.getTime() - (1 + (k % 28)) * DAY_MS);
    d.setHours(18 + (k % 3), 10, 0, 0);
    const id = `rock${Math.floor(k / 20)}-al0-t${Math.floor(k / 2) % 10}`;
    db.insert('play_history', { user_id: djRock.id, item_id: id, started_at: d.toISOString(), duration_ms: 180000, source: null });
  }
  // 5 plays of Jazz, in the morning.
  for (let k = 0; k < 5; k++) {
    const d = new Date(today.getTime() - (2 + k) * DAY_MS);
    d.setHours(9, 0, 0, 0);
    db.insert('play_history', { user_id: djRock.id, item_id: `jazz0-al0-t${k}`, started_at: d.toISOString(), duration_ms: 180000, source: null });
  }
}

test('Your DJ: a session stays in its family over many batches', async () => {
  const s = await startSession(djRock, { hour: 19 });
  const seen = [...s.items.map((i) => i.id)];
  let cur = s;
  for (let b = 0; b < 6; b++) { cur = await moreSession(djRock, getSession(djRock, s.id)!, { history: seen, hour: 19 }); seen.push(...cur.items.map((i) => i.id)); }
  assert.ok(seen.every((id) => ['Rock', 'Metal', 'Punk', 'Blues', 'Folk'].includes(fam(id)!)), seen.map(fam).join());
  assert.ok(!seen.some((id) => getFeatureMap().byId(id)!.christmas));
});
test('Your DJ: a restarted session keeps the style of the history it is given', async () => {
  const jazz = ['jazz0-al0-t0', 'jazz0-al0-t1', 'jazz1-al0-t0', 'jazz1-al0-t1'];
  const s = await startSession(djRock, { hour: 19, history: jazz });
  assert.ok(s.items.length >= 4);
  assert.ok(s.items.every((i) => ['Jazz', 'Blues', 'R&B & Soul', 'Easy Listening'].includes(fam(i.id)!)));
});
test('Your DJ: switch it up changes family and says so', async () => {
  const s = await startSession(djRock, { hour: 19 });
  const sw = await switchSession(djRock, getSession(djRock, s.id)!, { history: s.items.map((i) => i.id), hour: 19 });
  assert.ok(sw.items.length >= 4 && sw.items.every((i) => fam(i.id) !== 'Rock'));
  assert.match(sw.segment.reason, /^Moving into /);
});
test('Your DJ: switching again and again moves through different lanes instead of bouncing between two', async () => {
  const s = await startSession(djRock, { hour: 19 });
  const seen = s.items.map((i) => i.id);
  const titles: string[] = [];
  const kinds: string[] = [];
  for (let k = 0; k < 4; k++) {
    const sw = await switchSession(djRock, getSession(djRock, s.id)!, { history: seen, hour: 19 });
    assert.ok(sw.items.length >= 1);
    assert.match(sw.segment.reason, /^Moving into /);
    titles.push(sw.segment.title);
    kinds.push(sw.segment.kind);
    seen.push(...sw.items.map((i) => i.id));
    assert.ok(!sw.items.some((i) => getFeatureMap().byId(i.id)!.christmas), 'no carols from a switch');
  }
  assert.equal(new Set(titles).size, 4, `four different lanes: ${titles.join(' / ')}`);
  assert.ok(new Set(kinds).size >= 2, `styles, decades and moods take turns: ${kinds.join(' / ')}`);
});
test('Your DJ: "Christmas music" request and the seasonal chip', async () => {
  const s = await startSession(djRock, { hour: 19 });
  const r = await requestSession(djRock, getSession(djRock, s.id)!, { text: 'Christmas music', hour: 19 });
  assert.ok('items' in r && r.items.every((i) => getFeatureMap().byId(i.id)!.christmas));
  assert.ok(suggestions(djRock, 19, new Date(2026, 11, 10).getTime()).includes('Christmas music'));
  assert.ok(!suggestions(djRock, 19, new Date(2026, 6, 10).getTime()).includes('Christmas music'));
});
test('Your DJ: the seasonal chip only with at least CHRISTMAS_MIN Christmas songs the listener may hear', async () => {
  const dec = new Date(2026, 11, 10).getTime();
  const few = await createUser({ username: 'dj-chip-few', password: 'pass1234', libraryIds: ['mr-xmas-few'] });   // 4 carols
  const many = await createUser({ username: 'dj-chip-many', password: 'pass1234', libraryIds: ['mr-xmas-many'] }); // 16 carols
  assert.ok(!suggestions(few, 19, dec).includes('Christmas music'));
  assert.ok(suggestions(many, 19, dec).includes('Christmas music'));
});
test('Your DJ requests: Christmas only for explicit Christmas words, never inside a seed name', async () => {
  const { parsePromptRules } = await import('../src/services/dj/ai.ts');
  const occ = (text: string) => parsePromptRules(text, ['Rock', 'Holiday']).request.occasion;
  for (const text of ['something like Noel Gallagher', 'Noelle', 'music for my summer holiday', 'carolina reaper rock'])
    assert.equal(occ(text), undefined, text);
  for (const text of ['Christmas music', 'xmas', 'carols please', 'holiday music', 'musique de Noël', 'colinde', 'Christmas', 'Weihnachten',
    'villancicos', 'música navideña', 'canciones navideñas'])
    assert.equal(occ(text), 'christmas', text);
  assert.equal(occ('something like Los Navideños'), undefined);
  assert.equal(parsePromptRules('something like Noel Gallagher', []).summary, 'like Noel Gallagher');
  assert.equal(parsePromptRules('Christmas music', []).summary, 'Christmas music');
});
test('Your DJ: a Christmas request says "You asked for Christmas music"', async () => {
  const s = await startSession(djRock, { hour: 19 });
  const r = await requestSession(djRock, getSession(djRock, s.id)!, { text: 'xmas songs', hour: 19 });
  assert.ok('items' in r && r.items.length && Object.values(r.reasons).every((x) => x === 'You asked for Christmas music'), JSON.stringify('reasons' in r && r.reasons));
});

test('Your DJ: a new session after heavy Christmas listening at this hour plays no carols', async () => {
  const u = await createUser({ username: 'dj-carols', password: 'pass1234' });
  const today = new Date();
  // 30 carol plays and 12 Rock plays in the last 20 days, all at about 19:00.
  for (let k = 0; k < 42; k++) {
    const d = new Date(today.getTime() - (1 + (k % 20)) * 86400000);
    d.setHours(19, 5, 0, 0);
    const id = k < 30 ? `xmas-al${k % 2}-t${k % 10}` : `rock2-al1-t${k % 10}`;
    db.insert('play_history', { user_id: u.id, item_id: id, started_at: d.toISOString(), duration_ms: 180000, source: null });
  }
  assert.equal(startingProfile(u, 19).christmas, 0);
  const s = await startSession(u, { hour: 19 });
  const seen = s.items.map((i) => i.id);
  for (let b = 0; b < 3; b++) {
    const cur = await moreSession(u, getSession(u, s.id)!, { history: seen, hour: 19 });
    seen.push(...cur.items.map((i) => i.id));
  }
  assert.ok(seen.length >= 12 && !seen.some((id) => getFeatureMap().byId(id)!.christmas), seen.join());
});

/* ------------------------------ Made for you ------------------------------ */

const { allowedTracks } = await import('../src/services/music/allowed.ts');
const { listeningProfile } = await import('../src/services/music/profile.ts');
const { dailyMixes, discoverWeekly, christmasMix } = await import('../src/services/music/madeForYou.ts');
const { publishGenerated, refreshMadeForYou, CHARTS_FETCHED_KEY } = await import('../src/services/music/publish.ts');
// The weekly charts count as fetched: these passes make chart playlists from what is stored, without the network.
(await import('../src/services/settings.ts')).setKv(CHARTS_FETCHED_KEY, '9999-12-31');

const MFY_NOW = new Date(2026, 11, 10, 12).getTime();
const mfy = await createUser({ username: 'mfy-x', password: 'pass1234' });
const mfyPlay = (id: string, times = 1) => {
  for (let i = 0; i < times; i++) db.insert('play_history', { user_id: mfy.id, item_id: id, started_at: new Date(MFY_NOW - (1 + i) * 3600000).toISOString(), duration_ms: 180000, source: null });
};
for (const a of ['rock0', 'rock1', 'rock2']) for (let t = 0; t < 4; t++) mfyPlay(`${a}-al0-t${t}`, 2);
for (let t = 0; t < 7; t++) mfyPlay(`pop-summer-t${t}`);
const likedCarols = ['xmas-al1-t4', 'pop-summer-last-christmas'];
for (const id of ['xmas-al0-t0', 'xmas-al0-t1', 'xmas-al0-t2']) mfyPlay(id, 3);
for (const id of likedCarols) db.run('INSERT INTO user_data (user_id, item_id, favorite, favorited_at) VALUES (?, ?, 1, ?)', mfy.id, id, new Date(MFY_NOW).toISOString());
const mfyCtx = () => ({ user: mfy, allowed: allowedTracks(mfy), map: getFeatureMap(), now: MFY_NOW });
const mfyP = () => listeningProfile(mfy.id, MFY_NOW);

test('Made for you: Daily Mix and Discover Weekly never include Christmas songs', () => {
  const p = mfyP(), ctx = mfyCtx();
  const mixes = dailyMixes(p, ctx);
  const dw = discoverWeekly(p, ctx, []);
  assert.ok(mixes.length > 0 && dw.length > 0, `${mixes.length} mixes, ${dw.length} discover`);
  const all = [...mixes.flatMap((m) => m.trackIds), ...dw];
  assert.ok(!all.some((id) => getFeatureMap().byId(id)!.christmas));
});
test('Made for you: the Christmas mix exists only in season, liked carols first', () => {
  const p = mfyP(), ctx = mfyCtx();
  assert.deepEqual(christmasMix(p, { ...ctx, now: new Date(2026, 6, 1).getTime() }), []);
  const x = christmasMix(p, { ...ctx, now: new Date(2026, 11, 10).getTime() });
  assert.ok(x.length >= 15 && x.every((id) => getFeatureMap().byId(id)!.christmas));
  assert.equal(new Set(x).size, x.length);
  assert.deepEqual(new Set(x.slice(0, 2)), new Set(likedCarols));
});
test('publish: out of season the Christmas mix is removed', async () => {
  const x = christmasMix(mfyP(), mfyCtx());
  assert.ok(x.length >= 15);
  const id = publishGenerated(mfy.id, 'christmas-mix', x);
  const found = () => db.get("SELECT id FROM items WHERE type = 'playlist' AND owner_id = ? AND generated = 'christmas-mix'", mfy.id);
  assert.ok(id && found());
  db.run("DELETE FROM settings WHERE key LIKE ?", `mfy:${mfy.id}:%`);
  await refreshMadeForYou(() => {}, new Date(2026, 6, 10, 12).getTime());
  assert.equal(found(), undefined);
});

// ---------------------------------------------------------------------------------------------------------------------
// "More like this" for songs, and Subsonic similar songs.
const { createApiKey } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
type Item = import('@mediamax/shared').Item;
const simApp = await buildApp();
const key = createApiKey(viewer.id, 'mr-subsonic').key;
const sub = (method: string, qs: string) => simApp.inject({ method: 'GET', url: `/rest/${method}?f=json&apiKey=${key}&${qs}` }).then((r) => r.json()['subsonic-response']);

test('more like this: a rock song gives rock songs', async () => {
  const r = await simApp.inject({ method: 'GET', url: '/api/v1/items/rock0-al0-t0/similar?limit=10', headers: V });
  assert.ok(r.json().length === 10 && r.json().every((i: Item) => fam(i.id) === 'Rock' && i.id !== 'rock0-al0-t0'));
});
test('Subsonic getSimilarSongs2 returns songs in the artist\'s style', async () => {
  const r = await simApp.inject({ method: 'GET', url: `/rest/getSimilarSongs2.view?f=json&apiKey=${key}&id=rock0&count=10` });
  assert.ok(r.json()['subsonic-response'].similarSongs2.song.every((s: { id: string }) => fam(s.id) === 'Rock'));
});
test('Subsonic getSimilarSongs: track, album and artist seeds; no seed songs; plain path; errors', async () => {
  for (const id of ['rock0-al0-t0', 'rock0-al0', 'rock0']) {
    const body = await sub('getSimilarSongs', `id=${id}&count=10`);
    const songs: { id: string }[] = body.similarSongs.song;
    assert.equal(songs.length, 10, id);
    assert.ok(songs.every((s) => fam(s.id) === 'Rock' && s.id !== id), id);
    if (id !== 'rock0-al0-t0') assert.ok(songs.every((s) => !s.id.startsWith(id)), id); // not the seed's own songs
  }
  const plain = await simApp.inject({ method: 'GET', url: `/rest/getSimilarSongs?f=json&apiKey=${key}&id=rock0-al0-t0&count=3` });
  assert.equal(plain.json()['subsonic-response'].similarSongs.song.length, 3);
  assert.equal((await sub('getSimilarSongs', 'id=nope')).error.code, 70);
  assert.equal((await sub('getSimilarSongs2', 'id=rock0-al0-t0')).error.code, 70); // 2 takes an artist
  assert.equal((await sub('getSimilarSongs', '')).error.code, 10);
});

/* ---------------------- Your DJ requests beat-match ---------------------- */

test('Your DJ: a typed request is built in mix mode (key and tempo matching among the most similar)', async () => {
  // Reggae: the seed, 15 songs that sound just like it but clash in key and tempo (A), and 15 that sound less like it
  // but match its key and tempo (B). Radio mode follows the sound (A); mix mode beat-matches among the similar (B).
  const lib = 'mr-mixmode';
  db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', lib, lib, 'music', '[]', NOW_ISO);
  const add = (id: string, artist: string, timbre: number[], bpm: number, camelot: string) => {
    db.insert('items', { id: `${id}-ar`, library_id: lib, type: 'artist', title: artist, sort_title: artist, added_at: NOW_ISO, updated_at: NOW_ISO });
    db.insert('items', { id: `${id}-al`, library_id: lib, type: 'album', title: `${id} album`, sort_title: id, parent_id: `${id}-ar`, genres: '["Reggae"]', added_at: NOW_ISO, updated_at: NOW_ISO });
    db.insert('items', { id, library_id: lib, type: 'track', title: id, sort_title: id, parent_id: `${id}-al`, grandparent_id: `${id}-ar`, genres: '["Reggae"]', duration_ms: 180000, added_at: NOW_ISO, updated_at: NOW_ISO });
    db.insert('media', { id: `${id}-m`, item_id: id, path: `/music/${id}.mp3`, container: 'mp3', duration_ms: 180000, size: 1, mtime: 1 });
    db.insert('track_analysis', { item_id: id, version: ANALYSIS_VERSION, analyzed_at: NOW_ISO, timbre: JSON.stringify(timbre), bpm, energy: 0.6, camelot });
  };
  add('mm-seed', 'Zed Quillfeather', [5, 5, 0, 0], 120, '8B');
  for (let i = 0; i < 15; i++) {
    add(`mm-a${i}`, `Mm Alike ${i}`, [5, 5, 0.05 * Math.sin(i), 0.05 * Math.cos(i)], 90, '3A');
    add(`mm-b${i}`, `Mm Beat ${i}`, [5, -5, 0.05 * Math.sin(i), 0.05 * Math.cos(i)], 120, '8B');
  }
  refreshFeatureMap();
  // The two modes really differ on this library.
  const radio = ids(buildMix(viewer, { seedItemId: 'mm-seed-ar', count: 5, mode: 'radio' })).slice(1);
  const mix = ids(buildMix(viewer, { seedItemId: 'mm-seed-ar', count: 5, mode: 'mix' })).slice(1);
  assert.ok(radio.every((id) => id.startsWith('mm-a')) && mix.every((id) => id.startsWith('mm-b')), `${radio} | ${mix}`);
  const u = await createUser({ username: 'dj-mixmode', password: 'pass1234' });
  const s = await startSession(u, { hour: 12 });
  const r = await requestSession(u, getSession(u, s.id)!, { text: 'something like Zed Quillfeather', hour: 12 });
  assert.ok('items' in r, JSON.stringify(r));
  const got = r.items.map((i) => i.id).filter((id) => id !== 'mm-seed');
  assert.ok(got.length >= 3 && got.every((id) => id.startsWith('mm-b')), got.join());
});

/* ------------- R12: a typed "Christmas music" request hands over to other music ------------- */

test('a "Christmas music" request in a library with a literal Christmas genre: carols first, then the other music', async () => {
  // 4 carols tagged "Christmas" (no Christmas word in their titles) and 6 Rock songs.
  ownLibrary('mr-xmas-literal', [...Array(10)].map((_, i) => (i < 4
    ? { id: `xl-carol${i}`, genre: 'Christmas', timbre: [0.5, 0.5, 0.5, 0.1 + i / 100] }
    : { id: `xl-rock${i}`, genre: 'Rock', timbre: [1, 0.1, 0, i / 100] })));
  const { parsePromptRules } = await import('../src/services/dj/ai.ts');
  const parsed = parsePromptRules('Christmas music', ['Christmas', 'Rock']);
  assert.equal(parsed.request.occasion, 'christmas');
  assert.ok(!parsed.request.genres?.some(isChristmasTag), JSON.stringify(parsed.request)); // the occasion says it already
  const check = (mix: string[]) => {
    assert.equal(mix.length, 10, mix.join());
    assert.ok(mix.slice(0, 4).every((id) => id.startsWith('xl-carol')) && mix.slice(4).every((id) => id.startsWith('xl-rock')), mix.join());
  };
  for (let run = 0; run < 3; run++) check(ids(buildMix(viewer, { ...parsed.request, prompt: undefined, libraryId: 'mr-xmas-literal', count: 10 })));
  // What the LLM path can return (a library genre named Christmas next to the occasion): buildMix drops it too.
  check(ids(buildMix(viewer, { genres: ['Christmas'], occasion: 'christmas', libraryId: 'mr-xmas-literal', count: 10 })));
  // With other genres listed the Christmas genre stays (it is "Rock OR any Christmas song", not a hard filter): a
  // Christmas-occasion request for Christmas and Rock plays the carols first, then the Rock songs.
  for (let run = 0; run < 3; run++) check(ids(buildMix(viewer, { genres: ['Christmas', 'Rock'], occasion: 'christmas', libraryId: 'mr-xmas-literal', count: 10 })));
  const rock = parsePromptRules('Christmas rock please', ['Christmas', 'Rock']);
  assert.equal(rock.request.occasion, 'christmas');
  assert.deepEqual(rock.request.genres, ['Christmas', 'Rock']);
  check(ids(buildMix(viewer, { ...rock.request, prompt: undefined, libraryId: 'mr-xmas-literal', count: 10 })));
  // A plain genre filter of Christmas (no occasion) still filters (R8).
  const plain = ids(buildMix(viewer, { genres: ['Christmas'], libraryId: 'mr-xmas-literal', count: 10 }));
  assert.ok(plain.length === 4 && plain.every((id) => id.startsWith('xl-carol')), plain.join());
});

/* ------------- R13: a "Christmas" play rule means Christmas music in Play as mix and Your DJ ------------- */

{
  // Carols tagged "Xmas" and carols known only by their title (tagged Pop); none is tagged "Christmas".
  ownLibrary('mr-xmas-tagged', [...Array(16)].map((_, i) => (i < 4
    ? { id: `xt-tag${i}`, genre: 'Xmas', timbre: [0.5, 0.5, 0.5, 0.1 + i / 100] }
    : i < 8
      ? { id: `xt-title${i}`, title: `Jingle Bells ${i}`, genre: 'Pop', timbre: [0.5, 0.5, 0.4, 0.1 + i / 100] }
      : { id: `xt-rock${i}`, genre: 'Rock', timbre: [1, 0.1, 0, i / 100] })));
}
const xtCarol = (id: string) => id.startsWith('xt-tag') || id.startsWith('xt-title');
const xtAll = [...Array(16)].map((_, i) => (i < 4 ? `xt-tag${i}` : i < 8 ? `xt-title${i}` : `xt-rock${i}`));
const { effectiveRules, setEnforced } = await import('../src/services/dj/rules.ts');

test('a play rule of "Christmas": Play as mix of the library plays its carols, whatever they are tagged', async () => {
  const u = await createUser({ username: 'xt-mix-in', password: 'pass1234', libraryIds: ['mr-xmas-tagged'] });
  const got = orderTracks(u, { source: { type: 'library', id: 'mr-xmas-tagged' }, limit: 50 }, effectiveRules(u, { rules: { includeGenres: ['Christmas'] } })).ids;
  assert.equal(got.length, 8, got.join());
  assert.ok(got.every(xtCarol), got.join());
  // OR-ed with the rule's other genres.
  const both = orderTracks(u, { itemIds: xtAll, limit: 50 }, effectiveRules(u, { rules: { includeGenres: ['Christmas', 'Rock'] } })).ids;
  assert.equal(both.length, 16, both.join());
  // A broad source keeps the carols the rule asks for, even when most of it is ordinary music.
  const lib = orderTracks(viewer, { source: { type: 'library', id: LIB }, limit: 500 }, effectiveRules(viewer, { rules: { includeGenres: ['Christmas', 'Rock'] } })).ids;
  assert.ok(lib.some(xmasId) && lib.every((id) => xmasId(id) || fam(id) === 'Rock' || id === 'mix-t0'), lib.join());
});
test('a play rule of "Christmas": a Your DJ session plays carols', async () => {
  const u = await createUser({ username: 'xt-dj-in', password: 'pass1234', libraryIds: ['mr-xmas-tagged'] });
  const s = await startSession(u, { rules: { includeGenres: ['Christmas'] }, hour: 12 });
  assert.ok(s.items.length >= 4, JSON.stringify(s.note));
  assert.ok(s.items.every((i) => xtCarol(i.id)), s.items.map((i) => i.id).join());
});
test('a play rule excluding "Christmas": neither Play as mix nor Your DJ plays carols', async () => {
  const u = await createUser({ username: 'xt-out', password: 'pass1234', libraryIds: ['mr-xmas-tagged'] });
  const rules = { excludeGenres: ['Christmas'] };
  const mix = orderTracks(u, { itemIds: xtAll, limit: 50 }, effectiveRules(u, { rules })).ids;
  assert.equal(mix.length, 8, mix.join());
  assert.ok(!mix.some(xtCarol), mix.join());
  const s = await startSession(u, { rules, hour: 12 });
  const seen = s.items.map((i) => i.id);
  const more = await moreSession(u, getSession(u, s.id)!, { history: seen, hour: 12 });
  seen.push(...more.items.map((i) => i.id));
  const r = await requestSession(u, getSession(u, s.id)!, { text: 'Christmas music', history: seen, hour: 12 });
  if ('items' in r) seen.push(...r.items.map((i) => i.id));
  assert.ok(seen.length >= 4 && !seen.some(xtCarol), seen.join());
});
test('an enforced restriction excluding "Christmas" keeps carols out; other enforced genres work as before', async () => {
  const u = await createUser({ username: 'xt-kid', password: 'pass1234', libraryIds: ['mr-xmas-tagged'] });
  try {
    setEnforced(u.id, { excludeGenres: ['Christmas'] });
    const a = orderTracks(u, { itemIds: xtAll, limit: 50 }).ids;
    assert.ok(a.length === 8 && !a.some(xtCarol), a.join());
    setEnforced(u.id, { excludeGenres: ['Rock'] });
    const b = orderTracks(u, { itemIds: xtAll, limit: 50 }).ids;
    assert.ok(b.length === 8 && b.every(xtCarol), b.join()); // literal genre name, as before
  } finally {
    setEnforced(u.id, {});
  }
});
test('an enforced "Christmas" restriction filters a shared playlist\'s songs by Christmas music too', async () => {
  const { createContainer, getChildren } = await import('../src/services/items.ts');
  const owner = await createUser({ username: 'xt-pl-owner', password: 'pass1234' });
  const kid = await createUser({ username: 'xt-pl-kid', password: 'pass1234', libraryIds: ['mr-xmas-tagged'] });
  const pl = createContainer('playlist', 'Winter', owner.id, xtAll);
  db.run('UPDATE items SET shared = 1 WHERE id = ?', pl);
  const members = () => getChildren(kid, pl, {}).items.map((i) => i.id);
  try {
    setEnforced(kid.id, { excludeGenres: ['Christmas'] });
    assert.deepEqual(members().sort(), xtAll.filter((id) => !xtCarol(id)).sort());
    setEnforced(kid.id, { includeGenres: ['Christmas'] });
    assert.deepEqual(members().sort(), xtAll.filter(xtCarol).sort());
  } finally {
    setEnforced(kid.id, {});
  }
});
test('a "Christmas" play rule follows an admin occasion override (the Christmas id list refreshes)', async () => {
  const u = await createUser({ username: 'xt-override', password: 'pass1234', libraryIds: ['mr-xmas-tagged'] });
  const rules = effectiveRules(u, { rules: { includeGenres: ['Christmas'] } });
  const play = () => orderTracks(u, { itemIds: xtAll, limit: 50 }, rules).ids;
  assert.ok(!play().includes('xt-rock8'));
  try {
    updateItem('xt-rock8', { occasion: 'christmas' });
    updateItem('xt-tag0', { occasion: 'none' });
    const got = play();
    assert.ok(got.includes('xt-rock8') && !got.includes('xt-tag0') && got.length === 8, got.join());
  } finally {
    updateItem('xt-rock8', { occasion: null });
    updateItem('xt-tag0', { occasion: null });
  }
  const back = play();
  assert.ok(!back.includes('xt-rock8') && back.includes('xt-tag0'), back.join());
});

// ---------------------------------------------------------------------------------------------------------------------
// Similar artists (ListenBrainz) guide the picker for songs without styles.
const { artistAffinity, refreshArtistSimilarity } = await import('../src/services/music/artistSimilarity.ts');
const { similarityScore } = await import('../src/services/dj/mix.ts');
type ScoreCtx = import('../src/services/dj/mix.ts').ScoreCtx;
type Cand = import('../src/services/dj/mix.ts').Cand;

test("a similar artist's untagged track is preferred over an unrelated untagged one", async () => {
  ownLibrary('mr-similar', [{ id: 'sim-b' }, { id: 'sim-c' }]); // untagged, unanalysed, each by its own artist
  db.run('INSERT INTO artist_similarity (artist_id, similar_id, score) VALUES (?, ?, ?), (?, ?, ?)', 'rock0', 'sim-b-ar', 0.9, 'sim-b-ar', 'rock0', 0.9);
  await refreshArtistSimilarity(() => undefined); // radios above cached rock0's (empty) affinity; a refresh clears it
  const m = getFeatureMap();
  const p = profileOf(m, ['rock0-al0-t0']); // a Rock seed by artist rock0
  assert.ok(p.styles.size && p.artistIds.has('rock0'));
  const affinity = artistAffinity(p.artistIds);
  const ctx: ScoreCtx = { map: m, harmonic: true, z: new Map(), sound: new Map(), skips: { tracks: new Map(), artists: new Map() }, preferFavorites: false, artistAffinity: affinity };
  const cand = (id: string): Cand => {
    const t = m.byId(id)!;
    assert.equal(t.styles.length, 0, `${id} is untagged`);
    return { id, artistId: t.artistId, albumId: t.albumId, genres: [], durationMs: 180000, favorite: false, rating: null, year: null, styles: [], christmas: false, sound: null, f: null };
  };
  const b = cand('sim-b'), c = cand('sim-c');
  assert.ok(similarityScore(ctx, p, b, null) > similarityScore(ctx, p, c, null));
  assert.equal(ladderLevel(m, p, m.byId('sim-b')!, affinity.get('sim-b-ar')), 2);
  assert.equal(ladderLevel(m, p, m.byId('sim-c')!, affinity.get('sim-c-ar')), 3);
});

test("an untagged radio from artist A keeps A's own songs next to a similar artist's", () => {
  const lib = 'mr-similar-untagged';
  db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', lib, lib, 'music', '[]', NOW_ISO);
  const songs = (artist: string, n: number) => {
    db.insert('items', { id: artist, library_id: lib, type: 'artist', title: artist, sort_title: artist, added_at: NOW_ISO, updated_at: NOW_ISO });
    db.insert('items', { id: `${artist}-al`, library_id: lib, type: 'album', title: `${artist}-al`, sort_title: `${artist}-al`, parent_id: artist, genres: '[]', added_at: NOW_ISO, updated_at: NOW_ISO });
    for (let i = 0; i < n; i++) {
      const id = `${artist}-t${i}`;
      db.insert('items', { id, library_id: lib, type: 'track', title: id, sort_title: id, parent_id: `${artist}-al`, grandparent_id: artist, genres: '[]', duration_ms: 180000, added_at: NOW_ISO, updated_at: NOW_ISO });
      db.insert('media', { id: `${id}-m`, item_id: id, path: `/music/${id}.mp3`, container: 'mp3', duration_ms: 180000, size: 1, mtime: 1 });
    }
  };
  songs('usa', 5);
  songs('usb', 20); // enough for the ladder's related level on their own (min 8) all through the radio
  refreshFeatureMap();
  db.run('INSERT INTO artist_similarity (artist_id, similar_id, score) VALUES (?, ?, ?), (?, ?, ?)', 'usa', 'usb', 0.9, 'usb', 'usa', 0.9);
  const mix = buildMix(viewer, { libraryId: lib, seedItemId: 'usa-t0', count: 8 });
  assert.ok(ids(mix).some((id) => id.startsWith('usa-') && id !== 'usa-t0'), ids(mix).join());
});

test('withSongGenres does not count learned rows', async () => {
  const { db } = await import('../src/db.ts');
  const { recognitionStatus } = await import('../src/services/music/recognise.ts');
  const { saveTrackGenres, saveLearnedGenres } = await import('../src/services/music/trackGenres.ts');
  const now = new Date().toISOString();
  db.run('INSERT OR IGNORE INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'wsg-lib', 'Music', 'music', '[]', now);
  for (const id of ['wsg-a', 'wsg-b']) {
    db.insert('items', { id, library_id: 'wsg-lib', type: 'track', title: id, sort_title: id, added_at: now, updated_at: now });
    db.insert('media', { id: `${id}-m`, item_id: id, path: `/m/${id}.mp3`, container: 'mp3', duration_ms: 1000, size: 1, mtime: 1 });
  }
  const before = recognitionStatus().withSongGenres;
  saveLearnedGenres(new Map([['wsg-a', [{ name: 'House', count: 900 }]]]), { replaceAll: false });
  assert.equal(recognitionStatus().withSongGenres, before);
  saveTrackGenres('wsg-b', 'lastfm', [{ name: 'rock', count: 5 }]);
  assert.equal(recognitionStatus().withSongGenres, before + 1);
});

test('recognitionStatus reports measured sound of all tracks, learned styles in effect and the learner\'s accuracy', async () => {
  const { recognitionStatus } = await import('../src/services/music/recognise.ts');
  const { saveLearnedGenres } = await import('../src/services/music/trackGenres.ts');
  const { setLearnerState } = await import('../src/services/music/learnerState.ts');
  const { refreshFeatureMap } = await import('../src/services/music/featureMap.ts');
  const { SOUND_DIM, SOUND_VERSION } = await import('../src/services/dj/sound.ts');
  const { encodeVector } = await import('../src/services/dj/soundAnalysis.ts');
  const now = new Date().toISOString();
  db.run('INSERT OR IGNORE INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'rs-lib', 'Music', 'music', '[]', now);
  db.insert('items', { id: 'rs-al', library_id: 'rs-lib', type: 'album', title: 'Rock album', sort_title: 'r', genres: '["Rock"]', added_at: now, updated_at: now });
  refreshFeatureMap(); // earlier tests stored rows without telling the map
  const before = recognitionStatus();
  for (const [id, parent, media] of [['rs-a', null, true], ['rs-b', null, true], ['rs-c', 'rs-al', true], ['rs-d', null, false]] as const) {
    db.insert('items', { id, library_id: 'rs-lib', type: 'track', title: id, sort_title: id, parent_id: parent, added_at: now, updated_at: now });
    if (media) db.insert('media', { id: `${id}-m`, item_id: id, path: `/m/${id}.mp3`, container: 'mp3', duration_ms: 1000, size: 1, mtime: 1 });
  }
  db.run('INSERT INTO track_sound (item_id, version, media_mtime, analyzed_at, vector) VALUES (?, ?, 1, ?, ?)', 'rs-a', SOUND_VERSION, now, encodeVector(new Array(SOUND_DIM).fill(0.5)));
  // rs-b has no genres: its learned style is in effect. rs-c inherits Rock from its album and rs-d has no media: theirs are not.
  for (const id of ['rs-b', 'rs-c', 'rs-d']) saveLearnedGenres(new Map([[id, [{ name: 'House', count: 900 }]]]), { replaceAll: false });
  setLearnerState({ version: 3, soundVersion: SOUND_VERSION, examples: 300, labelHash: 1, fullAt: Date.now(), trusted: true, accuracy: 0.9, highAccuracy: 0.95, samples: 100, highSamples: 60, predicted: 3 });
  refreshFeatureMap();
  const s = recognitionStatus();
  assert.equal(s.soundAnalysed, (before.soundAnalysed ?? 0) + 1);
  assert.equal(s.soundTotal, (before.soundTotal ?? 0) + 3, 'every track with a media file');
  assert.equal(s.soundTotal, s.tracks);
  assert.equal(s.learned, (before.learned ?? 0) + 1, 'only songs whose learned style is in effect');
  assert.equal(s.learnerAccuracy, 0.9);
});
