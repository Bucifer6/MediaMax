// Sheet panels on wide windows stay off a foldable's crease in book pose (src/utils/sheetPanel.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HINGE_CLEAR } from '../src/player/playerLayout.ts';
import { sheetPanel } from '../src/utils/sheetPanel.ts';

// The iPhone Duo's inner display in landscape, and its outer display.
const inner = { width: 952, height: 669 };
const outer = { width: 678, height: 466 };

test('narrow windows get a full-width sheet, wide ones a centred panel of at most 640', () => {
  assert.deepEqual(sheetPanel({ wide: false, width: 390, window: { width: 390, height: 844 }, screen: { width: 390, height: 844 }, hinge: null, os: 'ios' }), {});
  assert.deepEqual(sheetPanel({ wide: true, width: 952, window: inner, screen: inner, hinge: null, os: 'ios' }), { width: 640, alignSelf: 'center' });
  assert.deepEqual(sheetPanel({ wide: true, width: 620, window: { width: 620, height: 900 }, screen: { width: 620, height: 900 }, hinge: 'fullyOpen', os: 'ios' }), { width: 620, alignSelf: 'center' });
});

test('book pose keeps the panel in the start half, clear of the hinge', () => {
  const p = sheetPanel({ wide: true, width: 952, window: inner, screen: inner, hinge: 'partiallyOpen', os: 'ios' });
  assert.deepEqual(p, { width: 476 - HINGE_CLEAR, alignSelf: 'flex-start' });
  // A left safe area (the Duo's side rail) moves the panel right: it still ends before the hinge.
  const q = sheetPanel({ wide: true, width: 912, window: inner, screen: inner, insetLeft: 40, hinge: 'partiallyOpen', os: 'ios' });
  assert.equal(40 + q.width, 476 - HINGE_CLEAR);
});

test('tabletop, the outer display and a Split View pane keep the centred panel', () => {
  const portrait = { width: 669, height: 952 };
  assert.deepEqual(sheetPanel({ wide: true, width: 669, window: portrait, screen: portrait, hinge: 'partiallyOpen', os: 'ios' }), { width: 640, alignSelf: 'center' });
  assert.deepEqual(sheetPanel({ wide: true, width: 678, window: outer, screen: outer, hinge: 'partiallyOpen', os: 'ios' }), { width: 640, alignSelf: 'center' });
  assert.deepEqual(sheetPanel({ wide: true, width: 640, window: { width: 640, height: 669 }, screen: inner, hinge: 'partiallyOpen', os: 'ios' }), { width: 640, alignSelf: 'center' });
});

// Galaxy Z Fold4 / 5 (690×829) and Fold3 (674×841), with the fold's orientation from WindowManager.
const vertical = { orientation: 'vertical', at: 0.5, portrait: true };
const horizontal = { orientation: 'horizontal', at: 0.5, portrait: false };

test('a Galaxy Z Fold half open as a book keeps the panel in the start half', () => {
  const fold5 = { width: 690, height: 829 };
  assert.deepEqual(sheetPanel({ wide: true, width: 690, window: fold5, screen: fold5, hinge: 'partiallyOpen', os: 'android', fold: vertical }), { width: 345 - HINGE_CLEAR, alignSelf: 'flex-start' });
  const fold3 = { width: 674, height: 841 };
  assert.deepEqual(sheetPanel({ wide: true, width: 674, window: fold3, screen: fold3, hinge: 'partiallyOpen', os: 'android', fold: vertical }), { width: 337 - HINGE_CLEAR, alignSelf: 'flex-start' });
});

test('a Galaxy Z Fold in Flex Mode (the fold across a landscape window) keeps the centred panel', () => {
  const fold5 = { width: 829, height: 690 };
  assert.deepEqual(sheetPanel({ wide: true, width: 829, window: fold5, screen: fold5, hinge: 'partiallyOpen', os: 'android', fold: horizontal }), { width: 640, alignSelf: 'center' });
  const fold3 = { width: 841, height: 674 };
  assert.deepEqual(sheetPanel({ wide: true, width: 841, window: fold3, screen: fold3, hinge: 'partiallyOpen', os: 'android', fold: horizontal, max: 560 }), { width: 560, alignSelf: 'center' });
});
