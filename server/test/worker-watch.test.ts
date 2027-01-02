// The program that does for a worker what Node can't do on Windows, from the worker's side (worker/watch.ts): it keeps the computer awake while a film counts, and
// tells of sleep and shutdown. A stand-in speaks its words here (worker-program.ts COPY); the program itself is tried by scripts/worker-tray-check.mjs.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import type { WatchState } from '../src/worker/watch.ts';
import type { WorkerRun } from '../src/worker/main.ts';

const { keepsAwake, Watch, watchSpawn, watchTiming } = await import('../src/worker/watch.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { sleep, until } = await import('./film-fake.ts');
const { WORKS, converter, converting, goesOn, letIn, startCopy, there, unplug, upToDate } = await import('./worker-program.ts');

const MIN = 60_000;
const run = (stillSince: number | null = null): WorkerRun => ({ jobId: 'job-0', pid: 71, onCard: true, stillSince });

test('the computer is kept awake while a film counts, also while its converter rests because it is far ahead', () => {
  assert.equal(keepsAwake([run()], null, 500 * MIN), true);
  assert.equal(keepsAwake([run(500 * MIN - 90_000)], null, 500 * MIN), true);
});

test('a film that its viewer has paused keeps it awake for 30 minutes, unless another one is at work', () => {
  const at = 500 * MIN;
  assert.equal(keepsAwake([run(at)], null, at + 30 * MIN - 1), true);
  assert.equal(keepsAwake([run(at)], null, at + 30 * MIN), false);
  assert.equal(keepsAwake([run(at), run()], null, at + 30 * MIN), true);
});

test('it is kept awake for 2 minutes after the last film, for the next one may begin; without any it isn\'t', () => {
  const at = 500 * MIN;
  assert.equal(keepsAwake([], at, at + 2 * MIN - 1), true);
  assert.equal(keepsAwake([], at, at + 2 * MIN), false);
  assert.equal(keepsAwake([], null, at), false);
});

/** A Watch whose program is a stand-in, or what `start` gives, and what it has told and heard. */
function watched(t: TestContext, { start = startCopy, goodbye = async () => {} }: { start?: () => ChildProcess; goodbye?: () => Promise<void> } = {}) {
  const now = { states: [] as (WatchState | null)[], words: [] as string[], heard: [] as string[], copies: [] as ChildProcess[], tries: 0 };
  t.mock.method(watchSpawn, 'run', () => {
    now.tries++;
    const p = start();
    now.copies.push(p);
    p.on('message', ({ heard }: { heard: string }) => void now.heard.push(heard));
    return p;
  });
  const from = recentLogLines(5000).length;
  const watch = new Watch({
    state: (s) => void now.states.push(s),
    sleep: () => {
      now.words.push('sleep');
      return goodbye();
    },
    wake: () => void now.words.push('wake'),
    shutdown: async () => void now.words.push('shutdown'),
    quit: () => void now.words.push('quit'),
  });
  t.after(() => {
    watch.close();
    // (Windows throws at the end of one that has never been started.)
    for (const p of now.copies) if (p.pid !== undefined) p.kill();
  });
  const says = (...words: object[]) => void now.copies.at(-1)!.send({ says: words });
  const sayState = () => void now.copies.at(-1)!.send({ state: true });
  /** What the log has said since then that somebody should look at. */
  const warnings = () => recentLogLines(5000).slice(from).filter((l) => /\[(WARN|ERROR)\] worker: /.test(l));
  return Object.assign(now, { watch, says, sayState, warnings });
}

test('it is told each thing once, and says how the computer is', async (t) => {
  const w = watched(t);
  assert.equal(w.watch.sleepAfterS, null);
  assert.equal(w.watch.person, null);
  await until('its first word', () => w.watch.sleepAfterS === 1800);
  assert.equal(w.watch.person, true);
  w.watch.awake(false);
  w.watch.awake(true);
  w.watch.awake(true);
  w.watch.films([71, 72]);
  w.watch.films([71, 72]);
  await until('both words to arrive', () => w.heard.length === 2);
  w.sayState();
  await until('its state', () => w.states.length === 1);
  assert.deepEqual(w.states, [{ battery: false, awake: true, cpu: [[71, 500], [72, 500]], sessions: [[1, false]] }]);
  w.watch.films([]);
  w.watch.awake(false);
  await until('two more', () => w.heard.length === 4);
  assert.deepEqual(w.heard, ['awake 1', 'films 71,72', 'films ', 'awake 0']);
  w.sayState();
  await until('its state', () => w.states.length === 2);
  assert.deepEqual(w.states[1], { battery: false, awake: false, cpu: [], sessions: [[1, false]] });
});

test('what Windows has refused it stands in the log; a word that nobody knows does no harm', async (t) => {
  const w = watched(t);
  w.says({ type: 'error', what: 'awake', code: 5 }, { type: 'something new' }, null as unknown as object, { type: 'wake' });
  await until('the word after them', () => w.words.length === 1);
  assert.deepEqual([w.words, w.warnings().length, w.tries], [['wake'], 1, 1]);
  assert.match(w.warnings()[0], /awake.*error 5/);
});

test('before sleep it is answered only when the goodbye is out, and after 1.5 s in any case, for Windows doesn\'t wait longer', async (t) => {
  let isOut!: () => void;
  const w = watched(t, { goodbye: () => new Promise((r) => (isOut = r)) });
  w.says({ type: 'sleep' });
  await until('that to arrive', () => w.words.length === 1);
  // (An answer would be there before this one.)
  w.watch.awake(true);
  await until('another word', () => w.heard.length === 1);
  assert.deepEqual(w.heard, ['awake 1']);
  isOut();
  await until('the answer', () => w.heard.length === 2, 1000);
  assert.equal(w.heard[1], 'done sleep');

  const begun = performance.now();
  w.says({ type: 'sleep' });
  await until('the answer all the same', () => w.heard.length === 3);
  const ms = performance.now() - begun;
  assert.ok(w.heard[2] === 'done sleep' && ms > 1400 && ms < 2500, `after ${ms} ms`);

  w.says({ type: 'shutdown' }, { type: 'wake' }, { type: 'quit' });
  await until('all of them', () => w.heard.length === 4);
  assert.deepEqual([w.heard[3], w.words], ['done shutdown', ['sleep', 'sleep', 'shutdown', 'wake', 'quit']]);
});

test('a goodbye that fails is no reason to hold Windows up', async (t) => {
  const w = watched(t, { goodbye: () => Promise.reject(new Error('no line')) });
  const begun = performance.now();
  w.says({ type: 'sleep' });
  await until('the answer', () => w.heard.length === 1);
  assert.deepEqual([w.heard, performance.now() - begun < 1000], [['done sleep'], true]);
  assert.match(w.warnings().join('\n'), /no line/);
});

/** Only its pauses go by this clock. Programs start and end in their own time. */
function pauses(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  /** The next one starts after so long, and not before. */
  return async (w: { tries: number }, ms: number) => {
    const { tries } = w;
    t.mock.timers.tick(ms - 1);
    assert.equal(w.tries, tries, `not before ${ms} ms`);
    t.mock.timers.tick(1);
    assert.equal(w.tries, tries + 1, `after ${ms} ms`);
  };
}
/** (`until` waits by the clock that a test may have taken over.) */
const soon = async (what: string, ok: () => boolean) => {
  for (const t = performance.now(); !ok(); await new Promise(setImmediate)) if (performance.now() - t > 10_000) assert.fail(`Waited 10 s: ${what}`);
};

test('it dies: nothing is known of the computer until the next one is there, which comes after 5, 10, 20 and then every 60 s; the log says that once', async (t) => {
  const later = pauses(t);
  const w = watched(t);
  w.watch.awake(true);
  w.watch.films([71]);
  w.sayState();
  await soon('its state, and what it was told', () => w.states.length === 1 && w.heard.length === 2);
  for (const ms of [5000, 10_000, 20_000, 60_000, 60_000]) {
    w.copies.at(-1)!.kill('SIGKILL');
    const { tries } = w;
    await soon('that to be noticed', () => w.states.length === 1 + tries);
    assert.equal(w.states.at(-1), null);
    w.heard.length = 0;
    await later(w, ms);
    // It knows nothing of what the one before it was told.
    await soon('what it is told', () => w.heard.length === 2);
    assert.deepEqual(w.heard, ['awake 1', 'films 71']);
  }
  assert.equal(w.warnings().length, 1, w.warnings().join('\n'));
  assert.match(w.warnings()[0], /VibeWorkerTray\.exe/);
});

test('one that has run for a minute has started well: when it dies after that the pauses begin anew, and the log says it again', async (t) => {
  const later = pauses(t);
  let ahead = 0;
  const real = performance.now.bind(performance);
  t.mock.method(performance, 'now', () => real() + ahead);
  const w = watched(t);
  const dies = async () => {
    const { length } = w.states;
    w.copies.at(-1)!.kill('SIGKILL');
    for (const begun = real(); w.states.length === length; await new Promise(setImmediate)) assert.ok(real() - begun < 10_000, 'it is noticed');
  };
  await dies();
  await later(w, 5000);
  await dies();
  await later(w, 10_000);
  ahead += 61_000;
  await dies();
  await later(w, 5000);
  assert.equal(w.warnings().length, 2);
});

for (const [how, start] of Object.entries({
  'isn\'t there': () => spawn('/nowhere/VibeWorkerTray.exe', ['--watch']),
  'is held by something else': () => {
    throw Object.assign(new Error('spawn EBUSY'), { code: 'EBUSY' });
  },
})) {
  test(`it ${how}: the worker goes on without it, tries again, and says so once`, async (t) => {
    const later = pauses(t);
    const w = watched(t, { start });
    w.watch.awake(true);
    for (const ms of [5000, 10_000, 20_000]) {
      const { tries } = w;
      await soon('that to be noticed', () => w.states.length === tries);
      await later(w, ms);
    }
    assert.deepEqual([w.states.every((s) => s === null), w.watch.sleepAfterS], [true, null]);
    assert.equal(w.warnings().length, 1, w.warnings().join('\n'));
    assert.match(w.warnings()[0], how === 'isn\'t there' ? /ENOENT/ : /EBUSY/);
  });
}

test('it can\'t be started at all: whoever has made the Watch has it by the time that it hears of that; closed at once, it hears nothing', async (t) => {
  t.mock.method(watchSpawn, 'run', () => {
    throw new Error('spawn EBUSY');
  });
  const heard: unknown[] = [];
  const others = { sleep: async () => {}, wake: () => {}, shutdown: async () => {}, quit: () => {} };
  const watch = new Watch({ ...others, state: (s) => void heard.push(s, watch.sleepAfterS) });
  t.after(() => watch.close());
  const closed = new Watch({ ...others, state: () => void heard.push('closed') });
  closed.close();
  assert.deepEqual(heard, []);
  await until('its word', () => heard.length > 0);
  await sleep(50);
  assert.deepEqual(heard, [null, null]);
});

if (process.platform !== 'win32') {
  test('here there is none: nothing is said, and nothing is tried again', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { length } = recentLogLines(5000);
    const said: unknown[] = [];
    const run = t.mock.method(watchSpawn, 'run');
    const watch = new Watch({ state: (s) => void said.push(s), sleep: async () => {}, wake: () => {}, shutdown: async () => {}, quit: () => {} });
    watch.awake(true);
    watch.films([71]);
    t.mock.timers.tick(MIN);
    watch.close();
    assert.deepEqual([run.mock.callCount(), run.mock.calls[0].result, said, watch.sleepAfterS, recentLogLines(5000).slice(length)], [1, null, [], null, []]);
  });
}

test('closed, it ends with its input, and no other one comes', async (t) => {
  const w = watched(t);
  await until('its first word', () => w.watch.sleepAfterS !== null);
  const ends = once(w.copies[0], 'close');
  w.watch.close();
  assert.deepEqual(await ends, [0, null]);
  assert.deepEqual([w.states, w.warnings(), w.tries], [[], [], 1]);
});

/* ------------------------ with the real worker program ------------------------ */

/** The real program with a film at work, let in, and the stand-in beside it. */
async function working() {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS, way: {}, watch: true });
  letIn(link);
  await goesOn(w);
  return { w, link };
}

test('this computer goes to sleep: the goodbye is out before Windows is answered, and when it wakes up the worker is back with its run', async () => {
  const { w, link } = await working();
  const pid = await converter(w);
  // For a moment nothing gets through.
  link.raw.pause();
  w.tell({ copySays: [{ type: 'sleep' }] });
  await sleep(400);
  assert.deepEqual(w.own.copyHeard, []);
  link.raw.resume();
  await w.until('the answer', () => w.own.copyHeard.length === 1);
  assert.deepEqual([w.own.copyHeard, link.heard.at(-1)], [['done sleep'], { type: 'goodbye', why: 'sleep' }]);
  assert.ok(there(pid));
  const at = Date.now();
  w.tell({ copySays: [{ type: 'wake' }] });
  await w.until('its hello', () => w.links[1]?.heard.at(-1)?.type === 'hello');
  assert.ok(w.links[1].at - at < 1000, `after ${w.links[1].at - at} ms`);
  assert.deepEqual(w.links[1].heard.at(-1)!.runs, ['job-0']);
});

test('nobody is there any more to hear the goodbye: the worker is done with it before Windows has to be answered', async () => {
  const { w, link } = await working();
  unplug(link);
  w.tell({ copySays: [{ type: 'sleep' }] });
  await w.until('the answer', () => w.own.copyHeard.length === 1 && w.own.leftAfter.length === 1);
  assert.equal(w.own.copyHeard[0], 'done sleep');
  assert.ok(w.own.leftAfter[0] < watchTiming.answerMs, `after ${w.own.leftAfter[0]} ms`);
});

for (const [word, why, answer] of [['shutdown', 'shutdown', ['done shutdown']], ['quit', 'stop', []]] as const) {
  test(`"${word}" stops the worker, which says why, and ends its converter`, async () => {
    const { w, link } = await working();
    const pid = await converter(w);
    w.tell({ copySays: [{ type: word }] });
    await w.until('its end', () => w.own.stopped === 1 && w.own.copyHeard.length === answer.length);
    assert.deepEqual([link.heard.at(-1), w.own.copyHeard, w.own.now!.link], [{ type: 'goodbye', why }, answer, { state: 'left' }]);
    await w.until('the converter to be gone', () => !there(pid));
  });
}
