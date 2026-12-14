// Mid-stream recovery helpers (src/player/reconnect.ts), the same as the web player's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reconnectBudget, watchStall } from '../src/player/reconnect.ts';

test('reconnect budget: at most max per window, then free again', () => {
  let now = 0;
  const b = reconnectBudget(3, 1000, () => now);
  assert.deepEqual([b.take(), b.take(), b.take(), b.take()], [true, true, true, false]);
  now = 1001;
  assert.equal(b.take(), true);
});

test('stall watchdog: fires when playing time stands still, never while paused or inactive', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let now = 0;
  const v = { currentTime: 0, paused: false, ended: false };
  let active = true;
  let stalls = 0;
  const stop = watchStall(v, () => stalls++, { stallMs: 10_000, checkMs: 1000, active: () => active, now: () => now });
  const step = (ms, advance = 0) => {
    for (let i = 0; i < ms / 1000; i++) {
      now += 1000;
      v.currentTime += advance;
      t.mock.timers.tick(1000);
    }
  };
  step(60_000, 1); // playing normally
  assert.equal(stalls, 0);
  v.paused = true;
  step(60_000); // paused for a minute
  assert.equal(stalls, 0);
  v.paused = false;
  step(9_000);
  assert.equal(stalls, 0);
  step(2_000); // frozen for over 10 s
  assert.equal(stalls, 1);
  active = false;
  step(60_000);
  assert.equal(stalls, 1);
  stop();
});

test('a sliding live window is not frozen when position repeats every two seconds', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let now = 0;
  const v = { currentTime: 0, paused: false, ended: false };
  const restarts = [];
  const stop = watchStall(v, () => restarts.push(now), { now: () => now });
  // ExoPlayer reports a position relative to the live window. Once full, it advances by two
  // seconds every two seconds. Sampling exactly on that boundary always sees the same value.
  for (now = 500; now <= 12 * 60_000; now += 500) {
    v.currentTime = Math.min(now / 1000, 28 + (now % 2000) / 1000);
    t.mock.timers.tick(500);
  }
  assert.deepEqual(restarts, []);
  for (let i = 0; i < 61; i++, now += 500) t.mock.timers.tick(500);
  assert.equal(restarts.length, 1, 'a real freeze is still detected');
  stop();
});
