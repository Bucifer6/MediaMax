/** Jellyfin apps: search rows (people, Live TV channels and programmes) and `/Search/Hints`, through Vibe's own rules. */
import type { User } from '@mediamax/shared';
import { activeTimersForPrograms } from '../dvr.js';
import { searchItems } from '../items.js';
import { toInt } from '../../util/misc.js';
import type { JfQuery } from '../../routes/jellyfin/router.js';
import { itemDtos, nameItemDto, resolveItemGuid, type JfItem } from './dto/item.js';
import { channelDto, programDto } from './dto/livetv.js';
import { toGuid } from './ids.js';
import { jfChannels, liveTvAllowed, queryPrograms } from './livetv.js';
import { jfTypeFilter, searchPersons, visibleCollections } from './query.js';

type Page = { Items: JfItem[]; TotalRecordCount: number; StartIndex: number };

/** `/Items` paging: StartIndex ≥ 0, Limit 0 to 500 (default 100). */
const paging = (q: JfQuery) => ({ startIndex: toInt(q.int('startIndex'), 0, 0), limit: toInt(q.int('limit'), 100, 0, 500) });
const term = (q: JfQuery) => (q.get('searchTerm') ?? '').trim();

/** The People row: people credited on titles the user can see. */
export function personItems(user: User, q: JfQuery): Page {
  const page = paging(q);
  const r = searchPersons(user, term(q), page);
  return { Items: r.names.map((n) => nameItemDto('person', n)), TotalRecordCount: r.total, StartIndex: page.startIndex };
}

/** The Channels row: channels the user may watch whose name contains the term (no term: all of them). */
export function channelItems(user: User, q: JfQuery): Page {
  const page = paging(q);
  if (!liveTvAllowed(user)) return { Items: [], TotalRecordCount: 0, StartIndex: page.startIndex };
  const t = term(q).toLowerCase();
  const all = jfChannels(user, { startIndex: 0, descending: false, favoritesFirst: false, currentProgram: false, flags: {} }).items
    .filter((c) => !t || c.name.toLowerCase().includes(t));
  const items = all.slice(page.startIndex, page.startIndex + page.limit);
  return { Items: items.map((c) => channelDto(c)), TotalRecordCount: all.length, StartIndex: page.startIndex };
}

/**
 * The Programmes rows: programmes not yet ended, on channels the user may watch, whose title contains the term. The
 * website splits them into Movies, Episodes, Sports, Kids, News and Programs rows by IsMovie, IsSeries, IsNews, IsKids
 * and IsSports, so those flags filter as on the guide.
 */
export function programItems(user: User, q: JfQuery): Page {
  const page = paging(q);
  const t = term(q);
  if (!t || !liveTvAllowed(user)) return { Items: [], TotalRecordCount: 0, StartIndex: page.startIndex };
  const r = queryPrograms(user, {
    search: t, minEndDate: new Date().toISOString(), startIndex: page.startIndex, limit: page.limit,
    sortByName: false, descending: false, withTotal: true,
    flags: { IsMovie: q.bool('isMovie'), IsSeries: q.bool('isSeries'), IsNews: q.bool('isNews'), IsKids: q.bool('isKids'), IsSports: q.bool('isSports') },
  });
  const timers = activeTimersForPrograms(user, r.rows.map((x) => x.program.id));
  return {
    Items: r.rows.map((x) => programDto(x.program, x.channel, { timer: timers.get(x.program.id) ?? null })),
    TotalRecordCount: r.total,
    StartIndex: page.startIndex,
  };
}

/**
 * `/Search/Hints`: titles (`searchItems`, at most 200, collections only with a member the user can see), filtered by
 * type and library, then people credited on titles the user can see; paged together.
 */
export function searchHints(user: User, q: JfQuery): { SearchHints: Record<string, unknown>[]; TotalRecordCount: number } {
  const t = term(q);
  const none = { SearchHints: [], TotalRecordCount: 0 };
  if (!t) return none;

  let libraryId: string | undefined;
  const parent = q.get('parentId');
  if (parent) {
    // Only a library the user may open; anything else (a view, an item, a hidden library) finds nothing.
    const r = resolveItemGuid(user, parent);
    if (r?.kind !== 'library') return none;
    libraryId = r.lib.id;
  }

  const filter = jfTypeFilter(q);
  let items = filter ? searchItems(user, t, 200) : [];
  if (items.some((it) => it.type === 'collection')) {
    const shown = new Set(visibleCollections(user).map((c) => c.id));
    items = items.filter((it) => it.type !== 'collection' || shown.has(it.id));
  }
  if (filter?.include) items = items.filter((it) => filter.include!.includes(it.type));
  if (filter) items = items.filter((it) => !filter.exclude.includes(it.type));
  if (libraryId) items = items.filter((it) => it.libraryId === libraryId);

  const included = q.list('includeItemTypes').map((x) => x.toLowerCase());
  const wantPeople = q.bool('includePeople') !== false && (!included.length || included.includes('person'))
    && !q.list('excludeItemTypes').some((x) => x.toLowerCase() === 'person');
  // People are not narrowed to a ParentId library; they are still only people credited on titles the user can see.
  const people = wantPeople ? searchPersons(user, t, { startIndex: 0, limit: 50 }).names : [];

  const start = toInt(q.int('startIndex'), 0, 0);
  const limit = toInt(q.int('limit'), 20, 1, 100);
  const total = items.length + people.length;
  const pageItems = items.slice(start, start + limit);
  const pagePeople = people.slice(Math.max(0, start - items.length), Math.max(0, start + limit - items.length));

  const hints: Record<string, unknown>[] = itemDtos(user, pageItems).map((d) => {
    const tags = (d.ImageTags ?? {}) as Record<string, string>;
    const backdrops = (d.BackdropImageTags ?? []) as string[];
    return {
      Id: d.Id, ItemId: d.Id, Name: d.Name, MatchedTerm: t, Type: d.Type, IsFolder: d.IsFolder, MediaType: d.MediaType,
      RunTimeTicks: d.RunTimeTicks, ProductionYear: d.ProductionYear, IndexNumber: d.IndexNumber, ParentIndexNumber: d.ParentIndexNumber,
      PrimaryImageTag: tags.Primary ?? null, ThumbImageTag: tags.Thumb ?? null, BackdropImageTag: backdrops[0] ?? null,
      Series: d.SeriesName ?? null, Album: d.Album ?? null, AlbumId: d.AlbumId ?? null, AlbumArtist: d.AlbumArtist ?? null,
      Artists: d.Artists ?? [], PrimaryImageAspectRatio: d.PrimaryImageAspectRatio,
    };
  });
  for (const name of pagePeople) {
    const id = toGuid('person', name);
    hints.push({ Id: id, ItemId: id, Name: name, MatchedTerm: t, Type: 'Person', IsFolder: false, MediaType: 'Unknown', Artists: [] });
  }
  return { SearchHints: hints, TotalRecordCount: total };
}
