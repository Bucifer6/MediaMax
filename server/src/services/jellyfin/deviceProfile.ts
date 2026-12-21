/**
 * Jellyfin apps: the app's DeviceProfile (sent with PlaybackInfo) turned into Vibe's DeviceProfile, so Vibe's own
 * decision (playback.ts decide) chooses direct play, remux or transcode.
 *
 * Vibe's profile has one set of limits, Jellyfin's has one per codec. The codec profiles are therefore read for the
 * media's own video codec (`opts.media`): only its entries (and those naming no codec) count.
 */
import type { DeviceProfile, LiveDecodeCapabilities, MediaSource, SubtitleFormat, VideoRangeCapabilities } from '@mediamax/shared';

export interface JfProfileCondition {
  Condition?: string;
  Property?: string;
  Value?: string | null;
  IsRequired?: boolean;
}

export interface JfDeviceProfile {
  Name?: string | null;
  MaxStreamingBitrate?: number | null;
  MaxStaticBitrate?: number | null;
  DirectPlayProfiles?: { Container?: string | null; AudioCodec?: string | null; VideoCodec?: string | null; Type?: string }[] | null;
  TranscodingProfiles?: { Container?: string | null; Type?: string; VideoCodec?: string | null; AudioCodec?: string | null; Protocol?: string; MaxAudioChannels?: string | null }[] | null;
  CodecProfiles?: { Type?: string; Codec?: string | null; Conditions?: JfProfileCondition[] | null; ApplyConditions?: JfProfileCondition[] | null }[] | null;
  SubtitleProfiles?: { Format?: string | null; Method?: string }[] | null;
}

const list = (s: string | null | undefined, sep = ',') => (s ?? '').split(sep).map((x) => x.trim().toLowerCase()).filter(Boolean);
const same = (a: string | undefined, b: string) => (a ?? '').toLowerCase() === b.toLowerCase();
/** Vibe's codec names (decide() normalises the same way). */
const codecName = (c: string) => (c === 'h265' ? 'hevc' : c === 'avc' ? 'h264' : c);

/** Jellyfin's VideoRangeType of the media. */
function rangeTypeOf(m: MediaSource): string {
  const vr = m.videoRange;
  if (vr?.dolbyVision || vr?.hdrFormat === 'dolbyvision') {
    if (vr.dolbyVision?.el) return 'doviwithel';
    const dv: Record<string, string> = { hdr10: 'doviwithhdr10', hlg: 'doviwithhlg', sdr: 'doviwithsdr' };
    return dv[vr.fallback ?? ''] ?? 'dovi';
  }
  if (!vr) return m.hdr ? 'hdr10' : 'sdr';
  const plain: Record<string, string> = { hdr10: 'hdr10', hdr10plus: 'hdr10plus', hlg: 'hlg' };
  return plain[vr.hdrFormat] ?? 'sdr';
}

const RANGE_TYPES = ['sdr', 'hdr10', 'hlg', 'dovi', 'doviwithhdr10', 'doviwithhlg', 'doviwithsdr', 'doviwithel', 'doviwithhdr10plus', 'doviwithelhdr10plus', 'hdr10plus'];

/** The media's value of a condition property, lower-cased (undefined: unknown or not modelled). */
function mediaValue(m: MediaSource, property: string): string | number | undefined {
  switch (property.toLowerCase()) {
    case 'width': return m.width ?? undefined;
    case 'height': return m.height ?? undefined;
    case 'videobitdepth': return m.videoRange?.bitDepth ?? undefined;
    case 'videorangetype': return rangeTypeOf(m);
    case 'videoprofile': return m.videoRange?.codecProfile?.toLowerCase() ?? undefined;
    default: return undefined;
  }
}

/** An ApplyCondition holds for the media. Unknown values and other properties count as met. */
function applies(c: JfProfileCondition, m: MediaSource | undefined): boolean {
  const v = m && c.Property ? mediaValue(m, c.Property) : undefined;
  if (v === undefined) return true;
  const values = list(c.Value, '|');
  const num = Number(c.Value);
  switch ((c.Condition ?? '').toLowerCase()) {
    case 'equals': case 'equalsany': return values.includes(String(v).toLowerCase());
    case 'notequals': case 'notequalsany': return !values.includes(String(v).toLowerCase());
    case 'lessthanequal': return !Number.isFinite(num) || Number(v) <= num;
    case 'greaterthanequal': return !Number.isFinite(num) || Number(v) >= num;
    default: return true;
  }
}

const isPositive = (c: string | undefined) => (c ?? '').toLowerCase().startsWith('equals');
const isNegative = (c: string | undefined) => (c ?? '').toLowerCase().startsWith('notequals');

/** The profile is the client's JSON: a list that isn't a list, or an entry that isn't an object, is a bad request (throws). */
function assertShape(dp: JfDeviceProfile): void {
  const record = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v);
  for (const name of ['DirectPlayProfiles', 'TranscodingProfiles', 'CodecProfiles'] as const) {
    const l = dp[name] as unknown;
    if (l === undefined || l === null) continue;
    if (!Array.isArray(l) || !l.every(record)) throw new TypeError(`${name} is not a list of objects`);
  }
  for (const cp of dp.CodecProfiles ?? []) {
    for (const name of ['Conditions', 'ApplyConditions'] as const) {
      const l = cp[name] as unknown;
      if (l !== undefined && l !== null && (!Array.isArray(l) || !l.every(record))) throw new TypeError(`${name} is not a list of objects`);
    }
  }
}

/** One Audio direct-play entry of the client's profile (lower case; an empty list means any). */
export interface AudioEntry { containers: string[]; codecs: string[] }

const CONTAINER_ALIASES = [['m4a', 'mp4', 'm4b', 'mov'], ['ogg', 'oga'], ['webm', 'webma'], ['mkv', 'mka']];
const containerKey = (c: string) => CONTAINER_ALIASES.find((g) => g.includes(c))?.[0] ?? c;

/**
 * What the client direct-plays of this song: the song's own container and codec when one entry names both (or leaves
 * them open), else nothing (empty lists override Vibe's defaults, so the song is transcoded). Never a union of entries.
 */
export function audioDirectProfile(entries: AudioEntry[], media: MediaSource): { containers: string[]; audioCodecs: string[] } {
  const none = { containers: [], audioCodecs: [] };
  const container = (media.container ?? '').toLowerCase();
  if (!container) return none;
  const codec = (media.audioStreams[0]?.codec ?? '').toLowerCase();
  const ok = entries.some((e) => (!e.containers.length || e.containers.some((c) => containerKey(c) === containerKey(container)))
    && (!e.codecs.length || e.codecs.includes(codec)));
  return ok ? { containers: [container], audioCodecs: [codec] } : none;
}

export function toVibeProfile(
  dp: JfDeviceProfile | undefined,
  opts: { maxStreamingBitrate?: number; maxAudioChannels?: number; client: string; media?: MediaSource },
): { profile: DeviceProfile; subtitleFormats: SubtitleFormat[] } {
  if (dp) assertShape(dp);
  const media = opts.media;
  const mediaCodec = media?.videoCodec ? codecName(media.videoCodec.toLowerCase()) : null;
  const profile: DeviceProfile = { canSelectAudioTrack: true };
  if (/android/i.test(opts.client)) profile.player = 'exoplayer';

  const bitrate = opts.maxStreamingBitrate ?? dp?.MaxStreamingBitrate ?? null;
  if (bitrate) profile.maxBitrate = Math.round(bitrate / 1000);

  if (dp) {
    const direct = dp.DirectPlayProfiles ?? [];
    const containers = new Set<string>();
    const videoCodecs = new Set<string>();
    const audioCodecs = new Set<string>();
    for (const d of direct) {
      const type = (d.Type ?? '').toLowerCase();
      if (type === 'video') {
        for (const c of list(d.Container)) containers.add(c);
        for (const c of list(d.VideoCodec)) videoCodecs.add(codecName(c));
      }
      if (type === 'video' || type === 'audio') for (const c of list(d.AudioCodec)) audioCodecs.add(codecName(c));
    }
    profile.supportsHls = (dp.TranscodingProfiles ?? []).some((t) => same(t.Protocol, 'hls'));

    // The codec profiles that speak for this media: Video entries for its codec (or for every codec) whose
    // ApplyConditions hold. Without media, none: no width/height/range limits.
    const counted = !media ? [] : (dp.CodecProfiles ?? []).filter((cp) => same(cp.Type, 'video')
      && (!cp.Codec || (mediaCodec != null && list(cp.Codec).map(codecName).includes(mediaCodec)))
      && (cp.ApplyConditions ?? []).every((c) => applies(c, media)));
    const conditions = counted.flatMap((cp) => (cp.Conditions ?? []).map((c) => ({ c, apply: cp.ApplyConditions ?? [] })));
    const prop = (name: string) => conditions.filter(({ c }) => same(c.Property, name));

    const lte = (name: string) => prop(name).filter(({ c }) => same(c.Condition, 'lessthanequal'))
      .map(({ c }) => Number(c.Value)).filter((n) => Number.isFinite(n) && n > 0);
    const widths = lte('Width');
    const heights = lte('Height');
    if (widths.length) profile.maxWidth = Math.min(...widths);
    if (heights.length) profile.maxHeight = Math.min(...heights);

    if (media && mediaCodec) {
      const profileConds = prop('VideoProfile');
      // `VideoProfile Equals none`: the app has no decoder for this codec (Android TV lists it for direct play anyway).
      if (profileConds.some(({ c }) => isPositive(c.Condition) && list(c.Value, '|').every((v) => v === 'none'))) videoCodecs.delete(mediaCodec);
      const has10 = (vals: string[]) => vals.some((v) => v.includes('10'));
      const no10bit = lte('VideoBitDepth').some((n) => n < 10)
        || profileConds.some(({ c }) => (isPositive(c.Condition) && !has10(list(c.Value, '|'))) || (isNegative(c.Condition) && has10(list(c.Value, '|'))));
      profile.tenBitCodecs = no10bit ? [] : [mediaCodec];

      // Codec tags (Swiftfin/AVPlayer: hvc1|dvh1 only). Vibe doesn't store a file's tag, so HEVC in mp4/mov isn't
      // direct-played; Vibe's HEVC remux writes hvc1 (transcoder.ts), so it is remuxed instead.
      if (mediaCodec === 'hevc' && prop('VideoCodecTag').some(({ c }) => c.IsRequired)) {
        for (const c of ['mp4', 'm4v', 'mov']) containers.delete(c);
      }

      const rangeConds = prop('VideoRangeType');
      if (rangeConds.length) profile.videoRange = videoRangeOf(rangeConds);
    }

    profile.containers = [...containers];
    profile.videoCodecs = [...videoCodecs];
    profile.audioCodecs = [...audioCodecs];
    if (media && !media.videoCodec) {
      const entries = direct.filter((d) => (d.Type ?? '').toLowerCase() === 'audio')
        .map((d) => ({ containers: list(d.Container), codecs: list(d.AudioCodec).map(codecName) }));
      const a = audioDirectProfile(entries, media);
      profile.containers = a.containers;
      profile.audioCodecs = a.audioCodecs;
    }
  }

  const hlsChannels = Number(dp?.TranscodingProfiles?.find((t) => same(t.Protocol, 'hls'))?.MaxAudioChannels);
  const channelLimits = (dp?.CodecProfiles ?? [])
    .filter((cp) => (cp.ApplyConditions ?? []).every((c) => applies(c, media)))
    .flatMap((cp) => cp.Conditions ?? [])
    .filter((c) => same(c.Property, 'AudioChannels') && same(c.Condition, 'lessthanequal'))
    .map((c) => Number(c.Value)).filter((n) => Number.isFinite(n) && n > 0);
  const channels = opts.maxAudioChannels ?? (Number.isFinite(hlsChannels) && hlsChannels > 0 ? hlsChannels : channelLimits.length ? Math.min(...channelLimits) : undefined);
  if (channels) profile.maxAudioChannels = channels;

  return { profile, subtitleFormats: subtitleFormatsOf(dp) };
}

/**
 * Supported VideoRangeTypes from the counted conditions (each one narrows the set). Equals/EqualsAny list the
 * supported values; NotEquals/NotEqualsAny the unsupported ones, within the range types the condition applies to:
 * its own VideoRangeType ApplyConditions if it has them (Android TV only applies its exclude list to the excluded
 * types), else all of them.
 */
function videoRangeOf(conds: { c: JfProfileCondition; apply: JfProfileCondition[] }[]): VideoRangeCapabilities {
  let supported = new Set(RANGE_TYPES);
  for (const { c, apply } of conds) {
    const values = list(c.Value, '|').filter((v) => v !== 'doviinvalid');
    const scope = apply.filter((a) => same(a.Property, 'VideoRangeType') && isPositive(a.Condition)).flatMap((a) => list(a.Value, '|'));
    const domain = scope.length ? RANGE_TYPES.filter((t) => scope.includes(t)) : RANGE_TYPES;
    const ok = isPositive(c.Condition) ? domain.filter((t) => values.includes(t))
      : isNegative(c.Condition) ? domain.filter((t) => !values.includes(t))
      : domain;
    supported = new Set([...supported].filter((t) => ok.includes(t)));
  }
  return {
    hdr10: supported.has('hdr10'),
    hlg: supported.has('hlg'),
    hdr10Plus: supported.has('hdr10plus'),
    dolbyVision: supported.has('dovi'),
  };
}

const SUBTITLE_FORMATS: Record<string, SubtitleFormat> = {
  srt: 'srt', subrip: 'srt', vtt: 'vtt', webvtt: 'vtt', ass: 'ass', ssa: 'ass',
  pgs: 'pgs', pgssub: 'pgs', dvdsub: 'vobsub', vobsub: 'vobsub', dvbsub: 'dvb',
};

/** Formats the app renders itself (External or Embed delivery), in Vibe's names. */
function subtitleFormatsOf(dp: JfDeviceProfile | undefined): SubtitleFormat[] {
  const out = new Set<SubtitleFormat>();
  for (const s of dp?.SubtitleProfiles ?? []) {
    if (!same(s.Method, 'external') && !same(s.Method, 'embed')) continue;
    const f = SUBTITLE_FORMATS[(s.Format ?? '').toLowerCase()];
    if (f) out.add(f);
  }
  return [...out];
}

/** The formats (lower case) the client loads as separate subtitle files. The profile is the client's JSON: nothing in it is trusted. */
export function externalSubtitleFormats(dp: JfDeviceProfile | undefined): string[] {
  const list = dp?.SubtitleProfiles;
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const e of list as unknown[]) {
    if (!e || typeof e !== 'object') continue;
    const { Format, Method } = e as { Format?: unknown; Method?: unknown };
    if (typeof Format === 'string' && typeof Method === 'string' && Method.toLowerCase() === 'external') out.push(Format.toLowerCase());
  }
  return out;
}

/**
 * The audio codecs (lower case, Vibe's names) the client plays inside HLS: the AudioCodec list of its first Video HLS
 * transcoding profile. [] when there is none or the shape is wrong; never throws (the profile is the client's JSON).
 */
export function hlsAudioCodecs(dp: JfDeviceProfile | undefined): string[] {
  const hls = records(dp?.TranscodingProfiles).find((t) => same(text(t.Type), 'video') && same(text(t.Protocol), 'hls'));
  return hls ? list(text(hls.AudioCodec)).map(codecName) : [];
}

/** The entries of one of the profile's lists that are objects (the profile is the client's JSON). */
const records = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter((e): e is Record<string, unknown> => !!e && typeof e === 'object' && !Array.isArray(e)) : [];
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * What the player decodes of a live channel, in Vibe's terms (livetv.ts liveNeedsReencode): the video codecs of its
 * Video direct-play entries and of its MPEG-TS or HLS transcoding entries, and whether it takes interlaced video (not
 * when a codec condition says IsInterlaced must be false). undefined when it names no codec; never throws.
 */
export function liveCapabilitiesOf(dp: JfDeviceProfile | undefined): LiveDecodeCapabilities | undefined {
  if (!dp || typeof dp !== 'object') return undefined;
  const p = dp as Record<string, unknown>;
  const codecs = new Set<string>();
  const add = (v: unknown) => {
    for (const c of list(text(v))) codecs.add(c === 'mpeg2' ? 'mpeg2video' : codecName(c));
  };
  for (const e of records(p.DirectPlayProfiles)) if (same(text(e.Type), 'video')) add(e.VideoCodec);
  for (const e of records(p.TranscodingProfiles)) if (same(text(e.Container), 'ts') || same(text(e.Protocol), 'hls')) add(e.VideoCodec);
  if (!codecs.size) return undefined;
  const progressiveOnly = records(p.CodecProfiles).some((cp) => records(cp.Conditions).some((c) => {
    if (!same(text(c.Property), 'isinterlaced')) return false;
    const cond = text(c.Condition).toLowerCase();
    const value = text(c.Value).toLowerCase();
    return (cond === 'equals' && value === 'false') || (cond === 'notequals' && value === 'true');
  }));
  return { videoCodecs: [...codecs], interlaced: !progressiveOnly };
}
