# Code map: Vibe (MediaMax)
Updated: 2026-12-11 (release 1.0.24)

## What this is
Vibe is a self-hosted media server (movies, TV, live TV/IPTV, DVR, music, audiobooks, podcasts) plus white-label clients:
a React web/TV app and an Expo (React Native) phone/TV app. Node 22.5+ / Fastify / SQLite on the server; one repo,
npm workspaces (`shared`, `server`, `web`) plus the separate `apps/mobile` project.

This map is new and only covers the areas changed so far in detail; other areas are listed by folder with a one-line
summary until they are touched (open question: which areas matter most to map next).

## How it fits together
```
client (web/, apps/mobile/, tv/)
  → HTTP /api/v1/... (server/src/routes/*.ts: requireUser/requireAdmin + assertCanSee per item)
    → services (server/src/services/*.ts) → SQLite (server/src/db.ts, migrations inline)
  ← WebSocket events (services/events.ts → routes/ws.ts)
outside services: TMDB + built-in metadata providers (services/metadata/http.ts: one fetch with cache, rate limits,
  base-URL overrides for tests), IntroDB / AniSkip (services/skipSegments.ts), Trakt, OpenSubtitles, Last.fm …
```
Shared API contract: `shared/src/types.ts` (interfaces are extended by declaration merging further down the file).

## Run and test
- Install: `npm ci` (root) and `npm ci` in `apps/mobile`.
- Build: `npm run build` (shared → server → web). The server type-checks against `shared/dist`, so rebuild shared after editing types.
- Copies of shared code: `node scripts/sync-types.mjs` (CI fails if they drift).
- Server tests: `npm test` (all) · one file: `cd server && node --import tsx --import ./test/setup.ts --test test/<name>.test.ts`.
- Web tests: `npm test -w web` · Mobile: `cd apps/mobile && npx tsc --noEmit && npm test`.
- Unused code: `server/tsconfig.json` and `shared/tsconfig.json` have `noUnusedLocals` + `noUnusedParameters`, so the build
  fails on an unused import, variable, parameter or non-exported function (shared has them too, because its synced copies
  in server/src are compiled with them). Export only what another file (a test included) imports.
- Speed: `npm run perf` (see docs/PERFORMANCE.md) · one request's SQL: `node scripts/perf/trace.mjs <api path>`.

## Areas
### Shared contract (`shared/src/`)
- Does: API types; pure code copied verbatim into the other projects.
- Key files: `types.ts` (API contract), `playerPrefs.ts` (track choice, auto-skip, SDH/RTL clean-up, HDR colours, AutoSync map),
  `profanity.ts` (subtitle text filter: swear words from small English/Romanian lists, whole words only; the viewer's
  plain-text word replacements; ASS scripts), `lrc.ts`, `stems/`.
- Watch out: edit only the `shared/src` copy; `scripts/sync-types.mjs` writes `server/src/services/playerPrefs.ts`,
  `web/src/player/playerPrefs.ts`, `apps/mobile/src/player/playerPrefs.ts` (same three folders for `profanity.ts`) and
  `apps/mobile/src/api/types.ts`. Synced files can't import each other (server needs `.js` specifiers, Metro and the
  mobile tests don't resolve them), so each player imports `profanity.ts` itself.

### Interface translations (`shared/src/i18n.ts`, `shared/src/locales/`)
- Does: dependency-free translator (`{name}` placeholders, Intl.PluralRules plural forms, English then key fallback),
  `LOCALES`, `resolveLocale` (profile choice → device languages → English). Catalogues: `en.ts` (source, typed keys) + `ro.ts`.
- Copies (sync-types): `server/src/services/i18n/`, `web/src/i18n/` (+ own `index.ts`: `t()`, `syncLocale`, `formatLocale`),
  `apps/mobile/src/i18n/` (+ own `index.ts`: `t()`, `rowTitle`, `getLocale`, `syncLocale`; no stored language, follows the profile).
- Preference: `UserPreferences.uiLanguage` (validated in `auth.ts mergePrefs`); web Settings → Display → Language,
  phone/TV Settings → Language. Signed out, web keeps the last language used on the device (localStorage `vibe.uiLanguage`).
- Watch out: web re-mounts the screens on a language change (`App.tsx` keys `Gate`'s Suspense by locale), so `t()` is a plain
  function. Add a key to `en.ts` first; `server/test/i18n.test.ts` checks keys, placeholders, plural forms and ș/ț diacritics.
  Built-in Home rows carry `titleKey` + `titleVars` (`BUILTIN_ROW_TITLE_KEYS` in the shared core; web `rowTitle()`,
  Branding editor `configuredRowTitle()`); an admin's own title has none. Dates, relative times and month/weekday names
  use Intl with the interface language (web `utils/format.ts` `relativeTime`, `monthNames`, `weekdayNames`; mobile
  `utils/format.ts` `weekdayNames`). Counts use real plural messages, never a trailing "s".
  Translated: every web viewer and admin screen and the whole phone/TV app (Romanian complete apart from brand and
  technical names). Server text people read is translated too (`server/src/services/translate.ts`: `reqT(req)` = the
  profile's choice, else the `Accept-Language` the web and phone clients send with their interface language, else
  English): in-app notifications (stored as `notifications.i18n` keys, rendered when listed; web bell reloads on a live
  one), Wrapped personality/traits, AI engine status and model notes, scheduled task names. Keys: `server.*`.
  Deliberately English: logs and the activity feed, DJ commentary (spoken), chat/email notification agents, error
  details from tools (ffmpeg, HTTP), GitHub release notes, Help Centre articles, plugin task names. Not translated: Roku.
  Language names come from Intl.DisplayNames, not the catalogue. Files that use `t` as a variable import the translator as `tr`.

### Home (`server/src/services/items.ts buildHome`, `web/src/pages/Home.tsx`, `apps/mobile/app/(tabs)/index.tsx`)
- Does: builds the admin's Home rows (branding `homeRows`), then the profile's Customize Home layout (`applyHomeLayout`).
- TV view: `GET /home?view=tv` (asked only by TVs: web TV mode `isTvMode()`, the app's `t.isTV`) keeps the row types in
  `TV_ROW_ORDER` (hero, continue, nextup, recent, library-recent for video libraries, live-now, favorite-channels,
  recommended, because), in that order, at most 6 hero / 15 cards a row. Web TV Home has no tools bar, Customize or
  Your DJ, and the Hero runs as a `slideshow` (advances in lite mode, pauses off-screen, only 2–3 backdrops mounted).
- Watch out: a new row type is left off TVs until it is added to `TV_ROW_ORDER`. Test: `server/test/home-layout.test.ts`.

### Lighter pages on TVs (web TV mode)
- Cards only: `cards=1` on `GET /home`, `/items` and `/search` (web TV mode's Home, library grids and Search) returns
  items through `cardItem` (services/items.ts): no synopsis, tagline, studios, original title or outside ids (emptied,
  same shape). Opt-in, because the Android TV app's Home shows the focused card's synopsis. The slideshow keeps it.
- Artwork: `Img` (components/ui.tsx) sets `src` only near the screen (`web/src/tv/lazyImages.ts`): 540 px up/down, and in
  sideways rows (`.row-scroller`) ~4 cards ahead once the row is near. Older Tizen ignores `loading="lazy"`.
- Fewer per page: guide 30 channels (60 elsewhere), Live TV list 40 (80).
- Measure: `node scripts/perf/tv-pages.mjs --label=x` (TV mode, 4× CPU, seeded large library). Tests:
  `server/test/home-rows.test.ts`; the e2e TV journey (`scripts/e2e-journeys.mjs --only=tv`).

### Web sign-in and TV look (`web/src/api/client.ts`, `web/src/state/app.tsx`, `web/src/styles/tv.css`)
- Signing out on 401: `handle()` fires `mm:unauthorized` (app.tsx then clears token and user) only when the token the
  request was sent with is still the stored one. Watch out: never read the token after `fetch` returns, or a 401 for a
  request sent before a profile switch or sign-in throws the new session away (LG TV "keeps logging me out", 2026-12-11).
- Boot: `/auth/me` refused (401/403) → sign-in page; down or busy (no answer, 408, 429, 5xx) → the Offline screen with
  Retry, keeping the session; any other error → sign-in, so a device is never stuck on Retry.
- TV focus: one ring per D-pad stop. A focusable inside a styled wrapper (`.chip-select` select, `.search-field`) gets
  no outline of its own; the wrapper's `:focus-within` draws it. TV browsers draw backdrop blur badly, so the scrolled
  top bar is solid in TV mode. Older webOS (Chromium < 111) has no `color-mix`: those tokens are invalid there (backlog).
- Live updates (`api/ws.ts`): the socket belongs to the token it was opened with; `connect()` under another token closes it
  and opens one for the new sign-in (an invite or set-password link used while signed in). Test: `web/test/realtime.test.ts`.
- A page that throws while drawing shows its error inside the frame (`components/PageErrorBoundary.tsx` around Layout's
  Outlet, cleared on the next address); App.tsx keeps the last-resort boundary for the players and sign-in pages.

### Preferences & users (`server/src/services/auth.ts`)
- Does: users, sessions, per-profile `UserPreferences` (`mergePrefs` validates and merges every PATCH /me).
- Watch out: `normalizeSubtitleStyle` — preset fields come from fixed lists, free-form fields (scale, colours, outline …) are
  clamped; a free-form field sent as `null` is cleared. Language prefs are only checked when they change, so old stored values survive.
- Watch out: new users and profiles get `NEW_USER_PREFS` stored (Original quality: `maxBitrate: null, autoQuality: false`), not `DEFAULT_PREFS`:
  a default changed in `DEFAULT_PREFS` also changes every existing user who never saved that field.
- Watch out (sign-in lockout, `auth.ts` `failures`): wrong passwords lock `u:<username>@<address>` (5 tries, that client only, so nobody
  can lock the admin out from elsewhere); wrong two-step codes also add up on `u:<username>` from every client (50); PINs lock
  `p:<userId>`; confirm-with-password `c:<userId>`. `routes/auth.ts` adds a per-address limit (10 per 10 minutes). "Address" is
  `util/lockout.ts limitAddress`: IPv6 counts by its /64, or one client could guess from endless addresses.
- Watch out (maps anyone can fill): waiting SSO sign-ins (`oidc.ts OIDC_PENDING_LIMITS`), link codes (`LINK_LIMITS`) and one-time
  tickets (`TICKETS_PER_ACCOUNT`) are capped per `limitAddress` or per account and overall; a new one needs the same.
- Watch out (profiles, `profiles.ts switchProfile`): a target with a PIN takes its PIN; a kids profile leaving for a grown-up profile
  with no PIN takes the account owner's password (`password_required` / `password_invalid`, the owner's `c:` lockout); an owner
  with no password (SSO only) gets `pin_needed`. Web `ProfilePicker.tsx` and app `app/profiles.tsx` show the password field.
- Watch out (kids defaults): the web profile editor sends every field, so the server's kids defaults never apply to it; it reads
  GET `/profiles/settings` each time it opens and fills them in when Kids is turned on (`web/src/utils/profiles.ts kidsLimits`).

### Library watching (`server/src/services/watcher.ts`, `storage/storage.ts`, `storage/mounts.ts`)
- Does: Admin → Storage → Detect new files. `auto` (default) = native watchers on local folders, polling (every
  `pollIntervalMinutes`) for network shares (`isNetworkPath`: UNC paths or Linux network mounts); native / poll / off as named.
- Watch out: native watching of Windows SMB shares reported bursts that started scans during playback and blocked the
  server; that is why auto polls shares. `StorageLibraryInfo.watch.mode` is the effective mode (never `auto`).
- Watch out: `mounts()` is Linux-only; Windows mapped drives (`net use`, else CIM DriveType 4) and macOS shares
  (`mount`) come from `networkRoots()` (refreshed every 5 min; `syncWatchers` waits for the first read). WSL `drvfs`
  and Docker Desktop `fakeowner` mounts count as shares too (changes from the host never reach inotify). On Windows (auto mode) shares are also watched natively (`liveOnShares`: SMB change notifications cover every client's writes); the poll stays as the backstop, and a share's watcher coming back doesn't start a full scan. Disk-friendly mode also gates polling of shares to the window. Polling (default every 15 min, at least 5)
  polls once when the timer starts; signatures are per top-level folder
  (`folderSignatures`), so a poll scans only the folders whose timestamps changed (plus the root's own files).
  Signatures are kept across restarts (settings key `watch:pollSignatures`, with the watch mode they were taken in;
  another mode starts afresh), so the first poll after a restart finds what was added while the server was down.
- Watch out: a native watcher whose folder couldn't be reached at start (`DirWatcher.failed`) is started again by the
  every-minute `syncWatchers` after `watchTiming.retryMs` (5 min), then the library is scanned. Test: `watcher-detect.test.ts`.
- Watch out (polling, 1.0.25): `pollOnce` handles each library folder as soon as its walk answers (`compareSignatures`),
  so one slow or hung share holds up only itself. `folderSignatures` (`storage/dirwatch.ts`) shares one walk per folder
  between callers (`walks`), gives up when no read has answered for `rootCheck.stallMs` (5 min, a no-progress limit,
  not a total one; `timeoutMs`, 15 s, is the root's access check only: one folder slow to list must not stop every
  poll), logs when it gives up and when its reads answer again, returns null when the root can't be read, and keeps a top-level folder's previous digest only on passing
  errors (`PASSING_ERRORS`: EIO, ETIMEDOUT, ESTALE, network errors…); a folder that can never be read (EACCES…) counts as
  its error inside the digest. A walk that gave up with reads still waiting blocks new walks of that folder until they
  answer (`stalled`), so a dead share holds one thread, not one per poll. Idle walk workers wait on a promise: never
  busy-wait with `setImmediate` (it burned a whole core while a share was asleep). Link lookups share 4 slots per walk.
- Watch out: a poll stores `''` (`UNCONFIRMED`) for the folders it found changed until the scan it started reports
  (ScanResult) that it read them; a share that drops mid-scan or a restart part-way gets them scanned again by the next
  poll. After 3 unreadable scans in a row the new signature is accepted (one warning). Signatures are dropped only for
  folders no longer in any library. Never save a signature before the scan that it stands for has succeeded.
- Watch out: files a scan saw modified in the last 2 min (`ScanResult.recent`) are looked at again after
  `watchTiming.settleMs` (`followCopies`): rescanned once when unchanged between two looks but different from their row,
  followed at most `copyMaxMs` (1 h). The watcher debounce waits at most `watchTiming.maxWaitMs` (5 min) from the first change.
- Watch out (Linux): the every-minute `syncWatchers` compares each watched folder's mount (`mount id:dev` from
  mountinfo) and re-watches and scans a folder whose disk was mounted, unmounted or remounted. When a library folder's
  mount turns `autofs` (automount idle expiry), `DirWatcher` drops its watches without looking inside (looking would
  mount it again). Symlinked folders are followed by walks and watchers (keyed by the link path, no loops; never a link to the library
  folder or above it, also for links made while watched); a library
  folder that is a symlink onto a share counts as a share once its real path answers (`mounts.resolveRealPaths`).
  Tests: `detect-walk.test.ts`, `detect-poll.test.ts`, `detect-confirm.test.ts`, `detect-native.test.ts`.

### Library scans and Scan all libraries (`server/src/services/scanner.ts scanLibrary`, `tasks.ts`, `util/rootProbe.ts`)
- Does: `scanLibrary` never rejects; it resolves `ScanResult {complete, unreadable, missed, error, recent}`. `unreadable`
  is everything that couldn't be read; `missed` the part of it that may hide media (library folders, a partial scan's
  changed folders, anything with the library's media at or below it); `complete` = no `missed` and no error. Callers
  that treat a library as up to date must check `complete`.
- Watch out (data): media is removed only when every chosen library folder answered during the walk and still lists
  something afterwards. Folders that failed, stalled or were filtered out (`rootFilter`), and a root that is empty while
  it still has media in the database (an unmounted share's mount point), keep their items. Only ENOENT counts as
  deleted, and not for the folder a walk starts from (a library folder, or a poll's changed folder): it answered a
  moment before, so ENOENT there is a share that bounced. Paths are compared after `path.resolve` with a trailing separator, case-insensitively on win32. Before 1.0.25
  a share that answered the start-of-scan check late lost its films and everyone's watch history.
- Watch out: every fs call of a scan has the `rootTiming` limit (15 s): the walk through `timed()`, the pass after it
  (artwork listings, NFOs, theme folders, sidecar subtitles, EDL, desc.txt) through `scanCall`. A call that gets no
  answer stops that root's walk (its start folder becomes unreadable) or, after the walk, fails the scan before any
  removal; later calls fail at once. ffprobe, ID3 and cover extraction are not under it yet. Reachability checks of a
  library folder go through `probeRoot` (one pending `access`/`list` call per root, shared with polling): never call
  `fs.access` on a root in a loop, each call on a dead share holds a libuv thread for good.
- Watch out: the scanner skips hidden, system, recycle-bin and snapshot folders in any case (`util/fsnames.ts
  isIgnoredName`: dot-names, @eaDir, @Recycle, #recycle, #snapshot, $RECYCLE.BIN, System Volume Information, lost+found);
  `storage/dirwatch.ts IGNORED_DIRS` holds the same list for the watchers.
- Watch out (tasks): `run()` may resolve `'skipped'` (a disk-filtered run with nothing to do: nothing recorded);
  `runTask` resolves whether it succeeded, and the disk-friendly `piggyback` marks a disk done only then; after a
  failed run there, a woken disk (playback start, watcher scan, the 5-minute power-state check) doesn't run that task
  again for 30 min, doubling up to its interval (`tasks.piggybackRetryMinutes`, in memory); an admin's "run postponed
  work now" (`piggyback(key)` without `woken`) doesn't wait. "Scan all
  libraries" fails naming each library's `missed` folders; a failed scheduled run of a task with `retryMinutes` (scan:
  30) is due again at `retryAt` (KV `task:<id>`, hidden from the API), doubling with each failure in a row (`failures`)
  until the interval comes sooner. With a disk filter it scans only the folders on awake disks (`rootFilter`), so a
  library on several disks goes one disk at a time. The scheduled scan waits for a running CPU-heavy task only until it
  is twice its interval overdue (or never ran). Tests: `scan-offline-roots.test.ts`, `scan-results.test.ts`,
  `scan-stalls.test.ts`, `scan-scheduler.test.ts`.
- Watch out (data): a symlinked folder whose target answers with an error (a dead FUSE or rclone mount) is unreadable,
  not empty; only ENOENT counts as gone. Two libraries of the same kind of files (video, audio, pictures) can't share
  a folder (`routes/library.ts folderClash`): their scans would take each other's files. Tests:
  `scan-offline-roots.test.ts`, `library-folders.test.ts`.

### Transcoding entries (`server/src/services/gpuSelect.ts`)
- Does: Basic/Advanced GPU selection: entry conditions, device keys (PCI address → current render node / adapter index), per-entry and per-GPU limits, load balancing, the fallback chain a TranscodeJob walks (`buildChain`), and the running-job registry (`jobLoad`, GET /admin/transcoding/load).
- Uses: detect report methods (`deviceKey` from hwdetect `deviceKeyOf`), `maxEncoderSessions` for GPU session limits.
- Watch out: everything but `jobLoad` is pure (test/gpu-select.test.ts). TranscodeJob registers in `jobLoad` while its ffmpeg runs and removes itself on exit/stop; a job only moves to an entry that produces the same codec once segments were served.

### ffmpeg pipelines and hardware detection (`server/src/services/hwaccel.ts`, `hwdetect.ts`)
- Does: hwaccel.ts builds every video ffmpeg command (device args, full GPU / hybrid / software filter chains, encoders, GPU subtitle overlay); hwdetect.ts runs real 2 s test transcodes with those same builders and writes the detect report that steers playback.
- Watch out: QSV's `hwmap=derive_device=qsv` makes a second QSV device; overlay_qsv refuses frames from two devices, so QSV maps into `qs` with plain `hwmap`: always over DXVA2, over D3D11 / VA-API only with a GPU overlay. Only Intel HD 630 over DXVA2 is checked on real hardware; other paths are pinned by unit tests only. An ffmpeg exit code of 0 does not prove an overlay drew anything: check pixels.

### Remote transcoding workers (`server/src/services/workers/`, `server/src/worker/`, `routes/workers.ts`)
- Does: pairing keys, worker connections and RemoteProcess (registry.ts); command rewrite to HTTP input/PUT output and the worker's command check (protocol.ts); the `vibe worker` program (worker/main.ts, worker/mode.ts picks its own data folder before config loads). See docs/REMOTE_TRANSCODING.md.
- Watch out: worker entries are only chosen for `remoteEligible` jobs (local file, VOD, no text-subtitle file); the job builds the command with the worker's detect report (`workerCaps`). Uploads are read in full before writing (ffmpeg closes without waiting for the answer).

### Playback (`server/src/services/playback.ts`)
- Does: playback decision (direct / remux / transcode), sessions, `PlaybackInfo`.
- Owns data: `play_history` rows for live plays (a row per session, at start) and for the app's songs played from a file
  (`recordFilePlay`, method `file`, from the stop report on POST `/items/:id/progress` in `routes/library.ts`; emits
  `playback.file` for scrobblers and Your DJ, never `playback.start`/`stop`, so no webhooks / Home Assistant / Now playing).
  Subsonic scrobbles add the same (`recordSubsonicPlay`, method and platform `subsonic`; a scrobble sent again adds nothing).
- Watch out: songs keep no resume position, so `items.ts songPlays` remembers each song's last report in memory to count a
  play again; time paused is not listened (`scrobble.ts listenedMs`, `PlaySession.pausedMs`). Test: `music-plays.test.ts`.
- Uses: `playerPrefs.pickAudio` (primary, secondary, 'original' via `items.originalLanguageOf`), `skipSegments.markersForPlayback`.
- Watch out: the plan cache key includes the audio-language prefs; add any new decision input to it.
- Watch out: `transcoding.maxConcurrent` is checked against `encoderLoad()`: session transcodes plus every encoder
  registered with `countEncoders` (converted downloads, DLNA / Play To conversions, live re-encodes). A new kind of
  encoder registers there. Test: `instant-play.test.ts`, `livetv-followups.test.ts`.
- Watch out: `DeviceProfile.maxOutputHeight` (phones and tablets: screen height rounded up to 720/1080/1440/2160, left out
  during AirPlay and in Expo Go) caps transcode output only, as a 16:9 box (`outputMaxHeight`); `decide()` ignores it.
- Watch out: progress reports may carry `stalls` / `stallMs` (the app's stalls this session); `PlaySession.stalls` keeps
  them, session details add "Player stalled …" to the stream reasons, and `stopSession` logs them. A stall is never a
  pause: pause webhooks, Home Assistant and Trakt must only see the viewer's own pauses. Test: `playback-diag.test.ts`.

### Skip segments & parental guide (`server/src/services/skipSegments.ts`)
- Does: IntroDB / AniSkip lookups merged under local markers; admin marker submission (+ IntroDB upload); parental guide card data.
- Owns data: writes `items.markers` only on an admin submission (`source: 'user'`); crowd answers live in `metadata_cache`.
- Side effects: outbound HTTP to api.introdb.app / api.aniskip.com / the admin's guide URL, only when enabled in `ServerSettings.skipSegments`.
- Routes: `server/src/routes/extras.ts` (`/items/:id/markers`, `/items/:id/parental-guide`, `/items/:id/subtitles/autosync`).
- Watch out: IntroDB wants the **series** IMDb id for episodes; AniSkip needs a MAL id (NFO `<uniqueid type="mal">`).
  Crowd answers use the metadata cache TTL (admin setting, default a week). `introdetect.ts` keeps `source: 'user'` markers even
  on a forced re-scan and re-reads markers before writing. The parental-guide URL is admin-set and fetched without following
  redirects (admin-trusted; it is not checked against private addresses). IntroDB submissions are one un-retried POST.
- Watch out: `introdetect.ts` remembers each episode it compared in `recognition_checks` (source `intro-detect`, ref = file
  mtime and the season's episode count), found or not: the daily task skips it until either changes. Test: `intro-detect.test.ts`.

### Tracking & ratings (`server/src/services/tracking.ts`, `trakt.ts`, `simkl.ts`, `mdblist.ts`, `episodeRatings.ts`)
- Does: two-way Trakt / SIMKL (scrobble + push of plays, My List, ratings; pull imports), Trakt comments, MDBList ratings and
  list rows, episode ratings grid. Routes in `routes/extras.ts`; tasks `tracking-sync` (6 h) and `mdblist-ratings` (daily) in `tasks.ts`.
- Owns data: `trakt_accounts` (+ `pull` and `push`, both off until the viewer turns them on; `last_pull*`), `simkl_accounts`; writes `user_data` / `watchlist` only through `tracking.ts`.
- Watch out: imports write the database directly (never via setPlayed / setWatchlist / setRating) so they aren't pushed back;
  pushes listen to `items.played`, `watchlist.changed`, `rating.changed` (emitted in `items.ts`). Imports only add.
  `buildHome` is synchronous, so MDBList rows read a 6 h in-memory cache that loads in the background (first load shows nothing).
  Studio logos are written to `items.extra.companies` by `metadata/index.ts applyMeta`; rating posters are computed in
  `rowToItem` (only when a screen uses them) and registered as images; `images.ts` logs remote-image failures by host only.

### Bring your own sources (`server/src/services/sources.ts`, `routes/sources.ts`, `plugins.ts` ctx.sources)
- Does: plugin stream / catalog / resolver providers; per-user tokens; the play proxy; speed test; keyword auto-play.
- Key files: `services/sources.ts` (registry, permission, tokens, sorting), `routes/sources.ts` (API + proxy),
  `plugins/sdk/index.d.ts` (contract), example `plugins/examples/external-mediaserver`.
  Web: `components/Sources.tsx` (picker, Discover rows, `/watch/source` player); mobile: `screens/detail/Sources.tsx`, `app/source-player.tsx`.
- Owns data: `users.allow_external_sources`; tokens are in memory (lost on restart, 6 h TTL).
- Watch out: never return a provider's URL or headers to a client. Remote URLs must go through `safeFetch`; only providers
  that set `allowPrivateUrls` (admin's own servers) may reach the LAN. Never build a RegExp from user input (auto-play words
  are plain text). Plugin unload calls `unregisterSources`.

### Subtitles (`server/src/services/subtitles.ts`, `autosync.ts`, `subtitleProviders/`, `subocr/`)
- Does: extraction/conversion and serving of tracks; online search/download; AutoSync (`autosync.ts`, pure alignment + route glue);
  OCR of bitmap tracks (PGS/VobSub/DVB) into text tracks with Tesseract (`subocr/`).
- OCR key files: `subocr/image.ts` (pure: PGM stream, text blocks, crops), `subocr/text.ts` (pure: Tesseract language
  choice, OCR clean-up, cues, SRT), `subocr/engine.ts` (ffmpeg sub2video → PGM pipe, Tesseract batches, `EventCollector`),
  `subocr/queue.ts` (jobs in `subtitle_ocr_jobs`, pipeline, runner), `routes/subtitleOcr.ts` (admin API). Task
  `subtitle-ocr` (off unless `ServerSettings.subtitles.ocr.scheduled`; a disk task). Web: `admin/SubtitleSettings.tsx`
  (settings + queue), `components/OcrSubtitleOffer.tsx` (per title, in the subtitle search). Tests: `server/test/subtitle-ocr.test.ts`.
- Owns data: OCR results are saved like downloads (`subtitle_downloads`, provider `ocr`, file id `s<stream index>`, title in
  `release`); `downloadedSubs` turns them into tracks with `ocrOf`. `subtitleTrackList(…, { preferOcr })` leaves a bitmap
  track with a text copy out of `burnIn` (setting `subtitles.ocr.preferOverBurnIn`, default on).
- Watch out: DLNA / Play To WebVTT (`playback.ts subtitleVtt`) is `extractSubtitle(…, 'vtt')`: one cache, one run per
  track. An IPTV film's tracks are read with `remoteInputArgs` and a 20 s read timeout.
- Watch out: AutoSync runs on the request thread (~0.3–0.6 s for a film); see docs/backlog.md. Tesseract is optional and
  comes only from `VIBE_TESSERACT` or the PATH (never a web setting). Don't touch the transcoder for OCR: burn-in itself is unchanged.

### Watch together (`server/src/services/syncplay.ts`, `web/src/player/syncplay.ts`, `apps/mobile/src/state/syncplay.tsx`)
- Does: rooms over the WebSocket; ping/pong clock offset, buffering wait (room `waiting`), drift correction by rate.
- Key files: `shared/src/syncClock.ts` (synced copies: offset, expected position, drift bands) — test `server/test/syncplay.test.ts`.
- Watch out: rooms are in memory only. Buffering is tracked per socket (a user may have two devices); a hold is released
  after 15 s at most. Rooms play at 1× (the speed control is off while in one); drift goes through `setRate`, which both
  players apply on top of the chosen speed. Own commands update the local room clock at once (no drift yank before the echo).

### Web player (`web/src/player/`)
- Key files: `VideoPlayer.tsx` (the player), `subtitles/SubtitleOverlay.tsx` + `textRenderer.ts` (our own subtitle renderer),
  `subtitles/prepare.ts` (SDH, the text filter and AutoSync map applied to parsed cues), `SegmentTools.tsx` (parental guide card, admin segment marking),
  `subtitleStyle.ts` (style presets / preview), `PlayerExtras.tsx` (episodes drawer, pause overlay, clock, post-play, letterbox
  hook), `letterbox.ts` (picture modes, black-bar detection; test `web/test/letterbox.test.ts`). TV ambient mode: `tv/Ambient.tsx`
  (mounted in `components/Layout.tsx`); focus trailers: `components/Cards.tsx` PosterCard `focusTrailer`. Spoiler blur: `components/Cards.tsx`, `pages/Home.tsx`, `pages/ItemDetail.tsx`
  (CSS in `styles/player.css`).
- Watch out: libass (ASS via WASM) only takes a constant offset, so AutoSync's rate/group fixes apply in text mode only.
- Watch out: hls.js loads on demand through `engine.ts loadHls` (`loadOnce`): a failed download is forgotten and tried again;
  never keep a bare `import()` promise for it.
- Watch out (Auto quality's seamless switch, `VideoPlayer.tsx seamlessRestart`): until React moves the media listeners to
  the new `<video>`, the old one still sends pause/timeupdate, so every listener checks `shown()`, and the swap sets
  `paused` itself. Its streams fail through `streamFailedRef`, like start()'s (transcode fallback, reconnect).
- Watch out: the warm-up and the player pick the audio track with the same `warmupCore.ts preferredAudioIndex` (server
  codes are 3 letters, 'ger' for 'de'); the server adopts a warm job only for the same audio index.

### Live TV playback (`server/src/services/livetv/livetv.ts playChannelOn`, `transcoder.ts` live mode, `web/src/player/LivePlayer.tsx`)
- Does: tuner and proxied channels become a shared HLS job per channel (remux, or re-encode for TV browsers and Apple
  apps); viewers of the same channel and kind share it. One info line per channel started (`→ live "<channel>"`, how,
  encoder); the job warns by channel name when it makes < 0.9 s of video per second over 2 minutes (`liveTiming.rateWindowMs`).
- Watch out: live segments are a constant `min(2, segmentSeconds)` for encoded, copied and radio channels: no 1-s ramp
  and no `-hls_init_time` (the ramp changed EXT-X-TARGETDURATION from 1 to 4 and AVPlayer froze about 8 s after tuning).
  Players get the job's own playlist (`TranscodeJob.liveSync` / `livePlaylist`), never ffmpeg's `ff.m3u8`: TARGETDURATION
  is pinned per job and never lowered (RFC 8216); MEDIA-SEQUENCE comes from a per-job counter; a restarted run gets
  EXT-X-DISCONTINUITY, counted in DISCONTINUITY-SEQUENCE as it scrolls off; the window keeps at least 16 entries and
  3 × TD but at most 24 (`LIVE_LIST_MAX`; ffmpeg lists 24 itself, `-hls_list_size 24` + `-hls_delete_threshold 9`, so
  the job never lists a segment ffmpeg has taken off its own list: ffmpeg also deletes by duration, and one long segment
  leaving its list used to delete most of the rest at once), and lists only segments whose files exist. It carries
  `#EXT-X-START:TIME-OFFSET=-12` (at least 3 × TD, `LIVE_START_BEHIND_SECONDS`): players start 3 × TD back by default,
  only 6 s with 2-s segments, and viewers joining a running channel need the 12 s 1.0.24 gave them (L29); a cold first
  playlist is shorter, so they start at its first segment. The first playlist (`waitForPlaylist(…, 2 × segmentSeconds)`) waits for two
  segments and 4 s of media (about 3.8 s for an encode, 7.6 s for a copy with 4-s keyframes; one segment at the 30-s
  limit). `sweepLiveSegments` removes earlier runs' files; a segment older than the playlist is a 404 at once
  (`liveSegmentGone`). A CPU encode of a channel of unknown height is not upscaled (`heightIsLimit`); GPU chains still
  are. In ABR, a left rendition stops about 2 segments after the new one has served 2 (`renditionIdleSeconds` is the
  upper limit). Tests: `live-hls-playlist.test.ts`, `live-hls-route.test.ts`, `live-hls-ffmpeg.test.ts` (real ffmpeg),
  `live-hls-abr-switch.test.ts`.
- Watch out: a browser player sits a few seconds behind the newest segment, and every late segment stalls it. After a
  stall `LivePlayer` holds until 8 s are buffered (`holdLiveStall`, max 12 s), and not again until the picture has moved,
  so `watchStall` still reconnects a dead stream. Test a change with a real cold start, not a channel already running
  (that one starts 12 s back and looks fine).
- Watch out: during a hold the `<video>` is paused but the viewer is watching: anything that reads `video.paused` as
  "the viewer paused" must also check the hold (`heldPaused()` in LivePlayer; `data-live-hold` on the element for the TV
  remote's Play/Pause keys in `tv/spatial.ts`). Those keys are ignored unless trusted: test them with real key events
  (Playwright CDP `Input.dispatchKeyEvent`, keyCode 415 Play / 19 Pause), not `dispatchEvent`.

### Movie scanning (`server/src/services/scanner.ts scanMovies`, names `parser.ts`)
- Does: a movie in its own folder is keyed by the folder path (item id = `stableId(lib, 'movie', key)`); one in a shared
  folder by "title|year". Its own folder's poster/fanart/logo/movie.nfo are read only for own folders (`movieLocal`).
- Watch out: folder names go through `parseMovieName(name, { folder: true })` (no extension stripping: "Vol. 2 (2017)"
  lost its year before 1.0.15). A change that moves a movie's key changes its id: `carryOverRekeyed` moves the old
  item's rows (`ITEM_ROWS`) to the new one once the old has no file left. Test: `movie-folder-dots.test.ts`.
- Watch out (ids): episodes, seasons, shows and tracks re-keyed by a scan go the same way (`ctx.rekeyed`), and a file
  moved or renamed (same size and time, or same size and name) takes its item's rows along (`carryOverMovedFiles`). A
  new table that refers to items goes in `ITEM_ROWS` or on the rebuilt list in `scanner-renames.test.ts`, which fails
  otherwise. A show split across library folders keeps the key of its folder in the earliest root, also in partial
  and one-disk scans (`ctx.kept`).
- Watch out (names): of two years in a row the first is the title's ("Blade Runner 2049 2017"); "Show - 12 [1080p]"
  is absolute episode 12 (anime), but "Show - 2019" is not an episode. Test: `parser.test.ts`.

### Metadata retries (`server/src/services/metadata/index.ts`, task `missing-metadata` every 6 h)
- Does: a fetch runs once per title (`providers_fetched_at`); the task asks again for what never arrived, after a day
  then doubling to a month (`retryDelayMs`): `retryMissingMetadata` (movies/shows without a TMDB match or poster,
  counter `extra.metaRetries`) and `retryMissingMusicArt` (artists/albums without a poster, only the providers that give
  that type artwork plus MusicBrainz for an artist without its id, oldest first, at most 1000 or 30 min a run
  (`musicArtRetryLimits`), counter `extra.artRetries` written in SQL, cached answers skipped via `http.ts askedAgain`).
- Watch out: a provider added in an update reaches already-fetched titles only through these retries (or Refresh all
  metadata). An album-artist tag naming several artists ("A; B", split by `music/credits.ts splitArtistString`)
  borrows the first artist's poster from the same library (`builtin.ts borrowFirstArtistPoster`, marked
  `provider_meta.borrowedPoster`): any provider's own picture replaces it, and the retry keeps asking. Nothing is
  searched online by a split name (a Deezer "Simon" must never stand in for "Simon and Garfunkel").
  Test: `music-art-retry.test.ts`.
- Watch out: episodes TMDB doesn't list are asked again after a day (`extra.metaAskedAt`), not on every scan. A 429
  or 503 holds back every request to that service (`http.ts gate`); TMDB calls take 30 ms slots (`tmdb.ts call`).
  Tests: `metadata-retry.test.ts`, `provider-rate-limit.test.ts`.

### Music player extras (web `web/src/player/`, app `apps/mobile/src/state/music.tsx`)
- EQ: `eq.ts` (bands, presets, per-device storage; test `web/test/eq.test.ts`) + `EqPanel.tsx`, wired in `musicOutput.ts`. Web/TV only.
- Normal / DJ mix switch: `NowPlayingScreen.tsx` (web), `app/music.tsx` (app); the mix itself is `djEngine.ts` / `state/dj.tsx`.
- Explicit badge: `utils/explicit.ts` + `components/ExplicitBadge.tsx` (web and app). Advisory comes from tags
  (`server/src/services/music/tags.ts parseAdvisory`, MP4 `rtng`) and Deezer (`metadata/providers/deezer.ts`,
  `builtin.ts applyTrackAdvisories`); `MUSIC_TAG_VERSION` in `scanner.ts` re-reads tags once. CarPlay/Android Auto get
  `explicit` on nodes and now-playing (`modules/mediamax-car`).
- Radio stations in the music player: `player/station.ts` (web and app) turns a radio `Channel` into a `station` queue item
  (id `livech:<id>`) played via `POST /livetv/channels/:id/play {forceHls:true}`; no seeking, a LIVE pill instead.
  Car: `src/car/tree.ts` `music:radio` / `tab:radio`, `CarMediaType 'station'`.
- App radio and random play: `app/radio.tsx` + `src/player/radioOptions.ts` (seed / genre / mood / beat / decade → `DjMixRequest`,
  moods use `energyMin`/`energyMax` percentiles: `dj/mix.ts energyBand`), `state/music.tsx startRadio` / `playRandom` (`radio` state;
  random play is plain, no blends). Entry points: Now Playing chip, `MusicDetail.tsx` album/artist buttons, `app/library/[id].tsx`.
- App transitions (`src/player/automix.ts`): `PHONE_CAPS` (all effects on), `fxGains` distinct shapes per style, `varyFx` per-pair
  variety, `dropOutOnBeat` (a drop-out off the beat → short plain fade; Automix and `state/dj.tsx`), `previousAction` (Previous measured
  from where a mixed-in track started), `GLIDE_MIN_*` (few rate changes). On the beat: `state/music.tsx` checks the phase
  `PHASE_CHECK_MS` after the blend's cue lands (`BlendRunner.checkPhase`): ≤ `PHASE_NUDGE_MAX_MS` nudge, else re-cue at `inPosFor`
  aiming ahead by the last seek's time (`MAX_RECUES`), else `hurry` (a 2 s plain fade). Watch out: expo-audio's iOS `seekTo(s)` lands
  anywhere near `s` (AVPlayer's default tolerance); every mix cue goes through `seekExact` (tests/automix.test.mjs lists the other seeks).
  iOS: `apps/mobile/patches/expo-audio+*.patch` keeps `setPlaybackRate` from re-assigning the pitch algorithm (dropouts).
  Now Playing on phones scrolls as a whole; its panel is a full screen tall (`app/music.tsx panelH`). Tests: `tests/automix.test.mjs`.
- App song menu: `src/components/SongMenu.tsx` (+ `SongMenuButton`, the ⋮ on a row) on album / playlist rows (`MusicDetail.tsx`, with
  Move up / down on reorderable playlists), search songs, an artist's Appears on, and Now Playing's More chip. Its actions are
  `src/player/songActions.ts` (tests `tests/song-menu.test.mjs`). Play next / Add to queue start the song when nothing would
  play it (`startsNow`: nothing loaded, a live station, a queue that ran out). Play next goes after the song fading in during a
  crossfade (`upNextAt`); Add to queue after earlier additions (`addToQueueAt`, `addedRef` in `music.tsx`, cleared by `playQueue`),
  which a Your DJ switch keeps (`yourDj.ts switchQueue`). Watch out: iOS shows no second sheet while one is closing, so Add to
  playlist opens from the menu's `onDismiss` there (`OptionSheet onDismiss`, iOS only).
- Damaged tracks: `server/src/services/damaged.ts` + `routes/damaged.ts` (`POST/GET /items/:id/damaged`, admin `GET /damaged`,
  `POST /damaged/scan|dismiss|delete`; table `damaged_reports`). Delete removes files only inside the item's library folders.
  One-tap Report on Now Playing, tap again to cancel (`DELETE /items/:id/damaged`; app `app/music.tsx`, web `components/ReportDamagedButton.tsx`; reason `reported`); admin pages
  app `app/admin/damaged.tsx`, web `web/src/admin/Damaged.tsx` (`/admin/damaged`). Test: `server/test/damaged.test.ts`.
- Live TV copy or re-encode: `livetv.ts playChannelOn`. Tuner channels (HDHomeRun and the tuner backends, `isBroadcastSource`) are
  re-encoded to progressive H.264 for TV browsers (`reencode: 'broadcast'`) and, without asking, for the iPhone/iPad/Apple TV apps:
  the signed-in device's platform `ios`/`tvos`, because Apple's player decodes neither MPEG-2 nor interlaced video. Radio is never
  re-encoded. Test: `livetv-followups.test.ts`.
- Per-profile channel order: `GET/PUT /livetv/channel-order` (`livetv.ts channelOrder`), `components/ArrangeChannels.tsx`,
  `app/live/arrange.tsx`; test `server/test/livetv-channel-order.test.ts`.

### Music recognition (`server/src/services/music/`, `dj/`)
- Does: radio, Endless, Play as mix, Your DJ and Made for you stay in one kind of music and keep Christmas songs for when they are asked for.
- Key files: `genres.ts` (canonical style vocabulary, families, related families), `occasion.ts` (Christmas recognition from title and tags,
  album rule, `items.occasion` override: `christmas` / `none` / automatic), `similarity.ts` (style profiles, widening ladder),
  `featureMap.ts` (per-track style, family and `christmas`), `dj/mix.ts` (`buildMix` radio and mix mode, `orderTracks` style runs),
  `dj/session.ts` (Your DJ: club sets via `Sess.set` / `lanesFor` / `startingSet`, "Switch it up" lanes, Christmas chip), `madeForYou.ts` (Christmas Mix, no carols in the others).
- Watch out: a JSON id list joined to items must be `json_each(?) j CROSS JOIN items i ON i.id = j.value`. With a plain JOIN
  SQLite may walk the whole list for every track (Your DJ's New music froze the server 4–5 s per top-up). Enforced by
  `server/test/sql-json-joins.test.ts`; Your DJ speed on 50,000 tracks: `mix-scale.test.ts`.
- Song recognition: `recognise.ts` (`recognise-music` task: AcoustID identification of tracks without a recording MBID,
  then per-song tags from `recordingTags.ts` (MusicBrainz, ListenBrainz, Last.fm) into `track_genres`, `recognitionStatus()`),
  `artistSimilarity.ts` (ListenBrainz labs similar artists → `artist_similarity`), `trackGenres.ts` (`resolveTrackStyles`
  blends own / album / artist / online tags; locked genres are exclusive). Settings: `MusicSettings.recognition`, shown and
  run from `web/src/admin/MusicIdentification.tsx` via `GET/PUT /admin/music` and `POST /tasks/recognise-music/run`.
  Test: `server/test/recognise-music.test.ts`.
- Sound and learned styles: `dj/sound.ts` (58-number sound vector from excerpts, `SOUND_VERSION`), `dj/soundAnalysis.ts` (measuring
  during DJ analysis, back-fill of `SOUND_BACKFILL_PER_RUN` per run, `track_sound`, `soundStatus()`), `music/learner.ts` (k-NN
  `buildModel`, `evaluate`, `learnStyles`, run at the end of the `dj-analysis` task), `music/learnerState.ts` (`getLearnerState()`,
  kept in settings), predictions in `track_genres` with source `learned`. Tests: `sound-features`, `sound-analysis`,
  `sound-similarity`, `learner` in `server/test/`.
- Evaluate: `MEDIAMAX_DATA=<copy of a data folder> node --import tsx server/scripts/music-eval.ts [--user <name>] [--seeds 20]` prints which source
  decides each track's family (own, online, album, artist, learned, none) without and with online tags, the learner's held-out accuracy, then per-seed
  same-family shares and Christmas picks; exits non-zero when a non-Christmas seed picks a carol. Test: `server/test/music-recognition.test.ts`.
- New listeners (`music/fresh.ts`: no liked songs and < 10 real plays in 90 days): `freshTracks` scores every song by how
  lately it was added and released (track / album release date, else its year). `publish.ts` uses `starterMixes` /
  `starterDiscover` (madeForYou.ts) whenever `mixNeedsHistory` / `discoverNeedsHistory`, and `activeUserIds` also takes new
  listeners with music seen in 60 days. Your DJ (`dj/session.ts`): `Sess.newListener` opens with and alternates a
  "New music" segment (kind `recent`, `freshMusic`), and `startingProfile` falls back to the freshest songs' style.
  Tests: `made-for-you.test.ts`, `made-for-you-task.test.ts`, `your-dj.test.ts`.
- Watch out: never rewrite displayed genres or files; the style and family are derived. Clients send `anchorIds` and `mode` on top-ups.

### Playlist kinds (`server/src/services/items.ts`, `shared/src/types.ts PlaylistKind`)
- Does: every playlist holds one kind: `music`, `podcasts`, `audiobooks` or `video` (other media), in `items.playlist_kind`
  (`playlistKindOf(type)` maps item types). Set on create (`kind` in the body, else the items' majority:
  `playlistKindForItems`); an empty playlist with none takes the kind of what is added first (`addToContainer`); Made
  for you / Liked Songs are `music`; smart playlists from their `type is` rules, else their first matches
  (`smartPlaylistKind`, worked out lazily for old ones in `listContainers`). Migration backfills plain playlists by member majority.
- API: `GET /playlists?kind=` (empty kind-less playlists match every kind), `POST /playlists {kind}`; `POST /playlists/:id/items`
  and Subsonic adds go through `assertPlaylistTakes` (400 on another kind). Subsonic `getPlaylists` lists music only; so
  does the car tree. Clients: web `pages/Containers.tsx` (a tab per kind, `?kind=`), `ItemModals.tsx AddToContainerModal`
  (offers the items' kind only); app `AddToPlaylistSheet` (`kind` prop), Library tab rows and `browse/[kind].tsx` chips
  (`utils/playlist.ts groupByKind`). Test: `server/test/playlist-kinds.test.ts`.
- Watch out: imports (Plex/Emby, playlist import) call `addToContainer` directly and are never refused; only user-facing adds are.

`server/src/services/playlistImport/`, `routes/playlistImport.ts`, `web/src/pages/PlaylistImport.tsx`)
- Key files: `signin.ts` (in-memory sessions, 30 min; Spotify / Tidal PKCE redirects, Google and Plex device codes), `spotify.ts`
  `tidal.ts` `google.ts` `youtube.ts` `deezer.ts` `plex.ts` (one reader per source, all yield `SourcePlaylistData`), `links.ts` and
  `files.ts` (link and export-file parsers), `normalise.ts` + `match.ts` (title / artist cleaning, one in-memory index per job,
  confident vs "check" notes), `index.ts` (the job: caps, progress, re-import top-up, CSV), `store.ts` (the last result in kv, per-playlist
  add records). Settings under `playlistImport` (admin tab `playlistImport` in `web/src/admin/ServerSettings.tsx`); help in
  `server/help/watching/playlist-import.md` and the *Playlist import* section of `admin/admin-import.md`.
- Watch out: tokens are never stored (memory only); matching only sees libraries the user can access; a media-URL token reaches the
  CSV route only; the redirect callback has no MediaMax sign-in (state + cookie prove the browser).
- Tests: `server/test/playlist-import-{files,job,links,match,signin,store}.test.ts`.

### Mobile/TV app (`apps/mobile/`)
- Key files: `src/player/VideoPlayerScreen.tsx` (player, own VTT overlay; speed / fit / rotation lock / episodes sheet / pause
  overlay / clock), `src/player/PlayerGestures.tsx` (brightness + volume swipes, expo-brightness), `src/player/ParentalGuide.tsx`,
  `src/player/ExternalPlayerScreen.tsx` + `modules/mediamax-media/.../ExternalPlayer.kt` (subtitle extras, auto-next), `app/settings/playback.tsx`,
  `src/components/MediaCard.tsx` + `Row.tsx` (spoiler blur), `src/screens/detail/ShowDetail.tsx`.
- Tab bar on every screen (phones and tablets): `src/components/NavBar.tsx` draws the bar (or the side rail when
  `railMode`) and the mini player over the root Stack in `app/_layout.tsx`; `src/components/TabBar.tsx` is the TV bar only
  and `TabsBridge` (`src/state/tabsBridge.ts`) hands the tab navigator's state to it. Which screens show it: `src/utils/chrome.ts`
  (`bottomChrome`; `appStack` unwraps expo-router's `__root` route, so read the route list through it, never
  `useRootNavigationState().routes` directly). A tab pressed from a screen above the tabs uses `router.dismissTo`, so no
  second tab navigator is pushed (`navigate`/`push`/`replace` of `/(tabs)/x` from a stack screen does that). Stack screens
  keep their last rows above the bar with `useStackBottomSpace(base)` (`src/utils/stackSpace.ts`). Now Playing opens with
  `src/utils/nav.ts openNowPlaying` (pops back to it when it is already open). Tests: `tests/chrome.test.mjs`.
- DJ setup (`app/dj.tsx`): prebuilt sets, music types, eras, moods and tempo chips come from `src/player/djPresets.ts`
  (pure; `tests/dj-presets.test.mjs`). Music types map the library's own tags (the server matches genres by exact name);
  tempo chips are bounded windows because the server also accepts half and double tempo. `dj.start` (`src/state/dj.tsx`)
  never rejects: pass `fallback` for the request to try when nothing matches, and read `{ ok, relaxed }`.
- Foldables (iPhone Duo: inner ≈669×951 pt, outer 466×678 pt): size classes in `src/theme/sizeClass.ts`; the player's book and
  tabletop layouts in `src/player/playerLayout.ts foldLayout` (flat on iOS below 600 pt, the outer display in tent pose);
  `scripts/release-ios.sh` refuses an iOS SDK older than 27.1 (older builds are letterboxed on the inner display).
- Downloads: `src/state/downloads.tsx` (queue; every transfer passes `smartDownloads.ts canTransfer`), device settings `SmartSettings`
  (`wifiOnly` default on). Settings → Download over sets `wifiOnly` for all downloads, music and video (`app/(tabs)/settings.tsx`;
  also the Wi-Fi toggle in `app/settings/downloads.tsx`); `setSmart` copies it onto this device's smart rules.
  A paused transfer with no resume data (iOS: converted downloads, which the server ends only when ffmpeg exits 0) restarts from 0.
- Songs kept ready: `src/state/songCache.ts` (`useSongCache`, called by `MusicProvider`) saves the next N queue tracks
  (`src/player/keepReady.ts keepReadyIds`; Settings → Songs kept ready, 0-20, default 5, stored under `vibe.music.keepReady`,
  read through `useKeepReadySetting`) one at a time from `/stream/download/:itemId` into `Paths.cache/keep-ready/<id>.<ext>`,
  on any network, only when `caps.downloads`. A HEAD first gives the container (`containerFromDisposition`); one not in
  `audioDeviceProfile().containers` isn't fetched and that song streams. Play order in `music.tsx` (main load and
  `preloadStandby`): download → kept file → stream. A song from a file has no server session: `filePlayRef` holds its id
  and `report('stopped')` sends POST `/items/:id/progress` with `listenedMs` / `endedAt` (`src/state/filePlayReports.ts`;
  a report that finds no connection is kept per server+account and sent again; pure part `src/player/filePlays.ts`), where
  the server adds the history row (`playback.ts recordFilePlay`, method `file`) and emits `playback.file` (Last.fm /
  ListenBrainz in `scrobble.ts`, Your DJ credit in `dj/session.ts`). Watch out: the folder is emptied at every app start; files leave once outside the
  window (the song playing and the standby stay); a download stops when its song leaves the window; none below 1 GB free.
- Downloaded albums and playlists: Download all (`src/screens/detail/MusicDetail.tsx downloadAll`) also remembers the list
  (`src/state/downloadedLists.ts rememberList`, device key `vibe.downloads.lists.<server>.<user>`; pure part
  `src/utils/savedLists.ts`). Downloads (`app/(tabs)/downloads.tsx`) shows "Albums and playlists" first: each plays its
  downloaded songs in the list's order with no connection; its bin removes those songs and forgets the list. A list shows
  while one of its songs is downloaded. Online, any downloaded song already plays from the phone (`music.tsx`).
- Car (CarPlay / Android Auto): `src/car/CarBridge.tsx` (commands, now playing) + `src/car/tree.ts` (lists) +
  `modules/mediamax-car` (Swift `CarPlayController.swift`, Kotlin `MediaMaxCarService.kt`). Music tab: Shuffle all, Liked,
  Playlists, Artists, Albums, Songs, Song radio (recently played → `radio:<id>` → `PlayRequest` kind `radio`), Downloads
  (`downloadedSongs` from `useDownloads`; lists and plays with no request, also at root when the server can't be reached),
  Radio stations. A song's Now Playing buttons (`track` on `CarNowPlaying`): Mix it up (Your DJ: `djSwitch`, else shuffle),
  Start radio, Report damaged (`reported`; read with `damagedState`, a tap toggles). Watch out: Swift/Kotlin only compile
  in CI (iPhone simulator / Android jobs); command names must match in all three (`tests/car-buttons.test.mjs`).
- Auto quality (`src/player/bandwidth.ts`, `stallAbr.ts`, wired in `VideoPlayerScreen.tsx`): the bandwidth estimate is kept
  per server and network (`${baseUrl}|wifi` / `|cell`), 10 min in memory and AsyncStorage `mm.bandwidth` (8 newest);
  `measureBandwidth(api, { force: true })` probes again. RN fetch timings include connecting and the first byte, so the
  app always tries the larger request (don't copy the web's "slow warm-up = slow link" rule). A failed probe gives an
  older figure for the same network, else null (null = unlimited to the server). Step-down applies to Auto with
  adaptiveMode `restart` only: 2 stalls within 60 s or one stall open 8 s, after a 5 s grace and with a 120 s cooldown,
  then a forced probe and a reload at the same position if 0.8 × the new figure is below the stream's bitrate.
  Tests: `bandwidth-network.test.mjs`, `playback-stalls.test.mjs`, `playback-tracks.test.mjs`.
- Watch out (player events): expo-video on iOS sends `statusChange('readyToPlay')` before `playingChange(true)` when a
  stall ends, and status `loading` while stalled: never report a stall as `paused`; a pause during a stall is confirmed
  `RESUME_AFTER_STALL_MS` (2 s) after it ends. Never set `player.subtitleTrack` without `nativeTracks.ts
  sameSubtitleTrack` (the iOS setter blocks JS while a stream loads). Don't switch `load()` to `replaceAsync` without
  moving the attach bookkeeping after the swap: iOS keeps the old item playing until the new asset loads, and the promise
  resolves before the swap. A live channel that errors or hasn't played 20 s after attaching (`LIVE_START_MS`) gets one
  retry with `reencode: 'always'` (`retryLiveReencoded`), like web LivePlayer. A step-down reload calls play() only when
  the player is playing: a pause made during a stall (lock screen, AirPods out) raises no event, so load() leaves the
  native intent (AVPlayer rate / ExoPlayer playWhenReady) alone across replace(), and a step-down load gets the same 2 s
  "paused" check. Leaving the app while a stall is open reports `playing` (on TV leaving pauses the player).
- Watch out: separate npm project; types come from the synced `src/api/types.ts`.
- Watch out (Cast): iOS suspends the Cast session whenever the app is in the background; `src/cast/suspend.ts` keeps it
  (the TV plays on). Music reports name the item the player holds (`music.tsx playerItemRef`, `s.itemId`), never `currentRef`.
- Watch out (saved servers): kept by server id (`src/state/session.tsx addServer`; token `mediamax.token.<id>`, user
  `mediamax.user.<id>`). When a saved id turns up at another address (`src/api/client.ts originOf` differs), its saved sign-in
  is dropped first, so a different machine claiming the same id never receives it. Removing one asks first, saying how many
  downloads and unsent offline changes go (`app/connect.tsx`, `downloadScope.ts serverUsage`), then signs the device out there.
- Watch out (iOS / tvOS plain http): App Transport Security allows http only to IPs, one-word names and .local
  (`app.config.ts` NSAllowsLocalNetworking); `client.ts appleAllowsHttp` must match it, so .lan / .home.arpa / .ts.net names
  get no "connect over HTTP" offer there (`connect-https.test.mjs` checks both).
- Link a TV (`app/link-tv.tsx`) shows the device and where it asked from (GET `/auth/link/preview`) before approving, as the web does.

### Native player engine (`apps/mobile/modules/mediamax-player/`)
- Does: Vibe's own Android player view: ExoPlayer engine, optional libmpv engine (`VIBE_MPV=0` leaves it out), automatic
  switch to mpv when ExoPlayer can't play a file. Opt-in per device (Settings → Playback → Player engine).
- Key files: `android/src/main/.../MediaMaxPlayerView.kt` (engine host, JS events), `ExoEngine.kt`, `src/mpv/.../MpvEngine.kt`
  (+ `src/nompv/` stub), `index.ts` (JS view), `src/player/VibeEngineScreen.tsx` (screen), design notes in `docs/NATIVE_PLAYER.md`.
- Watch out: Android only (iOS has no module: `nativePlayerAvailable` is false). Media3 version must match expo-video's
  (1.9.x). libmpv is GPL-3.0 (like the bundled FFmpeg decoder). Only CI can compile it (no Android SDK on the dev PC).
  Status to JS: mpv's per-frame time-pos once a second, plus the view's 500 ms ticker while playing (`tests/native-player-status.test.mjs`).

### Platform & distribution
- Android TV Play Next: `apps/mobile/modules/mediamax-media/.../WatchNext.kt` (androidx.tvprovider) ← `src/player/watchNext.ts`
  (+ pure `watchNextEntries.ts`), called from the TV/phone Home screen after each Home load.
- App updates: server `services/updates.ts latestAppBuild` + `GET /apps/latest` (routes/system.ts); app `components/AppUpdate.tsx`.
- Releasing: merge a version bump into main (package.json, the workspaces and `server/src/config.ts` together); `.github/workflows/auto-tag.yml`
  tags `v<version>` when that tag is missing and starts `release.yml` on it (a tag pushed by a workflow starts nothing by itself).
- Release jobs: `.github/workflows/release.yml` `android-apps` (needs signing secrets), `webos` (`tv/webos-version.mjs`,
  `tv/webosbrew-manifest.mjs`). No iOS build is attached to releases: the iPhone / iPad app ships through the App Store.
  `docker` (pushes `latest`) waits for `binaries`. Minor and patch numbers stay below 100 (app build codes,
  `versionCodeOf`): auto-tag and release.yml refuse 1.0.100. A manual run won't republish a version tagged on another commit.
- Docker installer (`deploy/install.sh`): `sudo bash scripts/test-install.sh` dry-runs install and `--upgrade` for each
  proxy kind with a stand-in for docker (CI job "Installer dry run and shell checks", with ShellCheck on every .sh).
- New-episode alerts: `src/player/episodeAlerts.ts` (expo-notifications, local only) + pure `episodeAlertPlan.ts`; started in `app/_layout.tsx`.
- Smart TV apps (Samsung Tizen, LG webOS, Hisense VIDAA): `tv/build.mjs` packages `tv/shared/` (the start page). Watch out:
  `start.js candidates` tries an internet address over https only (any port typed); plain http only for a home-network
  address (`isLocal`: the phone app's `isLocalHost` rule plus .home: private, loopback, link-local and Tailscale IPs, IPv6
  private/link-local, one-word names, .local/.lan/.home/.internal/.home.arpa/.localdomain/.localhost/.ts.net) or when
  http:// is typed (`:80` without a scheme means https's own port).
- Roku (`apps/roku/`, BrightScript): signed-in API calls go through `components/tasks/ApiTask.brs` (`DiscoveryTask.brs`
  makes its own, token-free `/system/info` requests). Watch out: `tokenFor` sends the saved sign-in only to the saved server
  (`m.global.serverUrl`); background requests (`MainScene.brs onBackgroundRequest`) carry their token with the address it
  was taken for and never fall back to the current one. Roku lint (`bsc`) is not in CI: run `npm run lint` in `apps/roku`.
  `common/Utils.brs isLocalHost` (typed address without a scheme: http only on the home network) is the same rule as the
  phone's `isLocalHost` and `tv/shared/start.js isLocal`: change the three together.
- Watch out: app version comes from `VIBE_APP_VERSION` in release builds (`app.config.ts versionCodeOf`); deep links are
  `<scheme>://player/<id>`; artwork in Play Next uses public image URLs (no token leaves the app).

### Other areas (not yet mapped in detail)
`server/src/services/`: livetv/, dvr.ts, music/, dj/, ai/, arr/, metadata/, plugins.ts, syncplay.ts, smarthome/ …
`web/src/`: admin/, pages/, components/, tv/ · `plugins/` (SDK + examples) · `tv/` (Tizen/webOS packaging) · `docker/`, `packaging/`.

## Change -> retest
| If you change... | Also check... | Tests to run |
|---|---|---|
| `server/src/services/hwaccel.ts` | Admin → Transcoding → Re-run detection on a real GPU; remote worker command check (filter allow-list in `workers/protocol.ts`) | `server/test/hwaccel.test.ts`, `gpu-burn-in.test.ts`, `remote-workers.test.ts`, `gpu-select.test.ts` |
| `shared/src/playerPrefs.ts` | run sync-types; web + mobile players' track choice and skip | `server/test/playback-prefs.test.ts`, web + mobile test suites |
| `UserPreferences` / `SubtitleStyle` fields | `auth.ts mergePrefs` / `normalizeSubtitleStyle` / `normalizeTextFilter`, web Settings, mobile settings | `playback-prefs.test.ts`, `home-layout.test.ts`, `subtitle-filter.test.ts` |
| `shared/src/profanity.ts` | run sync-types; web `prepare.ts` / `SubtitleOverlay.tsx`, mobile `VideoPlayerScreen.tsx` | `subtitle-filter.test.ts`, `web/test/subtitle-prepare.test.ts` |
| `services/subocr/*`, `subtitleTrackList` | the ffmpeg command on a real file (test needs `tesseract`), burn-in list in PlaybackInfo | `server/test/subtitle-ocr.test.ts` |
| `sources.ts` / `routes/sources.ts` / plugin ctx | permission, token binding, SSRF guard on the proxy | `server/test/sources.test.ts` |
| `trakt.ts` / `simkl.ts` / `tracking.ts` | the push listeners never fire on imports; My List / ratings | `server/test/tracking.test.ts` |
| `scripts/ffmpeg.json` (bundled ffmpeg) | a new tag is a new release of Vibe's no-fdk-aac build (Bucifer6/jellyfin-ffmpeg, its VIBE.md: rebase onto Jellyfin's tag, run its "Vibe release" workflow); set `tag`, `commit`, all three `sha256` and both `debian` checksums, and the Dockerfile's `FFMPEG_*` build args to match (fetch-ffmpeg refuses a mismatch); run fetch-ffmpeg for each target; Admin → Transcoding → Re-run detection on a real GPU | `node scripts/fetch-ffmpeg.mjs --target windows-x64 --out build/ffmpeg` |
| `updates.ts latestAppBuild` / release asset names | release.yml asset names (`vibe-android-<flavor>-<v>.apk`) | `server/test/app-updates.test.ts` |
| `watcher.ts` / `storage/dirwatch.ts` / `StorageSettings.watchMode` | Admin → Storage on web and phone (mode list, poll field), a library on a share and on a local disk, a share that stops answering mid-poll | `storage.test.ts`, `scanner-followups.test.ts`, `watcher-detect.test.ts`, `detect-walk.test.ts`, `detect-poll.test.ts`, `detect-confirm.test.ts`, `detect-native.test.ts` |
| `scanner.ts` removal guard / `scanLibrary` / `tasks.ts` scan task | a library folder offline, asleep, slow to answer or unmounted keeps its items and watch history; Admin → Tasks names it | `scan-offline-roots.test.ts`, `scan-results.test.ts`, `scan-stalls.test.ts`, `scan-scheduler.test.ts`, `storage.test.ts` |
| `transcoder.ts` live args / `livePlaylist`, `hwaccel.ts` live scaling, `abr.ts` reaping, segment serving in `routes/playback.ts` | the served playlist's TARGETDURATION never changes; a cold start and a reconnect on an iPhone or Safari | `live-hls-playlist.test.ts`, `live-hls-route.test.ts`, `live-hls-ffmpeg.test.ts`, `live-hls-abr-switch.test.ts`, `hwaccel.test.ts`, `live-recovery.test.ts` |
| `apps/mobile/src/player/stallAbr.ts`, `bandwidth.ts`, `VideoPlayerScreen.tsx` stall / cast / live-start wiring | Auto quality on a throttled link (Network Link Conditioner), casting mid-stall, a lock-screen pause during a stall, a live channel that won't start | `apps/mobile/tests/bandwidth-network.test.mjs`, `playback-stalls.test.mjs`, `playback-tracks.test.mjs` |
| `util/servablePaths.ts confinedPath` | artwork in the data folder on Windows (shard folders differ only in case: `jQ` vs `JQ`), a library symlink to `/etc` (Linux) | `security-fixes-2.test.ts`, `nas-artwork.test.ts`, `security.test.ts` |
| MusicBrainz calls anywhere (`facts.ts`, `music/musicbrainz.ts`, metadata provider) | all go through `providerFetch('musicbrainz')`: one 1 req/s queue per server, or MusicBrainz answers 503 | `facts-ratelimit.test.ts`, `musicbrainz.test.ts`, `your-dj.test.ts` |
| `parser.ts parseMovieName` / movie keys in `scanMovies` | movies keep their id across the change (watch history), own-folder artwork and NFO, shared folders | `movie-folder-dots.test.ts`, `local-metadata.test.ts`, `scanner-renames.test.ts`, `parser.test.ts` |
| `metadata/index.ts` retries / a new metadata provider | titles fetched before it existed (the retries), locked posters, libraries that don't fetch metadata | `metadata-retry.test.ts`, `music-art-retry.test.ts`, `metadata-providers.test.ts` |
| `metadata/http.ts gate` / `tmdb.ts call` rate limits | a 429 holds back the whole service; calls made together are spaced | `provider-rate-limit.test.ts`, `facts-ratelimit.test.ts`, `musicbrainz.test.ts` |
| `scanner.ts ITEM_ROWS` / `carryOver*`, a new table with an item id | the rows follow a re-keyed, moved or renamed item (movies, episodes, music, audiobooks) | `scanner-renames.test.ts`, `movie-folder-dots.test.ts` |
| `routes/library.ts` library folders (`folderClash`) | equal or nested folders of two libraries of the same kind are refused; renaming a library that already overlaps still works | `library-folders.test.ts`, `date-added.test.ts`, `qa-nas-routes.test.ts` |
| `backup.ts createBackup` / `util/tar.ts writeTarGz` | `createBackup` is async and runs one at a time; the archive gets its name only when complete; a failed destination ends it with the error (no hang); a restore still reads it whole (8 GB cap) | `backup-stream.test.ts`, `restore-transaction.test.ts`, `rebranding.test.ts`, `security-review-1-0-14.test.ts` |
| `services/import/` (Emby / Jellyfin / Plex / Vibe server import) | playlists and collections are made only when something in them matched (`common.ts upsertContainer` returns null), re-runs add no duplicates | `emby-import.test.ts`, `jellyfin-import.test.ts`, `plex-import.test.ts`, `self-import.test.ts` |
| `dj/phrases.ts bestMixPoints` / `dj/mix.ts planTransition` / clients' `automix.ts planAutomix` | mixes start in A's last quarter and land in B's first quarter (`lastQuarterStart`/`firstQuarterEnd`), phrase-aligned when there is a grid; the two client copies stay identical | `dj-phrases.test.ts`, `dj.test.ts`, `web/test/djAutomix.test.ts`, `apps/mobile/tests/automix.test.mjs` |
| `dj/session.ts` builders (`baseWhere`, segment queries) | Your DJ start and top-ups stay well under a second on a large library: they run on the main thread | `mix-scale.test.ts`, `your-dj.test.ts`, `sql-json-joins.test.ts` |
| `dj/mix.ts tempoTier`/`closestTempo`, `dj/session.ts rowsByTempo` | Play as mix and Your DJ keep the next track within 4/8/12 % of the last tempo (half/double counted as close) | `dj-tempo.test.ts`, `your-dj.test.ts` |
| `livetv.ts playChannelOn` copy / re-encode choice | an iPhone signed in as `ios` gets H.264 on an MPEG-2 tuner channel; web and Android still get the copy; radio stays one shared remux | `livetv-followups.test.ts` |
| `childMode.ts` / `sea-entry.ts` (standalone build) | helper processes are the binary itself with `--vibe-child=<name>`; only names in CHILD_NAMES start a child | `child-mode.test.ts`, `dj-beat-model.test.ts` |
| `music/autoCovers.ts` | drawn covers only replace no cover, a drawn one or one copied from a member; uploads win a race; made-for-you playlists untouched | `playlist-auto-covers.test.ts` |
| `notifications.ts` topics (`notify`, `notifyNewContent`) | every kind maps to a topic in `NOTIFICATION_TOPIC`; new titles respect accessClause; a library's first scan (`initial`) announces nothing | `notification-topics.test.ts`, `discovery.test.ts` |
| `ServerSettings` sections | `settings.ts` getSettings/updateSettings/publicSettings (masking) | `playback-prefs.test.ts`, `qa-api.test.ts` |
| playback start (`startPlayback`) | markers, track choice, warm-up | `qa-playback.test.ts`, `instant-play.test.ts` |
| `modules/mediamax-car` commands / `CarNowPlaying` fields | `CarBridge.tsx`, `CarPlayController.swift`, `MediaMaxCarService.kt` + strings | `car-buttons.test.mjs`, `car-tree.test.mjs`, `car-policy.test.mjs`, CI iPhone simulator + Android |
| POST `/items/:id/progress` (`reportProgress`, `recordFilePlay`) | play count / scrobble at 90 %, history rows for the app's file plays (stats, taste, Your DJ, Your Year) | `file-plays.test.ts`, `profiles.test.ts`, `music-plays.test.ts` |
| `auth.ts` confirm-with-password / code (`confirmSecret`, `totpDisable`), `routes/auth.ts limited()` | 5 wrong tries lock the `c:<userId>` key (also the owner's password from a kids profile); recovery codes turn 2FA off; an ordinary two-step sign-in (`totp_required`) is not an IP failure | `auth-followups.test.ts`, `lockout-codes.test.ts`, `profiles.test.ts` |
| `auth.ts` sign-in lockout keys (`login`, `checkSecondFactor`) | wrong passwords lock per account + address; wrong two-step codes add up across addresses | `lockout-codes.test.ts`, `auth-followups.test.ts`, `security-audit.test.ts` |
| `profiles.ts switchProfile` | PIN profiles, kids → grown-up profile without a PIN (owner's password), SSO-only owners, the PIN pad and password field on web and app | `profiles.test.ts`, `auth-followups.test.ts`; in a browser: sign in as an owner with no PIN, switch to a kids profile, then back (password asked, wrong one refused) |
| `http.ts authHook` / `addressTokenGuard`, `app.ts corsFor` | media URLs on web, app and Cast (HLS, downloads, subtitles, trickplay, CSV), TV wrappers' `/system/info` check, Subsonic web players, plugin pages; a media token in a header gets no account answers | `address-token-cors.test.ts`, `security-audit.test.ts`, `streaming.test.ts`, `pairing.test.ts`, `auth-followups.test.ts`, `security-fixes-2.test.ts`, `security-review-1-0-14.test.ts` |
| `routes/ws.ts` (WebSocket sign-in) | web and phone remote control and live updates (they ask POST `/auth/ws-ticket` first); a ticket works once | `security-audit.test.ts`, `pairing.test.ts` |
| `apps/mobile/src/state/session.tsx addServer` / `client.ts originOf` | the same server found at a new address asks for sign-in again; the same address keeps it | `apps/mobile/tests/connect-https.test.mjs` |
| `apps/roku/components/tasks/ApiTask.brs tokenFor` | the sign-in goes only to the saved server: checking a new address sends none; background requests keep their own server | `npm run lint` in `apps/roku` (no BrightScript test runner here) |
| `tv/shared/start.js candidates` / `isLocal` | Samsung/LG/Hisense start page: internet addresses over https only unless http:// is typed; home-network ones over http on :8484 | `web/test/tvLauncher.test.ts`, `node tv/build.mjs` |
| `web/src/player/engine.ts loadHls` (`loadOnce`) | a failed hls.js download is tried again at the next play, no reload needed | `web/test/loadOnce.test.ts` |
| `items.ts allowedLibraryIds` (DVR library) | recordings for DVR users only, kids profiles of DVR accounts by rating, Home's recordings row | `recording-parts.test.ts` |
| `dvr.ts cancelRecording` / recording parts | cancelling between two parts keeps what was recorded (saved as cancelled) | `recording-parts.test.ts` |
| `dvr.ts basePathFor` / `deleteRecordingFiles` | a new recording never takes a file that exists or that another recording lists (" (2)"); a file two recordings list is deleted with the last | `recording-parts.test.ts` |
| `components/ui.tsx` Modal / Dropdown, `player/controls.tsx` Popover | a dialog opened from a dialog (Escape closes one), menus by keyboard, TV remote arrows and Back in menus and player menus | no web unit test covers these: in a browser on /admin/libraries → Add library → Browse, and the player with `?tv=1` (open a menu, Back, Back) |
| `web/src/api/client.ts` 401 handling, `state/app.tsx` boot, `styles/tv.css` | staying signed in across a profile switch and a server restart; one focus ring on Genre / Year / sort chips with `?tv=1` | `web/test/unauthorized.test.ts`; in a browser with `?tv=1`: Library → Genre chip (one ring), scroll (solid top bar); stop the server, reload (Offline, Retry signs back in) |
| `transcoder.ts` live mode (`watchLive`, `trackLiveRate`), `livetv.ts playChannelOn`, `web/src/player/LivePlayer.tsx` / `reconnect.ts` | channel start, reconnect after the provider drops, the hold after a stall, a dead stream still reconnecting | `server/test/live-recovery.test.ts`, `web/test/reconnect.test.ts`; in a browser with `?tv=1` on a cold channel: pause the server's ffmpeg 2.5 s twice (`kill -STOP`/`-CONT`): one hold, then no stall; during a hold the remote's Play changes nothing and Pause stays paused |
| `oidc.ts` / `/auth/oidc/start` | failures go back to the sign-in page as `#error=` (unreachable issuer, page opened by another address than the Public URL) | `qa-oidc.test.ts` |
| `auth.ts totpEnable` / `updateUser` request permissions, `requestPerms.ts capProfilesToOwner`, `routes/network.ts` PUT | turning on 2FA asks the current password (web Settings → Security and the phone's security screen show the field); profiles lose what their owner loses; network settings need an admin device | `security-review-1-0-25.test.ts`, `auth-followups.test.ts`, `requests-seerr.test.ts` |
| `routes/subsonic.ts` | getArtists / getIndexes read every page (Subsonic can't page them); album lists by year / recent / frequent page in SQL; conversions: 3 per account, 12 in all, then the original file; starred, playlists and an artist's albums read every page too; search3 pages each kind in SQL (`searchMusic`); song lists load media and credits in one go (`songsOf`) | `subsonic-lists.test.ts`, `subsonic-download.test.ts`, `security-audit.test.ts`, `subsonic-music.test.ts`, `music-plays.test.ts` |
| `stems.ts mix` (karaoke mixes), `/dj/transition-preview` | two renders at once each; 6 mixes kept per track (a cache hit counts as a use); a preview stops rendering when the listener leaves, without an error log | `karaoke.test.ts`, `route-inputs.test.ts`, `dj-preview-abort.test.ts` |
| `lastfm.ts` scrobbles | a scrobble Last.fm can't take now waits in `lastfm_queue` (1,000 per person, 14 days) and goes in batches of 50, oldest first | `lastfm-queue.test.ts` |
| `listenbrainz.ts matchToLibrary` | recommendations match by recording MBID, then one pass over the person's songs by normalised title and artist | `listenbrainz-match.test.ts`, `musicbrainz.test.ts` |
| `podcasts.ts parseFeed`, POST `/podcasts/import` | an episode whose file URL doesn't parse is skipped; OPML imports subscribe 4 feeds at a time | `podcast-import.test.ts`, `livetv-podcast-fixes.test.ts` |
| `dlna.ts systemUpdateId` | changes on retitles and new art too (temp trigger `mm_dlna_version` + `itemsVersion`) | `dlna-update-id.test.ts` |
| `dlna.ts searchReplies`, `remote.ts` UPnP mapping | M-SEARCH is answered only from home-network addresses; LOCATION and the port mapping use this server's address on the asker's / router's network (`localAddressFor`), not the first interface | `dlna-ssdp.test.ts`, `remote-upnp.test.ts` |
| `plugins.ts` activate / deactivate, `index.ts` shutdown | a timed-out or stopped plugin's late `events.on` / `sources.register*` calls are ignored (`disposed`, sources `closed`); SIGTERM handlers exist before `listen` and plugin loading; shutdown runs every `deactivate()` | `plugins.test.ts`, `shutdown.test.ts`, `sources.test.ts` |
| `network.ts` Caddy start / stop | a Caddy killed by `stopCaddy` is never taken for a crash (its exit is ignored once `child` moved on); `caddy validate` runs async | `network-caddy.test.ts`, `network.test.ts` |
| `deploy/install.sh`, `docker/entrypoint.sh` | `--upgrade` keeps every .env setting (it reads them in `load_settings_quietly`, not `configure`); PUID/PGID after a start as root | `sudo bash scripts/test-install.sh`, CI "Docker image build" PUID smoke tests |
| `notify/smtp.ts sendMail` | the password goes only over TLS (465 or STARTTLS), except to a server on this computer or the home network | `smtp.test.ts`, `requests-seerr.test.ts` |

## Shared things
- Env overrides for outside services: `MEDIAMAX_<SERVICE>_API_BASE` (e.g. `MEDIAMAX_INTRODB_API_BASE`, `MEDIAMAX_ANISKIP_API_BASE`,
  `MEDIAMAX_MDBLIST_API_BASE`, `MEDIAMAX_TRAKT_API_BASE`, `MEDIAMAX_SIMKL_API_BASE`).
- Write-only secrets: `settings.ts SECRET_FIELDS` + `SECRET_MASK` ('••••'): a masked value sent back keeps the stored one;
  text typed next to the mask (plain fields show it) replaces it (`unmask`: "•" never belongs to a key).
- Why a fetch failed, in words: `util/net.ts fetchFailure(e)` ("connection refused", "host not found", "timed out"); any
  `scheme://…` address in the error text is replaced (it may carry a token or password). Used by arr, the server imports,
  webhooks and notification agents.
- Watch out: the settings pages send every field on each save. `updateSettings` checks only new or changed values (public URL,
  webhooks, plugin repositories), so a value saved before a check existed doesn't block the rest. Plugin repositories:
  `settings.ts isPluginRepository` (https, or http on this computer), the same rule `plugins.ts catalog()` uses.
- Watch out (access): Movie Match shows each viewer only the matches they may see (`decide/match.ts`); playlists never copy a
  member's art (`items.ts`); library folder paths are admin-only (`routes/library.ts`); a damaged report keeps its first
  reporter (`damaged.ts`); the now-playing status filters "recently added" per viewer (`smarthome/nowplaying.ts`).
- Watch out (auth, `http.ts authHook`): a token in the address (`?token=`) is a media credential whatever its kind, and so is a
  media token (`mmd_` / `mmu_`, `GET /auth/url-token`) wherever it comes, an Authorization header included (`inAddress` +
  `viaUrlToken`): anything but GET/HEAD is refused before the route runs (403 `url_token_media_only`; OPTIONS is just not
  signed in), `requireAdmin` refuses it, and `addressTokenGuard` turns a 2xx JSON answer into that 403. A route clients open by
  URL must answer non-JSON (media, image, file); everything else takes a session token in a header. The WebSocket
  (`routes/ws.ts`) takes only a one-time `?ticket=` from POST `/auth/ws-ticket` (no token since 1.0.24). Not covered: plugin
  pages (`mmp_`, `routes/plugins.ts`) and `?api_key=`.
- Watch out (CORS, `app.ts corsFor`): full CORS with credentials only for the request's own host, the Public URL and Admin → Network
  → Other websites (`NetworkSettings.allowedOrigins`, kept as origins). Any other site gets `/api/v1/system/info` (TV wrappers check
  an address with it), GET/HEAD with `?token=` (Cast's default receiver, players), any method with `?token=` under
  `/api/v1/plugins/` (plugin admin pages: a sandboxed frame, `Origin: null`) and `/rest/` (Subsonic web players), without
  credentials. Any `token=` in the URL opens CORS, even a junk one: safe only because no route trusts cookies, and the
  home-network routes check `assertNotCrossSite`; keep both true.
- Watch out (recordings): `libraries.dvr` marks the DVR's library (`dvr.ts ensureRecordingsLibrary`); `items.ts allowedLibraryIds`
  hides it from users without DVR permission, except kids profiles of an account that may record (rating limits as anywhere).
  A `videos` library whose folder list includes the recordings folder itself is marked too: point recordings at a folder of
  their own, or that whole library is hidden from people without DVR permission.
- Errors: `server/src/util/errors.ts` (`HttpError`, `badRequest`, `forbidden`, `notFound`).
- Watch out: a table keyed by request input (Subsonic methods, item sorts, roulette moods, branding asset kinds) is read with
  `Object.hasOwn`, never `in` or a plain lookup: `constructor`, `toString` and `__proto__` are keys of every object.
- Background child processes (ffmpeg, whisper, tesseract …): `util/lowPriority.ts lowPriority(spawn(…))` (nice 19 / IDLE).
- DJ / sound analysis PCM: one ffmpeg decoder at `soundAnalysis.ts RATE`, `services/dj/soundAnalysis.ts decodeWindow`
  (`analysis.ts decodePcm` wraps it). `dj/beatThisChild.ts` keeps its own 22050 Hz decoder on purpose: it is a child
  process that imports nothing from the server.
- Watch out (web): React passes submit and key events up through portals, so a `<form>` in a dialog opened from another
  form (FolderBrowser in LibraryForm) must `stopPropagation` its submit. Every open `Modal` listens on window: only the
  top-most `.modal` answers Escape and Tab (`components/ui.tsx`). `Dropdown` gives focus back to its button on Escape and
  before running an item, and moves with Up/Down/Home/End unless tv/spatial.ts already handled the key. The player's
  `Popover` (player/controls.tsx) catches Escape on document in the capture phase, before the player's own handler (which
  would leave the player), so it also hides the TV remote's Back from the player: it gives focus back to its button itself.
- Watch out (web): when a request starts work the server reports by event (tasks, scans, history import), set the
  "running" state before awaiting the reply: a quick job's "finished" event can arrive before it (Tasks.tsx, Libraries.tsx,
  HistoryImport.tsx).
- Watch out: server tests load modules with `await import('../src/…')`, which dead-code tools (knip) don't follow; grep
  `server/test` before removing an export. `toUser(row, allRows?)`: pass every user row when converting a list (no query per user).
