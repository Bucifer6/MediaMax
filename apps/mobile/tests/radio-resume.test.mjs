// A Radio or Shuffle All carries on after the app is opened again (src/player/radioResume.ts, musicResume.ts), and
// nothing is asked for before Play. Run: npm test in apps/mobile.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromSaved, toSaved } from '../src/player/musicResume.ts';
import { radioTopUpRequest } from '../src/player/radioOptions.ts';
import { radioToSave, restoredRadio } from '../src/player/radioResume.ts';

const NOW = 5000;
const queue = Array.from({ length: 30 }, (_, i) => ({ id: `t${i}`, type: 'track' }));
const ids = queue.map((q) => q.id);
const request = { harmonic: true, curve: 'steady', genres: ['House'], energyPct: 0.4, anchorIds: ['a1', 'a2'], history: ['old'], count: 25, mode: 'radio', seedItemId: undefined };
const random = { query: { libraryId: 'm1', genre: undefined }, seed: 123456, offset: 100, done: false };
const NONE = { radio: null, request: {}, random: null };
/** Saved, written to the phone's storage, and read back when the app opens again. */
const nextStart = (r) => {
  const stored = JSON.stringify(toSaved(queue, 27, 1000, false, NOW, radioToSave(r)));
  return { stored: JSON.parse(stored), back: restoredRadio(fromSaved(JSON.parse(stored), NOW).radio) };
};
const sent = (x) => JSON.parse(JSON.stringify(x));

test('a Radio opened again asks exactly as the one that was started', () => {
  const { stored, back } = nextStart({ radio: { label: 'House radio', random: false }, request, random: null });
  assert.equal(stored.radio.kind, 'radio');
  assert.ok(!('history' in stored.radio.request) && !('count' in stored.radio.request));
  assert.deepEqual(back.radio, { label: 'House radio', random: false });
  assert.equal(back.random, null);
  assert.deepEqual(sent(radioTopUpRequest(back.request, ids)), sent(radioTopUpRequest(request, ids)));
  assert.deepEqual(radioTopUpRequest(back.request, ids).history, ids, 'history is the restored queue');
});

test('Shuffle All goes on from its next page, in the same order', () => {
  const { stored, back } = nextStart({ radio: { label: 'Shuffle All', random: true }, request, random });
  assert.deepEqual(stored.radio, { kind: 'random', label: 'Shuffle All', request: { query: { libraryId: 'm1' }, seed: 123456, offset: 100, done: false } });
  assert.deepEqual(back.radio, { label: 'Shuffle All', random: true });
  assert.deepEqual(sent(back.random), sent(random));
  const done = nextStart({ radio: { label: 'Shuffle All', random: true }, request: {}, random: { ...random, done: true } });
  assert.equal(done.back.random.done, true, 'all played: nothing more to ask for');
});

test('no radio, or one that ended: nothing is kept for it', () => {
  assert.equal(radioToSave({ radio: null, request, random }), undefined, 'what it asked with may still be there');
  assert.ok(!('radio' in nextStart({ radio: null, request, random }).stored));
  assert.equal(radioToSave({ radio: { label: 'Shuffle All', random: true }, request, random: null }), undefined);
});

test('a damaged Shuffle All, or a kind this app does not play: only the queue is restored', () => {
  const saved = (kind, req) => restoredRadio({ kind, label: 'L', request: req });
  assert.deepEqual(restoredRadio(undefined), NONE);
  assert.deepEqual(saved('mix', { anchorIds: ['a'] }), NONE);
  const ok = sent(random);
  assert.notDeepEqual(saved('random', ok), NONE);
  for (const bad of [{}, { ...ok, seed: 'x' }, { ...ok, seed: null }, { ...ok, offset: -1 }, { ...ok, offset: 1.5 }, { ...ok, done: 'no' }, { ...ok, query: null }, { ...ok, query: [] }, { ...ok, query: { genre: 7 } }]) {
    assert.deepEqual(saved('random', bad), NONE, JSON.stringify(bad));
  }
});

test('the music state keeps and restores it, and asks the server for nothing before Play', () => {
  // The provider needs React Native, so the wiring is read from its source.
  const music = readFileSync(new URL('../src/state/music.tsx', import.meta.url), 'utf8');
  assert.match(music, /toSaved\(st\.queue, st\.index, pos, st\.shuffle, Date\.now\(\), radioToSave\(\{ radio: st\.radio, request: radioReqRef\.current, random: randomRef\.current \}\)\)/);
  assert.match(music, /useEffect\(\(\) => saveResume\(\), \[queue, index, shuffle, radio, saveResume\]\);/, 'a radio that starts or ends is stored at once');
  assert.match(music, /const back = restoredRadio\(saved\.radio\);\s*radioReqRef\.current = back\.request;\s*randomRef\.current = back\.random;\s*setRadio\(back\.radio\);/);
  assert.match(music, /if \(!radio \|\| !a \|\| isParked \|\| radioFetching\.current/, 'the top-up waits for Play');
  assert.match(music, /if \(isParked \|\| !localJoins \|\| !api/, 'so does the plan of the next join (its analysis)');
  assert.match(music, /queue: isParked \? \[\] : queue,/, 'and the songs kept ready');
});

test('Next on a restored queue judges an early skip by where the song was left, not by a player that has not loaded', () => {
  const music = readFileSync(new URL('../src/state/music.tsx', import.meta.url), 'utf8');
  assert.match(music, /const positionMs = parkedRef\.current\?\.ms \?\? \(castModeRef\.current \?/);
});

test('whatever starts a song lets the restored queue go, also when it is the song it waits on', () => {
  const music = readFileSync(new URL('../src/state/music.tsx', import.meta.url), 'utf8');
  const body = (from, to) => {
    const at = music.indexOf(from);
    assert.ok(at >= 0, from);
    return music.slice(at, music.indexOf(to, at));
  };
  for (const [what, from, to] of [
    ['Play', 'const playQueue = useCallback(', 'setRadio(null)'],
    ['a radio', 'const startRadioQueue = (', 'setRadio({'],
    ['Next / Previous', 'const advance = useCallback(', 'setIndex(ni)'],
    ['a tap in the queue', 'jumpTo: (i, startMs) => {', 'setIndex(i)'],
    ['Stop', 'stop: () => {', 'setQueue([])'],
  ]) assert.match(body(from, to), /unpark\(\);/, what);
});
