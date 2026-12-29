// What this server knows of each computer that helps it: whether somebody has chosen when it is to help, whether it takes films now, and
// whether it gets one only when nobody else does it well: a full-screen program is running there, or it was lost several times.
import { test, after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { UseIt } from '@mediamax/shared';
import { WebSocket } from 'ws';

// (First, before registry.ts, which needs it as well: everywhere else that one comes first.)
const { helperNow, helpers, lossLimits, noteLoss, onHelperChange, setUse, useOf } = await import('../src/services/workers/helpers.ts');
const reg = await import('../src/services/workers/registry.ts');
const { buildApp } = await import('../src/app.ts');
const { workerSocketTiming } = await import('../src/routes/workers.ts');
const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { mbpsOf } = await import('../src/services/gpuSelect.ts');
const { speedMemory } = await import('../src/services/keepUp.ts');
const { getKv, setKv } = await import('../src/services/settings.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { thisServer } = await import('./computers.ts');
const { until } = await import('./film-fake.ts');
const { ask, workerJob } = await import('./film-jobs.ts');

const app = await buildApp();
await app.listen({ port: 0, host: '127.0.0.1' });
after(() => app.close());

const KV = 'workerComputers';
/** What a worker says about a computer on which all is well. */
const GUEST = { paused: false, battery: false, inUse: false, onlyWhenUnused: false, fullScreen: false, free: 0.75, freeMemory: 8e9 };
/** What is known of one that is there, that nobody has chosen anything for, and on which all is well. */
const WELL = { use: null, reachable: true, takesNew: true, onlyWhenBusy: null, free: 0.75, freeMemory: 8e9 };

/** A paired computer whose worker is there, until the end of the test. `guest`: what that says about it; an older worker says nothing. */
function computer(t: TestContext, name: string, guest: object | null = GUEST) {
  const { worker: { id } } = reg.createWorker(name);
  let line: () => void;
  /** It has a new line, whether the old one is closed or not. */
  const comes = () => {
    line = () => {};
    reg.attach(id, { type: 'hello', version: 't', host: 'pc', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: 'http://127.0.0.1:1', guest } as Parameters<typeof reg.attach>[1], line, () => {});
  };
  const leaves = () => reg.detach(id, line);
  const says = (m: object) => reg.onWorkerMessage(id, m as Parameters<typeof reg.onWorkerMessage>[1], line);
  const info = () => reg.listWorkers().find((w) => w.id === id)!;
  t.after(() => void reg.deleteWorker(id));
  comes();
  return {
    id, comes, leaves, info,
    /** Its line breaks, and it is back at once. */
    isLost: () => {
      leaves();
      comes();
    },
    goodbye: () => says({ type: 'goodbye', why: 'stop' }),
    /** Something about its computer is another way now. */
    is: (now: object) => says({ type: 'guest', guest: { ...GUEST, ...now } }),
  };
}

/** Until the end of the test no time goes by but with what this answers. */
function clock(t: TestContext) {
  let now = performance.now();
  t.mock.method(performance, 'now', () => now);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  return (minutes: number) => {
    now += minutes * 60_000;
    t.mock.timers.tick(minutes * 60_000);
  };
}

/** Until the end of the test one loss is enough. */
function oneLossIsOften(t: TestContext) {
  const { times } = lossLimits;
  t.after(() => void (lossLimits.times = times));
  lossLimits.times = 1;
}

test('whether a computer is to help: not chosen yet, then Automatically, kept over a restart of the server', async (t) => {
  const w = computer(t, 'Office');
  assert.deepEqual([useOf(w.id), helperNow(w.id), w.info().use, helpers()], [null, WELL, null, []]);

  assert.equal(setUse(w.id, 'auto'), true);
  assert.deepEqual([useOf(w.id), helperNow(w.id), w.info().use, helpers()], ['auto', { ...WELL, use: 'auto' }, 'auto', [w.id]]);
  assert.deepEqual(getKv(KV, null), { format: 1, choices: { [w.id]: { use: 'auto' } } });
  const restarted: typeof import('../src/services/workers/helpers.ts') = await import('../src/services/workers/helpers.ts?restarted');
  assert.notEqual(restarted.useOf, useOf);
  assert.equal(restarted.useOf(w.id), 'auto');

  setUse(w.id, 'busy');
  assert.deepEqual([helperNow(w.id), helpers()], [{ ...WELL, use: 'busy', onlyWhenBusy: 'chosen' }, [w.id]]);
  assert.deepEqual([w.info().use, w.info().last], ['busy', null], 'that it comes last is what somebody has chosen');
  // It takes films, as far as it goes: whoever chooses leaves it out.
  setUse(w.id, 'never');
  assert.deepEqual([helperNow(w.id), helpers()], [{ ...WELL, use: 'never' }, []]);

  const other = computer(t, 'Kitchen');
  setUse(other.id, 'auto');
  assert.deepEqual([useOf(w.id), useOf(other.id), helpers()], ['never', 'auto', [other.id]]);
});

test('a choice for a computer that isn\'t there, and one that this version doesn\'t know', (t) => {
  const w = computer(t, 'Attic');
  const before = getKv(KV, null);
  assert.equal(setUse('nobody', 'auto'), false);
  assert.deepEqual(getKv(KV, null), before);
  assert.deepEqual(helperNow('nobody'), { use: null, reachable: false, takesNew: false, onlyWhenBusy: null, free: 1, freeMemory: null });

  const chosen = { format: 1, choices: { [w.id]: { use: 'auto' } } };
  const odd = [
    null, 'auto', 7, true, ['auto'], {}, { format: 'x' }, { choices: null }, { choices: 'auto' }, { choices: [{ use: 'auto' }] },
    ...[null, '', 0, false, 'auto', ['auto'], {}, { use: 'at night' }, { use: ['auto'] }].map((choice) => ({ choices: { [w.id]: choice } })),
  ];
  for (const stored of odd) {
    setKv(KV, stored);
    assert.deepEqual([useOf(w.id), helpers()], [null, []], JSON.stringify(stored));
    assert.equal(setUse(w.id, 'auto'), true);
    assert.deepEqual([useOf(w.id), helpers(), getKv(KV, null)], ['auto', [w.id], chosen], `chosen after ${JSON.stringify(stored)}`);
    // When the computer is removed instead, nothing of it is left there.
    const { worker: { id } } = reg.createWorker('Sold');
    setKv(KV, JSON.parse(JSON.stringify(stored).replaceAll(w.id, id)));
    reg.deleteWorker(id);
    assert.doesNotMatch(JSON.stringify(getKv(KV, null)), new RegExp(id), `removed after ${JSON.stringify(stored)}`);
  }
  // What a later version keeps there stays.
  setKv(KV, { format: 1, choices: { [w.id]: { use: 'auto', since: 5 }, else: { use: 'busy' } }, more: ['x'] });
  setUse(w.id, 'never');
  assert.deepEqual(getKv(KV, null), { format: 1, choices: { [w.id]: { use: 'never', since: 5 }, else: { use: 'busy' } }, more: ['x'] });
});

test('three losses within an hour, then an hour without one', async (t) => {
  const later = clock(t);
  const w = computer(t, 'Wi-Fi in the cellar');
  const last = () => {
    const { onlyWhenBusy } = helperNow(w.id);
    assert.equal(w.info().last, onlyWhenBusy, 'the page hears the same');
    return onlyWhenBusy;
  };
  w.isLost();
  later(30);
  w.isLost();
  later(31);
  w.isLost();
  assert.equal(last(), null, 'the first is more than an hour ago');
  later(28);
  w.isLost();
  assert.equal(last(), 'lostOften');
  assert.deepEqual([helperNow(w.id).takesNew, helperNow(w.id).reachable], [true, true], 'it takes films all the same');
  const restarted: typeof import('../src/services/workers/helpers.ts') = await import('../src/services/workers/helpers.ts?forgets');
  assert.equal(restarted.helperNow(w.id).onlyWhenBusy, null, 'after a restart of the server nobody remembers that');

  later(59);
  assert.equal(last(), 'lostOften');
  // Another one: the hour begins again. While it is away it counts as well.
  w.leaves();
  later(59);
  assert.deepEqual([last(), helperNow(w.id).reachable], ['lostOften', false]);
  later(1);
  assert.equal(last(), null);
  // And then it takes three again.
  w.comes();
  w.isLost();
  w.isLost();
  assert.equal(last(), null);
  w.isLost();
  assert.equal(last(), 'lostOften');
});

test('what is a loss: a line that closes without a goodbye, and one whose place a new one takes', (t) => {
  oneLossIsOften(t);
  const w = computer(t, 'Hall');
  assert.equal(helperNow(w.id).onlyWhenBusy, null, 'that it comes is none');
  w.goodbye();
  w.leaves();
  w.comes();
  w.goodbye();
  w.comes();
  assert.equal(helperNow(w.id).onlyWhenBusy, null, 'a goodbye is none, whether its line has closed when it is back or not');
  w.leaves();
  assert.equal(helperNow(w.id).onlyWhenBusy, 'lostOften');

  const other = computer(t, 'Garage');
  other.comes();
  assert.equal(helperNow(other.id).onlyWhenBusy, 'lostOften', 'its old line was still there');
});

test('a line that is cut because nothing comes on it any more is a loss; one that is left open after a goodbye isn\'t', async (t) => {
  oneLossIsOften(t);
  const usual = { ...workerSocketTiming };
  t.after(() => void Object.assign(workerSocketTiming, usual));
  workerSocketTiming.keeps = { pingMs: 50, quietMs: 200 };
  const isCut = async (goodbye: boolean) => {
    const { worker: { id }, key } = reg.createWorker('Says nothing more');
    t.after(() => void reg.deleteWorker(id));
    const ws = new WebSocket(`ws://127.0.0.1:${(app.server.address() as AddressInfo).port}/api/v1/workers/connect`);
    t.after(() => ws.terminate());
    await once(ws, 'open');
    ws.send(JSON.stringify({ type: 'hello', key, version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: 'http://127.0.0.1:1', runs: [] }));
    await until('the hello to arrive', () => reg.workerOnline(id));
    if (goodbye) ws.send(JSON.stringify({ type: 'goodbye' }));
    const [code] = await once(ws, 'close');
    assert.equal(code, 1006, 'cut');
    await until('the server to know it', () => app.websocketServer.clients.size === 0);
    assert.equal(reg.workerOnline(id), false);
    return helperNow(id).onlyWhenBusy;
  };
  assert.deepEqual([await isCut(false), await isCut(true)], ['lostOften', null]);
});

test('paused, on battery, in use with and without the switch: whether a computer takes films, each by itself', (t) => {
  const w = computer(t, 'Notebook');
  const cases: [object, object][] = [
    [{ paused: true }, { takesNew: false }],
    [{ battery: true }, { takesNew: false }],
    [{ inUse: true }, {}],
    [{ onlyWhenUnused: true }, {}],
    [{ inUse: true, onlyWhenUnused: true }, { takesNew: false }],
    [{ fullScreen: true }, { onlyWhenBusy: 'fullScreen' }],
    // Nothing is left there, which is something else than not known.
    [{ free: 0, freeMemory: 0 }, { free: 0, freeMemory: 0 }],
    [{ free: null, freeMemory: null }, { free: 1, freeMemory: null }],
  ];
  for (const [now, differs] of cases) {
    w.is(now);
    assert.deepEqual(helperNow(w.id), { ...WELL, ...differs }, JSON.stringify(now));
    assert.equal(w.info().last, 'fullScreen' in now ? 'fullScreen' : null);
  }
  w.goodbye();
  assert.deepEqual(helperNow(w.id), { ...WELL, reachable: false, takesNew: false, free: 1, freeMemory: null }, 'it is about to go');
  const older = computer(t, 'Older', null);
  assert.deepEqual(helperNow(older.id), { ...WELL, free: 1, freeMemory: null }, 'one that says nothing about its computer takes films');
});

test('why a computer comes last: lost often, before a full-screen program, before what somebody has chosen', (t) => {
  oneLossIsOften(t);
  const w = computer(t, 'Games');
  setUse(w.id, 'busy');
  w.is({ fullScreen: true });
  assert.equal(helperNow(w.id).onlyWhenBusy, 'fullScreen');
  w.isLost();
  w.is({ fullScreen: true });
  assert.deepEqual([helperNow(w.id).onlyWhenBusy, w.info().last, w.info().use], ['lostOften', 'lostOften', 'busy']);
  w.is({});
  assert.equal(helperNow(w.id).onlyWhenBusy, 'lostOften');
});

test('which computers may help in Basic mode: those that are there and that somebody has chosen for it. One that is away isn\'t among them, also while it still has a film', async (t) => {
  const w = await workerJob('Bedroom', {}, { runs: [] });
  const { id } = w.worker;
  /** What the others hear: who may help from then on. */
  const heard: string[][] = [];
  t.after(onHelperChange(() => void heard.push(helpers())));
  assert.deepEqual(helpers(), [], 'nobody has chosen that');
  setUse(id, 'busy');
  assert.deepEqual(helpers(), [id]);
  w.leaves();
  assert.deepEqual(helpers(), []);
  w.returns([]);
  assert.deepEqual([helpers(), heard.splice(0)], [[id], [[id], [], [id]]]);

  w.job.start(0);
  w.leaves();
  assert.deepEqual([mbpsOf(id) > 0, helpers(), heard.splice(0)], [true, [], [[]]]);
  setUse(id, 'never');
  setUse(id, 'auto');
  assert.deepEqual([helpers(), heard.splice(0)], [[], [[], []]]);
  w.job.stop();
  assert.deepEqual([mbpsOf(id), helpers(), heard], [0, [], []], 'the end of its film changes nothing');
});

test('others hear once of each change, but not of free memory, nor of what other programs leave of the processor', (t) => {
  const later = clock(t);
  const w = computer(t, 'Heard of');
  /** What is known of it whenever something is heard. */
  const heard: object[] = [];
  const during = (happens: () => unknown) => {
    heard.length = 0;
    happens();
    return heard.map((now) => ({ ...now }));
  };
  const stop = onHelperChange(() => void heard.push(helperNow(w.id)));
  t.after(stop);

  assert.deepEqual(during(() => w.is({ freeMemory: 1e9 })), []);
  assert.deepEqual(during(() => w.is({ free: 0.1 })), []);
  assert.deepEqual(during(() => w.is({ inUse: true })), [], 'the switch is off');
  assert.deepEqual(during(() => w.is({ inUse: true, onlyWhenUnused: true })), [{ ...WELL, takesNew: false }]);
  assert.deepEqual(during(() => w.is({ battery: true })), [], 'it takes none as before');
  assert.deepEqual(during(() => w.is({})), [WELL]);
  assert.deepEqual(during(() => reg.pauseWorker(w.id, true)), [{ ...WELL, takesNew: false }]);
  assert.deepEqual(during(() => w.is({ paused: true })), [], 'its answer to that');
  assert.deepEqual(during(() => w.is({ fullScreen: true })), [{ ...WELL, onlyWhenBusy: 'fullScreen' }]);
  assert.deepEqual(during(() => setUse(w.id, 'auto')), [{ ...WELL, use: 'auto', onlyWhenBusy: 'fullScreen' }]);
  assert.deepEqual(during(() => setUse(w.id, 'auto')), []);

  // It goes and comes: as one that says goodbye, as one that is lost, and by a new line in the place of the old one.
  const gone = { ...WELL, use: 'auto', reachable: false, takesNew: false, free: 1, freeMemory: null };
  assert.deepEqual(during(w.goodbye), [gone]);
  assert.deepEqual(during(w.leaves), []);
  assert.deepEqual(during(w.comes), [{ ...WELL, use: 'auto' }]);
  assert.deepEqual(during(w.leaves), [gone]);
  assert.deepEqual(during(w.comes), [{ ...WELL, use: 'auto' }]);
  assert.deepEqual(during(w.comes), [], 'it was there all the time');
  assert.deepEqual(during(w.leaves), [{ ...gone, onlyWhenBusy: 'lostOften' }], 'for the third time');
  assert.deepEqual(during(() => later(59)), []);
  assert.deepEqual(during(() => later(1)), [gone], 'an hour has gone by');

  // Another one is paired, which changes nothing before it is there, and removed; then this one, which is away.
  const { worker: other } = reg.createWorker('Paired just now');
  w.comes();
  assert.deepEqual(during(() => w.is({ freeMemory: 2e9 })), []);
  assert.deepEqual(during(() => reg.deleteWorker(other.id)), []);
  w.leaves();
  assert.deepEqual(during(() => reg.deleteWorker(w.id)), [{ ...gone, use: null }]);

  const next = computer(t, 'Next');
  stop();
  assert.deepEqual(during(next.leaves), []);
});

test('one that hears of a change fails at it: the others hear all the same, and the log says so', (t) => {
  const w = computer(t, 'Unheard of');
  t.after(onHelperChange(() => {
    throw new Error('it can\'t deal with that');
  }));
  const heard: (UseIt | null)[] = [];
  t.after(onHelperChange(() => void heard.push(useOf(w.id))));
  assert.equal(setUse(w.id, 'auto'), true);
  assert.deepEqual(heard, ['auto']);
  assert.equal(recentLogLines(5000).filter((l) => /\[WARN\] workers: .*: it can't deal with that$/.test(l)).length, 1);
});

test('an admin chooses whether a computer is to help: its name and its pause stay, and what is refused changes nothing', async (t) => {
  const { id: userId } = await createUser({ username: 'admin-who-chooses', password: 'pw-123456', isAdmin: true });
  const { token } = issueToken(userId, { deviceId: 'd', deviceName: 'Browser', platform: 'web' } as Parameters<typeof issueToken>[1]);
  const headers = { authorization: `Bearer ${token}` };
  const patch = async (id: string, payload: object) => {
    const r = await app.inject({ method: 'PATCH', url: `/api/v1/admin/workers/${id}`, headers, payload });
    const { error, name, use, paused } = r.json();
    return r.statusCode === 200 ? { name, use, paused } : `${r.statusCode} ${error}`;
  };
  const w = computer(t, 'Living room');
  w.is({ paused: true });
  assert.deepEqual(await patch(w.id, { use: 'auto' }), { name: 'Living room', use: 'auto', paused: true });
  assert.deepEqual(await patch(w.id, { name: 'Lounge' }), { name: 'Lounge', use: 'auto', paused: true });
  assert.deepEqual(await patch(w.id, { use: 'busy', name: 'Den', paused: false }), { name: 'Den', use: 'busy', paused: false });

  for (const use of ['at night', '', null, true, ['auto'], {}]) assert.equal(await patch(w.id, { use, name: 'Other', paused: true }), '400 bad_request', JSON.stringify(use));
  assert.equal(await patch('nobody', { use: 'auto' }), '404 worker_unknown');
  w.leaves();
  assert.equal(await patch(w.id, { use: 'never', paused: true }), '409 worker_offline');
  assert.deepEqual([w.info().name, w.info().use, w.info().paused], ['Den', 'busy', false]);
  assert.deepEqual(await patch(w.id, { use: 'never' }), { name: 'Den', use: 'never', paused: false }, 'also while it is away');

  oneLossIsOften(t);
  noteLoss(w.id);
  const list = (await app.inject({ url: '/api/v1/admin/workers', headers })).json() as { id: string; use: UseIt | null; last: string | null }[];
  assert.deepEqual(list.filter((x) => x.id === w.id).map(({ use, last }) => ({ use, last })), [{ use: 'never', last: 'lostOften' }]);
});

test('a computer that is removed leaves nothing behind: its film goes on elsewhere, and paired again it is a new one', async (t) => {
  oneLossIsOften(t);
  // (By a list the film goes on at the next one in it, whatever that has to spare.)
  thisServer(t, [], { mode: 'advanced', balancing: 'priority' });
  const w = await workerJob('Sold');
  const next = await workerJob('Stays');
  const { id } = w.worker;
  const chainOf = (x: typeof w) => (x.job as unknown as { chain: object[] }).chain;
  chainOf(w).push(chainOf(next)[0]);
  setUse(id, 'auto');
  setUse(next.worker.id, 'busy');
  noteLoss(id);
  noteLoss(next.worker.id);
  const kind = { codec: 'h264', above1080: false, hdr: false, burnIn: false } as const;
  for (const x of [id, next.worker.id]) speedMemory.learn(`worker:${x}:cpu`, kind, { height: 720 }, 1, 1080);
  w.job.start(10);
  await w.put(10, 'first');
  /** What is known of it when its conversions look for their next machine. */
  const then: object[] = [];
  const other = reg.startRemoteJob(id, 'another-film', ['-i', '/m/a.mkv', '/t/ff.m3u8'], { input: '/m/a.mkv', outDir: '/t' });
  other.on('exit', () => then.push(helperNow(id), helpers()));
  assert.deepEqual([helperNow(id).use, helperNow(id).onlyWhenBusy, helpers()], ['auto', 'lostOften', [id, next.worker.id]]);
  const mentions = () => db.all<{ key: string; value: string }>('SELECT key, value FROM settings').filter((row) => row.value.includes(id)).map((row) => row.key);
  assert.deepEqual(mentions().sort(), ['transcodeWorkers', KV].sort());

  assert.equal(reg.deleteWorker(id), true);
  const nothing = { use: null, reachable: false, takesNew: false, onlyWhenBusy: null, free: 1, freeMemory: null };
  assert.deepEqual(then, [nothing, [next.worker.id]]);
  await until('the run after it', () => next.starts().length === 1);
  await next.put(11, 'second');
  await ask(w.job, 11);
  assert.deepEqual([mentions(), helperNow(id), helpers()], [[], nothing, [next.worker.id]]);
  assert.equal(speedMemory.clear(`worker:${id}:`), false);
  // Nothing of the other one is gone.
  assert.deepEqual([useOf(next.worker.id), helperNow(next.worker.id).onlyWhenBusy, speedMemory.clear(`worker:${next.worker.id}:`)], ['busy', 'lostOften', true]);

  const again = computer(t, 'Sold');
  assert.notEqual(again.id, id);
  assert.deepEqual([again.info().use, again.info().last, helpers()], [null, null, [next.worker.id]]);
});
