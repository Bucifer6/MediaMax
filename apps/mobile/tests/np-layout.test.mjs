// Phone Now Playing artwork sizing (src/player/npLayout.ts): controls must always fit under the artwork.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { phoneArtSize, NP_MIN_ART } from '../src/player/npLayout.ts';

const base = { width: 390, height: 844, gap: 24, panel: 'queue' };

test('before measuring, keeps the old preferred size', () => {
  assert.equal(phoneArtSize({ ...base, areaH: 0, controlsH: 0 }), Math.floor(Math.min(390 - 64, 844 * 0.42, 420)));
});

test('a roomy phone keeps the preferred size', () => {
  assert.equal(phoneArtSize({ ...base, areaH: 760, controlsH: 330 }), 326);
});

test('a small screen shrinks the artwork so the controls fit', () => {
  const s = phoneArtSize({ ...base, width: 375, height: 667, areaH: 580, controlsH: 420 });
  assert.ok(s + 420 + 48 <= 580, `art ${s} + controls must fit`);
  assert.ok(s >= NP_MIN_ART);
});

test('no room at all hides the artwork', () => {
  assert.equal(phoneArtSize({ ...base, areaH: 500, controlsH: 450 }), 0);
});

test('non-queue panels keep a strip for the panel', () => {
  const s = phoneArtSize({ ...base, panel: 'lyrics', areaH: 760, controlsH: 330 });
  assert.ok(s <= 760 - 330 - 48 - 160);
});
