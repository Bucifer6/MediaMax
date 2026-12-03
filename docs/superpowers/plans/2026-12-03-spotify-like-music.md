# Spotify-like music Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Whole-library radio, a heart on every song with an automatic Liked Songs playlist, opt-in playlist sharing,
and per-person Made-for-you playlists (Daily Mix 1–4, Discover Weekly, On Repeat, New on <server>) plus a weekly
New releases list with Request buttons — on web, TV mode and the phone/TV app.

**Architecture:** An in-memory feature map of every track (server/src/services/music/featureMap.ts) replaces the
capped candidate query in the DJ/radio code and powers the recommenders. Likes stay `user_data.favorite` and also
maintain a stored, read-only `generated='liked'` playlist. Playlists gain `shared` and `generated` columns; a
scheduled task builds each person's generated playlists in place. New releases come from MusicBrainz through the
existing client and go to Lidarr through the existing Requests flow.

**Tech Stack:** Node 22 + TypeScript + SQLite (server, `node:test` + tsx), React (web, `node:test`), React Native/Expo
(phone/TV app, `npm test` in apps/mobile).

**Spec:** docs/superpowers/specs/2026-12-03-spotify-like-music-design.md (read it first; this plan follows it).

## Global Constraints

- Every user-facing string goes into all five catalogues `shared/src/locales/{en,ro,es,fr,it}.ts` (same placeholders;
  ro uses ș ț, never ş ţ; es "tú", fr "vous", it "tu"), then run `node scripts/sync-types.mjs` and commit the copies.
- Private playlists and Liked Songs are visible to their owner only — no admin exception.
- Admin-enforced DJ restrictions (`getEnforced(userId)` in server/src/services/dj/rules.ts) apply to every song picked
  or listed for a person: radio, mixes, Made for you, shared playlists. The listener's own play-rules preset applies
  only where it does today (radio, Your DJ, mixes they start), never to Made-for-you playlists.
- Only plain playlists can be shared; smart and generated playlists cannot.
- Generated playlists (including Liked Songs) are read-only, always private, replaced in place (same item id).
- Background work yields between users/steps and reports progress through the task's `progress(p)`.
- Feature map budget: full build of 200k tracks < 5 s and < 150 MB on a dev machine; record the measured numbers in
  the commit message of Task 1.
- Release-note lines go into `server/help/whats-new.md` and its four translations (the help test compares bullets).
- Commits end with the session's Co-Authored-By / Claude-Session lines.

## Review Focus

1. **A person with little or no listening** opens Made for you: they get Liked Songs (if any likes) and New on
   <server>, no empty or one-song mixes, and an explainer instead of errors → test in Task 11.
2. **A song deleted from the library** while it sits in Liked Songs, a shared or a generated playlist, or the feature
   map: it disappears everywhere without errors, and radio never picks it → tests in Tasks 1 and 4.
3. **A person loses access to a library** (admin edits their libraries or a kids' rating cap): shared playlists,
   Liked Songs and Made for you hide those songs at once (read-time filter; allowed-set cache invalidated) → tests in
   Tasks 2 and 7.
4. **Regeneration while someone is playing or has downloaded a generated playlist**: the item id stays the same, the
   new contents replace the old in one transaction, and smart-download rules keep pointing at it → test in Task 12.
5. **MusicBrainz is unreachable or slow** on Friday: New releases keeps last week's list, the other generators still
   run, the task does not fail → test in Task 14.

---

## Part A — Whole-library radio

### Task 1: Feature map

**Files:**
- Create: `server/src/services/music/featureMap.ts`
- Modify: `server/src/services/scanner.ts` (call `featureMap.invalidate(ids)` where tracks are inserted/updated/removed),
  `server/src/services/dj/analysis.ts` (call `featureMap.invalidate([itemId])` after a `track_analysis` write)
- Test: `server/test/feature-map.test.ts`

**Interfaces:**
- Produces:
  - `interface TrackFeatures { idx: number; id: string; artistId: string | null; albumId: string | null; libraryId: string; durationMs: number; year: number | null; genres: number[]; bpm: number | null; camelot: string | null; energy: number | null; hasTimbre: boolean }`
  - `getFeatureMap(): FeatureMap` (lazy build), with
    `size: number`, `byId(id: string): TrackFeatures | undefined`, `at(idx: number): TrackFeatures`,
    `timbre(idx: number): Float32Array | null` (L2-normalised view into one packed buffer),
    `genreId(name: string): number | undefined`, `genreName(id: number): string`, `version: number` (bumps on change)
  - `invalidate(itemIds: string[]): void` (marks dirty; next `getFeatureMap()` applies a partial reload of those ids,
    or a full rebuild if > 5 % of the map changed)
  - `warmFeatureMap(): Promise<void>` (called once at startup after the DB is ready, in the background)

- [ ] **Step 1: Write the failing tests** in `server/test/feature-map.test.ts` (insert items/media/track_analysis rows
  like `server/test/radio-seed.test.ts` does):
  - `builds every track with a media file` → `size` equals the number of tracks with media; a track without media is absent.
  - `timbre vectors are normalised` → for an analysed track, `Math.hypot(...timbre(idx))` ≈ 1 (±1e-5); unanalysed → `null`.
  - `album genres fill in for untagged tracks` → track with `genres '[]'` on an album tagged `["Jazz"]` has genre `Jazz`.
  - `invalidate picks up a new, a changed and a deleted track` → after inserting/updating/deleting rows and
    `invalidate([...])`, `byId` reflects all three and `version` increased.
  - `scale: 60k tracks build in under 5 s` (insert 60,000 rows in one transaction, then time `getFeatureMap()`).
- [ ] **Step 2: Run** `cd server && node --disable-warning=ExperimentalWarning --import tsx --import ./test/setup.ts --test test/feature-map.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement featureMap.ts.** One query joining `items` (type 'track', EXISTS media), album row (genre
  fallback, year fallback) and `track_analysis` (error IS NULL), streamed with `db.iterate` if available else paged by
  rowid in chunks of 20k. Timbre: parse JSON once into a single `Float32Array(size * dim)`; `dim` from the first vector
  (tracks with a different length count as unanalysed). Genres interned lower-case.
- [ ] **Step 4: Wire invalidation** in scanner (track upsert/delete) and analysis (after storing a result), and call
  `warmFeatureMap()` from the server start sequence after migrations.
- [ ] **Step 5: Run the tests** → PASS. Note build time and heap delta for 60k in the commit message.
- [ ] **Step 6: Commit** `feat(music): in-memory feature map of every track`.

### Task 2: Per-person allowed set and mixes over the whole library

**Files:**
- Create: `server/src/services/music/allowed.ts`
- Modify: `server/src/services/dj/mix.ts` (`loadCandidates`, `selectCandidates` callers, `orderTracks`, `buildMix`;
  remove the `LIMIT 50000` path), `server/src/services/dj/session.ts` only if it calls `selectCandidates`
- Test: `server/test/music-allowed.test.ts`, extend `server/test/radio-seed.test.ts`

**Interfaces:**
- Consumes: `getFeatureMap()`, `TrackFeatures` (Task 1); `accessClause`, `getEnforced`, `ruleSetWhere` (existing).
- Produces:
  - `allowedTracks(user: User, opts?: { rules?: DjRules[] }): Uint8Array` — 1 per map index the person may hear:
    library access + content-rating limit + `getEnforced(user.id)` + any extra rule sets. Computed with one SQL over
    `items` returning ids (no LIMIT), mapped to indexes; cached per `(user.id, map.version, rulesKey)` for 10 minutes;
    `invalidateAllowed(userId?: string)` called on user/library/restriction changes.
  - `candidatesFor(user: User, req: DjMixRequest, rules: EffectiveRules): Cand[]` in mix.ts, built from the map +
    allowed set + request filters (genres/years/BPM/duration) with `favorite`/`rating` from `user_data` for the
    allowed ids. `Cand` keeps its current shape (`f` built from the map).

- [ ] **Step 1: Failing tests:**
  - `music-allowed: library access, rating cap and enforced restrictions each remove tracks` (three users).
  - `music-allowed: losing a library hides its tracks after invalidateAllowed` (Review Focus 3).
  - `radio-seed: a radio from a song in a 60k library can reach a track inserted last` → seed = last-inserted
    album's track; `buildMix(...count: 25)` returns tracks and at least one from the seed's album; completes < 1.5 s.
  - `radio-seed: a deleted track never appears` (delete a track, invalidate, 20 mixes never contain it) (Review Focus 2).
- [ ] **Step 2: Run** → the 60k reach test FAILS (cap) or the module is missing.
- [ ] **Step 3: Implement** `allowed.ts`; replace `loadCandidates` internals with `candidatesFor`; keep scoring
  (`scoreCand`, `candPool`, `pickNext`) unchanged; `getMixFeatures` stays for other callers.
- [ ] **Step 4: Run** the new tests plus `test/dj*.test.ts`, `test/your-dj.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat(radio): mixes and radio draw from the whole library`.

## Part B — Likes and Liked Songs

### Task 3: Schema for this project (one migration)

**Files:** Modify `server/src/db.ts` (append one migration), `shared/src/types.ts` (+ sync), Test: `server/test/music-schema.test.ts`

**Interfaces:**
- Produces columns: `items.shared INTEGER NOT NULL DEFAULT 0`, `items.generated TEXT`, `items.generated_at TEXT`,
  index `items_owner_generated(owner_id, generated)`; `user_data.favorited_at TEXT` backfilled
  `= COALESCE(last_played_at, <migration time>) WHERE favorite = 1`; table
  `music_new_releases (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, data TEXT NOT NULL, updated_at TEXT NOT NULL)`;
  index `play_history_user_item(user_id, item_id)`.
- Types: `Item.shared?: boolean`, `Item.generated?: GeneratedKind | null`, `Item.ownerName?: string | null`;
  `type GeneratedKind = 'liked' | 'daily-mix-1' | 'daily-mix-2' | 'daily-mix-3' | 'daily-mix-4' | 'discover-weekly' | 'on-repeat' | 'new-on-server'`.
  `selectItems` maps the new columns (owner display name joined for playlists).

- [ ] Step 1: test `backfill dates existing likes by last play, else migration time`; `new columns default`.
- [ ] Step 2: run → FAIL. Step 3: add the migration and type fields; run `node scripts/sync-types.mjs`.
- [ ] Step 4: run → PASS. Step 5: commit `feat(music): schema for sharing, generated playlists and like dates`.

### Task 4: Liked Songs (server)

**Files:** Create `server/src/services/music/liked.ts`; Modify `server/src/services/items.ts` (`setFavorite`),
`server/src/routes/library.ts` (read-only guard on playlist mutations); Test `server/test/liked-songs.test.ts`

**Interfaces:**
- Produces: `likedPlaylistId(userId: string): string | null`, `syncLiked(userId: string, trackId: string, liked: boolean): void`
  (creates the playlist on the first like; title is the key `music.liked.title` stored in `items.title` as the
  literal string `Liked Songs`, rendered via `titleKey`), `rebuildLiked(userId: string): void`.
  `assertWritablePlaylist(row: Row, user: User)` in items.ts: throws `forbidden('This playlist is made for you and can’t be changed')`
  for `generated` rows and for non-owners (used by add/remove/rename/reorder/delete/share routes).
- Order: Liked Songs members sorted by `favorited_at DESC` (store `sort` = negative epoch ms so `ORDER BY ci.sort` works).

- [ ] Step 1: tests — `liking a track adds it to Liked Songs, newest first`; `unliking removes it`;
  `liking an album or movie does not touch Liked Songs`; `Liked Songs is private and read-only for its owner too`
  (add/remove/rename/delete → 403); `a deleted track leaves Liked Songs` (Review Focus 2); `favorited_at is set on like`.
- [ ] Steps 2–4: run → FAIL; implement (`setFavorite` sets `favorited_at` and calls `syncLiked` for tracks); run → PASS.
- [ ] Step 5: commit `feat(music): Liked Songs follows your likes`.

### Task 5: Hearts and Liked Songs on web and TV mode

**Files:** Create `web/src/components/LikeButton.tsx`; Modify `web/src/pages/ItemDetail.tsx` (`TrackList`, line ~373:
heart per row), `web/src/player/MiniPlayer.tsx`, `web/src/player/NowPlayingScreen.tsx`, the queue panel in
MiniPlayer, `web/src/pages/Containers.tsx` (Liked Songs first); catalogues. Test: `web/test/like-button.test.ts`.

**Interfaces:**
- Consumes: `api.items.favorite/unfavorite` (existing endpoints `POST/DELETE /items/:id/favorite`), `userdata.updated`
  server event (keeps every heart in sync).
- Produces: `<LikeButton item={Item} size?: 'sm' | 'md' />` (aria-pressed, label `music.like` / `music.unlike`,
  optimistic toggle with rollback + toast on error).

- [ ] Step 1: test `LikeButton toggles optimistically and rolls back on error` (render with a stub api).
- [ ] Steps 2–4: implement, place hearts, run web tests + `npx tsc --noEmit -p web` → PASS.
- [ ] Step 5: browser check (Chromium, like /tmp scripts used in 0.9.7 QA): play an album, heart a song in the row,
  the mini player and Now Playing show it hearted, Playlists shows Liked Songs first with that song; unheart removes it.
- [ ] Step 6: commit `feat(web): like songs everywhere; Liked Songs in Playlists`.

### Task 6: Hearts and Liked Songs in the phone/TV app

**Files:** Modify `apps/mobile/src/screens/detail/MusicDetail.tsx` (`TrackRow`, line ~69), `apps/mobile/app/music.tsx`
(Now Playing), `apps/mobile/src/components/MiniPlayer.tsx`, `apps/mobile/app/(tabs)/libraries.tsx` (Liked Songs first),
`apps/mobile/src/car/tree.ts` (a Liked Songs node under the music root); Create `apps/mobile/src/components/LikeButton.tsx`.
Test: `apps/mobile/tests/like.test.ts` (logic only: optimistic state reducer).

- [ ] Steps: failing reducer test → implement → `cd apps/mobile && npx tsc --noEmit && npm test` → PASS → commit
  `feat(app): like songs; Liked Songs in the app and the car`.

## Part C — Sharing

### Task 7: Visibility, sharing and owner edits (server)

**Files:** Modify `server/src/services/items.ts` (`accessClause` line 38, `getContainer` line 759, `listContainers`
line 766, `getChildren` line ~479), `server/src/routes/library.ts` (playlist routes ~268), `server/src/routes/subsonic.ts`
(lines 375–381), `web/src/api/endpoints.ts` + `apps/mobile/src/api/client.ts` (new calls). Test `server/test/playlist-sharing.test.ts`.

**Interfaces:**
- Visibility: `(type='playlist' AND (owner_id = ? OR (shared = 1 AND generated IS NULL)))` in `accessClause`.
  `getContainer(id, 'playlist', user)` for reads allows shared; writes go through `assertWritablePlaylist`.
- `getChildren` for a playlist the viewer doesn't own additionally filters members by `getEnforced(viewer.id)`
  (via `ruleSetWhere`) — owners see their own list unfiltered except by access.
- Routes: `PATCH /playlists/:id { title?: string; shared?: boolean; overview?: string }` (owner, plain playlists only —
  `shared` on smart/generated → 400 `Only your own playlists can be shared`);
  `PUT /playlists/:id/order { itemIds: string[] }` (owner; full new order);
  `POST /playlists/:id/copy { title?: string }` → new private playlist of the members the viewer may see.
  `GET /playlists?scope=mine|shared|made` (default `mine` = owned, non-generated, plus Liked Songs first).
- Subsonic: `public: !!p.shared`, `owner: <owner username>`; `getPlaylists` lists own + shared.

- [ ] Step 1: tests — visibility matrix: owner/other/admin × private/shared/generated/smart (admin can't see private);
  `a kids profile sees only allowed members of a shared playlist` (rating cap + enforced `cleanOnly`);
  `others can play and copy but not edit`; `rename/reorder/share by owner`; `sharing a smart playlist → 400`;
  `losing library access hides members of shared playlists` (Review Focus 3); Subsonic `public` flag.
- [ ] Steps 2–4: FAIL → implement → PASS (`npm test` server, full).
- [ ] Step 5: commit `feat(playlists): share with everyone, rename, reorder, save a copy`.

### Task 8: Sharing UI on web and TV mode

**Files:** Modify `web/src/pages/Containers.tsx` (sections *Your playlists* / *Made for you* / *Shared by others* with
owner name + avatar), playlist detail in `web/src/pages/ItemDetail.tsx` (⋯ menu: Share with everyone (switch), Rename,
Save a copy; reorder: drag handles on desktop, Move up/down in the row menu on TV/touch; owner-only), `web/src/api/endpoints.ts`; catalogues.

- [ ] Steps: implement → web tests + tsc → browser check with two users (A shares, B sees it under Shared by others,
  plays it, can't edit, saves a copy; A unshares, it disappears for B) → commit `feat(web): share, rename, reorder and copy playlists`.

### Task 9: Sharing UI in the phone/TV app

**Files:** `apps/mobile/app/(tabs)/libraries.tsx` (sections), `apps/mobile/src/screens/detail/MusicDetail.tsx`
(playlist actions sheet: share switch, rename, save a copy; reorder via Move up/down).

- [ ] Steps: implement → `npx tsc --noEmit && npm test` → commit `feat(app): share, rename, reorder and copy playlists`.

## Part D — Made for you

### Task 10: Listening profile

**Files:** Create `server/src/services/music/profile.ts`; Test `server/test/music-profile.test.ts`

**Interfaces:**
- Produces `listeningProfile(userId: string, now?: number): ListeningProfile` with
  `{ plays: Map<trackId, { count: number; weight: number; last: number }>; artists: Map<artistId, number>;
  genres: Map<genreId, number>; centroid: Float32Array | null; liked: Set<trackId>; skipped: Map<trackId, number>; totalPlays: number }`.
  Rules (spec §4): window 90 days, weight = 0.5^(ageDays/30); Your DJ plays (`play_history.source = 'yourdj'`) count
  half; plays with `duration_ms` known and < 30 000 are ignored; likes add weight 3 to the artist and 2 to genres;
  skips from `dj_feedback` (60 days) recorded. Centroid = weighted mean of played tracks' timbre, normalised.

- [ ] Steps: tests (`decay halves at 30 days`, `short plays ignored`, `Your DJ counts half`, `likes boost artists`,
  `empty history → zeros and null centroid`) → FAIL → implement → PASS → commit `feat(music): listening profile`.

### Task 11: Generators

**Files:** Create `server/src/services/music/madeForYou.ts`; Test `server/test/made-for-you.test.ts`

**Interfaces:**
- Consumes: `ListeningProfile` (Task 10), `getFeatureMap()`/`allowedTracks()` (Tasks 1–2; Made for you uses enforced
  rules only, never the personal preset), `orderTracks` from dj/mix.ts for flow.
- Produces pure functions returning ordered track id lists (empty = don't publish):
  `onRepeat(p, ctx): string[]` (≥ 10 qualifying plays in 30 days → top 30 by 30-day count, ties by recency);
  `dailyMixes(p, ctx): { trackIds: string[]; artistIds: string[] }[]` (≥ 3 artists with ≥ 3 plays; up to 4 groups
  from the top 40 artists, grouped by genre overlap + centroid distance, deterministic per day (seed = user id + date);
  ~50 songs: 60 % known from the group's artists, 40 % unplayed from similar artists; max 3 per artist in a row);
  `discoverWeekly(p, ctx, lastWeek: string[]): string[]` (≥ 20 plays in 90 days; 30 never-played, not liked, not added
  in the last 7 days; ≤ 2 per artist, ≤ 1 per album; ≤ 30 % overlap with last week);
  `newOnServer(p, ctx): string[]` (added in 7 days, widened to 14 then 30 until ≥ 20 songs; exclude played/liked;
  order: artist weight, genre weight, newest).
  `ctx = { user: User; allowed: Uint8Array; map: FeatureMap; now: number }`.

- [ ] Step 1: tests per generator with fixture libraries (thresholds, exclusions, caps, ordering, determinism within a
  day, variety across days); `a new user gets only New on <server>` (Review Focus 1).
- [ ] Steps 2–4: FAIL → implement → PASS. Step 5: commit `feat(music): Daily Mix, Discover Weekly, On Repeat, New on server`.

### Task 12: The Made-for-you task and storage

**Files:** Modify `server/src/services/tasks.ts` (new TaskDef `made-for-you`, hourly), create
`server/src/services/music/publish.ts`; Test `server/test/made-for-you-task.test.ts`

**Interfaces:**
- Produces `publishGenerated(userId: string, kind: GeneratedKind, trackIds: string[], meta: { artistIds?: string[] }): string`
  — finds `(owner_id = userId, generated = kind)` or creates it; in one transaction replaces `collection_items`,
  sets `generated_at`, poster (2×2 of artist art for Daily Mix via the existing image helpers, else first track art),
  overview = translated artist names line; removes the playlist when `trackIds` is empty.
  Title keys: `music.made.dailyMix` ({n}), `music.made.discoverWeekly`, `music.made.onRepeat`, `music.made.newOnServer` ({server}).
- Schedule (server local time): first run after 04:00 → Daily Mix + On Repeat daily; Discover Weekly Mondays;
  New on <server> + New releases (Task 14) Fridays; Liked Songs `rebuildLiked` daily. Active users = a music play in 60 days.
  Store last-run dates per user/kind in `settings` kv (`mfy:<userId>:<kind>`).

- [ ] Step 1: tests — `regenerating keeps the playlist id and swaps members atomically` (Review Focus 4: a reader in
  the middle sees old or new, never empty); `due rules by weekday`; `inactive users skipped`; `empty result removes the
  playlist`; `generated playlists are read-only and private`.
- [ ] Steps 2–4: FAIL → implement → PASS. Step 5: commit `feat(music): Made for you, refreshed on schedule`.

### Task 13: Made for you in the apps

**Files:** Server: `shared/src/types.ts` (`HomeRowType` + `'madeforyou'`), `server/src/services/branding.ts`
(`DEFAULT_HOME_ROWS`: add `{ id: 'madeforyou', type: 'madeforyou', enabled: true, title: '', limit: 20 }` after
`continue`), `server/src/services/items.ts` (home row case: Liked Songs + this user's generated playlists in the spec
order, plus a `newReleases` card flag), `shared/src/i18n.ts` (`BUILTIN_ROW_TITLE_KEYS`) + catalogues;
`GET /music/made-for-you` → `{ playlists: Item[]; newReleases: NewReleaseSummary | null; locked: ('dailyMix'|'discoverWeekly'|'onRepeat')[] }`.
Web: `web/src/pages/Home.tsx` (row renders playlist cards + New releases card + explainer for `locked`),
`web/src/pages/Library.tsx` (music library page section), `web/src/pages/Containers.tsx` (Made for you section).
App: Home and Music tab equivalents.

- [ ] Steps: server test for the row and endpoint (`locked` lists what needs more listening) → implement → web/app
  tests + tsc → browser check (a user with seeded history sees Daily Mix/Discover/On Repeat; a new user sees the
  explainer) → commit `feat(music): Made for you on Home, Music and Playlists`.

## Part E — New releases

### Task 14: New releases (server)

**Files:** Create `server/src/services/music/newReleases.ts`; Modify `server/src/services/music/musicbrainz.ts`
(add `recentReleaseGroups(artistMbid: string, sinceIso: string): Promise<ReleaseGroup[]>` with its own cache, max age
24 h, through the existing rate-limited client); `server/src/routes/music.ts` (`GET /music/new-releases`).
Test `server/test/new-releases.test.ts` (mock `globalThis.fetch` like `server/test/dj-lite.test.ts`).

**Interfaces:**
- Produces `refreshNewReleases(userIds: string[], progress): Promise<void>` (called by the Friday step of Task 12):
  artists = ≥ 3 plays or a like in 180 days, top 50 per person by profile weight, needing a MusicBrainz artist id
  (`external_ids.musicbrainzArtist`); each artist fetched once per run; keep release groups dated within 28 days whose
  MBID isn't in the library (`external_ids.musicbrainzReleaseGroup`); store per user in `music_new_releases` as
  `NewRelease[] = { mbid, title, artist, artistId, type: 'album'|'single'|'ep', date, coverUrl }` newest first.
- `GET /music/new-releases` → `{ releases: (NewRelease & { request: { status: RequestStatus } | null })[]; canRequest: boolean; updatedAt }`
  (`canRequest` from the existing request permissions for `album`).
- Failure: any MusicBrainz error keeps the previous stored list and logs once; never throws out of the task (Review Focus 5).

- [ ] Steps: tests (`filters to 28 days and not owned`, `artist fetched once for two users`, `MusicBrainz down keeps last
  week's list`, `request status attached`) → FAIL → implement → PASS → commit `feat(music): weekly new releases`.

### Task 15: New releases in the apps

**Files:** Web: `web/src/components/NewReleases.tsx` (card list with cover, title, artist, date, Request / Requested /
Available button using the existing request API for `album` by MBID), opened from the Made-for-you card; App:
`apps/mobile/app/new-releases.tsx`.

- [ ] Steps: implement → tests + tsc → browser check with a mocked list → commit `feat(music): New releases with Request`.

### Task 16: Release notes, docs and final QA

- [ ] Add release-note bullets (Made for you, Liked Songs, sharing, whole-library radio, New releases) to
  `server/help/whats-new.md` and the four translations; a Help Centre article `watching/made-for-you.md` + four
  translations (anchors per `docs/HELP.md`); bump version per the release pattern (package.json ×4, lockfile,
  server/src/config.ts) when releasing.
- [ ] Full verification: `npm run build`; `npx tsc --noEmit -p server`; `cd web && npm test`; `cd apps/mobile && npx tsc --noEmit && npm test`;
  `npm test` (server); `node scripts/sync-types.mjs` leaves no drift; `node scripts/e2e-smoke.cjs`; the five-language
  browser pass; browser checks of Tasks 5, 8, 13, 15.
- [ ] Commit `docs(music): release notes and help for Made for you`.
