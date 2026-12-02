import { test } from 'node:test';
import assert from 'node:assert/strict';

const { rewriteArgsForWorker, validateWorkerArgs, withInputProtocols, OUTPUT_FILE } = await import('../src/services/workers/protocol.ts');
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
    { videoCodec: 'hevc', sourceCodec: 'hevc', fieldOrder: 'tt', frameRate: 25 }, { videoCodec: 'av1' },
  ];
  const caps = { hasFilter: () => true, features: { openclBt2390: true, subtitlesAlpha: true } };
  const device = { vaapiDevice: '/dev/dri/renderD128', gpuIndex: 1, caps };
  for (const algorithm of ['auto', 'hable', 'bt2446a']) {
    set({ transcoding: { toneMapAlgorithm: algorithm } as any });
    for (const hw of ['none', 'vaapi', 'nvenc', 'qsv', 'amf', 'videotoolbox', 'rkmpp', 'v4l2m2m']) for (const v of variants) {
      const o = { ...opts(), ...v };
      const ctxs: any[] = [{ hw }, { hw, decode: false }, { hw, gpuOverlay: false }, { hw, device }, { hw, device, platform: 'win32' }];
      for (const path of ['software', 'libplacebo', 'vaapi', 'opencl', 'qsv', 'cuda']) ctxs.push({ hw, device, toneMap: path });
      for (const ctx of ctxs) {
        const { args } = build(o as any, '/data/transcodes/j', 3, ctx);
        const r = rewriteArgsForWorker(args, { input: o.input, outDir: '/data/transcodes/j', base: BASE, token: 'TOK' });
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

test('the playback codec choice judges a worker\'s entry by that worker\'s own encoders, and only while it is online', async () => {
  const { transcodeCodecFor } = await import('../src/services/playback.ts');
  const { worker } = reg.createWorker('Mac');
  const ok = { works: true, error: null, fps: 200 };
  const m = { id: 'vt', hwAccel: 'videotoolbox', label: 'VT', device: null, gpuIndex: null, deviceName: 'Apple M2', deviceKey: 'apple', available: true, works: true, error: null,
    encode: { h264: { ...ok, encoder: 'h264_videotoolbox' }, hevc: { ...ok, encoder: 'hevc_videotoolbox' }, av1: { works: false, error: 'n/a', fps: null, encoder: null } },
    decode: ok, tenBit: ok, overlay: null, toneMapping: { path: null, tried: [] }, fps: 200, recommended: true, notes: [] };
  reg.saveReport(worker.id, reg.normaliseReport({ platform: 'darwin', arch: 'arm64', ffmpeg: { path: 'ffmpeg', version: 'x', hwaccels: [], encoders: ['h264_videotoolbox', 'hevc_videotoolbox', 'libx264'], filters: [] }, methods: [m], recommendation: {} })!);
  updateSettings({ transcoding: { mode: 'advanced', allowHevcEncoding: true, preferredCodecs: ['hevc', 'h264'], softwareFallback: true, targets: [{ id: 'mac', enabled: true, hwAccel: 'videotoolbox', deviceKey: 'apple', workerId: worker.id }] } as any });
  const send = () => {};
  try {
    assert.equal(transcodeCodecFor({ videoCodecs: ['h264', 'hevc'] } as any), 'h264', 'offline worker: not counted');
    reg.attach(worker.id, { type: 'hello', version: 't', host: 'mac', platform: 'darwin', arch: 'arm64', ffmpegVersion: 'x', serverUrl: BASE }, send, () => {});
    assert.equal(transcodeCodecFor({ videoCodecs: ['h264', 'hevc'] } as any), 'hevc', "the Mac's VideoToolbox HEVC, though this server's ffmpeg has none");
  } finally {
    reg.detach(worker.id, send);
    reg.deleteWorker(worker.id);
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

test('a job whose fallback entries may encode HEVC writes fMP4 from the start (never HEVC in MPEG-TS)', async () => {
  const { TranscodeJob } = await import('../src/services/transcoder.ts');
  updateSettings({ transcoding: { mode: 'advanced', softwareFallback: true, balancing: 'priority', allowHevcEncoding: true, targets: [
    { id: 'A', enabled: true, hwAccel: 'vaapi', vaapiDevice: '/dev/dri/renderD128', conditions: { codecs: ['h264'] } },
    { id: 'B', enabled: true, hwAccel: 'vaapi', vaapiDevice: '/dev/dri/renderD129' },
  ] } as any });
  try {
    const job = new TranscodeJob('seg-type-test', { ...opts(), videoCodec: 'hevc' } as any);
    assert.deepEqual((job as any).chain.map((e: any) => `${e.entryId}:${e.codec}`), ['A:h264', 'B:hevc', 'software:h264']);
    assert.equal(job.segmentType, 'fmp4');
    // And a job already on MPEG-TS never moves to an HEVC entry.
    (job as any).segmentType = 'mpegts';
    assert.equal((job as any).nextEntry(true), 2, 'skips B (HEVC), takes the CPU');
    job.stop();
    const h264 = new TranscodeJob('seg-type-test2', opts() as any);
    assert.equal(h264.segmentType, 'mpegts', 'an H.264-only chain keeps MPEG-TS');
    h264.stop();
  } finally {
    updateSettings({ transcoding: { mode: 'basic', hwAccel: 'none', targets: [], allowHevcEncoding: false } as any });
  }
});
