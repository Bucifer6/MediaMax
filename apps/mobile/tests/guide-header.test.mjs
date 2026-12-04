// TV guide header chips (src/utils/guideHeader.ts): on phones they move to their own row so the title and
// Favourites stay visible; on tablets they stay beside the title.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimateChipWidth, guideChipsFitHeader } from '../src/utils/guideHeader.ts';

const chips = (earlier, now, later, fav) => [
  { label: earlier, icon: true },
  { label: now },
  { label: later, icon: true },
  { label: fav, icon: true },
];
const en = chips('Earlier', 'Now', 'Later', 'Favorites');
const fr = chips('Plus tôt', 'Maintenant', 'Plus tard', 'Favoris');
const ro = chips('Mai devreme', 'Acum', 'Mai târziu', 'Favorite');

test('an icon chip is wider than the same label without one', () => {
  assert.ok(estimateChipWidth({ label: 'Later', icon: true }) > estimateChipWidth({ label: 'Later' }));
});

test('phones put the chips in their own row (every language)', () => {
  for (const width of [320, 375, 390, 414, 430]) {
    for (const c of [en, fr, ro]) assert.equal(guideChipsFitHeader({ width, chips: c }), false, `width ${width}`);
  }
});

test('tablets keep them beside the title', () => {
  for (const c of [en, fr, ro]) assert.equal(guideChipsFitHeader({ width: 768, chips: c }), true);
});
