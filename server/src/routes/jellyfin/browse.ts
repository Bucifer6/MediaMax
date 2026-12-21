/** Jellyfin apps: lists (items, resume, next up, latest, seasons, episodes, genres, people) and small stubs. */
import type { Item, User } from '@mediamax/shared';
import { db } from '../../db.js';
import {
  assertCanSee, continueWatching, genres, getChildren, nextItem, nextUp, queryItems, queryWhere, recentlyAdded,
  selectItems, similarItems,
} from '../../services/items.js';
import { itemDto, itemDtos, nameItemDto, resolveItemGuid } from '../../services/jellyfin/dto/item.js';
import { toGuid, vibeIdOf } from '../../services/jellyfin/ids.js';
import { jfRecordings } from '../../services/jellyfin/livetv.js';
import { wantsTrickplay } from '../../services/jellyfin/dto/trickplay.js';
import { similarSongs } from '../../services/dj/mix.js';
import {
  filterValues, itemsQuery, libraryScope, searchPersons, soleType, visibleCollections, visibleGenre, visibleStudios,
} from '../../services/jellyfin/query.js';
import { channelItems, personItems, programItems, searchHints } from '../../services/jellyfin/search.js';
import { HttpError, notFound } from '../../util/errors.js';
import { toInt } from '../../util/misc.js';
import { route, type JfCall } from './router.js';

const list = (Items: unknown[], total = Items.length, start = 0) => ({ Items, TotalRecordCount: total, StartIndex: start });
const noItems = () => list([]);

/** The Vibe id behind an item GUID the user may see; 404 otherwise. */
function itemId(c: JfCall, guid: string | undefined): string {
  const id = vibeIdOf(guid, 'item');
  if (!id) throw notFound('Item not found');
  assertCanSee(c.auth!.user as User, id);
  return id;
}
const user = (c: JfCall) => c.auth!.user as User;

function items(c: JfCall) {
  const parent = c.q.get('parentId');
  if (vibeIdOf(parent, 'seriestimer')) {
    // A series timer's recordings folder (one of the user's rules, when they may record): its completed recordings.
    const f = resolveItemGuid(user(c), parent!);
    if (f?.kind === 'recordingFolder') {
      const startIndex = toInt(c.q.int('startIndex'), 0, 0);
      const rec = jfRecordings(user(c), { seriesTimerId: f.rule.id, flags: {}, startIndex, limit: toInt(c.q.int('limit'), 100, 1, 500) });
      return list(rec.items, rec.total, startIndex);
    }
  }
  // Search rows for things that are not library items: people, Live TV channels and programmes.
  const sole = soleType(c.q);
  if (sole === 'person') return personItems(user(c), c.q);
  if (sole === 'tvchannel') return channelItems(user(c), c.q);
  if (sole === 'livetvprogram') return programItems(user(c), c.q);
  const r = itemsQuery(user(c), c.q);
  return list(itemDtos(user(c), r.items, { trickplay: wantsTrickplay(c.q) }), r.total, r.offset);
}
route('GET', '/Items', items);
route('GET', '/Users/{userId}/Items', items);

/**
 * One page of a list Vibe builds from the top (Resume, Next Up; at most 100): enough is asked for to fill the page and
 * to know whether more follow, so `TotalRecordCount` is one past the page when there is more.
 */
function topPage(c: JfCall, fn: (u: User, limit: number) => Item[]) {
  const start = toInt(c.q.int('startIndex'), 0, 0);
  const lim = toInt(c.q.int('limit'), 20, 0, 100);
  const found = fn(user(c), Math.min(start + lim + 1, 100));
  return list(itemDtos(user(c), found.slice(start, start + lim), { trickplay: wantsTrickplay(c.q) }), found.length, start);
}

function resume(c: JfCall) {
  const types = c.q.list('mediaTypes').map((t) => t.toLowerCase());
  if (types.length && types.every((t) => t === 'audio')) return noItems();
  return topPage(c, continueWatching);
}
route('GET', '/UserItems/Resume', resume);
route('GET', '/Users/{userId}/Items/Resume', resume);

route('GET', '/Shows/NextUp', (c) => {
  const series = c.q.get('seriesId');
  if (series) {
    const id = vibeIdOf(series, 'item');
    if (!id) return noItems();
    try {
      const n = nextItem(user(c), id);
      return list(n ? itemDtos(user(c), [n], { trickplay: wantsTrickplay(c.q) }) : []);
    } catch {
      return noItems();
    }
  }
  return topPage(c, nextUp);
});
route('GET', '/Shows/Upcoming', noItems);

function latest(c: JfCall) {
  const parent = c.q.get('parentId');
  let libraryId: string | null = null;
  if (parent) {
    const r = resolveItemGuid(user(c), parent);
    if (!r || r.kind !== 'library') return [];
    libraryId = r.lib.id;
  }
  return itemDtos(user(c), recentlyAdded(user(c), libraryId, toInt(c.q.get('limit'), 16, 1, 100)), { trickplay: wantsTrickplay(c.q) });
}
route('GET', '/Items/Latest', latest);
route('GET', '/Users/{userId}/Items/Latest', latest);

route('GET', '/Shows/{seriesId}/Seasons', (c) => {
  const r = getChildren(user(c), itemId(c, c.params.seriesId), { limit: 2000 });
  return list(itemDtos(user(c), r.items.filter((i) => i.type === 'season')));
});

route('GET', '/Shows/{seriesId}/Episodes', (c) => {
  const u = user(c);
  const showId = itemId(c, c.params.seriesId);
  let eps: Item[];
  const seasonGuid = c.q.get('seasonId');
  const seasonNo = c.q.int('season');
  if (seasonGuid) eps = getChildren(u, itemId(c, seasonGuid), { limit: 2000 }).items;
  else if (seasonNo !== undefined) {
    eps = selectItems(u, "i.grandparent_id = ? AND i.type = 'episode' AND COALESCE(i.parent_idx, 0) = ?", [showId, seasonNo], 'ORDER BY COALESCE(i.idx, 0)');
  } else {
    eps = selectItems(u, "i.grandparent_id = ? AND i.type = 'episode'", [showId], 'ORDER BY COALESCE(i.parent_idx, 0), COALESCE(i.idx, 0)');
  }
  const startItem = vibeIdOf(c.q.get('startItemId'), 'item');
  if (startItem) {
    const at = eps.findIndex((e) => e.id === startItem);
    if (at > 0) eps = eps.slice(at);
  }
  const start = toInt(c.q.int('startIndex'), 0, 0);
  const lim = c.q.int('limit');
  const page = eps.slice(start, lim !== undefined && lim > 0 ? start + lim : undefined);
  return list(itemDtos(user(c), page, { trickplay: wantsTrickplay(c.q) }), eps.length, start);
});

route('GET', '/Genres', (c) => {
  let libraryId: string | undefined;
  let musicLib = false;
  const parent = c.q.get('parentId');
  if (parent) {
    const r = resolveItemGuid(user(c), parent);
    if (!r || r.kind !== 'library') return noItems();
    libraryId = r.lib.id;
    if (r.lib.type === 'music') musicLib = true;
  }
  const term = c.q.get('searchTerm')?.toLowerCase();
  const all = genres(user(c), libraryId).filter((g) => !term || g.toLowerCase().includes(term));
  const start = toInt(c.q.int('startIndex'), 0, 0);
  const lim = c.q.int('limit');
  return list(all.slice(start, lim !== undefined && lim > 0 ? start + lim : undefined).map((g) => nameItemDto('genre', g, musicLib ? 'MusicGenre' : undefined)), all.length, start);
});

route('GET', '/Persons', (c) => {
  const startIndex = toInt(c.q.int('startIndex'), 0, 0);
  const r = searchPersons(user(c), c.q.get('searchTerm') ?? '', { startIndex, limit: toInt(c.q.int('limit'), 100, 1, 500) });
  return list(r.names.map((n) => nameItemDto('person', n)), r.total, startIndex);
});

route('GET', '/Search/Hints', (c) => searchHints(user(c), c.q));

route('GET', '/Studios', (c) => {
  const s = libraryScope(user(c), c.q);
  const all = s.none ? [] : visibleStudios(user(c), { ...s, search: c.q.get('searchTerm') });
  const start = toInt(c.q.int('startIndex'), 0, 0);
  const lim = c.q.int('limit');
  const page = all.slice(start, lim === undefined ? undefined : start + toInt(lim, 0, 0, 500));
  return list(page.map((n) => nameItemDto('studio', n)), all.length, start);
});

route('GET', '/Items/Filters', (c) => {
  const s = libraryScope(user(c), c.q);
  if (s.none) return { Genres: [], Years: [], OfficialRatings: [], Tags: [] };
  const v = filterValues(user(c), s);
  return { Genres: v.genres, Years: v.years, OfficialRatings: v.ratings, Tags: [] };
});
route('GET', '/Items/Filters2', (c) => {
  const s = libraryScope(user(c), c.q);
  const g = s.none ? [] : genres(user(c), s.libraryId);
  return { Genres: g.map((n) => ({ Name: n, Id: toGuid('genre', n) })), Tags: [], AudioLanguages: [], SubtitleLanguages: [] };
});

function similar(c: JfCall) {
  const id = vibeIdOf(c.params.itemId, 'item');
  if (!id) throw notFound('Item not found');
  const row = assertCanSee(user(c), id);
  const limit = toInt(c.q.int('limit'), 12, 1, 50);
  if (row.type === 'track') {
    try {
      return list(itemDtos(user(c), similarSongs(user(c), id, limit), { trickplay: wantsTrickplay(c.q) }));
    } catch (e) {
      if (e instanceof HttpError && e.statusCode === 400) return noItems();
      throw e;
    }
  }
  return list(itemDtos(user(c), similarItems(user(c), id, limit), { trickplay: wantsTrickplay(c.q) }));
}
route('GET', '/Items/{itemId}/Similar', similar);
route('GET', '/Albums/{itemId}/Similar', similar);
route('GET', '/Artists/{itemId}/Similar', similar);
route('GET', '/Items/{itemId}/SpecialFeatures', (c) => itemDtos(user(c), queryItems(user(c), { parentId: itemId(c, c.params.itemId), type: 'video' }).items, { trickplay: wantsTrickplay(c.q) }));
route('GET', '/Items/{itemId}/LocalTrailers', () => []);
route('GET', '/Items/{itemId}/Intros', noItems);
route('GET', '/Users/{userId}/Items/{itemId}/Intros', noItems);

/** Theme songs and videos: Vibe has none, so every owner gets empty results. */
const themeResult = (ownerId: string) => ({ ...list([]), OwnerId: ownerId });
route('GET', '/Items/{itemId}/ThemeMedia', (c) => {
  const e = themeResult(toGuid('item', itemId(c, c.params.itemId)));
  return { ThemeVideosResult: e, ThemeSongsResult: { ...e }, SoundtrackSongsResult: { ...e } };
});
for (const p of ['ThemeSongs', 'ThemeVideos']) {
  route('GET', `/Items/{itemId}/${p}`, (c) => {
    return themeResult(toGuid('item', itemId(c, c.params.itemId)));
  });
}

route('GET', '/Movies/Recommendations', (c) => {
  let libraryId: string | undefined;
  const parent = c.q.get('parentId');
  if (parent) {
    const r = resolveItemGuid(user(c), parent);
    if (!r || r.kind !== 'library') return [];
    libraryId = r.lib.id;
  }
  const [baseline] = queryItems(user(c), { type: 'movie', played: true, sort: 'lastPlayed', order: 'desc', limit: 1, libraryId }).items;
  if (!baseline) return [];
  const similar = similarItems(user(c), baseline.id, toInt(c.q.int('itemLimit'), 8, 1, 20));
  if (!similar.length) return [];
  return [{
    BaselineItemName: baseline.title,
    CategoryId: itemDto(baseline).Id,
    RecommendationType: 'SimilarToRecentlyPlayed',
    Items: itemDtos(user(c), similar, { trickplay: wantsTrickplay(c.q) }),
  }];
});

route('GET', '/Genres/{genreName}', (c) => {
  const g = visibleGenre(user(c), c.params.genreName!);
  if (!g) throw notFound('Genre not found');
  return nameItemDto('genre', g);
});
route('GET', '/MusicGenres/{genreName}', (c) => {
  const g = visibleGenre(user(c), c.params.genreName!);
  if (!g) throw notFound('Genre not found');
  return nameItemDto('genre', g, 'MusicGenre');
});
route('GET', '/Persons/{name}', (c) => {
  const name = c.params.name!;
  const seen = queryWhere(user(c), 'EXISTS (SELECT 1 FROM item_people p WHERE p.item_id = i.id AND p.name = ?)', [name], 'title', 'asc', 1, 0);
  if (!seen.total) throw notFound('Person not found');
  return nameItemDto('person', name);
});
route('GET', '/Studios/{name}', (c) => {
  const name = c.params.name!;
  const seen = queryWhere(user(c), 'EXISTS (SELECT 1 FROM json_each(i.studios) j WHERE j.value = ?)', [name], 'title', 'asc', 1, 0);
  if (!seen.total) throw notFound('Studio not found');
  return nameItemDto('studio', name);
});


route('GET', '/Items/{itemId}/Collections', (c) => {
  const id = itemId(c, c.params.itemId);
  const members = new Set(db.all<{ collection_id: string }>('SELECT collection_id FROM collection_items WHERE item_id = ?', id).map((r) => r.collection_id));
  return list(itemDtos(user(c), visibleCollections(user(c)).filter((col) => members.has(col.id)), { trickplay: wantsTrickplay(c.q) }));
});
