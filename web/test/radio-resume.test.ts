// A radio or an Endless mix carries on after the page is opened again (src/player/radioTopUp.ts): what is kept of it, and
// that it then asks for more songs exactly as the one that was started.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { DjMixRequest } from '@mediamax/shared';
import { fromSaved, toSaved } from '../src/player/musicResume';
import { endlessTopUp, radioToSave, radioTopUp, restoredRadio, topUpWanted, type RunningRadio } from '../src/player/radioTopUp';

const NOW = 5000;
const queue = Array.from({ length: 30 }, (_, i) => ({ id: `t${i}`, type: 'track' }));
const ids = queue.map((q) => q.id);
const none: RunningRadio = { radio: null, request: {}, mix: null, endless: true, anchorIds: undefined };
/** What the server resolved for a radio, as startRadio keeps it. */
const request = {
  seedItemId: 's1', count: 25, history: ['old'], anchorIds: ['s1', 's2'], energyPct: 0.42, harmonic: true, curve: 'steady', mode: 'mix', presetId: undefined,
} as DjMixRequest;
/** Saved, written to the browser's storage, and read back on the next visit. */
const nextVisit = (r: RunningRadio) => {
  const stored = JSON.stringify(toSaved(queue, 27, 1000, false, NOW, radioToSave(r)));
  return { stored: JSON.parse(stored) as { radio?: { request: object } }, back: restoredRadio(fromSaved(JSON.parse(stored), NOW)!.radio) };
};
/** As it goes over the wire (undefined fields are not sent). */
const sent = (x: unknown) => JSON.parse(JSON.stringify(x)) as Record<string, unknown>;

test('a radio opened again has its name and seed, and asks exactly as the one that was started', () => {
  const { stored, back } = nextVisit({ ...none, radio: { seedId: 's1', label: 'Radio based on Song' }, request });
  assert.ok(!('history' in stored.radio!.request) && !('count' in stored.radio!.request));
  assert.deepEqual(back.radio, { seedId: 's1', label: 'Radio based on Song' });
  assert.equal(back.mix, null);
  assert.deepEqual(sent(radioTopUp(back.request, ids)), sent(radioTopUp(request, ids)));
  assert.deepEqual(sent(radioTopUp(back.request, ids)), { anchorIds: ['s1', 's2'], energyPct: 0.42, harmonic: true, curve: 'steady', mode: 'mix', history: ids, count: 10 });
});

test('an Endless mix opened again keeps its name and its anchor', () => {
  const settings = { transitions: 'auto', presetId: undefined } as const;
  const { stored, back } = nextVisit({ ...none, mix: { label: 'House' }, anchorIds: ['a1', 'a2'], request });
  assert.deepEqual(stored.radio, { kind: 'mix', label: 'House', request: { anchorIds: ['a1', 'a2'] } }, 'nothing left from an earlier radio');
  assert.deepEqual(back.mix, { label: 'House' });
  assert.equal(back.radio, null);
  assert.deepEqual(sent(endlessTopUp(ids, back.anchorIds, settings)), sent(endlessTopUp(ids, ['a1', 'a2'], settings)));
});

test('a mix that has not asked for similar songs yet anchors on the last ten of its queue, then as now', () => {
  const { back } = nextVisit({ ...none, mix: { label: 'House' } });
  assert.equal(back.anchorIds, undefined);
  assert.deepEqual(endlessTopUp(ids, back.anchorIds, { transitions: 'auto', presetId: 'p' }), {
    history: ids, count: 10, mode: 'mix', anchorIds: ids.slice(-10), harmonic: true, curve: 'steady', transitions: 'auto', maxStretchPct: 6, presetId: 'p',
  });
});

test('Your DJ comes back as an Endless mix under its name', () => {
  // The player names it with a getter (it follows the interface language).
  const { back } = nextVisit({ ...none, mix: { get label() { return 'Your DJ'; } } });
  assert.deepEqual(back.mix, { label: 'Your DJ' });
});

test('nothing is kept with Endless off, or once the radio or mix has ended', () => {
  assert.equal(radioToSave({ ...none, mix: { label: 'House' }, endless: false, anchorIds: ['a1'] }), undefined);
  assert.equal(radioToSave({ ...none, request, anchorIds: ['a1'] }), undefined, 'what they asked with may still be there');
  assert.ok(!('radio' in nextVisit({ ...none, request }).stored));
});

test('a radio does not depend on Endless, and one started during a mix is what is kept', () => {
  const r = { seedId: 's1', label: 'Radio based on Song' };
  assert.equal(radioToSave({ ...none, radio: r, request, endless: false })?.kind, 'radio');
  assert.equal(radioToSave({ ...none, radio: r, request, mix: { label: 'House' }, anchorIds: ['a1'] })?.kind, 'radio');
});

test('nothing to carry on: no radio, a phone\'s Shuffle All, a damaged anchor', () => {
  assert.deepEqual(restoredRadio(undefined), { radio: null, request: {}, mix: null, anchorIds: undefined });
  assert.deepEqual(restoredRadio({ kind: 'random', label: 'Shuffle All', request: { seed: 1 } }), { radio: null, request: {}, mix: null, anchorIds: undefined });
  assert.equal(restoredRadio({ kind: 'mix', label: 'House', request: { anchorIds: 'a1' } }).anchorIds, undefined);
  assert.equal(restoredRadio({ kind: 'mix', label: 'House', request: { anchorIds: ['a1', 2] } }).anchorIds, undefined);
});

test('more songs are wanted when fewer than five are left, never for a restored queue before Play', () => {
  const wanted = (o: object) => topUpWanted({ parked: false, queueLength: 10, index: 5, ...o });
  assert.equal(wanted({}), true, '4 left');
  assert.equal(wanted({ index: 4 }), false, '5 left');
  assert.equal(wanted({ index: 9 }), true, 'the last song');
  assert.equal(wanted({ index: -1 }), false, 'nothing playing yet');
  assert.equal(wanted({ parked: true }), false);
});

test('the player: no plan and no more songs before Play, and whatever starts a song lets the restored queue go', () => {
  // The player needs a browser, so the wiring is read from its source (the decisions above are the pure helpers).
  const music = readFileSync(new URL('../src/player/music.tsx', import.meta.url), 'utf8');
  assert.equal((music.match(/!topUpWanted\(\{ parked: isParked, queueLength: queue\.length, index \}\)\) return;/g) ?? []).length, 2, 'the Radio and the mix wait for Play');
  assert.match(music, /if \(isParked \|\| !automixOn \|\| /, 'so does the plan of the next mix (its analysis)');
  assert.match(music, /useEffect\(\(\) => saveResume\(\), \[queue, index, shuffle, radio, mixSession, endless, saveResume\]\);/, 'a radio that starts or ends is stored at once');
  const body = (from: string, to: string) => {
    const at = music.indexOf(from);
    assert.ok(at >= 0, from);
    return music.slice(at, music.indexOf(to, at));
  };
  for (const [what, from, to] of [
    ['Play', 'playQueue: (items, start = 0', 'setQueue(list)'],
    ['a radio', 'const startRadio = useCallback(', 'setRadio({'],
    ['a mix', 'const playAsMix = useCallback(', 'setMixSession({'],
    ['Your DJ', 'const startYourDj = useCallback(', 'setMixSession({'],
    ['a tap in the queue', 'const goto = useCallback(', 'setIndex(i)'],
    ['Next', 'const next = useCallback(', 'setIndex(n)'],
    ['Previous', '    const { index: i } = stateRef.current;\n    if (i > 0)', 'setIndex(i - 1)'],
    ['Play on the restored queue', 'const togglePlayback = useCallback(', 'startAtRef.current ='],
    ['Clear', '      clear: () => {', 'setQueue([])'],
  ]) assert.match(body(from!, to!), /\bunpark\(\);/, what);
});
