// TV-mode spatial navigation geometry (web/src/tv/nav.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createKeyGate, isStaleKey, pickInDirection, STALE_KEY_MS, type Rect } from '../src/tv/nav.ts';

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
  const view = { left: 0, right: 1920, top: 0, bottom: 1080 };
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

test('up/down reach more than a screen ahead only when nothing nearer is reachable', () => {
  const view = { left: 0, right: 1920, top: 0, bottom: 1080 };
  // The A–Z bar's last letter at the right edge, a list of rows to its left that doesn't reach under it.
  const z = R(1740, 960, 36, 40);
  const rows = Array.from({ length: 40 }, (_, k) => R(228, 1010 + k * 64, 1500, 56));
  assert.equal(pickInDirection(z, 'down', rows), 20, 'without view: the first row inside the widening cone, 1,340 px down');
  assert.equal(pickInDirection(z, 'down', rows, { view }), 0, 'with view: the row next to it');
  // A column across a gap of more than a screen: still reached (through the fallback, the same element).
  const hero = R(300, 100, 200, 60);
  const below = [R(260, 2400, 220, 300), R(500, 2400, 220, 300)];
  assert.equal(pickInDirection(hero, 'down', below, { view }), 0);
  assert.equal(pickInDirection(hero, 'down', below), 0);
  // Outside the fallback's region, a far cone candidate still counts when nothing else does.
  assert.equal(pickInDirection(hero, 'down', below, { view, sameRegion: [false, false] }), 0);
  // A near diagonal beats a far one in the column, even though the far one scores lower.
  const diag = R(700, 700, 200, 200); // centre dy 670, dx 400: score 1670
  const column = R(300, 1400, 200, 100); // centre dy 1320, overlapping: score 1320
  assert.equal(pickInDirection(hero, 'down', [diag, column]), 1);
  assert.equal(pickInDirection(hero, 'down', [diag, column], { view }), 0);
});

test('the fallback takes the nearest line from the closest edge, then the nearest horizontally', () => {
  const from = R(1700, 100, 100, 40);
  // Edges 60, 53 and 46 px below, sideways 1000, 800 and 600 px: 53 and 46 are one line (within 8 px), 60 is not.
  const a = R(650, 200, 100, 40);
  const b = R(850, 193, 100, 40);
  const c = R(1050, 186, 100, 40);
  assert.equal(pickInDirection(from, 'down', [a, b, c]), 2);
  assert.equal(pickInDirection(from, 'down', [c, b, a]), 0);
});

/* ------------------ band search (TV mode on long pages): same pick as a full search ------------------ */

import { pickScored, settled, sideRoom, type Dir, type View } from '../src/tv/nav.ts';

/**
 * pickInDirection written plainly, without lazy filtering or band search: the reference the faster paths must match.
 * Without `view` it is the original rule, except that the fallback's "nearest line" is measured from the closest
 * edge rather than chained along the candidates in order.
 */
function reference(from: Rect, dir: Dir, rects: Rect[], sameRegion?: boolean[], view?: View): number {
  const cx = from.left + from.width / 2;
  const cy = from.top + from.height / 2;
  const horiz = dir === 'left' || dir === 'right';
  const cone: { i: number; s: number; primary: number }[] = [];
  const ahead: { i: number; edge: number; cross: number }[] = [];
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
    if (!sameRegion || sameRegion[i]) ahead.push({ i, edge: dir === 'down' ? r.top - from.bottom : from.top - r.bottom, cross: Math.abs(dx) });
    if (overlap <= 0 && cross > primary * 0.6) return;
    // Left/Right with `view`: off the row, only for a candidate centred on screen.
    if (view && horiz && overlap <= 0 && (r.left + r.width / 2 < view.left || r.left + r.width / 2 > view.right)) return;
    cone.push({ i, s: primary + (overlap > 0 ? 0 : cross * 2.5), primary });
  });
  // Lowest score, the first on a tie.
  const lowest = (list: typeof cone) => list.reduce((b, c) => (c.s < b.s ? c : b), { i: -1, s: Infinity, primary: 0 }).i;
  if (horiz) return lowest(cone);
  // Up/Down with `view`: what is within a screen height first, then the fallback, then the rest of the cone.
  const screen = view ? view.bottom - view.top : Infinity;
  const near = lowest(cone.filter((c) => c.primary <= screen));
  if (near >= 0) return near;
  if (ahead.length) {
    const closest = Math.min(...ahead.map((c) => c.edge));
    const line = ahead.filter((c) => c.edge <= closest + 8);
    return line.reduce((b, c) => (c.cross < b.cross || (c.cross === b.cross && c.i < b.i) ? c : b)).i;
  }
  return lowest(cone.filter((c) => c.primary > screen));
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

/** No view (the rules off) or a screen of a typical size, sometimes scrolled sideways. */
function randomView(rand: () => number): View | undefined {
  if (rand() < 0.3) return undefined;
  const left = rand() < 0.7 ? 0 : Math.floor(rand() * 800);
  const [w, h] = [[1280, 720], [1920, 1080], [2560, 1440], [1920, 500]][Math.floor(rand() * 4)];
  return { left, right: left + w, top: 0, bottom: h };
}

test('lazy accept picks what filtering first would (and only asks about would-be picks)', () => {
  let far = 0;
  let fallbacks = 0;
  const rand = rng(1);
  for (let t = 0; t < 4000; t++) {
    const rects = layout(rand);
    const from = rects[Math.floor(rand() * rects.length)];
    const dir = DIRS[t % 4];
    const keep = rects.map(() => rand() < 0.75);
    // Sometimes almost nothing is in the region, so the fallback is empty and the far cone decides.
    const inRegion = rand() < 0.25 ? 0.03 : 0.6;
    const region = rects.map(() => rand() < inRegion);
    const kept = rects.map((_, i) => i).filter((i) => keep[i] && rects[i] !== from);
    const view = randomView(rand);
    const expect = reference(from, dir, kept.map((i) => rects[i]), kept.map((i) => region[i]), view);
    const others = rects.map((_, i) => i).filter((i) => rects[i] !== from);
    let asked = 0;
    const p = pickScored(from, dir, others.map((i) => rects[i]), {
      sameRegion: (j) => region[others[j]], accept: (j) => (asked++, keep[others[j]]), view,
    });
    const got = p.i;
    if (p.far) far++;
    if (p.fallback) fallbacks++;
    assert.equal(got >= 0 ? others[got] : -1, expect >= 0 ? kept[expect] : -1, `case ${t}`);
    assert.ok(asked <= others.length);
  }
  assert.ok(far > 10 && fallbacks > 200, `${far} picks from more than a screen ahead, ${fallbacks} fallbacks`);
});

test('a band pick that settled() accepts is the full-page pick', () => {
  const rand = rng(2);
  let settledCount = 0;
  let deadEnds = 0;
  let fallbacks = 0;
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
    if (p.fallback && (dir === 'up' ? above : below) !== (dir === 'up' ? -Infinity : Infinity)) fallbacks++;
    assert.equal(p.i >= 0 ? kept[p.i] : -1, expect >= 0 ? others[expect] : -1, `case ${t} (${dir})`);
  }
  assert.ok(settledCount > 1500, `settled ${settledCount} times`);
  assert.ok(deadEnds > 50, `settled ${deadEnds} Left/Right dead ends`);
  assert.ok(fallbacks > 50, `settled ${fallbacks} Up/Down fallbacks with something left out ahead`);
  console.log(`settled: ${settledCount} picks, ${deadEnds} Left/Right dead ends, ${fallbacks} fallbacks`);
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

test('settled() proves Up/Down fallbacks and near picks once the band reaches a screen ahead', () => {
  const view = { left: 0, right: 1920, top: 0, bottom: 1080 };
  const z = R(1740, 960, 36, 40); // centre y 980
  const rows = Array.from({ length: 3 }, (_, k) => R(228, 1010 + k * 64, 1500, 56));
  const fb = pickScored(z, 'down', rows, { view });
  assert.ok(fb.fallback && fb.i === 0 && fb.edge === 10);
  assert.equal(settled(z, 'down', fb, 500, 1900, view), false, 'a left-out row 920 px below could be in the cone');
  assert.equal(settled(z, 'down', fb, 500, 2100, view), true, 'everything left out is more than a screen below');
  assert.equal(settled(z, 'down', fb, 500, 2100), false, 'without view: a left-out row could be in the cone');
  assert.equal(settled(z, 'down', pickScored(z, 'down', [], { view }), 500, 2100, view), false, 'dead end with rows left out below');
  // A near cone pick whose score is beyond the band still stands once the band reaches past a screen.
  const from = R(300, 100, 200, 60);
  const p = pickScored(from, 'down', [R(700, 700, 200, 200)], { view });
  assert.ok(p.i === 0 && !p.fallback && p.score > 1600);
  assert.equal(settled(from, 'down', p, -Infinity, 1100, view), false);
  assert.equal(settled(from, 'down', p, -Infinity, 1300, view), true);
});

test('settled() proves a Left/Right dead end once the band reaches past sideRoom()', () => {
  const view = { left: 0, right: 1920, top: 0, bottom: 1080 };
  const from = R(1500, 500, 200, 200); // centre x 1600: 320 px to the right edge, so off-row targets lie within 192 px
  const dead = pickScored(from, 'right', [], { view });
  assert.equal(sideRoom(from, 'right', view), 192);
  assert.equal(settled(from, 'right', dead, 420, 900, view), false, 'a card 180 px above the centre line could be on screen');
  assert.equal(settled(from, 'right', dead, 420, 900), false, 'without view: never');
  assert.equal(settled(from, 'right', dead, 300, 900, view), true, 'the band reaches 200 px past the centre line both ways');
  // Left from the same card has the whole screen to its left: the band must reach much further.
  assert.equal(settled(from, 'left', pickScored(from, 'left', [], { view }), 300, 900, view), false);
});

test('presses queued while the page was busy are stale; fresh ones and unknown times are not', () => {
  // High-resolution timestamps (same clock as performance.now()).
  assert.equal(isStaleKey(10_000, 10_050, 0), false, 'handled 50 ms after the press');
  assert.equal(isStaleKey(10_000, 10_000 + STALE_KEY_MS + 1, 0), true, 'waited out a stall');
  // Old TV browsers: epoch milliseconds.
  const now = 1_765_000_000_000;
  assert.equal(isStaleKey(now - 100, 5, now), false);
  assert.equal(isStaleKey(now - 2000, 5, now), true);
  // No usable timestamp: never dropped.
  assert.equal(isStaleKey(0, 99_999, now), false);
  assert.equal(isStaleKey(Number.NaN, 99_999, now), false);
});

test('key gate: of the presses queued during a stall, only the first moves; an on-time press ends the burst', () => {
  const gate = createKeyGate();
  const late = (ts: number) => gate(ts, ts + 900, 0);
  const onTime = (ts: number) => gate(ts, ts + 20, 0);
  assert.equal(onTime(1000), true);
  assert.deepEqual([late(2000), late(2150), late(2300)], [true, false, false], 'three presses during a freeze: one move');
  assert.equal(onTime(4000), true, 'the page is responsive again');
  assert.equal(late(5000), true, 'a new stall lets its first press through again');
});
