/**
 * "Pick up where you left off": the music player's queue, the song it was on and how far in, kept on the device
 * (web localStorage, phone AsyncStorage) per server and profile. Restored paused at start: nothing plays and no play
 * session starts until the listener presses Play, which starts the song at the saved position. The radio the queue came
 * from is kept with it, so after Play it goes on instead of stopping at the last song.
 *
 * Pure and dependency-free: copied to web/src/player and apps/mobile/src/player by scripts/sync-types.mjs.
 */

/** The smallest Item shape this needs (the clients store their full Item type). */
interface QueueEntry {
  id: string;
  type: string;
  /** Library items carry their files; too big to keep and not needed to start playback. */
  media?: unknown;
  chapters?: unknown;
}

/** The radio a saved queue came from. */
export interface SavedRadio {
  /** 'radio': a Radio; 'mix': a mix with Endless on (web); 'random': Shuffle All (phone). */
  kind: 'radio' | 'mix' | 'random';
  label: string;
  seedId?: string;
  /** What it asks for more songs with. Never `history` (up to 2,000 ids: the queue has them) or `count`. */
  request: Record<string, unknown>;
}

export interface SavedMusicSession<T extends QueueEntry = QueueEntry> {
  v: 1;
  queue: T[];
  index: number;
  /** Where the current song was (ms); 0 for live stations. */
  positionMs: number;
  shuffle: boolean;
  savedAt: number;
  /** Missing when the queue is no radio (or was saved by a version that did not keep it). */
  radio?: SavedRadio;
}

/** At most this many queue entries are kept: some before the current one, the rest after it. */
export const RESUME_MAX_ITEMS = 200;
const KEEP_BEFORE = 50;
/** An older session is not offered any more. */
export const RESUME_MAX_AGE_MS = 30 * 24 * 3600 * 1000;
/** Within this much of the end, the song starts again from the beginning (it had finished). */
const END_SLACK_MS = 5000;
const RADIO_KINDS: readonly unknown[] = ['radio', 'mix', 'random'];
const RADIO_LABEL_MAX = 300;

export const resumeKey = (serverId: string, userId: string) => `vibe.music.resume.${serverId}.${userId}`;

/** A stored radio, checked: `{}` when there is none or it is damaged. */
function radioField(raw: unknown): { radio?: SavedRadio } {
  if (!raw || typeof raw !== 'object') return {};
  const { kind, label, seedId, request } = raw as Partial<SavedRadio>;
  if (!kind || !RADIO_KINDS.includes(kind) || typeof label !== 'string' || !label || label.length > RADIO_LABEL_MAX) return {};
  if (!request || typeof request !== 'object' || Array.isArray(request) || (seedId !== undefined && typeof seedId !== 'string')) return {};
  const { history: _h, count: _n, ...rest } = request;
  return { radio: { kind, label, ...(seedId !== undefined ? { seedId } : {}), request: rest } };
}

/** What to store for this queue (null: nothing worth keeping, e.g. an empty queue). */
export function toSaved<T extends QueueEntry>(queue: readonly T[], index: number, positionMs: number, shuffle: boolean, now = Date.now(), radio?: SavedRadio): SavedMusicSession<T> | null {
  if (!queue.length || index < 0 || index >= queue.length) return null;
  const from = Math.max(0, Math.min(index - KEEP_BEFORE, queue.length - RESUME_MAX_ITEMS));
  const kept = queue.slice(from, from + RESUME_MAX_ITEMS).map((it) => {
    const { media: _m, chapters: _c, ...rest } = it;
    return rest as T;
  });
  const cur = queue[index];
  const live = cur.type === 'station' || (cur as { external?: { live?: boolean } }).external?.live === true;
  return { v: 1, queue: kept, index: index - from, positionMs: live ? 0 : Math.max(0, Math.round(positionMs) || 0), shuffle, savedAt: now, ...radioField(radio && { ...radio, label: radio.label.slice(0, RADIO_LABEL_MAX) }) };
}

/** A stored session, checked (null when missing, damaged, too old or from another format). */
export function fromSaved<T extends QueueEntry>(raw: unknown, now = Date.now()): SavedMusicSession<T> | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Partial<SavedMusicSession<T>>;
  if (s.v !== 1 || !Array.isArray(s.queue) || !s.queue.length || typeof s.index !== 'number') return null;
  if (typeof s.savedAt !== 'number' || now - s.savedAt > RESUME_MAX_AGE_MS || s.savedAt > now + 60000) return null;
  const queue = s.queue.filter((x): x is T => !!x && typeof x === 'object' && typeof (x as QueueEntry).id === 'string' && typeof (x as QueueEntry).type === 'string');
  if (queue.length !== s.queue.length) return null;
  const index = Math.trunc(s.index);
  if (index < 0 || index >= queue.length) return null;
  return { v: 1, queue, index, positionMs: typeof s.positionMs === 'number' && s.positionMs > 0 ? s.positionMs : 0, shuffle: !!s.shuffle, savedAt: s.savedAt, ...radioField(s.radio) };
}

/** Where Play starts the restored song: the saved position, or the beginning when it had (nearly) finished. */
export function resumeStartMs(positionMs: number, durationMs: number | null | undefined): number {
  if (!positionMs || positionMs < 0) return 0;
  if (durationMs && positionMs >= durationMs - END_SLACK_MS) return 0;
  return positionMs;
}
