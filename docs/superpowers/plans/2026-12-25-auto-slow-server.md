# Auto on a server that is a little too slow: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a converter that is a little slower than the film, a film in Auto stops less often, and the next films like it begin at what the server manages.

**Architecture:** `keepUp.ts` (pure) says what a player is told about its converter and what a size that is left teaches. `TranscodeJob` gathers the facts, `RenditionManager` notices that a size is left, and the HLS route sends the word as a header of each part. In the web app `engine.ts` reads it, `AbrController` (pure) decides, and `engine.ts` can change the size without throwing anything away.

**Tech Stack:** TypeScript (NodeNext, strict), Node 22, Fastify 5, node:test, React web player with hls.js 1.7.5.

**Spec:** `docs/superpowers/specs/2026-12-25-auto-slow-server-design.md`

**Commands:** as in `2026-12-22-smoother-conversions.md`.

## Global Constraints

- In Auto the player keeps the say over the size: the server never changes the size of a film in Auto.
- Films from an address, films on workers and films with changed transcoding settings teach nothing about sizes. A slow connection teaches nothing.
- With one film alone that keeps up nothing changes: no `helping`, no `slow`, no lesson, no step.
- Without the header the web app behaves as in 1.0.58.
- Header `X-Kinora-Converter`, words `helping`, `slow`, `free`. Slower than the film: 8 s measured, two slow parts, 0.5 s behind (while building: 0.3 s for the word, 0.5 s for the lesson). The app waits 20 s at most.
- Texts in five languages: edit `shared/src/locales/*.ts` only, then `npm run -s sync-types`.

## Review Focus

- The connection drops while the converter is slow too: a part that is coming in slowly goes the old way, at once (Task 3).
- What was said about the size that was left must not count for the new one (Task 3).
- The part on its way never comes: the next decision doesn't wait for it any more (Task 4).
- A card with a single session, where the size that is left is stopped at once: the lesson is learned all the same (Task 2).
- The original above the converted sizes needs no converter: it stays reachable (Task 3).

---

### Task 1: The words and the lesson (`keepUp.ts`)

**Files:** Modify `shared/src/types.ts`, `server/src/services/keepUp.ts`, `server/src/services/room.ts`. Test `server/test/keep-up.test.ts`.

**Produces:**
- `CONVERTER_HEADER = 'X-Kinora-Converter'`, `type ConverterWord = 'helping' | 'slow' | 'free'` (shared).
- `DelayMeter.slower: boolean`; `KeepUpView` gets `slower: boolean` and `helped: boolean` (the faster setting has come in this film, and 8 s haven't been measured with it).
- `converterWord(v: KeepUpView, mayGrow: boolean): ConverterWord | null`
- `leaving(v: KeepUpView): Step`: `faster-next-film`, `smaller-next-film` or `nothing`; `v.short` means here: little in hand, or nobody knows.
- `fits(size: number, remembered: number | null): boolean`; `littleInHand(ms: number | null): boolean` (room.ts: under `SHORT_MS`, or null).

- [x] Tests: `slower` at 0.9x is true with the second measured part and false with the first; never at 1.05x with parts timed in half seconds, nor with one stall of 5 s in it, nor after a skip until the new run has two parts of its own; false again once the film has caught up.
- [x] Tests: `converterWord` for each row: keeps up → `free` / null by `mayGrow`; slower with a faster setting to come → `helping`; the same in fMP4 with `medium` → `slow`; just helped → `helping`; slower with nothing left → `slow`; remote or read too slowly → null; `slow` wins over `free`.
- [x] Tests: `leaving`: not slower, remote, enough in hand, learned already, two steps down already → nothing; faster setting left → `faster-next-film`; else `smaller-next-film` with `smallerHeight`.
- [x] See them fail, implement, see them pass, commit.

### Task 2: The server tells and learns (`transcoder.ts`, `abr.ts`, `playback.ts` route)

**Files:** Modify `server/src/services/transcoder.ts`, `server/src/services/abr.ts`, `server/src/services/room.ts` (`FilmFor.lowered?: boolean`), `server/src/routes/playback.ts`, `server/src/app.ts`. Test `server/test/keep-up-auto.test.ts` (new), and the route in the same file.

**Consumes:** Task 1.
**Produces:** `TranscodeJob.converterWord(larger: number | null)`, `TranscodeJob.leftForSmaller()`, `RenditionJob.converterWord?`, `RenditionJob.leftForSmaller?`, `RenditionManager.converterWord(id: number): ConverterWord | null`.

- [x] Tests, with `createRenditionManager` on stand-in converters: a player that leaves 1080p for 720p at 0.9x after 8 s, with nothing faster left: `{ faster: false, height: 720 }` is known and the next film begins at 720p; with a faster setting left: `{ faster: true, height: null }`.
- [x] Tests that teach nothing: at 1.05x; with one part measured; 12 s in hand; from an address; on a worker; settings changed since; a slow disk; going up; `no-keep-up`.
- [x] Test: with one encoder at a time (the size that is left is stopped at once) the lesson is learned all the same.
- [x] Test: 300 s at 3x in the smaller size: the next films may be larger again, and the word there changes from null to `free`.
- [x] Test: through the route each part carries the word; a film in one quality, an init segment and a playlist don't.
- [x] Test: the word around the step to the faster setting is `helping` from before it until 8 s are measured after it.
- [x] `leftForSmaller()` is called in `RenditionManager.ensure` before a job is stopped for the budget. The disk is asked with a test of its own that the job's end doesn't stop.
- [x] Whole server suite, commit.

### Task 3: The app decides (`abr.ts`)

**Files:** Modify `web/src/player/abr.ts`. Test `web/test/abr.test.ts`.

**Produces:** `AbrInput.converter?: ConverterWord | null`, `AbrLevel.converted?: boolean` (set by `renditionLevels` for variants), `AbrDecision.reason` also `'converter'`, `converterNews(said: { level: number; word: ConverterWord | null } | null, level: StreamLevel | undefined, inflight: { bytes: number; ms: number } | null): ConverterWord | null`.

- [x] Tests: `helping` with an almost empty buffer: no step for 20 s, then as before; the 20 s begin again only after 8 s in hand; help that is over (`null` after `helping`) still counts for that time; `slow` after it goes down.
- [x] Tests: `slow`: one size down after 2 s, reason `converter`, not `immediate`; then no way up without `free`, whatever the bandwidth; with `free` up as ever; the original above is reached without the word.
- [x] Tests: without a word all decisions are as before (the existing tests); an estimate that is too low goes as before, whatever the word.
- [x] Tests: `converterNews`: null for another size, for a part that has been coming in for more than a second, and for the original.
- [x] See them fail, implement, see them pass, commit.

### Task 4: The app acts (`engine.ts`, `useAdaptive.ts`, texts)

**Files:** Modify `web/src/player/engine.ts`, `web/src/player/useAdaptive.ts`, `shared/src/locales/*.ts` (`web.useAdaptive.loweredQualityServer`). Test `web/test/engine-hls.test.ts`.

**Consumes:** Task 3. **Produces:** `AttachOptions.onFragment(bytes, ms, news: { level: number; word: ConverterWord | null })`, `Attached.setLevel(level, how?: 'now' | 'gently')`.

- [x] Tests: `gently` sets `loadLevel` once the part on its way is buffered (while building: once it is parsed, since hls.js asks for the next one before it tells that a part is buffered), at once when there is none; a second `gently` while the first still waits goes at once with `currentLevel`; another `setLevel` takes its place; unknown words and a missing header are null.
- [x] See them fail, implement, see them pass; `npm run build -w web && npm test -w web`; commit.

### Task 5: Measure, and write it down

**Files:** Modify `scripts/conversion-rig.mjs` (its player in Auto follows the app), `docs/PERFORMANCE.md`, `docs/PLAYBACK.md`, `docs/decisions.md`, `docs/backlog.md`, `CODEMAP.md` where it lists these files, `server/help/troubleshooting/buffering.md` and its four translations, `server/help/watching/streaming-quality.md` (Auto as "the default") and its translations.

- [x] Rig: `encoder-09 remember --auto`, `encoder-105`, `remember`, `start`, `skip`, `together` on this build, against the published figures of 1.0.58 (the same machine and day).
- [x] Chromium: first film (4 minutes) and next film with and without a faster setting left at 0.9x, twice each; 0.5x, 0.8x, 0.95x, 1.05x and a normal converter once each; a slow connection with a fast converter.
- [x] Done when first and next film are clearly better than the table's figures and nothing else is worse. Update the documents with what was measured.
