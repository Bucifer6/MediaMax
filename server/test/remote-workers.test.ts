import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { TranscodeWorkerInfo } from '@mediamax/shared';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { rewriteArgsForWorker, validateWorkerArgs, withCudaIndex, withInputProtocols, OUTPUT_FILE } = await import('../src/services/workers/protocol.ts');
const { buildArgs, firstTarget } = await import('../src/services/transcoder.ts');
const { speedMemory } = await import('../src/services/keepUp.ts');
const { helperNow } = await import('../src/services/workers/helpers.ts');
const { db } = await import('../src/db.ts');
const { getKv, getSettings, setKv, updateSettings } = await import('../src/services/settings.ts');

const BASE = 'http://192.168.1.10:8096';
const opts = (o: any = {}) => ({
  input: '/media/films/Film (2020)/film.mkv', startSec: 0, durationSec: 100, mode: 'transcode', audioIndex: 1, audioCopy: true, videoCopy: false,
  bitrate: 8000, maxHeight: null, sourceHeight: 1080, sourceWidth: 1920, sourceCodec: 'h264', hdr: false, hasVideo: true, ...o,
});

test('a job command is rewritten to read and write over HTTP on this server', () => {
  updateSettings({ transcoding: { hwAccel: 'none', segmentSeconds: 4 } as any });
  const outDir = path.resolve('/data/transcodes/job1');
  const { args } = buildArgs(opts() as any, outDir, 0, 'none');
  const r = rewriteArgsForWorker(args, { input: opts().input, outDir, base: `${BASE}/`, token: 'TOK' });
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
  const { args } = buildArgs(opts({ videoCopy: true, sourceCodec: 'hevc', mode: 'remux' }) as any, path.resolve('/t/j'), 0, 'none');
  const r = rewriteArgsForWorker(args, { input: opts().input, outDir: path.resolve('/t/j'), base: BASE, token: 'T' });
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
  assert.match(validateWorkerArgs(['-f', 'lavfi', '-i', 'movie=/home/u/private.mkv', '-f', 'hls', '-method', 'PUT', `${BASE}/api/v1/workers/out/T/ff.m3u8`], BASE)!, /refused/, 'no lavfi inputs');
  // Bypasses of the earlier deny-list: relative paths, extra outputs, file options, file-reading or code-loading filters.
  const M = `${BASE}/api/v1/workers/media/T`;
  const O = `${BASE}/api/v1/workers/out/T/ff.m3u8`;
  for (const bad of [
    ['-y', '-dump_attachment:t:0', '../../../../home/user/.bashrc', '-i', M, '-f', 'hls', '-method', 'PUT', O],
    ['-y', '-i', M, '-c:v', 'copy', '-f', 'hls', '../../.ssh/authorized_keys', '-f', 'hls', '-method', 'PUT', O],
    ['-y', '-i', M, '-attach', '../../../../etc/shadow', '-f', 'hls', '-method', 'PUT', O],
    ['-y', '-i', M, '-lavfi', 'movie=/etc/x[m];[0:v][m]overlay', '-f', 'hls', '-method', 'PUT', O],
    ['-y', '-i', M, '-vf', 'drawtext=textfile=/home/u/.ssh/id_rsa', '-f', 'hls', '-method', 'PUT', O],
    ['-y', '-i', M, '-vf', 'frei0r=filter_name=/tmp/x.so', '-f', 'hls', '-method', 'PUT', O],
    ['-y', '-i', M, '-vf', 'libplacebo=custom_shader_path=/tmp/x.glsl', '-f', 'hls', '-method', 'PUT', O],
    ['-y', '-i', M, '-progress', '/tmp/p', '-f', 'hls', '-method', 'PUT', O],
    ['-y', '-i', M, '-x265-params', 'stats=/tmp/s', '-f', 'hls', '-method', 'PUT', O],
    ['-y', '-i', M, '-i', M, '-f', 'hls', '-method', 'PUT', O],
    ['-y', '-i', `${BASE}/api/v1/workers/media/../../../etc`, '-f', 'hls', '-method', 'PUT', O],
    // Inherited object members are not options (CodeQL: unvalidated dynamic method call).
    ['-y', '-i', M, 'constructor', '../../../.bashrc', '-f', 'hls', '-method', 'PUT', O],
    ['-y', '-i', M, 'toString', '../../../.bashrc', '-f', 'hls', '-method', 'PUT', O],
    ['-y', '-i', M, '__proto__', 'x', '-f', 'hls', '-method', 'PUT', O],
    ['-y', '-i', M, '-vf', `scale=${'1'.repeat(5000)}`, '-f', 'hls', '-method', 'PUT', O],
    // ffmpeg quoting and escaping: a quoted or escaped "[" is text to ffmpeg, so the label scan must not skip past it.
    ['-y', '-i', M, '-vf', "scale='[',drawtext=textfile=/x,scale=']'", '-f', 'hls', '-method', 'PUT', O],
    ['-y', '-i', M, '-filter_complex', 'scale=\\[,movie=/x,scale=\\]', '-f', 'hls', '-method', 'PUT', O],
    ['-y', '-i', M, '-vf', 'scale="[",movie=/x,scale="]"', '-f', 'hls', '-method', 'PUT', O],
    // ffmpeg 7+ reads an option's value from a file when its name starts with "/".
    ['-y', '-i', M, '-vf', 'scale=/w=/x', '-f', 'hls', '-method', 'PUT', O],
    ['-y', '-i', M, '-vf', 'scale=w=2:/h=/x', '-f', 'hls', '-method', 'PUT', O],
    // A bare-word device is a path to VA-API; HLS flags beyond the transcoder's.
    ['-y', '-init_hw_device', 'vaapi=va:card0', '-i', M, '-f', 'hls', '-method', 'PUT', O],
    ['-y', '-init_hw_device', 'vaapi=va:/dev/../x', '-i', M, '-f', 'hls', '-method', 'PUT', O],
    ['-y', '-i', M, '-hls_flags', 'independent_segments+second_level_segment_index', '-f', 'hls', '-method', 'PUT', O],
    // Of the filters for copied sound only the one that takes the DTS core, and nothing after it.
    ['-y', '-i', M, '-bsf:a', 'dca_core,noise=drop=1', '-f', 'hls', '-method', 'PUT', O],
    ['-y', '-i', M, '-bsf:a', 'noise=amount=1', '-f', 'hls', '-method', 'PUT', O],
  ]) assert.notEqual(validateWorkerArgs(bad, BASE), null, bad.join(' '));
  // The device forms the transcoder writes still pass.
  for (const dev of ['vaapi=va:/dev/dri/renderD129', 'cuda=cu:1', 'qsv=qs@va', 'd3d11va=dx11:0', 'dxva2=dx9:2']) {
    assert.equal(validateWorkerArgs(['-init_hw_device', dev, ...ok], BASE), null, dev);
  }
  // A run of "[" in a filter graph is refused quickly (no quadratic label scan).
  const t0 = Date.now();
  assert.notEqual(validateWorkerArgs(['-i', M, '-vf', '['.repeat(4000), '-f', 'hls', '-method', 'PUT', O], BASE), null);
  assert.ok(Date.now() - t0 < 50, 'linear label scan');
});

test('every command the transcoder builds for a remote job passes the worker check', async () => {
  const { buildArgs: build } = await import('../src/services/transcoder.ts');
  const { updateSettings: set } = await import('../src/services/settings.ts');
  const { downmixFilter, centreBoostFilter, SPEECH_EQ, NIGHT_MODE, NORMALIZE, LIMITER, delayFilter } = await import('../src/services/audio.ts');
  set({ transcoding: { hwAccel: 'vaapi', segmentSeconds: 4, toneMapHdr: true } as any });
  const audio = (filters: (string | null)[]) => ({ audioCopy: false, audioPlan: { codec: 'aac', channels: 2, bitrateKbps: 192, filters: filters.filter(Boolean), codecString: 'mp4a.40.2' } });
  const variants: any[] = [
    {}, { startSec: 120 }, { hdr: true, toneMap: true }, { burnSubtitle: { kind: 'embedded-image', streamIndex: 4 } },
    { hdr: true, toneMap: true, burnSubtitle: { kind: 'embedded-image', streamIndex: 4 } }, { maxHeight: 720 },
    { audioCopy: false, audioPlan: { codec: 'eac3', channels: 6, bitrateKbps: 640, filters: ['pan=5.1|FL=FL|FR=FR|FC=FC|LFE=LFE|BL=SL|BR=SR', 'loudnorm=I=-16:LRA=11:TP=-1.5,aresample=48000', 'alimiter=limit=0.891:attack=5:release=50:level=disabled'], codecString: 'ec-3' } },
    audio([downmixFilter(8, true), SPEECH_EQ, NIGHT_MODE, NORMALIZE, LIMITER, delayFilter(-120)]),
    audio([downmixFilter(6), centreBoostFilter(6), delayFilter(250)]),
    { audioCopy: false, audioPlan: { codec: 'copy', delivery: 'dts-core', sourceCodec: 'dts', bsf: 'dca_core', channels: 6, bitrateKbps: 1509, filters: [], codecString: 'dtsc' } },
    { videoCodec: 'hevc', sourceCodec: 'hevc', fieldOrder: 'tt', frameRate: 25 }, { videoCodec: 'av1' },
  ];
  const caps = { hasFilter: () => true, features: { openclBt2390: true, subtitlesAlpha: true } };
  const device = { vaapiDevice: '/dev/dri/renderD128', gpuIndex: 1, caps };
  const outDir = path.resolve('/data/transcodes/j');
  for (const algorithm of ['auto', 'hable', 'bt2446a']) {
    set({ transcoding: { toneMapAlgorithm: algorithm } as any });
    for (const hw of ['none', 'vaapi', 'nvenc', 'qsv', 'amf', 'videotoolbox', 'rkmpp', 'v4l2m2m']) for (const v of variants) {
      const o = { ...opts(), ...v };
      const ctxs: any[] = [{ hw }, { hw, decode: false }, { hw, gpuOverlay: false }, { hw, device }, { hw, device, platform: 'win32' }];
      for (const toneMap of ['software', 'libplacebo', 'vaapi', 'opencl', 'qsv', 'cuda']) ctxs.push({ hw, device, toneMap });
      for (const ctx of ctxs) {
        const { args } = build(o as any, outDir, 3, ctx);
        const r = rewriteArgsForWorker(args, { input: o.input, outDir, base: BASE, token: 'TOK' });
        assert.equal(validateWorkerArgs(r, BASE), null, `${hw} ${JSON.stringify(v)} ${JSON.stringify(ctx)}: ${r.join(' ')}`);
      }
    }
  }
  set({ transcoding: { hwAccel: 'none', toneMapAlgorithm: 'auto' } as any });
});

test('the worker limits its input to HTTP(S)', () => {
  const args = ['-hide_banner', '-ss', '10', '-i', `${BASE}/api/v1/workers/media/T`, '-f', 'hls', '-method', 'PUT', `${BASE}/api/v1/workers/out/T/ff.m3u8`];
  const r = withInputProtocols(args);
  assert.deepEqual(r.slice(0, 6), ['-hide_banner', '-ss', '10', '-protocol_whitelist', 'http,https,tcp,tls,httpproxy', '-i']);
  assert.deepEqual(r.slice(6), args.slice(4));
  assert.ok(!r.join(' ').includes('file'));
});

test('the worker puts NVIDIA\'s own number into a command that names a card by its place', () => {
  const nvenc = (gpuIndex: number, cudaIndex?: number, deviceName = 'NVIDIA GeForce RTX 3060', works = true) => ({ hwAccel: 'nvenc', gpuIndex, deviceName, works, ...(cudaIndex !== undefined ? { cudaIndex } : {}) });
  /** The device a command begins with after that, on a computer with these methods (null: it has no report); nothing else may change. */
  const device = (value: string, ...methods: object[] | [null]) => {
    const command = (d: string) => ['-y', '-init_hw_device', d, '-filter_hw_device', 'cu', '-start_number', '1', '-i', `${BASE}/api/v1/workers/media/T`];
    const args = command(value);
    const r = withCudaIndex(args, methods[0] === null ? null : ({ methods } as any));
    assert.deepEqual([r, args], [command(r[2]), command(value)]);
    return r[2];
  };
  // Behind an Intel card, which NVIDIA doesn't count.
  assert.equal(device('cuda=cu:1', { hwAccel: 'qsv', gpuIndex: 1, cudaIndex: 7 }, nvenc(1, 0)), 'cuda=cu:0');
  // Two of them: the number that is put in is the other one's place, and stays.
  assert.deepEqual(['cuda=cu:1', 'cuda=cu:2'].map((d) => device(d, nvenc(1, 0), nvenc(2, 1))), ['cuda=cu:0', 'cuda=cu:1']);
  assert.deepEqual(['cuda=cu:0', 'cuda=cu:1'].map((d) => device(d, nvenc(0, 1), nvenc(1, 0))), ['cuda=cu:1', 'cuda=cu:0']);
  // A virtual display that is listed before the card: the number it was tried with is no card. A film that began there while its
  // place was still taken for NVIDIA's number goes on with that.
  const display = nvenc(0, 1, 'Parsec Virtual Display Adapter', false);
  assert.deepEqual(['cuda=cu:0', 'cuda=cu:1'].map((d) => device(d, display, nvenc(1, 0))), ['cuda=cu:0', 'cuda=cu:0']);
  // A card whose name says nothing, but which passed with its number, is NVIDIA's.
  assert.equal(device('cuda=cu:1', nvenc(1, 0, 'Display adapter')), 'cuda=cu:0');
  // An NVIDIA card that failed has its own number all the same.
  assert.equal(device('cuda=cu:1', nvenc(1, 0, undefined, false)), 'cuda=cu:0');
  // Nothing is known, no such card, or a system on which the place is NVIDIA's number.
  assert.equal(device('cuda=cu:1', null), 'cuda=cu:1');
  assert.equal(device('cuda=cu:1', nvenc(2, 0)), 'cuda=cu:1');
  assert.equal(device('cuda=cu:1', nvenc(1)), 'cuda=cu:1');
  // Only NVIDIA counts in its own way.
  for (const other of ['d3d11va=dx11:1', 'dxva2=dx9:1', 'qsv=qs@dx11', 'vaapi=va:/dev/dri/renderD128']) assert.equal(device(other, nvenc(1, 0)), other);
});

test('uploads are limited to HLS output names', () => {
  for (const ok of ['seg0.ts', 'seg12.m4s', 'init.mp4', 'ff.m3u8']) assert.ok(OUTPUT_FILE.test(ok), ok);
  for (const bad of ['../x', 'seg1.ts/../../a', 'ff.m3u8.tmp', 'init.served.mp4', 'a.ts']) assert.ok(!OUTPUT_FILE.test(bad), bad);
});

/* ------------------------- selection with workers ------------------------- */

const { buildChain, jobLoad } = await import('../src/services/gpuSelect.ts');
const { remoteEligible } = await import('../src/services/transcoder.ts');
const reg = await import('../src/services/workers/registry.ts');
const computers = await import('./computers.ts');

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
  assert.deepEqual(chain.map((e) => [e.entryId, e.workerId, e.codec]), [['w', 'w1', 'h264'], ['software', null, 'h264']], 'no other computer could go on with HEVC');
  const twins = t(true);
  twins.targets.push({ ...twins.targets[0], id: 'w too', workerId: 'w2' });
  assert.deepEqual(buildChain(twins, req(), { ...deps(true), ffmpegVersion: () => '7.1' }).chain.map((e) => [e.entryId, e.workerId, e.codec]), [['w', 'w1', 'hevc'], ['w too', 'w2', 'hevc'], ['software', null, 'h264']]);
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

test('a worker\'s hello is brought into shape: whatever it says, the pages get text or nothing', () => {
  const { worker } = reg.createWorker('Odd');
  const send = () => {};
  const comes = (hello: object) => reg.attach(worker.id, { type: 'hello', host: 'h', serverUrl: BASE, ...hello } as Parameters<typeof reg.attach>[1], send, () => {});
  const seen = () => {
    const { host, platform, arch, version, ffmpegVersion, serverUrl, detecting, online } = reg.listWorkers().find((w) => w.id === worker.id)!;
    return { host, platform, arch, version, ffmpegVersion, serverUrl, detecting, online };
  };
  try {
    comes({ version: { a: 1 }, platform: 7, arch: ['x64'], ffmpegVersion: 5, startId: 9, cardTests: 'yes', detecting: true, more: 'x'.repeat(5000) });
    const known = { host: 'h', platform: null, arch: null, version: null, ffmpegVersion: null, serverUrl: BASE };
    assert.deepEqual(seen(), { ...known, detecting: true, online: true });
    assert.equal(reg.workerFfmpegVersion(worker.id), null);
    reg.detach(worker.id, send);
    assert.deepEqual(seen(), { ...known, detecting: false, online: false }, 'and that is what is kept');
    assert.doesNotMatch(JSON.stringify(getKv('transcodeWorkers', [])), /xxx/, 'nothing else is');

    const usual = { version: '1.0.64', platform: 'win32', arch: 'x64', ffmpegVersion: 'ffmpeg version 8.1.3' };
    comes({ ...usual, startId: 'one', cardTests: true });
    assert.deepEqual(seen(), { host: 'h', ...usual, serverUrl: BASE, detecting: false, online: true });
    assert.equal(reg.workerFfmpegVersion(worker.id), usual.ffmpegVersion);
  } finally {
    reg.detach(worker.id, send);
    reg.deleteWorker(worker.id);
  }
});

/** A paired worker with a line, which is gone again at the end of the test. `hello`: what it says besides the usual. */
function online(t: { after(f: () => void): void }, name: string, hello: object = {}) {
  const { worker: { id } } = reg.createWorker(name);
  const sent: any[] = [];
  const send = (m: any) => void sent.push(m);
  const comes = (more = hello) => reg.attach(id, { type: 'hello', version: 't', host: 'pc', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: BASE, ...more }, send, () => {});
  const leaves = () => reg.detach(id, send);
  const info = (from = reg) => from.listWorkers().find((w) => w.id === id)!;
  t.after(() => {
    leaves();
    reg.deleteWorker(id);
  });
  comes();
  return { id, sent, comes, leaves, info, says: (m: object) => reg.onWorkerMessage(id, m as Parameters<typeof reg.onWorkerMessage>[1]) };
}
/** What this version of the worker program says about a computer on which all is well. */
const GUEST = { paused: false, battery: false, inUse: false, onlyWhenUnused: false, fullScreen: false, free: null, freeMemory: 8e9 };
/** Films go to a worker's processor first, and which computer gets the next one (null: this server). */
function filmsGoTo(t: { after(f: () => void): void }, id: string) {
  reg.saveReport(id, reg.normaliseReport({ ffmpeg: { encoders: ['libx264'] }, methods: [] })!);
  t.after(() => void updateSettings({ transcoding: { mode: 'basic', hwAccel: 'none', targets: [], softwareFallback: true } as any }));
  updateSettings({ transcoding: { mode: 'advanced', softwareFallback: true, targets: [{ id: 'theirs', enabled: true, hwAccel: 'none', workerId: id }] } as any });
  return () => firstTarget(opts({ input: path.resolve('/media/film.mkv') })).workerId;
}

test('what a worker says about its computer: each thing is a yes, a figure that can be true, or not known, whatever it sends', (t) => {
  const all = { paused: true, battery: true, inUse: true, onlyWhenUnused: true, fullScreen: true, free: 0.5, freeMemory: 1e9 };
  const nothing = { paused: false, battery: false, inUse: false, onlyWhenUnused: false, fullScreen: false, free: null, freeMemory: null };
  const cases: [unknown, object][] = [
    [all, all],
    [{ paused: 'yes', battery: 1, inUse: {}, onlyWhenUnused: 'true', fullScreen: null, free: 7, freeMemory: NaN }, nothing],
    [{ free: -0.1, freeMemory: -1 }, nothing],
    [{ free: NaN, freeMemory: Infinity }, nothing],
    [{ free: '0.5', freeMemory: '8' }, nothing],
    [{ free: 0, freeMemory: 0 }, { ...nothing, free: 0, freeMemory: 0 }],
    [{ free: 1 }, { ...nothing, free: 1 }],
    [{ ...all, ...Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`more${i}`, 'xxx'])) }, all],
  ];
  const w = online(t, 'Odd guest');
  for (const [guest, expected] of cases) {
    w.comes({ guest });
    assert.deepEqual(reg.workerGuest(w.id), expected, 'in its hello');
    w.comes({ guest: GUEST });
    w.says({ type: 'guest', guest });
    assert.deepEqual(reg.workerGuest(w.id), expected, 'and when it changes');
  }
  assert.doesNotMatch(JSON.stringify(getKv('transcodeWorkers', [])), /xxx/, 'nothing else is kept');
  for (const guest of ['paused', 5, true, null, undefined]) {
    w.comes({ guest });
    assert.equal(reg.workerGuest(w.id), null, `${guest} in its hello says nothing`);
    w.says({ type: 'guest', guest: all });
    w.says({ type: 'guest', guest });
    assert.deepEqual(reg.workerGuest(w.id), all, `${guest} later changes nothing`);
  }
  // A line that has been replaced says nothing about the worker any more, and one that is gone neither.
  reg.onWorkerMessage(w.id, { type: 'guest', guest: GUEST }, () => {});
  assert.deepEqual(reg.workerGuest(w.id), all);
  w.leaves();
  assert.equal(reg.workerGuest(w.id), null);
});

test('a worker keeps to one address only when it says so, and that holds while its line is gone', (t) => {
  const w = online(t, 'One address');
  for (const [oneAddress, expected] of [[undefined, false], ['yes', false], [1, false], [true, true]] as const) {
    w.comes({ oneAddress });
    assert.equal(reg.workerOneAddress(w.id), expected, String(oneAddress));
  }
  w.leaves();
  assert.equal(reg.workerOneAddress(w.id), true);
  assert.equal(reg.workerOneAddress('nobody'), false);
});

test('a hello without `guest`: nothing is known of its computer, and it takes films', (t) => {
  const w = online(t, 'Older');
  const next = filmsGoTo(t, w.id);
  assert.equal(reg.workerGuest(w.id), null);
  assert.ok(!('paused' in w.info()));
  assert.equal(next(), w.id);
});

test('why a worker is gone and since when: kept over a restart of the server, and forgotten when it is back', async (t) => {
  const w = online(t, 'Comes and goes', { guest: GUEST });
  assert.ok(!('gone' in w.info()));
  const cases: [object, string | null][] = [
    [{ why: 'sleep' }, 'sleep'], [{ why: 'shutdown' }, 'shutdown'], [{ why: 'update' }, 'update'], [{ why: 'stop' }, 'stop'],
    // An older one doesn't say, and what we don't know is as good as nothing.
    [{}, null], [{ why: 'toString' }, null], [{ why: ['sleep'] }, null],
  ];
  for (const [said, why] of cases) {
    const before = Date.now();
    w.says({ type: 'goodbye', ...said });
    const { gone } = w.info();
    assert.equal(gone!.why, why, JSON.stringify(said));
    assert.ok(before <= Date.parse(gone!.at) && Date.parse(gone!.at) <= Date.now() && gone!.at.endsWith('Z'), gone!.at);
    // Its line closes a moment later: that is no news.
    w.leaves();
    assert.deepEqual(w.info().gone, gone);
    w.comes();
    assert.ok(!('gone' in w.info()), 'it is back');
  }
  // A new line in the place of the old one: it was there all the time.
  w.comes();
  assert.ok(!('gone' in w.info()));
  w.says({ type: 'guest', guest: { ...GUEST, paused: true } });
  w.leaves();
  assert.equal(w.info().gone!.why, null, 'the line broke');
  const restarted: typeof reg = await import('../src/services/workers/registry.ts?gone');
  assert.notEqual(restarted.listWorkers, reg.listWorkers);
  assert.deepEqual([w.info(restarted).gone, w.info(restarted).paused], [w.info().gone, true]);
});

test('others hear when a worker comes or goes, and when there is something new about its computer', (t) => {
  const w = online(t, 'Heard of', { guest: GUEST });
  const heard: unknown[] = [];
  const stop = reg.onWorkerChange(() => void heard.push(reg.workerOnline(w.id) && reg.workerGuest(w.id)));
  t.after(stop);
  /** What is heard while this happens, in the state in which it leaves the worker. */
  const during = (happens: () => unknown) => {
    heard.length = 0;
    happens();
    return [...heard];
  };
  const [paused, less] = [{ ...GUEST, paused: true }, { ...GUEST, freeMemory: 4e9 }];
  assert.deepEqual(during(() => w.says({ type: 'guest', guest: GUEST })), [], 'nothing new');
  assert.deepEqual(during(() => w.says({ type: 'guest', guest: less })), [less]);
  assert.deepEqual(during(() => reg.pauseWorker(w.id, true)), [{ ...less, paused: true }]);
  assert.deepEqual(during(() => w.says({ type: 'guest', guest: { ...less, paused: true } })), [], 'its answer to that');
  assert.deepEqual(during(() => w.says({ type: 'goodbye', why: 'stop' })), [false]);
  assert.deepEqual(during(w.leaves), []);
  assert.deepEqual(during(() => w.comes({ guest: paused })), [paused]);
  assert.deepEqual(during(w.leaves), [false]);
  w.comes();
  assert.deepEqual(during(() => reg.deleteWorker(w.id)), [false]);
  stop();
  const other = online(t, 'Not heard of');
  assert.deepEqual(during(other.leaves), []);
});

/** What the pages are told that a computer is doing. */
const doing = ({ state, since, films }: TranscodeWorkerInfo) => ({ state, films, ...(since === undefined ? {} : { since }) });

test('what a computer is doing, the first that holds, and since when it has been away: in Basic mode as with a list', (t) => {
  t.after(() => void updateSettings({ transcoding: { mode: 'basic' } as any }));
  for (const mode of ['basic', 'advanced']) {
    updateSettings({ transcoding: { mode } as any });
    const { worker } = reg.createWorker('Never there');
    t.after(() => void reg.deleteWorker(worker.id));
    assert.deepEqual([doing(worker), doing(reg.listWorkers().find((w) => w.id === worker.id)!)], [{ state: 'new', films: 0 }, { state: 'new', films: 0 }]);

    const w = online(t, 'Works', { guest: GUEST });
    const is = (now: object = {}) => w.says({ type: 'guest', guest: { ...GUEST, ...now } });
    assert.deepEqual(doing(w.info()), { state: 'testing', films: 0 }, 'its first report isn\'t there');
    is({ paused: true });
    assert.equal(w.info().state, 'paused');
    is();
    reg.saveReport(w.id, reg.normaliseReport(computers.report([computers.processor()]))!);
    assert.deepEqual(doing(w.info()), { state: 'ready', films: 0 });
    reg.requestDetection(w.id);
    assert.deepEqual([w.info().detecting, w.info().state], [true, 'ready'], 'a later test says nothing about that');

    const [processor] = computers.entriesOf(reg.workerReport(w.id)!, w.id);
    computers.takesPlace(t, processor);
    assert.deepEqual(doing(w.info()), { state: 'converting', films: 1 });
    for (const [now, state] of [
      [{ inUse: true }, 'converting'], [{ onlyWhenUnused: true }, 'converting'], [{ fullScreen: true }, 'converting'],
      [{ inUse: true, onlyWhenUnused: true }, 'inUse'],
      [{ inUse: true, onlyWhenUnused: true, battery: true }, 'battery'],
      [{ inUse: true, onlyWhenUnused: true, battery: true, paused: true }, 'paused'],
    ] as const) {
      is(now);
      assert.deepEqual(doing(w.info()), { state, films: 1 }, JSON.stringify(now));
      assert.equal(helperNow(w.id).takesNew, state === 'converting', 'what the page says is what holds for the next film');
    }

    // Away: that comes before all of it, also while it still has a film.
    const away = (state: string) => ({ state, films: 1, since: w.info().gone!.at });
    for (const [why, state] of [['sleep', 'asleep'], ['shutdown', 'away'], ['update', 'away'], ['stop', 'away'], [undefined, 'away']] as const) {
      w.says({ type: 'goodbye', why });
      assert.deepEqual(doing(w.info()), away(state), why);
      w.leaves();
      assert.deepEqual(doing(w.info()), away(state), why);
      w.comes();
      assert.deepEqual(doing(w.info()), { state: 'converting', films: 1 }, 'it is back');
    }
    w.leaves();
    assert.deepEqual(doing(w.info()), away('away'), 'the line broke');
    // As this server knows it after its own end, when nothing could be noted any more.
    setKv('transcodeWorkers', getKv<{ id: string }[]>('transcodeWorkers', []).map((r) => (r.id === w.id ? { ...r, gone: undefined } : r)));
    assert.deepEqual(doing(w.info()), { state: 'away', films: 1 }, 'nobody knows since when');
  }
});

test('an older worker says nothing about its computer, and what it does is said all the same', (t) => {
  const w = online(t, 'Older');
  assert.equal(w.info().state, 'testing');
  reg.saveReport(w.id, reg.normaliseReport(computers.report([computers.processor()]))!);
  assert.equal(w.info().state, 'ready');
  computers.takesPlace(t, computers.entriesOf(reg.workerReport(w.id)!, w.id)[0]);
  assert.equal(w.info().state, 'converting');
  w.leaves();
  assert.equal(w.info().state, 'away');
});

test('the films of a computer: each viewer\'s once, whatever the number of its qualities; not one that only waits for Play', (t) => {
  computers.thisServer(t, [computers.processor()]);
  const w = computers.helper(t, 'Garage', [computers.processor(), computers.card()]);
  const other = computers.helper(t, 'Attic', [computers.processor()]);
  const films = ({ id }: { id: string }) => reg.listWorkers().find((x) => x.id === id)!.films;
  const [cpu, card] = w.entries();
  const inAuto = {};
  let [wanted, waits] = [true, true];
  computers.takesPlace(t, card, computers.FULL_HD, { film: inAuto });
  computers.takesPlace(t, cpu, { ...computers.FULL_HD, bitrate: 4000 }, { film: inAuto, wanted: () => wanted });
  assert.equal(films(w), 1, 'one viewer in Auto, with two qualities on two devices');
  wanted = false;
  assert.equal(films(w), 1);
  const later = computers.takesPlace(t, card, computers.FULL_HD, { film: {}, prepared: () => waits });
  assert.equal(films(w), 1, 'nobody watches that one yet');
  waits = false;
  assert.equal(films(w), 2);
  // A muted preview is nobody's film, and is converted there all the same.
  const preview = computers.takesPlace(t, cpu, computers.FULL_HD, { film: undefined });
  assert.equal(films(w), 3);
  computers.takesPlace(t, computers.entriesOf(computers.report([computers.processor()]))[0]);
  computers.takesPlace(t, other.entries()[0]);
  assert.deepEqual([films(w), films(other)], [3, 1]);
  for (const id of [later, preview]) jobLoad.delete(id);
  assert.equal(films(w), 1);
});

test('what a computer converts with: the names of its processor and its cards, and the figures by which films are given to it', async (t) => {
  const { buildApp } = await import('../src/app.ts');
  const { createUser, issueToken } = await import('../src/services/auth.ts');
  const { forgetCards, setAside } = await import('../src/services/cardsAside.ts');
  const { filmShows } = await import('../src/services/deviceSpeed.ts');
  const { question } = await import('../src/services/placing.ts');
  const { filmWork } = await import('../src/services/transcoder.ts');
  const app = await buildApp();
  t.after(() => app.close());
  const { id: userId } = await createUser({ username: 'admin-who-looks', password: 'pw-123456', isAdmin: true });
  const { token } = issueToken(userId, { deviceId: userId, deviceName: 'Browser', platform: 'web' } as Parameters<typeof issueToken>[1]);
  const shown = async (id: string) => {
    const r = await app.inject({ url: '/api/v1/admin/workers', headers: { authorization: `Bearer ${token}` } });
    const { processor, cards } = (r.json() as TranscodeWorkerInfo[]).find((w) => w.id === id)!;
    return { processor, cards };
  };
  computers.thisServer(t, []);
  const waits = { works: false, error: 'not tested', fps: null, skipped: true };
  const i5 = { ...computers.processor({ fullHd: 3 }), deviceName: 'CPU (Intel(R) Core(TM) i5-8500 CPU @ 3.00GHz, 6 threads)', cores: 6 };
  const rtx = computers.card({ key: 'pci:1', deviceName: 'NVIDIA GeForce RTX 4070', fullHd: 10, hdr4k: 3.5 });
  const intel = (hw: 'vaapi' | 'qsv', more: object = {}) => ({ ...computers.card({ hw, key: 'pci:2', deviceName: 'Intel(R) UHD Graphics 630' }), works: false, error: 'No capable devices found', ...more });
  const w = computers.helper(t, 'Garage', [
    i5, rtx, intel('vaapi'), intel('qsv'),
    // This one waits for its turn in the test, and that one isn't there at all.
    { ...computers.card({ key: 'pci:3' }), works: false, incomplete: true, encode: { h264: { ...waits, encoder: null }, hevc: { ...waits, encoder: null }, av1: { ...waits, encoder: null } } },
    { ...computers.card({ hw: 'qsv', key: 'pci:4' }), works: false, available: false, deviceName: null, deviceKey: null, error: 'No Intel GPU found.' },
  ]);
  const [nvidia, uhd] = [{ name: 'NVIDIA GeForce RTX 4070', works: true, fullHd: 10, fourKHdr: 3.5 }, { name: 'Intel UHD Graphics 630', works: false, fullHd: null, fourKHdr: null, error: 'No capable devices found' }];
  assert.deepEqual(await shown(w.id), { processor: { name: 'Intel Core i5-8500', cores: 6, fullHd: 3, works: true }, cards: [nvidia, uhd] });

  // The figures are those of the choice, with this server's own setting and once films have shown something else too.
  const chosenBy = () => {
    const [processor, card] = w.entries();
    const speeds = (o: typeof computers.FULL_HD) => question([processor, card], { opts: o, room: 'yes' }).devices.map(({ speed }) => speed);
    const [[cpu, fullHd], [, fourKHdr]] = [speeds(computers.FULL_HD), speeds(computers.TO_UHD)];
    return [cpu, fullHd, fourKHdr];
  };
  const figures = async () => {
    const { processor, cards } = await shown(w.id);
    return [processor!.fullHd, cards![0].fullHd, cards![0].fourKHdr];
  };
  assert.deepEqual([await figures(), chosenBy()], Array(2).fill([3, 10, 3.5]));
  updateSettings({ transcoding: { preset: 'medium' } as any });
  const slower = await figures();
  assert.ok(slower[0]! < 1.5, `a slower setting: ${slower}`);
  assert.deepEqual(slower, chosenBy());
  for (const [film, times] of [[computers.FULL_HD, 6], [computers.TO_UHD, 1.2]] as const) filmShows(w.entries()[1], filmWork(film, w.entries()[1]), times, film.input);
  assert.deepEqual([(await figures()).slice(1), chosenBy().slice(1)], [[6, 1.2], [6, 1.2]], 'as films have shown');
  updateSettings({ transcoding: { preset: 'veryfast' } as any });

  // A card that is set aside isn't here, also when its newest test has failed: `cardsAside` names it, with the time.
  const sendsFrom = (platform: string, ...methods: ReturnType<typeof computers.card>[]) =>
    reg.saveReport(w.id, reg.normaliseReport({ ...computers.report(methods), platform, ranAt: '2026-12-29T04:00:00.000Z' })!);
  const sends = (...methods: ReturnType<typeof computers.card>[]) => sendsFrom('linux', ...methods);
  const hangs = { works: false, error: 'Timed out after 30s' };
  // It has failed while somebody used that computer over Remote Desktop: that doesn't say that it is broken.
  for (const [failedOverRemote, names] of [[true, []], [undefined, ['Intel UHD Graphics 630']]] as const) {
    sends(i5, intel('qsv', { failedOverRemote }));
    assert.deepEqual((await shown(w.id)).cards!.map(({ name }) => name), names);
  }
  t.after(() => forgetCards(`worker:${w.id}:`));
  setAside({ key: `worker:${w.id}:pci:1`, hwAccel: 'nvenc', deviceKey: 'pci:1', name: 'NVIDIA GeForce RTX 4070', driverVersion: null, why: 'It hangs', film: path.resolve('/films/one.mkv'), reportRanAt: null, computer: 'Garage' });
  assert.deepEqual((await shown(w.id)).cards, [uhd]);
  sends(i5, { ...rtx, ...hangs }, intel('vaapi'));
  assert.deepEqual((await shown(w.id)).cards, [uhd]);
  forgetCards(`worker:${w.id}:`);
  assert.deepEqual((await shown(w.id)).cards, [{ ...nvidia, ...hangs, fullHd: null, fourKHdr: null }, uhd], 'it isn\'t set aside any more');

  // What has only been assumed is no figure. For 4K HDR a card's Full HD figure says something as well.
  sends(computers.processor({ threads: 8 }), computers.card({ key: 'pci:5' }), computers.card({ key: 'pci:6', gpuIndex: 1, fullHd: 10 }));
  assert.deepEqual(await shown(w.id), { processor: { name: 'a processor', cores: null, fullHd: null, works: true }, cards: [null, 10].map((fullHd) => ({ name: 'NVIDIA GeForce RTX 3060', works: true, fullHd, fourKHdr: fullHd && 2.5 })) });
  // An older worker measures nothing, and its films show it all the same.
  filmShows(w.entries()[0], filmWork(computers.FULL_HD, w.entries()[0]), 2.2, computers.FULL_HD.input);
  assert.equal((await shown(w.id)).processor!.fullHd, 2.2);
  // Its processor can't convert: how fast it once was says nothing, and why it can't is said as for a card.
  const cant = (error: string | null) => ({ ...i5, works: false, error, encode: { ...i5.encode, h264: { ...i5.encode.h264, works: false, error } } });
  for (const error of ['ffmpeg not found at /usr/bin/ffmpeg', null]) {
    sends(cant(error));
    assert.deepEqual(await shown(w.id), { processor: { name: 'Intel Core i5-8500', cores: 6, fullHd: null, works: false, error }, cards: [] });
  }
  // At a new computer it waits for its turn in the test: nobody knows yet, and that is no fault.
  const another = computers.helper(t, 'New', [{ ...cant('not tested'), incomplete: true, encode: { h264: { ...waits, encoder: null }, hevc: { ...waits, encoder: null }, av1: { ...waits, encoder: null } } }]);
  assert.deepEqual((await shown(another.id)).processor, { name: 'Intel Core i5-8500', cores: 6, fullHd: null });

  // Why a card can't convert: what its test has found says more than that the converter there lacks another method's encoder, whichever comes first.
  const lacks = (hw: 'vaapi' | 'qsv') => intel(hw, { available: false, error: `This ffmpeg build has no h264_${hw} encoder.` });
  for (const [methods, error] of [
    [[intel('vaapi'), lacks('qsv')], 'No capable devices found'],
    [[lacks('vaapi'), intel('qsv', { error: 'Timed out after 30s' })], 'Timed out after 30s'],
    [[lacks('vaapi')], 'This ffmpeg build has no h264_vaapi encoder.'],
    [[intel('vaapi', { error: null })], null],
  ] as const) {
    sends(i5, ...methods);
    assert.deepEqual((await shown(w.id)).cards, [{ ...uhd, error }]);
  }

  // Windows also lists what is no card: a virtual display, the adapter of a virtual machine. Its test fails, and that is no fault of that PC.
  const adapter = (deviceName: string, o: object = hangs) => (['nvenc', 'qsv'] as const).map((hw) => ({ ...computers.card({ hw, key: `pnp:${deviceName}`, deviceName }), ...o }));
  const cards = async (platform: string, ...names: string[]) => {
    sendsFrom(platform, i5, ...names.flatMap((name) => adapter(name)));
    return (await shown(w.id)).cards!.map(({ name, error }) => `${name}: ${error}`);
  };
  const virtual = ['Parsec Virtual Display Adapter', 'VMware SVGA 3D', 'Microsoft Hyper-V Video'];
  assert.deepEqual(await cards('win32', ...virtual), []);
  assert.deepEqual(await cards('win32', virtual[0], 'Intel(R) UHD Graphics 630', 'AMD Radeon(TM) Graphics', 'NVIDIA GeForce GT 710'),
    ['Intel UHD Graphics 630', 'AMD Radeon Graphics', 'NVIDIA GeForce GT 710'].map((name) => `${name}: Timed out after 30s`), 'a real card that fails');
  assert.deepEqual(await cards('linux', 'Some other card'), ['Some other card: Timed out after 30s'], 'elsewhere only cards are tried');
  sendsFrom('win32', i5, ...adapter('Some other card', {}));
  assert.deepEqual((await shown(w.id)).cards!.map(({ name, works }) => [name, works]), [['Some other card', true]], 'and one that works is one');

  const { worker } = reg.createWorker('Never there');
  t.after(() => void reg.deleteWorker(worker.id));
  assert.deepEqual(await shown(worker.id), { processor: undefined, cards: undefined }, 'without a report nothing is known');

  for (const [said, name] of [
    ['CPU (13th Gen Intel(R) Core(TM) i7-13700K, 24 threads)', '13th Gen Intel Core i7-13700K'],
    ['CPU (Intel(R) Celeron(R) CPU  N2840  @ 2.16GHz, 2 threads)', 'Intel Celeron CPU N2840'],
    ['CPU (AMD Ryzen 7 5800X 8-Core Processor, 16 threads)', 'AMD Ryzen 7 5800X 8-Core Processor'],
    ['CPU (AMD Athlon(tm) II X4 640 Processor, 4 threads)', 'AMD Athlon II X4 640 Processor'],
    ['CPU (arm64, 4 threads)', 'arm64'],
  ]) {
    sends({ ...computers.processor(), deviceName: said });
    assert.equal((await shown(w.id)).processor!.name, name);
  }
});

test('an admin pauses a worker: that counts at once, before it has answered, and its own word comes last', async (t) => {
  const { buildApp } = await import('../src/app.ts');
  const { createUser, issueToken } = await import('../src/services/auth.ts');
  const app = await buildApp();
  t.after(() => app.close());
  const signedIn = async (username: string, isAdmin: boolean) => {
    const { id } = await createUser({ username, password: 'pw-123456', isAdmin });
    return issueToken(id, { deviceId: id, deviceName: 'Browser', platform: 'web' } as Parameters<typeof issueToken>[1]).token;
  };
  const [admin, viewer] = [await signedIn('admin-who-pauses', true), await signedIn('viewer-who-pauses', false)];
  const patch = async (id: string, payload: object, token = admin) => {
    const r = await app.inject({ method: 'PATCH', url: `/api/v1/admin/workers/${id}`, headers: { authorization: `Bearer ${token}` }, payload });
    const { error, name, paused } = r.json();
    return r.statusCode === 200 ? { name, paused } : `${r.statusCode} ${error}`;
  };
  const testHardware = async (id: string) => {
    const r = await app.inject({ method: 'POST', url: `/api/v1/admin/workers/${id}/detect`, headers: { authorization: `Bearer ${admin}` } });
    return `${r.statusCode} ${r.json().error}`;
  };
  const w = online(t, 'Living room', { guest: GUEST });
  const next = filmsGoTo(t, w.id);
  assert.deepEqual([w.info().paused, next()], [false, w.id]);

  assert.deepEqual(await patch(w.id, { paused: true }), { name: 'Living room', paused: true });
  assert.deepEqual(w.sent.at(-1), { type: 'pause', on: true });
  assert.deepEqual([w.info().online, next()], [true, null]);
  // Somebody there has let it go on before it heard of that.
  w.says({ type: 'guest', guest: GUEST });
  assert.deepEqual([w.info().paused, next()], [false, w.id]);
  // And pauses it there; an admin lets it go on.
  w.says({ type: 'guest', guest: { ...GUEST, paused: true } });
  assert.deepEqual([w.info().paused, next()], [true, null]);
  assert.deepEqual(await patch(w.id, { paused: false }), { name: 'Living room', paused: false });
  assert.deepEqual([w.sent.at(-1), next()], [{ type: 'pause', on: false }, w.id]);

  // A name alone, both at once, and neither.
  assert.deepEqual(await patch(w.id, { name: ' Kitchen ' }), { name: 'Kitchen', paused: false });
  assert.deepEqual(await patch(w.id, { name: 'Hall', paused: true }), { name: 'Hall', paused: true });
  assert.deepEqual(await patch(w.id, {}), { name: 'Hall', paused: true });

  // Refused: then nothing has changed, the name neither, and the worker hears nothing.
  const { length } = w.sent;
  assert.equal(await patch(w.id, { name: 'Mine', paused: false }, viewer), '403 forbidden');
  assert.equal(await patch(w.id, { name: 'Attic', paused: 'no' }), '400 bad_request');
  assert.equal(await patch('nobody', { paused: false }), '404 worker_unknown');
  assert.deepEqual([w.info().name, w.info().paused, w.sent.length], ['Hall', true, length]);
  // So it is when it can't be stored: after a restart of this server the page would say something else.
  db.exec("CREATE TRIGGER disk_full BEFORE INSERT ON settings WHEN NEW.key = 'transcodeWorkers' BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END");
  t.after(() => db.exec('DROP TRIGGER IF EXISTS disk_full'));
  assert.equal(await patch(w.id, { name: 'Attic', paused: false }), '500 internal_error');
  db.exec('DROP TRIGGER disk_full');
  assert.deepEqual([w.info().name, w.info().paused, next(), w.sent.length], ['Hall', true, null, length]);
  w.says({ type: 'goodbye', why: 'sleep' });
  assert.equal(await patch(w.id, { name: 'Attic', paused: false }), '409 worker_offline');
  assert.equal(await testHardware(w.id), '400 worker_offline', 'nor can its hardware be tested');
  w.leaves();
  assert.equal(await patch(w.id, { name: 'Attic', paused: false }), '409 worker_offline');
  assert.deepEqual([w.info().name, w.info().paused, w.sent.length], ['Hall', true, length], 'as it last said');
  w.comes({});
  assert.equal(await patch(w.id, { name: 'Attic', paused: true }), '409 worker_too_old');
  assert.deepEqual([w.info().name, w.info().paused, w.sent.filter((m) => m.type === 'pause').length], ['Hall', undefined, 3]);

  // Removed twice, as from two windows: the second hears why there is nothing to remove, and so does whoever renames it or tests its hardware.
  const remove = async () => {
    const r = await app.inject({ method: 'DELETE', url: `/api/v1/admin/workers/${w.id}`, headers: { authorization: `Bearer ${admin}` } });
    return `${r.statusCode} ${r.json().error}`;
  };
  assert.deepEqual([await remove(), await remove(), await patch(w.id, { name: 'Attic' }), await testHardware(w.id)], ['200 undefined', '404 worker_unknown', '404 worker_unknown', '404 worker_unknown']);
});

test('a paused worker gets no new film, nor does its processor in the place of a card; one whose header it wrote goes on there', () => {
  const paused = { ...deps(true), workerPaused: (id: string) => id === 'w1' };
  const { chain, skipped, left } = buildChain(t(true), req(), paused);
  assert.deepEqual([chain.map((e) => e.entryId), skipped, left], [['software'], ['Office PC · RTX 4070: paused'], []]);
  assert.deepEqual(buildChain({ ...t(true), softwareFallback: false }, req(), paused).chain.map((e) => e.entryId), ['software'], 'and with CPU fallback off');
  const aside = { aside: (key: string) => key.startsWith('worker:w1:pnp:') };
  const machines = (d: Parameters<typeof buildChain>[2]) => buildChain(t(true), req(), d).chain.map((e) => e.physicalKey);
  assert.deepEqual([machines({ ...deps(true), ...aside }), machines({ ...paused, ...aside })], [['worker:w1:cpu', 'local:cpu'], ['local:cpu']]);
  assert.deepEqual(buildChain(t(true), req(), { ...paused, wroteHeader: (e) => e.entryId === 'w' }).chain.map((e) => e.entryId), ['w', 'software']);
});

test('a restarted remote job gets a new run id; the old run\'s exit does not end the new one', () => {
  const { worker } = reg.createWorker('Runner');
  const sent: any[] = [];
  reg.attach(worker.id, { type: 'hello', version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: BASE }, (m) => sent.push(m), () => {});
  try {
    const run1 = reg.startRemoteJob(worker.id, 'job-r', ['-i', '/m/a.mkv', '/t/ff.m3u8'], { input: '/m/a.mkv', outDir: '/t' });
    const run2 = reg.startRemoteJob(worker.id, 'job-r', ['-i', '/m/a.mkv', '/t/ff.m3u8'], { input: '/m/a.mkv', outDir: '/t' });
    const starts = sent.filter((m) => m.type === 'job.start').map((m) => m.jobId);
    assert.equal(starts.length, 2);
    assert.notEqual(starts[0], starts[1], 'each run has its own id');
    assert.ok(run1.exited, 'starting run 2 ended run 1');
    assert.ok(sent.some((m) => m.type === 'job.signal' && m.jobId === starts[0] && m.signal === 'SIGKILL'));
    reg.onWorkerMessage(worker.id, { type: 'job.exit', jobId: starts[0], code: null, signal: 'SIGKILL' });
    assert.equal(run2.exited, false, 'the late exit of run 1 is ignored');
    reg.onWorkerMessage(worker.id, { type: 'job.exit', jobId: starts[1], code: 0, signal: null });
    assert.equal(run2.exited, true);
  } finally {
    reg.detach(worker.id, sent.push.bind(sent));
    reg.deleteWorker(worker.id);
  }
});

test('a worker that reconnects before its old socket closes: the old connection\'s jobs end and move on', async () => {
  const { worker } = reg.createWorker('Flaky');
  const hello = { type: 'hello', version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: BASE } as const;
  const sendA = () => {};
  const sendB = () => {};
  reg.attach(worker.id, hello, sendA, () => {});
  try {
    const p = reg.startRemoteJob(worker.id, 'job-flaky', ['-i', '/m/a.mkv', '/t/ff.m3u8'], { input: '/m/a.mkv', outDir: '/t' });
    let exit: unknown[] | null = null;
    p.on('exit', (...a: unknown[]) => (exit = a));
    // The worker lost its socket (and killed its ffmpeg), then said hello on a new one before the server noticed.
    reg.attach(worker.id, hello, sendB, () => {});
    reg.detach(worker.id, sendA); // the old socket's close, after it was replaced: ignored
    assert.ok(p.exited, 'the old run ended');
    assert.deepEqual(exit, [1, null]);
    assert.equal(reg.listWorkers().find((w) => w.id === worker.id)!.activeJobs, 0);
    assert.ok(reg.workerOnline(worker.id), 'the new connection stays');
  } finally {
    reg.detach(worker.id, sendB);
    reg.deleteWorker(worker.id);
  }
});

test('the playback codec choice judges a worker\'s entry by that worker\'s own encoders, and only while it is online and not paused', async () => {
  const { transcodeCodecFor } = await import('../src/services/playback.ts');
  const { FULL_HD } = await import('./computers.ts');
  const { worker } = reg.createWorker('Mac');
  // (A film in HEVC could go on there.)
  const { worker: twin } = reg.createWorker('Another Mac');
  const ok = { works: true, error: null, fps: 200 };
  const m = { id: 'vt', hwAccel: 'videotoolbox', label: 'VT', device: null, gpuIndex: null, deviceName: 'Apple M2', deviceKey: 'apple', available: true, works: true, error: null,
    encode: { h264: { ...ok, encoder: 'h264_videotoolbox' }, hevc: { ...ok, encoder: 'hevc_videotoolbox' }, av1: { works: false, error: 'n/a', fps: null, encoder: null } },
    decode: ok, tenBit: ok, overlay: null, toneMapping: { path: null, tried: [] }, fps: 200, recommended: true, notes: [] };
  for (const { id } of [worker, twin]) reg.saveReport(id, reg.normaliseReport({ platform: 'darwin', arch: 'arm64', ffmpeg: { path: 'ffmpeg', version: 'x', hwaccels: [], encoders: ['h264_videotoolbox', 'hevc_videotoolbox', 'libx264'], filters: [] }, methods: [m], recommendation: {} })!);
  updateSettings({ transcoding: { mode: 'advanced', allowHevcEncoding: true, preferredCodecs: ['hevc', 'h264'], softwareFallback: true, targets: [worker, twin].map(({ id }) => ({ id: `mac-${id}`, enabled: true, hwAccel: 'videotoolbox', deviceKey: 'apple', workerId: id })) } as any });
  const send = () => {};
  try {
    assert.equal(transcodeCodecFor({ videoCodecs: ['h264', 'hevc'] } as any, FULL_HD), 'h264', 'offline worker: not counted');
    const comes = (id: string) => reg.attach(id, { type: 'hello', version: 't', host: 'mac', platform: 'darwin', arch: 'arm64', ffmpegVersion: 'x', serverUrl: BASE }, send, () => {});
    comes(worker.id);
    assert.equal(transcodeCodecFor({ videoCodecs: ['h264', 'hevc'] } as any, FULL_HD), 'h264', 'one worker by itself: nobody could go on with its film in HEVC');
    comes(twin.id);
    assert.equal(transcodeCodecFor({ videoCodecs: ['h264', 'hevc'] } as any, FULL_HD), 'hevc', "the Macs' VideoToolbox HEVC, though this server's ffmpeg has none");
    const says = (paused: boolean) => [worker, twin].forEach(({ id }) => reg.onWorkerMessage(id, { type: 'guest', guest: { ...GUEST, paused } }));
    says(true);
    assert.equal(transcodeCodecFor({ videoCodecs: ['h264', 'hevc'] } as any, FULL_HD), 'h264', 'paused: they get no new film');
    says(false);
    assert.equal(transcodeCodecFor({ videoCodecs: ['h264', 'hevc'] } as any, FULL_HD), 'hevc', 'they go on');
  } finally {
    for (const { id } of [worker, twin]) {
      reg.detach(id, send);
      reg.deleteWorker(id);
    }
    updateSettings({ transcoding: { mode: 'basic', hwAccel: 'none', targets: [], allowHevcEncoding: false, preferredCodecs: ['h264'] } as any });
  }
});

test('worker reports are normalised: missing tests read as "did not work", unknown accelerators are dropped', async () => {
  const { workerEncoderWorks } = await import('../src/services/transcoder.ts');
  const r = reg.normaliseReport({ ffmpeg: { encoders: ['h264_nvenc', 42], filters: 'x' }, methods: [
    { hwAccel: 'nvenc', works: true, encode: { h264: { works: true } } },
    { hwAccel: 'evil', works: true },
    null,
  ] })!;
  assert.equal(r.methods.length, 1);
  assert.equal(r.methods[0].encode.av1.works, false);
  assert.deepEqual(r.methods[0].toneMapping, { path: null, tried: [] });
  assert.deepEqual(r.ffmpeg.encoders, ['h264_nvenc']);
  assert.deepEqual(r.ffmpeg.filters, []);
  assert.equal(workerEncoderWorks('nvenc', 'av1', r.methods[0], r), false, 'no TypeError on a missing codec');
  assert.equal(workerEncoderWorks('nvenc', 'h264', r.methods[0], r), true);
  assert.equal(reg.normaliseReport({ methods: 'x' }), null);
  assert.equal(reg.normaliseReport(null), null);
});

test('a worker\'s report from the middle of a test: what hasn\'t been tried yet hasn\'t failed', async () => {
  const { untested } = await import('../src/services/gpuSelect.ts');
  const { workerEncoderWorks } = await import('../src/services/transcoder.ts');
  const waits = { works: false, error: 'not tested', fps: null, skipped: true };
  const r = reg.normaliseReport({ incomplete: true, ffmpeg: { encoders: ['h264_nvenc', 'libx264'] }, methods: [
    { hwAccel: 'nvenc', incomplete: true, encode: { h264: waits } },
    // Its result isn't even mentioned.
    { hwAccel: 'none', incomplete: true, encode: {} },
    { hwAccel: 'none', encode: {} },
    { hwAccel: 'nvenc', incomplete: true, encode: { h264: { works: false, error: 'Timed out after 20s' } } },
  ] })!;
  assert.deepEqual([r.incomplete, r.methods.map((m) => [!!m.incomplete, untested(m)])], [true, [[true, true], [true, true], [false, false], [true, false]]]);
  assert.deepEqual([1, 2].map((n) => workerEncoderWorks('none', 'h264', r.methods[n], r)), [true, false], 'the processor is offered until it has failed');
  assert.equal('incomplete' in reg.normaliseReport({ ffmpeg: {}, methods: [] })!, false);
});

test('a worker\'s report says of which cards something has failed over Remote Desktop', () => {
  const r = reg.normaliseReport({ ffmpeg: {}, methods: [true, 'yes', undefined].map((failedOverRemote) => ({ hwAccel: 'nvenc', failedOverRemote, encode: {} })) })!;
  assert.deepEqual(r.methods.map((m) => ['failedOverRemote' in m, m.failedOverRemote, m.incomplete]), [[true, true, undefined], [false, undefined, undefined], [false, undefined, undefined]]);
});

test('a worker\'s report says which drivers it was tested with and how the worker runs, and still not NVIDIA\'s own numbers', () => {
  const r = reg.normaliseReport({ ffmpeg: {}, runsIn: 'background', devices: [{ kind: 'nvidia' }], methods: [
    { hwAccel: 'nvenc', driverVersion: '32.0.15.6094', cudaIndex: 0, encode: {} }, { hwAccel: 'qsv', driverVersion: { not: 'text' }, encode: {} },
  ] })!;
  assert.deepEqual([r.runsIn, r.devices, r.methods.map((m) => m.driverVersion)], ['background', [], ['32.0.15.6094', undefined]]);
  assert.ok(!('cudaIndex' in r.methods[0]) && !('driverVersion' in r.methods[1]));
  assert.equal('runsIn' in reg.normaliseReport({ ffmpeg: {}, methods: [], runsIn: 'the cellar' })!, false);
});

test('a worker\'s report says which model a card is, also when it is stored; of the list of its devices nothing else is kept', () => {
  const card = (n: number, more: object = {}) => ({ hwAccel: 'vaapi', deviceKey: `pci:0000:0${n}:00.0`, encode: {}, ...more });
  const sent = { ffmpeg: {}, methods: [card(3), card(4), card(5, { pciId: 7 }), { hwAccel: 'none', deviceKey: 'cpu', encode: {} }], devices: [
    null, 'x', { pci: '0000:03:00.0' }, { pci: '0000:03:00.0', pciId: '8086:56a5' }, { pci: '0000:04:00.0', pciId: { not: 'text' } }, { pci: null, pciId: '10de:2504' },
  ] };
  const r = reg.normaliseReport(sent)!;
  const models = [r, reg.normaliseReport(JSON.parse(JSON.stringify(r)))!].map((x) => [x.devices, x.methods.map((m) => m.pciId)]);
  assert.deepEqual(models, Array(2).fill([[], ['8086:56a5', undefined, undefined, undefined]]));
  assert.deepEqual(r.methods.map((m) => 'pciId' in m), [true, false, false, false]);
  assert.deepEqual(reg.normaliseReport({ ...sent, devices: 'x' })!.methods.map((m) => m.pciId), Array(4).fill(undefined));
});

test('a worker\'s report says how fast its devices are; a figure that can\'t be true counts as none', () => {
  const at = '2026-12-28T05:00:00.000Z';
  const method = (speed: unknown, cores?: unknown) => ({ hwAccel: 'none', encode: {}, speed, cores });
  /** What is left of it once it has been sent. */
  const kept = (...methods: object[]) => reg.normaliseReport(JSON.parse(JSON.stringify({ ffmpeg: {}, methods })))!.methods.map(({ speed, cores }) => ({ speed, cores }));
  const [fullHd, hdr4k] = [{ times: 2.4, at, others: 0 }, { times: 0.01, at, others: 1, cutShort: true }];
  assert.deepEqual(kept(method({ fullHd, hdr4k }, 6), method({ fullHd: { ...fullHd, times: 1000, more: 'x' }, more: 1 }), method({ fullHd: null, hdr4k: null }, 1024)), [
    { speed: { fullHd, hdr4k }, cores: 6 }, { speed: { fullHd: { ...fullHd, times: 1000 } }, cores: undefined }, { speed: { fullHd: null, hdr4k: null }, cores: 1024 },
  ]);
  const odd = [...[NaN, -1, 0, 0.009, 1001, 1e9, '2.4', null].map((times) => ({ ...fullHd, times })), ...[-0.1, 1.1, 'none', undefined].map((others) => ({ ...fullHd, others })), { ...fullHd, at: 5 }, { times: 2.4 }, 2.4, 'fast', []];
  for (const f of odd) assert.deepEqual(kept(method({ fullHd: f, hdr4k }), method({ fullHd, hdr4k: f })).map((m) => m.speed), [{ fullHd: null, hdr4k }, { fullHd, hdr4k: null }], JSON.stringify(f));
  assert.deepEqual([...['fast', 5, null, [], undefined].flatMap((speed) => kept(method(speed))), ...[0, 1025, 2.5, '6', null].flatMap((cores) => kept(method(undefined, cores)))],
    Array(10).fill({ speed: undefined, cores: undefined }));
  assert.ok(!('speed' in reg.normaliseReport({ ffmpeg: {}, methods: [method(undefined)] })!.methods[0]), 'a worker that doesn\'t measure');
});

test('a worker\'s new figure forgets nothing that films have shown there, nor does the first one, which brings the cores; another result does', (t) => {
  const { worker: { id } } = reg.createWorker('Measures');
  t.after(() => void reg.deleteWorker(id));
  const film = { codec: 'h264' as const, above1080: false, hdr: false, burnIn: false };
  const device = `worker:${id}:cpu`;
  const learn = () => speedMemory.learn(device, film, { faster: true }, 1, 1080);
  const known = () => speedMemory.level(device, film, 1).faster;
  const sends = (more: object) => reg.saveReport(id, reg.normaliseReport({ ranAt: '2026-12-28T05:00:00.000Z', ffmpeg: {}, methods: [{ hwAccel: 'none', deviceKey: 'cpu', available: true, works: true, encode: { h264: { works: true, fps: 150 } }, ...more }] })!);
  const figure = (times: number) => ({ fullHd: { times, at: '2026-12-28T05:10:00.000Z', others: 0 } });
  sends({});
  learn();
  for (const more of [{ speed: figure(2.4), cores: 4 }, { speed: figure(2.6), cores: 4 }, { speed: { fullHd: null }, cores: 4 }]) {
    sends(more);
    assert.equal(known(), true, JSON.stringify(more));
  }
  assert.deepEqual([reg.workerReport(id)!.methods[0].speed, reg.workerReport(id)!.methods[0].cores], [{ fullHd: null }, 4]);
  sends({ speed: { fullHd: null }, cores: 4, pciId: '8086:56a5' });
  assert.deepEqual([reg.workerReport(id)!.methods[0].pciId, known()], ['8086:56a5', true], 'nor does it when the model of a card is known from now on');
  sends({ speed: { fullHd: null }, cores: 4 });
  assert.equal(known(), true, 'nor when it isn\'t known any more');
  sends({ speed: { fullHd: null }, cores: 4, encode: { h264: { works: true, fps: 151 } } });
  assert.equal(known(), false);
  // Another model in the same slot, and its results are the same.
  const tested = { cores: 4, encode: { h264: { works: true, fps: 151 } } };
  for (const [pciId, stays] of [['8086:56a5', true], ['8086:e20b', false]] as const) {
    learn();
    sends({ ...tested, pciId });
    assert.equal(known(), stays, pciId);
  }
});

test('a worker sends that it hasn\'t tried a card yet: what is known of it here still counts, but not how fast another model in its slot was', (t) => {
  const { worker: { id } } = reg.createWorker('Swaps');
  t.after(() => void reg.deleteWorker(id));
  const works = { works: true, error: null, fps: 100 };
  const speed = { fullHd: { times: 12, at: '2026-12-28T05:10:00.000Z', others: 0 } };
  /** Its report with this card. `more`: what its test has found; without that it hasn't been tried. */
  const sends = (pciId: string | undefined, more: object = { works: false, incomplete: true }) => reg.saveReport(id, reg.normaliseReport({
    ffmpeg: {}, methods: [{ hwAccel: 'vaapi', deviceKey: 'pci:0000:03:00.0', pciId, available: true, ...more }],
  })!);
  const now = () => reg.workerReport(id)!.methods.map((m) => [m.works, m.speed?.fullHd?.times, m.pciId])[0];
  const tested = () => sends('8086:56a5', { works: true, encode: { h264: works }, speed });
  for (const [pciId, is] of [['8086:56a5', [true, 12, '8086:56a5']], [undefined, [true, 12, '8086:56a5']], ['8086:e20b', [true, undefined, '8086:e20b']]] as const) {
    tested();
    sends(pciId);
    assert.deepEqual(now(), is, String(pciId));
  }
});

test('while a worker is in the middle of a hardware test, its reports don\'t end it', () => {
  const { worker } = reg.createWorker('Tests');
  const send = () => {};
  const detecting = () => reg.listWorkers().find((w) => w.id === worker.id)!.detecting;
  const report = (more: object) => reg.saveReport(worker.id, reg.normaliseReport({ ffmpeg: {}, methods: [], ...more })!);
  try {
    reg.attach(worker.id, { type: 'hello', version: 't', host: 'pc', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: BASE }, send, () => {});
    reg.requestDetection(worker.id);
    report({ incomplete: true });
    assert.equal(detecting(), true);
    report({});
    assert.equal(detecting(), false);
  } finally {
    reg.detach(worker.id, send);
    reg.deleteWorker(worker.id);
  }
});

test('a computer\'s entry names its cards that are set aside, and whether its processor goes on', async (t) => {
  const { buildApp } = await import('../src/app.ts');
  const { createUser, issueToken } = await import('../src/services/auth.ts');
  const { deviceAside, forgetCards, setAside } = await import('../src/services/cardsAside.ts');
  const { workerEncoderWorks } = await import('../src/services/transcoder.ts');
  const [{ worker }, { worker: another }] = ['Garage', 'Attic'].map((name) => reg.createWorker(name));
  const app = await buildApp();
  t.after(async () => {
    for (const w of [worker, another]) reg.deleteWorker(w.id);
    updateSettings({ transcoding: { mode: 'basic', hwAccel: 'none', targets: [], softwareFallback: true } as any });
    await app.close();
  });
  const send = () => {};
  const connect = () => reg.attach(worker.id, { type: 'hello', version: 't', host: 'pc', platform: 'win32', arch: 'x64', ffmpegVersion: null, serverUrl: BASE }, send, () => {});
  /** Its hardware test. (Made when the card was still in use, so it says nothing new about that.) */
  const tested = (how: { processor?: object; encoders?: string[] } = {}) => {
    const r = report('NVIDIA GeForce RTX 4070');
    if (how.processor) r.methods.push({ hwAccel: 'none', label: 'Software (CPU)', available: true, works: true, encode: { h264: how.processor } });
    reg.saveReport(worker.id, reg.normaliseReport({ ...r, ranAt: '2026-12-26T10:00:00.000Z', ffmpeg: { ...r.ffmpeg, ...(how.encoders && { encoders: how.encoders }) } })!);
  };
  tested();
  connect();
  // As the admin pages ask for it.
  const { id: userId } = await createUser({ username: 'admin-of-the-garage', password: 'pw-123456', isAdmin: true });
  const { token } = issueToken(userId, { deviceId: userId, deviceName: 'Browser', platform: 'web' } as Parameters<typeof issueToken>[1]);
  const asideOf = async (w: { id: string }) => {
    const r = await app.inject({ url: '/api/v1/admin/workers', headers: { authorization: `Bearer ${token}` } });
    return (r.json() as TranscodeWorkerInfo[]).find((x) => x.id === w.id)!.cardsAside!;
  };
  const deviceKey = 'pnp:PCI\\VEN_10DE&DEV_2786';
  const card = { id: 'card', enabled: true, hwAccel: 'nvenc', workerId: worker.id, deviceKey };
  const processor = { id: 'cpu', enabled: true, hwAccel: 'none', workerId: worker.id };
  const use = (targets: object[], more: object = {}) => updateSettings({ transcoding: { mode: 'advanced', hwAccel: 'none', softwareFallback: true, targets, ...more } as any });
  use([card]);
  assert.deepEqual(await asideOf(worker), []);
  const before = Date.now();
  setAside({
    key: `worker:${worker.id}:${deviceKey}`, hwAccel: 'nvenc', deviceKey, name: 'NVIDIA GeForce RTX 4070', driverVersion: null, why: 'Generic error in an external library',
    film: path.resolve('/films/one.mkv'), reportRanAt: '2026-12-26T10:00:00.000Z', computer: 'Garage',
  });
  const [{ since, ...said }] = await asideOf(worker);
  assert.deepEqual(said, { deviceKey, name: 'NVIDIA GeForce RTX 4070', processor: true });
  assert.ok(before <= Date.parse(since) && Date.parse(since) <= Date.now() && since.endsWith('Z'), since);
  assert.deepEqual([(await asideOf(worker)).length, await asideOf(another)], [1, []]);
  const goesOn = async (...how: Parameters<typeof use>) => {
    use(...how);
    return (await asideOf(worker))[0].processor;
  };
  const off = { softwareFallback: false };
  assert.equal(await goesOn([card], off), false, 'CPU fallback is off');
  assert.equal(await goesOn([card], { mode: 'basic' }), false, 'in Basic mode it gets no films');
  assert.equal(await goesOn([card, processor], off), true, 'its processor has an entry of its own');
  assert.equal(await goesOn([card, { ...processor, enabled: false }], off), false);
  assert.equal(await goesOn([card, { ...processor, workerId: another.id }], off), false, 'that is another computer\'s');
  // The processor takes the place of a card in the list. Without that there is none to take.
  assert.deepEqual([await goesOn([]), await goesOn([{ ...card, enabled: false }]), await goesOn([{ ...card, deviceKey: 'pnp:its other card' }])], [false, false, false]);
  // A processor makes H.264 alone, so it gets nothing from an entry that leaves that out. What is said has to be what the list of entries does.
  const getsFilms = () => buildChain(getSettings().transcoding, req(), {
    ...deps(true), workerReport: reg.workerReport, workerOnline: reg.workerOnline, codecWorks: (rt, c) => workerEncoderWorks(rt.hw, c, rt.method, reg.workerReport(worker.id)), aside: (_key, rt) => deviceAside(rt),
  }).chain.some((e) => e.physicalKey === `worker:${worker.id}:cpu`);
  const only = (x: object, ...codecs: string[]) => ({ ...x, conditions: { codecs } });
  const cases: [string, object[], boolean][] = [
    ['any codec', [card], true],
    ['HEVC', [only(card, 'hevc')], false],
    ['HEVC and AV1', [only(card, 'hevc', 'av1')], false],
    ['HEVC and H.264', [only(card, 'hevc', 'h264')], true],
    ['one entry for HEVC, one for H.264', [only(card, 'hevc'), { ...only(card, 'h264'), id: 'again' }], true],
    ['its processor\'s own entry for HEVC', [card, only(processor, 'hevc')], false],
    ['its processor\'s own entry for HEVC and H.264', [card, only(processor, 'hevc', 'h264')], true],
  ];
  for (const [what, targets, expected] of cases) assert.deepEqual([await goesOn(targets), getsFilms()], [expected, expected], what);
  // Nor does it get any while its processor can't make H.264, or while it is offline: in the place of its card, and with an entry of its own.
  const both = async (expected: boolean, what: string) => {
    for (const targets of [[card], [card, processor]]) assert.deepEqual([await goesOn(targets), getsFilms()], [expected, expected], `${what}, ${targets.length} entries`);
  };
  tested({ processor: { works: false, error: 'Timed out after 20s' } });
  await both(false, 'its processor has failed its test');
  tested({ encoders: ['h264_nvenc', 'hevc_nvenc'] });
  await both(false, 'its converter has no encoder for processors');
  tested({ processor: { works: true, fps: 90 } });
  await both(true, 'its processor has passed its test');
  reg.detach(worker.id, send);
  await both(false, 'it is offline');
  assert.equal((await asideOf(worker))[0].name, 'NVIDIA GeForce RTX 4070', 'the card is named all the same');
  connect();
  await both(true, 'it is back');
  forgetCards(`worker:${worker.id}:`);
  assert.deepEqual(await asideOf(worker), []);
});

test('the server names a Windows worker\'s card by its place among all graphics cards, whatever version the worker is', async () => {
  const { TranscodeJob } = await import('../src/services/transcoder.ts');
  const card = (gpuIndex: number, deviceName: string, works: boolean, more: object = {}) => {
    const test = { works, error: null, fps: null };
    return {
      id: `nvenc:${gpuIndex}`, hwAccel: 'nvenc', label: 'NVIDIA NVENC', device: null, gpuIndex, deviceName, deviceKey: `pnp:${gpuIndex}`, ...more, available: true, works, error: null,
      encode: { h264: { ...test, encoder: 'h264_nvenc' }, hevc: { ...test, encoder: 'hevc_nvenc' }, av1: { ...test, encoder: null } },
      decode: null, tenBit: null, overlay: null, toneMapping: { path: null, tried: [] }, fps: null, recommended: false, notes: [],
    };
  };
  /** The command that a worker with these cards gets for a film on the one at `place`. */
  const sentTo = (place: number, ...methods: object[]): string[] => {
    const { worker } = reg.createWorker('Windows PC');
    const sent: any[] = [];
    const send = (m: any) => void sent.push(m);
    reg.saveReport(worker.id, reg.normaliseReport({ platform: 'win32', ffmpeg: { encoders: ['h264_nvenc', 'hevc_nvenc'] }, methods })!);
    updateSettings({ transcoding: { mode: 'advanced', softwareFallback: false, targets: [{ id: 'pc', enabled: true, hwAccel: 'nvenc', workerId: worker.id, deviceKey: `pnp:${place}` }] } as any });
    reg.attach(worker.id, { type: 'hello', version: 't', host: 'pc', platform: 'win32', arch: 'x64', ffmpegVersion: null, serverUrl: BASE }, send, () => {});
    const job = new TranscodeJob(`place-${worker.id}`, opts() as any);
    try {
      job.start(0);
      return sent.find((m) => m.type === 'job.start').args;
    } finally {
      job.stop();
      reg.detach(worker.id, send);
      reg.deleteWorker(worker.id);
      updateSettings({ transcoding: { mode: 'basic', hwAccel: 'none', targets: [], softwareFallback: true } as any });
    }
  };
  const device = (args: string[]) => args[args.indexOf('-init_hw_device') + 1];
  const GEFORCE = 'NVIDIA GeForce RTX 3060';
  // An older worker tested each with its place. The virtual display's happened to be the NVIDIA card, whose own is no card.
  const older = [card(0, 'Parsec Virtual Display Adapter', true), card(1, GEFORCE, false)];
  assert.equal(device(sentTo(0, ...older)), 'cuda=cu:0');
  assert.deepEqual(reg.normaliseReport({ platform: 'win32', ffmpeg: {}, methods: older })!.methods, older, 'its report stays as it is');
  assert.equal(device(sentTo(1, card(0, GEFORCE, true), card(1, 'NVIDIA GeForce GTX 1050', true))), 'cuda=cu:1');
  // A newer one also says NVIDIA's own number, which it puts in itself.
  const newer = [card(1, GEFORCE, true, { cudaIndex: 0 })];
  const args = sentTo(1, ...newer);
  assert.equal(device(args), 'cuda=cu:1');
  assert.equal(device(withCudaIndex(args, { methods: newer } as any)), 'cuda=cu:0');
});

test('a film that its first entry makes in H.264 is MPEG-TS and stays H.264 on every other one (never HEVC in MPEG-TS)', async () => {
  const { TranscodeJob } = await import('../src/services/transcoder.ts');
  updateSettings({ transcoding: { mode: 'advanced', softwareFallback: true, balancing: 'priority', allowHevcEncoding: true, targets: [
    // NVENC is in every build of the converter; VA-API is only in those for Linux.
    { id: 'A', enabled: true, hwAccel: 'nvenc', gpuIndex: 0, conditions: { codecs: ['h264'] } },
    { id: 'B', enabled: true, hwAccel: 'nvenc', gpuIndex: 1 },
  ] } as any });
  try {
    const job = new TranscodeJob('seg-type-test', { ...opts(), videoCodec: 'hevc' } as any);
    const { chain } = job as any;
    assert.deepEqual(chain.map((e: any) => `${e.entryId}:${e.codec}`), ['A:h264', 'B:h264', 'software:h264']);
    assert.equal(job.segmentType, 'mpegts');
    // Nor would it move to a HEVC entry if its list had one.
    chain[1] = { ...chain[1], codec: 'hevc' };
    assert.equal((job as any).nextEntry(true), 2, 'skips B (HEVC), takes the CPU');
    job.stop();
    const h264 = new TranscodeJob('seg-type-test2', opts() as any);
    assert.equal(h264.segmentType, 'mpegts', 'an H.264-only chain keeps MPEG-TS');
    h264.stop();
  } finally {
    updateSettings({ transcoding: { mode: 'basic', hwAccel: 'none', targets: [], allowHevcEncoding: false } as any });
  }
});

test('a worker\'s processor is offered without its test, but not when it failed it', async () => {
  const { TranscodeJob, workerEncoderWorks } = await import('../src/services/transcoder.ts');
  const { worker } = reg.createWorker('Old laptop');
  const send = () => {};
  reg.attach(worker.id, { type: 'hello', version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: BASE }, send, () => {});
  updateSettings({ transcoding: { mode: 'advanced', softwareFallback: true, targets: [{ id: 'laptop', enabled: true, hwAccel: 'none', deviceKey: 'cpu', workerId: worker.id }] } as any });
  /** The entry a film begins on once the worker has sent this. */
  const begins = (encoders: string[], methods: object[]) => {
    reg.saveReport(worker.id, reg.normaliseReport({ ffmpeg: { encoders }, methods })!);
    const job = new TranscodeJob('laptop-test', opts() as any);
    job.stop();
    return job.entry.entryId;
  };
  const processor = (h264: object) => ({ hwAccel: 'none', deviceKey: 'cpu', available: true, encode: { h264 } });
  try {
    assert.equal(workerEncoderWorks('none', 'h264', null, null), false, 'nothing is known of it yet');
    assert.equal(begins(['libx264'], []), 'laptop', 'not tested yet');
    assert.equal(begins(['libx264'], [processor({ works: false, skipped: true, error: 'not tested' })]), 'laptop', 'left out of the test');
    assert.equal(begins(['libx264'], [processor({ works: true })]), 'laptop');
    assert.equal(begins(['libx264'], [processor({ works: false, error: 'Illegal instruction' })]), 'software', 'failed');
    assert.equal(begins(['h264_nvenc'], []), 'software', 'its converter can\'t do it');
  } finally {
    reg.detach(worker.id, send);
    reg.deleteWorker(worker.id);
    updateSettings({ transcoding: { mode: 'basic', hwAccel: 'none', targets: [] } as any });
  }
});

/* ------------------------ the last uploads of a run ----------------------- */

const { FMP4, QUOTA_USED_UP, ask, body, cleanup, filmJob, inLibrary, listOf, play, refused, sourceFile, workerJob } = await import('./film-jobs.ts');
const { fakeConverter, sleep, until } = await import('./film-fake.ts');
const { converterSpawn } = await import('../src/services/transcoder.ts');
const { softwareTarget } = await import('../src/services/gpuSelect.ts');
const { freeSpace } = await import('../src/util/freeSpace.ts');
const { recentLogLines } = await import('../src/util/log.ts');

type Shed = Awaited<ReturnType<typeof workerJob>>;
/** A part, list or init segment that says which run made it. */
const by = (run: string) => `${run} `.padEnd(300, '.');
const END = '#EXT-X-ENDLIST\n';
const made = (w: Shed, n: number) => (w.job.segmentExists(n) ? body(w.job, n).split(' ')[0] : null);
const inFolder = (w: Shed, name: string) => fs.readFileSync(path.join(w.job.dir, name), 'utf8').split(' ')[0];
/** Uploads under way, or left behind. */
const unfinished = (w: Shed) => fs.readdirSync(w.job.dir).filter((name) => !/^(seg\d+\.(ts|m4s)|ff\.m3u8|init\d+\.mp4)$/.test(name));
/** Until the end of the test: uploads are taken for so long after a run's end, instead of 5 s. */
function graceOf(ms: number) {
  const usual = reg.uploadGrace.ms;
  cleanup.push(() => void (reg.uploadGrace.ms = usual));
  reg.uploadGrace.ms = ms;
}
/**
 * An upload that has begun to arrive; `finish` sends the rest and answers what the server says to it, `more` a piece, `drop`
 * breaks it off. `cut`: the server has done that.
 */
async function begun(w: Shed, what: Parameters<Shed['upload']>[0], content: string, run?: number) {
  const req = w.upload(what, run);
  // (Or the server would wait for it at the end of a test that has failed.)
  cleanup.push(() => req.destroy());
  const said = w.answer(req);
  said.catch(() => {});
  req.write(content.slice(0, 20));
  await sleep(50);
  let cut = false;
  req.on('error', () => (cut = true));
  return { finish: () => (req.end(content.slice(20)), said), more: () => void req.write('more'), drop: () => void req.destroy(), get cut() { return cut; } };
}
/** A run of the job (counted from 1) for as long as something of it is still taken, and what it holds of its uploads. */
const runOf = (w: Shed, n = w.starts().length) => reg.uploadAccess(w.starts()[n - 1].args.at(-1).match(/out\/([^/]+)/)[1])?.run;
const held = (run: ReturnType<typeof runOf>) => [...(run as unknown as { uploads: Set<{ chunks: Buffer[] }> }).uploads].map((u) => Buffer.concat(u.chunks).length);
/** Until the end of the test: files are written in two pieces, `ms` apart. */
function writeSlowly(ms: number) {
  const real = fs.promises.writeFile;
  cleanup.push(() => void (fs.promises.writeFile = real));
  fs.promises.writeFile = (async (file: string, data: Buffer) => {
    fs.writeFileSync(file, data.subarray(0, 150));
    await sleep(ms);
    fs.appendFileSync(file, data.subarray(150));
  }) as unknown as typeof fs.promises.writeFile;
}
/** Skip to a part far away, so that the run at work is ended; answers that request. */
async function skipTo(w: Shed, n: number) {
  const runs = w.starts().length;
  const waiting = ask(w.job, n);
  await until('the run after the skip', () => w.starts().length === runs + 1, 2000);
  return waiting;
}

test('the part that is still arriving when the worker says that its run is over: the end waits for it, also after an error', async () => {
  for (const code of [0, 1]) {
    const w = await workerJob(`Last part shed ${code}`, { durationSec: 100 });
    w.job.start(23);
    await w.put(23, by('first'));
    const last = await begun(w, 24, by('first'));
    await w.put('list', listOf({ 23: 4, 24: 4 }) + END);
    w.exit(code);
    await sleep(300);
    assert.equal(w.job.exited, false, `${code}: it is not over yet`);
    assert.equal(await last.finish(), 200);
    await until('the end', () => w.job.exited, 300);
    await ask(w.job, 24);
    await sleep(600);
    assert.deepEqual([w.first(), w.job.failed], [[23], null], `${code}: nothing is made again`);
  }
});

test('the end of a run waits for its last uploads only so long, and after an error only for those that have begun', async () => {
  graceOf(600);
  const w = await workerJob('Lost list shed');
  w.job.start(0);
  await w.put(0, by('first'));
  const t = Date.now();
  w.exit();
  // Its list never comes. (The next run follows at once: only one part is there.)
  await until('the next run', () => w.starts().length === 2, 2000);
  assert.ok(Date.now() - t >= 580, `${Date.now() - t} ms`);
  w.exit(1);
  assert.equal(w.job.exited, true, 'at once');
});

test('a last part that takes much longer to arrive than the limit: the end waits for as long as it gets on', async () => {
  graceOf(600);
  for (const code of [0, 1]) {
    const w = await workerJob(`Far shed ${code}`, { durationSec: 100 });
    w.job.start(24);
    const last = await begun(w, 24, by('first'));
    await w.put('list', listOf({ 24: 4 }) + END);
    w.exit(code);
    for (let i = 0; i < 9; i++) {
      await sleep(200);
      last.more();
    }
    assert.deepEqual([w.job.exited, await last.finish()], [false, 200], `${code}`);
    await until('the end', () => w.job.exited, 300);
    await ask(w.job, 24);
    await sleep(600);
    const { rule } = (w.job as unknown as { film: { rule: { failing: boolean } } }).film;
    assert.deepEqual([w.first(), made(w, 24), rule.failing, w.job.failed], [[24], 'first', false, null], `${code}: one run, and no failure`);
  }
});

test('an upload of a run that is over: it may take as long as it likes while it gets on, and is broken off when it stands still', async () => {
  graceOf(600);
  // The server has ended the run.
  const w = await workerJob('Crawling shed');
  w.job.start(10);
  await w.put(10, by('first'));
  await w.put('list', listOf({ 10: 4, 11: 4, 12: 4, 13: 4, 14: 4 }));
  const [slow, stalled] = [await begun(w, 11, by('first')), await begun(w, 12, by('first'))];
  const skipped = skipTo(w, 200);
  await until('the skip', () => w.starts().length === 2);
  const run = runOf(w, 1);
  assert.deepEqual(held(run), [20, 20]);
  for (let i = 0; i < 9; i++) {
    await sleep(200);
    slow.more();
    if (i === 1) assert.equal(stalled.cut, false, 'not yet');
  }
  await sleep(50);
  assert.deepEqual([slow.cut, stalled.cut, held(run)], [false, true, [20 + 9 * 4]]);
  assert.equal(await slow.finish(), 200);
  assert.equal(await w.put(13, by('first'), 1), 200, 'one that begins a moment later');
  await sleep(800);
  assert.equal(await w.put(14, by('first'), 1), 404);
  assert.deepEqual([[11, 12, 13, 14].map((n) => made(w, n)), unfinished(w)], [['first', null, 'first', null], []]);
  await w.put(200, by('second'));
  await skipped;

  // Its worker has gone, or says that it is over. Two of them stand still; the end doesn't wait for one because of the other.
  for (const gone of [true, false]) {
    const w2 = await workerJob(`Dead shed ${gone}`);
    w2.job.start(10);
    await w2.put(10, by('first'));
    await w2.put('list', listOf({ 10: 4, 11: 4, 12: 4 }) + END);
    const [a, b] = [await begun(w2, 11, by('first')), await begun(w2, 12, by('first'))];
    const over = runOf(w2);
    if (gone) reg.onWorkerMessage(w2.worker.id, { type: 'job.error', jobId: w2.starts()[0].jobId, message: 'the worker disconnected' });
    else w2.exit();
    for (let i = 0; i < 5; i++) {
      await sleep(200);
      a.more();
    }
    assert.deepEqual([a.cut, b.cut, held(over).length], [false, true, 1], `gone: ${gone}`);
    if (!gone) assert.equal(w2.job.exited, false);
    await until('the other one to be broken off', () => a.cut, 1500);
    await sleep(50);
    assert.deepEqual([held(over), [11, 12].map((n) => made(w2, n)), unfinished(w2), runOf(w2, 1)], [[], [null, null], [], undefined], `gone: ${gone}`);
  }
});

test('an upload that stands still when its run is ended, after longer than the limit, is broken off then', async () => {
  graceOf(600);
  const w = await workerJob('Sleeping shed');
  w.job.start(10);
  await w.put(10, by('first'));
  await w.put('list', listOf({ 10: 4, 11: 4 }));
  await ask(w.job, 10);
  const stalled = await begun(w, 11, by('first'));
  await sleep(900);
  assert.equal(stalled.cut, false, 'not while its run is at work');
  void skipTo(w, 200).catch(() => {});
  await until('the skip', () => w.starts().length === 2);
  await until('it to be broken off', () => stalled.cut, 400);
});

test('a part that nobody wants any more while it is still arriving: what has come is let go at once, and the rest isn\'t kept', async () => {
  const w = await workerJob('Unwanted shed');
  w.job.start(10);
  await w.put(10, by('first'));
  // Part 12 was cut short.
  await w.put('list', listOf({ 10: 4, 11: 4, 12: 1.2 }));
  const [wanted, short] = [await begun(w, 11, by('first')), await begun(w, 12, by('first'))];
  const run = runOf(w);
  assert.deepEqual(held(run), [20, 20]);
  void skipTo(w, 200).catch(() => {});
  await until('the skip', () => w.starts().length === 2);
  await sleep(20);
  assert.deepEqual(held(run), [20, 0]);
  for (const u of [wanted, short]) u.more();
  await sleep(50);
  assert.deepEqual(held(run), [24, 0]);
  assert.deepEqual([await wanted.finish(), await short.finish()], [200, 200]);
  assert.deepEqual([[11, 12].map((n) => made(w, n)), unfinished(w), held(run)], [['first', null], [], []]);
});

test('parts that arrive long after the list that has them: the run isn\'t ended before they are here, and they are no gap', async () => {
  // It has come to a finished part.
  const w = await workerJob('Slow shed');
  w.job.start(20);
  for (const n of [20, 21]) await w.put(n, by('first'));
  await w.put('list', listOf({ 20: 4, 21: 4 }));
  await ask(w.job, 20);
  const back = skipTo(w, 17);
  await until('the second run', () => w.starts().length === 2);
  await w.put(17, by('second'));
  await back;
  await w.put(18, by('second'));
  const last = await begun(w, 19, by('second'));
  await w.put('list', listOf({ 17: 4, 18: 4, 19: 4, 20: 4 }));
  const waiting = ask(w.job, 19);
  await sleep(1800);
  assert.deepEqual([w.first(), w.killed()], [[20, 17], 1], 'the second run is still at work');
  assert.equal(await last.finish(), 200);
  await waiting;
  await until('its end', () => w.killed() === 2, 1000);
  await sleep(1300);
  // (And on after the finished part.)
  assert.deepEqual([w.first(), made(w, 19)], [[20, 17, 22], 'second']);

  // It has made the film's last part. Its worker says so, or goes on because the file is longer than it says.
  for (const exits of [true, false]) {
    const w2 = await workerJob(`Slow end shed ${exits}`, { durationSec: 100 });
    w2.job.start(21);
    await w2.put(21, by('first'));
    const [a, b] = [await begun(w2, 22, by('first')), await begun(w2, 23, by('first'))];
    await w2.put(24, by('first'));
    await w2.put('list', listOf({ 21: 4, 22: 4, 23: 4, 24: 4 }) + (exits ? END : ''));
    if (exits) w2.exit();
    const next = ask(w2.job, 22);
    await sleep(1800);
    assert.deepEqual([w2.first(), w2.killed(), w2.job.exited], [[21], 0, false]);
    assert.deepEqual([await b.finish(), await a.finish()], [200, 200]);
    await next;
    await until('its end', () => w2.job.exited, 1000);
    await sleep(1300);
    assert.deepEqual([w2.first(), [22, 23].map((n) => made(w2, n))], [[21], ['first', 'first']]);
  }
});

test('a part that stops arriving: it is waited for only so long, then it is made again; one whose upload breaks off, after a second', async () => {
  graceOf(600);
  for (const breaks of [false, true]) {
    const w = await workerJob(`Stalled shed ${breaks}`);
    w.job.start(10);
    await w.put(10, by('first'));
    await ask(w.job, 10);
    const stalled = await begun(w, 11, by('first'));
    await w.put(12, by('first'));
    await w.put('list', listOf({ 10: 4, 11: 4, 12: 4 }));
    // It gets on for longer than the limit, and then no more.
    for (let i = 0; i < 4; i++) {
      await sleep(400);
      stalled.more();
    }
    const t = Date.now();
    if (breaks) stalled.drop();
    await until('the run that makes it again', () => w.starts().length === 2, 4000);
    const ms = Date.now() - t;
    // The gap lasts a second, seen by looks half a second apart; before that, the limit.
    assert.ok(ms > (breaks ? 900 : 1500) && ms < (breaks ? 2500 : 3100), `${ms} ms`);
    assert.deepEqual(w.first(), [10, 11]);
  }
});

test('a film\'s run that has ended: its last parts are kept for a while, and its address is good for nothing else', async () => {
  graceOf(700);
  const w = await workerJob('Late shed');
  w.job.start(10);
  await w.put(10, by('first'));
  await w.put('list', listOf({ 10: 4, 11: 4, 12: 4, 13: 4 }));
  const { args } = w.starts()[0];
  const ask1 = async (url: string, method: string) => (await (await fetch(url, { method })).json() as { message?: string }).message ?? 'done';
  const media = () => ask1(args[args.indexOf('-i') + 1], 'GET');
  const remove = (n: number) => ask1(args[args.indexOf('-hls_segment_filename') + 1].replace('%d', String(n)), 'DELETE');
  assert.deepEqual([await media(), await remove(9)], ['File is missing from disk', 'done']);
  const underWay = await begun(w, 11, by('first'));
  const skipped = skipTo(w, 200);
  await until('the skip', () => w.starts().length === 2);
  assert.deepEqual([await media(), await remove(10)], ['No such job', 'No such job']);
  assert.equal(reg.listWorkers().find((x) => x.id === w.worker.id)!.activeJobs, 1, 'only the run at work');
  assert.equal(await underWay.finish(), 200);
  assert.equal(await w.put(12, by('first'), 1), 200, 'begun after the end');
  // (Looked at every tenth of the limit.)
  await sleep(900);
  assert.equal(await w.put(13, by('first'), 1), 404, 'too late');
  await w.put(200, by('second'));
  await skipped;
  // Nothing that is there is made again.
  await play(w.job, 10, 12);
  assert.deepEqual([[10, 11, 12, 13].map((n) => made(w, n)), w.first()], [['first', 'first', 'first', null], [10, 200]]);
});

test('a part that is there already stays as it is, whoever sends it again', async () => {
  const w = await workerJob('Twice shed');
  w.job.start(20);
  await w.put(20, by('first'));
  await w.put('list', listOf({ 20: 4 }));
  await ask(w.job, 20);
  assert.equal(await w.put(20, by('again')), 200);
  assert.equal(made(w, 20), 'first');

  // The server ends the second run when it comes to part 20. The worker has gone on with that one meanwhile.
  const waiting = skipTo(w, 17);
  await until('the second run', () => w.starts().length === 2);
  for (const n of [17, 18]) await w.put(n, by('second'));
  const next = await begun(w, 20, by('second'));
  await w.put('list', listOf({ 17: 4, 18: 4, 19: 4 }));
  await w.put(19, by('second'));
  await waiting;
  await until('its end', () => w.killed() === 2, 2000);
  assert.equal(await next.finish(), 200);
  await sleep(100);
  assert.deepEqual([[17, 18, 19, 20].map((n) => made(w, n)), unfinished(w)], [['second', 'second', 'second', 'first'], []]);
});

test('a late part that nobody can judge, or that was cut short, is thrown away', async () => {
  const w = await workerJob('Doubtful shed');
  w.job.start(10);
  await w.put(10, by('first'));
  await w.put('list', listOf({ 10: 4, 11: 4, 12: 1.2 }));
  const skipped = skipTo(w, 200);
  await until('the skip', () => w.starts().length === 2);
  // 12 is short, 13 isn't in its list. (That would say so now, but nobody reads the list of an old run any more.)
  assert.equal(await w.put('list', listOf({ 10: 4, 11: 4, 12: 4, 13: 4 }), 1), 200);
  for (const n of [12, 13, 11]) assert.equal(await w.put(n, by('first'), 1), 200);
  assert.deepEqual([[11, 12, 13].map((n) => made(w, n)), unfinished(w)], [['first', null, null], []]);
  await w.put(200, by('second'));
  await skipped;
});

test('the list and the init segment of a run that has ended never take the place of the present one\'s', async () => {
  const w = await workerJob('Two lists shed', FMP4);
  const name = (n: number) => `seg${n}.m4s`;
  w.job.start(10);
  await w.put('init', by('first'));
  await w.put(10, by('first'));
  await w.put('list', listOf({ 10: 4 }));
  const [list, init] = [await begun(w, 'list', by('first')), await begun(w, 'init', by('first'))];
  const skipped = skipTo(w, 200);
  await until('the skip', () => w.starts().length === 2);
  for (const what of ['list', 'init'] as const) assert.equal(await w.put(what, by('first'), 1), 200);
  assert.deepEqual(fs.readdirSync(w.job.dir).sort(), ['init1.mp4', name(10)], 'nothing of the second run yet');
  for (const what of ['list', 'init'] as const) await w.put(what, by('second'));
  assert.deepEqual([await list.finish(), await init.finish()], [200, 200]);
  assert.deepEqual([inFolder(w, 'ff.m3u8'), inFolder(w, 'init1.mp4'), inFolder(w, 'init2.mp4'), unfinished(w)], ['second', 'first', 'second', []]);
  // The present run's are always written.
  await w.put('list', by('third'));
  await w.put('init', by('third'));
  assert.deepEqual([inFolder(w, 'ff.m3u8'), inFolder(w, 'init2.mp4')], ['third', 'third']);
  await w.put(200, by('second'));
  await skipped;
});

test('a late part of a film that has moved on to another converter is thrown away', async () => {
  const w = await workerJob('First shed');
  const { chain } = w.job as unknown as { chain: object[] };
  chain.push({ ...chain[0], entryId: 'other', label: 'The other way' });
  w.job.start(10);
  await w.put(10, by('first'));
  await w.put('list', listOf({ 10: 4, 11: 4, 12: 4 }));
  const late = await begun(w, 11, by('first'));
  // Its worker goes away in the middle of it, or so it seems.
  reg.onWorkerMessage(w.worker.id, { type: 'job.error', jobId: w.starts()[0].jobId, message: 'the worker disconnected' });
  await until('the run after it', () => w.starts().length === 2);
  assert.deepEqual([await late.finish(), await w.put(12, by('first'), 1)], [200, 200]);
  assert.deepEqual([w.first(), made(w, 11), made(w, 12), unfinished(w)], [[10, 11], null, null, []]);
  await w.put(11, by('second'));
  await ask(w.job, 11);
  assert.equal(made(w, 11), 'second');
});

test('late parts of a job that was stopped: nothing is written, its folder is not made again, and nothing of its runs is left', async () => {
  const w = await workerJob('Stopped shed');
  w.job.start(10);
  await w.put(10, by('first'));
  await w.put('list', listOf({ 10: 4, 11: 4, 12: 4, 13: 4 }));
  // (Then the run at work is no longer about to make part 11.)
  await ask(w.job, 10);
  const underWay = await begun(w, 12, by('first'));
  // This one is here in full, and is being written.
  writeSlowly(300);
  const late = w.put(11, by('first'));
  await until('it to be written', () => unfinished(w).length === 1);
  const run = runOf(w);
  w.job.stop();
  assert.equal(runOf(w), undefined, 'its address goes at once');
  await until('the other one to be broken off', () => underWay.cut, 1000);
  assert.equal(await w.put(13, by('first')), 404);
  assert.equal(await late, 200);
  assert.deepEqual([fs.readdirSync(w.job.dir).sort(), held(run)], [['ff.m3u8', 'seg10.ts'], []]);
  await until('the folder to go', () => !fs.existsSync(w.job.dir), 4000);
  assert.equal(await w.put(13, by('first')), 404);
  assert.equal(fs.existsSync(w.job.dir), false);

  // The run before the last one still had its address, too.
  const w2 = await workerJob('Stopped twice shed');
  w2.job.start(10);
  await w2.put(10, by('first'));
  await w2.put('list', listOf({ 10: 4, 11: 4, 12: 4 }));
  const uploads = [await begun(w2, 11, by('first'))];
  void skipTo(w2, 200).catch(() => {});
  await until('the skip', () => w2.starts().length === 2);
  uploads.push(await begun(w2, 200, by('second')));
  w2.job.stop();
  assert.deepEqual([runOf(w2, 1), runOf(w2, 2)], [undefined, undefined]);
  await until('both to be broken off', () => uploads.every((u) => u.cut), 1000);
  assert.deepEqual([await w2.put(12, by('first'), 1), await w2.put(201, by('second'))], [404, 404]);

  // A job that isn't a film.
  const w3 = await workerJob('Stopped endless shed', { durationSec: null });
  w3.job.start(0);
  const other = await begun(w3, 0, by('first'));
  w3.job.stop();
  await until('it to be broken off', () => other.cut, 1000);
});

test('a computer that is removed: its line is cut, its run ends and its addresses give and take nothing more, at once', async () => {
  const input = inLibrary(sourceFile());
  // More than the connections hold.
  fs.truncateSync(input, 64 * 1024 * 1024);
  const w = await workerJob('Sold shed', { input });
  w.job.start(0);
  const { args } = w.starts()[0];
  let film: http.IncomingMessage | undefined;
  const complete = new Promise<boolean>((resolve, reject) => {
    const req = http.get(args[args.indexOf('-i') + 1], (res) => {
      res.on('error', () => {}).on('close', () => resolve(res.complete)).once('data', () => (film = res.pause()));
    }).on('error', reject);
    // (Or the server would wait for it at the end of a test that has failed.)
    cleanup.push(() => req.destroy());
  });
  await until('the film to arrive there', () => !!film);
  assert.equal(film!.statusCode, 200);
  const underWay = await begun(w, 0, by('late'));
  const run = runOf(w)!;

  assert.equal(reg.deleteWorker(w.worker.id), true);
  assert.deepEqual(w.closes, [true]);
  assert.equal(reg.workerOnline(w.worker.id), false);
  assert.equal(run.exited, true);
  assert.deepEqual([await w.put(0, 'late', 1), await w.read()], [404, 404]);
  film!.resume();
  assert.equal(await complete, false, 'what is being sent then breaks off');
  assert.equal(run.sourceLost, false, 'and nothing is wrong with the film');
  await until('what is being received to break off', () => underWay.cut, 1000);
  assert.deepEqual([made(w, 0), held(run)], [null, []]);
});

test('a film of a computer that is removed goes on with the next machine, and with nothing else of that computer', async () => {
  const w = await workerJob('Given away shed');
  const next = await workerJob('Next shed');
  const chainOf = (x: Shed) => (x.job as unknown as { chain: object[] }).chain;
  chainOf(w).push({ ...chainOf(w)[0], entryId: 'other', label: 'Its other card' }, chainOf(next)[0]);
  w.job.start(10);
  await w.put(10, by('first'));
  await w.put('list', listOf({ 10: 4 }));
  reg.deleteWorker(w.worker.id);
  await until('the run after it', () => next.starts().length === 1);
  assert.deepEqual([w.first(), next.first()], [[10], [11]]);
  await next.put(11, by('second'));
  await ask(w.job, 11);
  assert.equal(made(w, 11), 'second');
});

test('a computer is removed as a whole, also when one of its conversions can\'t go on elsewhere because of an error', async () => {
  // (Without a length it isn't a film with a fixed place for each part: that one doesn't go on when a converter can't be started.)
  const w = await workerJob('Moved out shed', { durationSec: null });
  const second = filmJob();
  const { chain } = w.job as unknown as { chain: object[] };
  Object.assign(second, { chain: [...chain] });
  chain.push(softwareTarget());
  converterSpawn.run = () => {
    throw Object.assign(new Error('spawn EBUSY'), { code: 'EBUSY' });
  };
  w.job.start(0);
  second.start(0);
  const underWay = [await begun(w, 0, by('late'), 1), await begun(w, 0, by('late'), 2)];
  const runs = [runOf(w, 1)!, runOf(w, 2)!];

  assert.equal(reg.deleteWorker(w.worker.id), true);
  assert.deepEqual([w.closes, reg.workerOnline(w.worker.id)], [[true], false]);
  assert.deepEqual(runs.map((run) => run.exited), [true, true]);
  assert.deepEqual([await w.put(1, 'late', 1), await w.put(1, 'late', 2)], [404, 404]);
  await until('what is being received to break off', () => underWay.every((u) => u.cut), 1000);
  assert.equal(recentLogLines(50).filter((l) => /Moved out shed.*spawn EBUSY/.test(l)).length, 1, 'the error is in the log');
});

test('a film that is being opened when its computer is removed isn\'t sent', async () => {
  const input = inLibrary(sourceFile());
  const w = await workerJob('Slow disk shed', { input });
  w.job.start(0);
  assert.equal(await w.read(), 206);
  // The disk takes its time to say that the film is there.
  const real = fs.promises.stat;
  cleanup.push(() => void (fs.promises.stat = real));
  let asked = false;
  fs.promises.stat = (async (file: string) => {
    if (path.basename(file) === path.basename(input)) {
      asked = true;
      await sleep(200);
    }
    return real(file);
  }) as unknown as typeof fs.promises.stat;
  const answer = w.read();
  await until('the disk to be asked', () => asked);
  reg.deleteWorker(w.worker.id);
  assert.equal(await answer, 404);
});

test('a late part in the way of the run at work is thrown away, so that the run needn\'t stop there; the one it is making is kept', async () => {
  const w = await workerJob('Skip back shed');
  w.job.start(100);
  await w.put('list', listOf({ 100: 4 }));
  const late = await begun(w, 100, by('first'));
  const back = skipTo(w, 97);
  await until('the skip', () => w.starts().length === 2);
  assert.equal(await late.finish(), 200);
  for (const n of [97, 98]) await w.put(n, by('second'));
  await back;
  await ask(w.job, 98);
  await sleep(1300);
  await w.put(99, by('second'));
  await w.put(100, by('second'));
  await ask(w.job, 100);
  assert.deepEqual([w.first(), made(w, 100)], [[100, 97], 'second']);

  // From 100 on once more, while that part of the second run is on its way.
  const w2 = await workerJob('Same place shed');
  w2.job.start(98);
  await w2.put(98, by('first'));
  await w2.put('list', listOf({ 98: 4, 99: 4, 100: 4 }));
  const same = await begun(w2, 100, by('first'));
  const away = skipTo(w2, 300);
  await until('the skip', () => w2.starts().length === 2);
  void away.catch(() => {});
  await sleep(550);
  const waiting = skipTo(w2, 100);
  await until('the way back', () => w2.starts().length === 3);
  assert.equal(await same.finish(), 200);
  await waiting;
  assert.equal(await w2.put(100, by('third')), 200);
  await w2.put(101, by('third'));
  await ask(w2.job, 101);
  await sleep(1300);
  assert.deepEqual([w2.first(), made(w2, 100), made(w2, 101)], [[98, 300, 100], 'first', 'third']);
});

test('two uploads of the same part at the same time, of the last run and the present one: the first to arrive stays, whole', async () => {
  const w = await workerJob('Side by side shed');
  w.job.start(10);
  await w.put('list', listOf({ 10: 4 }));
  const late = await begun(w, 10, by('first'));
  const away = skipTo(w, 300);
  void away.catch(() => {});
  await until('the skip', () => w.starts().length === 2);
  await sleep(550);
  const waiting = skipTo(w, 10);
  await until('the way back', () => w.starts().length === 3);
  const present = await begun(w, 10, by('third'));
  // The two are written by turns.
  writeSlowly(100);
  assert.deepEqual(await Promise.all([late.finish(), present.finish()]), [200, 200]);
  await waiting;
  assert.deepEqual([made(w, 10), fs.readFileSync(w.job.segmentPath(10)).length, unfinished(w)], ['first', 300, []]);
});

/** Put a worker's film on these cards there, in this order. */
function onCards(w: Shed, ...cards: { hw: string; codec: string; [more: string]: unknown }[]) {
  const job = w.job as unknown as { chain: object[] };
  const [processor] = job.chain;
  const [{ hw, codec }] = cards;
  Object.assign(job, { chain: cards.map((card) => ({ ...processor, ...card })), hw, codec });
}
/** The runs of a worker, each one failing, until there have been so many: what `of` says about each. */
async function failing<T>(w: Shed, runs: number, of: (args: string[]) => T): Promise<T[]> {
  const seen: T[] = [];
  for (let run = 1; run <= runs; run++) {
    await until(`run ${run}`, () => w.starts().length === run);
    seen.push(of(w.starts()[run - 1].args));
    w.say('Error while opening encoder\n');
    w.exit(1);
  }
  return seen;
}
const encoderOf = (args: string[]) => args[args.indexOf('-c:v') + 1];
/** The way a run does its work: which card, and what of the work is done there. */
const wayOf = (w: Shed) => (args: string[]) => {
  const { toneMap, toneMapAlgorithm, subtitleOverlay } = w.job.info!;
  return [
    w.job.entry.entryId, encoderOf(args), ...(toneMap ? [`${toneMap} ${toneMapAlgorithm}`] : []),
    ...(subtitleOverlay ? [`subtitles ${subtitleOverlay}`] : []), `decoding ${args.includes('-hwaccel') ? 'gpu' : 'cpu'}`,
  ].join(', ');
};
const works = { works: true, error: null, fps: 100 };

test('how many threads the converter may have is set for this server\'s processor alone', async () => {
  const { threads } = getSettings().transcoding;
  cleanup.push(() => void updateSettings({ transcoding: { threads } as any }));
  updateSettings({ transcoding: { threads: 3 } as any });
  const threadsOf = (args: string[]) => (args.includes('-threads') ? args[args.indexOf('-threads') + 1] : null);
  const w = await workerJob('Eight cores');
  w.job.start(0);
  assert.deepEqual([encoderOf(w.starts()[0].args), threadsOf(w.starts()[0].args)], ['libx264', null]);
  const fake = fakeConverter();
  const job = filmJob();
  job.start(0);
  await ask(job, 0);
  assert.deepEqual([encoderOf(fake.runs[0].args), threadsOf(fake.runs[0].args)], ['libx264', '3']);
});

test('HEVC that fails on a worker is made in H.264 there, whatever this server can make', async () => {
  const w = await workerJob('Mac shed', { ...FMP4, videoCodec: 'hevc' });
  onCards(w, { hw: 'videotoolbox', codec: 'hevc' });
  w.job.start(0);
  const encoders = await failing(w, 2, encoderOf);
  await until('the third run', () => w.starts().length === 3);
  encoders.push(encoderOf(w.starts()[2].args));
  // (The second one reads the film with the processor.)
  assert.deepEqual(encoders, ['hevc_videotoolbox', 'hevc_videotoolbox', 'h264_videotoolbox']);
  const waiting = ask(w.job, 0);
  await w.put('init', by('third'));
  await w.put(0, by('third'));
  await waiting;
  assert.equal(w.job.info!.videoCodec, 'h264_videotoolbox');
});

test('the ways that are tried on one card, and all of them again on the next one', async () => {
  const usual = getSettings().transcoding.toneMapAlgorithm;
  cleanup.push(() => updateSettings({ transcoding: { toneMapAlgorithm: usual } as any }));
  updateSettings({ transcoding: { toneMapAlgorithm: 'reinhard' } as any });
  for (const burnSubtitle of [{ kind: 'embedded-image' as const, streamIndex: 3 }, null]) {
    const w = await workerJob(`Workshop ${burnSubtitle ? 'with' : 'without'} subtitles`, { ...FMP4, videoCodec: 'hevc', sourceCodec: 'hevc', hdr: true, toneMap: true, sourceWidth: 1920, burnSubtitle });
    reg.saveReport(w.worker.id, reg.normaliseReport({ ffmpeg: { filters: ['overlay_cuda', 'tonemap_cuda', 'zscale', 'tonemap'] }, methods: [] })!);
    const card = { hw: 'nvenc', codec: 'hevc', method: { encode: { h264: works, hevc: works }, overlay: works, toneMapping: { path: 'cuda', tried: [] } } };
    onCards(w, { ...card, entryId: 'one', label: 'Card one' }, { ...card, entryId: 'two', label: 'Card two' });
    w.job.start(0);
    const ways = await failing(w, 12, wayOf(w));
    const subtitles = (where: string) => (burnSubtitle ? `subtitles ${where}, ` : '');
    assert.deepEqual(ways, ['one', 'two'].flatMap((name) => [
      `${name}, hevc_nvenc, cuda reinhard, ${subtitles('gpu')}decoding gpu`,
      `${name}, hevc_nvenc, cuda bt2390, ${subtitles('gpu')}decoding gpu`,
      // (With subtitles that is their step: burned in on the CPU, they take tone mapping along.)
      `${name}, hevc_nvenc, software hable, ${subtitles('cpu')}decoding gpu`,
      `${name}, hevc_nvenc, software hable, ${subtitles('cpu')}decoding cpu`,
      // What failed was perhaps only HEVC: its decoder is tried again.
      `${name}, h264_nvenc, software hable, ${subtitles('cpu')}decoding gpu`,
      `${name}, h264_nvenc, software hable, ${subtitles('cpu')}decoding cpu`,
    ]));
    assert.equal(w.starts().length, 12, 'and then there is nothing left to try');
  }
});

test('a card that is known not to read a film isn\'t asked to with H.264 either', async () => {
  const w = await workerJob('Old card shed', { ...FMP4, videoCodec: 'hevc' });
  const card = { hw: 'nvenc', codec: 'hevc' };
  onCards(w, { ...card, entryId: 'one', label: 'Card one' }, { ...card, entryId: 'two', label: 'Card two', cpuDecode: true });
  w.job.start(0);
  assert.deepEqual(await failing(w, 6, wayOf(w)), [
    'one, hevc_nvenc, decoding gpu', 'one, hevc_nvenc, decoding cpu', 'one, h264_nvenc, decoding gpu', 'one, h264_nvenc, decoding cpu',
    'two, hevc_nvenc, decoding cpu', 'two, h264_nvenc, decoding cpu',
  ]);
  assert.equal(w.starts().length, 6);
});

test('tone mapping on the CPU is a step of its own whatever system the worker and this server have', async () => {
  const w = await workerJob('Linux shed', { sourceCodec: 'hevc', hdr: true, toneMap: true });
  reg.saveReport(w.worker.id, reg.normaliseReport({ platform: 'linux', ffmpeg: { filters: ['tonemap_vaapi', 'zscale', 'tonemap'] }, methods: [] })!);
  onCards(w, { hw: 'qsv', codec: 'h264', entryId: 'card', method: { encode: { h264: works }, toneMapping: { path: 'vaapi', tried: [] } } });
  // (On Windows no Quick Sync card tone-maps with VA-API.)
  const { platform } = process;
  cleanup.push(() => void Object.defineProperty(process, 'platform', { value: platform }));
  Object.defineProperty(process, 'platform', { value: 'win32' });
  w.job.start(0);
  assert.deepEqual(await failing(w, 3, wayOf(w)), ['card, h264_qsv, vaapi null, decoding gpu', 'card, h264_qsv, software hable, decoding gpu', 'card, h264_qsv, software hable, decoding cpu']);
});

test('a film on a worker: the session says which computer converts it', async () => {
  const { mediaDetails, withJob } = await import('../src/services/sessionDetails.ts');
  const details = mediaDetails({
    platform: 'web', local: true, media: { container: 'matroska', bitrate: 9000, width: 1920, height: 1080, videoCodec: 'h264', hdr: false } as any,
    isAudioOnly: false, method: 'transcode', videoCopy: false, audioCopy: false, audio: null, audioPlan: null, reasons: [], adaptive: false, burnSub: null,
  });
  cleanup.push(() => updateSettings({ transcoding: { mode: 'basic' } as any }));
  for (const mode of ['basic', 'advanced']) {
    updateSettings({ transcoding: { mode } as any });
    const w = await workerJob('Garage');
    const attic = await workerJob('Attic');
    const chainOf = (x: Shed) => (x.job as unknown as { chain: object[] }).chain;
    chainOf(w).push(chainOf(attic)[0], softwareTarget());
    const here = fakeConverter();
    /** What the dashboard is told by itself, not only when it asks. */
    const told: (string | undefined)[] = [];
    w.job.onInfoChange = () => void told.push(w.job.info!.computer);
    const says = () => withJob(details, w.job.info, null).video!.notes.filter((n) => /^(Converted by|Transcoding entry)/.test(n));
    // (Only a list has entries, and there the line about the computer comes too.)
    const expected = (name: string) => [`Converted by ${name}`, ...(mode === 'advanced' ? [`Transcoding entry: ${name}`] : [])];

    w.job.start(0);
    assert.equal(w.job.info!.computer, 'Garage');
    assert.deepEqual(says(), expected('Garage'), mode);
    assert.deepEqual(told, []);
    // It fails there, and goes on at another computer, then at this server.
    w.say('Error while opening encoder\n');
    w.exit(1);
    await until('the run in the attic', () => attic.starts().length === 1);
    assert.deepEqual(says(), expected('Attic'), mode);
    assert.deepEqual(told, ['Attic']);
    attic.say('Error while opening encoder\n');
    attic.exit(1);
    await until('the run here', () => here.runs.length === 1);
    assert.equal('computer' in w.job.info!, false);
    assert.deepEqual(says(), [], mode);
    assert.deepEqual(told, ['Attic', undefined]);
  }
});

test('other jobs than films: the end waits for nothing, a later upload is refused, and a part is written again', async () => {
  // (Without a length it isn't a film with a fixed place for each part.)
  const w = await workerJob('Endless shed', { durationSec: null });
  w.job.start(0);
  await w.put(0, by('first'));
  await w.put(0, by('again'));
  assert.equal(made(w, 0), 'again');
  const late = await begun(w, 1, by('first'));
  w.exit();
  assert.equal(w.job.exited, true, 'at once');
  assert.equal(await w.put(2, by('first')), 404);
  assert.equal(await late.finish(), 200);
  assert.deepEqual([made(w, 1), made(w, 2)], ['first', null]);

  // One that stands still is broken off all the same.
  graceOf(600);
  const w2 = await workerJob('Endless dead shed', { durationSec: null });
  w2.job.start(0);
  const stalled = await begun(w2, 0, by('first'));
  w2.exit(1);
  await until('it to be broken off', () => stalled.cut, 1500);
  assert.deepEqual([made(w2, 0), unfinished(w2)], [null, []]);
});

test('a list and a stream header have a limit of their own, far above any real one; a part may be larger', async () => {
  const w = await workerJob('Large files shed', FMP4);
  w.job.start(10);
  const large = 'x'.repeat(4 * 1024 * 1024 + 1);
  await w.put('init', 'header');
  await w.put('list', listOf({ 10: 4 }));
  // (The server breaks off what is too large, so there may be no answer.)
  for (const what of ['list', 'init'] as const) assert.notEqual(await w.put(what, large).catch(() => 'broken off'), 200, what);
  const files = () => fs.readdirSync(w.job.dir).map((name) => [name, fs.statSync(path.join(w.job.dir, name)).size]).sort();
  assert.deepEqual(files(), [['ff.m3u8', listOf({ 10: 4 }).length], ['init1.mp4', 6]], 'those that are there stay');
  assert.equal(await w.put(10, large), 200);
  assert.equal(fs.statSync(w.job.segmentPath(10)).size, large.length);
});

test('an upload for which the disk has no room: 507, nothing is left of it, and no new run before there is room', async () => {
  let free = 0;
  const usual = freeSpace.bytes;
  cleanup.push(() => void (freeSpace.bytes = usual));
  freeSpace.bytes = () => free;
  for (const why of [{ code: 'ENOSPC' }, QUOTA_USED_UP]) {
    free = 0;
    const w = await workerJob(`Full shed ${why.code}`);
    const real = fs.promises.writeFile;
    const again = () => void (fs.promises.writeFile = real);
    cleanup.push(again);
    fs.promises.writeFile = (async (file: string, data: Buffer) => {
      fs.writeFileSync(file, data.subarray(0, 100));
      throw Object.assign(new Error('the upload can\'t be written'), why);
    }) as unknown as typeof fs.promises.writeFile;
    w.job.start(5);
    const asked = refused(w.job, 5, 503, 'segment_disk_full');
    assert.equal(await w.put(5, by('first')), 507);
    await asked;
    assert.deepEqual(fs.readdirSync(w.job.dir), []);
    await sleep(700);
    assert.equal(w.starts().length, 1);
    again();
    free = 1024 ** 3;
    const waiting = ask(w.job, 5);
    await until('the next run', () => w.starts().length === 2, 1500);
    assert.equal(await w.put(5, by('second')), 200);
    await waiting;
    assert.equal(made(w, 5), 'second');
    w.job.stop();
  }
});

test('a worker\'s film stays with its converter when an upload had no room, also when there seems to be room by then', async () => {
  freeSpace.bytes = () => 1024 ** 4;
  for (const why of [{ code: 'ENOSPC' }, QUOTA_USED_UP]) {
    const w = await workerJob(`Quota shed ${why.code}`);
    const job = w.job as unknown as { chain: { entryId: string }[]; entry: { entryId: string } };
    job.chain.push({ ...job.chain[0], entryId: 'other', label: 'The other way' });
    const real = fs.promises.writeFile;
    const again = () => void (fs.promises.writeFile = real);
    cleanup.push(again);
    fs.promises.writeFile = (() => Promise.reject(Object.assign(new Error('the upload can\'t be written'), why))) as unknown as typeof fs.promises.writeFile;
    w.job.start(5);
    const waiting = ask(w.job, 5);
    assert.equal(await w.put(5, by('first')), 507);
    w.say('Error writing trailer: Input/output error');
    w.exit(1);
    again();
    await until('the next run', () => w.starts().length === 2, 2500);
    assert.equal(await w.put(5, by('second')), 200);
    await waiting;
    assert.deepEqual([job.entry.entryId, w.job.info!.hwFallback ?? null, w.first(), made(w, 5)], [job.chain[0].entryId, null, [5, 5], 'second']);
    w.job.stop();
  }
});

/* ------------------- runs that outlive their worker's line ------------------ */

/** What stands here for the converter that a job has on its worker. */
const procOf = (job: object) => (job as { proc: InstanceType<typeof reg.RemoteProcess> }).proc;
/** The log's lines about a run that match. */
const saidOf = (run: { job: string }, what: RegExp) => recentLogLines(5000).filter((l) => l.includes(run.job) && what.test(l)).length;

test('a worker that names its runs when it comes back keeps them, and hears which to pause and which to end', async () => {
  const w = await workerJob('Garage', {}, { runs: [] });
  w.job.start(0);
  const { jobId } = w.starts()[0], run = (w.job as any).proc;
  w.leaves();
  assert.deepEqual([run.exited, run.away, reg.workerOnline(w.worker.id)], [false, 'line', false]);
  run.kill('SIGSTOP');
  w.returns([jobId, 'gone.7']);
  assert.deepEqual(w.welcomes().at(-1).runs, [{ jobId, do: 'pause' }, { jobId: 'gone.7', do: 'end' }]);
  assert.equal(run.away, null);
});

test('a run says when its worker has gone and when it is back, and the worker hears what its film wants by then', async () => {
  const w = await workerJob('Coming and going shed', {}, { runs: [] });
  w.job.start(0);
  const run = procOf(w.job);
  const seen: unknown[] = [];
  run.on('line', () => seen.push(run.away));
  run.on('exit', () => seen.push('exit'));
  run.kill('SIGSTOP');
  w.leaves();
  w.returns();
  w.leaves();
  // What it is told while nobody hears it.
  for (const signal of ['SIGCONT', 'SIGSTOP', 'SIGCONT'] as const) run.kill(signal);
  w.returns();
  assert.deepEqual(seen, ['line', null, 'line', null]);
  assert.deepEqual(w.welcomes().map((m) => m.runs.map((r: { do: string }) => r.do)), [[], ['pause'], ['keep']]);
  assert.deepEqual(w.signals(), ['SIGSTOP'], 'the answer says it all');
  assert.deepEqual([/its worker is away \(the line is gone\)/, /its worker is back/].map((what) => saidOf(run, what)), [2, 2]);
});

test('a run that its worker no longer has: over well when all of it is here, lost otherwise', async () => {
  for (const whole of [true, false]) {
    const w = await workerJob(`Tidied shed ${whole}`, {}, { runs: [] });
    w.job.start(0);
    const run = procOf(w.job);
    const ends: unknown[] = [];
    run.on('exit', (code: number | null) => ends.push([code, run.lost, run.away]));
    await w.put(0, by('first'));
    await w.put('list', listOf({ 0: 4 }) + (whole ? END : ''));
    w.leaves();
    w.returns([]);
    assert.deepEqual(ends, [whole ? [0, false, null] : [1, true, null]]);
    assert.equal(saidOf(run, /its run is lost/), whole ? 0 : 1);
  }
});

test('a run that its worker no longer has, and whose last part is still arriving: it is over when that is here', async () => {
  const w = await workerJob('Almost done shed', { durationSec: 100 }, { runs: [] });
  w.job.start(23);
  await w.put(23, by('first'));
  const last = await begun(w, 24, by('first'));
  await w.put('list', listOf({ 23: 4, 24: 4 }) + END);
  const run = procOf(w.job);
  w.leaves();
  w.returns([]);
  assert.deepEqual([run.exited, run.away], [false, null]);
  assert.equal(await last.finish(), 200);
  assert.deepEqual([run.exited, run.lost, w.first()], [true, false, [23]]);
});

test('while its worker is away no upload counts as lost, and parts still arrive', async () => {
  graceOf(500);
  const w = await workerJob('Cut off shed', {}, { runs: [] });
  w.job.start(0);
  const run = procOf(w.job);
  await begun(w, 0, by('first'));
  w.leaves();
  await sleep(1100);
  assert.deepEqual(run.arriving, [0]);
  assert.equal(await w.put(1, by('first')), 200);
  assert.equal(made(w, 1), 'first');
  // Its time goes on where it stood.
  w.returns();
  assert.deepEqual([run.exited, run.arriving], [false, [0]]);
  await until('it to count as lost after all', () => run.arriving.length === 0, 2000);
});

test('while its worker is away a run hasn\'t lost its header', async () => {
  graceOf(500);
  const w = await workerJob('Headless shed', FMP4, { runs: [] });
  w.job.start(0);
  const run = procOf(w.job);
  await w.put(0, by('first'));
  w.leaves();
  await sleep(1100);
  assert.equal(run.headerLost, false);
  w.returns();
  assert.equal(run.headerLost, false);
  await until('it to be lost after all', () => run.headerLost, 2000);
});

test('a run whose worker says that it is over, and then goes: the end waits for its last upload until the worker is back', async () => {
  graceOf(500);
  const w = await workerJob('Parting shed', { durationSec: 100 }, { runs: [] });
  w.job.start(23);
  await w.put(23, by('first'));
  await begun(w, 24, by('first'));
  const run = procOf(w.job);
  w.exit();
  w.leaves();
  await sleep(1100);
  assert.equal(run.exited, false);
  w.returns();
  await until('its end', () => run.exited, 2000);
});

test('a run that is ended while its worker is away: what stands still of it is broken off as ever, and the worker hears that it is over', async () => {
  graceOf(300);
  const w = await workerJob('Left shed', {}, { runs: [] });
  w.job.start(10);
  const { jobId } = w.starts()[0];
  const run = procOf(w.job);
  const half = await begun(w, 10, by('first'));
  w.leaves();
  run.kill('SIGKILL');
  assert.deepEqual([run.exited, run.away, run.lost], [true, null, false]);
  await until('it to be broken off', () => half.cut, 2000);
  w.returns([jobId]);
  assert.deepEqual(w.welcomes().at(-1).runs, [{ jobId, do: 'end' }]);
});

test('a worker that can keep its runs reconnects before its old socket closes: they go on', async () => {
  const w = await workerJob('Quick shed', {}, { runs: [] });
  w.job.start(0);
  const { jobId } = w.starts()[0];
  const run = procOf(w.job);
  w.returns();
  assert.deepEqual(w.closes, [undefined], 'the old one is asked to close');
  assert.deepEqual(w.welcomes().at(-1).runs, [{ jobId, do: 'keep' }]);
  assert.deepEqual([run.exited, run.away, reg.workerOnline(w.worker.id)], [false, null, true]);
  assert.equal(await w.put(0, by('first')), 200);
  assert.deepEqual([made(w, 0), w.starts().length], ['first', 1]);
});

test('goodbye: nothing new is started there, and its runs know it', async () => {
  const w = await workerJob('Closing shed', {}, { runs: [] });
  w.job.start(0);
  const { jobId } = w.starts()[0];
  const run = procOf(w.job);
  w.goodbye();
  assert.deepEqual([run.exited, run.away, reg.workerOnline(w.worker.id)], [false, 'goodbye', false]);
  assert.equal(reg.listWorkers().find((x) => x.id === w.worker.id)!.online, false);
  // Nothing more is said on this line.
  const { length } = w.sent;
  run.kill('SIGSTOP');
  assert.equal(reg.requestDetection(w.worker.id), false);
  const late = reg.startRemoteJob(w.worker.id, 'job-late', ['-i', '/m/a.mkv', '/t/ff.m3u8'], { input: '/m/a.mkv', outDir: '/t' });
  const [code] = await new Promise<unknown[]>((resolve) => late.on('exit', (...end: unknown[]) => resolve(end)));
  assert.deepEqual([code, late.lost, w.sent.length], [1, true, length]);
  // Its line closes a moment later: that is no news.
  w.leaves();
  assert.equal(run.away, 'goodbye');
  w.returns();
  assert.deepEqual([run.away, reg.workerOnline(w.worker.id), w.welcomes().at(-1).runs], [null, true, [{ jobId, do: 'pause' }]]);
});

test('a worker that is paused goes on with the film that it has, also after a skip', async () => {
  const w = await workerJob('Paused shed', {}, { runs: [] });
  w.job.start(0);
  const run = procOf(w.job);
  reg.onWorkerMessage(w.worker.id, { type: 'guest', guest: { ...GUEST, paused: true } });
  assert.equal(reg.workerGuest(w.worker.id)!.paused, true);
  assert.deepEqual([run.exited, run.away], [false, null]);
  assert.equal(await w.put(0, by('first')), 200);
  const waiting = skipTo(w, 500);
  await until('its run there', () => w.starts().length === 2);
  assert.equal(await w.put(500, by('second')), 200);
  await waiting;
  assert.deepEqual([made(w, 0), made(w, 500)], ['first', 'second']);
});

test('the answer comes before anything else on the new line, and still says `partReports`', async () => {
  // Its film goes on there at once and with the same card, for nothing has failed, whether that is an older worker or not; and only once.
  for (const runs of [[], undefined]) {
    const w = await workerJob(`Forgetful shed ${!!runs}`, {}, { runs });
    const { chain } = w.job as unknown as { chain: object[] };
    chain.push(...['second', 'third'].map((entryId) => ({ ...chain[0], entryId, label: `Its ${entryId} card` })));
    w.job.start(0);
    const { length } = w.sent;
    w.returns(runs);
    const [welcome, ...more] = w.sent.slice(length);
    assert.deepEqual(welcome, { type: 'welcome', workerId: w.worker.id, name: w.worker.name, partReports: true, ...(runs && { runs: [] }) });
    assert.deepEqual([more.map((m) => m.type), w.job.entry.entryId], [['job.start'], w.worker.name]);
  }
});

test('after a restart of the server every run a worker names is ended', async () => {
  // (This server has never heard of them.)
  const w = await workerJob('Faithful shed', {}, { runs: ['film-1.1', 'film-2.2'] });
  assert.deepEqual(w.welcomes()[0].runs, [{ jobId: 'film-1.1', do: 'end' }, { jobId: 'film-2.2', do: 'end' }]);
});

test('a worker keeps its own runs only: one of another worker is not its affair', async () => {
  const w = await workerJob('Honest shed', {}, { runs: [] });
  w.job.start(0);
  const { jobId } = w.starts()[0];
  const other = await workerJob('Other shed', {}, { runs: [jobId] });
  assert.deepEqual(other.welcomes()[0].runs, [{ jobId, do: 'end' }]);
  other.leaves();
  assert.deepEqual([procOf(w.job).exited, procOf(w.job).away], [false, null]);
});

test('a worker that doesn\'t say which runs it has, or says it in a way that no worker does: they end with its line as ever, and nobody has failed', async () => {
  for (const [n, runs] of [undefined, 'all of them', Array(1001).fill('film.1'), ['r'.repeat(201)], ['film.1', 2]].entries()) {
    const w = await workerJob(`Older shed ${n}`, {}, { runs } as { runs?: string[] });
    assert.equal('runs' in w.welcomes()[0], false);
    w.job.start(0);
    const run = procOf(w.job);
    const ends: unknown[] = [];
    run.on('exit', (code: number | null) => ends.push([code, run.lost, run.away]));
    w.leaves();
    assert.deepEqual(ends, [[1, true, null]]);
  }
  const most = Array.from({ length: 1000 }, (_, n) => `${n}`.padStart(200, 'r'));
  const w = await workerJob('Busy shed', {}, { runs: most });
  assert.deepEqual(w.welcomes()[0].runs.map((r: { jobId: string }) => r.jobId), most);
  const { getKv } = await import('../src/services/settings.ts');
  assert.deepEqual(getKv<{ id: string; hello: object }[]>('transcodeWorkers', []).filter((r) => r.id === w.worker.id).map((r) => 'runs' in r.hello), [false], 'they are not stored');
});

test('what isn\'t a film ends with the line, also on a worker that keeps its runs', async () => {
  for (const leaves of [true, false]) {
    // (Without a length it isn't a film with a fixed place for each part.)
    const w = await workerJob(`Endless shed ${leaves}`, { durationSec: null }, { runs: [] });
    w.job.start(0);
    const { jobId } = w.starts()[0];
    const run = procOf(w.job);
    if (leaves) {
      w.leaves();
      assert.deepEqual([run.exited, run.lost], [true, true]);
    }
    w.returns([jobId]);
    assert.deepEqual(w.welcomes().at(-1).runs, [{ jobId, do: 'end' }]);
    assert.deepEqual([run.exited, run.lost], [true, true]);
  }
});

test('an error in one film doesn\'t keep the others from hearing that their worker is gone, or back', async () => {
  const w = await workerJob('Shared shed', {}, { runs: [] });
  const second = filmJob();
  Object.assign(second, { chain: [...(w.job as unknown as { chain: object[] }).chain] });
  w.job.start(0);
  second.start(0);
  const runs = [procOf(w.job), procOf(second)];
  runs[0].on('line', () => {
    throw new Error('this film is in trouble');
  });
  w.leaves();
  assert.deepEqual(runs.map((run) => run.away), ['line', 'line']);
  w.returns(runs.map((run) => run.jobId));
  assert.deepEqual(runs.map((run) => run.away), [null, null]);
  assert.equal(saidOf(runs[0], /this film is in trouble/), 2, 'both times it is in the log');
});

test('an error in one conversion doesn\'t keep the others on an older worker from ending with its line', async () => {
  const w = await workerJob('Troubled shed', { durationSec: null });
  const second = filmJob();
  const { chain } = w.job as unknown as { chain: object[] };
  Object.assign(second, { chain: [...chain] });
  chain.push(softwareTarget());
  converterSpawn.run = () => {
    throw Object.assign(new Error('spawn EBUSY'), { code: 'EBUSY' });
  };
  w.job.start(0);
  second.start(0);
  const runs = [procOf(w.job), procOf(second)];
  w.leaves();
  assert.deepEqual(runs.map((run) => run.exited), [true, true]);
  assert.equal(saidOf(runs[0], /spawn EBUSY/), 1, 'the error is in the log');
});

test('a sign of life of a run is something heard of it, and says what it waits for', async () => {
  const w = await workerJob('Living shed', {}, { runs: [] });
  const other = await workerJob('Mistaken shed', {}, { runs: [] });
  w.job.start(0);
  const { jobId } = w.starts()[0];
  const run = procOf(w.job);
  /** What the run knows after such a word, and whether it counts as heard. */
  const says = async (id: string, waitsFor: unknown) => {
    const { heardAt } = run;
    await sleep(5);
    reg.onWorkerMessage(id, { type: 'job.alive', jobId, waitsFor } as Parameters<typeof reg.onWorkerMessage>[1]);
    return [run.waitsFor, run.heardAt > heardAt];
  };
  assert.equal(run.waitsFor, null);
  assert.deepEqual(await says(w.worker.id, 'network'), ['network', true]);
  assert.deepEqual(await says(other.worker.id, 'converter'), ['network', false], 'it isn\'t that worker\'s run');
  assert.deepEqual(await says(w.worker.id, 'converter'), ['converter', true]);
  assert.deepEqual(await says(w.worker.id, 'a word from a later version'), [null, true]);
});

test('what a worker only says again after a break is as true as ever, but no sign of life', async () => {
  const w = await workerJob('Shed that repeats itself', {}, { runs: [] });
  w.job.start(0);
  const run = procOf(w.job);
  let words = '';
  run.stderr.on('data', (d: Buffer) => void (words += d));
  w.say('A word\n');
  w.leaves();
  w.returns();
  const { heardAt } = run;
  await sleep(5);
  w.saysAgain('A word\n', 'network');
  assert.deepEqual([words.split('A word').length - 1, run.waitsFor, run.heardAt === heardAt], [2, 'network', true]);
  w.say('Another one\n');
  assert.ok(run.heardAt > heardAt, 'a new one is');
});

test('what a run waited for says nothing any more once its worker is gone, until that has said it again on its new line', async () => {
  const w = await workerJob('Forgetful shed', {}, { runs: [] });
  w.job.start(0);
  const run = procOf(w.job);
  const says = () => {
    reg.onWorkerMessage(w.worker.id, { type: 'job.alive', jobId: w.starts()[0].jobId, waitsFor: 'network' });
    return [run.away, run.waitsFor];
  };
  assert.deepEqual(says(), [null, 'network']);
  w.leaves();
  assert.deepEqual([run.away, run.waitsFor], ['line', null]);
  // What was on its way on the old line can still come.
  assert.deepEqual(says(), ['line', null]);
  w.returns();
  assert.deepEqual([run.away, run.waitsFor], [null, null]);
  w.saysAgain('', 'network');
  assert.deepEqual([run.away, run.waitsFor], [null, 'network']);
  // It is back on a new line before anybody here has noticed that the old one is dead.
  w.returns();
  assert.deepEqual([run.exited, run.away, run.waitsFor], [false, null, null]);
  // Its line can stay open for a moment after its goodbye.
  assert.deepEqual(says(), [null, 'network']);
  w.goodbye();
  assert.deepEqual([run.away, run.waitsFor], ['goodbye', null]);
  assert.deepEqual(says(), ['goodbye', null]);
});

test('a worker that reads on after a failure: once it gets the film again, nothing is wrong with that; an older one doesn\'t', async () => {
  for (const runs of [[], undefined]) {
    const input = inLibrary(sourceFile());
    const w = await workerJob(`Reading shed ${!!runs}`, { input }, { runs });
    w.job.start(0);
    const run = procOf(w.job);
    fs.renameSync(input, `${input}.away`);
    assert.equal(await w.read(), 404);
    assert.equal(run.sourceLost, true);
    fs.renameSync(`${input}.away`, input);
    assert.equal(await w.read(1000), 416);
    assert.equal(run.sourceLost, true, 'that wasn\'t the film');
    assert.equal(await w.read(), 206);
    assert.equal(run.sourceLost, !runs);
  }
});
