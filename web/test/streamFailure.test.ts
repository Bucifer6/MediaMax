// A film's stream that failed for good (src/player/streamFailure.ts): over, another file, the same one again, or an error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterStreamFailure, isBuffered, watchEnd } from '../src/player/streamFailure.ts';
import { reconnectBudget } from '../src/player/reconnect.ts';

/** A <video> with these parts of the film loaded (seconds). */
const video = (currentTime: number, ...parts: [number, number][]) => ({
  currentTime, paused: false,
  buffered: { length: parts.length, start: (i: number) => parts[i][0], end: (i: number) => parts[i][1] },
});

test('past the real end the film is over, whatever else is true; every other status is the connection or the file', () => {
  const budget = reconnectBudget(2);
  const failed = (status: number | undefined, shown: boolean, decode = false) => afterStreamFailure({ status, shown, decode, canReconnect: budget.take });
  assert.deepEqual([failed(416, true), failed(416, false), failed(416, true, true)], ['end', 'end', 'end']);
  // 10 s before the end of the film is no other place for a 404.
  assert.deepEqual([failed(404, true), failed(410, true), failed(404, true)], ['reconnect', 'reconnect', 'error']);
  assert.deepEqual([failed(404, false), failed(undefined, false), failed(undefined, true, true)], ['file', 'file', 'file']);
});

test('416 with 25 s loaded: they are played first, then the film ends, once', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  // An hour in; the file claims to last 3 minutes longer.
  const v = video(3600, [3590, 3625]);
  let over = 0;
  let current = true;
  watchEnd(v, () => {
    over++;
    v.paused = true;
  }, () => current);
  const play = (seconds: number) => {
    for (let i = 0; i < seconds * 4; i++) {
      if (!v.paused) v.currentTime = Math.min(v.currentTime + 0.25, 3624.9); // browsers stop a moment before the end
      t.mock.timers.tick(250);
    }
  };
  play(20);
  v.paused = true;
  play(60);
  assert.equal(over, 0, 'also while paused');
  v.paused = false;
  play(4);
  assert.equal(over, 0);
  play(2);
  assert.equal(over, 1);
  play(30);
  assert.equal(over, 1);
  // Watched again from what is still loaded.
  v.currentTime = 3620;
  v.paused = false;
  play(6);
  assert.equal(over, 2);
  // Another stream since.
  current = false;
  v.paused = false;
  play(6);
  current = true;
  play(6);
  assert.equal(over, 2);
});

test('the film ends at once when nothing is loaded, and a picture that stands still doesn\'t keep it open', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const ended = (v: ReturnType<typeof video>, seconds: number) => {
    let over = false;
    let current = true;
    watchEnd(v, () => (over = true), () => current);
    t.mock.timers.tick(seconds * 1000);
    current = false;
    t.mock.timers.tick(250);
    return over;
  };
  assert.equal(ended(video(0), 1), true, 'a start past the end');
  // A hole in what is loaded: hls.js jumps over it in a moment, or never.
  assert.equal(ended(video(100, [80, 100], [101, 125]), 5), false);
  assert.equal(ended(video(100, [80, 100], [101, 125]), 12), true);
});

test('what can still be played once nothing more is loaded', () => {
  const v = video(3624, [0, 12], [3590, 3625]);
  assert.deepEqual([0, 11, 13, 3589, 3600, 3625.5].map((s) => isBuffered(v, s)), [true, true, false, false, true, false]);
});
