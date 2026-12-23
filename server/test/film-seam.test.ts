// The place where a film's run ends at a part that an earlier run made, with the real converter (MEDIAMAX_FFMPEG names
// another build): no part too long or too short, and nothing wrong for a player that goes over it.
import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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

/** A minute of film, with its sound as AAC (stream 1) and as E-AC-3 (stream 2). */
const source = path.join(tmp, 'film.mkv');
const noFfmpeg = !ffmpegAvailable() && 'ffmpeg not installed';
before(() => {
  if (!noFfmpeg) run(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24000/1001', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000',
    '-t', String(PARTS), '-map', '0', '-map', '1', '-map', '1', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '100', '-pix_fmt', 'yuv420p', '-c:a:0', 'aac', '-c:a:1', 'eac3', source]);
});

/** A film job in parts of 1 s. */
function film(t: TestContext, id: string, o: Partial<TranscodeOptions> = {}) {
  const job = new TranscodeJob(`seam-${process.pid}-${id}`, {
    input: source, startSec: 0, durationSec: PARTS, mode: 'transcode', audioIndex: 1, audioCopy: false, videoCopy: false, bitrate: 1500, maxHeight: null,
    sourceHeight: 360, sourceCodec: 'h264', hdr: false, hasVideo: true, frameRate: FPS, segmentSeconds: 1, ...o,
  });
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

test('runs that meet at a finished part', { skip: noFfmpeg }, async (t) => {
  const starts: { from: number; seconds: number | null }[] = [];
  const real = converterSpawn.run;
  converterSpawn.run = (file, args, o) => {
    starts.push({ from: Number(args[args.indexOf('-start_number') + 1]), seconds: args.includes('-t') ? Number(args[args.indexOf('-t') + 1]) : null });
    return real(file, args, o);
  };
  t.after(() => (converterSpawn.run = real));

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
  // a skip without that: the run from the beginning was going to go on, and another one began at part 5.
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
  // A run from the film's beginning is a little late (its first pictures are held back), so today the time goes back by
  // that much where another one follows after a skip. A run that ends at a finished part is on time. What is left is one
  // picture (a part begins at the first picture after its planned time) and, as after a skip, two frames of sound (one
  // of run-up, one that is not cut).
  const { skip, ...ends } = seams;
  assert.ok(skip.video > 0.05, `the run from the beginning is late: ${skip.video}`);
  assert.ok(skip.audio > AAC_FRAME && skip.audio <= 2 * AAC_FRAME, `the sound after a skip: ${skip.audio}`);
  for (const [where, b] of Object.entries(ends)) {
    assert.ok(b.video <= 1 / FPS + 0.001 && b.audio <= 2 * AAC_FRAME + 0.001, `${where}: ${JSON.stringify(b)}, after a skip ${JSON.stringify(skip)}`);
  }
});

const eac3 = (o: Partial<AudioPlan>) => ({ delivery: 'copy', codec: 'copy', channels: null, bitrateKbps: null, filters: [], bsf: null, reason: null, objects: null, applied: [], source: '', output: '', codecString: null, sourceCodec: 'eac3', copyOk: true, ...o }) as unknown as AudioPlan;
const SOUNDS: { name: string; ext: 'ts' | 'm4s'; frame: number; o: Partial<TranscodeOptions> }[] = [
  { name: 'copied AAC', ext: 'ts', frame: AAC_FRAME, o: { audioCopy: true } },
  { name: 'E-AC-3', ext: 'm4s', frame: EAC3_FRAME, o: { audioPlan: eac3({ delivery: 'transcode', codec: 'eac3', channels: 2, bitrateKbps: 192 }) } },
  { name: 'copied E-AC-3', ext: 'm4s', frame: EAC3_FRAME, o: { audioIndex: 2, audioCopy: true, audioPlan: eac3({}) } },
  // As the DTS core is copied: with a filter of its own.
  { name: 'filtered E-AC-3', ext: 'm4s', frame: EAC3_FRAME, o: { audioIndex: 2, audioPlan: eac3({ bsf: 'null' }) } },
];
for (const { name, ext, frame, o } of SOUNDS) {
  test(`a run from the beginning is on time at a finished part, with ${name} in ${ext} parts`, { skip: noFfmpeg }, async (t) => {
    const { job, made } = film(t, name.replace(/\W/g, ''), o);
    assert.equal(job.segmentExt, ext);
    job.start(5);
    await made(5, 6);
    await job.waitForSegment(0);
    await made(0, 4);
    const init = ext === 'm4s' ? fs.readFileSync(await job.initSegment()) : Buffer.alloc(0);
    const part = (n: number) => {
      const file = path.join(tmp, `part.${ext === 'm4s' ? 'mp4' : ext}`);
      fs.writeFileSync(file, Buffer.concat([init, fs.readFileSync(job.segmentPath(n))]));
      return times(file);
    };
    const parts = [0, 1, 2, 3, 4, 5].map(part);
    for (const [n, p] of parts.entries()) assert.ok(Math.abs(p.video.length / FPS - 1) <= 1 / FPS + 0.001, `part ${n} is ${(p.video.length / FPS).toFixed(3)} s long`);
    const b = back(parts[4], parts[5], frame);
    // How long the sound goes on when the next part's picture has begun.
    const over = Math.max(...parts[4].audio) + frame - Math.min(...parts[5].video);
    t.diagnostic(`goes back by (seconds) ${JSON.stringify(b)}, sound over by ${over}`);
    assert.ok(b.video <= 1 / FPS + 0.001 && over <= frame + 0.001, `${JSON.stringify(b)}, sound over by ${over}`);
    // An fMP4 part says when it begins in a number without a sign (tfdt): before 0 is the end of time for a player.
    if (ext === 'm4s') {
      const first = fs.readFileSync(job.segmentPath(0));
      const at: bigint[] = [];
      for (let i = first.indexOf('tfdt'); i >= 0; i = first.indexOf('tfdt', i + 4)) at.push(first[i + 4] ? first.readBigInt64BE(i + 8) : BigInt(first.readInt32BE(i + 8)));
      assert.ok(at.length === 2 && at.every((x) => x >= 0n), `begins at ${at}`);
    }
  });
}
