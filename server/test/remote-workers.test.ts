import { test } from 'node:test';
import assert from 'node:assert/strict';

const { rewriteArgsForWorker, validateWorkerArgs, OUTPUT_FILE } = await import('../src/services/workers/protocol.ts');
const { buildArgs } = await import('../src/services/transcoder.ts');
const { updateSettings } = await import('../src/services/settings.ts');

const BASE = 'http://192.168.1.10:8096';
const opts = (o: any = {}) => ({
  input: '/media/films/Film (2020)/film.mkv', startSec: 0, durationSec: 100, mode: 'transcode', audioIndex: 1, audioCopy: true, videoCopy: false,
  bitrate: 8000, maxHeight: null, sourceHeight: 1080, sourceWidth: 1920, sourceCodec: 'h264', hdr: false, hasVideo: true, ...o,
});

test('a job command is rewritten to read and write over HTTP on this server', () => {
  updateSettings({ transcoding: { hwAccel: 'none', segmentSeconds: 4 } as any });
  const { args } = buildArgs(opts() as any, '/data/transcodes/job1', 0, 'none');
  const r = rewriteArgsForWorker(args, { input: opts().input, outDir: '/data/transcodes/job1', base: `${BASE}/`, token: 'TOK' });
  assert.equal(r[r.indexOf('-i') + 1], `${BASE}/api/v1/workers/media/TOK`);
  assert.equal(r[r.indexOf('-hls_segment_filename') + 1], `${BASE}/api/v1/workers/out/TOK/seg%d.ts`);
  assert.deepEqual(r.slice(-3), ['-method', 'PUT', `${BASE}/api/v1/workers/out/TOK/ff.m3u8`]);
  assert.equal(r[r.indexOf('-hls_flags') + 1], 'independent_segments', 'temp_file needs a rename, which HTTP has not');
  assert.equal(validateWorkerArgs(r, BASE), null);
  // The untouched command is refused by the worker.
  assert.match(validateWorkerArgs(args, BASE)!, /input is not on this server|local path/);
});

test('fMP4 jobs upload their init segment next to the playlist', () => {
  updateSettings({ transcoding: { hwAccel: 'none', segmentSeconds: 4 } as any });
  const { args } = buildArgs(opts({ videoCopy: true, sourceCodec: 'hevc', mode: 'remux' }) as any, '/t/j', 0, 'none');
  const r = rewriteArgsForWorker(args, { input: opts().input, outDir: '/t/j', base: BASE, token: 'T' });
  assert.equal(r[r.indexOf('-hls_fmp4_init_filename') + 1], 'init.mp4', 'relative to the playlist URL');
  assert.equal(validateWorkerArgs(r, BASE), null);
});

test('the worker refuses local paths, other servers, other protocols and file-reading filters', () => {
  const ok = ['-y', '-i', `${BASE}/api/v1/workers/media/T`, '-c:v', 'libx264', '-f', 'hls', '-method', 'PUT', `${BASE}/api/v1/workers/out/T/ff.m3u8`];
  assert.equal(validateWorkerArgs(ok, BASE), null);
  assert.equal(validateWorkerArgs(['-init_hw_device', 'vaapi=va:/dev/dri/renderD128', ...ok], BASE), null, 'GPU device nodes are fine');
  assert.match(validateWorkerArgs(['-i', '/etc/passwd', ...ok.slice(3)], BASE)!, /input is not on this server/);
  assert.match(validateWorkerArgs([...ok.slice(0, -1), '/home/me/.ssh/x.m3u8'], BASE)!, /local path|output/);
  assert.match(validateWorkerArgs([...ok.slice(0, -1), 'http://evil.example/x.m3u8'], BASE)!, /not on this server/);
  assert.match(validateWorkerArgs(['-i', `${BASE}/api/v1/workers/media/T`, '-vf', "movie=/etc/x[s];[0][s]overlay", ...ok.slice(3)], BASE)!, /refused/);
  assert.match(validateWorkerArgs(['-i', 'file:secret.mkv', ...ok.slice(3)], BASE)!, /input is not on this server|protocol/);
  assert.match(validateWorkerArgs(['-i', `${BASE}/api/v1/workers/media/T`, '-f', 'hls', 'C:\\Users\\x\\out.m3u8'], BASE)!, /local path|output/);
  assert.equal(validateWorkerArgs(['-f', 'lavfi', '-i', 'testsrc2=size=1280x720', '-f', 'hls', '-method', 'PUT', `${BASE}/api/v1/workers/out/T/ff.m3u8`], BASE), null, 'lavfi test sources');
});

test('uploads are limited to HLS output names', () => {
  for (const ok of ['seg0.ts', 'seg12.m4s', 'init.mp4', 'ff.m3u8']) assert.ok(OUTPUT_FILE.test(ok), ok);
  for (const bad of ['../x', 'seg1.ts/../../a', 'ff.m3u8.tmp', 'init.served.mp4', 'a.ts']) assert.ok(!OUTPUT_FILE.test(bad), bad);
});

/* ------------------------- selection with workers ------------------------- */

const { buildChain } = await import('../src/services/gpuSelect.ts');
const { remoteEligible } = await import('../src/services/transcoder.ts');
const reg = await import('../src/services/workers/registry.ts');

const report = (deviceName: string): any => ({
  ranAt: '', durationMs: 0, platform: 'win32', arch: 'x64', devices: [], recommendation: {},
  ffmpeg: { path: 'ffmpeg', version: '7.1', hwaccels: [], encoders: ['h264_nvenc', 'hevc_nvenc', 'libx264'], filters: ['scale_cuda'] },
  methods: [{
    id: 'nvenc:0', hwAccel: 'nvenc', label: 'NVIDIA NVENC', device: null, gpuIndex: 0, deviceName, deviceKey: 'pnp:PCI\\VEN_10DE&DEV_2786', available: true, works: true, error: null,
    encode: { h264: { works: true }, hevc: { works: true }, av1: { works: false } }, decode: null, tenBit: null, toneMapping: { path: null, tried: [] }, fps: 500, recommended: true, notes: [],
  }],
});
const t = (online: boolean) => ({
  mode: 'advanced', hwAccel: 'none', vaapiDevice: '/dev/dri/renderD128', gpuIndex: 0, maxConcurrent: 4, softwareFallback: true,
  targets: [{ id: 'w', enabled: true, hwAccel: 'nvenc', workerId: 'w1', deviceKey: 'pnp:PCI\\VEN_10DE&DEV_2786' }],
  _online: online,
}) as any;
const deps = (online: boolean) => ({
  report: null, workerReport: () => report('RTX 4070'), workerOnline: () => online, workerName: () => 'Office PC',
  codecWorks: () => true, load: { entry: () => 0, physical: () => 0 },
});
const req = (o: any = {}) => ({ operation: 'playback' as const, codec: 'hevc' as const, hdr: false, sourceHeight: 2160, burnIn: false, remoteOk: true, ...o });

test('worker entries: used when online and the job can run remotely, labelled with the worker', () => {
  const { chain } = buildChain(t(true), req(), deps(true));
  assert.deepEqual(chain.map((e) => [e.entryId, e.workerId, e.codec]), [['w', 'w1', 'hevc'], ['software', null, 'h264']]);
  assert.equal(chain[0].label, 'Office PC · RTX 4070', 'device name from the worker report');
  assert.equal(chain[0].physicalKey, 'worker:w1:pnp:PCI\\VEN_10DE&DEV_2786');
  const off = buildChain(t(false), req(), deps(false));
  assert.deepEqual(off.chain.map((e) => e.entryId), ['software']);
  assert.match(off.skipped.join(), /Office PC: offline/);
  assert.deepEqual(buildChain(t(true), req({ remoteOk: false }), deps(true)).chain.map((e) => e.entryId), ['software'], 'live TV stays here');
});

test('which jobs a worker can run', () => {
  const base = { input: '/m/film.mkv', mode: 'transcode', hasVideo: true, videoCopy: false, burnSubtitle: null } as any;
  assert.equal(remoteEligible(base), true);
  assert.equal(remoteEligible({ ...base, burnSubtitle: { kind: 'embedded-image', streamIndex: 3 } }), true);
  assert.equal(remoteEligible({ ...base, burnSubtitle: { kind: 'external', file: '/m/film.srt' } }), false);
  assert.equal(remoteEligible({ ...base, burnSubtitle: { kind: 'embedded-text', relIndex: 0 } }), false);
  assert.equal(remoteEligible({ ...base, mode: 'live' }), false);
  assert.equal(remoteEligible({ ...base, input: 'http://provider/vod/1.mkv' }), false);
  assert.equal(remoteEligible({ ...base, videoCopy: true }), false, 'remuxes are cheap: stay here');
});

test('pairing keys: only the hash is stored, wrong keys are refused, an offline worker fails its job at once', async () => {
  const { worker, key } = reg.createWorker('  Garage PC  ');
  assert.equal(worker.name, 'Garage PC');
  assert.match(key, /^vw_[\w-]{20,}$/);
  assert.equal(reg.workerForKey(key)?.id, worker.id);
  assert.equal(reg.workerForKey(key + 'x'), null);
  assert.equal(reg.workerForKey(null), null);
  const { getKv } = await import('../src/services/settings.ts');
  assert.ok(!JSON.stringify(getKv('transcodeWorkers', [])).includes(key), 'the key itself is never stored');
  const p = reg.startRemoteJob(worker.id, 'job-x', ['-i', '/m/a.mkv', '/t/ff.m3u8'], { input: '/m/a.mkv', outDir: '/t' });
  let err = '';
  p.stderr.on('data', (d: Buffer) => (err += d));
  const [code] = await new Promise<[number | null, string | null]>((r) => p.on('exit', (c: number | null, s: string | null) => r([c, s])));
  assert.equal(code, 1);
  assert.match(err, /Garage PC is offline/);
  assert.ok(reg.deleteWorker(worker.id));
  assert.equal(reg.workerForKey(key), null);
});
