// TV-mode spatial navigation geometry (web/src/tv/nav.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createKeyGate, gridNeighbor, isStaleKey, pickInDirection, STALE_KEY_MS, type Rect } from '../src/tv/nav.ts';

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
  assert.equal(pickInDirection(newPlaylist, 'down', rects, [false, false, true, true]), 3, 'with regions: the nearest card in <main>');
  assert.equal(pickInDirection(newPlaylist, 'down', sidebar, [false, false]), -1, 'nothing below in the region: stay put');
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

test('grid fast path: neighbours from the grid order, null when unsure', () => {
  // 10 items, 4 per row: rows 0-3, 4-7, 8-9.
  const rects = Array.from({ length: 10 }, (_, j) => R((j % 4) * 120, Math.floor(j / 4) * 200, 100, 180));
  const at = (j: number) => rects[j] ?? null;
  const n = (i: number, dir: Parameters<typeof gridNeighbor>[3]) => gridNeighbor(i, rects.length, at, dir);
  assert.equal(n(1, 'right'), 2);
  assert.equal(n(1, 'left'), 0);
  assert.equal(n(3, 'right'), null, 'row end: the full search decides (e.g. the letter rail)');
  assert.equal(n(4, 'left'), null, 'row start');
  assert.equal(n(1, 'down'), 5);
  assert.equal(n(5, 'up'), 1);
  assert.equal(n(2, 'up'), null, 'top row: the full search decides (filters, header)');
  assert.equal(n(5, 'down'), 9, 'down into the shorter last row, same column');
  assert.equal(n(7, 'down'), 9, 'past the end of the last row: its last item');
  assert.equal(n(9, 'down'), null, 'last row: the full search decides');
  // Agrees with the full geometric search wherever it answers.
  for (let i = 0; i < rects.length; i++) for (const d of ['up', 'down', 'left', 'right'] as const) {
    const fast = n(i, d);
    if (fast == null || (d === 'down' && i === 7)) continue;
    assert.equal(fast, pickInDirection(rects[i], d, rects), `item ${i} ${d}`);
  }
  // Something not focusable in the way: unsure.
  assert.equal(gridNeighbor(1, 10, (j) => (j === 2 ? null : at(j)), 'right'), null);
  assert.equal(gridNeighbor(0, 3, at, 'down'), null, 'a single row');
});
