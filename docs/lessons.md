# Lessons

## Active
### L1: Don't wait on the whole server suite on Windows without a timeout
- Do: run `server/test` with `--test-timeout` and exclude `livetv-followups.test.ts` locally; CI (Linux) runs it.
- Why: `livetv-followups.test.ts` hung for 25+ min on this Windows machine, also on untouched main (2026-11-28).
- Areas: server/test | Added 2026-11-28 | Last confirmed 2026-12-09

### L2: Multi-line code edits go through a script file, not a bash heredoc
- Do: write the edit script with the Write tool, then run it. The script checks every replacement first and writes no file unless all apply.
- Why: a heredoc holding JSX with quotes/backticks failed to parse and applied nothing (2026-11-28); a script that wrote each file as it went stopped half-way, leaving 5 of 11 files changed (2026-12-11). Slipped twice more on 2026-12-11 (a Python heredoc for start.js, a What's new script that wrote as it went); both happened to apply cleanly, so no harm, but read this lesson before any multi-file edit.
- Areas: tooling | Added 2026-11-28 | Last confirmed 2026-12-11
- Slipped again 2026-12-10 (QA pass): five small edits went through heredocs; none broke, but L2/L10 still stand.

### L3: Work in your own worktree when other sessions may share the checkout
- Do: `git worktree add ../mediamax-nuvio <branch>` and work only there; never commit in a folder someone else switches branches in.
- Why: another session switched the shared checkout to main mid-change, so the phase 1 commit landed on local main (2026-11-28).
- Areas: git | Added 2026-11-28 | Last confirmed 2026-12-10

### L4: Spreading a handler bag after your own props replaces them
- Do: compose event handlers (call both) instead of `onFocus={…} {...peekHandlers(item)}`.
- Why: the TV focus trailers never started because `peekHandlers` came later with its own onFocus/onBlur (review, 2026-11-28).
- Areas: web/src/components | Added 2026-11-28 | Last confirmed 2026-11-28

### L5: A new release artifact needs its upload line too
- Do: when a workflow job produces a new release file, add it to the GitHub Release `files:` list in the same change.
- Why: the phase 6 APK / IPA / IPK jobs were built and checksummed but would never have been attached (review, 2026-11-28).
- Areas: .github/workflows | Added 2026-11-28 | Last confirmed 2026-11-28

### L6: Never use a commit as a temporary save without checking git can commit
- Do: compare against main in a separate worktree (`git worktree add`), not by committing then checking out older files.
- Why: the WIP commit failed (no git user set on this PC) and the follow-up checkout/reset wiped the edits and moved the branch back (2026-12-05).
- Areas: git | Added 2026-12-05 | Last confirmed 2026-12-09

### L7: A GPU filter test that exits 0 hasn't proved the picture is right
- Do: for overlay / tone-mapping changes, grab a frame and check pixels against the CPU filter's result.
- Why: two overlay checks "passed" with an invisible subtitle because the test image itself was wrong (2026-12-05).
- Areas: server/src/services/hwaccel.ts, hwdetect.ts | Added 2026-12-05 | Last confirmed 2026-12-05

### L8: Review a long build's recipe before starting the build
- Do: run the fresh review on a build change (ffmpeg fork, release workflow) before kicking off a multi-hour build.
- Why: the no-fdk ffmpeg builds were started first; the review then asked for a version mark and one more fdk path, so the run was cancelled and restarted (2026-12-05).
- Areas: scripts/ffmpeg.json, Bucifer6/jellyfin-ffmpeg | Added 2026-12-05 | Last confirmed 2026-12-05

### L9: Dry-run a release job's checks on real files before the run that depends on them
- Do: run the check / publish steps locally on files with the real names (or keep the publish job re-runnable on stored builds).
- Why: the fdk check matched its own unpack folder ("…nofdk1…") after 2.5 h of builds; the retry then hit GitHub's rule that the Actions token can't tag a commit with different workflow files, so the release was published by hand (2026-12-05).
- Areas: Bucifer6/jellyfin-ffmpeg, .github/workflows | Added 2026-12-05 | Last confirmed 2026-12-05
### L10: Python edit scripts written through a bash heredoc still mangle backslashes
- Do: write escaped strings (Windows paths, regexes) with the Edit tool, or the edit script with the Write tool (L2).
- Why: a UNC path in a heredoc'd Python script lost half its backslashes on the way into the test, so the test failed (2026-12-06).
- Areas: tooling | Added 2026-12-06 | Last confirmed 2026-12-10
### L11: A path check that passes on Linux CI can still refuse real files on Windows
- Do: compare Windows paths case-insensitively, and run any path-confinement change on Windows against real folders (ids with mixed case).
- Why: `confinedPath` compared `realpath` with `===`; on Windows it returned `…\JQ\…` for a stored `…\jQ\…`, so 1,173 artworks answered 404 for three days (0.9.21 → 1.0.11, found 2026-12-09).
- Areas: server/src/util/servablePaths.ts, services/images.ts | Added 2026-12-09 | Last confirmed 2026-12-09
### L12: A new metadata source needs a way to reach titles that were already fetched
- Do: when adding a provider (or a new kind of data from one), check which existing titles it must reach and make a retry or backfill cover them.
- Why: Deezer artist photos (0.9.18) never reached ~14,000 artists fetched before it, because providers run once per title and the missing-metadata retry covered only movies and shows (found 2026-12-09). A retry also has to skip the HTTP cache, or it re-reads the same cached "nothing found".
- Areas: server/src/services/metadata | Added 2026-12-09 | Last confirmed 2026-12-09

### L13: Check a parse change against the user's real names, and what an id derived from it keys
- Do: run name-parsing changes on a sample of real folder and file names, and when a key feeds a stable id, carry the old item's user data over on change (both directions).
- Why: stripExt on folder names turned "Vol. 2 (2017)" into "Vol" with no year, so 33 movies ignored their own poster and NFO (found 2026-12-09); fixing it moves their key and id.
- Areas: server/src/services/parser.ts, scanner.ts | Added 2026-12-09 | Last confirmed 2026-12-09

### L14: Dead-code tools are wrong both ways; check each name with grep
- Do: before removing an export a tool calls unused, grep `server/test` (and the rest of the repo) for the name; then grep every export for names no other file mentions, which the tool may have missed.
- Why: knip called `resetBandwidthUsage` and `DEFAULT_STREAMING` unused, but tests load them with `await import()`. It also missed 16 unused exports (14 in auth.ts), apparently because routes use `import * as auth`. The review caught those (2026-12-10).
- Areas: server/src, server/test | Added 2026-12-10 | Last confirmed 2026-12-10

### L15: Time a query rewrite with common and rare search terms
- Do: benchmark a new query plan on the perf seed with a word that matches little and one that matches a lot (`%a%`).
- Why: matching programme titles on the title index first was 4× faster for "shadow" and 160× slower for "a" (2026-12-10).
- Areas: server/src/services (SQL) | Added 2026-12-10 | Last confirmed 2026-12-10

### L16: Edit translations in shared/src/locales, then run sync-types
- Do: change `shared/src/locales/*.ts` only and run `npm run -s sync-types`; never `web/src/i18n/locales` (or server / mobile copies).
- Why: a QA fix went into the web copy first; the next sync would have thrown it away (2026-12-10). Same rule as CODEMAP's shared-copy note.
- Areas: shared/src/locales, web/src/i18n | Added 2026-12-10 | Last confirmed 2026-12-10

### L17: A UI test must look at the address the app really uses
- Do: read the route table (`/play/:id`, `/api/v1`) before writing a browser check, and print what it saw next to PASS/FAIL.
- Why: the QA check script tested `/watch/` and `/api`, so it reported a player "closed" that was still open (2026-12-10).
- Areas: QA scripts, web routes | Added 2026-12-10 | Last confirmed 2026-12-10

### L18: Hand testers one bug class to look for: state set after an await that a server event can beat
- Do: when a request starts work the server reports by event, set the local state before the request and let a finished event win.
- Why: three screens had it (Tasks "Running…" forever, library Scan "Starting… 0%", history import "Reading…"); the QA testers found them only by clicking fast tasks (2026-12-10). CODEMAP "Shared things" has the rule.
- Areas: web/src/admin, web/src/pages | Added 2026-12-10 | Last confirmed 2026-12-10

### L19: Write the commit message file, check it, then commit (never in the same parallel batch)
- Do: write the message to a fresh file name (or read the old one first), and run `git commit` only after the write succeeded.
- Why: the Write was refused (old file not read) while the parallel `git commit -F` used the previous commit's message; caught before pushing and amended (2026-12-10).
- Areas: git | Added 2026-12-10 | Last confirmed 2026-12-10

### L20: A listener that stops a key takes over everything else that key did
- Do: before adding `stopPropagation` (or a capture-phase listener) for a key, grep every handler of that key, TV mode (`tv/spatial.ts`, `isTvMode`) included, and keep what they did (here: focus back to the button).
- Why: the Popover's Escape fix hid the TV remote's Back from the player: focus fell to the page and the next Back left the player. Found by the fresh review, confirmed in a browser with `?tv=1` (2026-12-10).
- Areas: web, player, tv | Added 2026-12-10 | Last confirmed 2026-12-10

### L21: A new check on uploads or saved settings must pass real files and old saved values
- Do: try a new content check with real exports (Illustrator, Inkscape…), and make a settings check apply only to values that are new or changed.
- Why: the SVG check refused Illustrator logos, and one old webhook blocked saving every settings tab (fresh review, 2026-12-10).
- Areas: server, settings, uploads | Added 2026-12-10 | Last confirmed 2026-12-10

### L22: Build an owner's choice from the option text they picked, not from a summary of it
- Do: before building an owner decision, re-read the exact option (label and description) and check each clause is in the spec and has a test.
- Why: "DVR users; kids by rating" was built as "DVR users only"; kids never have DVR permission, so kids lost recordings the option kept for them. Caught while writing the spec, before review (2026-12-11).
- Areas: specs, owner decisions | Added 2026-12-11 | Last confirmed 2026-12-11 (WebSocket timing, checked against the exact options)

### L23: To act as a client, sign in the way that client signs in
- Do: when replaying an app's requests, get its token from the app's own sign-in (platform, device id), not a token made for another device.
- Why: the server takes the platform from the signed-in device, not from headers; a web token made the iPhone fix look like it did nothing (2026-12-11).
- Areas: tests, reproductions, auth | Added 2026-12-11 | Last confirmed 2026-12-11

### L24: Time a query on a big library before trusting it; check the plan of any join with json_each
- Do: run new SQL on a large seed (`mix-scale.test.ts` has 50,000 tracks) and read `EXPLAIN QUERY PLAN`; join JSON id lists with CROSS JOIN. For a query that runs many times (paging, per row), read the plan on a fresh database without ANALYZE statistics too, stop a bad index choice with `+column` and keep a plan test.
- Why: Your DJ's New music scanned 1,500 ids for each of 30,000 tracks: 3–5 s per top-up, the whole server frozen (owner's log, 2026-12-11). The feature map's paged build picked `items_type_rating` on a fresh database and sorted every track for each page: 11 s instead of 1.5 s for 60,000 tracks (2026-12-13).
- Areas: server, SQL, dj | Added 2026-12-11 | Last confirmed 2026-12-13 | Enforced by `sql-json-joins.test.ts`, the plan test in `feature-map.test.ts`

### L25: Read the native side of a media call before relying on its defaults
- Do: for timing-critical player calls (seek, rate, play), read the library's iOS/Android code for what an omitted argument means.
- Why: expo-audio's `seekTo(s)` lets iOS land anywhere near `s`, so iPhone mixes could start off the beat (code reading after the owner's report, 2026-12-11).
- Areas: apps/mobile, audio | Added 2026-12-11 | Last confirmed 2026-12-11 | Enforced by `crossfade.test.mjs` (every music seek goes through `seekExact`; was `automix.test.mjs`)

### L26: A new way to record a play must do everything a session's start and stop do
- Do: before adding a play path without a session, list every `bus.on('playback.start' | 'playback.stop')` listener and decide for each.
- Why: phone file plays first only wrote history, so Last.fm / ListenBrainz and Your DJ credit would have missed most phone listens (fresh review, 2026-12-11).
- Areas: server playback, scrobble, dj, apps/mobile music | Added 2026-12-11 | Last confirmed 2026-12-11 | Enforced by `file-plays.test.ts`

### L27: A test of something random checks more than one sample, or fixes the randomness
- Do: when output has a random part (radio tie-breaks, sampled scoring), measure how often one sample misses (run it a few hundred times) and assert on several samples or a seeded random.
- Why: radio-seed's "reaches the seed album" failed on main after the 1.0.24 merge with unchanged code; one radio misses about 1 time in 130 (2026-12-11).
- Areas: server tests, dj | Added 2026-12-11 | Last confirmed 2026-12-11

### L28: Decide what an answer means from the state when the request was sent
- Do: when an async answer changes shared state (signs out, clears, overwrites), capture what it depends on (token, id, generation) before sending and check it is still current when the answer lands.
- Why: a 401 for a request sent before a profile switch signed the new session out; the LG TV app "keeps logging me out" (2026-12-11).
- Areas: web api client, apps/mobile api | Added 2026-12-11 | Last confirmed 2026-12-11 | Enforced by `web/test/unauthorized.test.ts`

### L29: Measure a live player's margin from a cold start, not just whether it plays
- Do: for live playback changes, log buffered-ahead each second from a cold channel start and through a forced hiccup (`kill -STOP` the encoder 2–3 s).
- Why: live TV "plays, loads, plays" on the owner's TV; a warm channel (12 s in hand) looked fine, a cold one had 1.5–5 s and stalled on every late segment (2026-12-11).
- Areas: livetv, web player | Added 2026-12-11 | Last confirmed 2026-12-11

### L30: Show the input reaches the code before trusting "nothing happened"
- Do: when a check passes because something did not happen (a key ignored, no warning logged), first show the same input does something where it should.
- Why: a browser check "Play during a hold changes nothing" passed with keys the TV handler ignores (untrusted `dispatchEvent`); Pause showed it, and the check was redone with real key events (2026-12-11). A test of event-loop gaps passed with the background build's yield removed: the await resumed straight after the single 1.6 s slice, before the timer could record it. Let one more timer tick run before reading the gap, and prove the check fails without the yield (2026-12-13).
- Areas: web player, tv, tests, music/featureMap.ts | Added 2026-12-11 | Last confirmed 2026-12-13 | Enforced by `feature-map.test.ts` (background build gap)

### L31: Remove only what was positively seen to be gone
- Do: before deleting rows because files weren't found, require that every folder they live under answered during the walk and still lists something; anything that failed, timed out, was filtered out or is an empty mount point keeps its rows. Only ENOENT means deleted.
- Why: a network share that answered the start-of-scan check late was walked as empty, and its films and everyone's watch history were deleted (audit of 1.0.24, 2026-12-12).
- Areas: scanner, watcher, any cleanup task | Added 2026-12-12 | Last confirmed 2026-12-12 | Enforced by `scan-offline-roots.test.ts`, `scan-stalls.test.ts`

### L32: Mark work done only after it succeeded
- Do: store "handled" state (poll signatures, a disk's done mark, a task's success) after the work it stands for reports success, not when it is started; a fire-and-forget call can't confirm anything.
- Why: polling saved a folder's new signature before its scan ran, so a share that dropped mid-scan lost the new files until a manual scan; scheduled scans and piggyback runs recorded success with shares offline (audit of 1.0.24, 2026-12-12). A MusicBrainz / TheAudioDB 429/503 marked artists as fetched and counted a failed artwork try, pushing their next try from 6 h to 2 days (owner's log, 2026-12-13).
- Areas: watcher, tasks, storage, metadata | Added 2026-12-12 | Last confirmed 2026-12-13 | Enforced by `detect-confirm.test.ts`, `scan-results.test.ts`, `music-art-retry.test.ts`

### L33: Live HLS playlists follow RFC 8216 to the letter for Apple players
- Do: for live playlist changes, check the served playlist over a cold start and a reconnect: EXT-X-TARGETDURATION never changes, the window keeps at least 3 target durations, MEDIA-SEQUENCE and DISCONTINUITY-SEQUENCE only move on. Test with real ffmpeg, not a hand-written playlist.
- Why: a 1-s segment ramp changed the target duration from 1 to 4 and AVPlayer froze about 8 s into every cold tune; hls.js and browsers didn't mind (audit of 1.0.24, 2026-12-12).
- Areas: transcoder live mode, livetv | Added 2026-12-12 | Last confirmed 2026-12-12 | Enforced by `live-hls-playlist.test.ts`, `live-hls-ffmpeg.test.ts`

### L34: Check at which stage ffmpeg died before treating it as a hardware failure
- Do: before a GPU fallback (or any retry that changes the encoder), check whether ffmpeg failed to open or read its input (`transcoder.ts inputFailure`: "Error opening input: …", a protocol/demuxer network error with no decoder, filter, encoder or GPU line). A source that refused or dropped is not fixed by another encoder.
- Why: an HDHomeRun with every tuner in use answered 503; ffmpeg exited non-zero and the job walked QSV → CPU decoding → software, asking the tuner again at each step and ending up as a CPU encode (owner's log, 2026-12-13).
- Areas: server/src/services/transcoder.ts, livetv | Added 2026-12-13 | Last confirmed 2026-12-13 | Enforced by `live-input-failure.test.ts`

### L35: Buttons on a surface that stays dark use fixed colours, checked in a light theme
- Do: on player overlays, cards over video and other surfaces that are dark whatever the theme, use `Button variant="overlay"` and `on={DARK_BACKDROP}` for muted text; check the contrast with a light theme before calling it done.
- Why: the player's error overlay used the theme-following `secondary` button; in Vibe Rose Light its "Close" was near-black on black (1.13:1), and the owner's phone showed no way out (2026-12-13).
- Areas: apps/mobile player, components | Added 2026-12-13 | Last confirmed 2026-12-13 | Enforced by `button-colors.test.mjs`, `player-exits.test.mjs`

### L36: Every state of a full-screen modal keeps a way out
- Do: in an iOS `fullScreenModal` screen, give loading, error and crash states a visible Close that calls `leave()` (back, else Home), and make Android Back leave from an error before any other handler.
- Why: iOS full-screen modals can't be swiped away; the player's error hid the top bar, and a route crash showed only Try again (which crashes again) and Restart (2026-12-13).
- Areas: apps/mobile routes, player | Added 2026-12-13 | Last confirmed 2026-12-13 | Enforced by `player-exits.test.mjs`, `leave.test.mjs`

### L37: Device limits describe the decoder, never the screen
- Do: `maxWidth` / `maxHeight` in a device profile come from what the device decodes (MediaCapabilities, MediaCodecList, VideoToolbox, Roku CanDecodeVideo); a screen or viewport size only goes in `maxOutputHeight`.
- Why: the web took maxWidth from `window.screen`, so 1080p MKVs were transcoded instead of remuxed on TV browsers (1280×720 CSS viewport), small laptops and iPhone Safari ("resolution exceeds 1280", owner's log, 2026-12-13).
- Areas: web player, apps, roku, playback | Added 2026-12-13 | Last confirmed 2026-12-13 | Enforced by `web/test/deviceProfile.test.ts`, `qa-playback.test.ts`

### L38: A capability probe that can hang needs a time limit per question, and no answer is not a no
- Do: wrap each platform capability call (MediaCapabilities, native module queries) in a time limit generous enough for a slow device (seconds: only a hung one should reach it), decide per question what an unanswered one means (unconfirmed / unknown / the cheaper answer stands), and when an answer comes in late, ask again once instead of keeping the fallback for the page; don't let one late check drop the others' answers.
- Why: `decodingInfo` had no limit and the profile waited for both video and audio checks, so a TV whose media pipeline was slow or hung sent the screen-sized base profile on every play (no 2160p, no HDR → server transcodes); a 1-s limit then turned a TV that answered in 1.2 s into "no HDR10, 1080p" for the page (review, 2026-12-13).
- Areas: web/src/player/capabilities.ts, audioCaps.ts, deviceProfile.ts | Added 2026-12-13 | Last confirmed 2026-12-13 | Enforced by `web/test/deviceProfile.test.ts`, `web/test/audioCaps.test.ts`

### L39: Filter in SQL before a LIMIT, but only when the subset is small
- Do: when rows from a `LIMIT`ed query are narrowed afterwards (to a set, a family, rules) and the subset can be a small share of the table, put the narrowing in the SQL. Keep the after-the-fact filter for big subsets: matching an id list costs each query about 2 µs per id.
- Why: Your DJ in a small set (about 1 % of the library) filtered a 400-row random pool from the whole library to the set, so nothing was left and every kind ran at every relax level: 1.3–2.7 s per top-up with the server blocked, against 0.2 s or less with the set in SQL. Applying it to every set made big-set sessions about twice as slow (2026-12-13).
- Areas: dj/session.ts, any builder with a fallback ladder | Added 2026-12-13 | Last confirmed 2026-12-13 | Enforced by `mix-scale.test.ts` "small set"

### L40: Never rebuild a whole-library cache inside a request
- Do: rebuild a whole-library structure (the music feature map) in the background, in slices that yield (`setImmediate` about every 25 ms), while the previous one serves; a change to one album or artist reloads just its tracks, and only when a field the cache reads changed. Never serve an empty cache while it builds, nor one missing what a request was just pointed at.
- Why: any album or artist refresh, artwork retry or movie-library enrich made the whole map stale, and the next Your DJ or radio request rebuilt it: 1.5–4.6 s with the server blocked (the owner's 6 s "server blocked" on POST /dj/session). The first background version then served an empty map after a first scan, and radio from a just-scanned album failed until the build ended (review, 2026-12-13).
- Areas: music/featureMap.ts, metadata, items | Added 2026-12-13 | Last confirmed 2026-12-13 | Enforced by `feature-map.test.ts`, `feature-map-hooks.test.ts`, `feature-map-background-adds.test.ts`

### L41: A 429/503 is about the service, not the title
- Do: hold the whole service, longer each time it goes on; follow Retry-After (seconds or HTTP date); don't send what would wait too long, counting the limit per call, not per try; let strikes decay as the service answers again; never count the refusal against the title (not fetched, not a failed try); log the hold once. Run user-started jobs in `inBackground`: a job started from a route inherits the request's limit.
- Why: three quick retries per artist, then straight on to the next one, kept the server over MusicBrainz's 1 request/s ("all requests declined until the rate drops") and wrote one WARN per artist (owner's log, 2026-12-13); a playlist import started from a route lost songs to the 10 s request limit during a hold (review, 2026-12-13).
- Areas: server/src/services/metadata, music/recognise, acoustid, playlistImport | Added 2026-12-13 | Last confirmed 2026-12-13 | Enforced by `provider-rate-limit.test.ts`, `music-art-retry.test.ts`, `recognise-music.test.ts`, `playlist-import-job.test.ts`

### L42: Colour log lines by their level tag, not by words
- Do: read the `[LEVEL]` tag that `util/log.ts` writes; never match "error" / "warn" anywhere in the line.
- Why: INFO lines such as "Recognise music … 364 error(s)" and "Error opening input" were shown red in both admin log viewers, so the owner read them as failures (2026-12-13).
- Areas: web/src/admin/Activity.tsx, apps/mobile/app/admin/activity.tsx | Added 2026-12-13 | Last confirmed 2026-12-13 | Enforced by `web/test/logLevel.test.ts`, `apps/mobile/tests/log-level.test.mjs`

### L43: Judge a volume-only transition in seconds and beats, not by its effect's name
- Do: when a player can only change volume (phones, Fire TV), check a transition by how long both songs are audible and how fast the old one leaves (seconds, beats), for each style; a test that only checks the shapes are distinct and equal power can't hear it.
- Why: the phone played the server's 16-32 bar plans as 30 s equal-power crossings with 10-19 s handovers, so swap, slow fade, blend and every style sounded like one smooth crossfade although the plans differed (owner, 2026-12-13).
- Areas: apps/mobile/src/player/automix.ts, state/music.tsx, state/dj.tsx, server dj/mix.ts | Added 2026-12-13 | Last confirmed 2026-12-13 | Enforced by `apps/mobile/tests/automix-phone.test.mjs` (removed 2026-12-18 with the phone app's Automix; the lesson stands for any player that can only change volume)

### L44: For stalls, find out where the viewer was before suspecting the encoder
- Do: ask (or check) whether the player was on the LAN or mobile data, and whether sound stopped too, before testing ffmpeg, GPUs or tuners; check what bitrate the stream was sent at for that viewer.
- Why: a 40 s live TV freeze on an iPhone (logged as "stalled 5 times, 3.2 s") had a clean real-time QSV encode and a free tuner; the phone was on mobile data and every viewer got a fixed 8 Mbps (2026-12-13). `devices.remote_addr` / `app_version` are from sign-in and misled the first look.
- Areas: livetv, playback | Added 2026-12-13 | Last confirmed 2026-12-13 | Enforced by `server/test/livetv-remote-quality.test.ts`

### L45: A browser test that fails once and then passes has found something
- Do: repeat it with the page slowed down (`Emulation.setCPUThrottlingRate` 6-8) and log keys and focus until the failure shows, before calling it flaky. For TV code, press the next key straight away, as people do.
- Why: the TV dropdown test failed once and passed the next three runs; slowed down, a third of the runs sent the second key to the page behind the dialog, on any dialog, because it was still fully transparent (2026-12-22).
- Areas: web, tv, tests | Added 2026-12-22 | Last confirmed 2026-12-22 | Enforced by `scripts/e2e-smoke.cjs` (tvDropdown)

### L46: Two files must not differ only by upper and lower case
- Do: give a component and its helper different names (`SelectList.tsx` + `dropdowns.ts`), extensions aside.
- Why: `selectList.ts` next to `SelectList.tsx` built on Linux and broke the build on macOS (Windows treats them alike too), where `./tv/SelectList` found the helper (2026-12-22).
- Areas: all code | Added 2026-12-22 | Last confirmed 2026-12-22 | Enforced by CI's macOS build

### L47: The sender of a large upload may never hear that it was refused
- Do: in a test of a refused upload, count the tries that arrive at the server, not the answers that the sender gets; and never let the sender's next step depend on hearing the refusal.
- Why: a server that refuses an upload before it has read all of it ends the connection, and the answer can be lost with that: with 3 MB between two programs on Linux in 31 of 40 tries. On Windows a test waited for that answer in vain (2026-12-29).
- Areas: server/src/routes/workers.ts, server/src/worker/relay.ts, tests of uploads | Added 2026-12-29 | Last confirmed 2026-12-29 | Enforced by `server/test/worker-tickets.test.ts`

### L48: A test's folder can still be in use at its end, and a clean-up that throws keeps the later ones from running
- Do: take a test's folder away with `removeAll` (`server/test/film-fake.ts`: all of it is tried again, for 10 s at most) and wait for it, not with `fs.rmSync`, nor with `maxRetries`; and give an interval of a test helper `unref()`, so that the file ends also when the clean-up that stops it is never reached. A folder has one clean-up, which first ends everything that was started in it, also what a program that is ended hard leaves at work.
- Why: `fs.rmSync` takes `maxRetries`, but doesn't use it for an empty folder in use: that is EBUSY at once. `fs.promises.rm` tries again at each level, 20 times 20 times: almost 8 minutes for something that stays in use. On Windows a converter that was just ending still worked in one; node:test then left out the other clean-ups of that test, an interval went on, and the checks stood still until their limit of 30 minutes (2026-12-29). The same again on 2026-12-30: three programs, one after the other in one folder, each with a clean-up that removed it. The first one's tried that while the third still had its database open.
- Areas: server/test | Added 2026-12-30 | Last confirmed 2026-12-30 | Enforced by `server/test/worker-reconnect.test.ts`

### L49: What takes much memory must not run on whichever thread of the pool is free
- Do: give work that takes megabytes for a moment (`crypto.scrypt`, a large `zlib` buffer) one thread of its own or a few, and measure the program's memory after 64 of them. In a test start the program with `UV_THREADPOOL_SIZE=64`: a loader uses the pool before `threadpool.ts` can ask for more, and with 4 threads nothing is seen.
- Why: on Linux the C library keeps for each thread what it had once, so 16 MB for a password became 1 GB with the server's 64 threads (2026-12-30). The first test of the mending passed with the old code, for that reason.
- Areas: server/src/util/scryptThreads.ts, server/src/threadpool.ts | Added 2026-12-30 | Last confirmed 2026-12-30 | Enforced by `server/test/scrypt-threads.test.ts`

### L50: Never check on Windows from git's bash who may open what
- Do: run such a check in PowerShell, or as the account it is about (a task, as `Invoke-As` in `scripts/worker-setup-test.ps1`), and always with one try that must fail and one that must work. A test that starts a program where it may write nothing takes the privileges away first (`asNobody` in `server/test/worker-app.ts`).
- Why: git's bash switches on an administrator's privileges to back up and to restore (`whoami /priv`: disabled in PowerShell, enabled in bash), and everything started from it has them too, on GitHub's machine a whole step with `shell: bash`. Node opens files in a way for which they count, so it made a file in a folder where nobody may, and from PowerShell it was refused. SQLite doesn't, so a program that had just written into its folder couldn't open its database there (2026-12-30).
- Areas: scripts and tests of rights on Windows, server/src/worker | Added 2026-12-30 | Last confirmed 2026-12-30 | Enforced by `server/test/packaged-worker.test.ts`

### L51: Which FFmpeg makes a script's films is a part of its result
- Do: compare two runs of a script that makes its own films only when the same FFmpeg made them (`--ffmpeg`), and say which one it was. When a run differs, make its film with both before looking for a change in the code.
- Why: the earlier runs of `scripts/sharing-evening.mjs` on record were made with the converter that Vibe ships. With Ubuntu's 6.1 the same command makes films whose file ends 5 ms past a whole number of parts, and no picture begins in those 5 ms, so the last part of the list is one that can't be made. The server says so (416), the web app ends the film there, and the script's own player called it an error. It looked like a fault that had come with a later change (2026-12-31).
- Areas: scripts, scripts/lib/films.mjs, scripts/lib/player.mjs | Added 2026-12-31 | Last confirmed 2026-12-31 | Enforced for the end of a film by `server/test/script-player.test.ts`

## Retired
