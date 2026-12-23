// The Radio's queue on the phone: it goes round again when everything that fits has been played
// (src/player/radioQueue.ts, a copy of shared/src/radioQueue.ts), so a song can be in the queue twice.
// Run: npm test in apps/mobile.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newForQueue, shuffledQueue } from '../src/player/radioQueue.ts';

const songs = (...ids) => ids.map((id) => ({ id }));
// The provider needs React Native, so the wiring is read from its source.
const music = readFileSync(new URL('../src/state/music.tsx', import.meta.url), 'utf8');

test('a song that was played may come again; the current one and what is still to come may not', () => {
  assert.deepEqual(newForQueue(songs('a', 'b', 'c', 'd'), 2, songs('b', 'c', 'd', 'a', 'b')), songs('b', 'a'));
});

test('the Radio uses it with the queue as it is when the answer arrives; Shuffle All keeps its own rule', () => {
  assert.match(music, /const st = stRef\.current;\s*if \(st\.radio !== radio\) return;/);
  assert.match(music, /radio\.random \? songs\.filter\(\(t\) => !seen\.has\(t\.id\)\) : newForQueue\(st\.queue, st\.index, songs\)/);
  assert.match(music, /if \(!add\.length\) return;/, 'nothing new: the queue stays as it is, so nothing asks again');
  assert.match(music, /for \(const t of add\) addedRef\.current\.delete\(t\.id\);/, 'the radio\'s own pick is no longer a song the listener added');
});

test('Next, Previous and a tap in the queue load the song also when it is the very same entry object', () => {
  assert.match(music, /if \(ni === index \|\| queue\[ni\] === queue\[index\]\) setReloadTick/);
  assert.match(music, /if \(i === index \|\| target === queue\[index\]\) setReloadTick/);
});

test('Shuffle in a radio that has gone round: no song next to itself, no played copy of one that is still to come', () => {
  const queue = songs('a', 'b', 'c', 'd', 'a', 'b', 'c', 'd');
  for (let n = 0; n < 200; n++) {
    const q = shuffledQueue(queue, 5).map((x) => x.id);
    assert.equal(q[0], 'b');
    assert.deepEqual([...q].sort(), ['a', 'a', 'b', 'c', 'd']);
    assert.ok(q.every((id, i) => id !== q[i - 1]), q.join(''));
  }
  assert.match(music, /setQueue\(shuffledQueue\(queue, index\)\);/);
});

test('a request for more that still runs for a radio that has ended does not hold up the next one', () => {
  assert.match(music, /if \(!radio \|\| !a \|\| isParked \|\| radioFetching\.current === radio \|\| !queue\.length\) return;/);
  assert.match(music, /radioFetching\.current = radio;/);
  assert.match(music, /\.finally\(\(\) => \{\s*if \(radioFetching\.current === radio\) radioFetching\.current = null;/);
  assert.match(music, /fetching: radioFetching\.current === st\.radio,/, 'nor does it stop the new one from asking again after a failure');
  assert.match(music, /if \(stRef\.current\.radio === radio\) topUpFailedAtRef\.current = topUpFailedAt\(/, 'its failure is not the new one\'s');
});

test('after reopening, Play and a tap on the current song in the queue (the car\'s too) start it at the kept place', () => {
  const toggle = music.slice(music.indexOf('      toggle: () => {'), music.indexOf('      pause: () => {'));
  const jumpTo = music.slice(music.indexOf('      jumpTo: (i, startMs) => {'), music.indexOf('      stop: () => {'));
  assert.match(toggle, /unpark\(\);\s*startWhereLeft\(parked, cur\);/);
  assert.match(jumpTo, /const parked = parkedRef\.current;\s*unpark\(\);/, 'read before the queue is let go');
  assert.match(jumpTo, /else if \(target && i === index\) startWhereLeft\(parked, target\);/, 'not another copy of the song');
});
