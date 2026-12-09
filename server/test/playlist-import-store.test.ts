// Playlist transfer: what an import remembers (for re-import top-ups), the last job per user, and the admin settings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PlaylistImportJob } from '@mediamax/shared';

const { db } = await import('../src/db.ts');
const auth = await import('../src/services/auth.ts');
const { getSettings, publicSettings, updateSettings, SECRET_MASK } = await import('../src/services/settings.ts');
const store = await import('../src/services/playlistImport/store.ts');

const now = new Date().toISOString();
const playlist = (id: string, owner: string) =>
  db.insert('items', { id, library_id: null, type: 'playlist', title: id, sort_title: id, added_at: now, updated_at: now, owner_id: owner });

const ana = await auth.createUser({ username: 'pistore-ana', password: 'pass1234' });
const bob = await auth.createUser({ username: 'pistore-bob', password: 'pass1234' });

test('recordImport then findImport; a deleted playlist reads as not imported', () => {
  playlist('pl-1', ana.id);
  const id = store.recordImport(ana.id, 'spotify', 'sp-1', 'pl-1');
  assert.deepEqual(store.findImport(ana.id, 'spotify', 'sp-1'), { id, playlistId: 'pl-1' });
  assert.equal(store.findImport(bob.id, 'spotify', 'sp-1'), null);
  assert.equal(store.findImport(ana.id, 'tidal', 'sp-1'), null);
  // Upsert keeps the id and repoints the playlist.
  playlist('pl-1b', ana.id);
  assert.equal(store.recordImport(ana.id, 'spotify', 'sp-1', 'pl-1b'), id);
  assert.equal(store.findImport(ana.id, 'spotify', 'sp-1')?.playlistId, 'pl-1b');
  db.run('DELETE FROM items WHERE id = ?', 'pl-1b');
  assert.equal(store.findImport(ana.id, 'spotify', 'sp-1'), null);
});

test('markAdded / addedKeys, without duplicates', () => {
  playlist('pl-2', ana.id);
  const id = store.recordImport(ana.id, 'file', 'My list', 'pl-2');
  assert.deepEqual(store.addedKeys(id), new Set());
  store.markAdded(id, ['a', 'b']);
  store.markAdded(id, ['a']);
  assert.deepEqual(store.addedKeys(id), new Set(['a', 'b']));
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) n FROM playlist_import_keys WHERE import_id = ?', id)!.n, 2);
});

test('recreating the playlist forgets the added keys; the same playlist keeps them', () => {
  playlist('pl-4', ana.id);
  const id = store.recordImport(ana.id, 'tidal', 't-1', 'pl-4');
  store.markAdded(id, ['a', 'b']);
  assert.equal(store.recordImport(ana.id, 'tidal', 't-1', 'pl-4'), id);
  assert.deepEqual(store.addedKeys(id), new Set(['a', 'b']));
  db.run('DELETE FROM items WHERE id = ?', 'pl-4');
  playlist('pl-4b', ana.id);
  assert.equal(store.recordImport(ana.id, 'tidal', 't-1', 'pl-4b'), id);
  assert.deepEqual(store.addedKeys(id), new Set());
  assert.deepEqual(store.findImport(ana.id, 'tidal', 't-1'), { id, playlistId: 'pl-4b' });
});

test('last job round-trips and clears', () => {
  const job: PlaylistImportJob = { id: 'j1', source: 'deezer', state: 'done', phase: 'saving', progress: 1, startedAt: now, finishedAt: now, results: [], error: null };
  assert.equal(store.lastJob(ana.id), null);
  store.saveLastJob(ana.id, job);
  assert.deepEqual(store.lastJob(ana.id), job);
  assert.equal(store.lastJob(bob.id), null);
  store.clearLastJob(ana.id);
  assert.equal(store.lastJob(ana.id), null);
});

test('deleting the user cascades the imports and their keys', () => {
  playlist('pl-3', bob.id);
  const id = store.recordImport(bob.id, 'plex', 'x', 'pl-3');
  store.markAdded(id, ['k']);
  db.run('DELETE FROM users WHERE id = ?', bob.id);
  assert.equal(db.get('SELECT 1 FROM playlist_imports WHERE id = ?', id), undefined);
  assert.equal(db.get('SELECT 1 FROM playlist_import_keys WHERE import_id = ?', id), undefined);
});

test('settings: enabled by default; every secret is masked and kept when saved back masked', () => {
  const s = getSettings().playlistImport;
  assert.equal(s.enabled, true);
  assert.deepEqual(s.spotify, { clientId: null, clientSecret: null });
  updateSettings({ playlistImport: { enabled: true, spotify: { clientId: 'sid', clientSecret: 'ssec' }, tidal: { clientId: 'tid', clientSecret: 'tsec' }, google: { clientId: 'gid', clientSecret: 'gsec', apiKey: 'gkey' } } });
  const pub = publicSettings().playlistImport;
  assert.deepEqual(pub, { enabled: true, spotify: { clientId: 'sid', clientSecret: SECRET_MASK }, tidal: { clientId: 'tid', clientSecret: SECRET_MASK }, google: { clientId: 'gid', clientSecret: SECRET_MASK, apiKey: SECRET_MASK } });
  updateSettings({ playlistImport: pub });
  assert.deepEqual(getSettings().playlistImport.google, { clientId: 'gid', clientSecret: 'gsec', apiKey: 'gkey' });
  assert.equal(getSettings().playlistImport.spotify.clientSecret, 'ssec');
  // A partial patch leaves the rest alone.
  updateSettings({ playlistImport: { enabled: false } as never });
  assert.equal(getSettings().playlistImport.enabled, false);
  assert.equal(getSettings().playlistImport.tidal.clientSecret, 'tsec');
});
