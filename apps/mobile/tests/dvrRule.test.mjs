import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTime, ruleBody, validTime } from '../src/utils/dvrRule.ts';

test('times are read leniently and written as HH:MM', () => {
  assert.equal(normalizeTime('7'), '07:00');
  assert.equal(normalizeTime('7:5'), '07:05');
  assert.equal(normalizeTime('0730'), '07:30');
  assert.equal(normalizeTime('24:00'), null);
  assert.equal(normalizeTime(''), null);
  assert.equal(validTime('23:59'), true);
  assert.equal(validTime('7:00'), false);
});

test('rule body: defaults, clamping and the time window', () => {
  const b = ruleBody({ titleMatch: '  News ', priority: 140, daysOfWeek: [5, 1], timeFrom: '18:00', timeTo: null, keepLatest: 0 }, { before: 1, after: 5 });
  assert.equal(b.titleMatch, 'News');
  assert.equal(b.priority, 99);
  assert.deepEqual(b.daysOfWeek, [1, 5]);
  assert.equal(b.timeFrom, null);
  assert.equal(b.timeTo, null);
  assert.equal(b.keepLatest, null);
  assert.equal(b.paddingBeforeMin, 1);
  assert.equal(b.paddingAfterMin, 5);
  assert.equal(b.newOnly, true);
  assert.equal(b.skipRepeats, true);
  const w = ruleBody({ titleMatch: 'x', timeFrom: '18:00', timeTo: '20:30', daysOfWeek: [], enabled: false }, { before: 2, after: 3 });
  assert.equal(w.timeFrom, '18:00');
  assert.equal(w.timeTo, '20:30');
  assert.equal(w.daysOfWeek, null);
  assert.equal(w.enabled, false);
});
