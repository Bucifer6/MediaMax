// TV code countdowns (run: npm test in apps/mobile): a TV clock minutes off neither shows 0:00 at once nor asks for
// new pairing codes in a loop (app/pair-phone.tsx).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAIR_CODE_TTL_MS, codeDeadline } from '../src/utils/codeDeadline.ts';

const now = Date.parse('2026-12-12T12:00:00Z');
const iso = (ms) => new Date(ms).toISOString();

test('a right clock counts down to the server\'s expiry', () => {
  assert.equal(codeDeadline(iso(now + 4 * 60_000), now), now + 4 * 60_000);
  assert.equal(codeDeadline(iso(now + PAIR_CODE_TTL_MS), now), now + PAIR_CODE_TTL_MS);
});

test('a TV clock ahead of the server: the new code still gets its lifetime, not 0:00 and another request', () => {
  // The server says "expires 12:05"; the TV thinks it is already 12:07.
  const tvNow = now + 7 * 60_000;
  const deadline = codeDeadline(iso(now + PAIR_CODE_TTL_MS), tvNow);
  assert.equal(deadline, tvNow + PAIR_CODE_TTL_MS);
  assert.ok(deadline > tvNow, 'not expired on arrival');
});

test('a TV clock behind the server: the code is replaced when the server drops it, not minutes later', () => {
  const tvNow = now - 30 * 60_000;
  assert.equal(codeDeadline(iso(now + PAIR_CODE_TTL_MS), tvNow), tvNow + PAIR_CODE_TTL_MS);
});

test('an unreadable expiry counts the usual lifetime', () => {
  assert.equal(codeDeadline('soon', now), now + PAIR_CODE_TTL_MS);
});
