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
