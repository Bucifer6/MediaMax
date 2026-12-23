// The Radio's queue on the phone: it goes round again when everything that fits has been played
// (src/player/radioQueue.ts, a copy of shared/src/radioQueue.ts), so a song can be in the queue twice.
// Run: npm test in apps/mobile.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newForQueue } from '../src/player/radioQueue.ts';

const songs = (...ids) => ids.map((id) => ({ id }));
// The provider needs React Native, so the wiring is read from its source.
const music = readFileSync(new URL('../src/state/music.tsx', import.meta.url), 'utf8');

test('a song that was played may come again; the current one and what is still to come may not', () => {
  assert.deepEqual(newForQueue(songs('a', 'b', 'c', 'd'), 2, songs('b', 'c', 'd', 'a', 'b')), songs('b', 'a'));
});

test('the Radio uses it with the queue as it is when the answer arrives; Shuffle All keeps its own rule', () => {
  assert.match(music, /const st = stRef\.current;\s*if \(st\.radio\?\.label !== label\) return;/);
  assert.match(music, /radio\.random \? songs\.filter\(\(t\) => !seen\.has\(t\.id\)\) : newForQueue\(st\.queue, st\.index, songs\)/);
  assert.match(music, /if \(!add\.length\) return;/, 'nothing new: the queue stays as it is, so nothing asks again');
  assert.match(music, /for \(const t of add\) addedRef\.current\.delete\(t\.id\);/, 'the radio\'s own pick is no longer a song the listener added');
});

test('Next, Previous and a tap in the queue load the song also when it is the very same entry object', () => {
  assert.match(music, /if \(ni === index \|\| queue\[ni\] === queue\[index\]\) setReloadTick/);
  assert.match(music, /if \(i === index \|\| target === queue\[index\]\) setReloadTick/);
});
