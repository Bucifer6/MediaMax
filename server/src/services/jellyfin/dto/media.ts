/** Jellyfin apps: MediaSourceInfo and MediaStream DTOs. */
import type { Item, MediaSource, PlaybackInfo } from '@mediamax/shared';
import { toGuid } from '../ids.js';
import { msToTicks } from '../ticks.js';
import { lang2 } from '../../playerPrefs.js';
import { hasSegments } from './segments.js';

type JfMediaStream = Record<string, unknown>;
type JfMediaSource = Record<string, unknown>;

const IMAGE_SUB = /pgs|dvd|dvb|vobsub|^sup$/i;

/** Jellyfin's VideoRange and VideoRangeType for the file's dynamic range. */
function rangeOf(m: MediaSource): { VideoRange: string; VideoRangeType: string } {
  const r = m.videoRange;
  if (!r) return { VideoRange: 'Unknown', VideoRangeType: 'Unknown' };
  switch (r.hdrFormat) {
    case 'sdr': return { VideoRange: 'SDR', VideoRangeType: 'SDR' };
    case 'hdr10': return { VideoRange: 'HDR', VideoRangeType: 'HDR10' };
    case 'hdr10plus': return { VideoRange: 'HDR', VideoRangeType: 'HDR10Plus' };
    case 'hlg': return { VideoRange: 'HDR', VideoRangeType: 'HLG' };
    case 'dolbyvision': {
      const dv: Record<string, string> = { hdr10: 'DOVIWithHDR10', hlg: 'DOVIWithHLG', sdr: 'DOVIWithSDR' };
      return { VideoRange: 'HDR', VideoRangeType: dv[r.fallback ?? ''] ?? 'DOVI' };
    }
    default: return { VideoRange: 'Unknown', VideoRangeType: 'Unknown' };
  }
}

const CHANNELS: Record<number, string> = { 1: 'Mono', 2: 'Stereo', 6: '5.1', 8: '7.1' };

/** Keys every MediaStream carries (the Kotlin SDK has no defaults for them). */
const base = (type: string, index: number): JfMediaStream => ({
  Type: type, Index: index, IsInterlaced: false, IsDefault: false, IsForced: false, IsHearingImpaired: false, IsExternal: false,
  IsTextSubtitleStream: false, SupportsExternalStream: false, IsOriginal: false,
});

/**
 * Jellyfin's stream order for a media: the video (position 0, when there is one), the audio streams, then the
 * subtitle streams. A stream's Jellyfin index is its position; Vibe's own indices are ffprobe's (and 1000+ for
 * sidecar files), so the two are told apart by this pure map (R2-7). The video has no Vibe index.
 */
export function jfStreamIndex(m: MediaSource): { toVibe(jf: number): number | undefined; toJf(vibe: number): number | undefined } {
  const lead = m.videoCodec ? 1 : 0;
  const vibe = [...m.audioStreams.map((s) => s.index), ...m.subtitleStreams.map((s) => s.index)];
  return {
    toVibe: (jf) => (Number.isInteger(jf) && jf >= lead ? vibe[jf - lead] : undefined),
    toJf: (v) => {
      const i = vibe.indexOf(v);
      return i < 0 ? undefined : i + lead;
    },
  };
}

const languageNames = new Intl.DisplayNames(['en'], { type: 'language' });
function languageName(language: string | null | undefined): string {
  const code = lang2(language);
  if (!code) return 'Unknown';
  try {
    return languageNames.of(code) || 'Unknown';
  } catch {
    return 'Unknown';
  }
}

/** `burnedIndex`: the Jellyfin position of a subtitle burned into a transcode; it is sent as `Encode`, with no `DeliveryUrl`. */
export function mediaStreamsDto(m: MediaSource, opts: { itemGuid: string; mediaGuid: string; token?: string; externalSubs?: string[]; burnedIndex?: number }): JfMediaStream[] {
  const out: JfMediaStream[] = [];
  if (m.videoCodec) {
    out.push({
      ...base('Video', 0), Codec: m.videoCodec, Width: m.width ?? undefined, Height: m.height ?? undefined,
      BitDepth: m.videoRange?.bitDepth ?? undefined, ...rangeOf(m),
      ...(m.videoRange?.frameRate ? { RealFrameRate: m.videoRange.frameRate, AverageFrameRate: m.videoRange.frameRate } : {}),
      IsDefault: true,
    });
  }
  for (const a of m.audioStreams) {
    out.push({
      ...base('Audio', out.length), Codec: a.codec, Language: a.language ?? undefined, Title: a.title ?? undefined,
      DisplayTitle: a.formatLabel || `${a.codec.toUpperCase()} ${CHANNELS[a.channels] ?? `${a.channels} ch`}`,
      Channels: a.channels, ChannelLayout: a.channelLayout ?? undefined, IsDefault: a.default,
      AudioSpatialFormat: a.atmos ? 'DolbyAtmos' : a.dtsX ? 'DTSX' : 'None',
    });
  }
  const wanted = (opts.externalSubs ?? []).map((f) => f.toLowerCase());
  for (const s of m.subtitleStreams) {
    const position = out.length;
    const text = !IMAGE_SUB.test(s.codec);
    const codec = s.codec.toLowerCase();
    const own = codec === 'ass' || codec === 'ssa' ? 'ass' : codec === 'webvtt' ? 'vtt' : 'srt';
    const fmt = wanted.includes(own) ? own : wanted.includes('vtt') || wanted.includes('webvtt') ? 'vtt' : own;
    out.push({
      ...base('Subtitle', position), Codec: s.codec, Language: s.language ?? undefined, Title: s.title ?? undefined,
      DisplayTitle: `${languageName(s.language)} - ${s.codec.toUpperCase()}${s.forced ? ' - Forced' : ''}${s.external ? ' - External' : ''}`,
      IsDefault: s.default, IsForced: s.forced, IsExternal: s.external, IsTextSubtitleStream: text, SupportsExternalStream: text,
      ...(!text || position === opts.burnedIndex ? { DeliveryMethod: 'Encode' }
        : opts.token ? { DeliveryMethod: 'External', DeliveryUrl: `/videos/${opts.itemGuid}/${opts.mediaGuid}/subtitles/${position}/stream.${fmt}?ApiKey=${encodeURIComponent(opts.token)}` }
        : {}),
    });
  }
  return out;
}

export function mediaSourceDto(it: Item, m: MediaSource, play: { info: PlaybackInfo; token: string; audioIndex?: number | null; subtitleIndex?: number | null; externalSubs?: string[]; burnedIndex?: number } | null): JfMediaSource {
  const Id = toGuid('media', m.id);
  const itemGuid = toGuid('item', it.id);
  const streams = mediaStreamsDto(m, { itemGuid, mediaGuid: Id, token: play?.token, externalSubs: play?.externalSubs, burnedIndex: play?.burnedIndex });
  const map = jfStreamIndex(m);
  const audio = m.audioStreams.find((a) => a.default) ?? m.audioStreams[0];
  const sub = m.subtitleStreams.find((s) => s.default || s.forced);
  const defaultAudio = play?.audioIndex ?? (audio ? map.toJf(audio.index) : undefined);
  const defaultSub = play?.subtitleIndex ?? (sub ? map.toJf(sub.index) : undefined) ?? -1;
  const method = play?.info.method;
  return {
    Id,
    Protocol: 'File',
    Type: 'Default',
    IsRemote: false,
    Container: m.container ?? undefined,
    Size: m.size || undefined,
    Bitrate: m.bitrate ? m.bitrate * 1000 : undefined,
    Name: m.edition || m.resolutionLabel || it.title,
    RunTimeTicks: msToTicks(m.durationMs || it.durationMs),
    ETag: play ? `${Id}~${play.info.sessionId}~${play.token}` : Id,
    ReadAtNativeFramerate: false,
    IgnoreDts: false,
    IgnoreIndex: false,
    GenPtsInput: false,
    IsInfiniteStream: false,
    RequiresOpening: false,
    RequiresClosing: false,
    RequiresLooping: false,
    SupportsProbing: false,
    SupportsDirectPlay: play ? method === 'direct' : true,
    SupportsDirectStream: play ? method === 'remux' : true,
    SupportsTranscoding: play ? method !== 'direct' : true,
    ...(play ? {
      TranscodingUrl: method === 'direct' ? null : `/videos/${itemGuid}/hls/${play.info.sessionId}/master.m3u8?ApiKey=${encodeURIComponent(play.token)}&PlaySessionId=${encodeURIComponent(play.info.sessionId)}`,
      ...(method === 'direct' ? {} : { TranscodingContainer: 'ts' }),
    } : {}),
    TranscodingSubProtocol: play && method !== 'direct' ? 'hls' : 'http',
    HasSegments: hasSegments(play ? play.info.markers : it.markers ?? []),
    MediaStreams: streams,
    DefaultAudioStreamIndex: defaultAudio,
    DefaultSubtitleStreamIndex: defaultSub,
  };
}
