# Jellyfin apps, stage 4 (Live TV: channels, guide, watching, recordings and scheduling) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Plan file:** `docs/superpowers/plans/2026-12-21-jellyfin-apps-stage-4.md`

**Goal:** Jellyfin for Android TV, Swiftfin and Jellyfin's website (with the official phone apps that load it) show Vibe's Live TV: a Live TV section, the channel list in each person's own order with favourites, the TV guide, watching a channel through Vibe's own tuner sharing, completed recordings (watch, delete), and one-off and series recordings, all backed by Vibe's Live TV and DVR services and their permissions.

**Architecture:** A new route module `server/src/routes/jellyfin/livetv.ts` answers Jellyfin's `/LiveTv/*` and `/LiveStreams/*` calls. A query layer, `server/src/services/jellyfin/livetv.ts`, calls Vibe's Live TV and DVR services (`services/livetv/livetv.ts`, `services/dvr.ts`) and never reimplements their access rules. DTO builders go in `server/src/services/jellyfin/dto/livetv.ts`. Channels, programmes, timers (Vibe's scheduled recordings) and series timers (Vibe's recording rules) get GUID kinds in `jellyfin_ids`, and the Live TV section is a `view` GUID. Playing a channel runs Vibe's `playChannel` and always goes through Vibe's own HLS, with `LiveStreamId === PlaySessionId ===` the Vibe session id. So closing the stream, stopping it, a channel change or the reaper all end the Vibe session. Completed recordings stay ordinary library items: they play through stage 1's PlaybackInfo and are deleted with `DELETE /Items/{id}`.

**Tech Stack:** TypeScript (NodeNext, strict), Fastify 5, node:sqlite via `server/src/db.ts`, node:test, ffmpeg (already required) for the watching tests.

**Spec:** `docs/superpowers/specs/2026-12-20-jellyfin-apps-design.md` (stage 4 = "Delivery" item 4; the "Live TV" design section). Conventions model: `docs/superpowers/plans/2026-12-20-jellyfin-apps-stage-1.md` and the merged stage-1 code. **This plan builds on stage 2** (`docs/superpowers/plans/2026-12-21-jellyfin-apps-stage-2.md`), merged in PR #246 (commit `585f2de`); every stage-2 name below was checked against that code. **Stage 3 (music) is merged before this plan** (`docs/superpowers/plans/2026-12-21-jellyfin-apps-stage-3.md`, commits `6357943f..7e4fa277`); every stage-3 name below was checked against that merged code (listed in Global Constraints). Each task's Consumes line names the stage-2 and stage-3 interfaces it uses.

**Scope of this plan:** stage 4 only. This plan does not cover any of the following:
- tuner, guide-source and channel-mapping administration (Jellyfin's `TunerHosts`, `ListingProviders`, `ChannelMappings`): Task 3 adds only read-only stand-ins whose writes answer "Manage this in Vibe";
- recordings that are still in progress cannot be played;
- direct MPEG-TS play of a channel (Android TV's "direct stream live TV" option);
- the Help Centre article and its translations (stage 5).

## Global Constraints

- **Baseline:** `origin/main` with stage 2 merged (commit `585f2de`) and then stage 3. Stage 2 provides these interfaces (as merged), and nothing here plans them again:
  - the `view` JfKind (`services/jellyfin/ids.ts`; `TABLE_OF` is `{ item, media, library, user }`, so `view` is never pruned), `viewDto(view)` and `resolveItemGuid` accepting `view` and `media` GUIDs (`services/jellyfin/dto/item.ts`, stage-2 Tasks 8 and 11). The view details as stage 3 left them are under "Stage 3 interfaces" below;
  - `jfStreamIndex` (`services/jellyfin/dto/media.ts`, stage-2 Task 11);
  - `deviceSession(deviceRowId: string, itemId?: string): string | undefined` in `server/src/services/playback.ts`, and the report fallback in `report()` (`routes/jellyfin/userData.ts`), which uses it when `PlaySessionId` is missing, empty or `!getSession(sid)` (it does not check that the session is the caller's), with the item id only for an `item` GUID (stage-2 Task 12);
  - the `startsSession` route option (`routes/jellyfin/router.ts`): `dispatch` answers a `HEAD` on a route marked with it 200 with no body and never calls the handler. Only `GET /Items/{itemId}/PlaybackInfo` is marked; `HEAD` matches `GET` routes only (stage-2 Task 12);
  - `manageInVibe(path)` (`routes/jellyfin/router.ts`, stage-2 Task 7): it **returns** a 403 `HttpError` (message `'Manage this in Vibe: ' + path`, code `manage_in_vibe`), so callers write `throw manageInVibe(…)`;
  - `visibleCollections` and `hasVisibleCollection` (`services/jellyfin/query.ts`, stage-2 Task 8);
  - `routes/jellyfin/dashboard.ts` (stage-2 Task 10): `GET /System/Configuration/{key}` answers `{}` for every key, and a `writes` table of `[method, pattern, vibePath]` rows is registered as `throw manageInVibe(vibePath)`;
  - also already true on `main`: `dto/user.ts` hard-codes `EnableLiveTvAccess: false` and `EnableLiveTvManagement: false`; `/Items/Latest` (`routes/jellyfin/browse.ts latest()`) already answers `[]` for any `ParentId` that doesn't resolve to a library; `/Items/Counts` answers `ProgramCount: 0` (left as is); `JfMediaSource` is a module-local alias (`Record<string, unknown>`) in `dto/media.ts`, not exported; `msToTicks` is in `services/jellyfin/ticks.ts`.
- **Stage 3 interfaces this plan relies on (as merged, checked at `7e4fa277`):**
  - `itemDtos(user: User, items: Item[], opts: { full?: boolean } = {}): JfItem[]` (`dto/item.ts`): loads credits, visible artists and `jellyfin_lyrics` once per page, then calls `itemDto` per item. `single()` (`/Items/{id}`, `/Users/{u}/Items/{id}`) returns `itemDtos(user, [r.item], { full: true })[0]`; `browse.ts`'s local `dtos(u, items)` wraps it for every list there; `playlists.ts`, `music.ts` and `/Items/{id}/Ancestors` use it too. (`music.ts`'s `/Artists/{name}` and `browse.ts`'s `Movies/Recommendations` `CategoryId` still call `itemDto` directly; neither can be a recording's item.)
  - `viewDto(view: 'collections' | 'playlists')`: both are `Type: 'CollectionFolder'` (`CollectionType` `boxsets` / `playlists`). `resolveItemGuid`'s view branch is `m.vibeId === 'collections' || m.vibeId === 'playlists' ? { kind: 'view', view: m.vibeId } : null`. The module-local `Resolved` union is `item | library | view ('collections' | 'playlists') | person/genre/studio`; `single()` ends with `return nameItemDto(r.kind, r.name)`, so every new kind needs its own branch before that line or the typecheck fails.
  - `itemsQuery` (`services/jellyfin/query.ts`): `if (r?.kind === 'view') { if (r.view === 'playlists') playlistsView = true; else collectionsView = true; } else if (r?.kind !== 'item') return empty;`. The `else` still treats **any** other view as the Collections view, so Task 1 has to narrow it. Any non-view, non-item resolution (library is handled before; channel, programme, recording folder) already gives the empty page.
  - `views()` (`routes/jellyfin/items.ts`) pushes `viewDto('collections')` when `hasVisibleCollection(user)`, then `viewDto('playlists')` when `hasVisiblePlaylist(user)` (`query.ts`).
  - `itemDto` sets `CanDelete: it.type === 'playlist' && !!it.mine && !it.generated` (every other item `false`).
  - `bodyField(body, name)` is exported from `routes/jellyfin/router.ts`; `userData.ts` imports it as `field` (`import { bodyField as field, route, type JfCall } from './router.js'`), so `report()` reads every body value through `field(c.body, …)`.
  - `DELETE /Items/{itemId}` is registered once, at the end of `routes/jellyfin/playlists.ts`: `const r = resolveItemGuid(u, c.params.itemId); if (!r) throw notFound(…)`; an `item` of type `playlist` → `assertWritablePlaylist` + `deletePlaylistRow` → 204; everything else → `throw manageInVibe('/')`. `resolveItemGuid` already runs `getItem` (library access, ratings, tags) for an `item` GUID and answers null for an item the caller can't see, so that handler never reveals a hidden item.
  - `route()`'s new `head?: Handler` option (`router.ts`): on a `HEAD`, `dispatch` runs `head` in place of the handler; a `startsSession` route **without** `head` is still answered 200 with no body before any handler runs. Only `/Audio/{itemId}/universal` has a `head`; `GET /Items/{itemId}/PlaybackInfo` keeps `startsSession` and no `head`, so a `HEAD` on a channel's PlaybackInfo starts nothing with no work here.
  - `/Audio/{itemId}/universal` and `/Audio/{itemId}/stream[.{container}]` (`playback.ts`) take `item` GUIDs of `track` / `bookpart` / `podcastepisode` only; a channel GUID there is 404 (`vibeIdOf(…, 'item')` is null), which is this plan's "no audio-only universal for radio". The universal handler 302s to `/videos/{item guid}/hls/{sid}/master.m3u8`, i.e. through the same `hls()` route Task 5 kind-checks.
  - `GET /Items/{itemId}/Ancestors` (`items.ts`): `[]` for anything `resolveItemGuid` resolves to other than an `item` (and for collections and playlists), else the visible parents and the library. Channels, programmes and recording folders therefore answer `[]` and a recording's item answers its DVR library, with no change in this plan.
  - `serveItemImage` (`routes/jellyfin/images.ts`, renamed from the module-local `image` and exported; `music.ts`'s artist images reuse it), so `tagFor` changes also run under `/Artists/{name}/Images/*`.
  - Test fixtures live in `server/test/fixtures/jellyfin/` (`music.ts` `seedMusic(p)`, `musicFiles.ts` `makeMusicFiles(p)`, which calls `config.ffmpeg` through `spawnSync`); `live.ts` follows that layout.
  - smoke steps `7a`–`7h` in `scripts/jellyfin-smoke.mjs`, inside `const musicView = views.find(…); if (!musicView) console.log('SKIP 7a-7h (no music library)'); else { … }` (this plan's steps are `8a`–`8j`, after that block and before the final PASSED/FAILED line).
  - `toInt(v, def, min, max)` (`util/misc.ts`) is how `browse.ts`, `playlists.ts`, `music.ts` and `itemsQuery` clamp paging values; the clamps below use it.
- **The website's CSP** (`routes/jellyfin/web.ts`, stage 2) needs no change: channel logos, programme icons and the live HLS all come from Vibe's own origin (`img-src 'self'`, `media-src 'self' blob:`, `connect-src 'self'`).
- **Who has Live TV** (spec "Permissions"):
  - `liveTvAllowed(u) = getBranding().features.liveTv && (u.allowLiveTv || u.isAdmin) && !u.disabled`. A Kids profile's `allowLiveTv` is already false unless `profileSettings().kidsLiveTv` is on (`services/auth.ts`).
  - Without it, a user gets the following:
    - `Policy.EnableLiveTvAccess: false`;
    - no Live TV view;
    - 403 `{ Message }` on every `/LiveTv/*` read (the message from Vibe's `assertLive`);
    - 404 for channel and programme GUIDs in `/Items/{id}`;
    - `ErrorCode: 'NotAllowed'` from PlaybackInfo on a channel.
- **Who may record:** `liveTvManagement(u) = liveTvAllowed(u) && dvrAllowed(u)`. `dvrAllowed` comes from `services/dvr.ts`; Task 1 exports it, and its rule does not change. `Policy.EnableLiveTvManagement` is that value.
  - Without it, `/LiveTv/Timers`, `/LiveTv/SeriesTimers`, `/LiveTv/Recordings` and `/LiveTv/Recordings/Folders` answer **empty lists**, so the website's tabs still open.
  - Every write (create, change, cancel, delete) answers 403.
  - Watching still works.
- **Vibe's rules hold on every new list and stream:**
  - Channels and programmes come only through `channelWhere` / `accessibleChannelRow` / `listChannels` / `getChannel`, which apply hidden channels and categories and disabled sources.
  - Timers and series timers come only through `listRecordings` / `listRules` / `scheduleRecording` / `cancelRecording` / `createRule` / `updateRule` / `deleteRule`, plus the new `dvr.ts` helpers that reuse `visibleRecordingSql`.
  - Completed recordings come only through `itemsByIds` / `getItem`, so library access, parental ratings, blocked and allowed tags and `kidsHideUnrated` apply.
  - A channel is played only through `playChannel`, which applies remote access, stream limits, the viewing schedule, tuner and connection limits, tuner sharing and catch-up. `serveHls` re-checks Live TV permission and the viewing window on every segment.
  - Transcode permission: Vibe's own Live TV does not apply it to live re-encodes, so the Jellyfin answer must equal what Vibe's own play route gives the same user (pinned in Task 5). For recordings it applies through `startPlayback`.
  - No raw `SELECT` on `channels`, `programs`, `recordings` or `recording_rules` without one of these filters. Two batched look-ups are allowed exceptions, because every id they take came out of a filtered query first: the `programs` rows by id for a page of recordings (the ids are `program_id`s of rows that passed `visibleRecordingSql`), and `channelsByIds` (Task 4) on channel ids from an access-filtered query or from such recordings.
- **Malformed input never gives a 500.** Paging values are clamped (`startIndex` ≥ 0; `limit` 0 to the route's cap, so `Limit=-1` never means "no limit" to SQLite and `Limit=0` gives zero items); dates that `Date` can't parse answer 400 (`badRequest`); list values skip anything that isn't a string; GUIDs of the wrong kind answer 404. Each route group's test file has one test that sends `{ StartIndex: -5, Limit: -1, MinStartDate: 'x', ChannelIds: [5, null] }` (as query or body, whichever the group reads) and asserts a status below 500.
- **GUID kinds:** `channel` (Vibe channel id), `program` (`programs.id`, including `sh:` ids), `timer` (`recordings.id`) and `seriestimer` (`recording_rules.id`) are pruned daily with their table. The Live TV view is `toGuid('view', 'livetv')`, which is never pruned (recon-gaps G7).
  - **Programme GUIDs are ephemeral.** A guide refresh that moves a programme's start gives it a new Vibe id, and programmes are deleted 8 days after they end. A stale programme GUID answers **404** everywhere (`/Items/{id}`, `/LiveTv/Programs/{id}`, `Timers/Defaults`, `POST /LiveTv/Timers`), never 500, and `pruneJellyfinIds` deletes its row at the next daily cleanup.
  - Lists that hand out many GUIDs (channels, their current programmes, guide pages, timers) warm them first with `toGuids` (one transaction), and build that list's DTOs inside one `db.tx`, so the `registerRemoteImage` writes for programme icons are one transaction per request, not one per row.
  - `pruneJellyfinIds` runs its delete loop inside one `db.tx` (about 24,000 programme rows a day are pruned).
- **Radio channels** are `ChannelType: 'Radio'` with `MediaType: 'Video'` (recon-gaps G8): they play through the same HLS path. Audio-only `/Audio/{channel}/universal` is not added.
- **No provider address leaves the server.** Every Jellyfin live stream goes through Vibe's HLS (`playChannel` with `forceHls: true, restreamOnly: true`). A provider's own `.m3u8` (it may carry credentials) is never a `Path`, `TranscodingUrl` or anything else in an answer.
- **Live stream identity:** `MediaSource.LiveStreamId`, `PlaySessionId` and the `PlaySessionId` query value in `TranscodingUrl` are all the Vibe session id. Any of these ends the Vibe session (`stopSession`), and then `onStop` releases the shared job:
  - `/LiveStreams/Close?liveStreamId=…`;
  - `/Sessions/Playing/Stopped` (with `PlaySessionId`, `LiveStreamId`, or neither, through the device fallback);
  - `DELETE /Videos/ActiveEncodings?playSessionId=…`;
  - a new PlaybackInfo on the same device (`registerSession` replaces the old session);
  - the reaper (2 min without segment requests).

  Tuner sharing, tuner limits and catch-up stay Vibe's. `AutoOpenLiveStream: false` starts nothing.
- **Times:**
  - `StartDate` and `EndDate` are ISO 8601 UTC with `Z` and are never null on programmes, timers or series timers.
  - `RunTimeTicks` is `msToTicks(end − start)` on programmes and absent on a live `MediaSource`.
  - Padding seconds convert to minutes rounding up, clamped by Vibe to 0–120.
- **Enums exactly as Jellyfin spells them:**
  - `Type`: `'TvChannel'`, `'Program'`, `'Timer'`, `'SeriesTimer'`, `'UserView'`;
  - `ChannelType`: `'TV'` or `'Radio'`;
  - `Status` (RecordingStatus): `New`, `InProgress`, `Completed`, `Cancelled`, `ConflictedOk`, `ConflictedNotOk`, `Error`;
  - `KeepUntil`: `'UntilDeleted'`;
  - `DayPattern`: `Daily`, `Weekdays`, `Weekends`, or null;
  - `Days`: `Sunday` to `Saturday`.
- **Response shapes:** every new answer type gets a required-key test in the stage-1 style (`for (const k of [...]) assert.ok(k in x, k)`). The keys are the field names of the matching Jellyfin 12.4 OpenAPI schema; only names are used, never text from it, and `openapi.json` is never committed. The lists are written out in each task.
- Stage-1 and stage-2 constraints still hold:
  - PascalCase fields; 32-hex GUIDs out, dashed or undashed in any case in;
  - URLs returned to apps are relative and do not start with `/jellyfin`;
  - a query token opens `GET` media routes only;
  - off means 404 everywhere.
- **No new npm dependencies.** Nothing in `shared/` changes and no locale strings are added. If an implementer finds one is needed, add the key to `shared/src/locales/{en,es,fr,it,ro}.ts` (or the type to `shared/src/types.ts`), run `node scripts/sync-types.mjs`, and commit every copy it writes.
- **Code conventions:**
  - Server imports use `.js` specifiers.
  - Tests import `../src/…ts` dynamically after setup.
  - Export only what another file or a test imports.
  - Migrations: none in this stage.
- **Commands:**
  - One server test file: `cd server && node --disable-warning=ExperimentalWarning --import tsx --import ./test/setup.ts --test test/<file>.test.ts`
  - Typecheck: `npm run build -w shared && npx tsc --noEmit -p server`
  - Whole suite: `npm test`
- Commit messages are plain English starting `Jellyfin apps: `.

## Review Focus

1. **Flipping channels on a one-tuner source.**
   - Android TV sends `DELETE /Videos/ActiveEncodings`, then a new PlaybackInfo; the website sends only a new PlaybackInfo. Either way the next channel starts, never `RateLimitExceeded`, and the old session and its job are freed.
   - A second device asking for another channel on the same full source still gets `RateLimitExceeded`, because the tuner limit stays Vibe's.
   - A late `Stopped` for the old channel (its session already replaced) answers 204 and leaves the new channel playing.
   - The test fixtures run in `separate` source mode with distinct guide keys, so the one-tuner fixture can't fail over to another fixture's copy of the channel.
   - Pinned in Task 5.
2. **A stale programme GUID** (the guide refreshed and moved the start, or the programme was pruned 8 days after it ended).
   - It answers 404 from `/Items/{id}`, `/LiveTv/Programs/{id}`, `/LiveTv/Timers/Defaults?programId=` and `POST /LiveTv/Timers`. It is never a 500, and no recording row is made.
   - The next prune removes its row.
   - Pinned in Tasks 4 and 6.
3. **Permission taken away while in use.**
   - Live TV is revoked mid-stream: the next playlist or segment request answers 403, `/LiveTv/Channels` answers 403, and the view and `EnableLiveTvAccess` go.
   - DVR is revoked: the timer list is empty and `POST /LiveTv/Timers` answers 403.
   - The viewing window ends: PlaybackInfo answers `NotAllowed`.
   - Pinned in Tasks 1, 5 and 6.
4. **Filters in the forms the apps send them.**
   - Swiftfin sets all five `is*` flags explicitly, so `false` means "not that", not "any".
   - The website sends `channelIds` as one comma-joined string, in the query or a POST body.
   - GUIDs may be dashed and upper-case.
   - All of these give the same results as the plain form.
   - Pinned in Task 4.
5. **Another person's timer, series timer or recording GUID.**
   - It is not listed (series timers), or listed read-only with `CanDelete: false` (recordings and timers on a channel the caller may watch, which is Vibe's own `visibleRecordingSql` rule).
   - `GET` of another person's series timer answers 404.
   - `DELETE` answers 403 or 404, and nothing is cancelled, deleted or rescheduled.
   - Pinned in Tasks 6, 7 and 8.

---

### Task 1: Live TV access, GUID kinds and the Live TV view

**Files:**
- Modify: `server/src/services/jellyfin/ids.ts`
- Modify: `server/src/services/dvr.ts` (export `dvrAllowed`, body unchanged)
- Create: `server/src/services/jellyfin/livetv.ts`
- Modify: `server/src/services/jellyfin/dto/user.ts` (the two policy flags)
- Modify: `server/src/services/jellyfin/dto/item.ts` (`viewDto('livetv')`, `resolveItemGuid` for it)
- Modify: `server/src/routes/jellyfin/items.ts` (`/UserViews`)
- Modify: `server/src/services/jellyfin/query.ts`. With the Live TV view as `ParentId`, `/Items` returns the empty page. `/Items/Latest` already answers `[]` for any `ParentId` that isn't a library (stage 2's `latest()` in `browse.ts`), so `browse.ts` is not changed; the test pins it.
- Create: `server/test/fixtures/jellyfin/live.ts` (shared Live TV test fixture; not a `.test.ts`, so the glob doesn't run it)
- Test: `server/test/jellyfin-livetv-access.test.ts`

**Interfaces:**
- Consumes (stage 2, as merged):
  - `JfKind` with `'view'`, `TABLE_OF` and `pruneJellyfinIds` (`ids.ts`);
  - `viewDto(view)` and the `{ kind: 'view'; view }` branch of `resolveItemGuid` (stage-2 Task 8);
  - stage-2's `views()` in `routes/jellyfin/items.ts` (`/UserViews` and `/Users/{userId}/Views`), which appends the Collections view when `hasVisibleCollection(user)`;
  - the `EnableLiveTvAccess` / `EnableLiveTvManagement` lines of `userDto` (`dto/user.ts`, both `false` today).
- Consumes (stage 3, as merged): `viewDto(view: 'collections' | 'playlists')`, `resolveItemGuid`'s `collections || playlists` view test, `itemsQuery`'s view branch (`if (r.view === 'playlists') playlistsView = true; else collectionsView = true;`), and `views()` pushing the Playlists view (`hasVisiblePlaylist`) after the Collections view.
- Consumes (Vibe): `getBranding` (`services/branding.ts`), `assertLive` (`services/livetv/livetv.ts`).
- Produces:
  - `JfKind = … | 'view' | 'channel' | 'program' | 'timer' | 'seriestimer'`.
  - `TABLE_OF` gains `channel: 'channels'`, `program: 'programs'`, `timer: 'recordings'` and `seriestimer: 'recording_rules'`. `view` stays out.
  - `toGuids(kind: JfKind, vibeIds: readonly string[]): Map<string, string>` (vibe id → GUID). It does the same as `toGuid` for each id, in this order:
    1. cache hits first;
    2. then one `SELECT guid, vibe_id FROM jellyfin_ids WHERE kind = ? AND vibe_id IN (…)` per 500 ids;
    3. then the missing rows are inserted inside one `db.tx`.

    Every result is put in the cache.
  - `pruneJellyfinIds` wraps its per-kind delete loop in one `db.tx` (behaviour unchanged).
  - `dvr.ts`: `export function dvrAllowed(user: User): boolean`.
  - `services/jellyfin/livetv.ts`:
    - `liveTvAllowed(user: User): boolean`
    - `liveTvManagement(user: User): boolean` (formulas in Global Constraints)
  - `dto/user.ts`: `EnableLiveTvAccess: liveTvAllowed(u)`, `EnableLiveTvManagement: liveTvManagement(u)`.
  - `viewDto(view: 'collections' | 'playlists' | 'livetv')`. For `'livetv'` it returns `{ Id: toGuid('view', 'livetv'), ServerId: serverGuid(), Name: 'Live TV', Type: 'UserView', CollectionType: 'livetv', IsFolder: true, ImageTags: {}, BackdropImageTags: [] }` (the other two views keep their `Type: 'CollectionFolder'`).
  - `resolveItemGuid`:
    - the view `livetv` resolves to `{ kind: 'view', view: 'livetv' }` only when `liveTvAllowed(user)`, else null (the `Resolved` union's view member becomes `'collections' | 'playlists' | 'livetv'`);
    - `collections` and `playlists` stay as stage 3 left them; any other `view` vibe id is null.
  - `/UserViews` (both paths, `views()` in `items.ts`) appends `viewDto('livetv')` last (after stage 2's Collections view and stage 3's Playlists view) when `liveTvAllowed(user)`.
  - `itemsQuery`: `ParentId` = the Live TV view gives the empty page. In stage 3's view branch, turn the bare `else collectionsView = true` into `else if (r.view === 'collections') collectionsView = true; else return empty;`; otherwise the Live TV view would list collections. `/Items/Latest` (both paths) with that `ParentId` already gives `[]` (no change), and so does the smoke script's step `4c` (`Latest` for each view), which will now include the Live TV view.
  - Fixture `server/test/fixtures/jellyfin/live.ts`: `liveFixture(app: FastifyInstance, prefix: string, opts?: { maxConnections?: number; separate?: boolean }): Promise<LiveFx>` (`LiveFx` fields: `ch`, `prog`, `src: string` — the `live_sources.id` — `user`, `tok`, `get`, `post`, `del`), and `at(h: number): string` (the ISO time `h` hours from now, exported for Tasks 4–8).
    - **Two fixtures in one database must not be copies of each other.** In Vibe's default failover mode, channels with the same name and number on another enabled source are copies (`channelCopies`, `backupRows`, `planRecordings`, `listChannels`' dedupe), and `EFF_EPG_SQL` joins programmes on the guide key alone. So:
      - every guide key is prefixed with the fixture's prefix (`${prefix}.one.tv` below is written `one.tv`);
      - `opts.separate` calls `updateSettings({ liveTvSourceMode: 'separate' })` (as `dvr-fallback.test.ts` does), and the test file's `after()` sets it back to `'failover'`. The watch (Task 5) and timers (Task 6) test files pass `separate: true` to both of their fixtures, so the one-tuner fixture never fails over to, or plans a recording on, the unlimited one.
    - **Source and categories:** source `${prefix}-src`, type `m3u`, `proxy_streams: 1`, `max_connections: opts.maxConnections ?? null`. Category `${prefix}-ok` is visible; `${prefix}-adult` is hidden.
    - **Channels:** `fx.ch.<key>` is the Vibe id. `name` / `number` / `epg_channel_id` / category (guide keys carry the `${prefix}.` prefix):

      | Key | Name | Number | Guide key | Category | Other |
      |---|---|---|---|---|---|
      | `one` | `One` | 1 | `one.tv` | ok | |
      | `two` | `Two` | 2 | `two.tv` | ok | |
      | `twin` | `Two HD` | 12 | `two.tv` | ok | shares Two's guide |
      | `radio` | `Radio One` | 3 | `radio.fm` | ok | `radio = 1` |
      | `nonum` | `No Number` | null | `nonum.tv` | ok | |
      | `hidden` | `Secret` | 9 | `hidden.tv` | adult | `logo_url` `http://127.0.0.1:9/secret.png` (so the logo test has a logo to refuse) |

      Each channel's `stream_url` is `http://127.0.0.1:9/<key>.ts`; Task 5 points them at a real stream.
    - **Programmes** (`fx.prog.<key>`; times are hours from now; guide keys prefixed as above):

      | Key | Title | Category | Guide key | Start, end | Other |
      |---|---|---|---|---|---|
      | `newsNow` | `Evening News` | `News` | one.tv | −0.5, +0.5 | |
      | `movieNext` | `Big Film` | `Movie` | one.tv | +0.5, +2.5 | |
      | `sportsLater` | `Match Day` | `Sports` | one.tv | +3, +4 | |
      | `kidsLater` | `Cartoon Time` | `Children` | one.tv | +4, +4.5 | |
      | `seriesLater` | `Detective` | `Drama` | one.tv | +5, +6 | subtitle `The Case`, `episode_num` `2.4.`, `is_new` 1 |
      | `seriesTomorrow` | `Detective` | `Drama` | one.tv | +29, +30 | subtitle `Another Case`, `episode_num` `2.5.` |
      | `ended` | `Old Show` | | one.tv | −3, −2 | |
      | `twoNow` | `Two Now` | `Documentary` | two.tv | −0.25, +0.75 | |
      | `hiddenNow` | `Secret Show` | | hidden.tv | −0.5, +0.5 | |
      | `hiddenLate` | `Far Future` | | hidden.tv | +100, +101 | |
    - **Users** (`fx.user.<key>` is the `User`, `fx.tok.<key>` is a token issued on device `${prefix}-<key>`, platform `androidtv`):
      - `admin` (`isAdmin`);
      - `viewer` and `viewer2` (`allowLiveTv`, `allowDvr`);
      - `liveOnly` (`allowLiveTv`, `allowDvr: false`);
      - `noLive` (`allowLiveTv: false`);
      - `kids`: a profile of `viewer` made with `profiles.createProfile`, then `UPDATE users SET profile_kids = 1`.
    - **Setup:** calls `setJellyfinEnabled(true, admin)`.
    - **Helpers:** `fx.get(url, tok = fx.tok.viewer)`, `fx.post(url, body?, tok?)`, `fx.del(url, tok?)`. Each prefixes `/jellyfin` and sends `X-Emby-Token`, plus `content-type: application/json` when there is a body.

- [ ] **Step 1: Create the fixture and write the failing tests** in `jellyfin-livetv-access.test.ts`.

```ts
test('policy flags and the Live TV view follow Vibe’s permissions', async () => {
  for (const [who, live, manage] of [['admin', true, true], ['viewer', true, true], ['liveOnly', true, false], ['noLive', false, false], ['kids', false, false]] as const) {
    const me = (await fx.get('/Users/Me', fx.tok[who])).json();
    assert.equal(me.Policy.EnableLiveTvAccess, live, who);
    assert.equal(me.Policy.EnableLiveTvManagement, manage, who);
    const v = (await fx.get('/UserViews', fx.tok[who])).json().Items.find((i: any) => i.CollectionType === 'livetv');
    assert.equal(!!v, live, who);
    if (v) {
      assert.equal(v.Id, toGuid('view', 'livetv'));
      assert.equal(v.Type, 'UserView');
    }
  }
});
test('the server switch: Live TV off removes the view and both flags for everyone', async () => {
  const before = getBranding().features;
  updateBranding({ features: { ...before, liveTv: false } } as any);
  try {
    const me = (await fx.get('/Users/Me', fx.tok.admin)).json();
    assert.equal(me.Policy.EnableLiveTvAccess, false);
    assert.equal(me.Policy.EnableLiveTvManagement, false);
    assert.equal((await fx.get(`/Items/${toGuid('view', 'livetv')}`, fx.tok.admin)).statusCode, 404);
  } finally {
    updateBranding({ features: before } as any);
  }
  updateBranding({ features: { ...before, dvr: false } } as any);
  try {
    assert.equal((await fx.get('/Users/Me')).json().Policy.EnableLiveTvManagement, false);
  } finally {
    updateBranding({ features: before } as any);
  }
});
test('the view resolves, lists nothing, and is 404 without Live TV', async () => {
  const g = toGuid('view', 'livetv');
  assert.equal((await fx.get(`/Items/${g}`)).json().CollectionType, 'livetv');
  assert.equal((await fx.get(`/Items?ParentId=${g}`)).json().TotalRecordCount, 0);
  assert.deepEqual((await fx.get(`/Items/Latest?ParentId=${g}`)).json(), []);
  assert.equal((await fx.get(`/Items/${g}`, fx.tok.noLive)).statusCode, 404);
});
test('toGuids matches toGuid and makes each row once', () => {
  const ids = Array.from({ length: 1200 }, (_, i) => `p${i}`);
  const m = toGuids('program', ids);
  assert.equal(m.size, 1200);
  assert.equal(m.get('p7'), toGuid('program', 'p7'));
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) n FROM jellyfin_ids WHERE kind = 'program' AND vibe_id LIKE 'p%'")!.n, 1200);
  assert.deepEqual(toGuids('program', ids), m);
});
test('prune: live kinds go with their rows; the view never does', () => {
  const ch = toGuid('channel', fx.ch.one), gone = toGuid('channel', 'no-such-channel');
  const prog = toGuid('program', fx.prog.ended), t = toGuid('timer', 'no-such-rec'), st = toGuid('seriestimer', 'no-such-rule');
  db.run('DELETE FROM programs WHERE id = ?', fx.prog.ended);
  pruneJellyfinIds();
  assert.ok(fromGuid(ch));
  for (const g of [gone, prog, t, st]) assert.equal(fromGuid(g), null);
  assert.deepEqual(fromGuid(toGuid('view', 'livetv')), { kind: 'view', vibeId: 'livetv' });
});
```

- [ ] **Step 2: Run** `jellyfin-livetv-access.test.ts`. Expected: FAIL (policy flags false, no view, `toGuids` not exported).
- [ ] **Step 3: Implement** everything listed under Interfaces.
- [ ] **Step 4: Run** `jellyfin-livetv-access.test.ts`, `jellyfin-ids.test.ts`, `jellyfin-collections.test.ts`, `jellyfin-playlists.test.ts` (stage 3: the views and `itemsQuery`'s view branches), `jellyfin-items.test.ts` (`/UserViews`, single items, Ancestors), `jellyfin-signin.test.ts` and `dvr-permissions.test.ts`. Expected: PASS. Run the typecheck.
- [ ] **Step 5: Commit.** `git add server/src/services/jellyfin/ids.ts server/src/services/dvr.ts server/src/services/jellyfin/livetv.ts server/src/services/jellyfin/dto/user.ts server/src/services/jellyfin/dto/item.ts server/src/routes/jellyfin/items.ts server/src/services/jellyfin/query.ts server/test/fixtures/jellyfin/live.ts server/test/jellyfin-livetv-access.test.ts && git commit -m "Jellyfin apps: Live TV permissions, GUID kinds and the Live TV view"`

---

### Task 2: Channel, programme and live media source DTOs

**Files:**
- Create: `server/src/services/jellyfin/dto/livetv.ts`
- Test: `server/test/jellyfin-livetv-dto.test.ts` (pure: builds `Channel` and `Program` objects by hand)

**Interfaces:**
- Consumes:
  - `Channel` and `Program` (`@mediamax/shared`);
  - `toGuid`, `serverGuid` (`ids.ts`);
  - `imageTag` (`dto/item.ts`);
  - `imageUrl`, `registerRemoteImage` (`services/images.ts`);
  - `msToTicks` (`services/jellyfin/ticks.ts`);
  - `JfItem` (`dto/item.ts`). `JfMediaSource` below means `Record<string, unknown>`: stage 2 keeps that alias module-local in `dto/media.ts`, so declare the same local alias here rather than editing `dto/media.ts`.
- Produces:
  - `type ProgramFlags = { IsMovie: boolean; IsNews: boolean; IsSports: boolean; IsKids: boolean; IsSeries: boolean; IsPremiere: boolean; IsRepeat: boolean; IsLive: false }`.
  - `FLAG_WORDS: Readonly<Record<'movie' | 'news' | 'sports' | 'kids', readonly string[]>>` = `{ movie: ['movie', 'film'], news: ['news'], sports: ['sport'], kids: ['child', 'kids', 'animation', 'family'] }`. Matched as lower-case substrings of `category`. Task 4 builds its SQL from this same constant.
  - `programFlags(p: Pick<Program, 'category' | 'episodeNum' | 'subtitle' | 'isNew'>): ProgramFlags`:
    - `IsSeries` = (a non-empty `episodeNum` or `subtitle`) && !`IsMovie`;
    - `IsPremiere` = `isNew`;
    - `IsRepeat` = `!isNew && IsSeries`.
  - `type FlagFilter = Partial<Record<'IsMovie' | 'IsSeries' | 'IsNews' | 'IsKids' | 'IsSports', boolean>>`.
  - `matchesFlags(f: ProgramFlags, filter: FlagFilter): boolean`. The flags asked `true` are OR-ed: at least one must hold, when any is asked `true`. Every flag asked `false` must not hold. An empty filter matches everything.
  - `episodeNumbers(raw: string | null): { season?: number; episode?: number }`:
    - XMLTV `xmltv_ns` `S.E.P`, zero-based: `'2.4.'` → `{ season: 3, episode: 5 }`; `'.4.'` → `{ episode: 5 }`; `'2.4/10.0'` → `{ season: 3, episode: 5 }`;
    - `S03E05` / `s3e5` text → `{ season: 3, episode: 5 }`;
    - anything else → `{}`.
  - `channelDto(c: Channel, opts?: { currentProgram?: boolean }): JfItem` →
    `{ Id: toGuid('channel', c.id), ServerId, Name: c.name, SortName: c.name, Type: 'TvChannel', MediaType: 'Video', ChannelType: c.radio ? 'Radio' : 'TV', IsFolder: false, LocationType: 'Remote', PlayAccess: 'Full', ImageTags, BackdropImageTags: [], UserData }`, plus:
    - `Number` and `ChannelNumber`: `String(c.number)`, only when the number is not null;
    - `ImageTags`: `{ Primary: imageTag(c.logoUrl) }` when there is a tag, else `{}`; `PrimaryImageAspectRatio: 1` with a tag;
    - `UserData` = `channelUserData(c)`;
    - `CurrentProgram: programDto(c.nowPlaying, c, {})` when `opts.currentProgram && c.nowPlaying`.
  - `channelUserData(c: Pick<Channel, 'id' | 'favorite'>)` → `{ IsFavorite: c.favorite, Played: false, PlaybackPositionTicks: 0, PlayCount: 0, Key: <channel guid>, ItemId: <channel guid> }`.
  - `programDto(p: Program, ch: Pick<Channel, 'id' | 'name' | 'logoUrl'>, opts: { images?: boolean; timer?: { id: string; ruleId: string | null } | null }): JfItem` →
    `{ Id: toGuid('program', p.id), ServerId, Name: p.title, Type: 'Program', MediaType: 'Video', IsFolder: false, LocationType: 'Remote', ChannelId: toGuid('channel', ch.id), ChannelName: ch.name, StartDate, EndDate, RunTimeTicks, ...programFlags(p), Genres: p.category ? [p.category] : [], ImageTags, BackdropImageTags: [], UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0, PlayCount: 0, Key: Id, ItemId: Id } }`, plus:
    - `EpisodeTitle: p.subtitle` when present, and `Overview: p.description`;
    - `StartDate` / `EndDate` as `new Date(…).toISOString()`;
    - `ChannelPrimaryImageTag` when the channel has a logo tag;
    - `ParentIndexNumber` / `IndexNumber` from `episodeNumbers`;
    - `ImageTags.Primary` (only when `opts.images !== false` and `p.iconUrl` gives a tag) = `imageTag(imageUrl(registerRemoteImage(p.iconUrl, { untrusted: true })))`;
    - `TimerId: toGuid('timer', opts.timer.id)` and `SeriesTimerId: toGuid('seriestimer', ruleId)` when present.
  - `liveMediaSourceDto(ch: Channel, play: { sessionId: string; token: string } | null): JfMediaSource` →
    `{ Id: toGuid('channel', ch.id), Protocol: 'Http', Type: 'Default', IsRemote: false, Container: 'ts', Name: ch.name, IsInfiniteStream: true, RequiresOpening: play === null, RequiresClosing: true, RequiresLooping: false, ReadAtNativeFramerate: false, SupportsProbing: false, SupportsDirectPlay: false, SupportsDirectStream: false, SupportsTranscoding: true, TranscodingSubProtocol: 'hls', TranscodingContainer: 'ts', HasSegments: false, MediaStreams: [], ETag: Id }`, plus:
    - without `play`: `OpenToken: Id`;
    - with `play`: `LiveStreamId: play.sessionId` and
      `TranscodingUrl: '/videos/' + Id + '/hls/' + sid + '/index.m3u8?ApiKey=' + encodeURIComponent(token) + '&PlaySessionId=' + sid + '&LiveStreamId=' + sid`.

- [ ] **Step 1: Write the failing tests.**

```ts
const ch: Channel = { id: 'c1', sourceId: 's', number: 7, name: 'Seven', logoUrl: '/api/v1/images/abc.sig', categoryId: null, categoryName: null, hasArchive: false, archiveDays: 0, favorite: true, hidden: false, epgChannelId: 'x', radio: false } as Channel;
const prog = (o: Partial<Program>): Program => ({ id: 'p1', channelId: 'c1', title: 'T', subtitle: null, description: null, start: '2026-12-21T20:00:00.000Z', end: '2026-12-21T21:00:00.000Z', category: null, iconUrl: null, episodeNum: null, isNew: false, recordingId: null, ...o });
test('flags from the category, episode number and new flag', () => {
  assert.deepEqual(programFlags(prog({ category: 'Feature Film' })), { IsMovie: true, IsNews: false, IsSports: false, IsKids: false, IsSeries: false, IsPremiere: false, IsRepeat: false, IsLive: false });
  assert.equal(programFlags(prog({ category: 'Movie', subtitle: 'x' })).IsSeries, false);
  const s = programFlags(prog({ category: 'Drama', episodeNum: '2.4.' }));
  assert.equal(s.IsSeries, true);
  assert.equal(s.IsRepeat, true);
  assert.equal(programFlags(prog({ episodeNum: '2.4.', isNew: true })).IsPremiere, true);
  assert.equal(programFlags(prog({ category: "Children's" })).IsKids, true);
  assert.equal(programFlags(prog({ category: 'Sports news' })).IsSports, true);
});
test('flag filters: true ones are OR-ed, false ones exclude', () => {
  const movie = programFlags(prog({ category: 'Movie' })), sport = programFlags(prog({ category: 'Sport' })), plain = programFlags(prog({}));
  const f = { IsMovie: true, IsSports: true };
  assert.deepEqual([movie, sport, plain].map((x) => matchesFlags(x, f)), [true, true, false]);
  const allFalse = { IsMovie: false, IsSeries: false, IsNews: false, IsKids: false, IsSports: false };
  assert.deepEqual([movie, sport, plain].map((x) => matchesFlags(x, allFalse)), [false, false, true]);
  assert.equal(matchesFlags(plain, {}), true);
});
test('episode numbers', () => {
  assert.deepEqual(episodeNumbers('2.4.'), { season: 3, episode: 5 });
  assert.deepEqual(episodeNumbers('.4.'), { episode: 5 });
  assert.deepEqual(episodeNumbers('2.4/10.0'), { season: 3, episode: 5 });
  assert.deepEqual(episodeNumbers('S03E05'), { season: 3, episode: 5 });
  assert.deepEqual(episodeNumbers('EP0123'), {});
  assert.deepEqual(episodeNumbers(null), {});
});
test('channel DTO: number as a string only when set; radio is TV-typed video', () => {
  const d = channelDto(ch);
  for (const k of ['Id', 'Name', 'ServerId', 'Type', 'MediaType', 'ChannelType', 'IsFolder', 'ImageTags', 'UserData']) assert.ok(k in d, k); // BaseItemDto
  assert.equal(d.Type, 'TvChannel');
  assert.equal(d.Number, '7');
  assert.equal(d.ChannelNumber, '7');
  assert.deepEqual(d.ImageTags, { Primary: 'abc.sig' });
  assert.equal((d.UserData as any).IsFavorite, true);
  assert.ok(!('Number' in channelDto({ ...ch, number: null })));
  const r = channelDto({ ...ch, radio: true });
  assert.equal(r.ChannelType, 'Radio');
  assert.equal(r.MediaType, 'Video');
  assert.equal(channelDto({ ...ch, nowPlaying: prog({}) }, { currentProgram: true }).CurrentProgram && true, true);
  assert.ok(!('CurrentProgram' in channelDto({ ...ch, nowPlaying: prog({}) })));
});
test('programme DTO: dates never null, ticks, episode numbers, timer ids', () => {
  const d = programDto(prog({ subtitle: 'Ep', episodeNum: '2.4.' }), ch, { timer: { id: 'r1', ruleId: 'u1' } });
  for (const k of ['Id', 'Type', 'Name', 'ChannelId', 'ChannelName', 'StartDate', 'EndDate', 'RunTimeTicks', 'IsSeries', 'IsMovie', 'IsNews', 'IsKids', 'IsSports', 'IsLive', 'IsPremiere', 'IsRepeat', 'TimerId', 'SeriesTimerId', 'UserData']) assert.ok(k in d, k);
  assert.equal(d.StartDate, '2026-12-21T20:00:00.000Z');
  assert.equal(d.RunTimeTicks, 36_000_000_000);
  assert.equal(d.ParentIndexNumber, 3);
  assert.equal(d.IndexNumber, 5);
  assert.equal(d.TimerId, toGuid('timer', 'r1'));
  assert.equal(d.SeriesTimerId, toGuid('seriestimer', 'u1'));
  assert.equal(d.ChannelId, toGuid('channel', 'c1'));
});
test('live media source: unopened vs playing', () => {
  const closed = liveMediaSourceDto(ch, null);
  assert.equal(closed.RequiresOpening, true);
  assert.equal(closed.OpenToken, toGuid('channel', 'c1'));
  assert.ok(!('LiveStreamId' in closed) && !('TranscodingUrl' in closed));
  const open = liveMediaSourceDto(ch, { sessionId: 'S1', token: 'tok' });
  for (const k of ['Id', 'Protocol', 'IsInfiniteStream', 'RequiresOpening', 'RequiresClosing', 'LiveStreamId', 'SupportsDirectPlay', 'SupportsDirectStream', 'SupportsTranscoding', 'TranscodingUrl', 'TranscodingSubProtocol', 'TranscodingContainer', 'MediaStreams']) assert.ok(k in open, k); // MediaSourceInfo
  assert.equal(open.LiveStreamId, 'S1');
  assert.equal(open.TranscodingUrl, `/videos/${toGuid('channel', 'c1')}/hls/S1/index.m3u8?ApiKey=tok&PlaySessionId=S1&LiveStreamId=S1`);
  assert.ok(!('RunTimeTicks' in open) || open.RunTimeTicks == null);
});
```

- [ ] **Step 2: Run** `jellyfin-livetv-dto.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `dto/livetv.ts` as in Interfaces.
- [ ] **Step 4: Run** it. Expected: PASS. Run the typecheck.
- [ ] **Step 5: Commit.** `git add server/src/services/jellyfin/dto/livetv.ts server/test/jellyfin-livetv-dto.test.ts && git commit -m "Jellyfin apps: Live TV channel, programme and live stream shapes"`

---

### Task 3: Channels, Live TV info and guide range, channel favourites and logos

**Files:**
- Modify: `server/src/services/jellyfin/livetv.ts`
- Create: `server/src/routes/jellyfin/livetv.ts`, and import it in `server/src/routes/jellyfin/index.ts`
- Modify: `server/src/services/jellyfin/dto/item.ts` (`resolveItemGuid` channel kind)
- Modify: `server/src/routes/jellyfin/items.ts` (`single` answers channels)
- Modify: `server/src/routes/jellyfin/images.ts` (`tagFor` channel logo)
- Modify: `server/src/routes/jellyfin/userData.ts` (favourites on a channel GUID)
- Modify: `server/src/routes/jellyfin/dashboard.ts` (stage 2's file: the `livetv` configuration key, and the Live TV admin writes in its `writes` table)
- Test: `server/test/jellyfin-livetv-channels.test.ts`

**Interfaces:**
- Consumes:
  - Task 1's `liveTvAllowed` and fixture;
  - Task 2's `channelDto`, `channelUserData`, `programFlags`, `matchesFlags`, `FlagFilter`;
  - `assertLive`, `listChannels`, `getChannel`, `accessibleChannelRow`, `channelWhere`, `setChannelFavorite` (`services/livetv/livetv.ts`);
  - `EFF_EPG_SQL` (`services/livetv/epg/epg.ts`);
  - stage 2's `resolveItemGuid` result union (the module-local `Resolved` type in `dto/item.ts`), `manageInVibe(path)` (`router.ts`, stage-2 Task 7; it returns the `HttpError`, so `throw manageInVibe(…)`), and in `routes/jellyfin/dashboard.ts` (stage-2 Task 10) the `GET /System/Configuration/{key}` stand-in (today `() => ({})` for every key) and the `writes` table;
  - stage 2's `change()` in `routes/jellyfin/userData.ts` (favourites and `/UserItems/{itemId}/UserData` take `item` GUIDs only, through `vibeIdOf(…, 'item')`) and stage 2's `tagFor` in `routes/jellyfin/images.ts` (`item` kind only).
- Produces (`services/jellyfin/livetv.ts`):
  - `jfChannels(user: User, q: { type?: 'tv' | 'radio'; isFavorite?: boolean; startIndex: number; limit?: number; sortBy?: string; descending: boolean; favoritesFirst: boolean; currentProgram: boolean; flags: FlagFilter }): { items: Channel[]; total: number }`.
    1. It reads every visible channel with `listChannels(user, { kind, withEpg: currentProgram || flags set, limit: 2000, offset })`, looping on `offset` until it has `total`. So "no limit" really means all, and Vibe's order (the profile's own order, then number) is kept.
    2. It drops channels by `isFavorite` (`false` keeps only non-favourites) and by `matchesFlags(programFlags(c.nowPlaying), flags)`. A channel with nothing on air fails any filter that asks a flag `true`.
    3. Sort: with `sortBy` `DatePlayed` (any case), by the user's last `play_history.started_at` for the channel, latest first when `descending`, never-played last; with any other `sortBy`, Vibe's order. Then, when `favoritesFirst`, a stable partition puts favourites first.
    4. It pages with `startIndex` (clamped ≥ 0) and `limit` (absent = all; clamped to ≥ 0, so `limit=0`, the website's count-only call, gives no items and the full `total`).
  - `guideRange(user: User): { StartDate: string; EndDate: string }`.
    - `StartDate` = now − 30 min.
    - `EndDate` = `MAX(p.end)` over programmes joined to channels by `EFF_EPG_SQL` and filtered by `channelWhere(user, {})`, else `StartDate`.
- Produces (`dto/item.ts`):
  - `resolveItemGuid` gains `{ kind: 'channel'; channel: Channel }`, through `getChannel(user, id)`.
  - Its 403 (no Live TV) and 404 (hidden, gone) both give null.
- Produces (routes, all authenticated; `liveUser(c)` calls `assertLive(c.auth!.user)` and returns the user):
  - `GET /LiveTv/Info` → `{ Services: [{ Name: 'Vibe', HomePageUrl: '', Status: 'Ok', StatusMessage: null, Version: '12.4.0', HasUpdateAvailable: false, IsVisible: true, Tuners: [] }], IsEnabled: <an enabled live_sources row exists>, EnabledUsers: [toGuid('user', user.id)] }`.
  - `GET /LiveTv/GuideInfo` → `guideRange(user)`.
  - `GET /LiveTv/Channels` reads these query values:
    - `type` (`TV` / `Radio`);
    - `isFavorite`;
    - `startIndex`;
    - `limit`;
    - `sortBy`, `sortOrder`;
    - `enableFavoriteSorting`;
    - `addCurrentProgram` (default true);
    - `isMovie`, `isSeries`, `isNews`, `isKids`, `isSports`.

    It answers `{ Items: channelDto(c, { currentProgram }), TotalRecordCount, StartIndex }`. Before building the DTOs it warms `toGuids('channel', page ids)` and, with `currentProgram`, `toGuids('program', nowPlaying ids)`, and builds the page inside one `db.tx` (Global Constraints).
  - Live TV admin stand-ins (stage 2's `manageInVibe`; reads need only sign-in, like stage 2's `GET /System/Configuration/{key}`, not stage 2's admin-only `adminRead`):
    - `GET /LiveTv/TunerHosts/Types` → `[]`; `GET /LiveTv/ListingProviders/Default` → `{}`;
    - `POST` and `DELETE` `/LiveTv/TunerHosts`, `/LiveTv/ListingProviders`, and `POST /LiveTv/ChannelMappings` → `throw manageInVibe('/admin/livetv')`. Add these five rows to stage 2's `writes` table in `dashboard.ts`, which already registers each row that way;
    - stage 2's `GET /System/Configuration/{key}` (`routes/jellyfin/dashboard.ts`, today `() => ({})`) answers `{ TunerHosts: [], ListingProviders: [] }` for the key `livetv` (any case) and `{}` for the others, as before. Stage 2's `POST /System/Configuration/{key}` already answers `manageInVibe('/admin')`; leave it.
  - `GET /LiveTv/Channels/{channelId}` → `channelDto(getChannel(user, id), { currentProgram: true })`. An unknown, hidden or non-channel GUID gives 404.
  - `GET /Items/{id}` and `/Users/{u}/Items/{id}` with a channel GUID return the same DTO (a `channel` branch in `single()` ahead of its closing `nameItemDto` line). `GET /Items/{channelGuid}/Ancestors` answers `[]` through stage 3's `ancestors()` unchanged.
  - `POST` / `DELETE` `/UserFavoriteItems/{channelGuid}` and `/Users/{u}/FavoriteItems/{channelGuid}` call `accessibleChannelRow`, then `setChannelFavorite`, and answer `channelUserData`. `/UserItems/{channelGuid}/UserData` answers `channelUserData` too. Played-state routes with a channel GUID stay 404.
  - `tagFor` (used by stage 3's exported `serveItemImage`): for a channel, `Primary` → `imageTag(channel.logoUrl)`. Today it returns null for any `r.kind !== 'item'`; add the channel case before that test.

- [ ] **Step 1: Write the failing tests.** The fixture is used as is; `orderGuid = (k) => toGuid('channel', fx.ch[k])`.

```ts
test('channels: the profile’s own order, hidden ones left out, numbers as strings', async () => {
  setChannelOrder(fx.user.viewer, [fx.ch.two, fx.ch.one]);
  const r = (await fx.get('/LiveTv/Channels')).json();
  // Vibe's order: ordered channels first, then by number with no number first (SQLite sorts NULL first).
  assert.deepEqual(r.Items.map((c: any) => c.Name), ['Two', 'One', 'No Number', 'Radio One', 'Two HD']);
  assert.equal(r.TotalRecordCount, 5);
  assert.ok(!r.Items.some((c: any) => c.Name === 'Secret'));
  assert.ok(!('ChannelNumber' in r.Items.find((c: any) => c.Name === 'No Number')));
  setChannelOrder(fx.user.viewer, []);
});
test('type, favourites, favourite sorting, DatePlayed', async () => {
  assert.deepEqual((await fx.get('/LiveTv/Channels?type=Radio')).json().Items.map((c: any) => c.Name), ['Radio One']);
  assert.ok(!(await fx.get('/LiveTv/Channels?type=TV')).json().Items.some((c: any) => c.ChannelType === 'Radio'));
  await fx.post(`/UserFavoriteItems/${orderGuid('nonum')}`);
  assert.ok(db.get('SELECT 1 FROM channel_favorites WHERE user_id = ? AND channel_id = ?', fx.user.viewer.id, fx.ch.nonum));
  assert.deepEqual((await fx.get('/LiveTv/Channels?isFavorite=true')).json().Items.map((c: any) => c.Name), ['No Number']);
  assert.ok(!(await fx.get('/LiveTv/Channels?isFavorite=false')).json().Items.some((c: any) => c.Name === 'No Number'));
  assert.equal((await fx.get('/LiveTv/Channels?EnableFavoriteSorting=true')).json().Items[0].Name, 'No Number');
  db.run('INSERT INTO play_history (user_id, channel_id, started_at) VALUES (?, ?, ?)', fx.user.viewer.id, fx.ch.radio, new Date().toISOString());
  assert.equal((await fx.get('/LiveTv/Channels?SortBy=DatePlayed&SortOrder=Descending')).json().Items[0].Name, 'Radio One');
  await fx.del(`/UserFavoriteItems/${orderGuid('nonum')}`);
});
test('current programme on by default; type filters use it', async () => {
  const one = (await fx.get('/LiveTv/Channels')).json().Items.find((c: any) => c.Name === 'One');
  assert.equal(one.CurrentProgram.Name, 'Evening News');
  assert.ok(!('CurrentProgram' in (await fx.get('/LiveTv/Channels?addCurrentProgram=false')).json().Items[0]));
  assert.deepEqual((await fx.get('/LiveTv/Channels?IsNews=true')).json().Items.map((c: any) => c.Name), ['One']);
});
test('single channel by GUID; hidden and no-Live-TV are 404; lists are 403 without Live TV', async () => {
  assert.equal((await fx.get(`/LiveTv/Channels/${orderGuid('one')}`)).json().Name, 'One');
  assert.equal((await fx.get(`/Items/${orderGuid('one').toUpperCase()}`)).json().Type, 'TvChannel');
  assert.equal((await fx.get(`/Items/${orderGuid('hidden')}`)).statusCode, 404);
  assert.equal((await fx.get(`/LiveTv/Channels/${orderGuid('hidden')}`)).statusCode, 404);
  assert.equal((await fx.post(`/UserFavoriteItems/${orderGuid('hidden')}`)).statusCode, 404);
  assert.equal((await fx.get(`/Items/${orderGuid('hidden')}/Images/Primary`)).statusCode, 404, 'a hidden channel’s logo, asked without a tag');
  for (const who of ['noLive', 'kids'] as const) {
    assert.equal((await fx.get(`/Items/${orderGuid('one')}`, fx.tok[who])).statusCode, 404, who);
    for (const u of ['/LiveTv/Channels', '/LiveTv/Info', '/LiveTv/GuideInfo']) assert.equal((await fx.get(u, fx.tok[who])).statusCode, 403, `${who} ${u}`);
  }
});
test('admins see hidden channels (Vibe’s rule)', async () => {
  assert.ok((await fx.get('/LiveTv/Channels', fx.tok.admin)).json().Items.some((c: any) => c.Name === 'Secret'));
});
test('Info and GuideInfo shapes; the guide end ignores hidden channels', async () => {
  const info = (await fx.get('/LiveTv/Info')).json();
  for (const k of ['Services', 'IsEnabled', 'EnabledUsers']) assert.ok(k in info, k); // LiveTvInfo
  for (const k of ['Name', 'HomePageUrl', 'Status', 'StatusMessage', 'Version', 'HasUpdateAvailable', 'IsVisible', 'Tuners']) assert.ok(k in info.Services[0], k); // LiveTvServiceInfo
  const g = (await fx.get('/LiveTv/GuideInfo')).json();
  for (const k of ['StartDate', 'EndDate']) assert.ok(k in g, k); // GuideInfo
  assert.equal(g.EndDate, db.get<{ end: string }>('SELECT end FROM programs WHERE id = ?', fx.prog.seriesTomorrow)!.end);
});
test('no limit means every channel (past Vibe’s 2000 page)', async () => {
  db.tx(() => { for (let i = 0; i < 2100; i++) db.run("INSERT INTO channels (id, source_id, remote_id, name, stream_url, number) VALUES (?, ?, ?, ?, 'http://x', ?)", `bulk${i}`, fx.src, `b${i}`, `Bulk ${i}`, 1000 + i); });
  const r = (await fx.get('/LiveTv/Channels?addCurrentProgram=false')).json();
  assert.equal(r.Items.length, 2105);
  assert.equal(r.TotalRecordCount, 2105);
  const none = (await fx.get('/LiveTv/Channels?limit=0&addCurrentProgram=false')).json();
  assert.equal(none.Items.length, 0);
  assert.equal(none.TotalRecordCount, 2105);
});
test('malformed paging and filters never give a 500', async () => {
  assert.ok((await fx.get('/LiveTv/Channels?StartIndex=-5&Limit=-1&isFavorite=maybe&type=Nope')).statusCode < 500);
});
test('Live TV admin pages: read-only stand-ins, writes are Manage this in Vibe', async () => {
  assert.deepEqual((await fx.get('/LiveTv/TunerHosts/Types', fx.tok.admin)).json(), []);
  assert.deepEqual((await fx.get('/LiveTv/ListingProviders/Default', fx.tok.admin)).json(), {});
  assert.deepEqual((await fx.get('/System/Configuration/livetv', fx.tok.admin)).json(), { TunerHosts: [], ListingProviders: [] });
  for (const [m, u] of [['POST', '/LiveTv/TunerHosts'], ['DELETE', '/LiveTv/TunerHosts?id=x'], ['POST', '/LiveTv/ListingProviders'], ['DELETE', '/LiveTv/ListingProviders?id=x'], ['POST', '/LiveTv/ChannelMappings']] as const) {
    const r = m === 'POST' ? await fx.post(u, {}, fx.tok.admin) : await fx.del(u, fx.tok.admin);
    assert.equal(r.statusCode, 403, u);
    assert.match(r.json().Message, /^Manage this in Vibe: \/admin\/livetv/);
  }
});
```

- [ ] **Step 2: Run** `jellyfin-livetv-channels.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** as in Interfaces. Compare `GuideInfo.EndDate` as an ISO string: convert `MAX(p.end)` with `new Date(…).toISOString()`; Vibe stores ISO with `Z` already.
- [ ] **Step 4: Run** this file and `jellyfin-livetv-access.test.ts`, `jellyfin-progress.test.ts` (favourites), `jellyfin-images.test.ts`, `jellyfin-artists.test.ts` (stage 3's artist images go through `serveItemImage` / `tagFor`), `jellyfin-items.test.ts`, `jellyfin-router.test.ts` (every non-public route is 401 without a token, so the new `/LiveTv/*` routes are checked too), `jellyfin-dashboard.test.ts` and `livetv-channel-order.test.ts`. Expected: PASS. Run the typecheck.
- [ ] **Step 5: Commit.** `git add server/src/services/jellyfin/livetv.ts server/src/routes/jellyfin/livetv.ts server/src/routes/jellyfin/index.ts server/src/services/jellyfin/dto/item.ts server/src/routes/jellyfin/items.ts server/src/routes/jellyfin/images.ts server/src/routes/jellyfin/userData.ts server/src/routes/jellyfin/dashboard.ts server/test/jellyfin-livetv-channels.test.ts && git commit -m "Jellyfin apps: Live TV channels in the person’s own order, with favourites"`

---

### Task 4: Programmes and the guide

**Files:**
- Modify: `server/src/services/livetv/livetv.ts`:
  - export `toProgram` (unchanged);
  - add `channelsByIds(user: User, ids: string[]): Map<string, Channel>`: `CHANNEL_SELECT … WHERE c.id IN (…)` in chunks of 500, mapped with `toChannel`, with no now/next. Callers pass only ids from an access-filtered query.
- Modify: `server/src/services/dvr.ts`: add `activeTimersForPrograms`.
- Create: `server/src/routes/jellyfin/params.ts`
- Modify: `server/src/services/jellyfin/livetv.ts`, `server/src/routes/jellyfin/livetv.ts`
- Modify: `server/src/services/jellyfin/dto/item.ts`, `server/src/routes/jellyfin/items.ts`, `server/src/routes/jellyfin/images.ts` (programme kind)
- Test: `server/test/jellyfin-livetv-programs.test.ts`

**Interfaces:**
- Consumes:
  - Tasks 1–3 (`toGuids`, `programDto`, `programFlags`, `FLAG_WORDS`, `FlagFilter`, `liveUser`);
  - `channelWhere`, `EFF_EPG_SQL`;
  - `scheduleRecording`, `createRule`, `deleteRule` (tests only);
  - `listRules` (the `seriesTimerId` check);
  - `JfCall`, `JfQuery` and stage 3's `bodyField(body, name)` (`routes/jellyfin/router.ts`).
- Produces:
  - `routes/jellyfin/params.ts`: `bodyQuery(c: JfCall): JfQuery & { raw(name: string): unknown }`. It is a `JfQuery` over the JSON body (names matched without regard to case, through stage 3's `bodyField`) that falls back to `c.q` (stage 1's `makeQuery`) for names the body lacks. Values are handled like this:
    - `list` flattens body arrays, keeping only their string members (numbers, nulls and objects are skipped), splits strings on commas, trims and drops empty entries;
    - `bool` takes booleans and `'true'` / `'false'`;
    - `int` takes numbers and digit strings;
    - `get` stringifies scalars (an object or array gives undefined).
    - `raw(name)` returns the body value as it is (any type, case-insensitive key; a `null` body value falls back to the query string, as stage 1's module-local `reader` in `playback.ts` does), else the query string's; Task 5 reads `DeviceProfile` through it. `reader` itself stays as it is.
    - Stage 3's module-local `ids(c, name)` in `playlists.ts` reads a body list the same way but throws 400 on an array with a non-string member; `bodyQuery.list` skips those members instead (Global Constraints), so `ids` is neither reused nor changed.
  - `dvr.ts`: `activeTimersForPrograms(user: User, programIds: string[]): Map<string, { id: string; ruleId: string | null }>` (programme id → recording).
    - It returns an empty map unless `dvrAllowed(user)`.
    - Otherwise it reads recordings with status `scheduled` or `recording` whose `program_id` is in the list (chunks of 500) and that pass `visibleRecordingSql(user)`.
  - `services/jellyfin/livetv.ts`:
    - `interface ProgramQuery { channelIds?: string[]; minStartDate?: string; maxStartDate?: string; minEndDate?: string; maxEndDate?: string; hasAired?: boolean; isAiring?: boolean; flags: FlagFilter; genres?: string[]; seriesTimerId?: string; startIndex: number; limit: number; sortByName: boolean; descending: boolean; withTotal: boolean }`.
    - `queryPrograms(user: User, q: ProgramQuery): { rows: { program: Program; channel: Channel }[]; total: number }`. The SQL:
      - **Base query:** `FROM programs p JOIN channels c ON (${EFF_EPG_SQL}) = p.epg_channel_id JOIN live_sources s ON s.id = c.source_id WHERE <channelWhere(user, { dedupe: true })>`.
      - **Channels:** with `channelIds`, add `AND c.id IN (…)` and emit one row per (channel, programme), so channels that share a guide key each get their programmes in the guide. Without `channelIds`, add `GROUP BY p.id` with the channel `MIN(c.id)`, one row per programme.
      - **Time conditions:**
        - `p.start >= minStartDate`, `p.start <= maxStartDate`, `p.end >= minEndDate`, `p.end <= maxEndDate`;
        - `hasAired` true → `p.end <= now`; false → `p.end > now`;
        - `isAiring` true → `p.start <= now AND p.end > now`; false → the negation.
      - **Flag conditions:** the SQL form of `matchesFlags` over `FLAG_WORDS`: `lower(COALESCE(p.category,'')) LIKE '%word%'`, with `IsSeries` as in `programFlags`.
      - **Genres:** `lower(p.category) IN (…)` (lower-cased).
      - **Series timer:** `seriesTimerId` → `EXISTS (SELECT 1 FROM recordings r WHERE r.program_id = p.id AND r.rule_id = ?)`, and only when that rule is in `listRules(user)` and `dvrAllowed(user)`; any other rule id gives the empty page (another person's rule leaks nothing).
      - **Order:** `p.start` (or `p.title` when `sortByName`), then `c.id`, `DESC` when `descending`; then `LIMIT` / `OFFSET`. `limit` is clamped to 0–5000 and `startIndex` to ≥ 0 before they reach SQL (SQLite reads `LIMIT -1` as no limit).
      - **Total:** when `withTotal`, `SELECT COUNT(*) FROM (<the same query without LIMIT/OFFSET>)`; a plain `COUNT(*)` over the `GROUP BY` form would count per group. Without `withTotal`, `startIndex + rows.length`.
      - **Channels in the result:** each row's channel object comes from `channelsByIds`.
    - `programById(user: User, programId: string): { program: Program; channel: Channel } | null` → the programme, if a channel the user may see (`channelWhere(user, {})`) carries its guide key. That channel is the first one in the profile's channel order, then number, as `listChannels` orders them; else null.
  - `resolveItemGuid` gains `{ kind: 'program'; program: Program; channel: Channel }` through `programById`; null when no visible channel carries it or Live TV is not allowed.
  - Routes (all through `liveUser`):
    - `GET /LiveTv/Programs` and `POST /LiveTv/Programs` (with `bodyQuery`).
      - Names read: `channelIds`, `minStartDate`, `maxStartDate`, `minEndDate`, `maxEndDate`, `hasAired`, `isAiring`, `isMovie`, `isSeries`, `isNews`, `isKids`, `isSports`, `genres`, `genreIds`, `seriesTimerId`, `startIndex`, `limit`, `sortBy`, `sortOrder`, `enableImages`, `enableTotalRecordCount`.
      - `genreIds` are genre GUIDs, turned into names with `vibeIdOf(g, 'genre')` (as `query.ts`'s module-local `guids` does); unknown ones are dropped.
      - The four date names are parsed with `Date`; one that doesn't parse answers 400 (`badRequest('Invalid date')`). They reach SQL as `toISOString()`.
      - Channel GUIDs that are unknown or not channels are dropped; if all are dropped, the answer is empty.
      - `limit` defaults to 5000, at most 5000.
      - Before building DTOs, call `toGuids('program', …)` and `toGuids('channel', …)` for the page; build the DTOs inside one `db.tx`.
      - Each DTO gets `timer` from one `activeTimersForPrograms` call.
      - Answer: `{ Items, TotalRecordCount, StartIndex }`.
    - `GET /LiveTv/Programs/Recommended`: the same reader and query, `limit` default 50.
    - `GET /LiveTv/Programs/{programId}`, plus `/Items/{programGuid}` (both paths) through `single` (a `program` branch ahead of its closing `nameItemDto` line): `programDto` with its timer, or 404. The literal `/LiveTv/Programs/Recommended` outranks `/LiveTv/Programs/{programId}` in the router's per-segment ranking, so the order of registration does not matter. `programById` itself does not call `assertLive`, so `resolveItemGuid` checks `liveTvAllowed(user)` before calling it (a user without Live TV gets 404, as for channels).
  - `tagFor`: for a programme, `Primary` → the icon tag from `programDto`.

- [ ] **Step 1: Write the failing tests.** `pg = (k) => toGuid('program', fx.prog[k])`; `cg = (k) => toGuid('channel', fx.ch[k])`; `names = (r) => r.json().Items.map((i: any) => i.Name)`.

```ts
const win = (h1: number, h2: number) => `MinEndDate=${encodeURIComponent(at(h1))}&MaxStartDate=${encodeURIComponent(at(h2))}`;
test('the guide window for some channels, in every list form (Review Focus 4)', async () => {
  const want = ['Evening News', 'Big Film', 'Match Day'];
  const dashed = (g: string) => `${g.slice(0, 8)}-${g.slice(8, 12)}-${g.slice(12, 16)}-${g.slice(16, 20)}-${g.slice(20)}`.toUpperCase();
  assert.deepEqual(names(await fx.get(`/LiveTv/Programs?channelIds=${cg('one')}&${win(0, 3.5)}&SortBy=StartDate`)), want);
  assert.deepEqual(names(await fx.get(`/LiveTv/Programs?channelIds=${dashed(cg('one'))}&${win(0, 3.5)}`)), want);
  const body = { ChannelIds: `${cg('one')},${cg('radio')}`, MinEndDate: at(0), MaxStartDate: at(3.5), SortBy: ['StartDate'] };
  assert.deepEqual(names(await fx.post('/LiveTv/Programs', body)), want);
  assert.deepEqual(names(await fx.post('/LiveTv/Programs', { ...body, ChannelIds: [cg('one'), cg('radio')] })), want);
});
test('channels sharing a guide key each get the programme; without ChannelIds it is listed once', async () => {
  const both = (await fx.get(`/LiveTv/Programs?channelIds=${cg('two')},${cg('twin')}&${win(0, 0.5)}`)).json().Items;
  assert.deepEqual(both.map((p: any) => p.ChannelId).sort(), [cg('two'), cg('twin')].sort());
  assert.equal(both[0].Id, both[1].Id);
  assert.equal((await fx.get(`/LiveTv/Programs?IsAiring=true`)).json().Items.filter((p: any) => p.Name === 'Two Now').length, 1);
});
test('aired and airing', async () => {
  assert.ok(!names(await fx.get('/LiveTv/Programs?HasAired=false')).includes('Old Show'));
  assert.deepEqual(names(await fx.get('/LiveTv/Programs?IsAiring=true')).sort(), ['Evening News', 'Two Now']);
  assert.ok(names(await fx.get('/LiveTv/Programs/Recommended?IsAiring=false&HasAired=false')).includes('Big Film'));
});
test('type flags: explicit false means not that (Swiftfin), true ones are OR-ed', async () => {
  const f = (s: string) => fx.get(`/LiveTv/Programs?HasAired=false&${s}`);
  assert.deepEqual([...new Set(names(await f('IsSeries=true&IsMovie=false&IsNews=false&IsKids=false&IsSports=false')))], ['Detective']);
  assert.deepEqual(names(await f('IsMovie=true&IsSports=true')).sort(), ['Big Film', 'Match Day']);
  assert.deepEqual(names(await f('IsMovie=false&IsSeries=false&IsNews=false&IsKids=false&IsSports=false')).sort(), ['Two Now']);
});
test('hidden channels never leak their programmes', async () => {
  assert.deepEqual(names(await fx.get(`/LiveTv/Programs?channelIds=${cg('hidden')}`)), []);
  assert.ok(!names(await fx.get('/LiveTv/Programs?IsAiring=true')).includes('Secret Show'));
  assert.equal((await fx.get(`/Items/${pg('hiddenNow')}`)).statusCode, 404);
  assert.equal((await fx.get(`/LiveTv/Programs/${pg('hiddenNow')}`)).statusCode, 404);
  assert.equal((await fx.get('/LiveTv/Programs', fx.tok.noLive)).statusCode, 403);
  assert.equal((await fx.get(`/Items/${pg('newsNow')}`, fx.tok.noLive)).statusCode, 404, 'no Live TV: programme GUIDs are 404');
});
test('another person’s series timer id leaks nothing', async () => {
  const rule = createRule(fx.user.viewer2, { titleMatch: 'Match Day', channelId: fx.ch.one, newOnly: false, keepLatest: null, paddingBeforeMin: 0, paddingAfterMin: 0 });
  assert.ok(names(await fx.get(`/LiveTv/Programs?seriesTimerId=${toGuid('seriestimer', rule.id)}`, fx.tok.viewer2)).includes('Match Day'));
  assert.deepEqual(names(await fx.get(`/LiveTv/Programs?seriesTimerId=${toGuid('seriestimer', rule.id)}`)), []);
  deleteRule(fx.user.viewer2, rule.id);
});
test('malformed input: clamps and 400s, never a 500', async () => {
  const q = await fx.get('/LiveTv/Programs?StartIndex=-5&Limit=-1&channelIds=nope');
  assert.ok(q.statusCode < 500, String(q.statusCode));
  assert.equal((await fx.get('/LiveTv/Programs?MinStartDate=x')).statusCode, 400);
  const b = await fx.post('/LiveTv/Programs', { StartIndex: -5, Limit: -1, MinStartDate: 'x', ChannelIds: [5, null] });
  assert.ok(b.statusCode < 500, String(b.statusCode));
  assert.equal((await fx.get('/LiveTv/Programs?HasAired=false&Limit=-1')).json().Items.length, 0);
});
test('a programme by GUID, with the timer a moment after scheduling', async () => {
  const p = (await fx.get(`/Items/${pg('movieNext')}`)).json();
  for (const k of ['Id', 'Type', 'ChannelId', 'StartDate', 'EndDate', 'IsMovie']) assert.ok(k in p, k);
  assert.equal(p.Type, 'Program');
  assert.ok(!p.TimerId);
  const rec = scheduleRecording(fx.user.viewer, { channelId: fx.ch.one, programId: fx.prog.movieNext });
  assert.equal((await fx.get(`/LiveTv/Programs/${pg('movieNext')}`)).json().TimerId, toGuid('timer', rec.id));
  assert.ok(!(await fx.get(`/LiveTv/Programs/${pg('movieNext')}`, fx.tok.liveOnly)).json().TimerId, 'no DVR, no timer ids');
});
test('a stale programme GUID is a 404 and is pruned (Review Focus 2)', async () => {
  const old = pg('kidsLater');
  // A guide refresh moved the start: the row is replaced by one with a new id.
  const row = db.get<any>('SELECT * FROM programs WHERE id = ?', fx.prog.kidsLater);
  db.run('DELETE FROM programs WHERE id = ?', fx.prog.kidsLater);
  db.insert('programs', { ...row, id: 'moved-kids', start: at(4.25) });
  assert.equal((await fx.get(`/Items/${old}`)).statusCode, 404);
  assert.equal((await fx.get(`/LiveTv/Programs/${old}`)).statusCode, 404);
  pruneJellyfinIds();
  assert.equal(fromGuid(old), null);
});
test('paging and totals', async () => {
  const r = (await fx.get('/LiveTv/Programs?HasAired=false&StartIndex=1&Limit=2')).json();
  assert.equal(r.Items.length, 2);
  assert.equal(r.StartIndex, 1);
  assert.ok(r.TotalRecordCount >= 7);
  assert.equal((await fx.get('/LiveTv/Programs?HasAired=false&Limit=2&EnableTotalRecordCount=false')).json().TotalRecordCount, 2);
});
```

  `at(h)` is the fixture's hours-from-now ISO helper (Task 1).

- [ ] **Step 2: Run** `jellyfin-livetv-programs.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run** this file, `jellyfin-livetv-dto.test.ts`, `jellyfin-livetv-channels.test.ts`, `jellyfin-images.test.ts`, `jellyfin-artists.test.ts`, `livetv.test.ts` and `dvr-rules.test.ts`. Expected: PASS. Run the typecheck.
- [ ] **Step 5: Commit.** `git add server/src/services/livetv/livetv.ts server/src/services/dvr.ts server/src/routes/jellyfin/params.ts server/src/services/jellyfin/livetv.ts server/src/routes/jellyfin/livetv.ts server/src/services/jellyfin/dto/item.ts server/src/routes/jellyfin/items.ts server/src/routes/jellyfin/images.ts server/test/jellyfin-livetv-programs.test.ts && git commit -m "Jellyfin apps: Live TV programmes and the guide"`

---

### Task 5: Watching a channel (PlaybackInfo, LiveStreams, HLS, stopping)

**Files:**
- Modify: `server/src/services/livetv/livetv.ts`: `restreamOnly` on the play request.
- Modify: `server/src/services/jellyfin/deviceProfile.ts`: `liveCapabilitiesOf`.
- Create: `server/src/routes/jellyfin/livetvPlayback.ts`, and import it in `index.ts`.
- Modify: `server/src/routes/jellyfin/playback.ts`: a channel branch in PlaybackInfo, and a kind-checked HLS route.
- Modify: `server/src/routes/jellyfin/userData.ts`: report with `LiveStreamId`, and the channel fallback.
- Modify: `server/test/fixtures/jellyfin/live.ts`: `streamServer()`.
- Test: `server/test/jellyfin-livetv-watch.test.ts`

**Interfaces:**
- Consumes:
  - Task 2's `liveMediaSourceDto`;
  - Task 4's `bodyQuery` (including `raw`);
  - `playChannel`, `getChannel` (`services/livetv/livetv.ts`);
  - `getSession`, `stopSession`, `listSessions` (`services/playback.ts`);
  - `clientHints`, `remoteAddr` (`http.ts`);
  - `JfDeviceProfile`.
- Consumes (stage 2, as merged):
  - `deviceSession(deviceRowId, itemId?)` (`services/playback.ts`) and the report fallback in `report()` (`routes/jellyfin/userData.ts`, stage-2 Task 12). Today `report()` takes `itemId` only from an `item` GUID, replaces `PlaySessionId` whenever it is missing, empty or `!getSession(sid)` (without checking the owner), and calls `sessionProgress(c.auth, sid, …, itemId)`;
  - the `startsSession` HEAD guard on `GET /Items/{itemId}/PlaybackInfo` (route option in `router.ts`; `dispatch` answers the `HEAD` before the handler runs, so the channel branch needs nothing for it) (stage-2 Task 12). Stage 3's `head` route option changes nothing here: PlaybackInfo has no `head` handler, and none is added;
  - `report()`'s subtitle translation through `jfStreamIndex` (stage-2 Task 11). It reads media only when the session has an `itemId`, so a live session leaves the index unchanged; nothing changes here;
  - stage 1's `playbackInfo` and `hls()` in `routes/jellyfin/playback.ts` (as merged: `hls()` 404s when `s && s.itemId !== vibeIdOf(c.params.itemId, 'item')`; `playbackInfo` maps item errors through its own `NOT_ALLOWED` / `RATE_LIMITED` sets, which stay as they are), and `DELETE /Videos/ActiveEncodings` there (already stops the caller's session by `playSessionId`, live or not).
- Consumes (stage 3, as merged):
  - `bodyField` (`router.ts`), imported into `userData.ts` as `field`; `report()` reads `LiveStreamId` with `field(c.body, 'LiveStreamId')` like its other fields;
  - `hls()` is also the target of stage 3's `/Audio/{id}/universal` 302 (`/videos/{item guid}/hls/{sid}/master.m3u8`), so the `item` branch of the kind check must keep today's behaviour exactly (`jellyfin-universal.test.ts` pins it).
- Produces:
  - `livetv.ts`: the request type of `playChannel` and `playChannelOn` becomes `LivePlayRequest & { deviceProfile?: { containers?: string[] }; restreamOnly?: boolean }`. With `restreamOnly`:
    - delivery 1 (provider HLS handed to the player) is skipped;
    - the "direct from provider" branch of delivery 2 is skipped;
    - so the stream is always Vibe's HLS job (delivery 3), with every limit and the sharing it has.

    Vibe's own routes never set it.
  - `deviceProfile.ts`: `liveCapabilitiesOf(dp: JfDeviceProfile | undefined): LiveDecodeCapabilities | undefined`. Build it on the module-local `list(s, sep)` and `codecName(c)` helpers already in `deviceProfile.ts` (they handle split/trim/lower-case and h265→hevc, avc→h264); add only the `mpeg2`/`mpeg2video` → `mpeg2video` mapping on top.
    - `videoCodecs` is the union, in first-seen order, of the comma-separated `VideoCodec` of `DirectPlayProfiles` entries with `Type` `Video`, and of `TranscodingProfiles` entries with `Container` `ts` or `Protocol` `hls`. They are lower-cased and mapped: `h265` / `hevc` → `hevc`; `mpeg2` / `mpeg2video` → `mpeg2video`; `avc` / `h264` → `h264`; others are kept.
    - `interlaced` is false when any `CodecProfiles[].Conditions[]` has `Property` `IsInterlaced` and either `Condition` `Equals` with `Value` `'false'` or `Condition` `NotEquals` with `Value` `'true'` (values in any case; the second is how the website's browser profile says progressive-only); else true.
    - It returns `undefined` when there are no codecs, and never throws on a malformed profile.
  - `livetvPlayback.ts`:
    - `livePlaybackInfo(c: JfCall, channelId: string): Promise<{ MediaSources: JfMediaSource[]; PlaySessionId?: string; ErrorCode?: string }>`.
      - `getChannel`, the `AutoOpenLiveStream` check and `startLive` all run inside one `try`, so the 403 that `getChannel` throws (code `forbidden`) for a Kids or no-Live-TV user becomes `ErrorCode: 'NotAllowed'` like every other `LIVE_ERROR` code.
      - A hidden or unknown channel → `getChannel` 404 (code `not_found`), the only error rethrown as is.
      - `AutoOpenLiveStream` (through `bodyQuery`) `false` → `{ MediaSources: [liveMediaSourceDto(ch, null)] }`, with no session and no tuner.
      - Otherwise it calls `startLive`, and returns `{ MediaSources: [liveMediaSourceDto(ch, { sessionId, token: c.auth.token })], PlaySessionId: sessionId }`.
      - An `HttpError` whose `code` is in `LIVE_ERROR` → `{ MediaSources: [], ErrorCode: LIVE_ERROR[code] }`; any other error is rethrown.
    - `startLive(c: JfCall, channelId: string): Promise<PlaybackInfo>` → `playChannel(c.auth!, channelId, { forceHls: true, restreamOnly: true, capabilities: liveCapabilitiesOf(dp), measuredBandwidth: MaxStreamingBitrate > 0 ? Math.round(MaxStreamingBitrate / 1000) : undefined }, remoteAddr(c.req), clientHints(c.req))`. `dp` is `bodyQuery(c).raw('DeviceProfile')` when it is a plain object (the body key matched without regard to case, as stage 1's `reader`), else undefined; `MaxStreamingBitrate` is `bodyQuery(c).int(...)`.
    - `LIVE_ERROR: Record<string, 'NotAllowed' | 'RateLimitExceeded' | 'NoCompatibleStream'>`:
      - `forbidden`, `remote_not_allowed`, `outside_viewing_hours` → `NotAllowed`;
      - `stream_limit`, `transcoder_busy`, `tuner_busy`, `source_busy` → `RateLimitExceeded`;
      - `no_signal`, `stream_failed` → `NoCompatibleStream`.
    - Routes:
      - `POST /LiveStreams/Open`: the channel from `OpenToken`, else `ItemId` (body or query) as a channel GUID, else 404. Then `startLive`, and the answer `{ MediaSource: liveMediaSourceDto(ch, …) }`. A `LIVE_ERROR` code is thrown as an `HttpError`: 403 for `NotAllowed`, 503 for `RateLimitExceeded`, 502 for `NoCompatibleStream`.
      - `POST /LiveStreams/Close?liveStreamId=`: `stopSession(id, 'stopped')` when the session belongs to the caller; 204 always.
  - `playback.ts`:
    - `playbackInfo` begins with `const ch = vibeIdOf(c.params.itemId, 'channel'); if (ch) return livePlaybackInfo(c, ch);`.
    - `hls()` checks the session against the GUID's kind: `item` → `s.itemId`, `channel` → `s.channelId`; any other kind or an unknown GUID → 404 when the session exists.
  - `userData.ts report()` resolves the session in this order:
    1. `PlaySessionId` when it is a live session of the caller;
    2. else `LiveStreamId` when it is;
    3. else, when `ItemId` is a channel GUID, `deviceSession(c.auth.deviceRowId)` (no `itemId`), but only when that session's `channelId` is that channel;
    4. else, when `ItemId` is a channel GUID, nothing: the answer is 204 and no session is touched. Stage 2's device fallback is never used for a channel GUID, because with no `itemId` it returns the device's newest session of any kind, so a late `Stopped` for the old channel after a flip would stop the new one.
    5. else (any other `ItemId`) stage 2's fallback, unchanged.
  - Fixture `streamServer(): Promise<{ ts(key: string): string; hls(key: string): string; close(): void }>` (only when ffmpeg runs):
    - It makes a 6-second `testsrc` + `sine` H.264/AAC MPEG-TS, and an HLS copy of it (`-f hls -hls_time 1`), in a temp folder, running `config.ffmpeg` through `spawnSync` as stage 3's `fixtures/jellyfin/musicFiles.ts` does. The test file's `hasFfmpeg` is `spawnSync(config.ffmpeg, ['-version']).status === 0`.
    - It serves them from `127.0.0.1:<port>`: `ts(key)` → `http://127.0.0.1:<port>/<key>.ts` and `hls(key)` → `http://127.0.0.1:<port>/<key>/index.m3u8`.

- [ ] **Step 1: Write the failing tests.**
  - Run each streaming test with `{ skip: !hasFfmpeg }`.
  - Point the fixture's `one`, `two` and `radio` channels at `srv.ts(key)` with `UPDATE channels SET stream_url = ?`.
  - The main fixture is `liveFixture(app, 'jlw', { separate: true })`; a second fixture, `liveFixture(app, 'jlw1', { maxConnections: 1, separate: true })`, serves the single-tuner tests.
  - Use `profile = { DirectPlayProfiles: [{ Type: 'Video', Container: 'ts', VideoCodec: 'h264', AudioCodec: 'aac' }], TranscodingProfiles: [{ Type: 'Video', Container: 'ts', Protocol: 'hls', VideoCodec: 'h264', AudioCodec: 'aac' }] }`.
  - `pi = (k, extra = {}, tok?) => fx.post('/Items/' + cg(k) + '/PlaybackInfo', { DeviceProfile: profile, AutoOpenLiveStream: true, ...extra }, tok)`.

```ts
test('liveCapabilitiesOf', () => {
  assert.deepEqual(liveCapabilitiesOf({ DirectPlayProfiles: [{ Type: 'Video', Container: 'ts', VideoCodec: 'h264,h265,mpeg2' }] } as any), { videoCodecs: ['h264', 'hevc', 'mpeg2video'], interlaced: true });
  assert.equal(liveCapabilitiesOf({ DirectPlayProfiles: [{ Type: 'Video', VideoCodec: 'h264' }], CodecProfiles: [{ Conditions: [{ Property: 'IsInterlaced', Condition: 'Equals', Value: 'False' }] }] } as any)!.interlaced, false);
  assert.equal(liveCapabilitiesOf({ DirectPlayProfiles: [{ Type: 'Video', VideoCodec: 'h264' }], CodecProfiles: [{ Conditions: [{ Property: 'IsInterlaced', Condition: 'NotEquals', Value: 'true' }] }] } as any)!.interlaced, false);
  for (const dp of [undefined, {}, { DirectPlayProfiles: 'x' }, { CodecProfiles: [{ Conditions: 5 }] }]) assert.equal(liveCapabilitiesOf(dp as any), undefined);
});
test('information only (AutoOpenLiveStream false) starts nothing', async () => {
  const n = db.get<{ n: number }>('SELECT COUNT(*) n FROM play_history')!.n;
  const r = (await pi('one', { AutoOpenLiveStream: false, IsPlayback: false })).json();
  assert.equal(r.MediaSources[0].RequiresOpening, true);
  assert.equal(r.MediaSources[0].OpenToken, cg('one'));
  assert.equal(r.MediaSources[0].LiveStreamId, undefined);
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) n FROM play_history')!.n, n);
  assert.ok(!listSessions().some((s) => s.channelId === fx.ch.one));
});
test('playing: one id for session and stream; the playlist plays through /videos/{channel}/hls', async () => {
  const r = (await pi('one')).json();
  const ms = r.MediaSources[0];
  assert.equal(ms.LiveStreamId, r.PlaySessionId);
  assert.equal(ms.IsInfiniteStream, true);
  assert.equal(ms.SupportsDirectPlay, false);
  assert.match(ms.TranscodingUrl, new RegExp(`^/videos/${cg('one')}/hls/${r.PlaySessionId}/index\\.m3u8\\?ApiKey=[^&]+&PlaySessionId=${r.PlaySessionId}&LiveStreamId=`));
  assert.equal(getSession(r.PlaySessionId)!.channelId, fx.ch.one);
  const pl = await app.inject('/jellyfin' + ms.TranscodingUrl);
  assert.equal(pl.statusCode, 200);
  assert.match(pl.body, /^#EXTM3U/);
  // The playlist through another channel's GUID, or an item's, is refused.
  assert.equal((await app.inject('/jellyfin' + ms.TranscodingUrl.replace(cg('one'), cg('two')))).statusCode, 404);
});
test('LiveStreams/Open plays from the OpenToken', async () => {
  const r = (await fx.post(`/LiveStreams/Open?ItemId=${cg('two')}`, { OpenToken: cg('two'), DeviceProfile: profile })).json();
  for (const k of ['MediaSource']) assert.ok(k in r, k); // LiveStreamResponse
  assert.equal(getSession(r.MediaSource.LiveStreamId)!.channelId, fx.ch.two);
});
test('every way an app stops ends the Vibe session (and only the caller’s)', async () => {
  const stops: [string, (sid: string) => Promise<unknown>][] = [
    ['Stopped with PlaySessionId', (sid) => fx.post('/Sessions/Playing/Stopped', { ItemId: cg('one'), PlaySessionId: sid })],
    ['Stopped with LiveStreamId only', (sid) => fx.post('/Sessions/Playing/Stopped', { ItemId: cg('one'), PlaySessionId: '', LiveStreamId: sid })],
    ['Stopped with neither (device fallback)', () => fx.post('/Sessions/Playing/Stopped', { ItemId: cg('one'), PlaySessionId: '' })],
    ['LiveStreams/Close', (sid) => fx.post(`/LiveStreams/Close?liveStreamId=${sid}`)],
    ['ActiveEncodings', (sid) => fx.del(`/Videos/ActiveEncodings?deviceId=x&playSessionId=${sid}`)],
  ];
  for (const [name, stop] of stops) {
    const sid = (await pi('one')).json().PlaySessionId;
    await fx.post(`/LiveStreams/Close?liveStreamId=${sid}`, undefined, fx.tok.viewer2);
    assert.ok(getSession(sid), `${name}: another user cannot close it`);
    await fx.post('/Sessions/Playing/Stopped', { ItemId: cg('two'), PlaySessionId: '' });
    assert.ok(getSession(sid), `${name}: a stop for another channel leaves it`);
    await stop(sid);
    assert.equal(getSession(sid), undefined, name);
  }
});
test('a late Stopped for the old channel after a flip leaves the new one playing', async () => {
  const a = (await pi('one')).json().PlaySessionId;
  const b = (await pi('two')).json().PlaySessionId;                // the website flips: a new PlaybackInfo
  assert.equal(getSession(a), undefined);
  assert.equal((await fx.post('/Sessions/Playing/Stopped', { ItemId: cg('one'), PlaySessionId: a })).statusCode, 204);
  assert.ok(getSession(b), 'session B still runs');
  assert.equal(getSession(b)!.channelId, fx.ch.two);
});
test('malformed PlaybackInfo and LiveStreams input never gives a 500', async () => {
  for (const body of [{ DeviceProfile: 'x', MaxStreamingBitrate: -1, AutoOpenLiveStream: 'maybe' }, { StartIndex: -5, Limit: -1, MinStartDate: 'x', ChannelIds: [5, null] }]) {
    assert.ok((await fx.post(`/Items/${cg('one')}/PlaybackInfo`, body)).statusCode < 500);
    assert.ok((await fx.post('/LiveStreams/Open', { OpenToken: 5, ...body })).statusCode < 500);
  }
  assert.equal((await fx.post('/LiveStreams/Close?liveStreamId=')).statusCode, 204);
});
test('the provider’s own address never reaches the app', async () => {
  db.run("UPDATE live_sources SET proxy_streams = 0 WHERE id = ?", fx.src);
  db.run('UPDATE channels SET stream_url = ? WHERE id = ?', srv.hls('two'), fx.ch.two);
  try {
    const res = await pi('two');
    assert.ok(!res.body.includes(new URL(srv.hls('two')).host), res.body);
    const r = res.json();
    assert.match(r.MediaSources[0].TranscodingUrl, /^\/videos\//);
    assert.notEqual(getSession(r.PlaySessionId)!.details?.stream.delivery, 'Direct from provider');
  } finally {
    db.run("UPDATE live_sources SET proxy_streams = 1 WHERE id = ?", fx.src);
    db.run('UPDATE channels SET stream_url = ? WHERE id = ?', srv.ts('two'), fx.ch.two);
  }
});
test('flipping channels on one tuner works; another device is still refused (Review Focus 1)', async () => {
  const a = (await pi1('one')).json();
  assert.ok(a.PlaySessionId, JSON.stringify(a));
  const b = (await pi1('two')).json();                           // the website: a new PlaybackInfo, no stop first
  assert.ok(b.PlaySessionId, JSON.stringify(b));
  assert.equal(getSession(a.PlaySessionId), undefined);
  await fx1.del(`/Videos/ActiveEncodings?deviceId=x&playSessionId=${b.PlaySessionId}`); // Android TV: stop, then the next one
  const c = (await pi1('one')).json();
  assert.ok(c.PlaySessionId, JSON.stringify(c));
  assert.equal((await pi1('two', {}, fx1.tok.viewer2)).json().ErrorCode, 'RateLimitExceeded');
});
test('Vibe’s rules: schedule, stream limit, remote access, Kids, hidden', async () => {
  db.run('UPDATE users SET viewing_schedule = ? WHERE id = ?', JSON.stringify([{ days: [], start: '00:00', end: '00:01' }]), fx.user.viewer.id);
  try { assert.deepEqual((await pi('one')).json(), { MediaSources: [], ErrorCode: 'NotAllowed' }); }
  finally { db.run('UPDATE users SET viewing_schedule = NULL WHERE id = ?', fx.user.viewer.id); }
  db.run('UPDATE users SET max_streams = 1 WHERE id = ?', fx.user.viewer2.id);
  try {
    await fx.post(`/Items/${cg('one')}/PlaybackInfo`, { DeviceProfile: profile }, fx.tok.viewer2);
    const other = issueToken(fx.user.viewer2.id, { deviceId: 'jlw-v2b', deviceName: 'Phone', platform: 'ios' }).token;
    assert.equal((await pi('two', {}, other)).json().ErrorCode, 'RateLimitExceeded');
  } finally { db.run('UPDATE users SET max_streams = NULL WHERE id = ?', fx.user.viewer2.id); }
  db.run('UPDATE users SET allow_remote = 0 WHERE id = ?', fx.user.liveOnly.id);
  try {
    const r = await app.inject({ method: 'POST', url: `/jellyfin/Items/${cg('one')}/PlaybackInfo`, remoteAddress: '8.8.8.8', headers: { 'x-emby-token': fx.tok.liveOnly, 'content-type': 'application/json' }, payload: JSON.stringify({ DeviceProfile: profile }) });
    assert.equal(r.json().ErrorCode, 'NotAllowed');
  } finally { db.run('UPDATE users SET allow_remote = 1 WHERE id = ?', fx.user.liveOnly.id); }
  assert.equal((await pi('one', {}, fx.tok.kids)).json().ErrorCode, 'NotAllowed');
  assert.equal((await pi('hidden')).statusCode, 404);
});
test('Live TV revoked mid-stream: the next playlist request is refused (Review Focus 3)', async () => {
  const ms = (await pi('one')).json().MediaSources[0];
  db.run('UPDATE users SET allow_live_tv = 0 WHERE id = ?', fx.user.viewer.id);
  try { assert.equal((await app.inject('/jellyfin' + ms.TranscodingUrl)).statusCode, 403); }
  finally { db.run('UPDATE users SET allow_live_tv = 1 WHERE id = ?', fx.user.viewer.id); }
});
test('transcode permission: the same answer as Vibe’s own Live TV for that user', async () => {
  db.run('UPDATE users SET allow_transcode = 0 WHERE id = ?', fx.user.viewer2.id);
  try {
    const own = await app.inject({ method: 'POST', url: `/api/v1/livetv/channels/${fx.ch.one}/play`, headers: { authorization: `Bearer ${fx.tok.viewer2}`, 'content-type': 'application/json' }, payload: JSON.stringify({ forceHls: true }) });
    const jf = (await pi('one', {}, fx.tok.viewer2)).json();
    assert.equal(own.statusCode === 200, !!jf.PlaySessionId);
  } finally { db.run('UPDATE users SET allow_transcode = 1 WHERE id = ?', fx.user.viewer2.id); }
});
test('HEAD on PlaybackInfo for a channel starts nothing', async () => {
  const n = db.get<{ n: number }>('SELECT COUNT(*) n FROM play_history')!.n;
  assert.equal((await app.inject({ method: 'HEAD', url: `/jellyfin/Items/${cg('one')}/PlaybackInfo`, headers: { 'x-emby-token': fx.tok.viewer } })).statusCode, 200);
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) n FROM play_history')!.n, n);
});
```

  `pi1` and `fx1` are the same helpers on the one-tuner fixture `jlw1`, whose channels also point at `srv.ts(key)`. Both fixtures are made with `separate: true` (Task 1), so `jlw1`'s channels are not failover copies of `jlw`'s. After each test, and in `after()`, call `stopAllSessions()` and `stopAllLive()` (`services/livetv/livetv.ts`), so no warm job keeps the single connection or a 15-second timer; `after()` also closes `srv` and sets `liveTvSourceMode` back to `'failover'`.

- [ ] **Step 2: Run** `jellyfin-livetv-watch.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run** this file and every `jellyfin-*.test.ts` (stage 3's `jellyfin-universal.test.ts` and `jellyfin-audio.test.ts` exercise the same `hls()` and `report()`), plus `livetv-followups.test.ts`, `livetv-client-decode.test.ts`, `livetv-source-busy.test.ts`, `live-hls-route.test.ts` and `livetv-remote-quality.test.ts` (Vibe's own Live TV is unchanged when `restreamOnly` is not set). Expected: PASS. Run the typecheck.
- [ ] **Step 5: Commit.** `git add server/src/services/livetv/livetv.ts server/src/services/jellyfin/deviceProfile.ts server/src/routes/jellyfin/livetvPlayback.ts server/src/routes/jellyfin/index.ts server/src/routes/jellyfin/playback.ts server/src/routes/jellyfin/userData.ts server/test/fixtures/jellyfin/live.ts server/test/jellyfin-livetv-watch.test.ts && git commit -m "Jellyfin apps: watch Live TV through Vibe’s own tuner sharing and HLS"`

---

### Task 6: Timers (one-off recordings)

**Files:**
- Modify: `server/src/services/dvr.ts`: add `setRecordingPadding`.
- Modify: `server/src/services/jellyfin/dto/livetv.ts`: `timerDto`, `timerDefaultsDto`, `recordingStatus`.
- Modify: `server/src/services/jellyfin/livetv.ts`, `server/src/routes/jellyfin/livetv.ts`
- Test: `server/test/jellyfin-livetv-timers.test.ts`

**Interfaces:**
- Consumes:
  - Task 1's `liveTvManagement`;
  - Task 4's `programById`, `channelsByIds`, `bodyQuery`, `programDto`;
  - `listRecordings`, `scheduleRecording`, `updateRecording`, `cancelRecording`, `dvrAllowed` (`dvr.ts`);
  - `getSettings().dvr`.
- Produces:
  - `dvr.ts`: `setRecordingPadding(user: User, id: string, beforeMin: number, afterMin: number): Recording`.
    - It uses `assertDvr` and the owner-or-admin check, as `updateRecording` does.
    - A non-finite value (NaN, Infinity) keeps that side's current padding. When both resulting values equal the current padding, it returns the recording unchanged and does nothing else, whatever its status (the website's timer editor posts the whole DTO back, padding included, even for a recording in progress).
    - Otherwise it works only on a `scheduled` recording whose `program_id` row exists; else it throws `badRequest('Padding can only be changed before a recording starts')`.
    - Each value is clamped 0–120. Then `start = p.start − before`, `end = p.end + after`, followed by `recomputeConflicts()` and `emit(id)`. Vibe's own routes don't call it.
  - `dto/livetv.ts`:
    - `recordingStatus(r: Recording): 'New' | 'InProgress' | 'Completed' | 'Cancelled' | 'ConflictedNotOk' | 'Error'`:
      - `scheduled` → `ConflictedNotOk` when `r.conflict`, else `New`;
      - `recording` → `InProgress`;
      - `completed` → `Completed`;
      - `cancelled` → `Cancelled`;
      - `failed` → `Error`.
    - `timerDto(r: Recording, ctx: { program: Program | null; channel: Channel | null }): JfItem` →
      `{ Id: toGuid('timer', r.id), Type: 'Timer', ServerId, ChannelId: toGuid('channel', r.channelId), ChannelName: ctx.channel?.name ?? r.channelName, ProgramId, Name: r.title, Overview: r.description, StartDate, EndDate, PrePaddingSeconds, PostPaddingSeconds, IsPrePaddingRequired: false, IsPostPaddingRequired: false, ServiceName: 'Vibe', Priority: r.priority, KeepUntil: 'UntilDeleted', Status: recordingStatus(r), SeriesTimerId: r.ruleId ? toGuid('seriestimer', r.ruleId) : null, RunTimeTicks }`, where:
      - `ProgramId` is `toGuid('program', r.programId)` when `ctx.program`, else null;
      - `StartDate` / `EndDate` are the programme's times when `ctx.program`, else `r.start` / `r.end`;
      - the padding seconds are `max(0, programme start − r.start)` and `max(0, r.end − programme end)`, in seconds; 0 without a programme;
      - `RunTimeTicks` = `msToTicks(EndDate − StartDate)`;
      - `ChannelPrimaryImageTag` when the channel has a logo tag;
      - `ProgramInfo: programDto(…)` when both a programme and a channel are known.
    - `timerDefaultsDto(p: Program, ch: Channel, pad: Pick<ServerSettings['dvr'], 'paddingBeforeMin' | 'paddingAfterMin'>): JfItem` →
      `{ Id: null, Type: 'SeriesTimer', ServerId, ChannelId, ChannelName, ProgramId, Name: p.title, Overview: p.description, StartDate, EndDate, PrePaddingSeconds: pad.paddingBeforeMin * 60, PostPaddingSeconds: pad.paddingAfterMin * 60, IsPrePaddingRequired: false, IsPostPaddingRequired: false, Priority: 50, KeepUntil: 'UntilDeleted', ServiceName: 'Vibe', RecordAnyTime: false, RecordAnyChannel: false, RecordNewOnly: false, SkipEpisodesInLibrary: true, KeepUpTo: 0, Days: [<English weekday of p.start in the server's local time, as dvr.ts's rule matching uses>], DayPattern: null, ImageTags: {} }`.
  - Routes:
    - `GET /LiveTv/Timers`:
      - with `liveTvManagement`: `listRecordings(user, 'scheduled')` plus `listRecordings(user, 'recording')` (never the status-less form, which stops at 500 rows), sorted by `start` ascending;
      - filters: `channelId` (a channel GUID), `seriesTimerId` (→ `ruleId`), `isActive` (true → only `recording`; false → not `recording`), `isScheduled` (true → only `scheduled`; false → not `scheduled`);
      - answer `{ Items: timerDto[], TotalRecordCount, StartIndex: 0 }`;
      - without `liveTvManagement`: the same shape, empty.

      Programmes and channels for the page are loaded in two batched queries: `programs` rows by id, and `channelsByIds` (the allowed exceptions in Global Constraints). Timer, channel and programme GUIDs are warmed with `toGuids` and the DTOs built in one `db.tx`.
    - `GET /LiveTv/Timers/Defaults?programId=` → `programById` (404 when null, Review Focus 2; also 404 when `programId` is missing or not a programme GUID) → `timerDefaultsDto(p, ch, getSettings().dvr)`. `Priority: 50` is Vibe's rule default, so a series timer made from these defaults doesn't always lose tuner conflicts; `POST /LiveTv/Timers` ignores `Priority`, so one-off recordings keep Vibe's 90.
    - `POST /LiveTv/Timers` (`bodyQuery`): 403 unless `liveTvManagement`. Then:
      - **The channel:** `ChannelId` must be a channel GUID (404 otherwise).
      - **With a `ProgramId`:** it must be a programme GUID that `programById` finds (404 otherwise). Call `scheduleRecording(user, { channelId, programId, paddingBeforeMin: ceil(PrePaddingSeconds / 60), paddingAfterMin: ceil(PostPaddingSeconds / 60) })`; padding values left out keep Vibe's defaults.
      - **Without a `ProgramId`:** `{ channelId, title: Name, start: StartDate, end: EndDate, … }`.
      - The answer is 204. Vibe's errors (400, 403, 404) pass through.
    - `GET /LiveTv/Timers/{timerId}` → `timerDto` when `listRecordings(user, 'scheduled')` or `listRecordings(user, 'recording')` holds it, else 404.
    - `POST /LiveTv/Timers/{timerId}`: a GUID that isn't a `timer` → 404. `PrePaddingSeconds` / `PostPaddingSeconds` (a value that isn't a finite number counts as absent; when either is present) → `setRecordingPadding` first (the missing one keeps its current value; minutes rounding up). Then `Priority` (when present) → `updateRecording(user, id, { priority })`. Padding goes first so a refused padding change leaves the priority untouched too. Answers 204.
    - `DELETE /LiveTv/Timers/{timerId}`: a GUID that isn't a `timer` → 404; else `cancelRecording(user, id)`; 204. Its 403 passes through (Review Focus 5).

- [ ] **Step 1: Write the failing tests.**

```ts
test('Defaults → POST → list → programme shows it → cancel', async () => {
  const d = (await fx.get(`/LiveTv/Timers/Defaults?programId=${pg('sportsLater')}`)).json();
  for (const k of ['Id', 'Type', 'ServerId', 'ChannelId', 'ChannelName', 'ProgramId', 'Name', 'Overview', 'StartDate', 'EndDate', 'ServiceName', 'Priority', 'PrePaddingSeconds', 'PostPaddingSeconds', 'IsPrePaddingRequired', 'IsPostPaddingRequired', 'KeepUntil', 'RecordAnyTime', 'SkipEpisodesInLibrary', 'RecordAnyChannel', 'KeepUpTo', 'RecordNewOnly', 'Days', 'DayPattern']) assert.ok(k in d, k); // SeriesTimerInfoDto
  assert.equal(d.PrePaddingSeconds, getSettings().dvr.paddingBeforeMin * 60);
  assert.equal((await fx.post('/LiveTv/Timers', d)).statusCode, 204);
  const list = (await fx.get('/LiveTv/Timers')).json();
  for (const k of ['Items', 'TotalRecordCount', 'StartIndex']) assert.ok(k in list, k); // TimerInfoDtoQueryResult
  const t = list.Items.find((x: any) => x.ProgramId === pg('sportsLater'));
  for (const k of ['Id', 'Type', 'ChannelId', 'ProgramId', 'Name', 'StartDate', 'EndDate', 'Status', 'PrePaddingSeconds', 'PostPaddingSeconds', 'SeriesTimerId', 'ProgramInfo', 'KeepUntil', 'Priority']) assert.ok(k in t, k); // TimerInfoDto
  assert.match(t.Id, /^[0-9a-f]{32}$/);
  assert.equal(t.Status, 'New');
  assert.equal(t.StartDate, db.get<{ start: string }>('SELECT start FROM programs WHERE id = ?', fx.prog.sportsLater)!.start);
  assert.equal((await fx.get(`/LiveTv/Programs/${pg('sportsLater')}`)).json().TimerId, t.Id);
  assert.equal((await fx.del(`/LiveTv/Timers/${t.Id}`)).statusCode, 204);
  assert.ok(!(await fx.get('/LiveTv/Timers')).json().Items.some((x: any) => x.Id === t.Id));
  assert.equal(db.get<{ status: string }>('SELECT status FROM recordings WHERE id = ?', vibeIdOf(t.Id, 'timer'))!.status, 'cancelled');
});
test('padding: seconds round up to minutes on create; editing padding moves start and end', async () => {
  const d = (await fx.get(`/LiveTv/Timers/Defaults?programId=${pg('kidsLater')}`)).json();
  await fx.post('/LiveTv/Timers', { ...d, PrePaddingSeconds: 90, PostPaddingSeconds: 0 });
  const t = (await fx.get('/LiveTv/Timers')).json().Items.find((x: any) => x.ProgramId === pg('kidsLater'));
  assert.equal(t.PrePaddingSeconds, 120);
  assert.equal(t.PostPaddingSeconds, 0);
  assert.equal((await fx.post(`/LiveTv/Timers/${t.Id}`, { ...t, PostPaddingSeconds: 600, Priority: 10 })).statusCode, 204);
  const row = db.get<{ end: string; priority: number }>('SELECT end, priority FROM recordings WHERE id = ?', vibeIdOf(t.Id, 'timer'))!;
  assert.equal(Date.parse(row.end), Date.parse(t.EndDate) + 600_000);
  assert.equal(row.priority, 10);
});
test('a conflict shows as ConflictedNotOk', async () => {
  // fx1 (one-tuner source): two recordings at the same time on its two channels.
  await fx1.post('/LiveTv/Timers', (await fx1.get(`/LiveTv/Timers/Defaults?programId=${toGuid('program', fx1.prog.sportsLater)}`)).json());
  db.insert('programs', { id: 'jlt-clash', source_id: fx1.src, epg_channel_id: 'jlt1.two.tv', title: 'Clash', start: at(3), end: at(4) });
  await fx1.post('/LiveTv/Timers', (await fx1.get(`/LiveTv/Timers/Defaults?programId=${toGuid('program', 'jlt-clash')}`)).json());
  assert.deepEqual((await fx1.get('/LiveTv/Timers')).json().Items.map((t: any) => t.Status).sort(), ['ConflictedNotOk', 'New']);
});
test('without DVR: empty list, writes refused (Review Focus 3)', async () => {
  assert.deepEqual((await fx.get('/LiveTv/Timers', fx.tok.liveOnly)).json().Items, []);
  const d = (await fx.get(`/LiveTv/Timers/Defaults?programId=${pg('seriesLater')}`, fx.tok.liveOnly)).json();
  assert.equal((await fx.post('/LiveTv/Timers', d, fx.tok.liveOnly)).statusCode, 403);
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) n FROM recordings WHERE program_id = ?', fx.prog.seriesLater)!.n, 0);
});
test('another person’s timer: visible read-only, never cancelled (Review Focus 5)', async () => {
  const rec = scheduleRecording(fx.user.viewer, { channelId: fx.ch.one, programId: fx.prog.seriesLater });
  const g = toGuid('timer', rec.id);
  assert.equal((await fx.del(`/LiveTv/Timers/${g}`, fx.tok.viewer2)).statusCode, 403);
  assert.equal((await fx.post(`/LiveTv/Timers/${g}`, { Priority: 1 }, fx.tok.viewer2)).statusCode, 403);
  assert.equal(db.get<{ status: string }>('SELECT status FROM recordings WHERE id = ?', rec.id)!.status, 'scheduled');
  assert.equal((await fx.get(`/LiveTv/Timers/${toGuid('timer', 'nope')}`)).statusCode, 404);
});
test('stale or ended programmes (Review Focus 2)', async () => {
  const stale = toGuid('program', 'gone-programme');
  assert.equal((await fx.get(`/LiveTv/Timers/Defaults?programId=${stale}`)).statusCode, 404);
  const before = db.get<{ n: number }>('SELECT COUNT(*) n FROM recordings')!.n;
  assert.equal((await fx.post('/LiveTv/Timers', { ChannelId: cg('one'), ProgramId: stale })).statusCode, 404);
  assert.equal((await fx.post('/LiveTv/Timers', { ChannelId: cg('one'), ProgramId: pg('ended') })).statusCode, 400);
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) n FROM recordings')!.n, before);
  assert.equal((await fx.get('/LiveTv/Timers/Defaults')).statusCode, 404);
  assert.equal((await fx.get(`/LiveTv/Timers/Defaults?programId=${cg('one')}`)).statusCode, 404);
  assert.equal((await fx.del(`/LiveTv/Timers/${cg('one')}`)).statusCode, 404);
});
test('posting the whole DTO back unchanged is a no-op, even while recording', async () => {
  // Inserted directly: scheduleRecording on an airing programme would start a real recorder.
  const p = db.get<any>('SELECT * FROM programs WHERE id = ?', fx.prog.twoNow);
  const rec = { id: 'jlt-inprog' };
  db.insert('recordings', { id: rec.id, channel_id: fx.ch.two, channel_name: 'Two', program_id: p.id, title: p.title, start: p.start, end: p.end, status: 'recording', created_by: fx.user.viewer.id, created_at: new Date().toISOString() });
  try {
    const t = (await fx.get(`/LiveTv/Timers/${toGuid('timer', rec.id)}`)).json();
    assert.equal((await fx.post(`/LiveTv/Timers/${t.Id}`, t)).statusCode, 204);
    assert.equal((await fx.post(`/LiveTv/Timers/${t.Id}`, { ...t, PrePaddingSeconds: 'x', PostPaddingSeconds: null })).statusCode, 204);
    const bad = await fx.post(`/LiveTv/Timers/${t.Id}`, { ...t, PostPaddingSeconds: t.PostPaddingSeconds + 600, Priority: 3 });
    assert.equal(bad.statusCode, 400);
    assert.notEqual(db.get<{ priority: number }>('SELECT priority FROM recordings WHERE id = ?', rec.id)!.priority, 3, 'nothing half-updated');
  } finally { db.run("UPDATE recordings SET status = 'cancelled' WHERE id = ?", rec.id); }
});
test('malformed timer input never gives a 500', async () => {
  for (const body of [{ StartIndex: -5, Limit: -1, MinStartDate: 'x', ChannelIds: [5, null] }, { ChannelId: 5, ProgramId: null, PrePaddingSeconds: 'x' }]) {
    assert.ok((await fx.post('/LiveTv/Timers', body)).statusCode < 500);
  }
  assert.ok((await fx.get('/LiveTv/Timers?channelId=x&isActive=maybe&StartIndex=-5&Limit=-1')).statusCode < 500);
});
```

  The main fixture is `liveFixture(app, 'jlt', { separate: true })`; `fx1` is `liveFixture(app, 'jlt1', { maxConnections: 1, separate: true })`, so its recordings are never planned onto the main fixture's unlimited source. `after()` sets `liveTvSourceMode` back to `'failover'`. `pg`, `cg` and `at` are as in Task 4.

- [ ] **Step 2: Run** `jellyfin-livetv-timers.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run** this file, `jellyfin-livetv-programs.test.ts`, `dvr-permissions.test.ts`, `dvr-rules.test.ts` and `dvr-fallback.test.ts`. Expected: PASS. Run the typecheck.
- [ ] **Step 5: Commit.** `git add server/src/services/dvr.ts server/src/services/jellyfin/dto/livetv.ts server/src/services/jellyfin/livetv.ts server/src/routes/jellyfin/livetv.ts server/test/jellyfin-livetv-timers.test.ts && git commit -m "Jellyfin apps: schedule, change and cancel one-off recordings"`

---

### Task 7: Series timers (Vibe's recording rules)

**Files:**
- Modify: `server/src/services/jellyfin/dto/livetv.ts`: `seriesTimerDto`, `seriesTimerToRule`.
- Modify: `server/src/routes/jellyfin/livetv.ts`
- Test: `server/test/jellyfin-livetv-series.test.ts`

**Interfaces:**
- Consumes:
  - Task 6's `timerDefaultsDto` (the body apps post back);
  - `listRules`, `createRule`, `updateRule`, `deleteRule`, `listRecordings` (`dvr.ts`), `getSettings().dvr`;
  - `channelsByIds`;
  - `bodyQuery`;
  - `RecordingRule` and `CreateRecordingRuleRequest` (`@mediamax/shared`).
- Produces:
  - `ANY_CHANNEL = '0'.repeat(32)`.
  - `seriesTimerDto(rule: RecordingRule, ctx: { channel: Channel | null; next: Recording | null; nextProgram: Program | null }): JfItem` →
    `{ Id: toGuid('seriestimer', rule.id), Type: 'SeriesTimer', ServerId, ChannelId, ChannelName: ctx.channel?.name ?? null, ProgramId: null, Name: rule.titleMatch, Overview: null, StartDate, EndDate, ServiceName: 'Vibe', Priority: rule.priority, PrePaddingSeconds: rule.paddingBeforeMin * 60, PostPaddingSeconds: rule.paddingAfterMin * 60, IsPrePaddingRequired: false, IsPostPaddingRequired: false, KeepUntil: 'UntilDeleted', RecordAnyTime: rule.timeFrom == null, RecordAnyChannel: rule.channelId == null, RecordNewOnly: rule.newOnly, SkipEpisodesInLibrary: rule.skipRepeats, KeepUpTo: rule.keepLatest ?? 0, Days, DayPattern, ImageTags: {} }`, where:
    - `ChannelId` is `toGuid('channel', rule.channelId)`, or `ANY_CHANNEL` for a rule on any channel;
    - `StartDate` / `EndDate` are the unpadded times of the next airing's programme (`ctx.nextProgram`, the `programs` row of `ctx.next.programId`, loaded in one batched query) when that row exists; else `ctx.next`'s own start and end; else both are now; all as ISO. They are display values only: posting them back never moves the rule's window (see `seriesTimerToRule`);
    - `Days` are the weekday names of `rule.daysOfWeek` (Sunday = 0), or all seven when null;
    - `DayPattern` is `Weekdays` for `[1,2,3,4,5]`, `Weekends` for `[0,6]`, `Daily` for null, else null.
  - `seriesTimerToRule(b: JfQuery, channelOf: (guid: string) => string | null, existing: RecordingRule | null): Partial<CreateRecordingRuleRequest>` (pure). It reads only the names present in `b`, and a name that is absent leaves that field out of the result (so `updateRule` keeps it):
    - `Name` → `titleMatch`;
    - `channelId` is set only when `ChannelId` or `RecordAnyChannel` is present: `RecordAnyChannel` true, or `ChannelId` `ANY_CHANNEL`, → `null`; otherwise `channelOf(ChannelId)`, and a null from it throws `notFound('Channel not found')`. A body with neither leaves the channel as it is;
    - `RecordNewOnly` → `newOnly`;
    - `KeepUpTo` > 0 → `keepLatest`, else null;
    - `SkipEpisodesInLibrary` → `skipRepeats`;
    - `Pre/PostPaddingSeconds` → minutes rounding up;
    - `Priority` → clamped 0–99;
    - **`RecordAnyTime` true** → `daysOfWeek: null, timeFrom: null, timeTo: null`, ignoring `Days`, `DayPattern` and `StartDate`. In Jellyfin, days and start time narrow a series only when `RecordAnyTime` is false, and the defaults always carry `Days: [weekday of the airing]`; honouring them here would make "Record series" record one weekday only.
    - **Otherwise** (false or absent):
      - days: `DayPattern` (`Daily` → null, `Weekdays` → `[1,2,3,4,5]`, `Weekends` → `[0,6]`), else `Days` names → numbers (all seven → null; unknown names skipped);
      - the time window is set only when `RecordAnyTime` is `false` and the rule had no window before (`existing` is null, or `existing.timeFrom` is null): a window of ±30 minutes around the `StartDate`'s server-local `HH:MM` (it may wrap past midnight; `dvr.ts` `inWindow` handles wrapping). An existing window is kept as it is, so the website's series editor posting the DTO back (whose `StartDate` is display-only) never resets or drifts it. A `StartDate` that doesn't parse → `badRequest('Invalid date')`.
  - Routes (writes: 403 unless `liveTvManagement`; reads: empty without it):
    - `GET /LiveTv/SeriesTimers` → `{ Items, TotalRecordCount, StartIndex: 0 }` from `listRules(user)` (own rules; all rules for admins), in `titleMatch` order, or reversed for `sortOrder=Descending`. `next` is the earliest `scheduled` recording of each rule from one `listRecordings(user, 'scheduled')`; `nextProgram` is its `programs` row, from one batched look-up by id. `GET /LiveTv/SeriesTimers/{timerId}` fills `next` and `nextProgram` the same way.
    - `POST /LiveTv/SeriesTimers` → `createRule(user, { titleMatch: '', channelId: null, newOnly: false, keepLatest: null, paddingBeforeMin: getSettings().dvr.paddingBeforeMin, paddingAfterMin: getSettings().dvr.paddingAfterMin, ...seriesTimerToRule(b, channelOf, null) })` (the full `CreateRecordingRuleRequest`, so it typechecks); 204. Vibe's 400 for a title under 2 characters passes through. Priority comes from the body (Task 6's defaults carry Vibe's 50).
    - `GET /LiveTv/SeriesTimers/{timerId}`: the rule only when `listRules(user)` holds it, else 404 (Review Focus 5).
    - `POST /LiveTv/SeriesTimers/{timerId}`: the same visibility check, then `updateRule(user, id, seriesTimerToRule(b, channelOf, rule))`; 204.
    - `DELETE /LiveTv/SeriesTimers/{timerId}`: the same check, then `deleteRule`; 204.

- [ ] **Step 1: Write the failing tests.**

```ts
test('mapping: days, patterns, time window, any channel', () => {
  const q = (o: object) => makeQuery(new URLSearchParams(o as any).toString());
  const m = (o: object, ch: (g: string) => string | null = () => null, existing: any = null) => seriesTimerToRule(q(o), ch, existing);
  assert.deepEqual(m({ DayPattern: 'Weekdays' }).daysOfWeek, [1, 2, 3, 4, 5]);
  assert.deepEqual(m({ DayPattern: 'Weekends' }).daysOfWeek, [0, 6]);
  assert.equal(m({ DayPattern: 'Daily' }).daysOfWeek, null);
  assert.deepEqual(m({ Days: 'Sunday,Wednesday' }).daysOfWeek, [0, 3]);
  assert.equal(m({ RecordAnyTime: 'true', Days: 'Monday' }).daysOfWeek, null, 'any time ignores Days');
  assert.equal(m({ RecordAnyChannel: 'true', ChannelId: 'a'.repeat(32) }, () => 'x').channelId, null);
  assert.ok(!('channelId' in m({ Name: 'Detective' })), 'no ChannelId and no RecordAnyChannel: channel left alone');
  assert.throws(() => m({ ChannelId: 'b'.repeat(32) }), /Channel not found/);
  const start = new Date(); start.setHours(23, 50, 0, 0);
  const w = m({ RecordAnyTime: 'false', StartDate: start.toISOString() });
  assert.deepEqual([w.timeFrom, w.timeTo], ['23:20', '00:20']);
  const kept = m({ RecordAnyTime: 'false', StartDate: start.toISOString() }, () => null, { timeFrom: '20:00', timeTo: '21:00' });
  assert.ok(!('timeFrom' in kept) && !('timeTo' in kept), 'an existing window is never moved');
  assert.deepEqual([m({ RecordAnyTime: 'true' }).timeFrom, m({ RecordAnyTime: 'true' }).timeTo], [null, null]);
  assert.throws(() => m({ RecordAnyTime: 'false', StartDate: 'x' }), /Invalid date/);
});
test('Defaults → POST SeriesTimers creates Vibe’s rule and schedules the airings', async () => {
  const d = (await fx.get(`/LiveTv/Timers/Defaults?programId=${pg('seriesLater')}`)).json();
  assert.equal((await fx.post('/LiveTv/SeriesTimers', { ...d, RecordAnyTime: true, KeepUpTo: 3, RecordNewOnly: false })).statusCode, 204);
  const rule = listRules(fx.user.viewer).find((r) => r.titleMatch === 'Detective')!;
  assert.equal(rule.channelId, fx.ch.one);
  assert.equal(rule.keepLatest, 3);
  const list = (await fx.get('/LiveTv/SeriesTimers')).json();
  for (const k of ['Items', 'TotalRecordCount', 'StartIndex']) assert.ok(k in list, k); // SeriesTimerInfoDtoQueryResult
  const st = list.Items.find((x: any) => x.Name === 'Detective');
  for (const k of ['Id', 'Type', 'ChannelId', 'Name', 'StartDate', 'EndDate', 'RecordAnyTime', 'RecordAnyChannel', 'RecordNewOnly', 'SkipEpisodesInLibrary', 'KeepUpTo', 'Days', 'DayPattern', 'KeepUntil', 'PrePaddingSeconds', 'PostPaddingSeconds', 'Priority']) assert.ok(k in st, k); // SeriesTimerInfoDto
  assert.equal(st.Id, toGuid('seriestimer', rule.id));
  assert.equal(st.StartDate, new Date(db.get<{ start: string }>('SELECT start FROM programs WHERE id = ?', fx.prog.seriesLater)!.start).toISOString(), 'the next airing, unpadded');
  assert.equal((await fx.get(`/LiveTv/Programs/${pg('seriesLater')}`)).json().SeriesTimerId, st.Id);
  assert.equal((await fx.get(`/LiveTv/Timers?seriesTimerId=${st.Id}`)).json().Items.length, 2);
});
test('editing and deleting a series timer', async () => {
  const st = (await fx.get('/LiveTv/SeriesTimers')).json().Items.find((x: any) => x.Name === 'Detective');
  assert.equal((await fx.post(`/LiveTv/SeriesTimers/${st.Id}`, { ...st, RecordNewOnly: true })).statusCode, 204);
  assert.equal(listRules(fx.user.viewer).find((r) => r.titleMatch === 'Detective')!.newOnly, true);
  assert.equal((await fx.del(`/LiveTv/SeriesTimers/${st.Id}`)).statusCode, 204);
  assert.ok(!listRules(fx.user.viewer).some((r) => r.titleMatch === 'Detective'));
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) n FROM recordings WHERE rule_id = ? AND status = 'scheduled'", vibeIdOf(st.Id, 'seriestimer'))!.n, 0);
});
test('posting a series timer back keeps its time window and channel', async () => {
  const rule = createRule(fx.user.viewer, { titleMatch: 'Nothing Airs', channelId: fx.ch.two, newOnly: false, keepLatest: null, paddingBeforeMin: 1, paddingAfterMin: 5, timeFrom: '20:00', timeTo: '21:00' });
  const st = (await fx.get(`/LiveTv/SeriesTimers/${toGuid('seriestimer', rule.id)}`)).json();
  assert.equal(st.RecordAnyTime, false);
  assert.equal((await fx.post(`/LiveTv/SeriesTimers/${st.Id}`, { ...st, RecordNewOnly: true })).statusCode, 204);
  assert.equal((await fx.post(`/LiveTv/SeriesTimers/${st.Id}`, { Name: 'Nothing Airs', KeepUpTo: 2 })).statusCode, 204);
  const after = listRules(fx.user.viewer).find((r) => r.id === rule.id)!;
  assert.deepEqual([after.timeFrom, after.timeTo, after.channelId, after.newOnly, after.keepLatest], ['20:00', '21:00', fx.ch.two, true, 2]);
  deleteRule(fx.user.viewer, rule.id);
});
test('Priority from the defaults is Vibe’s 50', async () => {
  const d = (await fx.get(`/LiveTv/Timers/Defaults?programId=${pg('sportsLater')}`)).json();
  assert.equal(d.Priority, 50);
});
test('malformed series timer input never gives a 500', async () => {
  for (const body of [{ StartIndex: -5, Limit: -1, MinStartDate: 'x', ChannelIds: [5, null] }, { Name: 'Bad Days', ChannelId: cg('one'), Days: [5, null, 'Funday'], KeepUpTo: 'x', Priority: 'high' }]) {
    assert.ok((await fx.post('/LiveTv/SeriesTimers', body)).statusCode < 500);
  }
  assert.ok((await fx.get('/LiveTv/SeriesTimers?sortOrder=Sideways&StartIndex=-5&Limit=-1')).statusCode < 500);
});
test('any channel goes out as the empty GUID', async () => {
  const d = (await fx.get(`/LiveTv/Timers/Defaults?programId=${pg('movieNext')}`)).json();
  await fx.post('/LiveTv/SeriesTimers', { ...d, RecordAnyChannel: true });
  assert.equal((await fx.get('/LiveTv/SeriesTimers')).json().Items.find((x: any) => x.Name === 'Big Film').ChannelId, '0'.repeat(32));
});
test('someone else’s series timer is 404 and untouched; admins see every rule (Review Focus 5)', async () => {
  const st = (await fx.get('/LiveTv/SeriesTimers')).json().Items.find((x: any) => x.Name === 'Big Film');
  assert.ok(!(await fx.get('/LiveTv/SeriesTimers', fx.tok.viewer2)).json().Items.some((x: any) => x.Id === st.Id));
  for (const [m, u] of [['GET', ''], ['POST', ''], ['DELETE', '']] as const) {
    const r = m === 'GET' ? await fx.get(`/LiveTv/SeriesTimers/${st.Id}${u}`, fx.tok.viewer2) : m === 'POST' ? await fx.post(`/LiveTv/SeriesTimers/${st.Id}`, { Name: 'Hijack' }, fx.tok.viewer2) : await fx.del(`/LiveTv/SeriesTimers/${st.Id}`, fx.tok.viewer2);
    assert.equal(r.statusCode, 404, m);
  }
  assert.ok(listRules(fx.user.viewer).some((r) => r.titleMatch === 'Big Film'));
  assert.ok((await fx.get('/LiveTv/SeriesTimers', fx.tok.admin)).json().Items.some((x: any) => x.Id === st.Id));
});
test('without DVR: empty list, create refused; a one-letter name is Vibe’s 400', async () => {
  assert.deepEqual((await fx.get('/LiveTv/SeriesTimers', fx.tok.liveOnly)).json().Items, []);
  assert.equal((await fx.post('/LiveTv/SeriesTimers', { Name: 'News', ChannelId: cg('one') }, fx.tok.liveOnly)).statusCode, 403);
  assert.equal((await fx.post('/LiveTv/SeriesTimers', { Name: 'N', ChannelId: cg('one') })).statusCode, 400);
});
```

  `makeQuery` is from `routes/jellyfin/router.ts`; `createRule`, `deleteRule` and `listRules` from `services/dvr.ts`.

- [ ] **Step 2: Run** `jellyfin-livetv-series.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run** this file, `jellyfin-livetv-timers.test.ts` and `dvr-rules.test.ts`. Expected: PASS. Run the typecheck.
- [ ] **Step 5: Commit.** `git add server/src/services/jellyfin/dto/livetv.ts server/src/routes/jellyfin/livetv.ts server/test/jellyfin-livetv-series.test.ts && git commit -m "Jellyfin apps: series recordings as Vibe recording rules"`

---

### Task 8: Recordings (list, series folders, play, delete)

**Files:**
- Modify: `server/src/services/jellyfin/livetv.ts`, `server/src/routes/jellyfin/livetv.ts`
- Modify: `server/src/services/jellyfin/dto/item.ts`: `resolveItemGuid` for a `seriestimer` GUID gives the recordings folder; stage 3's `itemDtos` sets `CanDelete` for recordings.
- Modify: `server/src/routes/jellyfin/items.ts`: `single` answers the folder.
- Modify: `server/src/routes/jellyfin/playlists.ts` (stage 3's file): the recording branch of its `DELETE /Items/{itemId}` handler.
- Modify: `server/src/routes/jellyfin/browse.ts`: `items()` answers a recordings-folder `ParentId`.
- Test: `server/test/jellyfin-livetv-recordings.test.ts`

`server/src/services/jellyfin/query.ts` is not changed: `itemsQuery` returns `Paged<Item>` (the routes build the DTOs) and already gives the empty page for any `ParentId` that resolves to something other than a library, an item or a view.

**Interfaces:**
- Consumes:
  - Tasks 1–7 (`liveTvManagement`, `toGuids`, `programDto`, `matchesFlags`, `programFlags`, `recordingStatus`);
  - `itemsByIds`, `getItem`, `allowedLibraryIds` (`services/items.ts`);
  - stage 3's `itemDtos(user, items, opts)` and stage 1's `libraryDto` (`dto/item.ts`);
  - `listRecordings`, `listRules`, `cancelRecording`, `dvrAllowed` (`dvr.ts`);
  - `toLibrary` (`services/scanner.ts`);
  - stage 2's `manageInVibe(path)` (`router.ts`, Task 7 of stage 2);
  - stage 3's `DELETE /Items/{itemId}` handler (the last route in `routes/jellyfin/playlists.ts`; it starts from `resolveItemGuid(u, c.params.itemId)`) and its playlist `CanDelete` in `itemDto`.
- Produces (`services/jellyfin/livetv.ts`):
  - `deletableRecordingItems(user: User, itemIds: string[]): Set<string>`. These are the item ids that are a recording's `item_id` (one query, chunks of 500) where `dvrAllowed(user)` and (`created_by = user.id` or `user.isAdmin`).
  - `recordingItemDto(user: User, it: Item, r: Recording, canDelete: boolean): JfItem` → `itemDtos(user, [it])[0]` (stage 3: every item DTO goes through `itemDtos`) plus `{ ChannelId: toGuid('channel', r.channelId), ChannelName: r.channelName, StartDate: r.start, EndDate: r.end, TimerId: toGuid('timer', r.id), SeriesTimerId: r.ruleId ? toGuid('seriestimer', r.ruleId) : null, Status: 'Completed', CanDelete: canDelete, IsSeries: r.ruleId != null }`.
  - `jfRecordings(user: User, q: { channelId?: string; seriesTimerId?: string; inProgress?: boolean; flags: FlagFilter; startIndex: number; limit: number }): { items: JfItem[]; total: number }`. It returns an empty page unless `liveTvManagement(user)`.
    - **Completed recordings:** `listRecordings(user, 'completed')` with `itemId` set, then `itemsByIds(user, ids)`. Recordings whose item the user may not see are dropped; that applies library access, rating, tags and `kidsHideUnrated`.
    - **Filters:** `channelId` and `seriesTimerId`.
    - **Type flags:** `IsSeries` = `ruleId != null`. The other flags use `programFlags` of the recording's programme row when it still exists; a recording without one matches no flag asked `true`.
    - **In progress:** with `inProgress: true`, the list is instead `listRecordings(user, 'recording')` mapped to `programDto(program, channel, { timer })` plus `Status: 'InProgress'`, skipping recordings whose programme or channel is gone. They can't be played (a known limit).
    - **Order:** newest `end` first; then paged.
  - `recordingFolders(user: User): JfItem[]`:
    - one folder per rule in `listRules(user)` that has at least one completed recording visible through `jfRecordings`: `{ Id: toGuid('seriestimer', rule.id), ServerId, Name: rule.titleMatch, Type: 'Folder', CollectionType: 'tvshows', IsFolder: true, ChildCount: n, ImageTags: {}, BackdropImageTags: [] }`, ordered by name;
    - then `libraryDto` of every library with `dvr = 1` in `allowedLibraryIds(user)`, which holds every recording, one-off ones included;
    - `[]` unless `liveTvManagement`.
  - `deleteRecording(user: User, guid: string): void`. The GUID may be an `item` (a recording's `item_id`) or a `timer` GUID. Either goes to `cancelRecording(user, rec.id)`, which deletes the files and the row, and needs the owner or an admin (403 passes through). No such recording → `notFound()`.
- Produces (routes and changes):
  - `GET /LiveTv/Recordings` reads these names (`bodyQuery`): `channelId`, `seriesTimerId`, `isInProgress`, `isMovie`, `isSeries`, `isNews`, `isKids`, `isSports`, `startIndex`, `limit` (default 100, clamped 0–500; `startIndex` clamped ≥ 0). It answers `{ Items, TotalRecordCount, StartIndex }`.
  - `GET /LiveTv/Recordings/Folders` → `{ Items: recordingFolders(user), TotalRecordCount, StartIndex: 0 }`.
  - `GET /LiveTv/Recordings/{recordingId}`: an item or timer GUID of a completed recording the user can see → `recordingItemDto`, else 404.
  - `DELETE /LiveTv/Recordings/{recordingId}` → `deleteRecording`; 204. 403 unless `liveTvManagement`.
  - `DELETE /Items/{itemId}` (recon-gaps G4: the website and Android TV delete through it). Stage 3 registered this route once, in `routes/jellyfin/playlists.ts`; extend that handler and do not register a second route. It already starts with `const r = resolveItemGuid(u, c.params.itemId); if (!r) throw notFound(…)`, which covers an unknown item, an item the caller may not see (library access, rating, tags: `getItem` inside `resolveItemGuid`), a `timer` GUID (never resolved) and a `seriestimer` GUID without the rule or DVR (null), so a hidden recording is never revealed. Add, right after that line and ahead of the playlist case:
    1. `r.kind` `channel`, `program` or `recordingFolder` → 404 (these resolve after Tasks 3, 4 and 8, and the closing `throw manageInVibe('/')` must not catch them);
    2. `r.kind === 'item'` and `r.item.id` is a recording's `item_id` → `deleteRecording` → 204 (or `cancelRecording`'s 403 for someone else's);
    3. everything else goes on to stage 3's cases unchanged: the caller's own playlist is deleted; any other resolved GUID → `manageInVibe('/')` (403).
  - `resolveItemGuid` gains `{ kind: 'recordingFolder'; rule: RecordingRule }`. A `seriestimer` GUID resolves to it when `liveTvManagement(user)` and `listRules(user)` holds the rule. `single()` answers it with the folder DTO (a branch ahead of its closing `nameItemDto` line). `ancestors()` answers `[]` for it unchanged; `itemsQuery` answers it with the empty page (its `r?.kind !== 'item'` test), which `browse.ts items()` intercepts first (below).
  - `browse.ts items()` (`/Items` and `/Users/{userId}/Items`; today `const r = itemsQuery(user(c), c.q); return list(dtos(user(c), r.items), r.total, r.offset)`): before calling `itemsQuery`, a `ParentId` that resolves to a `recordingFolder` answers `list(...)` from `jfRecordings(user, { seriesTimerId: rule.id, flags: {}, startIndex, limit })` (`startIndex` and `limit` read and clamped as `itemsQuery` does: `toInt(q.int('limit'), 100, 1, 500)`, `toInt(q.int('startIndex'), 0, 0)`). `jfRecordings` already returns built DTOs (`recordingItemDto`), so they are not passed through `dtos` again. A `seriestimer` GUID that doesn't resolve (another person's rule, no DVR) reaches `itemsQuery`, which already answers the empty page for it.
  - `CanDelete` is `true` on item DTOs when the id is in `deletableRecordingItems(user, ids)`, else stays as `itemDto` set it (`false`, or stage 3's playlist rule). Set it in stage 3's `itemDtos` (one `deletableRecordingItems` call per page, next to its existing per-page `lyricsKnown` look-up), so `single()` (both paths), every `browse.ts` list, `playlists.ts`, `music.ts` and Ancestors get it. `dto/item.ts` importing `services/jellyfin/livetv.ts` makes an import cycle (that module imports `dto/livetv.ts`, which imports `dto/item.ts`); it is safe because neither side calls the other at module load, but if the typecheck or a test trips on it, put `deletableRecordingItems` in `dvr.ts` instead (it only reads `recordings`).

- [ ] **Step 1: Write the failing tests.**
  - The fixture is extended in the test file. Use ffmpeg to make `Detective - The Case.mp4` (2 s, as `jellyfin-progress.test.ts` does) in a temp folder, and add the library `jlr-rec` (`type 'videos'`, `dvr = 1`) with `scanLibrary`.
  - Insert completed recordings:
    - `rec1` (viewer, `rule_id` = a rule of viewer's titled `Detective`, `program_id` = `fx.prog.seriesLater`, `item_id` = the scanned item, `path` = the file);
    - `rec2` (viewer, one-off, an item `jlr-two` in the same library made the same way);
    - `rec3` (admin, an item `jlr-gore` in the same library made the same way, then tagged with `UPDATE items SET genres = '["gore"]' WHERE id = ?`: Vibe's blocked tags match genres, as `parental-controls.test.ts` sets them).
  - Then `UPDATE users SET blocked_tags = '["gore"]' WHERE id = ?` for viewer2 (the column `parental-controls.test.ts` sets through `blockedTags`).

```ts
test('completed recordings are library items with Live TV fields; CanDelete only for the owner', async () => {
  const r = (await fx.get('/LiveTv/Recordings?Fields=CanDelete,PrimaryImageAspectRatio')).json();
  const one = r.Items.find((i: any) => i.Id === toGuid('item', item1));
  for (const k of ['Id', 'Name', 'Type', 'ChannelId', 'StartDate', 'EndDate', 'TimerId', 'Status', 'CanDelete', 'UserData', 'MediaType']) assert.ok(k in one, k);
  assert.equal(one.Status, 'Completed');
  assert.equal(one.CanDelete, true);
  assert.equal(one.SeriesTimerId, toGuid('seriestimer', ruleId));
  const seen2 = (await fx.get('/LiveTv/Recordings', fx.tok.viewer2)).json().Items;
  assert.equal(seen2.find((i: any) => i.Id === toGuid('item', item1)).CanDelete, false);
  assert.ok(!seen2.some((i: any) => i.Id === toGuid('item', goreItem)), 'blocked tag hides it (Vibe’s parental rule)');
  assert.equal((await fx.get(`/Users/x/Items/${toGuid('item', item1)}`)).json().CanDelete, true);
  assert.equal((await fx.get(`/Users/x/Items/${toGuid('item', item1)}`, fx.tok.viewer2)).json().CanDelete, false);
});
test('without DVR, or as a Kids profile: nothing', async () => {
  assert.deepEqual((await fx.get('/LiveTv/Recordings', fx.tok.liveOnly)).json().Items, []);
  assert.deepEqual((await fx.get('/LiveTv/Recordings/Folders', fx.tok.liveOnly)).json().Items, []);
  assert.equal((await fx.get('/LiveTv/Recordings', fx.tok.kids)).statusCode, 403);
});
test('series folders group a rule’s recordings; the library folder holds them all', async () => {
  const f = (await fx.get('/LiveTv/Recordings/Folders')).json().Items;
  assert.deepEqual(f.map((x: any) => [x.Name, x.Type]), [['Detective', 'Folder'], [libName, 'CollectionFolder']]);
  assert.equal(f[0].ChildCount, 1);
  assert.deepEqual((await fx.get(`/Items?ParentId=${f[0].Id}`)).json().Items.map((i: any) => i.Id), [toGuid('item', item1)]);
  assert.equal((await fx.get(`/Items/${f[0].Id}`)).json().Type, 'Folder');
  assert.equal((await fx.get(`/Items?ParentId=${f[0].Id}`, fx.tok.viewer2)).json().TotalRecordCount, 0);
});
test('a recording plays like any item; transcode permission still applies', async () => {
  db.run('UPDATE users SET allow_transcode = 0 WHERE id = ?', fx.user.viewer.id);
  try {
    const ms = (await fx.post(`/Items/${toGuid('item', item1)}/PlaybackInfo`, { DeviceProfile: { DirectPlayProfiles: [{ Type: 'Video', Container: 'mkv', VideoCodec: 'hevc' }], TranscodingProfiles: [{ Type: 'Video', Container: 'ts', Protocol: 'hls', VideoCodec: 'h264', AudioCodec: 'aac' }] } })).json().MediaSources[0];
    assert.equal(ms.SupportsDirectPlay, true);
    assert.ok(!ms.TranscodingUrl);
  } finally { db.run('UPDATE users SET allow_transcode = 1 WHERE id = ?', fx.user.viewer.id); }
});
test('deleting: someone else is refused; the owner deletes through /Items and /LiveTv/Recordings (Review Focus 5)', async () => {
  assert.equal((await fx.del(`/Items/${toGuid('item', item1)}`, fx.tok.viewer2)).statusCode, 403);
  assert.equal((await fx.del(`/Items/${toGuid('item', goreItem)}`, fx.tok.viewer2)).statusCode, 404, 'a recording the caller can’t see is not revealed');
  assert.ok(fs.existsSync(file1));
  assert.equal((await fx.del(`/Items/${toGuid('item', item1)}`)).statusCode, 204);
  assert.ok(!fs.existsSync(file1));
  assert.equal(db.get('SELECT 1 FROM recordings WHERE id = ?', rec1), undefined);
  assert.equal((await fx.get(`/Items/${toGuid('item', item1)}`)).statusCode, 404);
  assert.equal((await fx.del(`/LiveTv/Recordings/${toGuid('timer', rec2)}`)).statusCode, 204);
  assert.equal(db.get('SELECT 1 FROM recordings WHERE id = ?', rec2), undefined);
});
test('DELETE /Items never deletes a library title', async () => {
  const r = await fx.del(`/Items/${toGuid('item', filmId)}`, fx.tok.admin);
  assert.equal(r.statusCode, 403);
  assert.match(r.json().Message, /^Manage this in Vibe/);
  assert.ok(db.get('SELECT 1 FROM items WHERE id = ?', filmId));
  assert.equal((await fx.del(`/Items/${toGuid('item', 'no-such')}`)).statusCode, 404);
});
test('in-progress recordings show as programmes with their status', async () => {
  // Inserted directly: scheduleRecording on an airing programme runs tick(), which would start a real recorder.
  const p = db.get<any>('SELECT * FROM programs WHERE id = ?', fx.prog.newsNow);
  const rec = { id: 'jlr-inprog' };
  db.insert('recordings', { id: rec.id, channel_id: fx.ch.one, channel_name: 'One', program_id: p.id, title: p.title, start: p.start, end: p.end, status: 'recording', created_by: fx.user.viewer.id, created_at: new Date().toISOString() });
  const r = (await fx.get('/LiveTv/Recordings?IsInProgress=true')).json().Items;
  assert.deepEqual(r.map((x: any) => [x.Id, x.Status, x.TimerId]), [[toGuid('program', fx.prog.newsNow), 'InProgress', toGuid('timer', rec.id)]]);
  db.run("UPDATE recordings SET status = 'cancelled' WHERE id = ?", rec.id);
});
test('malformed recordings input never gives a 500', async () => {
  assert.ok((await fx.get('/LiveTv/Recordings?StartIndex=-5&Limit=-1&channelId=x&seriesTimerId=y&IsInProgress=maybe')).statusCode < 500);
  assert.ok((await fx.del(`/LiveTv/Recordings/${'z'.repeat(32)}`)).statusCode < 500);
  assert.equal((await fx.del(`/Items/${toGuid('channel', fx.ch.one)}`)).statusCode, 404);
});
```

  `filmId` is an item in an ordinary movies library the admin can see.

- [ ] **Step 2: Run** `jellyfin-livetv-recordings.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run** every `jellyfin-*.test.ts` (including stage 3's `jellyfin-playlists.test.ts`, whose `DELETE /Items` tests must still pass), plus `dvr-*.test.ts`. Expected: PASS. Run the typecheck.
- [ ] **Step 5: Commit.** `git add server/src/services/jellyfin/livetv.ts server/src/routes/jellyfin/livetv.ts server/src/services/jellyfin/dto/item.ts server/src/routes/jellyfin/items.ts server/src/routes/jellyfin/playlists.ts server/src/routes/jellyfin/browse.ts server/test/jellyfin-livetv-recordings.test.ts && git commit -m "Jellyfin apps: recordings by series, played and deleted like library items"`

---

### Task 9: Docs, smoke steps and the device checklist

**Files:**
- Modify: `docs/decisions.md`, `CODEMAP.md`, `docs/ROADMAP.md`
- Modify: `docs/FEATURES.md`, only if it has a Jellyfin-apps row when this task starts (`grep -n -i "jellyfin apps" docs/FEATURES.md`). After stage 2 and stage 3 it has none (checked at `7e4fa277`; stage 5 owns that entry). If none exists, leave the file alone.
- Modify: `scripts/jellyfin-smoke.mjs`

**Interfaces:**
- Consumes: everything above, running on a dev server; the smoke script's `step` / `call` / `need` / `ok` helpers and its Android TV `profile` (read from `server/test/fixtures/jellyfin/androidtv-sdr-profile.json`), stage 2's steps `1a`–`6h` and stage 3's `7a`–`7h`; stage 2's headless check `scripts/jellyfin-web-check.cjs`.
- Produces: `node scripts/jellyfin-smoke.mjs <baseUrl> <user> <password>`, extended with the stage-4 steps `8a`–`8j`.

- [ ] **Step 1: Docs.**
  - **`docs/decisions.md`:** one dated line each (2026-12-21; "— Claude" unless noted):
    - Live TV is a `UserView` with the `view` GUID `livetv`.
    - `channel`, `program`, `timer` and `seriestimer` GUID kinds are pruned with their rows. A stale programme GUID answers 404.
    - Programme flags come from the first guide category (`FLAG_WORDS`): the true flags are OR-ed, and false means "not".
    - Radio channels are video-typed (recon-gaps G8).
    - Jellyfin apps never get a provider's own stream address: `restreamOnly`, always Vibe's HLS (recon-gaps owner decision 3, taken as Claude's call; the owner can change it).
    - `LiveStreamId = PlaySessionId =` Vibe session id, and every close path ends the session.
    - `AutoOpenLiveStream: false` starts no tuner.
    - Tuner errors map to `RateLimitExceeded` / `NoCompatibleStream`.
    - The `/LiveTv/*` reads answer 403 without Live TV, as Jellyfin does. The DVR lists are empty without DVR, and the writes answer 403.
    - Padding seconds round up to minutes. Editing a timer's padding uses the new `setRecordingPadding`; Vibe's own API is unchanged.
    - A series timer for any channel carries the empty GUID. `RecordAnyTime: true` ignores `Days`. `RecordAnyTime: false` becomes a ±30-minute window around the airing's start, set once: posting the series timer back never moves an existing window, and a body without `ChannelId` keeps the rule's channel. Series timers made from the defaults get Vibe's rule priority 50.
    - Live TV admin pages get read-only stand-ins; their writes answer "Manage this in Vibe".
    - A playback report for a channel never uses the device fallback beyond that channel's own session, so a late stop for the old channel after a flip doesn't stop the new one.
    - Recordings are grouped into one folder per recording rule, plus the Recordings library for everything (spec "with series grouping"; recon-gaps owner decision 5).
    - Recordings are deleted through `DELETE /Items/{id}` (recon-gaps G4), in the handler stage 3 added for playlists (stage 3's line "`DELETE /Items/{id}` deletes only the caller's own playlists (stage 4 adds recordings)" stays; this line follows it). Every other item, except the caller's own playlists, answers "Manage this in Vibe"; Live TV GUIDs answer 404.
    - A live `MediaSource` has no `MediaStreams`.
    - Recordings still in progress can't be played.
  - **`CODEMAP.md`, Jellyfin apps area** (`### Jellyfin apps (…)`):
    - "Does" (which since stage 3 reads "… browse movies, TV and music (albums, artists, songs, playlists, instant mix, lyrics, `/Audio/*`), play video …") gains "Live TV: channels, guide, watching, recordings and scheduling".
    - The key files go in a "Live TV (stage 4):" bullet placed after stage 3's "Music (stage 3):" bullet and written in its style: `routes/jellyfin/livetv.ts`, `routes/jellyfin/livetvPlayback.ts`, `services/jellyfin/livetv.ts`, `services/jellyfin/dto/livetv.ts` and `routes/jellyfin/params.ts`, ending "Live TV steps `8a`-`8j` are in `scripts/jellyfin-smoke.mjs`." as the music bullet ends with its steps.
    - "Owns data" is unchanged (no new table; the new GUID kinds live in `jellyfin_ids`).
    - "Watch out" gains these points:
      - every Live TV list goes through `channelWhere` / `listChannels` / `dvr.ts`;
      - programme GUIDs churn with guide refreshes;
      - `restreamOnly` must stay on for Jellyfin;
      - `playChannelOn` changes must keep case 1 skipped for it.
    - The Change → retest row for `server/src/routes/jellyfin/*`, `server/src/services/jellyfin/*`, `routes/jellyfinAdmin.ts` (whose list already carries stage 3's music test files) gains the `jellyfin-livetv-*.test.ts` files, and its manual column gains "a Live TV channel and a recording in Android TV and in the website". The `services/livetv/livetv.ts` and `services/dvr.ts` rows (`dvr.ts planRecordings` / `recomputeConflicts` …, `dvr.ts cancelRecording`), or the Other areas line, gain `jellyfin-livetv-watch.test.ts` and `jellyfin-livetv-timers.test.ts`.
  - **`docs/ROADMAP.md` item 11:** the line reads as stage 3 left it ("🧪 Jellyfin apps, stage 3 of 5 (Android TV, Swiftfin, the official Android and iPhone apps, Jellyfin's website, music). Stages 4–5: Live TV, polish (…)"; checked). Change it to "🧪 Jellyfin apps, stage 4 of 5 (Android TV, Swiftfin, the official Android and iPhone apps, Jellyfin's website, music, Live TV: channels, guide, watching, recordings and scheduling). Stage 5: polish (…)", keeping stage 5's list and the rest of the line as they are.
  - **`docs/FEATURES.md`:** see Files.
- [ ] **Step 2: Extend `scripts/jellyfin-smoke.mjs`** after stage 3's music block (the `if (!musicView) … else { 7a–7h }` block) and before the final `All steps PASSED` / `FAILED` line, with the same `step`/`call`/`need`/`ok` helpers. Stage 2's `3b` already fetched `/UserViews` into the top-level `views`; reuse it. Use stage 3's skip shape: `// ---- Stage 4: Live TV ----`, `const liveView = views.find((v) => v.CollectionType === 'livetv');`, then `if (!liveView) console.log('SKIP 8a-8j (Live TV not enabled for this user)'); else { … }`.
  - `8a` check the `livetv` view's shape (`Type === 'UserView'`, `Id` is 32 hex) — it is found before the steps, as `musicView` is.
  - `8b` `GET /LiveTv/Info` → `IsEnabled`.
  - `8c` `GET /LiveTv/Channels?addCurrentProgram=true` → at least one channel; remember the first.
  - `8d` `GET /LiveTv/GuideInfo` → `EndDate >= StartDate`.
  - `8e` `GET /LiveTv/Programs?channelIds=<first>&MinEndDate=<now>&MaxStartDate=<now+6h>&SortBy=StartDate` → 200; remember the first programme starting more than 10 minutes from now.
  - `8f` `POST /Items/<channel>/PlaybackInfo` with `AutoOpenLiveStream: false` → no `LiveStreamId`.
  - `8g` PlaybackInfo with `AutoOpenLiveStream: true` and the script's Android TV `profile` → `LiveStreamId === PlaySessionId`. Then `GET <TranscodingUrl>` (within 20 s, retrying while 503) → body starts `#EXTM3U`. Then `Sessions/Playing` and `Sessions/Playing/Stopped` with `PlaySessionId` and `LiveStreamId` → 204 each.
  - `8h` If `Policy.EnableLiveTvManagement` and a programme was remembered: `Timers/Defaults` → `POST /LiveTv/Timers` → it is in `GET /LiveTv/Timers` → `DELETE /LiveTv/Timers/{id}` → gone.
  - `8i` The same programme: `POST /LiveTv/SeriesTimers` from the defaults → in the list → `DELETE` → gone.
  - `8j` `GET /LiveTv/Recordings` and `/LiveTv/Recordings/Folders` → 200.
- [ ] **Step 3: Run it against a dev server.**
  - Start the server: `MEDIAMAX_DATA=$(mktemp -d) npm run dev -w server`.
  - Do the first-time setup and turn Jellyfin apps on.
  - Install Jellyfin's website, which stage 2's steps `6b`/`6c` need: let Admin → Jellyfin apps download it, or, with no internet, put `jellyfin_12.4.tar.gz` at `$MEDIAMAX_DATA/jellyfin_12.4.tar.gz` (the one place the offline copy is read from; there is no path to type) and press "Use this file" (or `POST /api/v1/admin/jellyfin/web/from-file` with the admin's token and no body). Never put the archive in the repository.
  - Add a Live TV source. Use an M3U file listing one channel whose URL is a local ffmpeg-made MPEG-TS served by `python3 -m http.server`, plus an XMLTV guide file with two programmes, one airing and one starting in 30 minutes. Do not use a real provider.
  - Run `node scripts/jellyfin-smoke.mjs http://127.0.0.1:8484 <admin> <password>`. Expected: every step PASS.
  - Run it again as a user without Live TV. Expected: `SKIP 8a-8j`, no FAIL.
  - Run stage 2's headless check, `NODE_PATH=$(npm root -g) node scripts/jellyfin-web-check.cjs http://127.0.0.1:8484 <admin> <password> --admin`, where Playwright is available. Expected: PASS (no CSP errors, no 500s). Note in the PR if it could not be run.
- [ ] **Step 4: Run the whole suite and the typecheck:** `npm run build -w shared && npx tsc --noEmit -p server && npm test`. Expected: PASS. Then `node scripts/sync-types.mjs && git status --porcelain`. Expected: no changes outside this task's files (nothing in `shared/` changed this stage).
- [ ] **Step 5: Commit and push.** `git add docs/decisions.md CODEMAP.md docs/ROADMAP.md scripts/jellyfin-smoke.mjs` (plus `docs/FEATURES.md` only if changed) `&& git commit -m "Jellyfin apps: stage 4 docs and Live TV smoke steps"`. Push the branch.

  The PR description lists what was checked where, and carries the owner's manual checklist:
  - **Jellyfin for Android TV:**
    - the Live TV row and section appear;
    - the guide shows numbers, logos and the current programme;
    - the channel order matches the Vibe app;
    - favouriting a channel in the guide shows in Vibe;
    - a channel plays;
    - flipping channels with up/down on a single-tuner source works without "all tuners in use";
    - a second TV asking for another channel on that source shows the busy message;
    - "Record" on a programme schedules it (Vibe's DVR page shows it); "Record series" makes a rule;
    - cancelling both works;
    - a completed recording plays, resumes and can be deleted from its details page;
    - the "Schedule" and "Series" rows list the timers.
  - **Swiftfin:**
    - Live TV channels and programme rows load (its programme queries send all five type flags);
    - a channel plays;
    - leaving the player frees the tuner within a few seconds (check Vibe's "Now playing").
  - **Jellyfin for Android and Jellyfin Mobile for iOS (the website):**
    - the Live TV tabs (Programs, Guide, Channels, Recordings, Schedule, Series) load;
    - a channel plays in the native player;
    - Record and Record series work;
    - the series editor's padding and "new episodes only" save;
    - the Recordings tab shows a folder per series;
    - deleting a recording works;
    - no CSP errors in the WebView console.
  - **A browser** at `/jellyfin/web/`: the same as the phone apps. As an admin, the Live TV admin pages open empty, and saving a tuner or guide provider says "Manage this in Vibe".
  - **Access:**
    - a user without Live TV sees no Live TV anywhere;
    - a user without DVR permission can watch but sees no Record buttons;
    - a Kids profile through Quick Connect sees no Live TV unless "Live TV for Kids profiles" is on;
    - outside viewing hours a channel won't start, and one already playing stops at the end of the window;
    - an IPTV channel never shows the provider's address in the app's playback info (Android TV: Playback info overlay; website: the console's PlaybackInfo response).

## Execution notes

- **Run the tasks in numeric order, one at a time.** These shared files mean no two tasks may run in parallel:
  - `server/src/services/jellyfin/livetv.ts`: Tasks 1, 3, 4, 6 and 8.
  - `server/src/routes/jellyfin/livetv.ts`: Tasks 3, 4, 6, 7 and 8.
  - `server/src/services/jellyfin/dto/livetv.ts`: Tasks 2, 6, 7 and 8.
  - `server/src/services/jellyfin/dto/item.ts` (`resolveItemGuid` and its result union): Tasks 1, 3, 4 and 8.
  - `server/src/routes/jellyfin/items.ts`: Tasks 1, 3, 4 and 8.
  - `server/src/routes/jellyfin/images.ts`: Tasks 3 and 4.
  - `server/src/routes/jellyfin/dashboard.ts` (stage 2's): Task 3 only.
  - `server/src/routes/jellyfin/userData.ts`: Tasks 3 and 5.
  - `server/src/services/jellyfin/query.ts`: Task 1 only.
  - `server/src/routes/jellyfin/browse.ts`: Task 8 only.
  - `server/src/routes/jellyfin/playlists.ts` (stage 3's): Task 8 only.
  - `server/src/services/dvr.ts`: Tasks 1, 4 and 6.
  - `server/src/services/livetv/livetv.ts`: Tasks 4 and 5.
  - `server/src/routes/jellyfin/index.ts`: Tasks 3 and 5.
  - `server/test/fixtures/jellyfin/live.ts`: created in Task 1 (with `at` and the `separate` option); Task 5 (`streamServer`) extends it.
- Real dependencies, beyond file order:
  - Task 2 needs Task 1 (GUID kinds).
  - Task 3 needs Tasks 1 and 2.
  - Task 4 needs Task 3 (`liveUser`, the `resolveItemGuid` channel kind).
  - Task 5 needs Tasks 2 and 4 (`bodyQuery`).
  - Task 6 needs Task 4 (`programById`, `channelsByIds`, `activeTimersForPrograms`).
  - Task 7 needs Task 6 (`timerDefaultsDto`).
  - Task 8 needs Tasks 6 and 7.
  - Task 9 comes last.
- Stage-2 names in this plan were checked against the merged code (commit `585f2de`), and stage-3 names against merged stage 3 (commit `7e4fa277`). If `main` has moved again when a task starts, re-check the names that task's Consumes lines list, keep the behaviour described here, and note any difference in the task's commit message.

## Refresh notes (stage 3 reconciliation)

Checked against merged stage 3 (`585f2de..7e4fa277`). Decisions and scope are unchanged; only names, anchors and reuse were corrected.

- Header and Global Constraints: stage 3 is described "as merged" instead of "as planned", with the real shapes: `itemDtos(user, items, { full? })` and who calls it; `viewDto('collections' | 'playlists')` (both `CollectionFolder`); the `resolveItemGuid` view test; `itemsQuery`'s merged view branch (`playlists` → `playlistsView`, any other view → Collections); `views()` adding Playlists via `hasVisiblePlaylist`; `bodyField` imported into `userData.ts` as `field`; the single `DELETE /Items/{itemId}` route at the end of `playlists.ts` and its `resolveItemGuid`-first logic.
- Added stage-3 facts that affect this plan: `route()`'s new `head` option (PlaybackInfo has none, so the channel HEAD guard is unchanged); `/Audio/{id}/universal` and `/Audio/{id}/stream` take item GUIDs only (channels 404, matching "no audio-only universal"); universal's 302 goes through the same `hls()` Task 5 kind-checks; `GET /Items/{id}/Ancestors` answers `[]` for every Live TV kind with no change; `images.ts` `image` is now the exported `serveItemImage`, shared with artist images; fixtures live in `server/test/fixtures/jellyfin/` and use `config.ffmpeg`; `toInt` is the clamp helper.
- `single()` ends with `nameItemDto(r.kind, r.name)`: Tasks 3, 4 and 8 now say each new kind needs its branch ahead of that line (typecheck).
- Task 1: the `itemsQuery` narrowing is rewritten against the merged code (`else if (r.view === 'collections') … else return empty`); `Resolved`'s view member gains `livetv`; `jellyfin-items.test.ts` added to the run list; noted that smoke step `4c` now includes the Live TV view and still passes.
- Task 3: `tagFor` note (it is behind `serveItemImage`; add the channel case before the `kind !== 'item'` return); `jellyfin-artists.test.ts`, `jellyfin-items.test.ts` and `jellyfin-router.test.ts` (401 sweep over every new route) added to the run list.
- Task 4: `bodyQuery` explicitly does not reuse `playlists.ts`'s local `ids()` (it 400s on mixed arrays; this plan skips non-strings); `genreIds` use `vibeIdOf(g, 'genre')`; `Programs/Recommended` vs `{programId}` precedence confirmed from the router's ranking; images/artists tests added to the run list.
- Task 5: Consumes rewritten for merged stage 3 (`field` alias; `hls()` shared with universal, item branch must not change); `streamServer` uses `config.ffmpeg` like `musicFiles.ts`; run list names `jellyfin-universal.test.ts` / `jellyfin-audio.test.ts`.
- Task 8: the `DELETE /Items` branches now reuse the handler's existing `resolveItemGuid` result (which already 404s unknown/hidden items, `timer` GUIDs and unresolvable `seriestimer` GUIDs) instead of a second `getItem` call; Live TV kinds 404 by `r.kind`. `browse.ts items()` is described against its merged body (`list(dtos(user, …))`) and does not re-wrap `jfRecordings`' DTOs; `CanDelete` goes into `itemDtos` beside its per-page `lyricsKnown` look-up.
- Task 9: CODEMAP's Live TV bullet goes after the existing "Music (stage 3):" bullet in its style; the retest row already lists stage 3's files; ROADMAP's current text confirmed; `docs/FEATURES.md` still has no Jellyfin-apps row; decisions.md keeps stage 3's `DELETE /Items` line. Smoke steps follow stage 3's `musicView` / `SKIP 7a-7h` shape (`liveView`, `SKIP 8a-8j`), placed before the final PASSED/FAILED line.
- Execution notes: the "stage-3 names are taken from its plan" caveat is replaced by "checked at `7e4fa277`".
- No conflicts found: no `/LiveTv/*` or `/LiveStreams/*` route, `livetv`/`params` module or `jellyfin-livetv-*` test exists yet; `dto/user.ts`, `ids.ts`, `dashboard.ts`, `dto/media.ts`, `services/playback.ts`, `services/livetv/*` and `services/dvr.ts` were not touched by stage 3.

- Verifier pass: `timerDefaultsDto` takes `ServerSettings['dvr']` padding field names; `liveCapabilitiesOf` reuses `list`/`codecName`; `LiveFx` lists `src`.
