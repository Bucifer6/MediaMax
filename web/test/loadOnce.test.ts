// The hls.js chunk loader (player/engine.ts loadOnce): one download shared by every caller, and a failed download is
// tried again by the next playback instead of failing every playback until the page is reloaded (QA, 2026-12-11).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadOnce } from '../src/player/engine.ts';

test('callers share one load while it is in flight and after it succeeds', async () => {
  let calls = 0;
  const load = loadOnce(async () => {
    calls++;
    return 'hls';
  });
  assert.deepEqual(await Promise.all([load(), load()]), ['hls', 'hls']);
  assert.equal(await load(), 'hls');
  assert.equal(calls, 1);
});

test('a failed load is tried again by the next call', async () => {
  let calls = 0;
  const load = loadOnce(async () => {
    calls++;
    if (calls === 1) throw new Error('chunk failed to download');
    return 'hls';
  });
  await assert.rejects(load(), /chunk failed/);
  assert.equal(await load(), 'hls', 'the second playback downloads again and plays');
  assert.equal(calls, 2);
  assert.equal(await load(), 'hls');
  assert.equal(calls, 2, 'and keeps the good result');
});

test('callers waiting on a load that fails all see the error, and the next call tries again', async () => {
  let calls = 0;
  let fail!: (e: Error) => void;
  const load = loadOnce(() => {
    calls++;
    return calls === 1 ? new Promise<string>((_, reject) => (fail = reject)) : Promise.resolve('hls');
  });
  const a = load();
  const b = load();
  fail(new Error('offline'));
  await assert.rejects(a, /offline/);
  await assert.rejects(b, /offline/);
  assert.equal(await load(), 'hls');
  assert.equal(calls, 2);
});
