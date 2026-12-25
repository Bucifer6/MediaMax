// Making room with a real converter: signals, which every one obeys, and the keys that only the FFmpeg that comes with Vibe
// knows (VIBE_PAUSE_FFMPEG names it). The rule: room.test.ts; everything else about the jobs: room-jobs.test.ts.
import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const converter = process.env.VIBE_PAUSE_FFMPEG;
if (converter) process.env.MEDIAMAX_FFMPEG = converter;
const { config } = await import('../src/config.ts');
const { FilmInHand } = await import('../src/services/filmInHand.ts');
const { partLimits } = await import('../src/services/filmRuns.ts');
const { conversionTest } = await import('../src/services/pauseControl.ts');
const { filmTiming } = await import('../src/services/transcoder.ts');
const { REMOVE, until } = await import('./film-fake.ts');
const { filmJob, play } = await import('./film-jobs.ts');
type Control = import('../src/services/pauseControl.ts').PauseControl;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-room-converter-'));
after(() => fs.rmSync(dir, REMOVE));
afterEach(() => {
  Object.assign(conversionTest, { pause: null, room: true });
});

const films = new Map<number, { input: string; seconds: number }>();
/** A film of this height, made once: 10 s that are repeated. The small one is quick to convert, and so long that no run gets to its end. */
function source(height: 360 | 1080) {
  const made = films.get(height);
  if (made) return made;
  const run = (...args: string[]) => {
    const r = spawnSync(config.ffmpeg, ['-v', 'error', '-nostdin', '-y', ...args], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  };
  const [piece, input] = ['piece', 'film'].map((name) => path.join(dir, `${name}-${height}.mkv`));
  const seconds = height === 360 ? 3600 : 120;
  run('-f', 'lavfi', '-i', `testsrc2=size=${(height * 16) / 9}x${height}:rate=${height === 360 ? 10 : 24}`, '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000', '-t', '10', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '35', '-g', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', piece);
  run('-stream_loop', String(seconds / 10 - 1), '-i', piece, '-c', 'copy', '-t', String(seconds), input);
  films.set(height, { input, seconds });
  return { input, seconds };
}
/** The conversion of one for a viewer who began to watch it so many seconds ago. */
function film(height: 360 | 1080, viewer: string, secondsAgo: number) {
  const { input, seconds } = source(height);
  return filmJob({
    input, durationSec: seconds, maxHeight: null, sourceHeight: height, bitrate: height === 360 ? 1000 : 8000,
    film: { viewer, handCounts: true, midFilm: false, hand: new FilmInHand(4000, filmTiming.now() - secondsAgo * 1000) },
  });
}

for (const way of ['signals', 'keys'] as const) {
  // Windows has no signals.
  if (way === 'signals' && process.platform === 'win32') continue;
  const skip = way === 'keys' && !converter && 'VIBE_PAUSE_FFMPEG names no converter that has the keys';
  test(`a film starts beside one that is 60 s ahead of its player: that one stands still until the new one has its first 8 s (${way})`, { skip }, async (t) => {
    // However far the first one gets ahead of its player: that is no reason to pause it here.
    filmTiming.limits = (s) => ({ ...partLimits(s), pauseAbove: Infinity });
    const took: number[] = [];
    for (const room of [true, false]) {
      Object.assign(conversionTest, { pause: way, room });
      const far = film(360, `far-${way}-${room}`, 600);
      const pause = () => (far as unknown as { pause: Control }).pause;
      far.start(0);
      await play(far, 0, 0);
      await until('60 s of film', () => fs.existsSync(far.segmentPath(15)), 60_000);
      const it = film(1080, `new-${way}-${room}`, 0);
      const start = performance.now();
      let held = false;
      it.start(0);
      await until('its first 8 s', () => {
        held ||= pause().paused;
        return fs.existsSync(it.segmentPath(1));
      }, 30_000);
      took.push(Math.round(performance.now() - start));
      await until('the first one to go on', () => !pause().paused, 5000);
      assert.deepEqual([held, pause().pausedMs() > 0], [room, room]);
      const newest = () => Math.max(...fs.readdirSync(far.dir).map((name) => Number(/^seg(\d+)\.ts$/.exec(name)?.[1] ?? -1)));
      const before = newest();
      await until('more of it', () => newest() > before + 1, 30_000);
      assert.deepEqual([far, it].map((job) => [job.failed, job.info!.hwFallback]), [[null, null], [null, null]]);
      far.stop();
      it.stop();
    }
    t.diagnostic(`its first 8 s after ${took[0]} ms; after ${took[1]} ms when nobody makes room`);
  });
}
