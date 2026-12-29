// What the video player tells the server when the viewer skips within a converted film (VideoPlayerScreen.tsx). How often:
// src/player/skipReports.ts, the same as in the web player, whose test has every case of it (web/test/skipReports.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SKIP_REPORT_MS, skipReports } from '../src/player/skipReports.ts';
import { stallLog } from '../src/player/stallAbr.ts';

const screen = readFileSync(new URL('../src/player/VideoPlayerScreen.tsx', import.meta.url), 'utf8');
/** The body of `const <name> = useCallback(…)`. Nothing in these is TypeScript only. */
const body = (name) => {
  const m = screen.match(new RegExp(`const ${name} = useCallback\\(\\n\\s*\\(.*\\) => \\{\\n([\\s\\S]*?)\\n {4}\\},\\n`));
  assert.ok(m, name);
  return m[1];
};

/** The player in the middle of a film of two hours, at 60 s. `sent`: its reports; `reloads`: skips that need a new stream. */
const watching = (t, { method = 'transcode', olderServer = false, film = true, casting = false, paused = false, rate = 1, streamS = 7200 } = {}) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sent = [];
  const reloads = [];
  const subtitle = { moved: 0 };
  const player = { currentTime: 60, duration: streamS };
  const viewerPaused = { current: paused };
  const around = {
    canSeek: true, film, player, viewerPaused, seekAt: { current: 0 }, movieStart: { current: null }, pendingStartRef: { current: null }, durRef: { current: 7_200_000 }, lastStartRef: { current: 0 },
    infoRef: { current: { sessionId: 's1', method, ...(olderServer ? {} : { mainFile: { mediaId: 'm' } }) } }, castingRef: { current: casting }, castSeekRef: { current: () => undefined }, offsetRef: { current: 0 }, posRef: { current: 60_000 },
    setPos: () => undefined, setUpNextDismissed: () => undefined, seekReload: { current: null }, restartAt: (ms) => void reloads.push(ms), skips: { current: skipReports() },
    subLoad: { current: { moved: () => void subtitle.moved++ } },
    sourceReady: { current: true }, vodItemId: 'film', offlineUri: null, downloadsRef: { current: null }, stalls: { current: stallLog() }, rateRef: { current: rate },
    api: { sessionProgress: async (_id, b) => void sent.push(b) },
  };
  const made = (name, params) => {
    const f = new Function(...params, ...Object.keys(around), body(name));
    return (...args) => f(...params.map((_, i) => args[i]), ...Object.values(around));
  };
  around.report = made('report', ['state', 'skippedTo']);
  return { player, viewerPaused, sent, reloads, subtitle, around, seekTo: made('seekTo', ['ms']) };
};

test('the viewer skips: the server is told the new place before the player has got there, with its state and speed', (t) => {
  const p = watching(t, { rate: 1.5 });
  p.seekTo(90_000.4);
  assert.equal(p.player.currentTime, 90.0004);
  assert.deepEqual(p.sent, [{ positionMs: 90_000, durationMs: 7_200_000, state: 'playing', sessionId: 's1', itemId: 'film', stalls: 0, stallMs: 0, playbackRate: 1.5, seeked: true }]);
  for (const ms of [100_000, 110_000, 120_000]) p.seekTo(ms);
  p.viewerPaused.current = true;
  t.mock.timers.tick(SKIP_REPORT_MS - 1);
  assert.equal(p.sent.length, 1);
  t.mock.timers.tick(60_000);
  assert.deepEqual(p.sent.slice(1).map((r) => [r.positionMs, r.state, r.seeked]), [[120_000, 'paused', true]]);
});

test('while the film is paused too', (t) => {
  const p = watching(t, { paused: true });
  p.seekTo(90_000);
  assert.deepEqual(p.sent.map((r) => [r.positionMs, r.state, r.seeked, 'playbackRate' in r]), [[90_000, 'paused', true, false]]);
});

test('nothing is told of a film that isn\'t converted, of Live TV or a download, of a Cast device, or to a server that would keep it', (t) => {
  // `mainFile` came with the server that knows what a skip is.
  for (const o of [{ method: 'direct' }, { method: 'remux' }, { film: false }, { casting: true }, { olderServer: true }]) {
    const p = watching(t, o);
    p.seekTo(90_000);
    t.mock.timers.tick(60_000);
    assert.deepEqual([p.sent, p.reloads], [[], []], JSON.stringify(o));
    t.mock.timers.reset();
  }
});

test('nor of a skip that starts another stream, or the one before it that was still waiting', (t) => {
  const p = watching(t, { streamS: 200 });
  p.seekTo(90_000);
  p.seekTo(95_000);
  p.seekTo(900_000);
  t.mock.timers.tick(60_000);
  assert.deepEqual([p.sent.map((r) => r.positionMs), p.reloads], [[90_000], [900_000]]);
  // As every new stream does, and the end of the player.
  assert.equal(screen.match(/^ *skips\.current\.cancel\(\);/gm)?.length, 3);
  assert.equal(screen.match(/skips\.current\.skipped\(/g)?.length, 1, 'only seekTo tells one');
});

test('the subtitle that is still loading hears of every skip: in the file itself, in a converted film, and to a new stream', (t) => {
  for (const [o, to] of [[{ method: 'direct' }, 5_400_000], [{}, 90_000], [{ streamS: 200 }, 900_000]]) {
    const p = watching(t, o);
    p.seekTo(to);
    assert.equal(p.subtitle.moved, 1, JSON.stringify(o));
    p.around.subLoad.current = null; // subtitles are off
    p.seekTo(to + 60_000);
    assert.equal(p.subtitle.moved, 1);
    t.mock.timers.reset();
  }
});
