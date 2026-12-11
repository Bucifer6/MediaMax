// Albums and playlists saved with Download all (src/state/downloadedLists.ts): played whole from the Downloads screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { playableLists, withList } from '../src/utils/savedLists.ts';

const list = (id, trackIds) => ({ id, type: 'album', title: id, subtitle: null, trackIds, createdAt: '2026-12-11' });
const song = (id) => ({ id, type: 'track', title: id });

test('a list plays its downloaded songs in its own order, skipping the ones not (or no longer) downloaded', () => {
  const done = new Map([['c', song('c')], ['a', song('a')]]);
  const out = playableLists([list('L', ['a', 'b', 'c'])], done);
  assert.deepEqual(out.map((x) => [x.list.id, x.tracks.map((t) => t.id)]), [['L', ['a', 'c']]]);
});

test('a list with none of its songs downloaded is not shown', () => {
  assert.deepEqual(playableLists([list('L', ['x'])], new Map()), []);
});

test('downloading a list again moves it to the top and replaces the old copy (its new songs included)', () => {
  const lists = withList([list('A', ['1']), list('B', ['2'])], list('B', ['2', '3']));
  assert.deepEqual(lists.map((l) => [l.id, l.trackIds]), [['B', ['2', '3']], ['A', ['1']]]);
});

test('Download all on an album or playlist page remembers the list for its account on this device', () => {
  const src = readFileSync(new URL('../src/screens/detail/MusicDetail.tsx', import.meta.url), 'utf8');
  assert.match(src, /onPress=\{downloadAll\}/);
  assert.match(src, /rememberList\(owner, item, audio\)/);
  const store = readFileSync(new URL('../src/state/downloadedLists.ts', import.meta.url), 'utf8');
  assert.match(store, /vibe\.downloads\.lists\.\$\{o\.serverId\}\.\$\{o\.userId\}/);
});
