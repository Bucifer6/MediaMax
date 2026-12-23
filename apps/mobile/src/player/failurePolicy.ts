/**
 * What the video player (VideoPlayerScreen) does when playback goes wrong. Pure, for the plain-Node tests.
 *
 * - `reconnect`: a stream that had been playing failed or froze: load it again, within the reconnect budget
 *   (reconnect.ts: 5 per 10 minutes).
 * - `reencode`: a live channel this device could not take as sent (a decode error before any picture, or no picture
 *   LIVE_START_MS after it attached): one more try with the video re-encoded by the server, remembered for the app
 *   session (liveCaps.ts). Never for a channel whose copy already played on this screen (`copyPlayed`): it decodes here,
 *   so a reconnect that fails before its first frame is the network's, and gets a reconnect from the budget instead.
 * - `otherFile`: a film's file can't be played here, or is gone: the main file, else the same one converted
 *   (fileFollow.ts `fileFailed`). When that is, for the web player too: `afterFailure` there.
 * - `fail`: a steady error overlay. Nothing automatic clears it; only Retry, a quality or audio choice, another channel
 *   or Close. Every other failed play request is this: a server error (tuner_busy, no_signal, transcoder_busy…) is not
 *   fixed by asking again at once, and a re-encode would take another tuner or encoder slot.
 * - `wait`: nothing to do yet (keep loading).
 */
import { afterFailure } from './fileFollow';

export type FailureSource =
  /** The play request failed (an error from the server, a timeout): nothing was attached. */
  | 'request'
  /** The attached stream failed in the native player. */
  | 'player'
  /** A stream meant to be playing stopped moving, or a live playlist ended. */
  | 'stall'
  /** A live channel attached LIVE_START_MS ago and has shown no picture, with no error. */
  | 'noPicture';

export type FailureAction = 'reconnect' | 'reencode' | 'otherFile' | 'fail' | 'wait';

export function failureAction(o: {
  source: FailureSource;
  /** The attached load has played. A film from the server: its file has, in any load of this film. */
  played: boolean;
  /** The play request was answered `stream_failed`: the one refusal that can be about the file. */
  streamFailed: boolean;
  /** A film with something else left to play (`fileFailed` isn't null). */
  canPlayOther: boolean;
  /** fileFollow.ts `fileGone` and `mainLeft`. */
  gone?: boolean;
  mainLeft?: boolean;
  /** A live channel (not catch-up). */
  liveNow: boolean;
  /** A downloaded file. */
  offline: boolean;
  /** Playing on a Chromecast (its errors are the receiver's). */
  casting: boolean;
  /** This channel was already asked for re-encoded (this screen, or remembered for the app session). */
  reencoded: boolean;
  /**
   * This live channel already played as sent (not re-encoded) on this screen, or, when the failing load is a re-encode,
   * a re-encode of it played here: it decodes here, so a later failure of a load that hasn't played yet (a reconnect
   * after a dropout) is the network's, not the device's.
   */
  copyPlayed: boolean;
  /** Takes a reconnect from the budget; false when it is spent. Called only when a reconnect would be the answer. */
  take: () => boolean;
}): FailureAction {
  if (o.canPlayOther && !o.liveNow && !o.offline && !o.casting && o.source !== 'noPicture') {
    const next = afterFailure({
      shown: o.played, decode: false, gone: o.gone, mainLeft: o.mainLeft, canReconnect: o.take,
      request: o.source === 'request' ? { code: o.streamFailed ? 'stream_failed' : null } : undefined,
    });
    return next === 'file' ? 'otherFile' : next === 'error' ? 'fail' : next;
  }
  if (o.source === 'request') return 'fail';
  if (o.source === 'noPicture') {
    if (!o.liveNow || o.played || o.casting) return 'wait';
    // A reconnect that hasn't started in LIVE_START_MS: load it again (waiting would leave it loading for ever).
    if (o.copyPlayed) return !o.offline && o.take() ? 'reconnect' : 'fail';
    return o.reencoded ? 'wait' : 'reencode';
  }
  if ((o.played || o.copyPlayed) && !o.offline && !o.casting && o.take()) return 'reconnect';
  // A decode error before any picture: the copy can't be played here. Once it has played, it decodes fine.
  if (o.source === 'player' && o.liveNow && !o.played && !o.copyPlayed && !o.reencoded && !o.casting) return 'reencode';
  return 'fail';
}
