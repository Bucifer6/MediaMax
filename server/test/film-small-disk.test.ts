// The real converter (MEDIAMAX_FFMPEG names another build) on a real disk that fills up: a small one in memory, which only
// Linux has, and only for root. The same with the fake converter, for every machine: film-disk-full.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { config } = await import('../src/config.ts');
const { TranscodeJob, converterSpawn, ffmpegAvailable, filmEnd } = await import('../src/services/transcoder.ts');
const { sleep, until } = await import('./film-fake.ts');
const { FILM, FMP4, cleanup, play, refused } = await import('./film-jobs.ts');

const BLOCK = 4096;
/** The finished parts of a job and their sizes. */
const partsOf = (job: { dir: string }) => new Map(fs.readdirSync(job.dir).filter((name) => /^seg\d+\.(ts|m4s)$/.test(name)).map((name) => [Number(name.match(/\d+/)![0]), fs.statSync(path.join(job.dir, name)).size]));

/** A disk of its own for a job, which can grow; null where that isn't possible. (The folder is there before the job is.) */
function smallDisk(id: string, kb: number) {
  const dir = path.join(config.transcodeDir, id);
  fs.mkdirSync(dir, { recursive: true });
  const mount = (o: string) => spawnSync('mount', ['-t', 'tmpfs', '-o', o, 'tmpfs', dir]).status === 0;
  if (process.platform !== 'linux' || !mount(`size=${kb}k`)) return null;
  cleanup.push(() => void spawnSync('umount', ['-l', dir]));
  return { grow: (kb: number) => assert.ok(mount(`remount,size=${kb}k`)) };
}
for (const [kind, kb, o] of [['MPEG-TS', 38_000, {}], ['MPEG-TS, a little later', 38_700, {}], ['fMP4', 38_000, FMP4]] as const) {
  test(`the real converter on a real disk that fills up (${kind})`, { skip: !ffmpegAvailable() && 'ffmpeg not installed' }, async (t) => {
    const id = `full-${process.pid}-${kb}-${Object.keys(o).length}`;
    const disk = smallDisk(id, kb);
    if (!disk) return t.skip('no small disk of its own on this machine');
    const input = path.join(os.tmpdir(), `${id}.mkv`);
    cleanup.push(() => fs.rmSync(input, { force: true }));
    // Noise, so that a second of it takes the room it is given.
    const made = spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=gray:size=320x180:rate=10,noise=alls=100:allf=t', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000', '-t', '100',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '30', '-pix_fmt', 'yuv420p', '-c:a', 'eac3', input], { encoding: 'utf8' });
    assert.equal(made.status, 0, made.stderr);
    const starts: number[] = [];
    const run = converterSpawn.run;
    converterSpawn.run = (file, args, so) => {
      starts.push(Number(args[args.indexOf('-start_number') + 1]));
      return run(file, args, so);
    };
    const job = new TranscodeJob(id, { ...FILM, input, durationSec: 100, bitrate: 4000, maxHeight: null, sourceHeight: 180, ...o });
    cleanup.push(() => job.stop());
    job.start(0);
    /** Every part as it was when it had just been finished. */
    const seen = new Map<number, number>();
    await until('the disk to be full', () => {
      for (const [n, size] of partsOf(job)) seen.set(n, size);
      return !!job.info?.notes?.length;
    }, 30_000);
    const kept = partsOf(job);
    // The disk cuts off only the last ones that have anything in them (two at most), where one of its blocks ends. A whole
    // part before those can have such a size by chance: one of MPEG-TS had exactly 517 blocks now and then.
    const inOrder = [...seen].sort(([a], [b]) => a - b);
    const whole = inOrder.slice(0, inOrder.findLastIndex(([, size]) => size % BLOCK) + 1).map(([n]) => n);
    assert.ok(whole.length > 5, `parts ${whole}`);
    assert.deepEqual([...kept.keys()].sort((a, b) => a - b), whole, 'every part that is whole is still there, and no other');
    await sleep(1500);
    await refused(job, whole.length, 503, 'segment_disk_full');
    assert.deepEqual([starts, [...partsOf(job)]], [[0], [...kept]], 'nothing changes on the disk, so nothing is started');
    disk.grow(kb + 60_000);
    await play(job, 0, 24);
    assert.deepEqual([starts, job.failed, filmEnd(input)], [[0, whole.length], null, null]);
  });
}
