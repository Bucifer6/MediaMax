// Unit tests for src/state/downloadScope.ts: downloads and the offline sync queue are per user / profile and server.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { afterSync, belongsTo, claimerFor, claimUnowned, legacyGone, claimUnownedSync, ownedBy, ownerOf, queueSync, recordKey, sameOwner, serverUsage, syncBatch, toWire } from '../src/state/downloadScope.ts';
import { DEFAULT_SMART_SETTINGS, smartActions } from '../src/state/smartDownloads.ts';

const parent = { serverId: 's1', userId: 'parent' };
const kids = { serverId: 's1', userId: 'kids' };
const other = { serverId: 's2', userId: 'parent' };
const rec = (id, owner, o = {}) => ({ id, serverId: owner.serverId, userId: owner.userId, state: 'done', bytes: 1, total: 1, createdAt: '2026-01-01T00:00:00Z', item: { type: 'movie' }, positionMs: 0, ...o });

test('another profile neither sees nor gets the previous user\'s downloads', () => {
  const records = [rec('movie-r', parent), rec('cartoon', kids), rec('movie-x', other)];
  assert.deepEqual(ownedBy(records, parent).map((r) => r.id), ['movie-r']);
  assert.deepEqual(ownedBy(records, kids).map((r) => r.id), ['cartoon']);
  assert.deepEqual(ownedBy(records, null), [], 'signed out: nothing');
  assert.equal(belongsTo(records[0], kids), false);
  assert.equal(belongsTo({ serverId: 's1' }, parent), false, 'unclaimed records belong to nobody yet');
  // Switching back shows them again.
  assert.deepEqual(ownedBy(records, { ...parent }).map((r) => r.id), ['movie-r']);
});

test('the same item downloaded by two profiles stays two records', () => {
  assert.notEqual(recordKey(rec('cartoon', parent)), recordKey(rec('cartoon', kids)));
  assert.notEqual(recordKey(rec('cartoon', parent)), recordKey(rec('cartoon', other)));
  assert.equal(recordKey(rec('cartoon', parent)), recordKey(rec('cartoon', { ...parent })));
});

test('owners', () => {
  assert.equal(ownerOf('s1', null), null);
  assert.equal(ownerOf(null, 'u'), null);
  assert.deepEqual(ownerOf('s1', 'u'), { serverId: 's1', userId: 'u' });
  assert.equal(sameOwner(parent, { ...parent }), true);
  assert.equal(sameOwner(parent, kids), false);
  assert.equal(sameOwner(null, null), false);
});

test('first run: old records of the server go to the user signed in, other servers wait', () => {
  const legacy = [{ id: 'a', serverId: 's1' }, { id: 'b', serverId: 's2' }, rec('c', kids)];
  const claimed = claimUnowned(legacy, parent);
  assert.deepEqual(claimed.map((r) => [r.id, r.userId ?? null]), [['a', 'parent'], ['b', null], ['c', 'kids']]);
  assert.equal(claimUnowned(claimed, parent), null, 'nothing left to claim');
  assert.deepEqual(claimUnowned(claimed, other).map((r) => [r.id, r.userId ?? null]), [['a', 'parent'], ['b', 'parent'], ['c', 'kids']]);
});

test('first run: old sync entries follow their download\'s server', () => {
  const records = [rec('here', parent), { id: 'there', serverId: 's2' }];
  const queue = [
    { itemId: 'here', positionMs: 5, at: '2026-01-01T00:00:00Z' },
    { itemId: 'there', positionMs: 6, at: '2026-01-01T00:00:00Z' },
    { itemId: 'deleted', played: true, at: '2026-01-01T00:00:00Z' },
    { itemId: 'kid', played: true, at: '2026-01-01T00:00:00Z', serverId: 's1', userId: 'kids' },
  ];
  const next = claimUnownedSync(queue, records, parent);
  assert.deepEqual(next.map((q) => [q.itemId, q.serverId ?? null, q.userId ?? null]), [
    ['here', 's1', 'parent'],
    ['there', 's2', null],
    ['deleted', 's1', 'parent'],
    ['kid', 's1', 'kids'],
  ]);
  // Later, on server 2, the waiting entry is claimed by its user.
  const later = claimUnownedSync(next, records, other);
  assert.deepEqual(later.find((q) => q.itemId === 'there'), { itemId: 'there', positionMs: 6, at: '2026-01-01T00:00:00Z', serverId: 's2', userId: 'parent' });
  assert.equal(claimUnownedSync(later, records, parent), null);
});

test('sync queue: one entry per item and user', () => {
  let q = [];
  q = queueSync(q, { itemId: 'ep', positionMs: 100, at: '1', ...parent });
  q = queueSync(q, { itemId: 'ep', positionMs: 200, at: '2', ...kids });
  q = queueSync(q, { itemId: 'ep', positionMs: 300, at: '3', ...parent });
  assert.equal(q.length, 2);
  assert.equal(q.find((x) => x.userId === 'parent').positionMs, 300);
  assert.equal(q.find((x) => x.userId === 'kids').positionMs, 200);
});

test('flush: only the active user\'s entries, including items whose download is gone', () => {
  const queue = [
    { itemId: 'watched-and-deleted', played: true, at: '1', ...parent },
    { itemId: 'kids-progress', positionMs: 42, at: '2', ...kids },
    { itemId: 'other-server', positionMs: 7, at: '3', ...other },
    { itemId: 'unclaimed', positionMs: 1, at: '4' },
  ];
  const batch = syncBatch(queue, parent);
  assert.deepEqual(batch.map((q) => q.itemId), ['watched-and-deleted'], 'no record needed, and never another user\'s');
  assert.deepEqual(syncBatch(queue, kids).map((q) => q.itemId), ['kids-progress']);
  assert.deepEqual(syncBatch(queue, null), []);
  assert.deepEqual(toWire(batch[0]), { itemId: 'watched-and-deleted', played: true, at: '1' }, 'owner fields are not sent');
  // Sent and applied: dropped. The other users' entries keep waiting for them.
  const left = afterSync(queue, batch, { applied: ['watched-and-deleted'], skipped: [] });
  assert.deepEqual(left.map((q) => q.itemId), ['kids-progress', 'other-server', 'unclaimed']);
});

test('flush: an entry changed while the request was in flight stays queued', () => {
  const sent = { itemId: 'ep', positionMs: 10, at: '1', ...parent };
  let queue = [sent];
  const batch = syncBatch(queue, parent);
  queue = queueSync(queue, { itemId: 'ep', positionMs: 20, at: '2', ...parent });
  const left = afterSync(queue, batch, { applied: ['ep'], skipped: [] });
  assert.deepEqual(left.map((q) => q.positionMs), [20]);
  // Another user's entry for the same item id is not touched by this user's result.
  const both = [sent, { itemId: 'ep', positionMs: 5, at: '1', ...kids }];
  assert.deepEqual(afterSync(both, [sent], { applied: [], skipped: ['ep'] }).map((q) => q.userId), ['kids']);
});

test('a Kids profile\'s plan never deletes the parent\'s downloads', () => {
  const all = [rec('movie-r', parent), rec('cartoon', kids)];
  // The server answers "gone" for what the Kids profile cannot see — only its own records are planned.
  const plan = { rules: [], want: [], have: [], remove: [{ itemId: 'movie-r', reason: 'gone' }, { itemId: 'cartoon', reason: 'gone' }], generatedAt: '' };
  const a = smartActions({ records: ownedBy(all, kids), plan, settings: DEFAULT_SMART_SETTINGS, cond: { online: true, wifi: true, charging: false } });
  assert.deepEqual(a.remove.map((x) => x.id), ['cartoon']);
});

test('upgrade on a tablet last used by a Kids profile: nothing is claimed until the account owner\'s side signs in', () => {
  const legacy = [{ id: 'movie-r', serverId: 's1', item: { type: 'movie' } }, { id: 'cartoon', serverId: 's1', item: { type: 'movie' } }];
  const queue = [{ itemId: 'movie-r', positionMs: 5, at: '1' }];
  const kidsUser = { id: 'kids', parentUserId: 'parent', isKids: true, maxContentRating: 'PG' };
  const teenUser = { id: 'teen', parentUserId: 'parent', isKids: false, maxContentRating: 'PG-13' };
  // Kids (or any rating-limited profile) seen first: no claim at all, so it sees nothing and its plan cannot delete them.
  assert.equal(claimerFor(kidsUser, 's1'), null);
  assert.equal(claimerFor(teenUser, 's1'), null);
  assert.deepEqual(ownedBy(legacy, { serverId: 's1', userId: 'kids' }), []);
  // An unrestricted profile of the account claims them for the account owner, not for itself.
  const spouse = claimerFor({ id: 'spouse', parentUserId: 'parent' }, 's1');
  assert.deepEqual(spouse, { serverId: 's1', userId: 'parent' });
  const claimed = claimUnowned(legacy, spouse);
  assert.deepEqual(claimed.map((r) => [r.userId, r.legacy]), [['parent', true], ['parent', true]]);
  assert.deepEqual(ownedBy(claimed, { serverId: 's1', userId: 'kids' }), [], 'still invisible to Kids');
  assert.equal(claimUnownedSync(queue, legacy, spouse)[0].userId, 'parent');
  // The owner themselves.
  assert.deepEqual(claimerFor({ id: 'parent' }, 's1'), { serverId: 's1', userId: 'parent' });
  assert.equal(claimerFor(null, 's1'), null);
  assert.equal(claimerFor({ id: 'parent' }, null), null);
});

test('removing a saved server: what it would delete is shown first (connect.tsx)', () => {
  const records = [
    rec('a', parent, { bytes: 1000 }),
    rec('b', kids, { bytes: 500 }),
    rec('c', parent, { state: 'downloading', bytes: 200 }),
    rec('d', other, { bytes: 9000 }),
  ];
  // Every user's downloads on that server; only finished files count as space.
  assert.deepEqual(serverUsage(records, [], 's1'), { count: 3, bytes: 1500, unsent: false });
  assert.deepEqual(serverUsage(records, [{ itemId: 'x', serverId: 's1', userId: 'kids', at: '2026-01-01T00:00:00Z' }], 's1').unsent, true, 'queued offline changes');
  assert.equal(serverUsage([rec('e', parent, { pendingSync: true })], [], 's1').unsent, true, 'records from before the queue');
  assert.deepEqual(serverUsage(records, [{ itemId: 'x', serverId: 's2', userId: 'parent', at: '2026-01-01T00:00:00Z' }], 's3'), { count: 0, bytes: 0, unsent: false });
});

test('a migrated download the server calls "gone" is hidden, never deleted', () => {
  const records = [{ id: 'old', legacy: true }, { id: 'new' }];
  const remove = [{ id: 'old', reason: 'gone' }, { id: 'new', reason: 'gone' }, { id: 'old', reason: 'watched' }];
  assert.deepEqual(legacyGone(records, remove), { remove: ['new', 'old'], hide: ['old'] });
});

test('withLibraryIds stores a looked-up library only on the owner\'s downloads that had none', async () => {
  const { withLibraryIds } = await import('../src/state/downloadScope.ts');
  const me = { serverId: 's1', userId: 'u1' };
  const r = (id, userId, libraryId, serverId = 's1') => ({ id, serverId, userId, item: { id, libraryId } });
  const records = [r('a', 'u1', undefined), r('b', 'u1', 'kept'), r('a', 'u2', undefined), r('a', 'u1', null, 's2'), r('c', 'u1', null)];
  const next = withLibraryIds(records, { a: 'm', b: 'new', c: 'v' }, me);
  assert.deepEqual(next.map((x) => x.item.libraryId), ['m', 'kept', undefined, null, 'v']);
  assert.equal(next[1], records[1]);
  assert.equal(next[2], records[2]);
  assert.equal(withLibraryIds(records, { b: 'new', z: 'm' }, me), null);
  assert.equal(withLibraryIds(records, { a: 'm' }, null), null);
});
