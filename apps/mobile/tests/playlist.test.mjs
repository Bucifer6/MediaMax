// Playlist ownership rules and the Move up / Move down helper (src/utils/playlist.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveItem, playlistPerms } from '../src/utils/playlist.ts';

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
