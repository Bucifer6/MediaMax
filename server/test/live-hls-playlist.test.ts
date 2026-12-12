// Live TV HLS as players see it (RFC 8216, Apple's AVPlayer): constant 2-second live segments, a playlist the server
// builds from ffmpeg's (a target duration that never goes down, a window that survives reconnects with
// EXT-X-DISCONTINUITY / EXT-X-DISCONTINUITY-SEQUENCE), the first playlist handed out only with some media in hand,
// and the segment files of earlier runs cleaned up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { config } = await import('../src/config.ts');
const { updateSettings } = await import('../src/services/settings.ts');
const { TranscodeJob, liveTiming, buildArgs } = await import('../src/services/transcoder.ts');

updateSettings({ transcoding: { hwAccel: 'none', segmentSeconds: 4, preset: 'veryfast', threads: 0 } as any });

/* ---------------------------------- args ---------------------------------- */

const liveOpts = (o: Record<string, unknown> = {}) => ({
  input: 'http://tuner.example/auto/v1', startSec: 0, durationSec: null, mode: 'live' as const, liveResume: true,
  audioIndex: null, audioCopy: false, videoCopy: false, bitrate: 8000, maxHeight: 1080, sourceHeight: null, sourceCodec: null, hdr: false, hasVideo: true, ...o,
});
const val = (args: string[], k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);

test('live args: constant 2-second segments and keyframes (no 1-second ramp), a 16-segment window kept on disk a window longer', () => {
  for (const [name, o, start] of [
    ['encoded', {}, 0],
    ['encoded, reconnected', {}, 37],
    ['copied', { videoCopy: true, maxHeight: null }, 0],
    ['radio', { videoCopy: true, maxHeight: null, hasVideo: false }, 0],
  ] as const) {
    const { args } = buildArgs(liveOpts(o) as any, '/t', start, 'none');
    assert.ok(!args.includes('-hls_init_time'), `${name}: no short first segments (the target duration would change)`);
    assert.equal(val(args, '-hls_time'), '2', name);
    assert.equal(val(args, '-hls_list_size'), '16', name);
    // RFC 8216 6.2.2: a segment taken off the playlist stays available for about a playlist's length.
    assert.equal(val(args, '-hls_delete_threshold'), '17', name);
    if (name.startsWith('encoded')) assert.equal(val(args, '-force_key_frames'), 'expr:gte(t,n_forced*2)', `${name}: one keyframe grid from the start`);
    else assert.ok(!args.includes('-force_key_frames'), name);
  }
  // A shorter segment length in the settings is kept; live never goes above 2 s.
  updateSettings({ transcoding: { segmentSeconds: 1 } as any });
  const one = buildArgs(liveOpts() as any, '/t', 0, 'none').args;
  assert.equal(val(one, '-hls_time'), '1');
  assert.equal(val(one, '-force_key_frames'), 'expr:gte(t,n_forced*1)');
  updateSettings({ transcoding: { segmentSeconds: 4 } as any });
  // VOD keeps the settings' segment length.
  const vod = buildArgs(liveOpts({ mode: 'transcode', input: '/media/a.mkv', durationSec: 600, sourceHeight: 1080 }) as any, '/t', 0, 'none').args;
  assert.equal(val(vod, '-hls_time'), '4');
  assert.ok(!vod.includes('-hls_delete_threshold'));
});

test('live args: a channel of unknown height is never scaled up on the CPU (an SD channel stays SD)', () => {
  const vf = (o: Record<string, unknown>) => val(buildArgs(liveOpts(o) as any, '/t', 0, 'none').args, '-vf')!;
  assert.equal(vf({}), "bwdif=mode=send_frame:parity=auto:deint=interlaced,scale=-2:'min(1080,trunc(ih/2)*2)',format=yuv420p");
  // A known source height keeps the plain scaler (and nothing when it is already small enough).
  assert.equal(vf({ sourceHeight: 2160 }), 'bwdif=mode=send_frame:parity=auto:deint=interlaced,scale=-2:1080,format=yuv420p');
  assert.equal(vf({ sourceHeight: 576 }), 'bwdif=mode=send_frame:parity=auto:deint=interlaced,format=yuv420p');
  // VOD of unknown height is unchanged (remote workers refuse quoted filter options).
  assert.match(val(buildArgs(liveOpts({ mode: 'transcode', input: '/media/a.mkv', durationSec: 600 }) as any, '/t', 0, 'none').args, '-vf')!, /(^|,)scale=-2:1080,/);
});

/* ------------------------- the server-built playlist ------------------------- */

/** A stand-in ffmpeg that does nothing (the test writes its files): capability checks exit at once. */
function idleFfmpeg(t: { after: (fn: () => void) => void }) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-live-pl-'));
  const fake = path.join(work, 'ffmpeg');
  fs.writeFileSync(fake, `#!/bin/sh
for a; do [ "$a" = "-hls_segment_filename" ] && exec sleep 600; done
exit 0
`);
  fs.chmodSync(fake, 0o755);
  const real = config.ffmpeg;
  config.ffmpeg = fake;
  t.after(() => {
    config.ffmpeg = real;
    fs.rmSync(work, { recursive: true, force: true });
  });
}

function job(t: { after: (fn: () => void) => void }) {
  idleFfmpeg(t);
  const j = new TranscodeJob(`live-pl-${Math.random().toString(36).slice(2)}`, liveOpts({ videoCopy: true, maxHeight: null, liveResume: false }) as any);
  t.after(() => j.stop());
  j.start(0);
  return j;
}

/**
 * Write ffmpeg's playlist the way hlsenc does: the target duration worked out from the segments in its window, a
 * discontinuity before a reconnected run's first segment; segment files written first.
 */
function ffWrite(dir: string, segs: [number, number][], disc?: number) {
  for (const [n] of segs) if (!fs.existsSync(path.join(dir, `seg${n}.ts`))) fs.writeFileSync(path.join(dir, `seg${n}.ts`), 'x');
  const td = Math.max(1, ...segs.map(([, d]) => Math.round(d)));
  let txt = `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:${td}\n#EXT-X-MEDIA-SEQUENCE:${segs[0]?.[0] ?? 0}\n`;
  for (const [n, d] of segs) txt += `${n === disc ? '#EXT-X-DISCONTINUITY\n' : ''}#EXTINF:${d.toFixed(6)},\nseg${n}.ts\n`;
  fs.writeFileSync(path.join(dir, 'ff.m3u8.tmp'), txt);
  fs.renameSync(path.join(dir, 'ff.m3u8.tmp'), path.join(dir, 'ff.m3u8'));
}
const run = (from: number, to: number, d = 2): [number, number][] => Array.from({ length: to - from + 1 }, (_, i) => [from + i, d]);

interface Served { td: number; seq: number; dseq: number; version: number; entries: { n: number; dur: number; disc: boolean; sn: number; dsn: number }[]; text: string }
function parse(text: string): Served {
  const num = (tag: string) => Number(text.match(new RegExp(`#${tag}:(\\d+)`))?.[1] ?? 'NaN');
  const td = num('EXT-X-TARGETDURATION');
  const seq = num('EXT-X-MEDIA-SEQUENCE');
  const dseq = text.includes('#EXT-X-DISCONTINUITY-SEQUENCE:') ? num('EXT-X-DISCONTINUITY-SEQUENCE') : 0;
  const entries: Served['entries'] = [];
  let disc = false;
  let dsn = dseq;
  let dur = 0;
  for (const l of text.split('\n')) {
    if (l === '#EXT-X-DISCONTINUITY') {
      disc = true;
      dsn++;
    } else if (l.startsWith('#EXTINF:')) dur = parseFloat(l.slice(8));
    else if (l && !l.startsWith('#')) {
      entries.push({ n: Number(l.match(/seg(\d+)\.ts/)![1]), dur, disc, sn: seq + entries.length, dsn });
      disc = false;
    }
  }
  return { td, seq, dseq, version: num('EXT-X-VERSION'), entries, text };
}

/** RFC 8216 rules between the versions a player reloads: what a segment is called never changes; TD never changes down. */
function checkVersions(versions: Served[]) {
  const sn = new Map<number, number>();
  const dsn = new Map<number, number>();
  let td = 0;
  for (const v of versions) {
    assert.ok(v.td >= td, `target duration went down: ${td} → ${v.td}\n${v.text}`);
    td = v.td;
    assert.ok(v.text.startsWith('#EXTM3U\n'), v.text);
    assert.match(v.text, /#EXT-X-INDEPENDENT-SEGMENTS/);
    assert.doesNotMatch(v.text, /#EXT-X-ENDLIST/, 'a running channel never ends its playlist');
    for (const e of v.entries) {
      assert.ok(Math.round(e.dur) <= v.td, `seg${e.n} (${e.dur} s) is longer than the target duration ${v.td}`);
      assert.equal(sn.get(e.n) ?? e.sn, e.sn, `seg${e.n} changed its media sequence number\n${v.text}`);
      assert.equal(dsn.get(e.n) ?? e.dsn, e.dsn, `seg${e.n} changed its discontinuity sequence number\n${v.text}`);
      sn.set(e.n, e.sn);
      dsn.set(e.n, e.dsn);
    }
  }
}

test('live playlist: the target duration is pinned for the job and never goes down (ffmpeg says 1 → 4 → 1, and 4 → 7 → 4)', (t) => {
  const j = job(t);
  const q = '?token=T';
  const served: Served[] = [];
  ffWrite(j.dir, run(0, 2, 1));
  served.push(parse(j.rewrittenPlaylist(q)));
  ffWrite(j.dir, [...run(0, 2, 1), [3, 4]]);
  served.push(parse(j.rewrittenPlaylist(q)));
  // A reconnect: ffmpeg starts a fresh playlist of its own, with 1-second segments again.
  j.start(4);
  ffWrite(j.dir, run(4, 5, 1), 4);
  served.push(parse(j.rewrittenPlaylist(q)));
  assert.deepEqual(served.map((v) => v.td), [2, 4, 4]);
  checkVersions(served);
  assert.match(served[0].text, /^seg0\.ts\?token=T$/m, 'segment addresses carry the token');
  assert.equal(served[0].version, 3, "ffmpeg's playlist version");

  // A copied channel whose source puts its keyframes 4, then 7, then 4 seconds apart.
  const k = job(t);
  const copy: Served[] = [];
  ffWrite(k.dir, run(0, 3, 4));
  copy.push(parse(k.rewrittenPlaylist(q)));
  ffWrite(k.dir, [...run(1, 3, 4), [4, 7]]);
  copy.push(parse(k.rewrittenPlaylist(q)));
  ffWrite(k.dir, [...run(5, 12, 4)]);
  copy.push(parse(k.rewrittenPlaylist(q)));
  assert.deepEqual(copy.map((v) => v.td), [4, 7, 7]);
  checkVersions(copy);
});

test('live playlist: a reconnect keeps the earlier segments listed, marks the discontinuity, and counts it once it scrolls off', (t) => {
  const j = job(t);
  const q = '?t';
  const versions: Served[] = [];
  const serve = () => {
    const v = parse(j.rewrittenPlaylist(q));
    versions.push(v);
    return v;
  };
  for (let n = 0; n <= 7; n++) {
    ffWrite(j.dir, run(0, n));
    serve();
  }
  // The provider dropped: ffmpeg restarts at segment 8 with a playlist of one segment.
  j.start(8);
  ffWrite(j.dir, run(8, 8), 8);
  const after = serve();
  assert.deepEqual(after.entries.map((e) => e.n), [0, 1, 2, 3, 4, 5, 6, 7, 8], 'the window does not collapse to the new run');
  assert.deepEqual(after.entries.filter((e) => e.disc).map((e) => e.n), [8]);
  assert.equal(after.seq, 0);
  assert.equal(after.dseq, 0);
  // The new run goes on (ffmpeg lists its last 16); the old run scrolls off the 16-segment window.
  for (let n = 9; n <= 30; n++) {
    ffWrite(j.dir, run(Math.max(8, n - 15), n), 8);
    const v = serve();
    assert.ok(v.entries.length >= 9 && v.entries.length <= 16, `window of ${v.entries.length}`);
    assert.equal(v.entries.at(-1)!.n, n);
  }
  const last = versions.at(-1)!;
  assert.equal(last.seq, 15);
  assert.equal(last.dseq, 1, 'the discontinuity scrolled off: EXT-X-DISCONTINUITY-SEQUENCE counts it');
  assert.doesNotMatch(last.text, /#EXT-X-DISCONTINUITY\n/);
  checkVersions(versions);
});

test('live playlist: a segment written but never listed (a run killed mid-write) leaves no hole in the numbering', (t) => {
  const j = job(t);
  const versions: Served[] = [];
  ffWrite(j.dir, run(0, 5));
  versions.push(parse(j.rewrittenPlaylist('?t')));
  fs.writeFileSync(path.join(j.dir, 'seg6.ts'), 'partial');
  j.start(7);
  for (let n = 7; n <= 25; n++) {
    ffWrite(j.dir, run(7, n), 7);
    versions.push(parse(j.rewrittenPlaylist('?t')));
  }
  assert.ok(versions.every((v) => !v.entries.some((e) => e.n === 6)));
  checkVersions(versions);
});

test('live playlist: only segments whose files are still there are listed', (t) => {
  const j = job(t);
  ffWrite(j.dir, run(0, 9));
  assert.equal(parse(j.rewrittenPlaylist('?t')).entries.length, 10);
  fs.rmSync(path.join(j.dir, 'seg0.ts'));
  fs.rmSync(path.join(j.dir, 'seg1.ts'));
  const v = parse(j.rewrittenPlaylist('?t'));
  assert.deepEqual(v.entries.map((e) => e.n), [2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(v.seq, 2);
});

test('live playlist: after one long segment pins a large target duration, the oldest listed segment is not the next one ffmpeg deletes', (t) => {
  // A copied channel's video stopped for 30 s while its audio went on: one 30-s segment, TD 30 for the rest of the job.
  // Three target durations (90 s of 2-s segments) is more than ffmpeg keeps on disk (16 listed + 17 more): players start
  // at the oldest listed segment when the playlist is under 3 × TD, and that one must still be there when they ask.
  const j = job(t);
  const durs: number[] = [];
  const versions: Served[] = [];
  let closest = Infinity;
  for (let n = 0; n < 200; n++) {
    durs.push(n === 20 ? 30 : 2);
    const first = Math.max(0, n - 15);
    ffWrite(j.dir, durs.slice(first).map((d, i): [number, number] => [first + i, d]));
    // ffmpeg's delete_segments with -hls_delete_threshold 17: seg k goes once seg k + 33 is written.
    if (n >= 33) fs.rmSync(path.join(j.dir, `seg${n - 33}.ts`));
    const v = parse(j.rewrittenPlaylist('?t'));
    versions.push(v);
    if (n < 60) continue;
    assert.equal(v.td, 30, 'the target duration stays pinned');
    assert.ok(v.entries.length >= 16, `window of ${v.entries.length}`);
    closest = Math.min(closest, v.entries[0].n + 33 - n);
  }
  assert.ok(closest >= 8, `the oldest listed segment was ${closest} segment(s) from being deleted`);
  checkVersions(versions);
});

/* --------------------------- the first playlist --------------------------- */

test('live start: the first playlist waits for two segments of media (4 s), not the first segment', async (t) => {
  const j = job(t);
  assert.equal(j.segmentSeconds, 2, 'live segments are 2 s');
  let done = false;
  const ready = j.waitForPlaylist(5000, 2 * j.segmentSeconds).then(() => (done = true));
  ffWrite(j.dir, run(0, 0));
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(done, false, 'one 2-s segment is not enough to start a player with any margin');
  ffWrite(j.dir, run(0, 1));
  const t0 = Date.now();
  await ready;
  assert.ok(Date.now() - t0 < 1000);
});

test('live start: a copied channel whose first segment alone is 4 s long still waits for a second segment', async (t) => {
  // Keyframes 4 s apart (common on IPTV): the first segment meets the 4 s, but a player that starts on the only segment
  // listed has nothing in hand when the next one is a moment late.
  const j = job(t);
  let done = false;
  const ready = j.waitForPlaylist(5000, 2 * j.segmentSeconds).then(() => (done = true));
  ffWrite(j.dir, [[0, 4]]);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(done, false, 'one segment listed is not two in hand');
  ffWrite(j.dir, [[0, 4], [1, 4]]);
  const t0 = Date.now();
  await ready;
  assert.ok(Date.now() - t0 < 1000);
  assert.deepEqual(parse(j.rewrittenPlaylist('?t')).entries.map((e) => e.n), [0, 1]);
});

test('live start: a channel too slow to make a second segment in time starts on the one it has instead of failing', async (t) => {
  // Keyframes 16 s apart (a radio station's still picture): the second segment would come after the 30-s limit.
  const j = job(t);
  ffWrite(j.dir, [[0, 16]]);
  const t0 = Date.now();
  await j.waitForPlaylist(600, 2 * j.segmentSeconds);
  assert.ok(Date.now() - t0 >= 500, 'it waited for a second segment first');
  assert.deepEqual(parse(j.rewrittenPlaylist('?t')).entries.map((e) => e.n), [0]);
  // A channel that made nothing at all still fails.
  await assert.rejects(job(t).waitForPlaylist(300, 2 * j.segmentSeconds), /Timed out/);
});

test('live start: a channel that ended early hands out what it made instead of waiting for more', async (t) => {
  // A catch-up programme (no reconnecting) whose stream ends after one short segment.
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-live-end-'));
  const fake = path.join(work, 'ffmpeg');
  fs.writeFileSync(fake, `#!/bin/sh
job=""; for a; do [ "$a" = "-hls_segment_filename" ] && job=1; out="$a"; done
[ -z "$job" ] && exit 0
dir=$(dirname "$out"); echo seg > "$dir/seg0.ts"
printf '#EXTM3U\\n#EXT-X-TARGETDURATION:2\\n#EXTINF:1.500000,\\nseg0.ts\\n' > "$out"
exit 0
`);
  fs.chmodSync(fake, 0o755);
  const real = config.ffmpeg;
  config.ffmpeg = fake;
  const j = new TranscodeJob(`live-end-${Math.random().toString(36).slice(2)}`, liveOpts({ videoCopy: true, maxHeight: null, liveResume: false }) as any);
  t.after(() => {
    j.stop();
    config.ffmpeg = real;
    fs.rmSync(work, { recursive: true, force: true });
  });
  j.start(0);
  await j.waitForPlaylist(3000, 4);
  assert.ok(j.ended);
  assert.deepEqual(parse(j.rewrittenPlaylist('?t')).entries.map((e) => e.n), [0]);
});

/* ------------------------ leftovers of earlier runs ------------------------ */

/**
 * A stand-in for ffmpeg's hls muxer: writes `count` 2-s segments from -start_number, lists the last -hls_list_size,
 * deletes its own segments once they are -hls_delete_threshold (default 1) past the list, then exits as if the provider
 * ended the stream.
 */
function hlsenc(t: { after: (fn: () => void) => void }, count: number) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-live-sweep-'));
  const fake = path.join(work, 'ffmpeg');
  fs.writeFileSync(fake, `#!/bin/sh
start=0; size=5; thr=1; prev=""; job=""
for a; do
  [ "$prev" = "-start_number" ] && start="$a"
  [ "$prev" = "-hls_list_size" ] && size="$a"
  [ "$prev" = "-hls_delete_threshold" ] && thr="$a"
  [ "$a" = "-hls_segment_filename" ] && job=1
  prev="$a"; out="$a"
done
[ -z "$job" ] && exit 0
dir=$(dirname "$out"); n=$start; end=$((start + ${count}))
while [ $n -lt $end ]; do
  echo seg > "$dir/seg$n.ts"
  first=$((n - size + 1)); [ $first -lt $start ] && first=$start
  { echo '#EXTM3U'; echo '#EXT-X-TARGETDURATION:2'; k=$first; while [ $k -le $n ]; do printf '#EXTINF:2.000000,\\nseg%s.ts\\n' $k; k=$((k + 1)); done; } > "$out.tmp" && mv "$out.tmp" "$out"
  old=$((n - size - thr)); [ $old -ge $start ] && rm -f "$dir/seg$old.ts"
  n=$((n + 1)); sleep 0.01
done
exit 0
`);
  fs.chmodSync(fake, 0o755);
  const real = config.ffmpeg;
  const saved = { ...liveTiming };
  config.ffmpeg = fake;
  Object.assign(liveTiming, { watchMs: 30, stallMs: 2000, firstDelayMs: 50, restartMaxDelayMs: 50 });
  t.after(() => {
    config.ffmpeg = real;
    Object.assign(liveTiming, saved);
    fs.rmSync(work, { recursive: true, force: true });
  });
}

test('live reconnects: segment files of earlier runs are deleted once they are a window behind the playlist', async (t) => {
  hlsenc(t, 40);
  const j = new TranscodeJob(`live-sweep-${Math.random().toString(36).slice(2)}`, liveOpts({ videoCopy: true, maxHeight: null }) as any);
  t.after(() => j.stop());
  j.start(0);
  const end = Date.now() + 20000;
  while (j.restarts < 5 && Date.now() < end) {
    j.rewrittenPlaylist('?t'); // a viewer reloading
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.ok(j.restarts >= 5, `restarts: ${j.restarts}`);
  await new Promise((r) => setTimeout(r, 100));
  const v = parse(j.rewrittenPlaylist('?t'));
  const first = v.entries[0].n;
  const files = fs.readdirSync(j.dir).filter((f) => /^seg\d+\.ts$/.test(f)).map((f) => Number(f.slice(3, -3))).sort((a, b) => a - b);
  // Kept: the listed window, and a window's worth below it that a slow player may still ask for.
  assert.deepEqual(files.filter((n) => n < first - 17), [], `first listed ${first}; on disk: ${files.join(' ')}`);
  assert.ok(files.length <= 16 + 17 + 1, `${files.length} files: ${files.join(' ')}`);
});
