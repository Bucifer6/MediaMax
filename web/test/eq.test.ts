// Music equaliser: presets, band edits, the gain plan the output applies.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EQ_BANDS_HZ, EQ_PRESETS, eqPlan, normalizeEq, withBand, withPreset } from '../src/player/eq';

test('every preset has one gain per band, within ±12 dB', () => {
  for (const [id, g] of Object.entries(EQ_PRESETS)) {
    assert.equal(g.length, EQ_BANDS_HZ.length, id);
    assert.ok(g.every((x) => Math.abs(x) <= 12), id);
  }
});

test('unset or junk is off and flat; gains are clamped to ±12 dB in 0.5 dB steps', () => {
  assert.deepEqual(normalizeEq(undefined), { enabled: false, preset: 'flat', gains: Array(10).fill(0) });
  const n = normalizeEq({ enabled: true, preset: 'custom', gains: [20, -20, 1.26, 'x' as unknown as number] });
  assert.deepEqual(n.gains.slice(0, 4), [12, -12, 1.5, 0]);
  assert.equal(n.gains.length, 10);
});

test('the plan: bypass when off or flat; the pre-amp cuts by the largest boost', () => {
  assert.equal(eqPlan({ enabled: false, preset: 'bass', gains: EQ_PRESETS.bass }), null);
  assert.equal(eqPlan({ enabled: true, preset: 'flat', gains: EQ_PRESETS.flat }), null);
  assert.deepEqual(eqPlan({ enabled: true, preset: 'bass', gains: EQ_PRESETS.bass }), { gains: EQ_PRESETS.bass, preampDb: -6 });
  assert.equal(eqPlan({ enabled: true, preset: 'bass-cut', gains: EQ_PRESETS['bass-cut'] })!.preampDb, 0, 'cuts need no pre-amp');
});

test('moving a band makes the curve custom, unless it lands back on a preset', () => {
  const bass = withPreset({ enabled: true }, 'bass');
  assert.equal(bass.enabled, true);
  const moved = withBand(bass, 9, 3);
  assert.equal(moved.preset, 'custom');
  assert.equal(moved.gains[9], 3);
  assert.equal(withBand(moved, 9, 0).preset, 'bass');
});
