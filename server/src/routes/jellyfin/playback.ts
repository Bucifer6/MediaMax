/**
 * Jellyfin apps: PlaybackInfo (Vibe's own playback decision, through startPlayback), the direct stream, HLS, external
 * subtitles, stopping a transcode and the bitrate test. The media routes hand over to Vibe's own stream handlers.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Item, PlaybackRequest } from '@mediamax/shared';
import { authenticate, type AuthContext } from '../../services/auth.js';
import { getItem } from '../../services/items.js';
import { assertWatchingAllowed } from '../../services/parental.js';
import { getSession, preparePlayback, startPlayback, stopSession } from '../../services/playback.js';
import { parseUniversal, universalKey, universalRequest, universalSession } from '../../services/jellyfin/audio.js';
import { externalSubtitleFormats, hlsAudioCodecs, toVibeProfile, type JfDeviceProfile } from '../../services/jellyfin/deviceProfile.js';
import { jfStreamIndex, mediaSourceDto } from '../../services/jellyfin/dto/media.js';
import { toGuid, vibeIdOf } from '../../services/jellyfin/ids.js';
import { subtitleTrackEvents } from '../../services/jellyfin/subtitles.js';
import { ticksToMs } from '../../services/jellyfin/ticks.js';
import { db } from '../../db.js';
import { clientHints, remoteAddr } from '../../http.js';
import { HttpError, badRequest, notFound } from '../../util/errors.js';
import { serveDirect, serveHls } from '../playback.js';
import { chargeBandwidthTest, serveSubtitle } from '../streaming.js';
import { livePlaybackInfo } from './livetvPlayback.js';
import { route, type JfCall } from './router.js';

const unauthorized = () => new HttpError(401, 'Authentication required', 'unauthorized');
const NOT_ALLOWED = new Set(['remote_not_allowed', 'outside_viewing_hours', 'forbidden']);
const RATE_LIMITED = new Set(['stream_limit', 'transcoder_busy']);
const BITRATE_TEST_MAX = 10 * 1024 * 1024;

/** The item for a GUID, with its media; 404 when it isn't one the user may see. */
function itemFor(c: JfCall, guid: string): Item {
  const id = vibeIdOf(guid, 'item');
  if (!id) throw notFound('Item not found');
  return getItem(c.auth!.user, id, true);
}

/** PlaybackInfo values: the body's (names matched without regard to case), else the query's. */
function reader(c: JfCall) {
  const body = new Map<string, unknown>();
  if (c.body && typeof c.body === 'object') for (const [k, v] of Object.entries(c.body)) body.set(k.toLowerCase(), v);
  const raw = (name: string): unknown => {
    const v = body.get(name.toLowerCase());
    return v !== undefined && v !== null ? v : c.q.get(name);
  };
  return {
    raw,
    int: (name: string): number | undefined => {
      const v = raw(name);
      const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*-?\d+\s*$/.test(v) ? parseInt(v, 10) : NaN;
      return Number.isFinite(n) ? Math.trunc(n) : undefined;
    },
    bool: (name: string): boolean | undefined => {
      const v = raw(name);
      if (typeof v === 'boolean') return v;
      const s = typeof v === 'string' ? v.toLowerCase() : '';
      return s === 'true' ? true : s === 'false' ? false : undefined;
    },
  };
}

async function playbackInfo(c: JfCall) {
  // A channel plays through Vibe's Live TV (livetvPlayback.ts).
  const ch = vibeIdOf(c.params.itemId, 'channel');
  if (ch) return livePlaybackInfo(c, ch);
  const auth = c.auth!;
  const item = itemFor(c, c.params.itemId);
  const r = reader(c);
  const wanted = vibeIdOf(String(r.raw('MediaSourceId') ?? ''), 'media');
  const media = item.media?.find((m) => m.id === wanted) ?? item.media?.[0];
  const dp = r.raw('DeviceProfile');
  const jfProfile = dp && typeof dp === 'object' ? (dp as JfDeviceProfile) : undefined;
  let converted: ReturnType<typeof toVibeProfile>;
  try {
    converted = toVibeProfile(jfProfile, {
      maxStreamingBitrate: r.int('MaxStreamingBitrate'), maxAudioChannels: r.int('MaxAudioChannels'), client: c.client.client, media,
    });
  } catch {
    throw badRequest('Invalid DeviceProfile');
  }
  const { profile, subtitleFormats } = converted;
  // The client names tracks by Jellyfin position; Vibe's startPlayback by its own stream index (R2-7).
  const map = media ? jfStreamIndex(media) : null;
  const jfAudio = r.int('AudioStreamIndex');
  const jfSub = r.int('SubtitleStreamIndex');
  const subtitleStreamIndex = jfSub === undefined || jfSub < 0 ? null : map?.toVibe(jfSub) ?? null;
  const audioStreamIndex = jfAudio === undefined || jfAudio < 0 ? undefined : map?.toVibe(jfAudio);
  const directPlay = r.bool('EnableDirectPlay');
  const directStream = r.bool('EnableDirectStream');
  const forceTranscode = directPlay === false && directStream === false;
  // Audio the app plays inside HLS stays a copy when the full-timeline upgrade encodes the video (surround
  // passthrough). Not on the app's retry with both off: that may be because of the audio, so it is re-encoded.
  const keepAudioCodecs = forceTranscode ? [] : hlsAudioCodecs(jfProfile);
  const burn = r.bool('AlwaysBurnInSubtitleWhenTranscoding') === true && subtitleStreamIndex !== null;
  const req: PlaybackRequest = {
    mediaId: media?.id,
    // Always explicit: without it startPlayback starts from the stored resume point, not media time 0.
    startMs: ticksToMs(r.raw('StartTimeTicks')) ?? 0,
    audioStreamIndex,
    subtitleStreamIndex,
    deviceProfile: profile,
    subtitleFormats,
    fullTimeline: true,
    ...(forceTranscode ? { forceTranscode: true } : directPlay === false ? { noDirectPlay: true } : {}),
    ...(keepAudioCodecs.length ? { keepAudioCodecs } : {}),
    ...(burn ? { burnSubtitles: true } : {}),
  };
  try {
    const info = await startPlayback(auth, item.id, req, remoteAddr(c.req), clientHints(c.req));
    const played = item.media?.find((m) => m.id === info.mediaId) ?? media;
    if (!played) throw notFound('Nothing to play');
    const asked = played.id === media?.id;
    const play = {
      info, token: auth.token, externalSubs: externalSubtitleFormats(jfProfile),
      // Only a track that exists in this media is echoed back.
      audioIndex: asked && audioStreamIndex !== undefined ? jfAudio : undefined,
      subtitleIndex: asked && jfSub !== undefined ? (subtitleStreamIndex === null ? -1 : jfSub) : undefined,
      // A burned subtitle is in the picture, so the app must not also fetch it.
      burnedIndex: asked && burn && info.method !== 'direct' ? jfSub : undefined,
    };
    return { MediaSources: [mediaSourceDto(item, played, play)], PlaySessionId: info.sessionId };
  } catch (e) {
    if (e instanceof HttpError && e.code && NOT_ALLOWED.has(e.code)) return { MediaSources: [], ErrorCode: 'NotAllowed' };
    if (e instanceof HttpError && e.code && RATE_LIMITED.has(e.code)) return { MediaSources: [], ErrorCode: 'RateLimitExceeded' };
    throw e;
  }
}

route('POST', '/Items/{itemId}/PlaybackInfo', playbackInfo);
route('GET', '/Items/{itemId}/PlaybackInfo', playbackInfo, { startsSession: true });

/** Point a Jellyfin request at one of Vibe's own stream handlers. */
function handOver<P, Q>(c: JfCall, auth: AuthContext, params: P, query?: Q) {
  const req = c.req as FastifyRequest & { params: P; query: Q };
  req.auth = auth;
  req.params = params;
  if (query) req.query = query;
  return req as unknown as FastifyRequest<{ Params: P; Querystring: Q }>;
}

/** `/Videos/{id}/stream`: the PlaybackInfo ETag (`guid~session~token`) in `tag` is the permission, else the client's auth. */
async function stream(c: JfCall) {
  const [tagGuid, tagSession, tagToken] = (c.q.get('tag') ?? '').split('~');
  const fromTag = tagToken ? authenticate(tagToken) : null;
  const auth: AuthContext | null = fromTag ? { ...fromTag, viaUrlToken: true, inAddress: true } : c.auth;
  if (!auth) throw unauthorized();
  const itemId = vibeIdOf(c.params.itemId, 'item');
  if (!itemId) throw notFound('Item not found');
  const mediaId = vibeIdOf(c.q.get('mediaSourceId'), 'media') ?? vibeIdOf(tagGuid, 'media') ?? getItem(auth.user, itemId, true).media?.[0]?.id;
  if (!mediaId) throw notFound('Media not found');
  const req = handOver(c, auth, { mediaId }, { session: tagSession || c.q.get('playSessionId') || undefined });
  return serveDirect(req, c.reply as FastifyReply);
}

route('GET', '/Videos/{itemId}/stream', stream, { public: true, media: true });
route('GET', '/Videos/{itemId}/stream.{container}', stream, { public: true, media: true });
route('GET', '/Audio/{itemId}/stream', stream, { public: true, media: true });
route('GET', '/Audio/{itemId}/stream.{container}', stream, { public: true, media: true });

/** What both `/Audio/{id}/universal` handlers start from: the song, its file and the client's request for it. */
function universalCall(c: JfCall) {
  if (!c.auth) throw unauthorized();
  if (/^mm[du]_/.test(c.client.token ?? '')) throw new HttpError(401, 'This token only opens media', 'unauthorized');
  const id = vibeIdOf(c.params.itemId, 'item');
  if (!id) throw notFound('Item not found');
  const item = getItem(c.auth.user, id, true);
  const media = item.media?.[0];
  if (!['track', 'bookpart', 'podcastepisode'].includes(item.type) || !media) throw notFound('Item not found');
  const u = parseUniversal(c.q);
  return { auth: c.auth, item, media, u, req: universalRequest(u, media) };
}

/** `/Audio/{id}/universal`: one Vibe session per client play, however many requests the player makes of it. */
async function universal(c: JfCall) {
  const { auth, item, media, u, req } = universalCall(c);
  const key = universalKey(auth.user.id, auth.deviceRowId, item.id, u.clientSession);
  const sid = await universalSession(key, auth.user.id, item.id, async () => (await startPlayback(auth, item.id, req, remoteAddr(c.req), clientHints(c.req))).sessionId);
  if (getSession(sid)?.method === 'direct') return serveDirect(handOver(c, auth, { mediaId: media.id }, { session: sid }), c.reply);
  return c.reply.code(302).header('Cache-Control', 'no-store')
    .header('Location', `../../videos/${toGuid('item', item.id)}/hls/${sid}/master.m3u8?ApiKey=${encodeURIComponent(auth.token)}&PlaySessionId=${encodeURIComponent(sid)}`).send();
}

/** A HEAD makes Vibe's decision (cached for the GET, a transcode may warm up) and starts no session and no history row. */
async function universalHead(c: JfCall) {
  const { auth, item, media, req } = universalCall(c);
  assertWatchingAllowed(auth.user);
  const prepared = await preparePlayback(auth, item.id, req, remoteAddr(c.req));
  if (prepared.method === 'direct') return serveDirect(handOver(c, auth, { mediaId: media.id }, {}), c.reply);
  return c.reply.code(200).type('application/x-mpegURL').send();
}

route('GET', '/Audio/{itemId}/universal', universal, { media: true, startsSession: true, head: universalHead });

/** The HLS playlists and segments of a session; Vibe's relative child URIs come back to this same route. */
async function hls(c: JfCall) {
  if (!c.auth) throw unauthorized();
  const s = getSession(c.params.sessionId);
  // The GUID in the address must be what the session plays: an item's, or a channel's for a live session.
  if (s) {
    const item = vibeIdOf(c.params.itemId, 'item');
    const channel = item ? null : vibeIdOf(c.params.itemId, 'channel');
    if (item ? s.itemId !== item : !channel || s.channelId !== channel) throw notFound();
  }
  const req = handOver(c, c.auth, { sessionId: c.params.sessionId, file: c.params.file });
  return serveHls(req, c.reply);
}

route('GET', '/Videos/{itemId}/hls/{sessionId}/{file}', hls, { public: true, media: true });

const SUBTITLE_EXT: Record<string, string> = { srt: 'srt', subrip: 'srt', vtt: 'vtt', webvtt: 'vtt', ass: 'ass', ssa: 'ass' };

async function subtitle(c: JfCall) {
  if (!c.auth) throw unauthorized();
  const mediaId = vibeIdOf(c.params.mediaSourceId, 'media');
  const format = c.params.format.toLowerCase();
  const ext = SUBTITLE_EXT[format];
  if (!mediaId || (!ext && format !== 'js') || !/^\d+$/.test(c.params.index)) throw notFound();
  // The index in the URL is a Jellyfin position; Vibe's routes take its own stream index.
  const owner = db.get<{ item_id: string }>('SELECT item_id FROM media WHERE id = ?', mediaId);
  if (!owner) throw notFound('Media not found');
  const media = getItem(c.auth.user, owner.item_id, true).media?.find((m) => m.id === mediaId);
  const vibeIndex = media ? jfStreamIndex(media).toVibe(parseInt(c.params.index, 10)) : undefined;
  if (vibeIndex === undefined) throw notFound('Subtitle not found');
  if (format === 'js') {
    // The cue list is subtitle text like the .srt: sent as text so the address token that the DeliveryUrl carries may open it
    // (addressTokenGuard refuses JSON answers to a token in the address); the website parses the body either way.
    const events = await subtitleTrackEvents(c.auth.user, mediaId, vibeIndex);
    return c.reply.type('text/plain; charset=utf-8').send(JSON.stringify(events));
  }
  const req = handOver(c, c.auth, { mediaId, index: `${vibeIndex}.${ext}` }, {});
  return serveSubtitle(req, c.reply);
}

route('GET', '/Videos/{itemId}/{mediaSourceId}/Subtitles/{index}/Stream.{format}', subtitle, { public: true, media: true });
route('GET', '/Videos/{itemId}/{mediaSourceId}/Subtitles/{index}/{startTicks}/Stream.{format}', subtitle, { public: true, media: true });

route('DELETE', '/Videos/ActiveEncodings', (c) => {
  const sid = c.q.get('playSessionId');
  const s = sid ? getSession(sid) : undefined;
  if (sid && s && s.ctx.user.id === c.auth!.user.id) stopSession(sid, 'stopped');
  return undefined;
});

// One shared block of zeros: each request sends a slice of it, and its bytes count against the user's bandwidth-test budget.
let zeros: Buffer | null = null;
route('GET', '/Playback/BitrateTest', (c) => {
  const size = chargeBandwidthTest(c.auth!.user.id, Math.max(0, Math.min(c.q.int('size') ?? 102_400, BITRATE_TEST_MAX)));
  zeros ??= Buffer.alloc(BITRATE_TEST_MAX);
  return c.reply.type('application/octet-stream').header('Cache-Control', 'no-store').send(zeros.subarray(0, size));
});
