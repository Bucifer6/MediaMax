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
});
