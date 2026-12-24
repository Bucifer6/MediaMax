// What the video player tells the server when the viewer skips within a converted film (src/player/VideoPlayer.tsx), and
// how often (src/player/skipReports.ts). The app does the same: apps/mobile/tests/skip-reports.test.mjs.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SKIP_REPORT_MS, skipReports } from '../src/player/skipReports.ts';

const player = readFileSync(new URL('../src/player/VideoPlayer.tsx', import.meta.url), 'utf8');
/** The body of `const <name> = useCallback((…) => {…}`, without the two things in it that are TypeScript only. */
const body = (name: string) => {
  const m = player.match(new RegExp(`const ${name} = useCallback\\((?:async )?\\(.*\\) => \\{\\n([\\s\\S]*?)\\n  \\}, \\[`));
  assert.ok(m, name);
  return m[1].replaceAll(' as const', '').replaceAll('!.', '.');
};

test('a skip is told at once, then at most one in half a second, and always the last one', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const told: number[] = [];
  const skips = skipReports();
  const to = (ms: number) => skips.skipped(() => told.push(ms));
  to(1);
  assert.deepEqual(told, [1]);
  t.mock.timers.tick(200);
  to(2);
  to(3);
  t.mock.timers.tick(SKIP_REPORT_MS - 201);
  assert.deepEqual(told, [1]);
  t.mock.timers.tick(1);
  assert.deepEqual(told, [1, 3]);
  // A key that is held: every 30 ms for three seconds.
  for (let i = 0; i < 100; i++) {
    to(100 + i);
    t.mock.timers.tick(30);
  }
  t.mock.timers.tick(SKIP_REPORT_MS);
  assert.equal(told.at(-1), 199);
  assert.ok(told.length <= 2 + 7, `${told.length - 2} in 3 s`);
  // Nothing more comes by itself, and the next one is told at once again.
  const n = told.length;
  t.mock.timers.tick(60_000);
  assert.equal(told.length, n);
  to(4);
  assert.deepEqual(told.slice(n), [4]);
});

test('one that waits is dropped when another stream takes over; the next one counts as ever', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const told: number[] = [];
  const skips = skipReports();
  skips.cancel();
  for (const ms of [1, 2]) skips.skipped(() => told.push(ms));
  skips.cancel();
  t.mock.timers.tick(60_000);
  assert.deepEqual(told, [1]);
  skips.skipped(() => told.push(3));
  assert.deepEqual(told, [1, 3]);
});

/** The player in the middle of a film of two hours, at 60 s. `sent`: its reports; `streams`: new ones it asked for. */
const watching = (t: TestContext, { method = 'transcode', casting = false, paused = false, rate = 1, loadedS = 7200 } = {}) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sent: Record<string, unknown>[] = [];
  const streams: number[] = [];
  const room: unknown[][] = [];
  const video = { currentTime: 60, paused, playbackRate: rate, seekable: { length: 1, end: () => loadedS } };
  const skips = { current: skipReports() };
  const around: Record<string, unknown> = {
    sessionRef: { current: 's1' }, attached: { current: {} }, endedEarly: { current: false }, durationMs: 7_200_000, currentMs: () => 60_000, itemId: 'film',
    subtitleIndexRef: { current: null }, castingRef: { current: casting }, videoRef: { current: video }, info: { method, isHls: method !== 'direct' }, infoRef: { current: {} },
    offsetRef: { current: 0 }, pendingSeek: { current: null }, optsRef: { current: {} }, allLoaded: () => false, castGoing: { current: null }, streamHas: async () => true, castOffsetRef: { current: 0 },
    castRef: { current: { seek: () => undefined } }, setPositionMs: () => undefined, setEnded: () => undefined, sync: { broadcast: (...x: unknown[]) => void room.push(x) },
    skips, start: (o: { startMs: number }) => {
      skips.current.cancel();
      streams.push(o.startMs);
    },
    api: { playback: { progress: async (_id: string, b: Record<string, unknown>) => void sent.push(b) } },
  };
  const made = (name: string, params: string[]) => {
    const f = new Function(...params, ...Object.keys(around), body(name));
    return (...args: unknown[]) => f(...params.map((_, i) => args[i]), ...Object.values(around));
  };
  around.report = made('report', ['state', 'keepalive', 'skippedTo']);
  return { video, sent, streams, room, seekTo: made('seekTo', ['ms', 'fromRemote']) };
};

test('the viewer skips: the server is told the new place before the player has got there, with its state and speed', (t) => {
  const p = watching(t);
  p.seekTo(90_000.4);
  assert.equal(p.video.currentTime, 90.0004);
  assert.deepEqual(p.sent, [{ positionMs: 90_000, durationMs: 7_200_000, state: 'playing', sessionId: 's1', itemId: 'film', subtitleIndex: null, seeked: true }]);
  // On and on: the last place, and what the player does by then.
  for (const ms of [100_000, 110_000, 120_000]) p.seekTo(ms);
  Object.assign(p.video, { paused: true, playbackRate: 1.5 });
  t.mock.timers.tick(SKIP_REPORT_MS);
  assert.deepEqual(p.sent.slice(1).map((r) => [r.positionMs, r.state, r.playbackRate, r.seeked]), [[120_000, 'paused', 1.5, true]]);
  t.mock.timers.tick(60_000);
  assert.equal(p.sent.length, 2);
});

test('a skip that comes from the watch-together room is told too', (t) => {
  const p = watching(t, { paused: true });
  p.seekTo(90_000, true);
  assert.deepEqual(p.sent.map((r) => [r.positionMs, r.state, r.seeked]), [[90_000, 'paused', true]]);
  assert.deepEqual(p.room, []);
});

test('nothing is told of a film that isn\'t converted, of a Cast device, or of a skip that starts another stream', (t) => {
  for (const o of [{ method: 'direct' }, { method: 'remux' }, { casting: true }]) {
    const p = watching(t, o);
    p.seekTo(90_000);
    t.mock.timers.tick(60_000);
    assert.deepEqual([p.sent, p.streams], [[], []], JSON.stringify(o));
    t.mock.timers.reset();
  }
  const p = watching(t, { loadedS: 200 });
  p.seekTo(90_000);
  p.seekTo(95_000);
  p.seekTo(900_000);
  t.mock.timers.tick(60_000);
  assert.deepEqual([p.sent.map((r) => r.positionMs), p.streams], [[90_000], [900_000]], 'nor of the one before it that was still waiting');
  // As every new stream does.
  assert.match(body('start'), /^ *skips\.current\.cancel\(\);/m);
});

test('an ordinary report is none of a skip', () => {
  assert.equal(player.match(/skips\.current\.skipped\(/g)?.length, 1, 'only seekTo');
  assert.equal(player.match(/report\([^)]*, target\)/g)?.length, 1);
});
