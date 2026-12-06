// Offline session reconnect backoff (src/state/reconnect.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OFFLINE_RETRY_MS, offlineRetryDelay } from '../src/state/reconnect.ts';

test('offline reconnect: quick first attempts, then capped at the last step', () => {
  assert.equal(offlineRetryDelay(0), OFFLINE_RETRY_MS[0]);
  assert.ok(offlineRetryDelay(0) <= 5000, 'a TV whose Wi-Fi comes up late reconnects within seconds');
  for (let i = 1; i < OFFLINE_RETRY_MS.length; i++) assert.ok(offlineRetryDelay(i) >= offlineRetryDelay(i - 1));
  assert.equal(offlineRetryDelay(99), OFFLINE_RETRY_MS[OFFLINE_RETRY_MS.length - 1]);
  assert.equal(offlineRetryDelay(-1), OFFLINE_RETRY_MS[0]);
});
