import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reminderAt, reminderId } from '../src/utils/reminders.ts';

test('reminders fire a minute before the start, never in the past', () => {
  const now = Date.parse('2026-12-04T20:00:00Z');
  assert.equal(reminderAt('2026-12-04T20:30:00Z', now), Date.parse('2026-12-04T20:29:00Z'));
  assert.equal(reminderAt('2026-12-04T20:00:30Z', now), null);
  assert.equal(reminderAt('nonsense', now), null);
});

test('reminder ids are safe for the OS', () => {
  assert.equal(reminderId('ch1:2026/12/04 20:30'), 'vibe-rem-ch1_2026_12_04_20_30');
});
