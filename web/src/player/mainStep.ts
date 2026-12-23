/**
 * Auto's step from a copy up to the main file, and back when that one can't be played after all (VideoPlayer.tsx). Pure,
 * unit-tested in test/filmStart.test.ts. Which file is which: fileFollow.ts.
 */
import type { PlaybackInfo } from '@mediamax/shared';
import type { StreamLevel } from './abr';
import { afterFailure, fileFailed, type FileFollow, type FileKind } from './fileFollow';
import { lang2 } from './playerPrefs';

/**
 * The bitrate (kbps) of the main file when Auto may go up to it: a copy plays, and only the connection was against the main
 * file. Not when the viewer picked that version, nor after a file failed: it stays with the other one then.
 */
export const mainAbove = (follow: FileFollow, pi: Pick<PlaybackInfo, 'mainFile'> | null): number | null =>
  (pi?.mainFile?.speedOnly && !follow.picked && !follow.stay ? pi.mainFile.bitrate : null);

/** The kind of the start for a step of Auto. */
export const stepKind = (target: Exclude<StreamLevel['kind'], 'variant'>): FileKind => (target === 'main' ? 'main' : 'carry');

/**
 * Whether the main file has no subtitle like the one that is on (`on`, a number in `listed`), so that the viewer's settings
 * chose one. A subtitle that the player draws itself is picked without a request: the server didn't know when it said that
 * only the speed was against the main file.
 */
export function subtitleLost(on: number | null | undefined, listed: PlaybackInfo['subtitles'], pi: Pick<PlaybackInfo, 'subtitles' | 'subtitleIndex'>): boolean {
  const was = listed.find((s) => s.index === on);
  if (!was || pi.subtitleIndex === undefined) return false;
  const now = pi.subtitles.find((s) => s.index === pi.subtitleIndex);
  return !now || lang2(now.language) !== lang2(was.language) || now.forced !== was.forced;
}

/**
 * What to play after `failed` failed. `copy`: the one that played before Auto left it for the main file, so it comes before
 * a conversion. Until it plays, the sound and subtitles to pick from are still those of the main file.
 */
export const fileAfter = (follow: FileFollow, failed: string | null, copy: string | null): FileFollow | null =>
  (copy && failed === follow.main && failed !== copy ? { ...follow, stay: copy } : fileFailed(follow));

/**
 * A start request was refused with this error code: on with what `fileAfter` says, back to the copy, or the message. `copy`:
 * the one that Auto leaves for the main file. Its own step up doesn't end a film that was playing: whatever the refusal says,
 * the copy goes on. `shown`: the file asked for has shown a picture in this film. `left`: fileFollow.ts `mainLeft`.
 */
export function afterRefusal(code: string | null, o: { kind: FileKind; copy: string | null; shown: boolean; left: boolean }): 'file' | 'copy' | 'error' {
  const step = o.kind === 'main' && o.copy !== null;
  if (afterFailure({ shown: o.shown && !step, decode: false, mainLeft: o.left, request: { code }, canReconnect: () => false }) === 'file') return 'file';
  return step ? 'copy' : 'error';
}

/**
 * Whether the copy that plays has only what is loaded of it left, now that the server refused the main file with this error
 * code. It ends the session of the copy before it makes the new stream; every other refusal comes before that.
 */
export const copyCutOff = (code: string | null) => code === 'stream_failed';
