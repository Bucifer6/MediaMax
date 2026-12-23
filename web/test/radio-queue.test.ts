// Which songs of a top-up go into the queue (src/player/radioQueue.ts, a copy of shared/src/radioQueue.ts): a radio
// that has played everything that fits goes round again instead of stopping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newForQueue } from '../src/player/radioQueue';

const songs = (...ids: string[]) => ids.map((id) => ({ id }));
const ids = (list: { id: string }[]) => list.map((x) => x.id);

test('leaves out the current song, what is still to come and a song twice in the answer; keeps the order', () => {
  const queue = songs('a', 'b', 'c', 'd');
  assert.deepEqual(ids(newForQueue(queue, 2, songs('x', 'c', 'd', 'y', 'x'))), ['x', 'y']);
});

test('a song that has been played may come again', () => {
  assert.deepEqual(ids(newForQueue(songs('a', 'b', 'c', 'd'), 2, songs('b', 'd', 'a'))), ['b', 'a']);
  assert.deepEqual(ids(newForQueue(songs('a', 'b', 'a'), 1, songs('b', 'a'))), [], 'played, but also still to come');
});

test('gives back the songs of the answer themselves; nothing new is an empty list', () => {
  const answer = songs('x');
  assert.equal(newForQueue([], -1, answer)[0], answer[0]);
  assert.deepEqual(newForQueue(songs('a'), 0, songs('a')), []);
  assert.deepEqual(newForQueue(songs('a'), 0, []), []);
  assert.deepEqual(ids(newForQueue(songs('a', 'b'), -1, songs('a', 'c'))), ['c'], 'nothing playing yet: the whole queue is to come');
});

/** The server's answer when everything that fits is in `history`: played longest ago first, never the last few. */
function playedOut(pool: string[], history: string[], count: number): { id: string }[] {
  const unplayed = pool.filter((id) => !history.includes(id));
  if (unplayed.length) return songs(...unplayed.slice(0, count));
  const last = new Map(history.map((id, i) => [id, i]));
  const justPlayed = new Set([...pool].sort((x, y) => last.get(y)! - last.get(x)!).slice(0, Math.min(3, pool.length - 1)));
  return songs(...pool.filter((id) => !justPlayed.has(id)).sort((x, y) => last.get(x)! - last.get(y)!).slice(0, count));
}

for (const size of [2, 4, 6, 12]) {
  test(`a radio over ${size} songs goes on for 60, never the same song twice running, and does not keep asking`, () => {
    const pool = Array.from({ length: size }, (_, i) => `s${i}`);
    let queue = songs(...pool.slice(0, 25));
    let asked = 0;
    for (let index = 0; index < 60; index++) {
      assert.ok(queue[index], `the radio stopped after ${index} songs`);
      if (index) assert.notEqual(queue[index].id, queue[index - 1].id);
      // As the players' effect: asked again only when the queue changed.
      for (let more = true; more && queue.length - index - 1 < 5;) {
        asked++;
        const add = newForQueue(queue, index, playedOut(pool, ids(queue), 10));
        more = add.length > 0;
        if (more) queue = [...queue, ...add];
      }
    }
    assert.ok(asked <= 180, `asked ${asked} times in 60 songs`);
  });
}

test('the player uses it for the Radio and Endless, with the queue as it is when the answer arrives; the rest never repeats a song', () => {
  // The player needs a browser, so the wiring is read from its source.
  const music = readFileSync(new URL('../src/player/music.tsx', import.meta.url), 'utf8');
  assert.match(music, /const st = stateRef\.current;\s*if \(st\.radio\?\.seedId !== radio\.seedId\) return;\s*const more = newForQueue\(st\.queue, st\.index, /);
  assert.match(music, /const add = mayRepeat \? newForQueue\(st\.queue, st\.index, songs\) : songs\.filter\(\(t\) => !seen\.has\(t\.id\)\);/);
  assert.equal((music.match(/mayRepeat = true;/g) ?? []).length, 1);
  assert.match(music, /mayRepeat = true;\s*more = api\.dj\.mix\(endlessTopUp\(/, 'Endless only: not Your DJ, not the pages of a source');
  assert.match(music, /if \(more\.length\) setQueue\(/, 'nothing new: the queue stays as it is, so nothing asks again');
  assert.match(music, /if \(add\.length\) setQueue\(/);
});
