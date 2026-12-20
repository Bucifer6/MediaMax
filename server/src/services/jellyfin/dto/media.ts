/** Jellyfin apps: MediaSourceInfo and MediaStream DTOs. */
import type { Item, MediaSource, PlaybackInfo } from '@mediamax/shared';
import { toGuid } from '../ids.js';
import { msToTicks } from '../ticks.js';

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

export function mediaStreamsDto(m: MediaSource, opts: { itemGuid: string; mediaGuid: string; token?: string }): JfMediaStream[] {
  const out: JfMediaStream[] = [];
  if (m.videoCodec) {
    const used = new Set([...m.audioStreams, ...m.subtitleStreams].map((s) => s.index));
    let index = 0;
    while (used.has(index)) index++;
    out.push({
      ...base('Video', index), Codec: m.videoCodec, Width: m.width ?? undefined, Height: m.height ?? undefined,
      BitDepth: m.videoRange?.bitDepth ?? undefined, ...rangeOf(m),
      ...(m.videoRange?.frameRate ? { RealFrameRate: m.videoRange.frameRate, AverageFrameRate: m.videoRange.frameRate } : {}),
      IsDefault: true,
    });
  }
  for (const a of m.audioStreams) {
    out.push({
      ...base('Audio', a.index), Codec: a.codec, Language: a.language ?? undefined, Title: a.title ?? undefined,
      DisplayTitle: a.formatLabel || `${a.codec.toUpperCase()} ${CHANNELS[a.channels] ?? `${a.channels} ch`}`,
      Channels: a.channels, ChannelLayout: a.channelLayout ?? undefined, IsDefault: a.default,
      AudioSpatialFormat: a.atmos ? 'DolbyAtmos' : a.dtsX ? 'DTSX' : 'None',
    });
  }
  for (const s of m.subtitleStreams) {
    const text = !IMAGE_SUB.test(s.codec);
    const codec = s.codec.toLowerCase();
    const fmt = codec === 'ass' || codec === 'ssa' ? 'ass' : codec === 'webvtt' ? 'vtt' : 'srt';
    out.push({
      ...base('Subtitle', s.index), Codec: s.codec, Language: s.language ?? undefined, Title: s.title ?? undefined,
      IsDefault: s.default, IsForced: s.forced, IsExternal: s.external, IsTextSubtitleStream: text, SupportsExternalStream: text,
      ...(!text ? { DeliveryMethod: 'Encode' }
        : opts.token ? { DeliveryMethod: 'External', DeliveryUrl: `/videos/${opts.itemGuid}/${opts.mediaGuid}/subtitles/${s.index}/stream.${fmt}?ApiKey=${encodeURIComponent(opts.token)}` }
        : {}),
    });
  }
  return out;
}

export function mediaSourceDto(it: Item, m: MediaSource, play: { info: PlaybackInfo; token: string } | null): JfMediaSource {
  const Id = toGuid('media', m.id);
  const itemGuid = toGuid('item', it.id);
  const streams = mediaStreamsDto(m, { itemGuid, mediaGuid: Id, token: play?.token });
  const audio = m.audioStreams.find((a) => a.default) ?? m.audioStreams[0];
  const sub = m.subtitleStreams.find((s) => s.default || s.forced);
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
      TranscodingUrl: method === 'direct' ? null : `/videos/${itemGuid}/hls/${play.info.sessionId}/master.m3u8?ApiKey=${encodeURIComponent(play.token)}`,
      ...(method === 'direct' ? {} : { TranscodingContainer: 'ts' }),
    } : {}),
    TranscodingSubProtocol: 'hls',
    HasSegments: false,
    MediaStreams: streams,
    DefaultAudioStreamIndex: audio?.index,
    DefaultSubtitleStreamIndex: sub?.index ?? -1,
  };
}
