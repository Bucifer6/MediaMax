/**
 * How a live channel start goes in the web players (LivePlayer, Multiview), kept pure for tests.
 *
 * The server says why a channel didn't start with a code (its text stays English): all the tuners in use, no signal, or
 * its encoders all busy. That is the server's answer, not a decoding problem on this device, so the players show it as
 * it is and never retry it as a re-encode (that would only ask for another tuner or encoder slot): a failed start
 * request goes straight to the error. Only a stream that attached and can't be shown (a decode error, no picture after
 * 20 s) steps down: MPEG-TS → HLS remux → re-encoded HLS.
 */
import { ApiRequestError, errorMessage } from '../api/client';
import { t as tr, type MessageKey } from '../i18n';

/** false: the server's choice; true: HLS remux; 'reencode': video re-encoded (reencode 'always'). */
export type PlayStep = boolean | 'reencode';

const LIVE_ERRORS = new Map<string, MessageKey>([
  ['tuner_busy', 'web.livePlayer.tunerBusy'],
  ['source_busy', 'web.livePlayer.sourceBusy'],
  ['no_signal', 'web.livePlayer.noSignal'],
  ['transcoder_busy', 'web.livePlayer.transcoderBusy'],
]);

/** A live start error for the viewer: known server codes translated, else the server's own text. */
export function liveErrorMessage(e: unknown): string {
  const key = e instanceof ApiRequestError ? LIVE_ERRORS.get(e.code) : undefined;
  return key ? tr(key) : errorMessage(e);
}

/**
 * The start watch's `picture`: whether a picture shows (`videoWidth > 0`), or null when that says nothing: a channel not
 * loaded yet, a radio channel, or a stream straight from the provider (`direct`: its URL isn't the server's), which may
 * be an audio-only station not flagged as radio (M3U radio="true" is optional, Xtream never says) and has no video for
 * a re-encode to keep (the server's job would fail to start). The server's own streams always carry video, so the
 * MPEG-2 channel with sound and a black picture (a tuner or proxied channel, remuxed by the server) is still caught.
 */
export function watchPicture(o: { loaded: boolean; radio: boolean; direct: boolean; videoWidth: number }): boolean | null {
  if (!o.loaded || o.radio || o.direct) return null;
  return o.videoWidth > 0;
}

/**
 * The start watch, 20 s after a stream attached: null when it plays (or nothing more can be tried but its sound), the
 * next step to try, or 'error' (say what was tried). `picture` is false for sound with no picture (an MPEG-2 channel in
 * a browser that can't decode it: the clock moves, the video stays black), null when unknown (see watchPicture).
 * Catch-up never steps to the re-encode (it would start the programme again).
 */
export function startWatchStep(o: { moved: boolean; picture: boolean | null; isHls: boolean; step: PlayStep; catchup: boolean }): PlayStep | 'error' | null {
  if (o.moved && o.picture !== false) return null;
  if (!o.isHls && o.step === false) return true;
  if (o.step !== 'reencode' && !o.catchup) return 'reencode';
  // Re-encoded (or catch-up) and still no picture: keep its sound rather than an error over it.
  return o.moved ? null : 'error';
}

/**
 * A multiview tile's stream failed (engine onFatal): the next step, or null to show the error. MPEG-TS / native → HLS
 * remux; an HLS copy that never played → the re-encode; anything that had played shows its error.
 */
export function tileFatalStep(o: { kind: 'hls' | 'mpegts' | 'native' | 'unsupported'; step: PlayStep; played: boolean }): PlayStep | null {
  if ((o.kind === 'mpegts' || o.kind === 'native') && o.step === false) return true;
  if (o.kind === 'hls' && o.step !== 'reencode' && !o.played) return 'reencode';
  return null;
}
