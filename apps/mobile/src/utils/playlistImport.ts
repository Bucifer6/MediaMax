// More → Import playlists: the screen's pure helpers (which sources to offer, the words for reasons, errors and
// results), as on the website (web/src/pages/playlistImportModel.ts). Kept apart from the screen so they are
// unit-tested (tests/playlist-import.test.mjs).
import type {
  PlaylistImportJob, PlaylistImportPlaylistResult, PlaylistImportSignInState, PlaylistImportSource, SourcePlaylistInfo,
} from '../api/types';
import { ApiError } from '../api/client';
import { t as tr, type MessageKey } from '../i18n';

/** The server takes at most this many playlists per import. */
export const MAX_PLAYLISTS = 50;
/** The website's import page: Spotify and Tidal sign-ins finish there (their callback needs the browser's cookie). */
export const WEB_PATH = '/playlists/import';
export const LIKED_ID = 'liked';
/** The server takes export files up to 25 MB. */
export const MAX_FILE_MB = 25;

export type TileId = 'spotify' | 'tidal' | 'youtube' | 'plex' | 'link' | 'file';
/** web: finished on the website; device: a Google code; plex: a plex.tv PIN; link: a pasted URL; file: an export file. */
export type TileKind = 'web' | 'device' | 'plex' | 'link' | 'file';
export interface SourceTile {
  id: TileId;
  kind: TileKind;
  /** The admin set the service up (always true for Plex, links and files). */
  available: boolean;
}

const TILES: TileId[] = ['spotify', 'tidal', 'youtube', 'plex', 'link', 'file'];
const NEEDS_SETUP: Partial<Record<TileId, PlaylistImportSource>> = { spotify: 'spotify', tidal: 'tidal', youtube: 'youtube' };
const SERVICE: Record<'spotify' | 'tidal' | 'youtube' | 'plex', string> = { spotify: 'Spotify', tidal: 'Tidal', youtube: 'Google', plex: 'Plex' };

export function tileKind(id: TileId): TileKind {
  if (id === 'spotify' || id === 'tidal') return 'web';
  if (id === 'youtube') return 'device';
  return id;
}

export function sourceTiles(sources: Partial<Record<PlaylistImportSource, boolean>> | null | undefined): SourceTile[] {
  return TILES.map((id) => {
    const needs = NEEDS_SETUP[id];
    return { id, kind: tileKind(id), available: needs ? sources?.[needs] === true : true };
  });
}

export const tileTitle = (id: TileId): string => tr(`web.playlistImport.source.${id}` as MessageKey);

export function tileHint(tile: SourceTile): string {
  const id = tile.id;
  if (id === 'link') return tr('web.playlistImport.linkHint');
  if (id === 'file') return tr('web.playlistImport.fileHint');
  if (!tile.available) return tr('web.playlistImport.askAdmin', { service: id === 'youtube' ? 'YouTube' : SERVICE[id] });
  return tr('web.playlistImport.signInWith', { service: SERVICE[id] });
}

export const playlistName = (p: { id: string; name: string }): string => (p.id === LIKED_ID ? tr('web.playlistImport.likedSongs') : p.name);

export function orderPlaylists(list: SourcePlaylistInfo[]): SourcePlaylistInfo[] {
  return [...list.filter((p) => p.id === LIKED_ID), ...list.filter((p) => p.id !== LIKED_ID)];
}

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

export const selectAll = (list: SourcePlaylistInfo[]): string[] => list.filter((p) => p.readable).slice(0, MAX_PLAYLISTS).map((p) => p.id);

/** Polling a device / Plex sign-in: a 4xx means it can't succeed any more; network errors and 5xx are waited through. */
export const signInPollEnded = (e: unknown): boolean => e instanceof ApiError && e.status >= 400 && e.status < 500;

export function signInStateText(st: PlaylistImportSignInState): string {
  if (st.code === 'denied') return tr('web.playlistImport.error.denied');
  if (st.code === 'expired') return tr('web.playlistImport.error.codeExpired');
  return tr('web.playlistImport.error.failed');
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
export const fileTooBig = (bytes: number | null | undefined): boolean => (bytes ?? 0) > MAX_FILE_MB * 1024 * 1024;
export const fileTooBigText = (): string => tr('web.playlistImport.error.fileTooBig', { max: MAX_FILE_MB });

/** Reading a link or a file: one at a time per person (409), files up to MAX_FILE_MB (413). */
export function openErrorText(e: unknown): string {
  if (e instanceof ApiError && e.status === 409) return tr('web.playlistImport.error.stillReading');
  if (e instanceof ApiError && e.status === 413) return fileTooBigText();
  return message(e);
}

/** Starting an import: one running per person (409), a few per server (429 busy). */
export function runErrorText(e: unknown): string {
  if (e instanceof ApiError && e.status === 409) return tr('web.playlistImport.error.running');
  if (e instanceof ApiError && e.status === 429 && e.code === 'busy') return tr('web.playlistImport.error.busy');
  return message(e);
}

export const phaseText = (phase: PlaylistImportJob['phase']): string => tr(`web.playlistImport.phase.${phase}` as MessageKey);
export const percent = (progress: number): number => (Number.isFinite(progress) ? Math.round(Math.max(0, Math.min(1, progress)) * 100) : 0);

export function playlistResultLine(r: PlaylistImportPlaylistResult): string {
  if (r.error) return r.error;
  if (r.created) return tr('web.playlistImport.added', { count: r.added });
  if (!r.playlistId) return tr('web.playlistImport.noneFound');
  return r.added > 0 ? tr('web.playlistImport.toppedUp', { count: r.added }) : tr('web.playlistImport.nothingNew');
}

export const foundLine = (r: PlaylistImportPlaylistResult): string => tr('web.playlistImport.found', { matched: r.matched, count: r.matched + r.missingTotal });

export function resultsSummary(job: PlaylistImportJob): string {
  const ok = job.results.filter((r) => !r.error);
  if (job.state === 'failed' && !ok.length) return job.error ?? tr('web.playlistImport.failed');
  const added = ok.reduce((n, r) => n + r.added, 0);
  const missing = ok.reduce((n, r) => n + r.missingTotal, 0);
  const parts = [tr('web.playlistImport.summary.playlists', { count: ok.filter((r) => r.playlistId).length }), tr('web.playlistImport.summary.added', { count: added })];
  if (missing > 0) parts.push(tr('web.playlistImport.summary.missing', { count: missing }));
  return parts.join(' · ');
}
