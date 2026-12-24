// A failed Radio top-up is asked again (src/player/topUp.ts), and how the player wires it. Run: npm test in apps/mobile.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../src/api/client.ts';
import { TOP_UP_RETRY_MS, topUpDue, topUpFailedAt } from '../src/player/topUp.ts';

test('a failed top-up is asked again while the queue is low, not only on the next track', () => {
  const now = 1_000_000;
  const due = (o) => topUpDue({ remaining: 1, lowWater: 2, fetching: false, failedAt: now - TOP_UP_RETRY_MS, now, ...o });
  assert.ok(TOP_UP_RETRY_MS >= 10000 && TOP_UP_RETRY_MS <= 30000);
  assert.equal(due({}), true, 'failed 20 s ago, one track left');
  assert.equal(due({ remaining: 0 }), true, 'the last track is playing');
  assert.equal(due({ failedAt: null }), false, 'nothing failed: the queue/index effect asks as before');
  assert.equal(due({ failedAt: now - 5000 }), false, 'not again at once');
  assert.equal(due({ fetching: true }), false, 'one request at a time');
  assert.equal(due({ remaining: 2 }), false, 'enough left');
  assert.equal(due({ remaining: 4, lowWater: 5 }), true, 'other sources use their own low-water mark');
  assert.equal(due({ failedAt: now - 3000, retryMs: 2000 }), true);
});

test('a top-up that found nothing more is not asked again; a real failure is, once TOP_UP_RETRY_MS has passed', () => {
  const now = 1_000_000;
  const nothing = new ApiError(400, 'bad_request', 'No music matches those filters');
  assert.equal(topUpFailedAt(nothing, now), null, 'nothing matched: no failure to retry');
  assert.equal(topUpFailedAt(new Error('Network request failed'), now), now);
  assert.equal(topUpFailedAt(new ApiError(500, 'internal', 'boom'), now), now);
  // What the player runs: the catch records topUpFailedAt, then status updates ask topUpDue.
  const due = (failedAt, t) => topUpDue({ remaining: 1, lowWater: 5, fetching: false, failedAt, now: t });
  let failedAt = topUpFailedAt(new Error('offline'), now);
  assert.equal(due(failedAt, now + 1000), false, 'not again at once');
  assert.equal(due(failedAt, now + TOP_UP_RETRY_MS), true, 'asked again 20 s later');
  failedAt = topUpFailedAt(nothing, now + TOP_UP_RETRY_MS);
  assert.equal(due(failedAt, now + 10 * TOP_UP_RETRY_MS), false, 'the server found nothing more: the Radio plays out what it has');
});

test('the player wires the retry: recorded on failure, checked on status updates and the progress timer, reset with the radio', () => {
  // The provider needs React Native, so the wiring is read from its source (the decisions above are the pure helpers).
  const music = readFileSync(new URL('../src/state/music.tsx', import.meta.url), 'utf8');
  assert.match(music, /\.catch\(\(e: unknown\) => \{\s*(\/\/[^\n]*\n\s*)*if \(stRef\.current\.radio === radio\) topUpFailedAtRef\.current = topUpFailedAt\(e, Date\.now\(\)\);/, 'a failed top-up of the running radio is recorded');
  assert.match(music, /topUpDue\(\{ remaining: st\.queue\.length - st\.index - 1, lowWater: RADIO_LOW_WATER,/);
  assert.match(music, /p\.addListener\('playbackStatusUpdate', \(\) => \{[^}]*topUpRetryRef\.current\(\);/, 'checked on status updates');
  assert.match(music, /report\('playing'\);\s*topUpRetryRef\.current\(\);/, 'and by the foreground progress timer');
  assert.match(music, /\}, \[radio, queue, index, api, seedAnalyses, topUpTick, isParked\]\);/, 'a retry runs the top-up effect again');
  // A failure time from an earlier radio never carries over: reset when a radio starts, and when Play or Stop ends it.
  assert.match(music, /setRepeat\('off'\);\s*topUpFailedAtRef\.current = null;\s*setRadio\(\{ label, random \}\);/, 'radio start');
  assert.equal((music.match(/setRadio\(null\);\s*topUpFailedAtRef\.current = null;/g) ?? []).length, 2, 'Play and Stop');
});
