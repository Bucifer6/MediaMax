// Turning Kids on in the profile editor uses the admin's kids defaults (run: npm test -w web).
// Regression: Admin → Users never passed them and the editor fell back to PG with both hide switches on, so a kids
// profile could see PG titles when the admin's default limit was G.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kidsLimits } from '../src/utils/profiles.ts';

const fresh = { maxContentRating: null, hideUnrated: false, hideExplicit: false };

test("a new kids profile starts from the admin's kids defaults", () => {
  assert.deepEqual(kidsLimits(fresh, { kidsDefaultRating: 'G', kidsHideUnrated: false, kidsHideExplicit: false }),
    { maxContentRating: 'G', hideUnrated: false, hideExplicit: false });
  assert.deepEqual(kidsLimits(fresh, { kidsDefaultRating: 'TV-Y', kidsHideUnrated: true }),
    { maxContentRating: 'TV-Y', hideUnrated: true, hideExplicit: true });
});

test("without the admin's settings it uses the server's own defaults", () => {
  assert.deepEqual(kidsLimits(fresh, null), { maxContentRating: 'PG', hideUnrated: true, hideExplicit: true });
  assert.deepEqual(kidsLimits(fresh, undefined), { maxContentRating: 'PG', hideUnrated: true, hideExplicit: true });
});

test('a rating limit the profile has and hide switches already on stay', () => {
  assert.deepEqual(kidsLimits({ maxContentRating: 'TV-Y7', hideUnrated: true, hideExplicit: true }, { kidsDefaultRating: 'PG', kidsHideUnrated: false, kidsHideExplicit: false }),
    { maxContentRating: 'TV-Y7', hideUnrated: true, hideExplicit: true });
});
