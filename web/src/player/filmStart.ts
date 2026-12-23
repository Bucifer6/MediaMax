/**
 * The answer to a start (VideoPlayer.tsx): whether it still counts, and which sound and subtitle the player shows with
 * it. Pure, unit-tested in test/filmStart.test.ts. Which file is which: fileFollow.ts.
 */
import type { MediaSource, PlaybackInfo } from '@mediamax/shared';
import { fileAnswered, newFollow, playedFile, type FileFollow, type FileKind } from './fileFollow';

/**
 * The answer to a start, or null when the player has replaced that start meanwhile. The server ends or refuses a start
 * as soon as a newer one of the same device arrives, so what comes back for the older one is no error to show.
 */
export async function answerOf(ask: Promise<PlaybackInfo>, replaced: () => boolean, end: (sessionId: string) => void): Promise<PlaybackInfo | null> {
  let pi: PlaybackInfo;
  try {
    pi = await ask;
  } catch (e) {
    if (replaced()) return null;
    throw e;
  }
  if (!replaced()) return pi;
  end(pi.sessionId);
  return null;
}

/**
 * The kind of a start that replaces one without an answer (`open`). The server was still choosing the file for a new
 * quality: naming the file that played before would lose that choice, so it is asked to choose again.
 */
export const kindOver = (open: FileKind | null, kind: FileKind): FileKind => (open === 'start' ? 'start' : kind);

/** The tracks picked on the title page (?audio= / ?sub=, 'off' for none), which lists those of the main file. */
export function linkedTracks(listed: Pick<MediaSource, 'id' | 'audioStreams' | 'subtitleStreams'> | undefined, audio: string | null, sub: string | null): FileFollow {
  const has = (tracks: { index: number }[] | undefined, value: string | null) => (value ? tracks?.find((t) => t.index === Number(value))?.index : undefined);
  const heard = has(listed?.audioStreams, audio);
  const shown = listed && sub === 'off' ? null : has(listed?.subtitleStreams, sub);
  // Without either the request is the warm-up's (warmup.ts), so that a prepared stream is used.
  return heard === undefined && shown === undefined ? newFollow() : newFollow({ from: listed?.id, audio: heard, subtitle: shown });
}

export interface ShownTracks {
  follow: FileFollow;
  audio: number | undefined;
  /** null: off; undefined: an older server doesn't say. */
  subtitle: number | null | undefined;
  /** The subtitle is in the picture. */
  burned: boolean;
  /** Another file than the numbers shown until now belong to. */
  newFile: boolean;
}

/** What to show with an accepted answer. `burn`: the request asked for the subtitle in the picture. */
export function tracksAfter(before: FileFollow, pi: PlaybackInfo, burn: boolean): ShownTracks {
  const follow = fileAnswered(before, pi);
  const newFile = before.playing === null || follow.playing !== before.from;
  if (pi.subtitleIndex === undefined) return { follow, audio: follow.audio, subtitle: undefined, burned: burn, newFile };
  const offered = (index: number | null | undefined) => pi.subtitles.some((s) => s.index === index);
  // A burned-in subtitle isn't offered. One without a match in this file isn't burned in: the viewer's settings chose.
  const burned = burn && pi.subtitleIndex !== null && !offered(pi.subtitleIndex);
  // The same file: the viewer may have picked another subtitle while the answer was on its way.
  const subtitle = newFile || burn || before.subtitle === undefined ? pi.subtitleIndex : offered(before.subtitle) ? before.subtitle : null;
  return { follow: { ...follow, subtitle }, audio: follow.audio, subtitle, burned, newFile };
}

/**
 * A subtitle of the title was downloaded or deleted: the one to show now in the file that plays (null: the one shown is
 * gone, undefined: no change). Another file may have the same numbers, so only the same file is compared.
 */
export function subtitleAfterChange(before: MediaSource[] | undefined, after: MediaSource[] | undefined, mediaId: string | undefined, shown: number | null): number | null | undefined {
  const old = playedFile(before, mediaId);
  const now = playedFile(after, mediaId);
  if (!old || now?.id !== old.id) return undefined;
  const added = now.subtitleStreams.find((s) => !old.subtitleStreams.some((o) => o.index === s.index));
  if (added) return added.index;
  return shown !== null && !now.subtitleStreams.some((s) => s.index === shown) ? null : undefined;
}
