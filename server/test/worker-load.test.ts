// What other programs leave of a worker's processor, worked out from two samples (worker/load.ts). Which film counts for what, and which samples say nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Load, LoadSample } from '../src/worker/load.ts';
const { loadBetween } = await import('../src/worker/load.ts');

/** 2 s on a computer with 4 threads, which can do 8000 ms of work in them. `used`: the work of all programs, ours too. The films have so many ms by the first sample and by the second. */
function load({ used, own = 0, films = {}, onCard = [], ms = 2000 }: { used: number; own?: number; films?: Record<number, [number | null, number | null]>; onCard?: number[]; ms?: number }): Load | null {
  const sample = (i: 0 | 1): LoadSample => ({
    at: 50_000 + i * ms, busyMs: 900_000 + i * used, threads: 4, ownMs: 700 + i * own,
    films: new Map(Object.entries(films).flatMap(([pid, its]) => (its[i] === null ? [] : [[Number(pid), its[i]] as const]))),
  });
  const its = loadBetween(sample(0), sample(1), (pid) => onCard.includes(pid));
  // (0.1 + 0.2 isn't quite 0.3.)
  return its && { others: Math.round(its.others * 1e6) / 1e6, free: Math.round(its.free * 1e6) / 1e6 };
}

test('nothing is at work: all of it is free', () => {
  assert.deepEqual(load({ used: 0 }), { others: 0, free: 1 });
});

test('another program keeps one thread in four busy', () => {
  assert.deepEqual(load({ used: 2000 }), { others: 0.25, free: 0.75 });
});

test('a film on the processor doesn\'t count as taken, and isn\'t others\' work', () => {
  assert.deepEqual(load({ used: 6000, films: { 71: [40_000, 46_000] } }), { others: 0, free: 1 });
  assert.deepEqual(load({ used: 8000, films: { 71: [40_000, 46_000] } }), { others: 0.25, free: 0.75 });
});

test('what a film on a card uses of the processor counts as taken, though it isn\'t others\' work', () => {
  assert.deepEqual(load({ used: 800, films: { 71: [1000, 1800] }, onCard: [71] }), { others: 0, free: 0.9 });
  // One of each, and another program.
  assert.deepEqual(load({ used: 6800, films: { 71: [1000, 1800], 72: [5000, 9000] }, onCard: [71] }), { others: 0.25, free: 0.65 });
});

test('the worker\'s own work is nobody else\'s', () => {
  assert.deepEqual(load({ used: 2400, own: 400 }), { others: 0.25, free: 0.75 });
});

test('a film that begins between the two samples: all that it has used counts as its own', () => {
  assert.deepEqual(load({ used: 5000, films: { 71: [null, 3000] } }), { others: 0.25, free: 0.75 });
});

test('a film with more time than the whole processor had between the two was at work before the first one, which doesn\'t name it: they say nothing', () => {
  assert.equal(load({ used: 2800, films: { 71: [null, 60_800] }, onCard: [71] }), null);
  assert.equal(load({ used: 6000, films: { 71: [null, 60_800] } }), null);
  // Two of them, each with less.
  assert.equal(load({ used: 6000, films: { 71: [null, 5000], 72: [null, 5000] } }), null);
});

test('a film that has all of the processor: its time and that of the computer aren\'t taken in the same moment, so it can seem a little more than all', () => {
  assert.deepEqual(load({ used: 8000, films: { 71: [40_000, 48_100] } }), { others: 0, free: 1 });
});

test('a film that has ended between the two: nobody knows what it still used, so they say nothing', () => {
  assert.equal(load({ used: 5000, films: { 71: [40_000, null] } }), null);
  assert.equal(load({ used: 5000, films: { 71: [40_000, null], 72: [5000, 6000] } }), null);
});

test('a process number that comes again with less time is another program: they say nothing', () => {
  assert.equal(load({ used: 5000, films: { 71: [40_000, 300] } }), null);
});

test('figures that don\'t quite fit together stay between nothing and all', () => {
  assert.deepEqual(load({ used: 3000, films: { 71: [40_000, 43_100] } }), { others: 0, free: 1 });
  assert.deepEqual(load({ used: 8100 }), { others: 1, free: 0 });
  assert.deepEqual(load({ used: 7600, films: { 71: [0, 900] }, onCard: [71] }), { others: 0.8375, free: 0.05 });
  assert.deepEqual(load({ used: 8100, films: { 71: [0, 900] }, onCard: [71] }), { others: 0.9, free: 0 });
});

test('two samples with no time between them say nothing', () => {
  assert.equal(load({ used: 0, ms: 0 }), null);
});
