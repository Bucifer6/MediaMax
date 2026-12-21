/**
 * Jellyfin apps: `/Audio/{id}/universal`. The website, the official phone apps and Android Auto ask for it with a
 * `HEAD`, a `GET` and `Range` `GET`s per song; they all belong to one Vibe playback session (one history row).
 */
import type { MediaSource, PlaybackRequest } from '@mediamax/shared';
import type { JfQuery } from '../../routes/jellyfin/router.js';
import { getSession } from '../playback.js';
import { audioDirectProfile, type AudioEntry } from './deviceProfile.js';
import { ticksToMs } from './ticks.js';

const MAX_ENTRIES = 50;
const MAX_SESSION_ID = 64;
const MAX_REMEMBERED = 1000;
const NAME = /^[a-z0-9_]{1,16}$/;

export function parseUniversal(q: JfQuery): { entries: AudioEntry[]; maxBitrateKbps?: number; maxAudioChannels?: number; startMs: number; clientSession: string } {
  const entries: AudioEntry[] = [];
  for (const raw of q.list('Container')) {
    if (entries.length >= MAX_ENTRIES) break;
    const [container, codec, ...rest] = raw.toLowerCase().split('|');
    if (rest.length || !NAME.test(container ?? '') || (codec !== undefined && !NAME.test(codec))) continue;
    entries.push({ containers: [container], codecs: codec === undefined ? [] : [codec] });
  }
  const bps = q.int('MaxStreamingBitrate');
  const channels = q.int('MaxAudioChannels');
  const session = q.get('PlaySessionId') ?? '';
  return {
    entries,
    ...(bps && bps > 0 ? { maxBitrateKbps: Math.round(bps / 1000) } : {}),
    ...(channels && channels > 0 ? { maxAudioChannels: channels } : {}),
    startMs: ticksToMs(q.get('StartTimeTicks')) ?? 0,
    clientSession: session.length > MAX_SESSION_ID ? '' : session,
  };
}

/** Vibe's request for this song: a transcode is always its HLS AAC. */
export function universalRequest(u: ReturnType<typeof parseUniversal>, media: MediaSource): PlaybackRequest {
  return {
    mediaId: media.id,
    startMs: u.startMs,
    fullTimeline: true,
    deviceProfile: {
      ...audioDirectProfile(u.entries, media),
      maxBitrate: u.maxBitrateKbps,
      maxAudioChannels: u.maxAudioChannels,
      supportsHls: true,
      canSelectAudioTrack: true,
    },
  };
}

export const universalKey = (userId: string, deviceRowId: string, itemId: string, clientSession: string) =>
  [userId, deviceRowId, itemId, clientSession].join('|');

const remembered = new Map<string, string>();
const pendingUniversal = new Map<string, Promise<string>>();

/** The Vibe session of this play: the one already running for the key, one being started, or a new one. */
export async function universalSession(key: string, userId: string, itemId: string, start: () => Promise<string>): Promise<string> {
  const known = remembered.get(key);
  if (known) {
    const s = getSession(known);
    if (s && s.ctx.user.id === userId && s.itemId === itemId) return known;
    remembered.delete(key);
  }
  const inFlight = pendingUniversal.get(key);
  if (inFlight) return inFlight;
  const p = start();
  pendingUniversal.set(key, p);
  try {
    const sid = await p;
    if (remembered.size >= MAX_REMEMBERED) {
      for (const [k, id] of remembered) if (!getSession(id)) remembered.delete(k);
      while (remembered.size >= MAX_REMEMBERED) remembered.delete(remembered.keys().next().value!);
    }
    remembered.set(key, sid);
    return sid;
  } finally {
    pendingUniversal.delete(key);
  }
}
