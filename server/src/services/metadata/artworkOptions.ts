import crypto from 'node:crypto';
import path from 'node:path';
import type { ArtworkKind, ArtworkOption, ArtworkOptionsResponse } from '@mediamax/shared';
import { db } from '../../db.js';
import { getSettings } from '../settings.js';
import { imageUrl, registerImage } from '../images.js';
import { badRequest, notFound } from '../../util/errors.js';
import { parseJson } from '../../util/misc.js';
import { imagesOf, type TmdbImage } from './tmdb.js';
import { fanartImages, type FanartImage } from './providers/fanart.js';
import { getMetadataSettings } from './config.js';

/**
 * Choose artwork: the posters / backdrops / logos / thumbnails TMDB and fanart.tv have for a movie, show, season,
 * episode or collection. Only a picture this server listed (in the last half hour) can be chosen, so the endpoint
 * never fetches a URL a client made up.
 */

export const ARTWORK_KINDS: readonly ArtworkKind[] = ['poster', 'backdrop', 'logo', 'thumb'];
const OFFER_TTL_MS = 30 * 60_000;
const MAX_OPTIONS = 80;

/** item:kind → option id → full-size URL, for the pictures last offered. */
const offered = new Map<string, { at: number; urls: Map<string, string> }>();

interface ItemRow {
  id: string;
  type: string;
  external_ids: string | null;
  parent_id: string | null;
  grandparent_id: string | null;
  idx: number | null;
  parent_idx: number | null;
}

const idsOf = (id: string | null) =>
  id ? parseJson<Record<string, string | undefined>>(db.get<{ external_ids: string }>('SELECT external_ids FROM items WHERE id = ?', id)?.external_ids, {}) : {};

/** The item's TMDB path (`/movie/603`, `/tv/1399/season/2/episode/3`) and fanart.tv lookup, when it is matched. */
function lookups(r: ItemRow): { tmdb: string | null; fanart: { type: 'movie' | 'show'; id: string } | null } {
  const own = parseJson<Record<string, string | undefined>>(r.external_ids, {});
  switch (r.type) {
    case 'movie':
      return { tmdb: own.tmdb ? `/movie/${own.tmdb}` : null, fanart: own.tmdb || own.imdb ? { type: 'movie', id: (own.tmdb ?? own.imdb)! } : null };
    case 'show':
      return { tmdb: own.tmdb ? `/tv/${own.tmdb}` : null, fanart: own.tvdb ? { type: 'show', id: own.tvdb } : null };
    case 'season': {
      const show = idsOf(r.parent_id).tmdb;
      return { tmdb: show && r.idx != null ? `/tv/${show}/season/${r.idx}` : null, fanart: null };
    }
    case 'episode': {
      const show = idsOf(r.grandparent_id).tmdb;
      return { tmdb: show && r.idx != null && r.parent_idx != null ? `/tv/${show}/season/${r.parent_idx}/episode/${r.idx}` : null, fanart: null };
    }
    case 'collection':
      return { tmdb: own.tmdb ? `/collection/${own.tmdb}` : null, fanart: null };
    default:
      return { tmdb: null, fanart: null };
  }
}

/** Which kinds an item type can take pictures for here. */
export function kindsFor(type: string): ArtworkKind[] {
  if (type === 'movie' || type === 'show') return ['poster', 'backdrop', 'logo', 'thumb'];
  if (type === 'season' || type === 'collection') return ['poster', 'backdrop'];
  if (type === 'episode') return ['thumb'];
  return [];
}

const fileKey = (u: string | null | undefined) => {
  if (!u) return null;
  try {
    return path.posix.basename(new URL(u).pathname);
  } catch {
    return null;
  }
};

const optionId = (url: string) => crypto.createHash('sha1').update(url).digest('base64url').slice(0, 16);

/** Preferred language first (then English, then no text); for backdrops and thumbnails, no text first. Pure. */
export function rankTmdb(list: TmdbImage[], kind: ArtworkKind, lang: string): TmdbImage[] {
  const textless = kind === 'backdrop' || kind === 'thumb';
  const rank = (l: string | null) => (textless ? (l === null ? 0 : l === lang ? 1 : 2) : l === lang ? 0 : l === 'en' ? 1 : l === null ? 2 : 3);
  return [...list].sort((a, b) => rank(a.language) - rank(b.language) || b.score * Math.log1p(b.votes) - a.score * Math.log1p(a.votes) || (b.width ?? 0) - (a.width ?? 0));
}

export async function artworkOptions(itemId: string, kind: ArtworkKind): Promise<ArtworkOptionsResponse> {
  const r = db.get<ItemRow & { cur: string | null }>(
    `SELECT i.id, i.type, i.external_ids, i.parent_id, i.grandparent_id, i.idx, i.parent_idx, img.source cur
     FROM items i LEFT JOIN images img ON img.id = i.${kind} WHERE i.id = ?`, itemId);
  if (!r) throw notFound('Item not found');
  if (!kindsFor(r.type).includes(kind)) return { kind, options: [], reason: 'none' };
  const fanartCfg = getMetadataSettings().providers.fanart;
  const haveTmdb = !!getSettings().tmdbApiKey;
  const haveFanart = !!(fanartCfg.enabled && fanartCfg.apiKey);
  if (!haveTmdb && !haveFanart) return { kind, options: [], reason: 'noProviders' };
  const look = lookups(r);
  if (!(haveTmdb && look.tmdb) && !(haveFanart && look.fanart)) return { kind, options: [], reason: 'notMatched' };

  const lang = (getSettings().metadataLanguage || 'en').slice(0, 2);
  const [t, f] = await Promise.all([
    haveTmdb && look.tmdb ? imagesOf(look.tmdb) : null,
    haveFanart && look.fanart ? fanartImages(look.fanart.type, look.fanart.id, fanartCfg) : null,
  ]);
  const tmdbList = !t ? [] : kind === 'poster' ? t.posters : kind === 'logo' ? t.logos : kind === 'thumb' ? (r.type === 'episode' ? t.stills : t.backdrops) : t.backdrops;
  const fanList: FanartImage[] = f?.[kind] ?? [];
  const curKey = fileKey(r.cur);
  const urls = new Map<string, string>();
  const options: ArtworkOption[] = [];
  const add = (source: ArtworkOption['source'], url: string, preview: string, o: Pick<ArtworkOption, 'width' | 'height' | 'language' | 'votes'>) => {
    const id = optionId(url);
    if (urls.has(id) || options.length >= MAX_OPTIONS) return;
    const previewId = registerImage(preview);
    if (!previewId) return;
    urls.set(id, url);
    options.push({ id, source, previewUrl: imageUrl(previewId)!, ...o, current: !!curKey && fileKey(url) === curKey });
  };
  for (const x of rankTmdb(tmdbList, kind, lang)) add('tmdb', x.url, x.preview, { width: x.width, height: x.height, language: x.language, votes: x.votes });
  for (const x of fanList) add('fanart', x.url, x.preview, { width: null, height: null, language: x.language, votes: x.likes });
  // The current picture first, so the grid opens on what the item shows now.
  options.sort((a, b) => Number(b.current) - Number(a.current));
  offered.set(`${itemId}:${kind}`, { at: Date.now(), urls });
  for (const [k, v] of offered) if (Date.now() - v.at > OFFER_TTL_MS) offered.delete(k);
  return { kind, options, ...(options.length ? {} : { reason: 'none' as const }) };
}

/** Use an offered picture as the item's poster / backdrop / logo / thumbnail, and lock it against refreshes. */
export function chooseArtwork(itemId: string, kind: ArtworkKind, optionId: string): void {
  const offer = offered.get(`${itemId}:${kind}`);
  const url = offer && Date.now() - offer.at <= OFFER_TTL_MS ? offer.urls.get(optionId) : undefined;
  if (!url) throw badRequest('That picture is no longer on offer: open the list again');
  const row = db.get<{ locked_fields: string | null }>('SELECT locked_fields FROM items WHERE id = ?', itemId);
  if (!row) throw notFound('Item not found');
  const locked = parseJson<string[]>(row.locked_fields, []);
  db.run(`UPDATE items SET ${kind} = ?, locked_fields = ? WHERE id = ?`, registerImage(url), JSON.stringify([...new Set([...locked, kind])]), itemId);
}

/** Test hook. */
export function _resetOffers(): void {
  offered.clear();
}
