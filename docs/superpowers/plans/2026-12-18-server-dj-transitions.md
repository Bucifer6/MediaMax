# Server-rendered DJ transitions — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The phone app plays every DJ transition (Automix, Your DJ, the DJ screen) as a short clip the server rendered with the web's effects, falling back to today's volume fades whenever a clip can't be had.

**Architecture:** The server validates a transition the phone sends, renders lead + transition + tail with the existing ffmpeg graph (`server/src/services/dj/render.ts`) to a sample-exact FLAC, caches it and returns the clip's timings. The phone keeps today's blend running on its two song players but muted, and moves the sound onto a third (clip) player during the clip's plain-A lead and back onto B's player during its plain-B tail, after lining positions up. A pure state machine (`ClipRunner`) decides every move; the React providers only read positions and apply its commands.

**Tech Stack:** Node/TypeScript + Fastify + ffmpeg (server), Expo 58 / React Native 0.88 / expo-audio (app), node:test.

**Spec:** `docs/superpowers/specs/2026-12-18-server-dj-transitions-design.md`

## Global Constraints

- No new native code or native dependency in the app (JS/TS only; ships without a new store build if the app's update path allows).
- Clips never key-shift: rendered transitions have `pitchShiftSemitones` removed (`CLIP_CAPS.pitch === false`).
- Clip format is sample-exact at the start: FLAC (default) or WAV. Never MP3 / AAC for clips.
- Clip route access: `requireUser`, `assertCanSee` for both tracks (must be `type === 'track'`), `assertRemoteAllowed(user, remoteAddr(req))` — on both POST and GET.
- Clip renders have their own limit, separate from the preview's `MAX_PREVIEWS` (2): default 2, env `MEDIAMAX_DJ_CLIP_RENDERS` (1–8).
- Cache in `path.join(config.cacheDir, 'dj-clips')`, cap 512 MB, oldest-first eviction.
- Fallback = today's volume-only blend, unchanged, whenever: offline, not signed in, server lacks `DjStatus.clips`, busy (503), render error, clip not loaded or not lined up in time, Cast mode.
- Pure logic stays free of React Native imports and is tested in Node (`apps/mobile/tests/*.test.mjs`, run with `npm test` in `apps/mobile`); server tests in `server/test/*.test.ts` (`npm test -w server`).
- Every mix cue/seek of an expo-audio player goes through `seekExact` (tests/automix.test.mjs enforces it).
- Shared API types live in both `shared/src/types.ts` and `apps/mobile/src/api/types.ts` (same text).
- User-visible strings in all five locales (en, es, fr, it, ro) of the app.

## Review Focus

1. **Skip / pause / seek / Previous during a clip** — the listener expects the music to do exactly what it does today (no clip left playing alone, no silent player). Pinned in Task 4 (`abandon` tests) and Task 5/6 manual checks.
2. **A clip that stalls (buffering on mobile data) mid-transition** — music must continue on the muted song players at the blend's current levels, not go silent. Pinned in Task 4 ("a stalled clip hands back").
3. **Listener seeks or the queue changes after the clip was requested** — a stale clip must never play over a different pair. Pinned in Task 4 (`clipMatches`) and Task 5.
4. **Rendered B timing drifts from the formula (time-stretch latency)** — the hand-out would flam. Pinned in Task 1 (click-track onset test).
5. **Two listeners / repeats of the same pair** — one render, served twice; a busy server answers 503 quickly rather than hanging the phone past the clip's start. Pinned in Task 2.

---

### Task 1: Render a clip with exact timings (server)

**Files:**
- Modify: `server/src/services/dj/render.ts`
- Test: `server/test/dj-clip-render.test.ts` (new)

**Interfaces:**
- Produces:
  - `RenderPlan` gains `leadMs: number` (ms of plain A before the transition, = `round(T0*1000)`), `transitionMs: number` (= `round(L*1000)`), `ratio: number` (B's rate in the clip: `tempoRatio` when `style === 'blend'`, else 1).
  - `renderArgs` / `renderTransition` accept `format: 'mp3' | 'wav' | 'flac'` (FLAC: `-c:a flac -f flac`).
  - Clip timing rule the phone relies on (no glide in clips): clip ms `c` ↔ A ms `aStartMs + c` for `c ≤ leadMs`; ↔ B ms `bStartMs + (c − leadMs) × ratio` for `c ≥ leadMs`.

- [ ] **Step 1: Write failing tests** in `server/test/dj-clip-render.test.ts`:
  - `buildTransitionGraph(T, { leadMs: 6000, tailMs: 8000, glideMs: 0 })` for a blend with `mixOutMs: 120000, crossfadeMs: 16000, tempoRatio: 1.04` → `plan.leadMs === 6000`, `plan.aStartMs === 114000`, `plan.transitionMs === 16000`, `plan.ratio === 1.04`, `plan.totalMs === 30000`, `plan.bStartMs === mixInMs`.
  - `mixOutMs: 3000` (shorter than the lead) → `plan.leadMs === 3000`, `plan.aStartMs === 0`.
  - `style: 'fade', tempoRatio: 1.04` → `plan.ratio === 1`.
  - **Onset test (real ffmpeg, skip when `ffmpeg` is missing):** make A = 40 s of silence, B = 40 s with a 5 ms 1 kHz click every 500 ms starting at 0 (lavfi `aevalsrc`); transition `{ style: 'blend', tempoRatio: 1.04, mixOutMs: 20000, mixInMs: 4000, crossfadeMs: 8000, fx: 'none' }`; render to FLAC with `glideMs: 0` (once with `rubberband: false`, once with `rubberband: true` when `ffmpegHasFilter('rubberband')`); decode with ffmpeg to 44.1 kHz mono s16 PCM; find click onsets (|x| > 0.3 FS rising edge) after `leadMs + transitionMs` (B alone at full level); for each onset `o` (ms) assert `|o − (leadMs + (k×500 − bStartMs)/ratio)| ≤ 5` for the nearest click index `k`.
  - FLAC output length: decoded sample count === `round(totalMs/1000 × 44100)` ± 1.

- [ ] **Step 2: Run** `npm test -w server -- --test-name-pattern=clip` … expected: FAIL (`leadMs` undefined / 'flac' format rejected).

- [ ] **Step 3: Implement** the three `RenderPlan` fields in `buildTransitionGraph` and the `'flac'` format in `renderArgs` / `renderTransition`. If the onset test shows a constant offset for a stretcher (latency), add it to the returned `bStartMs` for that stretcher (one named constant per stretcher, commented with the measured value) so the timing rule above holds; do not change the rule.

- [ ] **Step 4: Run** the new test file and `server/test/dj-phrases.test.ts` (existing graph tests) … expected: PASS.

- [ ] **Step 5: Commit** `git commit -m "DJ render: clip timings and FLAC output"`.

---

### Task 2: Clip validation, cache and render limit (server)

**Files:**
- Create: `server/src/services/dj/clips.ts`
- Test: `server/test/dj-clips.test.ts` (new)

**Interfaces:**
- Consumes: `buildTransitionGraph`, `renderTransition`, `ffmpegHasFilter` (Task 1).
- Produces:
  - `export const CLIP_RENDERER_VERSION = 1;` `export const CLIP_CACHE_CAP_BYTES = 512 * 1024 * 1024;`
  - `export interface ClipSource { id: string; path: string; durationMs: number }`
  - `export interface ClipMeta { id: string; from: string; to: string; format: 'flac' | 'wav'; aStartMs: number; leadMs: number; transitionMs: number; totalMs: number; ratio: number; bStartMs: number; transition: DjTransition }`
  - `export function validateClipTransition(tr: DjTransition, durA: number, durB: number): DjTransition` — throws `badRequest` when: `crossfadeMs < 300 || > 48000`; `mixOutMs < 0 || mixOutMs > durA`; `mixInMs < 0 || mixInMs >= durB`; `|tempoRatio − 1| > 0.16` for a blend. Returns the transition with `pitchShiftSemitones` removed and `crossfadeMs` trimmed to `durA − mixOutMs`.
  - `export function clipLimits(lead?: number, tail?: number): { leadMs: number; tailMs: number }` — lead clamped 2000–10000 (default 6000), tail 4000–12000 (default 8000).
  - `export function clipKey(a: ClipSource & { size: number; mtimeMs: number }, b: same, tr: DjTransition, leadMs: number, tailMs: number, format: 'flac' | 'wav', rubberband: boolean): string` — sha256 hex, first 32 chars, over `CLIP_RENDERER_VERSION` and all inputs.
  - `export async function renderClip(a: ClipSource, b: ClipSource, tr: DjTransition, opts: { leadMs: number; tailMs: number; format: 'flac' | 'wav'; signal?: AbortSignal }): Promise<ClipMeta>` — cache hit: touch mtime, return meta. Miss: dedupe by key (concurrent callers share one render; the render is aborted only when every waiter's signal aborted), wait for a free slot up to `CLIP_QUEUE_WAIT_MS = 8000`, else throw `retryLater(503, …, 'busy', 5)`. Writes `<id>.<format>` and `<id>.json` (ClipMeta) atomically (temp name + rename), then `pruneClips()`.
  - `export function getClip(id: string): { file: string; meta: ClipMeta } | null` — id must match `/^[0-9a-f]{32}$/`.
  - `export function pruneClips(capBytes = CLIP_CACHE_CAP_BYTES): void` — deletes oldest (mtime) pairs until under the cap.
  - Render limit: `Number(process.env.MEDIAMAX_DJ_CLIP_RENDERS)` clamped 1–8, default 2.

- [ ] **Step 1: Write failing tests** (fake ffmpeg script as in `server/test/dj-preview-abort.test.ts`, writing the last argument when it ends in `.flac`, counting runs in a file):
  - validation: each rule above throws; a key-shifted blend comes back without `pitchShiftSemitones`; crossfade past A's end is trimmed.
  - `clipLimits()` → `{ leadMs: 6000, tailMs: 8000 }`; `clipLimits(500, 60000)` → `{ leadMs: 2000, tailMs: 12000 }`.
  - same inputs twice → one ffmpeg run, same `id`; two concurrent calls → one run.
  - different transition → different id.
  - with the limit at 1 and a hanging render, a second different render throws status 503 after ≤ 8.5 s (use a short `CLIP_QUEUE_WAIT_MS` override exported for tests, e.g. `setClipQueueWaitForTest(ms)`).
  - aborting the only waiter kills the render (pid gone) and leaves no `<id>.flac` / `.json`.
  - `pruneClips(cap)` with three files over the cap removes the oldest first.
  - `getClip('../x')` → null.

- [ ] **Step 2: Run** `npm test -w server -- --test-name-pattern=clips` … FAIL (module missing).
- [ ] **Step 3: Implement** `clips.ts` with the interfaces above (`ffmpegHasFilter('rubberband')` decides the stretcher; `glideMs: 0`).
- [ ] **Step 4: Run** … PASS.
- [ ] **Step 5: Commit** `git commit -m "DJ clips: validation, cache and render limit"`.

---

### Task 3: Clip routes and capability flag (server + shared types)

**Files:**
- Modify: `server/src/routes/dj.ts`, `shared/src/types.ts`, `apps/mobile/src/api/types.ts`
- Test: `server/test/dj-clip-route.test.ts` (new)

**Interfaces:**
- Consumes: `renderClip`, `getClip`, `validateClipTransition`, `clipLimits` (Task 2).
- Produces (types, identical in both type files):
  ```ts
  export interface DjClipRequest { from: string; to: string; transition: DjTransition; leadMs?: number; tailMs?: number; format?: 'flac' | 'wav' }
  export interface DjClipResponse { id: string; url: string; format: 'flac' | 'wav'; aStartMs: number; leadMs: number; transitionMs: number; totalMs: number; ratio: number; bStartMs: number; transition: DjTransition }
  ```
  `DjStatus.clips?: boolean` — "the server renders transition clips (POST /dj/clip)".
- Routes:
  - `POST /dj/clip` (body `DjClipRequest`) → `DjClipResponse` with `url = '/dj/clip/' + id` (relative to the API base). Durations from `media.duration_ms`, else the track analysis's `durationMs`. The request's close aborts its wait.
  - `GET /dj/clip/:id` → the file (`audio/flac` or `audio/wav`), `Cache-Control: private, max-age=3600`, HTTP range support the way other media routes serve files; 404 when missing; access checks against `meta.from` / `meta.to`.
  - `/dj/status` sets `clips: true`.

- [ ] **Step 1: Write failing tests** (fake ffmpeg, as Task 2): POST → 200 with timings and a `url`; GET on that url → bytes with the right content type; a user who can't see a track → 403/404 on POST and GET; a remote request from a home-network-only account → refused (as the preview route's test does for `assertRemoteAllowed`); `to` not a track → 400; bad transition → 400; busy → 503 with `Retry-After`; `/dj/status` has `clips: true`.
- [ ] **Step 2: Run** … FAIL.
- [ ] **Step 3: Implement** the routes and types.
- [ ] **Step 4: Run** the new test, `server/test/route-inputs.test.ts`, and `npm run typecheck` (or `npx tsc --noEmit`) in `server/` and `apps/mobile/` … PASS.
- [ ] **Step 5: Commit** `git commit -m "DJ clips: POST/GET /dj/clip and status flag"`.

---

### Task 4: Clip planning and the ClipRunner state machine (app, pure)

**Files:**
- Create: `apps/mobile/src/player/serverClip.ts`
- Test: `apps/mobile/tests/server-clip.test.mjs` (new)

**Interfaces:**
- Consumes: `sanitizePlan`, `phonePlan`, `AUTOMIX_MAX_STRETCH`, `PlayerCapabilities`, `QUICK_CUT_LABEL_MS` from `automix.ts`; `DjClipResponse` type.
- Produces:
  ```ts
  export const CLIP_LEAD_MS = 6000, CLIP_TAIL_MS = 8000, CLIP_REQUEST_LEAD_MS = 30000;
  export const CLIP_ALIGN_OK_MS = 10, CLIP_MAX_SEEKS = 3, CLIP_CROSS_MS = 120, CLIP_STALL_MS = 500;
  export const CLIP_CAPS: PlayerCapabilities = { tempo: true, eq: true, filter: true, echo: true, pitch: false };
  export type ClipTimings = Pick<DjClipResponse, 'aStartMs' | 'leadMs' | 'transitionMs' | 'totalMs' | 'ratio' | 'bStartMs'>;
  export function clipToA(t: ClipTimings, clipMs: number): number;      // aStartMs + clipMs
  export function aToClip(t: ClipTimings, aMs: number): number;
  export function clipToB(t: ClipTimings, clipMs: number): number;      // bStartMs + (clipMs − leadMs) × ratio
  export function bToClip(t: ClipTimings, bMs: number): number;
  export function clipWorthIt(tr: DjTransition | null): boolean;       // tr && (tr.style === 'blend' || (tr.fx ?? 'none') !== 'none')
  export function clipPlans(raw: DjTransition, a: Item, aa: TrackAnalysis | null, b: Item, ab: TrackAnalysis | null, style: DjTransitionPreference, opts?: { musicRules?: boolean }): { clip: DjTransition | null; fallback: DjTransition };
     // clip = sanitizePlan(raw, …, AUTOMIX_MAX_STRETCH, CLIP_CAPS) when clipWorthIt of the result (musicRules:false → skip applyMusicRules: DJ screen), else null; fallback = phonePlan(raw, …, opts)
  export function clipRequestDue(tr: DjTransition, posMs: number, rate: number): boolean; // posMs < mixOutMs − CLIP_LEAD_MS && (mixOutMs − CLIP_LEAD_MS − posMs)/rate ≤ CLIP_REQUEST_LEAD_MS
  export function clipMatches(c: { from: string; to: string; transition: DjTransition } | null, fromId: string, toId: string, tr: DjTransition): boolean; // same ids, |mixOutMs|,|mixInMs| within 1 ms, same crossfadeMs, fx, tempoRatio
  export interface ClipReading { now: number; aMs: number | null; bMs: number | null; clipMs: number | null; clipLoaded: boolean; clipPlaying: boolean; seeking: boolean }
  export type ClipCmd = { kind: 'seekClip'; ms: number } | { kind: 'playClip' } | { kind: 'seekB'; ms: number } | { kind: 'stopClip' } | { kind: 'fallback' } | { kind: 'finished' };
  export type ClipPhase = 'loading' | 'aligningIn' | 'crossIn' | 'onClip' | 'aligningOut' | 'crossOut' | 'done' | 'abandoned';
  export class ClipRunner {
    constructor(t: ClipTimings);
    readonly t: ClipTimings; phase: ClipPhase;
    step(r: ClipReading): ClipCmd[];
    /** Clip's share of the sound now, 0–1 (equal power: clip volume × sin, song players × cos of share·π/2). */
    clipShare(now: number): number;
    /** True from crossIn until done: the transition plays from the clip (planNow uses the clip plan, no beat-phase nudges). */
    committed(): boolean;
    abandon(now: number): ClipCmd[];   // → 'abandoned', share 0 at once, [stopClip]
  }
  ```
- Phase rules (pin these in tests):
  - `loading` → when `clipLoaded` and `aMs ≥ aStartMs` and `aToClip(aMs) < leadMs − CLIP_CROSS_MS − 500`: `[seekClip(aToClip(aMs)), playClip]`, → `aligningIn`. Past that deadline still loading → `abandon` + `fallback`.
  - `aligningIn` (skip while `seeking`): `err = clipMs − aToClip(aMs)`; `|err| ≤ CLIP_ALIGN_OK_MS` → `crossIn` (share ramps 0→1 over `CLIP_CROSS_MS`, then `onClip`); else re-`seekClip` up to `CLIP_MAX_SEEKS`; out of seeks or `clipMs ≥ leadMs − CLIP_CROSS_MS` → `abandon` + `fallback`.
  - `onClip` → when `clipMs ≥ totalMs − CLIP_TAIL_MS + 1000` and `bMs != null`: `aligningOut`; err `bToClip(bMs) − clipMs`; ok → `crossOut`; else `seekB(clipToB(clipMs))` up to `CLIP_MAX_SEEKS`; at `clipMs ≥ totalMs − CLIP_CROSS_MS − 300` cross out regardless.
  - `crossOut` share 1→0 over `CLIP_CROSS_MS`, then `[stopClip, finished]` → `done`.
  - In any phase from `crossIn` to `crossOut`: `!clipPlaying && !seeking` for `CLIP_STALL_MS` → `abandon` (no `fallback` command: the blend underneath carries on, share 0 at once).

- [ ] **Step 1: Write failing tests** in `tests/server-clip.test.mjs` for: the four mapping functions round-trip (ratio 1.04, lead 6000); `clipWorthIt` (plain fade false, blend true, echo cut true); `clipPlans` (a key-shifted blend → clip without `pitchShiftSemitones`, fallback === `phonePlan(raw…)`; DJ screen `musicRules:false`); `clipRequestDue` at 35 s / 29 s / past the lead; `clipMatches` (other pair, moved mix-out → false); ClipRunner: happy path loading→…→done with the exact commands; aligningIn re-seeks then gives up with `[stopClip, fallback]` after 3 seeks; late load → fallback; `clipShare` 0 / 0.5±0.05 mid-cross / 1; stalled clip during `onClip` → `abandoned`, share 0, no `fallback`; forced cross-out at the deadline; `abandon()` from `onClip` → `[stopClip]`.
- [ ] **Step 2: Run** `npm test` in `apps/mobile` … FAIL (module missing).
- [ ] **Step 3: Implement** `serverClip.ts`.
- [ ] **Step 4: Run** `npm test` in `apps/mobile` … all PASS (existing automix tests untouched).
- [ ] **Step 5: Commit** `git commit -m "App: clip planning and ClipRunner"`.

---

### Task 5: Play clips in the music player — Automix and Your DJ (app)

**Files:**
- Modify: `apps/mobile/src/state/music.tsx`, `apps/mobile/src/api/client.ts`
- Test: `apps/mobile/tests/server-clip.test.mjs` (extend), `npm run typecheck`

**Interfaces:**
- Consumes: everything in Task 4; `DjClipRequest`/`DjClipResponse`; `DjStatus.clips`.
- Produces: `MediaMaxClient.djClip(body: DjClipRequest, signal?: AbortSignal): Promise<DjClipResponse>` (POST `/dj/clip`, `timeoutMs: 25000`); the clip's source is `{ uri: api.withAuthQuery(api.absolute(res.url)), headers: api.headersFor(…) }` as other music streams.

- [ ] **Step 1: Plans.** In the plan effect (`planRef`, around the `djTransitions` call), when `djStatus?.clips` and the server plan came back: request it with `capabilities: CLIP_CAPS`, then `clipPlans(raw, …)`; store `planRef.current = { key, ready, tr: fallback, clipTr: clip }`. Local plans (`planAutomix`) and offline: `clipTr: null`. Change `planNow()` to return `clipRef.current?.runner.committed() ? clipTr : tr`.
- [ ] **Step 2: Clip player and request.** Add `const clipPlayer = useAudioPlayer(null, { updateInterval: 250, preferredForwardBufferDuration: 30 })` and `clipRef = useRef<{ key: string; res: DjClipResponse; runner: ClipRunner; ctrl: AbortController } | null>(null)`. In `drive()` step 4, when `clipTr` exists, no clip for this key, not Cast, online and `clipRequestDue(clipTr, posMs, liveRateRef.current)` and `liveRateRef.current === 1` → `api.djClip({ from, to, transition: clipTr, leadMs: CLIP_LEAD_MS, tailMs: CLIP_TAIL_MS })`; on success load it paused at volume 0 on `clipPlayer` (`shouldCorrectPitch = true`, rate 1) and create the runner; any error → `clipTr` cleared for this key (fallback).
- [ ] **Step 3: Volumes.** Rename today's `duckNow()` to `rawDuckNow()` and define `duckNow() = rawDuckNow() × songShare` where `songShare = cos(clipShare(now)·π/2)` (1 with no clip), so every existing volume setter mutes the song players while the clip is audible. The clip player's volume = `sin(clipShare·π/2) × volumeRef × sleepFactor × rawDuckNow() ×` (A's ReplayGain before the clip's transition midpoint `leadMs + transitionMs/2`, B's after).
- [ ] **Step 4: Step the runner** at the top of `drive()` (before the running-blend section) with `ClipReading` from the live/standby players (`aMs` = the outgoing player's ms while it is A, `bMs` = the incoming one's, `clipMs` = `clipPlayer.currentTime × 1000`) and apply commands: `seekClip` / `seekB` via `seekExact` (set `seeking` until the promise settles), `playClip`, `stopClip` (pause, release source, `clipRef = null`), `fallback` (drop `clipTr` for this key so `planNow` returns the fallback; `stale` preload logic re-cues B if its mix-in differs), `finished` (start the deferred glide, below). While `runner.committed()`: no beat-phase checks (`phaseAt = null` in `startBlend`).
- [ ] **Step 5: Hand-back details.** `swapToStandby(into, rateNow, tr, opts?: { holdGlide?: boolean })`: with `holdGlide` it doesn't set `glideRef`; `completeBlend` passes `holdGlide: !!clipRef.current?.runner.committed()`; the `finished` command sets `glideRef` the way `swapToStandby` does today (`glideMs(16, bpmIn, rateNow)`).
- [ ] **Step 6: Abandon everywhere music changes.** `abortBlend`, user skip/Previous/seek, `playQueue`, pause from outside (`pausedFromOutside`), Cast start, sleep-timer end and track load call `abandonClip()` (runner.abandon + apply its commands) first. A pause of the song player during the clip abandons it (the song player comes back at the blend's level).
- [ ] **Step 7: Labels.** While a clip is committed, `setBlend({ label })` uses the clip transition's effect name: `tx('web.automix.bassSwap' | 'web.automix.filterFade' | 'web.automix.echoOut')`, else `automixLabel` as today. Update `app.playback.automixPlaysAlbumsPlaylists` in all five locales: the server mixes the DJ effects when it is reachable; offline they play as volume fades.
- [ ] **Step 8: Verify** `npm test` and `npm run typecheck` in `apps/mobile` … PASS; `grep -n "seekTo(" src/state/music.tsx` shows no new raw seeks (the automix test enforces it).
- [ ] **Step 9: Commit** `git commit -m "App music player: play server-rendered DJ transitions"`.

---

### Task 6: Play clips on the DJ screen (app)

**Files:**
- Modify: `apps/mobile/src/state/dj.tsx`
- Test: `npm test`, `npm run typecheck` in `apps/mobile`

**Interfaces:**
- Consumes: Task 4 module, `djClip` (Task 5).

- [ ] **Step 1: Keep the raw transitions.** Before `shapeDjTracks` (both call sites: start at ~line 1369 and top-ups at ~line 829), keep `rawTransRef: Map<string /* item id */, DjTransition>` of the server's transitions; with `DjStatus.clips` (read via `djStatus()` at start), compute `clipPlans(raw, …, djStyle(), { musicRules: false })` per pair and keep `clipTr` next to the shaped one.
- [ ] **Step 2: Clip deck.** Add a third `useAudioPlayer` (clip) and a `clipRef` like Task 5. Request in `tick()` with `clipRequestDue` against the live deck's media position (`offsetMs + currentTime×1000`); deck positions in `ClipReading` are media ms (`offsetMs + currentTime×1000`), `seekB` converts back to stream time (`ms − offsetMs`).
- [ ] **Step 3: Fade.** `beginFade` uses `clipTr` (crossfade, ratio, fx) when the runner is `committed()`, else the shaped transition as today. Deck volumes: multiply today's `setVol` by `songShare`, the clip's volume as Task 5 step 3 (`DeckRt.level` of A before the midpoint, of B after; the host duck applies).
- [ ] **Step 4: Abandon** on pause, `skipNext`, `mixNow`, `stop`, new `start`, and `teardown`. The tempo ease (`Ease`) after a committed clip starts on `finished`.
- [ ] **Step 5: Verify** tests and typecheck … PASS.
- [ ] **Step 6: Commit** `git commit -m "App DJ screen: play server-rendered DJ transitions"`.

---

### Task 7: Docs and device check

**Files:**
- Modify: `CODEMAP.md` (Music player extras: the clip flow and its Watch-outs; the code-to-test table rows for `render.ts` clip timings, `clips.ts`, `/dj/clip`, `serverClip.ts`; the `render.ts` header comment that says the server only renders previews)
- Create: `docs/superpowers/plans/2026-12-18-server-dj-transitions-device-check.md` (checklist for the owner)

- [ ] **Step 1:** Update CODEMAP.md and the `render.ts` header.
- [ ] **Step 2:** Write the device checklist: iPhone and Android, foreground and screen off, Wi-Fi and mobile data: Automix bass swap / filter / echo; Your DJ; DJ screen; skip, pause from lock screen, Previous and seek during a clip; airplane mode → fades; lock screen shows A then B with the right time; CarPlay / Android Auto now playing; iOS plays FLAC over HTTP from `/dj/clip` (if not: switch the app's request to `format: 'wav'` on iOS — the server already supports it).
- [ ] **Step 3:** Full runs: `npm test -w server`, `npm test` in `apps/mobile`, typechecks … PASS.
- [ ] **Step 4: Commit** `git commit -m "Docs: server DJ transitions"`.
