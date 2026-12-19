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

const { albumsToCheck, libraryLookups, downloadsView } = await import('../src/utils/savedLists.ts');

test('albumsToCheck: albums with 2+ downloaded songs that are not already a saved list, once each', () => {
  const t = (id, parentId, state = 'done', extra = {}) => ({ id, state, bytes: 1, item: { id, type: 'track', parentId, parentTitle: `Album ${parentId}`, grandparentTitle: 'Artist', ...extra } });
  const records = [
    t('1', 'A'), t('2', 'A', 'queued'), t('3', 'A'),
    t('4', 'B'),
    t('5', 'C'), t('6', 'C', 'error'),
    t('7', 'K'), t('8', 'K'),
    t('9', null), t('10', null),
    { id: 'e1', state: 'done', bytes: 1, item: { id: 'e1', type: 'episode', parentId: 'S' } },
    { id: 'e2', state: 'done', bytes: 1, item: { id: 'e2', type: 'episode', parentId: 'S' } },
  ];
  assert.deepEqual(albumsToCheck(records, [list('K', ['7', '8'])]), [{ id: 'A', title: 'Album A', subtitle: 'Artist' }]);
});

test('libraryLookups: one fetch per album or season for records with no libraryId', () => {
  const r = (id, parentId, libraryId) => ({ id, state: 'done', bytes: 1, item: { id, type: 'track', parentId, libraryId } });
  const out = libraryLookups([r('1', 'A'), r('2', 'A', null), r('3', 'B', 'm'), r('4', null), r('5', 'A')]);
  assert.deepEqual(out, [{ fetchId: '1', ids: ['1', '2', '5'] }, { fetchId: '4', ids: ['4'] }]);
});

test('downloadsView: playlists under every music chip, the rest where their songs are; shows one row, films and loose episodes their own', () => {
  const tr = (id, libraryId) => ({ id, state: 'done', bytes: 1, item: { id, type: 'track', libraryId } });
  const v = (id, type, libraryId, grandparentId, grandparentTitle) => ({ id, state: 'done', bytes: 1, item: { id, type, libraryId, grandparentId, grandparentTitle } });
  const records = [tr('p1', 'm1'), tr('p2', 'm2'), tr('a1', 'm2'), tr('a2', 'm2'), tr('s1', 'm1'), tr('s2', 'm2'),
    v('f1', 'movie', 'f'), v('e1', 'episode', 'tv', 'X', 'Show X'), v('f2', 'movie', 'f'), v('e2', 'episode', 'tv', 'X', 'Show X'), v('e3', 'episode', 'tv', null, null)];
  const lists = [{ ...list('P', ['p1', 'p2']), type: 'playlist' }, list('AL', ['a1', 'a2'])];
  const grouped = groupDownloads(records, lists, audio);
  const libs = [{ id: 'm1', name: 'Music', type: 'music' }, { id: 'm2', name: 'More music', type: 'music' }, { id: 'f', name: 'Movies', type: 'movies' }, { id: 'tv', name: 'Series', type: 'shows' }];
  const chips = libraryGroups(records, libs);
  const ids = (view) => ({
    playlists: view.playlists.map((g) => g.list.id),
    albums: view.albums.map((g) => g.list.id),
    songs: view.songs.map((r) => r.id),
    videos: view.videos.map((x) => (x.kind === 'show' ? `show:${x.show.showId}:${x.show.episodes.map((e) => e.id).join(',')}` : x.r.id)),
  });
  assert.deepEqual(ids(downloadsView(grouped, null)), { playlists: ['P'], albums: ['AL'], songs: ['s1', 's2'], videos: ['f1', 'show:X:e1,e2', 'f2', 'e3'] });
  assert.deepEqual(ids(downloadsView(grouped, chips.find((c) => c.id === 'm1'))), { playlists: ['P'], albums: [], songs: ['s1'], videos: [] });
  assert.deepEqual(ids(downloadsView(grouped, chips.find((c) => c.id === 'm2'))), { playlists: ['P'], albums: ['AL'], songs: ['s2'], videos: [] });
  assert.deepEqual(ids(downloadsView(grouped, chips.find((c) => c.id === 'tv'))), { playlists: [], albums: [], songs: [], videos: ['show:X:e1,e2', 'e3'] });
  assert.deepEqual(ids(downloadsView(grouped, chips.find((c) => c.id === 'f'))), { playlists: [], albums: [], songs: [], videos: ['f1', 'f2'] });
});

test('a playlist whose songs have no library yet shows under Other too', () => {
  const records = [{ id: 'x', state: 'done', bytes: 1, item: { id: 'x', type: 'track' } }, { id: 'y', state: 'done', bytes: 1, item: { id: 'y', type: 'track' } }];
  const grouped = groupDownloads(records, [{ ...list('P', ['x', 'y']), type: 'playlist' }], audio);
  const [other] = libraryGroups(records, []);
  assert.deepEqual(downloadsView(grouped, other).playlists.map((g) => g.list.id), ['P']);
});

test('the Downloads screen sorts by library and rebuilds old playlists and albums once per visit', () => {
  const src = readFileSync(new URL('../app/(tabs)/downloads.tsx', import.meta.url), 'utf8');
  for (const name of ['libraryGroups', 'listsToRebuild', 'showsOf', 'downloadsView', 'albumsToCheck', 'libraryLookups']) assert.match(src, new RegExp(`\\b${name}\\b`));
  assert.match(src, /rememberList\(/);
  assert.match(src, /playlistTrackIds\(\)/);
  assert.match(src, /libraryIds: setLibraryIds/);
  // One run per visit: the focus bumps a visit number and the run is keyed to it.
  assert.match(src, /lastRun\.current === visit/);
  // Chips only with 2+ libraries.
  assert.match(src, /chips\.length > 1/);
  const client = readFileSync(new URL('../src/api/client.ts', import.meta.url), 'utf8');
  assert.match(client, /playlistTrackIds\(\) \{\s*return this\.get<PlaylistTrackIds\[\]>\('\/music\/playlists\/track-ids'\)/);
  const store = readFileSync(new URL('../src/state/downloads.tsx', import.meta.url), 'utf8');
  assert.match(store, /setLibraryIds: \(found: Record<string, string>\) => void/);
});

test('Downloads keeps list lookups for the app session and closes a show view whose episodes are gone', () => {
  const src = readFileSync(new URL('../app/(tabs)/downloads.tsx', import.meta.url), 'utf8');
  assert.match(src, /const sessionLookups = new Map</);
  assert.match(src, /cache\.playlists \?\?= await api\.playlistTrackIds\(\)/);
  assert.match(src, /if \(opened && !selected && !selectedShow\) setOpened\(null\)/);
  const lib = readFileSync(new URL('../src/utils/savedLists.ts', import.meta.url), 'utf8');
  assert.equal(lib.match(/=== 'done' \|\| \w+(\.state)? === 'queued'/g)?.length, 1);
});
