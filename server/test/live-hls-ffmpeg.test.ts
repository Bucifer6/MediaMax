// Live TV with the real ffmpeg (skipped without it): a cold channel's playlist keeps one target duration, segments
// come at least every 1.5 target durations (RFC 8216 6.2.1, AVPlayer stalls otherwise), the first playlist holds two
// segments, players are told to start 12 s back; and an SD channel is not scaled up to 1080 lines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const { config } = await import('../src/config.ts');
const { updateSettings } = await import('../src/services/settings.ts');
const { TranscodeJob } = await import('../src/services/transcoder.ts');

const has = (bin: string) => {
  try {
    execFileSync(bin, ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};
const skip = !has(config.ffmpeg) && 'ffmpeg not installed';
updateSettings({ transcoding: { hwAccel: 'none', segmentSeconds: 4, preset: 'veryfast', threads: 0 } as any });

const base = {
  startSec: 0, durationSec: null, mode: 'live' as const, audioIndex: null, audioCopy: false, videoCopy: false, bitrate: 1500,
  maxHeight: 1080, sourceCodec: null, hdr: false, hasVideo: true,
};

test('a cold live encode: one target duration in every playlist version, a new segment at least every 1.5 × TD', { skip, timeout: 60000 }, async (t) => {
  // A real-time source (-re), as a tuner sends it.
  const job = new TranscodeJob(`live-real-${Math.random().toString(36).slice(2)}`, {
    ...base, input: 'testsrc2=size=320x240:rate=25[out0];sine=frequency=440:sample_rate=48000[out1]', inputArgs: ['-re', '-f', 'lavfi'],
    liveResume: true, sourceHeight: 240,
  });
  t.after(() => job.stop());
  const t0 = Date.now();
  job.start(0);
  await job.waitForPlaylist(30000, 2 * job.segmentSeconds);
  const coldStartMs = Date.now() - t0;
  t.diagnostic(`cold start: the first playlist was ready after ${coldStartMs} ms`);
  const versions: { at: number; td: number; durs: number[]; newest: number; start: string | undefined }[] = [];
  const end = Date.now() + 12000;
  while (Date.now() < end) {
    const pl = job.rewrittenPlaylist('?t');
    const durs = [...pl.matchAll(/#EXTINF:([\d.]+)/g)].map((m) => Number(m[1]));
    const segs = [...pl.matchAll(/seg(\d+)\.ts/g)].map((m) => Number(m[1]));
    const td = Number(pl.match(/#EXT-X-TARGETDURATION:(\d+)/)?.[1]);
    const start = pl.match(/#EXT-X-START:TIME-OFFSET=(\S+)/)?.[1];
    if (!versions.length || versions.at(-1)!.newest !== segs.at(-1)) versions.push({ at: Date.now(), td, durs, newest: segs.at(-1)!, start });
    await new Promise((r) => setTimeout(r, 100));
  }
  const first = versions[0];
  assert.ok(first.durs.reduce((a, b) => a + b, 0) >= 3.9, `the first playlist holds ${first.durs.join(' + ')} s`);
  assert.deepEqual([...new Set(versions.map((v) => v.td))], [2], 'the target duration never changes');
  // Players joining later start 12 s back (6 s, 3 × TD, is too little in hand); the first playlist is shorter, so they
  // start at its first segment.
  assert.deepEqual([...new Set(versions.map((v) => v.start))], ['-12.0']);
  for (const v of versions) for (const d of v.durs) assert.ok(Math.round(d) <= v.td, `EXTINF ${d} above TD ${v.td}`);
  const gaps = versions.slice(1).map((v, i) => (v.at - versions[i].at) / 1000);
  t.diagnostic(`new segments ${versions.length - 1} times in 12 s; longest wait ${Math.max(...gaps).toFixed(2)} s`);
  assert.ok(versions.length >= 5, `only ${versions.length} playlist versions in 12 s`);
  assert.ok(gaps.every((g) => g <= 1.5 * 2), `waits between new segments: ${gaps.map((g) => g.toFixed(2)).join(' ')}`);
});

test('a copied channel with keyframes 4 s apart: the first playlist lists two segments, not the one 4-s segment', { skip, timeout: 60000 }, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-live-gop4-'));
  // Windows holds the input open until the ffmpeg child has actually exited.
  let stop: (() => void) | undefined;
  t.after(async () => {
    stop?.();
    await fs.promises.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const src = path.join(tmp, 'gop4.ts');
  execFileSync(config.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', '14', '-c:v', 'mpeg2video', '-q:v', '4', '-g', '100', '-sc_threshold', '0', '-c:a', 'mp2', '-f', 'mpegts', '-y', src]);
  // Copied (an IPTV channel on an iPhone), sent in real time.
  const job = new TranscodeJob(`live-gop4-${Math.random().toString(36).slice(2)}`, {
    ...base, input: src, inputArgs: ['-re'], videoCopy: true, maxHeight: null, liveResume: false, sourceHeight: null,
  });
  stop = () => job.stop();
  const t0 = Date.now();
  job.start(0);
  await job.waitForPlaylist(30000, 2 * job.segmentSeconds);
  const pl = job.rewrittenPlaylist('?t');
  const durs = [...pl.matchAll(/#EXTINF:([\d.]+)/g)].map((m) => Number(m[1]));
  t.diagnostic(`copied 4-s GOP: the first playlist was ready after ${Date.now() - t0} ms with ${durs.join(' + ')} s`);
  assert.ok(Math.round(durs[0]) >= 4, `segments follow the source's keyframes: ${durs.join(' + ')}`);
  assert.ok(durs.length >= 2, `the first playlist lists ${durs.length} segment(s)\n${pl}`);
});

test('a live channel of unknown height is encoded at its own height when it is SD, and brought down to 1080 when larger', { skip, timeout: 60000 }, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-live-height-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const heightOf = async (w: number, h: number) => {
    const src = path.join(tmp, `${h}.ts`);
    execFileSync(config.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `testsrc2=size=${w}x${h}:rate=25`, '-t', '2', '-c:v', 'mpeg2video', '-q:v', '4', '-f', 'mpegts', '-y', src]);
    const job = new TranscodeJob(`live-height-${h}-${Math.random().toString(36).slice(2)}`, { ...base, bitrate: 8000, input: src, liveResume: false, sourceHeight: null });
    t.after(() => job.stop());
    job.start(0);
    const end = Date.now() + 30000;
    while (!job.exited && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
    assert.equal(job.failed, null);
    return Number(execFileSync(config.ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=height', '-of', 'csv=p=0', job.segmentPath(0)]).toString().trim().split('\n')[0]);
  };
  assert.equal(await heightOf(720, 576), 576, 'a 576-line channel is not upscaled to 1080');
  assert.equal(await heightOf(1600, 1200), 1080);
});
