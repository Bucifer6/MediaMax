// useQuery invalidation fan-out (src/api/queryCache.ts): mounted hooks refetch after a mutation, batched and deduped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cache, invalidate, sharedFetch, subscribe } from '../src/api/queryCache.ts';

const tick = () => new Promise((r) => setTimeout(r, 5));

test('invalidate drops matching cache entries (substring match, as before)', () => {
  cache.clear();
  cache.set('s:u:playlists', { data: 1, at: 0 });
  cache.set('s:u:item:1', { data: 2, at: 0 });
  invalidate('playlists');
  assert.deepEqual([...cache.keys()], ['s:u:item:1']);
});

test('mounted subscribers with a matching key are notified once per batch', async () => {
  const calls = [];
  const offA = subscribe('s:u:playlists', () => calls.push('a'));
  const offB = subscribe('s:u:home', () => calls.push('b'));
  const offC = subscribe('s:u:item:9', () => calls.push('c'));
  invalidate('playlists');
  invalidate('playlists');
  invalidate('home');
  assert.deepEqual(calls, [], 'notification is deferred to the next tick');
  await tick();
  assert.deepEqual(calls.sort(), ['a', 'b']);
  offA();
  offB();
  offC();
});

test('unsubscribed hooks are not notified, even if an invalidation was already pending', async () => {
  let n = 0;
  const off = subscribe('s:u:playlists', () => n++);
  invalidate('playlists');
  off();
  await tick();
  invalidate('playlists');
  await tick();
  assert.equal(n, 0);
});

test('a throwing listener does not stop the others', async () => {
  let ok = 0;
  const off1 = subscribe('k:x', () => {
    throw new Error('boom');
  });
  const off2 = subscribe('k:x', () => ok++);
  invalidate('k:x');
  await tick();
  assert.equal(ok, 1);
  off1();
  off2();
});

test('sharedFetch dedupes concurrent requests for the same key', async () => {
  let started = 0;
  const start = () => {
    started++;
    return new Promise((r) => setTimeout(() => r(started), 1));
  };
  const [a, b] = await Promise.all([sharedFetch('k1', start), sharedFetch('k1', start)]);
  assert.equal(started, 1);
  assert.equal(a, b);
  await sharedFetch('k1', start);
  assert.equal(started, 2, 'a finished request is not reused');
});

test('an invalidation forces a fresh request instead of joining one that started before it', async () => {
  let started = 0;
  const start = () => {
    started++;
    return new Promise((r) => setTimeout(() => r(started), 2));
  };
  const first = sharedFetch('s:u:playlists', start);
  invalidate('playlists');
  const second = sharedFetch('s:u:playlists', start);
  assert.notEqual(first, second);
  assert.equal(started, 2);
  await Promise.all([first, second]);
});
