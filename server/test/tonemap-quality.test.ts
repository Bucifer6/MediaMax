import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ToneMapAlgorithm, ToneMapPath, VideoRangeInfo } from '@mediamax/shared';

const hwa = await import('../src/services/hwaccel.ts');
const { buildVideoPipeline, effectiveToneMapAlgorithm, softwareToneMap, toneMapAlgorithmFor, imageToneMapFilters, TONEMAP_PATH_ALGORITHMS } = hwa;
const { buildArgs } = await import('../src/services/transcoder.ts');
const { updateSettings, getSettings } = await import('../src/services/settings.ts');
const { trickplayArgs } = await import('../src/services/trickplay.ts');

const DEV = '/dev/dri/renderD128';
const T = (hw: any, platform = 'linux') => ({ hw, platform, vaapiDevice: DEV, gpuIndex: 0 });
const range = (hdrFormat: VideoRangeInfo['hdrFormat'], extra: Partial<VideoRangeInfo> = {}): VideoRangeInfo => ({
  hdrFormat, fallback: null, label: hdrFormat, bitDepth: 10, pixFmt: 'yuv420p10le', codecProfile: 'Main 10',
  colorTransfer: hdrFormat === 'hlg' ? 'arib-std-b67' : hdrFormat === 'sdr' ? 'bt709' : 'smpte2084', colorPrimaries: 'bt2020', colorSpace: 'bt2020nc',
  frameRate: 23.976, dolbyVision: null, masteringDisplay: null, contentLight: null, ...extra,
});

/* ------------------------- tone-mapping curves ------------------------- */

test("'auto' keeps each path's previous curve", () => {
  assert.equal(effectiveToneMapAlgorithm('software', 'auto'), 'hable');
  assert.equal(effectiveToneMapAlgorithm('libplacebo', 'auto'), 'bt2390');
  assert.equal(effectiveToneMapAlgorithm('opencl', 'auto'), 'hable');
  assert.equal(effectiveToneMapAlgorithm('opencl', 'auto', { openclBt2390: true }), 'bt2390');
  assert.equal(effectiveToneMapAlgorithm('cuda', 'auto'), 'bt2390');
  // VA-API and Quick Sync tone-map with the driver's own fixed curve.
  assert.equal(effectiveToneMapAlgorithm('vaapi', 'spline'), null);
  assert.equal(effectiveToneMapAlgorithm('qsv', 'hable'), null);
});

test('a requested curve is used where the path has it, else the path default', () => {
  assert.equal(effectiveToneMapAlgorithm('libplacebo', 'spline'), 'spline');
  assert.equal(effectiveToneMapAlgorithm('libplacebo', 'st2094-40'), 'st2094-40');
  assert.equal(effectiveToneMapAlgorithm('software', 'reinhard'), 'reinhard');
  assert.equal(effectiveToneMapAlgorithm('software', 'bt2446a'), 'hable', 'the CPU tonemap filter has no BT.2446A');
  assert.equal(effectiveToneMapAlgorithm('opencl', 'bt2390'), 'hable', 'stock tonemap_opencl rejects bt2390');
  assert.equal(effectiveToneMapAlgorithm('opencl', 'bt2390', { openclBt2390: true }), 'bt2390');
  assert.equal(effectiveToneMapAlgorithm('cuda', 'mobius'), 'mobius');
  assert.equal(effectiveToneMapAlgorithm('cuda', 'spline'), 'bt2390');
  // libplacebo offers all eleven curves.
  assert.equal(TONEMAP_PATH_ALGORITHMS.libplacebo.length, 11);
});

test('per-format curves override the default curve', () => {
  const t = { toneMapAlgorithm: 'reinhard' as ToneMapAlgorithm, toneMapAlgorithms: { dolbyVision: 'spline' as ToneMapAlgorithm, hlg: 'auto' as ToneMapAlgorithm } };
  assert.equal(toneMapAlgorithmFor(range('hdr10'), t), 'reinhard');
  assert.equal(toneMapAlgorithmFor(range('dolbyvision'), t), 'spline');
  assert.equal(toneMapAlgorithmFor(range('hlg'), t), 'auto');
  assert.equal(toneMapAlgorithmFor(null, t), 'reinhard');
  assert.equal(toneMapAlgorithmFor(range('hdr10plus'), {}), 'auto');
});

test('the chosen curve reaches every filter that takes one', () => {
  assert.match(softwareToneMap('software', null, null, 'mobius').join(','), /tonemap=tonemap=mobius:desat=0/);
  assert.match(softwareToneMap('libplacebo', null, null, 'bt2446a')[0], /^libplacebo=tonemapping=bt\.2446a:/);
  assert.match(softwareToneMap('libplacebo', null, null, 'st2094-10')[0], /^libplacebo=tonemapping=st2094-10:/);
  const opencl = buildVideoPipeline({ target: T('vaapi'), codec: 'h264', height: 1080, sourceHeight: 2160, toneMap: 'opencl', toneMapAlgorithm: 'reinhard', decode: true });
  assert.ok(opencl.filters.includes('tonemap_opencl=format=nv12:p=bt709:t=bt709:m=bt709:tonemap=reinhard:desat=0'), opencl.filters.join(','));
  assert.equal(opencl.toneMapAlgorithm, 'reinhard');
  const cuda = buildVideoPipeline({ target: T('nvenc'), codec: 'h264', height: 1080, sourceHeight: 2160, toneMap: 'cuda', toneMapAlgorithm: 'hable', decode: true });
  assert.ok(cuda.filters.includes('tonemap_cuda=format=nv12:p=bt709:t=bt709:m=bt709:tonemap=hable'), cuda.filters.join(','));
  const vaapi = buildVideoPipeline({ target: T('vaapi'), codec: 'h264', height: 1080, sourceHeight: 2160, toneMap: 'vaapi', toneMapAlgorithm: 'spline', decode: true });
  assert.equal(vaapi.toneMapAlgorithm, null, 'driver curve');
  const none = buildVideoPipeline({ target: T('none'), codec: 'h264', height: 1080, sourceHeight: 1080, toneMap: null, toneMapAlgorithm: 'spline', decode: true });
  assert.equal(none.toneMapAlgorithm, null, 'no tone-mapping, no curve');
});

test('the transcoder reports the curve it used and takes it from the HDR format', () => {
  const prev = getSettings().transcoding;
  updateSettings({ transcoding: { ...prev, toneMapHdr: true, toneMapAlgorithm: 'auto', toneMapAlgorithms: { hdr10: 'reinhard' } } });
  try {
    const o = {
      input: '/m/film.mkv', startSec: 0, durationSec: 100, mode: 'transcode' as const, audioIndex: null, audioCopy: true, videoCopy: false,
      bitrate: 8000, maxHeight: null, sourceHeight: 2160, sourceCodec: 'hevc', hdr: true, toneMap: true, hasVideo: true, videoRange: range('hdr10'),
    };
    const r = buildArgs(o, '/tmp/x', 0, { hw: 'none', toneMap: 'software' });
    assert.match(r.args.join(' '), /tonemap=tonemap=reinhard/);
    assert.equal(r.info.toneMapAlgorithm, 'reinhard');
    // The job's fallback forces the default curve.
    const forced = buildArgs(o, '/tmp/x', 0, { hw: 'none', toneMap: 'software', toneMapAlgorithm: 'auto' });
    assert.match(forced.args.join(' '), /tonemap=tonemap=hable/);
  } finally {
    updateSettings({ transcoding: prev });
  }
});

test('settings keep only known curves and formats', () => {
  const prev = getSettings().transcoding;
  try {
    updateSettings({ transcoding: { ...prev, toneMapAlgorithm: 'bogus' as any, toneMapAlgorithms: { hdr10: 'spline', sdr: 'hable', hlg: 'nope' } as any, toneMapImages: 'yes' as any } });
    const t = getSettings().transcoding;
    assert.equal(t.toneMapAlgorithm, 'auto');
    assert.deepEqual(t.toneMapAlgorithms, { hdr10: 'spline' });
    assert.equal(t.toneMapImages, true);
  } finally {
    updateSettings({ transcoding: prev });
  }
});

/* ----------------------- thumbnails and previews ----------------------- */

test('image tone-mapping: nothing for SDR, CPU curve for HDR, libplacebo for Dolby Vision 5 when it works', () => {
  const has = () => true;
  assert.deepEqual(imageToneMapFilters(null, 180, { hasFilter: has }), []);
  assert.deepEqual(imageToneMapFilters(range('sdr'), 180, { hasFilter: has }), []);
  const hdr = imageToneMapFilters(range('hdr10'), 180, { hasFilter: has, algorithm: 'reinhard' });
  assert.equal(hdr[0], 'zscale=w=-2:h=180:f=bilinear:tin=smpte2084:rin=tv:pin=bt2020:p=bt2020:min=2020_ncl:t=linear:npl=100');
  assert.ok(hdr.includes('tonemap=tonemap=reinhard:desat=0'));
  assert.equal(hdr.at(-1), 'format=yuv420p');
  const dv5 = range('dolbyvision', { dolbyVision: { profile: 5, level: 6, rpuPresent: true, elPresent: false, blPresent: true, blCompatId: 0 } as any });
  assert.match(imageToneMapFilters(dv5, 180, { hasFilter: has, placeboWorks: true })[0], /^libplacebo=/);
  assert.match(imageToneMapFilters(dv5, 180, { hasFilter: has, placeboWorks: false })[0], /^zscale=/);
  // A build without zscale keeps the old (untone-mapped) behaviour instead of failing.
  assert.deepEqual(imageToneMapFilters(range('hdr10'), 180, { hasFilter: (f) => f !== 'zscale' }), []);
});

test('trickplay tone-maps HDR sources before tiling (and leaves SDR alone)', () => {
  const sdr = trickplayArgs({ file: '/m/a.mkv', outPattern: '/t/%d.jpg', interval: 10, width: 320, height: 180, range: null, toneMap: true });
  assert.equal(sdr[sdr.indexOf('-vf') + 1], 'fps=1/10,scale=320:180,tile=10x10');
  const hdr = trickplayArgs({ file: '/m/a.mkv', outPattern: '/t/%d.jpg', interval: 10, width: 320, height: 180, range: range('hdr10'), toneMap: true, hasFilter: () => true });
  const vf = hdr[hdr.indexOf('-vf') + 1];
  assert.match(vf, /^fps=1\/10,zscale=w=-2:h=180:.*tonemap=tonemap=hable:desat=0.*format=yuv420p,scale=320:180,tile=10x10$/);
  const off = trickplayArgs({ file: '/m/a.mkv', outPattern: '/t/%d.jpg', interval: 10, width: 320, height: 180, range: range('hdr10'), toneMap: false, hasFilter: () => true });
  assert.equal(off[off.indexOf('-vf') + 1], 'fps=1/10,scale=320:180,tile=10x10');
});

const TONEMAPS: ToneMapPath[] = ['software', 'libplacebo', 'vaapi', 'opencl', 'qsv', 'cuda'];
test('every path lists only curves it can run', () => {
  for (const p of TONEMAPS) for (const a of TONEMAP_PATH_ALGORITHMS[p]) assert.notEqual(a, 'auto', p);
});
