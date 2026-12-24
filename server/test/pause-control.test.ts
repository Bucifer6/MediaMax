// Pausing a converter: the reasons for it, signals or keys, the converter's answer to the key, and the jobs that use it.
// The converters are stand-ins here: one whose parts the test makes itself, and the fake one (fake-converter.mjs). The real
// one with its keys: pause-keys.test.ts. A worker's: worker-socket.test.ts.
import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { recentLogLines } from '../src/util/log.ts';
import { PauseControl, PauseLineFilter, converterStart, pauseWay, pausing, readConversionTest, sendPause, usableWay, type PauseWay } from '../src/services/pauseControl.ts';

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

test('no answer within 2 s of the key: the converter runs on, and gets no more keys', () => {
  const r = run();
  r.pass(60_000);
  r.pause.set('ahead', true);
  r.pass(1900);
  assert.deepEqual(state(r), [true, true, 0]);
  r.pass(300);
  assert.deepEqual(state(r), [false, false, 1]);
  assert.equal(r.pause.pausedMs(), 0, 'it was at work all the time');
  r.pause.set('ahead', false);
  r.pause.set('prepared', true);
  r.pass(60_000);
  assert.deepEqual([r.sent, ...state(r)], [[true], false, false, 1]);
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

test('an answer after that: the converter stands still after all, so it goes on when nothing holds it', () => {
  const free = run();
  free.pause.set('room', true);
  free.pass(41_000);
  free.pause.set('room', false);
  assert.deepEqual([free.sent, ...state(free)], [[true], false, false, 1]);
  free.pause.sawPauseLine();
  assert.deepEqual([free.sent, ...state(free)], [[true, false], true, false, 1], 'the source took that long to open');
  const held = run();
  held.pause.set('room', true);
  held.pass(41_000);
  held.pause.sawPauseLine();
  assert.deepEqual([held.sent, ...state(held)], [[true], true, true, 1]);
  held.pause.set('room', false);
  assert.deepEqual(held.sent, [true, false]);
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

/** A run of the converter `name` whose words and time the test plays. */
function started(name: string) {
  const keys: string[] = [];
  const stdin = new PassThrough().on('data', (d) => keys.push(String(d)));
  let now = 0;
  const { pause, said } = pausing({ kill: () => true, stdin }, usableWay(name, 'keys'), name, () => now);
  return {
    pause, said, keys, stdin,
    pass: (ms: number) => {
      for (let t = 0; t < ms; t += 250) mock.timers.tick((now += 250) && 250);
    },
  };
}
const LINE = '\nTranscoding is paused. Press [u] to resume.\n';
const saidOf = (name: string) => recentLogLines(5000).filter((l) => l.includes(name)).length;

test('a converter that ignores the key is asked once, and the log says so once; another one is not affected', () => {
  stopTime();
  const [a, b] = [started('/own/ffmpeg'), started('/own/ffmpeg')];
  for (const run of [a, b]) run.pause.set('ahead', true);
  assert.equal(saidOf('/own/ffmpeg'), 0);
  for (const run of [a, b]) run.pass(41_000);
  assert.deepEqual([a.pause.works, b.pause.works, saidOf('/own/ffmpeg')], [false, false, 1]);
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
});

test('a key for a converter that is gone harms nobody', async () => {
  const run = started('/gone/ffmpeg');
  run.stdin.destroy(new Error('write EPIPE'));
  run.pause.set('ahead', true);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(run.keys, []);
});
