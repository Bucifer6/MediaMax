// Live TV recovery: a channel whose provider connection ends or stalls is reconnected, carrying on with the next
// segment numbers, and a channel that cannot be reconnected ends clearly instead of freezing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { config } = await import('../src/config.ts');
const { TranscodeJob, liveTiming, buildArgs } = await import('../src/services/transcoder.ts');

/**
 * A stand-in ffmpeg: writes `count` segments from -start_number and the playlist, then exits (mode "exit") or hangs
 * (mode "hang"). Each run's arguments are appended to runs.log.
 */
function fakeFfmpeg(work: string, mode: 'exit' | 'hang', count: number): string {
  const fake = path.join(work, 'ffmpeg');
  fs.writeFileSync(fake, `#!/bin/sh
echo "$@" >> "${path.join(work, 'runs.log')}"
start=0; prev=""
for a; do
  [ "$prev" = "-start_number" ] && start="$a"
  [ "$prev" = "-hls_segment_filename" ] && pattern="$a"
  prev="$a"; out="$a"
done
dir=$(dirname "$out")
i=0
while [ $i -lt ${count} ]; do
  n=$((start + i)); echo seg > "$dir/seg$n.ts"; i=$((i + 1))
done
printf '#EXTM3U\\n#EXTINF:4.0,\\nseg%s.ts\\n' "$start" > "$out"
${mode === 'hang' ? 'exec sleep 600' : 'exit 0'}
`);
  fs.chmodSync(fake, 0o755);
  return fake;
}

const until = async (cond: () => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
};

function liveJob(liveResume: boolean) {
  return new TranscodeJob(`live-${Math.random().toString(36).slice(2)}`, {
    input: 'http://provider.example/ch1.ts', startSec: 0, durationSec: null, mode: 'live', liveResume,
    audioIndex: null, audioCopy: false, videoCopy: true, bitrate: 8000, maxHeight: null, sourceHeight: null, sourceCodec: null, hdr: false, hasVideo: true,
  });
}

function withFake(t: { after: (fn: () => void) => void }, mode: 'exit' | 'hang', count: number) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-live-'));
  const real = config.ffmpeg;
  const saved = { ...liveTiming };
  config.ffmpeg = fakeFfmpeg(work, mode, count);
  Object.assign(liveTiming, { watchMs: 50, stallMs: 400, firstDelayMs: 50, restartMaxDelayMs: 200 });
  t.after(() => {
    config.ffmpeg = real;
    Object.assign(liveTiming, saved);
    fs.rmSync(work, { recursive: true, force: true });
  });
  const log = path.join(work, 'runs.log');
  return () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
}

test('a live channel whose connection ends is reconnected and numbers its segments on', async (t) => {
  const runs = withFake(t, 'exit', 2);
  const job = liveJob(true);
  t.after(() => job.stop());
  job.start(0);
  await until(() => job.restarts >= 2 && job.segmentExists(5));
  const log = runs();
  assert.match(log[0], /-start_number 0 /);
  assert.match(log[1], /-start_number 2 /);
  assert.match(log[1], /discont_start/, 'a reconnected run starts with a discontinuity');
  assert.doesNotMatch(log[0], /discont_start/);
  assert.ok(!job.ended, 'a reconnecting job still serves its viewers');
});

test('a live channel that stops sending is killed and reconnected', async (t) => {
  const runs = withFake(t, 'hang', 1);
  const job = liveJob(true);
  t.after(() => job.stop());
  job.start(0);
  await until(() => runs().length >= 2);
  assert.match(runs()[1], /-start_number 1 /);
  assert.ok(job.restarts >= 1);
});

test('reconnecting gives up after the give-up time without new video; the job then ends', async (t) => {
  withFake(t, 'exit', 0);
  Object.assign(liveTiming, { giveUpMs: 300 });
  const job = liveJob(true);
  t.after(() => job.stop());
  job.start(0);
  await until(() => job.ended, 5000);
  assert.ok(job.restarts >= 1);
});

test('catch-up (no liveResume) is never restarted: it would start the programme over', async (t) => {
  const runs = withFake(t, 'exit', 2);
  const job = liveJob(false);
  t.after(() => job.stop());
  job.start(0);
  await until(() => job.exited);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(runs().length, 1);
  assert.equal(job.restarts, 0);
  assert.ok(job.ended);
});

test('a stopped live job cancels its pending reconnect', async (t) => {
  const runs = withFake(t, 'exit', 1);
  Object.assign(liveTiming, { firstDelayMs: 300 });
  const job = liveJob(true);
  job.start(0);
  await until(() => job.reconnecting);
  job.stop();
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(runs().length, 1);
});

test('live HTTP inputs get a read timeout; files and RTSP do not', () => {
  const opts = (input: string) => ({
    input, startSec: 0, durationSec: null, mode: 'live' as const, audioIndex: null, audioCopy: false, videoCopy: true, bitrate: 8000,
    maxHeight: null, sourceHeight: null, sourceCodec: null, hdr: false, hasVideo: true,
  });
  const dir = os.tmpdir();
  assert.ok(buildArgs(opts('http://p.example/x.ts'), dir, 0, 'none').args.includes('-rw_timeout'));
  assert.ok(!buildArgs(opts('rtsp://192.168.1.5/?src=1'), dir, 0, 'none').args.includes('-rw_timeout'));
});

/** A stand-in ffmpeg that writes a segment of `len` seconds every 0.2 s, for ever, with a rolling playlist. */
function tricklingFfmpeg(t: { after: (fn: () => void) => void }, len: number) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-live-rate-'));
  const fake = path.join(work, 'ffmpeg');
  fs.writeFileSync(fake, `#!/bin/sh
start=0; prev=""
for a; do [ "$prev" = "-start_number" ] && start="$a"; prev="$a"; out="$a"; done
dir=$(dirname "$out"); n=$start
while :; do
  echo seg > "$dir/seg$n.ts"
  k=$((n - 7)); [ $k -lt $start ] && k=$start
  { echo '#EXTM3U'; while [ $k -le $n ]; do echo "#EXTINF:${len},"; echo "seg$k.ts"; k=$((k + 1)); done; } > "$out.tmp" && mv "$out.tmp" "$out"
  n=$((n + 1)); sleep 0.2
done
`);
  fs.chmodSync(fake, 0o755);
  const real = config.ffmpeg;
  const saved = { ...liveTiming };
  config.ffmpeg = fake;
  Object.assign(liveTiming, { watchMs: 50, stallMs: 5000, rateWindowMs: 1500 });
  t.after(() => {
    config.ffmpeg = real;
    Object.assign(liveTiming, saved);
    fs.rmSync(work, { recursive: true, force: true });
  });
}

const { recentLogLines } = await import('../src/util/log.ts');
const rateLines = (name: string) => recentLogLines(500).filter((l) => l.includes(`Live "${name}"`) && /s of video per second/.test(l));

function namedLiveJob(label: string, videoCopy: boolean) {
  return new TranscodeJob(`live-${Math.random().toString(36).slice(2)}`, {
    input: 'http://tuner.example/auto/v1', startSec: 0, durationSec: null, mode: 'live', liveResume: true, label,
    audioIndex: null, audioCopy: false, videoCopy, bitrate: 8000, maxHeight: null, sourceHeight: null, sourceCodec: null, hdr: false, hasVideo: true,
  });
}

test('a live channel made slower than real time is logged once, by name, with what to do', async (t) => {
  tricklingFfmpeg(t, 0.1); // 0.1 s of video every 0.2 s: half real time
  const job = namedLiveJob('Slow One', false);
  t.after(() => job.stop());
  job.start(0);
  await until(() => rateLines('Slow One').length > 0, 10000);
  await new Promise((r) => setTimeout(r, 2000)); // another window: still slow, but no second warning
  const lines = rateLines('Slow One');
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /\[WARN\].*only 0\.[45]\d s of video per second.*players keep stopping to load; turn on hardware transcoding/);
});

test('a live channel that keeps up with real time logs no warning', async (t) => {
  tricklingFfmpeg(t, 0.2); // 0.2 s of video every 0.2 s (a little under, with the shell's own time)
  const job = namedLiveJob('Steady One', true);
  t.after(() => job.stop());
  job.start(0);
  await new Promise((r) => setTimeout(r, 5000));
  assert.ok(job.segmentExists(10), 'the fake made segments');
  assert.deepEqual(rateLines('Steady One'), []);
});
