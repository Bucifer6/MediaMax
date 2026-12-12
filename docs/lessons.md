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
- Do: run new SQL on a large seed (`mix-scale.test.ts` has 50,000 tracks) and read `EXPLAIN QUERY PLAN`; join JSON id lists with CROSS JOIN.
- Why: Your DJ's New music scanned 1,500 ids for each of 30,000 tracks: 3–5 s per top-up, the whole server frozen (owner's log, 2026-12-11).
- Areas: server, SQL, dj | Added 2026-12-11 | Last confirmed 2026-12-11 | Enforced by `sql-json-joins.test.ts`

### L25: Read the native side of a media call before relying on its defaults
- Do: for timing-critical player calls (seek, rate, play), read the library's iOS/Android code for what an omitted argument means.
- Why: expo-audio's `seekTo(s)` lets iOS land anywhere near `s`, so iPhone mixes could start off the beat (code reading after the owner's report, 2026-12-11).
- Areas: apps/mobile, audio | Added 2026-12-11 | Last confirmed 2026-12-11 | Enforced by `automix.test.mjs` (mix seeks)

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
- Why: a browser check "Play during a hold changes nothing" passed with keys the TV handler ignores (untrusted `dispatchEvent`); Pause showed it, and the check was redone with real key events (2026-12-11).
- Areas: web player, tv, tests | Added 2026-12-11 | Last confirmed 2026-12-11

### L31: Remove only what was positively seen to be gone
- Do: before deleting rows because files weren't found, require that every folder they live under answered during the walk and still lists something; anything that failed, timed out, was filtered out or is an empty mount point keeps its rows. Only ENOENT means deleted.
- Why: a network share that answered the start-of-scan check late was walked as empty, and its films and everyone's watch history were deleted (audit of 1.0.24, 2026-12-12).
- Areas: scanner, watcher, any cleanup task | Added 2026-12-12 | Last confirmed 2026-12-12 | Enforced by `scan-offline-roots.test.ts`, `scan-stalls.test.ts`

### L32: Mark work done only after it succeeded
- Do: store "handled" state (poll signatures, a disk's done mark, a task's success) after the work it stands for reports success, not when it is started; a fire-and-forget call can't confirm anything.
- Why: polling saved a folder's new signature before its scan ran, so a share that dropped mid-scan lost the new files until a manual scan; scheduled scans and piggyback runs recorded success with shares offline (audit of 1.0.24, 2026-12-12).
- Areas: watcher, tasks, storage | Added 2026-12-12 | Last confirmed 2026-12-12 | Enforced by `detect-confirm.test.ts`, `scan-results.test.ts`

### L33: Live HLS playlists follow RFC 8216 to the letter for Apple players
- Do: for live playlist changes, check the served playlist over a cold start and a reconnect: EXT-X-TARGETDURATION never changes, the window keeps at least 3 target durations, MEDIA-SEQUENCE and DISCONTINUITY-SEQUENCE only move on. Test with real ffmpeg, not a hand-written playlist.
- Why: a 1-s segment ramp changed the target duration from 1 to 4 and AVPlayer froze about 8 s into every cold tune; hls.js and browsers didn't mind (audit of 1.0.24, 2026-12-12).
- Areas: transcoder live mode, livetv | Added 2026-12-12 | Last confirmed 2026-12-12 | Enforced by `live-hls-playlist.test.ts`, `live-hls-ffmpeg.test.ts`

## Retired
