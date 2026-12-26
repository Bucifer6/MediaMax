// A film's stream that failed for good (src/player/streamFailure.ts): over, another file, the same one again, or an error.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterStreamFailure, hasRest, watchEnd } from '../src/player/streamFailure.ts';
import { PAST_END, type FatalCause } from '../src/player/hlsRecovery.ts';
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
  // A copy that is gone has had its reconnects; past the end it is over all the same.
  const gone = (status: number) => afterStreamFailure({ status, shown: true, gone: true, canReconnect: () => assert.fail('no reconnect is used up') });
  assert.deepEqual([gone(404), gone(416)], ['file', 'end']);
});

test('told to start again: the same file once more, with or without a picture, while the budget lasts', () => {
  const budget = reconnectBudget(3);
  const again = (o: { shown: boolean; gone?: boolean }) => afterStreamFailure({ status: 410, decode: false, again: true, ...o, canReconnect: budget.take });
  assert.deepEqual([again({ shown: false }), again({ shown: true }), again({ shown: true, gone: true })], ['reconnect', 'reconnect', 'reconnect']);
  assert.deepEqual([again({ shown: false }), again({ shown: true, gone: true })], ['error', 'error'], 'never another file');
  // Any other 410 before a picture is about the file, as before.
  assert.equal(afterStreamFailure({ status: 410, decode: false, shown: false, canReconnect: () => assert.fail('no reconnect is used up') }), 'file');
});

test('told to start again: VideoPlayer.tsx doesn\'t hold it against the file', () => {
  const player = readFileSync(new URL('../src/player/VideoPlayer.tsx', import.meta.url), 'utf8');
  const counted = player.match(/if \((.*)\) followRef\.current = fileStopped\(followRef\.current\);/);
  assert.ok(counted);
  const counts = new Function('cause', 'PAST_END', `return ${counted[1]};`) as (cause: FatalCause | undefined, pastEnd: number) => boolean;
  assert.equal(counts({ status: 410, decode: false, again: true }, PAST_END), false);
  assert.deepEqual([undefined, { status: 410, decode: false }, { status: 416 }].map((cause) => counts(cause, PAST_END)), [true, true, false], 'the others as before');
});

test('416 with 25 s loaded: they are played first, then the film ends, once', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  // An hour in; the file claims to last 3 minutes longer.
  const v = video(3600, [3590, 3625]);
  let over = 0;
  let current = true;
  // The last part, from 3620 s, is there.
  watchEnd(v, 3620, (end) => {
    assert.equal(end, true);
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

/** What `watchEnd` says within so many seconds, for a picture that stands still. */
const stops = (t: TestContext, v: ReturnType<typeof video>, reach: number, seconds: number) => {
  let said: boolean | null = null;
  let current = true;
  watchEnd(v, reach, (over) => (said ??= over), () => current);
  t.mock.timers.tick(seconds * 1000);
  current = false;
  t.mock.timers.tick(250);
  return said;
};

test('the film ends at once when nothing is loaded, and a picture that stands still doesn\'t keep it open', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  assert.equal(stops(t, video(0), 300, 1), true, 'a start past the end');
  assert.equal(stops(t, video(300, [0.4, 48]), 300, 1), true, 'a skip past the end');
  // A hole in what is loaded: hls.js jumps over it in a moment, or never.
  assert.equal(stops(t, video(100, [80, 100], [101, 125]), 120, 5), null);
  assert.equal(stops(t, video(100, [80, 100], [101, 125]), 120, 12), true);
});

test('only what is loaded up to the film\'s end ends with the film; elsewhere the rest has to be asked for', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  // The first minutes are loaded; a skip to 5:00 was past the end, and the viewer is back at 0:12.
  const skippedBack = video(12, [0.4, 48]);
  assert.equal(hasRest(skippedBack, 12, 300), false);
  skippedBack.currentTime = 47.95;
  assert.equal(stops(t, skippedBack, 300, 1), false);
  // The last part, from 96 s, is loaded after a skip to 1:06, and the viewer is back at 0:20.
  const gap = video(20, [0.4, 36], [64.4, 100]);
  assert.equal(hasRest(gap, 20, 96), false);
  gap.currentTime = 35.9;
  assert.equal(stops(t, gap, 96, 1), false);
  assert.equal(hasRest(gap, 66, 96), true);
  gap.currentTime = 99.9;
  assert.equal(stops(t, gap, 96, 1), true);
  // Stuck for good, with the rest not loaded.
  assert.equal(stops(t, video(20, [0.4, 36], [64.4, 100]), 96, 12), false);
});

test('where the rest of the film is loaded, once nothing more will be', () => {
  const v = video(3624, [0.4, 12], [3590, 3600], [3600.5, 3625]);
  assert.deepEqual([0, 11, 13, 3588, 3595, 3610, 3627].map((s) => hasRest(v, s, 3620)), [false, false, false, false, true, true, false]);
  assert.equal(hasRest(video(0, [0.4, 100]), 0, 96), true, 'a first picture a moment into the film');
});
