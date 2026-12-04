// Coalesced reloading seeks on transcoded streams (src/player/seekCoalesce.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSeekCoalescer, seekBase, SEEK_COALESCE_MS } from '../src/player/seekCoalesce.ts';

/** Manual clock: timers fire only when advanced. */
function fakeTimers() {
  let now = 0;
  let seq = 0;
  const queue = new Map();
  return {
    set: (fn, ms) => {
      const id = ++seq;
      queue.set(id, { at: now + ms, fn });
      return id;
    },
    clear: (id) => queue.delete(id),
    advance(ms) {
      now += ms;
      for (const [id, tm] of [...queue].sort((a, b) => a[1].at - b[1].at)) {
        if (tm.at <= now) {
          queue.delete(id);
          tm.fn();
        }
      }
    },
    size: () => queue.size,
  };
}

test('a triple tap reloads once, at the sum of the deltas', () => {
  const timers = fakeTimers();
  const loads = [];
  const c = createSeekCoalescer((ms) => loads.push(ms), SEEK_COALESCE_MS, timers);
  let pos = 60_000; // the old stream keeps reporting this until the reload
  for (let i = 0; i < 3; i++) {
    c.request(seekBase(c.pending(), pos) + 10_000);
    timers.advance(150); // taps 150 ms apart
  }
  assert.deepEqual(loads, []);
  assert.equal(c.pending(), 90_000);
  timers.advance(SEEK_COALESCE_MS);
  assert.deepEqual(loads, [90_000]);
  assert.equal(c.pending(), null);
  assert.equal(timers.size(), 0);
});

test('an in-range seek or a new load cancels the pending reload', () => {
  const timers = fakeTimers();
  const loads = [];
  const c = createSeekCoalescer((ms) => loads.push(ms), SEEK_COALESCE_MS, timers);
  c.request(120_000);
  c.cancel();
  timers.advance(1000);
  assert.deepEqual(loads, []);
  assert.equal(c.pending(), null);
});

test('separate seeks further apart than the wait each reload', () => {
  const timers = fakeTimers();
  const loads = [];
  const c = createSeekCoalescer((ms) => loads.push(ms), SEEK_COALESCE_MS, timers);
  c.request(10_000);
  timers.advance(SEEK_COALESCE_MS + 1);
  c.request(40_000);
  timers.advance(SEEK_COALESCE_MS + 1);
  assert.deepEqual(loads, [10_000, 40_000]);
});

test('relative seeks start from the pending target, else the position', () => {
  assert.equal(seekBase(null, 5000), 5000);
  assert.equal(seekBase(25_000, 5000), 25_000);
  assert.equal(seekBase(0, 5000), 0); // a pending seek to the very start counts
});
