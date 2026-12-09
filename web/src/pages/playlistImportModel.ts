// Playlists → Import playlists: the page's pure helpers (which sources to offer, the words for reasons, errors and
// results). Kept apart from the React page so they are unit-tested (web/test/playlist-import.test.ts).
import type {
  PlaylistImportJob, PlaylistImportOpened, PlaylistImportSignInState, PlaylistImportMatchNote, PlaylistImportPlaylistResult, PlaylistImportSource, PlaylistImportTrackResult, SourcePlaylistInfo,
} from '@mediamax/shared';
import { ApiRequestError, errorMessage } from '../api/client';
import { t as tr, type MessageKey } from '../i18n';

/** The server takes at most this many playlists per import. */
export const MAX_PLAYLISTS = 50;
/** Server settings → Playlist import (admins get a link there from a source that isn't set up). */
export const SETTINGS_PATH = '/admin/settings?tab=playlistImport';
/** The liked list's id at every source ("Liked Songs", Tidal "My tracks", YouTube "Liked videos"). */
export const LIKED_ID = 'liked';

/** A tile on the source picker: four sign-ins, a pasted Deezer / YouTube link, an export file. */
export type TileId = 'spotify' | 'tidal' | 'youtube' | 'plex' | 'link' | 'file';
export type TileKind = 'redirect' | 'device' | 'plex' | 'link' | 'file';
export interface SourceTile {
  id: TileId;
  kind: TileKind;
  /** Offered: the admin set the service up (always true for Plex, links and files). */
  available: boolean;
  /** Not set up and the viewer is an admin: link to the settings tab. */
  setupLink: boolean;
}

const TILES: TileId[] = ['spotify', 'tidal', 'youtube', 'plex', 'link', 'file'];
/** Tiles that need the admin's app with the service. */
const NEEDS_SETUP: Partial<Record<TileId, PlaylistImportSource>> = { spotify: 'spotify', tidal: 'tidal', youtube: 'youtube' };
const SERVICE: Record<'spotify' | 'tidal' | 'youtube' | 'plex', string> = { spotify: 'Spotify', tidal: 'Tidal', youtube: 'YouTube', plex: 'Plex' };

export function tileKind(id: TileId): TileKind {
  if (id === 'spotify' || id === 'tidal') return 'redirect';
  if (id === 'youtube') return 'device';
  return id;
}

/** The picker's tiles. Sign-ins the admin hasn't set up stay visible, greyed (a missing answer counts as not set up). */
export function sourceTiles(sources: Partial<Record<PlaylistImportSource, boolean>> | null | undefined, isAdmin: boolean): SourceTile[] {
  return TILES.map((id) => {
    const needs = NEEDS_SETUP[id];
    const available = needs ? sources?.[needs] === true : true;
    return { id, kind: tileKind(id), available, setupLink: !available && isAdmin };
  });
}

export const tileTitle = (id: TileId): string => tr(`web.playlistImport.source.${id}` as MessageKey);

/** The line under a tile's name: how to get in, or who can set it up. */
export function tileHint(tile: SourceTile): string {
  const id = tile.id;
  if (id === 'link') return tr('web.playlistImport.linkHint');
  if (id === 'file') return tr('web.playlistImport.fileHint');
  if (!tile.available) return tr(tile.setupLink ? 'web.playlistImport.adminSetUp' : 'web.playlistImport.askAdmin', { service: SERVICE[id] });
  return tr('web.playlistImport.signInWith', { service: id === 'youtube' ? 'Google' : SERVICE[id] });
}

/** The service a sign-in tile opens ("Opening Spotify…"). */
export const serviceName = (id: 'spotify' | 'tidal' | 'youtube' | 'plex'): string => (id === 'youtube' ? 'Google' : SERVICE[id]);

/** The liked list by its name in the interface language; other playlists as they are named at the source. */
export const playlistName = (p: { id: string; name: string }): string => (p.id === LIKED_ID ? tr('web.playlistImport.likedSongs') : p.name);
/**
 * For results: the name the import gave the playlist. A liked list becomes "Liked Songs (Spotify)" (the server names
 * it in the person's language), so it isn't taken for MediaMax's own Liked Songs.
 */
export const resultName = (r: Pick<PlaylistImportPlaylistResult, 'sourceId' | 'name'>): string => r.name || playlistName({ id: r.sourceId, name: r.name });

/**
 * Under a playlist longer than the 10,000 songs an import reads, or a Google Takeout one whose videos were looked up
 * only in part (no Google API key on the server): says so (null otherwise).
 */
export const truncatedText = (r: Pick<PlaylistImportPlaylistResult, 'truncated' | 'lookupLimit'>): string | null =>
  !r.truncated ? null : r.lookupLimit ? tr('web.playlistImport.truncatedVideos') : tr('web.playlistImport.truncated');

/** After reading an export file with more playlists than are read from one file: says so (null otherwise). */
export const playlistsCutText = (r: Pick<PlaylistImportOpened, 'playlistsCut'>): string | null => (r.playlistsCut ? tr('web.playlistImport.playlistsCut') : null);

/** The liked list first (the server already sends it first; kept so for any source). */
export function orderPlaylists(list: SourcePlaylistInfo[]): SourcePlaylistInfo[] {
  return [...list.filter((p) => p.id === LIKED_ID), ...list.filter((p) => p.id !== LIKED_ID)];
}

/**
 * Why a playlist can't be imported, and the way round it, in the interface language. The server's (English) reason
 * is the fallback when the page doesn't know the source.
 */
export function unreadableReason(source: PlaylistImportSource | null, p: SourcePlaylistInfo): string {
  const liked = p.id === LIKED_ID;
  if (source === 'spotify') return tr(liked ? 'web.playlistImport.unreadable.spotifyLiked' : 'web.playlistImport.unreadable.spotify');
  if (source === 'tidal' && liked) return tr('web.playlistImport.unreadable.tidalLiked');
  if (source === 'youtube' && liked) return tr('web.playlistImport.unreadable.youtubeLiked');
  if (!source && p.reason) return p.reason;
  return tr('web.playlistImport.unreadable.other');
}

/** Tick or untick a playlist: never an unreadable one, and no more than MAX_PLAYLISTS. */
export function toggleSelected(selected: string[], id: string, list: SourcePlaylistInfo[]): string[] {
  if (selected.includes(id)) return selected.filter((x) => x !== id);
  if (!list.some((p) => p.id === id && p.readable) || selected.length >= MAX_PLAYLISTS) return selected;
  return [...selected, id];
}

/** Every readable playlist, in list order, up to MAX_PLAYLISTS. */
export const selectAll = (list: SourcePlaylistInfo[]): string[] => list.filter((p) => p.readable).slice(0, MAX_PLAYLISTS).map((p) => p.id);

/** `?error=` codes the Spotify / Tidal callback sends the browser back with. */
const SIGN_IN_ERRORS: Record<string, MessageKey> = {
  denied: 'web.playlistImport.error.denied',
  expired: 'web.playlistImport.error.expired',
  other_browser: 'web.playlistImport.error.otherBrowser',
  signin_failed: 'web.playlistImport.error.failed',
  failed: 'web.playlistImport.error.failed',
  disabled: 'web.playlistImport.error.disabled',
};
export const signInErrorText = (code: string): string => tr(SIGN_IN_ERRORS[code] ?? 'web.playlistImport.error.failed');

/**
 * Polling a device / Plex sign-in: a 4xx means it can't succeed any more (the session was evicted at the per-user cap
 * or by a restart: 404; the admin turned import off: 403). Network errors and 5xx are worth waiting through.
 */
export const signInPollEnded = (e: unknown): boolean => e instanceof ApiRequestError && e.status >= 400 && e.status < 500;
export const signInEndedText = (): string => tr('web.playlistImport.error.ended');

/** A device / Plex sign-in that ended without linking, by its code (the server's text is English). */
export function signInStateText(st: PlaylistImportSignInState): string {
  if (st.code === 'denied') return tr('web.playlistImport.error.denied');
  if (st.code === 'expired') return tr('web.playlistImport.error.codeExpired');
  return tr('web.playlistImport.error.failed');
}

/** The server takes export files up to 25 MB (multipart limit in server/src/app.ts). */
export const MAX_FILE_MB = 25;
export const fileTooBig = (bytes: number): boolean => bytes > MAX_FILE_MB * 1024 * 1024;
export const fileTooBigText = (): string => tr('web.playlistImport.error.fileTooBig', { max: MAX_FILE_MB });
/** Reading a link or a file: one at a time per person (409), files up to MAX_FILE_MB (413); else as the server says. */
export function openErrorText(e: unknown): string {
  if (e instanceof ApiRequestError && e.status === 409) return tr('web.playlistImport.error.stillReading');
  if (e instanceof ApiRequestError && e.status === 413) return fileTooBigText();
  return errorMessage(e);
}
export const uploadErrorText = openErrorText;

/** Starting an import: one running per person (409), a few per server (429 busy); anything else as the server says. */
export function runErrorText(e: unknown): string {
  if (e instanceof ApiRequestError && e.status === 409) return tr('web.playlistImport.error.running');
  if (e instanceof ApiRequestError && e.status === 429 && e.code === 'busy') return tr('web.playlistImport.error.busy');
  return errorMessage(e);
}

export const phaseText = (phase: PlaylistImportJob['phase']): string => tr(`web.playlistImport.phase.${phase}` as MessageKey);
export const percent = (progress: number): number => (Number.isFinite(progress) ? Math.round(Math.max(0, Math.min(1, progress)) * 100) : 0);

/** "Added 40 songs"; a re-import that topped up the earlier playlist "Added 3 new songs to …"; no match, no playlist. */
export function playlistResultLine(r: PlaylistImportPlaylistResult): string {
  if (r.created) return tr('web.playlistImport.added', { count: r.added });
  if (!r.playlistId) return tr('web.playlistImport.noneFound');
  return r.added > 0 ? tr('web.playlistImport.toppedUp', { count: r.added }) : tr('web.playlistImport.nothingNew');
}

/** "42 of 50 songs found in your library" ("check" songs were found, so they count). */
export const foundLine = (r: PlaylistImportPlaylistResult): string => tr('web.playlistImport.found', { matched: r.matched, count: r.matched + r.missingTotal });

/** One line for the whole finished job: playlists imported · songs added · songs not in the library. */
export function resultsSummary(job: PlaylistImportJob): string {
  const ok = job.results.filter((r) => !r.error);
  if (job.state === 'failed' && !ok.length) return job.error ?? tr('web.playlistImport.failed');
  const added = ok.reduce((n, r) => n + r.added, 0);
  const missing = ok.reduce((n, r) => n + r.missingTotal, 0);
  const parts = [tr('web.playlistImport.summary.playlists', { count: ok.filter((r) => r.playlistId).length }), tr('web.playlistImport.summary.added', { count: added })];
  if (missing > 0) parts.push(tr('web.playlistImport.summary.missing', { count: missing }));
  return parts.join(' · ');
}

/** Under a list cut at the first 100: "and 150 more — download the full list" (null when nothing was cut). */
export const moreText = (shown: number, total: number): string | null => (total > shown ? tr('web.playlistImport.more', { count: total - shown }) : null);

export const matchNoteText = (note: PlaylistImportMatchNote | undefined): string => (note ? tr(`web.playlistImport.note.${note}` as MessageKey) : '');

/** "Title — Artist, Artist · Album". */
export function trackLine(t: PlaylistImportTrackResult): string {
  const by = t.artists.filter(Boolean).join(', ');
  return [t.title, by && ` — ${by}`, t.album && ` · ${t.album}`].filter(Boolean).join('');
}

/** The redirect sign-in this tab sent away (so the playlist list knows its source when the browser comes back). */
export const PENDING_KEY = 'mm.playlistImport.pending';
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;
export function rememberPending(storage: Storage, sessionId: string, source: PlaylistImportSource): void {
  try {
    storage.setItem(PENDING_KEY, JSON.stringify({ sessionId, source }));
  } catch {
    /* storage blocked: the server's own reasons are shown instead */
  }
}
export function pendingSource(storage: Storage, sessionId: string): PlaylistImportSource | null {
  try {
    const v = JSON.parse(storage.getItem(PENDING_KEY) ?? 'null') as { sessionId?: unknown; source?: unknown } | null;
    return v && v.sessionId === sessionId && typeof v.source === 'string' ? (v.source as PlaylistImportSource) : null;
  } catch {
    return null;
  }
}
