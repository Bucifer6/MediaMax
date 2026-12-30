/**
 * Pure ffmpeg argument builders for hardware (and software) video pipelines.
 *
 * Nothing in here touches the filesystem or spawns processes, so every accelerator × codec × tone-mapping
 * combination can be unit tested (test/hwaccel.test.ts) without the hardware. The transcoder and the
 * hardware detection both build their commands from these functions, so what the detect step tests is
 * what playback runs.
 *
 * Two pipeline shapes:
 *  - full:   decode to GPU surfaces → GPU filters (scale, tone-map) → GPU encode. Used for VA-API, QSV, NVENC
 *            and RKMPP when no CPU-only filter (subtitle burn-in, CPU tone-mapping) is needed.
 *  - hybrid: (optional) hardware decode that downloads frames → CPU filters → upload when the encoder needs
 *            surfaces → hardware encode. Used for burn-in, CPU tone-mapping, and for accelerators that take
 *            system-memory frames anyway (VideoToolbox, AMF, V4L2 M2M).
 */
import type { EncoderProfile, HwAccel, HwDevice, QsvWindowsApi, ToneMapAlgorithm, ToneMapFormat, ToneMapPath, TranscodeVideoCodec, VideoRangeInfo } from '@mediamax/shared';

export interface HwTarget {
  hw: HwAccel;
  platform: NodeJS.Platform | string;
  /** Linux render node for VA-API / QSV. */
  vaapiDevice: string;
  /**
   * GPU / adapter index for NVENC, and QSV / AMF on Windows. For NVENC on Windows it is NVIDIA's own number, which counts only
   * its cards (HwMethodResult.cudaIndex), except in a command for a worker: that names the card's place among all of them.
   */
  gpuIndex: number;
  /** QSV on Windows: the graphics API under it (default d3d11). */
  qsvApi?: QsvWindowsApi;
}

/** QSV on Windows over DXVA2 (older Intel runtimes, 6th–10th gen iGPUs). */
const qsvDxva2 = (t: HwTarget) => t.hw === 'qsv' && t.platform === 'win32' && t.qsvApi === 'dxva2';

/** Which way of converting on a card is taken when several work there: the lowest. (Here, for hwdetect.ts can't be loaded by those that it needs itself.) */
export const PRIORITY: Record<HwAccel, number> = { nvenc: 1, qsv: 2, vaapi: 3, amf: 3, videotoolbox: 3, rkmpp: 4, v4l2m2m: 5, none: 9 };

export const HW_LABELS: Record<HwAccel, string> = {
  none: 'Software (CPU)',
  vaapi: 'VA-API (Intel/AMD, Linux)',
  nvenc: 'NVIDIA NVENC',
  qsv: 'Intel Quick Sync',
  videotoolbox: 'Apple VideoToolbox',
  v4l2m2m: 'V4L2 M2M (Raspberry Pi / ARM)',
  amf: 'AMD AMF (Windows)',
  rkmpp: 'Rockchip MPP (RK3588 …)',
};

/** Encoder per accelerator and output codec. Missing entries = the hardware has no such encoder. */
export const ENCODERS: Record<HwAccel, Partial<Record<TranscodeVideoCodec, string>>> = {
  none: { h264: 'libx264', hevc: 'libx265', av1: 'libsvtav1' },
  vaapi: { h264: 'h264_vaapi', hevc: 'hevc_vaapi', av1: 'av1_vaapi' },
  nvenc: { h264: 'h264_nvenc', hevc: 'hevc_nvenc', av1: 'av1_nvenc' },
  qsv: { h264: 'h264_qsv', hevc: 'hevc_qsv', av1: 'av1_qsv' },
  videotoolbox: { h264: 'h264_videotoolbox', hevc: 'hevc_videotoolbox' },
  v4l2m2m: { h264: 'h264_v4l2m2m', hevc: 'hevc_v4l2m2m' },
  amf: { h264: 'h264_amf', hevc: 'hevc_amf', av1: 'av1_amf' },
  rkmpp: { h264: 'h264_rkmpp', hevc: 'hevc_rkmpp' },
};

export const encoderFor = (hw: HwAccel, codec: TranscodeVideoCodec): string | null => ENCODERS[hw][codec] ?? null;

/** HEVC/AV1 reach the same quality as H.264 at roughly 60–70% of the bitrate. */
const CODEC_BITRATE_FACTOR: Record<TranscodeVideoCodec, number> = { h264: 1, hevc: 0.65, av1: 0.6 };
export const codecBitrate = (h264Kbps: number, codec: TranscodeVideoCodec) => Math.max(200, Math.round(h264Kbps * CODEC_BITRATE_FACTOR[codec]));

/** Accelerators whose decoder can hand GPU surfaces straight to GPU filters (the "full" pipeline). */
const SURFACES: Partial<Record<HwAccel, true>> = { vaapi: true, qsv: true, nvenc: true, rkmpp: true };

/* --------------------------- tone mapping ---------------------------- */

/** ffmpeg filters each tone-mapping path needs. */
export const TONEMAP_FILTERS: Record<ToneMapPath, string[]> = {
  software: ['zscale', 'tonemap'],
  libplacebo: ['libplacebo'],
  vaapi: ['tonemap_vaapi'],
  opencl: ['tonemap_opencl', 'hwmap'],
  qsv: ['vpp_qsv'],
  cuda: ['tonemap_cuda'],
};

/** GPU tone-mapping paths that run inside the full pipeline of an accelerator. */
export function hwToneMapPaths(hw: HwAccel, platform: string): ToneMapPath[] {
  switch (hw) {
    case 'vaapi': return ['vaapi', 'opencl'];
    case 'qsv': return platform === 'win32' ? ['qsv'] : ['qsv', 'vaapi', 'opencl'];
    case 'nvenc': return ['cuda'];
    case 'rkmpp': return ['opencl'];
    default: return [];
  }
}

/**
 * Tone-mapping paths to try for an accelerator, best first. libplacebo (Vulkan) and the CPU path work with any of them;
 * libplacebo comes before the zscale/tonemap CPU path (better quality, applies Dolby Vision reshaping, runs on the GPU),
 * but callers only use it once the detect step has seen it work (pickToneMap), so without Vulkan the CPU path is used.
 */
export function toneMapCandidates(hw: HwAccel, platform: string, allowHardware = true): ToneMapPath[] {
  const hwPaths = allowHardware ? hwToneMapPaths(hw, platform) : [];
  return [...hwPaths, 'libplacebo', 'software'];
}

export const isHwToneMap = (path: ToneMapPath | null, hw: HwAccel, platform: string) => !!path && hwToneMapPaths(hw, platform).includes(path);

/** A concrete tone-mapping curve (never 'auto'). */
export type ToneMapCurve = Exclude<ToneMapAlgorithm, 'auto'>;

const BASIC_CURVES: readonly ToneMapCurve[] = ['hable', 'reinhard', 'mobius', 'clip', 'linear', 'gamma'];
/**
 * Curves each tone-mapping path can apply, from the filters' own option lists (FFmpeg 6.1 … 7.1): `tonemap` and stock
 * `tonemap_opencl` have none|linear|gamma|clip|reinhard|hable|mobius; jellyfin-ffmpeg's tonemap_cuda adds bt2390 (and so
 * does its tonemap_opencl: FfmpegFeatures.openclBt2390); libplacebo has all eleven. VA-API and QSV take no curve.
 */
export const TONEMAP_PATH_ALGORITHMS: Record<ToneMapPath, readonly ToneMapCurve[]> = {
  software: BASIC_CURVES,
  libplacebo: ['bt2390', 'bt2446a', 'spline', 'st2094-40', 'st2094-10', ...BASIC_CURVES],
  opencl: BASIC_CURVES,
  cuda: ['bt2390', ...BASIC_CURVES],
  vaapi: [],
  qsv: [],
};

/**
 * The curve a path actually applies for a requested one: the request when the path has it, otherwise the path's
 * default (the curve every path used before curves could be chosen). null: the driver's fixed curve (VA-API, QSV).
 */
export function effectiveToneMapAlgorithm(path: ToneMapPath, requested: ToneMapAlgorithm = 'auto', f: FfmpegFeatures = {}): ToneMapCurve | null {
  const curves = path === 'opencl' && f.openclBt2390 ? [...TONEMAP_PATH_ALGORITHMS.opencl, 'bt2390' as const] : TONEMAP_PATH_ALGORITHMS[path];
  if (!curves.length) return null;
  if (requested !== 'auto' && curves.includes(requested)) return requested;
  if (path === 'software') return 'hable';
  return curves.includes('bt2390') ? 'bt2390' : 'hable';
}

const FORMAT_KEY: Partial<Record<VideoRangeInfo['hdrFormat'], ToneMapFormat>> = { hdr10: 'hdr10', hdr10plus: 'hdr10plus', hlg: 'hlg', dolbyvision: 'dolbyVision' };

/** The requested curve for a source: its HDR format's own curve when one is set, else the default curve. */
export function toneMapAlgorithmFor(
  range: Pick<VideoRangeInfo, 'hdrFormat'> | null | undefined,
  t: { toneMapAlgorithm?: ToneMapAlgorithm; toneMapAlgorithms?: Partial<Record<ToneMapFormat, ToneMapAlgorithm>> },
): ToneMapAlgorithm {
  const key = range ? FORMAT_KEY[range.hdrFormat] : undefined;
  return (key && t.toneMapAlgorithms?.[key]) || t.toneMapAlgorithm || 'auto';
}

/** Option value for a curve: libplacebo spells BT.2390/2446a with a dot. */
const placeboCurve = (c: ToneMapCurve) => (c === 'bt2390' ? 'bt.2390' : c === 'bt2446a' ? 'bt.2446a' : c);

/**
 * CPU-side tone-mapping filters (software frames in, 8-bit BT.709 yuv420p out). With `height`, the zscale/tonemap path
 * downscales in its first zscale, so the float (gbrpf32le) tone-mapping runs at the output size, not the source size
 * (4K → 1080p HDR: ~35 fps instead of ~6 fps); the caller then adds no separate scale filter.
 */
/** The source's probed colour properties (media.videoRange): ffprobe names (smpte2084, bt2020, bt2020nc …). */
export interface SourceColor { transfer?: string | null; primaries?: string | null; matrix?: string | null }

const ZSCALE_TRANSFER = new Set(['smpte2084', 'arib-std-b67']);
const ZSCALE_PRIMARIES = new Set(['bt2020', 'bt709']);
const ZSCALE_MATRIX: Record<string, string> = { bt2020nc: '2020_ncl', bt2020c: '2020_cl', bt709: '709' };
/**
 * Explicit zscale colour properties for HDR sources, so the conversion doesn't depend on frame colour tags. zscale
 * takes any property it isn't given from the incoming frame, for the output too (vf_zscale.c format_init): with
 * untagged frames the input became "unspecified" (or, with only the input set, the output primaries did), and zimg
 * has no path between a specified and an unspecified colorspace. So the input transfer / primaries / matrix / range
 * are set, and the output primaries stay the source's (the next zscale converts them to BT.709).
 * Empty when the probe didn't record a known HDR transfer (then the frame tags are used, as before).
 */
function zscaleInput(src: SourceColor | null): string {
  if (!src?.transfer || !ZSCALE_TRANSFER.has(src.transfer)) return '';
  const out = [`tin=${src.transfer}`, 'rin=tv'];
  if (src.primaries && ZSCALE_PRIMARIES.has(src.primaries)) out.push(`pin=${src.primaries}`, `p=${src.primaries}`);
  const m = src.matrix ? ZSCALE_MATRIX[src.matrix] : undefined;
  if (m) out.push(`min=${m}`);
  return `${out.join(':')}:`;
}

export function softwareToneMap(path: 'software' | 'libplacebo', height: number | null = null, src: SourceColor | null = null, algorithm: ToneMapAlgorithm = 'auto'): string[] {
  const curve = effectiveToneMapAlgorithm(path, algorithm)!;
  if (path === 'libplacebo') return [`libplacebo=tonemapping=${placeboCurve(curve)}:colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv:format=yuv420p`];
  const input = zscaleInput(src);
  return [height ? `zscale=w=-2:h=${height}:f=bilinear:${input}t=linear:npl=100` : `zscale=${input}t=linear:npl=100`, 'format=gbrpf32le', 'zscale=p=bt709', `tonemap=tonemap=${curve}:desat=0`, 'zscale=t=bt709:m=bt709:r=tv', 'format=yuv420p'];
}

/** What imageToneMapFilters needs to know about this ffmpeg build and server. */
export interface ImageToneMapOptions {
  /** Whether a filter is in this build. */
  hasFilter: (name: string) => boolean;
  /** The detect step saw libplacebo (Vulkan) work: used for Dolby Vision profile 5, which only it reshapes correctly. */
  placeboWorks?: boolean;
  algorithm?: ToneMapAlgorithm;
}

/**
 * Tone-mapping for still images (trickplay sprites, episode thumbnails): HDR sources otherwise come out grey and washed
 * out. CPU zscale/tonemap at the image's (small) height, so it is cheap; libplacebo for Dolby Vision profile 5 when the
 * detect step saw it work. Empty for SDR, unknown ranges, and builds without the filters (the image is still made).
 */
export function imageToneMapFilters(range: Pick<VideoRangeInfo, 'hdrFormat' | 'colorTransfer' | 'colorPrimaries' | 'colorSpace' | 'dolbyVision'> | null | undefined, height: number, o: ImageToneMapOptions): string[] {
  if (!range || range.hdrFormat === 'sdr') return [];
  const algorithm = o.algorithm ?? 'auto';
  if (range.dolbyVision?.profile === 5 && o.placeboWorks && o.hasFilter('libplacebo')) return softwareToneMap('libplacebo', null, null, algorithm);
  if (!TONEMAP_FILTERS.software.every(o.hasFilter)) return [];
  return softwareToneMap('software', height, { transfer: range.colorTransfer, primaries: range.colorPrimaries, matrix: range.colorSpace }, algorithm);
}

/**
 * OpenCL tone-mapping. `tonemap=bt2390` only exists in jellyfin-ffmpeg's tonemap_opencl; stock FFmpeg (5.1 … 7.x) only
 * has none|linear|gamma|clip|reinhard|hable|mobius and rejects the whole filter graph otherwise, so bt2390 is used only
 * when the build lists it (ffmpegFeatures().openclBt2390, from `ffmpeg -h filter=tonemap_opencl`).
 */
const openclToneMap = (back: 'vaapi' | 'rkmpp', curve: ToneMapCurve) => [
  'hwmap=derive_device=opencl:mode=read',
  `tonemap_opencl=format=nv12:p=bt709:t=bt709:m=bt709:tonemap=${curve}:desat=0`,
  `hwmap=derive_device=${back}:mode=write:reverse=1`,
  `format=${back === 'vaapi' ? 'vaapi' : 'drm_prime'}`,
];

/* ---------------------------- deinterlacing --------------------------- */

/**
 * - 'interlaced': the source was probed as interlaced (ffprobe field_order tt/bb/tb/bt): deinterlace to field rate
 *   (50i → 50p) on the GPU in the full pipeline, with bwdif on the CPU otherwise.
 * - 'auto': field order unknown (live TV): CPU/hybrid paths add bwdif in send_frame mode with deint=interlaced, which
 *   passes progressive frames through untouched (same frames, same frame rate — send_field would double the declared
 *   rate and make ffmpeg duplicate every progressive frame). Full GPU pipelines add nothing.
 */
export type DeinterlaceMode = 'interlaced' | 'auto' | null;

export const isInterlacedFieldOrder = (fieldOrder: string | null | undefined) => !!fieldOrder && /^(tt|bb|tb|bt)$/.test(fieldOrder);

/**
 * Whether one picture is made of each field, so twice as many as the source has: of every source that is known to be interlaced, but not
 * in Quick Sync's full pipeline (FFmpeg 5.1's vpp_qsv has no rate=field). VA-API's and CUDA's deinterlacers can do it, and so can bwdif.
 */
export const makesFieldRate = (mode: DeinterlaceMode, hw: HwAccel, pipeline: VideoPipeline['mode']): boolean => mode === 'interlaced' && !(hw === 'qsv' && pipeline === 'full');

/** GPU deinterlacer filter per full-pipeline accelerator (none for RKMPP: interlaced sources use the hybrid path). */
const HW_DEINTERLACE_FILTER: Partial<Record<HwAccel, string>> = { vaapi: 'deinterlace_vaapi', qsv: 'vpp_qsv', nvenc: 'yadif_cuda' };

export function cpuDeinterlace(mode: Exclude<DeinterlaceMode, null>): string {
  return `bwdif=mode=${mode === 'interlaced' ? 'send_field' : 'send_frame'}:parity=auto:deint=interlaced`;
}

/* ----------------------------- pipeline ------------------------------ */

export interface PipelineInput {
  target: HwTarget;
  /** Probed colour properties of the source (explicit input for CPU tone-mapping). */
  sourceColor?: SourceColor | null;
  codec: TranscodeVideoCodec;
  /** Output height; null keeps the source height. */
  height: number | null;
  sourceHeight: number | null;
  /**
   * The source height is unknown and `height` is only a ceiling (live channels are not probed): the CPU scaler never
   * enlarges, so an SD channel is not encoded at 1080 lines (on a 576i test channel 2.6× the CPU and 3× the bits, for
   * no detail; noisy SD can still use most of the bitrate ceiling, which is unchanged). Live only: a remote worker's
   * command check refuses the quoted expression, and VOD sources are probed. GPU scalers are unchanged: a GPU encode
   * still scales an SD channel up to 1080 (a GPU chain change needs its pictures checked on the hardware).
   */
  heightIsLimit?: boolean;
  /** Tone-map HDR → SDR with this path (null = no tone-mapping). */
  toneMap: ToneMapPath | null;
  /** Requested tone-mapping curve (default 'auto'); each path uses it when it has it (effectiveToneMapAlgorithm). */
  toneMapAlgorithm?: ToneMapAlgorithm;
  /** Filters that must run on CPU frames (subtitle burn-in), placed after scaling. */
  swFilters?: string[];
  /** Use the hardware decoder (false for lavfi test sources, and after a hardware decode failure). */
  decode: boolean;
  /** CPU filters run ahead of this chain (image-subtitle overlay in a filter_complex): forces the hybrid pipeline. */
  cpuFrames?: boolean;
  /** Deinterlace (see DeinterlaceMode). */
  deinterlace?: DeinterlaceMode;
  /** What this ffmpeg build supports (see FfmpegFeatures); defaults assume a stock build. */
  features?: FfmpegFeatures;
  /**
   * Burn subtitles in on the GPU at this frame size (the output size): only in the full pipeline, which then returns
   * `overlay`; otherwise the caller burns in on CPU frames. `text`: a libass canvas (ends with the video) rather than
   * an image-subtitle stream.
   */
  gpuOverlay?: { w: number; h: number; text: boolean };
}

/** Build-dependent filter capabilities the pipeline needs to know about. */
export interface FfmpegFeatures {
  /** tonemap_opencl accepts tonemap=bt2390 (jellyfin-ffmpeg); stock FFmpeg uses hable. */
  openclBt2390?: boolean;
  /** The subtitles filter has `alpha` (draws on a transparent canvas): text subtitles can be overlaid on the GPU. */
  subtitlesAlpha?: boolean;
  /** Whether a filter is in this build (used for the GPU deinterlacers); default: assume present. */
  hasFilter?: (name: string) => boolean;
}

export interface VideoPipeline {
  mode: 'full' | 'hybrid' | 'software';
  /** Arguments that go before `-i`. */
  inputArgs: string[];
  /** Video filter chain (join with "," for -vf, or append to a filter_complex chain). */
  filters: string[];
  encoder: string;
  /** The tone-mapping path actually used (hardware paths fall back to CPU in the hybrid pipeline). */
  toneMap: ToneMapPath | null;
  /** The curve that path applies (null: no tone-mapping, or the driver's own curve). */
  toneMapAlgorithm: ToneMapCurve | null;
  /** The deinterlacer outputs one frame per field (frame rate doubled): keyframe intervals in frames double too. */
  fieldRate: boolean;
  /** GPU subtitle overlay (when requested and the full pipeline runs): filters for the subtitle input, and the overlay. */
  overlay?: { sub: string[]; filter: string };
}

/**
 * Arguments before -i: device creation and (optionally) hardware decoding. `qsvShared`: QSV full pipeline whose
 * filters map into the QSV device itself (see buildVideoPipeline), so the filter device is `qs`, not the decoder's.
 */
export function hwInputArgs(t: HwTarget, mode: 'full' | 'hybrid', decode: boolean, qsvShared = false): string[] {
  const win = t.platform === 'win32';
  const idx = String(t.gpuIndex ?? 0);
  const full = mode === 'full';
  switch (t.hw) {
    case 'vaapi': {
      const a = ['-init_hw_device', `vaapi=va:${t.vaapiDevice}`, '-filter_hw_device', 'va'];
      if (decode) a.push('-hwaccel', 'vaapi', '-hwaccel_device', 'va', ...(full ? ['-hwaccel_output_format', 'vaapi'] : []));
      return a;
    }
    case 'qsv': {
      if (win && t.qsvApi === 'dxva2') {
        // The old Intel runtime cannot use D3D11 texture arrays (fixed frame pools, decoder surfaces); DXVA2 works.
        const a = ['-init_hw_device', `dxva2=dx9:${idx}`, '-init_hw_device', 'qsv=qs@dx9', '-filter_hw_device', 'qs'];
        if (decode) a.push('-hwaccel', 'dxva2', '-hwaccel_device', 'dx9', ...(full ? ['-hwaccel_output_format', 'dxva2_vld'] : []));
        return a;
      }
      if (win) {
        const a = ['-init_hw_device', `d3d11va=dx11:${idx}`, '-init_hw_device', 'qsv=qs@dx11', '-filter_hw_device', full && !qsvShared ? 'dx11' : 'qs'];
        if (decode) a.push('-hwaccel', 'd3d11va', '-hwaccel_device', 'dx11', ...(full ? ['-hwaccel_output_format', 'd3d11'] : []));
        return a;
      }
      const a = ['-init_hw_device', `vaapi=va:${t.vaapiDevice}`, '-init_hw_device', 'qsv=qs@va', '-filter_hw_device', full && !qsvShared ? 'va' : 'qs'];
      if (decode) a.push('-hwaccel', 'vaapi', '-hwaccel_device', 'va', ...(full ? ['-hwaccel_output_format', 'vaapi'] : []));
      return a;
    }
    case 'nvenc': {
      const a = ['-init_hw_device', `cuda=cu:${idx}`, '-filter_hw_device', 'cu'];
      if (decode) a.push('-hwaccel', 'cuda', '-hwaccel_device', 'cu', ...(full ? ['-hwaccel_output_format', 'cuda'] : []));
      return a;
    }
    case 'rkmpp':
      return decode ? ['-hwaccel', 'rkmpp', ...(full ? ['-hwaccel_output_format', 'drm_prime'] : [])] : [];
    case 'amf':
      return decode ? ['-hwaccel', 'd3d11va', '-hwaccel_device', idx] : [];
    case 'videotoolbox':
      return decode ? ['-hwaccel', 'videotoolbox'] : [];
    default:
      return []; // v4l2m2m: software decode, the M2M encoder takes system-memory frames
  }
}

/** GPU scaling filter for the full pipeline (always outputs 8-bit 4:2:0; CUDA as yuv420p under an alpha overlay). */
function hwScale(hw: HwAccel, h: number | null, cudaFormat: 'nv12' | 'yuv420p' = 'nv12'): string {
  switch (hw) {
    case 'vaapi': return h ? `scale_vaapi=w=-2:h=${h}:format=nv12` : 'scale_vaapi=format=nv12';
    // scale_qsv/vpp_qsv reject -2 ("Size values less than -1 are not acceptable", FFmpeg 5.1 … 7.1) and -1 can give an
    // odd width: compute the aspect-preserving width rounded to even (same result as -2 in the other scalers).
    case 'qsv': return h ? `scale_qsv=w=round(iw*${h}/ih/2)*2:h=${h}:format=nv12` : 'scale_qsv=format=nv12';
    case 'nvenc': return h ? `scale_cuda=w=-2:h=${h}:format=${cudaFormat}` : `scale_cuda=format=${cudaFormat}`;
    case 'rkmpp': return h ? `scale_rkrga=w=-2:h=${h}:format=nv12` : 'scale_rkrga=format=nv12';
    default: throw new Error(`no GPU scaler for ${hw}`);
  }
}

/* ------------------------- GPU subtitle overlay ------------------------ */

/** Overlay filter per accelerator: subtitles are blended into frames that stay on the GPU. */
export const GPU_OVERLAY_FILTER: Partial<Record<HwAccel, string>> = { vaapi: 'overlay_vaapi', qsv: 'overlay_qsv', nvenc: 'overlay_cuda' };

/**
 * Output frame size for an overlay: the scaled size (av_rescale rounding to an even width, as scale -2 and the QSV
 * expression compute it), or the source size when not scaling. null when the source size is unknown.
 */
export function overlayFrameSize(srcW: number | null | undefined, srcH: number | null | undefined, outH: number | null): { w: number; h: number } | null {
  if (!srcW || !srcH) return null;
  if (!outH || outH >= srcH) return { w: srcW, h: srcH };
  return { w: Math.round((outH * srcW) / srcH / 2) * 2, h: outH };
}

/**
 * The subtitle input of a GPU overlay: the subtitle canvas scaled to the frame (a 1080p PGS track on a 4K film fills the
 * picture instead of its top-left quarter), a pixel format with alpha the overlay takes, and the upload. null: no overlay.
 */
export function gpuOverlaySubFilters(hw: HwAccel, w: number, h: number): string[] | null {
  switch (hw) {
    case 'vaapi': return [`scale=${w}:${h}`, 'format=bgra', 'hwupload'];
    // Uploaded into the filter device, which is the QSV device the video is mapped into (overlay_qsv needs one device).
    case 'qsv': return [`scale=${w}:${h}`, 'format=bgra', 'hwupload=extra_hw_frames=64'];
    // overlay_cuda blends an alpha overlay only as yuva420p onto yuv420p (vf_overlay_cuda formats_match).
    case 'nvenc': return [`scale=${w}:${h}`, 'format=yuva420p', 'hwupload'];
    default: return null;
  }
}

/** The overlay: pass the video through once the subtitles end; a text canvas never ends, so stop with the video. */
export const gpuOverlayFilter = (hw: HwAccel, text: boolean) => `${GPU_OVERLAY_FILTER[hw]}=eof_action=pass${text ? ':shortest=1' : ''}`;

/**
 * Text subtitles for a GPU overlay: libass (the subtitles filter, `alpha=1`) draws on a transparent canvas of the frame
 * size at `rate` fps; with input seeking the canvas is shifted to source time around it, like the CPU path.
 */
export function textSubtitleCanvas(w: number, h: number, rate: number, subFilter: string, seekSec: string | null): string {
  const draw = `${subFilter}:alpha=1`;
  return [`color=c=black@0:s=${w}x${h}:r=${rate}`, 'format=rgba', ...(seekSec ? [`setpts=PTS+${seekSec}/TB`, draw, `setpts=PTS-${seekSec}/TB`] : [draw])].join(',');
}

/** GPU tone-mapping filters for the full pipeline. */
function hwToneMap(hw: HwAccel, path: ToneMapPath, f: FfmpegFeatures, qsvDeinterlace = false, algorithm: ToneMapAlgorithm = 'auto'): string[] {
  switch (path) {
    case 'vaapi': return ['tonemap_vaapi=format=nv12:p=bt709:t=bt709:m=bt709'];
    case 'qsv': return [`vpp_qsv=${qsvDeinterlace ? 'deinterlace=2:' : ''}tonemap=1:format=nv12`];
    // tonemap_cuda only exists in jellyfin-ffmpeg (the 'cuda' path needs it in the filter list), which has bt2390.
    case 'cuda': return [`tonemap_cuda=format=nv12:p=bt709:t=bt709:m=bt709:tonemap=${effectiveToneMapAlgorithm('cuda', algorithm, f)}`];
    case 'opencl': return openclToneMap(hw === 'rkmpp' ? 'rkmpp' : 'vaapi', effectiveToneMapAlgorithm('opencl', algorithm, f)!);
    default: throw new Error(`${path} is not a GPU tone-mapping path`);
  }
}

/**
 * Build the video side of a transcode. With `hw: 'none'` this is the CPU pipeline (libx264 by default).
 * Throws when the accelerator has no encoder for the codec.
 */
export function buildVideoPipeline(p: PipelineInput): VideoPipeline {
  const { target: t, codec } = p;
  const hw = t.hw;
  const encoder = encoderFor(hw, codec);
  if (!encoder) throw new Error(`${HW_LABELS[hw]} cannot encode ${codec}`);
  const swFilters = p.swFilters ?? [];
  const h = p.height;
  const needScale = !!h && (!p.sourceHeight || h < p.sourceHeight);
  const f = p.features ?? {};
  const deint = p.deinterlace ?? null;
  const algo = p.toneMapAlgorithm ?? 'auto';
  const curve = (tm: ToneMapPath | null) => (tm ? effectiveToneMapAlgorithm(tm, algo, f) : null);

  // (The height stays even: libx264 refuses odd 4:2:0 heights.)
  const cpuScale = p.heightIsLimit && !p.sourceHeight ? `scale=-2:'min(${h},trunc(ih/2)*2)'` : `scale=-2:${h}`;

  /** CPU chain: deinterlace → tone-map (scaling inside zscale) or scale → CPU-only filters. */
  const cpuChain = (tm: 'software' | 'libplacebo' | null): string[] => [
    ...(deint ? [cpuDeinterlace(deint)] : []),
    ...(tm ? softwareToneMap(tm, tm === 'software' && needScale ? h : null, p.sourceColor ?? null, algo) : []),
    ...(needScale && tm !== 'software' ? [cpuScale] : []),
    ...swFilters,
  ];

  if (hw === 'none') {
    const tm = p.toneMap === 'software' || p.toneMap === 'libplacebo' ? p.toneMap : p.toneMap ? 'software' : null;
    const filters = cpuChain(tm);
    if (filters.at(-1) !== 'format=yuv420p') filters.push('format=yuv420p');
    return { mode: 'software', inputArgs: [], filters, encoder, toneMap: tm, toneMapAlgorithm: curve(tm), fieldRate: makesFieldRate(deint, hw, 'software') };
  }

  // A probed-interlaced source needs the accelerator's GPU deinterlacer in the full pipeline (else: hybrid with bwdif).
  const gpuDeint = deint === 'interlaced';
  const deintOk = !gpuDeint || (!!HW_DEINTERLACE_FILTER[hw] && (f.hasFilter?.(HW_DEINTERLACE_FILTER[hw]!) ?? true));
  const full = p.decode && !!SURFACES[hw] && swFilters.length === 0 && !p.cpuFrames && deintOk && (p.toneMap === null || isHwToneMap(p.toneMap, hw, t.platform));
  if (full) {
    const filters: string[] = [];
    const win = t.platform === 'win32';
    const ov = p.gpuOverlay ? gpuOverlaySubFilters(hw, p.gpuOverlay.w, p.gpuOverlay.h) : null;
    // QSV: map decoded surfaces into the `qs` device itself (plain hwmap) instead of deriving a new QSV device, which
    // overlay_qsv rejects ("Inputs with different underlying QSV devices are forbidden": the subtitles are uploaded to
    // `qs`). Always over DXVA2; over D3D11 / VA-API only for a GPU overlay, which then has no upload step for frames
    // the GPU could not decode: such a file fails to start and the job retries with CPU burn-in (gpuOverlayOverride).
    const qsvShared = hw === 'qsv' && (qsvDxva2(t) || !!ov);
    // Pass decoded surfaces through; frames the GPU could not decode are uploaded instead of failing (not for qsvShared;
    // over DXVA2 an upload step fails on the old runtime anyway).
    if (hw === 'vaapi') filters.push('format=nv12|p010le|vaapi', 'hwupload');
    else if (hw === 'nvenc') filters.push('format=nv12|p010le|cuda', 'hwupload');
    else if (hw === 'qsv' && !qsvShared) filters.push(`format=nv12|p010le|${win ? 'd3d11' : 'vaapi'}`, 'hwupload');
    if (gpuDeint && hw === 'vaapi') filters.push('deinterlace_vaapi=rate=field');
    if (gpuDeint && hw === 'nvenc') filters.push('yadif_cuda=mode=send_field:parity=auto:deint=interlaced');
    // QSV on Linux can tone-map on the VA-API side before mapping to QSV.
    if (hw === 'qsv' && p.toneMap && p.toneMap !== 'qsv') filters.push(...hwToneMap('vaapi', p.toneMap, f, false, algo));
    if (hw === 'qsv') filters.push(qsvShared ? 'hwmap' : 'hwmap=derive_device=qsv', 'format=qsv');
    // QSV deinterlaces in vpp_qsv: merged into the tone-mapping vpp_qsv when there is one.
    if (gpuDeint && hw === 'qsv' && p.toneMap !== 'qsv') filters.push('vpp_qsv=deinterlace=2');
    if (p.toneMap && !(hw === 'qsv' && p.toneMap !== 'qsv')) filters.push(...hwToneMap(hw, p.toneMap, f, gpuDeint && hw === 'qsv', algo));
    filters.push(hwScale(hw, needScale ? h : null, ov ? 'yuv420p' : 'nv12'));
    return {
      mode: 'full', inputArgs: hwInputArgs(t, 'full', true, qsvShared), filters, encoder, toneMap: p.toneMap, toneMapAlgorithm: curve(p.toneMap), fieldRate: makesFieldRate(deint, hw, 'full'),
      ...(ov ? { overlay: { sub: ov, filter: gpuOverlayFilter(hw, p.gpuOverlay!.text) } } : {}),
    };
  }

  // Hybrid: CPU filters, then hand frames to the hardware encoder. Hardware decoding (when used) has no
  // -hwaccel_output_format here, so decoded frames arrive in system memory for the CPU filters.
  const tm: 'software' | 'libplacebo' | null = p.toneMap ? (p.toneMap === 'libplacebo' ? 'libplacebo' : 'software') : null;
  const filters = cpuChain(tm);
  if (hw === 'vaapi' || hw === 'nvenc') filters.push('format=nv12', 'hwupload');
  else if (hw === 'qsv') filters.push('format=nv12', 'hwupload=extra_hw_frames=64');
  else if (hw === 'videotoolbox' || hw === 'v4l2m2m') { if (filters.at(-1) !== 'format=yuv420p') filters.push('format=yuv420p'); }
  else filters.push('format=nv12'); // amf, rkmpp
  return { mode: 'hybrid', inputArgs: hwInputArgs(t, 'hybrid', p.decode), filters, encoder, toneMap: tm, toneMapAlgorithm: curve(tm), fieldRate: makesFieldRate(deint, hw, 'hybrid') };
}

/* ------------------------------ encoder ------------------------------ */

export interface EncoderOptions {
  /** Target bitrate for this codec (already scaled with codecBitrate). */
  bitrate: number;
  preset: string;
  threads: number;
  /** Live TV: libx264 keeps -tune zerolatency (no lookahead / B-frame delay before the first segment). */
  live?: boolean;
  /** Output height, for the H.264 level (null = unknown / source height). */
  height?: number | null;
  /** Output frame rate when known, for the H.264 level. */
  fps?: number | null;
  /** VA-API / QSV low-power (VDEnc) entrypoint: the only one on Jasper Lake / Alder Lake-N (N100) / Arc (from the detect step). */
  lowPower?: boolean;
  /** Encoder tuning of the transcoding entry (default: the built-in settings below). */
  profile?: EncoderProfile;
}

/** Hardware encoder presets per entry profile (`default` keeps the built-in ones). */
const NVENC_PRESET: Record<EncoderProfile, string> = { default: 'p4', speed: 'p2', quality: 'p6', lowLatency: 'p2' };
const QSV_PRESET: Record<EncoderProfile, string> = { default: 'veryfast', speed: 'veryfast', quality: 'medium', lowLatency: 'veryfast' };
const AMF_QUALITY: Record<EncoderProfile, string> = { default: 'speed', speed: 'speed', quality: 'quality', lowLatency: 'speed' };
const X26X_PRESET: Partial<Record<EncoderProfile, string>> = { speed: 'superfast', quality: 'medium', lowLatency: 'veryfast' };
/** Whether an encoder on the processor takes its speed from the entry's profile instead of the speed setting. */
export const profileSetsPreset = (profile: EncoderProfile): boolean => X26X_PRESET[profile] !== undefined;
/** The speed setting of such an encoder: the profile's, or else this one. */
export const presetWith = (profile: EncoderProfile, preset: string): string => X26X_PRESET[profile] ?? preset;

/** H.264 level for libx264: 4.1 up to 1080p30, 4.2 for 1080p50/60, 5.1 above 1080p. */
function h264Level(height: number | null | undefined, fps: number | null | undefined): string {
  if (height && height > 1080) return '5.1';
  if (height && height > 720 && fps && fps > 30) return '4.2';
  return '4.1';
}

/** Encoder-specific arguments, starting with -c:v. Rate control and keyframes are added by the caller. */
export function encoderArgs(encoder: string, o: EncoderOptions): string[] {
  const a = ['-c:v', encoder];
  const prof: EncoderProfile = o.profile ?? 'default';
  switch (encoder) {
    case 'libx264':
      // -tune zerolatency (no B-frames, no lookahead) costs quality at the same bitrate; VOD gains nothing from it, since
      // a segment is only served once complete. Live keeps it: the first segment is ready a little sooner.
      a.push('-preset', presetWith(prof, o.preset), '-profile:v', 'high', '-level', h264Level(o.height, o.fps), ...(o.live || prof === 'lowLatency' ? ['-tune', 'zerolatency'] : []));
      if (o.threads > 0) a.push('-threads', String(o.threads));
      break;
    case 'libx265':
      a.push('-preset', presetWith(prof, o.preset), '-x265-params', 'log-level=error');
      if (o.threads > 0) a.push('-threads', String(o.threads));
      break;
    case 'libsvtav1':
      a.push('-preset', '10');
      break;
    case 'h264_nvenc': case 'hevc_nvenc': case 'av1_nvenc':
      a.push('-preset', NVENC_PRESET[prof], ...(prof === 'lowLatency' ? ['-tune', 'll'] : []), '-forced-idr', '1');
      break;
    case 'h264_qsv': case 'hevc_qsv': case 'av1_qsv':
      a.push('-preset', QSV_PRESET[prof], '-forced_idr', '1', ...(prof === 'lowLatency' ? ['-async_depth', '1'] : []));
      if (o.lowPower) a.push('-low_power', '1');
      break;
    case 'h264_amf': case 'hevc_amf': case 'av1_amf':
      a.push('-usage', prof === 'lowLatency' ? 'lowlatency' : 'transcoding', '-quality', AMF_QUALITY[prof], '-rc', 'vbr_peak');
      break;
    case 'h264_rkmpp': case 'hevc_rkmpp':
      a.push('-rc_mode', 'VBR');
      break;
    case 'h264_vaapi': case 'hevc_vaapi': case 'av1_vaapi':
      if (o.lowPower) a.push('-low_power', '1');
      break;
    default:
      break; // videotoolbox, v4l2m2m: defaults are fine
  }
  if (encoder.startsWith('hevc_') || encoder === 'libx265') a.push('-tag:v', 'hvc1');
  return a;
}

/** Rate control shared by every encoder. */
export const rateArgs = (kbps: number) => ['-b:v', `${kbps}k`, '-maxrate', `${kbps}k`, '-bufsize', `${kbps * 2}k`];

/** Output frame height: the target height, never above the source (the pipelines never upscale). */
export const outputHeight = (height: number | null, sourceHeight: number | null) => (height && sourceHeight ? Math.min(height, sourceHeight) : height ?? sourceHeight);

/**
 * Keyframes at every segment boundary (time-based, so it works without knowing the frame rate, live included), no
 * scene-cut keyframes, and — when the frame rate is known — a GOP of exactly one segment: V4L2 M2M and VideoToolbox
 * otherwise default to a 12-frame GOP, and other encoders would add keyframes inside segments.
 */
export function keyframeArgs(segmentSeconds: number, fps: number | null | undefined): string[] {
  const a = ['-force_key_frames', `expr:gte(t,n_forced*${segmentSeconds})`, '-sc_threshold', '0'];
  const gop = fps && fps > 0 ? Math.round(fps * segmentSeconds) : 0;
  if (gop > 0) a.push('-g', String(gop), '-keyint_min', String(gop));
  return a;
}

/* ---------------------------- codec choice --------------------------- */

const normCodec = (c: string) => c.toLowerCase().replace('h265', 'hevc').replace('avc', 'h264').replace('hvc1', 'hevc').replace('hev1', 'hevc').replace('av01', 'av1');

export interface CodecChoiceInput {
  /** The client's DeviceProfile.videoCodecs (undefined = server default, H.264 only). */
  clientCodecs: string[] | undefined;
  preferred: TranscodeVideoCodec[];
  allowHevc: boolean;
  allowAv1: boolean;
  /** The accelerator; 'any' (Advanced mode, several entries): `codecWorks` alone decides. */
  hw: HwAccel | 'any';
  /** Whether this ffmpeg build / the detect step says the hardware encoder for this codec works. */
  codecWorks: (codec: TranscodeVideoCodec) => boolean;
}

/**
 * Pick the output codec for a transcode: the first preferred codec the client plays that the configured
 * hardware encoder can produce. HEVC/AV1 are never encoded on the CPU (too slow for real time); H.264 is the fallback.
 */
export function chooseVideoCodec(i: CodecChoiceInput): TranscodeVideoCodec {
  if (i.hw === 'none') return 'h264';
  const client = new Set((i.clientCodecs ?? ['h264']).map(normCodec));
  const order = [...i.preferred.filter((c) => c !== 'h264'), 'h264' as const];
  for (const c of order) {
    if (c === 'h264') return 'h264';
    if (c === 'hevc' && !i.allowHevc) continue;
    if (c === 'av1' && !i.allowAv1) continue;
    if (!client.has(c)) continue;
    if ((i.hw === 'any' || encoderFor(i.hw, c)) && i.codecWorks(c)) return c;
  }
  return 'h264';
}

/** HEVC/AV1 need fragmented-MP4 HLS segments (Safari, Chrome/Edge via hls.js, AVPlayer); H.264 stays on MPEG-TS. */
export const needsFmp4 = (codec: string | null) => codec === 'hevc' || codec === 'av1';

/* ------------------------- per-rendition helper ------------------------ */

export interface RenditionInput {
  target: HwTarget;
  codec: TranscodeVideoCodec;
  /** Output height (null keeps the source height; never upscales). */
  height: number | null;
  sourceHeight: number | null;
  /** H.264-equivalent target bitrate; scaled for HEVC/AV1 with codecBitrate(). */
  bitrateKbps: number;
  toneMap: ToneMapPath | null;
  toneMapAlgorithm?: ToneMapAlgorithm;
  preset: string;
  threads: number;
  /** Keyframe interval in seconds, aligned across renditions (forced keyframes at n × segmentSeconds). */
  segmentSeconds: number;
  swFilters?: string[];
  decode?: boolean;
  /** Source frame rate when known (GOP length and H.264 level). */
  frameRate?: number | null;
  deinterlace?: DeinterlaceMode;
  features?: FfmpegFeatures;
  lowPower?: boolean;
}

/**
 * Everything ffmpeg needs for one video rendition at a given resolution/bitrate: input (device) args, the filter
 * chain, and encoder + rate-control + aligned-keyframe args. Call once per rendition (adaptive streaming ladders).
 */
export function buildRenditionVideoArgs(r: RenditionInput): { inputArgs: string[]; filters: string[]; videoArgs: string[]; encoder: string; bitrateKbps: number; toneMap: ToneMapPath | null } {
  const pipe = buildVideoPipeline({
    target: r.target, codec: r.codec, height: r.height, sourceHeight: r.sourceHeight, toneMap: r.toneMap, toneMapAlgorithm: r.toneMapAlgorithm, swFilters: r.swFilters, decode: r.decode ?? true,
    deinterlace: r.deinterlace, features: r.features,
  });
  const kbps = codecBitrate(r.bitrateKbps, r.codec);
  const fps = r.frameRate ? r.frameRate * (pipe.fieldRate ? 2 : 1) : null;
  const videoArgs = [
    ...encoderArgs(pipe.encoder, { bitrate: kbps, preset: r.preset, threads: r.threads, height: outputHeight(r.height, r.sourceHeight), fps, lowPower: r.lowPower }), ...rateArgs(kbps),
    ...keyframeArgs(r.segmentSeconds, fps),
  ];
  return { inputArgs: pipe.inputArgs, filters: pipe.filters, videoArgs, encoder: pipe.encoder, bitrateKbps: kbps, toneMap: pipe.toneMap };
}

/** Who has made a graphics card, by the name its driver gives it. */
export function vendorFromName(name: string): HwDevice['vendor'] {
  if (/nvidia|geforce|quadro|tesla|rtx/i.test(name)) return 'nvidia';
  if (/amd|radeon|ati /i.test(name)) return 'amd';
  if (/intel|arc|uhd|iris/i.test(name)) return 'intel';
  if (/apple/i.test(name)) return 'apple';
  return 'unknown';
}

/**
 * The numbers FFmpeg wants for NVENC on Windows (`cuda=cu:<n>`), for the cards it is offered on, in Windows' order. NVIDIA
 * counts only its own cards. Those of unknown vendor (virtual displays) come after them. Each computer, a worker too, works
 * this out for its own cards when it tests them.
 */
export function cudaIndexes(vendors: HwDevice['vendor'][]): number[] {
  let own = 0;
  let others = vendors.filter((v) => v === 'nvidia').length;
  return vendors.map((v) => (v === 'nvidia' ? own++ : others++));
}

/**
 * Concurrent hardware encode sessions the driver allows, or null when it sets no fixed limit (VA-API, QSV, AMF,
 * VideoToolbox: bounded by throughput instead). NVIDIA GeForce/consumer cards are capped: 12 sessions, over all of them in
 * the PC together (older drivers allow 8, 5 or 3); Quadro/RTX A/Tesla/data-centre cards are not.
 * This is the documented driver policy (checked on 2026-12-25), not a measured value.
 */
export function maxEncoderSessions(hw: HwAccel, deviceName: string | null = null): number | null {
  if (hw === 'nvenc') return deviceName && /quadro|tesla|rtx a\d|rtx \d000 ada|\b[ahlt]\d{1,3}\b|grid/i.test(deviceName) ? null : 12;
  if (hw === 'v4l2m2m') return 1; // Raspberry Pi 4 bcm2835 encoder: effectively one 1080p30 stream
  if (hw === 'rkmpp') return null;
  return null;
}

/**
 * NVIDIA's driver has no free place for one more conversion (maxEncoderSessions): films and other programs have them all. That says
 * nothing about the card. `stderr`: what ffmpeg has said.
 */
export function noFreePlace(stderr: string): boolean {
  return /OpenEncodeSessionEx failed: (?:out of memory \(10\)|incompatible client key \(21\))/.test(stderr);
}
