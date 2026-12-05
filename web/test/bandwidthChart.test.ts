import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chartWindow, hourlyRows, nearest, runs, stackPaths, xTicks, yTicks } from '../src/admin/bandwidthChart.ts';

const M = 60_000;
const H = 60 * M;

test('y ticks: round steps from zero, at least 1 Mbps', () => {
  assert.deepEqual(yTicks(0), [0, 500, 1000]);
  assert.deepEqual(yTicks(37000), [0, 10000, 20000, 30000, 40000]);
  assert.deepEqual(yTicks(8200), [0, 5000, 10000]);
});

test('window: one hour at least, 24 hours at most, ending now', () => {
  const now = 100 * H;
  assert.deepEqual(chartWindow([], now), { start: now - H, end: now });
  assert.deepEqual(chartWindow([{ t: now - 3 * H, local: 0, remote: 0 }], now), { start: now - 3 * H, end: now });
  assert.deepEqual(chartWindow([{ t: now - 30 * H, local: 0, remote: 0 }], now), { start: now - 24 * H, end: now });
});

test('x ticks land on whole intervals and stay few', () => {
  const t = xTicks(0, 24 * H, 7, 0);
  assert.ok(t.length <= 7);
  assert.ok(t.every((x) => x % (4 * H) === 0));
  assert.ok(xTicks(0, 24 * H, 3, 0).length <= 3);
  assert.ok(xTicks(10 * M, 70 * M, 7, 0).every((x) => x % (15 * M) === 0));
});

test('a gap breaks the line; the stack puts remote on top of home', () => {
  const s = [{ t: 0, local: 10, remote: 5 }, { t: M, local: 10, remote: 5 }, { t: 10 * M, local: 4, remote: 0 }];
  assert.equal(runs(s).length, 2);
  const p = stackPaths(s, (t) => t / M, (v) => 100 - v);
  assert.equal(p.localLine.split('M').length - 1, 2);
  assert.match(p.totalLine, /^M0\.0,85\.0L1\.0,85\.0M10\.0,96\.0/);
});

test('hover finds the nearest minute; table rows are hourly averages, newest first', () => {
  const s = [{ t: 0, local: 1000, remote: 0 }, { t: M, local: 3000, remote: 1000 }, { t: H, local: 500, remote: 500 }];
  assert.equal(nearest(s, 40_000)?.t, M);
  assert.equal(nearest(s, 30 * M), null);
  assert.deepEqual(hourlyRows(s), [{ t: H, local: 500, remote: 500, peak: 1000 }, { t: 0, local: 2000, remote: 500, peak: 4000 }]);
});
