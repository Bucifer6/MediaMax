// A failed Mix top-up is asked again (src/player/topUp.ts), and how the player wires it. Run: npm test in apps/mobile.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOP_UP_RETRY_MS, topUpDue } from '../src/player/topUp.ts';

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
  assert.equal(due({ remaining: 4, lowWater: 5 }), true, 'other Mix sources use their own low-water mark');
  assert.equal(due({ failedAt: now - 3000, retryMs: 2000 }), true);
  // Wired into the player: a failure is recorded, player status updates (which run in the background too) and the
  // foreground progress timer check it, and a due retry runs the top-up effect again.
  const music = readFileSync(new URL('../src/state/music.tsx', import.meta.url), 'utf8');
  assert.match(music, /\.catch\(\(\) => \{\s*\/\/[^\n]*\n\s*topUpFailedAtRef\.current = Date\.now\(\);/, 'a failed top-up is recorded');
  assert.match(music, /topUpDue\(\{ remaining: st\.queue\.length - st\.index - 1, lowWater: MIX_LOW_WATER,/);
  assert.match(music, /p\.addListener\('playbackStatusUpdate', \(\) => \{[^}]*topUpRetryRef\.current\(\);/, 'checked on status updates');
  assert.match(music, /report\('playing'\);\s*topUpRetryRef\.current\(\);/, 'and by the foreground progress timer');
  assert.match(music, /\}, \[mixSession, endless, queue, index, mixStyle, api, seedAnalyses, topUpTick\]\);/, 'a retry runs the top-up effect again');
});
