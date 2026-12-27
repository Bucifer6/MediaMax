/**
 * A live channel whose source refuses it, can't be reached or drops it: ffmpeg's input failure is told apart from a
 * hardware failure (no walk down the GPU fallback ladder to a CPU re-encode), a first start fails at once with a
 * clean reason, a refused channel gives up after liveTiming.refusedGiveUpMs, and URLs in ffmpeg's words are redacted.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { config } = await import('../src/config.ts');
const { TranscodeJob, liveTiming, inputFailure, hasEncoder, hasFilter } = await import('../src/services/transcoder.ts');
const { redactUrl, REDACTED } = await import('../src/util/redact.ts');
const { getSettings, updateSettings } = await import('../src/services/settings.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { softwareTarget } = await import('../src/services/gpuSelect.ts');

const INPUT = 'http://p.example/live/u/p/1.ts';

/* ----------------------------- the classifier ----------------------------- */

// Real ffmpeg 6.1 stderr (and an older build's, and Windows'), as ffmpeg prints it at -loglevel error.
const OWNER_5XX = '[in#0 @ 0000013a11fe3140] Error opening input: Server returned 5XX Server Error reply\nError opening input file http://192.168.100.29:5004/auto/v1.\nError opening input files: Server returned 5XX Server Error reply';
const SAMPLES: [string, string, string, ReturnType<typeof inputFailure>][] = [
  ['an HDHomeRun with every tuner in use (503)', OWNER_5XX, INPUT, { kind: 'http', status: '5XX', reason: 'Server returned 5XX Server Error reply' }],
  ['a refused connection',
    '[tcp @ 0x55d2fd44f440] Connection to tcp://127.0.0.1:1 failed: Connection refused\n[in#0 @ 0x55d2fd44bf00] Error opening input: Connection refused\nError opening input file http://127.0.0.1:1/auto/v1.\nError opening input files: Connection refused',
    INPUT, { kind: 'unreachable', reason: 'Connection to tcp://127.0.0.1:1 failed: Connection refused' }],
  ['a name that does not resolve',
    '[tcp @ 0x55ef65f2ff40] Failed to resolve hostname nonexistent.invalid: Name or service not known\n[in#0 @ 0x55ef65f72ec0] Error opening input: Input/output error\nError opening input file http://nonexistent.invalid/auto/v1.\nError opening input files: Input/output error',
    INPUT, { kind: 'unreachable', reason: 'Failed to resolve hostname nonexistent.invalid: Name or service not known' }],
  ['a timeout', '[in#0 @ 0x5618b57b2f40] Error opening input: Connection timed out\nError opening input file http://127.0.0.1:40673/nohdr.\nError opening input files: Connection timed out',
    INPUT, { kind: 'timeout', reason: 'Connection timed out' }],
  ['a connection closed before any data', '[in#0 @ 0x555c1d9d6f00] Error opening input: End of file\nError opening input file http://127.0.0.1:36901/refuse.\nError opening input files: End of file',
    INPUT, { kind: 'ended', reason: 'End of file' }],
  ['a Windows timeout (WSA code)',
    '[tcp @ 000001] Connection to tcp://192.168.100.29:5004 failed: Error number -138 occurred\n[in#0 @ 000002] Error opening input: Error number -138 occurred\nError opening input file http://192.168.100.29:5004/auto/v1.\nError opening input files: Error number -138 occurred',
    INPUT, { kind: 'timeout', reason: 'Connection to tcp://192.168.100.29:5004 failed: Error number -138 occurred' }],
  ['an older ffmpeg (6.0) naming its input', `${INPUT}: Server returned 404 Not Found`, INPUT, { kind: 'http', status: 404, reason: 'Server returned 404 Not Found' }],
  ['a refusal with a status', '[http @ 0x1] HTTP error 403 Forbidden\n[in#0 @ 0x2] Error opening input: Server returned 403 Forbidden (access denied)', INPUT,
    { kind: 'http', status: 403, reason: 'Server returned 403 Forbidden (access denied)' }],
  ['a source that sends no video', '[in#0 @ 0x1] Error opening input: Invalid data found when processing input', INPUT, { kind: 'invalid', reason: 'Invalid data found when processing input' }],
  ['a local file that is not there', '[in#0 @ 0x1] Error opening input: No such file or directory', '/media/Films/x.mkv', { kind: 'io', reason: 'No such file or directory' }],
  ['a provider connection that dropped mid-stream',
    '[http @ 0x55672ca48540] Stream ends prematurely at 296852, should be 18446744073709551615\n    Last message repeated 2 times\n[in#0/mpegts @ 0x55672ca86f40] Error during demuxing: Input/output error\n[in#0/mpegts @ 0x55672ca86f40] Error retrieving a packet from demuxer: Input/output error',
    INPUT, { kind: 'ended', reason: 'Stream ends prematurely at 296852, should be 18446744073709551615' }],
  // Not input failures: the hardware fallback runs as before.
  ['QSV that will not start',
    "[AVHWDeviceContext @ 000001] Failed to create Direct3D device\nDevice creation failed: -1313558101.\nFailed to set value 'qsv=qs:hw,child_device=0' for option 'init_hw_device': Unknown error occurred\nError parsing global options: Unknown error occurred",
    INPUT, null],
  ['a QSV encoder failure', '[h264_qsv @ 0000012] Error during encoding: device failed (-17)\n[vost#0:0/h264_qsv @ 00000] Error submitting video frame to the encoder\nConversion failed!', INPUT, null],
  ['a decoder error (EIO)', '[h264 @ 0x1] Error while decoding stream #0:0: Input/output error\n[vist#0:0/h264 @ 0x2] Decoding error: Input/output error', INPUT, null],
  ['a missing VA-API device',
    "[AVHWDeviceContext @ 0x1] No VA display found for device /dev/dri/renderD999.\nDevice creation failed: -22.\nFailed to set value 'vaapi=va:/dev/dri/renderD999' for option 'init_hw_device': Invalid argument",
    INPUT, null],
  ['a hardware decoder option the build rejects', 'Error opening input files: Function not implemented', INPUT, null],
  ['a network error beside an encoder failure', '[http @ 0x1] Stream ends prematurely at 10\n[h264_vaapi @ 0x2] Error during encoding: Input/output error', INPUT, null],
  ['a local file that ends early (not a remote input)', '[in#0/mpegts @ 0x1] Error during demuxing: Input/output error', '/media/x.ts', null],
  ['nothing said', '', INPUT, null],
];

test('inputFailure tells a source that refused, was unreachable or dropped from a hardware or codec failure', () => {
  for (const [what, stderr, input, want] of SAMPLES) assert.deepEqual(inputFailure(stderr, input), want, what);
});

test('redactUrl keeps scheme and host, hides credentials, path and query', () => {
  assert.equal(redactUrl('Error opening input file http://user:secret@prov.example:8080/live/u/p/1.ts?token=abc.'), `Error opening input file http://${REDACTED}@prov.example:8080/…`);
  assert.equal(redactUrl('rtsp://192.168.1.5/?src=1 and https://h.example'), 'rtsp://192.168.1.5/… and https://h.example');
  assert.equal(redactUrl('no url here'), 'no url here');
});

/* --------------------------- jobs (a fake ffmpeg) --------------------------- */

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-livein-'));
const realFfmpeg = config.ffmpeg;
const savedTiming = { ...liveTiming };
// The capability checks run the real ffmpeg (cached before the fake takes its place).
const VAAPI = hasEncoder('h264_vaapi') && hasEncoder('libx264') && hasFilter('scale_vaapi');
after(() => {
  config.ffmpeg = realFfmpeg;
  Object.assign(liveTiming, savedTiming);
  fs.rmSync(work, { recursive: true, force: true });
});

/**
 * A stand-in ffmpeg for channel runs (any other call goes to the real one). By `behaviour` (read on each run):
 *  - refuse: says what ffmpeg 6.1 says when the source answers 503 and exits 8;
 *  - once-then-refuse: the first run makes two segments and ends (the provider ended it), later runs are refused;
 *  - gpu-fails: a run with VA-API in its command fails in the encoder, naming the input URL; others make segments and run on;
 *  - cpu-fails: a run on the processor fails in the encoder; the second run makes segments and ends, later ones run on.
 */
function fakeFfmpeg(t: { after: (fn: () => void) => void }, behaviour: 'refuse' | 'once-then-refuse' | 'gpu-fails' | 'cpu-fails') {
  const dir = fs.mkdtempSync(path.join(work, 'run-'));
  const log = path.join(dir, 'runs.log');
  const fake = path.join(dir, 'ffmpeg');
  fs.writeFileSync(fake, `#!/bin/sh
start=0; prev=""; pattern=""
for a; do
  [ "$prev" = "-start_number" ] && start="$a"
  [ "$prev" = "-hls_segment_filename" ] && pattern="$a"
  prev="$a"; out="$a"
done
[ -z "$pattern" ] && exec "${realFfmpeg}" "$@"
echo "$@" >> "${log}"
runs=$(wc -l < "${log}")
segments() {
  d=$(dirname "$out"); i=0
  while [ $i -lt 2 ]; do n=$((start + i)); echo seg > "$d/seg$n.ts"; i=$((i + 1)); done
  printf '#EXTM3U\\n#EXTINF:4.0,\\nseg%s.ts\\n#EXTINF:4.0,\\nseg%s.ts\\n' "$start" "$((start + 1))" > "$out"
}
refuse() {
  printf '%s\\n' "[in#0 @ 0x5581] Error opening input: Server returned 5XX Server Error reply" "Error opening input file ${INPUT}." "Error opening input files: Server returned 5XX Server Error reply" >&2
  exit 8
}
case "${behaviour}" in
  refuse) refuse ;;
  once-then-refuse) [ "$runs" -gt 1 ] && refuse; segments; exit 0 ;;
  gpu-fails)
    case "$*" in *vaapi*)
      printf '%s\\n' "Input #0, mpegts, from 'http://user:secret@prov.example/live/u/p/1.ts?token=abc':" "[h264_vaapi @ 0x1] Error during encoding: device failed (-17) on http://user:secret@prov.example/live/u/p/1.ts?token=abc" >&2
      exit 1 ;;
    esac
    segments; exec sleep 600 ;;
  cpu-fails)
    case "$*" in *libx264*) echo "[libx264 @ 0x1] Error while opening encoder" >&2; exit 1 ;; esac
    segments; [ "$runs" -eq 2 ] && exit 0
    exec sleep 600 ;;
esac
`);
  fs.chmodSync(fake, 0o755);
  config.ffmpeg = fake;
  Object.assign(liveTiming, { watchMs: 50, stallMs: 5000, firstDelayMs: 50, restartMaxDelayMs: 100 });
  t.after(() => {
    config.ffmpeg = realFfmpeg;
    Object.assign(liveTiming, savedTiming);
  });
  return () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
}

function liveJob(o: { input?: string; videoCopy?: boolean } = {}) {
  return new TranscodeJob(`livein-${Math.random().toString(36).slice(2)}`, {
    input: o.input ?? INPUT, startSec: 0, durationSec: null, mode: 'live', liveResume: true, audioIndex: null, audioCopy: false,
    videoCopy: o.videoCopy ?? true, bitrate: 4000, maxHeight: 1080, sourceHeight: null, sourceCodec: null, hdr: false, hasVideo: true,
  });
}

const until = async (cond: () => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 25));
  }
};
const laddered = (since: number) => recentLogLines(400).map(String)
  .filter((l) => Date.parse(l.slice(0, 24)) >= since - 1000 && /retrying in software|hardware decoding failed|failed, used/.test(l));

function useVaapi(t: { after: (fn: () => void) => void }) {
  const prev = getSettings().transcoding;
  updateSettings({ transcoding: { ...prev, hwAccel: 'vaapi', vaapiDevice: '/dev/dri/renderD999' } });
  t.after(() => updateSettings({ transcoding: prev }));
}

test('a refused first start fails at once with the reason: one request to the source, no reconnect', async (t) => {
  const runs = fakeFfmpeg(t, 'refuse');
  const job = liveJob();
  t.after(() => job.stop());
  const t0 = Date.now();
  job.start(0);
  await assert.rejects(job.waitForPlaylist(30000, 8), /the source refused the stream \(HTTP 5XX\)/);
  assert.ok(Date.now() - t0 < 5000, 'fails fast, not at the 30 s start timeout');
  assert.deepEqual(job.inputFailure && { kind: job.inputFailure.kind, status: job.inputFailure.status }, { kind: 'http', status: '5XX' });
  assert.equal(job.ended, true);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(runs().length, 1, 'not asked again');
  assert.equal(job.restarts, 0);
});

test('a re-encoded channel the source refuses stays on its GPU: no walk down the fallback ladder', { skip: !VAAPI && 'this ffmpeg has no VA-API H.264 encoder' }, async (t) => {
  useVaapi(t);
  const runs = fakeFfmpeg(t, 'refuse');
  const job = liveJob({ videoCopy: false });
  t.after(() => job.stop());
  const t0 = Date.now();
  job.start(0);
  assert.equal(job.info?.hwAccel, 'vaapi', 'the test starts on the GPU');
  await assert.rejects(job.waitForPlaylist(30000, 8), /refused the stream \(HTTP 5XX\)/);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(runs().length, 1, 'one run: neither CPU decoding nor software encoding was tried');
  assert.equal(job.info?.hwAccel, 'vaapi');
  assert.equal(job.info?.hwFallback, null);
  assert.deepEqual(laddered(t0), []);
});

test('a refusal after the channel ran: reconnects on the same encoder, and gives up after refusedGiveUpMs', { skip: !VAAPI && 'this ffmpeg has no VA-API H.264 encoder' }, async (t) => {
  useVaapi(t);
  const runs = fakeFfmpeg(t, 'once-then-refuse');
  Object.assign(liveTiming, { refusedGiveUpMs: 600, giveUpMs: 60_000 });
  const job = liveJob({ videoCopy: false });
  t.after(() => job.stop());
  const t0 = Date.now();
  job.start(0);
  await job.waitForPlaylist(5000);
  await until(() => job.ended, 6000);
  const all = runs();
  assert.ok(all.length >= 3, `reconnected (${all.length} runs)`);
  assert.ok(all.every((r) => /h264_vaapi/.test(r)), 'every run kept the VA-API encoder');
  assert.equal(job.info?.hwFallback, null);
  assert.ok(Date.now() - t0 < 5000, 'gave up after the refused budget, not giveUpMs');
  assert.deepEqual(laddered(t0), []);
  assert.ok(recentLogLines(200).map(String).some((l) => /giving up after 1s without video \(the source refused the stream \(HTTP 5XX\)\)/.test(l)));
});

test('a copied channel refused after it ran gives up after refusedGiveUpMs too (no GPU involved)', async (t) => {
  const runs = fakeFfmpeg(t, 'once-then-refuse');
  Object.assign(liveTiming, { refusedGiveUpMs: 400, giveUpMs: 60_000 });
  const job = liveJob();
  t.after(() => job.stop());
  job.start(0);
  await job.waitForPlaylist(5000);
  await until(() => job.ended, 6000);
  assert.ok(runs().length >= 2);
  assert.match(job.failed ?? '', /refused the stream \(HTTP 5XX\)/);
});

test('a processor in the list that fails: the channel goes on at the next entry, and reconnects there when its source breaks off', async (t) => {
  const runs = fakeFfmpeg(t, 'cpu-fails');
  const job = liveJob({ videoCopy: false });
  t.after(() => job.stop());
  const processor = { ...softwareTarget(), entryId: 'cpu', label: 'My processor' };
  const card = { ...softwareTarget(), entryId: 'card', label: 'Card', hw: 'nvenc' as const, physicalKey: 'local:card', softwareDecode: false };
  Object.assign(job, { chain: [processor, card] });
  job.start(0);
  // (Two segments of each run on the card. The fake lists them a moment after it has made them.)
  await until(() => job.rewrittenPlaylist('').includes('seg3.ts'));
  assert.deepEqual(runs().map((r) => r.match(/-c:v (\S+)/)?.[1]), ['libx264', 'h264_nvenc', 'h264_nvenc']);
  assert.deepEqual([job.entry.entryId, job.restarts, job.ended], ['card', 1, false]);
  assert.match(job.info?.hwFallback ?? '', /^My processor: .*; continued on Card$/);
  assert.match(job.rewrittenPlaylist(''), /seg0\.ts[\s\S]*seg1\.ts[\s\S]*#EXT-X-DISCONTINUITY\n[\s\S]*seg2\.ts[\s\S]*seg3\.ts/);
});

test('ffmpeg words that name the input URL are redacted in the fallback reason and the log', { skip: !VAAPI && 'this ffmpeg has no VA-API H.264 encoder' }, async (t) => {
  useVaapi(t);
  fakeFfmpeg(t, 'gpu-fails');
  const input = 'http://user:secret@prov.example/live/u/p/1.ts?token=abc';
  const job = liveJob({ input, videoCopy: false });
  t.after(() => job.stop());
  const t0 = Date.now();
  job.start(0);
  await job.waitForPlaylist(10000);
  assert.equal(job.info?.hwAccel, 'none', 'a real GPU failure still falls back');
  const reason = job.info?.hwFallback ?? '';
  assert.match(reason, /prov\.example/);
  assert.doesNotMatch(reason, /secret|token=abc|\/live\/u\/p/);
  const lines = recentLogLines(400).map(String).filter((l) => Date.parse(l.slice(0, 24)) >= t0 - 1000 && l.includes('prov.example'));
  assert.ok(lines.length >= 1, 'the fallback was logged');
  for (const l of lines) assert.doesNotMatch(l, /secret|token=abc/);
});
