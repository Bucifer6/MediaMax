/** Jellyfin apps: `GET /Items` query parameters → Vibe's item queries. */
import type { Item, ItemSort, ItemType, User } from '@mediamax/shared';
import type { Paged } from '@mediamax/shared';
import { db, type Param } from '../../db.js';
import { accessClause, genres, getChildren, itemsByIds, queryItems, selectItems } from '../items.js';
import { toInt } from '../../util/misc.js';
import type { JfQuery } from '../../routes/jellyfin/router.js';
import { KIND, resolveItemGuid } from './dto/item.js';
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

/** Collections holding at least one member the user can see (optionally one in `libraryId`): never a name they may not know. */
export function visibleCollections(user: User, libraryId?: string): Item[] {
  const a = accessClause(user, 'm');
  const where = `i.type = 'collection' AND EXISTS (SELECT 1 FROM collection_items ci JOIN items m ON m.id = ci.item_id WHERE ci.collection_id = i.id${libraryId ? ' AND m.library_id = ?' : ''} AND ${a.sql})`;
  return selectItems(user, where, [...(libraryId ? [libraryId] : []), ...a.params], 'ORDER BY i.sort_title');
}

/** True when `visibleCollections(user)` would list something. */
export function hasVisibleCollection(user: User): boolean {
  const a = accessClause(user, 'm');
  const where = `i.type = 'collection' AND EXISTS (SELECT 1 FROM collection_items ci JOIN items m ON m.id = ci.item_id WHERE ci.collection_id = i.id AND ${a.sql})`;
  return selectItems(user, where, a.params, 'LIMIT 1').length > 0;
}

export function itemsQuery(user: User, q: JfQuery): Paged<Item> {
  const limit = toInt(q.int('limit'), 100, 1, 500);
  const offset = toInt(q.int('startIndex'), 0, 0);
  const empty: Paged<Item> = { items: [], total: 0, limit, offset };

  if (q.get('ids') !== undefined) {
    const ids = guids(q, 'ids', 'item');
    const all = itemsByIds(user, ids);
    return { items: all.slice(offset, offset + limit), total: all.length, limit, offset };
  }

  const onlyBoxSets = (() => {
    const asked = q.list('includeItemTypes').flatMap((t) => TYPES.get(t.toLowerCase()) ?? []);
    return asked.length > 0 && asked.every((t) => t === 'collection');
  })();
  /** Browsing the Collections view: collections only, through the same filters as any other list. */
  let collectionsView = false;

  let libraryId: string | undefined;
  let parentId: string | undefined;
  let ancestorId: string | undefined;
  const recursive = q.bool('recursive') === true;
  const parent = q.get('parentId');
  if (parent) {
    const m = vibeIdOf(parent, 'library');
    if (m) libraryId = m;
    else {
      // Resolved through the access rules: a parent the user can't see gives an empty list.
      const r = resolveItemGuid(user, parent);
      if (r?.kind === 'view') collectionsView = true;
      else if (r?.kind !== 'item') return empty;
      else if (r.item.type === 'collection' || r.item.type === 'playlist') return getChildren(user, r.item.id, { limit, offset });
      else if (recursive && r.item.type === 'show') ancestorId = r.item.id;
      else parentId = r.item.id;
    }
  }

  let types: string[] | undefined;
  const asked = q.list('includeItemTypes');
  if (collectionsView) {
    types = asked.length && !onlyBoxSets ? [] : ['collection'];
    if (!types.length) return empty;
  } else if (asked.length) {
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

  // queryItems has no resumable or person filters: pass them as one extra condition, so every other rule stays shared.
  const conds: string[] = [];
  const extraParams: Param[] = [];
  if (resumable) conds.push('ud.position_ms > 0');
  for (const name of people) {
    conds.push("EXISTS (SELECT 1 FROM json_each(i.people) j WHERE json_extract(j.value,'$.name') = ?)");
    extraParams.push(name);
  }
  // Collections have no library of their own and pass accessClause: list one only when the user can see a member
  // (in `libraryId`, when given). Applies to every query that can return collections (typed, mixed or untyped).
  const boxSetsOnly = types?.length === 1 && types[0] === 'collection';
  if (!types || types.includes('collection')) {
    const a = accessClause(user, 'm');
    conds.push(`(i.type <> 'collection' OR EXISTS (SELECT 1 FROM collection_items ci JOIN items m ON m.id = ci.item_id WHERE ci.collection_id = i.id${libraryId && boxSetsOnly ? ' AND m.library_id = ?' : ''} AND ${a.sql}))`);
    if (libraryId && boxSetsOnly) extraParams.push(libraryId);
    extraParams.push(...a.params);
  }
  const extra = conds.length ? { where: conds.join(' AND '), params: extraParams } : undefined;

  return done(queryItems(user, {
    libraryId: boxSetsOnly ? undefined : libraryId, parentId, ancestorId, type: types?.join(','), genre, year: year ? Number(year) : undefined,
    search, letter, played, favorite, sort, order, limit, offset,
  }, extra));
}

/** The canonical spelling of a genre this user can see (compared without regard to case), else null. */
export function visibleGenre(user: User, name: string, libraryId?: string): string | null {
  const want = name.toLowerCase();
  return genres(user, libraryId).find((g) => g.toLowerCase() === want) ?? null;
}
