// Songs kept ready (src/player/keepReady.ts, saved by src/state/songCache.ts, played by src/state/music.tsx).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KEEP_READY_CHOICES, KEEP_READY_DEFAULT, keepReadyCount, keepReadyIds, containerFromDisposition } from '../src/player/keepReady.ts';

const tracks = (n) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, type: 'track' }));
const none = () => false;

test('the next songs after the one playing are kept, up to the count', () => {
  assert.deepEqual(keepReadyIds(tracks(10), 2, 'off', 3, none), ['t3', 't4', 't5']);
});

test('near the end of the queue only what is left is kept; repeat all goes round to the start', () => {
  assert.deepEqual(keepReadyIds(tracks(5), 3, 'off', 5, none), ['t4']);
  assert.deepEqual(keepReadyIds(tracks(5), 3, 'all', 5, none), ['t4', 't0', 't1', 't2']);
  assert.deepEqual(keepReadyIds(tracks(5), 4, 'off', 5, none), []);
});

test('the song playing is never in the list, even with repeat all round a short queue', () => {
  assert.deepEqual(keepReadyIds(tracks(1), 0, 'all', 5, none), []);
  assert.ok(!keepReadyIds(tracks(3), 1, 'all', 5, none).includes('t1'));
});

test('downloaded songs, other kinds of item and repeats in the queue are left out', () => {
  const q = [{ id: 'a', type: 'track' }, { id: 'ep', type: 'podcastepisode' }, { id: 'b', type: 'track' }, { id: 'b', type: 'track' }, { id: 'c', type: 'track' }];
  assert.deepEqual(keepReadyIds(q, 0, 'off', 5, (id) => id === 'c'), ['b']);
});

test('0 keeps nothing', () => {
  assert.deepEqual(keepReadyIds(tracks(10), 0, 'off', 0, none), []);
});

test('the stored setting is used when it is a choice-sized whole number, otherwise the default (5)', () => {
  assert.equal(KEEP_READY_DEFAULT, 5);
  assert.ok(KEEP_READY_CHOICES.includes(0) && KEEP_READY_CHOICES.includes(KEEP_READY_DEFAULT) && Math.max(...KEEP_READY_CHOICES) === 20);
  for (const v of [0, 1, 10, 20]) assert.equal(keepReadyCount(v), v);
  for (const v of [null, undefined, -1, 21, 2.5, '3', NaN]) assert.equal(keepReadyCount(v), 5);
});

test('the file type comes from the name the server gives the download (checked before saving it)', () => {
  assert.equal(containerFromDisposition("attachment; filename*=UTF-8''Song%20(2001).FLAC"), 'flac');
  assert.equal(containerFromDisposition("attachment; filename*=UTF-8''Caf%C3%A9.m4a"), 'm4a');
  assert.equal(containerFromDisposition("attachment; filename*=UTF-8''No%20extension"), null);
  assert.equal(containerFromDisposition("attachment; filename*=UTF-8''bad%E0.mp3"), null);
  assert.equal(containerFromDisposition(null), null);
});

test('the player saves songs only for accounts that may download, plays a download before a kept file, and counts file plays', () => {
  const src = readFileSync(new URL('../src/state/music.tsx', import.meta.url), 'utf8');
  assert.match(src, /count: downloads\.supported && caps\.downloads \? keepReady \?\? 0 : 0/);
  // Both play paths (the main load and the standby for mixes) try the download, then the kept file, then stream.
  const order = [...src.matchAll(/local\.fileUri\)\s*\{?\s*uri = local\.fileUri;\s*\}?\s*else if \(kept\)/g)];
  assert.equal(order.length, 2);
  // A song from a file has no server session: its stop goes to /items/:id/progress under its own id (the server adds
  // the history row), and a standby that mixes in from a file carries that id over.
  assert.match(src, /if \(fileId && positionMs > 0\) api\.itemProgress\(fileId,/);
  assert.match(src, /filePlayRef\.current = !sb\.session && into\.type === 'track' \? into\.id : null;/);
  assert.match(src, /filePlayRef\.current = !mine && !altRef\.current && current\.type === 'track' \? current\.id : null;/);
});
