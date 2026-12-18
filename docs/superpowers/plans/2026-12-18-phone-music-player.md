# Phone App: a Plain Music Player Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Take Automix blends, Your DJ and the DJ screen off the phone/TV app and leave a plain music player with an optional equal-power fade (5 s by default), gapless albums, Radio and Made for You.

**Architecture:** A new pure module `apps/mobile/src/player/crossfade.ts` holds everything playback still needs (join decision, fade plan, preload/handover scheduling, a fade-only runner, seek and queue helpers), moved and simplified from `src/player/automix.ts`. The app's DJ surfaces are removed in three slices (DJ screen; Your DJ and the radio host; Mix and the Automix settings), then `src/state/music.tsx` switches its two-player standby/blend machinery onto `crossfade.ts` and `automix.ts` is deleted.

**Tech Stack:** Expo / React Native (expo-audio, expo-router), TypeScript, Node test runner (`apps/mobile/tests/*.test.mjs`).

**Spec:** `docs/superpowers/specs/2026-12-18-phone-music-player-design.md`

## Global Constraints

- No change to `server/`, `web/` or `shared/` (types, locales, `djOverlap.ts`); the server keeps every `/dj/*` endpoint.
- No new native code; `modules/mediamax-car` native files are not edited.
- No strings added or removed. App locale files are generated from `shared/src/locales` by `node scripts/sync-types.mjs`; never edit app copies.
- Every seek of an expo-audio music player goes through `seekExact` (the test that enforces it moves with the code).
- Pure logic has no React Native imports and is tested in Node; `cd apps/mobile && npm test` and `npm run typecheck` pass after every task.
- Fade setting: `musicCrossfadeSec`, Off (0) or 1–12 s; unset reads as **5**; a stored 0 stays Off. *Amended by the owner 2026-12-18 (after the final review; the server always sends a number, 0 when never chosen):* the phone plays the server's 0 as **5 s** until the listener picks a value in the phone's Crossfade sheet (a per-device flag kept per server and user, `vibe.music.fadeChosen.<serverId>.<userId>`); from then on it follows the stored value, Off included; a non-zero value is always played as it is (`effectiveFadeSec`).
- Old preference keys `automix`, `automixStyle`, `advancedDj`, `djRules`, `radioHost`, `yourDj` and AsyncStorage `vibe.host.muted` are no longer read (and must not crash anything if present).
- Radio's `/dj/mix` request always sends `mode: 'radio'` and no `presetId`.
- Admin screens for server DJ settings (`app/admin/ai.tsx`, `app/admin/settings/aidj.tsx`, `src/admin/DjRestrictions.tsx`, `src/admin/playSample.ts`, `djAiTest` / `djRestrictions` in `src/api/admin.ts`) stay.
- Commit messages end with:
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_01GYpabQ3ATUBMRWaKzCWWxH`

## Review Focus

1. **Lock-screen / car pause, seek, skip or Previous during a fade** — the current song stays at full level on a cut, a skip completes the fade, and the lock screen shows the song that is actually audible afterwards. Pinned in Task 1 (`FadeRunner` cut/complete) and checked in Task 5.
2. **A very short song (shorter than 3× the fade) or an unknown duration** — the fade shrinks to a third of the shorter song; with no duration the next song still starts at the end. Pinned in Task 1 (`joinPlan` / `prepareFade`).
3. **Repeat One / Repeat All / end of queue** — Repeat One never fades into itself; Repeat All fades from the last song into the first; at the end of the queue nothing preloads. Pinned in Task 1 (`handoverAction` with `nextQueueIndex`) and Task 5.
4. **Starting Cast mid-fade, or a downloaded (offline) song** — casting drops the fade and the standby (as today); local files preload and fade like streamed ones. Checked in Task 5.
5. **An old install with Automix on, Your DJ settings or a saved mix style** — opens straight into the plain player with a 5 s fade, nothing hidden still active. Pinned in Task 1 (`fadeSecOf`) and Task 4.

---

### Task 1: The pure crossfade module

**Files:**
- Create: `apps/mobile/src/player/crossfade.ts`
- Test: `apps/mobile/tests/crossfade.test.mjs`

**Interfaces:**
- Produces (all exported from `src/player/crossfade.ts`; `Item`, `TrackAnalysis`, `DjTransition` from `src/api/types`):
  - `DEFAULT_FADE_SEC = 5`; `MAX_FADE_SEC = 12`; `fadeSecOf(pref: number | null | undefined): number` (unset → 5; otherwise rounded and clamped to 0–12).
  - `fadeApplies(a: Item | null | undefined, b: Item | null | undefined): boolean` (both `type === 'track'`).
  - `isGaplessJoin(a, b, aa, ab, shuffle): boolean` — moved unchanged from `automix.ts`.
  - `crossfadePlan(a, aa, b, ab, sec, shuffle): DjTransition | null` — moved unchanged.
  - `type Join = { kind: 'gapless' } | { kind: 'end' } | { kind: 'fade'; tr: DjTransition }`.
  - `joinPlan(a: Item, aa: TrackAnalysis | null, b: Item, ab: TrackAnalysis | null, fadeSec: number, shuffle: boolean): Join`.
  - `PRELOAD_LEAD_MS = 15000`, `ARM_MS = 600`, `LATE_MS = 4000`, `LATE_FADE_MS = 3000`, `PREVIOUS_RESTART_MS = 4000`.
  - `nextQueueIndex`, `trackEndLoadsNext`, `previousAction`, `pausedFromOutside`, `seekExact` — moved unchanged (same signatures as in `automix.ts`).
  - `type HandoverAction = { kind: 'none' } | { kind: 'preload'; startMs: number } | { kind: 'arm'; waitMs: number } | { kind: 'start' }`.
  - `interface HandoverTick { posMs: number; durMs: number; rate: number; playing: boolean; join: Join | undefined; standby: 'none' | 'loading' | 'ready'; standbyStale?: boolean }`.
  - `handoverAction(s: HandoverTick): HandoverAction`.
  - `interface FadePlan { tr: DjTransition; durMs: number; startInMs: number }`; `prepareFade(planned: DjTransition, at: { posMs: number; durMs: number; rate: number }): FadePlan`.
  - `equalPower(p: number): { out: number; inc: number }`.
  - `interface FadeDeck { setVolume(v: number): void; play(): void; pause(): void }`; `type FadeState = 'idle' | 'running' | 'done' | 'cut'`.
  - `class FadeRunner { constructor(plan: FadePlan, out: FadeDeck, inc: FadeDeck, host: { now(): number; levels(): { out: number; inc: number } }); state: FadeState; plan: FadePlan; start(): void; step(): void; progress(): number; complete(): void; cut(): void }`.

- [ ] **Step 1: Write the failing tests** in `tests/crossfade.test.mjs` (import from `../src/player/crossfade.ts` the way existing tests import TS modules; copy the moved helpers' existing cases from `tests/automix.test.mjs` for `isGaplessJoin`, `crossfadePlan`, `nextQueueIndex`, `trackEndLoadsNext`, `previousAction`, `pausedFromOutside`, `seekExact`), plus:

```js
test('fadeSecOf: unset is 5, a chosen Off stays 0, clamped to 12', () => {
  assert.equal(fadeSecOf(undefined), 5); assert.equal(fadeSecOf(null), 5);
  assert.equal(fadeSecOf(0), 0); assert.equal(fadeSecOf(7), 7); assert.equal(fadeSecOf(30), 12); assert.equal(fadeSecOf(-2), 0);
});
test('joinPlan: next album track running straight on is gapless whatever the fade', () => {
  assert.deepEqual(joinPlan(t1, null, t2, null, 5, false), { kind: 'gapless' });
  assert.deepEqual(joinPlan(t1, null, t2, null, 0, false), { kind: 'gapless' });
});
test('joinPlan: same album with real silence between (both analysed) starts at the end, no fade', () => {
  assert.deepEqual(joinPlan(t1, silentTail, t2, silentHead, 5, false), { kind: 'end' });
});
test('joinPlan: shuffled same-album pair fades like any other', () => {
  assert.equal(joinPlan(t1, null, t2, null, 5, true).kind, 'fade');
});
test('joinPlan: other albums fade for N s, or start at the end with Off', () => {
  const j = joinPlan(a, null, b, null, 5, false);
  assert.equal(j.kind, 'fade'); assert.equal(j.tr.crossfadeMs, 5000); assert.equal(j.tr.fx, 'none');
  assert.deepEqual(joinPlan(a, null, b, null, 0, false), { kind: 'end' });
});
test('joinPlan: a song shorter than 3x the fade gets a third of it; no duration means start at the end', () => {
  assert.equal(joinPlan(short9s, null, b, null, 5, false).tr.crossfadeMs, 3000);
  assert.deepEqual(joinPlan(noDuration, null, noDuration2, null, 5, false), { kind: 'end' });
});
test('joinPlan: anything that is not a music track never fades', () => {
  assert.deepEqual(joinPlan(episode, null, b, null, 5, false), { kind: 'end' });
});
test('handoverAction: gapless and end joins preload at 0 within 15 s of the end, never start a blend', () => {
  assert.deepEqual(handoverAction({ posMs: 186000, durMs: 200000, rate: 1, playing: true, join: { kind: 'end' }, standby: 'none' }), { kind: 'preload', startMs: 0 });
  assert.deepEqual(handoverAction({ posMs: 199000, durMs: 200000, rate: 1, playing: true, join: { kind: 'gapless' }, standby: 'ready' }), { kind: 'none' });
});
test('handoverAction: a fade preloads 15 s before its mix-out, arms within 600 ms, starts at it', () => { /* mixOutMs 195000: pos 179000 → preload startMs = tr.mixInMs; pos 194600 ready → arm waitMs 400; pos 195000 → start */ });
test('handoverAction: nothing planned (join undefined) does nothing', () => { /* → { kind: 'none' } */ });
test('prepareFade: more than 4 s late becomes a 3 s fade; never runs past the end', () => { /* late 5 s → crossfadeMs 3000; 2 s left → durMs 2000 */ });
test('equalPower: 0 → out 1 inc 0, 0.5 → both ~0.7071, 1 → out 0 inc 1', () => {});
test('FadeRunner: volumes follow equalPower × levels; complete() leaves the incoming at its full level; cut() puts the outgoing back at full and pauses the incoming', () => {});
```

Fixtures: `t1`/`t2` tracks with the same `parentId`, `index` 1 and 2, `durationMs` 200000; `a`/`b` different `parentId`s; `short9s` `durationMs` 9000; `noDuration*` without `durationMs`; `episode` `type: 'episode'`; `silentTail`/`silentHead` analyses with `cueOutMs` 196000 of 200000 and `cueInMs` 2000.

- [ ] **Step 2: Run** `cd apps/mobile && node --test tests/crossfade.test.mjs` (or the runner `npm test` uses). Expected: FAIL (module not found).
- [ ] **Step 3: Implement `src/player/crossfade.ts`.** Move the listed helpers' bodies from `automix.ts` verbatim (leave `automix.ts` untouched in this task). `joinPlan`: not `fadeApplies` → `end`; `isGaplessJoin` → `gapless`; same `parentId` and not shuffled → `end`; else `crossfadePlan(...)` → `fade` or `end` when null. `handoverAction`: `automixAction` with `tr` derived from `join` (`gapless`/`end` → the null branch, `fade` → its `tr`). `prepareFade`: `prepareBlend`'s late rule and length clamp with no rates, cut or beat fields. `equalPower`: `fxGains('none', p)`'s curve. `FadeRunner`: `BlendRunner` without rates, `hurry`, phase checks and re-cues.
- [ ] **Step 4: Run** the test file, then `npm test` and `npm run typecheck`. Expected: all PASS.
- [ ] **Step 5: Commit** `git add apps/mobile/src/player/crossfade.ts apps/mobile/tests/crossfade.test.mjs && git commit -m "App: pure crossfade module for the plain music player"`.

---

### Task 2: Remove the DJ screen

**Files:**
- Delete: `apps/mobile/app/dj.tsx`, `apps/mobile/src/state/dj.tsx`, `apps/mobile/src/car/djPlayer.ts`, the DJ-sets component(s) only the DJ screen uses (e.g. `src/components/DjSets.tsx`), and tests only about them.
- Modify: `apps/mobile/app/_layout.tsx` (drop `DjProvider`), `src/utils/nav.ts` (drop `openDj`), every `openDj` / DJ chip / DJ button caller (`app/(tabs)/libraries.tsx`, `app/library/[id].tsx`, `app/music.tsx`, `src/screens/detail/MusicDetail.tsx`, `src/components/YourDjCard.tsx`), `src/components/MiniPlayer.tsx` (drop `DjMiniPlayer`), `src/components/NavBar.tsx`, `src/components/TakeOverAudio.tsx`, `src/tv/Ambient.tsx`, `src/tv/ThemeSong.tsx` (drop `useDjSounding`: only music's own state decides "music is sounding"), `src/car/CarBridge.tsx` (drop `djPlayer`, `mix.active`, `mixNow` from the DJ deck), `src/state/music.tsx` (`startRadio` and its top-ups stop reading the DJ state's `activePresetId`: no `presetId` is sent), `tests/chrome.test.mjs` (route list without `dj`), `tests/automix.test.mjs` (the `seekExact` invariant no longer lists `dj.tsx`).

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces: no `/dj` route; no `DjProvider`, `useDj*`, `useAdvancedDj`, `openDj` exports anywhere in the app.

- [ ] **Step 1:** Update `tests/chrome.test.mjs` to expect no `dj` route and add `test('the app has no DJ screen', …)` asserting `app/dj.tsx` and `src/state/dj.tsx` don't exist and no file under `app/` or `src/` imports `state/dj` or calls `openDj(`. Run: FAIL.
- [ ] **Step 2:** Remove the files and every entry point listed; where a consumer asked "is the DJ playing", it now asks only the music player.
- [ ] **Step 3:** `npm test` and `npm run typecheck`: PASS. `grep -rn "state/dj\|openDj\|useAdvancedDj\|DjMiniPlayer" apps/mobile/app apps/mobile/src` prints nothing.
- [ ] **Step 4: Commit** `"App: remove the DJ screen"`.

---

### Task 3: Remove Your DJ and the radio host

**Files:**
- Delete: `apps/mobile/app/your-dj.tsx`, `src/components/YourDjCard.tsx`, `src/player/YourDjPanel.tsx`, the Your DJ strip, `QuickSets`, `HostCaption`, `src/components/TransitionPicker.tsx`, `src/components/PlayRulesSheet.tsx` (Radio stopped sending a preset in Task 2), the Your DJ / host modules (e.g. `src/player/yourDj.ts`, the `Ducker`), and tests only about them (`your-dj.test.mjs`, `radio-host.test.mjs`, `dj-presets.test.mjs`, `dj-format.test.mjs`, `dj-sounding.test.mjs` where they only cover removed code).
- Modify: `src/state/music.tsx` (drop the Your DJ and host state: `djAi`, `host`, `hostRef`, `startGap`, `pendingIntroRef`, the third player and ducker, calls to `djHost`, `djBreak`, `djSession`, `djSessionMore`, `djSwitch`, `djRequest`, `djSuggestions`, `djFeedback`, and the matching `MusicValue` fields), `app/music.tsx` and `src/components/MiniPlayer.tsx` (no strip, panel or captions), `app/(tabs)/libraries.tsx` (the Your DJ tile becomes a **Radio** tile pushing `/radio`, unless the tab already links Radio — then just remove it), `app/library/[id].tsx` (no Your DJ card), `app/settings/home.tsx` (no `your-dj` row title), `app/settings/playback.tsx` (no Radio Host or Your DJ sections), `src/car/CarBridge.tsx` ("Mix it up" always shuffles; the now-playing `dj` flag is always `false`), `src/api/client.ts` (drop the removed callers' methods only if nothing else uses them; keep `djMix`, `djStatus` only if still used, `trackAnalysis`), `tests/ai-consent.test.mjs` and `tests/car-buttons.test.mjs` to match.

**Interfaces:**
- Consumes: nothing from Tasks 1–2.
- Produces: `MusicValue` without Your DJ / host fields; `CarBridge`'s mix-it-up handler always calls the shuffle path.

- [ ] **Step 1:** Write `tests/car-buttons.test.mjs` case `'Mix it up always shuffles'` and a chrome test asserting no `your-dj` route and no import of the deleted modules. Run: FAIL.
- [ ] **Step 2:** Remove the code and entry points listed; Settings → Playback keeps every non-DJ row.
- [ ] **Step 3:** `npm test`, `npm run typecheck`: PASS. `grep -rln "YourDj\|yourDj\|radioHost\|HostCaption\|djSwitch\|djHost" apps/mobile/app apps/mobile/src` lists only `src/api/types.ts` (generated) and admin files.
- [ ] **Step 4: Commit** `"App: remove Your DJ and the radio host"`.

---

### Task 4: Remove Mix, Play as mix and the Automix settings

**Files:**
- Modify: `src/state/music.tsx` (drop `playAsMix`, `djOrder` use, `mix` / `mixSession` / `endless` state and the Endless top-ups; `startRadio` sends `mode: 'radio'` (no `presetId`, as since Task 2); Radio's own top-ups keep working without `mixSession`), `app/music.tsx` (no Normal / DJ mix chips, Endless chip, "Mixing into…" or "Mix · label · Endless" text), `src/components/MiniPlayer.tsx` (no "Mixing into"), `app/library/[id].tsx`, `src/screens/detail/MusicDetail.tsx` (no Mix / Play as mix / Start DJ mix buttons; Play and Shuffle stay), `app/settings/playback.tsx` (no Automix toggle, Transition style, Advanced DJ; the crossfade sheet shows `fadeSecOf(p.musicCrossfadeSec)` as selected and its label), `src/player/radioFailure.ts` (no import from `djPresets`), and delete `src/player/djPresets.ts` and other modules left unused.
- Test: `tests/music-mobile.test.mjs` (or a new `tests/radio-plain.test.mjs`) and existing radio tests.

**Interfaces:**
- Consumes: `fadeSecOf` (Task 1).
- Produces: `MusicValue` without `playAsMix`, `mix`, `endless`; Radio request body `{ mode: 'radio', … }` without `presetId`.

- [ ] **Step 1:** Tests: a radio request built by the code path `startRadio` uses has `mode === 'radio'` and no `presetId` (extract the body builder into a pure helper in `src/player/radioOptions.ts` if it isn't one, and test it); `radioFailure` still classifies "nothing matched" without `djPresets`; the playback settings crossfade label for an unset preference reads the 5 s label. Run: FAIL.
- [ ] **Step 2:** Make the changes listed.
- [ ] **Step 3:** `npm test`, `npm run typecheck`: PASS. `grep -rn "playAsMix\|mixSession\|endless\|automixStyle\|advancedDj" apps/mobile/app apps/mobile/src` lists only generated `src/api/types.ts`.
- [ ] **Step 4: Commit** `"App: remove Mix and the Automix settings; Radio plays plain"`.

---

### Task 5: Playback on the crossfade module; delete automix.ts

**Files:**
- Modify: `apps/mobile/src/state/music.tsx`
- Delete: `apps/mobile/src/player/automix.ts`, `tests/automix.test.mjs`, `tests/automix-phone.test.mjs`
- Modify tests: move the `seekExact` invariant into `tests/crossfade.test.mjs` (`music.tsx` only; the allowed direct `seekTo(` arguments are whatever remain after this task, listed exactly); update `tests/music-mobile.test.mjs`, `tests/keep-ready.test.mjs`, `tests/music-reports.test.mjs`, `tests/radio-failure.test.mjs` for the new names.

**Interfaces:**
- Consumes (Task 1): `fadeSecOf`, `fadeApplies`, `joinPlan`, `Join`, `handoverAction`, `HandoverTick`, `prepareFade`, `FadeRunner`, `FadeDeck`, `seekExact`, `nextQueueIndex`, `trackEndLoadsNext`, `previousAction`, `pausedFromOutside`, `PRELOAD_LEAD_MS`, `ARM_MS`, `PREVIOUS_RESTART_MS`.
- Produces: no import of `player/automix` anywhere in the app.

Rules (from the spec):
- For local playback (not Cast) the plan for the next song is `joinPlan(current, aa, next, ab, fadeSecOf(prefs.musicCrossfadeSec), shuffle)`, and the standby is always preloaded `PRELOAD_LEAD_MS` before the end (or before the fade's mix-out), whatever the fade setting. `automixLocal` becomes "local playback of music tracks"; `plain` (Random play exempt from fades) is removed.
- `gapless` and `end` joins swap to the standby when the current song ends (`swapAtEnd`); a `fade` join runs `FadeRunner` from `prepareFade(...)` and completes as `completeBlend` does today.
- Removed from `music.tsx`: `phonePlan`, `planAutomix`, `djTransitions`, tempo rates and the glide, beat-phase checks and re-cues, `PHONE_CAPS`, mix-style use.
- Kept as today: ReplayGain and sleep fade in the levels, lock-screen handover in `swapToStandby`, Cast dropping the fade and the standby, the 50 ms step timer plus player status steps, pause / seek / skip / Previous behaviour. Confirm Cast's song handover doesn't depend on the removed gating; if it does, keep it working.
- Track analysis is used when it is already available; playback never waits for it.

- [ ] **Step 1:** Tests in `tests/crossfade.test.mjs`: the moved `seekExact` invariant over `music.tsx`; `'no app file imports player/automix'`. Run: FAIL.
- [ ] **Step 2:** Rewire `music.tsx` per the rules; delete `automix.ts` and its tests; update the listed tests.
- [ ] **Step 3:** `npm test`, `npm run typecheck`: PASS. `grep -rn "player/automix\|BlendRunner\|phonePlan\|djTransitions" apps/mobile/app apps/mobile/src` prints nothing.
- [ ] **Step 4: Commit** `"App: play songs with plain fades and gapless joins; remove Automix"`.

---

### Task 6: Docs and the owner's phone check

**Files:**
- Modify: `CODEMAP.md` (the app's music player section: plain player, `crossfade.ts`, no Automix / Your DJ / DJ screen on the app; the web and server DJ unchanged), any `docs/` page describing phone Automix / Your DJ / DJ screen, and the header comment of `src/state/music.tsx`.
- Create: `docs/superpowers/plans/2026-12-18-phone-music-player-device-check.md` — a plain-words checklist for the owner: iPhone and Android, screen on and off: default 5 s fade between songs from different albums; Settings → Crossfade seconds Off / 1 / 12; an album plays gapless with fades on and off; shuffle; Radio and Made for You; Random play fades; skip, Previous, pause and seek from the app, the lock screen and the car during a fade; Repeat One and Repeat All; a downloaded song offline; Cast mid-song and mid-fade; the Library tab's Radio tile; no DJ, Your DJ or Mix buttons anywhere; an install that had Automix on opens into the plain player.

- [ ] **Step 1:** Write the docs and checklist.
- [ ] **Step 2:** Full runs: `npm run build -w shared`, `cd apps/mobile && npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 3: Commit** `"Docs: the phone app as a plain music player"`.
