// More → Import playlists: the screen's helpers (run: npm test in apps/mobile).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../src/api/client.ts';
import { MAX_PLAYLISTS, fileTooBig, openErrorText, runErrorText, selectAll, sourceTiles, toggleSelected, orderPlaylists, percent } from '../src/utils/playlistImport.ts';

const list = [
  { id: 'a', name: 'A', trackCount: 3, readable: true },
  { id: 'b', name: 'B', trackCount: 2, readable: false, reason: 'no' },
  { id: 'liked', name: 'Liked', trackCount: 9, readable: true },
];

test('Spotify and Tidal finish on the website; sign-ins the admin did not set up are greyed', () => {
  const tiles = sourceTiles({ spotify: true, tidal: false, youtube: true });
  assert.deepEqual(tiles.map((x) => [x.id, x.kind, x.available]), [
    ['spotify', 'web', true], ['tidal', 'web', false], ['youtube', 'device', true], ['plex', 'plex', true], ['link', 'link', true], ['file', 'file', true],
  ]);
});

test('ticking: never an unreadable playlist, at most the server limit; liked list first', () => {
  assert.deepEqual(toggleSelected([], 'b', list), []);
  assert.deepEqual(toggleSelected([], 'a', list), ['a']);
  assert.deepEqual(toggleSelected(['a'], 'a', list), []);
  assert.deepEqual(selectAll(list), ['a', 'liked']);
  const many = Array.from({ length: 60 }, (_, i) => ({ id: String(i), name: '', trackCount: 1, readable: true }));
  assert.equal(selectAll(many).length, MAX_PLAYLISTS);
  assert.deepEqual(toggleSelected(selectAll(many), '55', many).length, MAX_PLAYLISTS);
  assert.equal(orderPlaylists(list)[0].id, 'liked');
});

test('errors and limits', () => {
  assert.equal(fileTooBig(26 * 1024 * 1024), true);
  assert.equal(fileTooBig(null), false);
  assert.notEqual(openErrorText(new ApiError(409, 'busy', 'x')), 'x');
  assert.equal(openErrorText(new ApiError(400, 'bad', 'Bad link')), 'Bad link');
  assert.notEqual(runErrorText(new ApiError(429, 'busy', 'x')), 'x');
  assert.equal(percent(0.456), 46);
  assert.equal(percent(NaN), 0);
});
