import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdLiveStall, LIVE_REBUFFER, reconnectBudget, watchStall } from '../src/player/reconnect.ts';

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
  const step = (ms: number, advance = 0) => {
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

test('live stall hold: plays on once 8 s are buffered, not before', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  let ahead = 0;
  let resumed = 0;
  holdLiveStall(() => ahead, () => resumed++);
  ahead = 4; // one 4 s segment in
  t.mock.timers.tick(3000);
  assert.equal(resumed, 0);
  ahead = LIVE_REBUFFER.seconds;
  t.mock.timers.tick(LIVE_REBUFFER.everyMs);
  assert.equal(resumed, 1);
  t.mock.timers.tick(5000);
  assert.equal(resumed, 1, 'resumes once');
});

test('live stall hold: a stream that brings nothing plays on after the longest wait (the stall watchdog takes over)', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  let resumed = 0;
  holdLiveStall(() => 0, () => resumed++);
  t.mock.timers.tick(LIVE_REBUFFER.maxMs - LIVE_REBUFFER.everyMs);
  assert.equal(resumed, 0);
  t.mock.timers.tick(LIVE_REBUFFER.everyMs * 2);
  assert.equal(resumed, 1);
});

test('live stall hold: cancelled (pause pressed, channel changed) never resumes', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  let resumed = 0;
  const cancel = holdLiveStall(() => 10, () => resumed++);
  cancel();
  t.mock.timers.tick(20_000);
  assert.equal(resumed, 0);
});
