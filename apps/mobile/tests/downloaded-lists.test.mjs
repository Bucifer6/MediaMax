// Albums and playlists saved with Download all (src/state/downloadedLists.ts): played whole from the Downloads screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { allTracks, listWriter, playableLists, withList } from '../src/utils/savedLists.ts';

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

const { groupDownloads, songsToRemove } = await import('../src/utils/savedLists.ts');
const rec = (id, type = 'track', state = 'done', bytes = 10) => ({ id, state, bytes, item: { id, type } });
const audio = (t) => t === 'track' || t === 'audiobook' || t === 'podcastEpisode';

test('Downloads groups music apart from films: a playlist is one row, its songs are not listed again', () => {
  const records = [rec('s1'), rec('s2', 'track', 'queued', 0), rec('s3', 'track', 'error', 0), rec('loose'), rec('m1', 'movie'), rec('e1', 'episode')];
  const g = groupDownloads(records, [list('P', ['s1', 's2', 's3', 'gone'])], audio);
  assert.deepEqual(g.lists.map((x) => [x.list.id, x.records.map((r) => r.id), x.done, x.pending, x.failed, x.bytes]), [['P', ['s1', 's2', 's3'], 1, 1, 1, 10]]);
  assert.deepEqual(g.songs.map((r) => r.id), ['loose']);
  assert.deepEqual(g.videos.map((r) => r.id), ['m1', 'e1']);
});

test('a list shows while its songs are still queued, and not once none is on the device', () => {
  assert.equal(groupDownloads([rec('a', 'track', 'queued', 0)], [list('L', ['a'])], audio).lists.length, 1);
  assert.equal(groupDownloads([], [list('L', ['a'])], audio).lists.length, 0);
});

test('removing a list keeps the songs another saved list still has', () => {
  const a = list('A', ['1', '2', '3']);
  const b = list('B', ['3', '4']);
  assert.deepEqual(songsToRemove(a, [a, b]), ['1', '2']);
  assert.deepEqual(songsToRemove(b, [b]), ['3', '4']);
});

test('large playlists continue past page one, preserving order and repeats', async () => {
  const items = Array.from({ length: 2013 }, (_, i) => song(String(i % 1500)));
  const pages = [];
  const result = await allTracks({ items: items.slice(0, 1000), total: items.length }, async (offset) => {
    pages.push(offset);
    return { items: items.slice(offset, offset + 1000), total: items.length };
  });
  assert.deepEqual(pages, [1000, 2000]);
  assert.deepEqual(result, items);
});

test('simultaneous saves keep both lists and a storage failure does not block removal', async () => {
  const write = listWriter();
  let saved = [];
  const save = (id) => write(async () => {
    const snapshot = saved;
    await Promise.resolve();
    saved = withList(snapshot, list(id, ['shared', id]));
  });
  await Promise.all([save('a'), save('b')]);
  assert.deepEqual(saved.map((l) => l.id), ['b', 'a']);
  await assert.rejects(write(async () => { throw new Error('full'); }));
  await write(async () => { assert.deepEqual(songsToRemove(saved[0], saved), ['b']); });
});

test('removing a partial list deletes queued, failed and completed songs once, preserving other lists', () => {
  const playlist = { ...list('road', ['1','2','1','3','4']), type: 'playlist' };
  const other = list('album', ['3']);
  const records = ['done','queued','downloading','error'].map((state, i) => ({ id: String(i + 1), state, item: song(String(i + 1)), bytes: i }));
  const grouped = groupDownloads(records, [playlist, other], () => true);
  assert.equal(grouped.songs.length, 0);
  assert.equal(grouped.lists[0].pending, 2);
  assert.equal(grouped.lists[0].failed, 1);
  assert.deepEqual(songsToRemove(playlist, [playlist, other]), ['1','2','4']);
});

import { OTHER_LIBRARY, libraryGroups, listsToRebuild, showsOf } from '../src/utils/savedLists.ts';

const dlRec = (id, libraryId, extra = {}) => ({ id, state: 'done', bytes: 1, item: { id, type: 'track', libraryId, ...extra } });

test('libraryGroups follows the libraries order and skips empty libraries', () => {
  const libs = [{ id: 'm', name: 'Music', type: 'music' }, { id: 'f', name: 'Movies', type: 'movies' }, { id: 's', name: 'Series', type: 'shows' }];
  const out = libraryGroups([dlRec('1', 's'), dlRec('2', 'm'), dlRec('3', 's')], libs);
  assert.deepEqual(out.map((g) => [g.id, g.records.map((r) => r.id)]), [['m', ['2']], ['s', ['1', '3']]]);
  assert.equal(out[0].name, 'Music');
  assert.equal(out[0].type, 'music');
});

test('records without libraryId go to other', () => {
  const libs = [{ id: 'm', name: 'Music', type: 'music' }];
  const out = libraryGroups([dlRec('1', 'm'), dlRec('2', undefined), dlRec('3', null), dlRec('4', 'gone')], libs);
  assert.deepEqual(out.map((g) => g.id), ['m', OTHER_LIBRARY]);
  assert.deepEqual(out[1].records.map((r) => r.id), ['2', '3', '4']);
  assert.deepEqual([out[1].name, out[1].type], ['', 'other']);
  assert.deepEqual(libraryGroups([], libs), []);
});

test('listsToRebuild keeps only fully downloaded, unknown lists of 2+ songs', () => {
  const records = [
    { id: 'a', state: 'done' }, { id: 'b', state: 'done' }, { id: 'c', state: 'queued' },
    { id: 'd', state: 'downloading' }, { id: 'e', state: 'error' },
  ];
  const cand = (id, trackIds, type = 'playlist') => ({ id, type, title: id, trackIds });
  const out = listsToRebuild(
    records,
    [cand('ok', ['a', 'b', 'c']), cand('queued', ['c', 'd']), cand('err', ['a', 'e']), cand('missing', ['a', 'zz']),
      cand('known', ['a', 'b']), cand('one', ['a']), cand('album', ['a', 'b'], 'album')],
    [list('known', ['a', 'b'])],
  );
  assert.deepEqual(out.map((c) => c.id), ['ok', 'queued', 'album']);
});

test('showsOf groups episodes by show in first-seen order', () => {
  const ep = (id, gp, title) => ({ id, item: { type: 'episode', grandparentId: gp, grandparentTitle: title } });
  const out = showsOf([ep('1', 'A', 'Show A'), ep('2', 'B', 'Show B'), ep('3', 'A', 'Show A')]);
  assert.deepEqual(out.map((s) => [s.showId, s.title, s.episodes.map((e) => e.id)]), [['A', 'Show A', ['1', '3']], ['B', 'Show B', ['2']]]);
});
