# Radio Variety Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Radio (phone, TV, web) stays fresh across sessions and stays in one style, and admins can see how much music is analysed.

**Architecture:** All selection changes live in the server's track picker, `buildMix` in `server/src/services/dj/mix.ts`. Picks follow these rules:
- They skip songs the listener played in the last 7 days. The listener's `play_history` is read once per request.
- They sample among the best-fitting candidates instead of taking the single best one.
- Every radio carries an anchor and a starting energy in the resolved request, so top-ups stay close to how the radio began.

Two smaller parts sit beside the picker:
- Analysis coverage goes on the web admin page, and analysis runs after a library scan.
- The web sends up to 2,000 played ids.

**Tech Stack:** TypeScript, Fastify server with SQLite (`server/`), React web (`web/`), shared types and locales (`shared/`), node:test with tsx.

**Spec:** `docs/superpowers/specs/2026-12-18-radio-variety-design.md`

## Global Constraints

- Server-side changes fix phone, TV, web and old app builds at once. The server must keep accepting today's requests unchanged: a 200-id `history`, no `anchorIds`, no new fields.
- New request and response fields are optional. Types live in `shared/src/types.ts` and are copied into the app and web by `node scripts/sync-types.mjs`. Never edit the copies.
- New web admin strings go in **every** file in `shared/src/locales` (`en`, `es`, `fr`, `it`, `ro`), then run `node scripts/sync-types.mjs`.
- Reading play history must be one indexed query per request (`play_history_user` on `(user_id, started_at)`).
- Randomness is injectable, so tests are deterministic.
- No change to Made for You, `/dj/order` (`orderTracks`), transitions, rendering, or how sound and analysis are measured.
- Phone-app changes are not on this branch. They go on `claude/phone-music-player`; see "Phone follow-up" at the end.
- Tests:
  - server: `cd server && npm test`, or a single file with `node --disable-warning=ExperimentalWarning --import tsx --import ./test/setup.ts --test test/<file>.test.ts`
  - web: `cd web && npm test`
  - shared: `npm run build -w shared`
- Commit messages end with:
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
  `Claude-Session: https://claude.ai/code/session_01GYpabQ3ATUBMRWaKzCWWxH`

## Review Focus

1. **A narrow genre radio whose every song was played this week.** It still plays, bringing back the least recently played songs first, and never stops where today's Radio would play. Pinned in Task 1.
2. **The seed song was played yesterday.** A song radio still starts with that song. Pinned in Task 1.
3. **An old client's top-up** (genre radio, `history` only, no `anchorIds` or `energyPct`). It works and stays anchored to the radio's first songs. Pinned in Task 3.
4. **Christmas occasion when every carol was heard this week.** The carols still come first. The occasion is never silently dropped. Pinned in Task 1.
5. **A web DJ session longer than 2,000 tracks.** The top-up is never rejected for an oversized history. Pinned in Task 6.

---

### Task 1: Recent memory

**Files:**
- Create: `server/src/services/dj/heard.ts`
- Modify: `server/src/services/dj/mix.ts` (`buildMix`, `ScoreCtx`, `tasteScore`)
- Test: `server/test/radio-variety.test.ts` (new; build fixtures like `server/test/radio-seed.test.ts`: a library, albums, tracks with genres, `media` rows)

**Interfaces:**
- Produces:
  - `heard.ts`:
    - constants `HEARD_EXCLUDE_DAYS = 7`, `HEARD_LOOKBACK_DAYS = 60`, `HEARD_MAX_PENALTY = 0.25`
    - `recentlyHeard(userId: string, now: number): Map<string, number>`: item id to the last `started_at` in ms, over the last 60 days. One query, `GROUP BY item_id`, with `MAX(started_at)`.
    - `isRecent(lastMs: number | undefined, now: number): boolean`: true when the play is under 7 days old.
    - `heardPenalty(lastMs: number | undefined, now: number): number`. It is 0 when there is no play or the play is 60 days old or more. At 7 days it is `HEARD_MAX_PENALTY`, falling linearly to 0 at 60 days. A recent play (under 7 days) also returns `HEARD_MAX_PENALTY`.
  - `mix.ts`:
    - `export interface MixOptions { random?: () => number; now?: number }`
    - `buildMix(user, request, rules = effectiveRules(user, request), opts: MixOptions = {})`
    - `ScoreCtx.heard?: (id: string) => number`, the penalty, which `tasteScore` subtracts.

**Rules:**
- **Randomness.** `opts.random` (default `Math.random`) replaces every `Math.random` in `buildMix` and is set as `ctx.random`. `opts.now` defaults to `Date.now()`.
- **Each pick in the radio/mix loop:**
  - Let `fresh = left` without recent songs.
  - Narrow `fresh` and `left` with the same ladder.
  - If fresh reaches the same or a closer ladder level, use it.
  - Otherwise use the fresh songs at `left`'s level, topped up with that level's recent songs, least recently played first, until there are `minLevel` (`ladderMin`) songs.
  - Christmas handling (`christmasOnly`, Christmas first) applies before and on top of this. If only recent carols are left, they still come before non-Christmas music.
- **The seed song.** A seed song (`req.seedItemId` of type track) always starts the radio, even if it is recent. A seedless start picks from fresh songs when there are any.

- [ ] **Step 1: Write the failing tests** in `server/test/radio-variety.test.ts`:
  - `'recentlyHeard reads one user's last play per song within 60 days'`. Insert `play_history` rows for two users at 1 d, 30 d and 90 d ago. Expect the map to hold the 1 d and 30 d songs for that user only, each with its latest time.
  - `'heardPenalty: 0.25 under 7 days and at 7 days, about 0.125 at 33.5 days, 0 at 60 days and with no play'`
  - `'a radio leaves out songs played in the last 7 days'`. Use a 40-track Rock library with 10 tracks played 2 days ago. `buildMix(user, { genres: ['Rock'], count: 20 }, undefined, { random: seeded(1) })` contains none of the 10.
  - `'when every song was played this week, the radio still plays, least recently played first'`. Use a 12-track genre, all played 1–6 days ago. `count: 6` returns 6 tracks, and the first is not one of the 3 most recently played.
  - `'a song radio starts with its seed even when it was played yesterday'`
  - `'Christmas songs still come first when all of them were heard this week'`. Use `occasion: 'christmas'` with 15+ carols, all recent, plus other music. The first 5 picks are all carols.
- [ ] **Step 2:** Run `node … --test test/radio-variety.test.ts`. Expected: FAIL, because `heard.ts` does not exist.
- [ ] **Step 3:** Implement `heard.ts` and the `mix.ts` changes above.
- [ ] **Step 4:** Run the new test file, then `cd server && npm test`. Expected: PASS, with existing DJ and radio tests unchanged.
- [ ] **Step 5: Commit** `"Radio: keep songs heard in the last 7 days out of Radio"`.

### Task 2: Variety

**Files:**
- Create: `server/src/services/dj/sample.ts`
- Modify: `server/src/services/dj/mix.ts` (`pickSimilar`)
- Test: `server/test/radio-variety.test.ts`

**Interfaces:**
- Consumes: `MixOptions.random` (Task 1).
- Produces:
  - `sample.ts`:
    - `sampleTop<T>(scored: { x: T; s: number }[], k: number, temperature: number, random: () => number): T | null`. It keeps the `k` highest `s` and draws one with weight `exp((s - best) / temperature)`. An empty list gives null.
    - Constants: `RADIO_TOP_K = 12`, `RADIO_TEMPERATURE = 0.05`, `MIX_TOP_K_SAMPLE = 6`, `MIX_TEMPERATURE = 0.03`.
  - `pickSimilar`:
    - **Radio mode:** scores as today, minus the ±0.04 tie-break, then picks with `sampleTop(…, RADIO_TOP_K, RADIO_TEMPERATURE, random)`.
    - **Mix mode:** picks among the clean finalists with `sampleTop(…, MIX_TOP_K_SAMPLE, MIX_TEMPERATURE, random)`.
    - The artist block, ladder and tempo pool are unchanged.

- [ ] **Step 1: Write the failing tests:**
  - `'sampleTop returns the best when random is 0'`
  - `'sampleTop never returns anything outside the top k'`: 1,000 draws with a seeded PRNG.
  - `'sampleTop favours higher scores'`: the top item is drawn more often than the 5th.
  - `'sampleTop of an empty list is null'`
  - `'the same song radio twice gives different songs in the same style'`. Use two `buildMix` runs from one seed with `seeded(1)` and `seeded(2)`, `count: 25`, on a library with 3 genres of 40 tracks each. At least 8 of the 25 differ, and every pick after the seed has the seed's genre.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement as above.
- [ ] **Step 4:** Run the file, then `cd server && npm test`. Expected: PASS. If an existing test pinned an exact order under `Math.random`, it may need a seeded `random` through `MixOptions`. Weakening its assertion is not acceptable.
- [ ] **Step 5: Commit** `"Radio: pick among the best few songs, not always the single best"`.

### Task 3: A home for every radio

**Files:**
- Modify:
  - `server/src/services/dj/mix.ts` (`resolveAnchor`, `buildMix`)
  - `server/src/routes/dj.ts` (`/dj/mix` validation and resolved request)
  - `shared/src/types.ts` (`DjMixRequest.energyPct`, `DjMix.energyPct`), then `node scripts/sync-types.mjs`
- Test: `server/test/radio-variety.test.ts`

**Interfaces:**
- Produces:
  - `ANCHOR_START = 3` in `mix.ts`.
  - `DjMixRequest.energyPct?: number`. Doc: "The energy percentile (0–1) a radio started at; send back `request.energyPct` on top-ups so a steady radio keeps its level".
  - `DjMix.energyPct?: number`.
  - The `/dj/mix` response's `request` carries `anchorIds` (as today) and `energyPct`.

**Rules:**
- **`resolveAnchor` order:**
  1. `req.anchorIds`
  2. the seed's tracks
  3. `visible(history.slice(0, ANCHOR_START))`, now for genre and occasion radios too
  4. `[]`
- **No anchor resolved and not explore:**
  - Once `out` holds `ANCHOR_START` tracks, `anchorP` becomes the profile of those tracks.
  - The returned `anchorIds` are those ids, or all of `out` if it holds fewer than 3.
  - With an anchor resolved, the returned `anchorIds` are as today.
- **Energy:**
  - A finite `req.energyPct` in [0, 1] replaces the computed `seedPct`.
  - `DjMix.energyPct` is the `seedPct` used, rounded to 3 decimals.
- **Route validation:** `energyPct` must be a number from 0 to 1 when present; otherwise `badRequest('energyPct must be between 0 and 1')`.

- [ ] **Step 1: Write the failing tests:**
  - `'a genre radio anchors on its first 3 songs'`: the response `anchorIds` equals the first 3 track ids.
  - `'a genre radio top-up stays near its start'`. Use a Rock library with two sound clusters, A and B (distinct `track_sound` vectors). Start the radio from cluster A with `{ genres: ['Rock'] }`, then do 4 top-ups of 10, each sending back `request.anchorIds` and `request.energyPct` with the growing history. At least 80% of all picks are in cluster A.
  - `'an old client top-up (history only) anchors on the first songs of the history'`: `{ genres: ['Rock'], history: [a1, a2, a3, …], count: 10 }` returns `anchorIds` `[a1, a2, a3]`.
  - `'a steady radio keeps its starting energy on top-ups'`. Send `energyPct: 0.2` with a history whose last track is the most energetic. The mean energy percentile of the 10 picks is below 0.45.
  - `'energyPct outside 0–1 is rejected'`: route test through `app.inject`, following an existing route test.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement as above, then run `node scripts/sync-types.mjs` and `npm run build -w shared`.
- [ ] **Step 4:** Run the file, then `cd server && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `"Radio: every radio keeps a home and its starting energy"`.

### Task 4: Retire explore mode

**Files:**
- Modify: `server/src/services/dj/mix.ts` (remove the `explore` draw branch in `buildMix`)
- Test: `server/test/radio-variety.test.ts`

**Interfaces:**
- Consumes: Task 3's self-anchor, Task 2's sampling.
- Produces: no explore branch. A seedless `mode: 'mix'` request with `preferFavorites: false`:
  - starts from a random playable song (`opts.random`), ignoring favourites;
  - then follows the normal similarity path, with the self-anchor and sampling.

  The phone platform default in `routes/dj.ts` (`preferFavorites: false` for seedless mobile mixes) stays.

- [ ] **Step 1: Write the failing test** `'an "Anything" mix keeps one style'`. Use 3 genres of 40 tracks. `{ mode: 'mix', preferFavorites: false, count: 20 }` returns `anchorIds` of length 3, and at least 80% of the picks share the start's genre. With another seed for `random`, the start song differs.
- [ ] **Step 2:** Run the test. Expected: FAIL (today's explore draws across genres).
- [ ] **Step 3:** Remove the explore draw branch and its `explore`-only tempo pool. Keep `explore` only to choose the random start.
- [ ] **Step 4:** Run the file, then `cd server && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `"DJ: "Anything" mixes keep a style instead of random draws"`.

### Task 5: Analysis coverage, and analysis after a scan

**Files:**
- Modify:
  - `server/src/services/dj/analysis.ts` (`analysisStatus`)
  - `server/src/services/music/recognise.ts` (`recognitionStatus`)
  - `shared/src/types.ts` (`DjStatus.failed?`; `RecognitionStatus.djAnalysed?`, `djAnalysisTotal?`, `djAnalysisFailed?`)
  - `web/src/admin/MusicIdentification.tsx`
  - `shared/src/locales/{en,es,fr,it,ro}.ts`
  - `server/src/services/tasks.ts` (`scan-libraries` run)
- Create: `server/src/services/dj/afterScan.ts`
- Test:
  - `server/test/dj-coverage.test.ts` (new)
  - extend the web admin test if one covers `MusicIdentification`; otherwise none on the web side

**Interfaces:**
- Produces:
  - `analysisStatus(): { analyzed: number; total: number; failed: number; running: boolean }`.
    - `failed` = tracks whose current-file analysis has an `error`.
    - `analyzed` keeps its current meaning, which counts failed tracks as done. The web DJ page (`web/src/pages/Dj.tsx:380-397`) and installed phone builds (app ≤ 1.0.42 `app/dj.tsx:499`) show a "X of Y analysed" banner while `analyzed < total`. Changing its meaning would leave that banner up for good on any library with an undecodable file.
  - `RecognitionStatus` gains `djAnalysed` (= `analyzed - failed`, the real successes), `djAnalysisTotal` and `djAnalysisFailed`. The admin badge is where failures are counted separately, as the spec asks.
  - Strings:
    - `admin.musicIdentification.recognitionDjAnalysed` (en: `'Analysed for Radio and DJ'`)
    - `admin.musicIdentification.recognitionFailedCount` (en: `'{count} failed'`)
  - `afterScan.ts`: `analyseAfterScan(pending: () => number, run: () => Promise<boolean>): Promise<boolean>`. It calls `run` only when `pending() > 0` and returns whether it did.
  - `analysis.ts`: `newTracksPending(): number`, the count of new or changed tracks (`NEEDS_FULL`).
  - The `scan-libraries` task, after a scan completes (success or partial), calls `void analyseAfterScan(newTracksPending, () => runTask('dj-analysis', filter))` without awaiting it.

- [ ] **Step 1: Write the failing tests** in `server/test/dj-coverage.test.ts`:
  - `'analysisStatus counts failed analyses separately'`: tracks with a good analysis, a failed one (`error` set, `media_mtime` = media `mtime`) and none give `{ analyzed: 2, failed: 1, total: 3 }`. `analyzed` is unchanged for old clients.
  - `'recognitionStatus reports DJ analysis counts'`: same fixture gives `djAnalysed: 1, djAnalysisFailed: 1, djAnalysisTotal: 3`.
  - `'analyseAfterScan runs analysis only when new tracks are waiting'`: use fakes; `pending` 0 → not run; 3 → run once.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement. On `MusicIdentification.tsx`, add a badge next to "Sound measured": `"<recognitionDjAnalysed>: <count of total>"`, reusing `recognitionCountOfTotal`, plus `" · <recognitionFailedCount>"` when failed > 0. Add the two strings to all five locales with real translations, then run `node scripts/sync-types.mjs`.
- [ ] **Step 4:** Run `cd server && npm test`, `cd web && npm test`, and `npm run typecheck` in web if it exists. Expected: PASS.
- [ ] **Step 5: Commit** `"Admin: show DJ analysis coverage; analyse new music after a scan"`.

### Task 6: Web sends up to 2,000 played songs

**Files:**
- Create: `web/src/player/history.ts`
- Modify:
  - `web/src/player/music.tsx` (Radio top-up, ~line 1622: `slice(-200)`)
  - `web/src/player/djEngine.ts` (top-up, ~line 896: uncapped `this.queue.map(...)`)
- Test: `web/test/history.test.ts` (new)

**Interfaces:**
- Produces: `export const MIX_HISTORY_MAX = 2000;` and `export function mixHistory(ids: string[]): string[]`, which returns the last 2,000 ids, in order. Both top-ups use it.

- [ ] **Step 1: Write the failing tests:**
  - `'mixHistory keeps the last 2000 ids in order'`: 2,500 ids give ids 500–2499.
  - `'mixHistory leaves a short list alone'`
- [ ] **Step 2:** Run `cd web && npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement and use `mixHistory` in both places.
- [ ] **Step 4:** Run `cd web && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `"Web: Radio and DJ top-ups send up to 2000 played songs"`.

### Task 7: Docs

**Files:**
- Modify: `CODEMAP.md` (Radio / `buildMix` section: recent memory, sampling, anchors, `energyPct`, explore retired, coverage badge, analysis after scan) and `docs/decisions.md` (if present; one entry, in its format).

- [ ] **Step 1:** Write the docs. Every claim must match the code.
- [ ] **Step 2:** Run `cd server && npm test` and `cd web && npm test`. Expected: PASS.
- [ ] **Step 3: Commit** `"Docs: Radio variety"`.

---

## Phone follow-up (not part of this branch)

These two changes go on `claude/phone-music-player` (Bucifer6/MediaMax#222), because that branch rewrites the phone's player:

1. **History length.** In `apps/mobile/src/player/radioOptions.ts`, set `TOP_UP_HISTORY = 2000` and keep a test for `radioTopUpRequest`'s history length.
2. **Skip reports.** During Radio, when the listener skips a track before 30 s (and not within 3 s of its end), the phone sends `POST /dj/feedback { itemId, kind: 'skip' }`. This matches the web's `noteSkip` (`web/src/player/music.tsx:774-780`, `SKIP_FEEDBACK_MS = 30000`). It adds a `djFeedback` client method and a pure `isEarlySkip(positionMs, durationMs)` helper with tests.

Also send `energyPct` back on top-ups: `radioTopUpRequest` already spreads the resolved request, so it carries the field once Task 3 ships. Add a test for that.
