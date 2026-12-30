import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Conversions, keptToLimit } from '../../scripts/lib/evening.mjs';

/* What scripts/sharing-evening.mjs judges by. The evening itself takes six minutes and a quiet machine, so it isn't part of the tests; here its judge gets
   evenings that never were, and lines and figures of some that were. */

const HERE = 'this server';
const CPU = 'CPU (Intel(R) Xeon(R) Processor @ 2.10GHz, 4 threads)';

/** An evening whose server says and does what the test wants. `at`: the conversions that have a converter at the server now. */
function anEvening(limit = 1) {
  const at = new Set<string>();
  const conversions = new Conversions({
    computerOf: (device: string) => ['Garage PC', 'Attic PC'].find((name) => device.startsWith(`${name} `)) ?? HERE,
    here: HERE, converters: () => [...at].map((id) => `/ffmpeg\0-i\0/films/a.mkv\0-f\0hls\0/transcodes/${id}/list.m3u8\0`),
  });
  const says = (id: string, what: string) => conversions.note(`2026-12-29T20:23:03.697Z [DEBUG] placing: Conversion ${id}: ${what}`);
  /** `begins`: its converter is there at once; else it is still to come. */
  const goesTo = (id: string, computer: string, begins = true) => {
    says(id, computer === HERE ? 'goes to Software (CPU), 4.81 to spare (comfortable)' : `goes to ${computer} · ${CPU}, 1.34 to spare (well enough)`);
    at.delete(id);
    if (computer === HERE && begins) at.add(id);
  };
  return { at, says, goesTo, conversions, kept: (most: number) => keptToLimit(conversions.choices, HERE, most, limit) };
}

test('two films that are playing come to the server in the same moment: the second one counts as above the limit, though the first has no converter yet', () => {
  const e = anEvening();
  for (const id of ['one', 'two']) e.goesTo(id, 'Garage PC');
  for (const id of ['one', 'two']) e.goesTo(id, HERE, false);
  for (const id of ['one', 'two']) e.at.add(id);
  e.goesTo('new', 'Attic PC');
  assert.deepEqual(e.kept(2), { ok: true, most: 2, newAbove: 0, playingAbove: 1, foundItFull: 1 });
});

test('a film that is playing and comes on top of the limit allows itself, and no other one', () => {
  const e = anEvening();
  e.goesTo('one', HERE);
  e.goesTo('two', 'Garage PC');
  e.goesTo('two', HERE);
  assert.equal(e.kept(2).ok, true);
  assert.equal(e.kept(3).ok, false);
});

test('a new film above the limit isn\'t allowed, whether the one before it has its converter or not', () => {
  for (const begins of [true, false]) {
    const e = anEvening();
    e.goesTo('one', HERE, begins);
    e.goesTo('two', HERE);
    assert.deepEqual(e.kept(2), { ok: false, most: 2, newAbove: 1, playingAbove: 0, foundItFull: 1 });
  }
});

test('a film takes no place any more when its viewer has gone, when all of it is made and when it is elsewhere; and it takes one again', () => {
  const leaves: Record<string, (e: ReturnType<typeof anEvening>) => void> = {
    'its viewer has gone': (e) => e.conversions.end('one'),
    'all of it is made': (e) => e.says('one', 'no longer counts as at work (finished from part 59 to the end)'),
    'it is elsewhere': (e) => e.goesTo('one', 'Garage PC'),
  };
  for (const [why, leave] of Object.entries(leaves)) {
    const e = anEvening();
    e.goesTo('one', HERE);
    leave(e);
    e.at.delete('one');
    e.goesTo('two', HERE);
    assert.deepEqual(e.conversions.choices.at(-1), { id: 'two', from: null, to: HERE, here: 0 }, why);
  }
  // (Its viewer has skipped back to where parts are missing.)
  const e = anEvening();
  e.goesTo('one', HERE);
  leaves['all of it is made'](e);
  e.says('one', 'run from part 3 (skip)');
  e.at.clear();
  e.goesTo('two', 'Attic PC');
  assert.equal(e.conversions.choices.at(-1)!.here, 1);
});

test('nobody watches any more: none of the films before takes a place', () => {
  const e = anEvening();
  for (const id of ['one', 'two']) e.goesTo(id, HERE, false);
  e.conversions.end();
  e.goesTo('three', HERE);
  assert.equal(e.conversions.choices.at(-1)!.here, 0);
});

test('a converter counts too when the log has said nothing of its film', () => {
  const e = anEvening();
  e.at.add('unknown');
  e.goesTo('one', HERE);
  assert.deepEqual(e.kept(2), { ok: false, most: 2, newAbove: 1, playingAbove: 0, foundItFull: 1 });
});
