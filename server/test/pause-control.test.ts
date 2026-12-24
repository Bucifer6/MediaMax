// Pausing a converter: the reasons for it, signals or keys, the converter's answer to the key, and the jobs that use it.
// The converters are stand-ins here: one whose parts the test makes itself, and the fake one (fake-converter.mjs). The real
// one with its keys: pause-keys.test.ts. A worker's: worker-socket.test.ts.
import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import type { PauseWay } from '../src/services/pauseControl.ts';
import type { TranscodeOptions } from '../src/services/transcoder.ts';
import type { FakeEnv } from './film-fake.ts';
import type { Job } from './film-jobs.ts';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { config } = await import('../src/config.ts');
const { PauseControl, PauseLineFilter, answerTiming, conversionTest, converterStart, pauseWay, pausing, readConversionTest, sendPause, usableWay } = await import('../src/services/pauseControl.ts');
const { converterSpawn } = await import('../src/services/transcoder.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { fakeConverter, sleep, until } = await import('./film-fake.ts');
const { ask, filmJob, play, said, workerJob } = await import('./film-jobs.ts');
type Control = InstanceType<typeof PauseControl>;
/** What pauses a job's run. */
const pauseOf = (job: Job) => (job as unknown as { pause: Control }).pause;

/* ------------------------------- the pieces ------------------------------ */

test('the machine that runs the converter decides how it is paused; Live TV never is', () => {
  const ways = (mode: 'transcode' | 'remux' | 'live') => ['win32', 'linux', 'darwin'].flatMap((platform) => [false, true].map((remote) => pauseWay({ platform, remote, mode })));
  assert.deepEqual(ways('transcode'), ['keys', 'signals', 'signals', 'signals', 'signals', 'signals']);
  assert.deepEqual(ways('remux'), ways('transcode'));
  assert.deepEqual([...new Set(ways('live'))], ['none']);
});

test('only for the keys is the converter\'s input open, and -nostdin gone', () => {
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', 'film.mkv', 'ff.m3u8'];
  for (const way of ['signals', 'none'] as const) assert.deepEqual(converterStart(args, way), { args, stdin: 'ignore' });
  assert.deepEqual(converterStart(args, 'keys'), { args: args.filter((a) => a !== '-nostdin'), stdin: 'pipe' });
  assert.ok(args.includes('-nostdin'), 'the command itself stays as it was');
});

test('a key is sent as one letter, without a line end: that would let the converter go on', () => {
  const sent: string[] = [];
  const p = { kill: (s: NodeJS.Signals) => !!sent.push(s), stdin: new PassThrough() };
  p.stdin.on('data', (d) => sent.push(String(d)));
  for (const way of ['keys', 'signals', 'none'] as const) for (const on of [true, false]) sendPause(p, way, on);
  assert.deepEqual(sent, ['p', 'u', 'SIGSTOP', 'SIGCONT']);
  sendPause({ kill: () => true, stdin: null }, 'keys', true); // it could not be started
});

test('VIBE_CONVERSION_TEST: a list of words, and nothing without it', () => {
  assert.deepEqual(readConversionTest(undefined), { pause: null, room: true });
  assert.deepEqual(readConversionTest(''), { pause: null, room: true });
  assert.deepEqual(readConversionTest('keys'), { pause: 'keys', room: true });
  assert.deepEqual(readConversionTest(' signals , no-room'), { pause: 'signals', room: false });
});

for (const [system, end] of [['Linux', '\n'], ['Windows', '\r\n']] as const) {
  test(`the converter's answer to the key is taken out wherever it is cut, and nothing else (${system})`, () => {
    const line = `${end}Transcoding is paused. Press [u] to resume.${end}`;
    const [before, after] = [`[libx264 @ 0x1] a word${end}`, `Transcoding needs more time${end}[hls @ 0x2] another${end}`];
    for (const [a, b] of [[before, after], ['', after], [before, ''], ['', '']]) {
      const whole = a + line + b;
      for (let cut = 0; cut <= whole.length; cut++) {
        const filter = new PauseLineFilter();
        const got = [filter.push(whole.slice(0, cut)), filter.push(whole.slice(cut))];
        assert.equal(got.map((g) => g.text).join(''), a + b, `cut at ${cut}`);
        assert.equal(got.filter((g) => g.paused).length, 1, `seen once, cut at ${cut}`);
      }
      const filter = new PauseLineFilter();
      const single = [...whole, ...line].map((c) => filter.push(c));
      assert.equal(single.map((g) => g.text).join(''), a + b);
      assert.equal(single.filter((g) => g.paused).length, 2);
    }
    // Without the line everything goes through at once, line ends too: a run's last words are never held back.
    const filter = new PauseLineFilter();
    for (const text of [before, `Transcoding is${end}`, `Conversion failed!${end}`]) assert.deepEqual(filter.push(text), { text, paused: false });
  });
}

/* ------------------------------ PauseControl ----------------------------- */

afterEach(() => mock.timers.reset());
/** From here on time goes by only when the test says so. */
const stopTime = () => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setInterval'] });
};

/** A run whose converter the test plays. `pass`: time goes by, as a clock and its timers show it. */
function run(way: PauseWay = 'keys') {
  stopTime();
  let now = 1000;
  let ignored = 0;
  const sent: boolean[] = [];
  const pause = new PauseControl({ way, now: () => now, send: (on) => void sent.push(on), ignored: () => void ignored++ });
  const pass = (ms: number) => {
    for (let left = ms; left > 0; left -= 50) {
      now += Math.min(50, left);
      mock.timers.tick(Math.min(50, left));
    }
  };
  return {
    pause, sent, pass,
    get ignored() { return ignored; },
    /** The server is held up, or the PC sleeps: one look of its timers for all that time. */
    sleep: (ms: number) => {
      now += ms;
      mock.timers.tick(250);
    },
  };
}
const state = (r: ReturnType<typeof run>) => [r.pause.works, r.pause.paused, r.ignored];

test('it is paused while one reason holds: no reason cancels another, and only the last one gone lets it go on', () => {
  for (const way of ['signals', 'keys'] as const) {
    const r = run(way);
    r.pause.set('ahead', true);
    r.pause.sawPauseLine();
    r.pause.set('room', true);
    r.pause.set('room', true);
    assert.deepEqual([r.sent, [...r.pause.reasons], r.pause.paused], [[true], ['ahead', 'room'], true]);
    r.pause.set('room', false);
    assert.deepEqual([r.sent, r.pause.paused], [[true], true], 'still far ahead');
    r.pause.set('ahead', false);
    r.pause.set('ahead', false);
    r.pause.set('prepared', false);
    assert.deepEqual([r.sent, r.pause.paused, r.pause.reasons.size], [[true, false], false, 0]);
  }
});

test('a converter that can\'t be paused gets nothing', () => {
  const r = run('none');
  r.pause.set('ahead', true);
  r.pass(60_000);
  assert.deepEqual([r.sent, ...state(r)], [[], false, false, 0]);
});

test('a signal needs no answer', () => {
  const r = run('signals');
  r.pause.set('ahead', true);
  r.pass(60_000);
  assert.deepEqual(state(r), [true, true, 0]);
});

test('no answer within 2 s of the key: the converter is let go on, should it stand still all the same, and gets no more keys', () => {
  const r = run();
  r.pass(60_000);
  r.pause.set('ahead', true);
  r.pass(1900);
  assert.deepEqual(state(r), [true, true, 0]);
  assert.deepEqual(r.sent, [true]);
  r.pass(300);
  assert.deepEqual([r.sent, ...state(r)], [[true, false], false, false, 1]);
  assert.equal(r.pause.pausedMs(), 0, 'it was at work all the time');
  r.pause.set('ahead', false);
  r.pause.set('prepared', true);
  r.pause.set('prepared', false);
  r.pass(60_000);
  assert.deepEqual([r.sent, ...state(r)], [[true, false], false, false, 1]);
});

test('that last key can\'t be sent any more: the converter is on its way out, and that is no error', () => {
  stopTime();
  let now = 60_000;
  let ignored = 0;
  const pause = new PauseControl({
    way: 'keys', now: () => now, ignored: () => void ignored++,
    send: (on) => {
      if (!on) throw new Error('write EPIPE');
    },
  });
  pause.set('ahead', true);
  for (let i = 0; i < 200; i++) mock.timers.tick((now += 250) && 250);
  assert.deepEqual([pause.works, pause.paused, ignored], [false, false, 1]);
});

test('the keys are read once the source is open: right after its start a run has 40 s to answer', () => {
  const slow = run();
  slow.pause.set('room', true);
  slow.pass(6000);
  slow.pause.sawPauseLine();
  slow.pass(60_000);
  assert.deepEqual(state(slow), [true, true, 0]);
  const never = run();
  never.pause.set('room', true);
  never.pass(39_900);
  assert.deepEqual(state(never), [true, true, 0]);
  never.pass(300);
  assert.deepEqual(state(never), [false, false, 1]);
});

test('an answer after that: the key to go on is on its way already, so it is paused again if something still holds it', () => {
  const free = run();
  free.pause.set('room', true);
  free.pass(41_000);
  free.pause.set('room', false);
  assert.deepEqual([free.sent, ...state(free)], [[true, false], false, false, 1]);
  free.pause.sawPauseLine();
  assert.deepEqual([free.sent, ...state(free)], [[true, false], true, false, 1], 'the source took that long to open');
  const held = run();
  held.pause.set('room', true);
  held.pass(41_000);
  held.pause.sawPauseLine();
  assert.deepEqual([held.sent, ...state(held)], [[true, false, true], true, true, 1]);
  held.pass(1000);
  assert.equal(held.pause.pausedMs(), 0, 'it goes on before it reads that');
  held.pause.sawPauseLine();
  held.pass(60_000);
  assert.deepEqual([held.sent, ...state(held), held.pause.pausedMs()], [[true, false, true], true, true, 1, 60_000]);
  held.pause.set('room', false);
  assert.deepEqual(held.sent, [true, false, true, false]);
});

test('let go before the answer has come: it goes on, and hasn\'t ignored the key', () => {
  const r = run();
  r.pass(60_000);
  r.pause.set('ahead', true);
  r.pause.set('ahead', false);
  r.pass(100);
  r.pause.sawPauseLine();
  assert.deepEqual([r.sent, ...state(r)], [[true, false], true, false, 0]);
  r.pass(60_000);
  assert.deepEqual([r.sent, ...state(r)], [[true, false], true, false, 0]);
});

test('a run that is over says nothing about the key, and gets no more', () => {
  const r = run();
  r.pass(60_000);
  r.pause.set('ahead', true);
  r.pass(1000);
  r.pause.end();
  r.pass(60_000);
  r.pause.set('ahead', false);
  assert.deepEqual([r.sent, r.ignored, r.pause.paused], [[true], 0, false]);
});

test('a server that is held up, or a PC that sleeps, does not read the answer in time: the converter hasn\'t ignored the key', () => {
  const r = run();
  r.pass(60_000);
  r.pause.set('ahead', true);
  r.pass(100);
  r.sleep(3_600_000);
  assert.deepEqual(state(r), [true, true, 0]);
  r.pause.sawPauseLine();
  r.pass(60_000);
  assert.deepEqual(state(r), [true, true, 0]);
});

test('paused time counts from the signal, or from the converter\'s answer to the key, until it may go on', () => {
  const s = run('signals');
  s.pass(500);
  s.pause.set('ahead', true);
  s.pass(3000);
  assert.equal(s.pause.pausedMs(), 3000);
  s.pause.set('ahead', false);
  s.pass(1000);
  s.pause.set('prepared', true);
  s.pass(500);
  assert.equal(s.pause.pausedMs(), 3500);
  s.pause.end();
  s.pass(5000);
  assert.equal(s.pause.pausedMs(), 3500, 'and not after the end of the run');
  const k = run();
  k.pause.set('ahead', true);
  k.pass(200);
  assert.equal(k.pause.pausedMs(), 0, 'still at work');
  k.pause.sawPauseLine();
  k.pass(3000);
  k.pause.set('ahead', false);
  k.pass(700);
  assert.equal(k.pause.pausedMs(), 3000);
});

let runs = 0;
/** A run of the converter `name` whose words and time the test plays. `atWork`: it has made something. */
function started(name: string, atWork = true) {
  const run = `Run ${++runs}`;
  const keys: string[] = [];
  const stdin = new PassThrough().on('data', (d) => keys.push(String(d)));
  let now = 0;
  const { pause, said } = pausing({ kill: () => true, stdin }, usableWay(name, 'keys'), name, () => now, { name: run, atWork: () => atWork });
  return {
    pause, said, keys, stdin,
    /** What the log says about it. */
    get logged() { return recentLogLines(5000).filter((l) => l.includes(`${run}:`)); },
    pass: (ms: number) => {
      for (let t = 0; t < ms; t += 250) mock.timers.tick((now += 250) && 250);
    },
  };
}
const LINE = '\nTranscoding is paused. Press [u] to resume.\n';
const saidOf = (name: string) => recentLogLines(5000).filter((l) => l.includes(name)).length;

test('a converter that ignores the key is not asked again, and the log says so once; another one is not affected', () => {
  stopTime();
  const [a, b] = [started('/own/ffmpeg'), started('/own/ffmpeg')];
  for (const run of [a, b]) run.pause.set('ahead', true);
  assert.equal(saidOf('/own/ffmpeg'), 0);
  for (const run of [a, b]) run.pass(41_000);
  assert.deepEqual([a.pause.works, b.pause.works, saidOf('/own/ffmpeg')], [false, false, 1]);
  assert.deepEqual([a.logged.length, b.logged.length], [0, 1], 'and of the other run that it goes on');
  assert.match(b.logged[0], /DEBUG.*didn't answer the pause key/i);
  assert.deepEqual([usableWay('/own/ffmpeg', 'keys'), usableWay('/own/ffmpeg', 'signals'), usableWay('/other/ffmpeg', 'keys')], ['none', 'signals', 'keys']);
  // It does answer after all.
  assert.equal(a.said(`a word\n${LINE}`), 'a word\n');
  assert.deepEqual([usableWay('/own/ffmpeg', 'keys'), a.pause.paused, saidOf('/own/ffmpeg')], ['keys', true, 2]);
});

test('a converter that has answered once knows the key, also when a run of it is too busy to answer', () => {
  stopTime();
  const [first, second] = [started('/shipped/ffmpeg'), started('/shipped/ffmpeg')];
  first.pause.set('ahead', true);
  assert.equal(first.said(LINE), '');
  second.pause.set('room', true);
  second.pass(41_000);
  assert.deepEqual([second.pause.works, usableWay('/shipped/ffmpeg', 'keys'), saidOf('/shipped/ffmpeg')], [false, 'keys', 0]);
  assert.deepEqual([first.logged.length, second.logged.length], [0, 1]);
  assert.match(second.logged[0], /DEBUG.*didn't answer the pause key/i);
});

test('a run that has made nothing yet proves nothing about its converter: its source may still not be open', () => {
  stopTime();
  const early = started('/early/ffmpeg', false);
  early.pause.set('room', true);
  early.pass(41_000);
  assert.deepEqual([early.keys, early.pause.works, usableWay('/early/ffmpeg', 'keys'), saidOf('/early/ffmpeg')], [['p', 'u'], false, 'keys', 0]);
  assert.equal(early.logged.length, 1);
  assert.match(early.logged[0], /DEBUG.*didn't answer the pause key/i);
  const later = started('/early/ffmpeg');
  later.pause.set('ahead', true);
  later.pass(41_000);
  assert.deepEqual([later.pause.works, usableWay('/early/ffmpeg', 'keys'), saidOf('/early/ffmpeg')], [false, 'none', 1]);
});

test('a key for a converter that is gone harms nobody', async () => {
  const run = started('/gone/ffmpeg');
  run.stdin.destroy(new Error('write EPIPE'));
  run.pause.set('ahead', true);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(run.keys, []);
});

/* ------------------------------- the jobs -------------------------------- */

type Run = { args: string[]; stdin: unknown; sent: string[]; p: ChildProcess };
/** The fake converter; `sent`: every signal and every key that a run of it gets. The signals to pause are only written down. */
function listenedTo(env?: (run: number) => FakeEnv) {
  const fake = fakeConverter(env);
  const spawnIt = converterSpawn.run;
  const runs: Run[] = [];
  converterSpawn.run = (file, args, o) => {
    const p = spawnIt(file, args, o);
    const run: Run = { args, stdin: (o.stdio as unknown[])[0], sent: [], p };
    const kill = p.kill.bind(p);
    p.kill = (signal) => {
      run.sent.push(String(signal));
      return signal === 'SIGSTOP' || signal === 'SIGCONT' || kill(signal);
    };
    if (p.stdin) {
      const write = p.stdin.write.bind(p.stdin) as (d: string) => boolean;
      p.stdin.write = ((d: string) => {
        run.sent.push(d);
        return write(d);
      }) as typeof p.stdin.write;
    }
    runs.push(run);
    return p;
  };
  return { fake, runs };
}
/** For the rest of the test, as VIBE_CONVERSION_TEST does. */
const force = (way: PauseWay) => {
  conversionTest.pause = way;
};
const usualAnswer = { ...answerTiming };
const { platform } = process;
const ffmpeg = config.ffmpeg;
afterEach(() => {
  conversionTest.pause = null;
  Object.assign(answerTiming, usualAnswer);
  config.ffmpeg = ffmpeg;
  Object.defineProperty(process, 'platform', { value: platform });
});
/** As a session does all the time. */
const ticking = (job: Job, what: string, ok: () => boolean) => until(what, () => {
  job.tick();
  return ok();
});
const WORDS = { signals: ['SIGSTOP', 'SIGCONT'], keys: ['p', 'u'] } as const;
const REMUX = { mode: 'remux', videoCopy: true } as const;

for (const way of ['keys', 'signals'] as const) {
  const [pause, goOn] = WORDS[way];

  test(`a prepared remux waits for Play; ${way === 'keys' ? 'after that it is never paused' : 'after that it is paused when it is far ahead'} (${way})`, async () => {
    const { fake, runs } = listenedTo(() => ({ FAKE_PART_MS: 20 }));
    force(way);
    const job = filmJob(REMUX);
    job.start(0);
    job.hold(2);
    await ticking(job, 'the pause', () => runs[0].sent.length > 0);
    assert.ok(fs.existsSync(job.segmentPath(2)));
    for (let i = 0; i < 5; i++) job.tick();
    assert.deepEqual(runs[0].sent, [pause]);
    job.release();
    job.requested(0);
    assert.deepEqual(runs[0].sent, [pause, goOn]);
    await ticking(job, 'part 60', () => fake.parts.includes(60));
    job.tick();
    assert.deepEqual(runs[0].sent, way === 'keys' ? [pause, goOn] : [pause, goOn, pause]);
    assert.equal(runs.length, 1);
  });

  test(`a prepared conversion waits for Play, and is paused again when it is far ahead of the player (${way})`, async () => {
    const { fake, runs } = listenedTo(() => ({ FAKE_PART_MS: 20 }));
    force(way);
    const job = filmJob();
    job.start(10);
    job.hold(12);
    await until('the pause', () => runs[0].sent.length > 0);
    assert.ok(fs.existsSync(job.segmentPath(12)));
    job.release();
    await ask(job, 10);
    assert.deepEqual(runs[0].sent, [pause, goOn]);
    await until('the next pause', () => runs[0].sent.length > 2);
    assert.ok(fs.existsSync(job.segmentPath(55)), '45 parts ahead');
    await ask(job, 30);
    assert.deepEqual(runs[0].sent, [pause, goOn, pause], 'still far enough ahead');
    await ask(job, Math.max(...fake.parts));
    assert.deepEqual([runs[0].sent, runs.length], [[pause, goOn, pause, goOn], 1]);
  });

  test(`a paused converter is ended by one signal, without going on first (${way})`, async () => {
    const { runs } = listenedTo();
    force(way);
    const job = filmJob();
    job.start(10);
    job.hold(10);
    await until('the pause', () => runs[0].sent.length > 0);
    const over = new Promise((r) => runs[0].p.on('exit', (_code, signal) => r(signal)));
    job.stop();
    assert.equal(await over, 'SIGKILL');
    job.release();
    job.tick();
    assert.deepEqual(runs.map((r) => r.sent), [[pause, 'SIGKILL']]);
  });

  test(`a run that has made nothing yet when the player is far behind it is ended, not paused (${way})`, async () => {
    const { runs } = listenedTo((run) => ({ FAKE_FIRST_MS: run === 1 ? 60_000 : 0 }));
    force(way);
    const job = filmJob();
    for (let n = 0; n < 46; n++) fs.writeFileSync(job.segmentPath(n), `part ${n}`);
    job.start(46);
    await ask(job, 0);
    assert.deepEqual([runs.map((r) => r.sent), job.exited, job.busy], [[['SIGKILL']], true, true]);
    await ask(job, 20);
    assert.equal(runs.length, 1, 'still far enough ahead');
    await ask(job, 40);
    await until('the next run', () => runs.length === 2);
    await ask(job, 46);
    assert.deepEqual([runs[1].sent, runs[1].args[runs[1].args.indexOf('-start_number') + 1]], [[], '46']);
  });
}

test('Play right after the pause, before the converter has answered: it goes on', async () => {
  const { fake, runs } = listenedTo();
  force('keys');
  const job = filmJob();
  job.start(10);
  job.hold(10);
  await ticking(job, 'the pause', () => runs[0].sent.length > 0);
  job.release();
  await play(job, 10, 20);
  assert.deepEqual([runs[0].sent, fake.keys, runs.length], [['p', 'u'], ['p', 'u'], 1]);
});

test('what the converter answers to the key is nowhere to be read, also when it comes in two pieces', async () => {
  const { fake } = listenedTo(() => ({ FAKE_HOLD_MS: 60, FAKE_FAIL_AT: 20, FAKE_PART_MS: 20, FAKE_MESSAGE: 'Error while opening encoder' }));
  force('keys');
  const job = filmJob(REMUX);
  job.start(0);
  job.hold(2);
  await ticking(job, 'the key to be read', () => fake.keys.length === 1);
  await sleep(200);
  const pause = pauseOf(job);
  assert.ok(pause.paused && pause.pausedMs() > 0, 'its answer has come');
  assert.equal((job as unknown as { stderr: string }).stderr, '');
  job.release();
  await until('its end', () => job.exited);
  assert.equal(job.failed, 'Error while opening encoder');
  assert.equal(recentLogLines(5000).filter((l) => l.includes('Transcoding is')).length, 0);
});

test('a converter that doesn\'t know the key runs on as if it had not been asked, and the next ones aren\'t asked', async () => {
  const { fake, runs } = listenedTo(() => ({ FAKE_NO_KEYS: 1, FAKE_PART_MS: 20 }));
  force('keys');
  Object.assign(answerTiming, { ms: 300, afterStartMs: 600 });
  // What it is known to do is remembered by its path.
  config.ffmpeg = path.resolve('/own/tools/ffmpeg');
  const job = filmJob();
  job.start(0);
  job.hold(2);
  await until('part 60', () => fake.parts.includes(60));
  job.release();
  await ask(job, 0);
  const next = filmJob();
  next.start(0);
  next.hold(2);
  await until('its part 60', () => fs.existsSync(next.segmentPath(60)));
  assert.deepEqual(runs.map((r) => [r.sent, r.stdin, r.args.includes('-nostdin')]), [[['p', 'u'], 'pipe', false], [[], 'ignore', true]]);
  assert.equal(saidOf(config.ffmpeg), 1);
});

for (const [what, options] of [['conversion', {}], ['remux that is played afterwards', REMUX]] as const) {
  test(`a converter that pauses without a word that Vibe knows is let go on after a while: a prepared ${what}`, async () => {
    const { fake, runs } = listenedTo(() => ({ FAKE_SILENT: 1, FAKE_PART_MS: 20 }));
    force('keys');
    Object.assign(answerTiming, { ms: 300, afterStartMs: 600 });
    config.ffmpeg = path.resolve(`/other/words/${options === REMUX ? 'remux' : 'film'}/ffmpeg`);
    const job = filmJob(options);
    job.start(0);
    job.hold(2);
    await ticking(job, 'Vibe to give up', () => !pauseOf(job).works);
    if (options === REMUX) {
      job.release();
      job.requested(0);
    }
    await ticking(job, 'part 60', () => fake.parts.includes(60));
    assert.deepEqual([runs.map((r) => r.sent), fake.keys], [[['p', 'u']], ['p', 'u']]);
    const events = fake.log.map((l) => l.key ?? l.event);
    assert.equal(events.indexOf('u'), events.indexOf('p') + 1, 'it stood still in between');
  });
}

test('paused before its source is open, and that takes too long: it is paused once it opens, and the next runs are asked again', async () => {
  const { runs } = listenedTo(() => ({ FAKE_OPEN_MS: 2500, FAKE_FIRST_MS: 2500 }));
  force('keys');
  Object.assign(answerTiming, { ms: 1000, afterStartMs: 0 });
  config.ffmpeg = path.resolve('/slow/source/ffmpeg');
  const job = filmJob();
  job.start(0);
  pauseOf(job).set('room', true);
  await until('Vibe to give up', () => !pauseOf(job).works);
  assert.deepEqual([runs[0].sent, fs.existsSync(job.segmentPath(0)), usableWay(config.ffmpeg, 'keys'), saidOf(config.ffmpeg)], [['p', 'u'], false, 'keys', 0]);
  assert.equal(said(job, /DEBUG.*didn't answer the pause key/i).length, 1);
  await until('its answer', () => pauseOf(job).pausedMs() > 0);
  assert.deepEqual([runs[0].sent, pauseOf(job).paused], [['p', 'u', 'p'], true]);
  pauseOf(job).set('room', false);
  await play(job, 0, 5);
  assert.deepEqual(runs.map((r) => r.sent), [['p', 'u', 'p', 'u']]);
});

test('only the films and remuxes that a Windows server converts itself get keys: not Live TV, nor a worker\'s', async () => {
  const { runs } = listenedTo();
  const w = await workerJob('Shed');
  Object.defineProperty(process, 'platform', { value: 'win32' });
  for (const forced of [null, 'keys'] as const) {
    conversionTest.pause = forced;
    const from = runs.length;
    for (const o of [{ mode: 'live', durationSec: null }, { mode: 'live', durationSec: null, videoCopy: true }, REMUX, {}] as Partial<TranscodeOptions>[]) filmJob(o).start(0);
    assert.deepEqual(runs.slice(from).map((r) => [r.args.includes('-nostdin'), r.stdin]), [[true, 'ignore'], [true, 'ignore'], [false, 'pipe'], [false, 'pipe']]);
  }
  w.job.start(0);
  assert.ok(w.starts()[0].args.includes('-nostdin'), 'its own server says how it is paused');
  // Something of it has to have come before a pause can show whether its converter knows the key.
  pauseOf(w.job).set('room', true);
  pauseOf(w.job).set('room', false);
  assert.deepEqual([w.signals(), w.atWork()], [['SIGSTOP', 'SIGCONT'], [false, false]]);
  w.job.hold(0);
  await w.put(0, 'whole');
  await until('the pause', () => w.signals().length > 2);
  w.job.release();
  assert.deepEqual([w.signals().slice(2), w.atWork().slice(2)], [['SIGSTOP', 'SIGCONT'], [true, true]]);
});
