// Cast session suspends (src/cast/suspend.ts, used by CastProvider in src/cast/index.tsx).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { keepThroughSuspend, resumedSession } from '../src/cast/suspend.ts';

test('iOS backgrounding suspends the session but the receiver plays on: still casting', () => {
  // Locking the phone or switching apps: the film / song must stay on the TV, not come back to the phone paused.
  assert.equal(keepThroughSuspend('ios', 'background'), true);
  assert.equal(keepThroughSuspend('ios', 'inactive'), true);
  // In the foreground a suspend means the connection dropped; Android reports no failed resume, so it is a disconnect.
  assert.equal(keepThroughSuspend('ios', 'active'), false);
  assert.equal(keepThroughSuspend('android', 'background'), false);
  assert.equal(keepThroughSuspend('android', 'active'), false);
});

test('the same session resumed keeps its object (nothing reloads); another session replaces it', () => {
  const a = { id: 's1' };
  assert.equal(resumedSession(a, { id: 's1' }), a);
  const b = { id: 's2' };
  assert.equal(resumedSession(a, b), b);
  assert.equal(resumedSession(null, b), b);
  const noId = {};
  assert.equal(resumedSession({}, noId), noId);
});

test('CastProvider only drops a suspended session when it may not be kept', () => {
  const src = readFileSync(new URL('../src/cast/index.tsx', import.meta.url), 'utf8');
  assert.match(src, /sm\.onSessionSuspended\(\(\) => \{\s*if \(!keepThroughSuspend\(Platform\.OS, AppState\.currentState\)\) setSession\(null\);\s*\}\)/);
  assert.match(src, /sm\.onSessionResumed\(\(s\) => setSession\(\(prev\) => resumedSession\(prev, s\)\)\)/);
  assert.match(src, /sm\.onSessionEnded\(\(\) => setSession\(null\)\)/);
});
