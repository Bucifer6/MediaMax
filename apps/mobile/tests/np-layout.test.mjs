// Phone Now Playing artwork sizing (src/player/npLayout.ts): controls must always fit under the artwork.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { phoneArtSize, wideArtSize, wideColumnWidth, NP_MIN_ART } from '../src/player/npLayout.ts';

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

test('the top padding of the measured area is left for too (iPhone SE: the chip row was clipped by 24 px)', () => {
  // areaH is measured on the view with paddingTop; inside it: padding, art, gap, controls, gap, panel.
  const o = { ...base, width: 375, height: 667, areaH: 560, controlsH: 330, padTop: 24 };
  const s = phoneArtSize(o);
  assert.ok(24 + s + 24 + 330 + 24 <= 560, `art ${s} + padding + gaps + controls must fit in 560`);
  assert.equal(s, 560 - 24 - 330 - 48);
  // Without the padding it would be 24 px too big.
  assert.equal(phoneArtSize({ ...o, padTop: 0 }) - s, 24);
  // Other panels still keep their 160 px strip after the padding.
  const lyr = phoneArtSize({ ...o, panel: 'lyrics', areaH: 700, height: 900 });
  assert.ok(24 + lyr + 48 + 330 + 160 <= 700);
});

test('wide layout (landscape phone, iPad): the controls fit under the artwork', () => {
  const colW = wideColumnWidth(844, 24, 48);
  assert.ok(colW >= 300 && colW <= 420);
  // iPhone 14 landscape: about 342 px of column, controls 300 px → the art (min 96) does not fit: hidden.
  assert.equal(wideArtSize({ colW, height: 390, areaH: 342, controlsH: 300, gap: 32 }), 0);
  // iPad landscape: 720 px column, controls 380 → art 308, and art + gap + controls fit.
  const ipad = wideArtSize({ colW: wideColumnWidth(1024, 24, 48), height: 768, areaH: 720, controlsH: 380, gap: 32 });
  assert.equal(ipad, 720 - 380 - 32);
  assert.ok(ipad + 32 + 380 <= 720);
  // Roomy: capped by the column width.
  assert.equal(wideArtSize({ colW: 400, height: 1366, areaH: 1300, controlsH: 380, gap: 32 }), 400);
  // Before measuring: the old preferred size.
  assert.equal(wideArtSize({ colW: 400, height: 768, areaH: 0, controlsH: 0, gap: 32 }), Math.floor(Math.min(400, 768 * 0.42)));
});
