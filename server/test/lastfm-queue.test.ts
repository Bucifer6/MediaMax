// Last.fm scrobbles that can't be sent (an error page, no connection, Last.fm busy) wait and go later in batches,
// oldest first; one Last.fm refuses for good is dropped.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { createUser } = await import('../src/services/auth.ts');
const { updateSettings } = await import('../src/services/settings.ts');
const lastfm = await import('../src/services/lastfm.ts');
const scrobble = await import('../src/services/scrobble.ts');

updateSettings({ lastfm: { apiKey: 'key', sharedSecret: 'secret' } } as any);
const u = await createUser({ username: 'lfq', password: 'pw-123456' });
db.run('INSERT INTO lastfm_accounts (user_id, session_key, username, scrobble) VALUES (?, ?, ?, 1)', u.id, 'sk-1', 'lfq');
const now = new Date().toISOString();
db.insert('libraries', { id: 'lfq-lib', name: 'Music', type: 'music', paths: '[]', created_at: now });
db.insert('items', { id: 'lfq-artist', library_id: 'lfq-lib', type: 'artist', title: 'Band', sort_title: 'band', added_at: now, updated_at: now });
for (const n of [1, 2, 3]) {
  db.insert('items', { id: `lfq-${n}`, library_id: 'lfq-lib', type: 'track', title: `Song ${n}`, sort_title: `song ${n}`, grandparent_id: 'lfq-artist', duration_ms: 200000, added_at: now, updated_at: now });
}
lastfm.initLastfm();

type Answer = { status: number; body: string };
let answer: Answer = { status: 200, body: '{}' };
const calls: URLSearchParams[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (_url: string, init?: RequestInit) => {
  calls.push(new URLSearchParams(String(init?.body ?? '')));
  return new Response(answer.body, { status: answer.status, headers: { 'Content-Type': answer.body.startsWith('{') ? 'application/json' : 'text/html' } });
}) as typeof fetch;
after(() => (globalThis.fetch = realFetch));

const waiting = () => db.get<{ n: number }>('SELECT COUNT(*) n FROM lastfm_queue WHERE user_id = ?', u.id)!.n;
const listen = (n: number, at: number) => scrobble.dispatchListen(u.id, `lfq-${n}`, at, 200000);
const scrobbles = (p: URLSearchParams) => [...p.keys()].filter((k) => /^track(\[\d+\])?$/.test(k)).map((k) => p.get(k));

test('an error page or Last.fm being down keeps the scrobble; the next ones queue behind it and all go in one batch', async () => {
  const t1 = Date.now() - 3600_000;
  answer = { status: 503, body: '<html>Service Unavailable</html>' };
  await listen(1, t1);
  assert.equal(waiting(), 1, 'a 503 page is not a scrobble taken');
  answer = { status: 200, body: JSON.stringify({ error: 16, message: 'The service is temporarily unavailable' }) };
  await listen(2, t1 + 300_000);
  await lastfm.flushLastfm(u.id);
  assert.equal(waiting(), 2);
  answer = { status: 200, body: JSON.stringify({ scrobbles: { '@attr': { accepted: 3, ignored: 0 } } }) };
  calls.length = 0;
  await listen(3, t1 + 600_000);
  await lastfm.flushLastfm(u.id);
  assert.equal(waiting(), 0);
  const batch = calls.find((c) => c.get('track[0]'));
  assert.ok(batch, 'sent as a batch');
  assert.deepEqual(scrobbles(batch!), ['Song 1', 'Song 2', 'Song 3']);
  assert.equal(batch!.get('timestamp[0]'), String(Math.floor(t1 / 1000)));
  assert.equal(batch!.get('sk'), 'sk-1');
});

test('a scrobble Last.fm refuses for good is not kept; one more than 14 days old is dropped unsent', async () => {
  answer = { status: 200, body: JSON.stringify({ error: 6, message: 'Invalid parameters' }) };
  await listen(1, Date.now() - 60_000);
  assert.equal(waiting(), 0);
  answer = { status: 503, body: 'down' };
  await listen(2, Date.now() - 15 * 86400_000);
  assert.equal(waiting(), 1);
  answer = { status: 200, body: '{"scrobbles":{}}' };
  calls.length = 0;
  assert.equal(await lastfm.flushLastfm(u.id), 0);
  assert.equal(waiting(), 0);
  assert.equal(calls.length, 0);
});

test('disconnecting drops the waiting scrobbles', async () => {
  answer = { status: 502, body: 'bad gateway' };
  await listen(3, Date.now() - 60_000);
  assert.equal(waiting(), 1);
  lastfm.disconnectLastfm(u.id);
  assert.equal(waiting(), 0);
});
