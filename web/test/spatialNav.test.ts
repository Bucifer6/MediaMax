// TV-mode spatial navigation geometry (web/src/tv/nav.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickInDirection, type Rect } from '../src/tv/nav.ts';

const R = (left: number, top: number, width: number, height: number): Rect => ({ left, top, width, height, right: left + width, bottom: top + height });

test('same column wins over a nearer diagonal', () => {
  const from = R(100, 100, 100, 40);
  assert.equal(pickInDirection(from, 'down', [R(260, 160, 100, 40), R(100, 300, 100, 40)]), 1);
});

test('row navigation: right goes to the next card, left to the previous', () => {
  const row = [R(0, 0, 100, 150), R(120, 0, 100, 150), R(240, 0, 100, 150)];
  assert.equal(pickInDirection(row[1], 'right', row), 2);
  assert.equal(pickInDirection(row[1], 'left', row), 0);
});

test('within the cone the closer candidate wins', () => {
  const from = R(500, 100, 100, 40);
  assert.equal(pickInDirection(from, 'down', [R(605, 300, 100, 40), R(650, 600, 100, 40)]), 0);
});

test('down from a button at the right edge reaches a short row on the left (cone empty → fallback)', () => {
  // Your DJ "Play" at the right of its card; the Made for you row's three cards far to the left below.
  const play = R(1600, 300, 140, 48);
  const row = [R(290, 500, 220, 220), R(530, 500, 220, 220), R(770, 500, 220, 220)];
  const further = R(290, 900, 220, 220);
  assert.equal(pickInDirection(play, 'down', [...row, further]), 2, 'the nearest card of the nearest row');
});

test('fallback prefers the nearest row, then the nearest card in it', () => {
  const from = R(1700, 100, 120, 44);
  const near = [R(100, 300, 200, 200), R(320, 302, 200, 200)];
  const far = [R(900, 700, 200, 200)];
  assert.equal(pickInDirection(from, 'down', [...far, ...near]), 2);
});

test('up uses the fallback too; nothing in the half-plane stays put', () => {
  const from = R(1600, 800, 140, 48);
  assert.equal(pickInDirection(from, 'up', [R(100, 100, 200, 40)]), 0);
  assert.equal(pickInDirection(from, 'down', [R(100, 100, 200, 40)]), -1);
});

test('left/right keep the dead end when the cone is empty', () => {
  const lastCard = R(1500, 600, 200, 200);
  const topBarButton = R(1800, 10, 40, 40);
  assert.equal(pickInDirection(lastCard, 'right', [topBarButton]), -1);
});

test('fallback stays in the page region (Down from a header button → page cards, never the sidebar)', () => {
  const newPlaylist = R(1640, 160, 150, 44);
  const sidebar = [R(20, 270, 200, 40), R(20, 310, 200, 40)];
  const cards = [R(290, 420, 220, 220), R(530, 420, 220, 220)];
  const rects = [...sidebar, ...cards];
  assert.equal(pickInDirection(newPlaylist, 'down', rects), 0, 'without regions: the nearest row');
  assert.equal(pickInDirection(newPlaylist, 'down', rects, { sameRegion: [false, false, true, true] }), 3, 'with regions: the nearest card in <main>');
  assert.equal(pickInDirection(newPlaylist, 'down', sidebar, { sameRegion: [false, false] }), -1, 'nothing below in the region: stay put');
});

test('left/right leave the row only for something on screen', () => {
  const view = { left: 0, right: 1920 };
  // A short row ending at x=1100, and below it a row scrolled so that its next card is past the right edge.
  const last = R(900, 200, 200, 300);
  const hidden = R(1960, 560, 200, 300);
  assert.equal(pickInDirection(last, 'right', [hidden]), 0, 'without view: the hidden card in the next row');
  assert.equal(pickInDirection(last, 'right', [hidden], { view }), -1, 'with view: stay put');
  // The same card on screen is still a diagonal target, and a hidden card in the row itself still is one.
  assert.equal(pickInDirection(last, 'right', [R(1500, 520, 200, 300)], { view }), 0, 'on-screen diagonal');
  assert.equal(pickInDirection(R(1700, 200, 200, 300), 'right', [R(1920, 200, 200, 300)], { view }), 0, 'next card of the same row, off screen');
  assert.equal(pickInDirection(R(20, 200, 200, 300), 'left', [R(-300, 560, 200, 300)], { view }), -1, 'left: off screen in another row');
  assert.equal(pickInDirection(R(20, 200, 200, 300), 'left', [R(-300, 220, 200, 300)], { view }), 0, 'left: off screen in the same row');
});

/* ------------------ band search (TV mode on long pages): same pick as a full search ------------------ */

import { pickScored, settled, sideRoom, type Dir, type Span } from '../src/tv/nav.ts';

/** pickInDirection as it was before lazy filtering and band search: the reference the faster paths must match. */
function reference(from: Rect, dir: Dir, rects: Rect[], sameRegion?: boolean[], view?: Span): number {
  const cx = from.left + from.width / 2;
  const cy = from.top + from.height / 2;
  const horiz = dir === 'left' || dir === 'right';
  let pick = -1;
  let score = Infinity;
  const fb = { i: -1, edge: Infinity, cross: Infinity };
  rects.forEach((r, i) => {
    if (dir === 'right' && r.left < from.right - 4) return;
    if (dir === 'left' && r.right > from.left + 4) return;
    if (dir === 'down' && r.top < from.bottom - 4) return;
    if (dir === 'up' && r.bottom > from.top + 4) return;
    const dx = r.left + r.width / 2 - cx;
    const dy = r.top + r.height / 2 - cy;
    const primary = horiz ? Math.abs(dx) : Math.abs(dy);
    const overlap = horiz
      ? Math.max(0, Math.min(from.bottom, r.bottom) - Math.max(from.top, r.top))
      : Math.max(0, Math.min(from.right, r.right) - Math.max(from.left, r.left));
    const cross = horiz ? Math.abs(dy) : Math.abs(dx);
    const edge = dir === 'down' ? r.top - from.bottom : dir === 'up' ? from.top - r.bottom : dir === 'right' ? r.left - from.right : from.left - r.right;
    if (!sameRegion || sameRegion[i]) {
      if (edge < fb.edge - 8) Object.assign(fb, { i, edge, cross });
      else if (Math.abs(edge - fb.edge) <= 8 && cross < fb.cross) Object.assign(fb, { i, edge: Math.min(edge, fb.edge), cross });
    }
    if (overlap <= 0 && cross > primary * 0.6) return;
    // The Left/Right rule added with `view`: off the row, only for a candidate centred on screen.
    if (view && horiz && overlap <= 0 && (r.left + r.width / 2 < view.left || r.left + r.width / 2 > view.right)) return;
    const s = primary + (overlap > 0 ? 0 : cross * 2.5);
    if (s < score) {
      score = s;
      pick = i;
    }
  });
  return pick >= 0 || horiz ? pick : fb.i;
}

/** Small deterministic PRNG so failures reproduce. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0) / 2 ** 32);
}
const DIRS: Dir[] = ['up', 'down', 'left', 'right'];

/** A page-like layout: a sidebar, rows of cards (some running off to the right), a few loose buttons; coarse
 *  coordinates so ties and same-line cases are common. */
function layout(rand: () => number): Rect[] {
  const rects: Rect[] = [];
  for (let i = 0; i < 6; i++) if (rand() < 0.7) rects.push(R(10, 100 + i * 50, 180, 40));
  let y = 80;
  const rows = 4 + Math.floor(rand() * 30);
  for (let row = 0; row < rows; row++) {
    const h = [40, 200, 300][Math.floor(rand() * 3)];
    const w = [120, 200, 260][Math.floor(rand() * 3)];
    const n = 1 + Math.floor(rand() * 12);
    const x0 = 220 + Math.floor(rand() * 4) * 100;
    for (let c = 0; c < n; c++) if (rand() < 0.9) rects.push(R(x0 + c * (w + 20), y + (rand() < 0.1 ? 10 : 0), w, h));
    y += h + [8, 30, 120, 600][Math.floor(rand() * 4)];
  }
  return rects;
}

/** No view (the rule off) or a screen of a typical width, sometimes scrolled sideways. */
function randomView(rand: () => number): Span | undefined {
  if (rand() < 0.3) return undefined;
  const left = rand() < 0.7 ? 0 : Math.floor(rand() * 800);
  return { left, right: left + [1280, 1920, 2560][Math.floor(rand() * 3)] };
}

test('lazy accept picks what filtering first would (and only asks about would-be picks)', () => {
  const rand = rng(1);
  for (let t = 0; t < 3000; t++) {
    const rects = layout(rand);
    const from = rects[Math.floor(rand() * rects.length)];
    const dir = DIRS[t % 4];
    const keep = rects.map(() => rand() < 0.75);
    const region = rects.map(() => rand() < 0.6);
    const kept = rects.map((_, i) => i).filter((i) => keep[i] && rects[i] !== from);
    const view = randomView(rand);
    const expect = reference(from, dir, kept.map((i) => rects[i]), kept.map((i) => region[i]), view);
    const others = rects.map((_, i) => i).filter((i) => rects[i] !== from);
    let asked = 0;
    const got = pickScored(from, dir, others.map((i) => rects[i]), {
      sameRegion: (j) => region[others[j]], accept: (j) => (asked++, keep[others[j]]), view,
    }).i;
    assert.equal(got >= 0 ? others[got] : -1, expect >= 0 ? kept[expect] : -1, `case ${t}`);
    assert.ok(asked <= others.length);
  }
});

test('a band pick that settled() accepts is the full-page pick', () => {
  const rand = rng(2);
  let settledCount = 0;
  let deadEnds = 0;
  for (let t = 0; t < 6000; t++) {
    const rects = layout(rand);
    const fromIdx = Math.floor(rand() * rects.length);
    const from = rects[fromIdx];
    const dir = DIRS[t % 4];
    const region = rects.map(() => rand() < 0.7);
    const useRegion = rand() < 0.5;
    const others = rects.map((_, i) => i).filter((i) => i !== fromIdx);
    const view = randomView(rand);
    const expect = reference(from, dir, others.map((i) => rects[i]), useRegion ? others.map((i) => region[i]) : undefined, view);
    // Leave out everything wholly above `above` or below `below`, as near() does with list items.
    const reach = [100, 300, 700, 1500][Math.floor(rand() * 4)];
    const above = rand() < 0.15 ? -Infinity : from.top - 5 - Math.floor(rand() * (dir === 'down' ? 40 : reach));
    const below = rand() < 0.15 ? Infinity : from.bottom + 5 + Math.floor(rand() * (dir === 'up' ? 40 : reach));
    const kept = others.filter((i) => !(rects[i].bottom <= above || rects[i].top >= below));
    const p = pickScored(from, dir, kept.map((i) => rects[i]), { sameRegion: useRegion ? kept.map((i) => region[i]) : undefined, view });
    if (!settled(from, dir, p, above, below, view)) continue;
    settledCount++;
    if ((dir === 'left' || dir === 'right') && p.i < 0) deadEnds++;
    assert.equal(p.i >= 0 ? kept[p.i] : -1, expect >= 0 ? others[expect] : -1, `case ${t} (${dir})`);
  }
  assert.ok(settledCount > 1500, `settled ${settledCount} times`);
  assert.ok(deadEnds > 50, `settled ${deadEnds} Left/Right dead ends`);
});

test('settled() refuses when left-out candidates could overlap the focused row', () => {
  const from = R(500, 500, 200, 200);
  const p = pickScored(from, 'right', [R(720, 500, 200, 200)]);
  assert.equal(settled(from, 'right', p, -Infinity, Infinity), true, 'nothing left out');
  assert.equal(settled(from, 'right', p, 400, 1500), true, 'left-out candidates far off the row');
  assert.equal(settled(from, 'right', p, 520, 1500), false, 'a left-out candidate may reach into the row');
  assert.equal(settled(from, 'down', pickScored(from, 'down', []), -Infinity, 1500), false, 'dead end, but something below was left out');
  assert.equal(settled(from, 'down', pickScored(from, 'down', []), 300, Infinity), true, 'dead end, nothing left out below');
});

test('settled() proves a Left/Right dead end once the band reaches past sideRoom()', () => {
  const view = { left: 0, right: 1920 };
  const from = R(1500, 500, 200, 200); // centre x 1600: 320 px to the right edge, so off-row targets lie within 192 px
  const dead = pickScored(from, 'right', [], { view });
  assert.equal(sideRoom(from, 'right', view), 192);
  assert.equal(settled(from, 'right', dead, 420, 900, view), false, 'a card 180 px above the centre line could be on screen');
  assert.equal(settled(from, 'right', dead, 420, 900), false, 'without view: never');
  assert.equal(settled(from, 'right', dead, 300, 900, view), true, 'the band reaches 200 px past the centre line both ways');
  // Left from the same card has the whole screen to its left: the band must reach much further.
  assert.equal(settled(from, 'left', pickScored(from, 'left', [], { view }), 300, 900, view), false);
});
