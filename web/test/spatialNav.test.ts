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
  assert.equal(pickInDirection(newPlaylist, 'down', rects, [false, false, true, true]), 3, 'with regions: the nearest card in <main>');
  assert.equal(pickInDirection(newPlaylist, 'down', sidebar, [false, false]), -1, 'nothing below in the region: stay put');
});
