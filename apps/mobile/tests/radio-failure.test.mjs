// Why a library radio could not start (src/player/radioFailure.ts, used by startRadio / playRandom in
// src/state/music.tsx): "nothing matched" is left to the caller's translated text, real failures keep their reason.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ApiError } from '../src/api/client.ts';
import { syncLocale } from '../src/i18n/index.ts';
import { radioFailure } from '../src/player/radioFailure.ts';

test('the server finding no music for the choices is not a failure: the caller shows its own, translated, text', () => {
  assert.equal(radioFailure(new ApiError(400, 'bad_request', 'No music matches those filters')), null);
});

test('real failures keep their own message', () => {
  assert.equal(radioFailure(new ApiError(400, 'bad_request', 'Seed item not found')), 'Seed item not found');
  assert.equal(radioFailure(new ApiError(503, 'unavailable', 'Server is busy')), 'Server is busy');
  // Only the 400 answer means "nothing matched".
  assert.equal(radioFailure(new ApiError(500, 'internal', 'No music matches those filters')), 'No music matches those filters');
  assert.equal(radioFailure(new TypeError('Network request failed')), 'Network request failed');
});

test('a failure without a message gets a translated one', () => {
  syncLocale('en');
  assert.equal(radioFailure('boom'), 'Could not start the mix');
  assert.equal(radioFailure(new Error('')), 'Could not start the mix');
  syncLocale('ro');
  assert.equal(radioFailure(undefined), 'Mixul nu a putut porni');
  syncLocale('en');
});

test('wiring: radio and random play return false without onError when nothing matched', () => {
  const src = readFileSync(new URL('../src/state/music.tsx', import.meta.url), 'utf8');
  const starts = src.match(/const message = radioFailure\(e\);\s*if \(message == null\) return false;\s*if \(opts\.onError\) opts\.onError\(message\);/g) ?? [];
  assert.equal(starts.length, 2, 'startRadio and playRandom');
});
