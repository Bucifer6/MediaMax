import { test } from 'node:test';
import assert from 'node:assert/strict';
import { movieStartGuard } from '../src/player/movieStart.ts';

test('ignore stale events and a placeholder zero, then correct a live-edge start once', () => {
  for (const seconds of [60, 480]) {
    const check = movieStartGuard(true, 0);
    assert.equal(check(false, 90), 'wait');
    assert.equal(check(true, 0), 'wait');
    assert.equal(check(true, seconds), 'rewind');
    assert.equal(check(true, seconds), 'done');
  }
});

test('a server-offset remux resumes from its first frame, other timelines keep their own seek', () => {
  assert.equal(movieStartGuard(true, 95000, 95000)(true, 60), 'rewind');
  assert.equal(movieStartGuard(true, 95000, 0), null);
  assert.equal(movieStartGuard(false, 0), null);
  assert.equal(movieStartGuard(true, null)(true, 0.5), 'done');
});
