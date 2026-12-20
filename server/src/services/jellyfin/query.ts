/** Jellyfin apps: `GET /Items` query parameters → Vibe's item queries. */
import type { Item, ItemSort, ItemType, User } from '@mediamax/shared';
import type { Paged } from '@mediamax/shared';
import { db, type Param } from '../../db.js';
import { itemsByIds, queryItems, queryWhere } from '../items.js';
import { toInt } from '../../util/misc.js';
import type { JfQuery } from '../../routes/jellyfin/router.js';
import { KIND } from './dto/item.js';
import { vibeIdOf } from './ids.js';

/** Jellyfin type name (lower case) → Vibe types. `Series` is `show`, `BoxSet` is `collection`. */
const TYPES = new Map<string, ItemType[]>();
for (const [vibe, jf] of Object.entries(KIND)) TYPES.set(jf.toLowerCase(), [...(TYPES.get(jf.toLowerCase()) ?? []), vibe as ItemType]);

const SORT: Record<string, ItemSort> = {
  sortname: 'title', name: 'title', datecreated: 'addedAt', premieredate: 'releaseDate', productionyear: 'year',
  communityrating: 'rating', dateplayed: 'lastPlayed', random: 'random', indexnumber: 'index', parentindexnumber: 'index',
};

const sortOf = (v: string | undefined): ItemSort | undefined => (v ? SORT[v.toLowerCase()] : undefined);
const guids = (q: JfQuery, name: string, kind: 'item' | 'person' | 'genre'): string[] =>
  q.list(name).map((g) => vibeIdOf(g, kind)).filter((x): x is string => !!x);

export function itemsQuery(user: User, q: JfQuery): Paged<Item> {
  const limit = toInt(q.int('limit'), 100, 1, 500);
  const offset = toInt(q.int('startIndex'), 0, 0);
  const empty: Paged<Item> = { items: [], total: 0, limit, offset };

  if (q.get('ids') !== undefined) {
    const ids = guids(q, 'ids', 'item');
    const all = itemsByIds(user, ids);
    return { items: all.slice(offset, offset + limit), total: all.length, limit, offset };
  }

  let libraryId: string | undefined;
  let parentId: string | undefined;
  let ancestorId: string | undefined;
  const recursive = q.bool('recursive') === true;
  const parent = q.get('parentId');
  if (parent) {
    const m = vibeIdOf(parent, 'library');
    if (m) libraryId = m;
    else {
      const item = vibeIdOf(parent, 'item');
      if (!item) return empty;
      const row = db.get<{ type: string }>('SELECT type FROM items WHERE id = ?', item);
      if (recursive && row?.type === 'show') ancestorId = item;
      else parentId = item;
    }
  }

  let types: string[] | undefined;
  const asked = q.list('includeItemTypes');
  if (asked.length) {
    types = [...new Set(asked.flatMap((t) => TYPES.get(t.toLowerCase()) ?? []))];
    if (!types.length) return empty;
  } else if (recursive && libraryId) {
    const lib = db.get<{ type: string }>('SELECT type FROM libraries WHERE id = ?', libraryId);
    if (lib?.type === 'movies' || lib?.type === 'iptv-movies') types = ['movie'];
    else if (lib?.type === 'shows' || lib?.type === 'iptv-shows') types = ['show'];
  }

  const filters = q.list('filters').map((f) => f.toLowerCase());
  let favorite = q.bool('isFavorite') === true || filters.includes('isfavorite') ? true : undefined;
  let played: boolean | undefined = q.bool('isPlayed');
  if (played === undefined) played = filters.includes('isplayed') ? true : filters.includes('isunplayed') ? false : undefined;
  const resumable = filters.includes('isresumable');
  const people = guids(q, 'personIds', 'person');
  const genre = q.list('genres')[0] ?? guids(q, 'genreIds', 'genre')[0];
  const year = q.list('years')[0];
  const search = q.get('searchTerm');
  const letter = q.get('nameStartsWith');
  const sort = sortOf(q.list('sortBy')[0]);
  const order = q.get('sortOrder')?.toLowerCase() === 'descending' ? 'desc' : q.get('sortOrder') ? 'asc' : undefined;
  const exclude = new Set(guids(q, 'excludeItemIds', 'item'));
  const done = (r: Paged<Item>): Paged<Item> => (exclude.size ? { ...r, items: r.items.filter((i) => !exclude.has(i.id)) } : r);

  if (people.length || resumable) {
    // queryItems has no such filters: build the same conditions here, behind queryWhere's access rules.
    const where: string[] = ['1 = 1'];
    const params: Param[] = [];
    if (libraryId) { where.push('i.library_id = ?'); params.push(libraryId); }
    if (parentId) { where.push('i.parent_id = ?'); params.push(parentId); }
    if (ancestorId) { where.push('(i.parent_id = ? OR i.grandparent_id = ?)'); params.push(ancestorId, ancestorId); }
    if (types) { where.push(`i.type IN (${types.map(() => '?').join(',')})`); params.push(...types); }
    if (genre) { where.push('EXISTS (SELECT 1 FROM json_each(i.genres) WHERE json_each.value = ?)'); params.push(genre); }
    if (year && Number.isFinite(Number(year))) { where.push('i.year = ?'); params.push(Number(year)); }
    if (search) { where.push("i.title LIKE ? ESCAPE '\\'"); params.push(`%${search.replace(/[\\%_]/g, '\\$&')}%`); }
    if (letter) { where.push('substr(i.sort_title,1,1) = ?'); params.push(letter.toLowerCase().slice(0, 1)); }
    if (favorite) where.push('ud.favorite = 1');
    if (played !== undefined) where.push(played ? 'ud.played = 1' : 'COALESCE(ud.played,0) = 0');
    if (resumable) where.push('ud.position_ms > 0');
    for (const name of people) {
      where.push("EXISTS (SELECT 1 FROM json_each(i.people) j WHERE json_extract(j.value,'$.name') = ?)");
      params.push(name);
    }
    return done(queryWhere(user, where.join(' AND '), params, sort ?? 'title', order ?? 'asc', limit, offset));
  }

  return done(queryItems(user, {
    libraryId, parentId, ancestorId, type: types?.join(','), genre, year: year ? Number(year) : undefined,
    search, letter, played, favorite, sort, order, limit, offset,
  }));
}
