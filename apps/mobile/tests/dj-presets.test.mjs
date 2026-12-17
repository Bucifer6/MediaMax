// DJ mode's prebuilt sets, music types, eras and moods (src/player/djPresets.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CHOICE, DJ_SETS, DJ_TEMPOS, MUSIC_TYPES, availableSets, availableTypes, choiceOfSet, djEras, djMixRequest, genresOfType,
  inSeason, isChristmasGenre, isNothingMatched, isSetChoice, normGenre, quickSetRequest, relaxedRequest, seedOfSet, toggleType, typeSelected,
} from '../src/player/djPresets.ts';

const type = (k) => MUSIC_TYPES.find((x) => x.key === k);
const of = (k, genres) => genresOfType(type(k), genres);

test('tags are normalised before matching (case, accents, &, separators)', () => {
  assert.equal(normGenre('Hip-Hop/Rap'), 'hip hop rap');
  assert.equal(normGenre('R&B'), 'r and b');
  assert.equal(normGenre('Drum & Bass'), 'drum and bass');
  assert.equal(normGenre("Drum 'n' Bass"), 'drum and bass');
  assert.equal(normGenre('Électronique'), 'electronique');
});

test('library tags land in the right music types', () => {
  const lib = ['Deep House', 'Tech House', 'Techno', 'Drum & Bass', 'UK Garage', 'Garage Rock', 'Hip-Hop', 'R&B', 'Trap', 'K-Pop', 'Synth-pop', 'Pop Punk', 'Indie Rock', 'Heavy Metal', 'Nu Disco', 'Funk', 'Acid Jazz', 'Blues', 'Reggaeton', 'Bossa Nova', 'Dub', 'Dubstep', 'Roots Reggae', 'Afrobeats', 'Country', 'Lo-Fi', 'Classical', 'Piano House', 'Soundtrack', 'Tropical House'];
  assert.deepEqual(of('electronic', lib), ['Deep House', 'Tech House', 'Techno', 'Drum & Bass', 'UK Garage', 'Dubstep', 'Piano House', 'Tropical House']);
  assert.deepEqual(of('hiphop', lib), ['Hip-Hop', 'R&B', 'Trap']);
  assert.deepEqual(of('pop', lib), ['K-Pop', 'Synth-pop']);
  assert.deepEqual(of('rock', lib), ['Garage Rock', 'Pop Punk', 'Indie Rock']);
  assert.deepEqual(of('metal', lib), ['Heavy Metal']);
  assert.deepEqual(of('soulfunk', lib), ['Nu Disco', 'Funk']);
  assert.deepEqual(of('jazzblues', lib), ['Acid Jazz', 'Blues']);
  assert.deepEqual(of('latin', lib), ['Reggaeton', 'Bossa Nova']);
  assert.deepEqual(of('reggae', lib), ['Dub', 'Roots Reggae']);
  assert.deepEqual(of('world', lib), ['Afrobeats']);
  assert.deepEqual(of('countryfolk', lib), ['Country']);
  assert.deepEqual(of('chill', lib), ['Lo-Fi']);
  assert.deepEqual(of('classical', lib), ['Classical']);
  assert.deepEqual(of('soundtrack', lib), ['Soundtrack']);
});

test('no false friends: "house" is not "Housewife", "pop" is not "Popcorn", "rap" is not "Rapture"', () => {
  assert.deepEqual(of('electronic', ['Housewives Choice']), []);
  assert.deepEqual(of('pop', ['Popcorn']), []);
  assert.deepEqual(of('hiphop', ['Rapture', 'Trapeze']), []);
  assert.deepEqual(of('reggae', ['Dubstep', 'Dub Techno']), []);
  assert.deepEqual(of('electronic', ['Dub Techno']), ['Dub Techno']);
});

test('no false friends between types: prefixes and combined tags', () => {
  const lib = ['Rocksteady', 'Emotional', 'Symphonic Metal', 'Ostrock', 'Garage Punk', 'Traditional Pop', 'Lovers Rock', 'Reggae Fusion', 'Folk Metal', 'Reggae / Reggaeton', 'R&B/Soul'];
  assert.deepEqual(of('rock', lib), ['Garage Punk'], 'Rocksteady, Emotional, Lovers Rock are not rock');
  assert.deepEqual(of('reggae', lib), ['Rocksteady', 'Lovers Rock', 'Reggae Fusion', 'Reggae / Reggaeton']);
  assert.deepEqual(of('latin', lib), ['Reggae / Reggaeton'], 'a combined tag is in each of its types');
  assert.deepEqual(of('classical', lib), [], 'Symphonic Metal is metal');
  assert.deepEqual(of('metal', lib), ['Symphonic Metal', 'Folk Metal']);
  assert.deepEqual(of('soundtrack', lib), [], 'Ostrock is not an OST');
  assert.deepEqual(of('electronic', lib), [], 'Garage Punk is not UK garage');
  assert.deepEqual(of('world', lib), [], 'Traditional Pop is pop');
  assert.deepEqual(of('pop', lib), ['Traditional Pop']);
  assert.deepEqual(of('jazzblues', [...lib, 'Fusion']), ['Fusion']);
  assert.deepEqual(of('countryfolk', lib), [], 'Folk Metal is metal');
  assert.deepEqual(of('hiphop', lib), ['R&B/Soul']);
  assert.deepEqual(of('soulfunk', lib), ['R&B/Soul']);
});

test('newer and regional tags have a home', () => {
  const lib = ['Big Room', 'Bass', 'Vaporwave', 'Phonk', 'Hyperpop', 'Schlager', 'Chanson', 'Happy Hardcore', 'OST', 'Krautrock'];
  assert.deepEqual(of('electronic', lib), ['Big Room', 'Bass', 'Vaporwave', 'Hyperpop', 'Happy Hardcore']);
  assert.deepEqual(of('hiphop', lib), ['Phonk']);
  assert.deepEqual(of('pop', lib), ['Hyperpop', 'Schlager', 'Chanson']);
  assert.deepEqual(of('soundtrack', lib), ['OST']);
  assert.deepEqual(of('rock', lib), ['Krautrock']);
});

test('only the music types the library has, each with its tags', () => {
  const t = availableTypes(['Techno', 'Jazz', 'Christmas']);
  assert.deepEqual(t.map((x) => x.type.key), ['electronic', 'jazzblues']);
  assert.deepEqual(availableTypes([]), []);
});

test('a music type chip selects all its tags, and a second press clears them', () => {
  const g = ['Techno', 'House'];
  let chosen = ['Jazz', 'House'];
  assert.equal(typeSelected(g, chosen), false);
  chosen = toggleType(g, chosen);
  assert.deepEqual(chosen, ['Jazz', 'House', 'Techno']);
  assert.equal(typeSelected(g, chosen), true);
  assert.deepEqual(toggleType(g, chosen), ['Jazz']);
  assert.equal(typeSelected([], []), false);
});

test('eras: decades, recent years and the wider spans', () => {
  const eras = djEras(2026);
  assert.deepEqual(eras.find((e) => e.key === 'recent'), { ...eras.find((e) => e.key === 'recent'), from: 2024, to: 2026 });
  const nineties = eras.find((e) => e.key === '1990');
  assert.equal(nineties.from, 1990);
  assert.equal(nineties.to, 1999);
  assert.ok(eras.some((e) => e.key === 'throwbacks' && e.from === 1980 && e.to === 2009));
  assert.equal(new Set(eras.map((e) => e.key)).size, eras.length, 'unique keys');
});

test('the request: genres, length, era, mood and tempo', () => {
  const base = djMixRequest(DEFAULT_CHOICE, { year: 2026 });
  assert.deepEqual(base, { curve: 'steady', harmonic: true, durationMin: 60 });
  const r = djMixRequest({ ...DEFAULT_CHOICE, genres: ['Techno'], length: 'continuous', era: '1990', mood: 'club', transitions: 'energetic', curve: 'peak' }, { year: 2026 });
  assert.deepEqual(r, { curve: 'peak', harmonic: true, transitions: 'energetic', genres: ['Techno'], yearFrom: 1990, yearTo: 1999, energyMin: 0.6, bpmMin: 115, bpmMax: 135 });
  assert.equal(r.durationMin, undefined, 'continuous has no length');
});

test('a tempo chip narrows the mood range, or replaces it when they do not meet', () => {
  const narrowed = djMixRequest({ ...DEFAULT_CHOICE, mood: 'club', tempo: 'house' }, { year: 2026 });
  assert.equal(narrowed.bpmMin, 120);
  assert.equal(narrowed.bpmMax, 130);
  const apart = djMixRequest({ ...DEFAULT_CHOICE, mood: 'club', tempo: 'slow' }, { year: 2026 });
  assert.equal(apart.bpmMin, 60);
  assert.equal(apart.bpmMax, 100);
  assert.equal(apart.energyMin, 0.6, "the mood's energy stays when the slow chip's does not meet it");
  assert.equal(apart.energyMax, undefined);
  const custom = djMixRequest({ ...DEFAULT_CHOICE, tempo: 'custom', bpmMin: 90, bpmMax: 110 }, { year: 2026 });
  assert.equal(custom.bpmMin, 90);
  assert.equal(custom.bpmMax, 110);
  assert.equal(custom.energyMin, undefined);
});

test('tempo chips are bounded windows (the server also counts half and double time), slow and fast with energy', () => {
  for (const x of DJ_TEMPOS.filter((x) => x.key !== 'any')) {
    assert.ok(x.min && x.max, `${x.key} has both bounds`);
    assert.ok(x.max / x.min < 2, `${x.key} is narrower than an octave of tempo`);
  }
  const fast = djMixRequest({ ...DEFAULT_CHOICE, tempo: 'fast' }, { year: 2026 });
  assert.deepEqual([fast.bpmMin, fast.bpmMax, fast.energyMin, fast.energyMax], [130, 180, 0.55, undefined]);
  const slow = djMixRequest({ ...DEFAULT_CHOICE, tempo: 'slow' }, { year: 2026 });
  assert.deepEqual([slow.bpmMin, slow.bpmMax, slow.energyMin, slow.energyMax], [60, 100, undefined, 0.45]);
  const chillSlow = djMixRequest({ ...DEFAULT_CHOICE, mood: 'chill', tempo: 'slow' }, { year: 2026 });
  assert.equal(chillSlow.energyMax, 0.35, 'the narrower band of the two');
  const workoutFast = djMixRequest({ ...DEFAULT_CHOICE, mood: 'workout', tempo: 'fast' }, { year: 2026 });
  assert.equal(workoutFast.energyMin, 0.65);
  assert.deepEqual([workoutFast.bpmMin, workoutFast.bpmMax], [130, 160]);
});

test('moods need analysed tracks: left out while most of the library is not analysed', () => {
  const r = djMixRequest({ ...DEFAULT_CHOICE, mood: 'workout', tempo: 'fast' }, { year: 2026, analysedShare: 0.2 });
  assert.equal(r.energyMin, 0.55, "the mood's band is left out; the fast chip chosen by hand keeps its own");
  assert.equal(r.bpmMin, 130, 'a tempo chosen by hand is kept');
});

test('matched nothing: retry without the mood band and tempo, keep genres and era', () => {
  assert.deepEqual(relaxedRequest({ curve: 'peak', genres: ['Techno'], yearFrom: 1990, energyMin: 0.6, bpmMin: 120 }), { curve: 'peak', genres: ['Techno'], yearFrom: 1990 });
  assert.equal(relaxedRequest({ curve: 'peak', genres: ['Techno'] }), null, 'nothing to relax');
  assert.equal(isNothingMatched(new Error('No music matches those filters')), true);
  assert.equal(isNothingMatched(new Error('Seed item not found')), false);
  assert.equal(isNothingMatched('No music matches'), false);
});

test('seasons, also across the new year', () => {
  const xmas = DJ_SETS.find((s) => s.key === 'christmas').season;
  assert.equal(inSeason(xmas, new Date(2026, 11, 13)), true);
  assert.equal(inSeason(xmas, new Date(2027, 0, 6)), true);
  assert.equal(inSeason(xmas, new Date(2027, 0, 7)), false);
  assert.equal(inSeason(xmas, new Date(2026, 10, 30)), false, 'the server plays Christmas music from 1 December');
  assert.equal(inSeason(xmas, new Date(2026, 11, 1)), true);
  assert.equal(inSeason(undefined, new Date()), true);
});

test('sets: seasonal only in season, typed sets only when the library has one of their types', () => {
  const june = new Date(2026, 5, 1);
  const techno = availableSets(['Techno'], june).map((s) => s.key);
  assert.ok(techno.includes('peakTime'));
  assert.ok(!techno.includes('christmas'));
  assert.ok(!techno.includes('dinner'), 'no jazz, soul, chill, Latin or classical: no dinner set');
  assert.ok(techno.includes('warmUp') && techno.includes('workout'), 'untyped sets always');
  const rock = availableSets(['Rock'], new Date(2026, 11, 13)).map((s) => s.key);
  assert.ok(rock.includes('christmas'));
  assert.ok(!rock.includes('peakTime'));
  assert.equal(new Set(DJ_SETS.map((s) => s.key)).size, DJ_SETS.length, 'unique keys');
});

test('a set fills in the setup, and stays chosen until something changes', () => {
  const lib = ['Deep House', 'Techno', 'Jazz'];
  const set = DJ_SETS.find((s) => s.key === 'peakTime');
  const c = choiceOfSet(set, lib);
  assert.deepEqual(c.genres, ['Deep House', 'Techno']);
  assert.equal(c.curve, 'peak');
  assert.equal(c.mood, 'club');
  assert.equal(isSetChoice(set, c, lib), true);
  assert.equal(isSetChoice(set, { ...c, length: 90 }, lib), false);
  assert.equal(isSetChoice(set, { ...c, genres: ['Techno'] }, lib), false);
  const any = choiceOfSet(DJ_SETS.find((s) => s.key === 'warmUp'), lib);
  assert.deepEqual(any.genres, [], 'untyped sets play any music');
  const xmas = djMixRequest(choiceOfSet(DJ_SETS.find((s) => s.key === 'christmas'), lib), { year: 2026 });
  assert.equal(xmas.occasion, 'christmas');
  assert.equal(xmas.genres, undefined);
});

test('a set leaves the same "Start from" whether its card or its play button was used', () => {
  const set = (k) => DJ_SETS.find((s) => s.key === k);
  assert.equal(seedOfSet(set('favourites'), 'anything'), 'favourites');
  assert.equal(seedOfSet(set('favourites'), 'current'), 'favourites');
  assert.equal(seedOfSet(set('workout'), 'favourites'), 'anything', 'the Favourites card then another set: no favourites seed left behind');
  assert.equal(seedOfSet(set('workout'), 'current'), 'current', 'a seed picked by hand stays');
  assert.equal(seedOfSet(set('workout'), 'item'), 'item');
  assert.equal(seedOfSet(set('workout'), 'anything'), 'anything');
});

test('a set without a transition style of its own keeps the base (the Transition style setting); one with a style uses it', () => {
  const lib = ['Rock', 'Pop'];
  const base = { ...DEFAULT_CHOICE, transitions: 'minimal' };
  const road = DJ_SETS.find((s) => s.key === 'roadTrip');
  assert.equal(road.choice.transitions, undefined, 'Road trip has no style of its own');
  const c = choiceOfSet(road, lib, base);
  assert.equal(c.transitions, 'minimal');
  assert.equal(isSetChoice(road, c, lib, base), true, 'its card stays lit');
  assert.equal(choiceOfSet(road, lib).transitions, 'auto', 'without a base: DEFAULT_CHOICE');
  const xmas = DJ_SETS.find((s) => s.key === 'christmas');
  assert.equal(choiceOfSet(xmas, lib, base).transitions, 'smooth', "a set's own style wins");
  assert.equal(isSetChoice(xmas, { ...choiceOfSet(xmas, lib, base), transitions: 'minimal' }, lib, base), false);
});

test('the Christmas set with genres chosen still plays any Christmas song (a Christmas tag joins the list)', () => {
  const set = DJ_SETS.find((s) => s.key === 'christmas');
  const rock = djMixRequest({ ...choiceOfSet(set, []), genres: ['Rock'] }, { year: 2026 });
  assert.deepEqual(rock.genres, ['Rock', 'Christmas']);
  const own = djMixRequest({ ...choiceOfSet(set, []), genres: ['Rock', 'Xmas'] }, { year: 2026 });
  assert.deepEqual(own.genres, ['Rock', 'Xmas'], "the library's own Christmas tag is enough");
  const plain = djMixRequest({ ...DEFAULT_CHOICE, genres: ['Rock'] }, { year: 2026 });
  assert.deepEqual(plain.genres, ['Rock'], 'only with the Christmas occasion');
  assert.equal(isChristmasGenre('Holiday'), true);
  assert.equal(isChristmasGenre('Weihnachtslieder'), true);
  assert.equal(isChristmasGenre('Summer Holiday'), false, 'a holiday tag only on its own, as on the server');
});

test('every set and type has a label, a description and an icon', () => {
  for (const s of DJ_SETS) {
    assert.ok(s.label && !s.label.startsWith('app.'), `${s.key} label`);
    assert.ok(s.description && !s.description.startsWith('app.'), `${s.key} description`);
    assert.ok(s.icon.endsWith('-outline'), `${s.key} icon`);
  }
  for (const t of MUSIC_TYPES) assert.ok(t.label && !t.label.startsWith('app.'), `${t.key} label`);
});

test('quick sets work without genre tags and retain explicit Auto on a relaxed retry', () => {
  const sets = availableSets([], new Date(2026, 5, 1));
  const start = (key, override = null) => quickSetRequest(sets.find((s) => s.key === key), [], 'smooth', override, { year: 2026 });
  const open = start('openFormat');
  assert.equal(open.req.durationMin, 30);
  assert.equal(open.req.transitions, 'auto');
  assert.equal(open.req.preferFavorites, false);
  assert.equal(start('rush').req.transitions, 'energetic');
  const rush = start('rush', 'auto');
  assert.equal(rush.req.transitions, 'auto');
  assert.equal(rush.fallback.transitions, 'auto');
  assert.equal(rush.fallback.durationMin, 30);
  assert.equal(rush.fallback.bpmMin, undefined);
  assert.equal(start('favourites').req.preferFavorites, true);
  assert.equal(start('favourites').continuous, true);
  assert.equal(start('roadTrip').req.transitions, 'smooth');
  const peak = quickSetRequest(DJ_SETS.find((s) => s.key === 'peakTime'), ['House', 'Rock'], 'minimal', null, { year: 2026 });
  assert.deepEqual(peak.req.genres, ['House']);
  assert.deepEqual(peak.fallback.genres, ['House']);
});
