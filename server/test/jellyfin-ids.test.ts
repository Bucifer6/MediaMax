/** Jellyfin apps: Vibe id <-> Jellyfin GUID mapping and tick conversion. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { toGuid, fromGuid, vibeIdOf, serverGuid, pruneJellyfinIds } = await import('../src/services/jellyfin/ids.ts');
const { msToTicks, ticksToMs } = await import('../src/services/jellyfin/ticks.ts');

test('same object, same GUID; lowercase 32-hex', () => {
  const g = toGuid('item', 'abcDEF123_-xyz12');
  assert.match(g, /^[0-9a-f]{32}$/);
  assert.equal(toGuid('item', 'abcDEF123_-xyz12'), g);
  assert.notEqual(toGuid('media', 'abcDEF123_-xyz12'), g);
});

test('dashed / upper-case input resolves (Review Focus 1)', () => {
  const g = toGuid('library', 'lib1');
  const dashed = `${g.slice(0, 8)}-${g.slice(8, 12)}-${g.slice(12, 16)}-${g.slice(16, 20)}-${g.slice(20)}`.toUpperCase();
  assert.deepEqual(fromGuid(dashed), { kind: 'library', vibeId: 'lib1' });
  assert.equal(vibeIdOf(dashed, 'item'), null);
  assert.equal(vibeIdOf(dashed, 'library'), 'lib1');
  assert.equal(fromGuid('not-a-guid'), null);
  assert.equal(fromGuid('0'.repeat(32)), null);
  assert.equal(fromGuid(null), null);
  assert.equal(fromGuid(undefined), null);
});

test('names are case-sensitive vibe ids for people', () => {
  assert.notEqual(toGuid('person', 'Tom Hanks'), toGuid('person', 'tom hanks'));
});

test('prune removes rows for deleted items only', () => {
  const now = new Date().toISOString();
  db.insert('libraries', { id: 'L', name: 'M', type: 'movies', paths: '[]', created_at: now });
  db.insert('items', { id: 'keep', library_id: 'L', type: 'movie', title: 'A', sort_title: 'a', added_at: now, updated_at: now });
  pruneJellyfinIds(); // earlier tests mapped ids that have no Vibe row
  toGuid('item', 'keep');
  const gone = toGuid('item', 'gone');
  toGuid('genre', 'Drama');
  assert.equal(pruneJellyfinIds(), 1);
  assert.equal(fromGuid(gone), null, 'cache entry dropped too');
  assert.ok(fromGuid(toGuid('genre', 'Drama')));
  assert.ok(fromGuid(toGuid('item', 'keep')));
});

test('serverGuid is stable', () => {
  assert.match(serverGuid(), /^[0-9a-f]{32}$/);
  assert.equal(serverGuid(), serverGuid());
});

test('ticks', () => {
  assert.equal(msToTicks(1500), 15_000_000);
  assert.equal(msToTicks(null), undefined);
  assert.equal(ticksToMs('15000000'), 1500);
  assert.equal(ticksToMs(15_000_000), 1500);
  assert.equal(ticksToMs('x'), undefined);
});
