// Window size classes (src/theme/sizeClass.ts) at real device window sizes (pt / dp; foldable sizes are estimates).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { windowClasses } from '../src/theme/sizeClass.ts';

const cases = [
  // name, width, height, widthClass, heightClass, wide, shortLandscape, expanded
  ['iPhone SE portrait', 375, 667, 'compact', 'medium', false, false, false],
  ['iPhone SE landscape', 667, 375, 'medium', 'compact', true, true, false],
  ['iPhone 16 portrait', 393, 852, 'compact', 'medium', false, false, false],
  ['iPhone 16 landscape', 852, 393, 'expanded', 'compact', true, true, true],
  ['Android 360x640', 360, 640, 'compact', 'medium', false, false, false],
  ['Android 360x640 landscape', 640, 360, 'medium', 'compact', true, true, false],
  ['iPhone Duo outer', 466, 678, 'compact', 'medium', false, false, false],
  ['iPhone Duo outer landscape', 678, 466, 'medium', 'compact', true, true, false],
  // The inner display: 951 × 669 as measured in the simulator, 890 × 626 as panel pixels ÷ 3 (Apple publishes neither).
  ['iPhone Duo inner (measured)', 951, 669, 'expanded', 'medium', true, false, true],
  ['iPhone Duo inner portrait (measured)', 669, 951, 'medium', 'expanded', true, false, false],
  ['iPhone Duo inner 50/50 Split View (measured)', 469, 669, 'compact', 'medium', false, false, false],
  ['iPhone Duo inner', 890, 626, 'expanded', 'medium', true, false, true],
  ['iPhone Duo inner portrait', 626, 890, 'medium', 'medium', true, false, false],
  ['iPhone Duo inner 50/50 Split View', 445, 626, 'compact', 'medium', false, false, false],
  ['Galaxy Z Fold8 cover', 475, 751, 'compact', 'medium', false, false, false],
  ['Galaxy Z Fold8 main', 933, 704, 'expanded', 'medium', true, false, true],
  ['Galaxy Z Fold8 Ultra cover (21:9)', 411, 960, 'compact', 'expanded', false, false, false],
  ['Galaxy Z Fold8 Ultra main', 859, 954, 'expanded', 'expanded', true, false, true],
  ['Galaxy Z Fold6 main', 707, 823, 'medium', 'medium', true, false, false],
  ['Galaxy Z Flip8 cover', 361, 399, 'compact', 'compact', false, false, false],
  ['Galaxy Z Flip8 main landscape', 960, 411, 'expanded', 'compact', true, true, true],
  ['iPad 11" landscape', 1194, 834, 'expanded', 'medium', true, false, true],
  ['iPad 11" portrait', 834, 1194, 'medium', 'expanded', true, false, false],
  ['iPad 11" Split View 1/3', 375, 834, 'compact', 'medium', false, false, false],
  ['iPad 11" Split View 1/2', 597, 834, 'compact', 'medium', false, false, false],
  ['iPad 11" Split View 2/3', 809, 834, 'medium', 'medium', true, false, false],
];

for (const [name, w, h, wc, hc, wide, shortLandscape, expanded] of cases) {
  test(`${name} (${w}×${h})`, () => {
    const c = windowClasses(w, h);
    assert.equal(c.widthClass, wc);
    assert.equal(c.heightClass, hc);
    assert.equal(c.compactHeight, hc === 'compact');
    assert.equal(c.wide, wide);
    assert.equal(c.shortLandscape, shortLandscape);
    assert.equal(c.expanded, expanded);
  });
}

test('boundaries: 600 / 840 wide, 480 / 900 high', () => {
  assert.equal(windowClasses(599, 800).widthClass, 'compact');
  assert.equal(windowClasses(600, 800).widthClass, 'medium');
  assert.equal(windowClasses(839, 800).widthClass, 'medium');
  assert.equal(windowClasses(840, 800).widthClass, 'expanded');
  assert.equal(windowClasses(800, 479).heightClass, 'compact');
  assert.equal(windowClasses(800, 480).heightClass, 'medium');
  assert.equal(windowClasses(800, 900).heightClass, 'expanded');
});

test('TV is never wide, compact-height or expanded (it has its own layouts)', () => {
  const c = windowClasses(960, 540, true);
  assert.equal(c.wide, false);
  assert.equal(c.compactHeight, false);
  assert.equal(c.shortLandscape, false);
  assert.equal(c.expanded, false);
});
