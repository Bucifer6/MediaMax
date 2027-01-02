// What becomes of the converters of a worker when its connection is gone: they go on, and the worker names them when it is back; the server
// says which of them it still wants. And when the worker itself is stopped, or ended hard. The worker is the real program, the server one that
// does what the test says (worker-program.ts). Everything else about its connection: worker-socket.test.ts.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

const { buildApp } = await import('../src/app.ts');
const { workerSocketTiming } = await import('../src/routes/workers.ts');
const { attach, createWorker, deleteWorker } = await import('../src/services/workers/registry.ts');
const { softwareTarget } = await import('../src/services/gpuSelect.ts');
const { pauseBefore, workerTiming } = await import('../src/worker/main.ts');
const { FAKE, removeAll, sleep, until } = await import('./film-fake.ts');
const { ask, body, filmJob } = await import('./film-jobs.ts');
const {
  FAILS, WORKS, about, convert, converter, converting, endAll, ended, ends, goesOn, hello, letIn, named, partsAt, partsOf, program, say, signal, standsStill, there, unplug, upToDate, welcome,
  within, workerProgram,
} = await import('./worker-program.ts');
type Link = import('./worker-program.ts').Link;
type Program = import('./worker-program.ts').Program;

workerSocketTiming.pingMs = 50;
workerSocketTiming.quietMs = 400;
/** A real server, for the one test that needs it. */
const app = await buildApp();
await app.listen({ port: 0, host: '127.0.0.1' });
after(() => app.close());

test('how long a worker waits before it tries again', () => {
  assert.deepEqual([0, 1, 2, 3, 9].map((n) => pauseBefore(n, 0)), [1000, 2000, 4000, 5000, 5000]);
  assert.deepEqual([119_999, 120_000, 180_000, 600_000].map((lostMs) => pauseBefore(9, lostMs)), [5000, 10_000, 20_000, 30_000]);
});

test('a converter goes on while the connection is gone, and the worker names it when it is back', async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS });
  assert.deepEqual(named(link), []);
  letIn(link);
  await goesOn(w);
  link.raw.destroy();
  const second = await hello(w, 1);
  assert.deepEqual(named(second), ['job-0']);
  // One begins before the answer is there and one right after it. Nobody has named those.
  convert(w, second, 1, ...partsOf(w, 1));
  letIn(second, { 0: 'keep' });
  convert(w, second, 2, ...partsOf(w, 2));
  for (const n of [0, 1, 2]) await goesOn(w, n);
  assert.deepEqual([ends(second), w.started.length], [[], 3]);

  second.raw.destroy();
  const third = await hello(w, 2);
  assert.deepEqual(named(third), ['job-0', 'job-1', 'job-2']);
  letIn(third, { 0: 'end', 2: 'keep' });
  const [first, notMentioned] = [await converter(w, 0), await converter(w, 1)];
  await w.until('the two that aren\'t wanted to be gone', () => !there(first) && !there(notMentioned));
  await goesOn(w, 2);
  assert.deepEqual([ends(third), w.started.length], [[], 3]);
  await endAll(w, third, 2);
});

test('a connection that breaks before the welcome changes nothing: the run goes on and is named again, and the pauses get longer until the server lets the worker in', async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS });
  letIn(link);
  await goesOn(w);
  const pauses: number[] = [];
  const breaks = async (n: number) => {
    const t = Date.now();
    w.links[n].raw.destroy();
    const next = await hello(w, n + 1);
    pauses.push(next.at - t);
    assert.deepEqual(named(next), ['job-0']);
    return next;
  };
  for (const n of [0, 1, 2]) await breaks(n);
  letIn(w.links[3], { 0: 'keep' });
  await goesOn(w);
  const last = await breaks(3);
  for (const [i, ms] of [1000, 2000, 4000, 1000].entries()) assert.ok(pauses[i] > ms - 100 && pauses[i] < ms + 1200, `${pauses} ms`);
  assert.deepEqual([w.started.length, ended(w), w.links.flatMap(ends)], [1, 0, []]);
  letIn(last, { 0: 'keep' });
  await endAll(w, last, 0);
});

test('goOnMs counts from the first loss, also when connections open meanwhile that never get a welcome', async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS, onHello: (l, n) => n > 0 && l.raw.destroy(), timing: { silenceMs: 60_000, goOnMs: 4500 } });
  letIn(link);
  await goesOn(w);
  const pid = await converter(w);
  const t = Date.now();
  link.raw.destroy();
  await w.until('the converter to be gone', () => !there(pid), 15_000);
  const ms = Date.now() - t;
  assert.ok(ms > 4300 && ms < 6500, `after ${ms} ms`);
  assert.deepEqual(w.links.slice(1).map(named), [['job-0'], ['job-0']]);
});

test('a server whose name takes long to look up: a worker without a run waits for it, and one with a run begins a new try sooner', async () => {
  // As with a name server that is gone, before the one that answers, on a computer that keeps no answers.
  const w = await program({ ...upToDate(), name: 'server.test', nameMs: 2000, fake: WORKS, timing: { silenceMs: 60_000, openMs: 1000, goOnMs: 1500 } });
  const link = await hello(w, 0);
  const givenUp = () => w.said().split('(no answer)').length - 1;
  assert.equal(givenUp(), 0);
  letIn(link);
  convert(w, link, 0, ...partsOf(w, 0));
  await goesOn(w);
  link.raw.destroy();
  await w.until('a try to be given up', () => givenUp() === 1);
  // After goOnMs its converter has ended, and nothing waits for the server any more.
  assert.deepEqual(named(await hello(w, 1)), []);
  assert.equal(givenUp(), 1);
});

test('another program has taken the worker\'s place with its key: the worker says so once, and keeps away for a while; its converter goes on as after any loss', async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS, handshake: (n) => n < 2, timing: { silenceMs: 60_000, replacedMs: 3000, goOnMs: 4500 } });
  letIn(link);
  await goesOn(w);
  const pid = await converter(w);
  const replaced = async (n: number) => {
    const t = Date.now();
    w.links[n].ws!.close(4003, 'replaced');
    await goesOn(w);
    await w.until('its next try', () => w.links.length === n + 2);
    const ms = w.links[n + 1].at - t;
    assert.ok(ms > 2900 && ms < 4200, `after ${ms} ms`);
    return t;
  };
  await replaced(0);
  const second = await hello(w, 1);
  assert.deepEqual(named(second), ['job-0']);
  letIn(second, { 0: 'keep' });
  await goesOn(w);

  // This time nobody answers after that.
  const t = await replaced(1);
  await w.until('the converter to be gone', () => !there(pid), 10_000);
  const ms = Date.now() - t;
  assert.ok(ms > 4300 && ms < 6500, `after ${ms} ms`);
  assert.equal(w.said().split('Another program has connected').length - 1, 1, w.said());
});

test('two programs with one key: they don\'t take each other\'s place all the time, and a film there gets its parts', async (t) => {
  const { worker, key } = createWorker('Two programs');
  const start = async (what: string) => {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-worker-one-key-'));
    // (A part takes longer than the second after which a worker is back when its connection is lost.)
    const w = workerProgram(data, `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`, key, { ...upToDate(), timing: { replacedMs: 8000 }, converter: FAKE, fake: { FAKE_PART_MS: '1300' } });
    t.after(async () => {
      await w.killAll();
      await removeAll(data);
    });
    /** How often the server has let it in. */
    const letIn = () => w.said().split('Paired with').length - 1;
    await until(what, () => letIn() === 1, 30_000);
    return { letIn, saysWhy: () => w.said().split('Another program has connected').length - 1 };
  };
  const first = await start('the first program');
  const job = filmJob();
  Object.assign(job, { chain: [{ ...softwareTarget(), entryId: 'two', label: 'Two programs', workerId: worker.id, physicalKey: `worker:${worker.id}:cpu` }] });
  job.start(0);
  const runs = new Set<string>();
  let n = 0;
  const plays = async (parts: number) => {
    for (const end = n + parts; n < end; n++) {
      await ask(job, n);
      runs.add(/the run from .* by \d+/.exec(body(job, n))![0]);
    }
  };
  await plays(2);
  const second = await start('the second program');
  const at = Date.now();
  await plays(3);
  assert.deepEqual([first.letIn(), second.letIn(), first.saysWhy(), runs.size], [1, 1, 1, 2]);
  while (first.letIn() === 1) await plays(1);
  assert.ok(Date.now() - at > 7000, `back after ${Date.now() - at} ms`);
  await plays(2);
  assert.deepEqual([first.letIn(), second.letIn(), first.saysWhy(), second.saysWhy()], [2, 1, 1, 1]);
  assert.ok(runs.size <= 3, `${runs.size} runs for ${n} parts`);
  // (So that no converter outlives its worker.)
  job.stop();
  await sleep(300);
});

test('silence is found after quietMs, and after goOnMs the converters end, also when the clock is set back meanwhile', async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS, handshake: (n) => n === 0, timing: { silenceMs: 60_000, quietMs: 800, goOnMs: 2500 } });
  const silent = letIn(link);
  await goesOn(w);
  const pid = await converter(w);
  silent();
  const t = Date.now();
  unplug(link);
  await w.until('the silence to be found', () => /nothing heard from it for 1 s/.test(w.said()));
  const lost = Date.now();
  assert.ok(lost - t > 500 && lost - t < 1800, `after ${lost - t} ms`);
  w.sleep(-3_600_000);
  await goesOn(w);
  await w.until('the converter to be gone', () => !there(pid), 10_000);
  const ms = Date.now() - lost;
  assert.ok(ms > 2300 && ms < 5000, `after ${ms} ms`);
  assert.ok(w.links.length > 1, 'it tries to connect again');
});

test('a worker that was held up itself doesn\'t give up a server that is there', async () => {
  const w = await program({ ...upToDate(), timing: { silenceMs: 60_000, quietMs: 600 } });
  letIn(await hello(w, 0));
  await w.until('the welcome to be read', () => w.reports.length === 1);
  for (let i = 0; i < 3; i++) {
    // Longer than the server may be silent.
    w.heldUp(1200);
    await sleep(1700);
  }
  assert.equal(w.links.length, 1);
  assert.doesNotMatch(w.said(), /nothing heard/);
});

test('how a run ended while the connection was gone: the server hears its last words and its end afterwards, and the end once more when that line breaks soon', async () => {
  let w!: Program;
  const message = `${'x'.repeat(5000)} Error while opening encoder`;
  const converts = await converting({
    ...upToDate(), fake: { ...FAILS, FAKE_MESSAGE: message }, timing: { silenceMs: 60_000, openMs: 20_000, endedMs: 2000 },
    // The worker is only let in again when all is over.
    handshake: async (n) => {
      if (n === 1) await until('the converter\'s end', () => ended(w) === 1).then(() => sleep(500));
      return true;
    },
  });
  w = converts.w;
  letIn(converts.link);
  await converter(w);
  converts.link.raw.destroy();
  const second = await hello(w, 1);
  assert.deepEqual(named(second), ['job-0']);
  await sleep(300);
  assert.deepEqual(second.heard.length, 1, 'nothing before the server has said what is to become of it');
  letIn(second, { 0: 'keep' });
  await w.until('its end', () => ends(second).length === 1);
  assert.deepEqual(second.heard.filter((m) => m.jobId).map((m) => m.type), ['job.stderr', 'job.exit']);
  const { data, again } = about(second, 0, 'job.stderr')[0];
  assert.deepEqual([data!.length, data!.trimEnd().endsWith('x Error while opening encoder'), ends(second)[0].code], [4000, true, 1]);
  assert.equal(again, true, 'nobody knows whether they are new, so they aren\'t called that');

  second.raw.destroy();
  const third = await hello(w, 2);
  assert.deepEqual(named(third), ['job-0'], 'the server may not have heard it');
  letIn(third, { 0: 'keep' });
  await w.until('its end once more', () => ends(third).length === 1);
  assert.deepEqual(third.heard.filter((m) => m.jobId), second.heard.filter((m) => m.jobId), 'and why, which it may not have heard either');

  await sleep(2500);
  third.raw.destroy();
  assert.deepEqual(named(await hello(w, 3)), [], 'by now it has');
});

test('a run that fails while nobody knows yet that the connection is gone: the server hears why, and not only that it did', async () => {
  const { w, link } = await converting({ ...upToDate(), fake: FAILS, timing: { silenceMs: 60_000, quietMs: 5000 } });
  const silent = letIn(link);
  await converter(w);
  silent();
  unplug(link);
  await w.until('the converter\'s end', () => ended(w) === 1);
  await sleep(500);
  assert.doesNotMatch(w.said(), /nothing heard from it/, 'the worker has said it into that connection');
  const second = await hello(w, 1);
  assert.deepEqual([named(second), about(link, 0, 'job.exit')], [['job-0'], []]);
  letIn(second, { 0: 'keep' });
  await w.until('its end', () => ends(second).length === 1);
  assert.deepEqual(second.heard.filter((m) => m.jobId).map((m) => m.type), ['job.stderr', 'job.exit']);
  // The server keeps the last 4000 characters. So many come, and what it has heard before has no place beside them.
  const { data } = about(second, 0, 'job.stderr')[0];
  assert.deepEqual([data!.length, data!.trim()], [4000, 'Error while opening encoder']);
});

test('what a run waits for: the worker says it again when it is back, for a converter that takes nothing has nothing new to say', async () => {
  // Their film never comes, and they make nothing.
  const { w, link } = await converting({ ...upToDate(), fake: { FAKE_READS: '1', FAKE_HANG_AT: '0' }, relay: { windowMs: 4000 } });
  const signs = (l: Link, n: number) => about(l, n, 'job.alive').map(({ waitsFor, again }) => [waitsFor, again]);
  const says = (l: Link, n: number) => w.until(`what run ${n} waits for`, () => signs(l, n).at(-1)?.[0] === 'network', 10_000);
  letIn(link);
  await says(link, 0);
  // Of this one the worker can't tell yet when it is back.
  convert(w, link, 1, ...partsOf(w, 1));
  await w.until('the second run', () => about(link, 1, 'job.started').length === 1);
  link.raw.destroy();
  const second = await hello(w, 1);
  letIn(second, { 0: 'keep', 1: 'keep' });
  await says(second, 0);
  assert.deepEqual(signs(second, 0), [['network', true]]);
  await says(second, 1);
  assert.deepEqual(signs(second, 1).filter(([, again]) => again !== undefined), [], 'that was new');

  // One that is to stand still says it as well, but none that is over.
  second.raw.destroy();
  process.kill(await converter(w, 1), 'SIGKILL');
  const third = await hello(w, 2);
  await sleep(300);
  letIn(third, { 0: 'pause', 1: 'keep' });
  await says(third, 0);
  await w.until('the end of the other', () => ends(third).length === 1);
  assert.deepEqual(third.heard.filter((m) => m.jobId).map((m) => [m.jobId, m.type, m.again]), [['job-0', 'job.alive', true], ['job-1', 'job.exit', undefined]]);
  await endAll(w, third, 0);
});

test('`tryNow` doesn\'t wait for the pause, whatever that is for, nor for a try that nobody answers; while there is a line it changes nothing', async () => {
  // Such a program says a word of its own before each hello (worker-program.ts).
  const w = await program({ ...upToDate(), timing: { silenceMs: 60_000 }, way: { refuses: { 1: ['version', 60_000], 2: ['removed', null] } }, handshake: (n) => n !== 3 });
  letIn(await hello(w, 0));
  await w.until('the word that it is let in', () => w.own.now?.link.state === 'connected');
  w.tell({ tryNow: true });
  /** How long after a press the next try comes. */
  const pressed = async (state: string) => {
    await w.until(`it to be ${state}`, () => w.own.now?.link.state === state);
    const [n, t] = [w.links.length, Date.now()];
    w.tell({ tryNow: true });
    await w.until('the next try', () => w.links.length > n);
    return w.links[n].at - t;
  };
  await sleep(300);
  assert.equal(w.links.length, 1);
  w.links[0].raw.destroy();
  // It would wait for 1 s, for 60 s, and for ever.
  const waited = [await pressed('lost'), await pressed('refused')];
  await w.until('the word that it is removed', () => JSON.stringify(w.own.now?.link) === JSON.stringify({ state: 'refused', why: 'removed' }));
  await sleep(1500);
  assert.equal(w.links.length, 3, 'not by itself');
  waited.push(await pressed('refused'));
  // To this one nobody gives an answer.
  assert.equal(w.links.length, 4);
  waited.push(await pressed('refused'));
  assert.ok(waited.every((ms) => ms < 600), `${waited} ms`);
  // (Its end is seen only when somebody reads there, and nobody closes this side.)
  const { raw } = w.links[3];
  raw.resume();
  await w.until('that one to be given up', () => raw.readableEnded || raw.destroyed);
  letIn(await hello(w, 4));
  await w.until('it to be let in again', () => w.own.now?.link.state === 'connected');
  await sleep(1500);
  assert.equal(w.links.length, 5, 'no other try is left over');
});

/* ------------------------- its computer goes to sleep ------------------------- */

/** Such a program says a word of its own before each hello (worker-program.ts). */
const itsHello = async (w: Program, n: number) => {
  await w.until(`hello on connection ${n}`, () => !!w.links[n]?.heard.some((m) => m.type === 'hello'), 15_000);
  return w.links[n].heard.find((m) => m.type === 'hello')!;
};

test('leaves before sleep: the goodbye is its last word, its converter goes on, and nothing connects by itself; when it comes back it names the run', async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS, way: {} });
  letIn(link);
  await goesOn(w);
  w.tell({ leave: 'sleep' });
  await w.until('that to be over', () => w.own.leftAfter.length === 1);
  // (The server has closed the line by then, and does that when it has read all that came before.)
  assert.deepEqual(link.heard.at(-1), { type: 'goodbye', why: 'sleep' });
  assert.ok(w.own.leftAfter[0] < 900, `after ${w.own.leftAfter[0]} ms`);
  await goesOn(w);
  await sleep(3000);
  assert.deepEqual([w.links.length, link.heard.at(-1)!.type, w.own.now!.link], [1, 'goodbye', { state: 'lost' }]);
  // (That it comes back by itself after this time: the next test, with a shorter one.)
  assert.equal(workerTiming.asleepMs, 20_000);

  const t = Date.now();
  w.tell({ comeBack: true });
  assert.deepEqual((await itsHello(w, 1)).runs, ['job-0']);
  assert.ok(w.links[1].at - t < 1000, `after ${w.links[1].at - t} ms`);
  letIn(w.links[1], { 0: 'keep' });
  await goesOn(w);
  assert.deepEqual([w.started.length, ended(w)], [1, 0]);
  // It is as on every other line: also the next loss, and the next sleep.
  w.links[1].raw.destroy();
  assert.deepEqual((await itsHello(w, 2)).runs, ['job-0']);
  letIn(w.links[2], { 0: 'keep' });
  w.tell({ leave: 'sleep' });
  await w.until('the second goodbye', () => w.links[2].heard.at(-1)!.type === 'goodbye');
});

test('the computer stays awake after all: the worker is back by itself after its time, which doesn\'t begin anew when it is told of the sleep once more', async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS, way: {}, timing: { silenceMs: 60_000, asleepMs: 3000 } });
  letIn(link);
  await goesOn(w);
  const t = Date.now();
  w.tell({ leave: 'sleep' });
  await sleep(1500);
  w.tell({ leave: 'sleep' });
  await w.until('both to be over', () => w.own.leftAfter.length === 2);
  assert.deepEqual((await itsHello(w, 1)).runs, ['job-0']);
  const ms = w.links[1].at - t;
  assert.ok(ms > 2900 && ms < 4300, `after ${ms} ms`);
  letIn(w.links[1], { 0: 'keep' });
  await goesOn(w);
});

test('told of a shutdown while it is away for a sleep, it stays away for as long as that takes, and a sleep after that makes it no shorter', async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS, way: {}, timing: { silenceMs: 60_000, asleepMs: 1500 } });
  letIn(link);
  await goesOn(w);
  w.tell({ leave: 'sleep' });
  await sleep(500);
  const t = Date.now();
  w.tell({ leave: 'sleep', leaveMs: 5000 });
  await sleep(500);
  w.tell({ leave: 'sleep' });
  await w.until('all to be over', () => w.own.leftAfter.length === 3);
  assert.deepEqual((await itsHello(w, 1)).runs, ['job-0']);
  const ms = w.links[1].at - t;
  assert.ok(ms > 4900 && ms < 6300, `after ${ms} ms`);
  letIn(w.links[1], { 0: 'keep' });
  await goesOn(w);
});

test('asleep for longer than converters go on without their server: they end; when it wakes up the network may not be there at once, and the worker doesn\'t wait for long', async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS, way: {}, onHello: (l, n) => n === 1 && l.raw.destroy() });
  letIn(link);
  await goesOn(w);
  const pid = await converter(w);
  w.tell({ leave: 'sleep' });
  await w.until('that to be over', () => w.own.leftAfter.length === 1);
  w.sleep(121_000);
  await w.until('the converter to be gone', () => !there(pid));
  assert.equal(w.links.length, 1);
  w.tell({ comeBack: true });
  assert.deepEqual((await itsHello(w, 1)).runs, []);
  await itsHello(w, 2);
  const ms = w.links[2].at - w.links[1].at;
  assert.ok(ms > 900 && ms < 2500, `the next try after ${ms} ms`);
});

test('nobody takes the goodbye: after a second that is over all the same, and the worker can be stopped then as ever', async () => {
  const w = await program({ ...upToDate(), way: {}, timing: { silenceMs: 60_000 } });
  await itsHello(w, 0);
  letIn(w.links[0]);
  await w.until('the word that it is let in', () => w.own.now?.link.state === 'connected');
  unplug(w.links[0]);
  w.tell({ leave: 'sleep' });
  await w.until('that to be over', () => w.own.leftAfter.length === 1);
  assert.ok(w.own.leftAfter[0] > 900 && w.own.leftAfter[0] < 1400, `after ${w.own.leftAfter[0]} ms`);
  w.tell({ stop: 'shutdown' });
  await w.until('its end', () => w.own.stopped === 1);
  await sleep(1500);
  assert.deepEqual([w.links.length, w.own.now!.link], [1, { state: 'left' }]);
});

test('sleep changes nothing for a worker that isn\'t to try again by itself; and one that has said that it leaves for good is over', async () => {
  const w = await program({ ...upToDate(), way: { codes: { 4001: ['removed', null] } }, timing: { silenceMs: 60_000, asleepMs: 300 } });
  await itsHello(w, 0);
  w.links[0].ws!.close(4001);
  const REMOVED = { state: 'refused', why: 'removed' };
  await w.until('the word that it is removed', () => w.own.now?.link.state === 'refused');
  w.tell({ leave: 'sleep' });
  await w.until('that to be over', () => w.own.leftAfter.length === 1);
  await sleep(1000);
  w.tell({ comeBack: true });
  await sleep(500);
  assert.deepEqual([w.links.length, w.own.now!.link], [1, REMOVED]);

  w.tell({ tryNow: true });
  await itsHello(w, 1);
  letIn(w.links[1]);
  await w.until('the word that it is let in', () => w.own.now!.link.state === 'connected');
  w.tell({ say: { type: 'leaves' }, leave: 'sleep' });
  await w.until('that to be over', () => w.own.leftAfter.length === 2);
  assert.deepEqual([w.links[1].heard.at(-1), w.own.now!.link], [{ type: 'goodbye', why: 'sleep' }, { state: 'left' }]);
});

test('when its computer has slept the worker looks at its graphics cards again, for one can have been changed meanwhile; a line that is still there stays', async () => {
  const w = await program({ ...upToDate(), way: {}, timing: { silenceMs: 60_000 } });
  const looks = () => w.said().split('Asked for its cards').length - 1;
  await itsHello(w, 0);
  letIn(w.links[0]);
  await w.until('its first look', () => looks() === 1);
  w.tell({ leave: 'sleep' });
  await w.until('that to be over', () => w.own.leftAfter.length === 1);
  w.tell({ comeBack: true });
  await itsHello(w, 1);
  letIn(w.links[1]);
  await w.until('its second look', () => looks() === 2);
  await w.until('the word that it is let in', () => w.own.now!.link.state === 'connected');
  // Windows doesn't always tell that it goes to sleep.
  w.tell({ comeBack: true });
  await w.until('its third look', () => looks() === 3);
  await sleep(1500);
  assert.deepEqual([looks(), w.links.length], [3, 2]);
});

for (const platform of process.platform === 'win32' ? ['win32'] : ['win32', 'linux']) {
  test(`a worker on ${platform}: paused before and wanted now, a converter goes on; the other way round it stands still`, async () => {
    const { w, link } = await converting({ platform, ...upToDate(), fake: WORKS });
    letIn(link);
    await goesOn(w);
    signal(link, 0, 'SIGSTOP');
    await standsStill(w);
    link.raw.destroy();
    const second = await hello(w, 1);
    await standsStill(w);
    letIn(second, { 0: 'keep' });
    await goesOn(w);

    second.raw.destroy();
    const third = await hello(w, 2);
    await goesOn(w);
    letIn(third, { 0: 'pause' });
    await standsStill(w);
    signal(third, 0, 'SIGCONT');
    await goesOn(w);
    assert.equal(w.started.length, 1);
    await endAll(w, third, 0);
  });
}

test('an older server after an update back: what still runs ends at its welcome, and from then on with the connection', async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS });
  letIn(link);
  await goesOn(w);
  const first = await converter(w);
  link.raw.destroy();
  const second = await hello(w, 1);
  assert.ok(there(first));
  welcome(second);
  await w.until('the converter to be gone', () => !there(first));

  convert(w, second, 1, ...partsOf(w, 1));
  await goesOn(w, 1);
  second.raw.destroy();
  assert.deepEqual(named(await hello(w, 2)), []);
  assert.ok(!there(await converter(w, 1)));
});

test('a server that was restarted doesn\'t know the run any more: its converter ends', async () => {
  const { worker } = createWorker('Of a server that was restarted');
  const { w, link } = await converting({ ...upToDate(), fake: WORKS });
  letIn(link);
  await goesOn(w);
  const pid = await converter(w);
  link.raw.destroy();
  const second = await hello(w, 1);
  // The real server's answer.
  attach(worker.id, second.heard[0] as Parameters<typeof attach>[1], (m) => say(second, m), () => {});
  await w.until('the converter to be gone', () => !there(pid));
  assert.deepEqual(ends(second), []);
  deleteWorker(worker.id);
});

test('a key that was removed meanwhile: the converters end, and so does the worker', async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS, timing: { silenceMs: 60_000, reportMs: 300 } });
  letIn(link);
  await goesOn(w);
  const pid = await converter(w);
  link.raw.destroy();
  (await hello(w, 1)).ws!.close(4001, 'unknown worker key');
  await w.until('the converter to be gone', () => !there(pid));
  assert.ok(await within(w.ended, 5000), 'the worker still runs');
  assert.match(w.said(), /does not know this worker key/);
});

test('ten short drops in a row: one converter, and one connection at a time', async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS });
  letIn(link);
  for (let n = 1; n <= 10; n++) {
    await goesOn(w);
    w.links[n - 1].raw.destroy();
    const next = await hello(w, n);
    assert.deepEqual([named(next), w.links.filter((l) => !l.closed).length], [['job-0'], 1]);
    letIn(next, { 0: 'keep' });
  }
  await goesOn(w);
  assert.deepEqual([w.links.length, w.started.length, ended(w)], [11, 1, 0]);
  // The control connection, and an upload or two.
  assert.ok(w.connections() <= 3, `${w.connections()} connections`);
  const parts = [...new Set(partsAt(w, 0))];
  assert.deepEqual(parts, parts.map((_, n) => n), 'none is missing, and they came in their order');
  await endAll(w, w.links[10], 0);
});

// (On Windows a closed console window is SIGHUP.)
for (const name of ['SIGINT', 'SIGTERM', ...(process.platform === 'win32' ? ['SIGHUP'] : [])] as NodeJS.Signals[]) {
  test(`a worker that is stopped with ${name} says goodbye, ends its converters and still sends what they have finished`, async () => {
    let answer!: () => void;
    const { w, link } = await converting({ fake: { FAKE_PART_MS: '100' }, onUpload: (n) => (n ? undefined : new Promise((r) => (answer = r))) });
    const made = () => w.log().flatMap((l) => l.part ?? []);
    await w.until('some parts that wait for the first one', () => made().length > 4);
    // (The last one may still be on its way to the worker.)
    const waiting = made().slice(0, -1);
    const pid = await converter(w);
    const t = Date.now();
    w.signal(name);
    await w.until('the goodbye', () => link.heard.at(-1)?.type === 'goodbye');
    await sleep(200);
    assert.deepEqual(partsAt(w, 0), [0]);
    answer();
    const at = await within(w.ended, 5000);
    assert.ok(at && at - t < 1500, at ? `after ${at - t} ms` : 'it still runs');
    assert.deepEqual(waiting.filter((n) => !partsAt(w, 0).includes(n)), []);
    assert.equal(link.heard.at(-1)!.type, 'goodbye', 'nothing is said about the runs that it ended itself');
    await w.until('the converter to be gone', () => !there(pid));
  });
}

test('a worker that is stopped doesn\'t wait for long until the server has taken the last parts', async () => {
  const { w } = await converting({ fake: { FAKE_PART_MS: '100' }, onUpload: () => new Promise(() => {}) });
  await w.until('a part that waits', () => w.uploads.length === 1);
  const t = Date.now();
  w.signal('SIGTERM');
  const at = await within(w.ended, 6000);
  assert.ok(at && at - t > 1500 && at - t < 3500, at ? `after ${at - t} ms` : 'it still runs');
});

test('a worker that is being stopped takes no job any more, not even one that was on its way already', async () => {
  // It goes on for a while, because a part waits.
  const { w, link } = await converting({ fake: WORKS, onUpload: () => new Promise(() => {}) });
  await w.until('a part that waits', () => w.uploads.length === 1);
  link.ws!.on('message', (m: Buffer) => JSON.parse(String(m)).type === 'goodbye' && convert(w, link, 1, ...partsOf(w, 1)));
  w.signal('SIGTERM');
  assert.ok(await within(w.ended, 6000), 'it still runs');
  assert.equal(link.heard.at(-1)!.type, 'goodbye');
  assert.equal(w.started.length, 1);
});

if (process.platform !== 'win32') {
  test('a closed terminal ends a worker as it ends every program there, so that nohup goes on working', async () => {
    const w = await program({});
    const link = await hello(w, 0);
    w.signal('SIGHUP');
    assert.ok(await within(w.ended, 4000), 'it still runs');
    assert.equal(link.heard.at(-1)!.type, 'hello');
  });
}

test('the worker program is ended hard in mid-film: its converter is gone soon after', async () => {
  const { w, link } = await converting({ fake: WORKS });
  await goesOn(w);
  // Windows ends it with the program, whatever it does. Elsewhere it ends by itself, because nobody takes its parts any more.
  if (process.platform === 'win32') {
    signal(link, 0, 'SIGSTOP');
    await standsStill(w);
  }
  const pid = await converter(w);
  w.kill();
  await w.ended;
  await w.until('the converter to be gone', () => !there(pid));
});

// (These tests are where that was missing: a converter that is just ending still works in an empty folder of its worker. Only Windows keeps a folder that
// somebody works in. Elsewhere this shows no more than that all of it goes.)
test('the folder of a test goes, also while a program that is just ending works in an empty one inside it', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-worker-ending-'));
  const empty = path.join(folder, 'worker-jobs');
  fs.mkdirSync(empty);
  const p = spawn(process.execPath, ['-e', 'console.log("here"); setTimeout(() => {}, 500)'], { cwd: empty, stdio: ['ignore', 'pipe', 'inherit'] });
  const gone = once(p, 'exit');
  await once(p.stdout, 'data');
  await removeAll(folder);
  assert.equal(fs.existsSync(folder), false);
  assert.deepEqual(await gone, [0, null]);
});

test('something in the folder of a test stays in use: that is given up after 10 s, with what the last try has said', async (t) => {
  const tries: fs.RmOptions[] = [];
  t.mock.method(fs.promises, 'rm', async (_: string, o: fs.RmOptions) => {
    tries.push(o);
    throw Object.assign(new Error(`EBUSY at try ${tries.length}`), { code: 'EBUSY' });
  });
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const begun = Date.now();
  let why: Error | null = null;
  removeAll('in use').catch((e: Error) => (why = e));
  const looks = async () => {
    await new Promise(setImmediate);
    return why === null;
  };
  while (await looks() && Date.now() - begun < 60_000) t.mock.timers.tick(100);
  assert.deepEqual([Date.now() - begun, why!.message], [10_000, 'EBUSY at try 101']);
  // (With tries of its own at each level of the folder it took almost 8 minutes.)
  assert.ok(tries.every((o) => !o.maxRetries));
});

test('a folder in which a program was started again goes when that one has ended as well, and what it had at work ends with it', async (t) => {
  let [folder, second, converts] = ['', 0, 0];
  /** Whether the second one was still there, each time that somebody tried to take the folder away. */
  const wasThere: boolean[] = [];
  const { rm } = fs.promises;
  t.mock.method(fs.promises, 'rm', (what: string, o: fs.RmOptions) => {
    if (what === folder) wasThere.push(there(second));
    return rm(what, o);
  });
  t.after(() => void (converts && there(converts) && process.kill(converts, 'SIGKILL')));
  await t.test('two programs, one after the other', async () => {
    const first = await program({ ...upToDate(), timing: { silenceMs: 60_000 } });
    folder = first.data;
    first.kill();
    await first.ended;
    const { w } = await converting({ ...upToDate(), fake: { FAKE_HANG_AT: '0' }, data: folder });
    [second, converts] = [w.pid, await converter(w)];
  });
  assert.deepEqual([wasThere.length > 0, wasThere.includes(true), fs.existsSync(folder)], [true, false, false]);
  await until('its converter to be gone', () => !there(converts));
});
