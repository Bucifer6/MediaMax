import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pinValid, toggleLibrary, withKids } from '../src/utils/profiles.ts';

test('kids profile turns on its safeguards', () => {
  const d = { isKids: false, kidsTheme: false, hideUnrated: false, maxContentRating: null, requestPermissions: null };
  const k = withKids(d, true);
  assert.equal(k.isKids, true);
  assert.equal(k.kidsTheme, true);
  assert.equal(k.hideUnrated, true);
  assert.equal(k.maxContentRating, 'PG');
  assert.equal(k.requestPermissions.movie, 'none');
  assert.equal(k.requestPermissions.reportIssues, false);
  assert.equal(withKids({ ...d, maxContentRating: 'G' }, true).maxContentRating, 'G');
  const off = withKids(k, false);
  assert.equal(off.isKids, false);
  assert.equal(off.kidsTheme, false);
  assert.equal(off.maxContentRating, 'PG');
  assert.equal(withKids({ ...d, hideExplicit: false }, true).hideExplicit, true, 'kids profiles skip explicit music');
  assert.equal(withKids({ ...d, hideExplicit: false }, false).hideExplicit, false);
});

test('library access collapses to null when every library is on', () => {
  assert.deepEqual(toggleLibrary(null, ['a', 'b'], 'a'), ['b']);
  assert.equal(toggleLibrary(['b'], ['a', 'b'], 'a'), null);
  assert.deepEqual(toggleLibrary(['a', 'b'], ['a', 'b', 'c'], 'b'), ['a']);
});

test('PIN is 4 to 8 digits', () => {
  assert.equal(pinValid('1234'), true);
  assert.equal(pinValid('123'), false);
  assert.equal(pinValid('12345678'), true);
  assert.equal(pinValid('12a4'), false);
});
