/**
 * Jellyfin apps: watching a channel. Vibe's playChannel starts it (every Live TV rule, tuner sharing and limit is
 * Vibe's) and always as Vibe's own HLS: the Vibe session id is the PlaySessionId and the LiveStreamId, so whatever
 * way an app stops (Close, Stopped, ActiveEncodings, a new PlaybackInfo, the reaper) ends that session.
 */
import type { PlaybackInfo } from '@mediamax/shared';
import { getChannel, playChannel } from '../../services/livetv/livetv.js';
import { getSession, stopSession } from '../../services/playback.js';
import { liveCapabilitiesOf, type JfDeviceProfile } from '../../services/jellyfin/deviceProfile.js';
import { liveMediaSourceDto } from '../../services/jellyfin/dto/livetv.js';
import { vibeIdOf } from '../../services/jellyfin/ids.js';
import { clientHints, remoteAddr } from '../../http.js';
import { HttpError, notFound } from '../../util/errors.js';
import { bodyQuery } from './params.js';
import { route, type JfCall } from './router.js';

/** Same shape as the module-local alias in dto/media.ts. */
type JfMediaSource = Record<string, unknown>;
type LiveErrorCode = 'NotAllowed' | 'RateLimitExceeded' | 'NoCompatibleStream';

/** Vibe's refusals of a channel, as PlaybackInfo's ErrorCode. */
const LIVE_ERROR: Record<string, LiveErrorCode> = {
  forbidden: 'NotAllowed',
  remote_not_allowed: 'NotAllowed',
  outside_viewing_hours: 'NotAllowed',
  stream_limit: 'RateLimitExceeded',
  transcoder_busy: 'RateLimitExceeded',
  tuner_busy: 'RateLimitExceeded',
  source_busy: 'RateLimitExceeded',
  no_signal: 'NoCompatibleStream',
  stream_failed: 'NoCompatibleStream',
};

const liveError = (e: unknown): LiveErrorCode | undefined =>
  e instanceof HttpError && e.code && Object.hasOwn(LIVE_ERROR, e.code) ? LIVE_ERROR[e.code] : undefined;

/** Start the channel through Vibe's playChannel: always Vibe's HLS job, never the provider's address. */
async function startLive(c: JfCall, channelId: string): Promise<PlaybackInfo> {
  const q = bodyQuery(c);
  const raw = q.raw('DeviceProfile');
  const dp = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as JfDeviceProfile) : undefined;
  const bitrate = q.int('MaxStreamingBitrate');
  return playChannel(c.auth!, channelId, {
    forceHls: true,
    restreamOnly: true,
    capabilities: liveCapabilitiesOf(dp),
    measuredBandwidth: bitrate !== undefined && bitrate > 0 ? Math.round(bitrate / 1000) : undefined,
  }, remoteAddr(c.req), clientHints(c.req));
}

/** PlaybackInfo for a channel GUID. A channel the caller can't see is 404; Vibe's other refusals are an ErrorCode. */
export async function livePlaybackInfo(c: JfCall, channelId: string): Promise<{ MediaSources: JfMediaSource[]; PlaySessionId?: string; ErrorCode?: string }> {
  try {
    const ch = getChannel(c.auth!.user, channelId);
    // Information only: the app opens the stream later (LiveStreams/Open); no session, no tuner.
    if (bodyQuery(c).bool('AutoOpenLiveStream') === false) return { MediaSources: [liveMediaSourceDto(ch, null)] };
    const info = await startLive(c, channelId);
    return { MediaSources: [liveMediaSourceDto(ch, { sessionId: info.sessionId, token: c.auth!.token })], PlaySessionId: info.sessionId };
  } catch (e) {
    const code = liveError(e);
    if (code) return { MediaSources: [], ErrorCode: code };
    throw e;
  }
}

const OPEN_STATUS: Record<LiveErrorCode, number> = { NotAllowed: 403, RateLimitExceeded: 503, NoCompatibleStream: 502 };

route('POST', '/LiveStreams/Open', async (c) => {
  const q = bodyQuery(c);
  const channelId = vibeIdOf(q.get('OpenToken'), 'channel') ?? vibeIdOf(q.get('ItemId'), 'channel');
  if (!channelId) throw notFound('Channel not found');
  try {
    const ch = getChannel(c.auth!.user, channelId);
    const info = await startLive(c, channelId);
    return { MediaSource: liveMediaSourceDto(ch, { sessionId: info.sessionId, token: c.auth!.token }) };
  } catch (e) {
    const code = liveError(e);
    if (code) throw new HttpError(OPEN_STATUS[code], (e as Error).message, (e as HttpError).code);
    throw e;
  }
});

route('POST', '/LiveStreams/Close', (c) => {
  const id = c.q.get('liveStreamId');
  const s = id ? getSession(id) : undefined;
  if (id && s && s.ctx.user.id === c.auth!.user.id) stopSession(id, 'stopped');
  return undefined;
});
