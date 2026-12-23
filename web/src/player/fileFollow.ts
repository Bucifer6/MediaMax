/**
 * Which file of a title a player is on, and which file its track numbers belong to. The server may play another file than
 * the main one (an equal copy that needs no converting), and the same sound track or subtitle can have another number in
 * each file: a number is only ever sent with the file it was read from. Pure, no imports: scripts/sync-types.mjs copies
 * this file to the web and phone apps.
 */

/** What a playback request says about it (PlaybackRequest). */
export interface FileFields { mediaId?: string; tracksFrom?: string; audioStreamIndex?: number; subtitleShown?: number | null; forceTranscode?: boolean }
/** What the answer says about it (PlaybackInfo). */
export interface FileAnswer { mediaId?: string; audioIndex?: number | null; subtitleIndex?: number | null; mainFile?: { mediaId: string; bitrate: number | null; speedOnly: boolean } }

export interface FileFollow {
  /** A version the viewer picked: always sent. */
  picked: string | null;
  /** For the rest of this film, after a chosen copy failed: the main file. */
  stay: string | null;
  /** That file can't be played as it is either. */
  convert: boolean;
  /** From the last answer. */
  playing: string | null;
  main: string | null;
  /** The file `audio` and `subtitle` are numbers of. */
  from: string | null;
  audio?: number;
  /** null: off; undefined: nothing said, the viewer's rules. */
  subtitle?: number | null;
}

export function newFollow(o: { picked?: string | null; from?: string | null; audio?: number; subtitle?: number | null } = {}): FileFollow {
  return { picked: o.picked ?? null, stay: null, convert: false, playing: null, main: null, from: o.from ?? null, audio: o.audio, subtitle: o.subtitle };
}

/**
 * 'start': the server may choose the file (Play, resume, next episode, casting, a quality picked in the menu).
 * 'carry': the file playing now (a skip, another sound track, a lost connection).
 * 'main': back to the main file, with the numbers of the playing one.
 */
export type FileKind = 'start' | 'carry' | 'main';

export function fileFields(f: FileFollow, kind: FileKind): FileFields {
  const mediaId = f.picked ?? f.stay ?? (kind === 'carry' ? f.playing : kind === 'main' ? f.main : null);
  return {
    ...(mediaId ? { mediaId } : {}),
    // 'none': no numbers, but this app can play another file than the main one.
    tracksFrom: f.from ?? 'none',
    ...(f.audio !== undefined ? { audioStreamIndex: f.audio } : {}),
    ...(f.subtitle !== undefined ? { subtitleShown: f.subtitle } : {}),
    ...(f.convert ? { forceTranscode: true } : {}),
  };
}

/** An answer without `audioIndex` / `subtitleIndex` (an older server) keeps the numbers already known. */
export function fileAnswered(f: FileFollow, info: FileAnswer): FileFollow {
  const playing = info.mediaId ?? f.playing;
  return {
    ...f,
    playing,
    main: info.mainFile?.mediaId ?? f.main,
    from: playing ?? f.from,
    audio: info.audioIndex === undefined ? f.audio : info.audioIndex ?? undefined,
    subtitle: info.subtitleIndex === undefined ? f.subtitle : info.subtitleIndex,
  };
}

/** The viewer changed the sound or subtitle of the playing file, with or without a new request. */
export function fileTracks(f: FileFollow, o: { audio?: number; subtitle?: number | null }): FileFollow {
  return {
    ...f,
    from: f.playing ?? f.from,
    audio: o.audio === undefined ? f.audio : o.audio,
    subtitle: o.subtitle === undefined ? f.subtitle : o.subtitle,
  };
}

/** That file, else the first one. */
export function playedFile<T extends { id: string }>(media: T[] | null | undefined, mediaId: string | null | undefined): T | undefined {
  return media?.find((m) => m.id === mediaId) ?? media?.[0];
}
