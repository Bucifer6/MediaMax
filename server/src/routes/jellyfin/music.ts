/** Jellyfin apps: artists, instant mix (Vibe's radio) and lyrics. */
import type { Item, User } from '@mediamax/shared';
import { buildMix } from '../../services/dj/mix.js';
import { assertCanSee, getItem, queryItems, selectItems } from '../../services/items.js';
import { getLyrics } from '../../services/lyrics.js';
import { lyricDto, noteLyrics } from '../../services/jellyfin/lyrics.js';
import { itemDto, itemDtos, resolveItemGuid } from '../../services/jellyfin/dto/item.js';
import { vibeIdOf } from '../../services/jellyfin/ids.js';
import { sortOf, visibleGenre } from '../../services/jellyfin/query.js';
import { HttpError, notFound } from '../../util/errors.js';
import { toInt } from '../../util/misc.js';
import { serveItemImage } from './images.js';
import { manageInVibe, route, type JfCall } from './router.js';

const user = (c: JfCall) => c.auth!.user as User;
const page = (Items: unknown[], total = Items.length, start = 0) => ({ Items, TotalRecordCount: total, StartIndex: start });

/** Vibe has one set of artist items: artists and album artists list the same set. */
function artists(c: JfCall) {
  const u = user(c);
  const limit = toInt(c.q.int('limit'), 100, 1, 500);
  const offset = toInt(c.q.int('startIndex'), 0, 0);
  let libraryId: string | undefined;
  const parent = c.q.get('parentId');
  if (parent) {
    const r = resolveItemGuid(u, parent);
    if (!r || r.kind !== 'library') return page([], 0, offset);
    libraryId = r.lib.id;
  }
  const conds: string[] = [];
  const params: string[] = [];
  const from = c.q.get('nameStartsWithOrGreater');
  const below = c.q.get('nameLessThan');
  if (from) { conds.push('i.sort_title >= ?'); params.push(from.toLowerCase()); }
  if (below) { conds.push('i.sort_title < ?'); params.push(below.toLowerCase()); }
  const filters = c.q.list('filters').map((f) => f.toLowerCase());
  const order = c.q.get('sortOrder')?.toLowerCase() === 'descending' ? 'desc' : 'asc';
  const r = queryItems(u, {
    libraryId, type: 'artist', search: c.q.get('searchTerm'), letter: c.q.get('nameStartsWith'),
    favorite: c.q.bool('isFavorite') === true || filters.includes('isfavorite') ? true : undefined,
    sort: sortOf(c.q.list('sortBy')[0]) ?? 'title', order, limit, offset,
  }, conds.length ? { where: conds.join(' AND '), params } : undefined);
  return page(itemDtos(u, r.items), r.total, r.offset);
}
route('GET', '/Artists', artists);
route('GET', '/Artists/AlbumArtists', artists);

/** The visible artist with this name (any case), if any. */
function artistByName(u: User, name: string): Item | undefined {
  return selectItems(u, "i.type = 'artist' AND i.title = ? COLLATE NOCASE", [name], 'LIMIT 1')[0];
}

route('GET', '/Artists/{name}', (c) => {
  const a = artistByName(user(c), c.params.name!);
  if (!a) throw notFound('Artist not found');
  return itemDto(a, { full: true });
});

function artistImage(c: JfCall) {
  if (!c.auth) throw notFound('Image not found');
  const a = artistByName(user(c), c.params.name!);
  if (!a) throw notFound('Image not found');
  c.params.itemId = String(itemDto(a).Id);
  return serveItemImage(c);
}
route('GET', '/Artists/{name}/Images/{imageType}', artistImage, { public: true, media: true });
route('GET', '/Artists/{name}/Images/{imageType}/{imageIndex}', artistImage, { public: true, media: true });

/** Vibe's Radio around a seed: the seed first, then its closest songs. A seed with nothing to mix gives an empty list. */
function instantMix(u: User, seed: { itemId?: string; genre?: string }, limit: number | undefined): Item[] {
  const count = Math.min(limit ?? 200, 200);
  try {
    return buildMix(u, {
      ...(seed.itemId ? { seedItemId: seed.itemId } : { genres: [seed.genre!] }), count, mode: 'radio',
    }).tracks.map((t) => t.item);
  } catch (e) {
    if (e instanceof HttpError && e.statusCode === 400) return [];
    throw e;
  }
}

const mixLimit = (c: JfCall) => { const n = c.q.int('limit'); return n !== undefined && n > 0 ? n : undefined; };

function itemMix(c: JfCall) {
  const id = vibeIdOf(c.params.itemId, 'item');
  if (!id) throw notFound('Item not found');
  assertCanSee(user(c), id);
  return page(itemDtos(user(c), instantMix(user(c), { itemId: id }, mixLimit(c))));
}
for (const p of ['Items', 'Songs', 'Albums', 'Artists', 'Playlists']) route('GET', `/${p}/{itemId}/InstantMix`, itemMix);

function genreMix(c: JfCall, name: string | undefined) {
  const g = name ? visibleGenre(user(c), name) : null;
  return page(g ? itemDtos(user(c), instantMix(user(c), { genre: g }, mixLimit(c))) : []);
}
route('GET', '/MusicGenres/{name}/InstantMix', (c) => genreMix(c, c.params.name));
route('GET', '/MusicGenres/InstantMix', (c) => {
  const r = resolveItemGuid(user(c), c.q.get('id') ?? '');
  return genreMix(c, r?.kind === 'genre' ? r.name : undefined);
});

/** Lyrics of a visible song: always 200 (Android TV cannot handle an error), with an empty list when there are none. */
route('GET', '/Audio/{itemId}/Lyrics', async (c) => {
  const id = vibeIdOf(c.params.itemId, 'item');
  if (!id) throw notFound('Item not found');
  const it = getItem(user(c), id, false);
  if (it.type !== 'track') throw notFound('Item not found');
  const l = await getLyrics(id, user(c).id);
  noteLyrics(id, (l?.lines.length ?? 0) > 0, l?.source === 'lrclib' ? 'lrclib' : 'local');
  return lyricDto(l, it);
});

const noEdit = () => { throw manageInVibe('/music'); };
route('POST', '/Audio/{itemId}/Lyrics', noEdit);
route('DELETE', '/Audio/{itemId}/Lyrics', noEdit);
route('GET', '/Audio/{itemId}/RemoteSearch/Lyrics', noEdit);
route('POST', '/Audio/{itemId}/RemoteSearch/Lyrics/{lyricId}', noEdit);
route('GET', '/Providers/Lyrics/{lyricId}', noEdit);
