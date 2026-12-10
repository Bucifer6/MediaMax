// Playlist ownership rules and the Move up / Move down helper (src/utils/playlist.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupByKind, kindForTypes, moveItem, playlistPerms } from '../src/utils/playlist.ts';

test('owner of a plain playlist can share, rename, reorder, delete but not copy', () => {
  const p = playlistPerms({ type: 'playlist', mine: true });
  assert.deepEqual([p.canShare, p.canRename, p.canReorder, p.canDelete, p.canCopy], [true, true, true, true, false]);
});

test('someone else\'s shared playlist is read-only and copyable (never judged by name)', () => {
  const p = playlistPerms({ type: 'playlist', mine: false, shared: true, ownerName: 'Me' });
  assert.deepEqual([p.canShare, p.canRename, p.canReorder, p.canDelete, p.canCopy], [false, false, false, false, true]);
});

test('generated playlists (Liked Songs) are read-only, not deletable, copyable', () => {
  const p = playlistPerms({ type: 'playlist', mine: true, generated: 'liked' });
  assert.deepEqual([p.canShare, p.canRename, p.canReorder, p.canDelete, p.canCopy], [false, false, false, false, true]);
});

test('smart playlists can be deleted but not shared, renamed or reordered', () => {
  const p = playlistPerms({ type: 'playlist', mine: true, smart: { match: 'all', rules: [] } });
  assert.deepEqual([p.canShare, p.canRename, p.canReorder, p.canDelete, p.canCopy], [false, false, false, true, false]);
});

test('albums get no playlist permissions', () => {
  const p = playlistPerms({ type: 'album', mine: true });
  assert.equal(p.canCopy || p.canDelete || p.canShare, false);
});

test('moveItem moves up and down and ignores out-of-range moves', () => {
  const l = ['a', 'b', 'c'];
  assert.deepEqual(moveItem(l, 1, 0), ['b', 'a', 'c']);
  assert.deepEqual(moveItem(l, 1, 2), ['a', 'c', 'b']);
  assert.equal(moveItem(l, 0, -1), l);
  assert.equal(moveItem(l, 2, 3), l);
  assert.deepEqual(l, ['a', 'b', 'c']);
});

import { reorderGuarded, createReorderGuard } from '../src/utils/playlist.ts';

test('a failed reorder restores the pre-move snapshot and reports the error', async () => {
  let list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const errors = [];
  const guard = createReorderGuard();
  await reorderGuarded(guard, { get: () => list, set: (l) => { list = l; }, save: async () => { throw new Error('offline'); }, onError: (e) => errors.push(e.message) }, 1, -1);
  assert.deepEqual(list.map((x) => x.id), ['a', 'b', 'c']);
  assert.deepEqual(errors, ['offline']);
  assert.equal(guard.pending, false);
});

test('a successful reorder saves the new order; a move while one is pending is ignored', async () => {
  let list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const saved = [];
  const guard = createReorderGuard();
  let release;
  const io = { get: () => list, set: (l) => { list = l; }, save: (ids) => new Promise((r) => { saved.push(ids); release = r; }), onError: () => assert.fail() };
  const first = reorderGuarded(guard, io, 1, -1);
  await reorderGuarded(guard, io, 2, -1); // ignored: first is still saving
  assert.deepEqual(list.map((x) => x.id), ['b', 'a', 'c']);
  release();
  await first;
  assert.deepEqual(saved, [['b', 'a', 'c']]);
  assert.equal(guard.pending, false);
});

test('playlists group by kind in a fixed order; an empty one without a kind sits with music', () => {
  const lists = [
    { id: 'v', playlistKind: 'video' }, { id: 'm', playlistKind: 'music' }, { id: 'p', playlistKind: 'podcasts' }, { id: 'e', playlistKind: null },
  ];
  assert.deepEqual(groupByKind(lists).map(([k, l]) => [k, l.map((x) => x.id)]), [['music', ['m', 'e']], ['podcasts', ['p']], ['video', ['v']]]);
  assert.deepEqual(groupByKind([]), []);
});

test('the kind items belong in: most of them, ties to music first', () => {
  assert.equal(kindForTypes(['track', 'album']), 'music');
  assert.equal(kindForTypes(['podcastepisode']), 'podcasts');
  assert.equal(kindForTypes(['bookpart', 'audiobook', 'track']), 'audiobooks');
  assert.equal(kindForTypes(['movie', 'episode']), 'video');
  assert.equal(kindForTypes(['track', 'movie']), 'music');
  assert.equal(kindForTypes([]), undefined);
});
