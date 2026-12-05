// Live TV: each profile arranges the channel order for itself; other profiles keep the server's order.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const live = await import('../src/services/livetv/livetv.ts');
const { createUser, getUser } = await import('../src/services/auth.ts');

const now = new Date().toISOString();
db.insert('live_sources', { id: 'ord-src', name: 'Order IPTV', type: 'm3u', url: 'http://127.0.0.1:9/x.m3u', enabled: 1, proxy_streams: 1, import_vod: 0, import_series: 0, refresh_hours: 12, created_at: now });
for (let i = 1; i <= 5; i++) {
  db.insert('channels', { id: `ord${i}`, source_id: 'ord-src', remote_id: String(i), number: i, name: `Order ${i}`, stream_url: `http://127.0.0.1:9/${i}.ts`, hidden: 0, custom: '{}', sort_order: i });
}
const a = getUser((await createUser({ username: 'ord-a', password: 'pass1234', isAdmin: true })).id)!;
const b = getUser((await createUser({ username: 'ord-b', password: 'pass1234', isAdmin: true })).id)!;
const ids = (u: typeof a) => live.listChannels(u, { sourceId: 'ord-src', withEpg: false }).items.map((c) => c.id);

test('a profile\'s order comes first, the rest follow the server numbers; other profiles are unaffected', () => {
  assert.deepEqual(ids(a), ['ord1', 'ord2', 'ord3', 'ord4', 'ord5']);
  const saved = live.setChannelOrder(a, ['ord4', 'ord2', 'nope', 'ord4', 42]);
  assert.deepEqual(saved.channelIds, ['ord4', 'ord2'], 'unknown ids and repeats are skipped');
  assert.deepEqual(live.channelOrder(a).channelIds, ['ord4', 'ord2']);
  assert.deepEqual(ids(a), ['ord4', 'ord2', 'ord1', 'ord3', 'ord5']);
  assert.deepEqual(ids(b), ['ord1', 'ord2', 'ord3', 'ord4', 'ord5']);
  // The guide follows the same order.
  assert.deepEqual(live.guide(a, { sourceId: 'ord-src' }).channels.map((c) => c.id).slice(0, 2), ['ord4', 'ord2']);
});

test('an empty list goes back to the server order; junk is refused', () => {
  live.setChannelOrder(a, []);
  assert.deepEqual(ids(a), ['ord1', 'ord2', 'ord3', 'ord4', 'ord5']);
  assert.throws(() => live.setChannelOrder(a, 'ord1'), /list/);
});
