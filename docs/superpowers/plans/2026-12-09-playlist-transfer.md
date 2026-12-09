# Playlist Transfer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each user imports their own playlists from Spotify, Tidal, YouTube / YouTube Music, Deezer, Plex or an export
file into MediaMax; songs are matched to the library, missing ones are skipped and reported.

**Architecture:** A `server/src/services/playlistImport/` module: connectors (one per source) and file parsers all yield
the same `SourcePlaylistData`; one matcher indexes the user's visible tracks once per job; a per-user background job
creates or tops up a normal playlist (`createContainer` / `addToContainer`) and records what it added. Web: an
"Import playlists" page under Playlists and an admin settings tab.

**Tech Stack:** TypeScript, Node, Fastify, SQLite (`db.ts` append-only `MIGRATIONS`), React web app, shared types and
locales in `shared/src` (copied by `npm run sync-types`).

**Spec:** `docs/superpowers/specs/2026-12-09-playlist-transfer-design.md` (read it; it is the authority).

## Global Constraints

- Sign-in tokens (Spotify, Tidal, Google, Plex) are **never stored**: in memory for the transfer only, dropped after
  the job or **30 minutes**, whichever is first. Nothing about the user is sent to a service beyond what reading
  their playlists needs.
- Admin settings `playlistImport` with write-only secrets (`SECRET_FIELDS` in `server/src/services/settings.ts`);
  switch `playlistImport.enabled` **default true**, separate from `allowSelfImport`. Kids profiles: forbidden
  (`403`, like `assertEnabled` in `services/import/self.ts`).
- Spotify: Authorization Code + PKCE, scopes `playlist-read-private playlist-read-collaborative user-library-read`, items from
  `/v1/playlists/{id}/items`; only owned or collaborative playlists are readable (others listed with
  `readable: false`).
- **Liked songs** (owner asked, 2026-12-09): every sign-in source except Plex lists its liked list first, as a
  playlist with id `liked` and name "Liked Songs" (locale string), imported and topped up like any other
  (`source_id = 'liked'`). Spotify `GET /v1/me/tracks` (paged, 50); Tidal the user's collection tracks
  (`/v2/userCollections/{me}/relationships/tracks`); YouTube the `likes` playlist from
  `channels?mine=true&part=contentDetails` (`relatedPlaylists.likes`, normally `LL`). If the service refuses the
  liked list (403/404), list it `readable: false` with the reason; for Spotify the workaround is the account-data
  `YourLibrary.json` upload.
- Tidal: Authorization Code + PKCE against the official API (`openapi.tidal.com/v2`), scopes `playlists.read collection.read`;
  never the unofficial API.
- Google: OAuth device flow (`https://oauth2.googleapis.com/device/code`, then `/token` with
  `urn:ietf:params:oauth:grant-type:device_code`), scope `https://www.googleapis.com/auth/youtube.readonly`.
- Redirect URI = `<publicUrl or request origin>/api/v1/playlist-import/callback/<spotify|tidal>` (same base rule as
  OIDC in `routes/auth.ts:102`).
- Deezer: public playlists only, keyless (`https://api.deezer.com/playlist/{id}` + `/tracks`, `index` paging).
- YouTube links: keyless web API (`POST https://www.youtube.com/youtubei/v1/browse`, `browseId: "VL<playlistId>"`,
  continuations); when that fails and the admin set `playlistImport.google.apiKey`, fall back to YouTube Data API v3
  `playlistItems` / `videos` (spec: "optional API key fallback").
- All outbound calls through `providerFetch` (`services/metadata/http.ts`) with `ttlHours: 0`, each service's base
  registered in `DEFAULT_BASE` with an `ENV` override `MEDIAMAX_<SERVICE>_API_BASE` (tests point these at a local
  stub server). Respect `Retry-After` on 429.
- Caps: **10,000 songs per playlist**, **50 playlists per job**, uploads **25 MB** (existing multipart limit), one
  running job per user, **3** server-wide.
- Matching only sees tracks the user may access (`accessClause` / `selectItems` in `services/items.ts`). Durations:
  ±3 s preferred, ±10 s accepted; beyond 10 s or a loose step → `check`.
- No ISRC indexing of the library in this plan (ruling: the scanner doesn't store ISRC today and a full re-probe is
  too costly); ISRC is carried on source tracks for a later stage only.
- Every user-facing string in all 5 locales (`shared/src/locales/{en,es,fr,it,ro}.ts`), then `npm run sync-types`.
- Tests: `cd server && node --disable-warning=ExperimentalWarning --import tsx --import ./test/setup.ts --test --test-timeout=120000 test/<file>.test.ts`;
  web: `cd web && npm test`; type checks `npx tsc --noEmit -p .` in server and web (run `npm run build` first: the
  server reads `shared/dist`). No live network in tests.
- Commits end with the session's Co-Authored-By / Claude-Session lines; no model names in code or commits.

## Review Focus

1. **Same title, different song**: "Hello" by Adele vs Lionel Richie, a karaoke/cover/live version next to the
   original → never the wrong artist; original preferred; live only when the source says live (Task 2 tests).
2. **Messy names**: accents, "feat." in title or artist, "&" vs "and", "The" prefix, brackets ("Remastered 2011"),
   YouTube noise, non-Latin scripts → still match (Task 2 tests).
3. **Big jobs**: 5,000-song playlist on a 50,000-track library → no event-loop block over ~100 ms, finishes in
   seconds (Task 6 timing test).
4. **Sign-in going wrong**: user closes the Spotify page, denies consent, token expires mid-read, 429 storm →
   clear error, nothing half-saved, other users unaffected (Tasks 4, 5, 6 tests).
5. **Odd files**: BOM, `;`-separated CSV from Excel, quoted newlines, empty file, unknown format, a huge file →
   a clear "couldn't read this file" message, never a crash (Task 3 tests).

---

### Task 1: Types, settings, storage

**Files:**
- Modify: `shared/src/types.ts` (new types below; `ServerSettings.playlistImport`), `server/src/services/settings.ts`
  (defaults, merge, `SECRET_FIELDS`), `server/src/db.ts` (append one migration)
- Create: `server/src/services/playlistImport/store.ts`
- Test: `server/test/playlist-import-store.test.ts`

**Interfaces:**
- Produces (shared types):
  - `type PlaylistImportSource = 'spotify' | 'tidal' | 'youtube' | 'deezer' | 'plex' | 'file'`
  - `interface SourceTrack { key: string; title: string; artists: string[]; album?: string | null; durationMs?: number | null; isrc?: string | null; mbid?: string | null; filePath?: string | null }`
    (`key`: the service's track id, else `normKey(artists[0], title)` from Task 2)
  - `interface SourcePlaylistInfo { id: string; name: string; trackCount: number | null; readable: boolean; reason?: string }`
  - `interface SourcePlaylistData { id: string; name: string; tracks: SourceTrack[]; truncated?: boolean }`
  - `interface PlaylistImportTrackResult { title: string; artists: string[]; album: string | null; itemId: string | null; status: 'matched' | 'check' | 'missing'; note?: string }`
  - `interface PlaylistImportPlaylistResult { sourceId: string; name: string; playlistId: string | null; created: boolean; added: number; matched: number; check: PlaylistImportTrackResult[]; missing: PlaylistImportTrackResult[]; error?: string }`
  - `interface PlaylistImportJob { id: string; source: PlaylistImportSource; state: 'running' | 'done' | 'failed'; phase: 'reading' | 'matching' | 'saving'; progress: number; startedAt: string; finishedAt: string | null; results: PlaylistImportPlaylistResult[]; error: string | null }`
  - `ServerSettings.playlistImport: { enabled: boolean; spotify: { clientId: string | null; clientSecret: string | null }; tidal: { clientId: string | null; clientSecret: string | null }; google: { clientId: string | null; clientSecret: string | null; apiKey: string | null } }`
- Produces (`store.ts`):
  - `findImport(userId: string, source: PlaylistImportSource, sourceId: string): { id: number; playlistId: string } | null`
    (returns null when the recorded MediaMax playlist no longer exists)
  - `recordImport(userId, source, sourceId, playlistId: string): number` (upsert; returns import id)
  - `addedKeys(importId: number): Set<string>`; `markAdded(importId: number, keys: string[]): void`
  - `saveLastJob(userId: string, job: PlaylistImportJob): void`; `lastJob(userId: string): PlaylistImportJob | null`;
    `clearLastJob(userId: string): void`

- [ ] **Step 1: Write failing tests** in `playlist-import-store.test.ts`: `recordImport` then `findImport` returns it;
  deleting the playlist item makes `findImport` return `null`; `markAdded(id, ['a','b'])` then `addedKeys(id)` equals
  `{'a','b'}` and a second `markAdded` with `'a'` doesn't duplicate; deleting the user cascades the rows;
  `saveLastJob` / `lastJob` round-trips; `getSettings().playlistImport.enabled === true` by default and
  `publicSettings()` masks all three client secrets and `google.apiKey`.
- [ ] **Step 2: Run** the test file. Expected: FAIL (module missing).
- [ ] **Step 3: Implement.** Migration (append to `MIGRATIONS`):
  `playlist_imports(id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, source TEXT NOT NULL, source_id TEXT NOT NULL, playlist_id TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(user_id, source, source_id))`;
  `playlist_import_keys(import_id INTEGER NOT NULL REFERENCES playlist_imports(id) ON DELETE CASCADE, key TEXT NOT NULL, PRIMARY KEY(import_id, key)) WITHOUT ROWID`.
  Last job: `setKv('playlistImport:last:<userId>', job)` (existing kv helpers). Settings defaults all `null`,
  `enabled: true`.
- [ ] **Step 4: Run** the test file, then `npm run sync-types` and the server type check. Expected: PASS.
- [ ] **Step 5: Commit** ("Playlist import: types, settings and storage").

### Task 2: The matcher

**Files:**
- Create: `server/src/services/playlistImport/normalise.ts`, `server/src/services/playlistImport/match.ts`
- Test: `server/test/playlist-import-match.test.ts`

**Interfaces:**
- Consumes: `SourceTrack` (Task 1).
- Produces:
  - `normTitle(s: string): string`, `normArtist(s: string): string`, `normKey(artist: string, title: string): string`
  - `splitArtists(s: string): string[]` ("A & B", "A, B", "A feat. B", "A x B" → parts)
  - `versionTags(title: string): Set<'live' | 'remix' | 'acoustic' | 'instrumental' | 'karaoke' | 'cover' | 'demo' | 'edit'>`
  - `cleanYouTubeTitle(title: string, channel: string | null): { artist: string | null; title: string }`
  - `class LibraryIndex { static build(user: User): LibraryIndex; readonly size: number }` (one pass over the user's
    visible tracks: id, title, credited artists incl. album artist, album title, duration, MBID, file path)
  - `matchTrack(index: LibraryIndex, t: SourceTrack): { itemId: string | null; status: 'matched' | 'check' | 'missing'; note?: string }`

Rules (in order, first confident hit wins): MBID; exact file path; normalised artist + title among any credited
artist → tie-break album, then duration (±3 s preferred, ±10 s accepted), then no unrequested `versionTags`
(prefer the plain studio track). `check` when: only a loose title match (source title has extra tags the library lacks
or vice versa), album differs and duration is off by > 10 s, or the artist matched only as a prefix
("Florence" vs "Florence + the Machine"). Never match when no credited artist matches.

- [ ] **Step 1: Write failing tests.** At least:
  - `normTitle('Hello (Remastered 2011)') === normTitle('Hello')`; `normTitle('Café del Mar') === normTitle('Cafe Del Mar')`;
    `normArtist('The Beatles') === normArtist('Beatles')`; `normArtist('Simon & Garfunkel') === normArtist('Simon and Garfunkel')`.
  - `splitArtists('Calvin Harris feat. Rihanna')` → `['Calvin Harris', 'Rihanna']`.
  - `cleanYouTubeTitle('Adele - Hello (Official Music Video)', 'AdeleVEVO')` → `{ artist: 'Adele', title: 'Hello' }`;
    `cleanYouTubeTitle('Hello', 'Adele - Topic')` → `{ artist: 'Adele', title: 'Hello' }`.
  - Library: Adele "Hello" (studio, 295 s), Adele "Hello (Live at the Royal Albert Hall)", Lionel Richie "Hello",
    a karaoke "Hello (Karaoke Version)" by "Sing King". Source Adele "Hello" 296 s → the studio Adele item, `matched`;
    source Lionel Richie "Hello" → Lionel's; source "Hello - Live" by Adele → the live one; source "Hello" by
    "Nobody" → `missing`.
  - Source "Umbrella" by "Rihanna feat. JAY-Z" matches library "Umbrella" by "Rihanna" (credits JAY-Z).
  - A source with the right MBID but a different title matches by MBID.
  - A user without access to library B gets `missing` for a song only in B.
  - Non-Latin: "紅蓮華" by "LiSA" matches itself.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** `normalise.ts` (NFKD + strip diacritics, lower-case, drop bracketed/after-dash
  "remaster(ed)", "mono/stereo", "radio edit" only for keys; keep `versionTags` separately) and `match.ts`
  (`LibraryIndex` keyed by `normTitle` → candidates; built with one `selectItems`-equivalent query using
  `accessClause`, credits joined once).
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** ("Playlist import: match songs to the library").

### Task 3: File parsers

**Files:**
- Create: `server/src/services/playlistImport/files.ts`
- Test: `server/test/playlist-import-files.test.ts` (fixtures inline as strings)

**Interfaces:**
- Consumes: `SourcePlaylistData`, `SourceTrack` (Task 1), `normKey` (Task 2).
- Produces:
  - `parsePlaylistFile(fileName: string, bytes: Buffer): { format: 'spotify-json' | 'spotify-library' | 'exportify' | 'tunemymusic' | 'soundiiz' | 'takeout' | 'csv' | 'm3u' | 'xspf' | 'jspf'; playlists: SourcePlaylistData[]; videoIds?: Map<string, string[]> }`
    (`videoIds`: Google Takeout only — playlist id → YouTube video ids, resolved to tracks in Task 4)
  - throws `badRequest("Couldn't read this file: <reason>")` for anything unreadable.

Formats (detect by content, not extension; CSV headers matched case-insensitively, `,` or `;`, BOM stripped,
quoted fields and newlines supported):
- Spotify account data JSON (`Playlist1.json`): `{ playlists: [{ name, items: [{ track: { trackName, artistName, albumName, trackUri } }] }] }`
  (key = `trackUri`; items without `track` skipped).
- Spotify account data `YourLibrary.json`: `{ tracks: [{ artist, album, track, uri }] }` → one playlist, id `liked`,
  name "Liked Songs" (key = `uri`); its `albums` / `artists` arrays are ignored.
- Exportify CSV: `Track URI`, `Track Name`, `Artist Name(s)` (`,`-joined), `Album Name`, `Duration (ms)`, `ISRC`;
  playlist name = file name without extension.
- TuneMyMusic CSV: `Track name`, `Artist name`, `Album`, `Playlist name`, `ISRC` (rows grouped by playlist name).
- Soundiiz CSV: `title`, `artist`, `album`, `isrc` (one playlist, named from the file).
- Google Takeout playlist CSV: first column `Video ID` (optionally `Playlist Video Creation Timestamp`).
- Generic CSV: any header containing `artist` and `title`/`track`/`song` (`album`, `duration` optional).
- M3U/M3U8 (`#EXTINF:<secs>,<Artist> - <Title>` + path line → `filePath`), XSPF (`<track><creator><title><album><duration>`),
  JSPF (`playlist.track[]` with `creator`, `title`, `album`, `identifier` MusicBrainz recording URLs → `mbid`).

- [ ] **Step 1: Write failing tests**: one fixture per format producing the expected playlists and tracks; Exportify
  multi-artist cell `"Daft Punk,Pharrell Williams"` → two artists; `;`-separated generic CSV with BOM; a quoted field
  containing a newline; an empty file → `badRequest`; a PNG renamed `.csv` → `badRequest`; more than 10,000 rows →
  first 10,000 kept and `truncated: true`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** (a small RFC 4180 CSV reader in this file; no new dependency).
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** ("Playlist import: read export files").

### Task 4: Public links: Deezer and YouTube

**Files:**
- Create: `server/src/services/playlistImport/deezer.ts`, `server/src/services/playlistImport/youtube.ts`
- Modify: `server/src/services/metadata/http.ts` (`DEFAULT_BASE` / `ENV` for `youtubeWeb`
  `https://www.youtube.com`, `youtube` `https://www.googleapis.com/youtube/v3`; Deezer already present)
- Test: `server/test/playlist-import-links.test.ts` (local stub server via the `ENV` overrides)

**Interfaces:**
- Consumes: Task 1 types, `cleanYouTubeTitle` (Task 2).
- Produces:
  - `parsePlaylistLink(url: string): { source: 'deezer' | 'youtube'; id: string } | null` (accepts `deezer.com/<lang>/playlist/<id>`,
    `link.deezer.com` short links after one redirect, `youtube.com/playlist?list=`, `music.youtube.com/playlist?list=`,
    `youtu.be/...&list=`)
  - `readDeezerPlaylist(id: string): Promise<SourcePlaylistData>`
  - `readYouTubePlaylist(id: string, opts: { apiKey?: string | null; accessToken?: string | null }): Promise<SourcePlaylistData>`
  - `youTubeVideoTracks(ids: string[], opts: { apiKey?: string | null; accessToken?: string | null }): Promise<SourceTrack[]>`
    (for Takeout; key = video id)

- [ ] **Step 1: Write failing tests** against the stub: link parsing for every form above and rejection of
  `https://evil.example/playlist?list=x`; Deezer private playlist (API answers `{ error: { code: 800 } }` or 403) →
  `badRequest` "This Deezer playlist is private: make it public in Deezer, or upload an export file"; Deezer paging
  over 2 pages; YouTube keyless: initial page + one continuation, titles cleaned, "Deleted video"/"Private video"
  entries skipped; keyless answering an unrecognised shape with `apiKey` set → the Data API path is used, without
  `apiKey` → `UpstreamError` naming YouTube; a 429 with `Retry-After: 1` is retried once then
  succeeds.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** with `providerFetch(..., { ttlHours: 0 })`. YouTube keyless body:
  `{ context: { client: { clientName: 'WEB', clientVersion: '2.20250101.00.00' } }, browseId: 'VL' + id }`, then
  `{ context, continuation }`; read `playlistVideoRenderer` / `lockupViewModel` entries for `videoId`, title, channel
  name and `lengthSeconds`. If the response shape is unrecognised, throw a clear `UpstreamError` naming YouTube.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** ("Playlist import: Deezer and YouTube links").

### Task 5: Sign-in sources: Spotify, Tidal, Google, Plex

**Files:**
- Create: `server/src/services/playlistImport/signin.ts` (sessions + PKCE), `spotify.ts`, `tidal.ts`, `google.ts`,
  `plex.ts` (all in `services/playlistImport/`)
- Modify: `server/src/services/import/plex.ts` (export `pms` and the existing paging helper used for `/playlists`),
  `server/src/services/import/self.ts` (move `plexClientId` and the PIN map behind a small exported helper both
  features call; history import keeps its own `allowSelfImport` gate), `services/metadata/http.ts` (bases:
  `spotify` `https://api.spotify.com`, `spotifyAccounts` `https://accounts.spotify.com`, `tidal`
  `https://openapi.tidal.com`, `tidalAuth` `https://login.tidal.com`, `tidalToken` `https://auth.tidal.com`,
  `googleOauth` `https://oauth2.googleapis.com`)
- Test: `server/test/playlist-import-signin.test.ts` (stub server)

**Interfaces:**
- Consumes: Task 1 types and settings, `readYouTubePlaylist` (Task 4).
- Produces (`signin.ts`):
  - `type SignInStart = { kind: 'redirect'; sessionId: string; url: string } | { kind: 'device'; sessionId: string; userCode: string; verificationUrl: string; expiresAt: string } | { kind: 'plex'; sessionId: string; code: string; authUrl: string; expiresAt: string }`
  - `startSignIn(user: User, source: 'spotify' | 'tidal' | 'youtube' | 'plex', baseUrl: string): Promise<SignInStart>`
  - `finishRedirect(source: 'spotify' | 'tidal', state: string, code: string | null, error: string | null): Promise<{ userId: string; sessionId: string }>`
  - `signInState(user: User, sessionId: string): Promise<{ linked: boolean; error?: string }>` (polls device / Plex PIN)
  - `listSourcePlaylists(user: User, sessionId: string): Promise<SourcePlaylistInfo[]>`
  - `readSourcePlaylist(user: User, sessionId: string, playlistId: string): Promise<SourcePlaylistData>`
  - `endSession(user: User, sessionId: string): void`
  - `sourcesAvailable(): Record<PlaylistImportSource, boolean>` (spotify/tidal need client id; youtube needs Google
    client id **or** works link-only; deezer/plex/file always true)

Sessions: `Map` keyed by random 32-byte `sessionId`, bound to the user id, holding PKCE verifier, `state`, access
token; dropped after **30 minutes** or `endSession`; at most **3** open per user. `state` is random, single use,
and must belong to the session's user. Spotify lists `/v1/me/playlists` (paged, 50) and marks
`readable = owner.id === me.id || collaborative`; reads `/v1/playlists/{id}/items?additional_types=track` (paged,
100), skipping local files and episodes. Tidal lists the user's playlists from `/v2/userCollections/{me}/relationships/playlists`
(JSON:API with `include=playlists`) and reads items with `include=items,items.artists,items.albums`. Google lists
`/youtube/v3/playlists?mine=true` and reads via `readYouTubePlaylist(id, { accessToken })`. Plex: the user's servers
(`plexServers`), audio playlists (`/playlists?playlistType=audio`), items → `filePath` from `Media[0].Part[0].file`
and `mbid` from `Guid` `mbid://`. Liked lists: see Global Constraints (`id: 'liked'`, listed first).

- [ ] **Step 1: Write failing tests** against the stub: Spotify start → URL has `code_challenge_method=S256`, the
  configured client id, both scopes and the redirect `https://media.example/api/v1/playlist-import/callback/spotify`
  when `publicUrl` is `https://media.example`; callback with a wrong `state` → 400 and no session linked; callback
  with `error=access_denied` → session reports "You didn't allow access"; a playlist owned by someone else is listed
  `readable: false` with the reason; reading 250 items pages three times; Google device flow: `authorization_pending`
  then a token → linked; another user can't use the first user's `sessionId` (404); a session is gone after 30 min
  (fake clock); Plex audio playlist read gives `filePath`s; Spotify, Tidal and Google each list `liked` first and
  reading it pages through the liked endpoint; a 403 on Spotify `/me/tracks` lists `liked` with `readable: false`
  and the `YourLibrary.json` workaround; a 401 mid-read → `UpstreamError` "Spotify sign-in has
  expired: sign in again".
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Client secret is sent only when set (Spotify PKCE doesn't need it; Tidal and Google
  send it when configured). Token exchanges use `application/x-www-form-urlencoded`.
- [ ] **Step 4: Run** the new test file plus `self-import*.test.ts` (history import still works). Expected: PASS.
- [ ] **Step 5: Commit** ("Playlist import: sign in with Spotify, Tidal, Google and Plex").

### Task 6: The import job and routes

**Files:**
- Create: `server/src/services/playlistImport/index.ts` (job), `server/src/routes/playlistImport.ts`
- Modify: `server/src/app.ts` (register the routes next to `serverImportRoutes`)
- Test: `server/test/playlist-import-job.test.ts`

**Interfaces:**
- Consumes: Tasks 1–5.
- Produces (routes, all under `/api/v1`, `requireUser`, kids and `enabled: false` → 403):
  - `GET /playlist-import` → `{ enabled: boolean; sources: Record<PlaylistImportSource, boolean>; job: PlaylistImportJob | null }`
  - `POST /playlist-import/signin/:source` → `SignInStart`; `GET /playlist-import/signin/:sessionId` → state;
    `GET /playlist-import/callback/:source` (no auth; finishes, then redirects the browser to `/playlists/import?session=<id>`)
  - `GET /playlist-import/sessions/:sessionId/playlists` → `SourcePlaylistInfo[]`
  - `POST /playlist-import/link` `{ url }` → `SourcePlaylistInfo[]` (one entry) and a pending link session
  - `POST /playlist-import/file` (multipart) → `SourcePlaylistInfo[]` and a pending file session
  - `POST /playlist-import/run` `{ sessionId: string; playlistIds: string[] }` → `PlaylistImportJob`
  - `DELETE /playlist-import/job` (dismiss the last result)
  - `GET /playlist-import/job.csv` → missing + check songs as CSV (`playlist,status,artist,title,album`)
- Produces (service): `startPlaylistImport(user: User, sessionId: string, playlistIds: string[]): PlaylistImportJob`

Job: reading → matching (build `LibraryIndex` once; match in chunks of 200 tracks with `await setImmediate`
between) → saving. Per playlist: `findImport` → if found, add only tracks whose `key` isn't in `addedKeys`, append
with `addToContainer(playlistId, ids, user)`; else `createContainer('playlist', name, user.id, ids, 'Imported from <Source> on <YYYY-MM-DD>', user)`
and `recordImport`. `markAdded` the keys of matched and `check` tracks that were added. A source playlist with no
matches creates nothing (`playlistId: null`) and is reported. Duplicates within one source playlist are added once.
Progress events on the existing `events` bus for the user. One job per user (409 if running), 3 server-wide (429).
Session dropped when the job ends.

- [ ] **Step 1: Write failing tests** (file-session path, so no network): import of a 5-song CSV with 3 in the
  library → playlist created with those 3 in order, 2 `missing`; re-import of the same file with one more song now in
  the library → that song appended, the one the user removed from the playlist meanwhile **not** re-added, name and
  order unchanged; deleting the playlist then re-importing → new playlist; a second user can't run with the first
  user's session (404) and can't see the first user's job; kids profile → 403; `enabled: false` → 403; 2 concurrent
  runs for one user → 409; `job.csv` lists missing and check rows; timing: 50,000-track library and a 5,000-song
  file import finishes under **15 s** and no single event-loop block exceeds **150 ms** (measure with
  `perf_hooks.monitorEventLoopDelay`).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** this file and the Task 1–5 files. Expected: PASS.
- [ ] **Step 5: Commit** ("Playlist import: background job, top-up re-imports and routes").

### Task 7: Web: Import playlists page and admin settings

**Files:**
- Create: `web/src/pages/PlaylistImport.tsx`
- Modify: `web/src/App.tsx` (route `playlists/import`), `web/src/pages/Containers.tsx` (an "Import playlists" button
  when `kind === 'playlists'`), `web/src/pages/Settings.tsx` (a link card under the history import card),
  `web/src/api/endpoints.ts` (`playlistImport` group mirroring the Task 6 routes), `web/src/admin/ServerSettings.tsx`
  (tab `playlistImport` with the switch, Spotify / Tidal / Google fields, the exact redirect URIs to copy, and a link
  to the admin help), `shared/src/locales/*.ts` (keys `web.playlistImport.*`, `admin.playlistImport.*`, 5 locales)
- Test: `web/test/playlist-import.test.ts`

Page flow: source tiles (greyed with "Ask your admin to set up <Source>" when `sources[x]` is false; admins see a link
to the settings tab) → sign in (redirect: open the URL in the same tab and come back to `?session=`; device: show the
code, link and a live "waiting…" state; Plex: the same PIN pattern as `HistoryImport.tsx`) / paste a link / upload a
file → playlist list with checkboxes (unreadable ones greyed with the reason and the workaround text from the spec)
→ Import → progress → results: per playlist "Added N songs", expandable "Check these" and "Not in your library"
lists, "Download list (CSV)", "Open playlist", "Done" (dismiss).

- [ ] **Step 1: Write failing tests** for the pure helpers the page uses (put them in
  `web/src/pages/playlistImportModel.ts`): source tile state from `sources`/`isAdmin`; results summary text;
  unreadable-playlist reason text per source.
- [ ] **Step 2: Run** `cd web && npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** the model, page, admin tab, endpoints and locale strings (all 5 locales), then
  `npm run sync-types`.
- [ ] **Step 4: Run** web tests, web type check, server i18n test (`test/i18n.test.ts`). Expected: PASS. Take a
  screenshot of the page and the results view (Playwright, deviceScaleFactor 1) against a dev server and check it.
- [ ] **Step 5: Commit** ("Playlist import: web page and admin settings").

### Task 8: Help, docs and an end-to-end check

**Files:**
- Create: `server/help/watching/playlist-import.md` and `server/help/locales/{es,fr,it,ro}/watching/playlist-import.md`
- Modify: `server/help/admin/admin-import.md` + its 4 translations (section "Playlist import": step-by-step Spotify
  app — Premium owner account, add each user's e-mail (max 5), redirect URI; Tidal developer app; Google Cloud
  project — enable YouTube Data API v3, OAuth client type "TVs and Limited Input devices", add test users, optional
  API key), `docs/FEATURES.md`, `docs/PRIVACY.md` (what goes to each service), `docs/API.md`, `docs/CODEMAP.md`
- Test: existing `server/test/help.test.ts`, `server/test/i18n.test.ts`

User help covers: each way in, what "Check these" means, re-import behaviour (spec "Re-import"), the Spotify
owned-or-collaborative limit and its workaround, Deezer private playlists, and that tokens are never kept.

- [ ] **Step 1:** Write the help pages and docs (all 5 languages).
- [ ] **Step 2: Run** help and i18n tests. Expected: PASS.
- [ ] **Step 3:** End-to-end: start the real server on a scratch data dir with a small generated music library,
  import a generic CSV and an M3U through the HTTP API, check the playlist and the report, re-import, check the
  top-up; record the commands and results in the task report.
- [ ] **Step 4: Commit** ("Playlist import: help, docs and privacy notes").

## Decisions

- No library ISRC index in this plan (see Global Constraints); ISRCs travel on source tracks.
- Last job result kept in the kv store per user until dismissed; per-playlist add records in two tables.
- Liked songs included for Spotify, Tidal and YouTube (owner request); Plex has no liked list.
- Release (version bump, What's new in 5 languages) happens in the release PR, not in these tasks.
