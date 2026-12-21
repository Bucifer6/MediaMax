# Jellyfin apps, stage 5 (polish: skip intro, trickplay, search and filters, audio passthrough, Help Centre, docs) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Plan file:** `docs/superpowers/plans/2026-12-21-jellyfin-apps-stage-5.md`

**Goal:** The Jellyfin apps on a Vibe server get skip-intro/credits buttons (media segments) and scrub previews (trickplay) from Vibe's own data, search and filter screens that return the right things, surround audio kept as it is when a remux becomes a transcode (for the codecs the app lists for HLS: in practice AC-3 and E-AC-3, plus FLAC and ALAC on Swiftfin; TrueHD stays re-encoded because no target app lists it), the last stage-1 loose ends tidied, and a translated Help Centre article, finished docs and a full smoke and device pass for the PR.

**Architecture:** Everything stays in the Jellyfin layer (`server/src/routes/jellyfin/`, `server/src/services/jellyfin/`), over Vibe's existing services: markers (`items.markers` plus `crowdMarkers` in `services/playback.ts`) become `MediaSegmentDto`s; Vibe's trickplay sheets (`services/trickplay.ts`, 10 × 10 JPEG tiles plus a manifest) are offered as Jellyfin's `Trickplay` map and tile route without generating anything new; search and filters reuse `searchItems`, `queryItems`, `genres` and stage 4's Live TV queries under `accessClause`. The one change outside the Jellyfin layer is a small, opt-in decision input in `services/playback.ts` (`keepAudioCodecs`) that only the Jellyfin layer sets, so Vibe's own apps decide exactly as before. (By convention, not enforcement: Vibe's `POST /api/v1/playback` passes its body to `startPlayback`, so a client could send it, as it already can `fullTimeline`; that only changes its own stream. CODEMAP "Watch out" records it.)

**Tech Stack:** TypeScript (NodeNext, strict), Fastify 5, node:sqlite via `server/src/db.ts`, node:test, ffmpeg (test fixtures), React web admin, Markdown Help Centre (`server/help`).

**Spec:** `docs/superpowers/specs/2026-12-20-jellyfin-apps-design.md` (stage 5 = "Delivery" item 5: "Polish: media segments (skip intro), trickplay, search and filters edge cases, the Help Centre article and translations, docs, and a manual test pass on real devices"; also Playback → "Skip intro and credits" and "Trickplay", Constraints → "Vibe conventions apply", and Testing). Conventions model: `docs/superpowers/plans/2026-12-20-jellyfin-apps-stage-1.md` and the merged stage-1 code.

**Baseline:** `origin/main` with stages 2, 3 and 4 merged, in that order (`docs/superpowers/plans/2026-12-21-jellyfin-apps-stage-2.md`, `…-stage-3.md`, `…-stage-4.md`). This plan does not re-plan anything they do. Each task's Consumes line names the stage 2–4 interfaces it uses. If a merged name differs from the one quoted here, use the merged name, keep the behaviour described, and say so in the task's commit message. Stage 2 is merged (PR #246, commit `585f2de`), stage 3 is merged (PR #247, commit `0706bf7b`) and stage 4 is on top (`0706bf7b..5df110af`); every stage 2–4 name, file, helper, test fixture, smoke step and locale key below has been checked against that code (see "Refresh notes" at the end).

**Stage 2 as merged, the facts this plan leans on:** `resolveItemGuid(user, guid, withMedia = false)` lives in `services/jellyfin/dto/item.ts` and returns `{ kind: 'item' | 'library' | 'view' | 'person' | 'genre' | 'studio' }` (stage 2 added the virtual Collections `view`, GUID `toGuid('view', 'collections')`; a `media` GUID resolves to its owning item with that media moved first). `visibleCollections(user, libraryId?)` and `hasVisibleCollection(user)` live in `services/jellyfin/query.ts`, and `itemsQuery` already applies the collection rule in SQL to every query that can return collections. `mediaSourceDto(it, m, play)` (`dto/media.ts`) still sends `HasSegments: false`; `itemDto(it, { full })` maps media through `mediaSourceDto(it, m, null)`. `browse.ts` still has the stage-1 stubs `route('GET', '/MediaSegments/{itemId}', noItems)` and `route('GET', '/Studios', noItems)`, an unscoped `/Items/Filters` (`{ Genres: genres(user), Years: [], OfficialRatings: [], Tags: [] }`) and `/Items/Filters2` (`{ Genres: [{ Name, Id }], Tags: [] }`), and Resume / Next Up that call `continueWatching` / `nextUp` with `Limit` and then slice from `StartIndex`. `toVibeProfile` now throws (→ 400 `Invalid DeviceProfile`) when `DirectPlayProfiles`, `TranscodingProfiles` or `CodecProfiles` is not a list of objects. The offline website copy is read only from `<data>/jellyfin_12.4.tar.gz` (`offlineCopyPath`; `POST /api/v1/admin/jellyfin/web/from-file` ignores its body; the admin page shows the path with `admin.jellyfin.web.offlinePath` and a **Use this file** button, `admin.jellyfin.web.usePath`); there is no typed-path field.

**Stages 3 and 4 as merged, the facts this plan leans on:**
- `resolveItemGuid` (`dto/item.ts`) now also returns `{ kind: 'channel', channel }`, `{ kind: 'program', program, channel }` and `{ kind: 'recordingFolder', rule }`, and `view` is `'collections' | 'playlists' | 'livetv'`. GUIDs are random UUIDs kept in `jellyfin_ids` (`ids.ts`); `JfKind` = `item | library | user | media | person | genre | studio | view | channel | program | timer | seriestimer`; `pruneJellyfinIds` runs in one `db.tx`.
- `itemDtos(user: User, items: Item[], opts: { full?: boolean } = {})` (`dto/item.ts`; no `token` option; `itemDto` has one). Every list in `browse.ts` maps through a local alias `const dtos = (u, items) => itemDtos(u, items)` (a stage-3 deferred minor); `items.ts`'s single item calls `itemDtos(user, [r.item], { full: true })`. `nameItemDto(kind: 'person' | 'genre' | 'studio', name, type?: 'MusicGenre')`.
- `itemsQuery` (`query.ts`) already splits `Genres` on `|` (inline, `q.list('genres').flatMap((g) => g.split('|'))`), maps `MediaTypes` (`Audio`, `Video`, `Photo`; others ignored) and intersects it with `IncludeItemTypes`; it still reads only the first `Years` value and ignores `ExcludeItemTypes`, `OfficialRatings`, `Studios` and `StudioIds`. `TYPES` has no `TvChannel` or `LiveTvProgram` entry. `browse.ts`'s `/Items` first checks for a series-timer `parentId` (stage 4's recordings folder) before `itemsQuery`.
- Live TV: `liveTvAllowed(user)`, `jfChannels(user, { type?, isFavorite?, startIndex, limit?, sortBy?, descending, favoritesFirst, currentProgram, flags })`, `queryPrograms(user, q: ProgramQuery)` and the exported `ProgramQuery` (`{ channelIds?, minStartDate?, maxStartDate?, minEndDate?, maxEndDate?, hasAired?, isAiring?, flags, genres?, seriesTimerId?, startIndex, limit, sortByName, descending, withTotal }`) live in `services/jellyfin/livetv.ts`; `channelDto(c, { currentProgram? })` and `programDto(p, ch, { images?, timer? })` in `services/jellyfin/dto/livetv.ts`; `activeTimersForPrograms(user, programIds): Map<programId, { id, ruleId }>` in `services/dvr.ts`. `queryPrograms` throws (via `assertLive`) for a user without Live TV.
- `serveItemImage(c)` is exported from `routes/jellyfin/images.ts`; it also serves `/Artists/{name}/Images/*` (`music.ts` `artistImage`) and channel and programme pictures (`tagFor`'s `channel` / `program` branches), and still always sends `public, max-age=604800`.
- Live TV test fixture: `liveFixture(app, prefix, opts?)` in `server/test/fixtures/jellyfin/live.ts` → `{ ch, prog, src, user, tok, get, post, del }`; channels `One`, `Two`, `Two HD`, `Radio One`, `No Number` and `Secret` (hidden category); programme `Evening News` on now (`prog.newsNow`); users `admin`, `viewer`, `viewer2`, `liveOnly`, `noLive`, `kids` (no `libraryIds`); it switches Jellyfin apps on with its own admin.
- `/MediaSegments/{itemId}` (stub), `/Studios` (stub), `/Items/Filters`, `/Items/Filters2`, `/Persons`, Resume and Next Up are as stage 2 left them; no `/Search/Hints` or Trickplay route exists. `mediaSourceDto` still sends `HasSegments: false`; `liveMediaSourceDto` (stage 4) sends its own shape.
- `scripts/jellyfin-smoke.mjs` has stage 3's music steps `7a`–`7h` (in `if (!musicView) … else`) and stage 4's Live TV steps `8a`–`8j` (in `if (!liveView) … else`); missing sections print an inline `console.log('SKIP …')`. `db.ts` `MIGRATIONS` ends with stage 3's `jellyfin_lyrics`; stage 5 adds no migration.
- Docs: `docs/ROADMAP.md` item 11 reads "🧪 Jellyfin apps, stage 4 of 5 (…). Stage 5: polish (…)"; CODEMAP's Jellyfin area has "Music (stage 3)" and "Live TV (stage 4)" bullets naming their smoke steps; the "Change -> retest" table has a Jellyfin row and a "playback start (`startPlayback`)" row, but no `services/trickplay.ts`, `services/skipSegments.ts` or Help row; `docs/FEATURES.md` has no Jellyfin-apps row yet.

**Scope:** the owner-approved stage-5 follow-ups (a)–(h): media segments; trickplay (decided **on**: Vibe's sheets fit Jellyfin's format exactly and nothing new is generated; see Task 2); `/Search/Hints` and search/filter gaps; the audio passthrough path; the stage-1 deferred minors that stages 2–4 leave; the Help Centre article with four translations; docs; the smoke pass and the consolidated device checklist.

**Stage-1 deferred minors (recon-polish §7) — who does each:**

| # | Minor | Done by |
|---|---|---|
| 1 | Admin page shows the `/link` step when Link codes is off | stage 2, Task 3 (`admin.jellyfin.step3Off`; merged) |
| 2 | `UserDto.Name` is the display name, but sign-in needs the username | **this plan, Task 6** |
| 3 | `DefaultAudio/SubtitleStreamIndex` from file flags, not the requested tracks | stage 2, Task 11 (merged: `play.audioIndex` / `play.subtitleIndex`) |
| 4 | Resume and NextUp show one page only | **this plan, Task 4** |
| 5 | Malformed `DeviceProfile` gives 500 | stage 2, Task 11 (merged: 400 `Invalid DeviceProfile`) |
| 6 | `pruneJellyfinIds` not in a transaction | stage 4, Task 1 (merged: one `db.tx`) |
| 7 | `JELLYFIN_PATH` regex duplicated | **this plan, Task 6** |
| 8 | `SubtitleStreamIndex: null` read as 0 | stage 2 (merged: `jellyfin-progress.test.ts` pins null, -1 and positions) |
| 9 | `Cache-Control: public` on an auth-gated image | **this plan, Task 6** |
| 10 | Missing tests: router tie-break, discovery unref, Quick Connect while Link codes is off, `RateLimitExceeded`, burn-in | **this plan, Task 7** |

## Global Constraints

- Stage 1–4 constraints still hold: everything under `/jellyfin`, matched without regard to case; PascalCase fields with Jellyfin's exact enum spellings; GUIDs out as 32-character lowercase hex, in dashed or not in any case; ticks = ms × 10 000 (`msToTicks`, `ticksToMs`); URLs returned to apps are relative to the base and don't start with `/jellyfin`; a query token opens `GET` media routes only, and media tokens (`mmd_`, `mmu_`) open media routes only; off means 404 everywhere.
- **Vibe's rules on every new list, file and stream:** lists go through `services/items.ts` functions or `accessClause` (`searchItems`, `queryItems`, `queryWhere`, `selectItems`, `genres`, `getItem`, `assertCanSee`), Live TV lists through stage 4's `jfChannels` / `queryPrograms` and `liveTvAllowed`, files through `assertCanSee` on the owning item. Collections are listed only when the user can see a member (`visibleCollections(user, libraryId?)` in `services/jellyfin/query.ts`, stage 2 Task 8; `itemsQuery` applies the same rule in SQL): `searchItems` does not apply that rule, so every new list built on it filters collections through it. No raw `SELECT … FROM items` without `accessClause`.
- **Vibe's own apps decide playback exactly as before.** The only playback change is `keepAudioCodecs` (Task 5); only `routes/jellyfin/playback.ts` sets it (a convention: see Architecture).
- **Malformed input never gives a 500, and never a 400 either.** As Jellyfin does, unknown or wrong-kind GUIDs, types and indexes give 404 (single objects and files) or an empty page (lists); paging values are clamped (`startIndex` ≥ 0; `limit` 0 to the route's cap). Stage 2's 400 for a malformed `DeviceProfile` stays. Task 9 records this as a decision.
- **Response shapes:** each new Jellyfin answer type gets a required-key test in the stage-1 style (`for (const k of [...]) assert.ok(k in x, k)`), with keys from the field names of the 12.4 OpenAPI schema (names only):
  - `MediaSegmentDtoQueryResult`: `Items`, `TotalRecordCount`, `StartIndex`; `MediaSegmentDto`: `Id`, `ItemId`, `Type`, `StartTicks`, `EndTicks`.
  - `TrickplayInfoDto`: `Width`, `Height`, `TileWidth`, `TileHeight`, `ThumbnailCount`, `Interval`, `Bandwidth`.
  - `SearchHintResult`: `SearchHints`, `TotalRecordCount`; `SearchHint` (non-nullable ones): `Id`, `ItemId`, `Name`, `Type`, `MediaType`, `Artists`.
  - `QueryFiltersLegacy`: `Genres`, `Tags`, `OfficialRatings`, `Years`; `QueryFilters`: `Genres`, `Tags`, `AudioLanguages`, `SubtitleLanguages`.
- **GPL stays out:** no part of Jellyfin's website or `openapi.json` goes into the repository beyond identifiers.
- No new npm dependencies. New shared types go in `shared/src/types.ts`; run `node scripts/sync-types.mjs` from the repo root and commit every copy it makes (`apps/mobile/src/api/types.ts`) in the same commit. This plan adds no locale string; if a task does, add it to `shared/src/locales/{en,es,fr,it,ro}.ts`, sync, and commit the copies (`web/src/i18n/locales/`, `server/src/services/i18n/locales/`, `apps/mobile/src/i18n/locales/`). CI's "Shared copies are in sync" step fails on drift.
- Help Centre (`docs/HELP.md`): write `{{product}}`, never "Vibe", in articles; UI labels in bold; every `##` heading has an explicit `{#anchor}` identical in all five languages; translations keep `section`, `audience`, `order` and `related` and translate `title`, `summary`, `keywords` and the body; Romanian uses ș/ț (comma below), never ş/ţ.
- Server imports use `.js` specifiers; tests import `../src/…ts` dynamically after setup; export only what another file or a test imports.
- Commands:
  - One server test file: `cd server && node --disable-warning=ExperimentalWarning --import tsx --import ./test/setup.ts --test test/<file>.test.ts`
  - Typecheck: `npm run build -w shared && npx tsc --noEmit -p server`
  - Web: `npm run build -w web && npm test -w web`
  - Whole suite: `npm test`
- Commit messages are plain English and start with `Jellyfin apps: `.

## Review Focus

1. **Odd markers and odd segment requests.** A marker whose end is at or before its start, an unknown marker type, `includeSegmentTypes` in any case, comma-joined or repeated, or naming a type the item has none of. Bad markers are dropped; the answer is 200 with the matching segments (possibly none); never a 500. Pinned in Task 1.
2. **Trickplay requests that don't fit.** An index past the last sheet, a negative or non-numeric index, a width other than the one Vibe made, a `MediaSourceId` of another item or one that doesn't resolve at all (404, never "use the first media"), an item with no sheets, an item the user can't see. Each is 404, and no path outside `<data>/trickplay/<mediaId>/` is ever read. Pinned in Task 2.
3. **Search, filters and segments find something the user may not see.** A collection whose members are all hidden, a title in a library the user can't open, a title above the user's rating or with a blocked tag, a person or studio that appears only in such titles, a Live TV channel in a hidden category, for a user without Live TV. None of these appear in `/Items?searchTerm`, the Person row, the TvChannel/LiveTvProgram rows, `/Search/Hints`, `/Items/Filters`, `/Studios` or `/MediaSegments`. Pinned in Tasks 1, 3 and 4. (The viewing schedule is enforced at playback, not in lists, as in the rest of Vibe; stage 1's playback tests and the device checklist cover it.)
4. **A file whose audio the app can't take inside HLS.** TrueHD to Android TV, whose real HLS transcoding profile lists `aac,ac3,eac3,mp3`, or the app's own retry with `EnableDirectPlay` and `EnableDirectStream` both false. The audio is re-encoded, as before; it is copied only when the HLS profile lists the codec and the device's direct-play list does too. Pinned in Task 5.
5. **Paging at the edges.** `StartIndex` past the end of Resume, Next Up, Studios or Persons, `Limit=0`, `Limit=-1`. An empty page with the right `TotalRecordCount`, never a 500 and never "no limit". Pinned in Task 4.

---

### Task 1: Media segments (skip intro and credits) and `HasSegments`

**Files:**
- Create: `server/src/services/jellyfin/dto/segments.ts`
- Create: `server/src/routes/jellyfin/segments.ts`; import it in `server/src/routes/jellyfin/index.ts`
- Modify: `server/src/routes/jellyfin/browse.ts` (remove the stage-1 stub `route('GET', '/MediaSegments/{itemId}', noItems)`)
- Modify: `server/src/services/jellyfin/dto/media.ts` (`HasSegments`)
- Modify: `server/src/services/playback.ts` (export `crowdMarkers`, body unchanged)
- Test: `server/test/jellyfin-segments.test.ts`

**Interfaces:**
- Consumes:
  - stage 2 Task 11 (merged): `resolveItemGuid(user, guid, withMedia = false)` in `services/jellyfin/dto/item.ts` resolves an `item` **or a `media` GUID** to `{ kind: 'item', item }` (R2-6; for a media GUID that media is first in `item.media`); other kinds are `library`, `view` (`collections`, `playlists`, `livetv`), `channel`, `program`, `recordingFolder` (stage 4), `person`, `genre`, `studio`, all of which this route answers 404; the website asks with `MediaSource.Id` (recon-gaps G3), Android TV with the item GUID;
  - stage 2 Task 11 (merged): `mediaSourceDto(it, m, play)` in `dto/media.ts` with `play: { info: PlaybackInfo; token: string; audioIndex?: number | null; subtitleIndex?: number | null; externalSubs?: string[] } | null`; it sends `HasSegments: false` today; `itemDto(it, { full: true })` calls it with `play = null`;
  - `Marker` (`@mediamax/shared`: `{ type: 'intro' | 'credits' | 'recap' | 'preview' | 'commercial'; startMs; endMs; source? }`); `getItem(user, id, true)` loads `item.markers`; `PlaybackInfo.markers` (local plus crowd, awaited by `startPlayback`);
  - `msToTicks`, `toGuid`.
- Produces:
  - `services/playback.ts`: `export async function crowdMarkers(itemId: string, local: Marker[]): Promise<Marker[]>` (the existing private function, exported; never rejects).
  - `dto/segments.ts`:
    - `SEGMENT_TYPE: Readonly<Record<Marker['type'], 'Intro' | 'Outro' | 'Recap' | 'Preview' | 'Commercial'>>` = `{ intro: 'Intro', credits: 'Outro', recap: 'Recap', preview: 'Preview', commercial: 'Commercial' }`.
    - `segmentDtos(itemId: string, markers: Marker[], types: string[]): { Id: string; ItemId: string; Type: string; StartTicks: number; EndTicks: number }[]`:
      - drops markers with an unknown type, a non-finite start or end, or `endMs <= startMs`; a negative start becomes 0;
      - keeps only Jellyfin types in `types` compared without regard to case (empty `types` = all);
      - order: by `startMs`, then by `Type`;
      - `Id` = first 32 hex characters of `sha1(itemId + ':' + marker.type + ':' + startMs)` (stable, not stored; JfKind gets no segment kind); `ItemId` = `toGuid('item', itemId)`.
  - Route `GET /MediaSegments/{itemId}` (authenticated, not media): `resolveItemGuid(user, itemId, true)` (with media, because `getItem` reads `markers` only then); anything but `{ kind: 'item' }` → 404 `Item not found`. Markers = `await crowdMarkers(item.id, item.markers ?? [])`. Types = `c.q.list('includeSegmentTypes')`. Answer `{ Items, TotalRecordCount: Items.length, StartIndex: 0 }`.
  - `dto/segments.ts` also exports `hasSegments(markers: Marker[]): boolean` = at least one marker passes `segmentDtos`' keep rule.
  - `mediaSourceDto`: `HasSegments` = `hasSegments(play ? play.info.markers : it.markers ?? [])` (one rule for both paths, so a lone empty or bogus marker never makes the website fetch). Stage 4's `liveMediaSourceDto` (`dto/livetv.ts`) is not touched (it is not built from markers).
  - `playback.ts` (route) is not touched: `mediaSourceDto` already receives `play.info`, and `/MediaSegments` is a new route of its own.

- [ ] **Step 1: Write the failing tests** in `jellyfin-segments.test.ts`. Fixture as `jellyfin-playback.test.ts`: one ffmpeg-made film in library `jfs-movies` (no external ids, so `crowdMarkers` makes no network call), one in `jfs-secret` the viewer can't open; set markers with `db.run('UPDATE items SET markers = ? WHERE id = ?', JSON.stringify([...]), film)`: `{ type: 'intro', startMs: 1000, endMs: 31000 }`, `{ type: 'credits', startMs: 5_000_000, endMs: 5_400_000 }`, `{ type: 'recap', startMs: 0, endMs: 0 }` (empty: dropped), `{ type: 'bogus', startMs: 1, endMs: 2 }`; also `UPDATE items SET content_rating = 'R' WHERE id = film`. Users: `jfs-viewer` (`libraryIds: ['jfs-movies']`, no rating cap; the default token of `get`/`post`) and `jfs-pg` (`libraryIds: ['jfs-movies']`, `maxContentRating: 'PG'`; `pgTok`). `directProfile` as in `jellyfin-playback.test.ts`.

```ts
test('intro and credits become Intro and Outro, with ticks (Android TV: item GUID)', async () => {
  const r = (await get(`/MediaSegments/${g}?includeSegmentTypes=Intro&includeSegmentTypes=Outro,Preview`)).json();
  for (const k of ['Items', 'TotalRecordCount', 'StartIndex']) assert.ok(k in r, k);
  assert.deepEqual(r.Items.map((s: any) => [s.Type, s.StartTicks, s.EndTicks]), [['Intro', 10_000_000, 310_000_000], ['Outro', 50_000_000_000, 54_000_000_000]]);
  for (const k of ['Id', 'ItemId', 'Type', 'StartTicks', 'EndTicks']) assert.ok(k in r.Items[0], k);
  assert.match(r.Items[0].Id, /^[0-9a-f]{32}$/);
  assert.equal(r.Items[0].ItemId, g);
  assert.equal((await get(`/MediaSegments/${g}`)).json().Items[0].Id, r.Items[0].Id); // stable
});
test('the website asks with MediaSource.Id, and only when HasSegments is true (G3)', async () => {
  const ms = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile })).json().MediaSources[0];
  assert.equal(ms.HasSegments, true);
  assert.equal((await get(`/Items/${g}`)).json().MediaSources[0].HasSegments, true);
  assert.deepEqual((await get(`/MediaSegments/${ms.Id}?includeSegmentTypes=intro`)).json().Items.map((s: any) => s.Type), ['Intro']);
});
test('odd markers and filters: dropped, never a 500 (Review Focus 1)', async () => {
  assert.equal((await get(`/MediaSegments/${g}`)).json().TotalRecordCount, 2); // empty recap and bogus type dropped
  assert.deepEqual((await get(`/MediaSegments/${g}?includeSegmentTypes=Commercial`)).json().Items, []);
  db.run('UPDATE items SET markers = ? WHERE id = ?', '[]', film2);
  assert.deepEqual((await get(`/MediaSegments/${toGuid('item', film2)}`)).json().Items, []);
  assert.equal((await get(`/Items/${toGuid('item', film2)}`)).json().MediaSources[0].HasSegments, false);
});
test('hidden, unknown or wrong-kind GUIDs are 404', async () => {
  for (const id of [hg, toGuid('media', hiddenMediaId), 'f'.repeat(32), toGuid('library', 'jfs-movies'), toGuid('view', 'collections'), toGuid('view', 'livetv')])
    assert.equal((await get(`/MediaSegments/${id}`)).statusCode, 404, id);
});
test('a film above the user’s rating is 404 (Review Focus 3)', async () => {
  assert.equal((await get(`/MediaSegments/${g}`, pgTok)).statusCode, 404);
});
test('segmentDtos', () => {
  assert.deepEqual(segmentDtos('x', [{ type: 'credits', startMs: -5, endMs: 10 } as any], ['OUTRO']).map((s) => [s.Type, s.StartTicks]), [['Outro', 0]]);
  assert.equal(hasSegments([{ type: 'intro', startMs: 5, endMs: 5 } as any]), false);
  assert.equal(hasSegments([{ type: 'bogus', startMs: 1, endMs: 2 } as any]), false);
});
```

  (`film2` is a second film in `jfs-movies` with no markers; `hiddenMediaId` is the hidden film's media id, `SELECT id FROM media WHERE item_id = ?`. `toGuid('view', 'collections')` is stage 2's Collections view, a valid GUID of the wrong kind.)
- [ ] **Step 2: Run** `jellyfin-segments.test.ts`. Expected: FAIL (`/MediaSegments` answers the empty stub; `HasSegments` false).
- [ ] **Step 3: Implement** as in Interfaces. Remove the stub from `browse.ts` so only the new route answers.
- [ ] **Step 4: Run** `jellyfin-segments.test.ts`, `jellyfin-playback.test.ts`, `jellyfin-items.test.ts`, `jellyfin-streams.test.ts` and `playback-prefs.test.ts` (the crowd-segment tests of `skipSegments.ts`; no `server/test` file name contains "segment" at the stage-4 head). Expected: PASS. Typecheck.
- [ ] **Step 5: Commit.** `git add server/src/services/jellyfin/dto/segments.ts server/src/routes/jellyfin/segments.ts server/src/routes/jellyfin/index.ts server/src/routes/jellyfin/browse.ts server/src/services/jellyfin/dto/media.ts server/src/services/playback.ts server/test/jellyfin-segments.test.ts && git commit -m "Jellyfin apps: skip intro and credits from Vibe's markers (media segments)"`

---

### Task 2: Trickplay (scrub previews) from Vibe's sheets

Decision (recorded by Task 9): trickplay is **on**. Vibe's sheets are already Jellyfin's format (one JPEG per sheet of `columns × rows` thumbnails, numbered from 0, fixed interval and width), so the Jellyfin answer is a translation of `manifest.json` and a file route; nothing new is generated, and items without sheets (trickplay off, not yet generated, IPTV) simply carry no `Trickplay`. `tiles.m3u8` is not served (no target app reads it), and `Bandwidth` is 0.

**Files:**
- Create: `server/src/services/jellyfin/dto/trickplay.ts`
- Create: `server/src/routes/jellyfin/trickplay.ts`; import it in `server/src/routes/jellyfin/index.ts`
- Modify: `server/src/services/jellyfin/dto/item.ts` (`itemDtos` option `trickplay`)
- Modify: `server/src/routes/jellyfin/browse.ts` (every list route that maps items passes `trickplay` when `Fields` names it) and `server/src/routes/jellyfin/items.ts` (single item: always)
- Test: `server/test/jellyfin-trickplay.test.ts`

**Interfaces:**
- Consumes:
  - `trickplayInfo(mediaId: string, token: string): TrickplayInfo | null` (`{ mediaId, intervalMs, width, height, columns, rows, count, sheets: string[] }`; the sheet URLs are ignored, `sheets.length` is the sheet count) and `sheetPath(mediaId: string, n: number): string | null` (`services/trickplay.ts`, unchanged);
  - stage 3 (merged): `itemDtos(user: User, items: Item[], opts: { full?: boolean } = {}): JfItem[]` (`dto/item.ts`; every route that maps items uses it, in `browse.ts` through the local alias `dtos`);
  - stage 2 Task 11 (merged): `resolveItemGuid` (`dto/item.ts`) for item and media GUIDs (a media GUID moves that media first in `item.media`); `MediaSource.Id = toGuid('media', m.id)`; `vibeIdOf(guid, 'media')` (`ids.ts`).
- Produces:
  - `dto/trickplay.ts`:
    - `trickplayDto(mediaIds: string[]): Record<string, Record<string, { Width: number; Height: number; TileWidth: number; TileHeight: number; ThumbnailCount: number; Interval: number; Bandwidth: number }>> | undefined`: for each media id with a manifest, key `toGuid('media', id)` (must equal `MediaSourceInfo.Id`) → `{ [String(width)]: { Width: width, Height: height, TileWidth: columns, TileHeight: rows, ThumbnailCount: count, Interval: intervalMs, Bandwidth: 0 } }`; `undefined` when no media has one.
    - `mediaIdsByItem(itemIds: string[]): Map<string, string[]>`: one `SELECT id, item_id FROM media WHERE item_id IN (SELECT value FROM json_each(?))` (ids only, for items that already passed the access rules; ordered as `getItem` orders media).
  - `itemDtos(user, items, opts: { full?: boolean; trickplay?: boolean } = {})` (`trickplay` is handled in `itemDtos` and not passed on to `itemDto`): with `trickplay`, sets `dto.Trickplay = trickplayDto(<media ids>)` (left out when undefined). With `full`, media ids come from `it.media`; otherwise from one `mediaIdsByItem` call for the page.
  - `dto/trickplay.ts` also exports `wantsTrickplay(q: JfQuery): boolean` = `q.list('fields').some((f) => f.toLowerCase() === 'trickplay')`.
  - `browse.ts`: drop the local alias `const dtos = (u, items) => itemDtos(u, items)` (stage 3's deferred minor: a pure alias) and call `itemDtos` directly. Every list route that maps items passes `trickplay: wantsTrickplay(c.q)`: `/Items` and `/Users/{userId}/Items` (the `itemsQuery` path; stage 4's series-timer recordings-folder branch maps through `jfRecordings` and is left as it is), both Resume routes, `/Shows/NextUp` (both its list and its `seriesId` form), both `Items/Latest` routes, `/Shows/{seriesId}/Episodes`, `/Items/{itemId}/Similar` (also `/Albums/…` and `/Artists/…/Similar`, the same handler), `/Items/{itemId}/SpecialFeatures`, `/Movies/Recommendations` (each entry's `Items`) and `/Items/{itemId}/Collections`. `/Shows/{seriesId}/Seasons` uses `itemDtos` without the option (seasons have no media). Stage 3's music and playlist lists (`music.ts`, `playlists.ts`) are not changed. (The website's player asks `/Items?Ids=…&Fields=…,Trickplay`; Android TV adds `TRICKPLAY` to `ItemRepository.itemFields` on its list calls, including episode lists for auto-next.) Single item (`items.ts`): `trickplay: true` (Android TV's full item fetch).
  - Route `GET /Videos/{itemId}/Trickplay/{width}/{index}.jpg` (`{ media: true }`, not public; a query token works because it is a `GET` media route, as the website sends `ApiKey`):
    1. `resolveItemGuid(user, itemId, true)` → must be `{ kind: 'item' }` with media, else 404;
    2. media: when `mediaSourceId` is present (even empty), `vibeIdOf(…, 'media')` must resolve and be one of the item's media, else 404 (never "use the first media"); only when it is absent, the first of the item's media with a manifest;
    3. `trickplayInfo(media.id, '')`; 404 when null or when `Number(width) !== manifest.width`;
    4. `index` must match `/^\d+$/` and be `< sheets.length`, else 404; `p = sheetPath(media.id, index)`; 404 when null or the file doesn't exist;
    5. `reply.type('image/jpeg').header('Cache-Control', 'private, max-age=604800')`, return `fs.createReadStream(p)`.
  - The router ranks `{index}.jpg` (rank 1) before `{param}` (rank 2), so this route never collides with `/Videos/{itemId}/hls/{sessionId}/{file}` (literal `Trickplay` vs `hls` anyway).

- [ ] **Step 1: Write the failing tests** in `jellyfin-trickplay.test.ts`. Fixture: films as in Task 1 (`jft-movies` with `film` and `bare`, `jft-secret` with `hiddenFilm`). Write a manifest by hand for `film`'s media (`mid`) and `hiddenFilm`'s: `fs.mkdirSync(path.join(config.dataDir, 'trickplay', mid), { recursive: true })`, `manifest.json` = `{ intervalMs: 10000, width: 320, height: 180, columns: 10, rows: 10, count: 150, sheets: 2, mtime: 0 }`, and files `0.jpg`, `1.jpg` (any bytes, e.g. `Buffer.from([0xff, 0xd8, 0xff, 0xd9])`). `bare` has no manifest. A series `Show` in `jft-movies` with one episode `ep` (`db.insert` as `jellyfin-browse.test.ts`, with a media row; the trickplay code reads only the manifest) and the same manifest written for its media id `epMid`. A `user_data` row with `position_ms: 5000` for the viewer on `film` (so it is in Resume).

```ts
test('the full item carries Trickplay keyed by MediaSource.Id', async () => {
  const it = (await get(`/Items/${g}`)).json();
  const ms = it.MediaSources[0].Id;
  const info = it.Trickplay[ms]['320'];
  for (const k of ['Width', 'Height', 'TileWidth', 'TileHeight', 'ThumbnailCount', 'Interval', 'Bandwidth']) assert.ok(k in info, k);
  assert.deepEqual(info, { Width: 320, Height: 180, TileWidth: 10, TileHeight: 10, ThumbnailCount: 150, Interval: 10000, Bandwidth: 0 });
  assert.equal((await get(`/Items/${toGuid('item', bare)}`)).json().Trickplay, undefined);
});
test('lists carry it only when Fields asks', async () => {
  assert.equal((await get(`/Items?Ids=${g}`)).json().Items[0].Trickplay, undefined);
  assert.ok((await get(`/Items?Ids=${g}&Fields=Chapters,Trickplay`)).json().Items[0].Trickplay[toGuid('media', mid)]);
  const eps = (await get(`/Shows/${toGuid('item', show)}/Episodes?Fields=Trickplay`)).json().Items; // Android TV auto-next
  assert.ok(eps[0].Trickplay[toGuid('media', epMid)]);
  assert.ok((await get('/UserItems/Resume?Fields=TRICKPLAY')).json().Items.find((i: any) => i.Id === g).Trickplay);
});
test('tiles: header token (Android TV) and ApiKey in the address (website)', async () => {
  const a = await get(`/Videos/${g}/Trickplay/320/1.jpg?MediaSourceId=${toGuid('media', mid)}`);
  assert.equal(a.statusCode, 200);
  assert.match(String(a.headers['content-type']), /image\/jpeg/);
  assert.equal(a.headers['cache-control'], 'private, max-age=604800');
  const b = await app.inject(`/jellyfin/Videos/${g}/Trickplay/320/0.jpg?ApiKey=${tok}`);
  assert.equal(b.statusCode, 200);
  assert.equal((await app.inject(`/jellyfin/Videos/${g}/Trickplay/320/0.jpg`)).statusCode, 401);
});
test('requests that do not fit are 404, never another file (Review Focus 2)', async () => {
  for (const u of [`/Videos/${g}/Trickplay/320/2.jpg`, `/Videos/${g}/Trickplay/320/-1.jpg`, `/Videos/${g}/Trickplay/320/x.jpg`,
    `/Videos/${g}/Trickplay/480/0.jpg`, `/Videos/${g}/Trickplay/320/..%2F..%2Fmanifest.jpg`,
    `/Videos/${g}/Trickplay/320/0.jpg?MediaSourceId=${toGuid('media', hiddenMid)}`, `/Videos/${g}/Trickplay/320/0.jpg?MediaSourceId=${'f'.repeat(32)}`,
    `/Videos/${g}/Trickplay/320/0.jpg?MediaSourceId=nonsense`, `/Videos/${toGuid('item', bare)}/Trickplay/320/0.jpg`,
    `/Videos/${toGuid('item', hiddenFilm)}/Trickplay/320/0.jpg`, `/Videos/${'f'.repeat(32)}/Trickplay/320/0.jpg`])
    assert.equal((await get(u)).statusCode, 404, u);
});
test('a media GUID in the path works like the item GUID', async () => {
  assert.equal((await get(`/Videos/${toGuid('media', mid)}/Trickplay/320/0.jpg`)).statusCode, 200);
});
```

- [ ] **Step 2: Run** `jellyfin-trickplay.test.ts`. Expected: FAIL (no `Trickplay` field; the tile route is 404).
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run** `jellyfin-trickplay.test.ts`, `jellyfin-items.test.ts`, `jellyfin-browse.test.ts`, `jellyfin-collections.test.ts`, `jellyfin-itempage.test.ts`, `jellyfin-router.test.ts`, `jellyfin-artists.test.ts` and `jellyfin-music-query.test.ts` (Similar and the lists that lost the `dtos` alias), `jellyfin-livetv-recordings.test.ts` (the recordings-folder branch of `/Items`) and `qa-lifecycle.test.ts` (trickplay settings; no `server/test/trickplay*.test.ts` exists at the stage-4 head). Expected: PASS. Typecheck.
- [ ] **Step 5: Commit.** `git add server/src/services/jellyfin/dto/trickplay.ts server/src/routes/jellyfin/trickplay.ts server/src/routes/jellyfin/index.ts server/src/services/jellyfin/dto/item.ts server/src/routes/jellyfin/browse.ts server/src/routes/jellyfin/items.ts server/test/jellyfin-trickplay.test.ts && git commit -m "Jellyfin apps: scrub previews from Vibe's trickplay sheets"`

---

### Task 3: Search: the People row, excluded types, the Live TV rows and `/Search/Hints`

**Files:**
- Create: `server/src/services/jellyfin/search.ts`
- Modify: `server/src/services/jellyfin/query.ts` (`searchPersons`, `excludeItemTypes`, `soleType`, `jfTypeFilter`)
- Modify: `server/src/routes/jellyfin/browse.ts` (`/Items` dispatch, `/Persons` through `searchPersons`, `/Search/Hints`)
- Modify: `server/src/services/jellyfin/livetv.ts` (`ProgramQuery.search`)
- Test: `server/test/jellyfin-search.test.ts`

**Interfaces:**
- Consumes:
  - `searchItems(user, q, limit)` (`services/items.ts`; ranks by title, matches cast and track artists; applies `accessClause` but **not** the collection rule);
  - stage 2 Task 8 (merged): `visibleCollections(user, libraryId?)` in `services/jellyfin/query.ts` (returns `Item[]`, sorted by `sort_title`); `itemsQuery` already applies the same rule in SQL, so `/Items?searchTerm` needs nothing new for collections; `resolveItemGuid` (`dto/item.ts`);
  - stage 3 (merged): `itemDtos(user, items, opts?)` and `nameItemDto(kind, name, type?)` (`dto/item.ts`); `itemsQuery`'s `MediaTypes` handling (`Audio`, `Video` → `movie,episode,video`, `Photo`; intersected with `IncludeItemTypes`);
  - stage 4 (merged): `liveTvAllowed(user)`, `jfChannels(user, q)`, `queryPrograms(user, q: ProgramQuery)` and `ProgramQuery` (`services/jellyfin/livetv.ts`); `channelDto(c, { currentProgram? })` and `programDto(p, ch, { images?, timer? })` (`services/jellyfin/dto/livetv.ts`); `activeTimersForPrograms(user, programIds)` (`services/dvr.ts`, as `items.ts` and `routes/jellyfin/livetv.ts` already import it); the Live TV test fixture `liveFixture` (`server/test/fixtures/jellyfin/live.ts`);
  - the module-private `TYPES` map (Jellyfin type name → Vibe types, built from `KIND`) in `query.ts`; it has no `TvChannel` or `LiveTvProgram` entry, so those names are ignored in `ExcludeItemTypes` and handled only by `soleType` dispatch.
- Produces:
  - `query.ts`:
    - `searchPersons(user: User, term: string, page: { startIndex: number; limit: number }): { names: string[]; total: number }`: the stage-1 `/Persons` logic (in `browse.ts` at the stage-4 head, unchanged by stages 2–4: `queryWhere` over `item_people`, then `SELECT DISTINCT name FROM item_people …`) moved here (titles the user can see with a matching person, at most 500 titles; then their distinct matching names, ordered by name), paged; `total` = number of distinct names. Empty `term` → `{ names: [], total: 0 }`.
    - `soleType(q: JfQuery): string | null`: the lower-cased single entry of `includeItemTypes` when exactly one is given, else null.
    - `itemsQuery`: `ExcludeItemTypes` mapped through `TYPES`; when `types` is set they are removed from it (an empty result → empty page); otherwise one extra condition `i.type NOT IN (SELECT value FROM json_each(?))`. (Android TV's "Videos" row sends `mediaTypes=Video&excludeItemTypes=Movie,Episode,TvChannel`, which now gives only `video` items.)
  - `services/jellyfin/livetv.ts`: `ProgramQuery` gains `search?: string` → `AND p.title LIKE ? ESCAPE '\'` (`%term%`, with `\`, `%`, `_` escaped).
  - `services/jellyfin/search.ts`:
    - `jfTypeFilter(q: JfQuery): { include?: ItemType[]; exclude: ItemType[] } | null` (exported): the single place that maps `IncludeItemTypes`, `ExcludeItemTypes` and `MediaTypes` through the module-private `TYPES` / `MEDIA_TYPES` maps; `null` means the filters leave nothing (empty result). `itemsQuery` and `search.ts`'s `searchHints` both use it, so `TYPES` stays unexported and is never copied.
    - `personItems(user: User, q: JfQuery): { Items: JfItem[]; TotalRecordCount: number; StartIndex: number }`: `searchPersons(user, q.get('searchTerm') ?? '', page)` → `nameItemDto('person', name)` each.
    - `channelItems(user: User, q: JfQuery)`: same shape; empty unless `liveTvAllowed(user)`; all of `jfChannels(user, { startIndex: 0, descending: false, favoritesFirst: false, currentProgram: false, flags: {} }).items`, kept when the name contains `searchTerm` (case-insensitive; no term keeps all), then paged → `channelDto`.
    - `programItems(user: User, q: JfQuery)`: same shape; empty unless `liveTvAllowed(user)` and a non-empty `searchTerm`; `queryPrograms(user, { search: term, minEndDate: new Date().toISOString(), flags: {}, startIndex, limit, sortByName: false, descending: false, withTotal: true })` → `programDto(row.program, row.channel, { timer })` with `timer` from one `activeTimersForPrograms` call.
    - `searchHints(user: User, q: JfQuery): { SearchHints: Record<string, unknown>[]; TotalRecordCount: number }`:
      1. `term` = `searchTerm` trimmed; empty → `{ SearchHints: [], TotalRecordCount: 0 }`.
      2. `items` = `searchItems(user, term, 200)`, minus collections whose id is not in `visibleCollections(user)`, filtered by `IncludeItemTypes` / `ExcludeItemTypes` / `MediaTypes` (through `jfTypeFilter` from `query.ts`) and a library `ParentId` (`resolveItemGuid` → `{ kind: 'library', lib }` → keep items whose `libraryId` is `lib.id`; a `ParentId` that is not a library the user may open, including stage 2's Collections `view` GUID, → no items and no people, i.e. the empty result). The type filter runs after the 200-row cap, so a narrow type in a huge match set can miss some matches; accepted (the apps search with `/Items`, which filters in SQL) and recorded by Task 9.
      3. People: when `IncludePeople` is not `false`, `IncludeItemTypes` is empty or names `Person`, and `ExcludeItemTypes` doesn't name `Person`: `searchPersons(user, term, { startIndex: 0, limit: 50 }).names`, after the items.
      4. Page with `StartIndex` (≥ 0) and `Limit` (default 20, 1–100); `TotalRecordCount` = items + people before paging.
      5. Item hint (from `itemDtos(user, page)`): `{ Id, ItemId: Id, Name, MatchedTerm: term, Type, IsFolder, MediaType, RunTimeTicks, ProductionYear, IndexNumber, ParentIndexNumber, PrimaryImageTag: ImageTags.Primary ?? null, ThumbImageTag: ImageTags.Thumb ?? null, BackdropImageTag: BackdropImageTags[0] ?? null, Series: SeriesName ?? null, Album: Album ?? null, AlbumId: AlbumId ?? null, AlbumArtist: AlbumArtist ?? null, Artists: Artists ?? [], PrimaryImageAspectRatio }`. Person hint: `{ Id: toGuid('person', name), ItemId: <same>, Name: name, MatchedTerm: term, Type: 'Person', IsFolder: false, MediaType: 'Unknown', Artists: [] }`.
  - `browse.ts`:
    - `/Items` (both paths): after stage 4's series-timer `parentId` branch (unchanged), `soleType(c.q)` `person` → `personItems`; `tvchannel` → `channelItems`; `livetvprogram` → `programItems`; otherwise as before.
    - `/Persons`: `searchPersons` with `StartIndex` and `Limit` (default 100, 1–500).
    - `GET /Search/Hints` → `searchHints` (12.4 has no per-user form).

- [ ] **Step 1: Write the failing tests** in `jellyfin-search.test.ts`. Fixture (`db.insert` as `jellyfin-browse.test.ts`; each person goes in both the item's `people` JSON, which `searchItems` reads, and an `item_people` row, which `searchPersons` reads): library `jfq-lib` (viewer allowed) with movie `Alpha Film` (person `Ann Lee`), show `Alpha Show` (person `Anna Ray`), video `Alpha Clip` (`type: 'video'`, no parent); library `jfq-secret` (not allowed) with movie `Alpha Secret` (person `Hidden Person`); collection `Alpha Set` with only `Alpha Secret` as member (`createContainer('collection', 'Alpha Set', null, [secretId])`); in `jfq-lib` also movie `Beta Rated` (`content_rating: 'R'`, person `Rex Only`) and movie `Beta Gore` (`genres: ['Gore']`, person `Gina Gore`). Live TV: `const fx = await liveFixture(app, 'jfq')` (`server/test/fixtures/jellyfin/live.ts`, after `buildApp`), whose channels include `One`, `Radio One`, `Two`, `Two HD` and the hidden-category `Secret` (its programme `Secret Show` is hidden too), and whose programme `Evening News` is on now. Users and tokens (the fixture's own users have no `libraryIds`, which means every library, so they are not used for item searches):
  - `jfq-viewer`: `createUser` with `libraryIds: ['jfq-lib']`, `allowLiveTv: true`, token on device `jfq-1`; this is the default token of `get`;
  - `jfq-pg`: `libraryIds: ['jfq-lib']`, `maxContentRating: 'PG'`, `blockedTags: ['Gore']`, token on device `jfq-2` (`pgTok`);
  - `noLiveTok = fx.tok.noLive`.

```ts
test('the People row (Android TV): includeItemTypes=Person', async () => {
  const r = (await get('/Items?searchTerm=ann&includeItemTypes=Person&recursive=true&limit=25')).json();
  assert.deepEqual(r.Items.map((i: any) => [i.Name, i.Type]), [['Ann Lee', 'Person'], ['Anna Ray', 'Person']]);
  assert.deepEqual((await get('/Items?searchTerm=hidden&includeItemTypes=Person')).json().Items, []);
});
test('the Videos row: mediaTypes=Video minus Movie, Episode, TvChannel', async () => {
  const r = (await get('/Items?searchTerm=alpha&mediaTypes=Video&excludeItemTypes=Movie,Episode,TvChannel&recursive=true')).json();
  assert.deepEqual(r.Items.map((i: any) => i.Name), ['Alpha Clip']);
  assert.deepEqual((await get('/Items?searchTerm=alpha&includeItemTypes=Movie&excludeItemTypes=Movie')).json().Items, []);
});
test('Live TV rows: channels and programmes, only with Live TV', async () => {
  const ch = (await get('/Items?searchTerm=one&includeItemTypes=TvChannel')).json().Items;
  assert.deepEqual([ch.map((i: any) => i.Name).sort(), [...new Set(ch.map((i: any) => i.Type))]], [['One', 'Radio One'], ['TvChannel']]);
  assert.deepEqual((await get('/Items?searchTerm=evening&includeItemTypes=LiveTvProgram')).json().Items.map((i: any) => i.Name), ['Evening News']);
  assert.deepEqual((await get('/Items?searchTerm=secret&includeItemTypes=TvChannel')).json().Items, []); // hidden category
  assert.deepEqual((await get('/Items?searchTerm=one&includeItemTypes=TvChannel', noLiveTok)).json().Items, []);
});
test('/Search/Hints: shape, people, types, paging', async () => {
  const r = (await get('/Search/Hints?searchTerm=alpha')).json();
  for (const k of ['SearchHints', 'TotalRecordCount']) assert.ok(k in r, k);
  for (const k of ['Id', 'ItemId', 'Name', 'Type', 'MediaType', 'Artists']) assert.ok(k in r.SearchHints[0], k);
  assert.deepEqual(r.SearchHints.map((h: any) => h.Name).sort(), ['Alpha Clip', 'Alpha Film', 'Alpha Show']);
  assert.deepEqual((await get('/Search/Hints?searchTerm=ann')).json().SearchHints.map((h: any) => [h.Name, h.Type]),
    [['Alpha Film', 'Movie'], ['Alpha Show', 'Series'], ['Ann Lee', 'Person'], ['Anna Ray', 'Person']]); // items (searchItems' order), then people
  assert.deepEqual((await get('/Search/Hints?searchTerm=ann&includePeople=false')).json().SearchHints.map((h: any) => h.Type), ['Movie', 'Series']);
  assert.deepEqual((await get('/Search/Hints?searchTerm=alpha&includeItemTypes=Series')).json().SearchHints.map((h: any) => h.Name), ['Alpha Show']);
  const p = (await get('/Search/Hints?searchTerm=alpha&startIndex=1&limit=1')).json();
  assert.equal(p.SearchHints.length, 1);
  assert.equal(p.TotalRecordCount, 3);
  assert.deepEqual((await get('/Search/Hints?searchTerm=')).json(), { SearchHints: [], TotalRecordCount: 0 });
  assert.deepEqual((await get(`/Search/Hints?searchTerm=ann&ParentId=${toGuid('library', 'jfq-secret')}`)).json(), { SearchHints: [], TotalRecordCount: 0 });
});
test('nothing hidden leaks through any search (Review Focus 3)', async () => {
  for (const u of ['/Search/Hints?searchTerm=secret', '/Search/Hints?searchTerm=alpha%20set', '/Search/Hints?searchTerm=hidden',
    '/Items?searchTerm=alpha%20set&includeItemTypes=BoxSet&recursive=true', '/Items?searchTerm=secret&recursive=true',
    '/Items?searchTerm=hidden&includeItemTypes=Person', '/Persons?searchTerm=hidden']) {
    const body = JSON.stringify((await get(u)).json());
    for (const bad of ['Alpha Secret', 'Alpha Set', 'Hidden Person']) assert.ok(!body.includes(bad), `${u}: ${bad}`);
  }
});
test('rating limits and blocked tags hold in every search (Review Focus 3)', async () => {
  // The viewer (no limits) sees both, so the PG user's empty answers are the rules at work.
  assert.deepEqual((await get('/Search/Hints?searchTerm=beta')).json().SearchHints.map((h: any) => h.Name).sort(), ['Beta Gore', 'Beta Rated']);
  for (const u of ['/Search/Hints?searchTerm=beta', '/Search/Hints?searchTerm=rex', '/Search/Hints?searchTerm=gina',
    '/Items?searchTerm=beta&recursive=true', '/Items?searchTerm=rex&includeItemTypes=Person', '/Items?searchTerm=gina&includeItemTypes=Person',
    '/Persons?searchTerm=rex', '/Persons?searchTerm=gina']) {
    const body = JSON.stringify((await get(u, pgTok)).json());
    for (const bad of ['Beta Rated', 'Beta Gore', 'Rex Only', 'Gina Gore']) assert.ok(!body.includes(bad), `${u}: ${bad}`);
  }
});
test('/Persons pages (Review Focus 5)', async () => {
  const r = (await get('/Persons?searchTerm=ann&startIndex=1&limit=1')).json();
  assert.deepEqual([r.Items.map((i: any) => i.Name), r.TotalRecordCount, r.StartIndex], [['Anna Ray'], 2, 1]);
  assert.deepEqual((await get('/Persons?searchTerm=ann&startIndex=9')).json().Items, []);
});
```

- [ ] **Step 2: Run** `jellyfin-search.test.ts`. Expected: FAIL (Person row empty, Videos row has movies, Live TV rows empty, `/Search/Hints` 404).
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run** `jellyfin-search.test.ts`, `jellyfin-browse.test.ts`, `jellyfin-collections.test.ts`, `jellyfin-music-query.test.ts`, `jellyfin-livetv-programs.test.ts` and `jellyfin-livetv-channels.test.ts`. Expected: PASS. Typecheck.
- [ ] **Step 5: Commit.** `git add server/src/services/jellyfin/search.ts server/src/services/jellyfin/query.ts server/src/routes/jellyfin/browse.ts server/src/services/jellyfin/livetv.ts server/test/jellyfin-search.test.ts && git commit -m "Jellyfin apps: search people, videos and Live TV, and /Search/Hints"`

---

### Task 4: Filters, studios, years and ratings; Resume and Next Up paging

**Files:**
- Modify: `server/src/services/jellyfin/query.ts`
- Modify: `server/src/routes/jellyfin/browse.ts`
- Test: `server/test/jellyfin-filters.test.ts` (filters, studios and the Resume / Next Up paging, each with its own users and libraries)

**Interfaces:**
- Consumes: `accessClause(user, alias)`, `genres(user, libraryId?)`, `continueWatching(user, limit)` (capped at 100), `nextUp(user, limit)` (`services/items.ts`); stage 3 Task 2's `itemsQuery` additions (several `GenreIds` / `Genres` → one `json_each … IN` condition; `extra` conditions are AND-ed); `nameItemDto`; `TYPES`.
- Produces (`query.ts`):
  - `nameList(q: JfQuery, name: string): string[]`: `q.list(name)` with each value also split on `|` (the website joins `Genres`, `OfficialRatings` and `Tags` with `|`; the Kotlin SDK with `,`), trimmed, empties dropped. It replaces stage 3's inline `q.list('genres').flatMap((g) => g.split('|'))` in `itemsQuery` (same result, one rule). `Studios` uses it too, so a studio whose name has a comma ("Small, Co") can't be asked for by name; accepted, because the website filters studios by `StudioIds` (GUIDs) and Task 9 records it (changing `JfQuery` to keep unsplit values isn't worth it).
  - `libraryScope(user: User, q: JfQuery): { libraryId?: string; types?: ItemType[]; none: boolean }`: `ParentId` as a library the user may open (`resolveItemGuid` → `{ kind: 'library' }`; `none: true` for any other `ParentId`, including stage 2's Collections `view` GUID), `IncludeItemTypes` through `TYPES`.
  - `filterValues(user: User, s: { libraryId?: string; types?: ItemType[] }): { genres: string[]; years: number[]; ratings: string[] }`: `genres(user, libraryId)`; `SELECT DISTINCT i.year … WHERE <accessClause(user)> AND i.year IS NOT NULL [AND i.library_id = ?] [AND i.type IN (SELECT value FROM json_each(?))] ORDER BY i.year DESC`; the same for `i.content_rating` (non-empty) `ORDER BY i.content_rating`.
  - `visibleStudios(user: User, s: { libraryId?: string; types?: ItemType[]; search?: string }): string[]`: `SELECT DISTINCT j.value FROM items i, json_each(i.studios) j WHERE <accessClause(user)> …` (library, types, `j.value LIKE %search%` with escaping), `ORDER BY j.value`.
  - `itemsQuery` additions (as `extra` conditions, each list bound as one JSON parameter):
    - `Genres` read with `nameList` (stage 3's multi-genre condition keeps working);
    - `Years` (all values, integers only) → `i.year IN (…)`; stage 1's first-value `year` is dropped;
    - `OfficialRatings` (`nameList`) → `i.content_rating IN (…)`;
    - `StudioIds` (studio GUIDs → names through `vibeIdOf(…, 'studio')`) and `Studios` (`nameList`) → `EXISTS (SELECT 1 FROM json_each(i.studios) s WHERE s.value IN (…))`; a list that is given but resolves to nothing → empty page.
- Produces (`browse.ts`; the first three replace answers that are already there at the stage-4 head: `/Items/Filters` = `{ Genres: genres(user), Years: [], OfficialRatings: [], Tags: [] }` and `/Items/Filters2` = `{ Genres: [{ Name, Id }], Tags: [] }`, both ignoring `ParentId`, and the `/Studios` stub `noItems`):
  - `GET /Items/Filters` → `{ Genres, Years, OfficialRatings, Tags: [] }` from `filterValues(libraryScope(...))`; with `none` → all four `[]`.
  - `GET /Items/Filters2` → `{ Genres: genres.map((g) => ({ Name: g, Id: toGuid('genre', g) })), Tags: [], AudioLanguages: [], SubtitleLanguages: [] }`, scoped the same way.
  - `GET /Studios` → `{ Items: nameItemDto('studio', s), TotalRecordCount, StartIndex }` from `visibleStudios` (`SearchTerm`, `ParentId`, `IncludeItemTypes`), paged with `StartIndex` and `Limit` (no limit = all; `Limit` clamped 0–500).
  - Resume (`/UserItems/Resume`, `/Users/{userId}/Items/Resume`, browse.ts's `resume`; keep its existing "`MediaTypes` all `Audio` → empty" rule) and Next Up (`/Shows/NextUp` without `seriesId`) (deferred minor 4; at HEAD both still call `fn(user, toInt(Limit, 20, 1, 100))` and then slice from `StartIndex`, so any page after the first comes out short or empty): `start` = `StartIndex` (≥ 0), `lim` = `Limit` (default 20, 0–100); `found` = `fn(user, Math.min(start + lim + 1, 100))`; `Items` = `found.slice(start, start + lim)`; `TotalRecordCount` = `found.length` (one more than the page when there is more).
  - Not added (Task 9 records it): `GET /Years` (no target app calls it; the website reads `Years` from `/Items/Filters`); `Genres` by `IncludeItemTypes`; `Tags`, `AudioLanguages` and `SubtitleLanguages` stay `[]`.

- [ ] **Step 1: Write the failing tests** in `jellyfin-filters.test.ts`. Fixture (`db.insert` as `jellyfin-browse.test.ts`):
  - library `jff-m` (movies): `A` (2019, `PG`, genres `["Drama"]`, studios `["Big Studio"]`), `B` (2021, `R`, `["Action"]`, `["Small, Co"]`), `C` (2020, `PG`, `["Action","Drama"]`, `[]`), `D` (2018, `PG`, `["Gore"]`, `["Gore Inc"]`);
  - library `jff-x` (no test user may open it) with `X` (1999, `NC-17`, `["Horror"]`, `["Secret Studio"]`);
  - library `jff-r` with movies `R1`, `R2`, `R3`, each with a `user_data` row for `jff-res` with `position_ms` 1000, 2000, 3000 (resumable) and no series;
  - users: `jff-viewer` (`libraryIds: ['jff-m']`; the default token of `get`), `jff-pg` (`libraryIds: ['jff-m']`, `maxContentRating: 'PG'`, `blockedTags: ['Gore']`; `pgTok`), `jff-res` (`libraryIds: ['jff-r']`; `resTok`). Resume paging lives here, not in `jellyfin-browse.test.ts`, whose `limited` user already has a resumable episode and whose earlier assertions would change with more movies.

```ts
const L = toGuid('library', 'jff-m');
test('Filters: genres, years and ratings of this library only', async () => {
  const f = (await get(`/Items/Filters?ParentId=${L}&IncludeItemTypes=Movie`)).json();
  for (const k of ['Genres', 'Tags', 'OfficialRatings', 'Years']) assert.ok(k in f, k);
  assert.deepEqual(f, { Genres: ['Action', 'Drama', 'Gore'], Years: [2021, 2020, 2019, 2018], OfficialRatings: ['PG', 'R'], Tags: [] });
  assert.deepEqual((await get('/Items/Filters')).json().Years, [2021, 2020, 2019, 2018]); // never 1999
  const f2 = (await get(`/Items/Filters2?ParentId=${L}`)).json();
  for (const k of ['Genres', 'Tags', 'AudioLanguages', 'SubtitleLanguages']) assert.ok(k in f2, k);
  assert.deepEqual(f2.Genres.map((x: any) => x.Name), ['Action', 'Drama', 'Gore']);
  assert.deepEqual((await get(`/Items/Filters?ParentId=${toGuid('library', 'jff-x')}`)).json(), { Genres: [], Years: [], OfficialRatings: [], Tags: [] });
});
test('rating limit and blocked tag: no R, no 2021 (R only), no Gore, no studios of hidden titles (Review Focus 3)', async () => {
  assert.deepEqual((await get(`/Items/Filters?ParentId=${L}`, pgTok)).json(), { Genres: ['Action', 'Drama'], Years: [2020, 2019], OfficialRatings: ['PG'], Tags: [] });
  assert.deepEqual((await get(`/Items/Filters2?ParentId=${L}`, pgTok)).json().Genres.map((x: any) => x.Name), ['Action', 'Drama']);
  assert.deepEqual((await get('/Studios', pgTok)).json().Items.map((x: any) => x.Name), ['Big Studio']);
});
test('the website filter dialog: | lists, every year, ratings, studios', async () => {
  const q = (s: string) => get(`/Items?ParentId=${L}&IncludeItemTypes=Movie&Recursive=true&SortBy=SortName&${s}`);
  assert.deepEqual(names((await q('Genres=Drama|Action')).json()), ['A', 'B', 'C']);
  assert.deepEqual(names((await q('Years=2019,2020')).json()), ['A', 'C']);
  assert.deepEqual(names((await q('OfficialRatings=R')).json()), ['B']);
  assert.deepEqual(names((await q(`StudioIds=${toGuid('studio', 'Small, Co')}`)).json()), ['B']);
  assert.equal((await q(`StudioIds=${'f'.repeat(32)}`)).json().TotalRecordCount, 0);
});
test('Studios: visible ones only, searchable and paged', async () => {
  const s = (await get('/Studios')).json();
  assert.deepEqual(s.Items.map((x: any) => [x.Name, x.Type]), [['Big Studio', 'Studio'], ['Gore Inc', 'Studio'], ['Small, Co', 'Studio']]);
  assert.deepEqual((await get('/Studios?SearchTerm=big')).json().Items.map((x: any) => x.Name), ['Big Studio']);
  const p = (await get('/Studios?StartIndex=5&Limit=1')).json();
  assert.deepEqual([p.Items, p.TotalRecordCount], [[], 3]);
});
test('Resume and Next Up page past the first page (Review Focus 5)', async () => {
  const p1 = (await get('/UserItems/Resume?StartIndex=1&Limit=1', resTok)).json();
  assert.deepEqual([p1.Items.length, p1.StartIndex, p1.TotalRecordCount], [1, 1, 3]);
  const end = (await get('/UserItems/Resume?StartIndex=3&Limit=1', resTok)).json();
  assert.deepEqual([end.Items, end.TotalRecordCount], [[], 3]);
  for (const l of ['0', '-1']) assert.equal((await get(`/UserItems/Resume?Limit=${l}`, resTok)).statusCode, 200, l);
  assert.equal((await get('/Shows/NextUp?StartIndex=50&Limit=10', resTok)).json().Items.length, 0);
});
```

- [ ] **Step 2: Run** `jellyfin-filters.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run** `jellyfin-filters.test.ts`, `jellyfin-browse.test.ts`, `jellyfin-search.test.ts`, `jellyfin-music-query.test.ts`, `jellyfin-collections.test.ts`, `jellyfin-itempage.test.ts`. Expected: PASS. Typecheck.
- [ ] **Step 5: Commit.** `git add server/src/services/jellyfin/query.ts server/src/routes/jellyfin/browse.ts server/test/jellyfin-filters.test.ts && git commit -m "Jellyfin apps: filters per library, studios, years and ratings, and Resume and Next Up paging"`

---

### Task 5: Audio passthrough: transcode the video, keep the audio copy

Today every would-be remux becomes a full transcode for Jellyfin apps (`fullTimeline`, `startPlayback`), and the transcode re-encodes the audio, so surround audio loses passthrough (decisions.md, 2026-12-20). The fix keeps the audio copy when the remux is upgraded, but only for codecs the app plays inside HLS, which is the rule Jellyfin itself uses: its HLS `TranscodingProfile`'s `AudioCodec` list. In the real profiles that is AC-3 and E-AC-3 (Android TV: `aac,ac3,eac3,mp3`; Swiftfin: `aac,ac3,alac,eac3,flac`); neither lists TrueHD, so TrueHD is still re-encoded, as in Jellyfin. On Android TV, which direct-plays MKV, the upgrade is mostly reached through a non-default audio track or Dolby Vision profile 7; on Swiftfin (no MKV direct play) through every MKV.

**Files:**
- Modify: `shared/src/types.ts` (`PlaybackRequest.keepAudioCodecs`, in the internal block next to `fullTimeline`), then `node scripts/sync-types.mjs` (updates `apps/mobile/src/api/types.ts`)
- Modify: `server/src/services/playback.ts` (`decide`, `resolvePlan`, `playbackPlanKey`)
- Modify: `server/src/services/jellyfin/deviceProfile.ts` (`hlsAudioCodecs`)
- Modify: `server/src/routes/jellyfin/playback.ts`
- Test: `server/test/decide.test.ts`, `server/test/jellyfin-playback.test.ts`, `server/test/jellyfin-profile.test.ts`

**Interfaces:**
- Consumes: `decide(media, profile, opts)`; `resolvePlan`; `startPlayback`'s `fullTimeline` upgrade (`services/playback.ts`, "if (req.fullTimeline && plan.decision.method === 'remux')"); stage 2 Task 11's PlaybackInfo route as merged (`playbackInfo` in `routes/jellyfin/playback.ts`: `jfProfile` from the body, the `try`/`catch` that turns a `toVibeProfile` throw into 400 `Invalid DeviceProfile`, Jellyfin stream positions through `jfStreamIndex`, and the `PlaybackRequest` literal that sets `fullTimeline: true`, `forceTranscode` when `EnableDirectPlay` and `EnableDirectStream` are both false, else `noDirectPlay` when only `EnableDirectPlay` is false); `externalSubtitleFormats(dp)` (stage 2, `deviceProfile.ts`) as the model for a never-throwing reader of the client's JSON (stage 4's `liveCapabilitiesOf(dp)` is a second one); the module-private `codecName` there. As merged by stages 3–4: `toVibeProfile(jfProfile, { maxStreamingBitrate, maxAudioChannels, client, media })` returns `{ profile, subtitleFormats }`; `playbackInfo` hands a channel GUID to stage 4's `livePlaybackInfo` before any of this (Live TV never gets `keepAudioCodecs`), and stage 3's `/Audio/{id}/universal` builds its own request (`universalRequest`, audio only, so `isAudioOnly` keeps it re-encoding as before); neither is changed.
- Produces:
  - `shared/src/types.ts`, in the `PlaybackRequest` block that holds `fullTimeline` and `noDirectPlay`: `keepAudioCodecs?: string[]` with the doc comment "Jellyfin apps: audio codecs the client plays inside Vibe's HLS. When the video must be encoded only because of `forceTranscode` (the full-timeline upgrade of a remux), an audio track whose codec is listed and which the client can play is still copied."
  - `decide` opts gain `keepAudioCodecs?: string[]`. With `keep = !!opts.audio && (opts.keepAudioCodecs ?? []).map(norm).includes(norm(opts.audio.codec))`, the final transcode return uses `audioCopy = audioOk && (!opts.forceTranscode || keep) && !opts.isAudioOnly`. The `noCopy` re-plan then leaves a kept copy alone. The Dolby Vision fallback return stays as it is: it sits inside the `!opts.forceTranscode` branch, so `keep` can never apply there. Nothing else in `decide` changes.
  - `resolvePlan` passes `keepAudioCodecs: req.keepAudioCodecs` into `decideOpts`; `playbackPlanKey` gains `ka: req.keepAudioCodecs ?? null`.
  - `startPlayback` is unchanged: its upgrade already passes `{ ...req, forceTranscode: true }`, which carries `keepAudioCodecs`.
  - `deviceProfile.ts`: `hlsAudioCodecs(dp: JfDeviceProfile | undefined): string[]`: the lower-cased, `codecName`-normalised `AudioCodec` entries of the first `TranscodingProfiles` entry with `Type` `Video` and `Protocol` `hls`; `[]` when there is none or the shape is wrong (never throws: a non-array, a non-object entry or a non-string field gives `[]` / is skipped).
  - `routes/jellyfin/playback.ts`: in the `PlaybackRequest` literal, `keepAudioCodecs: hlsAudioCodecs(jfProfile)` (computed after `toVibeProfile` has accepted the profile) only when the request does **not** set `forceTranscode` (an app that sent `EnableDirectPlay: false` and `EnableDirectStream: false` is retrying, possibly because of the audio, so it gets re-encoded audio as before) and the list is non-empty.
  - Vibe's own apps never send `keepAudioCodecs`, so their decisions, plan keys and transcodes are unchanged.

- [ ] **Step 1: Write the failing tests.**
  - `decide.test.ts`:

```ts
test('forced transcode keeps an audio copy only for a listed codec the device plays', () => {
  const eac3 = { ...aac, codec: 'eac3', channels: 6 };
  const prof = { containers: ['mp4'], audioCodecs: ['aac', 'eac3'] };
  const mkv = media({ container: 'mkv' });
  const kept = decide(mkv, prof, { ...base, audio: eac3, forceTranscode: true, keepAudioCodecs: ['eac3'] });
  assert.deepEqual([kept.method, kept.videoCopy, kept.audioCopy], ['transcode', false, true]);
  assert.equal(kept.audio?.delivery, 'copy');
  assert.equal(decide(mkv, prof, { ...base, audio: eac3, forceTranscode: true }).audioCopy, false); // Vibe's own forced transcode: unchanged
  assert.equal(decide(mkv, prof, { ...base, audio: eac3, forceTranscode: true, keepAudioCodecs: ['aac'] }).audioCopy, false);
  assert.equal(decide(mkv, { containers: ['mp4'], audioCodecs: ['aac'] }, { ...base, audio: eac3, forceTranscode: true, keepAudioCodecs: ['eac3'] }).audioCopy, false);
  assert.equal(decide(mkv, prof, { ...base, audio: eac3, keepAudioCodecs: ['eac3'] }).method, 'remux'); // no force: as before
});
```

  - `jellyfin-profile.test.ts`:

```ts
test('hlsAudioCodecs', () => {
  assert.deepEqual(hlsAudioCodecs({ TranscodingProfiles: [{ Type: 'Audio', Protocol: 'hls', AudioCodec: 'aac' }, { Type: 'Video', Protocol: 'hls', AudioCodec: 'AAC,ac3,EAC3' }] } as any), ['aac', 'ac3', 'eac3']);
  for (const dp of [undefined, {}, { TranscodingProfiles: 'x' }, { TranscodingProfiles: [null, { Type: 'Video', Protocol: 'hls', AudioCodec: 5 }] }])
    assert.deepEqual(hlsAudioCodecs(dp as any), [], JSON.stringify(dp));
});
```

  - `jellyfin-playback.test.ts`: a library `jfp-pass` with two files, scanned:
    - `Pass (2020).mkv`: `ffmpeg -f lavfi -i testsrc2=s=320x240:r=24:d=6 -f lavfi -i sine=d=6:sample_rate=48000 -shortest -pix_fmt yuv420p -c:v libx264 -preset ultrafast -c:a eac3 -ac 2`;
    - `Truehd (2020).mkv`: the same with `-c:a truehd -strict -2`.
    A user `jfp-pass` with `libraryIds: ['jfp-pass']` and a token on device `jfp-4` (`passTok`). The real Android TV profile, with only MP4 direct play so the MKV remuxes: `atv = JSON.parse(fs.readFileSync('test/fixtures/jellyfin/androidtv-sdr-profile.json', 'utf8'))`, `atvMp4 = { ...atv, DirectPlayProfiles: atv.DirectPlayProfiles.map((p: any) => p.Type === 'Video' ? { ...p, Container: 'mp4' } : p) }` (its HLS profile lists `aac,ac3,eac3,mp3`; its direct-play audio list has `eac3` and `truehd`). `pg` and `tg` are the two films' item GUIDs; `acts(sid)` = `[getSession(sid)!.details!.video!.action, getSession(sid)!.details!.audio!.action]`.

```ts
test('a remuxable E-AC-3 film on Android TV: the video is transcoded, the audio copied (passthrough)', async () => {
  const pi = (await post(`/Items/${pg}/PlaybackInfo`, { DeviceProfile: atvMp4 }, passTok)).json();
  assert.ok(pi.MediaSources[0].TranscodingUrl);
  assert.deepEqual(acts(pi.PlaySessionId), ['transcode', 'copy']);
});
test('audio is re-encoded for TrueHD, when the HLS profile does not list it, or on the app’s retry (Review Focus 4)', async () => {
  assert.deepEqual(acts((await post(`/Items/${tg}/PlaybackInfo`, { DeviceProfile: atvMp4 }, passTok)).json().PlaySessionId), ['transcode', 'transcode']);
  const aacOnly = { ...atvMp4, TranscodingProfiles: atvMp4.TranscodingProfiles.map((t: any) => t.Type === 'Video' ? { ...t, AudioCodec: 'aac' } : t) };
  assert.deepEqual(acts((await post(`/Items/${pg}/PlaybackInfo`, { DeviceProfile: aacOnly }, passTok)).json().PlaySessionId), ['transcode', 'transcode']);
  const retry = (await post(`/Items/${pg}/PlaybackInfo`, { DeviceProfile: atvMp4, EnableDirectPlay: false, EnableDirectStream: false }, passTok)).json();
  assert.deepEqual(acts(retry.PlaySessionId), ['transcode', 'transcode']);
  // Same device, profile changed back: a fresh plan, not the cached re-encode.
  assert.deepEqual(acts((await post(`/Items/${pg}/PlaybackInfo`, { DeviceProfile: atvMp4 }, passTok)).json().PlaySessionId), ['transcode', 'copy']);
});
```

- [ ] **Step 2: Run** the three files. Expected: FAIL (`keepAudioCodecs` ignored; `hlsAudioCodecs` not exported; audio action `transcode`).
- [ ] **Step 3: Implement** as in Interfaces; then `node scripts/sync-types.mjs`.
- [ ] **Step 4: Run** `decide.test.ts`, `audio.test.ts`, `dovi.test.ts`, `hdr.test.ts`, `qa-playback.test.ts`, `playback-prefs.test.ts`, `jellyfin-profile.test.ts`, `jellyfin-playback.test.ts`, `jellyfin-progress.test.ts`, `streaming.test.ts`. Expected: PASS (Vibe's own decisions unchanged). Typecheck. `git status --porcelain` shows only this task's files plus `apps/mobile/src/api/types.ts`.
- [ ] **Step 5: Commit.** `git add shared/src/types.ts apps/mobile/src/api/types.ts server/src/services/playback.ts server/src/services/jellyfin/deviceProfile.ts server/src/routes/jellyfin/playback.ts server/test/decide.test.ts server/test/jellyfin-playback.test.ts server/test/jellyfin-profile.test.ts && git commit -m "Jellyfin apps: keep the audio copy (AC-3, E-AC-3 and the other codecs the app lists for HLS) when a remux becomes a transcode"`

---

### Task 6: Stage-1 deferred minors 2, 7 and 9: sign-in name, one Jellyfin path rule, private image caching

**Files:**
- Modify: `server/src/services/jellyfin/dto/user.ts` (minor 2)
- Modify: `server/src/services/jellyfin/clientAuth.ts`, `server/src/http.ts`, `server/src/util/rateLimit.ts` (minor 7)
- Modify: `server/src/routes/jellyfin/images.ts` (minor 9)
- Test: `server/test/jellyfin-signin.test.ts`, `server/test/jellyfin-router.test.ts`, `server/test/jellyfin-images.test.ts`

**Interfaces:**
- Consumes: `qualifiedName(u)` (`services/auth.ts`; `dto/user.ts` already imports it and, at the stage-4 head, sets `Name: qualifiedName(u)` for everyone; `Users/Public` already sends `p.username`, so it is unchanged); `JELLYFIN_PATH` as it is today in `http.ts` (line ~63) and `util/rateLimit.ts` (next to stage 2's `JELLYFIN_WEB_PATH`, which now also excludes `ConfigurationPages` and is exempt only while Jellyfin apps are on); stage 3's exported `serveItemImage(c: JfCall)` (the stage-1 `image` handler renamed; `music.ts`'s `artistImage` calls it for `/Artists/{name}/Images/*`, so artist pictures follow the same rule) and stage 4's `tagFor` channel and programme branches in `images.ts` (channel logos and programme pictures opened by token become `private` too). `JELLYFIN_PATH` is at `http.ts:63` (used at `:41` by `authHook`) and `util/rateLimit.ts:37`.
- Produces:
  - `userDto(u)`: `Name` = `u.parentUserId ? qualifiedName(u) : u.username` (the apps pre-fill `Name` as the user name when signing in again or switching user; profiles only sign in by Quick Connect, so they keep "Owner › Profile").
  - `clientAuth.ts`: `export const JELLYFIN_PATH = /^\/jellyfin(?:[/?]|$)/i;`. `http.ts` and `util/rateLimit.ts` import it and drop their own copies (`rateLimit.ts` keeps its separate `JELLYFIN_WEB_PATH`).
  - `serveItemImage`: tracks `viaTag` (true only when `resolvePublicImage(tag)` from the `tag` query succeeded) and sends `viaTag ? 'public, max-age=604800' : 'private, max-age=604800'`.

- [ ] **Step 1: Write the failing tests.**

```ts
// jellyfin-signin.test.ts — the file's helpers: signIn(Username, Pw, remoteAddress?) (POST AuthenticateByName with the
// HDR client header), emby(token). Add issueToken to its auth.ts import. A main account whose display name differs
// from its username, and a profile under it (createProfile, as the file's profile test does).
test('UserDto.Name is the username for accounts, "Owner › Profile" for profiles', async () => {
  const named = await createUser({ username: 'jfs-named', displayName: 'Jane Doe', password: 'pass1234' } as any);
  const kid = await createProfile(named, named.id, { displayName: 'Kid' });
  const me = (t: string) => app.inject({ url: '/jellyfin/Users/Me', headers: emby(t) });
  const auth = (await signIn('jfs-named', 'pass1234')).json();
  assert.equal(auth.User.Name, 'jfs-named');
  assert.equal((await me(auth.AccessToken)).json().Name, 'jfs-named');
  const kidTok = issueToken(kid.id, { deviceId: 'jfs-kid', deviceName: 'TV', platform: 'androidtv' }).token;
  assert.equal((await me(kidTok)).json().Name, 'Jane Doe › Kid');
});
// jellyfin-router.test.ts
test('one Jellyfin path rule', async () => {
  const { JELLYFIN_PATH } = await import('../src/services/jellyfin/clientAuth.ts');
  for (const p of ['/jellyfin', '/Jellyfin/Items', '/JELLYFIN?x=1']) assert.ok(JELLYFIN_PATH.test(p), p);
  for (const p of ['/jellyfinx', '/api/jellyfin']) assert.ok(!JELLYFIN_PATH.test(p), p);
  for (const f of ['src/http.ts', 'src/util/rateLimit.ts']) assert.ok(!fs.readFileSync(f, 'utf8').includes('jellyfin(?:[/?]|$)'), f);
});
// jellyfin-images.test.ts — the file's own helpers: `anon(url)` (no token), `authed(url)` (X-Emby-Token), item `im1` with a poster.
test('artwork by signed tag is public; by the caller’s token it is private', async () => {
  const img = `/Items/${toGuid('item', 'im1')}/Images/Primary`;
  const tag = (await authed(`/Items/${toGuid('item', 'im1')}`)).json().ImageTags.Primary;
  assert.equal((await anon(`${img}?tag=${tag}`)).headers['cache-control'], 'public, max-age=604800');
  assert.equal((await authed(img)).headers['cache-control'], 'private, max-age=604800');
  assert.equal((await authed(`${img}?tag=nonsense`)).headers['cache-control'], 'private, max-age=604800'); // the token fallback of the existing test
});
```

- [ ] **Step 2: Run** the three files. Expected: FAIL on the new tests.
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run** the three files plus `jellyfin-quick-connect.test.ts`, `jellyfin-prefs.test.ts`, `jellyfin-livetv-channels.test.ts`, `jellyfin-livetv-programs.test.ts`, `jellyfin-artists.test.ts` (all three reach `serveItemImage`), `rate-limit.test.ts` and `security-audit.test.ts`. Expected: PASS. Typecheck.
- [ ] **Step 5: Commit.** `git add server/src/services/jellyfin/dto/user.ts server/src/services/jellyfin/clientAuth.ts server/src/http.ts server/src/util/rateLimit.ts server/src/routes/jellyfin/images.ts server/test/jellyfin-signin.test.ts server/test/jellyfin-router.test.ts server/test/jellyfin-images.test.ts && git commit -m "Jellyfin apps: sign-in name, one path rule, private caching for artwork opened by token"`

---

### Task 7: Stage-1 deferred minor 10: the missing tests

These pin behaviour that stage 1 already has. If one fails, the failure is a bug: fix it in this task and say so in the commit message.

**Files:**
- Modify: `server/src/services/jellyfin/discovery.ts` (test hook only)
- Modify: `server/src/services/jellyfin/dto/media.ts` and `server/src/routes/jellyfin/playback.ts` (a burned subtitle is `Encode`: the one known failure at the stage-4 head, see the note under Step 1)
- Test: `server/test/jellyfin-router.test.ts`, `server/test/jellyfin-discovery.test.ts`, `server/test/jellyfin-quick-connect.test.ts`, `server/test/jellyfin-playback.test.ts`

**Interfaces:**
- Consumes: `route()` for test-only routes (registered at module level, as the existing `JfTest/…` ones; the new ones sit under `JfTest/Rank`, `JfTest/Same` and `JfTest/Len`, which none of the existing `JfTest/{id}`, `JfTest/Literal…`, `JfTest/{id}/Sub/{sub}`, `JfTest/Post`, `JfTest/Media/{x}`, `JfTest/MediaJson`, `JfTest/HeaderOnly`, `JfTest/Stream`, `JfTest/Buffer`, `JfTest/Fail` patterns can match); the RateLimitExceeded mapping in `routes/jellyfin/playback.ts` (`stream_limit` and `transcoder_busy`; stage 4's `jellyfin-livetv-watch.test.ts` pins it only for a busy tuner on a channel, so the film stream-limit test below is still missing); `updateBranding` (`services/branding.ts`, already imported by `jellyfin-quick-connect.test.ts`); `createUser({ …, maxStreams: 1 })`; the discovery module's private `socket` (`discovery.ts` binds it with `s.unref()` in the bind callback); stage 2's `jellyfin-playback.test.ts` fixture (`film`, `g`, `directProfile`, `get`/`post`, devices `jfp-1`–`jfp-3` taken; Task 5 adds `jfp-4`).
- Produces: `discovery.ts`: `export function _discoverySocket(): dgram.Socket | null` (tests only).

- [ ] **Step 1: Write the tests.**

```ts
// jellyfin-router.test.ts — routes registered param-first, so only precedence can make the literal-ish ones win:
route('GET', '/JfTest/Rank/{id}', (c) => ({ which: 'param', id: c.params.id }), { public: true });
route('GET', '/JfTest/Rank/file.{ext}', (c) => ({ which: 'segment', ext: c.params.ext }), { public: true });
route('GET', '/JfTest/Same/{a}', () => ({ which: 'first' }), { public: true });
route('GET', '/JfTest/Same/{b}', () => ({ which: 'second' }), { public: true });
route('GET', '/JfTest/Len/{a}', () => ({ which: 'one' }), { public: true });
route('GET', '/JfTest/Len/{a}/{b}', () => ({ which: 'two' }), { public: true });
test('router tie-breaks: a partly literal segment beats a parameter; equal ranks keep registration order; lengths never collide', async () => {
  assert.deepEqual((await app.inject('/jellyfin/jftest/rank/FILE.mp4')).json(), { which: 'segment', ext: 'mp4' });
  assert.deepEqual((await app.inject('/jellyfin/JfTest/Rank/other')).json(), { which: 'param', id: 'other' });
  assert.deepEqual((await app.inject('/jellyfin/JfTest/Same/x')).json(), { which: 'first' });
  assert.deepEqual((await app.inject('/jellyfin/JfTest/Len/x')).json(), { which: 'one' });
  assert.deepEqual((await app.inject('/jellyfin/JfTest/Len/x/y')).json(), { which: 'two' });
});
// jellyfin-discovery.test.ts — Node names the resource 'UDPWrap'; referencing it once proves the count works.
// The file has no module-level admin (its switch test makes 'jf-disc'); add _discoverySocket to its discovery.ts import.
test('the discovery socket never keeps the process alive', async (t) => {
  const admin = await createUser({ username: 'jf-disc-unref', password: 'pass1234', isAdmin: true });
  const udp = () => process.getActiveResourcesInfo().filter((r) => r === 'UDPWrap').length;
  const before = udp();
  setJellyfinEnabled(true, admin);
  await new Promise((r) => setTimeout(r, 100));
  const sock = _discoverySocket();
  if (!sock) return t.skip('UDP 7359 is in use on this machine');
  try {
    assert.equal(udp(), before);
    sock.ref();
    assert.equal(udp(), before + 1); // the counter sees a referenced socket
    sock.unref();
    assert.equal(udp(), before);
  } finally { setJellyfinEnabled(false, admin); }
});
// jellyfin-quick-connect.test.ts — the file's helpers: initiate(), signedIn(username), approve(token, code, ip?), jf(method, url, payload?);
// beforeEach turns Link codes back on with updateBranding({ features: { linkCodes: true } } as any). 'qc-off' is taken
// by the existing "link codes switched off" test, so this one uses 'qc-off-approved'.
test('Link codes off: polling and redeeming an already-approved code are refused', async () => {
  const { Secret, Code } = await initiate();
  assert.equal((await approve((await signedIn('qc-off-approved')).token, Code)).statusCode, 200);
  updateBranding({ features: { linkCodes: false } } as any); // the file's own way (updateBranding merges features)
  assert.equal((await jf('GET', `/QuickConnect/Connect?secret=${Secret}`)).statusCode, 403);
  assert.equal((await jf('POST', '/Users/AuthenticateWithQuickConnect', { Secret })).statusCode, 403);
});
// jellyfin-playback.test.ts
test('a stream limit gives RateLimitExceeded, not an error', async () => {
  // user 'jfp-limit' (libraryIds ['jfp-movies'], maxStreams: 1) with tokens on devices 'jfp-l1' and 'jfp-l2'
  assert.ok((await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile }, limTok1)).json().PlaySessionId);
  const r = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile }, limTok2)).json();
  assert.deepEqual([r.MediaSources, r.ErrorCode], [[], 'RateLimitExceeded']);
});
test('burn-in: AlwaysBurnInSubtitleWhenTranscoding with a subtitle transcodes and encodes it; without one it does not', async () => {
  const pos = (await get(`/Items/${g}`)).json().MediaSources[0].MediaStreams.findIndex((s: any) => s.Type === 'Subtitle');
  const b = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile, AlwaysBurnInSubtitleWhenTranscoding: true, SubtitleStreamIndex: pos })).json().MediaSources[0];
  assert.ok(b.TranscodingUrl);
  assert.equal(b.MediaStreams[pos].DeliveryMethod, 'Encode');
  const n = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile, AlwaysBurnInSubtitleWhenTranscoding: true })).json().MediaSources[0];
  assert.equal(n.TranscodingUrl, null);
});
```

  (As merged, stage 2's `mediaStreamsDto(m, { itemGuid, mediaGuid, token?, externalSubs? })` has no burn input: a text subtitle always gets `DeliveryMethod: 'External'` and a `DeliveryUrl` when a token is given, and only image subtitles get `Encode`. So the burn-in test's `DeliveryMethod` assertion fails at the stage-4 head, and that is a bug to fix here: when the request set `burnSubtitles` and the answer is not a direct play, the PlaybackInfo route passes the burned Jellyfin position in `play` (e.g. `burnedIndex: jfSub`) and `mediaSourceDto` hands it to `mediaStreamsDto`, which sends that stream as `DeliveryMethod: 'Encode'` with no `DeliveryUrl`. `PlaybackInfo` itself carries no burn flag. Then `dto/media.ts` and `routes/jellyfin/playback.ts` join this task's Files and commit, and `jellyfin-streams.test.ts` joins Step 4.) The burn-in test pins a known difference from Jellyfin, kept on purpose: Jellyfin's `AlwaysBurnInSubtitleWhenTranscoding` burns only when it is already transcoding, while stage 1 forces a transcode whenever the flag and a subtitle are both set (the apps set the flag only when the person turned it on, and a burned subtitle is what they asked for). Changing it would need a "burn if transcoding" input in `decide`; not worth it in this stage. Task 9 records the difference in decisions.md.
- [ ] **Step 2: Run** the four files. Expected: the new tests PASS against the existing behaviour, except the discovery test (needs the hook: FAIL until Step 3) and the burn-in test's `DeliveryMethod` line (FAIL at the stage-4 head: see the note above).
- [ ] **Step 3: Add** `_discoverySocket()` (returns the module's `socket`). Fix any real failure the tests found, including the burned subtitle's `DeliveryMethod`.
- [ ] **Step 4: Run** the four files again, plus `jellyfin-streams.test.ts`. Expected: PASS. Typecheck.
- [ ] **Step 5: Commit.** `git add server/src/services/jellyfin/discovery.ts server/src/services/jellyfin/dto/media.ts server/src/routes/jellyfin/playback.ts server/test/jellyfin-router.test.ts server/test/jellyfin-discovery.test.ts server/test/jellyfin-quick-connect.test.ts server/test/jellyfin-playback.test.ts && git commit -m "Jellyfin apps: tests for router precedence, discovery, Quick Connect when off, stream limits and burn-in; a burned subtitle is sent as Encode"`

---

### Task 8: Help Centre article "Use Jellyfin apps with {{product}}", with translations

**Files:**
- Create: `server/help/admin/admin-jellyfin-apps.md`
- Create: `server/help/locales/es/admin/admin-jellyfin-apps.md`, `…/fr/…`, `…/it/…`, `…/ro/…`
- Modify: `web/src/admin/JellyfinApps.tsx` (`<AdminHeader help="admin-jellyfin-apps" …>`)
- Test: `server/test/help.test.ts` (existing, unchanged), `npm test -w web`

**Interfaces:**
- Consumes: the Help Centre rules in Global Constraints and `docs/HELP.md`; the admin page (`web/src/admin/JellyfinApps.tsx`) as merged in stage 2 (PR #246), whose `<AdminHeader title=… subtitle=…>` has no `help` yet (`AdminHeader` in `AdminRoutes.tsx` takes `help?: string`). Use its real labels, from `shared/src/locales/<lang>.ts` (in each language, that language's text): `admin.jellyfin.title` (**Jellyfin apps**), `admin.jellyfin.enable` (**Allow Jellyfin apps**), `admin.jellyfin.address` (**Server address**), `admin.jellyfin.web.title` (**Jellyfin's website**), `admin.jellyfin.web.retry` (**Try again**), `admin.jellyfin.web.offline` ("No internet on this server? Download jellyfin_12.4.tar.gz from repo.jellyfin.org on another computer, then give it to the server here."), `admin.jellyfin.web.upload` (**Upload the file**), `admin.jellyfin.web.offlinePath` ("Or put the file at {path} on the server and press Use this file"; the page fills in the full path of `<data>/jellyfin_12.4.tar.gz`), `admin.jellyfin.web.usePath` (**Use this file**), `admin.jellyfin.devices.title` (**Signed-in Jellyfin apps**), `admin.jellyfin.step3Off` ("Quick Connect is off. To use it, turn on Link codes in" + a link to the Branding studio), and `admin.branding.brandingStudio` / `admin.branding.linkCodes` (**Admin → Branding studio**, **Link codes**). There is no typed-path field (stage 2 removed it: the server reads only that one file). Don't copy the page's `admin.jellyfin.apps` wording ("Tested with …"): the article says "made for" / "should work" (Task 10 Step 3); this plan changes no locale string, so the PR description flags that string for the owner's follow-up.
- Produces: the article, slug `admin-jellyfin-apps`.
  - Front-matter (English): `title: Use Jellyfin apps with {{product}}`; `summary: Let people watch and listen in the official Jellyfin apps, signed in with their {{product}} account, until the {{product}} apps are in their stores.`; `section: admin`; `audience: admin`; `keywords: jellyfin, jellyfin apps, android tv, swiftfin, findroid, streamyfin, infuse, quick connect, jellyfin web, /jellyfin, 7359`; `related: admin-users, admin-network, admin-live-tv, apps-and-devices`; `order: 21`.
  - Sections, in this order, each `##` with its anchor; the facts each must state (write them as plain prose and short lists in the style of `admin-network.md`):
    1. `## Turn it on {#turn-on}`: **Admin → Jellyfin apps**, **Allow Jellyfin apps**; off by default; turning it on or off is in Activity; off means the address answers nothing and the apps can't connect, and turning it back on lets signed-in apps carry on.
    2. `## The address {#address}`: give people the address shown on the page, which ends in `/jellyfin` (for example `https://media.example.com/jellyfin` or `http://192.168.1.20:8484/jellyfin`); apps on the same home network can also find the server by themselves (UDP port 7359, only while the switch is on); remote use follows the same remote-access rules as {{product}} (link `help:admin-network`).
    3. `## Which apps {#apps}`: made for: Jellyfin for Android TV (also on Fire TV), Jellyfin for Android, Jellyfin Mobile for iPhone and iPad, Swiftfin; should also work: Findroid, Streamyfin, Infuse, and Jellyfin's website in a browser at `/jellyfin/web`; Emby apps are not supported.
    4. `## Jellyfin's website and the phone apps {#website}`: the official Android and iPhone apps load Jellyfin's website from the server; {{product}} downloads it once from Jellyfin's site when you turn the switch on (about 285 MB download, about 58 MB kept) and checks it before using it; the page shows progress, Ready, or the error and **Try again**; a server without internet: download `jellyfin_12.4.tar.gz` on another computer, then on the page use **Upload the file**, or put the file, with exactly that name, in {{product}}'s data folder (the page shows the full path) and choose **Use this file**; {{product}} reads only that one file and checks it the same way; it is never shipped with {{product}} (Jellyfin's licence).
    5. `## Signing in {#sign-in}`: accounts sign in with their {{product}} user name and password; Quick Connect: the app shows a code, approve it on `/link` in a signed-in {{product}} app or browser, choosing the profile there; profiles, accounts with two-step sign-in and single sign-on accounts can only use Quick Connect; Quick Connect needs **Link codes** on (**Admin → Branding studio**); signed-in Jellyfin apps appear in the user's devices and on the page, and signing a device out there signs the app out.
    6. `## What people get {#what-works}`: films, series, collections, Continue Watching and Next Up, search, genres and people; watched status, resume points and favourites shared with the {{product}} apps; direct play or {{product}}'s own transcoding, audio and subtitle choice; skip intro and credits buttons where {{product}} has markers; seek-bar previews when trickplay is on in **Admin → Server settings → Trickplay** and has been generated; music (albums, artists, playlists, Instant Mix from {{product}}'s radio, lyrics); Live TV (channels in each person's order, guide, recordings, scheduling) for people allowed Live TV, recording only for people allowed to record; every user's library access, parental limits, blocked tags, viewing schedule, stream limits and transcode permission apply exactly as in {{product}}.
    7. `## Not supported {#not-supported}`: managing the server from a Jellyfin app or Jellyfin's dashboard (it shows read-only pages and "Manage this in {{product}}"); SyncPlay; controlling another device ("Play on"); downloads and offline sync in the Jellyfin apps; the "external player" option of Jellyfin for Android; Jellyfin's metadata editor, subtitle search, plugins and lyric editing; changing passwords or pictures.
  - Each translation translates title, summary, keywords and body (keep English keywords after the translated ones, as `ro/admin/admin-network.md` does), keeps every anchor, link, `{{product}}`, path and code exactly, and the same front-matter values for `section`, `audience`, `order`, `related`. UI labels use each locale's own label for the menu (as the other translated admin articles name **Admin → …**: e.g. `**Administrare → Aplicații Jellyfin**` only if the locale's admin page label is that; read it from `shared/src/locales/<lang>.ts` key `admin.jellyfin.title`).

- [ ] **Step 1: Run** `help.test.ts` before writing. Expected: PASS (baseline). Then add the English article only and run it again. Expected: FAIL in "translations: same articles…" (four locales are missing the file) — the test that holds this task.
- [ ] **Step 2: Write** the four translations.
- [ ] **Step 3: Wire** the page: `help="admin-jellyfin-apps"` on `AdminHeader` in `JellyfinApps.tsx`.
- [ ] **Step 4: Run** `help.test.ts`. Expected: PASS. Then `npm run build -w web && npm test -w web`. Expected: PASS. Check by eye: `grep -n -i "vibe" server/help/admin/admin-jellyfin-apps.md server/help/locales/*/admin/admin-jellyfin-apps.md` prints nothing; `grep -n "[şţŞŢ]" server/help/locales/ro/admin/admin-jellyfin-apps.md` prints nothing.
- [ ] **Step 5: Commit.** `git add server/help/admin/admin-jellyfin-apps.md server/help/locales/es/admin/admin-jellyfin-apps.md server/help/locales/fr/admin/admin-jellyfin-apps.md server/help/locales/it/admin/admin-jellyfin-apps.md server/help/locales/ro/admin/admin-jellyfin-apps.md web/src/admin/JellyfinApps.tsx && git commit -m "Jellyfin apps: Help Centre article, in five languages"`

---

### Task 9: Docs: feature matrix, roadmap, code map, decisions

**Files:**
- Modify: `docs/FEATURES.md`, `docs/ROADMAP.md`, `CODEMAP.md`, `docs/decisions.md`
- Modify: `docs/PLAYBACK.md` only if `grep -n -i "fullTimeline\|jellyfin" docs/PLAYBACK.md` finds the remux rule (at the stage-4 head it doesn't); then add one sentence there on the audio copy

**Interfaces:**
- Consumes: Tasks 1–8; stages 2–4's docs entries (don't repeat them).
- Produces: documentation only.

- [ ] **Step 1: `docs/FEATURES.md`.**
  - "Clients & devices" table, after the Vibe-apps row: `| Use the official Jellyfin apps with this server (made for Jellyfin for Android TV and Fire TV, Android, iPhone/iPad, Swiftfin and Jellyfin's website; Findroid, Streamyfin and Infuse should work): films, TV, music, Live TV and recordings, watched status and resume shared with the Vibe apps, all of Vibe's access rules | ❌ | ✅ | ❌ | ✅ (off by default: Admin → Jellyfin apps; no SyncPlay, remote control or downloads in those apps) |`
  - Playback table: the "Skip intro / credits" row and the "Seek-bar preview thumbnails (trickplay)" row each gain ", also in the Jellyfin apps" in the Vibe cell (keep the existing ✅ text).
- [ ] **Step 2: `docs/ROADMAP.md` item 11**, replacing stage 4's whole line (merged as "11. 🧪 Jellyfin apps, stage 4 of 5 (Android TV, Swiftfin, … Live TV: channels, guide, watching, recordings and scheduling). Stage 5: polish (media segments, trickplay, …, and an audio-passthrough path: …). Infuse and Emby for Kodi are not covered. (L)"): `11. ✅ Jellyfin apps (stages 1–5): Jellyfin for Android TV, Android, iPhone/iPad and Swiftfin, and Jellyfin's website, with films, TV, collections, music, Live TV, skip intro, scrub previews and AC-3/E-AC-3 passthrough. Device checks: see `docs/JELLYFIN-APPS-CHECKLIST.md` (Infuse, Findroid and Streamyfin are "should work" until checked there). Still not covered: TrueHD passthrough when a remux becomes a transcode (no target app lists it for HLS); Emby apps; SyncPlay, "Play on" and downloads in the Jellyfin apps; Jellyfin for Android's external-player option; Jellyfin's admin pages are read-only stand-ins. (L)`
- [ ] **Step 3: `CODEMAP.md`, Jellyfin apps area.**
  - "Does" gains: skip intro and credits (`/MediaSegments`), scrub previews (`/Videos/{id}/Trickplay`), search (`/Search/Hints`, People and Live TV rows), filters and studios.
  - A "Polish (stage 5)" bullet after stage 4's "Live TV (stage 4)" bullet, in the same style: `routes/jellyfin/segments.ts`, `routes/jellyfin/trickplay.ts`, `services/jellyfin/search.ts`, `services/jellyfin/dto/segments.ts`, `services/jellyfin/dto/trickplay.ts`, the help article `server/help/admin/admin-jellyfin-apps.md` (with four translations), `docs/JELLYFIN-APPS-CHECKLIST.md` (Task 10), and "Polish steps `9a`-`9i` are in `scripts/jellyfin-smoke.mjs` (`--token`, `--hidden`)". The "Key files" line's `scripts/jellyfin-smoke.mjs <baseUrl> <user> <password>` gains `[--token <token>] [--hidden <title>]`.
  - The existing watch-out "`fullTimeline` turns every remux into a transcode for these apps" gains "; the audio is still copied for codecs the app lists for HLS (`keepAudioCodecs`)".
  - "Watch out" gains: the `Trickplay` map key must equal `MediaSourceInfo.Id` (`toGuid('media', …)`), and every list route passes `wantsTrickplay`; `HasSegments` decides whether the website asks for segments at all, and the website asks with the `MediaSource.Id`; `searchItems` does not apply the collection rule, so Jellyfin search filters collections through `visibleCollections`; `keepAudioCodecs` is set only by the Jellyfin layer, and only when the app did not ask for a forced transcode, but Vibe's `POST /api/v1/playback` passes its body through, so any client can send it (as it can `fullTimeline`): harmless, it only changes that client's own stream; `JELLYFIN_PATH` lives in `clientAuth.ts`.
  - "Change -> retest" (the heading is spelled with `->`): the Jellyfin row (`server/src/routes/jellyfin/*`, `server/src/services/jellyfin/*`, `routes/jellyfinAdmin.ts`, already listing stages 2–4's test files) is extended, not duplicated: it gains `jellyfin-segments.test.ts`, `jellyfin-trickplay.test.ts`, `jellyfin-search.test.ts`, `jellyfin-filters.test.ts`, `decide.test.ts` and `help.test.ts`, and its manual column gains "skip intro and a scrub preview in Android TV and the website". The "playback start (`startPlayback`)" row gains `decide.test.ts` and `jellyfin-playback.test.ts` (`keepAudioCodecs`). The table has no `services/trickplay.ts`, `services/skipSegments.ts` or Help row: don't add any (the Jellyfin row carries those tests).
- [ ] **Step 4: `docs/decisions.md`**, one dated line each (the day of the commit; "— Claude" unless noted), in the file's format `- <date> — <decision> — Claude.` with no full stop before the dash (several of stage 3's 2026-12-21 lines slipped one in; don't copy that):
  - Jellyfin apps keep the audio copy when a remux becomes a transcode, for codecs listed in the app's HLS `TranscodingProfile` `AudioCodec` and playable by the device (`keepAudioCodecs`): in practice AC-3 and E-AC-3, plus FLAC and ALAC on Swiftfin; TrueHD is still re-encoded because neither Android TV nor Swiftfin lists it for HLS (Jellyfin does the same). The app's own retry with direct play and direct stream both off still re-encodes the audio. This replaces the 2026-12-20 promise "until stage 5 adds a 'no remux, keep audio copy' path" — owner + Claude.
  - Media segments come from Vibe's markers (file, detection, admin edits and the crowd sources, as Vibe's player gets them); `credits` is Jellyfin's `Outro`; segment ids are derived (sha1 of item, type and start), not stored; `HasSegments` is true when the PlaybackInfo has markers (crowd included), and from local markers on a plain item fetch.
  - Trickplay reuses Vibe's sheets (on only where Vibe's trickplay is on and has run); `tiles.m3u8` is not served and `Bandwidth` is 0, because no target app reads them.
  - `/Search/Hints` is for compatibility (Kodi-style clients); the apps search with `/Items`. Search never names a collection whose members the user can't see, or a person seen only in hidden titles. Its type filter runs after `searchItems`' 200-row cap, so a narrow type in a very broad search can miss matches; accepted.
  - `/Years` is not served; the website reads years from `/Items/Filters`. Tags, audio and subtitle languages in filters stay empty.
  - Jellyfin's list values (`Genres`, `OfficialRatings`, `Tags`, `Studios`) are split on `|` as well as `,`; so a studio whose name has a comma can't be filtered by name (`Studios=`), only by `StudioIds`, which is what the website sends.
  - Malformed Jellyfin input (unknown or wrong-kind GUIDs, types, trickplay indexes or widths, paging values) gives 404 or an empty page, never 400 and never 500, as Jellyfin does; stage 2's 400 for a malformed `DeviceProfile` stays.
  - `AlwaysBurnInSubtitleWhenTranscoding` with a chosen subtitle forces a transcode and burns it in (stage 1's rule); Jellyfin burns only when it is already transcoding. Kept: the flag is the person's own setting, and matching Jellyfin would need a "burn if transcoding" input in `decide`.
  - `UserDto.Name` is the username for accounts, "Owner › Profile" for profiles.
  - Artwork opened by the caller's token (no signed tag) is cached `private`; by a signed tag, `public`.
  - The device checklist for Jellyfin apps lives in `docs/JELLYFIN-APPS-CHECKLIST.md` and is run before each release that changes the Jellyfin layer.
- [ ] **Step 5: Check and commit.** `git diff --stat` shows only these files. `git add docs/FEATURES.md docs/ROADMAP.md CODEMAP.md docs/decisions.md` (plus `docs/PLAYBACK.md` if the grep in Files found the remux rule and this task changed it) `&& git commit -m "Jellyfin apps: feature matrix, roadmap, code map and decisions for stage 5"`

---

### Task 10: Smoke steps, the full pass, and the device checklist

**Files:**
- Modify: `scripts/jellyfin-smoke.mjs`
- Create: `docs/JELLYFIN-APPS-CHECKLIST.md`

**Interfaces:**
- Consumes: `scripts/jellyfin-smoke.mjs` with stage 1's steps `1a`–`5g`, stage 2's `6a`–`6h` (merged: `6a`–`6g` website, endpoint, cultures, display preferences and WebSocket; `6h` reports with an empty `PlaySessionId`, only when a movie was found), stage 3's music steps `7a`–`7h` (inside `if (!musicView) { console.log('SKIP 7a-7h (no music library)') } else { … }`) and stage 4's Live TV steps `8a`–`8j` (inside `if (!liveView) { console.log('SKIP 8a-8j (Live TV not enabled for this user)') } else { … }`, with its own inline `SKIP 8h-8i (…)` line and `8a` reading `/Users/Me` for the recording permission), followed by the final `All steps PASSED` / `FAILED` line; `scripts/jellyfin-web-check.cjs <baseUrl> <user> <password> [--admin]` (stage 2 Task 13); the script's helpers as merged: `call(method, path, body?, { noAuth?, raw? })` → `{ status, json, text }` (or the raw `Response`), `step(name, fn)` (prints `PASS <name>` or `FAIL <name>: …` and counts failures; a returned string is printed as detail), `need(cond, msg)`, `ok(r, what?)`; module state `token`, `userId`, `views` (all of `3b`'s `UserViews`; the movies view is the one with `CollectionType` `movies`), `movie` (`5a`'s first movie, fetched with `Fields=MediaSources`), and `profile` (the Android TV profile from `server/test/fixtures/jellyfin/androidtv-sdr-profile.json`, used by `5c` and `6h`). There is no SKIP helper and no admin flag yet: add a `skip(name, why)` that prints `SKIP <name> (<why>)` without counting a failure, use it for the three existing inline SKIP lines (same text), and read `Policy.IsAdministrator` from `2b`'s `/Users/Me`. Right after `2a` the script exits when there is no token (`if (!token) { … process.exit(1) }`); with `--token` that guard must pass. Arguments are read positionally today (`const [, , rawBase, user, password] = process.argv`), so the flags below need a small parser and an updated usage line (header comment and `console.error`).
- Produces:
  - `node scripts/jellyfin-smoke.mjs <baseUrl> <user> <password> [--token <token>] [--hidden <title>]`, with stage-5 steps labelled `9a`–`9i` (the next free number: stages 3 and 4 merged as `7a`–`7h` and `8a`–`8j`):
    - `--token <token>`: skip the password sign-in step (`2a`), use this Jellyfin token for every call, and take the user id and policy from `GET /Users/Me` instead of the sign-in answer; for profiles, which can only sign in by Quick Connect. Steps that need the password print `SKIP`.
    - `--hidden <title>`: a title this user must not see; `9c` and `9e` search for its first word and FAIL if it appears.
  - `docs/JELLYFIN-APPS-CHECKLIST.md`.

- [ ] **Step 1: Add the smoke steps** after stage 4's Live TV block and before the final `All steps PASSED` / `FAILED` line, outside the `if (movie)` block but each step skipped (`skip`) when `5a` found no movie, using the movie and view found by `5a` / `3b`:
  - `9a` `POST /Items/<movie>/PlaybackInfo` (the Android TV `profile` of `5c`) → `MediaSources[0].HasSegments` is a boolean; when true, `GET /MediaSegments/<MediaSources[0].Id>?includeSegmentTypes=Intro,Outro` → `Items.length > 0`; else `GET /MediaSegments/<movie>` → 200 with an `Items` array.
  - `9b` `GET /Items/<movie>` → when `Trickplay` is present, `GET /Videos/<movie>/Trickplay/<width>/0.jpg?MediaSourceId=<id>` → 200 `image/jpeg`; else print `SKIP 9b (no scrub previews for this film)`.
  - `9c` `GET /Items?searchTerm=<first 3 letters of the movie's name>&IncludeItemTypes=Movie&Recursive=true&Limit=25` → contains the movie; with `--hidden`, also `GET /Items?searchTerm=<its first word>&Recursive=true&Limit=50` → no item of that name.
  - `9d` `GET /Items?searchTerm=<first person of the movie, else "a">&IncludeItemTypes=Person&Limit=25` → 200 with an `Items` array.
  - `9e` `GET /Search/Hints?searchTerm=<same as 9c>` → `SearchHints` has the movie's `Id`; with `--hidden`, `/Search/Hints?searchTerm=<its first word>` → no hint of that name.
  - `9f` `GET /Items/Filters?ParentId=<movies view>&IncludeItemTypes=Movie` → the movie's `ProductionYear` is in `Years` when it has one; `GET /Items/Filters2?ParentId=<view>` → 200.
  - `9g` `GET /Studios?ParentId=<view>` → 200 with `Items`.
  - `9h` `GET /UserItems/Resume?StartIndex=0&Limit=1` → `TotalRecordCount >= Items.length`.
  - `9i` (audio passthrough; admin only, else `SKIP`): find a movie with an `eac3` audio stream (`GET /Items?IncludeItemTypes=Movie&Recursive=true&Fields=MediaStreams&Limit=200`; none → `SKIP`); `POST /Items/<it>/PlaybackInfo` with the Android TV profile of `5c` with its video `DirectPlayProfiles` limited to `Container: 'mp4'`; then sign in to Vibe's API with the same user and password (`POST /api/v1/auth/login`) and read `GET /api/v1/sessions` → the session whose id is the `PlaySessionId` has the video transcoding and the audio copied (`details.video.action === 'transcode'`, `details.audio.action === 'copy'`); `DELETE /api/v1/sessions/<id>` afterwards. (Headless Chromium can't check this: it doesn't list `eac3`, so its audio is always re-encoded.)
- [ ] **Step 2: The full pass on a dev server**, all flows of stages 1–5:
  - `MEDIAMAX_DATA=$(mktemp -d) npm run dev -w server`; first-time setup; libraries: movies (the ffmpeg film with a `.en.srt`, as `scripts/e2e-smoke.cjs` makes, plus the E-AC-3 `.mkv` of Task 5), a TV show with one episode, music (two ffmpeg tones tagged as an album); a Live TV source as stage 4 Task 9 describes (local M3U + XMLTV, never a real provider); turn Jellyfin apps on; give the offline website copy the way merged stage 2 takes it: get the archive outside the repository as stage 2 Task 13 Step 4 does (`curl -L -o /tmp/jellyfin_12.4.tar.gz …` and check its SHA-512), copy it to `"$MEDIAMAX_DATA/jellyfin_12.4.tar.gz"` (the exact path the page shows), then press **Use this file** in Admin → Jellyfin apps or `POST /api/v1/admin/jellyfin/web/from-file` with the admin's token and no body (stage 2 Task 13's `{"path": …}` body is gone; the route reads only that file). Expected: the page reaches "Ready (Jellyfin 12.4.0)".
  - Markers: `POST /api/v1/items/<movie id>/markers {"type":"intro","startMs":0,"endMs":5000}` as the admin (an intro must last 5–300 s, `skipSegments.ts` `LIMITS`; the e2e film is 8 s). Trickplay: turn it on in Admin → Server settings → Trickplay and run "Generate scrub previews" from Scheduled tasks.
  - Run `node scripts/jellyfin-smoke.mjs http://127.0.0.1:8484 <admin> <password>`. Expected: every step PASS (no SKIP for 9b).
  - Run it again as a normal user without Live TV who is given only the movies and music libraries, with `--hidden <the TV show's name>`; and as a Kids profile given only the movies library, with `--token <token>` and `--hidden <the TV show's name>`. Get the profile's token with `curl`: `POST /jellyfin/QuickConnect/Initiate` (with a `MediaBrowser Client="smoke", Device="smoke", DeviceId="smoke-kids", Version="1"` authorization header) → approve its `Code` on `/link` in the web app, choosing the profile → `POST /jellyfin/Users/AuthenticateWithQuickConnect {"Secret": …}` → `AccessToken`. Expected: no FAIL; `SKIP 8a-8j`; `9i` SKIP (not admin).
  - Run `NODE_PATH=$(npm root -g) node scripts/jellyfin-web-check.cjs http://127.0.0.1:8484 <admin> <password> --admin` and again as a normal user. Expected: PASS, no CSP violations.
  - The admin run's `9i` is the passthrough check (expected PASS on the E-AC-3 `.mkv`).
- [ ] **Step 3: Write `docs/JELLYFIN-APPS-CHECKLIST.md`**, the consolidated device checklist (one section per app, checkboxes; each line a thing to do and what should happen). Merge in, without repeating them elsewhere, the owner checklists of: stage 2 Task 13 Step 6 (`docs/superpowers/plans/2026-12-21-jellyfin-apps-stage-2.md`), stage 3 Task 9 Step 6, and stage 4 Task 9 Step 5's "owner's manual checklist" (in their committed plan files under `docs/superpowers/plans/`). Every line of those three appears once below, under the app it concerns:
  - **Every app** (Jellyfin for Android TV, Jellyfin for Android, Jellyfin Mobile for iOS, Swiftfin, Findroid, Streamyfin, Infuse, the website in Chrome and Firefox): add the server by `https://<host>/jellyfin` and by `http://<lan-ip>:8484/jellyfin`; sign in with a password; sign in a Kids profile by Quick Connect; Home rows (Continue Watching, Next Up, Latest); a film plays (direct play and, with a lower quality setting, transcoded); resume a film started in a Vibe app and the reverse; mark watched and favourite, and see it in a Vibe app; audio and subtitle switch; search finds a film, an actor and (where the app has the row) a channel; Vibe's history shows one row per play.
  - **Jellyfin for Android TV:** LAN discovery finds the server; skip intro and skip credits buttons appear on a film with markers; trickplay thumbnails while seeking; an MKV with a non-default E-AC-3 track chosen in the player reaches the receiver as passthrough (the receiver shows Dolby Digital Plus); episode auto-next; music album, lyrics, Instant Mix; Live TV guide, channel flip on a single-tuner source, Record and Record series, delete a recording; a second device on the full tuner gets the busy message.
  - **Jellyfin for Android and Jellyfin Mobile for iOS:** the website loads (no CSP errors in `chrome://inspect` / Safari Web Inspector); the native player plays and reports; skip intro appears (website path uses `HasSegments`); trickplay in the web player; music in the web player; the Live TV tabs; the external-player option is a known limitation.
  - **Swiftfin:** sign in, browse, play, resume; on Apple TV an MKV with E-AC-3 plays and the receiver shows Dolby Digital Plus; skip intro (if its build has segments); Live TV channels and programme rows; leaving the player frees the tuner within seconds.
  - **Findroid, Streamyfin, Infuse:** sign in, browse, play, watched state; Streamyfin plays an album; Infuse lists libraries by `/Users/{id}/Items` and plays.
  - **Browser** at `/jellyfin/web/`: as the phone apps, plus filters (genre, year, rating, studio) in a movie library; as an admin the dashboard opens read-only and changes say "Manage this in Vibe".
  - **Access:** a Kids profile sees no hidden library, nothing above its rating, no blocked tag, no Live TV unless "Live TV for Kids profiles" is on, in lists, search, filters and Instant Mix; outside its viewing schedule nothing plays; a stream limit of 1 refuses a second device.
  - **Off switch:** turning Jellyfin apps off makes every app lose the server (404), and turning it back on reconnects without signing in again.
  - **Offline copy** (stage 2's line, as merged): on a server with no internet, upload `jellyfin_12.4.tar.gz` from Admin → Jellyfin apps, or put it at the path the page shows (`<data>/jellyfin_12.4.tar.gz`) and press **Use this file**; the page reaches Ready and the phone apps load the website.
  - A table at the end, "Checked on", with columns App, Version, Device, Date, By, Result; the PR fills in what was checked in the cloud environment (smoke script, headless browser) and leaves the device rows for the owner. Until the owner fills them in, the article and docs say "made for" / "should work", never "tested"; once filled in, a follow-up commit changes that wording to match (outside this plan).
- [ ] **Step 4: Whole suite and builds:** `npm run build -w shared && npx tsc --noEmit -p server && npm test && npm run build -w web && npm test -w web`. Expected: PASS. Then `node scripts/sync-types.mjs && git status --porcelain` → nothing outside this task's files; `git ls-files | grep -i -E 'jellyfin-web/|jellyfin_12'` → nothing.
- [ ] **Step 5: Commit.** `git add scripts/jellyfin-smoke.mjs docs/JELLYFIN-APPS-CHECKLIST.md && git commit -m "Jellyfin apps: stage 5 smoke steps and the device checklist"`. The PR description: what each task changed, the smoke output (all steps), the web-check results, and the contents of `docs/JELLYFIN-APPS-CHECKLIST.md` with the cloud-checked rows ticked and the device rows left for the owner.

## Execution notes

- **Run the tasks in numeric order, one at a time.** These shared files mean no two tasks may run in parallel:
  - `server/src/routes/jellyfin/browse.ts`: Tasks 1 (stub removed), 2 (`trickplay` option, the `dtos` alias dropped), 3 and 4.
  - `server/src/services/jellyfin/query.ts`: Tasks 3 and 4.
  - `server/src/routes/jellyfin/index.ts`: Tasks 1 and 2.
  - `server/src/services/jellyfin/dto/item.ts` and `dto/trickplay.ts` (`wantsTrickplay`): Task 2.
  - `server/src/services/jellyfin/dto/media.ts`: Tasks 1 (`HasSegments`) and 7 (the burned subtitle's `DeliveryMethod`).
  - `server/src/services/playback.ts`: Tasks 1 (`crowdMarkers` export) and 5.
  - `server/src/routes/jellyfin/playback.ts`: Tasks 5 and 7 (the burned position passed to `mediaSourceDto`).
  - `server/test/jellyfin-playback.test.ts`: Tasks 5 and 7. `server/test/jellyfin-router.test.ts`: Tasks 6 and 7. (`jellyfin-browse.test.ts` is only run, never changed.)
  - `CODEMAP.md` and `docs/decisions.md`: Task 9 (Task 10 references the checklist file that Task 9's CODEMAP line names).
  - `shared/src/types.ts` and `apps/mobile/src/api/types.ts`: Task 5 only.
- Real dependencies, beyond file order: Task 3 uses stage 4's merged Live TV code (`jfChannels`, `queryPrograms`, the Live TV fixture), already at HEAD; Task 3 must keep the `/Items` handler's Task 2 `itemDtos` call; Task 4 extends `itemsQuery` after Task 3's `ExcludeItemTypes`; Task 9 needs Tasks 1–8; Task 10 comes last.
- Fixtures: the ffmpeg-film setup is the one in `jellyfin-playback.test.ts`; Live TV fixtures come from `server/test/fixtures/jellyfin/live.ts` (stage 4, merged: `liveFixture(app, prefix, opts?)`).

## Refresh notes (stage 3-4 reconciliation)

Checked against HEAD `5df110af` (stage 3 merged as `0706bf7b`, stage 4 `0706bf7b..5df110af`). No task was already done by stages 3–4: `/MediaSegments` and `/Studios` are still stubs, `/Items/Filters` and `/Filters2` are still unscoped, `/Persons` is unpaged, Resume / Next Up still slice after the limit, no `/Search/Hints` or Trickplay route exists, `HasSegments` is still `false`, `serveItemImage` still always sends `public`, `JELLYFIN_PATH` is still duplicated, and none of minor 10's tests exist. All ten tasks stay; scope and decisions are unchanged. What changed:

1. **Baseline and a new "Stages 3 and 4 as merged" block** (header): records the merged facts every task leans on (`resolveItemGuid` kinds, `JfKind`, `itemDtos` options, the `dtos` alias, `itemsQuery`'s `|` split and `MediaTypes`, where the Live TV helpers live, `serveItemImage`'s callers, the Live TV fixture, smoke steps `7a`–`7h` / `8a`–`8j`, the last migration, the ROADMAP and CODEMAP text). The old sentence "stage 3 and 4 names are still as their plans give them" is gone.
2. **Deferred-minors table:** minor 6 is marked merged (stage 4 put `pruneJellyfinIds` in one `db.tx`).
3. **Task 1:** `resolveItemGuid` also returns `channel`, `program` and `recordingFolder` and three `view`s; the route answers 404 for all of them (the 404 test adds `toGuid('view', 'livetv')`). `liveMediaSourceDto` is named by its file and left alone, and the PlaybackInfo route needs no change.
4. **Task 2:** `itemDtos` takes `{ full?: boolean }` (the plan assumed a `token` option from stage 3's plan; the merged code has none). The option becomes `{ full?, trickplay? }`. Stage 3 left a deferred minor, "browse.ts's `dtos` is a pure alias of `itemDtos`": every call through it is rewritten anyway, so the task drops the alias. The route list is corrected: one NextUp entry covering both forms; `Similar` also serves `/Albums` and `/Artists`; stage 4's recordings-folder branch, Seasons and stage 3's music and playlist lists are left out. Step 4 also runs `jellyfin-artists`, `jellyfin-music-query` and `jellyfin-livetv-recordings`.
5. **Task 3:** the stage-4 imports now name their real modules. `activeTimersForPrograms` is in `services/dvr.ts`, not a Live TV module. `channelDto` and `programDto` are in `dto/livetv.ts`. `jfChannels`, `queryPrograms` and `ProgramQuery` are in `services/jellyfin/livetv.ts`. The fixture is `liveFixture` from `server/test/fixtures/jellyfin/live.ts`. `/Items`' new type dispatch goes after stage 4's series-timer `parentId` branch. `TYPES` is module-private and has no `TvChannel` entry, so `ExcludeItemTypes=…,TvChannel` ignores that name, as the Videos-row test expects. `MediaTypes` now also covers `Photo`.
6. **Task 4:** `nameList` replaces stage 3's inline `Genres` `|` split in `itemsQuery` (same behaviour, one rule). The Resume / Next Up text cites the current `toInt(Limit, 20, 1, 100)`.
7. **Task 5:** this task records that stage 4's Live TV PlaybackInfo branch and stage 3's `/Audio/{id}/universal` request are untouched and never get `keepAudioCodecs`. It also gives `toVibeProfile`'s merged signature and return value.
8. **Task 6:** `serveItemImage` also serves artist pictures (through `music.ts`) and channel and programme pictures (stage 4's `tagFor`), so those become `private` when opened by token. Step 4 also runs `jellyfin-artists` and `jellyfin-livetv-programs`. The line anchors for `JELLYFIN_PATH` are given. `rate-limit*.test.ts` became `rate-limit.test.ts`, the one file of that name.
9. **Task 7:** the full list of existing `JfTest/…` routes is given, and none of them collides with the new ones. The task notes that stage 4 pins `RateLimitExceeded` only for a busy tuner (`jellyfin-livetv-watch.test.ts`), so the film stream-limit test is still needed.
10. **Task 9:** ROADMAP item 11 now replaces stage 4's "stage 4 of 5" line. CODEMAP gets a "Polish (stage 5)" bullet in the style of stage 3's and stage 4's bullets, with smoke steps `9a`–`9i`. The existing `fullTimeline` watch-out gets the audio-copy clause. The "Change -> retest" step is rewritten for the table as it is: there is no `services/playback.ts`, trickplay, skipSegments or Help row, so the tests go on the Jellyfin row and on the "playback start (`startPlayback`)" row, and no new rows are added. The decisions format is `… — Claude.` with no full stop before the dash, because stage 3's ledger flagged that slip.
11. **Task 10:** stages 3 and 4 merged as `7a`–`7h` and `8a`–`8j`, so the stage-5 steps stay `9a`–`9i` and go after the Live TV block. The planned `skip()` helper also replaces the three existing inline SKIP prints. `--token` has to get past the `if (!token) process.exit(1)` guard after `2a`. The run-as-user expectation now reads `SKIP 8a-8j`.
12. **Execution notes:** browse.ts's Task 2 entry mentions the alias. The dependency on stage 4 is now "already at HEAD". The fixture is named.
13. **Not taken from the ledgers, because they fall outside this plan's tasks:** stage 3's music, lyrics and playlist minors; stage 4's DVR, guide and series-timer minors; `tagFor` building a whole `programDto` (an `images.ts` efficiency point, while Task 6 changes only the cache header); and the smoke script's missing `SKIP 8e-8g` line and the 8h/8i cleanup. These stay in their ledgers.

- Verifier pass: Task 3 adds exported `jfTypeFilter` in `query.ts` so `search.ts` doesn't copy `TYPES`/`MEDIA_TYPES`; Task 7 lists the existing `JfTest/Fail` route.
