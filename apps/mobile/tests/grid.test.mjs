// Card grid columns (src/theme/grid.ts) at real window widths, with the theme's card metrics for each width
// (ThemeProvider: posters 118 pt, or 148 when the window is wide; gutters 16 / 28; 12 pt between cards).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardGrid, gridCardWidth, gridColumns } from '../src/theme/grid.ts';
import { windowClasses } from '../src/theme/sizeClass.ts';

const GAP = 12;
function metrics(width) {
  const { wide } = windowClasses(width, 800);
  const poster = Math.round(118 * (wide ? 1.25 : 1));
  return { avail: width - (wide ? 28 : 16) * 2, poster, square: Math.round(poster * 1.15), landscape: Math.round(poster * 1.9) };
}

const posters = [
  // name, window width, columns, card width
  ['iPhone SE (1st gen)', 320, 2, 138],
  ['iPhone SE / mini', 375, 3, 106],
  ['iPhone 16', 393, 3, 112],
  ['iPhone Duo outer', 466, 3, 136],
  ['iPhone Duo inner', 669, 4, 144],
  ['iPad mini portrait', 744, 4, 163],
  ['iPhone Duo inner landscape', 951, 6, 139],
  ['iPad landscape', 1024, 6, 151],
  ['iPad Pro 12.9" landscape', 1366, 8, 153],
];

for (const [name, width, cols, card] of posters) {
  test(`posters: ${name} (${width} pt) → ${cols} columns of ${card} pt`, () => {
    const m = metrics(width);
    assert.deepEqual(cardGrid(m.avail, m.poster, GAP), { cols, cardWidth: card });
  });
}

test('the Duo keeps posters about the same size folded and unfolded, upright or on its side', () => {
  const sizes = [466, 669, 951].map((w) => {
    const m = metrics(w);
    return cardGrid(m.avail, m.poster, GAP).cardWidth;
  });
  assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 10, String(sizes));
});

test('cards stay near the theme size: within a fifth of it from three columns up', () => {
  for (let width = 360; width <= 1400; width++) {
    const m = metrics(width);
    for (const card of [m.poster, m.square, m.landscape]) {
      const { cols, cardWidth } = cardGrid(m.avail, card, GAP);
      if (cols >= 3) assert.ok(Math.abs(cardWidth - card) <= card / 5, `${width} pt, ${card} pt cards: ${cols} × ${cardWidth}`);
    }
  }
});

test('squares and landscape cards', () => {
  let m = metrics(393);
  assert.equal(gridColumns(m.avail, m.square, GAP), 3);
  assert.equal(gridColumns(m.avail, m.landscape, GAP), 2);
  m = metrics(1366);
  assert.equal(gridColumns(m.avail, m.square, GAP), 7);
  assert.equal(gridColumns(m.avail, m.landscape, GAP), 5);
});

test('never fewer than two columns', () => {
  assert.equal(gridColumns(200, 224, GAP), 2);
  assert.equal(gridColumns(0, 118, GAP), 2);
});

test('minCard caps the count so no card gets narrower', () => {
  const m = metrics(393);
  assert.equal(gridColumns(m.avail, m.square, GAP), 3);
  const capped = cardGrid(m.avail, m.square, GAP, { minCard: Math.round(m.square * 0.9) });
  assert.deepEqual(capped, { cols: 2, cardWidth: 174 });
});

test('TV keeps its rule: as many as fit at the full card width', () => {
  // A 1920 px TV: 1.5 × scale, so 270 px posters, 33 px between, ~ 96 px side margins.
  const avail = 1920 - 96 * 2;
  assert.equal(gridColumns(avail, 270, 33, { tv: true }), Math.max(2, Math.floor((avail + 33) / (270 + 33))));
  assert.equal(gridColumns(avail, 270, 33, { tv: true }), 5);
  assert.equal(gridColumns(300, 270, 33, { tv: true }), 2);
});

test('gridCardWidth fills the row exactly (rounded down)', () => {
  assert.equal(gridCardWidth(361, 3, GAP), 112);
  for (const [avail, cols] of [[613, 4], [895, 6], [1310, 8]]) {
    const w = gridCardWidth(avail, cols, GAP);
    assert.ok(w * cols + GAP * (cols - 1) <= avail && (w + 1) * cols + GAP * (cols - 1) > avail);
  }
});
