# Code map: Vibe (MediaMax)
Updated: 2026-12-14 (release 1.0.33)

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
  plain-text word replacements; ASS scripts), `lrc.ts`, `stems/`, `musicResume.ts` (the queue kept for next time, with its radio),
  `radioQueue.ts` (`newForQueue`: which songs of a radio's top-up go into the queue; `shuffledQueue`, `apart`: Shuffle when a song is in it twice; `startCounter`: which of several starts is the newest),
  `fileFollow.ts` (which file of a title a player is on, and which file its track numbers belong to), `filmStart.ts` (the answer to a film's start, and what it shows),
  `skipReports.ts` (when a skip is told to the server), `subtitlePoll.ts` (when a subtitle that is still being read is asked for again), `castPause.ts` (a paused Chromecast and a skip),
  `askAgain.ts` (an admin page asks again and again for what changes by itself; a late answer replaces nothing newer, and one without a report leaves the last report on the page),
  `settingsPatch.ts` (what a settings page sends when it is saved: the parts changed on it, of `transcoding` only the changed settings; `saveChanges`: one save, web and app),
  `computerLines.ts` (what Admin says of another computer that helps convert, from `TranscodeWorkerInfo`: `computerLines` gives keys of the catalogues in their order and is told how the page writes a time and what the computer `waits` for, `lineText` puts what stands on one line together, since a text has only one number to go by; `waitsFor`: what is missing before it gets films at all; `listDecides`: that "Only when the server is busy" doesn't count while a list decides. A page shows the first of the two that says something),
  `oneAtATime.ts` (of the requests about one thing on an admin page, like a computer, only one is on its way; what is pressed meanwhile isn't sent, also not later, but for what `mayWait` lets wait: of that the last is sent after it).
- Watch out: edit only the `shared/src` copy; `scripts/sync-types.mjs` writes `server/src/services/playerPrefs.ts`,
  `web/src/player/playerPrefs.ts`, `apps/mobile/src/player/playerPrefs.ts` (same three folders for `profanity.ts`; web and app
  only for `musicResume.ts`, `radioQueue.ts`, `fileFollow.ts`, `filmStart.ts`, `skipReports.ts`, `subtitlePoll.ts` and `castPause.ts`, in the app `src/cast/pause.ts`; `askAgain.ts`, `settingsPatch.ts`, `computerLines.ts` and `oneAtATime.ts` in both under `src/admin`) and `apps/mobile/src/api/types.ts`. Synced files can't import each other (server needs `.js` specifiers, Metro and the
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
  A text that a language lacks is shown in English, and for most texts no test fails. One does for the server's own (`server.…`),
  for the notes about a film's conversion (a test of their own there), and for those listed in *texts that must be in every
  catalogue* there. The reasons for a conversion (`player.reason.…`) get into that list by themselves; add other new texts to it.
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
- TV dropdowns (`tv/dropdowns.ts`, `tv/SelectList.tsx`, mounted once in App.tsx): every `<select>` opens Vibe's own list on
  OK, on a click (LG's pointer remote) and on OK from a paired phone, because TV browsers draw their own in a corner, as
  narrow as the button (2026-12-22). Pages keep a plain `<select>`: picking sets it and fires `change`. The list's title is the
  select's `aria-label` or its `<label>`'s words, so give every select one. `Modal` focuses `[data-autofocus]` first.
  `spatial.ts` catches the key and the click on the way down: the player's panels stop both on the way up.
- Watch out: dialogs have no fade-in in TV mode. `spatial.ts scope()` takes a fully transparent dialog for hidden, so while one
  faded in, a quick press moved focus on the page behind it. Tests: `scripts/e2e-smoke.cjs tvDropdown`,
  `tvDropdownInPlayer`.
- Live updates (`api/ws.ts`): the socket belongs to the token it was opened with; `connect()` under another token closes it
  and opens one for the new sign-in (an invite or set-password link used while signed in). Test: `web/test/realtime.test.ts`.
- A page that throws while drawing shows its error inside the frame (`components/PageErrorBoundary.tsx` around Layout's
  Outlet, cleared on the next address); App.tsx keeps the last-resort boundary for the players and sign-in pages.

### Preferences & users (`server/src/services/auth.ts`)
- Does: users, sessions, per-profile `UserPreferences` (`mergePrefs` validates and merges every PATCH /me).
- Watch out: `normalizeSubtitleStyle` — preset fields come from fixed lists, free-form fields (scale, colours, outline …) are
  clamped; a free-form field sent as `null` is cleared. Language prefs are only checked when they change, so old stored values survive.
- Watch out: new users and profiles get `NEW_USER_PREFS` stored (Original quality, which means without converting: `maxBitrate: null, autoQuality: false`), not `DEFAULT_PREFS`:
  a default changed in `DEFAULT_PREFS` also changes every existing user who never saved that field.
- Watch out (sign-in lockout, `auth.ts` `failures`): wrong passwords lock `u:<username>@<address>` (5 tries, that client only, so nobody
  can lock the admin out from elsewhere); wrong two-step codes also add up on `u:<username>` from every client (50); PINs lock
  `p:<userId>`; confirm-with-password `c:<userId>`. `routes/auth.ts` adds a per-address limit (10 per 10 minutes). "Address" is
  `util/lockout.ts limitAddress`: IPv6 counts by its /64, or one client could guess from endless addresses, and IPv4 without the port that a proxy can write behind it (`util/net.ts plainAddress`).
- Watch out: a check takes a moment. Whatever gives out a session after one looks again whether the password, the PIN or the session still holds (`stillHolds`), with no `await`
  between that and `issueToken`.
- Watch out: passwords and PINs are checked on a few threads of their own (`util/scryptThreads.ts`), about 30 ms each, never with `crypto.scrypt`: that leaves
  16 MB in use on each thread of the pool that ever did one. Without them the pool does it. Tests count the checks with `test/key-checks.ts`.
- Watch out (maps anyone can fill): waiting SSO sign-ins (`oidc.ts OIDC_PENDING_LIMITS`), link codes (`LINK_LIMITS`) and one-time
  tickets (`TICKETS_PER_ACCOUNT`) are capped per `limitAddress` or per account and overall; a new one needs the same.
- Watch out (link-code guessing, `auth.ts waitingLink`, `LINK_GUESS_LIMITS`): a wrong code on link preview / approve counts
  against the account (10) and its `limitAddress` (30) for 10 minutes; past that it is 429 `rate_limited` with `retryAfter`,
  even for the right code (as `pairing.ts claimPairing`). Codes stay 4 characters. Test: `link-code-guessing.test.ts`.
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
- Does: Basic/Advanced GPU selection: entry conditions, device keys (PCI address → current render node / adapter index), per-entry and per-GPU limits, load balancing, the fallback chain a TranscodeJob walks (`buildChain`), and the running-job registry (`jobLoad`, GET /admin/transcoding/load). `conversionsOn` counts what a device has to do, for `keepUp.ts speedMemory` only: every conversion of a picture there, live re-encodes, converted downloads and Play To too (those two through `otherConversion`), a film once however many of its qualities are at work, the asking film included, but none that is only prepared or ends with this start; `lent`: another one stands still just now. `atWorkOn`: how many conversions share a device just now, for what a film shows of its speed: each quality by itself, also one that its player has left, for as long as its converter is at work; `live`: one of them is a channel (`RunningJob.live`), which is held to its source's speed and takes nobody knows how much of the device. For sharing films out (`share.ts`): `worksOn` gives the work of everything that a device has to do, by `physicalKey`, so a card with two entries is one, and `mbpsOf` what the films of one helper, or of all, need on the line. There every quality of a film counts, but none that its player has left; `Leaving` says whose work doesn't count for the asking film: its own, and what ends with this start (`playback.ts replacedBy`, for the choice of the machine and for `levelFor`). NVIDIA's limit still counts what a start replaces, for its place isn't free yet, and so does an entry's own on this server in a list, as ever. A worker's own (*Max transcodes*) doesn't (`LoadView.goingOn`): nobody is turned away because of their own film. By the rule no entry's own does (`takingNow`), for a full one isn't offered at all there. For a prepared start it does, for what plays goes on until Play. For a film that moves its own place is free everywhere (`jobLoad.view(leaving)`). `newOn`: the work of what came to a helper a moment ago, also of a film that was only prepared (`RunningJob.since`: when it came to its device, not when its latest run began).
- Two ways to choose. By the list (`planChain`): the entries that have room, by the way of balancing. For a worker's entries more counts there (`transcoder.ts placingFacts` hands it over): one without *Max transcodes* whose device has a film already is full unless it can carry this one too (`isFull`, `ChainDeps.toSpare`, from `shareLimits.enough` on); one whose computer is set to *Never*, takes no films just now or has too little free memory is left out (`whyNothingNew`, the reason is among `skipped`), also with CPU fallback off and nobody else left: then this server's processor has the film; one whose computer was lost often or runs a full-screen program is behind all others that have room (`ChainDeps.comesLast`), before the last resort. Of *Use it* nothing else counts there. With CPU fallback off a worker's full entries are the very last ones, and when nothing stands before them a new film is `refused`. While this server is at its limit (`ChainDeps.room` false) its own entries, and its processor, stand behind everybody who has room, but for the one that wrote the header. By the rule (`chainByRule`, where `ChainDeps.byRule` is there: `placing.ts` below): this server's processor is one device among others, and in Basic mode the devices of the helpers (`devicesOf`) stand for choice too. The rule gets those that have room and take films now. Where a film was only too slow (`avoid` with `slow`) it goes again when nobody else does it well enough (`ChainDeps.tooSlow`, `wellEnough`), and where it has failed when nobody else takes it at all: the rule is asked again then, and only then. What is set aside never comes in, nor where a film that is playing can't go on (`ChainDeps.without`), and conditions are left aside when nobody is for the film with them. The entry that wrote the header which the player has is in the chain in any case, but where the film avoids it. `refused`: a device could convert the film, but none does it now; this server's processor is put in the chain then as ever.
- `refused` both ways also when a film would begin on this server while that is at its limit, and when nobody could convert it and this server has no room either. Its devices are at the end of the chain all the same, for when the film has to go on elsewhere. Only `transcoder.ts chooseMachine` goes by `refused`. It says `room`, and so does a further quality in Auto (`TranscodeOptions.room`, from `abr.ts createRenditionManager`: without the film itself, and asked before the quality before has to end for it): a film that went to another computer since this server was full stays there, one that has its place here keeps it, and none is refused. Live TV, the plan of the codec and every other job without a `chain` choose without the limit, for what they replace still counts at that moment. `odd`: what is out of the ordinary about the first one, for the log.
- On a worker a film begins in HEVC or AV1 only when it could go on elsewhere (`movesOn`, in every mode): with a header for each part, or while another computer can be reached that has the same encoder of the same FFmpeg version (`ChainDeps.ffmpegVersion`; one that isn't known is never the same) on a device that stands for choice for this film. So not one that isn't in the list or whose conditions leave the film out, nor in Basic mode one that nobody has chosen, nor a computer that is never to help (`neverHelps`), nor a card of this server that isn't switched on. Whether it has room, is paused or set aside isn't asked. Else the worker makes H.264, unless its entry can't or may not. Once the form is settled (`SelectionRequest.formSettled`) nobody asks that any more: every device that makes the film's codec stays in the list with it, also for a further quality in Auto.
- What a conversion is for its device it says itself when it registers: `transcoder.ts filmWork` (the work, by the film's file, and by the entry and the command that would be built for it there; also for converted downloads and Play To) and `filmMbps` (its line). Whoever registers one has to say its work. A file that says little counts as Full HD, never as nothing. `FilmWork.fast` goes by the pictures that are made: an interlaced source counts with twice its rate where the command makes one of each field (`hwaccel.ts makesFieldRate`, which the command goes by too), not in a download or for a TV, where nothing deinterlaces it. Tests: `gpu-select.test.ts`, `device-work.test.ts`.
- Uses: detect report methods (`deviceKey` from hwdetect `deviceKeyOf`), `maxEncoderSessions` for GPU session limits. `ResolvedTarget.limitKey` says what a limit is counted over when that isn't one card: NVIDIA's 12 hold for all its cards in a PC together. `hasRoom`: whether an entry can take one more. Auto quality (`abr.ts createRenditionManager`) asks that of the machines its qualities are on, before a second one runs beside the first.
- Watch out: `gpuIndex` in settings, device keys and hardware reports is a card's place among all graphics cards. On Windows NVIDIA counts only its own, and FFmpeg needs that number: `HwMethodResult.cudaIndex` (`hwaccel.ts cudaIndexes`). The computer that has the card puts it in, in three places: `resolveTarget` for this server's own cards (`ResolvedTarget.gpuIndex` is the number for the command, also of a card whose test is still to come), hwdetect's `MethodTests`, and a worker's `startJob` (`workers/protocol.ts withCudaIndex`, from its own last report). To a worker the server only ever says the place: `registry.ts normaliseReport` doesn't keep the number. `config.ts` sets `CUDA_DEVICE_ORDER`, so that NVIDIA counts by slot. Tests: `gpu-select.test.ts`, `hwdetect-tools.test.ts`, `remote-workers.test.ts`, `worker-socket.test.ts`.
- Watch out: a report can be from the middle of a hardware test. A method that is `untested` has neither passed nor failed: `methodFor` answers null for it, as without a report. `untilTested` puts in its place what an older report knows of the same device. Anything that reads `methods` itself has to ask `untested` too.
- `methodFor` alone says which detect result a choice stands for, in Basic (`transcoder.ts detectedMethod`) and Advanced: the device it names. On Windows an NVENC choice that names a virtual display (vendor unknown) whose test failed, or no result at all, is the first NVIDIA card that passed, with that card's key, name, limit and number. Settings aren't rewritten. A choice of another method, or on Linux, that names no result (a render device by another of its names) has none: its key says only its number or path.
- Watch out: everything but `jobLoad`, `otherConversion`, `conversionsOn`, `worksOn`, `filmsHere`, `mbpsOf` and `newOn` is pure (test/gpu-select.test.ts). A film registers in `jobLoad` at its first start and keeps its place between two runs and while it is paused; it leaves it when stopped, when no run can follow (`transcoder.ts giveUpPlace`: every part to the end is there, given up, segment disk full, the player left that quality), or when it can't go on at its machine and has no other yet (`lookAtMachine`), and takes one again with its next run. A film that moves takes its place at the next machine at once (`takePlace`), however long its next run is away, so that the films of a lost helper, looked at one after the other, see each other. Only one that had given its place up (`giveUpPlace`, `FilmState.done`) moves without one and counts nowhere until that run begins. Every other TranscodeJob is registered while its ffmpeg runs. Once segments were served a job only moves to an entry that produces the same codec; where a film goes on is `nextMachine`'s to say (below).
- After a failure (`transcoder.ts tryFallback`): the easier ways on the same card, then `moveOn` (next entry, reason, its run), with `switchTo` as the one place where a job changes its entry. A worker's processor that its list hasn't got is put in for its card (`listItsProcessor`), unless the film avoids that. A film skips the easier ways when NVIDIA has no free place, when a run gets stuck for the second time (`stuckAgain`), and when its card is set aside by now or avoided by this film while there is another machine (`hasOthers`; the processor that would be put in counts as one). A CPU in the list is an entry like any other: it counts under its own id, and the search goes on after it. `software` is the last resort only (and a card's entry whose command ran on the CPU).

### Who converts a film (`server/src/services/share.ts`)
- Does: the rule that shares films out between this server and the computers that help it, by what each device has to spare (`toSpare`: its free share ÷ the work of all its films with the new one, and for a helper its line and this server's own). Pure: whoever asks puts the facts together as a `Question` (`placing.ts question`).
  `whoConverts` is the answer for a film (null: refused; one that is playing never is while the server has a device), `inOrder` that and everybody after it, `atSkip` where a running film goes on after a skip or a change of quality, `fasterPlace` where one goes that is too slow where it is.
- `Place.step` says how good a place is: 3 comfortable, 4 well enough, 5 what is left when nobody that may take the film does it well enough (`toSpare` can still be high there: for a film that is playing the server goes above its limit, and `Place.aboveLimit` says so). All its values are in `shareLimits`; they are compared with a tolerance, for sums of fractions end a hair below a limit that they reach.
- Watch out: `atSkip` and `fasterPlace` are asked without the film's own share, place and network, or it would run away from itself. `atSkip` needs the film's own machine among the devices, also when that takes no new films (`Here.takesNew`), and throws without it. Test: `share.test.ts`, with whole houses film by film and 2000 made up by chance.

### The facts for that rule (`server/src/services/placing.ts`)
- Does: whether films go by the rule (`usesRule`: Advanced mode with *Automatic*, Basic mode while `helpers()` isn't empty), what stands for choice then (`candidates`), which computers take no film just now (`notNow`: what `helperNow().takesNew` says, or too little free memory), and the question itself with the order that comes of it (`question`, `inRuleOrder`; `onlyWhenBusy` also for a device where films have needed a smaller picture than this one's in the last week: `needsSmaller`, from `speedMemory`), or whether a film that is playing goes elsewhere (`inPlaceOf`; `fasterByRule` for one that is too slow where it is). For a list: `notNow` too, what a worker's device has to spare with one more film (`toSpareAt`; it can always have its first), whether it `comesLast`, and who takes a film that is too slow (`fasterInList`, by the plain figures: `figureAt`). Both ways: who takes a film from a computer that takes none just now (`betterElsewhere`: comfortably or well enough, this server only below its limit). Everything is known here already: no computer is asked anything, and nobody waits for what `lookForKeptOut` may lead to. `transcoder.ts placingFacts` hands it to `gpuSelect.ts buildChain`, the rule only for a film that a worker could convert (`isFilm`, `remoteEligible`). Everything else (Live TV, films from an address or without a known length, text subtitles that are drawn in) stays on this server then, in the order of the list (`chainFacts`: `remoteOk`). With the other ways of balancing a film without a known length can go to a worker, as ever.
- Memory (`memoryNeeds`): only helpers are asked, and only when they say how much is free. What came there within the last minute is taken off first, for the helper can't have told of it yet. The computer that a film is playing on already isn't asked (`FilmFacts.at`).
- A film that is playing asks anew (`transcoder.ts`), by the settings of that moment: `TranscodeJob.byRule` says whether it goes by the rule. In Basic mode that holds for a film that a computer which may help has converted (`MachineMemory.helped`, `filmUsesRule`) also when no helper is there any more, while new films go as without helpers then. By any other list nothing of this happens: its order was fixed when the film began, and a skip moves nobody.
  `askAnew`, whenever the film looks for its next machine (it failed, or its computer is gone): the list becomes the present entry and the rule's order of now, without the film's own work, place and line, and never refused. Not in it are the present device and those where the film has failed since it last finished a part (`MachineMemory.failedOn`; a computer that loses one run after the other counts as a whole), or a film with a damaged place would go round among them without end. Parts that the next machine would throw away (one header, and its player has none yet) are no progress. With nobody left the last machine has its three tries.
  `moveAtSkip`, before the run that begins after a skip: `betterPlace` puts the question of `share.ts atSkip`. Its own machine is in it whatever speaks against that, and what the film avoids isn't. With one header for all parts nobody asks: that film stays (`movesFreely`; in Auto a quality whose header its player hasn't got yet can go). A quality in Auto that its player had left and that begins a run again is asked in the same way (`FilmState.isBack`), or the film would go on at a computer that is paused by now. `leftKind`: the best kind of machine that it had to leave, so a skip takes it back to such a one; forgotten when it is there again. `goTo` is a move that is no failure: no warning and no reason on the dashboard. When the film had to leave (`note`) that counts for `leftKind`, and the dashboard gets the note (`moved`) if it goes to another computer. The note goes away as soon as the film is back on the computer that it names (`FilmState.movedFrom`, `isBackAt` from `switchTo` and `tookOver`).
  A film that is too slow where it is asks too (`fasterMachine`, *Film conversions* below), by a list as well.
  So does one whose computer takes no films just now (paused, on battery, in use: `helperNow().takesNew`): `leaveIfUnwelcome`, at each look after `lookAtMachine`, by a list as well. It leaves only if it can without a stop (`movesFreely`) and `betterElsewhere` has a place; else it finishes there. Never through `gone`, for its run goes on until it leaves, and longer than 60 s if it stays. Always with 15 s in hand (nobody knows: finished ahead of its player; with one header that its player hasn't got yet only what that has of a quality before, for the move throws away what was made: `dropUnsent`), and right after a part, once the run's list has that (`newestMayBeShort`, `endRunToMove`, as in *Film conversions*), or while no run is at work or it stands still. Its place is there at once, its next run begins when it is needed. When it stayed, it asks again after 30 s, or as soon as something about the computers has changed (`onHelperChange` clears `FilmState.stayedAt`). The dashboard says `filmNotes.movedPaused`, and nothing is avoided or suspected: a skip can take it back. A film that is only prepared (`holdUntil`) never leaves by itself. Who could take a film that leaves its place: `takersNow`, for `fasterMachine` too.
  A further quality in Auto begins where the film is (`TranscodeOptions.at`, from `abr.ts createRenditionManager`), by the same question, unless that machine is gone, set aside or has failed (`worksAt`); `fittingFirst` comes after that. Whenever the player goes on in another quality, also one that is still held, and the film can't go on where it was, it has had to leave that machine (`tookOver`, for `leftKind`): the job of the quality before only waited there, and moves no more once its player has left it. `MachineMemory` is one for all qualities.
- `figuresMatter`: whether this server measures how fast it is (`index.ts`, `measureSpeeds`).
- Watch out: placing.ts, deviceSpeed.ts and transcoder.ts import each other, and helpers.ts and registry.ts do too: none may call another while the modules load. `hwdetect.ts` can't be in that circle (it writes into `cardTester` while it loads), so `PRIORITY` is in `hwaccel.ts`.
- One answer for each start: `transcoder.ts chooseMachine(id, opts, { leaving, playing, at, prepared })` gives the chain, the form (settled by the first one for the wished codec; for HEVC and AV1 it asks a second time with that form, and this is the answer, unless it puts a helper first that made only H.264 the first time, for nobody could go on for it in the wished codec, or anybody that doesn't make that codec at all, for a figure that kept it out can have gone with the first question (`keptOut`): then the film begins where its form was settled, `canGoOn`) and what they have to spare (`places`, `place` of the first one, null where the rule isn't in use); null: refused. `playback.ts` asks it for a film that starts (`startInTurn`) or is prepared (`preparePlayback`), and `spawnJob` hands it on: `levelFor` looks up the first of the chain, the job takes a copy (`TranscodeOptions.chain`), in Auto only the first quality gets it. A job without one chooses itself. Who is playing already, or frees a place here, isn't refused. A start that only frees a place here (its title wasn't playing already) takes that one, on this server's processor, before it goes to a computer that would refuse another viewer (full, or less than `shareLimits.enough` to spare; only when no device of this server is in the chain). No `await` between the choice and the session.
- `noteChoice`: one line in the log for each choice and each move (`Conversion <id>: goes to …`), from `spawnJob`, from the job that chose itself, or from `moveTo` and `goTo`. `whyThere` has the words: the rule's step, *by the settings*, or what is out of the ordinary (*above the limit, it was playing*; *on a full entry*; *nobody else takes it*; *for the header that its player has*). `moveTo` has that from `askAnew` (`oddFirst`: about the first of the new list alone; both are forgotten where a list decides by now); that this server goes above its limit is said of any place by the rule (`Place.aboveLimit`), so after a skip and for another quality in Auto too. What the device has to spare is in the line where somebody has asked for that: by the rule, and when a film that is too slow moves by a list. `lastChoices`: the last 50 of them, in memory, never with a title. They are in the diagnostics file (`diagnostics.ts conversionsInfo`, its `conversions.json`), with every device's figures and what films have shown there (`deviceSpeed.ts shownByFilms`), each computer's line and how it is doing. That names neither a film nor a viewer. (The logs in the same file do.)
- The lines (`Line.mbps`, `workers/line.ts`): the helper's, and this server's own, on which besides all films of helpers is what goes out to viewers (`throughput.ts sentMbps`, without the sessions that this start replaces). A line without a figure is left out.
- Nobody is left out for good: `inRuleOrder` looks (`lookForKeptOut`) for devices, this server's too, that a figure keeps from doing the film comfortably, or well enough (`Place.step` of the device by itself): it would be better as fast as it could count without what films have shown (`speedAtBest`: by its own test, or as assumed; only while no film counts there, or what these leave would look like a low figure) or without its line. Where only both together would do, it is the line's turn: its test is short, and then the device's figure stands alone. `deviceSpeed.ts keptOut` hears of them, and `getsFilm` of every film that goes to a helper's device (`noteChoice`, which gets the film's options for that). The reports are looked up once for all of it (`reportsOf`).
- Watch out: a card's figure for 4K HDR is one with its own tone mapping: with `hardwareToneMapping` switched off it reads too high.
- Tests: `placing.test.ts`, `gpu-select.test.ts`; whole starts, as players make them, and films that go on elsewhere: `share-jobs.test.ts`. `test/computers.ts` makes up this server and its helpers, with their devices, figures and films.

### How fast a device is (`server/src/services/deviceSpeed.ts`)
- Does: how fast a device converts a kind of film (`FilmWork`), in times its playing speed when it is alone there: the `speed` of `share.ts`. `filmSpeed` looks the device up in its computer's stored report by its key and method (an Intel card has two under one key); `workedOut` is the pure part. The key is that of the entry's `method` when that is of the same kind as `hw`: an entry made for a card that was replaced still has the old one's in `physicalKey`. For a processor in a card's entry `physicalKey` counts. `placing.ts` asks. What films have shown there (below) comes before the report.
- Goes by `HwMethodResult.speed` (`HwSpeed`: Full HD, and 4K HDR to 4K for cards), which `hwdetect.ts measureSpeeds` puts into the report. Without a figure (this server measures itself only where that matters: `placing.ts figuresMatter`; older workers never do) the assumed ones count, by a processor's threads (in its `deviceName`) or as a card. All numbers are in `speedFactors`; what the slower settings cost is `keepUp.ts SETTING_COSTS`.
- Real films correct the figures. A film measures by itself how fast it is made (`FilmState.shows`, filled in `takeInParts` like `speed`: no pause, no first part of a run, no sleep, no worker that is away, no time in which the line holds things up). `transcoder.ts measureDevice` (at each look) begins anew when the number of conversions at work on the device changes, or a channel begins or ends there (`gpuSelect.ts atWorkOn`: each quality by itself, downloads and Play To too), and has the value taken then, after every 7 minutes of film, when the film goes on in another way or elsewhere (`beginRun`) and when it is stopped. `takeShown`, `countShown`: speed × that number ÷ the free share there, for the device and the work it was measured with (`showsOf`), not for where the film is by then. Less than the figure counts from 60 s of film on, or from 16 s when the film leaves since the device is too slow for it (`leaveTooSlow`, but not with a slow line; then the speed of its latest 160 s, by which it was found too slow), more only from 420 s (an opening and credits are quick, and whoever looks into a film for two minutes has up to 360 s made). A film from an address, at a worker that doesn't say what it waits for, or beside a channel (then by its own speed, without the number) may only raise the figure. Below 0.7 of it the disk is asked first (what the film knows of its file does when it was made no faster than it plays and has asked in the last 5 minutes). It counts only when some of the file was really read for that (`readingOrGone`): in the film's last minute nothing is left there (`'end'`), so nobody knows whether it was the disk.
- `filmShows` keeps one value for each of the last 5 films, by device, method and kind of film (`FilmWork`, the source's bitrate only as high or not): the median of all that the film has shown there. Which film a value is from (its file) is only known in memory, so one that goes on after a restart has a second value. `filmSpeed` answers the median of the films, from the first one on, and never more than that of films of the same kind with `FASTER_PRESET`, unless the film's own row is newer (`shownFaster`, `latest`): once films begin there with the faster setting (`levelFor`) none would show any more what their own one can do. All numbers: `figureLimits`. A row counts only while FFmpeg's version, the driver's, the processor's name and the device's own name and model in its report are those of then, and for this server's processor the setting for its threads (`by`; what isn't known fits), so nobody has to forget anything when a report or a setting is new. (A film that is running when that setting changes goes on with the old number, so it shows nothing any more: `countShown`.) The model (`pciId`) is there since Linux names an Intel card by its driver, so two of them can have one name. It comes from the report's `devices`, which a look at the cards renews also where nothing is tested again; of a worker's list `normaliseReport` keeps only that, in `HwMethodResult.pciId`. Only `deleteWorker` calls `forgetFigures`, and a film that ends later brings nothing back.
- A figure that keeps films from a device doesn't do that for good, and a helper's is measured again (`keptOut`, called at starts by `placing.ts`; times in `againTiming`). A device's, for each kind of film by itself: one bad evening with 4K HDR would else keep that away for good from a card that gets Full HD films. Nothing happens until it is a week since films last showed something of this kind there, since the device last got such a film, and since this kind was last asked about there. Then what films have shown of it, also with the faster setting, goes, and the worker gets `speeds.test` with the device's key (`worker/main.ts`: `hwdetect.ts measureAgain`, so also where the last test has failed, and as soon as nothing is converted there), unless the device's test or the last request for one is less than a week old: that one stands. With such a test and no values of films nothing happens, and nothing is remembered. An older worker does nothing with the request, and its films' values go all the same. What isn't a figure's own time is only in memory (`lastTime`: by kind of film, and by device for the requests; a week long, and until the computer is removed): after a restart the week counts from the figures' own times. The line's: once a day (`line.ts lineKeepsOut`). Never both at one time at one computer: the worker does one after the other. A device that counts by the assumed speed anyway isn't kept out by a figure, so it isn't asked. This server's own devices have the same week, counted from the latest value alone: what films have shown goes, their own test stands (`hwdetect.ts` makes it again by itself when other programs have disturbed it), and nothing happens to one that only its test keeps out.
- Owns data: settings key `deviceSpeeds`, `{ format: 1, films: [{ device, hw, work, values, at, by }] }`, read once, written once a minute at most (when a computer is removed at once, and what is left when the server ends: `writeFigures` in `index.ts`), 500 rows, the oldest go first. What a later version keeps there stays. When it can't be written (the disk is full) the film goes on, the values count in memory, the log says so once and it is tried again a minute later; and `TranscodeJob.stop` takes the film's last value only when nothing else of it is left.
- Watch out: a figure that is missing or can't be true counts as none, never as 0, and every answer lies between 0.01 and 1000: others divide by it. `HwMethodResult.fps` is no stand-in for a figure: it is a clean picture's, about six times too fast. No computer is asked, but a helper's report is read from the database and normalised at every call (`registry.ts workerReport`, about 0.2 ms): whoever asks about many films or devices at once hands the report over (`speedReport`). Tests: `device-speed.test.ts`; what a film shows while it is converted: `device-speed-films.test.ts`.

### One speed test (`server/src/services/speedTest.ts`)
- Does: how fast this computer makes a film with one command (`runSpeed`), as a `SpeedFigure`: film made ÷ time, the start included, by the converter's last `-progress` line before it is asked to end. It gets a `q` once 10 s of film are made and 5 s are over, or after 15 s (`cutShort`); 3 s later it is ended hard (`speedTiming`). A word or an end that comes later than that means that the computer was asleep (on Windows the clock goes on): no figure, `stopped`, so the test comes again. `others` is what other programs have used of the processor: the computer's time (`cpuTimes`, which tests replace) less the converter's own (its `-benchmark` line) and this process's. Which tests run, when and with which command: `hwdetect.ts measureSpeeds`.
- Why one has failed: `firstErrors`, from lines that the converter marks with their level (`-loglevel +level+info`). The first errors, not the last: FFmpeg 8 has up to eight more that only come of the first one. (Where it marks none, as when a driver brings it down, the last lines: what a driver says at each start comes before.) Without the marks (which part has said it, at which address, and the level): people read them. The hardware tests' reasons come from it too (`hwdetect.ts runFfmpeg`, `+level+error`).
- `speedPicture`: the noisy picture for it, made once into `<cacheDir>/hwdetect`, flushed to the disk before it gets its name (an empty one, as a power cut can leave it, is made anew; `speedPictures`: a changed recipe needs another number in its name; `scripts/windows-converter-check.mjs` has a copy, which the test compares, as it does the words with which `runSpeed` begins, and measures there how much memory making them takes: 0.9 GB for the one in 4K, with x265 told to look at no other pictures), and a list for the `concat` reader that repeats it. The test runs in its folder and names the list without a path (`Options.folder`): ffmpeg finds the picture beside the list by the rules for addresses, where a `#` or `?` in the data folder's path would end it. null: ffmpeg couldn't make it, as a rule because this one never can. One that was broken off rejects (`AbortError`) instead, and so does a file error, which says nothing about the ffmpeg or the device. Only one may ask at a time.
- `conversionBegins()` ends a test, or the making of its picture, without a figure. Called wherever a converter begins to work on this computer: `transcoder.ts run`, `worker/main.ts startJob`, `gpuSelect.ts otherConversion` (a converted download, Play To), and `pauseControl.ts pausing` when one goes on (not for a worker's run on the server: `remote`); and in `worker/main.ts` when that computer is paused. A worker's test of its line ends with it too (`nextConversion`).
- Watch out: when Vibe itself is killed hard on Linux, a test's converter goes on until its list is over (400 s of film at most), as Vibe's other converters do. A test beside it shows it in `others`.
- Watch out: it must not import `transcoder.ts` or `hwdetect.ts`, which need it. Its programs go through `util/tool.ts askTool`, with `atWork`. Test: `speed-test.test.ts`.

### A computer that goes down during a speed test (`server/src/services/speedNote.ts`)
- Does: notes each speed test, and the making of its picture, in the data folder before its converter starts (`noteTest`: `speed-test-<device>.json`, flushed to the disk; when that can't be, the test doesn't begin now). The note goes when the test is over, whatever comes of it, and when the program ends (`exit`, a closed terminal; `index.ts` ends the tests first thing). Without it a computer that goes down under full load would do so again a minute after each start.
- A note that is there at the start (`readNotes`, from `measureSpeeds`), when the computer itself has started since it was written (`startedSince`: its time `at` against now less `os.uptime()`; 30 s for a clock that was set; one without a time, or from later than now, counts too), stands for a failed test of that device: `dueTests` leaves out all its speed tests (`wentDownWith`), also when a server asks for them (`speeds.test`), and the log says so once. Until somebody has a test of everything made (`forgetNotes`; not one that begins by itself), or the device has another name, driver or model (`isAbout`). Its films' values count as ever.
- A program that is ended hard in the few seconds of a test (an update or the installer on Windows, the task manager, a container that is stopped after its time) leaves its note as well. When the computer has been on ever since, only the debug log says so, and the device is tested once more; the note stays, without its time and with a number (`hardEnds`), until a test of that device has come to its end in whatever way (not the making of its picture: `noteTest` answers a function that is told which it was). The second time in a row (`IN_A_ROW`) it counts like a computer that went down, with words of its own in the log: a container whose memory the test uses up can be ended with all that runs in it, each time. Watch out: when the computer is restarted before Vibe is there again, as when Windows shuts down in the middle of a test, nobody can tell that from one that went down; a container with an uptime of its own (LXC) looks like a computer that has started. Tests: `hardware-test.test.ts`, `worker-socket.test.ts`.

### Graphics cards set aside (`server/src/services/cardsAside.ts`)
- Does: remembers which cards have failed in a film (`setAside`), has them tested by themselves until they work again, and says so to whoever chooses a card (`deviceAside`; `isAside` by its key alone). The rules are pure (`cardFailed`, `cardTested`, `cardAtStart`), all their times in `retestTiming`.
- Owns data: settings key `transcodeCardsAside`, a list of `CardRecord` by `ResolvedTarget.physicalKey`, so all methods of a card go together. Read once, then kept in memory. A card that has passed stays in it for a day (`since` null): failing in another film within that time, it is held (`heldUntil`), for an hour and then twice as long each time.
  Only what is known to be another film counts. Films at an address are told apart in memory alone (`addresses`), so after a restart two of them count as the same one.
- How a film shows it: when it leaves a card and nothing else is known to be at fault, `transcoder.ts suspectCard` notes the card with the place in the film (`suspect`). Any other device that makes this place proves it (`placeMade`, from `partsStay`, in whichever session or quality), and then the card is set aside. Only whole parts count: the newest one of a run when its list has it at full length, also after the run's end. For the film's last part that is what the file's length leaves for it. Once the film's real end is known it has to be as long as the others (`FilmState.endKnown`): from the second time on a damaged film ends where it breaks off, for `FilmState.total` and for `durationSec` (`playback.ts withRealEnd`). So a run that has ended is judged first (`filmRunEnded`), and `partsStay` comes after that.
  The processor of the card's computer failing in that film clears it (`clearSuspects`), and for `suspectMs` no card there is suspected in that film. A test that the card passes meanwhile clears it too, its own (`back`) or a newer report (`reportArrived`).
  Never suspected: `canBeTheCard` says when, for `tryFallback` and `stuckAgain`. For that a run says `notRun` (`job.error` of a worker), and `lostItsFilm` whether it couldn't read its film or lost its connection. Nor when the film's file is gone (`readingOrGone`). A lost connection isn't a late failure either (`failedLate`): that device goes on.
- Avoiding is something else than blaming: a film doesn't begin again on a machine that it had to leave, a processor too, for `suspectMs` (`avoid` from `leaveMachine`, `avoidedIn`), as long as its list holds another one (`ChainDeps.avoided`). That is for its next session, which can be the one that brings the proof. In Basic mode that one says "failed, used software", with the converter's words. Where nothing has failed and the machine was only too slow (`slow`, `onlyTooSlowIn`; from `leaveTooSlow`) nobody says that, and it goes on for as long as the film is open (`keepAvoiding`).
  Both go by the film's input and are in memory only. An input can hold a password: never store it, never put it in the log. Live TV neither blames nor avoids.
- One question for all, `deviceAside`: the list of entries, Basic mode and the plan of the codec ask it. While there is no result for a card and its entry doesn't name it (`ResolvedTarget.placeOnly`: no valid report, or one from the middle of a test, and no `deviceKey`), any card of that computer with the same method that is set aside counts as this one. With a whole report only the card itself counts.
- Who obeys: `gpuSelect.ts matchingEntries` (`ChainDeps.aside`). In Advanced mode the processor of the card's computer stands in for it (`processorInPlaceOf`, `ResolvedTarget.standsIn`), for one entry of each computer, unless `processorStandsIn` says no. `planChain` puts it behind the last card that has room (`cardsFirst`), in every way of balancing; without such a card it stays where the card was. A running film stays on such a card, and goes on to one only when there is no other machine (`nextMachine`). With CPU fallback off and nothing else left the cards are used all the same. In Basic mode this server's processor does everything (`transcoder.ts basicCardAside`), or a computer that helps. The dashboard gives a reason only when the card was left out for one (`whyNotTheCard`), not when the rule prefers the processor or the card has no free place. `playback.ts transcodeCodecFor` plans the codec by the devices that the film could go to now, and by what each would make of it (`transcoder.ts makersFor`, `gpuSelect.ts makersOf`: the choice's own rule, so in Basic mode also a helper's card, and nothing of a computer that takes no films). It plans no HEVC or AV1 for a card that is set aside, except when the list itself would use it for this film and has nothing else left for it, whatever codec that is there for (it asks `firstTarget` and `entriesLeft`); so its second argument, the film with its `selection`, has to be complete by then. Each change empties `planCache` (`onCardChange`), and so does each of a computer that helps (`onHelperChange`).
- What brings a card back: its own test (`watchCardsAside`, started in `index.ts`, which one test does as a program of its own; `cardTester.here` is `hwdetect.ts testCard`, `there` is `workers/registry.ts requestCardTest`), or a report (`reportArrived`, from `setDetectReport` and `saveReport`) in which it works, if that is another one (`ranAt`) or has another driver. Then only its own speeds are forgotten. A report without the card or with another model in its place (`CardRecord.pciId`, `gpuSelect.ts modelOf`; one that isn't known says nothing), and `deleteWorker` (`forgetCards`), drop the record.
- The times are the same for a worker's cards, and only kept here. `startedOn`: Vibe has started on a computer, which makes its tests due (this server's from `watchCardsAside`, a worker's from `attach`); that is stored, for a worker says it only once. `unreachable` leaves a test due, and `watchCardsAside` looks every minute whether the computer is back, and at once when it has started anew in that moment. `byReport`: an older worker tests everything now and its report will tell (`retestTiming.wholeStepsMs`).
- What admins see: `cardsAsideInfo` (`CardAsideInfo` in shared types), in each worker's entry (`routes/workers.ts withCards`) and beside this server's report (`routes/transcoding.ts`). It reads little, since the pages ask for both every 5 s while they are open: memory, and the reports of the list's workers as long as a card is set aside (`shared/src/askAgain.ts` for this server's: an answer from before a detection's end doesn't replace its report, and while the server tests again after another card was saved, the last report stays on the page: `withReport`). `processor` is true only when that computer's processor really gets its films: a worker's gets none while it is offline, isn't to help (`placing.ts mayHelp`: *Never*, in Basic mode also one that nobody has chosen) or can't make H.264 there (`transcoder.ts workerEncoderWorks`; both handed in by the route), nor from an entry that leaves out H.264 (`gpuSelect.ts processorGetsFilms`), while this server's is the last resort as long as CPU fallback is on. Nor is it while another card of the list takes the films of that entry (`transcoder.ts anotherCardFor`, handed in as well; `gpuSelect.ts cardTakesFilmsOf`: it works, its computer is there, and it has no condition that the entry hasn't). The web (`admin/CardsAside.tsx`, `utils/hwText.ts`) and the app (`TranscodeParts.tsx`, `admin/playback.ts`) both say it with `cardAsideText`, and neither lists such a card as working (`hwAside`) or as the recommended one (`hwRecommended`; `hwReason`, the line above the results, is left out meanwhile). The report itself stays as it is.
- Watch out: a worker sends the report it has at every connection, and its clock is its own: compare `ranAt` for being the same, never with a time of here. `saveReport` passes on what was sent, not what `untilTested` makes of it.
- Watch out: it must not import `transcoder.ts`, `hwdetect.ts` or `registry.ts`, which all need it. `film` is a file of this server or null: an address may hold a password. The converter's words go to the log, never to Activity. Test: `cards-aside.test.ts`.

### Film conversions (`server/src/services/transcoder.ts` TranscodeJob, `filmForm.ts`, `filmRuns.ts`, `partStore.ts`, `pauseControl.ts`, `filmInHand.ts`, `filmAway.ts`, `room.ts`, `keepUp.ts`, `readTest.ts`)
- Does: a film is cut into parts of a fixed length; a run of the converter makes them one after the other, and finished ones stay for as long as the film is open.
  `filmRuns.ts` (pure): where the next run starts and ends (`nextRun`), which part counts as wanted (`wantedPart`), every limit in seconds of film (`partLimits`), when to try again (`RetryRule`), what a converter's own list says (`listedParts`, line by line and never with one pattern for the whole: a list can come from a worker, and it is read on the main thread; live TV reads its lists with it too).
  `partStore.ts`: which parts are finished, and which run made each. `TranscodeJob.step()` runs on every request, at the end of a run and every 500 ms, always in this order: which parts are new (`takeInParts`), what they show of the device's speed (`measureDevice`), plenty to spare (`lookForPlenty`),
  disk full (`checkDisk`), whether each run's header fits (`fitsHeader`), what the end of a run means (`filmRunEnded`), a run without its header (`lookForHeaders`), a machine that is gone or can't go on (`lookAtMachine`), stuck (`restartStuck`), too slow (`keepUp`), which run (`chooseRun`), who makes room (`lookAtRoom`, for all films at once), pause (`pace`), leave its place (`giveUpPlace`).
  `filmTiming` holds the clock and times for tests.
- fMP4: every run has a stream header of its own (`runFiles`: `init3.mp4`), which stays as long as the film is open. A part goes out only when the header of its run is there (`hasHeader`; once seen it isn't looked for again); what a run has made whose header won't come any more is thrown away and made again (`lookForHeaders`, `PartStore.dropRun`).
  One rule for this server's runs and a worker's: the header is lost when it is missing or empty 5 s after the run's first part is here (`uploadGrace`; here without the time in which the run stands still, `FilmState.sinceFirstMs`). Until then the run isn't paused for being ahead (`pace`).
  The player gets one for the whole film, the one that went out first (`filmInit`, `mayGoOut`, `headerOf`). Only a remux copies its header (`init.served.mp4`). Test: `film-headers.test.ts`.
- A header with each part (`seg5_init.mp4`, that of the run that made the part: `partHeader`), when the app sent `headerPerPart` (web `deviceProfile.ts headerPerPart`) and `filmForm.ts takesHeaderPerPart` says yes: AV1 and H.264 in fMP4, HEVC only with `HEVC_HEADER_PER_PART`.
  Such a film can go on in another codec after parts went out: down to H.264, never back up (`TranscodeJob.staysH264`, `codecAt`). In Auto that holds for all its qualities:
  one made from then on is settled as H.264, one that is still there makes its next run in it (`abr.ts createRenditionManager`, `filmStaysH264`). From then on `nextEntry` passes over every entry that may not or can't make H.264
  (`ResolvedTarget.noH264`, from `buildChain`); only the entry on which the film is goes down to H.264 whatever its settings say. A header counts as a request for its part (`partAsked`, `half`), but not as film in hand nor for the speed.
  The names of parts and their headers are read in one place, `abr.ts segmentName`. Tests: `film-header-per-part.test.ts`, `film-form.test.ts`; what each kind of player gets from the server's routes: `player-headers.test.ts`.
- `filmForm.ts` (pure): the codec and the container of a film (`FilmForm`), settled once before its first part by the first entry of its list (`TranscodeOptions.form`): at a start by `transcoder.ts chooseMachine`, else by `settleForm`, which `createRenditionManager` asks once for all qualities, and a job without one for itself.
  An H.264 film stays H.264 on every machine, also when its sound makes it fMP4; a HEVC or AV1 film can go on in H.264. Live TV, a copied picture and sound alone have none.
  `judgeHeader`: whether the parts of a run fit the one header that the player already has (`HeaderMemory`, one for each quality in Auto: `createRenditionManager`). Only that of another maker (`TranscodeJob.maker`) is compared, and not again once it was the same (`alike`).
- Limits for 4 s parts: pause above 45 parts ahead (3 min), go on below 20 (80 s), a request up to 3 parts (12 s) beyond the run waits, further away a new run starts;
  one start for a skip in 500 ms; an unanswered request gets 503 `not_ready` after 30 s; a run that is stuck is started again once, and then the film goes to the next machine (`stuckAgain`; on a card its file is tested first, and nothing starts meanwhile: `FilmState.fileTest`); a source that is away has two minutes.
  In Auto that counts for the device and all qualities together (`StuckMemory`, from `createRenditionManager`): a player that gets nothing changes the quality every 10 s or so, sooner than one job could get stuck twice (`quietCountsOn`). A part that the device finishes ends it. Test: `cards-aside.test.ts`.
- `pauseControl.ts`: why and how a converter is paused, also used by `worker/main.ts`. Several reasons at once (`ahead`, `prepared`, `room`).
  Signals, or on Windows the keys `p` and `u` of the FFmpeg shipped with Vibe; Live TV never; a copied (remuxed) film on Windows only waits for Play.
- `filmInHand.ts` (pure): how much film a player has in hand, one per session (`PlaySession.hand`; `.asked`: the furthest part asked for). Fed by `playback.ts partAsked` (a request: skip or other
  quality? `isSkip`, `atOnce` = how many parts it asks for at a time), `routes/playback.ts filmPart` / `metered` (what has gone out), `sessionProgress` and `sessionSeeked` (where the viewer is). `room.ts` and `keepUp.ts` go by it.
  `nothingSent`: the player has nothing since the last start or skip: nothing has gone out, or it has asked for all of it again. `next`: the part after what it has, by its number in the film (as in `PartStore`), not from where the session began.
- `filmAway.ts` (pure): what becomes of a film whose machine can't go on with it: `whatNow` says wait, move or start again, by what is in hand. All its times are in `goneLimits`. Test: `film-away.test.ts`.
- When a film's machine fails (`TranscodeJob.moveFilm`): `nextMachine` is the one place that chooses the next, by `goesOnAt`, in the order of its list. By the rule that list has just been made anew (`askAnew`, *The facts for that rule* above), and what follows about lists has nothing left to do. In a list without *Automatic* an entry on another computer that takes no new film by now (*Never*, paused, on battery, short of memory) isn't offered (`offered`, by the same `whyNothingNew` as at a start); the computer that the film is on isn't asked, so when its card fails its processor goes on. A worker's entry that is full by now comes after all others (`fullThere`), and right before those one where the film was only too slow, while another one does it well enough (`tooSlowThere`). The entry that wrote the header which the player has is neither. Both are asked by the film as it is now (`optionsNow`, by which `takePlace` counts it too: a smaller picture, the faster setting, its own settings) and without its own place (`factsNow`). The search only looks further down the list, so when the film moves those that were passed over for one of these reasons go to the list's end (`moveToNext`): by the next time that can be over. They stand behind the one that was the last then, which must not lose its tries by that: after a failed run one that was passed over counts as another machine (`hasOthers`) only while its worker is there, it is offered, it has room, no other header is in the way and its card isn't set aside. When the present machine has had its three tries (`RetryRule.isLast`), it's enough that its worker is there and it is offered. One that was never passed over counts also while its worker is away, but not while that is there and takes no new film. When it was a worker's card, that worker's processor is put into the list before any other (`listItsProcessor`), and counts as another machine before it is in it (`itsProcessor`). In MPEG-TS, with a header for each part, or while its player has no header yet, the film goes on there at once.
  With one header only the same encoder of the same FFmpeg is tried, and a run whose header differs is thrown away before anything of it goes out (`fitsHeader`). Where no machine can go on at once `leaveMachine` ends the run, and `lookAtMachine`
  asks `whatNow` until the film moves or its player gets 410 `start_again` (`giveUp`, `refusal`). What is finished goes out all that time (`FilmState.gone`). Test: `film-start-again.test.ts`; `pass` in `test/film-jobs.ts` lets the time go by.
  As long as its player has none, a run in another way (`tryFallback`) or on another machine (`moveTo`) begins the film anew: `dropUnsent` throws away what has been made.
  In Auto a quality that is made again gets a new list, in the order of now (*Load balancing*), by the rule with the film's present machine first. When its player has a header for it, `fittingFirst` puts the machine that wrote that first, or else the first one that may write the same.
  hls.js asks for a header only while it has none, so a new job has to fit the old one. Android's player asks again when it comes back to a quality, and takes the header that it gets then (`filmInit`); without that it got a 410 for this quality, left it out for a while and came back to the next 410.
  The entry that wrote it is in the list also when it is full (`wroteHeader`, `planChain`).
- When a film's worker is gone: `FilmState.gone` begins with `proc.away` (event `line`), or when the run is over and the worker isn't there (`lookForWorker`, `workerGone`), and ends when it is there again; without the run a new one begins there at once (`nextAtOnce`).
  Until then `lookAtMachine` asks `whatNow` as well. Parts are taken in, but no time counts for the run and nothing starts (`takeInParts`, `chooseRun`; `restartStuck` and `keepUp` don't look); `pace` goes on, and the worker hears of it at its return. What it made meanwhile comes in afterwards and isn't timed (`comingIn`).
  After 60 s the run is ended here. A film that had no run at work when its worker went is `away` as long as that is gone, never `lost`; a run that was lost at one worker is forgotten when the film moves. A lost run is no failed try (`filmRunEnded`), and *If it fails: Stop* doesn't hold for it (`nextMachine` doesn't ask). Test: `film-away-job.test.ts`.
  A conversion of unknown length is no film. When it fails it goes on by `nextEntry`: the next entry on a computer that is there and takes it (`offered`), whether that is full or not. Test: `share-jobs.test.ts`.
  A worker that is there all the time and loses one run after the other (`RemoteProcess.lostThere`: a new line took the place of the old one, and its end doesn't have the run) is two programs with one key. From the third in a row without a finished part (`goneLimits.runsLostThere`) it counts as gone for that film (`workerThere`), which avoids that whole computer for 10 minutes (`avoid` with `cardsOf`). A run that was away before never counts for that.
- `room.ts`: who stands still for a film that starts or runs short: only films on the same device (`RoomView.machine` = `TranscodeJob.device`). `planRoom` is the rule (pure), `RoomBudget` the 20 s a minute for each viewer, counted only while a converter really stands still (`stillSince`), `lookAtRoom` does it.
  A job takes part (`joinRoom`) when its options have `film`: one `FilmFor` for all qualities of a film, made in `playback.ts filmFor`. Live TV, remuxes, downloads, Play To, sound and muted previews have none.
  `roomTried` answers null for a film that isn't asking.
- `keepUp.ts` (pure but for `speedMemory`): `DelayMeter` measures, `nextStep` / `tooMuch` choose: the faster setting, another machine, a smaller picture, or the first or the last of these from the next film on. `TranscodeJob.keepUpView` gathers the facts, `keepUp` acts: it ends the run, and `chooseRun`
  begins the next. `readTest.ts`: whether the file can be read fast enough, asked before the film moves or the picture gets smaller. The picture changes in the middle of a film only when the app sent `midFilmSize` (web `deviceProfile.ts takesAnotherSize`), not in Auto, and in MPEG-TS only.
  A film from an address (`KeepUpView.address`; a network share is a file) or on a worker that doesn't say what it waits for (`worker: 'unknown'`) gets the faster setting only: it can be a connection that is slow.
  On a worker that says that its converter is what is slow (`worker: 'converter'`) a film goes through the same steps as here, and teaches the next ones there. Only `tooMuch` is about this server's processor alone.
  What a film has passed on already is kept by device (`FilmState.learned`, `learnedHere`), so where it goes on it can teach that one too. Only on a server alone it counts for all of its devices, as ever (`sharesWork`).
  A worker from 1.0.64 on says what its run waits for (`job.alive`, `RemoteProcess.waitsFor`; null from the loss of its line until the worker has said it again on the new one, and what still comes on the old one doesn't change it). While that is the network (`worker: 'network'`) a move is the only step, and the parts made then aren't timed in `FilmState.speed`, only in `all` (`takeInParts`, `paceOf`).
  Another machine (`move`): only by the rule, or with a worker's entry in the film's list (`asksElsewhere`), so without *Automatic* a server alone does as ever, also with two cards (with it a film can go from one card to the other); and not with one header for all parts. Who takes the film (`fasterMachine`): well enough and 1.25 times what it gets now, by the rule or as the next one in the list, never on the same device, or behind the same slow line. This server may go above its limit for that. It is asked last, and every 5 s at most (`goesElsewhere`).
  `leaveTooSlow` does it: the film avoids that device, or with a slow line that computer, and nothing counts as a failure. It comes right after a part, once the run's list says how long that is (`newestMayBeShort`, 1 s at most): afterwards nothing of a worker's list is taken any more, and the player would have to wait until the part is no longer in doubt (`endRunToMove`, `maybeShort`). A smaller picture and the faster setting on a worker wait for that list too. The films that stay there are measured anew (`measureAnew`), or all of them would leave one after the other. Tests: `keep-up-job.test.ts`, *another machine*.
- Auto: the player chooses the size and can't see why it runs short. `converterWord` (keepUp.ts) is what it is told with each part, `routes/playback.ts serveHls` sends it (`CONVERTER_HEADER` in `shared/src/types.ts`): `helping` (also when the film is about to move, asked as soon as it seems too slow), `slow`, `free`, or nothing. Nothing as well from when the film has gone to another machine until its first run there.
  `web/src/player/engine.ts` reads it, `abr.ts AbrController` waits or goes down by it (`converterNews`, `needsWord`), and `setLevel(level, 'gently')` changes the size after the part on its way. `scripts/lib/player.mjs` has a copy of these rules (`chooseLevel`).
  `leftForSmaller`: a size that the player leaves while its converter is slower than the film (`DelayMeter.slower`) teaches the next films (`leaving`), unless finished parts lay ahead of the player (`ahead`) or it had enough in hand before the change (`FilmInHand.before`). `RenditionManager.ensure` calls it before anything is stopped for the new size. Nothing is taught while the film has gone on to another machine and has had no run there (`FilmState.way`): what was measured is of the one before.
  `FilmFor.largest`: what is still too much in this film, until `lookForPlenty`. hls.js order that `engine.ts` relies on: the next part is asked for before `FRAG_BUFFERED` of the last one is told, so a gentle change is made at `FRAG_PARSED`.
- `speedMemory` (keepUp.ts): what a device manages, by `physicalKey`, kind of work (`workKind`) and number of conversions (`conversionsOn`). `playback.ts levelFor` lets a film begin with it, outside the cached plan. Sizes in it are those of a 16:9 picture as wide
  (`pictureSize`, `cleanSize`), never plain heights. By the rule a device that has needed a smaller picture comes last for a week (`sizeLearned`, `placing.ts needsSmaller`), and the first film that begins there after that forgets the size (`forgetSizes` in `levelFor`) and shows anew what it needs; by a list a size holds until a film has plenty to spare. In memory only; cleared by changed transcoding settings (`onTranscodingChange`) and a new hardware report (`setDetectReport`; a worker's own, when it isn't the one it sent before: that worker only). A film from before a change of settings or from an address teaches nothing (`remember`), but what it gives back counts.
- Disk: `util/freeSpace.ts` (`freeSpace`, `NO_ROOM`, `noRoom`). A full segment disk (`checkDisk`): whole parts stay, cut-off ones go, nothing starts until there is room again, never another device; note `filmNotes.diskFull`.
- What people read: `filmNotes`, in English, one about speed and one about the disk at a time, in `TranscodeInfo.notes`. Translated by `shared/src/i18n.ts translateFilmNote` (web `serverText.ts`, app `admin/format.ts videoNote`).
  Those about a machine that is too slow name the computer (`who`) unless it is this server. For the faster setting `FilmState.tooSlowAt` keeps the name, also for the next qualities in Auto (`abr.ts createJob`), wherever they are made.
  `startsSmaller` is one of the answer's `reasons` instead (`translateReason`; help link in `helpLinks.ts`). `i18n.test.ts` wants a translation of every note; `buffering.md` in the Help Centre quotes them.
  Which computer converts is `TranscodeInfo.computer` (a worker's name, in every mode; absent: this server). `sessionDetails.ts withJob` writes the note, `translateFilmNote` knows it, and a move is told at once: `switchTo` puts whoever has the film now into `info` (`whoConverts`), for its next run can be hours away when the viewer has paused. Test: `share-jobs.test.ts`.
- The film's real end (`lastPacketAt`, `filmEnd`): kept in memory per path and forgotten when the file's size or time changes. Past it a part answers 416.
- Watch out: write nothing but `p` or `u` to a converter's input and never close it: every other key resumes it, `q` ends it. Whoever starts one with keys reads its error output through
  `said()`, or the pause line ends up in logs and errors. End a paused run with `SIGKILL` only (`SIGCONT` throws on Windows).
- Watch out: a converter that doesn't answer the key gets one `u` and its run goes on unpaused; it is written off until the server restarts only when the run had made something and it has never answered before.
- Watch out: anything new that changes how a film is converted belongs in `TranscodeJob.way`, or a late upload of an earlier run gets into the new film.
- Tests: `film-*.test.ts`, `room*.test.ts`, `keep-up*.test.ts`, `read-test.test.ts`, `pause-control.test.ts`, `pause-keys.test.ts` (that and the keys in `room-converter.test.ts` need `VIBE_PAUSE_FFMPEG`: the shipped build). `test/fake-converter.mjs` stands in for the
  converter, also for one on a worker (its environment is described there), `film-stand-in.ts` where the test plays the converter itself, here or on a computer that helps (`helping`).
  `VIBE_CONVERSION_TEST` (a comma list: `keys` or `signals` to pause that way, `no-room`: nobody is held, `no-keep-up`: a slow film stays as it is, `no-speed`: no device's speed is measured) is for tests and measurements only, not for users' docs. CI's "Windows converter checks" names its test files one by one, and two machines share them (`--test-shard`): add a new film test there; a skipped one fails it.
  The first of the two starts with `scripts/windows-converter-check.mjs` on the shipped `ffmpeg.exe`: pausing and resuming with keys, ending it while paused, stopping exactly at a finished part, a speed test alone and beside a busy program (which says itself what it has had of the processor).
- Measure it: `scripts/conversion-rig.mjs <check>` (`--help`) plays films as the web app does, against this checkout or an unpacked release (`--root`), and prints one line of JSON per check. It is not part of `npm test` or CI: it takes minutes and a quiet
  machine. Results: docs/PERFORMANCE.md, "Conversions, measured".
  `speed` is about the figures by which films are given to a device: the server measures itself as ever, and each kind of film (`KINDS`, `makeKinds`: made like the pictures of the speed test) is converted once by everything that works here. The figure and how long it took come from the server's log (`madeInOneGo`: `goes to …, <x> to spare`, `run from part 0`, `ended after part`). `judgeFigures` says which films fail and which are only named; without a figure from the speed test it stops, or it would check an assumed one. Results: "Who converts a film, measured".
  What it shares with `scripts/worker-drops.mjs` and `scripts/sharing-evening.mjs` is in `scripts/lib`: `programs.mjs` (finding and starting Vibe, also as a worker, its first setup, its API, its converters, waiting, and ending everything also when the script crashes or its terminal is closed), `player.mjs` (`Player`: the web app's player without a picture; `FilmServer`: a server whose films are known and whose log is read; `errorsOf`), `films.mjs` (noisy test films) and `goBetween.mjs` (a line that can be broken or slowed down). `evening.mjs` is `sharing-evening.mjs`'s alone: what it judges by, tested in `sharing-evening.test.ts`. After a change there run `conversion-rig.mjs copy` and `worker-drops.mjs silent:2`.

### ffmpeg pipelines and hardware detection (`server/src/services/hwaccel.ts`, `hwdetect.ts`)
- Does: hwaccel.ts builds every video ffmpeg command (device args, full GPU / hybrid / software filter chains, encoders, GPU subtitle overlay); hwdetect.ts runs real 2 s test transcodes with those same builders and writes the detect report that steers playback.
- Watch out: QSV's `hwmap=derive_device=qsv` makes a second QSV device; overlay_qsv refuses frames from two devices, so QSV maps into `qs` with plain `hwmap`: always over DXVA2, over D3D11 / VA-API only with a GPU overlay. Only Intel HD 630 over DXVA2 is checked on real hardware; other paths are pinned by unit tests only. An ffmpeg exit code of 0 does not prove an overlay drew anything: check pixels.
- Watch out: detection asks small programs (nvidia-smi, vainfo, PowerShell, `ffmpeg -encoders`) through `util/tool.ts askTool`, never with `spawnSync`: it runs beside films, and one that hangs would hold everything up. `askTool` ends them when their time is over. (`transcoder.ts hasFilter`, `hasEncoder` and `ffmpegFeatures` still use `spawnSync` when nobody has asked before them.) Test: `hwdetect-tools.test.ts`.
- The tests themselves (`runFfmpeg`) go through `askTool` too, with `tail`: a driver may say any amount. Everything that detection converts calls `hardwareTest.run`, which tests replace; on a card through `testOn`, which starts nothing there while a program that had to be given up hasn't gone (`stuckOn`, `stillThere`; it gets 2 s for that, and the log names the card once). The processor's own tests always run; only its `libplacebo` test goes through `testOn`, because Vulkan runs it on a card of its choice (`ANY_CARD`: none may have such a program). Test: `hardware-test.test.ts`.
- Order: the processor's H.264 test, the test clips, the rest of the processor, then each card whole: with all its methods, which the report doesn't list together (Intel on Linux: VA-API and Quick Sync). After each, `setDetectReport(r, [])` stores a report with `incomplete` and `part` that keeps the last one's `ranAt` and `devices` and forgets no speeds; only the last report of a test has a new `ranAt`, forgets them and switches hardware on (`autoApplyRecommendation`; a test of single cards: below). After a time-out nothing more is tested on that card: the rest of the method (`MethodTests.over`), DXVA2 (`withQsvFallback`) and its other methods (`hung` and `leftOut` in `runDetection`; the same goes while a program of another method is stuck there), which keep what is known of them but aren't recommended by this test. A card of NVIDIA's without a free place for one of its tests doesn't hang (`MethodTests.noPlace`): it is tested to its end, and what it has shown counts, in the converter's words. All that stays `incomplete`, also in the last report. The method at which a card hung (`timedOutAt`) comes last on it in the next test; the report's order stays. `onHardwareTest` tells when tests run and what they store. Tests give other cards with `hardwareTest.cards`.
- `recommend` also writes the one line above the results: with no card that works it is that of the processor, or, when that has failed as well, its error. The app shows that one in red (`hwReason`). Test: `hwaccel.test.ts`, `apps/mobile/tests/admin-playback.test.mjs`.
- What has changed: `watchHardware` looks 5 s after the server's start (`initHardwareDetection`; not with `VIBE_NO_HWDETECT=1`) and once per start of a worker, after its first `welcome`; the scheduled task (`detectIfChanged`) and the worker's watch do so every 6 hours, and again after 10 minutes and then hourly while something was different, unanswered or incomplete (`watchTiming`). `compareCards` (pure) says which device keys to test: new ones, and those with another `driverVersion` or another model (`pciId`, `gpuSelect.ts anotherModel`) where both are known: on Linux another Intel or AMD card in the same slot has the same key, and with the same driver the same name; all cards when `runsIn` is another one (Windows: `session|0` is the background). `askCards` names in `unanswered` the kinds nobody answered for: their last list stays. A name alone, or a version or a model that is only now known, is stored without a test.
- `testDevices(keys)` tests those; the others keep their results under their numbers of now (`asPlacedNow` in gpuSelect.ts), `ranAt` stays, and only the speeds of the tested and the gone devices are forgotten. Without a valid report, or after a test that was broken off (`brokenOff`), it tests everything. What else the report says of ffmpeg stays that of the last test.
- When ffmpeg is there and a question to it fails (`ffmpegCaps`: `whole`, `started`), a test that nobody has asked for throws `NoAnswer` before it stores or remembers anything, and the watches look again: a test of single cards, and one of everything with `detectHardware(progress, { asked: false })` (a look, `scheduleDetection`, a worker's first one). `lookAtCards` takes that as an answer that is still open, not as a failure of the scheduled task; `testDevices` rejects for its other callers. A test of everything that somebody asks for, also while it is running, goes on with what it got.
  Two questions are an exception in a test of single cards: when `-hwaccels` or `-h filter=…` fails it goes on all the same. The report keeps what it says of them, and films ask what the filters can do again when they need it (`askFeatures`: `known`).
- All tests stand in one queue (`inTurn`). A test of everything that runs or waits is shared; `testDevices` shares only one that waits, and else comes after it. One of everything that is asked for during a test of single cards comes after that. A look that meets a test waits, goes by the report stored then, and leaves it to the next look when ffmpeg didn't answer that test. Between a look's last wait and its own test in the queue nothing may be awaited, or two looks test the same card.
- `testCard` (a card that is set aside, see above) stands in that queue too, but isn't counted (`inLine`): no look waits for it, and `onHardwareTest` says nothing. It is one H.264 conversion, done as the report knows it for that card, and leaves the report as it is. A card that no result names is tried as its entry means it (the record's `key` is that of `resolveTarget`); without such an entry it can't pass. Only when that says that the card doesn't work, a pass is followed by `testDevices`. NVIDIA's "no free place" (`hwaccel.ts noFreePlace`, looked for in `RunResult.stderr`, since `error` has only the first errors, as people read them) is neither a yes nor a no.
- `measureSpeeds({ idle, wanted, below })`: how fast the devices that work are, for `HwMethodResult.speed`. Started by a worker after its first `welcome` and by `index.ts` (there `wanted` is `placing.ts figuresMatter`: a film could go to another computer, or *Automatic* is chosen). Once a minute (`speedWatch`), while no conversion is at work on this computer (`idle`; the server's: `gpuSelect.ts atWorkHere`; a worker's also asks whether it is paused), it runs what is due: the processor in Full HD, then each card in Full HD and, where it can map the tones, in 4K HDR (`speedArgs`: a film's command with `veryfast`, H.264). Each test, and the making of its picture, is a turn of its own in that queue and no hardware test for the listeners of `running`. Tests replace `hardwareTest.speed` and `hardwareTest.picture`; `VIBE_CONVERSION_TEST=no-speed` switches it off.
  Due is a test whose figure is missing, or what `nextAt` says (in memory only): one that failed (`null` in the report, one line in the log) not before its device has a new result or `measureAgain(devices)` names it; one that failed where there is a figure already leaves that (`storeFigure`) and comes again like the next; that of this server's processor at once when the figure was measured with another number of threads than the setting says now (`SpeedFigure.threads`, absent with all; so it needs no listener, and a restart loses nothing); one during which other programs used more than a tenth again after 10 minutes, then hourly, but only at a look since whose last one they have used no more than that (`quiet`, from `speedTest.ts watchOthers`; not known after a sleep, and over with the first test that they disturb), and the higher figure counts meanwhile; one whose picture couldn't be written (`speedPicture` rejects with a file error) at the same times, and nothing is stored for it; so also one in 4K while less than `speedWatch.memory` is free (`lacksMemory`, asked before its picture and before its test: `util/freeMemory.ts`, null on macOS; in a container with a limit what that leaves). (A first figure, and one that somebody has asked for, never waits for a quiet computer.) Nothing of a device with which the computer has gone down is ever due (`speedNote.ts`). A test that a film ended and "no free place" say nothing. On a card it asks `stuckOn` first and puts its own program into `givenUp`.
  A figure goes into the report that is stored at that moment, with `setDetectReport(r, [])`: nothing that films have shown is forgotten, `ranAt`, `incomplete` and `part` stay. A new result takes the figures of its device over (`withItsFigures`), but not those of another driver, of another card or processor in its place (by its name, a card also by its model: `hasReplaced`), or of another way to convert (`waysOf`: what `speedArgs` goes by, so whatever that asks of the result belongs there too; a decoding test that hung and passes now is the usual case). After a test of everything all are measured anew, after one of single devices only what has no figure (`measureMissing`): one that never gets complete is tested again every hour. A server does the same with what a worker sends: another model is a new result (`registry.ts resultsByDevice`), and one that the worker hasn't tried yet doesn't get the figure of the last one (`untilTested`).
- The processor: `compareCards` knows only cards; `anotherProcessor` compares its name with the last report's, in `lookAtCards` and `runDetection`. Its `cores` come with the answer to the question which cards there are (`CardList.cores`: Windows `parseCores`, which has its own 3 s on top of the 10 for the cards, for all that a PowerShell has said is lost when its time is up; Linux `parseCpuinfo`) and are written together with its figure.

### Remote transcoding workers (`server/src/services/workers/`, `server/src/worker/`, `routes/workers.ts`)
- Does: pairing keys, worker connections and RemoteProcess (registry.ts); command rewrite to HTTP input/PUT output, the worker's command check and NVIDIA's own card number in it (protocol.ts); the worker program (worker/main.ts: `startWorker`, and `runWorker` for `vibe worker`; worker/mode.ts picks its own data folder before config loads); a relay between its converters and the server (worker/relay.ts); what it says about its computer (worker/guest.ts); what the server knows of each computer that helps (helpers.ts); tickets for one request (tickets.ts); how fast the line to each is (line.ts); the answer to a computer that looks for this server (searchAnswer.ts), and that computer's side (worker/search.ts, worker/follow.ts). See docs/REMOTE_TRANSCODING.md.
- Watch out: worker entries are only chosen for `remoteEligible` jobs (local file, VOD, no text-subtitle file); the job builds the command with the worker's detect report (`workerCaps`). Uploads are read in full before writing (ffmpeg closes without waiting for the answer).
- `worker/main.ts startWorker` is the worker, `runWorker` the command around it: arguments, exit codes, signals, its own words in the log, and its way in with the key. Whoever starts one gives it a `WayIn` (what is said before and with the hello, what a refusal means, with which headers a hardware report goes) and `server()`, asked at each try. Watch out: until `greet` is through nothing else goes to that server: `send` goes by `greeted`, and only then `base` and the relay move to its address (`relay.newLine(address, from, server)`); what has changed meanwhile is said right after. When `greet` throws `NotLetIn` at the address where films come from, their runs end, or the relay would go on asking there. The report goes by `Relay.request`, from the line's own address, and follows no redirect. `stop` ends everything but the process: what is new there and goes on by itself has to be ended in `rest` or `leave`. (A hardware test that is running goes on.) From then on nothing is taken from the server, and lines that were given up but aren't closed (`open`) end too. Whoever hears `changed` may call `stop` or `tryNow` from there, so it is called when everything is as it will be, and what would begin after it and go on by itself looks at `stopped` first; `end` itself tells nobody. (A hardware test calls it as soon as it begins: the welcome comes to that last of all.) An address that can't be one makes `connect` throw: the first time `startWorker` rejects and leaves nothing behind (`rest`), later it is a try that has failed (`tryAgain`, `tryLater`). What is left after a stop: `nothingLeft` in `worker-socket.test.ts`.
- Late uploads of a film: the media address ends with the run (`jobAccess`), the upload address takes a film's last parts until nothing new has come for `uploadGrace` (5 s) (`uploadAccess`,
  `RemoteProcess.lookAfter`, `Upload.heardAt`). `RemoteProcess.unwanted` asks the film (`FilmUploads`, made in `transcoder.ts`) before each step whether a part still fits; `arriving` are the parts on their way, for `nextRun`;
  a worker sends every header as `init.mp4`, and `FilmUploads.nameFor` keeps it under the run's number, also after the run's end; `RemoteProcess.headerLost`: it won't come any more (the same 5 s as for a run on this server, or nothing more is taken). `releaseRuns` ends all addresses of a stopped job. `routes/workers.ts watchSource` tells the run when its source couldn't be sent. Times of the worker program: `workerTiming`.
- A line that goes and comes back: a worker whose `hello` has `runs` keeps its runs (`Connection.keepsRuns`, `RemoteProcess.outlivesLine`: films only). `detach` and a `goodbye` set `RemoteProcess.away` (event `line`), and the run's own clock (`now`) stands still, so nothing of it counts as lost;
  `attach` sends `welcome` itself, with `keep`, `pause` or `end` for each run named, and tells the runs only after that. `lost` on a run's end: its worker is gone, can't be reached or no longer has it. All other runs, and all of an older worker, end with the line, marked `lost`.
  `tellRunsOf` loops over a copy: a film whose run ends can start its next one on the same worker at once. `workerOnline` and `startRemoteJob` ask the same (`readyConnection`). Times of the socket: `workerSocketTiming` (`identifyMs`: 10 s until the hello, looked at every second, and no ping before it), counted in looks, so that a server that stood still gives nobody up. After a `goodbye` the route sends nothing more, pings neither, and what still comes no longer counts as heard: a line left open is cut. What is stored then (`gone`, `lastSeenAt`, the hello) goes by `registry.ts note`: when it can't be written, as on a full disk, only the log says so, and runs, tickets and line tests are seen to all the same. Test: `worker-line.test.ts`.
- Hardware reports: the worker posts each one its test stores (`postReport`: one at a time, of those that wait only the newest), but to a server whose `welcome` has no `partReports` only the last of a test (one without `part`; `incomplete` doesn't tell, a card may have hung). `saveReport` keeps the stored result of a method that comes in `untested`, and forgets films' speeds for the whole worker with a new `ranAt` or `ffmpeg`, else only for the devices whose results differ (a driver version that is only now known is no difference, nor are `speed` and `cores`). `normaliseReport` keeps those two when they can be true. An `incomplete` report doesn't end `detecting` there; the worker's word does.
- One card (`requestCardTest`): `detect` with `card` to a worker whose `hello` has `cardTests`, answered by `card.tested`; the worker does it with `hwdetect.ts testCard`, so it knows the card from its own report alone. An older one, and a card without a key in the report, get a plain `detect`. Only an answer to an open question on the present line counts (`cardQuestions`). `endCardQuestions` ends them as `unreachable` when the line goes, is replaced or the worker is removed; `busy` after `cardTestTiming`. It never sets `detecting`: the page would say every hour that the hardware is being tested.
  What is stored and shown of a `hello` is what `helloOf` makes of it: a new field needs its place there, or the server never sees it.
  `hello.startId` is another one at each start of the worker program. `attach` compares it with the stored one before it stores the new hello, and after the `welcome` has gone out it tells cardsAside.ts of a start. Older workers have none, so their starts go unnoticed.
- Remove (`deleteWorker`) takes the connection out before it ends the runs, so that their films never choose that worker again; an error in one of them doesn't keep the rest. `RemoteProcess.release` also breaks off the film that is being sent (`sends`). What is stored or remembered of the computer goes with it: its record, *Use it*, its cards that are set aside and its losses (`forgetLosses`) before its runs end, what films have shown about its speed after that. Something new that is kept by worker id has to go there as well. The record and *Use it* go in one `db.tx`, before anything else: when that fails, nothing has changed. What is told of a change (`lookForChanges`) comes after the `db.tx`.
  Making a key needs `requireAdminDevice` and writes a `worker.pair` line in Activity; Remove writes `worker.remove`, for both kinds.
- Two kinds of computers help: those that were paired by the command (settings key `transcodeWorkers`, each with a `keyHash`), and those that an administrator has approved (`workers/computers.ts`, key `approvedComputers`: `{ format: 1, computers, removed }`, the last 50 removed ones by their public key). `registry.ts records()` answers both, so every function there that takes an id works for both; `update` writes only the row that has the id, and `workerForKey` looks at the command's alone. Watch out: a record without `keyHash` in `transcodeWorkers` makes older versions of the server fail, so nothing else may ever be written there. *Use it* lies in `workerComputers` for both.
  `approveComputer` goes by the public key: a known one stays the same computer (id, report) under its new name. It stores that and *Automatically*, unless *Only when the server is busy* is chosen, in one `db.tx`. A name that another computer has gets " (2)"; every name goes through `nameFrom` (`util/shownName.ts`), by command, at Approve and at a renaming. After Remove, `standing` says `removed`, and approved again it gets another id. An approved one hears `removed` on its line before that is cut. One that was never there is `testing`, not `new`.
  Proofs (`workers/proof.ts`, for both programs): keys, the six digits, and what the server and the worker sign at each line. Its bytes are fixed for good, and `worker-proof.test.ts` holds them. This server's own keys are in `workerServerKey`: that name has to end in "Key", or the diagnostics file would take the row along. Nothing connects by a proof yet. Tests: `worker-proof.test.ts`, `worker-computers.test.ts`.
- Who may knock. `workers/gate.ts enter`: 5 lines of an address (`limitAddress`) and 30 in all may be open that haven't said who they are (`gateLimits`); one more gets 429 `too_many_lines`. It is asked in `preValidation`, and a place is free after the right hello or when the TCP connection closes, for after `preValidation` an upgrade can still fail and no handler runs. `refusedLine`: one line a minute in the log for each address. `/workers/connect` has these and the 10 s, nothing else: a worker by command comes from anywhere.
  `workers/fromHome.ts whoAsks` is for computers that ask to join or were approved: 403 `web_page`, `proxied`, `this_computer` or `not_home`, in this order; `throughSomebody` notices a proxy that says nothing by the worker's own port (always false in a container). `VIBE_PAIR_THIS_COMPUTER=1` is for tests only. No route uses the two yet. In `util/rateLimit.ts` only `connect`, `report`, `line`, `media` and `out` under `/workers/` are exempt from the general limit: a new route there counts. Tests: `worker-gate.test.ts`, `rate-limit.test.ts`.
- The search on the home network (UDP 8484, whatever the web port is): `workers/searchFormat.ts` has the two datagrams, for both programs (a question has exactly 512 bytes, an answer never more; both for good), `workers/searchAnswer.ts` the socket and who is answered (`answerTo`: home addresses and this computer itself, 100 questions a second in all). It opens after Jellyfin's discovery, not with a loopback `VIBE_HOST`, a single IPv6 address there or `VIBE_WORKER_SEARCH=0`; with one IPv4 address only the network of that card is answered (`renderers/lan.ts inNetworkOf`; `localAddressFor` can answer with another card). An error of the open socket is about one datagram and never closes it; a bind that fails is tried again every minute.
  `askers()`: the computers that have asked for the first time, in memory, by `asker`, and only while new ones may ask to join (`workers/asking.ts mayAsk`: member `mayAsk` of `workerComputers`, else `APP_IS_OUT`). No program that is released asks yet. Names from other computers go through `util/shownName.ts` before they are shown, stored or logged; `util/net.ts isHomeAddress` is `isLocalAddress` for a real address of another computer, without Tailscale's. Firewall: rule `Vibe (worker discovery)` in `install-service.ps1` and `vibe.iss`. Tests: `worker-search.test.ts`, `setup-scripts.test.ts`.
  The other side is `worker/search.ts`, without settings and database. `searchServers`: one socket for each card and question, bound to that card with port 0 (another port makes Windows ask the person); an answer counts only from the port that was asked and from the home network, and then `/system/info` there says whether it is that server and can be reached. 32 are looked at, 4 at each address; for a paired worker one that is late gets the place of one that isn't its server (`letLateIn`), so that its server is found among many. `serverAt` takes what somebody types: `meant` refuses what `new URL` would turn into another computer's address (192.168.1 is 192.168.0.1 there), and a name is looked up once, with a time of its own, before a port is asked. `homeLookup` gives a name's home addresses only, for that and for the line to the server.
  `worker/follow.ts followServer` gives `startWorker` its `server` and `tried`: after 30 s without its server it searches by the server's id, and what it finds, or what is typed, takes turns with the stored address. Watch out: each call of `server()` is a turn, so only `startWorker` calls it. An address is stored (`keep`) only when the worker is let in there, never because it was found; with a stored https address nothing is searched. Nobody uses the two yet but their tests: `worker-search-client.test.ts`, `worker-follow.test.ts`, and `scripts/worker-search-check.sh` with two real servers in network namespaces (root, a built server, a few seconds).
- The relay (`worker/relay.ts`, on 127.0.0.1 with a port of the system's choice): FFmpeg takes a line that breaks for the end of its film, and doesn't send a part twice. So it reads its film there (`Reading`: read on at the byte with `Range` and `If-Range`, and done at the last byte, since the answer's `end` isn't heard while the film stands still) and leaves its uploads there (`Sending`: answered as soon as they are whole, then sent one after the other, in the order in which they were begun, until the server has them). `protocol.ts throughRelay` puts its address into a command that has passed the check.
  `startJob` in `worker/main.ts` opens a `RelayRun` for each converter, and `job.exit` waits for its `sent()`. SIGKILL and SIGTERM from the server close the run before anything else is asked, also when the converter is done and its last parts are still on their way. The converter's environment has no `http_proxy`: with it FFmpeg asks the proxy even for 127.0.0.1. The control connection is the `ws` client because that tells the addresses it uses, the server's and this computer's: the relay goes to the one and sends each request from the other (`newLine`), and the hello says so (`oneAddress`). When a request can't go out from its address (the error's `syscall` is `bind`; the code differs), the next tries go without it for `relayTiming.withoutMs`, or until a new line: on Linux an address can come back while the line from it lives on. The relay's own answer to the lookup of a name (`always`) has to come a moment later, as a real one does: a line that fails while `tls.connect` is still at it makes Node throw, which would end the worker with all its runs.
  How large an upload may be both sides ask `protocol.ts uploadLimit` (lists and headers have a small limit of their own): what the server breaks off never gets there, and the relay leaves it out instead of sending it again and again.
  `meaning` says which answers of the server count as yes, as "later" (again without limit), as no (five in a row) and as the end of the run (a 404 with the server's own `not_found`; any other 404 is a proxy's). `routes/workers.ts` has to keep to that: an answer that will never change mustn't be a 502 to 504.
  FFmpeg ignores the answers to its uploads and only waits when it gets no more film. So at `relayTiming.maxBytes` (over all runs) uploads are still taken, and the film stands still, but only while there is one that can be sent: without that nothing would ever become less (`Shared.full`). While FFmpeg itself takes nothing, the clock of the film's line stands still.
  The tokens in the addresses are secrets: its log lines name a part or a byte, never an address. Its listener needs `requestTimeout: 0`, or Node breaks off the part of a converter that has been paused for 5 minutes.
- Where a request comes from (`registry.ts fromItsLine`): a run's film and uploads (`jobAccess`, `uploadAccess`) and a ticket are only for the address of the worker's present line, or of its last one while that is gone (`attach` gets it from the route: `req.ip`, so `X-Forwarded-For` of a trusted proxy counts on both sides. The list of those can change under a line: its route asks again at each look at its socket, once a second, and `lineComesFrom` keeps the answer; until then the worker's requests hear "not now"). Both sides are compared by `util/net.ts plainAddress`: an IPv4 address without its IPv6 form and without the port that some proxies write behind it. Checked only for a worker that says `oneAddress` and whose line comes from the home network (`isLocalAddress`): over the internet one computer can have several addresses. The first refusal of each run leaves a line in the log with both addresses (`RemoteProcess.refused`), never with the token. Behind a proxy that sends no `X-Forwarded-For` for the WebSocket the line has the proxy's address (`silentProxy`: no such header, and the worker's own `port` isn't the one here). Then the address of the request's socket is compared instead (`through`), so whatever that proxy brings is taken. Not so when the proxy names the worker, or the worker is connected without it, be it on the proxy's own computer. Test: `worker-tickets.test.ts`.
  Any other address hears 503 `not_now`, which the relay takes for "later": for `relayTiming.withoutMs` it can have to send without that address, and at a new line its first requests can overtake the hello. Both functions throw that themselves, or `watchSource` would take it for a film that can't be read.
- Tickets (`tickets.ts`): for a request that is no run's, so that the worker's key needn't go with it. The worker asks with `ticket` on its line and sends the answer in the header `x-worker-ticket`. Good once, for 30 s, and for one purpose; at most 4 are open for each computer, and `endTickets` ends them with the line. Only hashes are kept. tickets.ts and registry.ts import each other: neither calls the other while the modules load.
- How fast the lines are (`line.ts`; all its times and limits in `lineTiming`). A helper's: `helperLineMbps`, the slower of its two ways, or what films have shown since. It is kept in memory (whoever asks at a start mustn't read the workers' records once more) and in the record (`WorkerRecord.line`); pages get `TranscodeWorkerInfo.networkMbps`.
  The test: `attach` calls `lineIsNew`, and unless there was a test within a day it is looked 20 s later, then once a minute, whether the computer may be used for that at all (`leftAlone`: not while it is set to *Never*, is paused, runs on battery or has a program on its whole screen), nothing is converted there (a run that stands still doesn't count), nobody's film runs short (`room.ts anyoneRunsShort`) and no other helper is being asked. Then `line.test` goes out. The same look begins a minute after a film has started that this line's figure has kept from a helper, alone or with that of its device (`lineKeepsOut`), when the last test and the last question are a day old; no new line is needed for that. The worker (`main.ts tryLine`, `testLine`) makes two requests, each with a ticket: `GET` and `PUT /workers/line`, for 3 s each, through `Relay.request`, so to the address and from the address that the runs' requests use. At most 256 MB go there, and 48 MB back (`maxBackBytes`): the shipped Caddy and Nginx settings take 64 MB from a request, so above 170 Mbit/s the way back had no figure behind them. Whoever gets the bytes counts them (`arrives`): the sender's count is too high by all that stands in the buffers. One request at a time on the whole server (`serveTest`), any other hears 503.
  A run that begins there or goes on ends it at both ends: the worker gives its request up (`speedTest.ts nextConversion`), and the server resets the connection (`lineIsNeeded`, `breakOff`), after which the worker's word about that test no longer counts. The server also resets what still comes when the worker has said its figures. Watch out: a connection that is only closed first carries all that the system has taken for it, up to a megabyte and more, which on a slow line holds up the film's parts for seconds. The server does it because Node can't reset a TLS connection, and the worker's can be one. (A proxy that takes an upload whole before it hands it on hides it from the server: there that rest still goes out.)
  It doesn't begin beside a speed test, nor that beside it, nor while the computer is paused, and a pause ends it. In all these cases, and when the server refuses a ticket (401: it knows the line's address no more, or not yet) or is busy (503), both figures in `line.tested` are null: that is no test, and the server asks again after a minute. One null: that way can't be tested here (a proxy that refuses a long upload, or keeps it until it is whole), and the other one counts. When nobody has answered the way back at all, or it got no ticket, that can be so only just then: both are null, until it is so three times in a row (`UNSURE_TESTS`). The debug log says why there is no figure, each reason once and not every minute: the worker's with the status or the error's code, or what else is at work there (`sayWhy`), the server's (`sayOnce`) also what PowerShell says when it has no figure for a network card. (Watch out: Windows PowerShell can end with 0 when that question has gone wrong.) Neither has a ticket, a token or a URL in it. An older worker never answers: after `answerMs` the next helper has its turn.
  Watch out: the server answers the `PUT` while the worker is still sending. With `Connection: close`, which Node sends by itself with `agent: false`, it would end the line right after that, and one answer in five was lost; so the worker asks for `keep-alive` and ends the line itself. What goes on all the same is cut after three times 3 s.
  Films correct it: while a run there that isn't to stand still says that it waits for the network (`waitsForLine`), every 5 s what the line has carried for all runs both ways is a sample (`routes/workers.ts` tells it: `filmGoesOut`, `pieceComesIn`), and the median of the last 10 is the figure, from the third on, until the next test. It is kept only when it differs from the present one by more than 5 % (`ANOTHER_FROM`): it swings by some per cent, and all workers' records would be written each time. Before that lowers the figure the disk is asked once for each film (`testReading`): a slow one looks the same from there. Only a film whose disk is fast enough lowers it (`tells`), not one whose file is gone, nor one of which too little is left to ask the disk for (`'end'`; it is asked again when the film is read from another place). A film goes out in pieces of up to 1.6 MB, as the system makes room for them: in much less than 5 s a sample says little.
  This server's own: `serverLineMbps`, what its network card says (`cardSpeed`: Linux `/sys/class/net`, Windows PowerShell) that has the address which a helper has reached (`attach` gets it from the route). Asked once an hour for each address, and a question that fails leaves the figure that is known; of several cards the slowest counts. null for a bridge, a tunnel, a container's card, Wi-Fi on Linux, macOS, and behind a proxy on this computer.
  line.ts and registry.ts import each other: neither calls the other while the modules load. What it keeps by worker id goes in `forgetLine`, what it keeps by job in `forgetSource` (`releaseRuns`).
- The worker program without its server (`worker/main.ts`): `withoutServer` marks its runs `away` when the line is lost, the next `hello` names every run in `jobs`, and at the `welcome` `judge` looks only at those that are `away`: one that has begun on the new line, also before its `welcome`, was never named. A run's last words (`LAST_WORDS` in `protocol.ts`, as many as `TranscodeJob.stderr` keeps) are said again at every `keep` and `pause`, filled up to that length: the same words twice in the server's memory would be another failure for `filmRuns.ts RetryRule`. A run that isn't over also says again what it waits for (`stuckAgain` must not blame a card whose film doesn't arrive). Both messages are marked `again`: `onWorkerMessage` takes what they say but doesn't call `heard`, or a converter that hangs would get its whole time again with each break.
  `Job.words` is what the run has said last, whether the server has heard it or not, and `Job.last` the word that it is over, kept until the server must have heard it: such a run stays in `jobs` for `workerTiming.endedMs` after that was said, and says nothing else any more. `letsRunsGoOn` is the last `welcome`'s word: with an older server everything ends at the loss, as it does after a 4001.
  A run whose converter couldn't be started (`spawn` throws, as on Windows with a file that something else holds) waits in `held` for its second and last try: it isn't in `jobs` and no `hello` names it. What the server says about it meanwhile has to be kept there (`job.signal`), and a lost line or a stop ends it.
  Code 4003 on the present connection is another program with the same key (our own old lines end at `ws !== sock`): back after `workerTiming.replacedMs`, and `lostMs()` has to be asked all the same, or the converters would never end. A try gets `openMs` with a run in `jobs`, else `idleOpenMs`: looking up the name is a part of it.
  `lostAt` (the first loss) and `tries` begin again at a `welcome`, not when a line opens: a proxy can take the line for a server that is gone. SIGHUP is listened to on Windows only (there it is a closed console window): `askTool` counts its listeners, and `nohup` needs that there are none.
  Priority: `startJob` puts each converter below normal (`util/lowPriority.ts belowNormal`). The worker itself has to answer in time on a busy PC: on Windows, where a scheduled task starts it below normal, it raises itself (`raiseToNormal`; a line in its log when that fails). So its converters get below normal there however low it was started; elsewhere one that starts lower stays lower. Test: `worker-socket.test.ts`.
- What a worker says about its computer (`worker/guest.ts`, `GuestState` in `protocol.ts`): in each `hello`, and as `guest` when it changes. This program knows `paused` (key `workerPaused` in the settings of its own data folder; `pause` from the server sets it and is always answered by a `guest`; when it can't be stored nothing changes, and the answer says so) and `freeMemory` (`util/freeMemory.ts`: null on macOS; in a container with a limit, or a service with one, no more than that leaves. Watch out: `process.availableMemory()` alone says next to nothing there as soon as some films have been read, for the limit counts the files that the system keeps in memory as used; so those are added); the other fields say "no" or "unknown". The worker itself refuses nothing while it is paused: whom to give a film the server decides. `state.freeMemory` changes only by steps of a quarter, so it is always what was said last or is about to be. Times: `guestTiming`. A `goodbye` says `why`; Ctrl+C is `stop`. guest.ts opens the database, so `runWorker` loads it itself, after it has looked at its options. Tests: `worker-socket.test.ts`.
  On the server (`registry.ts`): `guestOf` takes it field by field, `workerGuest` answers it while the worker is there (null also for an older one, which takes films), and `onWorkerChange` tells of every worker that comes, goes or says something new (a listener that throws only leaves a line in the log). `pauseWorker` (`PATCH /admin/workers/:id { paused }`) counts at once, and the worker's next `guest` has the last word. It is stored before the worker hears of it: when that fails, as on a full disk, the page gets the error and nothing has changed. What the server stores of the worker's own word, or of its line's speed, goes by `note` and only leaves a line in the log: an error in the middle of a worker's message would leave its line dead (nothing more is read from it, and it is cut 10 s later). The films that are there leave it if they can (`transcoder.ts leaveIfUnwelcome`). A new film leaves a paused worker out (`gpuSelect.ts whyNothingNew`, `ChainDeps.workerPaused`), and by a list so does one that has to move there from another machine (`transcoder.ts offered`), but for the entry that wrote the header its player has, and no codec is planned for one (`transcodeCodecFor`); `workerOnline` stays true, or the films that are there would be taken for lost. What `hearsOfGuest` stores is only for the pages, which show `paused` while the worker is away too. `WorkerRecord.gone` (since when, and the `why` of the goodbye; null: the line broke, or it didn't say) is written in `lineGone` and goes in `attach`. `workerOneAddress` also answers while the line is gone. Tests: `remote-workers.test.ts`.
- What is known of each computer that helps (`workers/helpers.ts`), from memory and the settings, never by a question to it: `helperNow` (whether somebody has chosen *Use it*, whether it is there, whether it `takesNew` films, why it comes last: `onlyWhenBusy`, its free share and memory), `speaksAgainst` (what at that computer keeps new films away: `takesNew` and the `state` on the pages both go by it) and `helpers` (who may help in Basic mode: chosen *Automatically* or *Only when the server is busy*, and there; one that is away isn't among them, also while it still has a film; `chosenToHelp`: also those that are away). *Use it* is stored in the settings key `workerComputers` (`{ format: 1, choices }`); null is "not chosen yet", and so is a value this version doesn't know. What a later version keeps there stays; what doesn't fit into that shape is dropped with the next write. `takesNew` doesn't look at *Never*: whoever chooses a machine has to leave such a computer out.
  A loss (`noteLoss`) is a line that broke without a goodbye: `detach` when it isn't `leaving`, also after a line was cut for silence, and `attach` when a new line takes the place of one. `lossLimits`: three within an hour, until an hour has gone by without one; in memory only.
  `onHelperChange` tells once of each change, but not of free share and memory: until then `helpers` and `chosenToHelp` answer the same. It compares all that is known (`known`), so it may be asked to look too often, never too seldom: after `onWorkerChange`, `setUse` and the end of the hour. helpers.ts and registry.ts import each other: neither calls the other while the modules load, so `onWorkerChange` is asked only when somebody listens. Pages get `use` and `last` in `TranscodeWorkerInfo`. Test: `worker-helpers.test.ts`.
- What the pages say of each computer (`shared/src/computerLines.ts`, copied to web and app): the server gives the facts in `TranscodeWorkerInfo`, older ones only `online`. `registry.ts stateOf`: `state`, the first that holds, and `since` (from `gone`; missing when nobody knows, then the line says no more than "offline"); `testing` only until the first report is there, whatever is measured later. `films` is `gpuSelect.ts filmsAt`: each viewer once, nothing that is only prepared; `activeJobs` counts converters. `routes/workers.ts convertsWith`: the processor and the cards with the figures by which films are given to them, those of a Full HD film and of one in 4K HDR whose picture keeps its size (`filmWork`, `deviceSpeed.ts knownSpeed`: null while a figure is only assumed), so a film or a slower encoder setting changes them on the page too. A card that has failed its test has the `error` of the first method that was tested; `lineText` puts it behind the line through the page's `hwText`. So has a processor that has failed its; and *Ready* has its green tick only when the processor or a card works. A computer that is paused, on battery or in use still says how many films are being converted there. One that is set aside isn't among the cards: `cardsAside` names it (the line of `CardsAside`). Nor is an adapter on Windows that fails and whose maker isn't known (`makerOf`): a virtual display is no fault of that PC. That it helps only when the others are busy isn't said of a computer that gets no films at all (`computerLines`, so web and app can't differ). How many films it manages goes by copies of two of `shareLimits`: `share.test.ts` holds them together. Tests: `remote-workers.test.ts`, `share.test.ts`, `web/test/computerLines.test.ts`.
- On the web `web/src/admin/OtherComputers.tsx` shows them, in both modes, right under *Detect hardware*. Its choices, Pause, Rename, the hardware test and Remove are requests of their own, not part of what "Save changes" sends; the answer of a PATCH goes into the list with `askAgain`'s `newest`, so an older list that comes later doesn't undo it on the page. One request at a time for each computer (`oneAtATime.ts`, shared with the app): what is pressed meanwhile isn't sent. Only of several choices in *Use it* the last goes after the first (`lastChoice`): with the arrow keys each step is one. (In the app the list to choose from can't be opened meanwhile.) Its controls are `aria-disabled`, not `disabled`, or they would lose the focus. So each of these requests has to end: `endpoints.ts` gives up on them after 20 s (`client.ts requestWithin`; `request` alone has no limit). When the list can't be had, the page says so in its place, and beside the last known states after a second question has failed (`askAgain`'s `failing`). It hands the list up (`onComputers`) to `ServerSettings.tsx`, and that hands it to the entries of `TranscodeTargets.tsx`, only when an id, a name, the connection or a report has changed (`changedElsewhere`): every time draws the whole settings page again. What a computer still waits for (`waitsFor`) goes by the mode and the list as they are set on the page, saved or not. The errors `worker_offline`, `worker_too_old` and `worker_unknown` (404: removed meanwhile) get their words in `web/src/api/client.ts errorMessage`. Tests: `web/test/computerCards.test.ts`; `scripts/e2e-smoke.cjs otherComputers` and `otherComputersWithoutAnswers`.
- The phone app shows the same (`OtherComputersPanel` in `apps/mobile/src/admin/TranscodeParts.tsx`, last on `app/admin/transcoding.tsx`, which asks for the list with `askAgain` and hands it to the entries of Advanced mode too). `admin/playback.ts aboutComputer` makes a card: its lines, what is said under *Use it* (`hint`), and *Use it* and Pause with what each sends. Both are there only when the answer has `use` and `paused`, never by a version number: an older server takes a change without a name for a new name, and the computer would be called "Worker". `computerErrorText`: the words for the three codes. One request at a time for each computer, as on the web (`oneAtATime.ts`), and `api/admin.ts` gives up on each after 20 s (`requestWithin`): the client's own limit only holds until an answer begins, but it hears a `signal` until the whole answer is there. The page keeps no list for a server that hasn't answered yet (`latest` is null), so a request to the server before can't put one there. Tests: `apps/mobile/tests/computer-lines.test.mjs`, `client-retry.test.mjs`; of `oneAtATime.ts` `web/test/computerCards.test.ts`.
- Tests: `remote-workers.test.ts`, `worker-socket.test.ts`, `worker-reconnect.test.ts` (what becomes of a worker's converters while its connection is gone, and when the worker itself ends), `worker-helpers.test.ts`, `worker-relay.test.ts` (the relay, also with the real converter), `worker-tickets.test.ts` (tickets, and what comes from another address than the line), `worker-line.test.ts` (how fast the lines are, with the real worker program behind a line of a known speed), `worker-line-films.test.ts` (what films show of them, and this server's own; both have their lines and computers from `test/worker-lines.ts`), `cards-aside.test.ts`, `film-source-lost.test.ts`, `film-job-failures.test.ts`, `film-headers.test.ts`; making a key: `security-fixes-2.test.ts`. `workerJob` in `test/film-jobs.ts` is a worker whose runs the test plays. `test/worker-program.ts` runs the real worker program for `worker-socket`, `worker-reconnect` and `worker-follow`, with a server that does what the test says.
- Try a broken line: `node scripts/worker-drops.mjs short` (Linux, a built server, about 6 minutes; `long` about 12, one case like `closed:2` about 1) closes or silences the line between a real server and a real worker while two
  players watch, decodes what they got and prints one line of JSON per case. A case says how they ask for the film: with one header for all parts, as phones and TVs do, with one for each part (`:per-part`), or in Auto as well (`:auto`, the web app's way). It counts by the debug lines `Conversion <id>: run from part …`, `… nothing new for <s> s`, `…; continued on …` and `Worker … connected from …`: keep their words. It is not part of `npm test`: CI runs `short` for pull requests (`ci.yml worker-drops`; a failed run keeps the logs of its servers and workers for 5 days; it isn't among main's required checks: look at it before a merge), `long` is run by hand before a release.
  When films aren't ready in time ("enough film: not within 60 s") the computer is too slow for so many cases side by side: `--at-once`.
- Try an evening: `node scripts/sharing-evening.mjs` (Linux, a built server, 4 processor cores and nothing else at work, for which it waits up to 2 minutes; then under 8 minutes) plays ten films, five at once, with a real server and two real workers that have a core each, while one worker is shut down, paused and there again and the line of the other one gets slower. At the end it prints one JSON verdict: each criterion (`criteria`) with what was measured and its limit, and one that could not be judged isn't met; and whether other programs were at work when it began (`machine`). It goes by the debug lines `Conversion <id>: goes to …` (with *it has a place here*), `… run from part …` and `… no longer counts as at work`, `A film shows …: …x counts now`, `The speed of … with a Full HD film is …` and `The line to worker …`: keep their words. By hand, not in CI: each figure is about time. Results: docs/PERFORMANCE.md, "Who converts a film, measured".

### Playback (`server/src/services/playback.ts`)
- Does: playback decision (direct / remux / transcode), sessions, `PlaybackInfo`.
- Owns data: `play_history` rows for live plays (a row per session, at start) and for the app's songs played from a file
  (`recordFilePlay`, method `file`, from the stop report on POST `/items/:id/progress` in `routes/library.ts`; emits
  `playback.file` for scrobblers and Your DJ, never `playback.start`/`stop`, so no webhooks / Home Assistant / Now playing).
  Subsonic scrobbles add the same (`recordSubsonicPlay`, method and platform `subsonic`; a scrobble sent again adds nothing).
- Watch out: songs keep no resume position, so `items.ts songPlays` remembers each song's last report in memory to count a
  play again; time paused is not listened (`scrobble.ts listenedMs`, `PlaySession.pausedMs`). Test: `music-plays.test.ts`.
- Uses: `playerPrefs.pickAudio` (primary, secondary, 'original' via `items.originalLanguageOf`), `skipSegments.markersForPlayback`.
- Watch out: the plan cache key includes the audio-language prefs; add any new decision input to it. (All but `headerPerPart`, which can only change the wished codec: Play takes over what was prepared without it.)
- Which file of a title plays: `fileChoice.ts` (pure: `interchangeable`, `matchAudio`, `matchSubtitle`, `chooseFile` with its rules), used by `playback.ts chooseCopy`. Only for apps that send `tracksFrom` and no `mediaId`,
  and only when the main (widest) file's picture would be converted. Track numbers belong to one file: never pass one on without the file it was read from. The wrong film must never slip in: length within 2 s, same edition, same marks in the name.
  `MARKS` lists every word for another version, above all for those as long as the film (black and white, sing-along, burned-in subtitles): a mark too many only costs a conversion.
  Why a copy wasn't used goes to the dashboard (`sessionDetails.ts copyNotUsed`, translated in `serverText.ts`). `util/onDisk.ts` looks for files without waiting for a disk that doesn't answer.
- A file that changed on disk since its last scan (other date or size than its row) is read again at the start, before the choice of tracks and also when it is
  prepared (`playback.ts catchUp` → `scanner.ts rereadChanged`): FFmpeg was asked for subtitle tracks that a tool had removed. Track numbers the app read from
  the old list become those of the same tracks (`renumbered`, kept in the plan as `numbers`). A file that can't be read keeps its row. Never for songs and music
  videos: a row with the new date tells the scan that nothing changed, and it would not read their new tags. DLNA and Play To still wait for the scan.
  So every start can wait for a disk, and a newer one on its device may be first: the older one must not end it (`startTurns`). Of an app with `tracksFrom` it
  ends as soon as the newer one comes; of any other only once the newer one starts its film, because some ask twice for one film and use either answer.
  Test: `changed-file.test.ts`.
- Requests about "the title" that mean one file (subtitle search, download, delete, OCR, AI subtitles, song search, trick pictures) take `mediaId`: `playedMedia.ts` (404 for a file of another title, else the main one).
- Watch out: `transcoding.maxConcurrent` counts what this server converts itself (`conversionLimit.ts conversionsHere`, `roomHere`), wherever it is
  asked for (`encoderLoad(except)` is the same without what ends with those sessions). That is every film with a place here (`gpuSelect.ts filmsHere`),
  once whatever the number of its qualities, plus whatever registers with `countEncoders`: converted downloads, DLNA / Play To conversions, live
  re-encodes, and the sessions (`playback.ts`: sound, muted previews, films of unknown length, and a film that has lost its last machine here, for its
  player will start it again). A new kind of encoder registers there. What doesn't count: a film on another computer (a muted preview does, wherever it
  is made), one that is all made, and a prepared one (`WarmSlots.transcodeCount` counts those that this server makes). `transcodeCount()` counts all
  films, for the dashboard.
- A film is refused only when nobody who has room takes it, this server or another computer (`transcoder.ts chooseMachine`). Sound and muted previews need
  room here, and so does a prepared film that this server would make (`canWarm`).
- A prepared film (`preparePlayback`, `warmup.ts`) is a conversion in hold until Play, which asks anew who converts it. By the rule (`transcoder.ts goesByRule`) it is made
  only where that is comfortable beside what its device plays, for that goes on until Play. At Play everybody is asked as if it weren't there (but `at` says that
  its computer has the memory for it already), and it is taken over where its machine comes first, or still takes it and does it well enough (`staysAt`). Else it is
  stopped, and the film starts with that answer. By a list it is taken over as ever, unless its computer takes no films now (`placing.ts takesFilms`) or this server has no room.
  What the same device had prepared before is over then, and so not in the way of the next one (`preparedBy`, by its job: a film of unknown length has no `film` to know it by).
  While its computer is there it never leaves that by itself before Play. It counts as a film only from Play on (`TranscodeJob.release`), and `noteChoice` hears of it once, when it is prepared.
- What is prepared gives way to a film that really starts, but only where that needs it: this server's limit for one that is converted here (`reclaimWarmTranscodes`, after the choice), the places
  of an entry or a card (NVIDIA's 12) for one that goes there (`makeRoomAt`). By the rule a start therefore sees no prepared films at the entries (`gpuSelect.ts placesAtStart`). A list
  goes by the entries that have room beside them, and looks past them only when it would refuse the film. But the ones that this server's limit would end, if the film is converted here
  (`WarmSlots.overLimit`, the same as `reclaim` stops then), don't count for it: they used to end before the choice, and an entry can take as many as the server does. So a list, and Basic
  mode without a helper, get the machine that they always got (`chooseMachine`'s `endsHere`). A muted preview runs beside what its own device has prepared: that holds its place for it,
  by the rule too, and never ends for it (`preparedBy`, `chooseMachine`'s `stays`). When nobody else has room the preview is refused. Test: `instant-play.test.ts`.
- A film that is already playing is never refused (`wasPlaying`: converted for this device now, or within the last 60 s): the server goes above its
  limit then, unless another computer has room. Nobody who has a place here is to lose it by that: a start that frees one isn't refused either (`conversionLimit.ts freesPlace`: the
  next episode, another channel). Each place is given away once: a start that waits for its picture before its session replaces the old one (Live TV)
  says so with `takesOver`. Vibe's own players end their session before they ask for the next title or channel: when a session whose conversion had its place here ends and
  there is no room even without it, its device keeps the place for 60 s (`playback.ts keptPlaces`, `leftBehind`, `Leaving.kept`).
  A film is all made, and counts no more, minutes before its viewer is at its end, and others can get room by that. Its session has the place for one more start all the same, until
  it ends (and its device for 60 s more) or a start replaces it (`leavingWith`): the server stands above its limit then, by one for each such viewer at most. Not for a film
  that another computer made last. The next start on the device that goes ahead takes the place away, whatever it is. `wasPlaying` knows a re-encoded channel like a film (for another quality of it, not on somebody else's quality: `joinOtherQuality`), and Play To remembers for each
  title of its session that the device has had a conversion of it (`QueueEntry.converted`: only the first one can be refused). Test for all:
  `conversion-limit.test.ts`, `share-jobs.test.ts`, `instant-play.test.ts`, `livetv-followups.test.ts`, `renderers.test.ts`.
- Watch out: `DeviceProfile.maxWidth` / `maxHeight` are DECODE limits: `decide()` refuses direct play AND remux past
  them (`widthOk` gates the remux too), so no client may take them from its screen or viewport. The web floors maxWidth
  at 1920 (3840 on a ≥ 3000-px screen, `web/src/player/deviceProfile.ts screenLimits`); the Expo Go static profile
  likewise (`apps/mobile/src/api/profiles.ts staticVideoProfile`, `decodeFloor.ts staticMaxWidth`, no `maxHeight`).
  Before 1.0.29 a 1080p MKV on a 1280×720 TV viewport, a 1366×768 laptop or iPhone Safari was transcoded for
  "resolution exceeds 1280". `DeviceProfile.maxOutputHeight` (phones and tablets, and web browsers off TV mode: screen
  height rounded up to 720/1080/1440/2160; left out on TVs, in TV mode, during AirPlay, on a foldable's outer display
  (`apps/mobile/src/player/outputHeight.ts onOuterDisplay`; a Flip's main screen keeps its cap) and in Expo Go) caps transcode
  output only, as a 16:9 box (`outputMaxHeight`); `decide()` ignores it. Tests: `qa-playback.test.ts`,
  `web/test/deviceProfile.test.ts`.
- Watch out: the film / episode start line is `<user> → <method>[ (warm)] "<title>" on <device name or platform>:
  <reasons>`, the same "on <device>" as the live lines (`livetv.ts logLiveStart`, and the failed-start WARN). Nothing
  parses it. Test: `qa-playback-log.test.ts`.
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
- Watch out: a plugin can't import the server's helpers and `ctx.net.safeFetch` refuses the LAN, so the example has a small
  `keyedFetch` of its own: its key never follows a redirect to another host. Test: `plugin-key-redirects.test.ts`.

### Subtitles (`server/src/services/subtitles.ts`, `autosync.ts`, `subtitleProviders/`, `subocr/`)
- Does: extraction/conversion and serving of tracks; online search/download; AutoSync (`autosync.ts`, pure alignment + route glue);
  OCR of bitmap tracks (PGS/VobSub/DVB) into text tracks with Tesseract (`subocr/`).
- OCR key files: `subocr/image.ts` (pure: PGM stream, text blocks, crops), `subocr/text.ts` (pure: Tesseract language
  choice, OCR clean-up, cues, SRT), `subocr/engine.ts` (ffmpeg sub2video → PGM pipe, Tesseract batches, `EventCollector`),
  `subocr/queue.ts` (jobs in `subtitle_ocr_jobs`, pipeline, runner), `routes/subtitleOcr.ts` (admin API). Task
  `subtitle-ocr` (off unless `ServerSettings.subtitles.ocr.scheduled`; a disk task). Web: `admin/SubtitleSettings.tsx`
  (settings + queue), `components/OcrSubtitleOffer.tsx` (per title, in the subtitle search). Tests: `server/test/subtitle-ocr.test.ts`.
- Owns data: a subtitle saved next to the video belongs to one file (`subtitle_downloads.media_id`), also when the title has
  another file with the same name and a different extension: only the owner replaces or deletes it. The other lists it as
  1000+, so both lists are renewed after a download or delete (`refreshSharedSubs`). A record outlives its media row: then the
  file that took its place replaces it. What was saved for a file with a longer name ("Film - Extended") is not listed for
  "Film" (`savedForLongerName`, by the subtitle's name and record); what people put there is, whatever follows the name.
  Tests: `server/test/played-media.test.ts`, `subtitle-providers.test.ts`.
- Owns data: OCR results are saved like downloads (`subtitle_downloads`, provider `ocr`, file id `s<stream index>`, title in
  `release`); `downloadedSubs` turns them into tracks with `ocrOf`. `subtitleTrackList(…, { preferOcr })` leaves a bitmap
  track with a text copy out of `burnIn` (setting `subtitles.ocr.preferOverBurnIn`, default on).
- How soon they show: a track inside a film is read from the start of the file, which takes minutes for a big one. Players show
  the growing file (`?partial=1`, `partialContent`), so `extractArgs` needs `-flush_packets 1`: without it FFmpeg keeps 256 KB back,
  a whole film's text. `readFrom` also reads 20 minutes from where the viewer is (`prefetchSubtitle` as playback starts, `&at=` from
  the web player and the app), local files only; `partialContent` joins the two. Test: `server/test/subtitle-start.test.ts`. How
  often a player asks is `shared/src/subtitlePoll.ts`: less and less often, and at once after a skip, when the presses have
  stopped (`MAX_STRETCHES` is 2, so a request per press would use both up on places the viewer only passed). The web player hears
  of a skip from the video's `seeking` (one that needs another stream loads the track anew), the app (`src/player/subtitleLoad.ts`) from `seekTo`. Tests:
  `web/test/subtitlePoll.test.ts`, `apps/mobile/tests/subtitle-load.test.mjs`, `skip-reports.test.mjs`.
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
- Watch out: hls.js 1.7.5 takes a header it has given up itself for a failure of the part it loads next. `engine.ts partLoader` keeps that from it. Without it a film with a header
  before each part can stand still for good after a skip, and for seconds after a step to another size, once a header takes longer than 100 ms.
- Watch out (Auto quality's seamless switch, `VideoPlayer.tsx seamlessRestart`): until React moves the media listeners to
  the new `<video>`, the old one still sends pause/timeupdate, so every listener checks `shown()`, and the swap sets
  `paused` itself. Its streams fail through `streamFailedRef`, like start()'s (transcode fallback, reconnect).
- Watch out: the server chooses the file, sound track and subtitle and names them in its answer (`audioIndex`, `subtitleIndex`); the player keeps them with their file (`fileFollow.ts`, `filmStart.ts`). The warm-up and the player
  build their request with the same `warmupCore.ts buildPlaybackRequest`: the server adopts a warm job only for an identical request.
- Auto's step from a copy up to the main file and back: `mainStep.ts`. What follows a stream that failed for good (the film's end, another file, reconnect, an error): `streamFailure.ts`, `hlsRecovery.ts`. A 410 with the code `start_again` (`answerCode`, `FatalCause.again`) is a reconnect
  also before the first picture and never counts against the file. Watch out: `answerCode` reads `response`, never `responseText`: the browser throws there for a part.
- Watch out: every `MediaCapabilities.decodingInfo` call goes through `capabilities.ts answerWithin` with
  `mediaCapsTiming.answerMs` (8 s, for a hung TV pipeline only: playback never waits for detection). Unanswered: video
  "not confirmed" (no HDR claim, a TV stays at 1080p); Dolby Vision keeps the MSE answer; audio unknown (null:
  multichannel claimed, Atmos not). An answer after the limit (`onLate`) re-runs that detection once with
  `answerMs × rerunFactor` (4) (`rerunOnce` in capabilities.ts and audioCaps.ts); the first result stays until the
  re-run completes, then `capabilitiesChanged` drops the cached profile. A re-run never starts another;
  `resetCapabilities` allows one more. `detectDeviceProfile` uses the video caps as soon as they are in and caches the
  profile only once audio is in too. Tests: `web/test/deviceProfile.test.ts`, `audioCaps.test.ts`, `audioCapsLate.test.ts`,
  `capabilities.test.ts`.

### Live TV playback (`server/src/services/livetv/livetv.ts playChannelOn`, `transcoder.ts` live mode, `web/src/player/LivePlayer.tsx`)
- Does: tuner and proxied channels become a shared HLS job per channel (copy or re-encode, from what the player says it
  decodes: `LivePlayRequest.capabilities`; older apps keep the platform rule); viewers of the same channel and kind
  share it (and, for a re-encode, the same quality). One info line per channel started (`→ live "<channel>"`, how, encoder); the job warns by channel name when
  it makes < 0.9 s of video per second over 2 minutes (`liveTiming.rateWindowMs`).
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
- Quality (1.0.32): `livetv.ts liveQuality` picks the re-encode's rung (1080p 8 Mbps, 720p 4, 480p 1.5, 360p 0.72) under
  `abr.ts bitrateCaps`: the user's max bitrate, the remote limit (non-LAN) and 80 % of the play request's
  `measuredBandwidth` (kbps, checked by `liveMeasuredBandwidth`: 400 if malformed). Below 8 Mbps a channel the server
  restreams (`proxy_streams`, tuners always) is re-encoded on the HLS path even for a player that could take the copy
  (a user's max bitrate or the remote limit alone does it too, as for films); MPEG-TS players keep the restream, and a
  provider channel the player fetches itself is never re-encoded. Lowered only for the measurement, with no encoder
  free on any copy: another running quality, else the full-rate copy for a player that decodes the channel and is
  re-encoded only to lower it (by the measurement, the user's max bitrate or the remote limit), not a `transcoder_busy`.
  A copy answers no `adaptiveMode`, so the app can't step it down. The shared-job key gets `@<kbps>k`
  below 8 Mbps, so each quality of a channel is its own job and its own upstream (a tuner). `playChannel` tries the
  viewer's own quality on every copy first (a `transcoder_busy` passes to the next copy, which may need no encoder;
  a full source drops its warm jobs and is asked once more). Only when one refused for want of a tuner, a connection
  or an encoder and none served it does `joinOtherQuality` run (1.0.33): `playChannelOn` with `fallback: { rank }`
  for each rank across all copies (rank 0 the viewer's own key, then the nearest rung at or below, the ones above,
  and the copy last for a player that decodes the channel), so the nearest quality on any copy wins; only a copy or a
  re-encode someone watches (not a warm one), so never an encoder more; then `fallback: { copy: true }`, the
  full-rate copy for a player lowered only for its connection. No caps here: the user's max bitrate and the remote
  limit can be exceeded when the server is full (a picture beats an error). Errors other than `isTunerFailure` (the
  account's stream limit) end it. The candidate lists are not deduplicated, so rank n is the same quality on every copy
  (a copy the player takes on one source and re-encodes on another). A `stream_failed` on a source where a job of
  the channel runs (`channelJobsOn`) is a provider's connection limit Vibe wasn't told (M3U): a job this viewer can
  join (the copy only for a player that takes it, `liveNeedsReencode`; a re-encode someone watches; never for
  catch-up) counts as full; otherwise, or when only catch-up jobs of the channel run there (`channelJobsOn(r,
  true)`, never joined), `dropWarmJobs` and ask that copy once more. In `playChannelOn` the encoder is checked first and stops nothing, since
  `checkConnectionLimit` stops warm jobs and this device's own to make room: a start refused for the encoder must not
  stop the copy it can join. With the source full too, `connectionRefusal(..., free: false)` gives the source's error
  (`source_busy` / `tuner_busy`), as 1.0.32 did. `reclaimWarmTranscodes` (prepared films' encoders) runs only after
  both checks pass, for a re-encode that starts. An MPEG-TS upstream remuxed for an HLS player is lowered even when not
  `proxy_streams`. A re-encode answers `maxBitrate` (its kbps) and, unless catch-up or at the 360p floor,
  `adaptiveMode: 'restart'`, so the phone/TV app's stall step-down (`maybeStepDown`, never for catch-up) restarts it
  lower; `stallAbr.restartStreamKbps` takes a live stream's `maxBitrate` as its rate. Test: `livetv-remote-quality.test.ts`.
- Watch out: `devices.app_version` and `remote_addr` are written at sign-in only; they don't say what app or network a
  phone uses now. A live session's "stalled N times (X s)" line can be far below the freeze the viewer saw.
- Watch out: a browser player sits a few seconds behind the newest segment, and every late segment stalls it. After a
  stall `LivePlayer` holds until 8 s are buffered (`holdLiveStall`, max 12 s), and not again until the picture has moved,
  so `watchStall` still reconnects a dead stream. Test a change with a real cold start, not a channel already running
  (that one starts 12 s back and looks fine).
- Watch out: during a hold the `<video>` is paused but the viewer is watching: anything that reads `video.paused` as
  "the viewer paused" must also check the hold (`heldPaused()` in LivePlayer; `data-live-hold` on the element for the TV
  remote's Play/Pause keys in `tv/spatial.ts`). Those keys are ignored unless trusted: test them with real key events
  (Playwright CDP `Input.dispatchKeyEvent`, keyCode 415 Play / 19 Pause), not `dispatchEvent`.
- Copy or re-encode: `livetv.ts liveNeedsReencode`, used by `playChannelOn`. Radio never; `reencode: 'always'` always.
  A player that sends `capabilities: { videoCodecs, interlaced }` (checked by `livetv.ts liveCapabilities` for the play
  route: ≤ 16 names of ≤ 32 chars, `interlaced` boolean, else 400) gets the copy unless the channel's codec is known and
  not in its list (`channels.video_codec`, from the HDHomeRun lineup's VideoCodec; null for other sources) or the
  channel is broadcast video (`isBroadcastSource`) and `interlaced` isn't true. No capabilities (older apps): the old
  rule, `reencode: 'broadcast'` and the `ios` / `tvos` platforms re-encode tuner channels. Tests:
  `livetv-client-decode.test.ts`, `livetv-followups.test.ts`.
- Watch out: a run that could not open its input, or lost it, is not a hardware failure. `transcoder.ts
  inputFailure(stderr, input)`: "[in#0 @ …] Error opening input: <why>" (ffmpeg 6.1+) or "<input>: <why>" (6.0 and
  older), or, for a remote input that had opened, protocol/demuxer network or HTTP errors with nothing from a decoder,
  filter, encoder or GPU. "Error opening input files: …" alone is NOT one (a bad -hwaccel / decoder option prints it);
  worker runs are never classified. Such a run skips `tryFallback` (no GPU → CPU decode → software walk); a live channel
  that never made a segment fails at once (`job.inputFailure`, no reconnect); a refusal later gives up after
  `liveTiming.refusedGiveUpMs` (60 s) instead of `giveUpMs` (5 min). The exit handler (`runEnded`) waits ≤ 250 ms for
  stderr to end first: Node can report the exit before it. Tests: `live-input-failure.test.ts`, `live-recovery.test.ts`.
- Watch out: an HDHomeRun refusal is explained only AFTER it happened (`upstreamStartError` → `hdhrRefusal`: one GET of
  the stream URL, X-HDHomeRun-Error read, body closed at once). Never ask before a start: the GET tunes a free tuner.
  804/805 → 503 `tuner_busy` (plus an INFO line naming what each busy tuner is tuned to, from status.json), 806/807 →
  502 `no_signal`, other codes → 502 `stream_failed` with the device's words. `isTunerFailure` includes `no_signal`, so
  `playChannel` and the restream route (`openChannelStream`) try the next device. On `tuner_busy` / `source_busy`
  (`isSourceBusy`) `playChannel` first drops this server's warm channels on that source (`dropWarmJobs`) and, if it
  dropped any, waits `liveRetryDelay.ms` (500) and asks the same device once more (the restream route doesn't). One
  WARN per failed start: `Live "<channel>" did not start for <user> on <device>: <reason>`. Tests:
  `livetv-refusal.test.ts`, `livetv-failover.test.ts`.
- Watch out: `checkConnectionLimit` answers `tuner_busy` for tuner sources and `source_busy` for IPTV (`isBroadcastSource`;
  the provider's name and count); players translate both (`web.livePlayer.tunerBusy` / `sourceBusy`). An HDHomeRun
  refresh (`doRefresh`, `applyTunerCount`) reads discover.json `TunerCount` (1.5 s limit, never holds the refresh) into
  `live_sources.max_connections`, remembered in `options.tunerCount`; a value that differs from it (set by hand or SQL:
  no admin field) is kept. So the limit, `sourceBusy` and DVR conflicts (`dvr.ts recomputeConflicts`) apply to
  HDHomeRun too. Test: `livetv-source-busy.test.ts`.
- Watch out (DVR, fallback mode): a recording may use any copy of its channel (`livetv.ts channelCopies`: its own, then
  `backupRows`' order). `dvr.ts planRecordings` puts running recordings on the source they record from
  (`recordings.via_channel_id`; a copy deleted since counts nowhere), then scheduled ones by priority on the first copy
  with room for the whole window (`channelCopyIds`: one query); no room anywhere is a conflict. `tick` checks the flags
  again whenever a recording is due, then starts them highest priority first. At start, `recordingCopy` takes the copy
  it is counted on (the planned one; for a resumed part the one it recorded from) if its source has a connection free
  now (`activeUpstreams` plus the running recordings waiting between two parts that the plan counts there, below
  `max_connections`; no HDHomeRun status.json check), else another copy with one free that leaves every
  higher-priority recording on the source the plan gives it (`displacesHigher`: a re-plan with it pinned there), else
  the counted copy anyway. A start on another copy than counted checks the flags again. The plan is greedy: it never
  moves an earlier recording to make room. Separate mode: own channel only, as before, except that the flags are
  checked again before a start (a recording that no longer fits fails as a conflict instead of starting over the
  limit). `applyRules` plans once for all the airings it adds (`addRecording` batch). The API shows the own channel;
  `tick` checks the owner's access to it only. `livetv.ts DUP_KEY` is indexed as written (`db.ts channels_dup_key`):
  change both together, or every copy lookup reads the whole channels table. Test: `dvr-fallback.test.ts`.
- Watch out: a column filled only at a source refresh (`channels.video_codec`, TunerCount) needs a migration that marks
  those sources due (`db.ts HDHR_REFRESH_DUE`: `last_refresh_at = NULL` for hdhomerun), or upgraded servers run without
  it for up to `refresh_hours`. Test: `livetv-codec-backfill.test.ts`.
- Watch out: ffmpeg error text that reaches logs, the dashboard (`hwFallback`, `failed`), players, recordings or webhooks
  goes through `util/redact.ts redactUrl` (scheme + host + port kept; user:pass, path and query hidden), and so does the
  debug ffmpeg command line. DVR: `dvr.ts errorTail` redacts before taking the last 300 chars (`recordings.error`
  reaches other DVR users, the WebSocket, webhooks and Home Assistant). Tests: `live-input-failure.test.ts`,
  `dvr-redact.test.ts`.
- Watch out (web): `LivePlayer` sends `capabilities: liveDecodeCapabilities()` (capabilities.ts): `['h264']` plus
  `'hevc'` when MSE (or Safari's native HLS) takes it, never `mpeg2video` (hls.js/MSE can't); `interlaced` =
  "Decode live TV on this device" (`liveDecodeOnThisDevice`, localStorage `mediamax.liveDecode` '1' / '0'; unset: on
  everywhere except Samsung, LG and Hisense TV browsers, `isTvPlatform`, which stalled on copied broadcast video, Samsung
  0.9.15; the switch shows in Settings → Playback → This device in TV mode). TV mode itself doesn't matter
  (`liveDecodeCapabilitiesFor({ hevc, decode })`). `Multiview` tiles send `liveTileCapabilities()`: interlaced always
  true, so tiles stay copies shared with other viewers and only MPEG-2 is re-encoded (deinterlacing every tile took one
  encoder per tile, the whole default `maxConcurrent` of 4, and, for a channel another device watched as a copy, a
  second tuner). `reencode: 'always'` is only the last step for a stream that attached and couldn't be shown; the web
  no longer sends 'broadcast'.
- Watch out (web): a failed start REQUEST is the server's answer (`tuner_busy`, `source_busy`, `no_signal`,
  `transcoder_busy`: translated by `liveStart.ts liveErrorMessage`, `LIVE_ERRORS`; other codes show the server's text)
  and is never retried as a re-encode (that takes another tuner or encoder slot). Only a stream that attached steps down:
  `startWatchStep` (20 s with no progress, or sound with `videoWidth === 0` on a server-made stream of a non-radio channel,
  `watchPicture`; a stream straight from the provider may be an unflagged audio-only station, so it isn't checked) →
  MPEG-TS → HLS → re-encode; `tileFatalStep` (multiview: an HLS copy that fails before it played → re-encode once). Retry
  is `play(false)`: back to the capability-based choice. Test: `web/test/liveCaps.test.ts`.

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
- Watch out: episodes TMDB doesn't list are asked again after a day (`extra.metaAskedAt`), not on every scan. TMDB calls
  take 30 ms slots (`tmdb.ts call`). Test: `metadata-retry.test.ts`.
- Watch out: a 429 or 503 holds back every request to that service (`http.ts gate` / `refusedBy`), longer while it goes
  on: 1 s doubling to 5 min, or a Retry-After (seconds, decimals too, or an HTTP date) followed up to an hour; a
  Retry-After of 0 or a past date gets the escalating step (`parseRetryAfter`). The gap between requests stays doubled
  for 10 min after a hold; a refusal in those 10 min carries on from the last step unless the service answered 5
  requests in between (`Hold.answers`); a run that never got an answer is dropped 10 min after its hold ended
  (`closeStale`). A request whose wait would pass its caller's limit, counted from the start of the call over all 3
  tries (`providerFetch` deadline), fails unsent (`ProviderError.held`): 10 s by default (anything serving a request:
  Fix match, Your DJ facts, playlist sign-in and listing), 60 s inside `inBackground` (enrichLibrary,
  retryMissingMetadata, retryMissingMusicArt, Recognise music, identifyUntagged, `playlistImport/index.ts
  startPlaylistImport`); limits in `holdWaitLimits`. `isUnavailable(e)` = 429 / 503 / held; network errors, timeouts
  and the OMDb/MDBList daily caps are NOT (an unreachable provider must not keep titles unfetched for ever).
- Watch out: a refusal is not an answer about the title: `applyBuiltinProviders` returns `{ changed, unavailable }` and
  leaves `providers_fetched_at` alone (the next scan asks again); the artwork retry doesn't count it in `artRetries` (if a
  picture came anyway, `providers_fetched_at` is cleared so the busy provider is still asked). One WARN when a service
  starts refusing (a run that starts within 10 min of the last WARN gets its WARN once it is still refusing 10 min after
  that one), one INFO when a warned run ends; never one per title. Holds live in memory per process. Tests:
  `provider-rate-limit.test.ts`, `music-art-retry.test.ts`, `metadata-retry.test.ts`.

### Music player extras (web `web/src/player/`, app `apps/mobile/src/state/music.tsx`)
- EQ: `eq.ts` (bands, presets, per-device storage; test `web/test/eq.test.ts`) + `EqPanel.tsx`, wired in `musicOutput.ts`. Web/TV only.
- Normal / DJ mix switch: `NowPlayingScreen.tsx` (web only; the mix itself is `djEngine.ts`). The app's Now Playing has no DJ mix.
- Explicit badge: `utils/explicit.ts` + `components/ExplicitBadge.tsx` (web and app). Advisory comes from tags
  (`server/src/services/music/tags.ts parseAdvisory`, MP4 `rtng`) and Deezer (`metadata/providers/deezer.ts`,
  `builtin.ts applyTrackAdvisories`); `MUSIC_TAG_VERSION` in `scanner.ts` re-reads tags once. CarPlay/Android Auto get
  `explicit` on nodes and now-playing (`modules/mediamax-car`).
- Radio stations in the music player: `player/station.ts` (web and app) turns a radio `Channel` into a `station` queue item
  (id `livech:<id>`) played via `POST /livetv/channels/:id/play {forceHls:true}`; no seeking, a LIVE pill instead.
  Car: `src/car/tree.ts` `music:radio` / `tab:radio`, `CarMediaType 'station'`.
- App radio and random play: `app/radio.tsx` + `src/player/radioOptions.ts` (seed / genre / mood / beat / decade → `DjMixRequest`,
  moods use `energyMin`/`energyMax` percentiles: `dj/mix.ts energyBand`), `state/music.tsx startRadio` / `playRandom` (`radio` state;
  random play fades like any other queue). Entry points: Now Playing chip (opens the Mix it sheet), `MusicDetail.tsx` album/artist buttons, `app/library/[id].tsx`.
  `app/radio.tsx` now only serves seeded radios (song / album / artist); the Library-tab Radio tile and the Radio / Random chips are gone.
- Music Home (the music library's first chip, `src/components/MusicHome.tsx`; pure model `src/player/musicHome.ts`, test `tests/music-home.test.mjs`):
  your playlists + New playlist (`NewPlaylistSheet.tsx`), Radio mood tiles (one tap: `startRadio(radioRequest({ mood, libraryId }))` then Now Playing,
  a failure shows under the row), Mix it (`RadioMixSheet.tsx`: mood, beat, decade, genres; the only place beat and decade remain), Genres (top
  `HOME_GENRES` 8 big genres from `GET /music/genre-families`, `genreTiles` expands to More genres, never raw tags), Find a genre (`searchGenres`, up to
  `GENRE_RESULTS` 20, tags and families; typed text only), Shuffle all, Made for you. `homeSections` drops Genres when the library has no families.
  Radio of a big genre sends `DjMixRequest.families`. Car: `src/car/tree.ts` Music has a "Mood & genre radio" folder (moods + big genres).
- App fades and gapless joins (`src/player/crossfade.ts`, pure, tests `tests/crossfade.test.mjs`): the phone and TV app is a plain
  music player (no Automix, Your DJ, DJ screen, radio host or Mix on the app; the web and the server keep the DJ). One
  setting, Settings → Playback → Crossfade seconds (`musicCrossfadeSec`): Off (0) or 1-12 s. The server always sends a
  number (0 for anyone who never chose), so the phone plays its 0 as 5 s (`effectiveFadeSec`, `DEFAULT_FADE_SEC`) until
  the listener picks a value in the phone's Crossfade sheet, then follows the stored value, Off included; a non-zero value
  (e.g. 8 s set on the web) is always played as it is (owner, 2026-12-18). "Picked on this phone" is a per-device flag per
  server and user or profile (`src/player/fadeChoice.ts`, `src/state/fadeChoice.ts`, AsyncStorage
  `vibe.music.fadeChosen.<serverId>.<userId>`, tests `tests/fade-choice.test.mjs`), false until read; the provider and
  Settings read the same flag. So Off picked on the website plays 5 s on a phone until Off is picked there. `joinPlan` decides each pair of songs: an album played in order
  with the audio running on is a gapless join (`isGaplessJoin`); the same album in order with real silence between, fades
  Off, or no known length starts the next song when the current one ends; otherwise `crossfadePlan` gives an equal-power fade between the audible ends (silence
  skipped), at most a third of the shorter song (no known length: the next song still starts at the end). Music tracks
  only (`fadeApplies`); audiobooks, podcasts and video never fade. `state/music.tsx` plays on two expo-audio players: the
  standby loads the next song `PRELOAD_LEAD_MS` (15 s) ahead, `handoverAction` decides when to start it, and `FadeRunner`
  steps both volumes (a 50 ms timer plus every player status update, because Android pauses JS timers in the
  background). A pause, seek or track change during a fade cuts it (the current song stays at full level); skip completes
  it. `nextQueueIndex` / `trackEndLoadsNext`: Repeat One never fades into itself, Repeat All fades from the last song to
  the first (a one-album queue joins as an album, not a fade), the end of the queue preloads nothing. `previousAction`:
  Previous restarts a song that has played more than `PREVIOUS_RESTART_MS` (4 s), else goes back (the first song restarts). Casting plays without fades or
  a standby. Old preference keys (`automix`, `automixStyle`, `advancedDj`, `djRules`, `radioHost`, `yourDj`,
  AsyncStorage `vibe.host.muted`) are no longer read.
  Watch out: expo-audio's iOS `seekTo(s)` lands anywhere near `s` (AVPlayer's default tolerance); every seek of a music
  player goes through `seekExact` (`tests/crossfade.test.mjs` lists the only direct seeks).
  iOS: `apps/mobile/patches/expo-audio+*.patch` keeps `setPlaybackRate` from re-assigning the pitch algorithm (dropouts).
  Now Playing on phones scrolls as a whole; its panel is a full screen tall (`app/music.tsx panelH`).
- Watch out: the server's DJ plans blends for a mixer with EQ, filters and echo (the web); the app never plays those plans. It
  plays only the plain fade of `crossfade.ts` (a volume-only blend of 15-30 s sounded like one long crossfade, owner, 2026-12-13).
- Radio on the app asks `POST /dj/mix` with `mode: 'radio'` and no preset (`radioOptions.ts`), and asks for more when 5 songs are
  left (`state/music.tsx RADIO_LOW_WATER`). A failed top-up is asked again after `TOP_UP_RETRY_MS` (20 s, `topUp.ts topUpDue`),
  checked on every player status update (Android background too) and the 10 s progress timer; a Radio that runs out of matches
  plays out what it has and is not asked again every 20 s (`topUpFailedAt`); each new song while the queue is low asks once; one that finds nothing at the start says "not enough music" (`radioFailure.ts`). Tests: `tests/top-up.test.mjs`, `tests/radio-plain.test.mjs`, `tests/radio-failure.test.mjs`.
- Pick up where you left off: `musicResume.ts` (`shared/src`, synced) keeps the queue, song, position and shuffle on the device per profile
  (web localStorage, app AsyncStorage per server and profile), and in `radio` what keeps the queue going: a Radio, a mix with Endless on (web), Shuffle
  All (app), with the request it asks for more with, never its `history` or `count`. What goes in and how it carries on: web `radioTopUp.ts`
  (`radioToSave`, `restoredRadio`, also the top-up requests themselves), app `radioResume.ts`. Your DJ comes back as an Endless mix (the server forgets its
  sessions after a few hours); a big source's pages still to come are not kept. Restored paused (`parkedRef` in both `music.tsx`): until Play (or
  another song is started) nothing loads and the server is asked for nothing: no plan or analysis, no top-up, no songs kept ready (`isParked`).
  Watch out: whatever starts a song calls `unpark()` first, or the song the queue is parked on never plays. Tests: `web/test/music-resume.test.ts`,
  `web/test/radio-resume.test.ts`, `apps/mobile/tests/music-resume.test.mjs`, `apps/mobile/tests/radio-resume.test.mjs`.
- A start that waits for the server (Radio, Play as mix, Your DJ, Shuffle all, Play and Mix on an album or artist on the web) can be answered after
  something else was started. Everything that puts a new queue in place or empties it calls `newStart()` (`radioQueue.ts startCounter`) when it is
  pressed; after each `await` it goes on only if `isNewest()`, else it changes nothing and shows no message, also for a failure. The app's
  `startRadio` / `playRandom` then resolve null (false = the caller shows why). Restoring the kept queue is not a start. Watch out: a new way to start
  music needs both. Tests: `web/test/radio-queue.test.ts`, `apps/mobile/tests/radio-queue.test.mjs`.
- A song can be in the queue twice (a small radio going round, a saved playlist): find an entry by its index, or by id from the current one on, never the first
  with that id (`car/tree.ts resolvePlay`). In the app the two entries can even be the same object, so `current` doesn't change: `advance` and `jumpTo` force the load.
- App song menu: `src/components/SongMenu.tsx` (+ `SongMenuButton`, the ⋮ on a row) on album / playlist rows (`MusicDetail.tsx`, with
  Move up / down on reorderable playlists), search songs, an artist's Appears on, and Now Playing's More chip. Its actions are
  `src/player/songActions.ts` (tests `tests/song-menu.test.mjs`). Play next / Add to queue start the song when nothing would
  play it (`startsNow`: nothing loaded, a live station, a queue that ran out). Play next goes after the song fading in during a
  crossfade (`upNextAt`); Add to queue after earlier additions (`addToQueueAt`, `addedRef` in `music.tsx`, cleared by `playQueue`),
  which stay in place when the queue changes. Watch out: iOS shows no second sheet while one is closing, so Add to
  playlist opens from the menu's `onDismiss` there (`OptionSheet onDismiss`, iOS only).
- Damaged tracks: `server/src/services/damaged.ts` + `routes/damaged.ts` (`POST/GET /items/:id/damaged`, admin `GET /damaged`,
  `POST /damaged/scan|dismiss|delete`; table `damaged_reports`). Delete removes files only inside the item's library folders.
  One-tap Report on Now Playing, tap again to cancel (`DELETE /items/:id/damaged`; app `app/music.tsx`, web `components/ReportDamagedButton.tsx`; reason `reported`); admin pages
  app `app/admin/damaged.tsx`, web `web/src/admin/Damaged.tsx` (`/admin/damaged`). Test: `server/test/damaged.test.ts`.
- Per-profile channel order: `GET/PUT /livetv/channel-order` (`livetv.ts channelOrder`), `components/ArrangeChannels.tsx`,
  `app/live/arrange.tsx`; test `server/test/livetv-channel-order.test.ts`.

### Music recognition (`server/src/services/music/`, `dj/`)
- Does: radio, Endless, Play as mix, Your DJ and Made for you stay in one kind of music and keep Christmas songs for when they are asked for.
- Key files: `genres.ts` (canonical style vocabulary, families, related families), `occasion.ts` (Christmas recognition from title and tags,
  album rule, `items.occasion` override: `christmas` / `none` / automatic), `similarity.ts` (style profiles, widening ladder),
  `featureMap.ts` (per-track style, family and `christmas`), `dj/mix.ts` (`buildMix` radio and mix mode, `orderTracks` style runs),
  `dj/session.ts` (Your DJ: club sets via `Sess.set` / `lanesFor` / `startingSet`, "Switch it up" lanes, Christmas chip), `madeForYou.ts` (Christmas Mix, no carols in the others).
- Radio variety (`dj/mix.ts buildMix`, `dj/heard.ts`, `dj/sample.ts`): same seed, different radio each time, and not the songs just heard.
  - Memory: `heard.ts recentlyHeard` = the user's last play per song in 60 days (one query on `play_history_user`; Your DJ plays count).
    Songs played < 7 days ago (`isRecent`) stay out while enough else fits; `heardPenalty` takes 0.25 off the score up to 7 days, fading linearly to 0 at 60.
  - Per pick, `nearAndFresh` takes the closest ladder level that holds enough fresh songs (`narrowByLadder`'s rule, `ladderMin`), else that level's fresh songs
    topped up to `minLevel` with heard-this-week ones, least recently played first; `leastRecentFirst` also fills a start when nothing is fresh.
    It runs over the whole library on every pick, so it is one pass (a level per song, counts per level for all and fresh songs): keep it that way (`mix-scale.test.ts`).
    Christmas songs keep first place when asked for (`carolsHeard`: every carol left was heard this week, so `pickSimilar` gives the penalty back; their
    bonus also covers the most an artist can lose for its turn, so the rotation orders carols among themselves and never puts other music first).
    Mix mode's finalists score similarity at 0.1 but take the heard penalty in full (an extra 0.9 ×), so the carol give-back cancels it exactly.
  - Pool played out: when every playable song is in `history` (up to 2,000 ids), the songs played longest ago (start of `history`) come back, the oldest
    `minLevel` at a time, never one already in the answer or the seed, nor the last `min(max(artistGap, 1), P - 1)` played (P = the played-out pool), so a
    small pool never repeats the song just played; before that, unheard and unused songs as above. The players add them again: `radioQueue.ts newForQueue`
    leaves out only the current song and what is still to come (they dropped every song already in the queue, so a small radio stopped after one round).
  - No fitting tempo (mix mode, `tempoPool`): with `count` (Radio, Endless, Your DJ) the closest tempos of the same ladder level come next (`TEMPO_SLACK`), joined
    plainly; only a set made for a length (`durationMin`, no `count`) finishes early; `/dj/order` keeps every song. It used to end the answer, so a mix stopped with
    most of the library unplayed. Test: `radio-goes-on.test.ts`.
  - Music without style tags (`nearAndFresh`): the ladder knows only its artists, so a level that artists alone fill is passed over unless they are at least
    `ARTIST_ROUNDS` (3) × (`artistGap` + 1). When the seed was analysed and has no style, the ladder is not used at all, as it would follow the style of the last songs:
    every pick comes from the songs that sound closest to the seed (`soundPool`: `SOUND_POOL` × `ladderMin`, an even share for each artist looked for in the closest
    `SOUND_DEPTH`, within `SOUND_SHARE` of the library). There a song that isn't analysed yet ranks where its artist's analysed songs sound on average, else its
    styles', else behind the songs that sound like the seed and before those that sound different (`soundLikeness`); everywhere else it scores the neutral 0.5
    (`similarityScore`). Radios from a seed with a style are as before: compare lists for the same random seed after a change here.
    Test: `radio-goes-on.test.ts`.
  - Artist = `TrackFeatures.performer`, not the library artist: a song under "Various Artists", "Unknown Artist" and the like (`music/placeholderArtist.ts`: names in
    many languages, MusicBrainz's special ids; also used by `playlistImport/match.ts`) is by its first credit (`track_artists`), or by nobody. Several such songs
    as a seed name no artist. `/dj/order` keeps the library artist. `credits.ts rebuildCredits` for single songs invalidates them in the map. Test:
    `radio-compilations.test.ts`.
  - Artists take turns (Radio, Endless and typed Your DJ requests, 'sample'; off when `artistGap` is 0): each song an artist had among the last
    `ARTIST_WINDOW` (30) takes `ARTIST_REPEAT` (0.06) off that artist's songs, at most 5 times, on top of `artistGap`; `TIE_BREAK` (up to 0.005 at random) keeps songs that score the same out of library order. Without them a radio went
    round the seed's few artists until their songs ran out. Not for 'greedy' or `variety: false`. Test: `radio-artists.test.ts`.
    Only among songs as close to the seed as each other (`ScoreCtx.step`: ladder level from the anchor alone, songs without a style last): when the pool holds
    several steps, `pickSimilar` draws once without the rotation for the step and again with it for the song. Taken off across styles, it took a mix (where
    similarity counts at a tenth) out of a small style after about ten songs.
    Songs by nobody known have no artist to take turns, so they take turns together (`artistTurns`): they lose what the songs they compete with (same step, artist
    not kept out by the gap) lose on average, and `ARTIST_REPEAT` more or less for each song they are ahead of or behind their even share, counted song by song over
    the last 30 and never more than `NOBODY_BEHIND` (2) behind, or they would make up for a style without them in one row, nor more than `NOBODY_AHEAD` (1.5) ahead, or they would stay away for 25 songs after an album of theirs. While carols come first, the carols
    take turns among themselves. Lists of libraries without such songs are the same as without this rule. Test: `radio-compilations.test.ts`.
  - Start: a track seed always starts (even if played yesterday); an album/artist seed starts on its best-liked song not heard this week; seedless
    ("Anything", genre, mood) starts on a random not-heard-this-week song, among favourites / rating >= 8 when there are any unless `preferFavorites` is false. The explore draw branch is gone: an "Anything" mix keeps the style it started in.
  - Pick: `pickSimilar(…, choose)`. `buildMix` ('sample'): `sample.ts sampleTop` draws among the best few, weight exp((s - best) / T): radio top `RADIO_TOP_K` 12 at T 0.05, mix top `MIX_TOP_K_SAMPLE` 6 at T 0.03 (beat-match finalists).
    `orderTracks` (`/dj/order`, Play as mix) passes 'greedy': the best clean finalist after a ±0.04 random tie-break, unchanged from before Radio variety.
    `MixOptions.variety: false` (`similarSongs`: "More like this", Subsonic getSimilarSongs) turns Radio variety off: no play history (no exclusion, no
    penalty), 'greedy', and a random seeded by the seed's id, so the list is the closest matches and the same between views.
  - Anchor (`resolveAnchor`): `anchorIds` (top-ups) → seed's tracks → first `ANCHOR_START` (3) songs of `history` → else the radio anchors on its own first 3 picks (`selfAnchored`).
    `MixOptions { random, now, anchorOnHistory, variety }`: `dj/session.ts` always passes `anchorOnHistory: false` (the session's history is never the request's own radio), so a genre/occasion request, or one whose last track is hidden by the rules, anchors on its own songs.
    `energyPct` (0-1, `DjMixRequest` / `DjMix`, validated in `routes/dj.ts`, echoed in `request`) is the energy percentile the radio started at; top-ups send it back so a steady radio keeps its level.
  - Clients: `web/src/player/history.ts mixHistory` (last 2,000 ids; the server takes 2,000) for Radio, DJ and endless/automix top-ups; `radioQueue.ts newForQueue`
    for the answers of web Radio, web Endless and app Radio (one request at a time for each radio or mix: `radioFetching` / `mixFetching` hold the one they run for,
    so an ended one's request doesn't hold up the next), with the queue as it is when the answer arrives (Your DJ, the `/dj/order` pages and the app's
    Shuffle All pages still never repeat a song). Tests: `radio-variety.test.ts`, `web/test/history.test.ts`, `web/test/radio-queue.test.ts`, `apps/mobile/tests/radio-queue.test.mjs`.
  - Coverage: `dj/analysis.ts analysisStatus().failed` (failed for the file as it is now), `RecognitionStatus.djAnalysed` / `djAnalysisTotal` / `djAnalysisFailed`
    (`music/recognise.ts`), a badge in `web/src/admin/MusicIdentification.tsx`. New music is analysed soon after any scan (Scan all libraries, watchers, arr webhooks, DVR):
    the scanner's `library.new` event (and the end of the `scan-libraries` task, for changed files) pokes `dj/afterScan.ts analyseAfterScans`, debounced
    `ANALYSE_AFTER_SCAN_DELAY_MS` (60 s); if `analysis.ts newTracksPending` it calls `tasks.ts requestTaskRun('dj-analysis')`, which the scheduler starts at its next
    check through the usual gates (one CPU-heavy task at a time, disk-friendly mode). While `dj-analysis` runs, the trigger waits another delay and checks again
    (tracks that run has not reached still count as waiting). `newTracksPending` counts a track with no analysis, or none of whose files has the stored mtime
    (`analyseTrack` stores one file's: a track with two files is not waiting for ever). Wired in `startScheduler`, undone by `stopScheduler`; with no scheduler
    (`MEDIAMAX_NO_SCHEDULER=1`) the end of `scan-libraries` starts the analysis directly (`runTask`). Tests: `dj-coverage.test.ts`, `scan-scheduler.test.ts`.
- Watch out: a JSON id list joined to items must be `json_each(?) j CROSS JOIN items i ON i.id = j.value`. With a plain JOIN
  SQLite may walk the whole list for every track (Your DJ's New music froze the server 4–5 s per top-up). Enforced by
  `server/test/sql-json-joins.test.ts`; Your DJ speed on 50,000 tracks: `mix-scale.test.ts`.
- Watch out (Your DJ inside a set): a themed segment (On repeat, New music…) inside a set keeps to the set's tracks.
  In a set under a tenth of the library (`dj/session.ts SET_SQL_SHARE`) `nextSegment` sets `Ctx.setIds` (the lane's
  `idsJson()`) around the themed loop and `baseWhere` adds `i.id IN (SELECT value FROM json_each(?))`: a library-wide
  `ORDER BY RANDOM() LIMIT 400` pool filtered to a 1 % set was empty, so every kind ran at every relax level (1.3–2.7 s
  per top-up, server blocked). Bigger sets keep the in-memory filter (`inSet`, which also names the set in the title):
  an id list costs about 2 µs per id per query. Test: `mix-scale.test.ts` "small set".
- Watch out: the history (any id list) goes to SQL as ONE JSON parameter (`NOT IN (SELECT value FROM json_each(?))`),
  never a `?` per id: each list length made new SQL text and a new prepared statement. Library-wide lookups that every
  kind and relax level repeat (top genres, decades, energies) run once per call (`once(ctx, key, …)`, `Ctx.memo` fresh
  per request). Test: `your-dj.test.ts` "history reaches the database as one parameter".
- Watch out (feature map, `music/featureMap.ts`): the server runs `rebuildMode.background = true` (`index.ts main()`;
  `false`, the default, keeps tests and scripts synchronous). A stale or old map keeps serving while `scheduleRebuild`
  builds a new one on the next turn of the event loop (`rebuildAsync`: pages of 500, `PAGE_SQL`, yielding with
  `setImmediate` every ~25 ms), published only if the map wasn't replaced meanwhile. Ids invalidated during a build stay
  dirty on the new map (`changedSinceBuild`); a `refreshFeatureMap()` during a build (`staleGen`) leaves it stale for
  another build; a failed build keeps the old map, warns and retries after 30 s (`building` never rejects;
  `whenFeatureMapBuilt()` waits for it). `getFeatureMap` builds synchronously when there is no map, or an empty one that
  is dirty or due (nothing to serve meanwhile); start-up's `warmFeatureMap` yields. With > 5 % dirty, tracks the serving
  map doesn't hold yet (a just-scanned album) are loaded into it at once, ≤ `ADD_NOW_MAX` (2,000, ~50 ms) per call;
  changed tracks wait for the build. `keepStylesOf` SHARES the style tables with the previous map. Tests:
  `feature-map.test.ts`, `feature-map-background-adds.test.ts`, `mix-scale.test.ts` "stale feature map".
- Watch out (paged queries): `PAGE_SQL` says `+i.type = 'track'` so SQLite pages by the id index; without ANALYZE
  statistics it picked `items_type_rating` and sorted every track for each page (11 s instead of 1.5 s for 60,000
  tracks). Test: the plan test in `feature-map.test.ts` (no TEMP B-TREE).
- Watch out (album/artist changes): change a parent through `invalidateChangedParents(before)`, never
  `refreshFeatureMap()`: `before` maps the parent id to `parentFieldsKey(row)` (genres, year, title, occasion) taken
  BEFORE the change, and only tracks under parents whose key changed are reloaded in place (`invalidateUnder`). Artwork,
  overview and ratings never touch the map. Users: `metadata/index.ts` `refreshItem`, `retryMissingMusicArt`,
  `enrichLibrary` (music libraries only) and `items.ts updateItem`. `refreshFeatureMap()` is for many tracks: a music
  scan, a learner run, a library removal. Test: `feature-map-hooks.test.ts`.
- `dj/mix.ts planTransition` blend lengths follow the style like the clients' `BLEND_BARS`: Smooth 16-32 bars (48 s
  cap), Auto 8-16 (36 s cap), Energetic 8, Minimal 4 (then fitted into A's last / B's first quarter). A 'cut' (key clash,
  tempos too far apart) is 1.5 s, except Smooth: 8 s (a filter fade, or plain without a beat). These reach the web mixer
  too. Test: `dj-mix-styles.test.ts`.
- Song recognition: `recognise.ts` (`recognise-music` task: AcoustID identification of tracks without a recording MBID,
  then per-song tags from `recordingTags.ts` (MusicBrainz, ListenBrainz, Last.fm) into `track_genres`, `recognitionStatus()`),
  `artistSimilarity.ts` (ListenBrainz labs similar artists → `artist_similarity`), `trackGenres.ts` (`resolveTrackStyles`
  blends own / album / artist / online tags; locked genres are exclusive). Settings: `MusicSettings.recognition`, shown and
  run from `web/src/admin/MusicIdentification.tsx` via `GET/PUT /admin/music` and `POST /tasks/recognise-music/run`.
  Identification by sound needs an AcoustID key AND "Identify untagged tracks automatically". The summary line (INFO,
  `recognise`) says the identification state (off: no key / automatic identification off; skipped: no fingerprinter;
  identified A of C checked, F failed, B not answered) and, per source, calls "not answered (asked again next run)"
  (429/503/held) apart from "failed" (`music/callStats.ts`). `RecogniseResult.busy` sits next to `errors`; both count
  toward the 5-in-a-row give-up. An AcoustID refusal is not stored as `acoustid_results.status = 'error'` (that waits
  30 days, `acoustid.ts RETRY_WHERE`). Test: `server/test/recognise-music.test.ts`.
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
- Big genres (`genres.ts familyOf` / `familiesOf`): any tag → one of the 21 families (tag parts via `splitTag`, `resolveStyle`, then keyword fallback; a tag
  with neither, such as "Songs" or "_clean", is null, never a stray substring: "Rocksteady" is Reggae). `DjMixRequest.families` (`dj/mix.ts`, `routes/dj.ts`)
  plays a family: a song matches when any of its tags' family is listed; OR-ed with `genres`; without `families` a radio is unchanged.
  `GET /music/genre-families?libraryId=` (`routes/music.ts`) → `{ family, songs }[]`, families with fewer than 20 songs left out. Test: `genre-families.test.ts`, `radio-families.test.ts`.
- Made for you kinds added (all built per person in `publish.ts` steps, published like the others; a kind a client doesn't know shows its English title,
  `items.ts generatedTitle`): `new-releases-songs` = New releases, songs released in the last 90 days (`madeForYou.ts`, `fresh.ts releasedWithin`: a bare year counts only
  when it is the current year, a future date counts as today, a reissue with an older track year is left out), Fridays; `new-on-server` = Newly added, last 7 days, never
  widened (step version 2 rebuilds it once); both hidden under 5 songs. The MusicBrainz albums card is "New releases to request" (`new-releases`).
  `genre-*` (`music/genreMixes.ts`, Mondays): Latino, Hip Hop & Rap, Manele, Romanian + one per family with 100+ library songs; 50 songs, a person sees at most 8
  and only mixes of 30+ songs they may hear (Manele / Romanian always offered at 30+), favourites and most-played at most a third, at most 3 per artist, in the order
  of what they play. Region mixes use the artist's country from MusicBrainz (`music/artistCountry.ts fillArtistCountries`, through `mbGet`, run weekly after the playlists).
  `chart-*` (`music/charts.ts`, Fridays, once per server): Top 100 per country from Apple's public RSS and Top Worldwide from Deezer (`providerFetch`, `ENV` base
  overrides); countries in admin Music identification → Charts (`chartKeys`, default `us gb ro`, at most 6); entries matched by `playlistImport/match.ts`; a source
  that fails or returns nothing keeps last week's chart; hidden under `MIN_CHART_SONGS` 10 playable songs. Named by country ("Top 100 USA"), never by a trademarked chart brand.
  `GET /music/charts/:playlistId/missing` (`chartMissing`: entries not in the library with their request status, no albums the person can't see) feeds "Missing from this
  chart" with Request / Request all (an album request through Lidarr) on the phone (`components/ChartMissing.tsx`) and web (`components/ChartMissing.tsx`).
  A loose library match (`check`) counts as in the library, as in the playlist importer. The fetch marks the week done (`mfy:charts`) only when it stored a
  chart; otherwise it is tried again at most once a day (`mfy:charts:tried`) and a later success rebuilds everyone's chart playlists. A request refused as a
  duplicate (409) shows as Requested / Available (`conflictStatus`), and row buttons are disabled during Request all.
  Made for you order (`items.ts GENERATED_ORDER`): Liked Songs, Daily Mixes, Discover Weekly, On Repeat, Newly added, New releases, Christmas Mix, genre mixes
  (the person's order), charts (`chartKeys` order); New releases and the Christmas Mix come before the mixes so the Home row (20 lists) keeps them.
  Tests: `genre-mixes.test.ts`, `charts.test.ts`, `artist-country.test.ts`, `playlist-track-ids.test.ts`, `new-releases.test.ts`, `made-for-you*.test.ts`; app `tests/made-for-you.test.mjs`; web `web/test/madeForYou.test.ts`.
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
  keep their last rows above the bar with `useStackBottomSpace(base)` (`src/utils/stackSpace.ts`): each root-stack screen gets its
  own chrome through the `ScreenChrome` context (`app/_layout.tsx screenLayout`), and `bottomCoverFor` keeps a covered screen's
  space steady under a full-screen player (NavBar reports `setBottomBarShown`, never a zeroed cover). In rail mode the keyboard
  hides only the floating mini player. Now Playing opens with `src/utils/nav.ts openNowPlaying` (pops back to it when it is
  already open). Signing in, links and the auth guard enter the app with `router.dismissTo('/(tabs)')`, never `replace`, so
  no second tab navigator stacks over the one under login. `tabsBridge.ts` keeps one registration per mounted tab navigator
  (each withdraws only its own) and a history of opened tabs: `backFromTab(name)` sends Back from Settings, Downloads and
  Discover to the tab they were opened from, else More (`backBehavior` stays `firstRoute`). Tests: `tests/chrome.test.mjs`,
  `tests/tabs-bridge.test.mjs`, `tests/stack-space.test.mjs`.
- Notices and unsaved changes (phones and tablets): `src/admin/ui.tsx notify` shows `src/components/Toast.tsx` on iOS (a
  `FullWindowOverlay` that is not VoiceOver-modal; the card is hidden from accessibility and only announced). It sits above the
  bar, the keyboard and a focused screen's pinned footer (`src/utils/footerSpace.ts toastBottom`; AdminPage's footer reports
  itself). `useDiscardGuard(dirty)` (expo-router's own `usePreventRemove`: expo-router 58 bundles React Navigation, there is no
  `@react-navigation/native`) asks before a dirty form is left by a tab, Back or a swipe; `SaveBar` applies it (off while saving),
  and screens that leave after a delete call its `release()` first. Not yet on `admin/libraries/[id]`, `livetv/[id]`, `guide/[id]`.
- Server addresses (`src/api/client.ts parseAddress`): parsed with the WHATWG URL, never a regex. A backslash, whitespace, control
  characters or a user name / password is refused; `originOf` / `hostOf` / `sameOrigin` fail closed for them, the saved url is
  the parsed origin + path, and media headers / `?token=` go only to `sameOrigin` URLs. Tests: `tests/connect-https.test.mjs`.
  Recent searches are kept per server and user / profile (`src/utils/recentSearches.ts`); `session.tsx` clears a server's
  lists when this device's sign-in there ends.
- A film or stream takes the sound from the music player with `src/player/TakeOverAudio.tsx`.
- Foldables (iPhone Duo: inner ≈669×951 pt, outer 466×678 pt): size classes in `src/theme/sizeClass.ts`; the player's book and
  tabletop layouts in `src/player/playerLayout.ts foldLayout` (flat on iOS below 600 pt, the outer display in tent pose).
  On Android the fold's direction and crease come from Jetpack WindowManager: `modules/mediamax-media/.../FoldObserver.kt`
  (androidx.window, the same version as expo-hinge) → `getFold()` → `modules/mediamax-media/fold.ts latestFold`, the default of
  foldLayout's `fold`; `SQUARE_FOLD_ASPECT` is only the fallback (iOS, whose UIHinge has no direction, and older binaries).
  Sheet, ProgramSheet and OptionSheet share `useSheetPanel` (`src/utils/sheetPanel.ts`);
  `scripts/release-ios.sh` refuses an iOS SDK older than 27.1 (older builds are letterboxed on the inner display), and uploads
  only a commit on `main` (it fetches every branch by name; the default is the newest `v*` tag on `main`; `--no-upload` builds any ref).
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
  Downloads by library (`utils/savedLists.ts`, pure, test `tests/downloaded-lists.test.mjs`): chips All / each library / Other
  (`libraryGroups`, `OTHER_LIBRARY`; a record with no `item.libraryId` shows under All and Other, never vanishes), series grouped by show (`showsOf`),
  playlists and albums downloaded before lists were remembered rebuilt as lists (`listsToRebuild`, track ids from `GET /music/playlists/track-ids`, one
  call; `albumsToCheck`). List and library lookups are cached for the session (`libraryLookups`) and library names are kept for offline;
  `state/downloadScope.ts withLibraryIds` fills `libraryId` on old records.
- Car (CarPlay / Android Auto): `src/car/CarBridge.tsx` (commands, now playing) + `src/car/tree.ts` (lists) +
  `modules/mediamax-car` (Swift `CarPlayController.swift`, Kotlin `MediaMaxCarService.kt`). Music tab: Shuffle all, Liked,
  Playlists, Artists, Albums, Songs, Song radio (recently played → `radio:<id>` → `PlayRequest` kind `radio`), Downloads
  (`downloadedSongs` from `useDownloads`; lists and plays with no request, also at root when the server can't be reached),
  Radio stations. A song's Now Playing buttons (`track` on `CarNowPlaying`): Mix it up (turns shuffle on),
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
  resolves before the swap. What a failure does is decided in one place, `src/player/failurePolicy.ts failureAction`,
  called through `recover()` (`recoverRef` from timers and the stall watch): a stream that had played reconnects within
  the budget (`reconnect.ts reconnectBudget`, 5 per 10 min), then fails; a live channel that errors before any picture,
  or hasn't played 20 s after attaching (`LIVE_START_MS`, source `noPicture`), gets one retry with `reencode: 'always'`,
  remembered for the app session (`liveCaps.ts rememberLiveReencode`, key `${baseUrl}|${channelId}`), unless its copy
  already played on this screen (`copyPlayed`; refs `attachedCopy` / `copyPlayedFor`: then a reconnect that fails before
  its first frame is the network's and reconnects within the budget). A load the server answered with `maxBitrate` is a
  re-encode (the app's ask, or the server's to fit the connection): it is never asked for re-encoded again, and once a
  re-encode of the channel played (`reencodePlayedFor`) a re-encode reconnect that fails early reconnects too; a copy
  that fails after one played is re-encoded for this screen but not remembered. A failed play request (`tuner_busy`,
  `source_busy`, `no_signal`, `transcoder_busy`, `stream_failed`, a timeout) fails at once, never re-encoded. Casting
  maps the same codes (`castLoadRef` → `liveStartErrorText`). A step-down reload calls play() only when
  the player is playing: a pause made during a stall (lock screen, AirPods out) raises no event, so load() leaves the
  native intent (AVPlayer rate / ExoPlayer playWhenReady) alone across replace(), and a step-down load gets the same 2 s
  "paused" check. Leaving the app while a stall is open reports `playing` (on TV leaving pauses the player).
- Watch out (player errors): `fail()` (`failRef`) is terminal: it sets `errorRef` and the error at once, reports
  `paused` first for VOD, bumps `loadGen`, pauses and `replace(null)`s the player and ends the server session (frees a
  live channel's job and tuner). Nothing automatic may clear or re-trigger it: `readyToPlay` / `sourceLoad` clear the
  error only when `attachedGen === loadGen`; the stall watch, the `LIVE_START_MS` timer and `playToEnd` check
  `errorRef`. Only the viewer clears it: Retry (`retry()`: fresh reconnect budget; live: forgets the remembered
  re-encode and `reencodeFor`, then `load(0)`), Lower quality (hidden at 3 Mbps or below), an audio choice, another
  channel, Close. Casting keeps plain `setError`. For a local failure call `fail(msg)` or `recover()`, never `setError`.
- Watch out (error overlay exits): the overlay hides the top bar, so it carries Close (`leave('/')`) and, on phones, a
  top-left chevron; Android Back under the error leaves first in `useBackHandler` (before the Up Next card's branch).
  TV remote under the error: only channel up/down (`tuneNext`) and MediaStop act; OK and the arrows belong to the
  focused buttons. The message scrolls and the buttons wrap (Romanian, large text, landscape).
- Watch out (buttons on dark surfaces): `Button variant="overlay"` (`src/components/buttonColors.ts`, pure) is for
  surfaces that stay dark whatever the theme: the error overlay, the TV control bar, skip buttons, the Up Next card,
  "Are you still watching?" (`marathon.tsx`), `ExternalPlayerScreen.tsx`. `secondary` follows the theme and is near-black
  in light themes (Close was 1.13:1 on the error scrim, 2026-12-13). Muted text there takes `on={DARK_BACKDROP}`
  (`src/theme/contrast.ts`; `Loading` takes `on` too). Tests: `button-colors.test.mjs` (every built-in theme, from
  `server/src/services/themes.ts`), `player-exits.test.mjs`.
- Watch out (full-screen modals): `player/[id]`, `live/[id]`, `live/multiview`, `photo/[id]` and `settings/wrapped` are
  iOS `fullScreenModal`s (no swipe to close), and so is `music` (Now Playing) on iPads, TVs and foldables
  (`npPresentation`). Each, and the full-bleed `source-player`, exports `ErrorBoundary` = `ScreenErrorBoundary` (`CrashScreen` with
  Close, focused first on TV, next to Try again and Restart); the root boundary in `app/_layout.tsx` can't navigate.
  Leave these screens, and the players they draw (`VibeEngineScreen`, `ExternalPlayerScreen`, `source-player`), with `src/utils/leave.ts
  leave(fallback = '/')` (back when `canGoBack()`, else replace; pure part `leavePlan.ts leaveVia`), never a bare
  `router.back()`: a cold-start deep link or a Play Next tile has nothing behind it. Wrapped and the photo viewer show
  Close while loading and on an error (phones). A new full-screen route needs the export: `player-exits.test.mjs` lists
  them from `_layout.tsx`.
- Live TV capabilities: `src/player/liveCaps.ts` (pure). `liveDecodeCapabilities(nativeCapabilities(), currentPlatform(),
  await getLiveDecode())` goes with every `api.playChannel` from `VideoPlayerScreen.load` and multiview's tiles:
  `videoCodecs` = h264 plus hevc / av1 / mpeg2video when the native module lists them; h264 only on ios / tvos (live HLS
  is MPEG-TS; AVPlayer takes HEVC / AV1 only in fMP4, `hwaccel.ts needsFmp4`, and has no MPEG-2 decoder); `interlaced` =
  the device setting. Expo Go (no native module) sends nothing. "Decode live TV on this device" (Settings → Playback →
  This device, when the server has live TV; `deviceSettings.ts` key `mm.player.liveDecode`, stored `auto` / `on` /
  `off`): `auto` follows `liveDecodeDefault` (on for android / androidtv, off for ios / tvos), so a changed default
  reaches untouched devices. Multiview asks for the re-encode on a channel remembered as needing it. Start errors go
  through `liveStartErrorText` (`LIVE_ERRORS`: server codes → `web.livePlayer.*`, else the error's message). Tests:
  `live-caps.test.mjs`, `failure-policy.test.mjs`.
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
- App builds in CI: `.github/workflows/apps.yml` ("Native apps") compiles Android phone, Android TV / Fire TV, iPhone / iPad
  and Apple TV, and keeps the test APKs and simulator apps for 14 days. It runs for pull requests that change `apps/mobile`,
  `shared/src`, `scripts/sync-types.mjs` or the workflow, and for such pushes to main. Watch out: a branch without a pull
  request isn't built (start it by hand: Actions → Native apps → Run workflow), and GitHub starts neither this nor `ci.yml`
  for a pull request with a merge conflict until that is solved.
- Releasing: merge a version bump into main (package.json, the workspaces and `server/src/config.ts` together); `.github/workflows/auto-tag.yml`
  tags `v<version>` when that tag is missing and starts `release.yml` on it (a tag pushed by a workflow starts nothing by itself).
- Release jobs: `.github/workflows/release.yml` `android-apps` (needs signing secrets), `webos` (`tv/webos-version.mjs`,
  `tv/webosbrew-manifest.mjs`). No iOS build is attached to releases: the iPhone / iPad app ships through the App Store.
  `docker` (pushes `latest`) waits for `binaries`. Minor and patch numbers stay below 100 (app build codes,
  `versionCodeOf`): auto-tag and release.yml refuse 1.0.100. A manual run won't republish a version tagged on another commit.
- What a release must have: `scripts/release-files.mjs` (tests `release-files.test.ts`) asks for each file by its exact name, not empty and with its
  line in `SHA256SUMS.txt`, in release.yml's job `github-release` before anything is published; `--with-app` asks for Vibe Worker's
  setup program as well. Watch out: the job's checkout has to be its first step, since it empties the folder.
- Old releases: only the five latest stay on the releases page, and 1.0.56 (`ALWAYS_KEPT`: the last Mac downloads). `scripts/prune-releases.mjs` (tests `release-prune.test.ts`) runs as
  release.yml's last job `prune-releases` after a full release, and by hand from Actions → Clean up releases. Git tags and Docker
  images stay. Watch out: a page that links to one version's downloads breaks five releases later, unless that version is in `ALWAYS_KEPT` (the Mac notes link to 1.0.56).
- Windows setup (`packaging/windows-installer/vibe.iss`, built by `scripts/build-installer.mjs`) and the zip's
  `packaging/windows/install-service.ps1`: setup has `tray-data-access.ps1` lock the program folder in both modes, right
  after the last file (`ProtectProgramFolder`, before [Run]), and registers the updater only when that worked; who may open the
  data folder is set by `tray-data-access.ps1` as a tray app and by `install-service.ps1` as a service. That one is in the
  zip, the other isn't, so it locks the program folder as well. Watch out: what both need, from `New-Rule` to
  `Protect-ProgramFolder`, is in both word for word (`server/test/setup-scripts.test.ts`); they run in Windows PowerShell 5.1,
  `install-service.ps1` in PowerShell 7 too; a data folder inside the program folder is left out of the lock and gets the usual
  data folder's list afterwards, a program folder that is the data folder or lies in it is refused; without the lock an older
  updater is removed, as a service before the server starts (`initUpdates` looks for it once), as a tray app at the very end.
  Uninstalling (`install-service.ps1 -Uninstall`, setup's uninstaller runs it too) deletes only folders of Vibe's own
  (`Assert-OwnFolder`), and one of the two folders that lies in the other only when it shall go as well (`Remove-Folder`).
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
  After an error of the player (`PlayerScreen.brs onVideoError`) a film whose conversion has shown a picture starts again as it was
  (`m.convertedShown`, `m.forced`, `mayStartAgain`: 5 times in 10 minutes); anything else is converted once. A Roku can't see `start_again`.
- Watch out: app version comes from `VIBE_APP_VERSION` in release builds (`app.config.ts versionCodeOf`); deep links are
  `<scheme>://player/<id>`; artwork in Play Next uses public image URLs (no token leaves the app).

### Jellyfin apps (`server/src/routes/jellyfin/`, `server/src/services/jellyfin/`)
- Does: lets Jellyfin for Android TV and Swiftfin sign in (password or Quick Connect), browse movies, TV and music (albums,
  artists, songs, playlists, instant mix, lyrics, `/Audio/*`), play video
  (direct, remux, transcode) and keep resume points, watched and favourites in step. Live TV: channels, guide, watching,
  recordings and scheduling. Skip intro and credits (`/MediaSegments`), scrub previews (`/Videos/{id}/Trickplay`), search
  (`/Search/Hints`, People and Live TV rows), filters and studios. One wildcard `/jellyfin/*` route
  (`routes/jellyfin/index.ts`) dispatches through a case-insensitive router (`router.ts`); handlers call `items.ts`,
  `playback.ts` and `auth.ts` and translate to Jellyfin DTOs (`services/jellyfin/dto/`). Admin switch and address:
  `routes/jellyfinAdmin.ts`, web `admin/JellyfinApps.tsx`. Discovery: UDP 7359 (`discovery.ts`), open only while on.
- Key files: `router.ts` (auth per route, `media` routes, query-token rule), `ids.ts` (GUID map), `deviceProfile.ts`
  (their profile -> Vibe's), `dto/media.ts` (`PlaybackInfo` sources, ETag), `quickConnect.ts`, `settings.ts` (on/off),
  `ticks.ts`. Manual check: `scripts/jellyfin-smoke.mjs <baseUrl> <user> <password> [--token <token>] [--hidden <title>]`.
- Website (stage 2): `services/jellyfin/webArchive.ts` downloads Jellyfin's pinned 12.4 archive (or takes an admin's offline copy),
  checks the SHA-512 and writes only `jellyfin-web/` to `<data>/jellyfin-web/<version>/`; `routes/jellyfin/web.ts` serves it at
  `/jellyfin/web/*` with a generated `config.json` and the CSP; `routes/jellyfin/socket.ts` is the keep-alive WebSocket;
  `services/jellyfin/prefs.ts` keeps display preferences and user configuration; `routes/jellyfin/dashboard.ts` holds the
  read-only dashboard stand-ins; `services/jellyfin/devices.ts` records signed-in devices. Headless check:
  `node scripts/jellyfin-web-check.cjs <baseUrl> <user> <password> [--admin]`.
- Music (stage 3): `routes/jellyfin/music.ts` (artists, instant mix, similar, lyrics), `routes/jellyfin/playlists.ts` (playlists, owner-only
  writes), `services/jellyfin/lyrics.ts` (`jellyfin_lyrics`, `HasLyrics` only when Vibe knows) and `services/jellyfin/audio.ts`
  (`/Audio/{id}/stream` and `/universal`, one Vibe session per client play). Music steps `7a`-`7h` are in `scripts/jellyfin-smoke.mjs`.
- Live TV (stage 4): `routes/jellyfin/livetv.ts` (`/LiveTv/*`: channels, guide, programmes, timers, series timers, recordings),
  `routes/jellyfin/livetvPlayback.ts` (channel PlaybackInfo, `/LiveStreams/Open` and `/Close`, through `playChannel`),
  `services/jellyfin/livetv.ts` (queries over Vibe's Live TV and DVR services), `services/jellyfin/dto/livetv.ts` (channel,
  programme, timer, series timer and live `MediaSource` shapes) and `routes/jellyfin/params.ts` (query or body values, clamped).
  Live TV steps `8a`-`8j` are in `scripts/jellyfin-smoke.mjs`.
- Polish (stage 5): `routes/jellyfin/segments.ts` (`/MediaSegments`, skip intro and credits from Vibe's markers),
  `routes/jellyfin/trickplay.ts` (scrub-preview sheets from Vibe's trickplay), `services/jellyfin/search.ts` (`/Search/Hints`,
  People and Live TV search rows), `services/jellyfin/dto/segments.ts` and `services/jellyfin/dto/trickplay.ts` (their shapes),
  the help article `server/help/admin/admin-jellyfin-apps.md` (with four translations) and the device checklist
  `docs/JELLYFIN-APPS-CHECKLIST.md`. Polish steps `9a`-`9i` are in `scripts/jellyfin-smoke.mjs` (`--token`, `--hidden`).
- Owns data: `jellyfin_ids` (Vibe id <-> GUID), `jellyfin_prefs`, `jellyfin_devices`, `jellyfin_lyrics`, the `jellyfin` setting and the downloaded
  website under `<data>/jellyfin-web/`; apps are signed in as ordinary Vibe sessions.
- Watch out: GUIDs go out as 32-character lowercase hex, come in dashed or not in any case, and an unknown one is a 404,
  never a 500. IDs come only from `ids.ts`; never send a Vibe id raw.
- Watch out: `authHook` (`http.ts`) skips `/jellyfin`: the router authenticates each route itself, so a new route must say
  whether it is `public` or `media`. Media-only tokens (`mmd_`, `mmu_`) work only on `media` routes (401 elsewhere); a
  session token in the query string opens media only (403 `url_token_media_only` elsewhere); `/jellyfin/socket` alone also
  takes a session token from the query.
- Watch out: Jellyfin's website is never committed or shipped (GPL): tests build their own tiny archive. The CSP
  (`routes/jellyfin/web.ts`) must change with any new website feature. `MediaStreams[].Index` is a position, not Vibe's
  stream index: translate with `jfStreamIndex`.
- Watch out: every item list goes through `items.ts` (it applies `accessClause`); playback goes through `startPlayback`;
  `fullTimeline` turns every remux into a transcode for these apps; the audio is still copied for codecs the app lists for HLS
  (`keepAudioCodecs`). Off means 404 on every route.
- Watch out: a `HEAD` must never start a session (route option `head`); universal sessions are reused by client `PlaySessionId`;
  never send `HasLyrics: true` on a guess; `PlaylistItemId` is the item GUID.
- Watch out (Live TV): every Live TV list goes through `channelWhere` / `listChannels` / `dvr.ts`, never a raw `SELECT` on
  `channels`, `programs`, `recordings` or `recording_rules`; programme GUIDs churn with guide refreshes (a stale one is a 404);
  `restreamOnly` must stay on for Jellyfin (no provider address in an answer); `playChannelOn` changes must keep case 1
  (provider HLS handed to the client) skipped for it.
- Watch out (stage 5): the `Trickplay` map key must equal `MediaSourceInfo.Id` (`toGuid('media', …)`), and every list route
  passes `wantsTrickplay`; `HasSegments` decides whether the website asks for segments at all, and the website asks with the
  `MediaSource.Id`; `searchItems` does not apply the collection rule, so Jellyfin search filters collections through
  `visibleCollections`; `keepAudioCodecs` is set only by the Jellyfin layer, and only when the app did not ask for a forced
  transcode, but Vibe's `POST /api/v1/playback` passes its body through, so any client can send it (as it can `fullTimeline`):
  harmless, it only changes that client's own stream; `JELLYFIN_PATH` lives in `clientAuth.ts`.

### Other areas (not yet mapped in detail)
`server/src/services/`: livetv/, dvr.ts, music/, dj/, ai/, arr/, metadata/, plugins.ts, syncplay.ts, smarthome/ …
`web/src/`: admin/, pages/, components/, tv/ · `plugins/` (SDK + examples) · `tv/` (Tizen/webOS packaging) · `docker/`, `packaging/`.

## Change -> retest
| If you change... | Also check... | Tests to run |
|---|---|---|
| `cardsAsideInfo`, `anotherCardFor`, `cardAsideText`, `asideSince`, `hwAside`, `hwRecommended`, `hwReason`, `web/src/admin/CardsAside.tsx`, `CardsAside` in the app's `TranscodeParts.tsx` | Server settings → Transcoding with a card aside, on the web and in the app: under *Detect hardware*, also after pressing it, and at a worker, also one that is offline; a card that comes back or fails while the page is open; the line is quoted in `hwaccel-problems.md` (five languages) | `cards-aside.test.ts`, `remote-workers.test.ts`, `help.test.ts`; `web/test/hwText.test.ts`, `web/test/serverText.test.ts`, `apps/mobile/tests/admin-playback.test.mjs` |
| `shared/src/askAgain.ts` | run sync-types; Server settings → Transcoding, web and app | `web/test/askAgain.test.ts`; `apps/mobile/tests/ask-again.test.mjs` |
| `shared/src/settingsPatch.ts`, `save` in `web/src/admin/ServerSettings.tsx` or in the app's `useSettingsForm.ts` | run sync-types; Server settings open in two windows: what each saves stays when the other saves something else | `web/test/settingsDraft.test.ts`; `apps/mobile/tests/admin-form.test.mjs` |
| `shared/src/computerLines.ts`, `shared/src/oneAtATime.ts`, `web/src/admin/OtherComputers.tsx`, `web/src/admin/computerCards.ts`, `OtherComputersPanel` and `aboutComputer` in the app, `requestWithin` (web `api/client.ts`, app `api/admin.ts`), `stateOf` in `workers/registry.ts`, `speaksAgainst` in `workers/helpers.ts`, `filmsAt` in `gpuSelect.ts`, `convertsWith` in `routes/workers.ts`, `knownSpeed` in `deviceSpeed.ts`, `ComputerState` | run sync-types; every text is in five languages and listed in `i18n.test.ts`; an app with an older server, whose answer has none of this, says only whether a computer is connected (and in Basic mode that such a server uses none there), and offers neither *Use it* nor Pause; the figures are those of the choice. Server settings → Transcoding in both modes, at 360 px too, where the longest choice of *Use it* has to fit in every language (about 210 px); what is chosen stays when other settings are saved | `remote-workers.test.ts`, `worker-helpers.test.ts`, `share.test.ts`, `i18n.test.ts`; `web/test/computerLines.test.ts`, `web/test/computerCards.test.ts`, `web/test/serverText.test.ts`; `apps/mobile/tests/computer-lines.test.mjs`, `client-retry.test.mjs`; `scripts/e2e-smoke.cjs` |
| `BALANCING` (`web/src/admin/balancing.ts`, and the same list in the app's `src/admin/playback.ts`), `BALANCINGS` in `settings.ts` (what `normaliseTranscoding` accepts, and what GET /admin/transcoding/load tells the app), `TranscodeBalancing`, `admin.targets.softwareFallbackHint` | a new way goes into all three lists: one that is missing in `BALANCINGS` is stored as `priority` without a word. Server settings → Transcoding in Advanced mode, web and app: *Automatic* is first, and chosen for nobody (`priority` stays the default); the app offers only what its server knows (`balancingsFor`: older servers don't say it, and have the other three); each way has a name and a hint in five languages (run sync-types); the hint of *Fall back to the CPU* says when a new film is refused (`refused` in `gpuSelect.ts`, by a list and by the rule) | `gpu-select.test.ts`, `i18n.test.ts`, `help.test.ts`; `web/test/adminTargets.test.ts`; `apps/mobile/tests/admin-playback.test.mjs` |
| `cardsAside.ts`, `testCard` in `hwdetect.ts`, `requestCardTest` and `cardAnswer` in `workers/registry.ts`, `tryCard` in `worker/main.ts`, `basicCardAside` in `transcoder.ts`, `transcodeCodecFor` in `playback.ts` | the list of entries with a card aside, with *CPU fallback* on and off, and Basic mode; a worker and a server of different versions, both ways | `cards-aside.test.ts`, `film-start-again.test.ts`, `film-job-failures.test.ts`, `worker-socket.test.ts`, `gpu-select.test.ts`, `hwaccel.test.ts`, `hardware-test.test.ts`, `remote-workers.test.ts`, `keep-up-memory.test.ts`, `room-jobs.test.ts`, CI's Windows job |
| `gpuSelect.ts`, `createRenditionManager` in `abr.ts` | Auto quality on an entry with *Max transcodes* 1: the picture goes on at a change of quality; a PC with an Intel and an NVIDIA card | `gpu-select.test.ts`, `placing.test.ts`, `device-work.test.ts`, `film-away-job.test.ts`, `cards-aside.test.ts`, `film-form.test.ts`, `film-start-again.test.ts`, `film-job.test.ts`, `streaming.test.ts`, `remote-workers.test.ts`, `keep-up-memory.test.ts`, `device-speed-films.test.ts`, `live-hls-abr-switch.test.ts`, `room-jobs.test.ts`, `conversion-limit.test.ts`, `share-jobs.test.ts`, CI's Windows job |
| `takePlace`, `optionsNow`, `giveUpPlace`, `filmWork`, `filmMbps`, `workKind` in `transcoder.ts`, `makesFieldRate` in `hwaccel.ts`, `convertedDownload` in `routes/playback.ts`, `deviceStream` in `routes/renderers.ts` | what a conversion says of itself has to be what its command does | `device-work.test.ts`, `gpu-select.test.ts`, `film-away-job.test.ts`, `film-start-again.test.ts`, `film-job.test.ts`, `keep-up-memory.test.ts`, `device-speed-films.test.ts`, `converted-download.test.ts`, `renderers.test.ts`, CI's Windows job |
| `conversionLimit.ts`, `countEncoders`, `wasPlaying` and `startInTurn` in `playback.ts`, `encoderFull` in `livetv.ts`, `deviceStream` in `routes/renderers.ts`, `WarmSlots` and `canWarm` in `warmup.ts` | everybody who asks for the limit: films, prepared ones, Live TV, Play To (at its start and when the device fetches), converted downloads; the limit over an evening: `node scripts/sharing-evening.mjs` | `conversion-limit.test.ts`, `share-jobs.test.ts`, `instant-play.test.ts`, `player-headers.test.ts`, `livetv-followups.test.ts`, `livetv-remote-quality.test.ts`, `converted-download.test.ts`, `renderers.test.ts`, CI's Windows job |
| `maxEncoderSessions` in `hwaccel.ts` | its number also stands in `admin-transcoding.md` and `admin.targets.maxJobsHint` (five languages each) and in `docs/INSTALL.md` | `hwaccel.test.ts`, `gpu-select.test.ts`, `help.test.ts` |
| `server/src/services/hwaccel.ts` | Admin → Transcoding → Re-run detection on a real GPU; remote worker command check (filter allow-list in `workers/protocol.ts`) | `server/test/hwaccel.test.ts`, `gpu-burn-in.test.ts`, `remote-workers.test.ts`, `gpu-select.test.ts` |
| `pauseControl.ts`, or `throttle`, `pace`, `hold`, `release`, `stopProcess` in `transcoder.ts`, or `startJob` and `job.signal` in `worker/main.ts` | a paused film on Windows goes on, and leaves no converter behind when it is closed | `pause-control.test.ts`, `pause-keys.test.ts` (with `VIBE_PAUSE_FFMPEG`), `film-job.test.ts`, `film-job-failures.test.ts`, `instant-play.test.ts`, `remote-workers.test.ts`, `worker-socket.test.ts`, `worker-reconnect.test.ts`, `speed-test.test.ts`, CI's Windows job |
| `filmRuns.ts` (`listedParts`: also the live rows below), `partStore.ts`, `transcoder.ts` film part (`step`, `takeInParts`, `chooseRun`, `checkDisk`, `filmRunEnded`, `lookForHeaders`) | skip ahead, back, then to the end of the converted part; two players on one film; a film that ends sooner than its file says | `film-runs.test.ts`, `film-job.test.ts`, `film-headers.test.ts`, `film-header-per-part.test.ts`, `film-job-failures.test.ts`, `film-requests.test.ts`, `film-cut-short.test.ts`, `film-disk-full.test.ts`, `film-source-lost.test.ts`, `film-away-job.test.ts`, `keep-up-job.test.ts`, `room-jobs.test.ts`; with a real converter `film-seam.test.ts`, `film-small-disk.test.ts` (Linux, root) |
| `filmForm.ts`, `settleForm`, `selectChain`, `segmentType` in `transcoder.ts`, `chooseMachine` there, `spawnJob` in `playback.ts` | a film in Auto whose card fails between two qualities goes on; live TV stays MPEG-TS | `film-form.test.ts`, `share-jobs.test.ts`, `instant-play.test.ts`, `film-header-per-part.test.ts`, `player-headers.test.ts`, `remote-workers.test.ts`, `film-job.test.ts`, `streaming.test.ts`, `hwaccel.test.ts`, `room-jobs.test.ts`, `keep-up-memory.test.ts`, `live-hls-abr-switch.test.ts`, CI's Windows job |
| `tryFallback`, `canBeTheCard`, `partsStay`, `moveOn`, `moveFilm`, `suspectCard`, `itsProcessor`, `listItsProcessor`, `moveTo`, `switchTo`, `codecAt`, `nextEntry`, `nextMachine`, `restartStuck`, `quietCountsOn`, `stuckAgain`, `leaveMachine`, `workerEncoderWorks` in `transcoder.ts` | the reasons stay translatable (`web/src/utils/serverText.ts`); live TV takes the same steps | `cards-aside.test.ts`, `film-start-again.test.ts`, `film-job-failures.test.ts`, `film-form.test.ts`, `film-header-per-part.test.ts`, `remote-workers.test.ts`, `hwaccel.test.ts`, `film-job.test.ts`, `film-source-lost.test.ts`, `film-cut-short.test.ts`, `film-disk-full.test.ts`, `live-input-failure.test.ts`, `room-jobs.test.ts`, `share-jobs.test.ts`; `web/test/serverText.test.ts` |
| `diagnostics.ts` (`conversionsInfo`), `lastChoices`, `shownByFilms` | no title, no viewer's name and no secret in `conversions.json`; the README in the ZIP names every file; what the web says after the download stays for 10 s | `diagnostics.test.ts`, `help.test.ts`, CI's Windows job; `web/test/diagnosticsDownload.test.ts` |
| `admin.workers.*` that the section *Other computers* shows (its name, *Use it* and its choices, *Pause*, *Pair*), `admin.targets.balancing.*`, `BALANCINGS` | `admin-transcoding.md` quotes them in five languages | `help.test.ts`, `i18n.test.ts` |
| `share.ts` | the houses in its test are the examples of `docs/superpowers/specs/2026-12-25-vibe-worker-design.md` (B4): one that comes out otherwise is another rule. `comfortable` and `enough` stand in `shared/src/computerLines.ts` as well, by which the pages count films; `node scripts/sharing-evening.mjs` | `share.test.ts`, `placing.test.ts`, CI's Windows job |
| `placing.ts`, `placingFacts`, `deviceFacts`, `chainFacts`, `factsNow`, `askAnew`, `betterPlace`, `moveAtSkip`, `goTo`, `isBackAt`, `leaveIfUnwelcome`, `fasterMachine`, `takersNow`, `offered`, `fullThere`, `tooSlowThere`, `moveToNext`, `hasOthers`, `chooseMachine`, `canGoOn`, `staysAt`, `whyNotTheCard`, `makersFor` in `transcoder.ts`, `replacedBy`, `spawnJob`, `makeRoomAt`, `reclaimable`, `preparedBy`, `transcodeCodecFor` in `playback.ts`, `chainByRule`, `takersByRule`, `makersOf`, `movesOn`, `devicesOf`, `isFull`, `whyNothingNew` in `gpuSelect.ts` | Basic mode without a helper that is there, and a list without *Automatic* and without a worker, choose as ever; a new import among these files: each of them still loads as the first one; an evening with three computers: `node scripts/sharing-evening.mjs` | `placing.test.ts`, `gpu-select.test.ts`, `share-jobs.test.ts`, `instant-play.test.ts`, `cards-aside.test.ts`, `film-start-again.test.ts`, `remote-workers.test.ts`, `film-form.test.ts`, `worker-helpers.test.ts`, `film-away-job.test.ts`, `keep-up-memory.test.ts`, `keep-up-job.test.ts`, for `lookForKeptOut` `device-speed.test.ts` and `worker-line.test.ts`, CI's Windows job |
| `deviceSpeed.ts`, `measureDevice`, `takeShown`, `countShown`, `takeInParts`, `stop` in `transcoder.ts`, `atWorkOn` in `gpuSelect.ts`, `SETTING_COSTS` in `keepUp.ts`, a processor's name in `hwdetect.ts processorName` | a processor without a figure still counts by its threads; two films side by side show the same as one alone, and one beside a converted channel no more than its own speed; with a full disk a film plays on, and one that is stopped is gone; the figures of an evening: `node scripts/sharing-evening.mjs` | `device-speed.test.ts`, `worker-line.test.ts`, `device-speed-films.test.ts`, `placing.test.ts`, `keep-up-memory.test.ts`, `keep-up-job.test.ts`, `keep-up-auto.test.ts`, `share-jobs.test.ts`, CI's Windows job |
| `speedTest.ts`, `speedNote.ts`, `speedFactors` in `deviceSpeed.ts` | with the shipped converter three figures lie close together, and close to a 30 s film of the same recipe; `node scripts/conversion-rig.mjs speed`: a film of each kind against its figure; the first figures of an evening, by which its films are given out: `node scripts/sharing-evening.mjs` | `speed-test.test.ts`, `hardware-test.test.ts`, `worker-socket.test.ts`, `node scripts/windows-converter-check.mjs --ffmpeg <the shipped one>`, CI's Windows job |
| `room.ts`, `roomView`, `holdForRoom` in `transcoder.ts` | with one film alone nobody is ever held; a held film goes on before its viewer notices | `room.test.ts`, `room-jobs.test.ts`, `room-converter.test.ts` (its keys with `VIBE_PAUSE_FFMPEG`), `keep-up-job.test.ts`, CI's Windows job |
| `scripts/lib/*.mjs` | the scripts that use them still run, and leave no program and no folder behind when they are broken off | `node scripts/conversion-rig.mjs copy`, `node scripts/worker-drops.mjs silent:2`; for `player.mjs`, `goBetween.mjs` and `evening.mjs` also `node scripts/sharing-evening.mjs`, for the last one `sharing-evening.test.ts` |
| `keepUp.ts`, `readTest.ts` (`stuckAgain` asks it too: `cards-aside.test.ts`), `keepUp`, `chooseStep`, `leaveTooSlow`, `endRunToMove`, `lookForPlenty`, `remember`, `learnedHere` in `transcoder.ts`, `levelFor` in `playback.ts`, `conversionsOn` | a slow film in Chrome with *Original* gets smaller, in Auto it doesn't; the next one begins smaller and says so; with another computer that is faster it goes there instead; who moves in an evening, and that nobody has to wait: `node scripts/sharing-evening.mjs` | `keep-up.test.ts`, `keep-up-job.test.ts`, `keep-up-memory.test.ts`, `read-test.test.ts`, `gpu-select.test.ts`, `session-details.test.ts`, `instant-play.test.ts`, CI's Windows job |
| `converterWord`, `leftForSmaller`, `CONVERTER_HEADER`, `web/src/player/abr.ts`, `setLevel` in `engine.ts`, `useAdaptive.ts` | a film in Auto on a converter that is a little too slow (`scripts/conversion-rig.mjs remember --auto`), and one on a slow connection with a fast converter: that one goes down as ever and teaches nothing | `keep-up.test.ts`, `keep-up-auto.test.ts`, `keep-up-job.test.ts`, `live-hls-abr-switch.test.ts`, web `abr.test.ts`, `engine-hls.test.ts`, CI's Windows job |
| `filmNotes`, a reason in `playback.ts` | all five languages (`shared/src/locales`, run sync-types), the rules in `shared/src/i18n.ts`, `helpLinks.ts`, the texts quoted in `buffering.md`, `why-transcoding.md` and `streaming-quality.md` | `i18n.test.ts`, `help.test.ts`; `web/test/serverText.test.ts`, `help.test.ts`; `apps/mobile/tests/admin-format.test.mjs` |
| `hwdetect.ts`, `util/tool.ts`, `ffmpegCaps`, `askFeatures` | Detect hardware while a film plays: the film goes on; a new text needs a rule in `web/src/utils/hwText.ts` and `apps/mobile/src/admin/playback.ts`; when speed tests run (`measureSpeeds`): `node scripts/sharing-evening.mjs` | `hwdetect-tools.test.ts`, `hardware-test.test.ts`, `speed-test.test.ts`, `hwaccel.test.ts`, `gpu-select.test.ts`, `cards-aside.test.ts`, `worker-socket.test.ts`, CI's Windows job; `web/test/hwText.test.ts`, `apps/mobile/tests/admin-playback.test.mjs` |
| `attach`, `detach`, `onWorkerMessage`, `RemoteProcess` in `workers/registry.ts`, `hello` and `welcome` in `workers/protocol.ts`, the socket in `routes/workers.ts` | a worker and a server of different versions, both ways; `scripts/worker-drops.mjs short` | `remote-workers.test.ts`, `worker-socket.test.ts`, `worker-reconnect.test.ts`, `worker-helpers.test.ts`, `worker-tickets.test.ts`, `cards-aside.test.ts`, `film-away-job.test.ts`, `film-job.test.ts`, `film-job-failures.test.ts`, `film-source-lost.test.ts`, `film-headers.test.ts`, `room-jobs.test.ts`, `keep-up-job.test.ts`, CI's Windows job |
| `worker/relay.ts`, `throughRelay` and `uploadLimit` in `workers/protocol.ts`, `startJob`, `connect`, `leave` and `runWorker` in `worker/main.ts`, what `routes/workers.ts` answers to a film or an upload | every answer of the server has its row in `meaning`; `scripts/worker-drops.mjs short` | `worker-relay.test.ts`, `worker-socket.test.ts`, `worker-reconnect.test.ts`, `worker-tickets.test.ts`, `remote-workers.test.ts`, CI's Windows job |
| `workers/tickets.ts`, `fromItsLine`, `lineComesFrom`, `jobAccess`, `uploadAccess` in `workers/registry.ts`, `isLocalAddress` and `plainAddress` (also `lockout.ts`, `securityLog.ts`: `security-audit.test.ts`, and `ban` in `security/dashboard.ts`: `security-dashboard.test.ts`) in `util/net.ts`, `trustProxy` in `network.ts` | a film on a worker at home whose line comes back from another address goes on; behind a reverse proxy, trusted and not, and when that changes under it | `worker-tickets.test.ts`, `worker-line.test.ts`, `worker-relay.test.ts`, `worker-socket.test.ts`, `remote-workers.test.ts`, CI's Windows job |
| `workers/line.ts`, `testLine`, `tryLine`, `askTicket` in `worker/main.ts`, `Relay.request`, `/workers/line` in `routes/workers.ts`, `sentMbps` in `throughput.ts`, `anyoneRunsShort` in `room.ts` | a worker and a server of different versions, both ways; a film that starts during the test isn't held up by it; a line that gets slower in the middle of an evening: `node scripts/sharing-evening.mjs` | `worker-line.test.ts`, `worker-line-films.test.ts`, `placing.test.ts`, `worker-tickets.test.ts`, `worker-relay.test.ts`, `worker-socket.test.ts`, `remote-workers.test.ts`, `cards-aside.test.ts` (its clock passes the 20 s after a hello), `rate-limit.test.ts`, `security-audit.test.ts`, CI's Windows job |
| `worker/guest.ts`, `GuestState`, `guest`, `pause` and `goodbye` in `workers/protocol.ts`, `guestOf`, `workerGuest`, `pauseWorker`, `onWorkerChange`, `gone` in `workers/registry.ts`, `PATCH /admin/workers/:id` | a worker and a server of different versions, both ways; a paused worker is still paused after a restart, and goes on with the films it has | `worker-socket.test.ts`, `worker-reconnect.test.ts`, `remote-workers.test.ts`, `worker-helpers.test.ts`, `gpu-select.test.ts`, `security-audit.test.ts`, CI's Windows job |
| `workers/proof.ts`, `workers/computers.ts`, `records`, `update`, `approveComputer`, `deleteWorker`, `workerForKey` in `workers/registry.ts`, any function there that takes an id | a server of an older version starts with the database; the bytes in `proof.ts` never change; a new function with an id gets its place in the test of both kinds | `worker-proof.test.ts`, `worker-computers.test.ts`, `remote-workers.test.ts`, `worker-helpers.test.ts`, `placing.test.ts` (counts the reads), `diagnostics.test.ts`, CI's Windows job |
| `workers/searchFormat.ts`, `workers/searchAnswer.ts`, `workers/asking.ts`, `util/shownName.ts`, `isHomeAddress` in `util/net.ts` | programs of different versions understand the two datagrams, both ways; a new firewall rule stands in both setup files and in `AssertRules` in `release.yml` | `worker-search.test.ts`, `worker-search-client.test.ts`, `setup-scripts.test.ts`, `worker-helpers.test.ts` (the same stored row), CI's Windows job |
| `workers/gate.ts`, `workers/fromHome.ts`, `/workers/` in `util/rateLimit.ts`, `workerSocketTiming.identifyMs` | a worker by command gets in from outside the home network and through a proxy that says nothing | `worker-gate.test.ts`, `worker-socket.test.ts`, `worker-reconnect.test.ts`, `worker-tickets.test.ts`, `rate-limit.test.ts`, `security-audit.test.ts`, `network.test.ts`, CI's Windows job |
| `worker/search.ts`, `worker/follow.ts` | `sudo env "PATH=$PATH" bash scripts/worker-search-check.sh` after a build | `worker-search-client.test.ts`, `worker-follow.test.ts`, `worker-search.test.ts`, CI's Windows job |
| `workers/helpers.ts`, `deleteWorker` in `workers/registry.ts`, `use` and `last` in `TranscodeWorkerInfo` | *Use it* is kept over a restart of the server; a computer that is removed and paired again is a new one; a film leaves a computer that is paused; one that is shut down, comes back and is paused in an evening: `node scripts/sharing-evening.mjs` | `worker-helpers.test.ts`, `placing.test.ts`, `gpu-select.test.ts`, `share-jobs.test.ts`, `remote-workers.test.ts`, `worker-socket.test.ts`, `worker-reconnect.test.ts`, `security-audit.test.ts`, CI's Windows job |
| `normaliseReport`, `saveReport` in `workers/registry.ts`, `postReport` in `worker/main.ts`, `partReports` | a worker and a server of different versions, both ways | `remote-workers.test.ts`, `device-speed.test.ts`, `keep-up-memory.test.ts`, `worker-socket.test.ts`, `hardware-test.test.ts`, `cards-aside.test.ts`, CI's Windows job |
| `filmInHand.ts`, `partAsked`, `sessionProgress`, `sessionSeeked`, `serveHls`, `metered` | Jellyfin apps and Live TV go through `serveHls` too; `room.ts` and `keepUp.ts` go by what is in hand | `film-in-hand.test.ts`, `film-header-per-part.test.ts`, `player-headers.test.ts`, `room-jobs.test.ts`, `keep-up-job.test.ts`, `film-requests.test.ts`, `streaming.test.ts`, `live-hls-route.test.ts`, `jellyfin-playback.test.ts`, `jellyfin-progress.test.ts` |
| `filmAway.ts`, `lookAtMachine`, `goesOnAt`, `fitsHeader`, `filmInit`, `fittingFirst`, `wroteHeader`, `dropUnsent`, `maker`, `lookForWorker`, `workerGone`, `workerThere` in `transcoder.ts`, `headerMemory` | a player starts again only when it has used up its film, since it throws away what it has; `scripts/worker-drops.mjs short` | `film-start-again.test.ts`, `film-away.test.ts`, `film-away-job.test.ts`, `film-in-hand.test.ts`, `film-header-per-part.test.ts`, `player-headers.test.ts`, `film-form.test.ts`, `film-headers.test.ts`, CI's Windows job |
| `seekTo` or `report` in a player, `shared/src/skipReports.ts` | run sync-types | `web/test/skipReports.test.ts`, `playbackRate.test.ts`; `apps/mobile/tests/skip-reports.test.mjs`, `playback-rate.test.mjs`, `playback-stalls.test.mjs` |
| `fileChoice.ts`, `chooseCopy`, `shared/src/fileFollow.ts`, `filmStart.ts` | run sync-types; a 4K film with a 1080p copy whose tracks have other numbers: sound and subtitle after a change of quality, a reconnect, Auto's step up; an app that doesn't send `tracksFrom` plays as before | `file-choice.test.ts`, `file-choice-play.test.ts`, `file-choice-apps.test.ts`; `web/test/fileFollow.test.ts`, `filmStart.test.ts`; `apps/mobile/tests/file-follow.test.mjs` |
| `rereadChanged`, `catchUp`, `upsertMedia` | a film whose tracks were changed since its scan: the new tracks are offered, the scan after it changes nothing; a retagged song still gets its new tags from the scan | `changed-file.test.ts`, `file-choice-play.test.ts`, `scan-results.test.ts` |
| `playedMedia.ts` or a per-title route with `mediaId` | a title with two files: the file that plays is meant, not the main one | `played-media.test.ts` |
| `shared/src/castPause.ts`, Cast loads in a player | run sync-types; skip on a paused Chromecast: it stays paused | `web/test/castPause.test.ts`, `apps/mobile/tests/cast-pause.test.mjs` |
| `shared/src/playerPrefs.ts` | run sync-types; web + mobile players' track choice and skip | `server/test/playback-prefs.test.ts`, web + mobile test suites |
| `UserPreferences` / `SubtitleStyle` fields | `auth.ts mergePrefs` / `normalizeSubtitleStyle` / `normalizeTextFilter`, web Settings, mobile settings | `playback-prefs.test.ts`, `home-layout.test.ts`, `subtitle-filter.test.ts` |
| `shared/src/profanity.ts` | run sync-types; web `prepare.ts` / `SubtitleOverlay.tsx`, mobile `VideoPlayerScreen.tsx` | `subtitle-filter.test.ts`, `web/test/subtitle-prepare.test.ts` |
| `services/subocr/*`, `subtitleTrackList` | the ffmpeg command on a real file (test needs `tesseract`), burn-in list in PlaybackInfo | `server/test/subtitle-ocr.test.ts` |
| `sources.ts` / `routes/sources.ts` / plugin ctx | permission, token binding, SSRF guard on the proxy | `server/test/sources.test.ts` |
| `trakt.ts` / `simkl.ts` / `tracking.ts` | the push listeners never fire on imports; My List / ratings | `server/test/tracking.test.ts` |
| `scripts/ffmpeg.json` (bundled ffmpeg) | a new tag is a new release of Vibe's no-fdk-aac build (Bucifer6/jellyfin-ffmpeg, its VIBE.md: rebase onto Jellyfin's tag, run its "Vibe release" workflow); set `tag`, `commit`, all three `sha256` and both `debian` checksums, and the Dockerfile's `FFMPEG_*` build args to match (fetch-ffmpeg refuses a mismatch); run fetch-ffmpeg for each target; Admin → Transcoding → Re-run detection on a real GPU | `node scripts/fetch-ffmpeg.mjs --target windows-x64 --out build/ffmpeg` |
| `packaging/windows/*.ps1`, `packaging/windows-installer/*` | install, update, service and back, a program folder outside Program Files | `setup-scripts.test.ts` (the functions that are in both scripts, the firewall rules for DLNA and the search); the rest only on Windows in `release.yml` ("Smoke test setup program", "Smoke test install-service.ps1"), not for pull requests: Actions → Release → Run workflow with *publish* off |
| `updates.ts latestAppBuild` / release asset names | release.yml asset names (`vibe-android-<flavor>-<v>.apk`) | `server/test/app-updates.test.ts` |
| `scripts/release-files.mjs`, names of the server's downloads (`package.mjs`, `build-installer.mjs`), `github-release` in release.yml | `updates.ts pickWindowsAssets` asks for the setup program by the same name | `release-files.test.ts`, `updates.test.ts` |
| `watcher.ts` / `storage/dirwatch.ts` / `StorageSettings.watchMode` | Admin → Storage on web and phone (mode list, poll field), a library on a share and on a local disk, a share that stops answering mid-poll | `storage.test.ts`, `scanner-followups.test.ts`, `watcher-detect.test.ts`, `detect-walk.test.ts`, `detect-poll.test.ts`, `detect-confirm.test.ts`, `detect-native.test.ts` |
| `scanner.ts` removal guard / `scanLibrary` / `tasks.ts` scan task | a library folder offline, asleep, slow to answer or unmounted keeps its items and watch history; Admin → Tasks names it | `scan-offline-roots.test.ts`, `scan-results.test.ts`, `scan-stalls.test.ts`, `scan-scheduler.test.ts`, `storage.test.ts` |
| `transcoder.ts` live args / `livePlaylist`, `hwaccel.ts` live scaling, `abr.ts` reaping, segment serving in `routes/playback.ts` | the served playlist's TARGETDURATION never changes; a cold start and a reconnect on an iPhone or Safari | `live-hls-playlist.test.ts`, `live-hls-route.test.ts`, `live-hls-ffmpeg.test.ts`, `live-hls-abr-switch.test.ts`, `hwaccel.test.ts`, `live-recovery.test.ts` |
| `apps/mobile/src/player/stallAbr.ts`, `bandwidth.ts`, `VideoPlayerScreen.tsx` stall / cast / live-start wiring | Auto quality on a throttled link (Network Link Conditioner), casting mid-stall, a lock-screen pause during a stall, a live channel that won't start | `apps/mobile/tests/bandwidth-network.test.mjs`, `playback-stalls.test.mjs`, `playback-tracks.test.mjs`, `failure-policy.test.mjs`, `player-exits.test.mjs` |
| `apps/mobile/src/player/failurePolicy.ts`, `VideoPlayerScreen.tsx` `fail` / `recover` / `retry` / error overlay | a refused live channel shows the translated error once and stays (nothing clears it); a dropped stream reconnects, then stops after 5 in 10 min; Retry, Close, the chevron and Android Back work under the error, also with an Up Next card pending | `apps/mobile/tests/failure-policy.test.mjs`, `player-exits.test.mjs`, `playback-tracks.test.mjs`, `player-reconnect.test.mjs` |
| `apps/mobile/src/components/buttonColors.ts` / `Button` variants, a new theme | `overlay` label ≥ 4.5:1 and outline ≥ 3:1 on the dark scrims in every built-in theme; a light theme on the error overlay, Up Next and "Are you still watching?" | `apps/mobile/tests/button-colors.test.mjs`, `player-exits.test.mjs` |
| `apps/mobile/src/player/liveCaps.ts`, `deviceSettings.ts` live decode, live play requests (player, multiview) | the server's copy / re-encode choice for what is sent (`livetv.ts liveNeedsReencode`); an MPEG-2 channel on an iPhone; Retry goes back to the copy | `apps/mobile/tests/live-caps.test.mjs`, `failure-policy.test.mjs`, `player-exits.test.mjs`; server `livetv-client-decode.test.ts` |
| `app/_layout.tsx` full-screen modal routes, `ScreenErrorBoundary.tsx`, `CrashScreen.tsx`, `src/utils/leave.ts` | each full-screen route exports `ErrorBoundary`; Close leaves (Home when opened from a deep link or Play Next) | `apps/mobile/tests/player-exits.test.mjs`, `leave.test.mjs` |
| `util/servablePaths.ts confinedPath` | artwork in the data folder on Windows (shard folders differ only in case: `jQ` vs `JQ`), a library symlink to `/etc` (Linux) | `security-fixes-2.test.ts`, `nas-artwork.test.ts`, `security.test.ts` |
| MusicBrainz calls anywhere (`facts.ts`, `music/musicbrainz.ts`, metadata provider) | all go through `providerFetch('musicbrainz')`: one 1 req/s queue per server, or MusicBrainz answers 503 | `facts-ratelimit.test.ts`, `musicbrainz.test.ts`, `your-dj.test.ts` |
| `parser.ts parseMovieName` / movie keys in `scanMovies` | movies keep their id across the change (watch history), own-folder artwork and NFO, shared folders | `movie-folder-dots.test.ts`, `local-metadata.test.ts`, `scanner-renames.test.ts`, `parser.test.ts` |
| `metadata/index.ts` retries / a new metadata provider | titles fetched before it existed (the retries), locked posters, libraries that don't fetch metadata; a refused request (429/503/held) is not the title's failure: not marked fetched, not counted | `metadata-retry.test.ts`, `music-art-retry.test.ts`, `metadata-providers.test.ts` |
| `metadata/http.ts gate` / `refusedBy` holds / `tmdb.ts call` rate limits | a 429/503 holds back the whole service, longer while it goes on, Retry-After (seconds or date) followed; a request held past its limit is not sent; one WARN + one INFO per run of refusals; calls made together are spaced | `provider-rate-limit.test.ts`, `facts-ratelimit.test.ts`, `musicbrainz.test.ts`, `recording-tags.test.ts`, `playlist-import-links.test.ts`, `playlist-import-job.test.ts` |
| `music/recognise.ts` / `acoustid.ts` identify loops / `artistSimilarity.ts` | busy vs failed per source in the summary line; AcoustID refusals not stored as 'error'; the identification state | `recognise-music.test.ts`, `artist-similarity.test.ts`, `recording-tags.test.ts` |
| `scanner.ts ITEM_ROWS` / `carryOver*`, a new table with an item id | the rows follow a re-keyed, moved or renamed item (movies, episodes, music, audiobooks) | `scanner-renames.test.ts`, `movie-folder-dots.test.ts` |
| `routes/library.ts` library folders (`folderClash`) | equal or nested folders of two libraries of the same kind are refused; renaming a library that already overlaps still works | `library-folders.test.ts`, `date-added.test.ts`, `qa-nas-routes.test.ts` |
| what the logs leave out: `app.ts logSafeUrl`, `network.ts LOG_REDACT_*`, `deploy/caddy/Caddyfile`, `deploy/nginx/mediamax-common.conf` | all four name the same query keys and headers; Caddy matches the exact spelling (headers in Go's canonical form) | `security-audit.test.ts`, `security-review-1-0-25.test.ts`, `network.test.ts` (with `MEDIAMAX_CADDY`) |
| `requests.ts findAvailable` / `decorate` | what a viewer is shown passes their `accessClause`; the request workflow itself counts every item | `requests-seerr.test.ts`, `arr.test.ts` |
| `backup.ts createBackup` / `util/tar.ts writeTarGz` | `createBackup` is async and runs one at a time; the archive gets its name only when complete; a failed destination ends it with the error (no hang); a restore still reads it whole (8 GB cap) | `backup-stream.test.ts`, `restore-transaction.test.ts`, `rebranding.test.ts`, `security-review-1-0-14.test.ts` |
| `services/import/` (Emby / Jellyfin / Plex / Vibe server import) | playlists and collections are made only when something in them matched (`common.ts upsertContainer` returns null), re-runs add no duplicates | `emby-import.test.ts`, `jellyfin-import.test.ts`, `plex-import.test.ts`, `self-import.test.ts` |
| `dj/phrases.ts bestMixPoints` / `dj/mix.ts planTransition` / the web's `automix.ts planAutomix` | mixes start in A's last quarter and land in B's first quarter (`lastQuarterStart`/`firstQuarterEnd`), phrase-aligned when there is a grid; the server and web copies stay identical | `dj-phrases.test.ts`, `dj.test.ts`, `web/test/djAutomix.test.ts` |
| `dj/mix.ts planTransition` blend / cut lengths per style | Smooth 16-32 bars, Auto ≤ 16, Energetic 8, Minimal 4; Smooth's cut ≥ 7 s, Auto/Energetic cuts still 2-bar echoes | `dj-mix-styles.test.ts`, `dj-phrases.test.ts`, `dj.test.ts` |
| phone `crossfade.ts` (`joinPlan`, `crossfadePlan`, `effectiveFadeSec`, `fadeChoice.ts`, `handoverAction`, `FadeRunner`, `previousAction`, `seekExact`) | Off or 1-12 s equal-power fades (the server's 0 plays 5 s until a value is picked on the phone, `effectiveFadeSec`), at most a third of the shorter song; an album in order joins gapless, with no fade; Repeat One never fades into itself; a pause, seek or track change cuts a fade, a skip completes it; every music seek is exact | `apps/mobile/tests/crossfade.test.mjs`, `fade-choice.test.mjs` |
| phone `topUp.ts topUpDue` / `state/music.tsx` Radio top-ups (`RADIO_LOW_WATER`) | Radio asks for more at 5 left; a failed top-up is asked again after 20 s, also in the Android background; "nothing matched" is not asked again | `apps/mobile/tests/top-up.test.mjs`, `radio-plain.test.mjs` |
| `dj/session.ts` builders (`baseWhere`, segment queries, `Ctx.setIds` / `SET_SQL_SHARE`, `once`) | Your DJ start and top-ups stay well under a second on a large library and inside a small set: they run on the main thread; id lists go as one JSON parameter | `mix-scale.test.ts`, `your-dj.test.ts`, `sql-json-joins.test.ts` |
| `music/featureMap.ts` (`getFeatureMap`, `scheduleRebuild`, `rebuildAsync`, `PAGE_SQL`, `invalidate*`, `keepStylesOf`, `ADD_NOW_MAX`) | the old map serves during a background build and the event loop keeps turning; changes made during a build reach the new map; a failed build keeps the old one; background equals synchronous; the page query's plan has no TEMP B-TREE; the first radio and Your DJ after a first scan, and radio from a just-scanned album, work at once | `feature-map.test.ts`, `feature-map-hooks.test.ts`, `feature-map-background-adds.test.ts`, `mix-scale.test.ts` |
| `metadata/index.ts` `refreshItem` / `retryMissingMusicArt` / `enrichLibrary`, `items.ts updateItem` (album or artist fields) | `parentFieldsKey` taken before the change, `invalidateChangedParents` after; never `refreshFeatureMap` for one album; a movie library's enrich leaves the music map alone | `feature-map-hooks.test.ts`, `feature-map.test.ts`, `metadata-retry.test.ts`, `music-art-retry.test.ts` |
| `db.ts` statement cache, or SQL text built from the number of arguments | the cache stays at 2,000 statements or fewer; id lists go as one JSON parameter | `db-statement-cache.test.ts`, `your-dj.test.ts`, `sql-json-joins.test.ts` |
| `util/watchdog.ts` hooks | WebSocket upgrades are not requests in progress; ordinary slow requests still are | `watchdog.test.ts` |
| `dj/mix.ts` `tempoPool`, `nearAndFresh`, `soundPool`; `music/placeholderArtist.ts`, `TrackFeatures.performer` | a radio or mix plays every song of a small analysed library; music without tags goes round many artists and stays with its sound, also while it is being analysed or half tagged; a small style stays; tagged libraries give the same lists; compilation songs get their share | `radio-goes-on.test.ts`, `radio-compilations.test.ts`, `radio-artists.test.ts`, `dj-tempo.test.ts`; speed `mix-scale.test.ts` |
| `dj/heard.ts` / `dj/sample.ts` / `dj/mix.ts` anchors, `energyPct`, `pickSimilar` `choose` | a radio leaves out songs played in the last 7 days and falls back to the least recently played; a track seed still starts; carols stay first; the same seed gives different radios in the same style; mix-mode radios draw too, `/dj/order` keeps taking the best; top-ups keep the start's style and energy; a DJ session's request anchors on its own songs; "Anything" keeps one style; `energyPct` outside 0-1 is a 400; a 2,000-id history is taken, 2,001 is a 400; an old client's top-up anchors on its history's first songs | `radio-variety.test.ts`; speed `mix-scale.test.ts` |
| `dj/analysis.ts analysisStatus` / `afterScan.ts` / `tasks.ts requestTaskRun` / `recognitionStatus` DJ counts | failed analyses counted apart (an older file's failure is not); analysis is asked for once, a quiet minute after a burst of scans, only when new tracks wait, and waits for a running CPU-heavy task | `dj-coverage.test.ts`, `scan-scheduler.test.ts` |
| `web/src/player/history.ts mixHistory` | the last 2,000 ids in order; a short list unchanged | `web/test/history.test.ts` |
| `shared/src/radioQueue.ts`, the top-ups and `setShuffle` in both `music.tsx`, web `startRadio` | a radio over a few songs goes on without end and never plays one twice running; an answer with nothing new leaves the queue alone (else it asks without end); a song twice in the queue: Next, a tap, the car's list, the end of the song, Shuffle on and off; a radio or a mix of one song started while the last one still asks; a Radio started in a mix, with the Automix preference off: it blends, and Clear up next leaves nothing | `web/test/radio-queue.test.ts`, `apps/mobile/tests/radio-queue.test.mjs`, `car-tree.test.mjs` |
| `shared/src/musicResume.ts`, web `radioTopUp.ts`, app `radioResume.ts`, `parkedRef` / `unpark` in both `music.tsx` | a radio opened again asks the same as the one that was started, and nothing before Play; Play, a radio or a tap on the very song the queue is parked on plays; after anything that ends a radio the stored session has no `radio`; sessions saved by older versions load | `web/test/music-resume.test.ts`, `radio-resume.test.ts`, `apps/mobile/tests/music-resume.test.mjs`, `radio-resume.test.mjs` |
| `dj/mix.ts tempoTier`/`closestTempo`, `dj/session.ts rowsByTempo` | Play as mix and Your DJ keep the next track within 4/8/12 % of the last tempo (half/double counted as close) | `dj-tempo.test.ts`, `your-dj.test.ts` |
| `livetv.ts liveQuality` / `liveMeasuredBandwidth`, the shared-live key, `joinOtherQuality`, `abr.ts bitrateCaps` | a remote phone on a slow link gets its own lower re-encode, home viewers keep 8 Mbps and the copy; the remote limit applies; provider-direct channels untouched; the own quality on any copy first, and only with no tuner or encoder left on any copy the nearest quality running on any copy, else the copy; catch-up and 360p offer no step-down; the app steps a stalling live channel down | `livetv-remote-quality.test.ts`, `livetv-client-decode.test.ts`, `livetv-followups.test.ts`; mobile `playback-stalls.test.mjs` |
| `livetv.ts liveNeedsReencode` / `liveCapabilities` / POST `/livetv/channels/:id/play` | old apps (no capabilities) unchanged: an iPhone signed in as `ios` gets H.264 on an MPEG-2 tuner channel; iPhone / Android / Apple TV / web with capabilities; radio stays one shared remux; 400 for a malformed value | `livetv-client-decode.test.ts`, `livetv-followups.test.ts` |
| `transcoder.ts inputFailure` / `runEnded` (exit handler), `liveTiming.refusedGiveUpMs` | a refused channel on a GPU entry stays on it (no "retrying in software"); a missing VA-API device still walks the ladder; a refused first start fails at once | `live-input-failure.test.ts`, `hwaccel.test.ts`, `live-recovery.test.ts`, `remote-workers.test.ts` |
| `livetv.ts upstreamStartError` / `hdhrRefusal` / `hdhrError` / `playChannel` retry and WARN line, `openChannelStream`, `checkConnectionLimit` | 805 → next device, 806/807 → `no_signal`, warm channels dropped and the device asked once more, one WARN per failed start; an IPTV limit is `source_busy`, a tuner's `tuner_busy`, both fail over | `livetv-refusal.test.ts`, `livetv-failover.test.ts`, `livetv-source-busy.test.ts` |
| HDHomeRun refresh (`doRefresh`: `video_codec`, `applyTunerCount`), `db.ts HDHR_REFRESH_DUE` | codecs stored; `max_connections` follows TunerCount, a hand-set value kept; a slow discover.json doesn't hold the refresh; after an upgrade every HDHomeRun is refreshed at the next scheduler run | `livetv-refusal.test.ts`, `livetv-codec-backfill.test.ts` |
| `util/redact.ts redactUrl`, `dvr.ts errorTail` | no `user:pass@`, path or query in ffmpeg errors, the fallback reason, the log, the diagnostics ZIP, `recordings.error` or recording webhooks | `live-input-failure.test.ts`, `dvr-redact.test.ts`, `help.test.ts` |
| `web/src/player/LivePlayer.tsx` / `Multiview.tsx` start request, `liveStart.ts`, `capabilities.ts liveDecodeCapabilities` / `liveDecodeOnThisDevice` | desktop: H.264 tuner channel copied, MPEG-2 re-encoded at once; Samsung / LG / Hisense TV browser: tuner channels re-encoded unless "Decode live TV on this device", multiview tiles copied; Fire TV / Android TV browsers take copies; tuner busy / no signal / provider limit shown translated with no second start request in the server log | `web/test/liveCaps.test.ts`, server `livetv-client-decode.test.ts`, `livetv-source-busy.test.ts` |
| `childMode.ts` / `sea-entry.ts` (standalone build) | helper processes are the binary itself with `--vibe-child=<name>`; only names in CHILD_NAMES start a child | `child-mode.test.ts`, `dj-beat-model.test.ts` |
| `music/autoCovers.ts` | drawn covers only replace no cover, a drawn one or one copied from a member; uploads win a race; made-for-you playlists untouched | `playlist-auto-covers.test.ts` |
| `notifications.ts` topics (`notify`, `notifyNewContent`) | every kind maps to a topic in `NOTIFICATION_TOPIC`; new titles respect accessClause; a library's first scan (`initial`) announces nothing | `notification-topics.test.ts`, `discovery.test.ts` |
| `ServerSettings` sections | `settings.ts` getSettings/updateSettings/publicSettings (masking) | `playback-prefs.test.ts`, `qa-api.test.ts` |
| playback start (`startPlayback`) | markers, track choice, warm-up; the start line names the device like the live lines | `qa-playback.test.ts`, `instant-play.test.ts`, `qa-playback-log.test.ts`, `decide.test.ts`, `jellyfin-playback.test.ts` (`keepAudioCodecs`) |
| `modules/mediamax-car` commands / `CarNowPlaying` fields | `CarBridge.tsx`, `CarPlayController.swift`, `MediaMaxCarService.kt` + strings | `car-buttons.test.mjs`, `car-tree.test.mjs`, `car-policy.test.mjs`, CI iPhone simulator + Android |
| POST `/items/:id/progress` (`reportProgress`, `recordFilePlay`) | play count / scrobble at 90 %, history rows for the app's file plays (stats, taste, Your DJ, Your Year) | `file-plays.test.ts`, `profiles.test.ts`, `music-plays.test.ts` |
| `auth.ts` confirm-with-password / code (`confirmSecret`, `totpDisable`), `routes/auth.ts limited()` | 5 wrong tries lock the `c:<userId>` key (also the owner's password from a kids profile); recovery codes turn 2FA off; an ordinary two-step sign-in (`totp_required`) is not an IP failure | `auth-followups.test.ts`, `lockout-codes.test.ts`, `profiles.test.ts` |
| `auth.ts` sign-in lockout keys (`login`, `checkSecondFactor`) | wrong passwords lock per account + address; wrong two-step codes add up across addresses | `lockout-codes.test.ts`, `auth-followups.test.ts`, `security-audit.test.ts` |
| `auth.ts` `login`, `profileLogin`, `stillHolds`; `profiles.ts switchProfile` | a sign-in whose password, PIN or two-step sign-in changes while it is checked is refused; each name costs one check | `signin-checks.test.ts`, `auth-followups.test.ts`, `subsonic-lists.test.ts` |
| `http.ts authStillHolds` (preHandler) | every request but reads looks its session or API key up again when its body is there; the uploads of plugins, backups and branding do so once more after the file | `signin-checks.test.ts`, `plugins.test.ts`, `brand.test.ts`, `security-audit.test.ts` |
| `util/scryptThreads.ts` | every password, PIN and recovery code is checked there, also those of Subsonic and Jellyfin apps; memory after many sign-ins | `scrypt-threads.test.ts`, `subsonic-lists.test.ts`, `security-review-1-0-61.test.ts` |
| `profiles.ts switchProfile` | PIN profiles, kids → grown-up profile without a PIN (owner's password), SSO-only owners, the PIN pad and password field on web and app | `profiles.test.ts`, `auth-followups.test.ts`; in a browser: sign in as an owner with no PIN, switch to a kids profile, then back (password asked, wrong one refused) |
| `http.ts authHook` / `addressTokenGuard`, `app.ts corsFor` | media URLs on web, app and Cast (HLS, downloads, subtitles, trickplay, CSV), TV wrappers' `/system/info` check, Subsonic web players, plugin pages; a media token in a header gets no account answers | `address-token-cors.test.ts`, `security-audit.test.ts`, `streaming.test.ts`, `pairing.test.ts`, `auth-followups.test.ts`, `security-fixes-2.test.ts`, `security-review-1-0-14.test.ts` |
| `routes/ws.ts` (WebSocket sign-in) | web and phone remote control and live updates (they ask POST `/auth/ws-ticket` first); a ticket works once | `security-audit.test.ts`, `pairing.test.ts` |
| `apps/mobile/src/state/session.tsx addServer` / `client.ts originOf` | the same server found at a new address asks for sign-in again; the same address keeps it | `apps/mobile/tests/connect-https.test.mjs` |
| `apps/roku/components/tasks/ApiTask.brs tokenFor` | the sign-in goes only to the saved server: checking a new address sends none; background requests keep their own server | `npm run lint` in `apps/roku` (no BrightScript runner is set up in this repository) |
| `apps/roku/components/screens/PlayerScreen.brs onVideoError`, `mayStartAgain`, `onPlaybackInfo` (it runs for every start again, too) | on a Roku: a film that is being converted, its converter's machine unplugged twice; *Up next* closed with Back stays closed until the next film; a file the Roku can't play is still converted once; a live channel that stops | `roku.test.ts` (reads the source), `npm run lint` in `apps/roku` |
| `tv/shared/start.js candidates` / `isLocal` | Samsung/LG/Hisense start page: internet addresses over https only unless http:// is typed; home-network ones over http on :8484 | `web/test/tvLauncher.test.ts`, `node tv/build.mjs` |
| `web/src/player/hlsRecovery.ts`, `streamFailure.ts`, `streamFailedRef` in `VideoPlayer.tsx`, the error listener in `engine.ts` | a film whose stream is refused with 410 `start_again` goes on at the same place with the same file; with `conversion_failed` before a picture another file is next; previews, music and Live TV are left to hls.js | `web/test/hlsRecovery.test.ts`, `engine-hls.test.ts`, `streamFailure.test.ts`, `fileFollow.test.ts`, `server/test/player-headers.test.ts` |
| `partLoader` in `web/src/player/engine.ts`, or a new version of hls.js | a film that is converted to AV1, or whose FLAC sound is kept, over a line with a latency of 300 ms (the browser's network tools): two skips right after each other, and a step down and up in Auto; each `seg…_init.mp4` is asked for once | `web/test/engine-hls.test.ts` |
| `web/src/player/engine.ts loadHls` (`loadOnce`) | a failed hls.js download is tried again at the next play, no reload needed | `web/test/loadOnce.test.ts` |
| `web/src/player/deviceProfile.ts`, phone `api/profiles.ts staticVideoProfile` / `decodeFloor.ts`, any client's `maxWidth`·`maxHeight` | a 1080p MKV is remuxed (not transcoded) for a TV browser, a 1366×768 laptop, iPhone Safari and Expo Go on a small phone; the screen only caps transcode output | `server/test/qa-playback.test.ts`, `web/test/deviceProfile.test.ts`, `apps/mobile/tests/leave.test.mjs`, `profiles.test.mjs` |
| `web/src/player/capabilities.ts` / `audioCaps.ts` (MediaCapabilities) | a hung `decodingInfo` doesn't hold the profile back; a late answer re-runs the detection once (HDR10 / 2160p / Atmos kept, profile rebuilt); video caps used while audio caps are late; This device on a TV still shows 2160p / HDR | `web/test/deviceProfile.test.ts`, `audioCaps.test.ts`, `audioCapsLate.test.ts`, `capabilities.test.ts` |
| Server log viewers (web `admin/Activity.tsx`, phone `app/admin/activity.tsx`) | colour by the `[LEVEL]` tag only; same helper in both clients | `web/test/logLevel.test.ts`, `apps/mobile/tests/log-level.test.mjs` |
| `items.ts allowedLibraryIds` (DVR library) | recordings for DVR users only, kids profiles of DVR accounts by rating, Home's recordings row | `recording-parts.test.ts` |
| `dvr.ts cancelRecording` / recording parts | cancelling between two parts keeps what was recorded (saved as cancelled) | `recording-parts.test.ts`, `jellyfin-livetv-watch.test.ts`, `jellyfin-livetv-timers.test.ts` |
| `dvr.ts planRecordings` / `recomputeConflicts` / `recordingCopy` / `tick`, `livetv.ts channelCopies` / `channelCopyIds` / `backupRows` / `DUP_KEY` | fallback mode: overlapping recordings spread over the sources carrying the channel, the lowest priority conflicts only when every copy is full, a running recording counts on the source it records from (also between two parts: nothing due takes that tuner), a busy tuner sends the start to another copy only when no higher-priority recording moves for it, a resumed part goes on from its copy, out-of-date flags are checked again when due, a series rule's airings are planned once, copy lookups use `channels_dup_key`; separate mode as before (but stale flags fail a start instead of overcommitting); live fallback unchanged | `dvr-fallback.test.ts`, `livetv-failover.test.ts`, `recording-parts.test.ts`, `jellyfin-livetv-watch.test.ts`, `jellyfin-livetv-timers.test.ts` |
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
| `util/net.ts keyedFetch`, a client that sends a key in a header of its own | the key never reaches a host the address redirects to; the wording of `arr_redirected` in `arr/client.ts` is read by `arrErrorText` (`web/src/utils/serverText.ts`) | `key-redirects.test.ts`, `worker-socket.test.ts`, `arr.test.ts`; `web/test/serverText.test.ts` |
| `notify/smtp.ts sendMail` | the password goes only over TLS (465 or STARTTLS), except to a server on this computer or the home network | `smtp.test.ts`, `requests-seerr.test.ts` |
| `server/src/routes/jellyfin/*`, `server/src/services/jellyfin/*`, `routes/jellyfinAdmin.ts` | Jellyfin for Android TV and Swiftfin on real devices (sign-in, Quick Connect, a direct play, an HEVC transcode, resume, subtitles, watched, a music album in Android TV and in the website, a Live TV channel and a recording in Android TV and in the website, skip intro and a scrub preview in Android TV and the website); `node scripts/jellyfin-smoke.mjs`; `node scripts/jellyfin-web-check.cjs`; `/jellyfin` and `/jellyfin/web` answer 404 while off | `server/test/jellyfin-browse.test.ts`, `jellyfin-web-archive.test.ts`, `jellyfin-admin.test.ts`, `jellyfin-web-serve.test.ts`, `jellyfin-socket.test.ts`, `jellyfin-system.test.ts`, `jellyfin-prefs.test.ts`, `jellyfin-collections.test.ts`, `jellyfin-itempage.test.ts`, `jellyfin-dashboard.test.ts`, `jellyfin-streams.test.ts`, `jellyfin-music-dto.test.ts`, `jellyfin-music-query.test.ts`, `jellyfin-artists.test.ts`, `jellyfin-lyrics.test.ts`, `jellyfin-playlists.test.ts`, `jellyfin-audio.test.ts`, `jellyfin-universal.test.ts`, `jellyfin-livetv-access.test.ts`, `jellyfin-livetv-dto.test.ts`, `jellyfin-livetv-channels.test.ts`, `jellyfin-livetv-programs.test.ts`, `jellyfin-livetv-watch.test.ts`, `jellyfin-livetv-timers.test.ts`, `jellyfin-livetv-series.test.ts`, `jellyfin-livetv-recordings.test.ts`, `jellyfin-segments.test.ts`, `jellyfin-trickplay.test.ts`, `jellyfin-search.test.ts`, `jellyfin-filters.test.ts`, `decide.test.ts`, `help.test.ts`, `web/test/sw.test.ts`, `web/test/jellyfin-admin.test.ts`, `jellyfin-discovery.test.ts`, `jellyfin-ids.test.ts`, `jellyfin-images.test.ts`, `jellyfin-import.test.ts`, `jellyfin-items.test.ts`, `jellyfin-playback.test.ts`, `jellyfin-profile.test.ts`, `jellyfin-progress.test.ts`, `jellyfin-quick-connect.test.ts`, `jellyfin-router.test.ts`, `jellyfin-signin.test.ts`, `security-audit.test.ts`, `instant-play.test.ts`, `streaming.test.ts` |

## Shared things
- Env overrides for outside services: `MEDIAMAX_<SERVICE>_API_BASE` (e.g. `MEDIAMAX_INTRODB_API_BASE`, `MEDIAMAX_ANISKIP_API_BASE`,
  `MEDIAMAX_MDBLIST_API_BASE`, `MEDIAMAX_TRAKT_API_BASE`, `MEDIAMAX_SIMKL_API_BASE`).
- Write-only secrets: `settings.ts SECRET_FIELDS` + `SECRET_MASK` ('••••'): a masked value sent back keeps the stored one;
  text typed next to the mask (plain fields show it) replaces it (`unmask`: "•" never belongs to a key).
- Why a fetch failed, in words: `util/net.ts fetchFailure(e)` ("connection refused", "host not found", "timed out"); any
  `scheme://…` address in the error text is replaced (it may carry a token or password). Used by arr, the server imports,
  webhooks and notification agents.
- Watch out: a service that gets a key in a header of its own (`X-Api-Key`, `X-Gotify-Key`, `token` …) is called with
  `util/net.ts keyedFetch`, never plain `fetch`: `fetch` drops only `Authorization` and cookies when an address redirects to
  another host, so that host would get the key. `keyedFetch` follows redirects only within the service (same origin, http →
  https of the same host name) and refuses others (`RedirectedElsewhereError`); `'dropKey'` follows them without the key (files
  kept on another host). `safeFetch` always drops the keys. Used by arr, Gotify, Anthropic, Gemini, ElevenLabs, IntroDB,
  OpenSubtitles, Subs.ro, Schedules Direct, home-network sources and the remote worker's report.
- Watch out: a settings page sends a changed part whole (of `transcoding` only the changed settings: `settingsPatch.ts`), and older
  ones every field on each save. `updateSettings` lays that over what is stored and checks only new or changed values (public URL,
  webhooks, plugin repositories), so a value saved before a check existed doesn't block the rest. Plugin repositories:
  `settings.ts isPluginRepository` (https, or http on this computer), the same rule `plugins.ts catalog()` uses.
  Two settings are kept in two parts: `updateSettings` mirrors `ai.llm` in `aiDj.llm` and `subtitles.languages` in `openSubtitles.autoLanguages`, and takes
  a changed copy for a change of the other part. So a page sends these two copies only when they were changed themselves (`MIRRORED` in `settingsPatch.ts`: a new
  mirrored setting goes there too), or a save would undo what another page has changed in the other part.
- Watch out (Movie Match deck, `decide/match.ts`): deck positions never move during a session. A card nobody may be sent
  any more is marked gone (`Session.gone`): it keeps its place, is never sent again, counts as passed and never becomes a
  match. Clients page from `MatchDeckResponse.next` (web `utils/matchDeck.ts`, app `src/utils/matchDeck.ts`); the returned
  `offset` is `next` less the cards sent, for the 1.0.28 / 1.0.29 apps. Never splice `s.deck`. Tests: `match.test.ts`,
  `match-paging.test.ts` (simulated web, app and 1.0.29 clients against the real service).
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
- Watch out: `db.ts` keeps at most 2,000 prepared statements (`STMT_CACHE_MAX`, least recently used dropped): SQL text
  that changes with its arguments used to add a statement per variant for the life of the server. Pass id lists as one
  JSON parameter. `db.preparedCount` is for tests. Test: `db-statement-cache.test.ts`.
- Watch out: the watchdog's "requests in progress" (`util/watchdog.ts`) skips WebSocket upgrades (`GET /api/v1/ws`), open
  for the whole visit, which every stall report used to name. Test: `watchdog.test.ts`.
- Watch out: server log viewers (web `admin/Activity.tsx`, phone `app/admin/activity.tsx`) colour a line by its `[LEVEL]`
  tag only (`web/src/utils/logLevel.ts` and `apps/mobile/src/utils/logLevel.ts`, the same helper twice; format from
  `server/src/util/log.ts`), never by words: an INFO line saying "364 error(s)" is not red. Tests:
  `web/test/logLevel.test.ts`, `apps/mobile/tests/log-level.test.mjs`.
- Watch out: a table keyed by request input (Subsonic methods, item sorts, roulette moods, branding asset kinds) is read with
  `Object.hasOwn`, never `in` or a plain lookup: `constructor`, `toString` and `__proto__` are keys of every object.
- Background child processes (ffmpeg, whisper, tesseract …): `util/lowPriority.ts lowPriority(spawn(…))` (nice 19 / IDLE). A worker's converters: `belowNormal(…)` there (nice 10 / BELOW_NORMAL; it never raises one), so that the person at that computer comes first. The server's own films, Live TV and the hardware tests keep the priority of the program; a speed test has that of the films on its computer (`below`).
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
