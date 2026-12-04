// Touch targets, TV safe area / type minimums (src/theme/tokens.ts), scrubber screen-reader steps
// (src/player/scrubA11y.ts) and "Match system" theme choice (src/theme/systemTheme.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { minTouchFor, touchSlop, tvSafeArea, tvType, tvPlatform, PHONE_TYPE } from '../src/theme/tokens.ts';
import { scrubStep, scrubStepMs } from '../src/player/scrubA11y.ts';
import { canMatchSystem, effectiveThemeId, initialMatchSystem, systemThemeId } from '../src/theme/systemTheme.ts';

const scaler = (width) => (n) => Math.round(n * (width / 1280));

test('minimum touch target per platform', () => {
  assert.equal(minTouchFor('ios'), 44);
  assert.equal(minTouchFor('android'), 48);
});

test('hitSlop grows small targets to the minimum and leaves big ones alone', () => {
  assert.deepEqual(touchSlop(38, 38, 44), { top: 3, bottom: 3, left: 3, right: 3 });
  assert.deepEqual(touchSlop(120, 30, 48), { top: 9, bottom: 9, left: 0, right: 0 });
  assert.equal(touchSlop(44, 44, 44), null);
  assert.equal(touchSlop(0, 0, 44), null, 'not measured yet');
  const s = touchSlop(33, 34, 44);
  assert.ok(33 + s.left + s.right >= 44 && 34 + s.top + s.bottom >= 44);
});

test('Android / Fire TV: 48 dp sides, 27 dp top, readable captions', () => {
  const s = scaler(960);
  const safe = tvSafeArea(s, 'android');
  assert.ok(safe.side >= 48 && safe.top >= 27 && safe.bottom >= 27, JSON.stringify(safe));
  const type = tvType(s, 'android');
  assert.ok(type.caption >= 14, `caption ${type.caption}`);
  assert.ok(type.body >= 16);
  assert.ok(type.caption <= type.small && type.small <= type.body && type.body < type.heading && type.heading < type.title);
});

test('tvOS: 80 pt sides, 60 pt top, captions at least 23 pt', () => {
  const s = scaler(1920);
  const safe = tvSafeArea(s, 'ios');
  assert.ok(safe.side >= 80 && safe.top >= 60, JSON.stringify(safe));
  const type = tvType(s, 'ios');
  assert.ok(type.caption >= 23 && type.body >= 29, JSON.stringify(type));
});

test('platform mapping and phone base sizes', () => {
  assert.equal(tvPlatform('android'), 'android');
  assert.equal(tvPlatform('ios'), 'ios');
  assert.equal(tvPlatform('web'), 'other');
  assert.equal(PHONE_TYPE.body, 16);
  assert.equal(PHONE_TYPE.caption, 12);
});

test('scrubber steps scale with the length and stay inside the media', () => {
  assert.equal(scrubStepMs(3 * 60_000), 10_000);
  assert.equal(scrubStepMs(45 * 60_000), 15_000);
  assert.equal(scrubStepMs(10 * 3600_000), 30_000);
  assert.equal(scrubStep(5_000, 180_000, -1), 0);
  assert.equal(scrubStep(175_000, 180_000, 1), 180_000);
  assert.equal(scrubStep(60_000, 180_000, 1), 70_000);
  assert.equal(scrubStep(60_000, 0, 1), 70_000, 'unknown duration (live) still moves');
});

const branding = {
  allowUserThemes: true,
  defaultThemeId: 'rose',
  themes: [
    { id: 'rose', mode: 'dark' },
    { id: 'noir', mode: 'dark' },
    { id: 'paper', mode: 'light' },
  ],
};

test('Match system picks the theme of the device mode', () => {
  assert.equal(canMatchSystem(branding), true);
  assert.equal(systemThemeId(branding, 'dark'), null, 'the default is already dark');
  assert.equal(systemThemeId(branding, 'light'), 'paper');
  assert.equal(systemThemeId(branding, null), null);
});

test('Match system needs both modes and user themes', () => {
  assert.equal(canMatchSystem({ ...branding, themes: branding.themes.filter((t) => t.mode === 'dark') }), false);
  assert.equal(canMatchSystem({ ...branding, allowUserThemes: false }), false);
  assert.equal(systemThemeId({ ...branding, allowUserThemes: false }, 'light'), null);
});

test('an explicit pick always wins; new installs follow the system, existing ones keep the default', () => {
  assert.equal(effectiveThemeId(branding, 'noir', true, 'light'), 'noir');
  assert.equal(effectiveThemeId(branding, null, true, 'light'), 'paper');
  assert.equal(effectiveThemeId(branding, null, false, 'light'), null);
  assert.equal(initialMatchSystem(false), true);
  assert.equal(initialMatchSystem(true), false);
});
