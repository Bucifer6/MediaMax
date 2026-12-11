// A 401 signs the device out only when the refused session is still the current one (run: npm test -w web).
// Regression: an answer to a request sent before a profile switch or a new sign-in threw the new session away, which
// on the LG TV app looked like being logged out.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map<string, string>();
const events: string[] = [];
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
  window: { dispatchEvent: (e: Event) => void events.push(e.type) },
  CustomEvent: class extends Event {},
});
const { http, request, upload, setToken, getToken } = await import('../src/api/client.ts');

/** A fetch that answers 401 once `release()` is called, so the token can change while the request is in flight. */
function slow401() {
  let release!: () => void;
  const answered = new Promise<void>((r) => (release = r));
  globalThis.fetch = (async () => {
    await answered;
    return new Response(JSON.stringify({ error: 'unauthorized', message: 'Sign in' }), { status: 401, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return release;
}

test('a 401 for the current session signs out', async () => {
  events.length = 0;
  setToken('old');
  const release = slow401();
  const req = http.get('/home');
  release();
  await assert.rejects(req, { status: 401 });
  assert.deepEqual(events, ['mm:unauthorized']);
});

test('a 401 for a session already replaced keeps the new one', async () => {
  events.length = 0;
  setToken('old');
  const release = slow401();
  const req = http.get('/home');
  setToken('new'); // a profile switch answered first
  release();
  await assert.rejects(req, { status: 401 });
  assert.deepEqual(events, []);
  assert.equal(getToken(), 'new');
});

test('a 401 for a request sent signed out keeps a sign-in made meanwhile', async () => {
  events.length = 0;
  setToken(null);
  const release = slow401();
  const req = http.get('/home');
  setToken('fresh');
  release();
  await assert.rejects(req, { status: 401 });
  assert.deepEqual(events, []);
  assert.equal(getToken(), 'fresh');
});

test('an upload follows the same rule', async () => {
  events.length = 0;
  setToken('old');
  let release = slow401();
  let req = upload('/me/avatar', new Blob(['x']));
  setToken('new');
  release();
  await assert.rejects(req, { status: 401 });
  assert.deepEqual(events, []);
  release = slow401();
  req = upload('/me/avatar', new Blob(['x']));
  release();
  await assert.rejects(req, { status: 401 });
  assert.deepEqual(events, ['mm:unauthorized']);
});

test('a quiet request (silent401) never signs out', async () => {
  events.length = 0;
  setToken('old');
  const release = slow401();
  const req = request('GET', '/auth/me', { silent401: true });
  release();
  await assert.rejects(req, { status: 401 });
  assert.deepEqual(events, []);
});
