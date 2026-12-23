// Pick up where you left off (src/player/musicResume.ts, a copy of shared/src/musicResume.ts): what is kept, what is
// refused when read back, and where Play starts the restored song.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromSaved, RESUME_MAX_AGE_MS, RESUME_MAX_ITEMS, resumeStartMs, toSaved } from '../src/player/musicResume';

const track = (i: number) => ({ id: `t${i}`, type: 'track', media: [{ big: true }], chapters: [] });

test('keeps the queue around the current song, without files, and the position', () => {
  const q = Array.from({ length: 500 }, (_, i) => track(i));
  const s = toSaved(q, 300, 61234.6, true, 1000)!;
  assert.equal(s.queue.length, RESUME_MAX_ITEMS);
  assert.equal(s.queue[s.index].id, 't300');
  assert.equal(s.index, 50, 'fifty songs kept before the current one');
  assert.equal(s.positionMs, 61235);
  assert.equal(s.shuffle, true);
  assert.ok(!('media' in s.queue[0]) && !('chapters' in s.queue[0]));
  const end = toSaved(q, 499, 0, false, 1000)!;
  assert.equal(end.queue.length, RESUME_MAX_ITEMS);
  assert.equal(end.queue[end.index].id, 't499');
  assert.equal(toSaved([], 0, 0, false), null);
  assert.equal(toSaved(q, -1, 0, false), null);
});

test('live stations and live plugin streams keep no position', () => {
  assert.equal(toSaved([{ id: 'livech:1', type: 'station' }], 0, 9000, false)!.positionMs, 0);
  assert.equal(toSaved([{ id: 'ext:a', type: 'video', external: { live: true } }], 0, 9000, false)!.positionMs, 0);
});

test('reading back: damaged, old or out-of-range sessions are refused', () => {
  const now = 10 * RESUME_MAX_AGE_MS;
  const ok = toSaved([track(1), track(2)], 1, 5000, false, now)!;
  assert.deepEqual(fromSaved(JSON.parse(JSON.stringify(ok)), now)?.index, 1);
  assert.equal(fromSaved(null, now), null);
  assert.equal(fromSaved({ ...ok, v: 2 }, now), null);
  assert.equal(fromSaved({ ...ok, index: 5 }, now), null);
  assert.equal(fromSaved({ ...ok, queue: [{ id: 1 }] }, now), null);
  assert.equal(fromSaved({ ...ok, savedAt: now - RESUME_MAX_AGE_MS - 1 }, now), null);
});

test('Play starts at the saved place, or from the start when the song had finished', () => {
  assert.equal(resumeStartMs(60000, 200000), 60000);
  assert.equal(resumeStartMs(198000, 200000), 0);
  assert.equal(resumeStartMs(60000, null), 60000);
  assert.equal(resumeStartMs(0, 200000), 0);
});

const radio = { kind: 'radio', label: 'Radio based on Song', seedId: 't9', request: { anchorIds: ['t9'], energyPct: 0.4, mode: 'radio' } } as const;
const saveAndRead = (r: unknown) => {
  const now = 5000;
  const s = JSON.parse(JSON.stringify(toSaved([track(1), track(2)], 1, 5000, false, now)));
  return fromSaved({ ...s, radio: r }, now);
};

test('the radio the queue came from is kept, without the history or the count of its last request', () => {
  const asked = { ...radio, request: { ...radio.request, history: ['t1', 't2'], count: 25 } };
  const s = toSaved([track(1), track(2)], 1, 5000, false, 5000, asked)!;
  assert.equal(s.v, 1, 'an older app still reads it');
  assert.deepEqual(s.radio, radio);
  assert.deepEqual(asked.request.history, ['t1', 't2'], 'the running radio keeps its own request');
  assert.deepEqual(fromSaved(JSON.parse(JSON.stringify(s)), 5000)?.radio, radio);
});

test('no radio: nothing is stored for it, and a session saved before radios were kept reads as before', () => {
  const s = toSaved([track(1)], 0, 0, false, 5000)!;
  assert.ok(!('radio' in s));
  assert.ok(!('radio' in fromSaved(JSON.parse(JSON.stringify(s)), 5000)!));
});

test('every kind reads back; seedId is optional', () => {
  for (const kind of ['radio', 'mix', 'random'] as const) {
    assert.deepEqual(saveAndRead({ kind, label: 'L', request: {} })?.radio, { kind, label: 'L', request: {} });
  }
  assert.equal(saveAndRead({ ...radio, label: 'x'.repeat(300) })?.radio?.label.length, 300);
  assert.deepEqual(saveAndRead({ ...radio, request: { ...radio.request, history: ['a'], count: 3 }, extra: 1 })?.radio, radio);
});

test('a damaged radio is left out; the queue is still restored', () => {
  const damaged: [string, unknown][] = [
    ['not an object', 'radio'], ['null', null], ['a list', [radio]], ['unknown kind', { ...radio, kind: 'station' }],
    ['no label', { ...radio, label: undefined }], ['empty label', { ...radio, label: '' }], ['label too long', { ...radio, label: 'x'.repeat(301) }],
    ['label not text', { ...radio, label: 7 }], ['no request', { ...radio, request: undefined }], ['request null', { ...radio, request: null }],
    ['request a list', { ...radio, request: [] }], ['request not an object', { ...radio, request: 'x' }], ['seedId not text', { ...radio, seedId: 7 }],
  ];
  for (const [what, r] of damaged) {
    const back = saveAndRead(r);
    assert.deepEqual(back?.queue.map((q) => q.id), ['t1', 't2'], what);
    assert.ok(!('radio' in back!), what);
  }
});

test('a radio named after a very long title is kept, its name cut', () => {
  const s = toSaved([track(1)], 0, 0, false, 5000, { ...radio, label: 'x'.repeat(400) })!;
  assert.equal(fromSaved(JSON.parse(JSON.stringify(s)), 5000)?.radio?.label.length, 300);
});
