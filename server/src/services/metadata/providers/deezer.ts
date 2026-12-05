import { baseUrl, norm, providerFetch, ProviderError, url } from '../http.js';
import { dateOf, yearOf, type ArtCandidate, type BuiltinProvider, type ProviderItem, type ProviderResult, type TrackAdvisory } from './types.js';

/**
 * Deezer's public catalogue API (no key, no account): artist photos, 1000 px album covers, album genres, label, release
 * date and type, and the explicit-lyrics flags of albums and their tracks (the "E" badge). Looked up by the release's
 * barcode (UPC) when the tags have one, else by artist + album name; the Deezer ids are kept for the next refresh.
 *
 * Deezer answers errors with HTTP 200 and `{ error: { code, message } }`; code 800 is "no data" (not found).
 */

const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

async function call(path: string, params: Record<string, string> = {}, ttlHours?: number): Promise<any | null> {
  const r = await providerFetch<any>('deezer', url(baseUrl('deezer'), path, params), { ttlHours });
  const j = r.data;
  if (j?.error) {
    if (j.error.code === 800) return null;
    throw new ProviderError(`Deezer: ${j.error.message ?? j.error.type ?? 'error'}`);
  }
  return j ?? null;
}

/** Deezer's "no picture" placeholder has an empty image hash (…/artist//1000x1000-…). */
const realPicture = (u: unknown, hash: unknown) => {
  const v = s(u);
  return v && hash !== '' && !/\/images\/(artist|cover)\/\//.test(v) ? v : null;
};

/**
 * `explicit_content_lyrics`: 0 not explicit, 1 explicit, 2 unknown, 3 edited (clean version), 4 partially explicit,
 * 5 partially unknown, 6 no advice, 7 partially no advice. Only 1/4 (or `explicit_lyrics`) say explicit and only 3 says
 * clean: "not explicit" is no advisory at all, as on the stores.
 */
export function deezerAdvisory(x: { explicit_lyrics?: boolean; explicit_content_lyrics?: number } | null | undefined): 'explicit' | 'clean' | null {
  if (!x) return null;
  const c = x.explicit_content_lyrics;
  if (c === 1 || c === 4 || (x.explicit_lyrics === true && c !== 3)) return 'explicit';
  if (c === 3) return 'clean';
  return null;
}

async function artist(item: ProviderItem): Promise<ProviderResult | null> {
  let a: any = null;
  if (item.ids.deezerArtist && /^\d+$/.test(item.ids.deezerArtist)) a = await call(`/artist/${item.ids.deezerArtist}`);
  if (!a) {
    const j = await call('/search/artist', { q: item.title, limit: '10' });
    const exact = (j?.data ?? []).filter((x: any) => norm(x.name) === norm(item.title));
    // Same name, several artists: the best known one (Deezer lists them by relevance; fans settle it).
    a = exact.sort((x: any, y: any) => (y.nb_fan ?? 0) - (x.nb_fan ?? 0))[0] ?? null;
  }
  if (!a) return null;
  const art: ArtCandidate[] = [];
  const pic = realPicture(a.picture_xl ?? a.picture_big, a.md5_image);
  if (pic) art.push({ kind: 'poster', url: pic });
  return { art, ids: { deezerArtist: String(a.id) } };
}

async function album(item: ProviderItem): Promise<ProviderResult | null> {
  const extra = item.row.extra ? safeJson(item.row.extra) : {};
  const barcode = s(extra?.music?.barcode)?.replace(/\D/g, '');
  let a: any = null;
  if (item.ids.deezerAlbum && /^\d+$/.test(item.ids.deezerAlbum)) a = await call(`/album/${item.ids.deezerAlbum}`);
  if (!a && barcode && barcode.length >= 8) a = await call(`/album/upc:${barcode}`);
  if (!a && item.parentTitle) {
    const q = `artist:"${item.parentTitle.replace(/"/g, '')}" album:"${item.title.replace(/"/g, '')}"`;
    const j = await call('/search/album', { q, limit: '10' });
    const hit = (j?.data ?? []).find((x: any) => norm(x.title) === norm(item.title) && norm(x.artist?.name) === norm(item.parentTitle))
      ?? (j?.data ?? []).find((x: any) => norm(x.title) === norm(item.title));
    if (hit) a = await call(`/album/${hit.id}`);
  }
  if (!a?.id) return null;
  const art: ArtCandidate[] = [];
  const cover = realPicture(a.cover_xl ?? a.cover_big, a.md5_image);
  if (cover) art.push({ kind: 'poster', url: cover });
  const genres = (a.genres?.data ?? []).map((g: any) => s(g.name)).filter(Boolean) as string[];
  const tracks: TrackAdvisory[] = (a.tracks?.data ?? []).map((t: any, i: number) => ({
    title: s(t.title_short) ?? s(t.title) ?? '',
    position: i + 1,
    advisory: deezerAdvisory(t),
  }));
  return {
    fields: { genres, releaseDate: dateOf(a.release_date), year: yearOf(a.release_date) },
    art,
    ids: { deezerAlbum: String(a.id) },
    meta: { deezer: { advisory: deezerAdvisory(a), label: s(a.label), recordType: s(a.record_type) } },
    tracks,
  };
}

function safeJson(v: string): any {
  try {
    return JSON.parse(v);
  } catch {
    return {};
  }
}

export const deezer: BuiltinProvider = {
  id: 'deezer',
  name: 'Deezer',
  types: ['artist', 'album'],
  key: 'none',
  homepage: 'https://developers.deezer.com/api',
  keyUrl: null,
  cost: 'Free, no key or account.',
  description: 'Artist photos, 1000 px album covers, album genres, label and release date, and explicit-lyrics flags for albums and tracks.',
  rateLimit: '50 requests per 5 seconds (enforced client-side); responses are cached.',
  artwork: ['artist', 'album'],
  fetch: async (item) => (item.type === 'artist' ? artist(item) : item.type === 'album' ? album(item) : null),
  async test() {
    const j = await call('/search/artist', { q: 'daft punk', limit: '1' }, 0);
    if (!j?.data?.length) throw new ProviderError('Deezer returned no artists for a known search');
    return `Deezer works (${j.data[0].name})`;
  },
  missing: { label: 'albums without an explicit-lyrics check', where: "i.type = 'album' AND json_extract(i.external_ids, '$.deezerAlbum') IS NULL" },
};
