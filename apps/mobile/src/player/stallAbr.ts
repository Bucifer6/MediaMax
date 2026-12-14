/**
 * Stalls in the native video player: playback stopping to buffer while the viewer means it to play. Counted per
 * server session and sent with progress reports (the admin's session details and the server log show them), and used
 * by Auto quality to step down on streams the player can't adapt itself (adaptiveMode 'restart': a direct file, a
 * remux or a single-variant transcode), like the web player's useAdaptive.
 */
import type { PlaybackInfo, ProgressReport } from '@/api/types';

/** Stalls this soon after playback started are the start-up fill, not the connection falling behind. */
export const STALL_GRACE_MS = 5_000;
/** Two stalls within this window mean the stream is more than the connection carries. */
export const STALL_WINDOW_MS = 60_000;
/** After a step-down check, the next one waits this long, so a link that is merely bumpy can't loop reloads. */
export const STEP_DOWN_COOLDOWN_MS = 120_000;
/** Buffering that starts this soon after a seek is the seek's, not a stall. */
export const SEEK_SETTLE_MS = 3_000;
/**
 * One stall this long counts like two. When the link is far below the stream, AVPlayer waits for a full buffer before
 * playing on (expo-video leaves automaticallyWaitsToMinimizeStalling on), so stalls get long and start far apart.
 */
export const LONG_STALL_MS = 8_000;
/**
 * A stall ended (the buffer is back) and playback has not resumed this long after: it was paused during the stall
 * (lock screen, headphones out). No playingChange says so, as playing was already false.
 */
export const RESUME_AFTER_STALL_MS = 2_000;

export interface StallLog {
  /** A stall started (ignored while one is open). */
  begin(): void;
  /** Playback moved again. */
  end(): void;
  /** Totals for a progress report; a stall still open counts up to now. */
  totals(): Required<Pick<ProgressReport, 'stalls' | 'stallMs'>>;
  /** When each stall started. */
  starts(): readonly number[];
  /** When the stall still open started, else null. */
  openSince(): number | null;
}

export function stallLog(now: () => number = Date.now): StallLog {
  const starts: number[] = [];
  let doneMs = 0;
  let open: number | null = null;
  return {
    begin() {
      if (open != null) return;
      open = now();
      starts.push(open);
    },
    end() {
      if (open == null) return;
      doneMs += now() - open;
      open = null;
    },
    totals: () => ({ stalls: starts.length, stallMs: Math.round(doneMs + (open != null ? now() - open : 0)) }),
    starts: () => starts,
    openSince: () => open,
  };
}

/**
 * The progress state a playingChange means. Playback stopping because it ran out of buffer (status 'loading') is not
 * a pause: reporting one made the server show the session paused and fire pause webhooks on every stall. null = none.
 */
export function progressStateFor(isPlaying: boolean, status: string): ProgressReport['state'] | null {
  if (isPlaying) return 'playing';
  return status === 'loading' ? null : 'paused';
}

/**
 * Time for Auto quality to measure again: two stalls within a minute, or one still open after LONG_STALL_MS
 * (`openSince`), past the start-up grace and the last check.
 */
export function stepDownDue(starts: readonly number[], o: { now: number; playingSince: number | null; lastTry: number | null; openSince?: number | null }): boolean {
  const { now, playingSince, lastTry, openSince = null } = o;
  if (playingSince == null || (lastTry != null && now - lastTry < STEP_DOWN_COOLDOWN_MS)) return false;
  const counts = (t: number) => t - playingSince >= STALL_GRACE_MS && (lastTry == null || t > lastTry);
  if (starts.filter((t) => counts(t) && now - t <= STALL_WINDOW_MS).length >= 2) return true;
  return openSince != null && counts(openSince) && now - openSince >= LONG_STALL_MS;
}

/**
 * Roughly what a 'restart' stream asks of the connection (kbps): the file's bitrate when it is sent as is (direct play,
 * remux), a live re-encode's bitrate (maxBitrate), else the single transcode's target, which the server set from the
 * measured bandwidth (× 0.8, as abr.ts), the bitrate caps and the source. null = unknown.
 */
export function restartStreamKbps(info: Pick<PlaybackInfo, 'method' | 'sourceBitrate' | 'maxBitrate'>, startedWithBps: number | null): number | null {
  const source = info.sourceBitrate && info.sourceBitrate > 0 ? info.sourceBitrate : null;
  if (info.method === 'direct' || info.method === 'remux') return source;
  const cap = info.maxBitrate && info.maxBitrate > 0 ? info.maxBitrate : null;
  // A live re-encode runs at one of the server's fixed qualities, which it names: that, not 0.8 × the measurement (at
  // the lowest quality, or a job joined at a higher one when the server had no room, the stream is more than that).
  if (info.method === 'live') return cap;
  // Started without a measurement, the server encoded at its own default bitrate (not known here) under the caps, so
  // only a cap bounds it. Taking the source instead could "step down" to a higher bitrate than the stream had.
  if (!startedWithBps) return cap != null ? Math.min(cap, source ?? cap) : null;
  return Math.min(...[source, cap, (startedWithBps * 0.8) / 1000].filter((x): x is number => x != null));
}

/** A step-down that reloaded: the load generation it started, and the stream's kbps before it. */
export interface StepDown {
  gen: number;
  fromKbps: number;
}

/**
 * The measurement to reload with, or null to keep the stream: only when the fresh figure (with the server's 0.8 safety
 * margin) is below what the stream needs, and not on the load a step-down started (`gen`) when that failed to lower
 * the stream (e.g. the server may not transcode for this account, so it sent the same file again). Any later load (a
 * reconnect that measured a good link again, an audio change) is free to step down from the same bitrate.
 */
export function stepDownBps(freshBps: number | null, streamKbps: number | null, guard: { last: StepDown | null; gen: number } | null = null): number | null {
  if (!freshBps || freshBps <= 0 || streamKbps == null) return null;
  if (guard?.last && guard.last.gen === guard.gen && streamKbps >= guard.last.fromKbps) return null;
  return (freshBps * 0.8) / 1000 < streamKbps ? freshBps : null;
}
