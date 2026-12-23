/**
 * The answer to a start (VideoPlayer.tsx): whether it still counts, and which sound and subtitle the player shows with
 * it; and when another start is needed: a subtitle picked, downloaded or deleted, a seek on a Cast device, a step of Auto
 * to the main file and back. Pure, unit-tested in test/filmStart.test.ts. Which file is which: fileFollow.ts.
 */
import type { MediaSource, PlaybackInfo, SubtitleFormat, SubtitleStream } from '@mediamax/shared';
import type { StreamLevel } from './abr';
import { afterFailure, fileAnswered, fileFailed, fileFields, fileTracks, newFollow, type FileFollow, type FileKind } from './fileFollow';
import { lang2, pickAudio, pickSubtitle, type AudioPrefs, type SubtitlePrefs } from './playerPrefs';
import { SUBTITLE_FORMATS } from './warmupCore';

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

/** Subtitles that are pictures, by codec. Every other kind reaches the player as text. */
const PICTURE_SUBTITLES: Record<string, SubtitleFormat | undefined> = { hdmv_pgs_subtitle: 'pgs', dvd_subtitle: 'vobsub', dvb_subtitle: 'dvb' };

/**
 * The tracks picked on the title page (?audio= / ?sub=, 'off' for none), which lists those of the main file. `burn`: that
 * subtitle is a picture in a format not among `drawn` (those the device draws itself), so the server has to put it into the
 * film, as after a pick in the player's menu. Like that menu, one with a text copy made by OCR is shown as that text.
 */
export function linkedTracks(listed: Pick<MediaSource, 'id' | 'audioStreams' | 'subtitleStreams'> | undefined, audio: string | null, sub: string | null, drawn = SUBTITLE_FORMATS): { follow: FileFollow; burn: boolean } {
  const picked = <T extends { index: number }>(tracks: T[] | undefined, value: string | null) => (value ? tracks?.find((t) => t.index === Number(value)) : undefined);
  const heard = picked(listed?.audioStreams, audio)?.index;
  const subtitle = picked(listed?.subtitleStreams, sub);
  const format = subtitle && PICTURE_SUBTITLES[subtitle.codec];
  const undrawn = !!format && !drawn.includes(format);
  const text = undrawn ? listed?.subtitleStreams.find((s) => s.ocrOf === subtitle.index) : undefined;
  const shown = listed && sub === 'off' ? null : (text ?? subtitle)?.index;
  // Without either the request is the warm-up's (warmup.ts), so that a prepared stream is used.
  if (heard === undefined && shown === undefined) return { follow: newFollow(), burn: false };
  return { follow: newFollow({ from: listed?.id, audio: heard, subtitle: shown }), burn: undrawn && !text };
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
  const offered = (index: number | null | undefined) => pi.subtitles.some((s) => s.index === index);
  if (pi.subtitleIndex === undefined) {
    // An older server plays the tracks asked for (olderTracks). A subtitle from the title page that it doesn't offer counts as none picked.
    const unknown = before.playing === null && !burn && follow.subtitle != null && !offered(follow.subtitle);
    const known = unknown ? { ...follow, subtitle: undefined } : follow;
    return { follow: known, audio: known.audio, subtitle: burn ? known.subtitle : undefined, burned: burn, newFile };
  }
  // A burned-in subtitle isn't offered. One without a match in this file isn't burned in: the viewer's settings chose.
  const burned = burn && pi.subtitleIndex !== null && !offered(pi.subtitleIndex);
  // The same file: the viewer may have picked another subtitle while the answer was on its way.
  const subtitle = newFile || burn || before.subtitle === undefined ? pi.subtitleIndex : offered(before.subtitle) ? before.subtitle : null;
  return { follow: { ...follow, subtitle }, audio: follow.audio, subtitle, burned, newFile };
}

/**
 * The tracks with an older server, whose answer doesn't name them. The sound: the track asked for, else the one its own rules
 * choose. The subtitle: what the viewer's settings choose for that sound, unless one is on or switched off already.
 */
export function olderTracks(follow: FileFollow, pi: Pick<PlaybackInfo, 'audioStreams' | 'subtitles' | 'originalLanguage'>, prefs: AudioPrefs & SubtitlePrefs): { audio?: number; subtitle: number | null } {
  const heard = pi.audioStreams.find((a) => a.index === follow.audio)
    ?? pickAudio(pi.audioStreams, prefs, pi.originalLanguage ?? null) ?? pi.audioStreams.find((a) => a.default) ?? pi.audioStreams[0];
  const wanted = follow.subtitle === undefined ? pickSubtitle(pi.subtitles, prefs, heard?.language ?? null)?.index : follow.subtitle;
  return { audio: heard?.index, subtitle: pi.subtitles.find((s) => s.index === wanted)?.index ?? null };
}

/**
 * The start that a subtitle picked now needs, or null when the player draws it itself: one goes into the picture or out of
 * it, the request without an answer (`open`) puts one there (`openBurns`), or its answer has the numbers of another file
 * than the one that plays: one the server is still choosing, the one after a file that failed, or the main file.
 */
export function subtitleRestarts(follow: FileFollow, burn: boolean, burned: boolean, open: FileKind | null, openBurns: boolean): FileKind | null {
  const asked = open ? fileFields(follow, open).mediaId : undefined;
  if (!burn && !burned && open !== 'start' && !(open && openBurns) && (!asked || asked === follow.playing)) return null;
  // Auto's step up is still wanted. Not with a subtitle for the picture: that one is of the copy.
  return open === 'main' && !burn ? 'main' : 'carry';
}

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
 * the copy goes on. `shown`: the file asked for has shown a picture in this film.
 */
export function afterRefusal(code: string | null, o: { kind: FileKind; copy: string | null; shown: boolean }): 'file' | 'copy' | 'error' {
  const step = o.kind === 'main' && o.copy !== null;
  if (afterFailure({ shown: o.shown && !step, decode: false, request: { code }, canReconnect: () => false }) === 'file') return 'file';
  return step ? 'copy' : 'error';
}

/**
 * Whether the copy that plays has only what is loaded of it left, now that the server refused the main file with this error
 * code. It ends the session of the copy before it makes the new stream; every other refusal comes before that.
 */
export const copyCutOff = (code: string | null) => code === 'stream_failed';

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
