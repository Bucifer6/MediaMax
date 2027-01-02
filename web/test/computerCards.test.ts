// What Server settings → Transcoding → Other computers goes by (used by OtherComputers.tsx): one request at a time for each computer
// (src/admin/oneAtATime.ts, the same in the phone app), when the rest of the page hears of a change (src/admin/computerCards.ts), and that a
// request which nobody answers comes to an end (src/api/client.ts). And what it goes by for those that ask to help (src/admin/askToHelp.ts, the same in the
// phone app).
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { HwDetectReport, TranscodeWorkerInfo } from '@mediamax/shared';

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

const { changedElsewhere } = await import('../src/admin/computerCards.ts');
const { oneAtATime } = await import('../src/admin/oneAtATime.ts');
const { requestIsGone, requestIsOver } = await import('../src/admin/askToHelp.ts');
const { api } = await import('../src/api/endpoints.ts');
const { ApiRequestError } = await import('../src/api/client.ts');

test('the rest of the page hears of a new name, connection, report or computer, and of nothing else that an answer has', () => {
  const report = (ranAt: string) => ({ ranAt, methods: [] }) as unknown as HwDetectReport;
  const garage = {
    id: 'garage', name: 'Garage', online: true, report: report('yesterday'), activeJobs: 0, films: 0, lastSeenAt: '2026-12-29T21:10:00.000Z', networkMbps: 94,
    state: 'ready', use: 'auto', paused: false, detecting: false, last: null,
  } as unknown as TranscodeWorkerInfo;
  const attic = { ...garage, id: 'attic', name: 'Attic' };
  const after = (change: Partial<TranscodeWorkerInfo>) => changedElsewhere([garage, attic], [{ ...garage, ...change }, attic]);

  assert.equal(after({}), false, 'the same once more');
  for (const change of [{ id: 'cellar' }, { name: 'Workshop' }, { online: false }, { report: report('today') }, { report: null }]) assert.equal(after(change), true, JSON.stringify(change));
  for (const change of [
    { activeJobs: 2 }, { films: 1 }, { lastSeenAt: '2026-12-29T21:10:05.000Z' }, { networkMbps: 640 }, { state: 'converting' }, { use: 'never' }, { paused: true }, { detecting: true },
    { last: 'lostOften' },
  ] as Partial<TranscodeWorkerInfo>[]) assert.equal(after(change), false, JSON.stringify(change));

  assert.deepEqual([changedElsewhere([garage], [garage, attic]), changedElsewhere([garage, attic], [garage])], [true, true], 'one more, one less');
  assert.deepEqual([changedElsewhere(null, []), changedElsewhere(null, [garage])], [true, true], 'the first answer');
});

test('which errors say that a request to help is over: the server\'s three, of which one says that it was approved; and the phone app goes by the same', () => {
  const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
  const codes = [...read('../../server/src/services/workers/asking.ts').matchAll(/'(request_\w+)'/g)].map(([, code]) => code!);
  assert.deepEqual([...new Set(codes)].sort(), ['request_approved', 'request_gone', 'request_unknown']);
  assert.deepEqual([codes.every(requestIsOver), codes.filter((code) => !requestIsGone(code))], [true, ['request_approved']]);
  assert.deepEqual(['worker_unknown', 'network', ''].map(requestIsOver), [false, false, false]);
  for (const copy of ['../src/admin/', '../../apps/mobile/src/admin/']) assert.equal(read(`${copy}askToHelp.ts`), read('../../shared/src/askToHelp.ts'), 'run npm run sync-types');
});

test('one request at a time: what is pressed meanwhile isn\'t sent, also not later; and it goes on when one has failed', async () => {
  const [sent, shown]: [string[], (string | null)[]] = [[], []];
  const ends: ((e?: Error) => void)[] = [];
  const one = oneAtATime<string>((now) => void shown.push(now));
  const press = (what: string) => one(what, () => {
    sent.push(what);
    return new Promise<void>((ok, fails) => void ends.push((e) => (e ? fails(e) : ok())));
  });
  const first = press('pause');
  await Promise.all([press('go on'), press('remove')]);
  assert.deepEqual([sent, shown], [['pause'], ['pause']]);
  ends[0]();
  await first;
  assert.deepEqual([sent, shown], [['pause'], ['pause', null]]);

  const second = press('go on');
  ends[1](new Error('no network'));
  await assert.rejects(second, /no network/);
  assert.deepEqual(shown.slice(2), ['go on', null]);
  const third = press('remove');
  ends[2]();
  await third;
  assert.deepEqual([sent, shown.at(-1)], [['pause', 'go on', 'remove'], null]);
});

test('of what may wait for its turn the last is sent after the one on its way, and is to be seen until then; anything else is still left out', async () => {
  const [sent, shown]: [string[], (string | null)[]] = [[], []];
  const ends: ((e?: Error) => void)[] = [];
  const choice = (what: string) => what.startsWith('use ');
  const one = oneAtATime<string>((now) => void shown.push(now), (what, onItsWay) => choice(what) && choice(onItsWay));
  const press = (what: string) => one(what, () => {
    sent.push(what);
    return new Promise<void>((ok, fails) => void ends.push((e) => (e ? fails(e) : ok())));
  });
  // The arrow keys on a closed select: each step is a choice.
  const first = press('use auto');
  await Promise.all([press('use busy'), press('use never'), press('pause')]);
  assert.deepEqual([sent, shown], [['use auto'], ['use auto', 'use busy', 'use never']]);
  ends[0]();
  await new Promise(setImmediate);
  assert.deepEqual([sent, shown.at(-1)], [['use auto', 'use never'], 'use never'], 'never a moment without it');
  assert.ok(!shown.includes(null));
  ends[1]();
  await first;
  assert.deepEqual([sent.length, shown.at(-1)], [2, null]);

  // The one before it was refused: it is what somebody wants all the same.
  const refused = press('use auto');
  await press('use busy');
  ends[2](new Error('no network'));
  await new Promise(setImmediate);
  assert.equal(sent.at(-1), 'use busy');
  ends[3]();
  await assert.rejects(refused, /no network/);
  assert.equal(shown.at(-1), null);
  // Nothing waits behind a request of another kind.
  const other = press('pause');
  await press('use never');
  ends[4]();
  await other;
  assert.deepEqual([sent.slice(4), shown.at(-1)], [['pause'], null]);
});

/** A server that takes every request and never says a word, or only the beginning of its answer. */
function silent(t: TestContext, answersWith?: string) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(globalThis, 'fetch', (_url: string, { signal }: RequestInit) => {
    const never = (end: (e: unknown) => void) => signal?.addEventListener('abort', () => end(signal.reason));
    if (!answersWith) return new Promise((_ok, fails) => never(fails));
    const body = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(answersWith)); never((e) => c.error(e)); } });
    return Promise.resolve(new Response(body, { headers: { 'content-type': 'application/json' } }));
  });
  return () => new Promise((resolve) => setImmediate(resolve));
}

for (const [what, answersWith] of [['nobody answers', undefined], ['the answer breaks off', '[{"id":']] as const) {
  test(`a request about another computer is given up after 20 s when ${what}, so that nothing waits for good`, async (t) => {
    const heard = silent(t, answersWith);
    const ended: string[] = [];
    const requests = {
      list: api.admin.workers(), pair: api.admin.pairWorker('Garage'), change: api.admin.updateWorker('w', { paused: true }), test: api.admin.detectWorker('w'), remove: api.admin.removeWorker('w'),
    };
    for (const [name, request] of Object.entries(requests)) {
      void (request as Promise<unknown>).then(() => ended.push(`${name}: answered`), (e: unknown) => ended.push(`${name}: ${e instanceof ApiRequestError ? `${e.status} ${e.code}: ${e.message}` : String(e)}`));
    }
    await heard();
    t.mock.timers.tick(19_999);
    await heard();
    assert.deepEqual(ended, []);
    t.mock.timers.tick(1);
    await heard();
    assert.deepEqual(ended.sort(), Object.keys(requests).sort().map((name) => `${name}: 0 network: Server unreachable`));
  });
}
