// Phone Now Playing artwork sizing (src/player/npLayout.ts): controls must always fit under the artwork.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { npMode, panelChipActive, phoneArtSize, shortLayout, wideArtSize, wideColumnWidth, NP_MIN_ART, QUEUE_MIN_PANEL } from '../src/player/npLayout.ts';

test('layout mode follows the measured container (window sizes in pt / dp; foldables estimated)', () => {
  // Phones portrait: stacked.
  assert.equal(npMode(375, 667), 'stacked'); // iPhone SE
  assert.equal(npMode(360, 640), 'stacked'); // small Android
  assert.equal(npMode(466, 678), 'stacked'); // iPhone Duo outer
  assert.equal(npMode(475, 751), 'stacked'); // Galaxy Z Fold8 cover
  assert.equal(npMode(411, 960), 'stacked'); // Fold8 Ultra cover (21:9)
  assert.equal(npMode(445, 626), 'stacked'); // iPhone Duo inner, 50/50 Split View
  // Short landscape windows: artwork left, controls right (the stacked layout hid the art and squeezed the queue).
  assert.equal(npMode(678, 466), 'short'); // iPhone Duo outer, landscape
  assert.equal(npMode(667, 375), 'short'); // iPhone SE landscape
  assert.equal(npMode(852, 393), 'short'); // iPhone 16 landscape
  assert.equal(npMode(960, 411), 'short'); // Flip8 main, landscape
  // Tablets and unfolded foldables: two columns.
  assert.equal(npMode(890, 626), 'wide'); // iPhone Duo inner
  assert.equal(npMode(626, 890), 'wide'); // iPhone Duo inner, portrait
  assert.equal(npMode(933, 704), 'wide'); // Fold8 main
  assert.equal(npMode(859, 954), 'wide'); // Fold8 Ultra main
  assert.equal(npMode(1194, 834), 'wide'); // iPad landscape
  // Flip cover (≈361×399): short but not wider than tall, so stacked.
  assert.equal(npMode(361, 399), 'stacked');
});

test('short layout: the artwork fills the row height and leaves most of the width to the controls', () => {
  // iPhone Duo outer, landscape: 678 wide minus gutters, about 466 - header 50 - paddings ≈ 380 high.
  const duo = shortLayout(678 - 56, 380, 32);
  assert.ok(duo.colW >= 160 && duo.colW <= 420);
  assert.ok(duo.art > 0 && duo.art <= duo.colW && duo.art <= 380);
  assert.ok(678 - 56 - duo.colW - 32 >= 300, 'controls keep at least 300 pt');
  // iPhone SE landscape: 375 high, about 290 left under the header.
  const se = shortLayout(667 - 32, 290, 32);
  assert.ok(se.art >= NP_MIN_ART && se.art <= 290);
  // Before measuring (rowH 0) or no room at all: no artwork.
  assert.equal(shortLayout(600, 0, 32).art, 0);
  assert.equal(shortLayout(600, 80, 32).art, 0);
});

test('stacked: side safe areas shrink the artwork when the width limits it', () => {
  // Tall narrow window (Fold8 Ultra cover, 411×960) with a 40 pt side inset (landscape cutout / side rail).
  const o = { width: 411, height: 960, areaH: 0, controlsH: 0, gap: 24, panel: 'queue' };
  const plain = phoneArtSize(o);
  const inset = phoneArtSize({ ...o, padX: 64 + 40 });
  assert.equal(plain - inset, 40);
  assert.ok(inset + 64 + 40 <= 411);
});

const base = { width: 390, height: 844, gap: 24, panel: 'queue' };

test('before measuring, keeps the old preferred size', () => {
  assert.equal(phoneArtSize({ ...base, areaH: 0, controlsH: 0 }), Math.floor(Math.min(390 - 64, 844 * 0.42, 420)));
});

test('a roomy phone keeps the preferred size', () => {
  assert.equal(phoneArtSize({ ...base, areaH: 860, controlsH: 330 }), 326);
});

test('the queue keeps about two rows under taller controls (Up Next looked empty during DJ play)', () => {
  // Your DJ strip and the mix chips make the controls taller: the artwork shrinks, the queue keeps its strip.
  const s = phoneArtSize({ ...base, areaH: 760, controlsH: 420 });
  assert.equal(s, 760 - 420 - 48 - QUEUE_MIN_PANEL);
  assert.ok(QUEUE_MIN_PANEL >= 120);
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

test('panel chips light only while their panel is on screen (short layout: when open)', () => {
  // Lyrics picked in portrait, then rotated into the short layout with the panel closed: no chip lit.
  assert.equal(panelChipActive('lyrics', 'lyrics', 'short', false), false);
  assert.equal(panelChipActive('lyrics', 'lyrics', 'short', true), true);
  assert.equal(panelChipActive('queue', 'queue', 'short', false), false);
  assert.equal(panelChipActive('queue', 'lyrics', 'short', true), false);
  // Stacked / wide: the chosen panel is always shown.
  assert.equal(panelChipActive('lyrics', 'lyrics', 'stacked', false), true);
  assert.equal(panelChipActive('queue', 'queue', 'wide', false), true);
});
