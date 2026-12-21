# Jellyfin apps, stage 3 (music) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Plan file: `docs/superpowers/plans/2026-12-21-jellyfin-apps-stage-3.md`

**Goal:** Music libraries work in Jellyfin apps on a Vibe server: albums, artists, album artists and songs browse in the right order, playlists can be read and edited (Liked Songs are the favourites), instant mix is Vibe's Radio, lyrics show, and songs play through `PlaybackInfo` + `/Audio/{id}/stream` (Android TV, Streamyfin) and `/Audio/{id}/universal` (Jellyfin's website, the official phone apps and Android Auto), with play counts, history and scrobbling coming from Vibe's own playback sessions.

**Architecture:** Everything stays in the stage-1/2 Jellyfin layer (`server/src/routes/jellyfin/`, `server/src/services/jellyfin/`). The item DTO gains the music fields. `itemsQuery` gains the music filters and orders, using one new option on Vibe's `queryItems` (an ORDER BY body). New route files hold artists, instant mix and lyrics (`music.ts`) and playlists (`playlists.ts`). Every one of them calls Vibe's existing services (`services/items.ts`, `services/dj/mix.ts`, `services/lyrics.ts`, `services/playback.ts`). Audio playback goes through Vibe's own decision (`startPlayback`, and `preparePlayback` for `HEAD`), with a small audio branch in the device-profile translation. The universal URL reuses one Vibe session per client play, so `HEAD`, the first `GET` and the `Range` requests after it make one session and one history row.

**Tech Stack:** TypeScript (NodeNext, strict), Fastify 5, node:sqlite via `server/src/db.ts`, node:test, ffmpeg (test fixtures, as `jellyfin-progress.test.ts`).

**Spec:** `docs/superpowers/specs/2026-12-20-jellyfin-apps-design.md` (stage 3 = "Delivery" item 3: "Music: albums, artists, songs, playlists, instant mix and lyrics"; Goals 3 and 4; Playback → "Music"). The baseline is `main` **with stage 2 merged** (PR #246, commit `585f2de`; plan `docs/superpowers/plans/2026-12-21-jellyfin-apps-stage-2.md`). Every stage-2 name, signature, route, test file and helper this plan consumes has been checked against that merged code (not only against stage 2's plan); where the merged code differs from stage 2's plan, this plan follows the code. Each task's Consumes line names the stage-2 interface it uses. The conventions model is stage 1's plan and code.

**Scope:** stage 3 only. Not here: Live TV (stage 4, which extends this plan's `DELETE /Items/{id}` to recordings), media segments, trickplay, the Help Centre article and translations (stage 5). Out for good: Jellyfin's lyric editing and remote lyric search, per-user playlist shares, downloads (R2-3), and Swiftfin/Findroid music playback (both apps are video-only; their music libraries only have to open and list correctly).

## Global Constraints

- Stage 1 and 2 constraints still hold. All routes live under `/jellyfin`, matched without regard to case. Fields are PascalCase, with Jellyfin's exact enum spellings. GUIDs are 32-character lowercase hex. Ticks = ms × 10 000 (`msToTicks`, `ticksToMs`). URLs returned to apps are relative to the base and don't start with `/jellyfin`. A query token opens `GET` media routes only, and media tokens (`mmd_`, `mmu_`) open media routes only. The feature is off by default, and every `/jellyfin` path answers 404 while it is off.
- **Vibe's rules on every new list and stream:** lists go through `services/items.ts` functions that apply `accessClause` (`queryItems`, `selectItems`, `getChildren`, `itemsByIds`, `listContainers`, `getItem`, `assertCanSee`). Mixes go through `buildMix` / `similarSongs`, which apply the same rules plus the admin's DJ rules. Playback goes through `startPlayback` (or `preparePlayback` + `assertWatchingAllowed` for `HEAD`), and file bytes go through `serveDirect`. Together these cover library access, the music switch (`features.music`), parental rating limits, blocked and allowed tags, hidden explicit music, the viewing schedule, remote access, stream limits and transcode permission. No raw `SELECT … FROM items` without `accessClause` in Jellyfin code.
- **HEAD never starts a play:** a `HEAD` on any route creates no Vibe playback session and no `play_history` row (spec anti-goal "no duplicate history rows"; recon-gaps G6). It may warm a transcode the way Vibe's own `preparePlayback` does (no session, no history, no stream-limit use; the `GET` adopts the warm job).
- **One client play = one Vibe session:** all `GET`s of `/Audio/{id}/universal` with the same user, device, item and client `PlaySessionId` (or no `PlaySessionId`, as Android Auto sends) share one Vibe session while it is alive, including `GET`s that arrive at the same moment.
- **`HasLyrics` is never optimistic:** it is `true` only when Vibe knows the song has lyrics (an admin edit, a sidecar, a local check, or an earlier fetch that returned lines). `GET /Audio/{id}/Lyrics` on a visible song always answers 200, with `Lyrics: []` when there are none (Android TV doesn't handle an error there).
- **Playlist writes are the owner's only, and never on a generated playlist** (`assertWritablePlaylist`). Sharing is only "with everyone" (`IsPublic` ↔ Vibe's `shared`). `PlaylistItemId` is the member's item GUID, because Vibe keeps a song at most once per playlist.
- **Limits:** InstantMix at most 200 songs; `/Playlists/{id}/Items` at most 2,000 per page (`getChildren`'s cap); a universal `Container` list keeps at most 50 entries of `[a-z0-9_]{1,16}` names; `PlaySessionId` values over 64 characters are treated as absent.
- **Response shapes:** each new Jellyfin answer type gets a required-key test in the stage-1 style (`for (const k of [...]) assert.ok(k in x, k)`). The keys are the field names of the matching 12.4 OpenAPI schema (names only, never text from it), and they are written out in each task's tests.
- **GPL stays out:** no part of Jellyfin's website or `openapi.json` goes into the repository, beyond identifiers (field, route and enum names).
- No new npm dependencies. This plan adds no shared type and no locale string. If a task does add one anyway, put it in `shared/src/types.ts` / `shared/src/locales/{en,es,fr,it,ro}.ts`, run `node scripts/sync-types.mjs` from the repo root, and commit every copy it makes in the same commit (CI's "Shared copies are in sync" step fails on drift).
- Server imports use `.js` specifiers. Tests import `../src/…ts` dynamically after setup. Export only what another file or a test imports. Migrations: append to the end of `MIGRATIONS` in `server/src/db.ts` (on `main` the last two entries are stage 2's `jellyfin_devices` and then `jellyfin_prefs`), and never edit earlier entries.
- Commands:
  - One server test file: `cd server && node --disable-warning=ExperimentalWarning --import tsx --import ./test/setup.ts --test test/<file>.test.ts`
  - Typecheck: `npm run build -w shared && npx tsc --noEmit -p server`
  - Whole suite: `npm test`
- Commit messages are plain English and start with `Jellyfin apps: `.

## Review Focus

1. **The website plays an album: a `HEAD`, a `GET`, several `Range` `GET`s and a seek per track, then the next track.** The result is exactly one Vibe session and one history row per track. The previous track's session ends when the next one starts, and the website's reports (which carry its own counter as `PlaySessionId`) close the session. The same holds when the first `GET` and a `Range` `GET` arrive together, and for Android Auto, which sends no `PlaySessionId`. Pinned in Task 8.
2. **Android TV shows a song whose lyrics status is unknown.** `HasLyrics` is false until Vibe knows. `/Audio/{id}/Lyrics` for a visible song without lyrics is 200 with `Lyrics: []`, never 404. Pinned in Task 4.
3. **Someone other than the owner tries to change a playlist** (a shared one, someone's Liked Songs, their own Liked Songs, a Made-for-you mix), from any app. It is refused with 403 or 404, and nothing changes. The owner's own smart playlist refuses member changes with 400. Someone else's playlist with no song this viewer may see is not listed at all. The website's "Add to playlist" offers only playlists with `CanEdit: true`. Pinned in Tasks 5 and 6.
4. **Albums with several discs, songs with no track number, and featured artists who aren't in the library.** Songs come in disc → track → title order, with missing numbers counted as 0, whether the app asks with `IncludeItemTypes=Audio` (which Vibe reads as songs, audiobook parts and podcast episodes) or with only an album `ParentId`. A credited artist with no library item, or one the viewer can't see, appears in `Artists` (names) but never in `ArtistItems`, because Jellyfin requires an `Id` there and Android TV opens it. Pinned in Tasks 1 and 2.
5. **Odd id lists from clients:** comma-joined or repeated keys, unknown GUIDs, a GUID of another kind (a library GUID in `AlbumIds`), duplicates, more than one `EntryIds`. These are ignored or skipped with 200/204, never a 500, and never a song added twice. Malformed bodies and indexes (`Ids: {}`, `Ids: [5, null]`, `Name: 5`, `Move/abc`, `Move/-1`) are 400. Pinned in Tasks 2 and 6.

---

### Task 1: Music fields on items, and music genres

**Files:**
- Modify: `server/src/services/jellyfin/dto/item.ts`
- Modify: `server/src/services/jellyfin/query.ts` (`visibleGenre`)
- Modify: `server/src/routes/jellyfin/browse.ts`
- Modify: `server/src/routes/jellyfin/items.ts` (the single-item route uses `itemDtos(…, { full: true })`)
- Create: `server/test/fixtures/jellyfin/music.ts` (database fixture shared by Tasks 1, 2, 3, 5 and 6)
- Test: `server/test/jellyfin-music-dto.test.ts`

**Interfaces:**
- Consumes: stage 1 `itemDto`, `nameItemDto`, `imageTag`, `KIND`; `withCredits(items)`, `genres(user, libraryId?)`, `itemsByIds(user, ids)`, `queryItems` (`services/items.ts`); stage 2 Task 9's `GET /Genres/{genreName}` in `browse.ts` (inline today: `genres(user(c)).find((x) => x.toLowerCase() === want)`, else `notFound('Genre not found')`); stage 2's `single()` in `routes/jellyfin/items.ts` (`/Items/{itemId}` and `/Users/{userId}/Items/{itemId}`), which today returns `itemDto(r.item, { full: true })` for an item and `viewDto(r.view)` / `libraryDto` / `nameItemDto` otherwise.
- Produces:
  - `itemDto(it: Item, opts: { full?: boolean; token?: string; hasLyrics?: boolean; visibleArtists?: Set<string>; visibleCount?: number } = {})`. New fields:
    - **Audio** (`track`):
      - `Album` = `parentTitle`; `AlbumId` = item GUID of `parentId`; `AlbumPrimaryImageTag` = `imageTag(it.posterUrl)` (a track's poster falls back to its album's).
      - `AlbumArtist` = `grandparentTitle`; `AlbumArtists` = `[{ Name: grandparentTitle, Id: <guid of grandparentId> }]` (or `[]` when there is none).
      - `ArtistItems`: one `{ Name, Id }` per `music.credits` entry whose `artistId` is in `opts.visibleArtists` (absent = none), in credit order. When none is left, the album artist pair.
      - `Artists`: every credit's `name`; without credits, `[grandparentTitle]`.
      - `SortName` = `String(parentIndex ?? 0).padStart(4, '0') + '-' + String(index ?? 0).padStart(4, '0') + ' - ' + sortTitle`.
      - `NormalizationGain` = `replayGain.trackGainDb` when set.
      - `HasLyrics` = `opts.hasLyrics === true`.
    - **MusicAlbum** (`album`):
      - `AlbumArtist` = `parentTitle`; `AlbumArtists` and `ArtistItems` = `[{ Name: parentTitle, Id: <guid of parentId> }]`; `Artists` = `[parentTitle]`.
      - `SongCount` = `ChildCount` = `opts.visibleCount`, only when given; `CumulativeRunTimeTicks` = `RunTimeTicks`.
      - `NormalizationGain` = `replayGain.albumGainDb` when set.
    - **MusicArtist** (`artist`): `AlbumCount` = `opts.visibleCount`, only when given.
    - `MediaType: 'Audio'` also for `bookpart` and `podcastepisode`.
  - `itemDtos(user: User, items: Item[], opts: { full?: boolean } = {}): JfItem[]` (exported from `dto/item.ts`). (`itemDto`'s existing `token` option is declared but never read or passed on `main`; it stays as it is and `itemDtos` doesn't forward it.)
    - `withCredits(items)` once;
    - `visibleArtists` = the ids returned by one `itemsByIds(user, <every credit artistId on the page>)`;
    - with `full`, for each `album` / `artist`: `visibleCount = queryItems(user, { parentId: it.id, type: 'track' | 'album', limit: 1 }).total` (so a blocked album or a hidden explicit song is not counted; list pages leave `SongCount`/`AlbumCount` out rather than send a raw count);
    - then `itemDto` each.
    - `browse.ts`'s local `const dtos = (items: Item[]) => items.map((i) => itemDto(i))` takes no user today: it becomes `itemDtos(user(c), …)` at each call site (the file already has `const user = (c: JfCall) => c.auth!.user as User`). `/Movies/Recommendations`' `CategoryId: itemDto(baseline).Id` only reads the Id and can stay. The single-item route (stage 2's `single()` in `items.ts`) becomes `itemDtos(c.auth!.user, [r.item], { full: true })[0]` (there is no token there to pass), and every route that maps items uses it from here on.
  - `nameItemDto(kind: 'person' | 'genre' | 'studio', name: string, type?: 'MusicGenre'): JfItem`. `type` overrides `Type`.
  - `visibleGenre(user: User, name: string, libraryId?: string): string | null` in `query.ts`: the canonical spelling from `genres(user, libraryId)` compared without regard to case, else null.
  - `GET /Genres` answers `Type: 'MusicGenre'` for each item when `ParentId` is a music library.
  - `GET /MusicGenres/{genreName}` → `nameItemDto('genre', visibleGenre(user, name), 'MusicGenre')`, or 404 when null.
  - Fixture `seedMusic(p: string): MusicIds` (sync, direct `db.insert`s, `sort_title` = lower-case title). It creates:
    - libraries `${p}-music` and `${p}-secret` (type `music`);
    - artists `arA` "Alpha Band" (`["Rock"]`), `arB` "Beta Singer" (`["Pop"]`) and `arC` "Charlie Feature" (`["Pop"]`, no albums: it is only credited on `tE`);
    - album `al1` "First Album" (parent `arA`, year 2001, `["Rock"]`, `duration_ms` 600000);
    - album `al2` "Second Album" (parent `arB`, year 2005, `["Pop"]`) with `t5` "Pop Song" (1/1);
    - album `alX` "Blocked Album" (parent `arA`, `["Blockedtag"]`) with `tX` "Hidden Song";
    - tracks of `al1`, each with the album's genres and grandparent `arA`: `t0` "Bonus" (no disc, no number), `t2` "First" (disc 1 / track 1), `t1` "Second" (1/2), `tE` "Rude" (1/3, `explicit` 1), `t3` "Third" (2/1);
    - for `t1`, `extra` `{"replayGain":{"trackGainDb":-6.5,"trackPeak":0.9,"albumGainDb":null,"albumPeak":null}}` and three `track_artists` rows: "Alpha Band" (`arA`), "Beta Singer" (`arB`) and "Gamma Guest" (`artist_id` null);
    - for `t2`, two `track_artists` rows: "Alpha Band" (`arA`) and "Secret Artist" (`arS`); for `tE`, one row: "Charlie Feature" (`arC`);
    - in `${p}-secret`: "Secret Artist" `arS` (`["Secretgenre"]`) / "Secret Album" `alS` / "Secret Song" `tS`.

    Every track gets `duration_ms` 200000 and a media row `${id}-m` (`path` `/jfm/${id}.flac`, `container` `flac`, `duration_ms` 200000, `size` 1, `mtime` 1), as in `mix-scale.test.ts`. `MusicIds` holds the item ids by these short names, plus `lib` and `secretLib`. Tests create their own users. The usual viewer has `libraryIds: [lib]`, set with `updateUser(id, { blockedTags: ['Blockedtag'] }, admin.id)`.

- [ ] **Step 1: Write the failing tests** (`jellyfin-music-dto.test.ts`; `G(id) = toGuid('item', id)`; viewer as above; `kid` = a second user with `libraryIds: [lib]` and `hideExplicit: true`, token `kidTok`; `minimal(type)` = an `Item` for a row the test inserts with `db.insert('items', …)` and reads back with `getItem(admin, id, false)`, as `jellyfin-images.test.ts` does for `itemDto` (no Jellyfin test builds an `Item` object by hand; `jellyfin-items.test.ts` only inserts rows and calls the routes)):

```ts
test('a track carries its album, album artist, performers and disc/track sort name (Review Focus 4)', async () => {
  const t = (await get(`/Items/${G(m.t1)}`)).json();
  assert.equal(t.Type, 'Audio'); assert.equal(t.MediaType, 'Audio');
  assert.equal(t.Album, 'First Album'); assert.equal(t.AlbumId, G(m.al1));
  assert.equal(t.AlbumArtist, 'Alpha Band');
  assert.deepEqual(t.AlbumArtists, [{ Name: 'Alpha Band', Id: G(m.arA) }]);
  assert.deepEqual(t.ArtistItems, [{ Name: 'Alpha Band', Id: G(m.arA) }, { Name: 'Beta Singer', Id: G(m.arB) }]);
  assert.deepEqual(t.Artists, ['Alpha Band', 'Beta Singer', 'Gamma Guest']);
  assert.equal(t.IndexNumber, 2); assert.equal(t.ParentIndexNumber, 1);
  assert.equal(t.SortName, '0001-0002 - second');
  assert.equal(t.NormalizationGain, -6.5);
  assert.equal(t.HasLyrics, false);
  assert.equal((await get(`/Items/${G(m.t0)}`)).json().SortName, '0000-0000 - bonus');
});
test('an artist the viewer cannot open is a name, never an ArtistItems entry', async () => {
  const t = (await get(`/Items/${G(m.t2)}`)).json();
  assert.deepEqual(t.ArtistItems, [{ Name: 'Alpha Band', Id: G(m.arA) }]);
  assert.deepEqual(t.Artists, ['Alpha Band', 'Secret Artist']);
});
test('album and artist counts are what this viewer can see', async () => {
  const a = (await get(`/Items/${G(m.al1)}`)).json();
  assert.equal(a.Type, 'MusicAlbum'); assert.equal(a.IsFolder, true);
  assert.equal(a.AlbumArtist, 'Alpha Band'); assert.deepEqual(a.Artists, ['Alpha Band']);
  assert.deepEqual(a.AlbumArtists, [{ Name: 'Alpha Band', Id: G(m.arA) }]);
  assert.equal(a.SongCount, 5); assert.equal(a.CumulativeRunTimeTicks, 6_000_000_000);
  assert.equal((await get(`/Items/${G(m.al1)}`, kidTok)).json().SongCount, 4); // the explicit song is hidden from the kid
  assert.equal((await get(`/Items/${G(m.arA)}`)).json().AlbumCount, 1); // the blocked album isn't counted for this viewer
});
test('list pages carry performers (credits loaded once per page)', async () => {
  const r = (await get(`/Items?ParentId=${G(m.al1)}`)).json();
  assert.equal(r.Items.find((i: any) => i.Id === G(m.t1)).ArtistItems.length, 2);
});
test('music genres', async () => {
  const g = (await get(`/Genres?ParentId=${toGuid('library', m.lib)}`)).json();
  assert.ok(g.Items.length && g.Items.every((x: any) => x.Type === 'MusicGenre'));
  assert.ok(g.Items.some((x: any) => x.Name === 'Rock'));
  const one = (await get('/MusicGenres/rock')).json();
  assert.equal(one.Name, 'Rock'); assert.equal(one.Type, 'MusicGenre'); assert.equal(one.Id, toGuid('genre', 'Rock'));
  assert.equal((await get('/MusicGenres/Secretgenre')).statusCode, 404);
  assert.equal((await get('/MusicGenres/Blockedtag')).statusCode, 404);
});
test('every Type, CollectionType and MediaType we send is one Jellyfin 12.4 knows (Swiftfin rejects unknown values)', async () => {
  const KINDS = ['AggregateFolder', 'Audio', 'AudioBook', 'BasePluginFolder', 'Book', 'BoxSet', 'Channel', 'ChannelFolderItem', 'CollectionFolder', 'Episode', 'Folder', 'Genre', 'ManualPlaylistsFolder', 'Movie', 'LiveTvChannel', 'LiveTvProgram', 'MusicAlbum', 'MusicArtist', 'MusicGenre', 'MusicVideo', 'Person', 'Photo', 'PhotoAlbum', 'Playlist', 'PlaylistsFolder', 'Program', 'Recording', 'Season', 'Series', 'Studio', 'Trailer', 'TvChannel', 'TvProgram', 'UserRootFolder', 'UserView', 'Video', 'Year'];
  const COLLECTIONS = ['unknown', 'movies', 'tvshows', 'music', 'musicvideos', 'trailers', 'homevideos', 'boxsets', 'books', 'photos', 'livetv', 'playlists', 'folders'];
  const MEDIA = ['Unknown', 'Video', 'Audio', 'Photo', 'Book'];
  const all = [...(await get('/UserViews')).json().Items,
    ...(await get(`/Items?ParentId=${toGuid('library', m.lib)}&Recursive=true&IncludeItemTypes=MusicArtist,MusicAlbum,Audio`)).json().Items,
    ...(await get(`/Genres?ParentId=${toGuid('library', m.lib)}`)).json().Items];
  for (const x of all) {
    assert.ok(KINDS.includes(x.Type), x.Type);
    if (x.CollectionType) assert.ok(COLLECTIONS.includes(x.CollectionType), x.CollectionType);
    if (x.MediaType) assert.ok(MEDIA.includes(x.MediaType), x.MediaType);
  }
});
test('podcast episodes and audiobook parts are Audio media', () => {
  for (const type of ['podcastepisode', 'bookpart'] as const) assert.equal(itemDto(minimal(type)).MediaType, 'Audio', type);
});
test('NameGuidPair shape', async () => {
  for (const k of ['Name', 'Id']) assert.ok(k in (await get(`/Items/${G(m.t1)}`)).json().AlbumArtists[0], k);
});
```

- [ ] **Step 2: Run** `jellyfin-music-dto.test.ts`. Expected: FAIL (`Album` undefined, `/MusicGenres/rock` 404).
- [ ] **Step 3: Implement** the DTO fields, `itemDtos`, the single-item route change, the `nameItemDto` type, `visibleGenre` and the two routes as listed in Interfaces. `/MusicGenres/{genreName}` goes next to stage 2's `/Genres/{genreName}` in `browse.ts` (near the end of the file, after `/Movies/Recommendations`). Switch that route's inline `genres(user(c)).find(…)` to `visibleGenre(user(c), name)` too, keeping its `notFound('Genre not found')`, so there is one rule.
- [ ] **Step 4: Run** `jellyfin-music-dto.test.ts`, `jellyfin-items.test.ts`, `jellyfin-browse.test.ts` and `jellyfin-itempage.test.ts`. Expected: PASS. Typecheck.
- [ ] **Step 5: Commit.** `git add server/src/services/jellyfin/dto/item.ts server/src/services/jellyfin/query.ts server/src/routes/jellyfin/browse.ts server/src/routes/jellyfin/items.ts server/test/fixtures/jellyfin/music.ts server/test/jellyfin-music-dto.test.ts && git commit -m "Jellyfin apps: album, artist and song fields, and music genres"`

---

### Task 2: `/Items` for music: album, artist and credit filters, music orders

**Files:**
- Modify: `server/src/services/items.ts` (`queryItems`' `extra.orderBy`)
- Modify: `server/src/services/jellyfin/query.ts`
- Test: `server/test/jellyfin-music-query.test.ts`

**Interfaces:**
- Consumes: Task 1 `seedMusic`; stage 2 Task 8's `itemsQuery` (its `ParentId` handling is kept: a collection or playlist parent returns `getChildren(user, id, { limit, offset })` before any filter or sort, and any `view` GUID sets `collectionsView`). Also kept: the rule stage 2 added to every typed, mixed or untyped query that can return collections (a `conds` entry `(i.type <> 'collection' OR EXISTS (… accessClause(user, 'm') …))`, with `libraryId` only for BoxSet-only lists via `boxSetsOnly`). Today `extra` is built as `conds.length ? { where: conds.join(' AND '), params: extraParams } : undefined`; the music conditions below are pushed onto the same `conds` / `extraParams`. Stage 1 `SORT` map and `sortOf` (only the first `SortBy` key is read today).
- Produces:
  - `queryItems(user: User, q: ItemQuery, extra?: { where: string; params: Param[]; orderBy?: string }): Paged<Item>`. `orderBy` is a full ORDER BY body with directions, built from column terms only (no bound parameters). When given, it replaces the computed order and the seeded shuffle. Vibe's own callers don't pass it and behave exactly as before.
  - `musicOrder(keys: string[], orders: string[], types: string[], albumParent = false): string | null` (in `query.ts`, exported for its test). It returns an ORDER BY body, or null when stage 1's single-key path is enough.
    - An **audio list** is one whose `types` are non-empty and all in {`track`, `bookpart`, `podcastepisode`} (what `IncludeItemTypes=Audio` or `MediaTypes=Audio` becomes, because `KIND` maps all three to `Audio`), or one whose `ParentId` is an album (`albumParent`).
    - It is used when any key is `Album`, `AlbumArtist`, `Artist` or `PlayCount`, when more than one key is given, or for an audio list whose key is `SortName`, `Name`, `IndexNumber` or `ParentIndexNumber`.
    - `orders[i]` applies to `keys[i]`, the last order applies to the rest, and the default is `ASC`. It always ends with `, i.sort_title ASC` unless that term is already last. The terms (unknown keys are skipped):

    | Key | Term |
    |---|---|
    | SortName / Name (audio list), IndexNumber, ParentIndexNumber | `COALESCE(i.parent_idx, 0) <dir>, COALESCE(i.idx, 0) <dir>` |
    | SortName / Name (other lists) | `i.sort_title` |
    | Album | `CASE WHEN i.type = 'track' THEN p.sort_title ELSE i.sort_title END` |
    | AlbumArtist, Artist | `CASE i.type WHEN 'track' THEN g.sort_title WHEN 'album' THEN p.sort_title ELSE i.sort_title END` |
    | PlayCount | `COALESCE(ud.play_count, 0)` |
    | DatePlayed | `COALESCE(ud.last_played_at, '')` |
    | DateCreated | `i.added_at` |
    | PremiereDate | `COALESCE(i.release_date, '')` |
    | ProductionYear | `COALESCE(i.year, 0)` |
    | CommunityRating | `COALESCE(i.community_rating, 0)` |
    | Random | `RANDOM()` |

  - `itemsQuery` additions. Each id list is read with `q.list` (comma-joined and repeated keys merge), and only GUIDs of kind `item` that resolve are kept. Each list is bound as one JSON parameter, `IN (SELECT value FROM json_each(?))`, so a long list never reaches SQLite's variable limit; `(…)` below means that:
    - `AlbumIds` → `i.parent_id IN (…)`.
    - `AlbumArtistIds` → albums `i.parent_id IN`, tracks `i.grandparent_id IN`, as `(i.type = 'album' AND i.parent_id IN (…)) OR (i.type <> 'album' AND i.grandparent_id IN (…))`.
    - `ArtistIds` → `AlbumArtistIds`' condition OR credited: tracks `EXISTS (SELECT 1 FROM track_artists ta WHERE ta.track_id = i.id AND ta.artist_id IN (…))`; albums `EXISTS (SELECT 1 FROM items xt JOIN track_artists ta ON ta.track_id = xt.id WHERE xt.parent_id = i.id AND ta.artist_id IN (…) AND <accessClause(user, 'xt')>)`, so a credit on a song the viewer can't see never links its album.
    - `ContributingArtistIds` → the credited condition AND NOT the album-artist condition.
    - A filter whose list is given but resolves to nothing gives an empty page (never "no filter").
    - `MediaTypes`: `Audio` → `track,bookpart,podcastepisode`; `Video` → `movie,episode,video`. It is combined with `IncludeItemTypes` (intersection when both are given).
    - `Filters`: `IsFolder` → folder types, `IsNotFolder` → non-folder types (when no types were asked); `IsFavoriteOrLikes` and `Likes` → `favorite: true`.
    - `GenreIds` / `Genres` with several values → `EXISTS (SELECT 1 FROM json_each(i.genres) j WHERE j.value IN (…))` in `extra` (stage 1 kept only the first).
    - `ParentId` = an artist with `Recursive=true` → `ancestorId` (as shows).
    - Sort → `musicOrder(q.list('sortBy'), q.list('sortOrder').map(…), types ?? [], <ParentId resolved to an album>)`. When it is non-null it goes in `extra.orderBy`, with `extra.where` `'1'` when there is no other condition.

- [ ] **Step 1: Write the failing tests** (`jellyfin-music-query.test.ts`; `seedMusic('mq')`; viewer with `libraryIds: [lib]`, blocked tag `Blockedtag`; `kid` = a second user with `hideExplicit: true`; `names(b)` as in `jellyfin-browse.test.ts`):

```ts
test('play album (Android TV): AlbumIds without ParentId, disc → track order, missing numbers first (Review Focus 4)', async () => {
  const u = `/Items?albumIds=${G(m.al1)}&mediaTypes=Audio&filters=IsNotFolder&recursive=true&sortBy=Album,ParentIndexNumber,IndexNumber,SortName`;
  assert.deepEqual(names((await get(u)).json()), ['Bonus', 'First', 'Second', 'Rude', 'Third']);
  assert.deepEqual(names((await get(`/Items?ParentId=${G(m.al1)}&IncludeItemTypes=Audio&Recursive=true&SortBy=SortName`)).json()), ['Bonus', 'First', 'Second', 'Rude', 'Third']);
  assert.deepEqual(names((await get(u, kidTok)).json()), ['Bonus', 'First', 'Second', 'Third']); // explicit hidden
});
test('artist pages: albums by ArtistIds and AlbumArtistIds, songs by recursive ParentId and by credits', async () => {
  const albums = `/Items?IncludeItemTypes=MusicAlbum&Recursive=true&SortBy=PremiereDate,ProductionYear,SortName&SortOrder=Descending,Descending,Ascending`;
  assert.deepEqual(names((await get(`${albums}&ArtistIds=${G(m.arA)}`)).json()), ['First Album']);
  assert.deepEqual(names((await get(`${albums}&AlbumArtistIds=${G(m.arB)}`)).json()), ['Second Album']);
  assert.deepEqual(names((await get(`${albums}&ArtistIds=${G(m.arB)}`)).json()), ['Second Album', 'First Album']); // own album, then one with a credited song
  assert.equal((await get(`/Items?ParentId=${G(m.arA)}&Recursive=true&IncludeItemTypes=Audio`)).json().TotalRecordCount, 5);
  assert.deepEqual(names((await get(`/Items?ContributingArtistIds=${G(m.arB)}&IncludeItemTypes=Audio&Recursive=true`)).json()), ['Second']);
  assert.deepEqual(names((await get(`/Items?ContributingArtistIds=${G(m.arA)}&IncludeItemTypes=Audio&Recursive=true`)).json()), []);
  assert.deepEqual(names((await get(`${albums}&ArtistIds=${G(m.arC)}`)).json()), ['First Album']); // credited on Rude only
  assert.deepEqual(names((await get(`${albums}&ArtistIds=${G(m.arC)}`, kidTok)).json()), []); // Rude is hidden from the kid
  assert.deepEqual(names((await get(`/Items?ParentId=${G(m.al1)}&SortBy=SortName`)).json()), ['Bonus', 'First', 'Second', 'Rude', 'Third']); // album parent, no types
});
test('songs tab: AlbumArtist, Album, SortName', async () => {
  const r = (await get(`/Items?ParentId=${toGuid('library', m.lib)}&IncludeItemTypes=Audio&Recursive=true&SortBy=AlbumArtist,Album,SortName`)).json();
  assert.deepEqual(names(r), ['Bonus', 'First', 'Second', 'Rude', 'Third', 'Pop Song']);
});
test('suggestions: most played and recently played', async () => {
  db.run('INSERT OR REPLACE INTO user_data (user_id, item_id, play_count, played, last_played_at) VALUES (?, ?, 5, 1, ?), (?, ?, 2, 1, ?)', viewer.id, m.t3, '2026-01-01T00:00:00Z', viewer.id, m.t5, '2026-02-01T00:00:00Z');
  assert.deepEqual(names((await get('/Items?IncludeItemTypes=Audio&Recursive=true&Filters=IsPlayed&SortBy=PlayCount&SortOrder=Descending')).json()), ['Third', 'Pop Song']);
  assert.deepEqual(names((await get('/Items?IncludeItemTypes=Audio&Recursive=true&Filters=IsPlayed&SortBy=DatePlayed&SortOrder=Descending')).json()), ['Pop Song', 'Third']);
});
test('favourites and several genres', async () => {
  await post(`/UserFavoriteItems/${G(m.t2)}`, {});
  assert.deepEqual(names((await get('/Items?IncludeItemTypes=Audio&Recursive=true&Filters=IsFavoriteOrLikes')).json()), ['First']);
  const r = (await get(`/Items?IncludeItemTypes=MusicAlbum&Recursive=true&GenreIds=${toGuid('genre', 'Rock')},${toGuid('genre', 'Pop')}&SortBy=SortName`)).json();
  assert.deepEqual(names(r), ['First Album', 'Second Album']);
});
test('odd id lists are ignored, never a 500 (Review Focus 5)', async () => {
  for (const ids of [toGuid('library', m.lib), 'zzz', 'f'.repeat(32), `${G(m.al1)}&AlbumIds=${G(m.al1)}`])
    assert.equal((await get(`/Items?AlbumIds=${ids}&IncludeItemTypes=Audio&Recursive=true`)).statusCode, 200, ids);
  assert.equal((await get(`/Items?AlbumIds=${toGuid('library', m.lib)}&IncludeItemTypes=Audio&Recursive=true`)).json().TotalRecordCount, 0);
  assert.equal((await get(`/Items?AlbumIds=${G(m.al1)},${G(m.al1)}&IncludeItemTypes=Audio&Recursive=true`)).json().TotalRecordCount, 5);
});
test('Vibe rules: other library, blocked tag, music switched off', async () => {
  assert.equal((await get(`/Items?AlbumIds=${G(m.alS)}&IncludeItemTypes=Audio&Recursive=true`)).json().TotalRecordCount, 0);
  assert.equal((await get(`/Items?AlbumIds=${G(m.alX)}&IncludeItemTypes=Audio&Recursive=true`)).json().TotalRecordCount, 0);
  assert.ok(!names((await get(`/Items?ArtistIds=${G(m.arA)}&IncludeItemTypes=Audio&Recursive=true`)).json()).includes('Hidden Song'));
  const feats = getBranding().features;
  updateBranding({ features: { ...feats, music: false } });
  try { assert.equal((await get('/Items?IncludeItemTypes=Audio,MusicAlbum&Recursive=true')).json().TotalRecordCount, 0); }
  finally { updateBranding({ features: feats }); }
});
test('musicOrder', () => {
  assert.equal(musicOrder(['SortName'], [], ['movie']), null);
  const AUDIO = ['track', 'bookpart', 'podcastepisode']; // what IncludeItemTypes=Audio becomes
  assert.equal(musicOrder(['SortName'], [], AUDIO), 'COALESCE(i.parent_idx, 0) ASC, COALESCE(i.idx, 0) ASC, i.sort_title ASC');
  assert.equal(musicOrder(['SortName'], [], [], true), 'COALESCE(i.parent_idx, 0) ASC, COALESCE(i.idx, 0) ASC, i.sort_title ASC');
  assert.equal(musicOrder(['SortName'], [], ['track', 'movie']), null);
  assert.equal(musicOrder(['PlayCount'], ['Descending'], AUDIO), 'COALESCE(ud.play_count, 0) DESC, i.sort_title ASC');
  assert.equal(musicOrder(['Album', 'SortName'], [], AUDIO), "CASE WHEN i.type = 'track' THEN p.sort_title ELSE i.sort_title END ASC, COALESCE(i.parent_idx, 0) ASC, COALESCE(i.idx, 0) ASC, i.sort_title ASC");
});
```

- [ ] **Step 2: Run** `jellyfin-music-query.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `extra.orderBy` in `queryItems` (with `orderBy` set, use it in place of `orderBy(sort, dir)` and pass no sort parameters), then `musicOrder` and the `itemsQuery` additions in Interfaces. Extra conditions go in the same `extra.where`, combined with `AND`.
- [ ] **Step 4: Run** `jellyfin-music-query.test.ts`, `jellyfin-browse.test.ts`, `jellyfin-collections.test.ts`, and Vibe's own `queryItems` tests `library-queries.test.ts`, `items-followups.test.ts`, `parental-controls.test.ts` and `music-videos.test.ts`. Expected: PASS. Typecheck.
- [ ] **Step 5: Commit.** `git add server/src/services/items.ts server/src/services/jellyfin/query.ts server/test/jellyfin-music-query.test.ts && git commit -m "Jellyfin apps: album, artist and credit filters and music sort orders"`

---

### Task 3: Artists, similar songs and instant mix

**Files:**
- Create: `server/src/routes/jellyfin/music.ts` (imported for side effects in `index.ts`)
- Modify: `server/src/routes/jellyfin/index.ts`
- Modify: `server/src/routes/jellyfin/images.ts` (export the handler)
- Modify: `server/src/routes/jellyfin/browse.ts` (`/Items/{itemId}/Similar` for songs, and its aliases)
- Test: `server/test/jellyfin-artists.test.ts`

**Interfaces:**
- Consumes: Task 1 `itemDtos`, `itemDto`, `visibleGenre`, `seedMusic`; `queryItems`, `selectItems`, `assertCanSee` (`services/items.ts`); `buildMix(user, req)`, `similarSongs(user, seedItemId, count)` (`services/dj/mix.ts`); stage 1 `route`, `makeQuery`.
- Produces:
  - `images.ts`: `export async function serveItemImage(c: JfCall): Promise<unknown>`, the stage-1 `image` handler renamed and exported. It reads `c.params.itemId`.
  - `GET /Artists` and `GET /Artists/AlbumArtists` → `{ Items, TotalRecordCount, StartIndex }` from `queryItems(user, { libraryId, type: 'artist', search: SearchTerm, letter: NameStartsWith, favorite, sort, order, limit, offset }, extra)`:
    - `libraryId` comes from a library `ParentId`; any other `ParentId` gives an empty page.
    - `favorite` is `IsFavorite=true` or `Filters=IsFavorite`.
    - `sort`/`order` use stage 1's `SORT` map, default `title`.
    - `NameStartsWithOrGreater` / `NameLessThan` → `extra` `i.sort_title >= ?` / `i.sort_title < ?`, with lower-cased values.
    - `limit` defaults to 100, max 500.
    - Vibe has one set of artist items, so both routes list the same set (decisions.md).
  - `GET /Artists/{name}` → `itemDto(<first of selectItems(user, "i.type = 'artist' AND i.title = ? COLLATE NOCASE", [name], 'LIMIT 1')>, { full: true })`, or 404.
  - `GET /Artists/{name}/Images/{imageType}` and `…/{imageIndex}` (public, media): resolve the name as above (it needs `c.auth`, so 404 without auth), set `c.params.itemId` to the artist's GUID, then `serveItemImage(c)`.
  - `instantMix(user: User, seed: { itemId?: string; genre?: string }, limit: number | undefined): Item[]` (module-local) → `buildMix(user, { seedItemId | genres: [genre], count: Math.min(limit ?? 200, 200), mode: 'radio' }).tracks.map((t) => t.item)`. An `HttpError` with status 400 gives `[]`.
  - Routes → `{ Items: itemDtos(user, mix), TotalRecordCount, StartIndex: 0 }`:
    - `GET /Items/{itemId}/InstantMix`, `/Songs/{itemId}/InstantMix`, `/Albums/{itemId}/InstantMix`, `/Artists/{itemId}/InstantMix`, `/Playlists/{itemId}/InstantMix`: item GUID → `assertCanSee` (404) → `instantMix(user, { itemId })`.
    - `GET /MusicGenres/{name}/InstantMix` and `GET /MusicGenres/InstantMix?id=<genre guid>`: `visibleGenre(user, name)`. When it is null the answer is an empty page, otherwise `instantMix(user, { genre })`.
  - `/Items/{itemId}/Similar` (stage 1): a `track` → `similarSongs(user, id, limit)` (400 → `[]`); other types are unchanged (`similarItems`). `GET /Albums/{itemId}/Similar` and `GET /Artists/{itemId}/Similar` → the same handler.

- [ ] **Step 1: Write the failing tests** (`jellyfin-artists.test.ts`; `seedMusic('ma')`; the viewer as in Task 2; `kid` with `hideExplicit`):

```ts
test('album artists and artists of a music library', async () => {
  const L = toGuid('library', m.lib);
  for (const p of ['/Artists/AlbumArtists', '/Artists']) {
    const r = (await get(`${p}?ParentId=${L}&SortBy=SortName`)).json();
    assert.deepEqual(names(r), ['Alpha Band', 'Beta Singer', 'Charlie Feature']);
    assert.ok(r.Items.every((i: any) => i.Type === 'MusicArtist'));
  }
  assert.deepEqual(names((await get(`/Artists?ParentId=${L}&SearchTerm=alp`)).json()), ['Alpha Band']);
  assert.deepEqual(names((await get(`/Artists?ParentId=${L}&NameStartsWith=B`)).json()), ['Beta Singer']);
  const p2 = (await get(`/Artists/AlbumArtists?ParentId=${L}&SortBy=SortName&StartIndex=1&Limit=1`)).json();
  assert.deepEqual([names(p2), p2.TotalRecordCount, p2.StartIndex], [['Beta Singer'], 3, 1]);
  assert.ok(!names((await get('/Artists')).json()).includes('Secret Artist'));
});
test('artist by name, any case; hidden or unknown is 404', async () => {
  const a = (await get('/Artists/alpha%20band')).json();
  assert.equal(a.Id, G(m.arA)); assert.equal(a.Type, 'MusicArtist');
  for (const n of ['Secret%20Artist', 'Nobody']) assert.equal((await get(`/Artists/${n}`)).statusCode, 404);
  assert.equal((await get('/Artists/Secret%20Artist/Images/Primary/0')).statusCode, 404);
});
test('instant mix from a song, album, artist and genre; the song seed comes first', async () => {
  const s = (await get(`/Items/${G(m.t1)}/InstantMix?Limit=10`)).json();
  assert.equal(s.Items[0].Id, G(m.t1));
  assert.ok(s.Items.length <= 10 && s.Items.every((i: any) => i.Type === 'Audio'));
  for (const u of [`/Albums/${G(m.al1)}/InstantMix`, `/Artists/${G(m.arA)}/InstantMix`, '/MusicGenres/Rock/InstantMix', `/MusicGenres/InstantMix?id=${toGuid('genre', 'Rock')}`])
    assert.ok((await get(u)).json().TotalRecordCount > 0, u);
  for (const k of ['Items', 'TotalRecordCount', 'StartIndex']) assert.ok(k in s, k); // BaseItemDtoQueryResult
});
test("instant mix keeps to Vibe's rules", async () => {
  const banned = new Set([G(m.tX), G(m.tS)]);
  for (const u of [`/Items/${G(m.t1)}/InstantMix?Limit=200`, `/Artists/${G(m.arA)}/InstantMix`, '/MusicGenres/Rock/InstantMix'])
    assert.ok((await get(u)).json().Items.every((i: any) => !banned.has(i.Id)), u);
  assert.ok((await get(`/Albums/${G(m.al1)}/InstantMix`, kidTok)).json().Items.every((i: any) => i.Id !== G(m.tE));
  assert.equal((await get(`/Items/${G(m.tS)}/InstantMix`)).statusCode, 404);
  assert.deepEqual((await get('/MusicGenres/Secretgenre/InstantMix')).json().Items, []);
  assert.ok((await get(`/Items/${G(m.t1)}/InstantMix?Limit=500`)).json().Items.length <= 200);
});
test('similar songs for a song; albums and artists answer too', async () => {
  const r = (await get(`/Items/${G(m.t1)}/Similar?Limit=5`)).json();
  assert.ok(r.Items.every((i: any) => i.Id !== G(m.t1) && i.Id !== G(m.tX) && i.Id !== G(m.tS)));
  for (const u of [`/Albums/${G(m.al1)}/Similar`, `/Artists/${G(m.arA)}/Similar`]) assert.equal((await get(u)).statusCode, 200, u);
  assert.equal((await get(`/Albums/${G(m.alS)}/Similar`)).statusCode, 404);
});
```

- [ ] **Step 2: Run** `jellyfin-artists.test.ts`. Expected: FAIL (routes 404).
- [ ] **Step 3: Implement** `music.ts`, the `serveItemImage` export and the Similar change as in Interfaces. Register `./music.js` in `index.ts`.
- [ ] **Step 4: Run** `jellyfin-artists.test.ts`, `jellyfin-images.test.ts` and `jellyfin-browse.test.ts`. Expected: PASS. Typecheck.
- [ ] **Step 5: Commit.** `git add server/src/routes/jellyfin/music.ts server/src/routes/jellyfin/index.ts server/src/routes/jellyfin/images.ts server/src/routes/jellyfin/browse.ts server/test/jellyfin-artists.test.ts && git commit -m "Jellyfin apps: artists, similar songs and instant mix (Vibe's radio)"`

---

### Task 4: Lyrics and `HasLyrics`

**Files:**
- Modify: `server/src/services/lyrics.ts` (one export)
- Create: `server/src/services/jellyfin/lyrics.ts`
- Modify: `server/src/db.ts` (migration)
- Modify: `server/src/routes/jellyfin/music.ts`
- Modify: `server/src/services/jellyfin/dto/item.ts` (`itemDtos` reads lyrics status; the single-item route already goes through it since Task 1)
- Create: `server/test/fixtures/jellyfin/musicFiles.ts` (real audio files; Tasks 7 and 8 reuse it)
- Test: `server/test/jellyfin-lyrics.test.ts`

**Interfaces:**
- Consumes: `getLyrics(itemId, userId?)`, `saveEdit`, `setUserOffset` (`services/lyrics.ts`); Task 1 `itemDtos`, `itemDto({ hasLyrics })`; stage 2 `manageInVibe(path)` (`router.ts`).
- Produces:
  - `services/lyrics.ts`: `hasLocalLyrics(itemId: string): Promise<boolean>`: true when there is an admin edit, a sidecar (`sidecarCandidates`) or embedded lyrics (`readEmbedded`) with at least one line. It never calls LRCLIB.
  - Migration: `CREATE TABLE jellyfin_lyrics (item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE, has INTEGER NOT NULL, source TEXT NOT NULL DEFAULT 'local', checked_at TEXT NOT NULL);` (`source` is `local` or `lrclib`).
  - `services/jellyfin/lyrics.ts`:
    - `lyricsKnown(ids: string[]): Map<string, boolean>`: one query over `lyrics_edits` and one over `jellyfin_lyrics` (each with a `json_each(?)` parameter). An id is true when it has an edit or a row with `has = 1`. Ids with no row, or a row older than 7 days, are passed to `queueLyricsCheck` and are false for now; a row with `has = 1` and `source = 'lrclib'` never expires (the local check can't see LRCLIB, and `/Lyrics` refreshes it whenever an app opens it). It never waits.
    - `queueLyricsCheck(itemId: string): void`: background, one check at a time, at most 500 waiting (more are dropped, and an id already waiting isn't added twice). It runs `hasLocalLyrics` and upserts the row with `source = 'local'`. Errors count as `has = 0`.
    - `noteLyrics(itemId: string, has: boolean, source: 'local' | 'lrclib'): void`: upsert with `checked_at` = now.
    - `lyricDto(l: Lyrics | null, it: Item)` → `{ Metadata: { Artist, Album, Title, Length, IsSynced, Offset: 0 }, Lyrics: LyricLine[] }`:
      - `Artist` = `music.displayArtist ?? grandparentTitle`, `Album` = `parentTitle`, `Title` = `title`, `Length` = `msToTicks(durationMs)`, `IsSynced` = `!!l?.synced`.
      - Each line is `{ Text, Start, Cues }`. `Start` is `null` for an unsynced line, else `msToTicks(Math.max(0, startMs - (l.userOffsetMs ?? 0)))`.
      - `Cues` has one `{ Position, EndPosition, Start, End }` per `words` entry. `Position` is the word's character index in `Text`, found with `indexOf` from the end of the previous word (when the word isn't found, it continues from there). `EndPosition` = `Position + word.length`. `Start` is the word's ticks (with the same offset). `End` is the next word's `Start`, else the line's `endMs` in ticks, else null.
    - `_lyricsIdle(): Promise<void>` (tests only): resolves when nothing is queued or running.
  - `itemDtos`: for the tracks of the page, `lyricsKnown(trackIds)` → `itemDto(it, { …, hasLyrics })`. The single-item route gets it the same way, because it calls `itemDtos` (Task 1).
  - Routes (in `music.ts`):
    - `GET /Audio/{itemId}/Lyrics`: a visible `track` (404 otherwise, including other item types) → `getLyrics(id, user.id)` → `noteLyrics(id, (l?.lines.length ?? 0) > 0, l?.source === 'lrclib' ? 'lrclib' : 'local')` → `lyricDto`. Always 200 for a visible song.
    - `POST /Audio/{itemId}/Lyrics`, `DELETE /Audio/{itemId}/Lyrics`, `GET /Audio/{itemId}/RemoteSearch/Lyrics`, `POST /Audio/{itemId}/RemoteSearch/Lyrics/{lyricId}` and `GET /Providers/Lyrics/{lyricId}` → `manageInVibe('/music')` (403).
  - Fixture `makeMusicFiles(p: string): Promise<{ lib: string; secretLib: string; dir: string; track(title: string): string; hidden: string }>`. It writes 3-second `sine` files with ffmpeg and tags (`-metadata artist="Alpha Band" -metadata album="First Album" -metadata title=… -metadata track=N`) under `<dir>/Alpha Band/First Album/`:
    - `01 - First.flac` with the sidecar `01 - First.lrc` containing `[00:01.50]Hello\n[00:03.00]World`;
    - `02 - Second.mp3` with `-c:a libmp3lame`. When `ffmpeg -encoders` doesn't list `libmp3lame` (ffmpeg has no native MP3 encoder), it writes `02 - Second.flac` instead; no test depends on the file being MP3;
    - `03 - Third.flac` with `-metadata LYRICS="Plain words"`;
    - `04 - Fourth.flac`, with no lyrics;
    - `05 - Fifth.flac`, with no lyrics (Task 4's setup gives it the blocked genre).

    The secret library holds `Secret Song.flac`. It inserts both libraries (`type` `music`, `fetch_metadata` 0) as `jellyfin-progress.test.ts` does, runs `scanLibrary` on each, and `track(title)` looks the id up with `SELECT id FROM items WHERE library_id = ? AND type = 'track' AND title = ?`.

- [ ] **Step 1: Write the failing tests** (`jellyfin-lyrics.test.ts`; `makeMusicFiles('jl')`; the viewer can see `lib` only and has the blocked tag `Blockedtag`; `albumOf(id)` = the track's `parent_id` from the database; `blockedTrack` = `f.track('Fifth')`, whose `genres` the setup sets to `["Blockedtag"]` with an `UPDATE`; `item` = an `Item` for `lyricDto`, read with `getItem(admin, f.track('First'), false)` as `jellyfin-images.test.ts` reads items for `itemDto`):

```ts
test('a sidecar .lrc: synced lines in ticks, HasLyrics true', async () => {
  const id = f.track('First');
  const l = (await get(`/Audio/${G(id)}/Lyrics`)).json();
  assert.equal(l.Metadata.IsSynced, true);
  assert.deepEqual(l.Lyrics, [{ Text: 'Hello', Start: 15_000_000, Cues: [] }, { Text: 'World', Start: 30_000_000, Cues: [] }]);
  await _lyricsIdle();
  const album = (await get(`/Items?ParentId=${G(albumOf(id))}`)).json();
  assert.equal(album.Items.find((i: any) => i.Id === G(id)).HasLyrics, true);
  for (const k of ['Metadata', 'Lyrics']) assert.ok(k in l, k); // LyricDto
  for (const k of ['Artist', 'Album', 'Title', 'Length', 'IsSynced', 'Offset']) assert.ok(k in l.Metadata, k); // LyricMetadata
  for (const k of ['Text', 'Start', 'Cues']) assert.ok(k in l.Lyrics[0], k); // LyricLine
});
test('no lyrics: 200 with an empty list and HasLyrics false (Review Focus 2)', async () => {
  const id = f.track('Fourth');
  const r = await get(`/Audio/${G(id)}/Lyrics`);
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.json().Lyrics, []);
  assert.equal((await get(`/Items/${G(id)}`)).json().HasLyrics, false);
});
test('embedded lyrics: false at first, true after the background check; LRCLIB is never asked', async () => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => { throw new Error('no network in this test'); });
  try {
    const id = f.track('Third');
    db.run('DELETE FROM jellyfin_lyrics WHERE item_id = ?', id); // test 1's album listing already queued a check for it
    assert.equal((await get(`/Items/${G(id)}`)).json().HasLyrics, false);
    await _lyricsIdle();
    assert.equal((await get(`/Items/${G(id)}`)).json().HasLyrics, true);
    assert.equal(fetchMock.mock.callCount(), 0);
  } finally { fetchMock.mock.restore(); }
});
test('lyrics found on LRCLIB keep HasLyrics after a week (the local check cannot see them)', async () => {
  const id = f.track('Fifth');
  noteLyrics(id, true, 'lrclib');
  db.run("UPDATE jellyfin_lyrics SET checked_at = '2000-01-01T00:00:00Z' WHERE item_id = ?", id);
  assert.equal(lyricsKnown([id]).get(id), true);
  await _lyricsIdle();
  assert.equal(lyricsKnown([id]).get(id), true);
});
test("an admin's edit counts at once; a user offset moves lines earlier", async () => {
  const id = f.track('Fourth');
  saveEdit(id, { lrc: '[00:02.00]Edited' }, admin.id);
  assert.equal((await get(`/Items/${G(id)}`)).json().HasLyrics, true);
  setUserOffset(viewer.id, id, 500);
  assert.equal((await get(`/Audio/${G(id)}/Lyrics`)).json().Lyrics[0].Start, 15_000_000);
});
test('word timing becomes cues', () => {
  const dto = lyricDto({ itemId: 'x', synced: true, source: 'lrc', lines: [{ startMs: 1000, endMs: 3000, text: 'la la', words: [{ startMs: 1000, text: 'la' }, { startMs: 2000, text: 'la' }] }] } as any, item);
  assert.deepEqual(dto.Lyrics[0].Cues, [{ Position: 0, EndPosition: 2, Start: 10_000_000, End: 20_000_000 }, { Position: 3, EndPosition: 5, Start: 20_000_000, End: 30_000_000 }]);
});
test("Vibe rules and editing: a hidden song is 404; changes say Manage this in Vibe", async () => {
  assert.equal((await get(`/Audio/${G(f.hidden)}/Lyrics`)).statusCode, 404);
  assert.equal((await get(`/Audio/${G(blockedTrack)}/Lyrics`)).statusCode, 404); // a track given the viewer's blocked genre in setup
  const r = await post(`/Audio/${G(f.track('First'))}/Lyrics?fileName=x.lrc`, {});
  assert.equal(r.statusCode, 403); assert.equal(r.json().Message, 'Manage this in Vibe: /music');
});
```

- [ ] **Step 2: Run** `jellyfin-lyrics.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the export, the migration, `services/jellyfin/lyrics.ts`, the `itemDtos`/single-item wiring and the routes as in Interfaces.
- [ ] **Step 4: Run** `jellyfin-lyrics.test.ts`, Vibe's own `lyrics-sidecar.test.ts` and `karaoke.test.ts`, `jellyfin-music-dto.test.ts` and `jellyfin-items.test.ts`. Expected: PASS. Typecheck.
- [ ] **Step 5: Commit.** `git add server/src/services/lyrics.ts server/src/services/jellyfin/lyrics.ts server/src/db.ts server/src/routes/jellyfin/music.ts server/src/services/jellyfin/dto/item.ts server/test/fixtures/jellyfin/musicFiles.ts server/test/jellyfin-lyrics.test.ts && git commit -m "Jellyfin apps: lyrics, and HasLyrics only when Vibe knows"`

---

### Task 5: Playlists, reading: the Playlists view, lists, members, permissions, Liked Songs

**Files:**
- Create: `server/src/routes/jellyfin/playlists.ts` (imported for side effects in `index.ts`)
- Modify: `server/src/routes/jellyfin/index.ts`
- Modify: `server/src/services/jellyfin/dto/item.ts` (`viewDto('playlists')`, the `Resolved` view type and `resolveItemGuid`'s view branch, playlist fields)
- Modify: `server/src/services/jellyfin/query.ts` (playlist listings, the per-view branch in `itemsQuery`, the playlist guard)
- Modify: `server/src/routes/jellyfin/items.ts` (`views()`, behind `/UserViews` and `/Users/{userId}/Views`)
- Test: `server/test/jellyfin-playlists.test.ts`

**Interfaces:**
- Consumes: stage 2 Task 8:
  - `JfKind` `'view'` (`ids.ts`; `pruneJellyfinIds` only prunes the kinds in its `TABLE_OF`, so `view` GUIDs are never pruned), `viewDto(_view: 'collections')` (it ignores its argument today), `resolveItemGuid`'s `{ kind: 'view'; view: 'collections' }` (it returns null for any other view name: `m.vibeId === 'collections' ? … : null`);
  - `itemsQuery`'s `ParentId` = playlist → `getChildren` (an early return, shared with collections), and its `if (r?.kind === 'view') collectionsView = true;`, which today treats **every** view GUID as the Collections view;
  - `visibleCollections(user, libraryId?)` / `hasVisibleCollection(user)` in `query.ts`, the pattern the playlist helpers follow;
  - `/UserViews` and `/Users/{userId}/Views` (`views()` in `routes/jellyfin/items.ts`) appending `viewDto('collections')` when `hasVisibleCollection(user)`.

  Also: `listContainers(user, 'playlist', scope)`, `getContainer(id, 'playlist', user)`, `getChildren`, `selectItems` (`services/items.ts`); `likedPlaylistId(userId)` (`services/music/liked.ts`); Task 1 `itemDtos`, `seedMusic`.
- Produces:
  - `viewDto(view: 'collections' | 'playlists'): JfItem` (the parameter is now read). For playlists: `{ Id: toGuid('view', 'playlists'), ServerId, Name: 'Playlists', Type: 'CollectionFolder', CollectionType: 'playlists', IsFolder: true, ImageTags: {}, BackdropImageTags: [] }`. The `Resolved` union's view member becomes `{ kind: 'view'; view: 'collections' | 'playlists' }`, `resolveItemGuid` accepts `vibeId` `playlists`, and `GET /Items/{viewGuid}` answers it through stage 2's `single()` (`viewDto(r.view)`, unchanged).
  - `itemDto` for `playlist`:
    - `MediaType`: `playlistKind` `music` → `'Audio'`, `video` → `'Video'`, otherwise `'Unknown'`.
    - `CanDelete: !!it.mine && !it.generated`.
  - `query.ts`:
    - The rule stage 2 uses for collections applies to playlists too: `accessClause` lets everyone see everyone's Liked Songs and every shared plain playlist, so someone else's playlist is listed only when it has at least one member this viewer can see. The caller's own playlists are listed even when empty.
    - `withVisibleMember(user: User, ids: string[]): Set<string>` (module-local): one query, `SELECT DISTINCT ci.collection_id FROM collection_items ci JOIN items m ON m.id = ci.item_id WHERE ci.collection_id IN (SELECT value FROM json_each(?)) AND <accessClause(user, 'm')>`.
    - `visiblePlaylists(user: User, kind?: PlaylistKind): Item[]`: `listContainers` scopes `mine`, then `made`, then `shared`, de-duplicated by id. Playlists whose `ownerId` isn't the caller's are kept only when `withVisibleMember` has them. With `kind`, it keeps that kind and playlists that have none yet.
    - `hasVisiblePlaylist(user: User): boolean`: `selectItems(user, "i.type = 'playlist' AND (i.owner_id = ? OR EXISTS (SELECT 1 FROM collection_items ci JOIN items m ON m.id = ci.item_id WHERE ci.collection_id = i.id AND <accessClause(user, 'm')>))", [user.id, …access params], 'LIMIT 1').length > 0`.
    - `itemsQuery`: stage 2's `if (r?.kind === 'view') collectionsView = true;` becomes a check of `r.view`: `collections` keeps stage 2's path, `playlists` takes this one. `ParentId` = the Playlists view → `visiblePlaylists(user)`. `IncludeItemTypes` naming only `Playlist`, with no `ParentId`, also → `visiblePlaylists(user)`. With a library `ParentId` it is `visiblePlaylists(user, kind)`, where the library type picks the kind: `music` → `music`; `movies`, `shows`, `videos`, `musicvideos` and their `iptv-` forms → `video`; `audiobooks` → `audiobooks`; `podcasts` → `podcasts`. In each case:
      - `SearchTerm` filters by name (case-insensitive substring);
      - `SortBy` `SortName`/`Name` → by `sortTitle`, `DateCreated` → by `addedAt`, otherwise the list's own order;
      - `SortOrder=Descending` reverses;
      - paging happens in memory.
    - Every other `itemsQuery` path that can return playlists (a mixed `IncludeItemTypes` that names `Playlist` with other types, or an untyped `SearchTerm` query, where `queryItems` doesn't apply its top-level type default) gets a guard next to stage 2's collections guard in `conds`: `(i.type <> 'playlist' OR i.owner_id = ? OR EXISTS (SELECT 1 FROM collection_items ci JOIN items m ON m.id = ci.item_id WHERE ci.collection_id = i.id AND <accessClause(user, 'm')>))`, so someone else's playlist with no visible member is never listed by name there either.
  - `/UserViews` (both paths) appends `viewDto('playlists')` after the Collections view when `hasVisiblePlaylist(user)`.
  - `playlists.ts`:
    - `playlistOf(c: JfCall, guid: string): Row`: `vibeIdOf(guid, 'item')` → `getContainer(id, 'playlist', user)`. It is 404 for anything else and for someone else's private playlist.
    - `GET /Playlists/{playlistId}` → `{ OpenAccess: !!row.shared, Shares: [], ItemIds }`, where `ItemIds` are the GUIDs of `getChildren(user, id, { limit: 2000 })`.
    - `GET /Playlists/{playlistId}/Items` (`StartIndex`, `Limit` default 200, max 2000) → `{ Items, TotalRecordCount, StartIndex }`. Each item is `itemDtos(user, …)` plus `PlaylistItemId` = its `Id`.
    - `GET /Playlists/{playlistId}/Users` → `[]`.
    - `GET /Playlists/{playlistId}/Users/{userId}`: for the caller's own GUID → `{ UserId, CanEdit: row.owner_id === me && !row.generated && !row.smart }`; any other user → 404.

- [ ] **Step 1: Write the failing tests** (`jellyfin-playlists.test.ts`; `seedMusic('pl')`; users `owner` and `other` with `libraryIds: [lib]`, owner's blocked tag `Blockedtag`; `me = toGuid('user', owner.id)`). Setup:
  - `road = createContainer('playlist', 'Road Trip', owner.id, [t2, t1, tX])` (no viewer, so the blocked song is a member);
  - `secretMix = createContainer('playlist', 'Secret Mix', other.id, [t3])`;
  - `party = createContainer('playlist', 'Party', other.id, [t3, tS])`, then `updatePlaylist(other, party, { shared: true })`;
  - `setFavorite(other, t2, true)`, so `otherLiked = likedPlaylistId(other.id)`;
  - a generated row `daily` (`db.insert` with `type: 'playlist'`, `owner_id: owner.id`, `generated: 'daily-mix-1'`, `playlist_kind: 'music'`);
  - `films = createContainer('playlist', 'Films', owner.id, [], undefined, undefined, 'video')`;
  - a user `loner` who sees no library and owns no playlist.

```ts
test("the Playlists view lists own, made-for-you and shared playlists, never someone else's private one", async () => {
  const view = (await get('/UserViews')).json().Items.find((i: any) => i.CollectionType === 'playlists');
  assert.equal(view.Id, toGuid('view', 'playlists'));
  for (const u of [`/Items?ParentId=${view.Id}`, '/Items?IncludeItemTypes=Playlist&Recursive=true&SortBy=DateCreated&SortOrder=Descending']) {
    const ids = (await get(u)).json().Items.map((i: any) => i.Id);
    for (const x of [road, party, otherLiked, daily, films]) assert.ok(ids.includes(G(x)), `${u} ${x}`);
    assert.ok(!ids.includes(G(secretMix)), u);
  }
  const music = (await get(`/Items?ParentId=${toGuid('library', m.lib)}&IncludeItemTypes=Playlist`)).json().Items.map((i: any) => i.Id);
  assert.ok(music.includes(G(road)) && !music.includes(G(films)));
  assert.equal((await get(`/Items/${view.Id}`)).json().Name, 'Playlists');
  // loner can see other's Liked Songs and the shared Party row, but no song in either: no Playlists view, and an empty list
  assert.ok(!(await get('/UserViews', lonerTok)).json().Items.some((i: any) => i.CollectionType === 'playlists'));
  assert.equal((await get('/Items?IncludeItemTypes=Playlist&Recursive=true', lonerTok)).json().TotalRecordCount, 0);
});
test('members in playlist order, hidden ones left out, PlaylistItemId set', async () => {
  const r = (await get(`/Playlists/${G(road)}/Items`)).json();
  assert.deepEqual(names(r), ['First', 'Second']);
  assert.equal(r.TotalRecordCount, 2);
  assert.ok(r.Items.every((i: any) => i.PlaylistItemId === i.Id));
  assert.deepEqual(names((await get(`/Items?ParentId=${G(road)}`)).json()), ['First', 'Second']);
  assert.deepEqual((await get(`/Playlists/${G(party)}`)).json(), { OpenAccess: true, Shares: [], ItemIds: [G(m.t3)] });
  for (const u of [`/Playlists/${G(secretMix)}`, `/Playlists/${G(secretMix)}/Items`, `/Playlists/${G(m.t1)}`]) assert.equal((await get(u)).statusCode, 404, u);
});
test('who may edit: the website offers only these in Add to playlist (Review Focus 3)', async () => {
  assert.deepEqual((await get(`/Playlists/${G(road)}/Users/${me}`)).json(), { UserId: me, CanEdit: true });
  for (const x of [party, otherLiked, daily]) assert.equal((await get(`/Playlists/${G(x)}/Users/${me}`)).json().CanEdit, false, x);
  assert.equal((await get(`/Playlists/${G(road)}/Users/${toGuid('user', other.id)}`)).statusCode, 404);
  assert.deepEqual((await get(`/Playlists/${G(road)}/Users`)).json(), []);
});
test('Liked Songs: a heart in a Jellyfin app is a Liked Song in Vibe', async () => {
  assert.equal((await post(`/UserFavoriteItems/${G(m.t3)}`, {})).statusCode, 200);
  const liked = likedPlaylistId(owner.id)!;
  assert.ok(names((await get(`/Playlists/${G(liked)}/Items`)).json()).includes('Third'));
  assert.ok(names((await get('/Items?IncludeItemTypes=Audio&Recursive=true&Filters=IsFavoriteOrLikes')).json()).includes('Third'));
  const dto = (await get(`/Items/${G(liked)}`)).json();
  assert.equal(dto.CanDelete, false); assert.equal(dto.MediaType, 'Audio');
});
test('playlist DTO and shapes (OpenAPI field names)', async () => {
  const p = (await get(`/Items/${G(road)}`)).json();
  assert.deepEqual([p.Type, p.IsFolder, p.MediaType, p.CanDelete], ['Playlist', true, 'Audio', true]);
  assert.equal((await get(`/Items/${G(party)}`)).json().CanDelete, false);
  for (const k of ['OpenAccess', 'Shares', 'ItemIds']) assert.ok(k in (await get(`/Playlists/${G(road)}`)).json(), k); // PlaylistDto
  for (const k of ['UserId', 'CanEdit']) assert.ok(k in (await get(`/Playlists/${G(road)}/Users/${me}`)).json(), k); // PlaylistUserPermissions
});
test('prune never removes the Playlists view GUID', () => { // as jellyfin-collections.test.ts does for the Collections view
  const g = toGuid('view', 'playlists');
  pruneJellyfinIds(); // services/jellyfin/ids.ts
  assert.deepEqual(fromGuid(g), { kind: 'view', vibeId: 'playlists' });
});
```

- [ ] **Step 2: Run** `jellyfin-playlists.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** as in Interfaces. Register `./playlists.js` in `index.ts`.
- [ ] **Step 4: Run** `jellyfin-playlists.test.ts`, `jellyfin-collections.test.ts`, `jellyfin-items.test.ts` and `jellyfin-browse.test.ts`. Expected: PASS. Typecheck.
- [ ] **Step 5: Commit.** `git add server/src/routes/jellyfin/playlists.ts server/src/routes/jellyfin/index.ts server/src/services/jellyfin/dto/item.ts server/src/services/jellyfin/query.ts server/src/routes/jellyfin/items.ts server/test/jellyfin-playlists.test.ts && git commit -m "Jellyfin apps: playlists view, playlist members and edit permissions"`

---

### Task 6: Playlists, writing: create, edit, add, remove, move, delete

**Files:**
- Modify: `server/src/routes/jellyfin/playlists.ts`
- Modify: `server/src/routes/jellyfin/router.ts` (`bodyField`)
- Modify: `server/src/routes/jellyfin/userData.ts` (uses `bodyField` in place of its local `field`)
- Modify: `server/src/services/items.ts` (`removeFromContainer` takes a list)
- Test: `server/test/jellyfin-playlists.test.ts` (extended)

**Interfaces:**
- Consumes: Task 5 `playlistOf`; `createContainer`, `addToContainer`, `removeFromContainer`, `assertWritablePlaylist`, `assertPlaylistTakes`, `playlistKindForItems`, `updatePlaylist`, `reorderPlaylist`, `deletePlaylistRow`, `getChildren` (`services/items.ts`); stage 2 `manageInVibe(path)` (`router.ts`; 403 `{ Message: 'Manage this in Vibe: <path>' }`); `resolveItemGuid`. `DELETE /Items/{itemId}` is free: stage 2 registered no `DELETE` route under `/Items` (its dashboard writes are `/System/*`, `/Users/*`, `/Library/*`, `/Devices`, `/Branding/Splashscreen`).
- Produces:
  - `router.ts`: `bodyField(body: unknown, name: string): unknown`, `userData.ts`'s module-local `field` moved and exported (names matched without regard to case). On `main` it is still the only such helper (stage 2's `report()` calls it for `ItemId`, `PlaySessionId`, `SubtitleStreamIndex`, `IsPaused` and `PositionTicks`; `playback.ts` has its own `reader(c)` for PlaybackInfo, which stays).
  - `services/items.ts`: `removeFromContainer(id: string, itemIds: string | string[]): void`. A list is removed in one `db.tx` with one `DELETE … WHERE collection_id = ? AND item_id IN (SELECT value FROM json_each(?))`, and `playlistHooks.changed` (which redraws the cover) runs once. Vibe's existing callers pass one id and behave as before.
  - `ids(c: JfCall, name: string): string[]` (module-local): the body field (array of strings, or a comma-joined string) else `q.list(name)`. A body field of any other shape (an object, a number, an array holding a non-string) → 400 (`badRequest('<name> must be a list of item ids')`). It maps through `vibeIdOf(…, 'item')`, drops misses and de-duplicates, keeping the first occurrence.
  - `Name`, when present in a body, must be a string (400 otherwise).
  - `assertListPlaylist(row)` (module-local): after `assertWritablePlaylist`, a smart playlist (`row.smart`) → 400 (`badRequest('A smart playlist is filled by its rules')`), as `reorderPlaylist` already does. Every route below that adds, removes, replaces or moves members calls it.
  - The caller check: a `UserId` (query or body) that is present and is not the caller's GUID → `manageInVibe('/playlists')`.
  - `POST /Playlists` (body `CreatePlaylistDto` or query `name`, `ids`, `userId`, `mediaType`) → `{ Id }`:
    - `MediaType` `Audio` → `playlistKindForItems(ids)` when that is `music`, `podcasts` or `audiobooks`, else `music` (also when there are no ids), because podcast episodes and audiobook parts are `MediaType: 'Audio'` too (Task 1); `Video` → `video`; otherwise null.
    - When the kind is set and `playlistKindForItems(ids)` is another kind → 400 (`badRequest("These items don't belong in a <kind> playlist")`).
    - `createContainer('playlist', Name, user.id, ids, undefined, user, kind)`; then `IsPublic === true` → `updatePlaylist(user, id, { shared: true })`.
  - `POST /Playlists/{playlistId}` (body `UpdatePlaylistDto`) → 204:
    - `Name` → `title`; `IsPublic` (boolean) → `shared`; `Users` is ignored.
    - `Ids` (present) → `assertWritablePlaylist`, `assertListPlaylist`, `assertPlaylistTakes`, then in one `db.tx`: `removeFromContainer(id, <getChildren(user, id) ids>)` (only the members the owner can see now; hidden ones stay, as everywhere else) and `addToContainer(id, ids, user)`.
  - `POST /Playlists/{playlistId}/Items` (`ids`, `position`) → 204: `assertWritablePlaylist` → `assertListPlaylist` → `assertPlaylistTakes` → `addToContainer(id, ids, user)`. With `position` (an integer ≥ 0), the visible order (`getChildren` ids) has the added visible ids taken out and spliced in at `min(position, length)`, then `reorderPlaylist(user, id, order)`.
  - `DELETE /Playlists/{playlistId}/Items` (`entryIds`) → 204: `assertWritablePlaylist` → `assertListPlaylist` → `removeFromContainer(id, ids(c, 'entryIds'))` (de-duplicated, one call).
  - `POST /Playlists/{playlistId}/Items/{itemId}/Move/{newIndex}` → 204. `newIndex` must be a whole number ≥ 0 (`/^\d{1,9}$/`), else 400 (`badRequest('newIndex must be a whole number')`). The `itemId` is the `PlaylistItemId` = the member's GUID. The steps are `assertWritablePlaylist`, `assertListPlaylist`, then the visible order, then the entry (404 when it isn't a visible member), then a splice at `min(newIndex, length - 1)`, then `reorderPlaylist`.
  - `POST /Playlists/{playlistId}/Users/{userId}` and `DELETE …/Users/{userId}` → `manageInVibe('/playlists')`.
  - `DELETE /Items/{itemId}` → 204 for a playlist: `playlistOf` → `assertWritablePlaylist` → `deletePlaylistRow(id, user.id)`. Any other GUID the user can resolve → `manageInVibe('/')` (stage 4 adds recordings here). Anything that doesn't resolve → 404.
  - Every write route is authenticated. A playlist the caller can't see is 404 before any permission check.

- [ ] **Step 1: Write the failing tests** (added to `jellyfin-playlists.test.ts`; `members(id)` = the member ids in `sort` order straight from `collection_items`):

```ts
test('create from the website and from the query form; hidden songs skipped; kind checked', async () => {
  const r = await post('/Playlists', { Name: 'New One', Ids: [G(m.t1), G(m.t2)], UserId: me, MediaType: 'Audio', IsPublic: true });
  assert.equal(r.statusCode, 200);
  const id = vibeIdOf(r.json().Id, 'item')!;
  assert.deepEqual(members(id), [m.t1, m.t2]);
  assert.equal(db.get<{ shared: number; playlist_kind: string }>('SELECT shared, playlist_kind FROM items WHERE id = ?', id)!.playlist_kind, 'music');
  for (const k of ['Id']) assert.ok(k in r.json(), k); // PlaylistCreationResult
  const q = vibeIdOf((await post(`/Playlists?name=Q&ids=${G(m.t1)},${G(m.t3)}&userId=${me}`, {})).json().Id, 'item')!;
  assert.deepEqual(members(q), [m.t1, m.t3]);
  const h = vibeIdOf((await post('/Playlists', { Name: 'H', Ids: [G(m.tS), G(m.tX), G(m.t1)] })).json().Id, 'item')!;
  assert.deepEqual(members(h), [m.t1]);
  assert.equal((await post('/Playlists', { Name: 'V', Ids: [G(m.t1)], MediaType: 'Video' })).statusCode, 400);
  const x = await post('/Playlists', { Name: 'X', UserId: toGuid('user', other.id) });
  assert.equal(x.statusCode, 403); assert.equal(x.json().Message, 'Manage this in Vibe: /playlists');
});
test('add, position, move and remove; odd entries ignored (Review Focus 5)', async () => {
  const p = G(road);
  assert.equal((await post(`/Playlists/${p}/Items?ids=${G(m.t3)},${G(m.t3)},${'f'.repeat(32)},${toGuid('library', m.lib)}&userId=${me}`, {})).statusCode, 204);
  assert.equal(members(road).filter((x) => x === m.t3).length, 1);
  assert.deepEqual(names((await get(`/Playlists/${p}/Items`)).json()), ['First', 'Second', 'Third']);
  await post(`/Playlists/${p}/Items?ids=${G(m.t5)}&position=0`, {});
  assert.deepEqual(names((await get(`/Playlists/${p}/Items`)).json()), ['Pop Song', 'First', 'Second', 'Third']);
  assert.equal((await post(`/Playlists/${p}/Items/${G(m.t3)}/Move/1`, {})).statusCode, 204);
  assert.deepEqual(names((await get(`/Playlists/${p}/Items`)).json()), ['Pop Song', 'Third', 'First', 'Second']);
  await post(`/Playlists/${p}/Items/${G(m.t5)}/Move/99`, {});
  assert.deepEqual(names((await get(`/Playlists/${p}/Items`)).json()).at(-1), 'Pop Song');
  assert.equal((await post(`/Playlists/${p}/Items/${G(m.tS)}/Move/0`, {})).statusCode, 404);
  assert.equal((await app.inject({ method: 'DELETE', url: `/jellyfin/Playlists/${p}/Items?EntryIds=${G(m.t1)}&EntryIds=${G(m.t2)}`, headers: hdr() })).statusCode, 204);
  assert.deepEqual(names((await get(`/Playlists/${p}/Items`)).json()), ['Third', 'Pop Song']);
  assert.ok(members(road).includes(m.tX)); // a member the owner can't see now stays
});
test('nobody else changes it: shared, Liked Songs, made for you, private (Review Focus 3)', async () => {
  const before = (x: string) => JSON.stringify(members(x));
  for (const x of [party, otherLiked, likedPlaylistId(owner.id)!, daily]) {
    const snap = before(x);
    const codes = [
      (await post(`/Playlists/${G(x)}/Items?ids=${G(m.t1)}`, {})).statusCode,
      (await app.inject({ method: 'DELETE', url: `/jellyfin/Playlists/${G(x)}/Items?entryIds=${G(m.t3)}`, headers: hdr() })).statusCode,
      (await post(`/Playlists/${G(x)}`, { Name: 'Mine now' })).statusCode,
      (await app.inject({ method: 'DELETE', url: `/jellyfin/Items/${G(x)}`, headers: hdr() })).statusCode,
    ];
    assert.ok(codes.every((s) => s === 403), `${x} ${codes}`);
    assert.equal(before(x), snap, x);
  }
  assert.equal((await post(`/Playlists/${G(secretMix)}/Items?ids=${G(m.t1)}`, {})).statusCode, 404);
});
test('rename, share and replace members', async () => {
  assert.equal((await post(`/Playlists/${G(road)}`, { Name: 'Renamed', IsPublic: true, Users: [{ UserId: 'x', CanEdit: true }] })).statusCode, 204);
  assert.deepEqual(db.get('SELECT title, shared FROM items WHERE id = ?', road), { title: 'Renamed', shared: 1 });
  await post(`/Playlists/${G(road)}`, { Ids: [G(m.t3)] });
  assert.deepEqual(names((await get(`/Playlists/${G(road)}/Items`)).json()), ['Third']);
  assert.ok(members(road).includes(m.tX)); // replacing keeps the member the owner can't see now
  const r = await post(`/Playlists/${G(road)}/Users/${toGuid('user', other.id)}`, { CanEdit: true });
  assert.equal(r.statusCode, 403); assert.equal(r.json().Message, 'Manage this in Vibe: /playlists');
});
test('odd bodies and indexes are 4xx, never a 500; a smart playlist is filled by its rules', async () => {
  const p = G(road);
  for (const i of ['abc', '-1', '1.5']) assert.equal((await post(`/Playlists/${p}/Items/${G(m.t3)}/Move/${i}`, {})).statusCode, 400, i);
  for (const body of [{ Name: 5 }, { Ids: {} }, { Ids: [5, null] }]) {
    const code = (await post(`/Playlists/${p}`, body)).statusCode;
    assert.ok(code >= 400 && code < 500, JSON.stringify(body));
    const c2 = (await post('/Playlists', { Name: 'Odd', ...body })).statusCode;
    assert.ok(c2 >= 400 && c2 < 500, JSON.stringify(body));
  }
  const smart = createContainer('playlist', 'Smart', owner.id, []);
  db.run('UPDATE items SET smart = ? WHERE id = ?', JSON.stringify({ rules: [] }), smart);
  for (const r of [
    await post(`/Playlists/${G(smart)}/Items?ids=${G(m.t1)}`, {}),
    await post(`/Playlists/${G(smart)}`, { Ids: [G(m.t1)] }),
    await app.inject({ method: 'DELETE', url: `/jellyfin/Playlists/${G(smart)}/Items?entryIds=${G(m.t1)}`, headers: hdr() }),
  ]) assert.equal(r.statusCode, 400);
  assert.deepEqual(members(smart), []);
});
test('MediaType Audio with podcast episodes makes a podcasts playlist', async () => {
  const pe = 'pl-pe1';
  db.insert('items', { /* the columns seedMusic writes for a track, without parent and grandparent */ id: pe, library_id: m.lib, type: 'podcastepisode', title: 'Episode', sort_title: 'episode' });
  const r = await post('/Playlists', { Name: 'Pods', Ids: [toGuid('item', pe)], MediaType: 'Audio' });
  assert.equal(r.statusCode, 200);
  assert.equal(db.get<{ playlist_kind: string }>('SELECT playlist_kind FROM items WHERE id = ?', vibeIdOf(r.json().Id, 'item'))!.playlist_kind, 'podcasts');
});
test('DELETE /Items: own playlists only', async () => {
  const id = vibeIdOf((await post('/Playlists', { Name: 'Bin me' })).json().Id, 'item')!;
  const del = (g: string) => app.inject({ method: 'DELETE', url: `/jellyfin/Items/${g}`, headers: hdr() });
  assert.equal((await del(G(id))).statusCode, 204);
  assert.equal(db.get('SELECT 1 FROM items WHERE id = ?', id), undefined);
  const t = await del(G(m.t1));
  assert.equal(t.statusCode, 403); assert.equal(t.json().Message, 'Manage this in Vibe: /');
  for (const g of [G(m.tS), G(secretMix), 'f'.repeat(32)]) assert.equal((await del(g)).statusCode, 404, g);
});
```

- [ ] **Step 2: Run** `jellyfin-playlists.test.ts`. Expected: FAIL on the new tests.
- [ ] **Step 3: Implement** `bodyField` (and switch `userData.ts` to it), the `removeFromContainer` list form, then the routes in Interfaces.
- [ ] **Step 4: Run** `jellyfin-playlists.test.ts`, `jellyfin-progress.test.ts`, `jellyfin-router.test.ts`, and Vibe's own `liked-songs.test.ts`, `playlist-sharing.test.ts` and `playlist-auto-covers.test.ts`. Expected: PASS. Typecheck.
- [ ] **Step 5: Commit.** `git add server/src/routes/jellyfin/playlists.ts server/src/routes/jellyfin/router.ts server/src/routes/jellyfin/userData.ts server/src/services/items.ts server/test/jellyfin-playlists.test.ts && git commit -m "Jellyfin apps: create, edit and delete playlists (owner only)"`

---

### Task 7: Audio PlaybackInfo and `/Audio/{id}/stream` (Android TV, Streamyfin); play counts

**Files:**
- Modify: `server/src/services/jellyfin/deviceProfile.ts`
- Modify: `server/src/routes/jellyfin/playback.ts`
- Test: extend `server/test/jellyfin-profile.test.ts`; create `server/test/jellyfin-audio.test.ts`

**Interfaces:**
- Consumes: stage 1 `toVibeProfile` (which on `main` starts with stage 2's module-local `assertShape(dp)`: a `DirectPlayProfiles`, `TranscodingProfiles` or `CodecProfiles` that isn't a list of objects throws, and PlaybackInfo answers 400 `Invalid DeviceProfile`; the audio branch runs after it), the module-local `stream` handler in `routes/jellyfin/playback.ts` (ETag `mediaGuid~session~token` in `tag`, else the caller's auth), PlaybackInfo; stage 2 Task 11's `mediaSourceDto(it, m, play)` (`play: { info, token, audioIndex?, subtitleIndex?, externalSubs? } | null`; `TranscodingUrl` = `/videos/<itemGuid>/hls/<sid>/master.m3u8?ApiKey=…&PlaySessionId=…`) with stream positions (R2-7), and Task 12's `stream()` session fallback (`session: tagSession || c.q.get('playSessionId') || undefined`); Task 4 `makeMusicFiles`; `updateUser` (`services/auth.ts`); `_setParentalClock` (`services/parental.ts`).
- Produces:
  - `deviceProfile.ts`:
    - `export type AudioEntry = { containers: string[]; codecs: string[] }` (lower-case; empty = any).
    - `audioDirectProfile(entries: AudioEntry[], media: MediaSource): { containers: string[]; audioCodecs: string[] }`. Let `codec` = the media's first audio stream's codec, lower-cased. When some entry matches (its `containers` are empty or include the media's container, and its `codecs` are empty or include `codec`), the result is `{ containers: [media.container], audioCodecs: [codec] }`. Otherwise it is `{ containers: [], audioCodecs: [] }`: the empty lists override `DEFAULT_PROFILE` in `decide`, so the song is transcoded (or, for a user without transcode permission, played as the file, best effort). A union of the entries would direct-play combinations the client never listed (`m4a|aac` + `webm|opus` would pass an m4a holding opus). Container aliases count as equal: `m4a`/`mp4`/`m4b`/`mov`, `ogg`/`oga`, `webm`/`webma`, `mkv`/`mka`. A media with no container never matches.
    - `toVibeProfile`: when `opts.media` exists and has no `videoCodec`, `containers` and `audioCodecs` come from `audioDirectProfile(<entries from the DirectPlayProfiles of Type Audio: list(Container), list(AudioCodec)>, media)`. `Video` entries are ignored for such media. Everything else is unchanged.
  - `playback.ts`: `GET /Audio/{itemId}/stream` and `GET /Audio/{itemId}/stream.{container}` → the stage-1 `stream` handler (`{ public: true, media: true }`).

- [ ] **Step 1: Write the failing tests.**
  - `jellyfin-profile.test.ts` (pure; the file already loads the two fixture profiles as `atvSdr` (`androidtv-sdr-profile.json`) and `swiftfin` (`swiftfin-avplayer-profile.json`) and has a video `media: MediaSource` whose `audioStreams` is empty; `flac` = `{ ...media, container: 'flac', videoCodec: null, width: null, height: null, audioStreams: [<one full AudioStream with codec: 'flac', channels: 2>] }`):

```ts
test('audio: an Audio direct-play entry without a container matches any container', () => {
  assert.deepEqual(audioDirectProfile([{ containers: [], codecs: ['aac', 'flac', 'mp3'] }], flac), { containers: ['flac'], audioCodecs: ['flac'] });
  assert.deepEqual(audioDirectProfile([{ containers: ['m4a'], codecs: ['aac'] }], { ...flac, container: 'mp4', audioStreams: [{ ...flac.audioStreams[0], codec: 'aac' }] }), { containers: ['mp4'], audioCodecs: ['aac'] });
  assert.deepEqual(audioDirectProfile([{ containers: ['mp3'], codecs: ['mp3'] }], flac), { containers: [], audioCodecs: [] });
  const m4aOpus = { ...flac, container: 'm4a', audioStreams: [{ ...flac.audioStreams[0], codec: 'opus' }] };
  assert.deepEqual(audioDirectProfile([{ containers: ['m4a'], codecs: ['aac'] }, { containers: ['webm'], codecs: ['opus'] }], m4aOpus), { containers: [], audioCodecs: [] });
  assert.deepEqual(audioDirectProfile([{ containers: [], codecs: [] }], { ...flac, container: null }).containers.includes('flac'), false);
});
test("audio media: Android TV's and Swiftfin's profiles direct-play FLAC; video media unchanged", () => {
  assert.deepEqual(toVibeProfile(atvSdr, { client: 'Android TV', media: flac }).profile.containers, ['flac']);
  assert.deepEqual(toVibeProfile(swiftfin, { client: 'Swiftfin', media: flac }).profile.containers, ['flac']);
  assert.ok(!toVibeProfile(swiftfin, { client: 'Swiftfin', media: { ...flac, container: 'ogg', audioStreams: [{ ...flac.audioStreams[0], codec: 'opus' }] } }).profile.audioCodecs!.includes('opus'));
});
```

  - `jellyfin-audio.test.ts` (`makeMusicFiles('ja')`; viewer sees `lib`; `atv` profile; `mp3Only = { DirectPlayProfiles: [{ Type: 'Audio', Container: 'mp3', AudioCodec: 'mp3' }], TranscodingProfiles: [{ Type: 'Audio', Container: 'ts', AudioCodec: 'aac', Protocol: 'hls' }] }`; `history(id)` = the `play_history` row count for the viewer and item; after each test `stopAllSessions()`):

```ts
test('Android TV: a FLAC song direct-plays, then streams with Range', async () => {
  const g = G(f.track('First'));
  const pi = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: atv })).json();
  const ms = pi.MediaSources[0];
  assert.equal(ms.SupportsDirectPlay, true); assert.equal(ms.TranscodingUrl ?? null, null);
  assert.ok(ms.MediaStreams.every((s: any, i: number) => s.Index === i && s.Type === 'Audio'));
  const u = `/jellyfin/Audio/${g}/stream?container=flac&mediaSourceId=${ms.Id}&static=true&tag=${encodeURIComponent(ms.ETag)}`;
  const r = await app.inject({ url: u });
  assert.equal(r.statusCode, 200); assert.match(r.headers['content-type'] as string, /^audio\/flac/);
  assert.equal((await app.inject({ url: u, headers: { range: 'bytes=0-99' } })).statusCode, 206);
});
test('Streamyfin: /Audio/{id}/stream with ApiKey and no tag; .{container} form', async () => {
  const g = G(f.track('Second'));
  for (const p of ['stream', 'stream.mp3'])
    assert.equal((await app.inject({ url: `/jellyfin/Audio/${g}/${p}?static=true&ApiKey=${tok}` })).statusCode, 200, p);
});
test('a profile without FLAC gets the HLS transcode', async () => {
  const ms = (await post(`/Items/${G(f.track('First'))}/PlaybackInfo`, { DeviceProfile: mp3Only })).json().MediaSources[0];
  assert.equal(ms.SupportsDirectPlay, false);
  assert.match(ms.TranscodingUrl, /^\/videos\/[0-9a-f]{32}\/hls\/[^/]+\/master\.m3u8\?ApiKey=/);
  assert.equal(ms.TranscodingSubProtocol, 'hls');
});
test('a song counts as played once at 90 %, with one history row and no resume point', async () => {
  const id = f.track('Fourth'); const g = G(id);
  const n = history(id);
  const pi = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: atv })).json();
  const rep = (u: string, ticks: number) => post(u, { ItemId: g, PlaySessionId: pi.PlaySessionId, PositionTicks: ticks });
  await rep('/Sessions/Playing', 0);
  await rep('/Sessions/Playing/Progress', 10_000_000);
  await rep('/Sessions/Playing/Stopped', 29_000_000); // 2.9 s of 3 s
  const ud = db.get<any>('SELECT played, play_count, position_ms FROM user_data WHERE user_id = ? AND item_id = ?', viewer.id, id);
  assert.deepEqual([ud.played, ud.play_count, ud.position_ms], [1, 1, 0]);
  assert.equal(history(id), n + 1);
  await rep('/Sessions/Playing/Stopped', 29_000_000);
  assert.equal(db.get<any>('SELECT play_count FROM user_data WHERE user_id = ? AND item_id = ?', viewer.id, id).play_count, 1);
});
test("Vibe rules: hidden 404, outside the schedule refused, no transcode permission plays the file", async () => {
  assert.equal((await post(`/Items/${G(f.hidden)}/PlaybackInfo`, { DeviceProfile: atv })).statusCode, 404);
  assert.equal((await app.inject({ url: `/jellyfin/Audio/${G(f.hidden)}/stream?static=true&ApiKey=${tok}` })).statusCode, 404);
  _setParentalClock(() => new Date('2026-01-05T10:00:00')); // a Monday, local time, outside 08:00-09:00
  await updateUser(viewer.id, { viewingSchedule: [{ days: [1], start: '08:00', end: '09:00' }] } as any, admin.id);
  try {
    assert.equal((await post(`/Items/${G(f.track('First'))}/PlaybackInfo`, { DeviceProfile: atv })).json().ErrorCode, 'NotAllowed');
    assert.equal((await app.inject({ url: `/jellyfin/Audio/${G(f.track('First'))}/stream?static=true&ApiKey=${tok}` })).statusCode, 403);
  } finally { _setParentalClock(null); await updateUser(viewer.id, { viewingSchedule: [] } as any, admin.id); }
  await updateUser(viewer.id, { allowTranscode: false } as any, admin.id);
  try { assert.equal((await post(`/Items/${G(f.track('First'))}/PlaybackInfo`, { DeviceProfile: mp3Only })).json().MediaSources[0].SupportsDirectPlay, true); }
  finally { await updateUser(viewer.id, { allowTranscode: true } as any, admin.id); }
});
```

- [ ] **Step 2: Run** `jellyfin-profile.test.ts` and `jellyfin-audio.test.ts`. Expected: FAIL (`audioDirectProfile` missing; `/Audio/…/stream` 404).
- [ ] **Step 3: Implement** `AudioEntry`, `audioDirectProfile`, the `toVibeProfile` branch and the two routes.
- [ ] **Step 4: Run** `jellyfin-profile.test.ts`, `jellyfin-audio.test.ts`, `jellyfin-playback.test.ts`, `jellyfin-progress.test.ts` and stage 2's `jellyfin-streams.test.ts` (stream positions in `mediaSourceDto`). Expected: PASS. Typecheck.
- [ ] **Step 5: Commit.** `git add server/src/services/jellyfin/deviceProfile.ts server/src/routes/jellyfin/playback.ts server/test/jellyfin-profile.test.ts server/test/jellyfin-audio.test.ts && git commit -m "Jellyfin apps: play music through PlaybackInfo and /Audio/{id}/stream"`

---

### Task 8: `/Audio/{id}/universal` with HEAD (website, official phone apps, Android Auto)

**Files:**
- Create: `server/src/services/jellyfin/audio.ts`
- Modify: `server/src/routes/jellyfin/router.ts` (`head` route option)
- Modify: `server/src/routes/jellyfin/playback.ts`
- Test: `server/test/jellyfin-universal.test.ts`

**Interfaces:**
- Consumes:
  - Task 7 `audioDirectProfile`, `AudioEntry`; Task 4 `makeMusicFiles`.
  - Stage 2 Task 12: the `startsSession` route option (in `dispatch`, `if (req.method === 'HEAD' && r.startsSession) return reply.code(200).send();`, after authentication and before the handler); `match()` already answers a `HEAD` with the `GET` route, and Fastify exposes `HEAD` for the `/jellyfin/*` wildcard, which is registered for `GET`, `POST` and `DELETE`; the `report()` fallback in `userData.ts` (R2-8): when `PlaySessionId` is missing, empty or not a live session id (`!getSession(sid)`; there is no owner check at that point), it uses `deviceSession(c.auth.deviceRowId, itemId)` (`services/playback.ts`: the newest non-preview session of that device, for that item); `TranscodingUrl` carrying `PlaySessionId`.
  - `startPlayback`, `preparePlayback`, `getSession`, `listSessions` (`services/playback.ts`); `assertWatchingAllowed`, `_setParentalClock` (`services/parental.ts`); `updateUser` (`services/auth.ts`); `serveDirect` (`routes/playback.ts`) through stage 1's `handOver`; `clientHints`, `remoteAddr` (`http.ts`).
- Produces:
  - `router.ts`: `route(method, pattern, handler, opts: { public?: boolean; media?: boolean; headerTokenOnly?: boolean; startsSession?: boolean; head?: Handler })` (`Handler` is the module-local `(c: JfCall) => unknown`; `JfRoute` gains `head?: Handler`). On a `HEAD` request a route with `head` runs `head` in place of `handler`, after the same authentication, and its result is sent like a media route's. Stage 2's `startsSession` early return is skipped for routes with `head` and stays for the rest.
  - `audio.ts`:
    - `parseUniversal(q: JfQuery): { entries: AudioEntry[]; maxBitrateKbps?: number; maxAudioChannels?: number; startMs: number; clientSession: string }`:
      - `Container` entries come from `q.list('Container')`: `c|codec` → `{ containers: [c], codecs: [codec] }`, and a bare `c` → `{ containers: [c], codecs: [] }`. At most 50 entries are kept, and names that don't match `^[a-z0-9_]{1,16}$` (lower-cased) are dropped.
      - `MaxStreamingBitrate` (bps) → kbps, rounded.
      - `StartTimeTicks` → ms (default 0).
      - `PlaySessionId` → `clientSession` (`''` when missing or over 64 characters).
    - `universalRequest(u: ReturnType<typeof parseUniversal>, media: MediaSource): PlaybackRequest` → `{ mediaId: media.id, startMs: u.startMs, fullTimeline: true, deviceProfile: { ...audioDirectProfile(u.entries, media), maxBitrate: u.maxBitrateKbps, maxAudioChannels: u.maxAudioChannels, supportsHls: true, canSelectAudioTrack: true } }`. A transcode is always Vibe's HLS AAC (decisions.md).
    - `universalKey(userId: string, deviceRowId: string, itemId: string, clientSession: string): string` (joined with `|`). A missing `PlaySessionId` (Android Auto) gives `clientSession` `''`, so a replay of the same song on that device while its session is alive is the same play.
    - `universalSession(key: string, userId: string, itemId: string, start: () => Promise<string>): Promise<string>`: the Vibe session id for this play.
      - The remembered id when `getSession(id)` is alive, belongs to that user and plays that item; otherwise the key is forgotten.
      - Else, when a start for the key is already in flight (`pendingUniversal: Map<string, Promise<string>>`, module-local), it awaits that one.
      - Else it runs `start()`, stores the promise in `pendingUniversal` while it runs, remembers the result and deletes the pending entry in `finally`. `startPlayback` is async (`resolvePlan`), so without this two `GET`s that arrive together (the first `GET` and a `Range` `GET`) would both start a session, and the replaced one's history row would stay.
      - Remembered keys: at most 1,000. When full, keys whose session is gone are dropped first, then the oldest.
  - `playback.ts`: `GET /Audio/{itemId}/universal` with `{ media: true, startsSession: true, head: universalHead }`. Both handlers do the same first steps:
    1. A media token (the client token starts with `mmd_` or `mmu_`) → 401 `This token only opens media`.
    2. The item comes from the GUID through `getItem(user, id, true)` (404), and it must be a `track`, `bookpart` or `podcastepisode` (404 otherwise). `media = item.media[0]` (404 when there is none).
    3. `const u = parseUniversal(c.q)`, `const req = universalRequest(u, media)`.
  - `universal` (GET):
    - `key = universalKey(user.id, auth.deviceRowId, item.id, u.clientSession)`.
    - `sid = await universalSession(key, user.id, item.id, async () => (await startPlayback(auth, item.id, req, remoteAddr(c.req), clientHints(c.req))).sessionId)`. `HttpError`s (404, 403 `outside_viewing_hours`/`remote_not_allowed`, 429 `stream_limit`) propagate with their status.
    - Direct (`getSession(sid).method === 'direct'`) → `serveDirect(handOver(c, auth, { mediaId: media.id }, { session: sid }), c.reply)` (Range works).
    - Otherwise → 302 with `Location: ../../videos/<itemGuid>/hls/<sid>/master.m3u8?ApiKey=<encodeURIComponent(auth.token)>&PlaySessionId=<encodeURIComponent(sid)>` (stage 2's `TranscodingUrl` format from `mediaSourceDto`, made relative to `/jellyfin/Audio/{id}/universal`; it reaches stage 1's `/Videos/{itemId}/hls/{sessionId}/{file}` route, matched without regard to case) and `Cache-Control: no-store`.
  - `universalHead` (HEAD):
    - `assertWatchingAllowed(user)`, then `preparePlayback(auth, item.id, req, remoteAddr(c.req))`. This uses the same cached decision the GET will use, and starts no session and no history row. For a transcode it may warm the job, as Vibe's own prepare does (no stream-limit use; the GET adopts it).
    - Direct → `serveDirect(handOver(c, auth, { mediaId: media.id }, {}), c.reply)` (headers only, `Content-Type` from the file).
    - Otherwise → 200, `Content-Type: application/x-mpegURL`, no body.

- [ ] **Step 1: Write the failing tests** (`jellyfin-universal.test.ts`; `makeMusicFiles('ju')`; viewer token `tok` from `issueToken(viewer.id, { deviceId: 'ju-web', … })`; `WEB` = the website's container list `opus,webm|opus,mp3,aac,m4a|aac,m4b|aac,flac,webma,webm|webma,wav,ogg`; `uni(id, extra = '', t = tok, ps = '1734567890123')` → `/jellyfin/Audio/${G(id)}/universal?UserId=${uid}&DeviceId=ju-web&MaxStreamingBitrate=140000000&Container=${encodeURIComponent(WEB)}&TranscodingContainer=mp4&TranscodingProtocol=hls&AudioCodec=aac&ApiKey=${t}&PlaySessionId=${ps}&StartTimeTicks=0&EnableRedirection=true&EnableRemoteMedia=false${extra}`; `uniMp3Only(id)` = the same URL with `Container=mp3` in place of `WEB` (forces a transcode of FLAC); `atv` = the Android TV fixture profile; `tok2` = a second token of the viewer from another `deviceId`; `live(id)` = `listSessions().filter((s) => s.itemId === id)`; `history(id)` as in Task 7; `stopAllSessions()` after each test):

```ts
test('HEAD tells the type and starts nothing (G6)', async () => {
  const flac = f.track('First');
  const n = history(flac);
  const h = await app.inject({ method: 'HEAD', url: uni(flac) });
  assert.equal(h.statusCode, 200); assert.match(h.headers['content-type'] as string, /^audio\/flac/);
  const t = await app.inject({ method: 'HEAD', url: uniMp3Only(flac) });
  assert.equal(t.statusCode, 200); assert.match(t.headers['content-type'] as string, /^application\/x-mpegurl/i);
  assert.equal(history(flac), n); assert.equal(live(flac).length, 0);
});
test('HEAD + GET + Range GETs are one session; the website reports with its counter close it with one history row (Review Focus 1)', async () => {
  const id = f.track('First');
  const n = history(id);
  await app.inject({ method: 'HEAD', url: uni(id) });
  assert.equal((await app.inject({ url: uni(id) })).statusCode, 200);
  assert.equal((await app.inject({ url: uni(id), headers: { range: 'bytes=0-99' } })).statusCode, 206);
  assert.equal((await app.inject({ url: uni(id), headers: { range: 'bytes=100-' } })).statusCode, 206);
  assert.equal(live(id).length, 1); assert.equal(history(id), n + 1);
  for (const [u, t] of [['/Sessions/Playing', 0], ['/Sessions/Playing/Progress', 15_000_000], ['/Sessions/Playing/Stopped', 29_000_000]] as const)
    assert.equal((await post(u, { ItemId: G(id), PlaySessionId: '1734567890123', PositionTicks: t })).statusCode, 204);
  assert.equal(live(id).length, 0); assert.equal(history(id), n + 1);
  assert.equal(db.get<any>('SELECT play_count FROM user_data WHERE user_id = ? AND item_id = ?', viewer.id, id).play_count, 1);
});
test('transcode: 302 to the session master playlist, relative to the base', async () => {
  const id = f.track('First');
  const r = await app.inject({ url: uniMp3Only(id) });
  assert.equal(r.statusCode, 302);
  const loc = r.headers.location as string;
  assert.match(loc, new RegExp(`^\\.\\./\\.\\./videos/${G(id)}/hls/[^/]+/master\\.m3u8\\?ApiKey=[^&]+&PlaySessionId=[^&]+$`));
  const m3u8 = await app.inject({ url: new URL(loc, `http://x/jellyfin/Audio/${G(id)}/universal`).pathname + loc.slice(loc.indexOf('?')) });
  assert.equal(m3u8.statusCode, 200); assert.match(m3u8.body, /^#EXTM3U/);
  const sid = (l: string) => l.match(/\/hls\/([^/]+)\//)![1]; // the ApiKey is a media token whose expiry is in seconds
  assert.equal(sid((await app.inject({ url: uniMp3Only(id) })).headers.location as string), sid(loc)); // the same play, the same session
});
test('a GET and a Range GET that arrive together are still one session and one history row', async () => {
  const id = f.track('Third');
  const n = history(id);
  await Promise.all([app.inject({ url: uni(id, '', tok, '77') }), app.inject({ url: uni(id, '', tok, '77'), headers: { range: 'bytes=0-99' } })]);
  assert.equal(live(id).length, 1); assert.equal(history(id), n + 1);
});
test('Android Auto: no PlaySessionId, a GET and two Range GETs are one history row', async () => {
  const id = f.track('Second');
  const n = history(id);
  const url = uni(id).replace(/&PlaySessionId=[^&]*/, '');
  await app.inject({ url });
  await app.inject({ url, headers: { range: 'bytes=0-99' } });
  await app.inject({ url, headers: { range: 'bytes=100-' } });
  assert.equal(live(id).length, 1); assert.equal(history(id), n + 1);
});
test('the next song on the device ends the previous one; a new counter is a new play', async () => {
  const a = f.track('First'), b = f.track('Second');
  await app.inject({ url: uni(a, '', tok, '1') });
  await app.inject({ url: uni(b, '', tok, '2') });
  assert.equal(live(a).length, 0); assert.equal(live(b).length, 1);
  const n = history(b);
  await app.inject({ url: uni(b, '', tok, '3') });
  assert.equal(history(b), n + 1);
});
test("Vibe rules: hidden 404, schedule 403, stream limit 429, remote 403, no transcode permission plays the file, media tokens refused", async () => {
  for (const method of ['HEAD', 'GET'] as const) assert.equal((await app.inject({ method, url: uni(f.hidden) })).statusCode, 404, method);
  const n = history(f.track('Fourth'));
  _setParentalClock(() => new Date('2026-01-05T10:00:00')); // a Monday, local time, outside 08:00-09:00
  await updateUser(viewer.id, { viewingSchedule: [{ days: [1], start: '08:00', end: '09:00' }] } as any, admin.id);
  try {
    for (const method of ['HEAD', 'GET'] as const) assert.equal((await app.inject({ method, url: uni(f.track('Fourth')) })).statusCode, 403, method);
    assert.equal(history(f.track('Fourth')), n);
  } finally { _setParentalClock(null); await updateUser(viewer.id, { viewingSchedule: [] } as any, admin.id); }
  await updateUser(viewer.id, { maxStreams: 1 } as any, admin.id);
  try {
    await post(`/Items/${G(f.track('Second'))}/PlaybackInfo`, { DeviceProfile: atv }, tok2); // another device of the viewer
    assert.equal((await app.inject({ url: uni(f.track('First')) })).statusCode, 429);
  } finally { await updateUser(viewer.id, { maxStreams: null } as any, admin.id); stopAllSessions(); }
  await updateUser(viewer.id, { allowRemote: false } as any, admin.id);
  try {
    for (const method of ['HEAD', 'GET'] as const)
      assert.equal((await app.inject({ method, url: uni(f.track('First')), remoteAddress: '203.0.113.5' })).statusCode, 403, method); // remote_not_allowed
  } finally { await updateUser(viewer.id, { allowRemote: true } as any, admin.id); }
  await updateUser(viewer.id, { allowTranscode: false } as any, admin.id);
  try {
    const h = await app.inject({ method: 'HEAD', url: uniMp3Only(f.track('First')) });
    assert.match(h.headers['content-type'] as string, /^audio\/flac/);
    assert.equal((await app.inject({ url: uniMp3Only(f.track('First')) })).statusCode, 200);
  } finally { await updateUser(viewer.id, { allowTranscode: true } as any, admin.id); }
  const media = authenticate(tok)!.token; // mmd_…
  assert.equal((await app.inject({ url: uni(f.track('First'), '', encodeURIComponent(media)) })).statusCode, 401);
});
test('odd query values: no Container, a huge list, a long PlaySessionId — never a 500', async () => {
  for (const extra of ['&Container=', `&Container=${'x,'.repeat(500)}`, `&PlaySessionId=${'9'.repeat(200)}`])
    assert.ok((await app.inject({ url: uni(f.track('Second'), extra) })).statusCode < 500, extra);
});
```

- [ ] **Step 2: Run** `jellyfin-universal.test.ts`. Expected: FAIL (route 404).
- [ ] **Step 3: Implement** the `head` option, `audio.ts` and the two handlers as in Interfaces.
- [ ] **Step 4: Run** every `jellyfin-*.test.ts` file, plus `instant-play.test.ts` and `streaming.test.ts`. Expected: PASS. Typecheck.
- [ ] **Step 5: Commit.** `git add server/src/services/jellyfin/audio.ts server/src/routes/jellyfin/router.ts server/src/routes/jellyfin/playback.ts server/test/jellyfin-universal.test.ts && git commit -m "Jellyfin apps: /Audio/{id}/universal for the website and phone apps, one session per play, HEAD starts nothing"`

---

### Task 9: Docs, smoke steps and the device checklist

**Files:**
- Modify: `docs/decisions.md`, `CODEMAP.md`, `docs/ROADMAP.md`
- Modify: `docs/FEATURES.md` only if it has a Jellyfin-apps row by then (`grep -n -i "jellyfin apps" docs/FEATURES.md`). On `main` after stage 2 it has none, so no row is added here (stage 5 owns the feature-matrix entry).
- Modify: `scripts/jellyfin-smoke.mjs`

**Interfaces:**
- Consumes: everything above, running on a dev server; stage 2 Task 13's smoke steps (`6a`–`6g`, and `6h` inside `if (movie)`) and the script's helpers: `call(method, path, body, opts)` (`opts.raw` returns the `fetch` `Response`, `opts.noAuth` drops the token; it always sends the `Authorization` header and `redirect: 'manual'`), `step(name, fn)`, `need(cond, msg)`, `ok(r, what)`, and the `userId`, `views` and `movie` it fills in steps 2a, 3b and 5a; stage 2's `scripts/jellyfin-web-check.cjs`.
- Produces: `node scripts/jellyfin-smoke.mjs <baseUrl> <user> <password>` with stage-3 steps `7a`–`7h`.

- [ ] **Step 1: Docs.**
  - `docs/decisions.md`: add one line per decision below, in stage 2's format (`- 2026-12-21 — <decision> — Claude.`; stage 2 wrote owner rulings as `- <date> — R2-n: <decision> — owner's controller ruling.`, so an owner ruling here is `R3-n` with that ending), dated the day of the commit:
    - (a) `/Audio/{id}/universal` turns every transcode into Vibe's HLS AAC (a 302 to the session's master playlist), whatever `TranscodingProtocol` says, because Vibe has no progressive transcode in its playback path.
    - (b) `HEAD` on universal answers from `preparePlayback` (the same cached decision, no session, no history). HEAD may warm the transcode, as Vibe's own prepare does; the `GET` adopts the warm job. A direct `GET` serves the file in place, with no redirect.
    - (c) One Vibe session per (user, device, item, client `PlaySessionId`), so Range requests and seeks never add history rows, and two requests that arrive together wait for one start. Without a `PlaySessionId` (Android Auto) a replay of the same song on the same device while its session is alive is not a new play.
    - (d) `HasLyrics` is true only when Vibe knows. A background local check (edits, sidecars, embedded tags; never LRCLIB) fills `jellyfin_lyrics`, and lyrics only LRCLIB has show in Jellyfin apps only after someone has fetched them once. That is a known limitation. A positive from LRCLIB is kept (`source = 'lrclib'`) and is not undone by the weekly local recheck.
    - (n) Album `SongCount` and artist `AlbumCount` are counted for the viewer and sent only on the item's own page; list pages leave them out rather than send a count that includes hidden titles.
    - (e) `/Audio/{id}/Lyrics` answers 200 with an empty list for a visible song without lyrics.
    - (f) Instant mix is Vibe's Radio (`buildMix` radio mode), capped at 200. Similar songs for a song come from `similarSongs`.
    - (g) `/Artists` and `/Artists/AlbumArtists` list the same Vibe artist items.
    - (h) Music sort orders are built in the Jellyfin layer through `queryItems`' `extra.orderBy`.
    - (i) The Playlists view uses the `view` GUID kind (`playlists`).
    - (j) `PlaylistItemId` is the member's item GUID.
    - (k) Sharing a playlist from a Jellyfin app is only `IsPublic` (Vibe's "shared with everyone"). Per-user shares answer "Manage this in Vibe".
    - (l) `DELETE /Items/{id}` deletes only the caller's own playlists (stage 4 adds recordings). Everything else answers "Manage this in Vibe".
    - (m) Swiftfin and Findroid are video-only. Their music libraries only have to open and list.
  - `CODEMAP.md`, Jellyfin apps area (stage 2 left "Does" and "Key files" at stage 1's wording and added a separate "Website (stage 2): …" bullet):
    - "Does" gains music: albums, artists, songs, playlists, instant mix, lyrics, `/Audio/*`.
    - Add a "Music (stage 3): …" bullet after the "Website (stage 2)" one, naming `routes/jellyfin/music.ts`, `routes/jellyfin/playlists.ts`, `services/jellyfin/lyrics.ts` and `services/jellyfin/audio.ts`.
    - "Owns data" (today `jellyfin_ids`, `jellyfin_prefs`, `jellyfin_devices`, the `jellyfin` setting and `<data>/jellyfin-web/`) gains `jellyfin_lyrics`.
    - "Watch out" gains: a `HEAD` must never start a session (route option `head`); universal sessions are reused by client `PlaySessionId`; never send `HasLyrics: true` on a guess; `PlaylistItemId` = item GUID.
    - The Change → retest row for `server/src/routes/jellyfin/*`, `server/src/services/jellyfin/*`, `routes/jellyfinAdmin.ts` gains `jellyfin-music-dto`, `jellyfin-music-query`, `jellyfin-artists`, `jellyfin-lyrics`, `jellyfin-playlists`, `jellyfin-audio` and `jellyfin-universal`. The manual check gains "a music album in Android TV and in the website".
  - `docs/ROADMAP.md` item 11: replace stage 2's wording with "🧪 Jellyfin apps, stage 3 of 5 (Android TV, Swiftfin, the official Android and iPhone apps, Jellyfin's website, music)". The stages still to come become "Stages 4–5: Live TV, polish (…)", and the rest of the line is kept as it is.
- [ ] **Step 2: Extend `scripts/jellyfin-smoke.mjs`** after stage 2's steps, with the same helpers. When `/UserViews` has no `CollectionType: 'music'` view, print `SKIP 7a-7h (no music library)` and go on. Steps:
  - `7a GET /Artists/AlbumArtists?ParentId=<music view>&Limit=5` → at least one `MusicArtist`.
  - `7b GET /Items?ParentId=<music view>&IncludeItemTypes=MusicAlbum&Recursive=true&Limit=1`, then that album's songs (`/Items?ParentId=<album>&IncludeItemTypes=Audio&Recursive=true&SortBy=SortName`) → `(ParentIndexNumber ?? 0, IndexNumber ?? 0)` never decreases.
  - `7c GET /Items/<first song>/InstantMix?Limit=20` → 200, and `Items[0].Id` is the song.
  - `7d GET /Audio/<song>/Lyrics` → 200 with a `Lyrics` array.
  - `7e HEAD /Audio/<song>/universal?…&ApiKey=<token>&PlaySessionId=<Date.now()>` (the website's parameters, as in Task 8), sent with `call('HEAD', url, undefined, { raw: true })` so the `Content-Type` header can be read → 200 with an `audio/*` or m3u8 content type. Then `GET` the same URL (also `raw`, so a 302 isn't followed and the body isn't parsed) → 200 or 302.
  - `7f POST /Sessions/Playing` and `/Sessions/Playing/Stopped` with that `PlaySessionId` and `ItemId` → 204 each.
  - `7g POST /Playlists {Name:'Vibe smoke', Ids:[song], MediaType:'Audio'}` → `Id`; `GET /Playlists/<id>/Items` → the song with `PlaylistItemId`; `GET /Playlists/<id>/Users/<userId>` → `CanEdit: true`.
  - `7h DELETE /Items/<playlist id>` → 204.
- [ ] **Step 3: Run it against a dev server.**
  - `export MEDIAMAX_DATA=$(mktemp -d)` and `npm run dev -w server`. Do first-time setup. Add a movie library with one small ffmpeg-made film (the smoke script's steps 5a–5g and 6h and the web check play a movie; 5a fails without one) and a music library with three ffmpeg-made tagged FLAC files (as `makeMusicFiles`), one with a `.lrc` sidecar.
  - Turn Jellyfin apps on and install Jellyfin's website (the smoke script's steps 6b–6c and the web check need it). Turning the switch on starts the download. Without network access, copy Jellyfin's original `jellyfin_12.4.tar.gz` to `$MEDIAMAX_DATA/jellyfin_12.4.tar.gz` (since stage 2 the offline copy is read only from that one file in the data folder; no path is typed) and press "Use this file" on Admin → Jellyfin apps, which shows that path (locale key `admin.jellyfin.web.offlinePath`).
  - `node scripts/jellyfin-smoke.mjs http://127.0.0.1:8484 <user> <password>`. Expected: every step PASS.
  - Then Vibe's history for the account shows exactly one new row for the song played in 7e/7f (Profile → History in the Vibe web app).
  - Also run stage 2's browser check, `NODE_PATH=$(npm root -g) node scripts/jellyfin-web-check.cjs http://127.0.0.1:8484 <user> <password>` (it needs Playwright installed globally with Chromium). Expected: PASS (no regression).
- [ ] **Step 4: Run the whole suite and builds:** `npm run build -w shared && npx tsc --noEmit -p server && npm test && npm run build -w web && npm test -w web`. Expected: PASS. Then `git ls-files | grep -i -E 'jellyfin-web/|jellyfin_12|openapi'` prints nothing.
- [ ] **Step 5: Commit.** `git add docs/decisions.md CODEMAP.md docs/ROADMAP.md scripts/jellyfin-smoke.mjs` (plus `docs/FEATURES.md` if Step 1 changed it) `&& git commit -m "Jellyfin apps: stage 3 docs and music smoke steps"`.
- [ ] **Step 6: The PR description carries the owner's device checklist.** For each item, write which app version it was checked on, or "not checked":
  - **Jellyfin for Android TV:**
    - the music library's rows: Latest albums, Last played, Favourites, Playlists;
    - Albums, Album artists, Artists and Genres grids;
    - an album opens with its songs in disc/track order, and Play album plays them in that order;
    - Open artist from a song;
    - instant mix from a song and from an album;
    - the lyrics button shows only on a song with lyrics, and synced lines scroll;
    - a heart on a song puts it in Vibe's Liked Songs;
    - after a song plays to the end, Vibe shows one history row and its play count goes up (and Last.fm/ListenBrainz gets the listen, if set up);
    - a FLAC song direct-plays; with Vibe's transcode on and a codec the TV can't play, it plays through HLS;
    - while a song plays, Vibe's now-playing shows that song, not the next one, and no history row appears for the next song before it starts. If Android TV asks for the next queue entry's PlaybackInfo ahead of time, `registerSession` replaces the playing session (recon-music §2.6): note it in the PR as a follow-up, not a fix in this stage.
  - **Jellyfin for Android and Jellyfin Mobile for iOS** (the website inside the app):
    - the Music tabs: Albums, Album artists, Artists, Playlists, Songs, Genres, Suggestions;
    - play an album: next and previous track, seek;
    - Vibe's history shows one row per track played, never two;
    - the lyrics page;
    - Add to playlist offers only your own playlists;
    - make a playlist, reorder it by dragging, remove a song, delete the playlist;
    - Liked Songs appears and can't be edited;
    - instant mix.
  - **Android Auto** (through Jellyfin for Android): browse music in the car view (or the Desktop Head Unit), play a song, and Vibe's history shows one row.
  - **A browser** at `/jellyfin/web/`: the same as the phone apps, with Chrome and Firefox (Firefox plays HLS through hls.js).
  - **Streamyfin:** play an album, and the history and play count update.
  - **Swiftfin and Findroid:** a music library opens and lists albums without an error (no music playback is expected).
  - **Access:** a Kids profile signed in by Quick Connect sees no blocked-genre album, no explicit song (hide explicit on), and no song outside its libraries in lists, instant mix, playlists or search. A song won't play outside its viewing schedule.
  - **Stream limit:** with a limit of 1, a second device's song is refused while one plays.

## Execution notes

- **Run the tasks in numeric order, one at a time.** Several tasks edit the same files, so no two may run in parallel:
  - `server/src/services/jellyfin/dto/item.ts`: Tasks 1, 4 and 5.
  - `server/src/services/jellyfin/query.ts`: Tasks 1, 2 and 5.
  - `server/src/routes/jellyfin/browse.ts`: Tasks 1 and 3.
  - `server/src/routes/jellyfin/items.ts`: Tasks 1 and 5.
  - `server/src/routes/jellyfin/music.ts`: Tasks 3 and 4.
  - `server/src/routes/jellyfin/playlists.ts` and `server/test/jellyfin-playlists.test.ts`: Tasks 5 and 6.
  - `server/src/routes/jellyfin/index.ts`: Tasks 3 and 5.
  - `server/src/routes/jellyfin/router.ts`: Tasks 6 and 8.
  - `server/src/routes/jellyfin/playback.ts`: Tasks 7 and 8.
  - `server/src/services/items.ts`: Tasks 2 (`queryItems`' `extra.orderBy`) and 6 (`removeFromContainer` list form). `server/src/db.ts` `MIGRATIONS`: Task 4 only, appended after stage 2's entries.
  - Test fixtures: `server/test/fixtures/jellyfin/music.ts` (Task 1; used by Tasks 2, 3, 5 and 6) and `musicFiles.ts` (Task 4; used by Tasks 7 and 8).
- Real dependencies, beyond file order:
  - Task 2 needs Task 1 (fixture, `itemDtos`).
  - Task 3 needs Tasks 1 and 2 (`visibleGenre`, `itemDtos`).
  - Task 4 needs Tasks 1 and 3 (`music.ts`).
  - Task 6 needs Task 5.
  - Task 7 needs Task 4 (`makeMusicFiles`).
  - Task 8 needs Task 7 (`audioDirectProfile`).
  - Task 9 comes last.
- Stage 2 is merged (PR #246, `585f2de`). Tasks 5, 7 and 8 rely on its `view` GUID kind, `viewDto`, `itemsQuery` playlist parents, stream positions, the report fallback by device session (`deviceSession`) and the `startsSession` route option; their names and signatures above were checked against that code. If a later change on `main` renames one, use the name on `main` and say so in the task's review.
