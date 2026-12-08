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
  assert.equal(familyRelation('Rock', 'Metal'), 'related');
  assert.equal(familyRelation('Rock', 'Electronic'), 'none');
  assert.equal(familyRelation(null, 'Rock'), 'none');
});
test('vocabulary: Christmas tags in five languages', () => {
  for (const t of ['Christmas', 'Xmas', 'Holiday', 'Christmas Music', 'Noël', 'Navidad', 'Natale', 'Crăciun', 'Weihnachten', 'colinde'])
    assert.ok(isChristmasTag(t), t);
  for (const t of ['Rock', 'Holiday House', 'Christian']) assert.ok(!isChristmasTag(t), t);
});
