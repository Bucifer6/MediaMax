// Which songs of a top-up go into the queue (src/player/radioQueue.ts, a copy of shared/src/radioQueue.ts): a radio
// that has played everything that fits goes round again instead of stopping. Shuffle in such a queue. And which of two
// starts pressed one after the other wins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { apart, newForQueue, shuffledQueue, startCounter } from '../src/player/radioQueue';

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

/** A seeded PRNG (mulberry32), so a shuffle can be repeated. */
function seeded(n: number): () => number {
  let a = n >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const SHUFFLES = Array.from({ length: 200 }, (_, i) => i + 1);
const twiceRunning = (list: { id: string }[]) => list.filter((x, i) => i && x.id === list[i - 1].id).length;

test('Shuffle: the current song first, then every other one in random order', () => {
  const queue = songs('a', 'b', 'c', 'd', 'e', 'f');
  const orders = SHUFFLES.map((n) => shuffledQueue(queue, 2, seeded(n)));
  for (const q of orders) {
    assert.equal(q[0], queue[2]);
    assert.deepEqual([...ids(q)].sort(), ids(queue));
  }
  assert.ok(new Set(orders.map((q) => ids(q).join(''))).size > 80, 'of the 120 orders there are');
  for (const id of ['a', 'b', 'd', 'e', 'f']) assert.ok(orders.filter((q) => q[1].id === id).length > 20, `${id} is next about one time in five`);
});

test('Shuffle in a radio that has gone round: a played copy of a song that is current or still to come stays out', () => {
  // Second round, at the second b: a to f were played, c to f are still to come again.
  const queue = songs('a', 'b', 'c', 'd', 'e', 'f', 'a', 'b', 'c', 'd', 'e', 'f');
  for (const n of SHUFFLES) {
    const q = shuffledQueue(queue, 7, seeded(n));
    assert.equal(q[0], queue[7]);
    assert.equal(twiceRunning(q), 0, ids(q).join(''));
    assert.deepEqual([...ids(q)].sort(), ['a', 'a', 'b', 'c', 'd', 'e', 'f'], 'a was only played, twice');
    for (const x of q.slice(1)) if (x.id !== 'a') assert.ok(queue.indexOf(x) > 7, 'the copy that is still to come is the one that stays');
  }
});

test('Shuffle keeps a song that was put in twice, with something in between when there is anything', () => {
  for (const n of SHUFFLES) {
    const q = shuffledQueue(songs('x', 'a', 'a', 'b', 'c', 'x'), 0, seeded(n));
    assert.deepEqual([...ids(q)].sort(), ['a', 'a', 'b', 'c', 'x', 'x']);
    assert.equal(twiceRunning(q), 0, ids(q).join(''));
    assert.equal(twiceRunning(shuffledQueue(songs('x', 'a', 'a', 'a', 'b', 'c'), 0, seeded(n))), 0, 'one song is half of the rest');
    assert.deepEqual(ids(shuffledQueue(songs('x', 'x', 'a'), 0, seeded(n))), ['x', 'a', 'x']);
    assert.deepEqual(ids(shuffledQueue(songs('b', 'a', 'a', 'a'), 0, seeded(n))), ['b', 'a', 'a', 'a'], 'nothing else to put between');
  }
});

test('Shuffle with nothing playing, one song or none', () => {
  assert.deepEqual([...ids(shuffledQueue(songs('a', 'b', 'c'), -1))].sort(), ['a', 'b', 'c']);
  assert.deepEqual(ids(shuffledQueue(songs('a'), 0)), ['a']);
  assert.deepEqual(shuffledQueue([], -1), []);
});

test('apart keeps an order and only moves a song that would follow itself', () => {
  assert.deepEqual(ids(apart(songs('a', 'b', 'c', 'a'))), ['a', 'b', 'c', 'a']);
  assert.deepEqual(ids(apart(songs('a', 'b', 'c', 'd', 'd', 'a', 'b'))), ['a', 'b', 'c', 'd', 'a', 'd', 'b']);
  assert.deepEqual(ids(apart(songs('a', 'b', 'b'))), ['b', 'a', 'b'], 'the last two have nothing after them to put between');
  assert.deepEqual(ids(apart(songs('a', 'a'))), ['a', 'a']);
});

test('a long queue is shuffled at once', () => {
  const queue = songs(...Array.from({ length: 5000 }, (_, i) => `s${i % 2600}`));
  const at = performance.now();
  assert.equal(twiceRunning(shuffledQueue(queue, 0, seeded(1))), 0);
  assert.ok(performance.now() - at < 1000);
});

test('the player uses it for the Radio and Endless, with the queue as it is when the answer arrives; the rest never repeats a song', () => {
  // The player needs a browser, so the wiring is read from its source.
  const music = readFileSync(new URL('../src/player/music.tsx', import.meta.url), 'utf8');
  assert.match(music, /const st = stateRef\.current;\s*if \(st\.radio !== radio\) return;\s*const more = newForQueue\(st\.queue, st\.index, /);
  assert.match(music, /const add = mayRepeat \? newForQueue\(st\.queue, st\.index, songs\) : songs\.filter\(\(t\) => !seen\.has\(t\.id\)\);/);
  assert.equal((music.match(/mayRepeat = true;/g) ?? []).length, 1);
  assert.match(music, /mayRepeat = true;\s*more = api\.dj\.mix\(endlessTopUp\(/, 'Endless only: not Your DJ, not the pages of a source');
  assert.match(music, /if \(more\.length\) setQueue\(/, 'nothing new: the queue stays as it is, so nothing asks again');
  assert.match(music, /if \(add\.length\) setQueue\(/);
});

test('the player: a request for more that still runs for a radio or mix that has ended does not hold up the next one', () => {
  // "Play as mix" on one song, started while the last mix was still asking, stopped after that song.
  const music = readFileSync(new URL('../src/player/music.tsx', import.meta.url), 'utf8');
  for (const [ref, session] of [['radioFetching', 'radio'], ['mixFetching', 'mixSession']]) {
    assert.match(music, new RegExp(`if \\(!${session} \\|\\| ${ref}\\.current === ${session} \\|\\| !topUpWanted\\(`), 'waits only for its own');
    assert.match(music, new RegExp(`${ref}\\.current = ${session};`));
    assert.match(music, new RegExp(`\\.finally\\(\\(\\) => \\{\\s*if \\(${ref}\\.current === ${session}\\) ${ref}\\.current = null;`), 'and one that ends late does not let the next ask twice');
  }
});

test('the player: Shuffle and going back to the old order never leave a song next to itself', () => {
  const music = readFileSync(new URL('../src/player/music.tsx', import.meta.url), 'utf8');
  assert.match(music, /list = shuffledQueue\(queue, index\);/);
  assert.match(music, /list = apart\(\[\.\.\.before, \.\.\.queue\.filter\(\(x\) => !kept\.has\(x\)\)\]\);/);
});

test('the player: a Radio ends the mix it was started in, and blends on when that mix did', () => {
  const music = readFileSync(new URL('../src/player/music.tsx', import.meta.url), 'utf8');
  const start = music.slice(music.indexOf('const startRadio = useCallback('), music.indexOf('// Keep the radio going'));
  assert.match(start, /if \(!tracks\.length\) \{[^}]*return;\s*\}[\s\S]*setMixSession\(null\);\s*mixSourceRef\.current = null;/, 'only one that starts');
  assert.match(start, /setRadio\(\{ seedId, label, blend: !!st\.mixSession \|\| !!st\.radio\?\.blend \}\);/);
  assert.match(music, /const automixOn = !!mixSession \|\| !!radio\?\.blend \|\| automixPref;/);
  assert.match(music, /if \(!on\) \{\s*setMixSession\(null\);\s*setRadio\(\(r\) => \(r\?\.blend \? \{ \.\.\.r, blend: false \} : r\)\);/, 'Automix off');
});

/** Presses starts and answers them in any order, as the players do: an answer that is not the newest start's is dropped. */
function pressed() {
  const newStart = startCounter();
  const plays: string[] = [];
  return {
    plays,
    /** A start that asks the server: what it gives back is its answer. */
    ask: (name: string) => {
      const isNewest = newStart();
      return () => {
        if (isNewest()) plays.push(name);
      };
    },
    /** One that plays at once. */
    play: (name: string) => {
      newStart();
      plays.push(name);
    },
  };
}

test('starts: the last one pressed wins, in whatever order the answers come', () => {
  const p = pressed();
  const first = p.ask('first'), second = p.ask('second');
  second();
  first();
  assert.deepEqual(p.plays, ['second'], 'the first answer comes last');
  const third = p.ask('third'), fourth = p.ask('fourth');
  third();
  fourth();
  assert.deepEqual(p.plays, ['second', 'fourth'], 'the answers come in order');
});

test('starts: an ordinary Play also ends the wait for an answer; one that nothing came after is played', () => {
  const p = pressed();
  const radio = p.ask('radio');
  p.play('album');
  radio();
  assert.deepEqual(p.plays, ['album']);
  p.ask('radio two')();
  assert.deepEqual(p.plays, ['album', 'radio two']);
});

test('starts: each player counts its own', () => {
  const one = startCounter(), two = startCounter();
  const isNewest = one();
  two();
  assert.equal(isNewest(), true);
});

test('the player: every start counts, and each one that waits for an answer looks whether it is still the newest', () => {
  const music = readFileSync(new URL('../src/player/music.tsx', import.meta.url), 'utf8');
  const part = (from: string, to: string) => {
    const at = music.indexOf(from);
    assert.ok(at >= 0, from);
    return music.slice(at, music.indexOf(to, at));
  };
  for (const [from, answer] of [
    ['const startRadio = useCallback(', 'const mix = await api.dj.mix('],
    ['const playAsMix = useCallback(', 'const r = await api.dj.order('],
    ['const startYourDj = useCallback(', 'const session = await api.dj.session('],
  ]) {
    const start = part(from, '\n  }, [');
    assert.ok(start.indexOf('const isNewest = newStart();') < start.indexOf('await ') && start.includes('const isNewest = newStart();'), `${from} counts before it asks`);
    assert.match(start.slice(start.indexOf(answer)), /^[^\n]*\n\s*if \(!isNewest\(\)\) return;/, `${from} drops a late answer first of all`);
    assert.match(start, /catch \(e\) \{(\s*console\.debug\([^\n]*)?\s*if \(isNewest\(\)\) toast\./, `${from} says nothing about a late failure`);
  }
  // Play and Mix on an album, an artist, a podcast ...: they look up the songs first.
  for (const lookUp of [part("isNewest = music.newStart();", "if (item.type === 'collection')"), part('export function usePlayAsMix()', '\n}')]) {
    const lines = lookUp.split('\n');
    const asks = lines.flatMap((line, i) => (line.includes('await ') ? [i] : []));
    assert.ok(asks.length > 0);
    for (const i of asks) assert.match(lines[i + 1], /if \(!isNewest\(\)\) return;/, lines[i].trim());
  }
  assert.match(part('      playQueue: (items, start = 0', 'setQueue(list);'), /if \(!items\.length\) return;\s*newStart\(\);/);
  assert.match(part('      enqueue: (items, playNext) => {', 'setQueue('), /if \(!stateRef\.current\.queue\.length\) \{\s*newStart\(\);/, 'a song added to an empty queue plays');
  assert.match(part('      clear: () => {', 'setQueue([]);'), /newStart\(\);/, 'nothing starts after Clear');
});
