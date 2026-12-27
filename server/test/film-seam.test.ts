// The place where a film's run ends at a part that an earlier run made, with the real converter (MEDIAMAX_FFMPEG names
// another build): no part too long or too short, and nothing wrong for a player that goes over it.
import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AudioPlan } from '../src/services/audio.ts';
import type { TranscodeOptions } from '../src/services/transcoder.ts';

const { config } = await import('../src/config.ts');
const { TranscodeJob, converterSpawn, ffmpegAvailable } = await import('../src/services/transcoder.ts');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-film-seam-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const FPS = 24000 / 1001;
const PARTS = 60;
/** Seconds in one frame of sound at 48 kHz. */
const AAC_FRAME = 1024 / 48000;
const EAC3_FRAME = 1536 / 48000;
const DTS_FRAME = 512 / 48000;
const TS_PACKET = 188;

const run = (file: string, args: string[]) => {
  const r = spawnSync(file, args, { encoding: 'utf8', maxBuffer: 1 << 28 });
  assert.equal(r.status, 0, r.stderr);
  return r;
};
/** When each picture and each sound frame of a part is shown. */
function times(file: string): { video: number[]; audio: number[] } {
  const out = { video: [] as number[], audio: [] as number[] };
  for (const l of run(config.ffprobe, ['-v', 'error', '-show_entries', 'packet=codec_type,pts_time', '-of', 'csv=p=0', file]).stdout.split(/\r?\n/).filter(Boolean)) {
    const [stream, at] = l.split(',');
    out[stream as 'video' | 'audio'].push(Number(at));
  }
  return out;
}
/** What the converter says when it decodes the picture and sound of a file, without a word about their times. */
const decode = (file: string) => spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-i', file, '-map', '0:v', '-f', 'rawvideo', os.devNull, '-map', '0:a', '-af', 'asetpts=N/SR/TB', '-f', 's16le', os.devNull], { encoding: 'utf8' }).stderr;

/** How far the time goes back where one part follows another. */
const back = (a: ReturnType<typeof times>, b: typeof a, soundFrame = AAC_FRAME) => ({
  video: Math.max(...a.video) + 1 / FPS - Math.min(...b.video),
  audio: Math.max(...a.audio) + soundFrame - Math.min(...b.audio),
});

/** A minute of film, with its sound as AAC (stream 1), as E-AC-3 (stream 2) and as DTS (stream 3). */
const source = path.join(tmp, 'film.mkv');
const noFfmpeg = !ffmpegAvailable() && 'ffmpeg not installed';
before(() => {
  if (!noFfmpeg) run(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24000/1001', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000',
    '-t', String(PARTS), '-map', '0', '-map', '1', '-map', '1', '-map', '1', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '100', '-pix_fmt', 'yuv420p', '-c:a:0', 'aac', '-c:a:1', 'eac3', '-c:a:2', 'dca', '-strict', '-2', source]);
});

const FILM: TranscodeOptions = {
  input: source, startSec: 0, durationSec: PARTS, mode: 'transcode', audioIndex: 1, audioCopy: false, videoCopy: false, bitrate: 1500, maxHeight: null,
  sourceHeight: 360, sourceCodec: 'h264', hdr: false, hasVideo: true, frameRate: FPS, segmentSeconds: 1,
};
/** A film job in parts of 1 s. */
function film(t: TestContext, id: string, o: Partial<TranscodeOptions> = {}) {
  const job = new TranscodeJob(`seam-${process.pid}-${id}`, { ...FILM, ...o });
  t.after(() => job.stop());
  const has = (from: number, to: number) => {
    for (let n = from; n <= to; n++) if (!fs.existsSync(job.segmentPath(n))) return false;
    return true;
  };
  const made = async (from: number, to: number) => {
    const t0 = Date.now();
    while (!has(from, to)) {
      assert.ok(Date.now() - t0 < 30_000, `parts ${from} to ${to}`);
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  return { job, has, made };
}

/** The runs of the converter from here on: where each begins, how long it is, and its end. */
function watchRuns(t: TestContext) {
  const starts: { from: number; seconds: number | null }[] = [];
  const ends: Promise<unknown>[] = [];
  const real = converterSpawn.run;
  converterSpawn.run = (file, args, o) => {
    starts.push({ from: Number(args[args.indexOf('-start_number') + 1]), seconds: args.includes('-t') ? Number(args[args.indexOf('-t') + 1]) : null });
    const p = real(file, args, o);
    ends.push(once(p, 'exit'));
    return p;
  };
  t.after(() => (converterSpawn.run = real));
  return { starts, ends };
}

test('runs that meet at a finished part', { skip: noFfmpeg }, async (t) => {
  const { starts } = watchRuns(t);
  // The end of the film first; then its beginning, broken off by a skip; then what is missing in between.
  const { job, has, made } = film(t, 'a');
  job.start(40);
  await made(40, PARTS - 1);
  const later = () => Array.from({ length: PARTS - 40 }, (_, i) => fs.readFileSync(job.segmentPath(40 + i)));
  const bytes = later();
  await job.waitForSegment(0);
  await job.waitForSegment(30);
  await made(30, 39);
  let k = 1;
  while (has(k, k)) k++;
  assert.ok(k < 30, 'the skip broke the run from the beginning off');
  await job.waitForSegment(k);
  await made(k, 29);
  await new Promise((r) => setTimeout(r, 700));
  assert.deepEqual(starts, [{ from: 40, seconds: null }, { from: 0, seconds: 40 }, { from: 30, seconds: 10 }, { from: k, seconds: 30 - k }]);
  assert.ok(later().every((b, i) => b.equals(bytes[i])), 'the finished parts were left alone');
  assert.equal(fs.readdirSync(job.dir).filter((f) => /^seg\d+\.ts$/.test(f)).length, PARTS, 'no part past the end');

  const parts = Array.from({ length: PARTS }, (_, n) => times(job.segmentPath(n)));
  for (const [n, p] of parts.entries()) assert.ok(Math.abs(p.video.length / FPS - 1) <= 1 / FPS + 0.001, `part ${n} is ${(p.video.length / FPS).toFixed(3)} s long`);

  // As a player gets them, one after the other.
  const joined = path.join(tmp, 'joined.ts');
  const all = Array.from({ length: PARTS }, (_, n) => fs.readFileSync(job.segmentPath(n)));
  fs.writeFileSync(joined, Buffer.concat(all));
  assert.equal(decode(joined), '');
  // Twenty packets out of the middle of a part's first picture. (Half a part is no good here: cut between two pictures it
  // decodes without a word.)
  const hole = (b: Buffer) => Buffer.concat([b.subarray(0, 20 * TS_PACKET), b.subarray(40 * TS_PACKET)]);
  fs.writeFileSync(joined, Buffer.concat(all.map((b, n) => (n === 30 ? hole(b) : b))));
  assert.notEqual(decode(joined), '', 'a damaged part would have been noticed');

  // The beginning last: a run from the film's first part that ends at a finished one. And the same place as it is after
  // a skip: the run from the beginning was going to go on, and another one began at part 5.
  const other = film(t, 'b');
  other.job.start(5);
  await other.made(5, 6);
  await other.job.waitForSegment(0);
  await other.made(0, 4);
  // (After these it carries on behind the finished ones by itself.)
  assert.deepEqual(starts.slice(4, 6), [{ from: 5, seconds: null }, { from: 0, seconds: 5 }]);
  const [part4, part5] = [4, 5].map((n) => times(other.job.segmentPath(n)));
  other.job.stop();
  const on = film(t, 'c');
  on.job.start(0);
  await on.made(0, 5);
  assert.deepEqual(starts.at(-1), { from: 0, seconds: null });

  const seams = {
    skip: back(times(on.job.segmentPath(4)), part5), 'at 5': back(part4, part5),
    'at 30': back(parts[29], parts[30]), 'at 40': back(parts[39], parts[40]),
  };
  t.diagnostic(`goes back by (seconds) ${JSON.stringify(seams)}`);
  // Every run is on time, also one from the film's beginning, whose encoder holds its first pictures back. What is left is
  // one picture (a part begins at the first picture after its planned time) and two frames of sound (one of run-up, one
  // that is not cut).
  for (const [where, b] of Object.entries(seams)) assert.ok(b.video <= 1 / FPS + 0.001 && b.audio <= 2 * AAC_FRAME + 0.001, `${where}: ${JSON.stringify(b)}`);
  // A run that was going to go on has the last sound of a part in the next one: as much as the pictures that its encoder holds
  // back (two), and a frame. So after a skip that is missing, wherever the run began; one that ends at a finished part has it all.
  const { skip, ...ends } = seams;
  assert.ok(skip.audio >= -2 / FPS - AAC_FRAME, `a hole of ${-skip.audio} s in the sound after a skip`);
  for (const [where, b] of Object.entries(ends)) assert.ok(b.audio >= -AAC_FRAME - 0.001, `${where}: a hole of ${-b.audio} s in the sound`);
});

const plan = (o: Partial<AudioPlan>) => ({ delivery: 'copy', codec: 'copy', channels: null, bitrateKbps: null, filters: [], bsf: null, reason: null, objects: null, applied: [], source: '', output: '', codecString: null, sourceCodec: 'eac3', copyOk: true, ...o }) as unknown as AudioPlan;
const SOUNDS: { name: string; ext: 'ts' | 'm4s'; frame: number; o: Partial<TranscodeOptions> }[] = [
  { name: 'copied AAC', ext: 'ts', frame: AAC_FRAME, o: { audioCopy: true } },
  { name: 'E-AC-3', ext: 'm4s', frame: EAC3_FRAME, o: { audioPlan: plan({ delivery: 'transcode', codec: 'eac3', channels: 2, bitrateKbps: 192 }) } },
  { name: 'copied E-AC-3', ext: 'm4s', frame: EAC3_FRAME, o: { audioIndex: 2, audioCopy: true, audioPlan: plan({}) } },
  // Copied through a filter of its own.
  { name: 'a copied DTS core', ext: 'm4s', frame: DTS_FRAME, o: { audioIndex: 3, audioPlan: plan({ delivery: 'dts-core', sourceCodec: 'dts', bsf: 'dca_core' }) } },
  { name: 'filtered E-AC-3', ext: 'm4s', frame: EAC3_FRAME, o: { audioIndex: 2, audioPlan: plan({ bsf: 'null' }) } },
];
for (const { name, ext, frame, o } of SOUNDS) {
  test(`picture and sound are on time at a finished part, with ${name} in ${ext} parts`, { skip: noFfmpeg }, async (t) => {
    const { job, made } = film(t, name.replace(/\W/g, ''), o);
    assert.equal(job.segmentExt, ext);
    // Two runs that end at a finished part: one that began after a skip, and one from the film's beginning.
    job.start(8);
    await made(8, 9);
    await job.waitForSegment(5);
    await made(5, 7);
    await job.waitForSegment(0);
    await made(0, 4);
    const init = ext === 'm4s' ? fs.readFileSync(await job.initSegment()) : Buffer.alloc(0);
    const part = (n: number) => {
      const file = path.join(tmp, `part.${ext === 'm4s' ? 'mp4' : ext}`);
      fs.writeFileSync(file, Buffer.concat([init, fs.readFileSync(job.segmentPath(n))]));
      return times(file);
    };
    const parts = Array.from({ length: 9 }, (_, n) => part(n));
    for (const [n, p] of parts.entries()) assert.ok(Math.abs(p.video.length / FPS - 1) <= 1 / FPS + 0.001, `part ${n} is ${(p.video.length / FPS).toFixed(3)} s long`);
    for (const n of [5, 8]) {
      const b = back(parts[n - 1], parts[n], frame);
      t.diagnostic(`at ${n}: goes back by (seconds) ${JSON.stringify(b)}`);
      assert.ok(b.video <= 1 / FPS + 0.001 && b.audio <= 2 * frame + 0.001, `at ${n}: goes back by ${JSON.stringify(b)}`);
      assert.ok(b.audio >= -frame - 0.001, `at ${n}: a hole of ${-b.audio} s in the sound`);
    }
    // An fMP4 part says when it begins in a number without a sign (tfdt): before 0 is the end of time for a player.
    if (ext === 'm4s') {
      const first = fs.readFileSync(job.segmentPath(0));
      const at: bigint[] = [];
      for (let i = first.indexOf('tfdt'); i >= 0; i = first.indexOf('tfdt', i + 4)) at.push(first[i + 4] ? first.readBigInt64BE(i + 8) : BigInt(first.readInt32BE(i + 8)));
      assert.ok(at.length === 2 && at.every((x) => x >= 0n), `begins at ${at}`);
    }
  });
}

for (const ext of ['ts', 'm4s'] as const) {
  test(`a run from the film's beginning that was going to go on, and the next one: no picture twice and none missing, in ${ext} parts`, { skip: noFfmpeg }, async (t) => {
    // At 24 pictures a second every part begins at a picture, so the two have to meet exactly.
    const input = path.join(tmp, `even-${ext}.mkv`);
    run(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000', '-t', String(PARTS), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', input]);
    const { starts } = watchRuns(t);
    // (With this setting the encoder holds two pictures back.)
    const { job, has, made } = film(t, `even${ext}`, { input, frameRate: 24, preset: 'medium', ...(ext === 'm4s' ? SOUNDS.find((s) => s.name === 'E-AC-3')!.o : {}) });
    assert.equal(job.segmentExt, ext);
    job.start(0);
    await made(0, 2);
    await job.waitForSegment(40);
    let k = 3;
    while (has(k, k)) k++;
    assert.ok(k < 40, 'the skip broke the run from the beginning off');
    await job.waitForSegment(k);
    await made(k, k + 1);
    assert.deepEqual(starts.map((s) => [s.from, s.seconds]), [[0, null], [40, null], [k, 40 - k]]);

    const init = ext === 'm4s' ? fs.readFileSync(await job.initSegment()) : Buffer.alloc(0);
    const pictures = (from: number, to: number) => {
      const file = path.join(tmp, `even.${ext === 'm4s' ? 'mp4' : ext}`);
      fs.writeFileSync(file, Buffer.concat([init, ...Array.from({ length: to - from + 1 }, (_, i) => fs.readFileSync(job.segmentPath(from + i)))]));
      const lines = run(config.ffprobe, ['-v', 'error', '-select_streams', 'v', '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', file]).stdout.split(/\r?\n/).filter(Boolean);
      return { at: lines.map((l) => Number(l.split(',')[0])).sort((a, b) => a - b), leftOut: lines.filter((l) => l.split(',')[1].includes('D')).length };
    };
    const [first, second, both] = [pictures(0, k - 1), pictures(k, k + 1), pictures(0, k + 1)];
    t.diagnostic(`the first run ends at ${first.at.at(-1)}, the second begins at ${second.at[0]}, in one piece ${both.at.length} pictures, ${both.leftOut} left out`);
    assert.ok(Math.abs(first.at.at(-1)! + 1 / 24 - second.at[0]) < 0.001, `${first.at.at(-1)} and then ${second.at[0]}`);
    assert.deepEqual([both.at.length, both.leftOut], [(k + 2) * 24, 0]);
    // (MPEG-TS begins at 1.4 s.)
    const begin = ext === 'm4s' ? 0 : 1.4;
    assert.ok(both.at.every((x, i) => Math.abs(x - begin - i / 24) < 0.001), 'every picture has its own time');
  });
}

// Windows doesn't start a script like a program, so this can't be in a file whose tests all have to run there (the list in ci.yml).
test('an ffmpeg from before 5.0 doesn\'t get the option for parts, which it would stop at', { skip: process.platform === 'win32' && 'the stand-ins are shell scripts' }, async (t) => {
  const real = config.ffmpeg;
  t.after(() => (config.ffmpeg = real));
  /** The commands of films in MPEG-TS from their beginning with an ffmpeg that has these options for its parts, and what it was asked. */
  const commands = async (name: string, options: string[]) => {
    config.ffmpeg = path.join(tmp, name);
    fs.writeFileSync(config.ffmpeg, `#!/bin/sh\necho "$*" >> "$0.log"\ncat <<'END'\n${options.join('\n')}\nEND\n`, { mode: 0o755 });
    // (What an ffmpeg can do is asked once: a fresh copy of the module for each.)
    const fresh: typeof import('../src/services/transcoder.ts') = await import(`../src/services/transcoder.ts?${name}`);
    const args = [null, 20, null].map((stopBefore) => fresh.buildArgs(FILM, '/t', 0, { hw: 'none', run: 1, stopBefore }));
    assert.deepEqual(args.map((a) => a.segmentType), ['mpegts', 'mpegts', 'mpegts']);
    return { args: args.map((a) => a.args), asked: fs.readFileSync(`${config.ffmpeg}.log`, 'utf8').split('\n').filter((l) => l.includes('muxer=hls')) };
  };
  const old = [
    '  -hls_segment_filename <string>     E.......... filename template for segment files',
    '  -hls_segment_size  <int>        E.......... maximum size per segment file, (in bytes) (from 0 to INT_MAX) (default 0)',
  ];
  const before = await commands('ffmpeg-4.4', old);
  const now = await commands('ffmpeg-5.0', [old[0], '  -hls_segment_options <dictionary> E.......... set segments files format options of hls', old[1]]);
  const ON_TIME = ['-avoid_negative_ts', 'disabled', '-hls_segment_options', 'avoid_negative_ts=disabled'];
  for (const [i, args] of now.args.entries()) {
    const at = args.indexOf(ON_TIME[0]);
    assert.deepEqual(args.slice(at, at + 4), ON_TIME);
    assert.deepEqual(before.args[i], args.toSpliced(at, 4), 'the same without these');
  }
  assert.deepEqual([before.asked, now.asked], [['-hide_banner -h muxer=hls'], ['-hide_banner -h muxer=hls']], 'asked once');
});

/**
 * The longest silence somebody hears in these parts, one after the other: holes in their times and quiet sound alike.
 * Not in the first second, because an encoder begins with a silent frame.
 */
function silence(parts: Buffer[]): number {
  const joined = path.join(tmp, 'song.ts');
  fs.writeFileSync(joined, Buffer.concat(parts));
  const said = run(config.ffmpeg, ['-hide_banner', '-i', joined, '-af', 'aresample=async=1:min_hard_comp=0.001,silencedetect=noise=-50dB:duration=0.002', '-f', 'null', '-']).stderr;
  return Math.max(0, ...[...said.matchAll(/silence_end: ([\d.]+) \| silence_duration: ([\d.]+)/g)].filter((m) => Number(m[1]) > 1).map((m) => Number(m[2])));
}

// Music and audiobooks: their parts are cut at the frames of the sound, wherever those fall.
for (const rate of [8000, 16000, 22050, 44100, 48000]) {
  test(`sound alone at ${rate} Hz: no hole where a run ends at a finished part, and that part keeps its bytes`, { skip: noFfmpeg }, async (t) => {
    const frame = 1024 / rate;
    const song = path.join(tmp, `song-${rate}.flac`);
    run(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=330:sample_rate=${rate}`, '-t', '20', song]);
    const { starts, ends } = watchRuns(t);
    const { job, made } = film(t, `song${rate}`, { input: song, durationSec: 20, audioIndex: null, hasVideo: false, sourceHeight: null, sourceCodec: null, frameRate: null });
    const finished = new Map<number, Buffer>();
    const keep = (n: number) => finished.set(n, fs.readFileSync(job.segmentPath(n)));
    job.start(9);
    await made(9, 11);
    keep(9);
    // Up to a part that another run began with (9), up to one from the middle of a run (6), and from the very beginning (3).
    await job.waitForSegment(5);
    await ends[1];
    keep(6);
    (job as unknown as { film: { parts: { drop(n: number): void } } }).film.parts.drop(5);
    await job.waitForSegment(3);
    const second = starts.findLastIndex((s) => s.from === 3);
    await ends[second];
    keep(3);
    await job.waitForSegment(0);
    const third = starts.findLastIndex((s) => s.from === 0);
    await ends[third];
    assert.ok(starts[1].from === 5 && [1, second, third].every((i) => starts[i].seconds !== null), JSON.stringify(starts));
    for (const [n, bytes] of finished) assert.ok(bytes.equals(fs.readFileSync(job.segmentPath(n))), `part ${n} was left alone`);

    const files = Array.from({ length: 12 }, (_, n) => job.segmentPath(n));
    const parts = files.map(times);
    const holes = [3, 6, 9].map((n) => Math.min(...parts[n].audio) - Math.max(...parts[n - 1].audio) - frame);
    const bytes = files.map((f) => fs.readFileSync(f));
    const quiet = silence(bytes);
    t.diagnostic(`holes at 3, 6 and 9 (seconds) ${holes.map((h) => h.toFixed(4))}, silence ${quiet}, one frame ${frame.toFixed(4)}`);
    assert.ok(holes.every((h) => h <= frame && h >= -2 * frame - 0.001), `holes of ${holes} s`);
    assert.ok(quiet <= frame, `${quiet} s of silence`);
    assert.ok(silence(bytes.filter((_, n) => n !== 5)) > 0.9, 'a hole would have been noticed');
  });
}
