import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { HwMethodResult } from '@mediamax/shared';

const hwa = await import('../src/services/hwaccel.ts');
const { buildVideoPipeline, gpuOverlaySubFilters, gpuOverlayFilter, overlayFrameSize, textSubtitleCanvas } = hwa;
const { buildArgs, hasFilter } = await import('../src/services/transcoder.ts');
const det = await import('../src/services/hwdetect.ts');
const { updateSettings } = await import('../src/services/settings.ts');

const DEV = '/dev/dri/renderD128';
const T = (hw: any) => ({ hw, platform: 'linux', vaapiDevice: DEV, gpuIndex: 0 });
const opts = (o: any = {}) => ({
  input: '/media/movie.mkv', startSec: 0, durationSec: 100, mode: 'transcode', audioIndex: 1, audioCopy: true, videoCopy: false,
  bitrate: 8000, maxHeight: null, sourceHeight: 2160, sourceWidth: 3840, sourceCodec: 'hevc', hdr: false, hasVideo: true, ...o,
});
/** A detect result that saw the GPU overlay work. */
const method = (hw: any, overlay = true): HwMethodResult => ({
  id: hw, hwAccel: hw, label: hw, device: DEV, gpuIndex: 0, deviceName: 'GPU', available: true, works: true, error: null,
  encode: { h264: { works: true, error: null, fps: 300, encoder: `h264_${hw === 'nvenc' ? 'nvenc' : hw}` }, hevc: { works: false, error: 'x', fps: null, encoder: null }, av1: { works: false, error: 'x', fps: null, encoder: null } },
  decode: { works: true, error: null, fps: 300 }, tenBit: null, toneMapping: { path: null, tried: [] }, fps: 300, recommended: false, notes: [],
  overlay: { works: overlay, error: overlay ? null : 'failed', fps: overlay ? 200 : null },
});
const device = (hw: any, overlay = true) => ({ vaapiDevice: DEV, gpuIndex: 0, method: method(hw, overlay) });
const fc = (args: string[]) => args[args.indexOf('-filter_complex') + 1];

test('overlay frame size: the scaled output size (same rounding as the GPU scalers), or the source size', () => {
  assert.deepEqual(overlayFrameSize(3840, 2160, 1080), { w: 1920, h: 1080 });
  assert.deepEqual(overlayFrameSize(1920, 800, 720), { w: 1728, h: 720 });
  assert.deepEqual(overlayFrameSize(1440, 1080, null), { w: 1440, h: 1080 });
  assert.equal(overlayFrameSize(null, 1080, 720), null);
});

test('GPU overlay filters per accelerator', () => {
  assert.deepEqual(gpuOverlaySubFilters('vaapi', 1920, 1080), ['scale=1920:1080', 'format=bgra', 'hwupload']);
  assert.deepEqual(gpuOverlaySubFilters('qsv', 1920, 1080), ['scale=1920:1080', 'format=bgra', 'hwupload=extra_hw_frames=64']);
  assert.deepEqual(gpuOverlaySubFilters('nvenc', 1920, 1080), ['scale=1920:1080', 'format=yuva420p', 'hwupload']);
  assert.equal(gpuOverlayFilter('nvenc', false), 'overlay_cuda=eof_action=pass');
  assert.equal(gpuOverlayFilter('vaapi', true), 'overlay_vaapi=eof_action=pass:shortest=1');
  assert.equal(gpuOverlaySubFilters('amf', 1920, 1080), null);
  // Text subtitles: drawn by libass on a transparent canvas of the frame size, in source time.
  assert.equal(textSubtitleCanvas(1920, 1080, 24, 'subtitles=/s.srt', '12.000'), 'color=c=black@0:s=1920x1080:r=24,format=rgba,setpts=PTS+12.000/TB,subtitles=/s.srt:alpha=1,setpts=PTS-12.000/TB');
  assert.equal(textSubtitleCanvas(1920, 1080, 24, 'subtitles=/m.mkv:si=0', null), 'color=c=black@0:s=1920x1080:r=24,format=rgba,subtitles=/m.mkv:si=0:alpha=1');
});

test('pipeline with a GPU overlay stays on the GPU; CUDA scales to yuv420p for an alpha overlay', () => {
  const p = buildVideoPipeline({ target: T('nvenc'), codec: 'h264', height: 1080, sourceHeight: 2160, toneMap: null, decode: true, gpuOverlay: { w: 1920, h: 1080, text: false } });
  assert.equal(p.mode, 'full');
  assert.equal(p.filters.at(-1), 'scale_cuda=w=-2:h=1080:format=yuv420p');
  assert.deepEqual(p.overlay, { sub: ['scale=1920:1080', 'format=yuva420p', 'hwupload'], filter: 'overlay_cuda=eof_action=pass' });
  const va = buildVideoPipeline({ target: T('vaapi'), codec: 'h264', height: 1080, sourceHeight: 2160, toneMap: null, decode: true, gpuOverlay: { w: 1920, h: 1080, text: true } });
  assert.equal(va.overlay?.filter, 'overlay_vaapi=eof_action=pass:shortest=1');
  // A CPU-only step (here: CPU decoding) means no full pipeline, so no GPU overlay: the caller burns in on the CPU.
  const hy = buildVideoPipeline({ target: T('vaapi'), codec: 'h264', height: 1080, sourceHeight: 2160, toneMap: null, decode: false, gpuOverlay: { w: 1920, h: 1080, text: false } });
  assert.equal(hy.mode, 'hybrid');
  assert.equal(hy.overlay, undefined);
});

test('QSV GPU overlay: video and subtitles share the one QSV device (overlay_qsv rejects two)', () => {
  const ov = { w: 1280, h: 720, text: false };
  const targets = [{ ...T('qsv'), platform: 'win32', qsvApi: 'dxva2' as const }, { ...T('qsv'), platform: 'win32', qsvApi: 'd3d11' as const }, T('qsv')];
  for (const t of targets) {
    const p = buildVideoPipeline({ target: t, codec: 'h264', height: 720, sourceHeight: 1080, toneMap: null, decode: true, gpuOverlay: ov });
    assert.equal(p.mode, 'full');
    // No derive_device anywhere: a derived device is a second QSV device.
    assert.ok(![...p.filters, ...p.overlay!.sub].some((f) => f.includes('derive_device')), JSON.stringify(p.filters));
    assert.deepEqual(p.filters.slice(0, 2), ['hwmap', 'format=qsv']);
    assert.equal(p.inputArgs[p.inputArgs.indexOf('-filter_hw_device') + 1], 'qs');
  }
  // Without an overlay, D3D11 and VA-API keep their decoder-device pipeline (with the upload fallback).
  const plain = buildVideoPipeline({ target: { ...T('qsv'), platform: 'win32', qsvApi: 'd3d11' as const }, codec: 'h264', height: 720, sourceHeight: 1080, toneMap: null, decode: true });
  assert.deepEqual(plain.filters.slice(0, 3), ['format=nv12|p010le|d3d11', 'hwupload', 'hwmap=derive_device=qsv']);
  assert.equal(plain.inputArgs[plain.inputArgs.indexOf('-filter_hw_device') + 1], 'dx11');
});

test('buildArgs: image subtitles burned in on the GPU when the detect step saw the overlay work', { skip: !hasFilter('overlay_cuda') && 'no overlay_cuda' }, () => {
  updateSettings({ transcoding: { hwAccel: 'nvenc', segmentSeconds: 4, toneMapHdr: true, mode: 'basic' } as any });
  const o = opts({ burnSubtitle: { kind: 'embedded-image', streamIndex: 5 } });
  const r = buildArgs(o as any, '/t', 0, { hw: 'nvenc', device: device('nvenc') });
  assert.equal(fc(r.args), '[0:v:0]format=nv12|p010le|cuda,hwupload,scale_cuda=w=-2:h=1080:format=yuv420p[mv];[0:5]scale=1920:1080,format=yuva420p,hwupload[sv];[mv][sv]overlay_cuda=eof_action=pass[v]');
  assert.equal(r.info.subtitleOverlay, 'gpu');
  assert.ok(r.args.includes('-hwaccel_output_format'), 'frames stay on the GPU');
  // Detection saw it fail → CPU overlay (hybrid), with the subtitle canvas scaled to the frame.
  const cpu = buildArgs(o as any, '/t', 0, { hw: 'nvenc', device: device('nvenc', false) });
  assert.equal(fc(cpu.args).split('[v]')[0], '[0:5]scale=3840:2160[sub];[0:v:0][sub]overlay=eof_action=pass,scale=-2:1080,format=nv12,hwupload');
  assert.equal(cpu.info.subtitleOverlay, 'cpu');
  // The job's fallback forces the CPU overlay.
  assert.equal(buildArgs(o as any, '/t', 0, { hw: 'nvenc', device: device('nvenc'), gpuOverlay: false }).info.subtitleOverlay, 'cpu');
  // A picture that was made smaller during the film, and the subtitles with it.
  assert.match(fc(buildArgs(o as any, '/t', 0, { hw: 'nvenc', device: device('nvenc'), heightLimit: 720 }).args), /scale_cuda=w=-2:h=720:.*\[0:5\]scale=1280:720,/);
  updateSettings({ transcoding: { hwAccel: 'none' } as any });
});

test('buildArgs: text subtitles on the GPU are drawn on a transparent canvas and overlaid', { skip: !hasFilter('overlay_vaapi') && 'no overlay_vaapi' }, () => {
  updateSettings({ transcoding: { hwAccel: 'vaapi', segmentSeconds: 4, mode: 'basic' } as any });
  const o = opts({ startSec: 30, sourceHeight: 1080, sourceWidth: 1920, burnSubtitle: { kind: 'external', file: '/subs/film.srt' }, frameRate: 23.976 });
  const r = buildArgs(o as any, '/t', 0, { hw: 'vaapi', device: device('vaapi') });
  const graph = fc(r.args);
  assert.match(graph, /^\[0:v:0\]format=nv12\|p010le\|vaapi,hwupload,scale_vaapi=format=nv12\[mv\];/);
  assert.match(graph, /color=c=black@0:s=1920x1080:r=24,format=rgba,setpts=PTS\+30\.000\/TB,subtitles=\/subs\/film\.srt:alpha=1,setpts=PTS-30\.000\/TB,format=bgra,hwupload\[sv\];\[mv\]\[sv\]overlay_vaapi=eof_action=pass:shortest=1\[v\]$/);
  assert.equal(r.info.subtitleOverlay, 'gpu');
  assert.match(fc(buildArgs(o as any, '/t', 0, { hw: 'vaapi', device: device('vaapi'), heightLimit: 720 }).args), /scale_vaapi=[^;]*h=720.*color=c=black@0:s=1280x720:/, 'drawn for the smaller picture');
  // Without a GPU overlay the subtitles filter runs on CPU frames as before.
  const cpu = buildArgs(o as any, '/t', 0, { hw: 'vaapi', device: device('vaapi', false) });
  assert.ok(!cpu.args.includes('-filter_complex'));
  assert.match(cpu.args[cpu.args.indexOf('-vf') + 1], /subtitles=\/subs\/film\.srt/);
  updateSettings({ transcoding: { hwAccel: 'none' } as any });
});

test('detect: the overlay test decodes the sample on the GPU and overlays a translucent picture', () => {
  const a = det.overlayTestArgs(T('nvenc'), '/s.mp4')!;
  assert.ok(a.includes('color=c=white@0.5:s=1280x720:r=30,format=rgba'));
  assert.match(a[a.indexOf('-filter_complex') + 1], /overlay_cuda=eof_action=pass/);
  assert.equal(det.overlayTestArgs(T('amf'), '/s.mp4'), null);
});
