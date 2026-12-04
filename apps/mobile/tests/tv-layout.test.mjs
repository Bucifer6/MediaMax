// Fixed-height TV layouts vs the 10-foot type scale (src/utils/tvLayout.ts, src/theme/tokens.ts), at the logical
// canvases: Android TV / Fire TV 960×540 dp and tvOS 1920×1080 pt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineHeightOf, tvType } from '../src/theme/tokens.ts';
import { GUIDE_CELL_PAD, tvGuidePreviewHeight, tvGuideRowHeight, tvSpotlightOverviewLines } from '../src/utils/tvLayout.ts';

const scaler = (width) => (n) => Math.round(n * (width / 1280));
const CANVASES = [
  { name: 'Android TV 960×540', width: 960, height: 540, os: 'android' },
  { name: 'tvOS 1920×1080', width: 1920, height: 1080, os: 'ios' },
];

for (const c of CANVASES) {
  const s = scaler(c.width);
  const type = tvType(s, c.os);
  const lh = (v) => lineHeightOf(type[v], v);

  test(`${c.name}: guide rows fit a channel number over a two-line name, and a programme's title over its times`, () => {
    const row = tvGuideRowHeight(type, s);
    const cell = row - GUIDE_CELL_PAD;
    assert.ok(lh('caption') + 2 * lh('small') <= cell, `channel ${lh('caption') + 2 * lh('small')} > ${cell}`);
    assert.ok(lh('small') + lh('caption') <= cell);
    assert.ok(row >= s(78), 'never below the design value');
  });

  test(`${c.name}: the guide preview holds caption, title and two lines of description`, () => {
    const pad = s(8);
    const h = tvGuidePreviewHeight(type, s, pad);
    assert.ok(lh('caption') + lh('heading') + 2 * lh('body') + pad <= h);
    // It stays a modest strip above the grid.
    assert.ok(h <= c.height * 0.25, `${h}`);
  });

  test(`${c.name}: the home spotlight's overview never spills above it`, () => {
    const gap = s(8);
    const pad = s(24);
    for (const frac of [0.42, 0.3]) {
      const height = Math.round(c.height * frac);
      const lines = tvSpotlightOverviewLines(type, s, height, gap, pad);
      assert.ok(lines >= 1 && lines <= 3);
      const used = s(120) + lh('small') + s(5) + s(4) + 3 * gap + pad + lines * lh('body');
      assert.ok(used <= height || lines === 1, `${frac}: ${used} > ${height}`);
    }
    assert.equal(tvSpotlightOverviewLines(type, s, Math.round(c.height * 0.42), gap, pad), 3, 'the usual spotlight keeps three lines');
  });
}

test('the old fixed guide row clipped the channel name on Android TV (why it is budgeted now)', () => {
  const s = scaler(960);
  const type = tvType(s, 'android');
  const oldCell = s(78) - GUIDE_CELL_PAD;
  assert.ok(lineHeightOf(type.caption, 'caption') + 2 * lineHeightOf(type.small, 'small') > oldCell);
});
