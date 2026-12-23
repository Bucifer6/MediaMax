/**
 * The answer to a start (VideoPlayer.tsx): whether it still counts, and which sound and subtitle the player shows with
 * it; and when another start is needed: a subtitle picked, downloaded or deleted, a seek on a Cast device. Pure,
 * unit-tested in test/filmStart.test.ts. Which file is which: fileFollow.ts.
 */
import type { MediaSource, PlaybackInfo, SubtitleStream } from '@mediamax/shared';
import { fileAnswered, fileTracks, newFollow, type FileFollow, type FileKind } from './fileFollow';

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
 * Whether a subtitle picked now needs another stream: one goes into the picture or out of it, the request without an answer
 * (`open`) puts one there (`openBurns`), or the server is still choosing the file, and another one has other numbers.
 */
export const subtitleRestarts = (burn: boolean, burned: boolean, open: FileKind | null, openBurns: boolean) => burn || burned || open === 'start' || (open !== null && openBurns);

export interface SubtitleChange {
  /** What to ask for: the new subtitle, else the one that was on (null: it is gone). */
  follow: FileFollow;
  /** That one is still to be in the picture. */
  burn: boolean;
  /** The number of the new one, which can also be an earlier one downloaded again: another text. */
  added: number | null;
  /** The number that a subtitle of the old list has now; null: gone. */
  numberNow: (index: number) => number | null;
}

/**
 * A subtitle of a title was downloaded or deleted: what the player asks for now. `mediaId`: the file it was done for (none
 * named: the main one); `added`: the new one's key, when the server says it. Null: there is nothing to ask, as another file
 * plays by now or its subtitles are the same. A number is the place in the list, so the others move: the keys stay.
 */
export function subtitlesChanged(follow: FileFollow, burn: boolean, before: MediaSource[] | undefined, after: MediaSource[] | undefined, mediaId: string | undefined, added?: string): SubtitleChange | null {
  const file = mediaId ?? after?.[0]?.id;
  const old = before?.find((m) => m.id === file)?.subtitleStreams;
  const now = after?.find((m) => m.id === file)?.subtitleStreams;
  if (!old || !now || (follow.playing !== null && follow.playing !== file)) return null;
  // Tracks of the file itself have no key and keep their number.
  const same = (a: SubtitleStream, b: SubtitleStream) => (a.key ? a.key === b.key : !b.key && a.index === b.index);
  const others = now.filter((s) => !old.some((o) => same(o, s)));
  // Somebody else may have downloaded one too: without the server's word only a single one is sure to be the new one.
  const fresh = added ? now.find((s) => s.key === added) : others.length === 1 ? others[0] : undefined;
  if (!fresh && !others.length && old.length === now.length) return null;
  const numberNow = (index: number) => {
    const was = old.find((s) => s.index === index);
    return (was && now.find((s) => same(was, s))?.index) ?? null;
  };
  const shown = typeof follow.subtitle === 'number' ? numberNow(follow.subtitle) : follow.subtitle;
  // The new one is shown at once, unless one is in the picture already.
  const keep = !fresh || (burn && shown !== null);
  return {
    follow: fileTracks({ ...follow, from: follow.from ?? file ?? null }, { subtitle: keep ? shown : fresh.index }),
    burn: burn && shown !== null,
    added: fresh?.index ?? null,
    numberNow,
  };
}

/** How much of a stream is made (ms), by its HLS playlist. */
const madeMs = (playlist: string) => playlist.split('\n').reduce((ms, line) => ms + (line.startsWith('#EXTINF:') ? parseFloat(line.slice(8)) * 1000 || 0 : 0), 0);

/**
 * Whether the stream a Cast device plays has this place of the film (ms). A repackaged one begins where it was asked for and
 * grows from there, and the device would stop at its edge: `playlist` tells how far it is.
 */
export async function streamHas(pi: Pick<PlaybackInfo, 'method' | 'isHls' | 'streamStartMs'>, ms: number, playlist: () => Promise<string>): Promise<boolean> {
  const local = ms - (pi.streamStartMs ?? 0);
  if (local < 0) return false;
  if (pi.method !== 'remux' || !pi.isHls) return true;
  const text = await playlist().catch(() => '');
  return text.includes('#EXT-X-ENDLIST') || local <= madeMs(text);
}
