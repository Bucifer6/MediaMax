// Multiview (src/live/multiviewPlan.ts): the route's channel ids, filling / swapping / removing tiles, the audio
// tile, the grid shape and the channel picker's filter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampAudio, filterChannels, multiviewGrid, parseMultiviewIds, placeChannel, removeChannel } from '../src/live/multiviewPlan.ts';

test('route ids: up to four, distinct, blanks dropped', () => {
  assert.deepEqual(parseMultiviewIds('a,b'), ['a', 'b']);
  assert.deepEqual(parseMultiviewIds('a,,b,a, c ,d,e'), ['a', 'b', 'c', 'd']);
  assert.deepEqual(parseMultiviewIds(['a', 'b']), ['a', 'b']);
  assert.deepEqual(parseMultiviewIds(undefined), []);
  assert.deepEqual(parseMultiviewIds(''), []);
});

test('place: add at the end, swap in a slot, never twice, at most four', () => {
  assert.deepEqual(placeChannel([], 0, 'a'), ['a']);
  assert.deepEqual(placeChannel(['a', 'b'], 2, 'c'), ['a', 'b', 'c']);
  assert.deepEqual(placeChannel(['a', 'b'], 0, 'c'), ['c', 'b']);
  assert.deepEqual(placeChannel(['a', 'b'], 1, 'a'), ['a', 'b']);
  assert.deepEqual(placeChannel(['a', 'b', 'c', 'd'], 4, 'e'), ['a', 'b', 'c', 'd']);
  assert.deepEqual(removeChannel(['a', 'b', 'c'], 'b'), ['a', 'c']);
});

test('audio tile stays in range', () => {
  assert.equal(clampAudio(3, 2), 1);
  assert.equal(clampAudio(1, 4), 1);
  assert.equal(clampAudio(2, 0), 0);
  assert.equal(clampAudio(-1, 3), 0);
});

test('grid: one fills, two side by side (stacked in portrait), three or four 2×2', () => {
  assert.deepEqual(multiviewGrid(1), { cols: 1, rows: 1, addCell: false });
  assert.deepEqual(multiviewGrid(2), { cols: 2, rows: 1, addCell: false });
  assert.deepEqual(multiviewGrid(2, true), { cols: 1, rows: 2, addCell: false });
  assert.deepEqual(multiviewGrid(3), { cols: 2, rows: 2, addCell: true });
  assert.deepEqual(multiviewGrid(4), { cols: 2, rows: 2, addCell: false });
});

test('picker: leaves out tiles on screen; matches name, exact number or programme', () => {
  const ch = [
    { id: '1', name: 'BBC One', number: 101, nowPlaying: { title: 'News at Six' } },
    { id: '2', name: 'Sky Sports', number: 401, nowPlaying: { title: 'Premier League' } },
    { id: '3', name: 'Discovery', number: 1, nowPlaying: null },
  ];
  assert.deepEqual(filterChannels(ch, ['1'], '').map((c) => c.id), ['2', '3']);
  assert.deepEqual(filterChannels(ch, [], 'sky').map((c) => c.id), ['2']);
  assert.deepEqual(filterChannels(ch, [], '1').map((c) => c.id), ['3']);
  assert.deepEqual(filterChannels(ch, [], 'league').map((c) => c.id), ['2']);
  assert.deepEqual(filterChannels(ch, [], 'zzz', 200), []);
  assert.equal(filterChannels(ch, [], '', 2).length, 2);
});
