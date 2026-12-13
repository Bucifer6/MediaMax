// Phone video player layout and gesture maths (src/player/playerLayout.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DOUBLE_TAP_MS, HINGE_CLEAR, SKIP_FALLBACK_BOTTOM, bookSubtitleBox, classifyTap, foldLayout, inSystemGestureZone,
  rotationLockAvailable, sidePadding, skipButtonBottom, tabletopRegions, tapGuardMs, tapZone,
} from '../src/player/playerLayout.ts';
import { setFoldReader } from '../modules/mediamax-media/fold.ts';

test('side padding keeps each inset on its own side', () => {
  assert.deepEqual(sidePadding({ left: 59, right: 0 }, 12), { paddingLeft: 59, paddingRight: 12 });
  assert.deepEqual(sidePadding({ left: 0, right: 24 }, 16), { paddingLeft: 16, paddingRight: 24 });
});

test('tap zones are the outer thirds', () => {
  assert.equal(tapZone(10, 900), 'back');
  assert.equal(tapZone(299, 900), 'back');
  assert.equal(tapZone(450, 900), 'centre');
  assert.equal(tapZone(601, 900), 'forward');
  assert.equal(tapZone(10, 0), 'centre');
});

test('a single tap toggles straight away', () => {
  assert.deepEqual(classifyTap(null, { t: 0, x: 50, y: 200 }, 900, true), { action: 'toggle', zone: 'back' });
});

test('a quick second tap in the same third undoes the toggle and seeks', () => {
  const prev = { t: 1000, x: 800, y: 200, zone: 'forward', seeking: false };
  assert.deepEqual(classifyTap(prev, { t: 1000 + DOUBLE_TAP_MS - 50, x: 820, y: 210 }, 900, true), { action: 'seekUndo', zone: 'forward' });
});

test('a third tap keeps seeking without touching the controls', () => {
  const prev = { t: 1000, x: 800, y: 200, zone: 'forward', seeking: true };
  assert.equal(classifyTap(prev, { t: 1200, x: 700, y: 320 }, 900, true).action, 'seek');
});

test('slow taps, other thirds, the middle and unseekable streams only toggle', () => {
  const prev = { t: 1000, x: 50, y: 200, zone: 'back', seeking: false };
  assert.equal(classifyTap(prev, { t: 1000 + DOUBLE_TAP_MS + 1, x: 50, y: 200 }, 900, true).action, 'toggle');
  assert.equal(classifyTap(prev, { t: 1100, x: 850, y: 200 }, 900, true).action, 'toggle');
  assert.equal(classifyTap({ ...prev, x: 450, zone: 'centre' }, { t: 1100, x: 450, y: 200 }, 900, true).action, 'toggle');
  assert.equal(classifyTap(prev, { t: 1100, x: 50, y: 200 }, 900, false).action, 'toggle');
  // Far apart within the same third (not a run yet): two separate taps.
  assert.equal(classifyTap(prev, { t: 1100, x: 60, y: 600 }, 900, true).action, 'toggle');
});

test('swipes from the top and bottom system-gesture zones are ignored', () => {
  const insets = { top: 0, bottom: 21 };
  assert.equal(inSystemGestureZone(10, 400, insets), true);
  assert.equal(inSystemGestureZone(200, 400, insets), false);
  assert.equal(inSystemGestureZone(400 - 21 - 10, 400, insets), true);
  assert.equal(inSystemGestureZone(40, 900, { top: 47, bottom: 34 }), true);
  assert.equal(inSystemGestureZone(100, 900, { top: 47, bottom: 34 }), false);
});

test('skip button sits above the measured controls bar, even when it wraps', () => {
  const one = skipButtonBottom({ controls: true, barHeight: 160, barFade: 50, insetBottom: 21 });
  const two = skipButtonBottom({ controls: true, barHeight: 210, barFade: 50, insetBottom: 21 });
  assert.ok(one >= 160 - 50, 'clears a one-row bar');
  assert.ok(two >= 210 - 50, 'clears a wrapped bar');
  assert.equal(skipButtonBottom({ controls: true, barHeight: 0, barFade: 50, insetBottom: 0 }), SKIP_FALLBACK_BOTTOM);
});

test('skip button clears the home indicator when the controls are hidden', () => {
  assert.ok(skipButtonBottom({ controls: false, barHeight: 160, barFade: 50, insetBottom: 34 }) > 34);
  assert.equal(skipButtonBottom({ controls: false, barHeight: 0, barFade: 50, insetBottom: 0 }), 40);
});

test('rotation lock only where the system honours it', () => {
  const phone = { width: 932, height: 430 };
  assert.equal(rotationLockAvailable({ os: 'ios', isTV: false, isPad: false, window: phone, screen: phone }), true);
  assert.equal(rotationLockAvailable({ os: 'android', isTV: false, isPad: false, window: { width: 411, height: 960 }, screen: { width: 411, height: 960 } }), true);
  // iPad, TV, web
  assert.equal(rotationLockAvailable({ os: 'ios', isTV: false, isPad: true, window: { width: 1024, height: 768 }, screen: { width: 1024, height: 768 } }), false);
  assert.equal(rotationLockAvailable({ os: 'android', isTV: true, isPad: false, window: phone, screen: phone }), false);
  assert.equal(rotationLockAvailable({ os: 'web', isTV: false, isPad: false, window: phone, screen: phone }), false);
  // iPhone Duo inner (≈890×626) vs cover
  const duo = { width: 890, height: 626 };
  assert.equal(rotationLockAvailable({ os: 'ios', isTV: false, isPad: false, window: duo, screen: duo }), false);
  assert.equal(rotationLockAvailable({ os: 'ios', isTV: false, isPad: false, window: { width: 568, height: 390 }, screen: { width: 568, height: 390 } }), true);
  // Galaxy Z Fold main display (sw ≥ 600 dp), even in a narrow split window
  assert.equal(rotationLockAvailable({ os: 'android', isTV: false, isPad: false, window: { width: 400, height: 832 }, screen: { width: 750, height: 832 } }), false);
});

const full = (width, height) => ({ window: { width, height }, screen: { width, height } });

test('fold layout is a no-op without a half-open hinge, on TV and in split windows', () => {
  assert.deepEqual(foldLayout({ status: null, isTV: false, ...full(890, 626) }), { kind: 'flat' });
  assert.deepEqual(foldLayout({ status: 'fullyOpen', isTV: false, ...full(890, 626) }), { kind: 'flat' });
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: true, ...full(1280, 720) }), { kind: 'flat' });
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, window: { width: 445, height: 626 }, screen: { width: 890, height: 626 } }), { kind: 'flat' });
});

test('iPhone Duo / Fold8 half open: book in landscape, tabletop rotated', () => {
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, ...full(890, 626) }), { kind: 'book', hingeX: 445 });
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, ...full(626, 890) }), { kind: 'tabletop', hingeY: 445 });
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, ...full(933, 704) }), { kind: 'book', hingeX: 467 });
});

test('iPhone Duo at its measured inner size (669×951 pt) splits the same way', () => {
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, os: 'ios', ...full(951, 669) }), { kind: 'book', hingeX: 476 });
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, os: 'ios', ...full(669, 951) }), { kind: 'tabletop', hingeY: 476 });
});

test('iPhone Duo tent pose (outer display in use, hinge half open) leaves the outer display whole', () => {
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, os: 'ios', ...full(678, 466) }), { kind: 'flat' });
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, os: 'ios', ...full(466, 678) }), { kind: 'flat' });
  // A Flip's folding display is phone-sized on Android, and still splits there.
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, os: 'android', ...full(412, 960) }), { kind: 'tabletop', hingeY: 480 });
});

test('Flip half open in portrait is tabletop', () => {
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, ...full(412, 960) }), { kind: 'tabletop', hingeY: 480 });
});

test('near-square Fold (hinge across the short side): book in portrait, tabletop in landscape', () => {
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, ...full(750, 832) }), { kind: 'book', hingeX: 375 });
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, ...full(832, 750) }), { kind: 'tabletop', hingeY: 375 });
});

// What WindowManager reports (modules/mediamax-media/fold.ts): which way the fold runs, where, and the window's shape.
const vertical = (portrait, at = 0.5) => ({ orientation: 'vertical', at, portrait });
const horizontal = (portrait, at = 0.5) => ({ orientation: 'horizontal', at, portrait });

test('Galaxy Z Fold4 / 5 (690×829, aspect 1.2): Android\'s fold orientation decides, not the aspect', () => {
  // Half open as a book (portrait, the fold upright) and in Flex Mode (landscape, the fold across).
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, os: 'android', ...full(690, 829), fold: vertical(true) }), { kind: 'book', hingeX: 345 });
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, os: 'android', ...full(829, 690), fold: horizontal(false) }), { kind: 'tabletop', hingeY: 345 });
  // The aspect alone gets both the wrong way round (it can't tell them from the landscape-native Pixel Fold).
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, os: 'android', ...full(690, 829), fold: null }), { kind: 'tabletop', hingeY: 415 });
});

test('Galaxy Z Fold3 (674×841, aspect 1.25) and the Pixel Fold (841×701) with the fold\'s orientation', () => {
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, os: 'android', ...full(674, 841), fold: vertical(true) }), { kind: 'book', hingeX: 337 });
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, os: 'android', ...full(841, 674), fold: horizontal(false) }), { kind: 'tabletop', hingeY: 337 });
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, os: 'android', ...full(841, 701), fold: vertical(false) }), { kind: 'book', hingeX: 421 });
});

test('the fold is placed where WindowManager reports it, and a report from before a quarter turn is turned', () => {
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, os: 'android', ...full(690, 829), fold: vertical(true, 0.48) }), { kind: 'book', hingeX: 331 });
  // Turned to landscape before WindowManager reports it: the upright fold now runs across, through the middle.
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, os: 'android', ...full(829, 690), fold: vertical(true, 0.48) }), { kind: 'tabletop', hingeY: 345 });
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, os: 'android', ...full(690, 829), fold: horizontal(false) }), { kind: 'book', hingeX: 345 });
  // No position worth having: the middle.
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, os: 'android', ...full(690, 829), fold: vertical(true, Number.NaN) }), { kind: 'book', hingeX: 345 });
});

test('without a fold passed, the one the native module last reported counts', () => {
  const fold5 = { status: 'partiallyOpen', isTV: false, os: 'android', ...full(690, 829) };
  try {
    setFoldReader(() => vertical(true));
    assert.deepEqual(foldLayout(fold5), { kind: 'book', hingeX: 345 });
    // None reported (the outer display, older native builds) or the read fails: the aspect rule.
    setFoldReader(() => null);
    assert.deepEqual(foldLayout(fold5), { kind: 'tabletop', hingeY: 415 });
    setFoldReader(() => {
      throw new Error('no native module');
    });
    assert.deepEqual(foldLayout(fold5), { kind: 'tabletop', hingeY: 415 });
  } finally {
    setFoldReader(() => null);
  }
});

test('the fold changes nothing unless half open, on TV, on iOS or in a window beside the fold', () => {
  const fold = vertical(true);
  assert.deepEqual(foldLayout({ status: 'fullyOpen', isTV: false, os: 'android', ...full(690, 829), fold }), { kind: 'flat' });
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: true, os: 'android', ...full(690, 829), fold }), { kind: 'flat' });
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, os: 'android', window: { width: 345, height: 829 }, screen: { width: 690, height: 829 }, fold }), { kind: 'flat' });
  // iOS has no fold orientation: the iPhone Duo keeps the aspect rule whatever is passed.
  assert.deepEqual(foldLayout({ status: 'partiallyOpen', isTV: false, os: 'ios', ...full(951, 669), fold: horizontal(false) }), { kind: 'book', hingeX: 476 });
});

test('tabletop regions keep video above and controls below the hinge', () => {
  const r = tabletopRegions(890, 445);
  assert.ok(r.videoHeight <= 445 - HINGE_CLEAR / 2);
  assert.ok(r.controlsTop >= 445 + HINGE_CLEAR / 2);
});

test('book subtitles end before the hinge', () => {
  const b = bookSubtitleBox(890, 445);
  assert.ok(890 - b.right <= 445 - HINGE_CLEAR);
  assert.ok(b.left >= 0 && b.left < 890 - b.right);
});

test('after a side tap the controls let the next tap through to the tap layer (double tap over the transport)', () => {
  // Portrait phone: the first tap on the left third shows the controls; the seek-back button now sits under the finger.
  assert.equal(tapGuardMs('back', true), DOUBLE_TAP_MS);
  assert.equal(tapGuardMs('forward', true), DOUBLE_TAP_MS);
  assert.equal(tapGuardMs('centre', true), 0); // centre taps never seek: buttons respond at once
  assert.equal(tapGuardMs('back', false), 0); // live TV: no double-tap seek, nothing to guard
});
