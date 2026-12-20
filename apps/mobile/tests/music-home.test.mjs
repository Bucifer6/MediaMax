// The music Home model (src/player/musicHome.ts) and the big-genre radio request (src/player/radioOptions.ts).
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncLocale } from '../src/i18n/index.ts';
import { genreTiles, homeSections, searchGenres } from '../src/player/musicHome.ts';
import { radioLabel, radioRequest } from '../src/player/radioOptions.ts';

const fam = (n) => Array.from({ length: n }, (_, i) => ({ family: `F${i}`, songs: 100 - i }));

test('genreTiles: the first 8, then More genres', () => {
  const ten = genreTiles(fam(10), false);
  assert.equal(ten.tiles.length, 8);
  assert.equal(ten.more, true);
  const all = genreTiles(fam(10), true);
  assert.equal(all.tiles.length, 10);
  assert.equal(all.more, false);
  const few = genreTiles(fam(3), false);
  assert.equal(few.tiles.length, 3);
  assert.equal(few.more, false);
});

test('searchGenres: a blank query finds nothing', () => {
  assert.deepEqual(searchGenres('', ['Rock'], [{ family: 'Rock', songs: 40 }]), []);
  assert.deepEqual(searchGenres('   ', ['Rock'], []), []);
});

test('searchGenres: tags starting with the query come first, then alphabetical', () => {
  const r = searchGenres('chi', ['chicago house', 'Chill', 'chill pop', 'zouk', 'machine funk'], [{ family: 'Hip Hop', songs: 30 }]);
  assert.deepEqual(r, [
    { kind: 'tag', name: 'chicago house' },
    { kind: 'tag', name: 'Chill' },
    { kind: 'tag', name: 'chill pop' },
    { kind: 'tag', name: 'machine funk' },
  ]);
});

test('searchGenres: families first; a tag equal to a family is listed once, as the family', () => {
  const r = searchGenres('rock', ['Rock', 'australian rock'], [{ family: 'Rock', songs: 40 }]);
  assert.deepEqual(r, [{ kind: 'family', name: 'Rock' }, { kind: 'tag', name: 'australian rock' }]);
});

test('searchGenres: at most 20 results', () => {
  const tags = Array.from({ length: 30 }, (_, i) => `rock ${String(i).padStart(2, '0')}`);
  assert.equal(searchGenres('rock', tags, []).length, 20);
});

test('searchGenres: accent- and case-insensitive', () => {
  assert.deepEqual(searchGenres('cafe', ['Café Jazz'], []), [{ kind: 'tag', name: 'Café Jazz' }]);
  assert.equal(searchGenres('CAFÉ', ['cafe jazz'], []).length, 1);
});

test('homeSections with no families: no Genres section', () => {
  assert.deepEqual(homeSections({ playlists: 0, families: [] }), ['playlists', 'radio', 'shuffle', 'madeForYou']);
  assert.deepEqual(homeSections({ playlists: 3, families: fam(2) }), ['playlists', 'radio', 'genres', 'shuffle', 'madeForYou']);
});

test('radioRequest and radioLabel carry big-genre families', () => {
  assert.deepEqual(radioRequest({ families: ['Rock'] }).families, ['Rock']);
  assert.equal('families' in radioRequest({}), false);
  syncLocale('en');
  assert.match(radioLabel({ families: ['Rock'] }), /Rock/);
});

// The Home view (src/components/MusicHome.tsx) and the Mix it sheet (src/components/RadioMixSheet.tsx): source checks.
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('the music library opens on Home, with no Radio page chip', () => {
  const lib = src('src/screens/Library.tsx');
  assert.match(lib, /import \{ MusicHome \} from '@\/components\/MusicHome'/);
  assert.match(lib, /<MusicHome /);
  assert.doesNotMatch(lib, /\/radio\?libraryId/);
  assert.match(lib, /app\.musicHome\.home/);
});

test('Home plays tiles with one tap and lists genres only from the model', () => {
  const home = src('src/components/MusicHome.tsx');
  assert.match(home, /genreTiles\(/);
  assert.match(home, /searchGenres\(/);
  assert.match(home, /homeSections\(/);
  assert.match(home, /\.startRadio\(/);
  assert.match(home, /\.playRandom\(/);
  assert.match(home, /openNowPlaying\(/);
  assert.match(home, /RadioMixSheet/);
  assert.match(home, /MadeForYouSection/);
});

test('the Mix it sheet keeps Start radio outside its scrolling list', () => {
  const sheet = src('src/components/RadioMixSheet.tsx');
  assert.match(sheet, /scroll=\{false\}/);
  const scrollEnd = sheet.lastIndexOf('</ScrollView>');
  const start = sheet.indexOf("tx('web.miniPlayer.startRadio')");
  assert.ok(scrollEnd > 0, 'the sheet has its own ScrollView');
  assert.ok(start > scrollEnd, 'Start radio comes after the ScrollView closes');
  assert.match(sheet, /searchGenres\(/);
});

test('the Home strings exist in every language', () => {
  const keys = ['home', 'yourPlaylists', 'seeAll', 'radio', 'mixIt', 'genres', 'moreGenres', 'findGenre', 'noGenreMatch', 'shuffleAll'];
  for (const lang of ['en', 'es', 'fr', 'it', 'ro']) {
    const cat = readFileSync(new URL(`../../../shared/src/locales/${lang}.ts`, import.meta.url), 'utf8');
    for (const k of keys) assert.match(cat, new RegExp(`'app\\.musicHome\\.${k}':`), `${lang}: app.musicHome.${k}`);
  }
});

test('Find a genre does not depend on the Genres section: it shows with genre tags alone', () => {
  const home = src('src/components/MusicHome.tsx');
  assert.match(home, /findGenre: \(/, 'a search section of its own');
  assert.match(home, /tags\.data\?\.length/);
  // The one search block is shared by Genres and the stand-alone section.
  assert.equal((home.match(/\{searchBlock\}/g) ?? []).length, 2);
  assert.equal((home.match(/<Input/g) ?? []).length, 1);
});

test('+ New on Home makes a plain playlist, not a smart one', () => {
  const home = src('src/components/MusicHome.tsx');
  assert.match(home, /NewPlaylistSheet/);
  assert.doesNotMatch(home, /SmartPlaylistSheet|newSmartPlaylist/);
  const sheet = src('src/components/NewPlaylistSheet.tsx');
  assert.match(sheet, /createPlaylist\(title, \[\], 'music'\)/);
  assert.match(sheet, /invalidate\('playlists'\)/);
});

test('the separate Radio page is gone: no Library tile, no Now Playing push, no-seed radio leads to Music', () => {
  assert.doesNotMatch(src('app/(tabs)/libraries.tsx'), /RadioTile/);
  assert.doesNotMatch(src('app/music.tsx'), /router\.push\('\/radio'/);
  assert.match(src('app/music.tsx'), /RadioMixSheet/);
  const radio = src('app/radio.tsx');
  assert.match(radio, /router\.replace\(/);
  assert.doesNotMatch(radio, /dj:genres|RADIO_MOODS|RADIO_DECADES/);
  assert.equal((src('src/components/RadioMixSheet.tsx').match(/'dj:genres'/g) ?? []).length, 1);
});

test('es, fr and it name every mood and beat in their own words', () => {
  const keys = (cat) => [...cat.matchAll(/'(app\.radio\.(?:mood|beat)\.[A-Za-z]+)': '([^']*)'/g)].map((m) => [m[1], m[2]]);
  const en = new Map(keys(src('../../shared/src/locales/en.ts')));
  assert.ok(en.size >= 11);
  for (const lang of ['es', 'fr', 'it']) {
    const got = new Map(keys(src(`../../shared/src/locales/${lang}.ts`)));
    for (const k of en.keys()) assert.ok(got.get(k), `${lang} has ${k}`);
  }
  const differs = (lang) => [...en].filter(([k, v]) => new Map(keys(src(`../../shared/src/locales/${lang}.ts`))).get(k) !== v).length;
  for (const lang of ['es', 'fr', 'it']) assert.ok(differs(lang) >= 9, `${lang} mostly translated`);
});
