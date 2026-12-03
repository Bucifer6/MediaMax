// Made for you rows on Home, the music library and the Library tab (src/utils/madeForYou.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lockedLines, madeForYouVisible } from '../src/utils/madeForYou.ts';

test('lockedLines: one explainer line per locked mix, in the spec order, unknown kinds ignored', () => {
  assert.deepEqual(lockedLines(['onRepeat', 'dailyMix']), ['music.made.locked.dailyMix', 'music.made.locked.onRepeat']);
  assert.deepEqual(lockedLines(['discoverWeekly', 'discoverWeekly']), ['music.made.locked.discoverWeekly']);
  assert.deepEqual(lockedLines(['weekly']), []);
  assert.deepEqual(lockedLines(undefined), []);
});

test('madeForYouVisible: playlists, the New releases card or the explainer make it worth showing', () => {
  assert.equal(madeForYouVisible({ items: [], newReleases: null, locked: [] }), false);
  assert.equal(madeForYouVisible({ items: [] }), false);
  assert.equal(madeForYouVisible({ items: [{ id: 'p' }] }), true);
  assert.equal(madeForYouVisible({ items: [], locked: ['onRepeat'] }), true);
  assert.equal(madeForYouVisible({ items: [], newReleases: { count: 2, updatedAt: '2026-12-04T04:00:00Z' } }), true);
});
