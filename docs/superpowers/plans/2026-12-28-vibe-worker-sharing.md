# Vibe Worker, release B, part 1 "Sharing": who converts what Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The server knows how fast every computer and its line are, gives each film to whoever has most to spare, and takes it away again when that machine is too slow for it, in Basic mode too.

**Architecture:** The rule of the design's B4 is one pure module (`share.ts`). `placing.ts` puts the facts together for it: figures (`deviceSpeed.ts`, `workers/line.ts`), what is known of each helper (`workers/helpers.ts`) and what every device has to do (`gpuSelect.ts jobLoad`). A start asks once (`chooseMachine`) and hands the answer on; a film that is running asks again at a skip, when its machine is gone and when it is too slow. Where the rule isn't in use, the lists work as in 1.0.64.

**Tech Stack:** TypeScript (NodeNext, strict), Node 22, Fastify 5, node:sqlite, node:test, `ws`, the shipped FFmpeg 8.1.3 (Jellyfin build), React web app, Expo phone app, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-25-vibe-worker-design.md`, *B4*, the parts of *B1* and *B5* named in the tasks, *Texts, help and records* and *Tests* (approved by the owner on 2026-12-25). Read both; where they differ, the spec wins, except for the points under *Where this plan reads the spec more closely*.

**Not in this plan:** the app itself (setup, finding each other, pairing with a code, the pages on that PC, the icon, keeping awake, "in use" and battery, updates). It gets a plan of its own when this part is released: its interfaces are code then. This part works for computers that are paired by command.

**Baseline:** branch `claude/intelligent-volta-lo3byb` at `dd172571` = release 1.0.64. Line numbers are from there; find the name if a line has moved. Suites on that code (GitHub, Linux, 2026-12-27): server 4002 tests, 3986 pass, 16 skipped, 0 fail; web 523, 521 pass, 2 skipped; phone and TV app 755, all pass.

**Version:** the next free one after 1.0.64 when it goes out. Other work on this repository releases too: look at `main` first.

**Commands** (from the repository root unless said otherwise):

| What | Command |
|---|---|
| One server test | `cd server && node --disable-warning=ExperimentalWarning --import tsx --import ./test/setup.ts --test --test-timeout=90000 test/<file>` |
| Server types and whole suite | `npm run build -w shared && npx tsc --noEmit -p server && npm test` |
| One web test / whole web | `cd web && node --import tsx --test test/<file>` / `npm run build -w web && npm test -w web` |
| One app test / whole app | `cd apps/mobile && node --experimental-strip-types --no-warnings --import ./tests/ts-resolve.mjs --test tests/<file>` / `npm test && npx tsc --noEmit` there |
| Broken lines / browser test | `npm run build`, then `node scripts/worker-drops.mjs short` (Linux, about 6 minutes) / `node scripts/e2e-smoke.cjs`. Both run what lies in `server/dist`: without a new build they test the old code |
| Copy shared files | `node scripts/sync-types.mjs` (commit every copy it makes) |

Below, "server test `x`" means the first command with `test/x.test.ts`. "The task's tests" always means the new ones plus those `CODEMAP.md` lists under "change → retest" for the files touched. **Every task ends the same way**, so its last step only names the commit: the task's tests, the types and the whole suite of what was touched pass; `CODEMAP.md` knows the new files and tests; a new server test about films, workers or devices is on the Windows list (`.github/workflows/ci.yml:122`), where none may be skipped.

## Global Constraints

- Only additions to the database: the settings keys `workerComputers` (`{ format: 1, choices }`) and `deviceSpeeds` (`{ format: 1, … }`), optional fields in worker records and reports. Going back to 1.0.60–1.0.64 must stay possible: they ignore all of it. Nothing but workers paired by command is ever written to the key `transcodeWorkers`.
- Old and new work together. A 1.0.64 worker converts as today with the new server, and a new worker as today with a 1.0.64 server. What a worker doesn't say counts as unknown, never as zero. **A message or stored value that has been in a release is fixed**: later only additions.
- **Basic mode without a helper that may help and can be reached, and Advanced mode with a list and no worker, choose exactly as 1.0.64**: same machine, same codec, same steps when a film is too slow, same words. Two things differ there on purpose, as the design wants: films make room only for others on the same device (Task 5), and what counts towards the limit and who is never refused (Task 15). The same holds in every mode for whatever no worker could convert: Live TV, copied video, converted downloads, Play To, DLNA, films from an address and films with a text subtitle to draw in. For those *Automatic* means list order.
- These pass **unchanged**: `live-*`, `hls-continuity`, `livetv-*`, `converted-download`, `renderers`, `jellyfin-playback`, `perf`, `film-headers`, `film-start-again`, `film-cut-short`. A test that has to change is named in its task, with the reason.
- The rule's values *(start)*: comfortable **1.5**, enough **1.0**, enough on a processor above 1080p **1.3**, helper's card more than **1.25** times the server's, server keeps it with more than **twice** as much, near **1.25**, helper's network at least **1.5** in step 4 and **1.0** in step 5, a move at least **1.25** times what the film gets. Compare with a tolerance of 1e-9.
- Memory: **0.5 GB** for a film up to 1080p, **1.3 GB** for a source above 1080p, **2 GB** when the picture made is above 1080p; for helpers only, and only when their free memory is known.
- No figure yet: a processor 0.5 for each thread, 4 at most; a card 4. A missing network figure is left out, a missing free share is 1. The free share of this server is always 1.
- Choosing a machine and taking its place is one step **without an `await`** in between, up to `registerSession`. Whatever the rule asks is answered from memory, never by a question to a worker.
- A film that is playing is never refused, and never moves just to even things out.
- *(start)* values stand together in one exported object per module, so that a trial can change them in one place.
- Every choice and every move writes one debug line with the job's id, the device, what it has to spare and the reason, once (`noteChoice`, Task 16). The present lines keep their words: `scripts/worker-drops.mjs` counts by them.
- Every text a person sees exists in en, es, fr, it and ro, edited only in `shared/src/locales`, then synced, with real plural forms. Old wordings that older servers still send stay translatable. **A missing translation shows as English, and no present test fails.** So each task that adds texts lists its new keys in `server/test/i18n.test.ts` (new test *texts that must be in every catalogue*), where the key itself is looked up in es, fr, it and ro. Going through the translator proves nothing (L30).
- The repository is public: until the release is out, commits and the pull request say what is protected, not how it could be used.
- Multi-line edits go through a script file (L10). A pass on Linux proves nothing about Windows (L11). A check that could pass for the wrong reason gets a positive control (L30).

## Where this plan reads the spec more closely

Found while planning, by reading the code and by measuring; the owner sees this list with the plan.

1. **Two releases instead of one.** First this part, then the app. Today a film on a helper that is too slow has no way out, so the app must not come first; and when something goes wrong after an update, there is one suspect.
2. **Basic mode without a helper that can be reached stays as it is.** Taken literally the rule would also change a server that has only itself: a small card would hand its third film to the processor.
3. **The test pictures are made on each PC** at its first test (2 to 4 s, with a card 6 to 28 s more) instead of being shipped. Every download stays 13.5 MB smaller, and it works with any FFmpeg.
4. **What a film shows of its device's speed is divided by the number of conversions at work there**, not by the rule's shares. Measured: two different films side by side get about half each, whatever their size.
5. **A speed test waits for Vibe's own films** and is broken off when one begins. A test beside a film would read half.
6. **The server tests itself only when another computer could get films, or *Automatic* is chosen.** A server alone needs no figures.
7. **4K HDR made into a 4K picture needs 2 GB**, not 1.3 (1.83 GB measured with 4 cores). 720p from a 4K source counts × 1.2, not × 1.6; 1080p HDR × 0.55. HEVC against H.264 as the source is left out: 5 %, less than the test swings. A card that hasn't been measured counts 2 for sources above 1080p, not 4.
8. **With the other ways of balancing** a film that is too slow goes to the next entry of the list that has at least 1.0 to spare and 1.25 times what the film gets. The list still decides the order.
9. **"Already playing"** means: this device's film is being converted now, or was within the last 60 s, and it is the same title. A step from the original file to a smaller quality is a new conversion and can be refused, as today.
10. **With "Automatic" and no fallback to the CPU** a new film is refused when none of this server's entries has room (or the server is at its limit) and no other computer has 1.0 to spare. An entry of this server that has room takes it also with less, as step 5 of the rule says. When no entry's conditions fit, they are ignored, as today. When no computer of the list can be reached at all, this server's processor takes the film, as the design says.
11. **AV1 is treated like HEVC** in the rule about headers.
12. **The number of films at once** is the speed divided by 1.5, as on the design's setup page.
13. **Pause already works for workers paired by command**, from Admin. The rest of "being a good guest" (in use, battery, keeping awake) comes with the app; this server understands it already.
14. **A run is served only to the address its worker is connected from**, for workers at home that say they hold on to one address. Workers of 1.0.64 don't say so, and over the internet one computer can have several addresses: for both nothing changes.
15. **Every computer paired by command begins as "not chosen yet"**, also a new one, and its entries in the Advanced list are added by hand, as today. That a new computer gets its entries by itself comes with the app, where approving it is the choice.
16. **The free share counts as 1**: always for this server, for helpers until the app measures it.
17. **A prepared film** is made only where it would be comfortable, and needs room below the limit only when this server makes it. (Where the rule isn't in use: as today.)
18. **The memory rule** is for helpers only, and 1.3 GB holds for every source above 1080p, not only for HDR.
19. **At a skip a film that isn't comfortable goes only to a place that has more to spare** than its own, unless its machine takes no new films. A film that had to leave a better kind of machine goes back to one that is comfortable, also when it has less to spare there.
20. **An entry made for HEVC or AV1 alone** keeps that codec on a worker, also without a second computer that writes the same header: otherwise it would never get a film.

## Review Focus

Five cases the spec implies but doesn't spell out, most likely first. Each has a test in the task named.

1. **The server has just started, and no worker is connected yet.** Expected: the first film starts here at once, as in 1.0.64, and stays when the helpers come back (Task 13).
2. **Somebody changes the settings, *Use it* or the limit while films play.** Expected: running films stay where they are until a skip; only the next choice goes by the new settings (Task 17).
3. **A film whose file says little:** no height, no bitrate, no frame rate. Expected: it counts as a Full HD film, 20 Mbit/s for the unknown source plus what is made (its own bitrate, 9 when that is unknown too), never as nothing, and no figure becomes NaN or 0 (Tasks 2 and 13).
4. **Somebody zaps through titles.** Expected: each start frees the place of the one before, no device stays "full" of films that nobody watches (Task 25).
5. **A computer is removed while it converts and while it has a choice, figures and losses stored.** Expected: its films go on elsewhere, and nothing of it is left behind (Task 12).

## File structure

| File | Responsibility |
|---|---|
| `server/src/services/share.ts` (new) | Pure: B4's steps 2 to 5, a skip, a film that is too slow |
| `server/src/services/deviceSpeed.ts` (new) | A figure for every device and kind of film: from films, else from the test, else assumed |
| `server/src/services/speedTest.ts` (new) | One speed test: its pictures, its command, its end, what other programs used meanwhile |
| `server/src/services/placing.ts` (new) | The facts for the rule: from resolved entries, films, figures and lines to a `Question`, and back; the last choices |
| `server/src/services/conversionLimit.ts` (new) | What this server converts itself, and whether there is room below its limit |
| `server/src/services/workers/helpers.ts` (new) | What is known of each helper now: *Use it*, there or not, paused, lost often, free share and memory |
| `server/src/services/workers/line.ts` (new) | How fast the line to each helper is, and this server's own |
| `server/src/services/workers/tickets.ts` (new) | Tickets for one request, good once |
| `server/src/worker/guest.ts` (new) | What this computer says about itself; in this part: paused, free memory |
| `server/src/services/gpuSelect.ts` | Also: the devices of a report as entries, what each device has to do, the rule's order |
| `server/src/services/transcoder.ts` | `chooseMachine`; a running film asks anew; the new step "move" |
| `server/src/services/{keepUp,room,abr,playback,warmup,hwdetect}.ts` | As named in the tasks |
| `server/src/services/workers/{protocol,registry}.ts`, `routes/workers.ts`, `worker/{main,relay}.ts` | New messages, `goodbye` with a reason, one address |
| `shared/src/{computerLines,settingsPatch}.ts` (new), `shared/src/{types,i18n}.ts`, `shared/src/locales/*` | One way to say how a computer is doing; what a settings page sends; types, texts |
| `web/src/admin/{OtherComputers,ServerSettings,TranscodeTargets}.tsx`, `apps/mobile/src/admin/*`, `app/admin/transcoding.tsx` | *Other computers* in both modes, *Automatic* |

**Order.** As numbered. 1 to 6 stand alone. 7 to 12 make the facts, 13 to 16 choose by them, 17 to 20 let running films go by them, 21 to 25 keep the figures true, 26 to 30 show it. **15 never goes out without 14** (today only the server's limit holds back a worker without a limit of its own), and **26 to 30 go out together**. Never two builders at a time in one of these groups: `transcoder.ts`, `playback.ts`, `gpuSelect.ts`, `placing.ts`, `deviceSpeed.ts`, `hwdetect.ts` (2, 3, 5, 9 to 11, 13 to 20, 22 to 25) · `worker/*` (6, 7, 10, 11, 21, 22, 24, 28) · `registry.ts`, `routes/workers.ts`, `protocol.ts` (7, 8, 11, 12, 21 to 24, 27) · `shared/src/locales/*` with `i18n.test.ts` (3, 13, 18 to 20, 26 to 28) · the admin pages, their API files and `sync-types.mjs` (4, 8, 26 to 29) · the help (18 to 20, 30).

---

### Task 1: The rule as a pure function (B4, the steps, skips, a film that is too slow)

**Files:**
- Create: `server/src/services/share.ts`
- Test: `server/test/share.test.ts`

**Interfaces:**
- Produces:

```ts
export interface Work { speed: number; above1080: boolean }          // one film's work for the device it is on; speed: alone there, in times its playing speed
export interface DeviceNow {
  id: string; workerId: string | null /* null: this server's */; card: boolean; speed: number; free: number;
  films: readonly Work[] /* those that count there, without the asking one */; onlyWhenBusy?: boolean }
export interface Line { mbps: number | null /* the slower direction; null: not measured */; usedMbps: number }
export interface Question {
  film: { above1080: boolean; mbps: number /* to a helper and back */; playing?: boolean };
  devices: readonly DeviceNow[];                                     // what passes step 1, the server's limit left aside
  lines: ReadonlyMap<string, Line>; serverLine: Line;
  serverRoom: 'yes' | 'no' | 'ignore' }                              // room below the server's limit; 'ignore': a film that moves because it is too slow
export interface Place { id: string; toSpare: number; step: 3 | 4 | 5 }
export function toSpare(d: DeviceNow, q: Question): { all: number; network: number };
export function whoConverts(q: Question): Place | null;              // null: refused
export function inOrder(q: Question): Place[];                       // the first is the answer, the rest for when it fails at once
export interface Here { id: string; takesNew: boolean; movedAway: boolean; movesFreely: boolean }
export function atSkip(here: Here, q: Question): Place | null;       // null: it stays. q.devices has its own machine too
export function fasterPlace(hereId: string, now: number, q: Question): Place | null;   // now: how fast it gets on there
export const shareLimits = { comfortable: 1.5, enough: 1, enoughAbove1080: 1.3, helperCard: 1.25, serverKeeps: 2, near: 1.25, helperNetwork: 1.5, leastNetwork: 1, move: 1.25 };
```

**Decisions:** Steps 2 to 5 of the spec word for word, with these readings:
- Order inside a step: most to spare; with equal figures cards, helpers' processors, the server's processor; the server's card before a helper's; then the order of `devices`.
- `onlyWhenBusy`: first without them; when nobody of the others is comfortable, with them. From step 4 on they are like all others.
- Step 4: if the best of those that reach it is a helper's device or any card, that one. If it is the server's processor: the helper whose network is at least 1.5 and that has at least a 1.25th of the server's.
- Step 5: the helper needs more than 1.25 times the server's and a network of 1.0. With no device of the server's allowed: the best helper with at least 1.0, else refused; a film that is playing goes to the server's best device all the same, and without one to the best helper.
- `atSkip`: null for a film that can't move freely. A film that isn't comfortable goes only to a place that has more to spare than its own (not so when its machine takes no new films). A film that is comfortable stays, unless its machine takes no new films, or it was moved away from a better step and the new place is of a better kind (card, helper's processor, server's processor). Where its machine takes no new films, it goes only by steps 2 to 4.
- `fasterPlace`: only steps 3 and 4, at least 1.25 × `now`, never back to `hereId`.

- [ ] **Step 1: Write the failing tests.** Houses play films one after the other, each taking its place. Speeds: card 10, processor 4 cores 2.5, 8 cores 4.8; for 4K HDR × 0.34; limit 4; 19 Mbit/s for a film, lines at 1000. `A card 10.00` reads: device and what it had to spare; `*` = step 4, `°` = step 5.

| House | Expected, film by film |
|---|---|
| server 4 cores; A card + 4 cores; B 8 cores | A card 10.00, 5.00, 3.33, 2.50, 2.00, 1.67; B 4.80; A processor 2.50; B 2.40, 1.60; server 2.50; A card 1.43*, 1.25* |
| the same, A away | B 4.80, 2.40, 1.60; server 2.50; B 1.20*; server 1.25* |
| server card + 4 cores; helper 4 cores | server card 10.00, 5.00, 3.33, 2.50; helper 2.50, 1.25*; refused. Limit 8: server card also 2.00, 1.67 before helper 2.50, then server processor 2.50, server card 1.43* |
| two with 4 cores | helper 2.50; server 2.50; helper 1.25*; server 1.25*, 0.83°; helper 0.83°; server 0.63°; refused |
| server 4, helper 8 cores: 4K HDR, then two in Full HD | helper 1.63; server 2.50, 1.25* |
| one 4K HDR film, only 4 cores (server, two helpers) | server 0.85° |
| the first house without its card | B 4.80; A 2.50; B 2.40, 1.60; server 2.50; A 1.25*; B 1.20*; server 1.25* |
| the third house without its card | helper 2.50; server 2.50; helper 1.25*; server 1.25* |
| the first house with 6 films, A's card fails: placed again one by one | B 4.80; A processor 2.50; B 2.40, 1.60; server 2.50; A processor 1.25* |
| the third house with 6 films, the server's card fails | server 2.50, 1.25*, 0.83°; helper 0.83° |

  And: server card 10 against helper card 12.5 (server) and 12.6 (helper); server processor 5 against helper 2.5 (helper) and 5.1 (server); step 4, server's processor 1.30 and helper's 1.25: with the helper's network at 1.4 the server, at 1.6 the helper; both at 1.25 and the network at 1.4: the helper (equal figures, the order decides); a full server and a helper at 0.9: refused, the same film playing already: the server; a speed that is exactly 1.5, 1.3, 1.25 or 1 times n films reaches its limit for n = 2 to 12; a device with *Only when the server is busy* gets a film only when nobody else is comfortable. Skips: comfortable here with an idle card beside it stays; the same after `movedAway` goes back; at 1.25 with a comfortable card elsewhere goes; the same with one header stays; its PC takes no new films and nobody reaches 1.0: stays; 0.96 here and the server 0.83: stays; 1.25 on the server and a helper with 1.0: stays. Too slow at 0.85: a place with 1.0 isn't enough, one with 1.25 is; the server's limit doesn't count.
  2000 random houses with a fixed seed: a playing film is never refused when the server has a device; the same question asked again at the next skip gives the same device; no skip leads to less to spare than before, except where its machine takes no new films or `movedAway` holds; below the comfortable step a helper is never taken when a device of the server that does it well enough (step 4), or any in step 5, has more than 1.25 times as much.
- [ ] **Step 2: Run** server test `share`. Expected: FAIL, "Cannot find module".
- [ ] **Step 3: Implement** `share.ts`. All comparisons through `atLeast(a, b)` = `a >= b - 1e-9` and `moreThan`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `Sharing: the rule that says who converts a film`.

---

### Task 2: A figure for every kind of film (B4, *Other kinds*, *No figure yet*)

**Files:**
- Create: `server/src/services/deviceSpeed.ts`
- Modify: `shared/src/types.ts` (`HwMethodResult`), copies by sync
- Test: `server/test/device-speed.test.ts`

**Interfaces:**
- Uses: `WorkKind`, `SETTING_COSTS` (exported from `keepUp.ts:380` now), `ResolvedTarget`, `cleanSize`.
- Produces:

```ts
// shared/src/types.ts
export interface SpeedFigure { times: number; at: string; /** Other programs' share of the processor meanwhile, 0..1. */ others: number; cutShort?: true }
export interface HwSpeed { fullHd: SpeedFigure | null; hdr4k?: SpeedFigure | null }
// HwMethodResult: speed?: HwSpeed; cores?: number
// services/deviceSpeed.ts. From memory, at once, never 0 or NaN.
export interface FilmWork extends WorkKind { preset: string; fast: boolean /* over 30 pictures/s */; size: number /* cleanSize of the picture made; 1080 when unknown */; sourceKbps: number | null }
export type Device = Pick<ResolvedTarget, 'physicalKey' | 'hw' | 'workerId'> & Partial<Pick<ResolvedTarget, 'method'>>;   // hw: an Intel card has two methods under one key; method: an entry can still name a card that was replaced
export const speedFactors;                                                             // all of the numbers below (start)
export function workedOut(speed: HwSpeed | undefined, d: { processor: boolean; threads: number | null; toneMapsOnCard: boolean }, work: FilmWork): number;
export function filmSpeed(device: Device, work: FilmWork): number;                     // Task 23 puts what films have shown in front
```

**Decisions:** Processor, from `fullHd`: picture up to 720p × 1.6, from a source above 1080p × 1.2; 1080p HDR × 0.55; source above 1080p × 0.42, with HDR × 0.34; over 30 pictures/s × 0.5; source over 30 Mbit/s (80 above 1080p) × 0.8; picture above 1080p × 0.45. Preset: × `SETTING_COSTS.veryfast / SETTING_COSTS[preset]`; `superfast` and `ultrafast` × 1.4, for 4K HDR × 1.1. Card: source above 1080p with HDR → `hdr4k`; without HDR → `hdr4k`, or the larger of `hdr4k` and `fullHd` ÷ 4 when its tone mapping runs on the processor; everything else → `fullHd`; over 30 pictures/s × 0.5; the preset changes nothing. A measured `fullHd` without `hdr4k` → `fullHd` ÷ 4.
No figure at all: processor `min(4, 0.5 × threads)`, then × the factors; card 4, for sources above 1080p 2, × 0.5 over 30 pictures/s. (With 1.0 for those, 4K films would go to processors while the cards stand idle.) Threads from the report's `deviceName`, `/, (\d+) threads\)$/`; no match → 4. The report's `fps` is never used: it is a clean picture and reads six times too fast.

- [ ] **Step 1: Write the failing tests**, a table with one row for each factor alone and four combined: `fullHd` 2.4 → 1080p `veryfast` 2.40; 720p 3.84; 720p from 4K 1.21; 4K HDR 0.816; 4K HDR to 4K 0.367; 1080p HDR 1.32; 50 pictures/s 1.20; 40 Mbit/s 1.92; `superfast` 3.36; 4K HDR `superfast` 0.898. Card `{ fullHd: 10, hdr4k: 3 }` → 10, 4K HDR 3, 4K without HDR with tone mapping on the processor 3 (with `hdr4k` 2: 2.5). Without a figure: 8 threads 4.00, 4 threads 2.00, 64 threads 4.00, a name without threads 2.00; a card 4.00, 4K HDR 2.00, 4K without HDR 2.00, 4K HDR at 50 pictures/s 1.00. **Review Focus 3:** a film with `sourceHeight`, bitrate and frame rate unknown, and a figure of 0, -1, NaN or 1e9 in the report: the answer is finite and between 0.01 and 1000.
- [ ] **Step 2: Run** `device-speed`. Expected: FAIL.
- [ ] **Step 3: Implement**, `filmSpeed` looking its device up in `getDetectReport(false)` or `workerReport(workerId)` by `physicalKey` and `hw`.
- [ ] **Step 4: Run.** Expected: PASS. Sync the types.
- [ ] **Step 5: Commit** `Sharing: how fast a device is for a kind of film`.

---

### Task 3: The dashboard names the computer that converts (B1, *In Admin*)

**Files:**
- Modify: `server/src/services/transcoder.ts` (`TranscodeInfo` 247, `run` 1387–1389), `server/src/services/sessionDetails.ts` (190–195), `shared/src/i18n.ts` (`FILM_NOTES` 135), `shared/src/locales/*`
- Test: `server/test/remote-workers.test.ts`, `server/test/i18n.test.ts`

**Interfaces:**
- Produces: `TranscodeInfo.computer?: string` (a worker's name, in every mode; absent for this server); the note `Converted by <name>`, key `admin.sessionText.convertedBy` ("Converted by {computer}").

**Decisions:** `target` stays as it is: it holds the entry's name and is only there in Advanced mode. When `target` already begins with the computer's name, the note still comes: it is the same line in every mode. `changed` in `run` also looks at `computer`, so the dashboard hears of a move at once. The note is written in `sessionDetails.ts`, not in `filmNotes`.

- [ ] **Step 1: Write the failing tests:** "a film on a worker: the session says which computer converts it" (`info.computer === 'Garage'`, the details hold `Converted by Garage`; after it moves here the note is gone); in `i18n.test.ts` the sweep "every note …" gets `Converted by Garage PC` and a name with a colon and a slash.
- [ ] **Step 2: Run** both. Expected: FAIL.
- [ ] **Step 3: Implement.** Texts in five languages, sync.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `Dashboard: which computer converts a film`.

---

### Task 4: The settings pages save only what was changed on them

**Files:**
- Create: `shared/src/settingsPatch.ts` (`topLevelPatch`, `sameValue`, `isDirty`, moved out of `apps/mobile/src/admin/form.ts`, which hands them on from its copy), `web/test/settingsDraft.test.ts`
- Modify: `scripts/sync-types.mjs`, `apps/mobile/src/admin/form.ts`, `apps/mobile/src/admin/useSettingsForm.ts` (31), `web/src/admin/ServerSettings.tsx` (`save` 134–149, and where `setS` is first called), `web/src/api/endpoints.ts` (`saveSettings` 420 goes, `saveSettingsPatch` 427 stays)

**Interfaces:**
- Produces: `settingsToSave<T extends { transcoding: object }>(loaded: T, draft: T): Partial<T>`: the changed top-level parts; of `transcoding` only its changed keys (one cast inside). The file imports nothing, because it is copied as it is.

**Decisions:** The web page keeps what it loaded beside its draft. `updateSettings` already lays a part of `transcoding` over what is stored (`settings.ts:375`), and a missing or masked secret is kept. After a save, both are what the server answered. So what another page, the phone or the server itself changed meanwhile isn't undone. The phone app does the same; `topLevelPatch` stays as it is for `isDirty` and its test. Nothing changes for the person.

- [ ] **Step 1: Write the failing test:** loaded settings, one key of `transcoding` changed on the page (`maxConcurrent`), meanwhile `transcoding.targets` and `updates.autoInstall` changed at the server: what is sent is exactly `{ transcoding: { maxConcurrent: 6 } }`; nothing changed: `{}` and no request; a changed list is sent whole; a masked secret that was left alone isn't sent. The phone's `admin-form.test.mjs` passes unchanged.
- [ ] **Step 2: Run** `settingsDraft`. Expected: FAIL.
- [ ] **Step 3: Implement.** Step 4: **Run** the web and app suites, and the browser test. Expected: PASS.
- [ ] **Step 5: Commit** `Settings: Save sends only what was changed on the page`.

---

### Task 5: Making room goes by device (B4, last sentence of *A film moves only*)

**Files:**
- Modify: `server/src/services/transcoder.ts` (`roomView` 3450), `server/src/services/room.ts` (comments 1–9 and 74–77), `docs/PLAYBACK.md` (171), `docs/PERFORMANCE.md` (234), `docs/REMOTE_TRANSCODING.md` (189)
- Test: `server/test/room-jobs.test.ts` (465)

**Decisions:** `RoomView.machine` = `this.device` (the `physicalKey`). Films on two cards of one PC, or on a card and the processor, no longer hold each other. NVIDIA's common limit (`limitKey`) has nothing to do with it: that counts places, this is about speed.

- [ ] **Step 1: Write the failing tests** in `room-jobs`: "a film on a card isn't held for one on the processor of the same computer" (a new film on the processor asks, the card's film with 60 s in hand goes on); the present test at 465 gets a third film on the same worker's other device. Changed on purpose: the test at 202 ("a graphics card that fails after a few seconds of work"): the film that asks for room runs on the card too, otherwise nobody is held any more.
- [ ] **Step 2: Run.** Expected: FAIL, the card's film stands still.
- [ ] **Step 3: Implement.** Step 4: **Run** `room`, `room-jobs`, `room-converter`. Expected: PASS.
- [ ] **Step 5: Commit** `Making room: only films on the same device make room for each other`.

---

### Task 6: Converters on a helper give way to the person there (B5, first point)

**Files:**
- Modify: `server/src/util/lowPriority.ts`, `server/src/worker/main.ts` (`startJob` 189–, after 207; the program's start)
- Test: `server/test/worker-socket.test.ts`

**Interfaces:**
- Produces: `belowNormal<T extends ChildProcess>(p: T): T`.

**Decisions:** Priority 10 (`below normal` on Windows) for converters of a worker, never raised: one that starts with 15 keeps 15. The server's own films, live TV and the yes/no hardware tests stay as they are. On Windows the worker's program raises itself to normal when it was started below that (a scheduled task without a priority does that), so that a busy PC doesn't make it look lost. A process that is gone already does no harm.

- [ ] **Step 1: Write the failing test** "a worker's converter gives way to other programs, the worker itself doesn't": `os.getPriority(pid)` of the fake converter is 10, the worker's own 0; on Linux and Windows. A second one: started with `nice -n 15` (Linux only, with a check on Windows for the raise instead of a skip), the converter has 15.
- [ ] **Step 2: Run** `worker-socket`. Expected: FAIL, 0.
- [ ] **Step 3: Implement.** Step 4: **Run.** Expected: PASS.
- [ ] **Step 5: Commit** `Worker: its converters run below normal priority`.

---

### Task 7: A worker says how it is, can be paused, and keeps to one address (B5 *Pause*, ground for the app)

**Files:**
- Create: `server/src/worker/guest.ts`
- Modify: `server/src/worker/main.ts` (`onMessage` 320, `connect` 372–, the hello 456, `stop` 471), `server/src/worker/relay.ts` (`Shared` 94–108, `Relay.newLine` 583), `server/src/services/workers/protocol.ts`
- Test: `server/test/worker-socket.test.ts`, `server/test/worker-relay.test.ts`

**Interfaces:**
- Produces:

```ts
// protocol.ts
export interface GuestState { paused: boolean; battery: boolean; inUse: boolean; onlyWhenUnused: boolean; fullScreen: boolean;
  free: number | null /* 0..1: what other programs leave of the processor */; freeMemory: number | null /* bytes */ }
// hello: guest?: GuestState; oneAddress?: true          worker → server: { type: 'guest'; guest: GuestState }
// { type: 'goodbye'; why?: 'sleep' | 'shutdown' | 'update' | 'stop' }        server → worker: { type: 'pause'; on: boolean }
// worker/guest.ts
export class Guest { constructor(tell: (g: GuestState) => void); readonly state: GuestState; paused: boolean /* kept in the worker's own settings, setKv 'workerPaused' */; close(): void }
// relay.ts
newLine(address: string | null, from?: string | null): void;     // from: this computer's address of that line; requests go out from it. null keeps the last of both
```

**Decisions:** This worker program knows two of these things: `paused`, and `freeMemory` (`os.freemem()`, looked at every 30 s, told when it changed by a quarter; on macOS null, where it leaves out what the system would give back at once). `free` is null, the others false: the app will fill them. A change of `free` or `freeMemory` goes out at most every 5 s, every other change at once. `pause` from the server is kept over a restart, and the answer is the next `guest`. `stop` says `why: 'stop'`. The relay remembers the line's own address (`sock.localAddress` at `upgrade`) and sends each request from it (`localAddress` of `http.request`); the hello says `oneAddress: true` for that. When that address is gone (`EADDRNOTAVAIL`), the request goes out without it, and the next line brings a new one. Timers are `unref`'d. What the command does and says to the outside stays as it is.
Not here, because nothing uses it yet: the worker as a program inside another one, leaving before sleep, another way to say hello. That comes with the app's plan.

- [ ] **Step 1: Write the failing tests** in `worker-socket` (words over its IPC as today): "`pause` is kept over a restart of the worker, and the next hello says it"; "paused goes out at once, free memory at most every 5 s"; "an older server: `guest`, `oneAddress` and `why` do no harm" (the stand-in server without `runs`); "Ctrl+C says why". In `worker-relay`: "requests go out from the address of the control line" (127.0.0.1 and 127.0.0.2; on Windows both are there too), "an address that is gone". Its present tests, which call `newLine(address)` and `newLine(null)`, stay unchanged.
- [ ] **Step 2: Run** both. Expected: FAIL.
- [ ] **Step 3: Implement.** Step 4: **Run** `worker-socket`, `worker-relay`, `remote-workers`, and `worker-drops` `short`. Expected: PASS.
- [ ] **Step 5: Commit** `Worker: says whether it is paused, and keeps to the address of its line`.

---

### Task 8: The server hears what a helper says about its PC (B5; B1 *In Admin*)

**Files:**
- Modify: `server/src/services/workers/registry.ts` (`helloOf` 183, `Connection` 44, `WorkerRecord` 34, `lineGone` 204, `onWorkerMessage` 257, `info`), `server/src/routes/workers.ts` (`PATCH` 262), `shared/src/types.ts` (`TranscodeWorkerInfo`), `web/src/api/endpoints.ts`, `apps/mobile/src/api/admin.ts`
- Test: `server/test/remote-workers.test.ts`

**Interfaces:**
- Uses: `GuestState`, `goodbye.why`, `pause` (Task 7).
- Produces: `workerGuest(id): GuestState | null` (null: not connected, or it doesn't say); `pauseWorker(id, on: boolean): boolean` (false: not connected, or a worker that can't be paused); `workerOneAddress(id): boolean`; `onWorkerChange(fn: () => void): () => void` (connected, gone, guest changed); `WorkerRecord.gone?: { why: 'sleep' | 'shutdown' | 'update' | 'stop' | null; at: string }`; `TranscodeWorkerInfo.gone?` the same and `.paused?: boolean` (as it last said, also while it is away; absent: it can't be paused); `PATCH /admin/workers/:id { name?: string; paused?: boolean }`.

**Decisions:** Field by field, whatever comes: booleans only when `true`, `free` between 0 and 1, `freeMemory` a finite number ≥ 0, else null. Whoever pauses last counts, on the PC or in Admin; the worker keeps it. `pauseWorker` also writes `paused` into what this server knows of the worker, so it counts at once and the PATCH answers with it; the worker's next `guest` has the last word. **A PATCH without `name` changes no name** (today it makes the name "Worker"). Pausing needs `requireAdmin`, like rename; 409 `worker_offline` when it isn't there, 409 `worker_too_old` for one that sends no `guest`.

- [ ] **Step 1: Write the failing tests:** "odd values in `guest`" (a string for `paused`, `free` 7, `freeMemory` NaN, no object at all, 1000 extra fields); "a hello without `guest`: nothing is known, and it takes films"; "`gone` says why and when, also after a restart of the server, and goes when it is back"; "PATCH `{ paused: true }`: the answer says `paused: true`, the name stays, and the next film doesn't go there, before the worker has answered"; "the worker's own word comes last"; an older worker: 409 `worker_too_old`; a viewer: 403.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Step 4: **Run** `remote-workers`, `worker-socket`, `security-audit`. Expected: PASS.
- [ ] **Step 5: Commit** `Workers: paused, and why one is gone`.

---

### Task 9: Who has what to do, and a moving film takes its place at once (B4, *To spare*)

**Files:**
- Modify: `server/src/services/gpuSelect.ts` (`RunningJob` 303, `jobLoad` 307, `otherConversion` 324, `conversionsOn` 336), `server/src/services/transcoder.ts` (`run` 1391, `lookAtMachine` 2914–2963), `server/src/services/playback.ts` (the film's bitrate into `TranscodeOptions`), `server/src/routes/playback.ts` (238), `server/src/routes/renderers.ts` (167), `server/src/services/abr.ts`
- Test: `server/test/gpu-select.test.ts`, `server/test/film-away-job.test.ts` (462, changed on purpose)

**Interfaces:**
- Uses: `FilmWork` (Task 2).
- Produces:

```ts
// gpuSelect.ts. RunningJob gets: workerId: string | null; work?: FilmWork; wanted?: () => boolean; mbps?: number
/** Whose work is left out: all qualities of this film, jobs that end with this start, sessions that it replaces. */
export interface Leaving { film?: object; ending?: (jobId: string) => boolean; sessions?: Set<string> }
export function worksOn(physicalKey: string, leaving?: Leaving): FilmWork[];              // each conversion that counts there by B4
export function mbpsOf(workerId: string | null, leaving?: Leaving): number;               // what the films of one helper need on its line; null: of all helpers
export function otherConversion(physicalKey: string, atWork: () => boolean, work?: FilmWork): () => void;
// transcoder.ts
export function filmWork(o: TranscodeOptions, e: ResolvedTarget, faster?: boolean): FilmWork;
export function filmMbps(o: TranscodeOptions): number;                                    // source + made; unknown source 20 (1080p) or 60 (above)
// TranscodeOptions: sourceKbps?: number | null
```

**Decisions:** Counts: every job whose quality is `wanted` and that isn't only prepared, also while it is paused, far ahead, held or between two runs; two qualities of a film count twice. Doesn't count: prepared ones, left qualities, the ones in `leaving`. It goes by device (`physicalKey`), so a card that stands in the list twice is one device. `filmWork`'s preset is the one with which the command would be built: the entry's profile (`profileSetsPreset`), the film's own, the faster one. `conversionsOn` stays as it is for `speedMemory`. What is made: the job's own bitrate for its codec, else 9 Mbit/s up to 1080p, 20 above.
**The place after a move:** `lookAtMachine` no longer gives the place away until the next run; right after `moveTo` the job stands in `jobLoad` with its new device (`takePlace()`, used by `run` too). So the films of a lost helper, looked at one after the other, see each other. Before the first run on the new machine `info` is still the old one's, so after a move `takePlace` goes by the new entry alone (`entryId`, `physicalKey`, `limitKey` of `this.entry`), not by `device` or `onCpuHere`. A film whose machine can't go on and that has none yet still holds no place. Where a film of a list goes on isn't changed here: the next entry takes it also when it is full, as in 1.0.64 (Tasks 14 and 17).

- [ ] **Step 1: Write the failing tests.** `gpu-select`: `worksOn` for two entries on one card, a prepared job, a left quality, `leaving` by film and by ending job; `mbpsOf`. `film-away-job`: the test at 462 becomes "a film that moves while it has plenty takes its new place at once" (`places()` is `[0, 1]` right after the goodbye, and stays so when its next run begins); new: "three films of a lost worker with 60 s in hand: right after the goodbye all three stand at their next machine, and the list for a new film counts them"; "from a helper's processor to a card here: the place is the card's at once".
- [ ] **Step 2: Run** both. Expected: FAIL.
- [ ] **Step 3: Implement.** Step 4: **Run** them with `film-start-again`, `room-jobs`, `keep-up-memory`, `instant-play`. Expected: PASS, those four unchanged.
- [ ] **Step 5: Commit** `Conversions: what every device has to do, and a film that moves takes its place at once`.

---

### Task 10: One speed test (B4, *Speed*)

**Files:**
- Create: `server/src/services/speedTest.ts` (imports neither `transcoder.ts` nor `hwdetect.ts`: both use it)
- Modify: `server/src/services/pauseControl.ts` (the word `no-speed`), `server/src/services/transcoder.ts` (`run` 1370, where a converter is started on this computer) and `server/src/worker/main.ts` (`startJob` 189): one call each, and one where a paused converter of this computer goes on (`pauseControl.ts`; not for a worker's run on the server)
- Test: `server/test/speed-test.test.ts`, `server/test/pause-control.test.ts` (49–54, changed on purpose: the new field `speeds: true`), `scripts/windows-converter-check.mjs` (a new check)

**Interfaces:**
- Uses: `belowNormal` (Task 6), `SpeedFigure` (Task 2).
- Produces:

```ts
export const speedTiming = { film: 10, leastMs: 5000, mostMs: 15_000, endMs: 3000 };
/** The computer's processor time so far, all threads together, in ms; tests put their own in. */
export const cpuTimes = { busy: (): number => …, threads: (): number => … };
/** The picture for a test, made once on this computer: a list for ffmpeg's `concat` reader. null: this ffmpeg can't make it. */
export function speedPicture(kind: 'fullHd' | 'hdr4k', o?: { below?: boolean; stop?: AbortSignal }): Promise<string | null>;
export function runSpeed(args: string[], o?: { below?: boolean; stop?: AbortSignal }): Promise<{ figure: SpeedFigure | null; ended: 'ok' | 'failed' | 'stopped' | 'stillThere'; stderr: string; maxMb: number | null }>;
/** A film's conversion begins on this computer, or one that stood still goes on: a test that is running, or the making of its picture, ends without a figure. */
export function conversionBegins(): void;
```

**Decisions:** Pictures, 48 at 24 per second, one key picture, into `<cacheDir>/hwdetect/speed-fullhd-1.mp4` and `speed-4khdr-1.mp4` (the number goes up with the recipe): Full HD `testsrc2,noise=alls=8:allf=t`, libx264 `faster`, 8 bit, 10 Mbit/s; 4K HDR `testsrc2,noise=alls=16:allf=t,setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc`, libx265 `ultrafast`, 10 bit, 40 Mbit/s. Written beside and renamed; a half-made one goes, and that isn't `null`. Repeated by a list that names the file 200 times (`-f concat`, a plain name beside the list), **not** by `-stream_loop`: FFmpeg then ends and resets the decoder every 2 s.
One run without `-t`; `q` on its input once the film has reached 10 s and the clock 5 s, or the clock 15 s; ended hard 3 s later. Figure = film ÷ clock at the last `-progress` line before `q`, the start included; `cutShort` when it ended by the clock. `others` = (`cpuTimes.busy()` − FFmpeg's own `utime`+`stime` of `-benchmark` − this process's own) ÷ (clock × threads), between 0 and 1; ended hard, so without FFmpeg's word: 0. The input stays open. `below`: at the priority of a worker's films.

- [ ] **Step 1: Write the failing tests** with short times and a small picture: "it ends with `q` and gives its figure"; "one that ignores `q` is ended hard, and still has its figure"; "a slow one stops at its time, `cutShort`; a fast one goes on until the least"; "`others` from made-up times: 0 when only FFmpeg and this process were busy, 0.25 when one of four threads was, never below 0 or above 1" (no real load: other test files run beside this one); "`conversionBegins` breaks off a test and a picture, no figure"; "a converter that stood still goes on during a test: the test is over, no figure" (without this the figure would be about half: measured 1.37 instead of 2.42); "a program that can't be ended: `stillThere`"; "the picture is made once, and again when half of it is there"; "an ffmpeg without libx265: null for `hdr4k`".
- [ ] **Step 2: Run** `speed-test`. Expected: FAIL.
- [ ] **Step 3: Implement.** On Windows the new check makes both pictures with the shipped converter, runs the Full HD list alone and beside a busy loop, and prints size, seconds, figure and others.
- [ ] **Step 4: Run** with `pause-control`. Expected: PASS. By hand once with the shipped converter: the Full HD figure of three runs lies within ±10 %, and within 10 % of a 30 s film made with the same recipe. Both go into the task's report.
- [ ] **Step 5: Commit** `Hardware test: how fast a device converts a noisy picture`.

---

### Task 11: The figures in every hardware report (B4, *Speed*; B1, the processor's cores)

**Files:**
- Modify: `server/src/services/hwdetect.ts` (`windowsQuestion` 214, `parseWindowsAdapters`, the queue 712–760, `watchHardware` 805, `lookAtCards` 841, `testOn`/`stuckOn`/`givenUp` 440–478), `server/src/services/workers/registry.ts` (`normaliseReport` 298, `resultsByDevice` 342), `server/src/index.ts`, `server/src/worker/main.ts`
- Test: `server/test/hardware-test.test.ts`, `server/test/remote-workers.test.ts`, `server/test/worker-socket.test.ts`

**Interfaces:**
- Uses: Task 10; `HwSpeed` (Task 2).
- Produces: `measureSpeeds(o: { idle: () => boolean; wanted: () => boolean; below: boolean }): () => void` (answers what ends it); `measureAgain(devices?: string[]): void` (physical keys without the computer's part; for Task 24); `speedTestRunning(): boolean` (for Task 22); every method that works carries `speed` once measured; the processor's method `cores`.

**Decisions:** A step of its own after the yes/no tests: processor first (Full HD), then each card that works (Full HD; 4K HDR to 4K, only when it has a tone-mapping path). Each single test is a turn of its own in the queue, so a card that is set aside is still asked within its 60 s. It starts only when `idle()` (no conversion at work on this computer) and `wanted()`, looked at every minute; a worker always wants, the server gets its real answer in Task 13, until then `() => false`. Not `detecting`: Admin doesn't say "testing hardware" for it. No `method.note`.
**The command,** built with `buildVideoPipeline`, `encoderArgs`, `rateArgs` and `keyframeArgs(4, 24)`, the same on every computer: H.264, `veryfast` whatever the setting (Task 2 works out the others), no sound, `-f null -`. Full HD: 1080p from 1080p, 8000 kbit/s. 4K HDR: 2160p from 2160p, 20000 kbit/s, tone mapping by the method's `toneMapping.path`. Decoded by the card if its `decode` test (4K HDR: `tenBit`) passed, else by the processor; `lowPower` as its H.264 test found. Threads 0 on a worker, the setting *Threads* on the server. **Not `testArgs`:** that makes 720p at 4000 kbit/s and reads 1.5 times too fast.
**When it doesn't work:** each test on a card asks `stuckOn(card)` first and is left out while something is stuck there; `stillThere` goes into `givenUp`, as in `testOn`. A failed test stores `null` and one line in the log, and isn't tried again before the device has a new result, `measureAgain` names it or the program starts anew; `works` stays. NVIDIA without a free place, and a test that was broken off: nothing is stored, again at the next look.
**Storing:** into the report that is stored at that moment, inside its turn, by `setDetectReport(report, [])` (with the empty list nothing is forgotten; without it what films have shown on *every* device goes), then the `stored` listeners hear of it; `ranAt`, `incomplete` and `part` stay. A worker posts its report after each figure (one at a time, only the newest: as today). A figure with `others` above 0.1 is measured again after 10 minutes, then hourly, until one is below; the higher one counts meanwhile. A new result of a device takes the old `speed` over until the new one is there, unless its driver changed. **The report's version `v: 5` stays**, or every server tests everything again at the update.
Another processor than in the last report (its `deviceName`): the device `cpu` is tested and measured anew; a last report without a processor or without its name says nothing. The comparison stands in `lookAtCards` and `runDetection`; `compareCards` keeps its form.
`cores` is written together with the processor's figure. Windows: a line `cores|<n>` (all sockets together) asked last in the present question and in a `try { } catch { }` of its own, so that it can't cost the answer about the cards; `parseWindowsAdapters` leaves that line out. Linux: distinct `physical id`/`core id` in `/proc/cpuinfo`. Unknown: left out.
`normaliseReport` lets `speed` and `cores` through, checked (`times` 0.01–1000, `at` a text, `others` 0–1, `cores` a whole number 1–1024). `resultsByDevice` leaves `speed` and `cores` out, as `driverVersion`: a new figure is no new result and forgets nothing, also the first one, which brings `cores`.

- [ ] **Step 1: Write the failing tests:** `hardware-test`: what is tried is unchanged (all present comparisons stay); the arguments of both tests; the order processor, card, card 4K; none while a film runs, again when it is over; again after 10 minutes when others used a fifth; a failed one isn't tried every minute; a stuck one keeps the next away from that card; no free place: later, no blame; a new figure of this server's processor forgets nothing that films have shown, here or on a worker; another processor; the figure stays while a card is tested again; a report without `cores` gets it with the first figure; the cards keep their numbers with the line `cores|6`; `wanted()` false: nothing runs. `remote-workers`: odd figures (NaN, -1, 1e9, a text) are left out; a new figure forgets nothing (positive control: another result does). `worker-socket`: the report with the figures comes after the first one; a server without `partReports` gets one report, as today. The worker programs of the other tests get the word `no-speed`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Step 4: **Run** these three with `hwdetect-tools`, `cards-aside`, `hwaccel`. Expected: PASS, the last three unchanged.
- [ ] **Step 5: Commit** `Hardware reports say how fast each device is`.

---

### Task 12: What is known of each helper (B4, step 1 and *Only when the server is busy*)

**Files:**
- Create: `server/src/services/workers/helpers.ts`
- Modify: `server/src/services/workers/registry.ts` (`detach` 243, `deleteWorker`, `info`), `server/src/routes/workers.ts` (`PATCH`), `shared/src/types.ts`
- Test: `server/test/worker-helpers.test.ts`

**Interfaces:**
- Uses: `workerGuest`, `onWorkerChange` (Task 8).
- Produces:

```ts
export type UseIt = 'auto' | 'busy' | 'never';                        // shared/src/types.ts
export function useOf(id: string): UseIt | null;                      // null: not chosen yet
export function setUse(id: string, use: UseIt): boolean;              // false: no such computer. KV 'workerComputers' = { format: 1, choices: Record<id, { use: UseIt }> }
export interface HelperNow { use: UseIt | null; reachable: boolean; takesNew: boolean; onlyWhenBusy: 'lostOften' | 'fullScreen' | 'chosen' | null /* in this order */;
  free: number /* 1: unknown */; freeMemory: number | null }
export function helperNow(id: string): HelperNow;
export function helpers(): string[];                                  // for Basic: chosen 'auto' or 'busy', and reachable
export function onHelperChange(fn: () => void): () => void;           // any of it has changed, but for free share and memory
export function noteLoss(id: string): void;
export const lossLimits = { times: 3, withinMs: 3_600_000, untilMs: 3_600_000 };
// TranscodeWorkerInfo: use?: UseIt | null; last?: 'lostOften' | 'fullScreen' | null; PATCH … { use?: UseIt }
```

**Decisions:** `takesNew`: reachable, not paused, not on battery, not in use while its switch is on. *Never* isn't in there, but every way of balancing leaves such a computer out (Tasks 13 and 14). A loss is a line that broke without a goodbye (`detach` when it isn't leaving, a line cut for silence, one that was replaced); three within 60 minutes count until 60 minutes have gone by without one; in memory only. A restart of the server is no loss. `deleteWorker` takes choice, losses, figures and line with it. An unknown value in the stored choices counts as not chosen. `helpers.ts` and `registry.ts` import each other: neither calls the other while the modules load.

- [ ] **Step 1: Write the failing tests** with a clock: "not chosen yet, then Automatically, kept over a restart"; "three losses within an hour, then an hour without one"; "a goodbye is no loss"; "paused, on battery, in use with and without the switch" (each alone); "set to *busy* and lost often: it says lost often"; "`helpers()`: one that isn't there isn't in it, also while a film still counts there"; "`onHelperChange` once for each change, not for free memory"; "PATCH `{ use: 'auto' }` leaves the name"; **Review Focus 5:** "a computer that is removed leaves nothing behind" (its film moves, the stored row, losses and choices are gone; paired again it is a new one). `security-audit`: the new field needs an admin.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Step 4: **Run** with `remote-workers`, `worker-socket`. Expected: PASS.
- [ ] **Step 5: Commit** `Workers: whether and when each one is to help`.

---

### Task 13: The facts for the rule (B4, step 1, *Codec*, *Advanced mode*)

**Files:**
- Create: `server/src/services/placing.ts`
- Modify: `server/src/services/gpuSelect.ts` (`configuredTargets` 104, `ableTo` 435, `buildChain` 382, `ChainDeps` 351), `server/src/services/transcoder.ts` (`buildArgs` 626, `deviceFacts` 739, `chainFacts` 750), `server/src/services/hwdetect.ts` (exports `PRIORITY` 344), `server/src/index.ts` (`wanted` of `measureSpeeds`), `shared/src/types.ts` (`TranscodeBalancing`), `shared/src/locales/*` (`admin.targets.balancing.automatic` and `.hint`, texts in Task 26: without them the web build fails), `server/src/services/settings.ts` (607)
- Test: `server/test/placing.test.ts`, `server/test/gpu-select.test.ts`

**Interfaces:**
- Uses: `share.ts` (1), `filmSpeed` (2), `worksOn`, `mbpsOf`, `filmWork`, `filmMbps`, `Leaving` (9), `helperNow`, `helpers` (12). Until Task 22 the lines are `null`.
- Produces:

```ts
// gpuSelect.ts
export function devicesOf(report: HwDetectReport | null, workerId: string | null): TranscodeTarget[];   // the processor and each card that passed, one method per card (PRIORITY); ids `<workerId ?? 'local'>:<method id>`
// ChainDeps: byRule?: (offered: ResolvedTarget[]) => ResolvedTarget[]      best first; [] = nobody takes it. Handed over only for a film that a worker could convert
// buildChain(...) answers also `refused: boolean`: every device that could convert a new film has no room, too little memory, or takes no films just now
// TranscodeBalancing: 'automatic'
// placing.ts
export const usesRule = (t: Transcoding): boolean;                        // Advanced with 'automatic'; Basic while helpers() isn't empty
export const figuresMatter = (t: Transcoding): boolean;                   // 'automatic', or some computer set to 'auto' or 'busy', or an enabled entry of a worker in the list in use
export interface FilmFacts { opts: TranscodeOptions; leaving?: Leaving; playing?: boolean; room: Question['serverRoom'] }
export function question(offered: ResolvedTarget[], f: FilmFacts): Question;
export function inRuleOrder(offered: ResolvedTarget[], f: FilmFacts): { entry: ResolvedTarget; place: Place }[];
export const memoryNeeds = { base: 0.5e9, above1080: 1.3e9, large: 2e9, justTakenMs: 60_000 };
```

**Decisions:** What stands for choice. Basic: this server's method as today, its processor, and `devicesOf` of every computer in `helpers()`. *Automatic*: the enabled entries, without those of a computer set to *Never*, plus this server's processor while *CPU fallback* is on. For both, step 1: `hasRoom`, `leftOut`, `decodeFails`, conditions (Advanced), `takesNew`, `onlyWhenBusy`, enough memory. `free`: 1 for a card and for this server, else `helperNow().free`. A worker's report is read once for one question, not once for each device.
**For whom:** `byRule` is there only for a film that a worker could convert (`isFilm` and `remoteEligible`). Everything else is ordered as in 1.0.64 and never sees a helper; *Automatic* is list order for it.
**Nobody left:**
- What this film avoids is left out only while somebody else takes it: when the rule finds nobody, it is asked once more with those devices in it, never with one that is set aside. (Where it was only too slow, and where it has failed since its last finished part: Task 17.)
- The entry that wrote the header which the player has (`wroteHeader`) is always offered as long as it is there and not set aside: also without a free place, with too little memory, paused or above the limit; and it is in the answer even if the rule gives it to nobody.
- When no entry's conditions fit, conditions are left aside once, as today.
- When no computer of an enabled entry can be reached and this server has no entry, its processor takes the film, also with *CPU fallback* off. A film that is playing goes there whenever nobody else takes it. The callers of `refused` come in Task 16; until then `buildChain` puts this server's processor in, as today.

**Memory:** from a helper's free memory the needs of the films that got their place there in the last 60 s are taken off first (`RunningJob.since`, set when the film comes to that device, not with each run there): the helper can't have told of them yet.
**Codec, for a worker's entry in every mode, lists too:** when a film's form is settled, HEVC or AV1 only when the film gets a header with each part that the player can take (`HEVC_HEADER_PER_PART` is false, so for HEVC never yet), or when another computer that can be reached, this server included, has the same encoder and the same FFmpeg version on a device that stands for choice for this film (so not one set to *Never* or not chosen yet, none that isn't in the list, none whose conditions leave the film out; whether it has room, is paused or set aside just now doesn't matter); else H.264. An entry whose conditions leave H.264 out (`noH264`) keeps its codec. **Once the form is settled the film keeps its codec** on every device that makes it, also when the other computer has gone: H.264 with one header would move no more freely, and its player has been told the other codec.
A command for a worker gets `threads: 0`: the setting *Threads* is about this server's processor. The server's `wanted` from Task 11 becomes `figuresMatter`, with the settings of now. Nothing on a page sets `'automatic'` before Task 26; an older server reads it as list order.

- [ ] **Step 1: Write the failing tests.** `placing`: the first three houses of Task 1 through real reports and `jobLoad`, so that the way from entries to the rule and back is tested; the same card in the list twice counts its films once; `null` figures and lines; nothing measured, a card and 8 threads on both computers: a 4K HDR film goes to the server's card; memory: 4 GB, 1 GB and unknown, for 1080p, 4K HDR and a 4K picture; 2 GB free and two 4K HDR films at the same moment: only one goes there. `gpu-select`: Basic with no helper, with one *not chosen yet*, *Never*, *Automatically* and away: only the fourth, while it is there, uses the rule (**Review Focus 1:** none connected: the chain is exactly today's); a paused helper gets nothing; HEVC on a helper without a twin becomes H.264, with a twin it stays, with an FFmpeg of another version not, an entry for HEVC alone keeps it; `leftOut`, NVIDIA's 12 and an entry's own limit hold under the rule; live TV, a remux, an address: this server's devices only; Basic with a helper, a small card, three films with text subtitles drawn in: all three on the card; avoided everywhere: taken all the same, set aside: not; *Automatic*, fallback off, helpers only, none there: this server's processor. `figuresMatter`: each case. **Review Focus 3** once more through `question`: no height, no bitrate, no frame rate.
- [ ] **Step 2: Run** both. Expected: FAIL.
- [ ] **Step 3: Implement.** `placing.ts`, `deviceSpeed.ts` and `transcoder.ts` import each other: their functions are used only when called, never while the modules load.
- [ ] **Step 4: Run** with `cards-aside`, `film-start-again`, `remote-workers`, and `npm run build -w web`. Expected: PASS, unchanged but for tests that gave a worker HEVC in a list without a twin: those get a twin, and one of them stays as the test of the new rule.
- [ ] **Step 5: Commit** `Sharing: which devices can take a film, and what they have to spare`.

---

### Task 14: What holds with the other ways of balancing (B4, *Advanced mode*)

**Files:**
- Modify: `server/src/services/gpuSelect.ts` (`planChain` 286, `ChainDeps`), `server/src/services/transcoder.ts` (`chainFacts` 750, `nextMachine` 2007), `server/src/services/placing.ts`
- Test: `server/test/gpu-select.test.ts`, `server/test/film-away-job.test.ts`

**Interfaces:**
- Produces: `ChainDeps.toSpare?: (e: ResolvedTarget) => number` and `ChainDeps.comesLast?: (e: ResolvedTarget) => boolean`, both supplied by `placing.ts`.

**Decisions:** With list order, least busy and by share, for a worker's entries only:
- one without `maxJobs` that has a film already counts as full below 1.0 to spare; this film's other qualities and what this start replaces are left out of that (`leaving`), for the next quality in Auto too, whose predecessor still counts at that moment;
- it is left out, with the reason among `skipped`, when its computer is set to *Never*, takes no new films (paused, battery, in use with the switch on), or hasn't enough free memory for this film. Of *Use it* only *Never* counts here;
- a computer that was lost three times within an hour or runs a full-screen program comes behind all others that have room, in the list's order;
- **with *CPU fallback* off** a worker's full entries (their own `maxJobs`, NVIDIA's limit, below 1.0) stand at the very end of the list, behind this server's full ones, so that a film that began elsewhere can still go on there, as in 1.0.64. When nothing stands before them, `refused` is true: a new film is refused, one that is playing takes them. Else nothing would hold a worker's films back once the limit no longer counts them;
- when a film moves (`nextMachine`), a worker's full entry comes after all further entries that have room. An entry on another computer that takes no new film by the second point isn't offered at all, as when that computer is away; the computer that the film is on now isn't asked (when its card fails, its processor goes on).

For a start, what it replaces doesn't count against a worker's own `maxJobs` either (Task 16 refuses by `refused`, and nobody is to be turned away because of their own film); NVIDIA's limit goes on counting it, for its place isn't free yet.

The entry that wrote a film's header still takes it, in all these cases. This server's own entries behave as in 1.0.64.

- [ ] **Step 1: Write the failing tests:** "a worker's processor without a limit gets no film that it can't carry" (figure 2.5: the third Full HD film goes to the next entry; today it gets the fortieth); the same entry with `maxJobs` 5 gets five; "CPU fallback off, one worker entry without a limit, figure 2.5: two films there, for the third `refused` is true, and the entry is still in the list"; "fallback off, two workers, the second full when the film begins, the first is lost: it goes on at the second at once"; "figure 1.6, one film there: its next quality in Auto stays there"; "lost three times within an hour comes last" for all three ways, "chosen *busy* doesn't"; *Never*, paused, too little memory: skipped with the reason; "three films of a lost worker, the next worker has room for one: one goes there, two behind it"; a list without workers: the present table unchanged.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Step 4: **Run** with `cards-aside`, `film-start-again`. Expected: PASS.
- [ ] **Step 5: Commit** `Lists: a worker takes only what it can carry`.

---

### Task 15: The limit counts what this server converts itself (B4, *The limit*)

**Files:**
- Create: `server/src/services/conversionLimit.ts`
- Modify: `server/src/services/playback.ts` (194–204, 1325, 1380, 1501), `server/src/services/warmup.ts` (155, 175), and imports only, where the function moves: `server/src/services/livetv/livetv.ts` (1587, 1614), `server/src/services/renderers/index.ts` (471), `server/src/routes/{renderers,playback}.ts`
- Test: `server/test/conversion-limit.test.ts`, `server/test/instant-play.test.ts` (321, changed on purpose: it asks with a third device, for the second one has played this title a moment ago and is no new viewer)

**Interfaces:**
- Uses: `jobLoad` with `workerId`, `wanted` (Task 9).
- Produces:

```ts
export function countEncoders(kind: string, count: (except?: Set<string>) => number): void;   // moved from playback.ts, which hands it on
export function conversionsHere(leaving?: Leaving): number;                                   // films (each once), previews and sound-only, and every other kind
export const roomHere = (leaving?: Leaving): boolean;                                         // conversionsHere(leaving) < maxConcurrent
// playback.ts: encoderLoad(except?) keeps its name and form: conversionsHere of what these sessions leave behind
//              wasPlaying(deviceRowId, itemId): boolean
```

**Decisions:** A film counts here while a quality of it that the player wants has its place on this server; not when it is on a helper, not when everything of it is made, not when it is only prepared. A film between two machines counts where it goes. **A film that was given up here (start again, failed) goes on counting until its session ends**, as today: nobody else is to get its place while it starts again (`player-headers`). So does one whose machine here has failed and that has no other yet. Sound-only conversions and previews count while their session is there, as today. `transcodeCount()` goes on counting all films: the dashboard, the diagnostics file and the metric mean that.
The refusal stays where it is in `startInTurn`, with today's code and words (`transcoder_busy`), except for a film that is **already playing**: this start replaces a session of the same device with a film conversion of the same title, also one that has just been given up; or such a session ended there less than 60 s ago, however it ended (the web player ends its session before it asks for another quality); one title is remembered for each device (a `Map`, at most 1000). **The server can stand above its limit now** (a film that plays starts again, or comes back from a lost helper), so nobody who has a place may lose it by that. Wherever somebody asks: a start that frees a place here isn't refused, for the count doesn't go up by it (the next episode, another channel, another preview: in 1.0.64 there was always room for them). Nor is one of a device whose own conversion here gave up its place while the server stood so far above its limit that nobody else got room by that, up to 60 s after its session ended: Vibe's own players end their session before they ask for the next title or channel, and all of a film is often made minutes before its viewer is at the end. That holds for one start. And what a device is being given already goes on as a film does: a channel that was re-encoded for it less than 60 s ago (not one where it only watches somebody else's quality), and a Play To title that its session has had a conversion of, when it skips or connects again. `planChain` isn't touched: whether a helper takes a film while this server is full comes in Task 16.
Giving prepared ones up, and preparing, count only prepared films that are made here (`WarmSlots` counts all today). The share base in `planChain` stays `maxConcurrent`.

- [ ] **Step 1: Write the failing tests,** limit 1 unless said otherwise. For each of the seven places that ask (film, prepared film, giving prepared ones up, live TV, Play To when started, when fetched, converted download): a film on a worker leaves the place free. "A viewer in Auto counts once, also while two qualities run"; "a film whose parts are all made counts no more"; "start again and another quality on a full server: not refused, the server goes above its limit"; "given up a moment ago: its place isn't given to others, and it gets it back"; "the same title on another device is refused"; "a film that was playing 61 s ago is a new one"; "from the original file to 720p on a full server: refused, as today"; "two starts at the same moment for the last place: one gets it".
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Step 4: **Run** with `instant-play`, `livetv-followups`, `livetv-remote-quality`, `converted-download`, `renderers`, `player-headers`. Expected: PASS, unchanged but for the one test named above.
- [ ] **Step 5: Commit** `The limit counts what this server converts itself, and a film that plays is never refused`.

---

### Task 16: Choose once for each start (B4, *Choosing and taking the place are one step*)

**Files:**
- Modify: `server/src/services/transcoder.ts` (`TranscodeOptions`, `chainFor` 764–791, the constructor 1200–1255), `server/src/services/gpuSelect.ts` (`ChainDeps.room`), `server/src/services/placing.ts`, `server/src/services/playback.ts` (`transcodeCodecFor` 649, `planCache` 757, `levelFor` 1225, `spawnJob` 1250, `preparePlayback` 1356, `startInTurn` 1500–), `server/src/services/cardsAside.ts` (`cardsAsideInfo` 187), `server/src/services/abr.ts` (`createJob` 479)
- Test: `server/test/share-jobs.test.ts` (new), `server/test/cards-aside.test.ts`, `server/test/remote-workers.test.ts` (327, changed on purpose: one worker without a twin is asked for H.264)

**Interfaces:**
- Uses: Tasks 13–15.
- Produces: `chooseMachine(id: string, o: TranscodeOptions, how?: { leaving?: Leaving; playing?: boolean }): { chain: ResolvedTarget[]; form: FilmForm; place: Place | null } | null` (null: refused; `place` is null where the rule isn't in use); `TranscodeOptions.chain?: ResolvedTarget[]`; `spawnJob(plan, startMs, who, chosen, id)`; `ChainDeps.room?: boolean` (missing: as today; false: this server's devices and its processor stand behind everything that has room, except the one that wrote the header); in `placing.ts` `noteChoice(id: string, e: ResolvedTarget, why: string, place?: Place | null): void` (the debug line `Conversion <id>: goes to <label>, <x> to spare (<why>)`, and the last 50 in memory, without titles) and `lastChoices()`.

**Decisions:** `startInTurn`: `FilmFor` and the id are made first; then, without an `await` up to `registerSession`: `chooseMachine`, refusal when null, `levelFor` for the first of the list, the job with `form` and `chain`.
**One answer, asked as today's constructor asks:** first for the wished codec; the form is settled by the first of that list (`formOf`). If HEVC or AV1 was wished, it asks once more with this form, and this second list is the choice: with H.264 settled, entries for HEVC make H.264 in it, and a film can go on at them; with HEVC settled, every device that makes it does. Form, level and job go by that one answer. Each job gets a copy (`listItsProcessor` changes it); in Auto only the first quality gets it.
**`room`:** `roomHere(leaving)`. What has no room stays at the end of the job's list, for when the film has to go on elsewhere. A new film for which only such are left is refused; one that is already playing, or whose start frees a place here (Task 15), takes them. `chooseMachine` passes `room`, and so does another quality of a film in Auto, without the film itself (there is room when the film has its place here already): by a list it would come back here from the helper that it went to because this server was full. It is never refused. Live TV, downloads, `settleForm`, `transcodeCodecFor` and every other job without `chain` never pass it: their own predecessor still counts at that moment, and the list would put them on the processor. They choose as today and are never refused. Sound-only conversions, previews and films that can't go to a helper are refused when there is no room here, by the same two exceptions. **A start is refused only when `buildChain` says `refused`.** When the list is empty for any other reason (no computer of it can be reached, no entry can convert the film, a film that no worker can take), this server's processor takes it while there is room here, as in 1.0.64, also with *CPU fallback* off.
`transcodeCodecFor` looks at the same devices and the same codec rule as the choice, so also at helpers' cards in Basic; its answer is kept 60 s with the plan, so `onHelperChange` empties `planCache`, as `onCardChange` does.
In Basic the words "failed the hardware test, used software" come only when this server's card was left out for that reason, not when the rule prefers another device. `cardsAsideInfo` says for a helper in Basic too that its processor goes on.

- [ ] **Step 1: Write the failing tests** in `share-jobs` with stand-ins like `workerJob` and *Use it: Automatically*: "a film in Basic goes to the helper's card, its form and first command are that machine's"; "HEVC wished, the helper gets it: H.264, one form, one machine"; "a list without workers, first card for H.264 only, second for HEVC, HEVC wished: when the first fails the film goes on at the second in H.264" (as today); "a server at its limit and a helper with room: not refused"; limit 1, a card in the list, *CPU fallback* on: "another channel on the same device stays on the card", "another quality in Auto stays on the card", "the next episode stays on the card"; "figure 1.6, one film on a helper: its next episode stays there"; "nobody can: 503 `transcoder_busy`, and a Jellyfin app its present answer"; "*CPU fallback* off, only a helper in the list: it is off, a film from an address, text subtitles drawn in: all three play here; it is there and full: refused"; with a list and the server at its limit: "the helper's converter fails: the film goes on here", "the helper is lost: no start again"; "a song on a full server is refused, as today"; "two starts at once, room for one: helper and server"; "the card isn't called broken when the rule prefers the processor"; a helper comes or goes: the next plan is a new one; `lastChoices()` holds no title.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Step 4: **Run** with `cards-aside`, `keep-up-memory`, `keep-up-auto`, `instant-play`, `film-job`, `jellyfin-playback`, `livetv-followups`, `player-headers`. Expected: PASS.
- [ ] **Step 5: Commit** `Films: one choice of the machine for each start`.

---

### Task 17: A running film asks anew where it goes on (B4, skips, *A film moves only*, first point)

**Files:**
- Modify: `server/src/services/transcoder.ts` (`FilmState`, `way` 2440, `tryFallback` 1726, `moveFilm` 1824, `moveTo` 1885, `nextMachine` 2007, `fittingFirst` 1994, `chooseRun` 3350, `lookAtMachine` 2914), `server/src/services/abr.ts` (`createJob` 479), `server/src/services/cardsAside.ts` (`avoid` 308, `avoidedIn` 314)
- Test: `server/test/share-jobs.test.ts`

**Interfaces:**
- Uses: `atSkip`, `inRuleOrder`, `noteChoice`.
- Produces: `TranscodeJob.askAnew(): void` (private); `FilmState.leftKind: 0 | 1 | 2 | null` (the best kind of machine that the film has had to leave: card, helper's processor, server's processor; one for all qualities, beside `stuckMemory`); `TranscodeJob.goTo(e: ResolvedTarget, why: string, note?: string): void` (private): a move that is no failure, for Tasks 18 and 20 too; `avoid(input, key, why, o?: { slow?: true })`.

**Decisions:** Where the rule is in use the rest of the list is made anew whenever it is asked: `chain = [the present entry, …inRuleOrder(…)]`, `chainPos = 0`, with the film's own share, place and network left out and `playing: true`. Then everything goes on as today (`furtherDown`, `goesOnAt`, `compare`, `moveTo`). `moveFilm` and `tryFallback` ask anew before they look at `hasOthers`: when the film began there may have been only one machine. In Basic mode a film that a helper has converted is placed by the rule also when no helper can be reached any more (new films go as in 1.0.64 then, `usesRule` is false): three films of a lost helper aren't all to end on a small card. **It must come to an end:** the present device, and every device on which this film has failed since it last finished a part, isn't in the new list, not even when nobody else takes it. With none left, `hasOthers` is false, and the last machine gets its three tries and then `conversion_failed`, as today. The first part that is finished anywhere clears this. (Tried without it: 262 converters in 15 s for a film with a damaged place.) `way` names the entry (`entryId`, `physicalKey`) and no longer `chainPos`, or the third machine would inherit the second one's measured speed. With the lists nothing changes here: their order was fixed at the start.
**At a skip** (`why: 'skip'`), before the run begins: `atSkip`. The film's own machine is always in the question: free memory isn't asked there, for the film has it already, and what else step 1 says against it only makes `takesNew` false. `movesFreely` = MPEG-TS or a header with each part (or a quality in Auto that its player has no header of yet: going elsewhere is no stop then). `takesNew` for this server's devices: room below the limit without this film. `movedAway` = `leftKind` is better than the present kind; it is set by every move but a skip's, and forgotten when the film is back at that kind.
**`goTo`** sets no `fallbackReason` and warns nobody: one `noteChoice`, and with `note` a line on the dashboard under a key of its own, `moved`, beside `speed` and `disk`. A skip leaves no note. `slow` in `avoid` marks a device that was only too slow. The constructor then doesn't say "failed", and such a device is left out (Task 13) only while another machine takes the film by steps 2 to 4; else all of them are asked. `elsewhere` (Task 18) and `betterElsewhere` (Task 20) never offer what the film avoids.
**Another quality in Auto** begins at the film's present machine, under the same question (also one that is still held from before, when it begins a run again: it doesn't go on by itself on a computer that is paused by now); `fittingFirst` comes after it and wins: the machine that wrote a quality's header stays first.
A film that can't go on elsewhere without a stop stays, as long as its machine is there and works.
**Review Focus 2:** `askAnew` reads the settings of now, everything else of the film stays with those it began with. Changing the settings, *Use it* or the limit moves nothing by itself.

- [ ] **Step 1: Write the failing tests:** "its helper is lost: it goes to whoever has most to spare now, not to what was second at the start"; "three films of a lost helper: placed one after the other by the rule", in Basic also when that was the only helper, while a new film goes to the card as in 1.0.64; "a film that began with one machine there: its card fails, and a helper has come since"; "a film that fails at the same part everywhere (server and two helpers): each machine in turn, the last one three times, then 410 `conversion_failed`"; "a 4K HDR film on a helper with 0.8 GB left by now: a skip leaves it there"; "moved twice in a row: the third machine is measured from nothing"; "a skip on a comfortable machine: stays, also when a card is idle"; "a skip at 1.25 with a comfortable card: goes, and the dashboard names no failure"; "moved here from a lost card's PC that is back: the next skip takes it back, a second skip leaves it there"; "one header: a skip never moves it"; "a skip with the server exactly at its limit: a comfortable film stays; above it (the limit was lowered, or the film came from a lost helper): one that can move goes to a helper by steps 2 to 4, one that can't stays"; "Auto: the next quality begins where the film is, its header's machine first"; "Auto, one header, the helper that wrote it is paused or full: back at that quality the film goes on there, no start again"; "*Automatic*, fallback off, helpers only, the last one is lost: the film goes on here"; Review Focus 2: *Never*, a lower limit and another way of balancing in mid-film: no run ends, the next skip goes by the new settings.
- [ ] **Step 2: Run** `share-jobs`. Expected: FAIL.
- [ ] **Step 3: Implement.** Step 4: **Run** with `film-away-job`, `film-start-again`, `film-header-per-part`, `film-job-failures`, `keep-up-auto`, `keep-up-job`, `cards-aside`, and `worker-drops` `short`. Expected: PASS, unchanged.
- [ ] **Step 5: Commit** `Films: a running one asks anew where it goes on`.

---

### Task 18: A film that is too slow moves (B4, second point)

**Files:**
- Modify: `server/src/services/keepUp.ts` (`Step` 106, `KeepUpView` 116, `nextStep` 224, `converterWord` 251), `server/src/services/transcoder.ts` (`keepUp` 3058, `chooseStep` 3247, `keepUpView` 3288, `takeInParts` 2347, `filmNotes` 3747), `server/src/services/placing.ts`, `shared/src/i18n.ts`, `shared/src/locales/*`, `server/help/troubleshooting/buffering.md` with four translations (one row in the table of notes for each new note)
- Test: `server/test/keep-up.test.ts`, `server/test/keep-up-job.test.ts`, `server/test/keep-up-auto.test.ts`, `server/test/i18n.test.ts`, `server/test/help.test.ts` (97: notes with a computer's name; 141: the view's fields)

**Interfaces:**
- Uses: `fasterPlace`, `avoid`, `cardsOf`, `goTo` (17).
- Produces: `KeepUpView`: `remote` and `slowLine` become `worker: 'converter' | 'network' | 'unknown' | null` (what a worker says it waits for; null: converted here) and `address: boolean` (the film comes from an address); new `elsewhere: boolean`; `Step` gets `{ do: 'move' }`; `placing.ts`: `fasterInList(rest: ResolvedTarget[], now: number, f: FilmFacts): ResolvedTarget | null`; a second meter `FilmState.all: DelayMeter` that also counts time in which the network holds things up.

**Decisions:** Order of steps: making room → the faster setting (only when the converter is what is slow) → the disk is asked → **move** → what comes today. `move` needs: the viewer runs short, room was tried, at least 2 s behind, both averages below 1 (of `all` for a slow line, of `speed` for a slow converter), the file can be read fast enough, the film can go on elsewhere without a stop, and `elsewhere`.
**`elsewhere`** is asked only where the rule is in use, or the film's list has an entry of a worker. Everywhere else it is false: a server alone, also one with two cards in its list, does exactly what 1.0.64 does. By the rule `fasterPlace`; with lists `fasterInList`, the next entry in the list's order with room, at least 1.0 to spare and 1.25 times what the film gets now. Entries with the `physicalKey` of the slow device are left out. For this the server may go above its limit. It comes last, at most every 5 s: `chooseStep`'s `otherwise` assumes `elsewhere: true`, or a film on a slow line would never ask whether others made room.
**The move itself:** like `smaller` it waits for a part that is more than half done (`smallerAfter`) and comes right after it. The slow device is avoided by this film (`avoid` with `slow`; for a slow line the whole computer, `cardsOf`), renewed while the film is open; `leftKind` is set. It is no failure: no card is suspected, no tries are used up. When a film leaves a device because it was too slow there, the meters (`speed`, `all`) of the other films on that device (for a slow line: on that computer) begin anew, and the part in work isn't timed: none of them moves before it has shown 16 s of film with its new share.
**In Auto** the player has to know before it runs short: there `elsewhere` is also asked as soon as the converter, or a worker's line, seems slower (`seemsSlower`), at most every 5 s. `converterWord` says `helping` while the last answer was yes, and nothing as long as nobody has been asked, so the player waits instead of going down.
`unknown` (workers before 1.0.64) and films from an address: exactly as today, as is everything that isn't named here. The rows of the tests are rewritten one to one and keep their answers: `remote: true` → `worker: 'unknown'` (and the same row once with `address: true`), with `slowLine: true` → `worker: 'network'`; the base views in `keep-up.test.ts` and `help.test.ts` get `worker: null, address: false, elsewhere: false`. (Tests aren't type-checked: an old field would give a wrong answer without a word.)
Notes: `Moved from {computer}: it was too slow for this film` (`admin.sessionText.movedTooSlow`), `Moved from this server: it was too slow for this film` (`…movedTooSlowHere`). A note is left only when the film goes to another computer; between two devices of one computer only the log names the move, though `leftKind` is set. It goes away when the film is back on the computer that it names, by whatever way.

- [ ] **Step 1: Write the failing tests.** `keep-up`, table rows: worker/converter with a place elsewhere → `move`; worker/network with a place → `move`, without → nothing; `unknown` → as 1.0.64; an address → as 1.0.64; not short, or not free to move → no `move`; here with a place on a helper → `move`; the disk unasked → `test-reading` first, slow → `reading-is-slow`. `keep-up-job`: a helper's converter at 0.7 → its film goes to the server, which is at its limit; the line at 0.65 → it goes, and at the next skip and in a new session that computer isn't asked; the disk is slow → stays; after a move it stays although the first machine is idle again; **two films on one slow helper: only one goes, for then the other is fast enough**; "a slow card with only this server's processor behind it: the smaller picture, no move"; "too slow on the server, moved to the helper, the helper goes away: the film goes back to the server, no 410 and no 503, and a second viewer of the same film isn't refused"; "too slow on the server's card beside other films, moved to the helper, the helper goes away: back to the card, not to this server's processor at 0.3". `keep-up-auto`: "Auto on a slow helper: the player waits, and the film moves in its size". `i18n` and `help`: the two notes in five languages, in the table of `buffering.md`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Step 4: **Run** with `keep-up-memory`, `room-jobs`, `film-away-job`, `read-test`. Expected: PASS, those four unchanged.
- [ ] **Step 5: Commit** `Films: one that is too slow where it is goes to another machine`.

---

### Task 19: Smaller pictures on helpers too (B4, *If no other machine would take it*)

**Files:**
- Modify: `server/src/services/keepUp.ts` (`tooSlow` 211, `wasTooMuch` 261, `leaving` 268), `server/src/services/transcoder.ts` (`remember` 3182, `filmNotes` 3747), `server/src/services/playback.ts` (`levelFor` 1246), `shared/src/i18n.ts`, `shared/src/locales/*`, `server/help/admin/admin-transcoding.md` (74) and `server/help/troubleshooting/buffering.md`, each with four translations
- Test: `server/test/keep-up.test.ts`, `server/test/keep-up-job.test.ts`, `server/test/keep-up-memory.test.ts`, `server/test/i18n.test.ts`, `server/test/help.test.ts`

**Decisions:** Only when the worker says `converter` and nobody would take the film: at once for players that can take it, else with the next film, and remembered for that device as it is for this server's. `converterWord` says `slow` once `elsewhere` was asked and the answer was no; `wasTooMuch` and `leaving` count such a worker like this server. `network`, `unknown` and an address: as today.
Notes with the computer's name: `Faster setting used: {computer} could not keep up` (`admin.sessionText.fasterSettingOn`), `Picture lowered to {now}: {computer} could not convert {before} as fast as it plays` (`…smallerPictureOn`), and `Starting at …` the same way (`player.reason.…`, beside the present one). The old words stay for films here, and translatable.
Line 74 of `admin-transcoding`, which says that a worker's picture isn't made smaller, is replaced in five languages: "When a film is too slow on another computer, it goes to a faster one if there is one, else its picture gets smaller there too. That needs a worker of the last few versions: it says whether its connection or its conversion is what is slow."

- [ ] **Step 1: Write the failing tests:** worker/converter without a place → `smaller`; `smaller-next-film` in Auto; nobody better → the smaller picture on the helper, and the next film there begins smaller, one on another device doesn't. Changed on purpose: `keep-up-job` "its converter is: the faster setting … and never a smaller picture" (it now gets one). `help`: `admin-transcoding` no longer says that a worker's picture isn't made smaller (fails today in all five languages); the notes in the table.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Step 4: **Run** with `keep-up-auto`, `share-jobs`. Expected: PASS.
- [ ] **Step 5: Commit** `Conversions: a smaller picture on other computers too, when nothing else helps`.

---

### Task 20: A film leaves a PC that wants its peace (B4, third point; B5 *Pause*)

**Files:**
- Modify: `server/src/services/transcoder.ts` (`step`, a look of its own right after `lookAtMachine`), `server/src/services/placing.ts`, `shared/src/i18n.ts`, `shared/src/locales/*`, `server/help/troubleshooting/buffering.md` with four translations (the note)
- Test: `server/test/share-jobs.test.ts`, `server/test/i18n.test.ts`, `server/test/help.test.ts`

**Interfaces:**
- Uses: `helperNow().takesNew`, `onHelperChange`, `goTo` (17).
- Produces: `placing.ts`: `betterElsewhere(offered: ResolvedTarget[], f: FilmFacts): ResolvedTarget | null` (steps 3 and 4 only; with lists: the next entry with room and at least 1.0 to spare).

**Decisions:** When its helper stops taking new films (paused, on battery, in use with the switch on), each film there that can go on elsewhere without a stop, and for which `betterElsewhere` has a place, moves. All others finish there. Asked when that changes and every 30 s while it lasts, one film after the other.
**How:** not through `f.gone`, `Gone` or `whatNow`: while `gone` is set nothing starts, and the run is ended after 60 s. A look of its own, only while `!f.gone && !f.leaving && !f.fileTest && f.wanted && !f.done`. A job has one run at a time; nothing overlaps. When a part has just come in, or the run is over or stands still (paused, far ahead), **and at least 15 s are in hand** (`inHandMs`; unknown: that much finished ahead), it does all of this in one step: ask, `endRun`, `goTo`, `takePlace`, `this.proc = null`, `nextAtOnce`. `chooseRun` starts the next run in the same step, or later when it is needed. With less in hand it stays and is asked again at the next part.
Note: `Moved from {computer}: it takes no films just now` (`admin.sessionText.movedPaused`).

- [ ] **Step 1: Write the failing tests:** "Pause: a film that can move goes to the next machine right after a part, one with a single header finishes there"; "with 10 s in hand it doesn't move yet"; "paused by its viewer: it moves, and its next run begins when it is needed"; "nobody has room: both finish there, also past 60 s"; "goes on again before it was looked at: nothing moves"; "two films, room for one: one goes, the other when there is room"; "in use, with the switch off: nothing moves"; in Auto the quality that plays moves, the next one begins there too; the note in five languages and in the table.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Step 4: **Run** with `film-away-job`, `worker-socket`. Expected: PASS.
- [ ] **Step 5: Commit** `Films leave a computer that takes none just now, if they can`.

---

### Task 21: Tickets, and a run only for its worker's address (B3, *Listening on the home network*)

**Files:**
- Create: `server/src/services/workers/tickets.ts`
- Modify: `server/src/services/workers/protocol.ts`, `server/src/services/workers/registry.ts` (`attach`, `jobAccess`, `uploadAccess`), `server/src/routes/workers.ts` (72–, 139, 159, 166, 227), `server/src/services/network.ts` (142), `deploy/caddy/Caddyfile` (125), `server/src/worker/main.ts`
- Test: `server/test/worker-tickets.test.ts`, `server/test/worker-socket.test.ts`, `server/test/security-audit.test.ts` (453), `server/test/network.test.ts` (72)

**Interfaces:**
- Uses: `oneAddress` in the hello (Task 7).
- Produces: worker → server `{ type: 'ticket'; for: 'network' }`, server → worker `{ type: 'ticket'; for: 'network'; ticket: string }`, sent back in the header `x-worker-ticket`; `giveTicket(workerId, purpose: 'network'): string`, `takeTicket(ticket: unknown, purpose: 'network', address: string): string | null` (the worker's id); `attach(id, hello, send, close, address: string)`; `jobAccess(token, address)`, `uploadAccess(token, address)`.

**Decisions:** A ticket: 32 random bytes, good once, for 30 s, for this computer, this purpose and the address of its present line; gone with that line; at most 4 open for each computer; kept as a hash. The header is left out of access logs like the key's.
A run's addresses: a request from another address than the worker's present or last line gets **503** `not_now`, never 404 (the relay takes 503 for "later", 404 would end the run). `jobAccess` and `uploadAccess` throw that themselves, so that `watchSource` (`routes/workers.ts:138`) doesn't take it for a film that can't be read. IPv4 in IPv6 form is the same address. Behind a trusted proxy `req.ip` counts, on both sides of the comparison.
**Checked only when** the worker says `oneAddress` **and** its present line came from a home address (`isLocalAddress`, `util/net.ts:34`, on `req.ip`). Over the internet the requests of one computer can come from several addresses (a service in front of a proxy that doesn't trust it, two internet lines, a provider's shared ones): there a run and a ticket are taken from any address, as today, or its films would stand still.

- [ ] **Step 1: Write the failing tests:** a ticket twice, after 31 s, for another purpose, from another address, after the line has gone, a fifth one; at home a run's film and parts from another address: 503, `run.sourceLost` stays false, and from the right one again 200; the line comes back from another address: the run goes on from there; "a line from 203.0.113.9, film and parts from 203.0.113.10: 200"; a worker without `oneAddress`: as before; the header isn't in the log. Home addresses in these tests are 192.168.1.5 and 192.168.1.6, by `X-Forwarded-For` over loopback: 127.0.0.2 is none for `isLocalAddress`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Step 4: **Run** with `worker-relay`, `remote-workers`, `security-fixes-2`, and `worker-drops` `short`. Expected: PASS.
- [ ] **Step 5: Commit** `Workers: a run's addresses are only for its worker`.

---

### Task 22: How fast the line to each helper is (B4, *Network*)

**Files:**
- Create: `server/src/services/workers/line.ts`
- Modify: `server/src/routes/workers.ts` (two routes), `protocol.ts`, `registry.ts`, `server/src/worker/main.ts`, `server/src/worker/relay.ts`, `server/src/services/placing.ts` (`lines`, `serverLine`), `server/src/util/rateLimit.ts` (68: only if the new paths aren't covered)
- Test: `server/test/worker-line.test.ts`

**Interfaces:**
- Uses: tickets (21), `speedTestRunning` (11).
- Produces: `GET` and `PUT /api/v1/workers/line` (ticket); server → worker `{ type: 'line.test' }`, worker → server `{ type: 'line.tested'; down: number | null; up: number | null }` (Mbit/s); `Relay.request(method, path, headers)` (the code of `Shared.ask`); `helperLineMbps(workerId): number | null` (the slower way, or what films have shown); `serverLineMbps(workerId?): number | null`; `lineTiming = { ms: 3000, maxBytes: 268_435_456, onceMs: 86_400_000, sampleMs: 5000, samples: 10, afterMs: 20_000, cardMs: 3_600_000 }`; `WorkerRecord.line?: { down; up; at; seen? }`; `TranscodeWorkerInfo.networkMbps?: number | null`.

**Decisions:** **Counted where the bytes arrive:** down by the worker, up by the server, which answers after 3 s with what has come. The sender's count read 12 % too high at 100 Mbit/s and more than double at 8. One block of random bytes again and again. Both requests go the way of the films, to the address that the line has reached and from the line's own (`Relay.request`), never by `fetch`: that would take another way on a PC with cable and Wi-Fi, and its ticket would be refused.
At a new line, at most once a day, 20 s after the hello, and only while no film converts there, no speed test runs there and no viewer on this server runs short; else later, looked at every minute. Speed test and line test wait for each other on the worker. **A run that begins on that helper, or goes on after a pause, ends the test at once**, without a figure; again when it is quiet. One test at a time on the whole server, a second one gets 503.
**Films correct it:** while one of a worker's runs says `network`, every 5 s the bytes of all its runs together (out and in) ÷ time; the median of the last 10 samples is the figure from the third on, until the next test. Before samples lower the figure, the disk is asked once for that film (`testReading`): from the relay a slow disk here looks just like a slow line. When it is slow, that film's samples count for nothing.
**This server's own line:** the speed of the network card that holds the address at which the helper reached it (`req.socket.localAddress`): Linux `/sys/class/net/<name>/speed`, Windows PowerShell `Get-NetAdapter` through `askTool`; asked once for each of this server's addresses and kept for an hour, not at each connection. -1, 0, an error, a bridge or a tunnel: null. What the server sends to viewers: the sum of `throughputOf` over the sessions.

- [ ] **Step 1: Write the failing tests** with a go-between that lets 8 and 100 Mbit/s through: both ways within 15 %, over after 3 s; without a ticket 401, with a used one 401, two at once 503; "the line goes out from 127.0.0.2: the server sees both requests come from there" (`req.socket.remoteAddress`; a missing 401 would prove nothing); not while a film runs, then later; "a film begins during the test: it is over within 0.5 s, no figure"; not again within a day; a worker of 1.0.64 never answers: null, nothing waits; a server of 1.0.64 never asks; films that show 40 Mbit/s bring the figure there; "two films share a line of 40 Mbit/s: the figure is 40, not 20"; "a slow disk, a fast line: the figure stays"; made-up network cards for `serverLineMbps`, asked once an hour. `placing`: a helper at 100 Mbit/s gets three Full HD films on its card, the next go elsewhere.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Step 4: **Run** with `remote-workers`, `worker-socket`, `worker-relay`, `rate-limit`, `security-audit`. Expected: PASS.
- [ ] **Step 5: Commit** `Workers: how fast the line to each of them is`.

---

### Task 23: Films correct the figures (B4, *Real films correct the figures*)

**Files:**
- Modify: `server/src/services/deviceSpeed.ts`, `server/src/services/transcoder.ts` (`takeInParts` 2347–2385, `FilmState`), `server/src/services/workers/registry.ts` (`deleteWorker`)
- Test: `server/test/device-speed.test.ts`, `server/test/keep-up-memory.test.ts`

**Interfaces:**
- Produces: `filmShows(device: Device, work: FilmWork, speed: number, film: string, upwardsOnly?: boolean): void` (`film`: its file, kept in memory only); `forgetFigures(devices: string): void` (`worker:<id>:`); KV `deviceSpeeds` = `{ format: 1, films: { device, hw, work, values: number[], at, by: { ffmpeg: string | null; driver: string | null; processor: string | null; device: string | null } }[] }`; `figureLimits = { filmS: 60, upFilmS: 420, last: 5, writeMs: 60_000, rows: 500, diskBelow: 0.7 }`.

**Decisions:** What a film shows = its measured speed × the number of conversions **at work** on that device just then ÷ the free share there. A meter of its own (`f.shows`) that begins anew when that number changes; its value is taken when the number changes, the film's job ends or every `upFilmS` seconds of film. **A value below the present figure counts from 60 s of film on, one above it only from 420 s**: a film's opening and its credits read several times too fast, and in two minutes of watching up to 360 s are made (180 s ahead of a player that asks a minute ahead). **A conversion that is held to its source's speed (a live channel) takes an unknown part of the device:** while one is at work there, a film may only raise the figure, by its own speed without the factor. Left out as today: pauses, a run's first part, sleep, an absent worker, time in which the network holds things up. A worker that doesn't say what it waits for may only raise a figure. Below 0.7 of the figure the disk is asked first (`testReading`), a slow one teaches nothing.
`filmSpeed` = the median of the last 5 **films** for the same device and kind of film, else the test's figure. Each film has one value there: the median of what it has shown so far, which takes the place of its own earlier one. A figure that can't be written (the disk is full) never holds a film up, neither while it plays nor when it is stopped: it counts in memory and is tried again a minute later. What is still unwritten is written when the server ends. Kinds: `FilmWork` with `sourceKbps` as over/under its limit. Kept over restarts, written at most once a minute, the oldest rows go first. **A row counts only while `by` fits the device's present report** (FFmpeg's version, the driver's, the processor's name, the device's own name there: another card can come into the same slot); an unknown part fits everything. So nothing has to be forgotten when a report comes, and rows that no longer fit go at the next write. Changed settings forget nothing (the preset is part of the kind), nor does a new measurement of the same device. Only `deleteWorker` calls `forgetFigures`.

- [ ] **Step 1: Write the failing tests** with a clock: one film; two of the same kind; **Full HD beside 4K HDR for an evening, both figures right afterwards** (2.4 and 0.8 within 10 %); "five films looked into for two minutes each, with an opening four times as fast: the figure stays", on devices of 2x, 3x and 5x; a live channel beside a film; one odd film of an hour among normal ones; writes that fail, with a film that plays and one that is stopped; a pause, a slow line, a slow disk and a worker of 1.0.62 that is slower: nothing changes; a restart; another driver, another FFmpeg, and back again; changed settings; an outlier among five.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Step 4: **Run** with `keep-up-job`, `keep-up-auto`, `share-jobs`. Expected: PASS.
- [ ] **Step 5: Commit** `Sharing: what films show corrects a device's figure`.

---

### Task 24: Nobody is left out for good (B4, *tested again after a week*, *once a day*)

**Files:**
- Modify: `server/src/services/deviceSpeed.ts`, `server/src/services/placing.ts`, `server/src/services/workers/{line,protocol,registry}.ts`, `server/src/worker/main.ts`
- Test: `server/test/device-speed.test.ts`, `server/test/worker-line.test.ts`

**Interfaces:**
- Produces: `keptOut(e: ResolvedTarget, work: FilmWork, by: 'speed' | 'line'): void`, called by `inRuleOrder` for each helper's device that is below comfortable or below enough now and wouldn't be if this one figure were another (`speed`: the better of the assumed speed and what the device's own test says, for that counts once the films' values are gone; **only while no film counts there**) or left out (`line`: with films there too). Where only both together would change it, `line` is asked: its test is cheap, and after it the device's figure stands alone; `againTiming = { speedMs: 604_800_000, lineMs: 86_400_000 }`; server → worker `{ type: 'speeds.test'; devices: string[] }` → `measureAgain` there.

**Decisions:** A device whose figure alone kept a kind of film back: once it has been so for a week, the films' values of that kind go and it is measured again when quiet. **The week is counted for each kind of film** (the same kinds as in Task 23): from the latest value that films have shown for it there, the last film of that kind that the device got, and the last time that kind was asked about. Films of another kind don't end it, or one bad evening in 4K HDR would keep all 4K HDR films away from a card that gets a Full HD film every week. The test itself is asked for only when it, and the last request to that device, are a week old too: a newer test stands. A kind with no values of films waits for the test's week alone. The line: once a day. A worker that doesn't know `speeds.test` ignores it; its films' values go all the same. Never both at once on one computer. In memory: after a restart the week counts from the figure's own `at`.

- [ ] **Step 1: Write the failing tests** with a clock: after 6 days nothing, after 7 one request and no second one; "a helper that is full every evening is never asked"; "a helper with plenty to spare, but the server's card takes every film: never asked, its films' values stay"; "films have lowered the line to 40, one film there each evening: measured again after 24 h, without a new line"; a device that wouldn't be enough either way is never asked; a processor of 24 threads tested at 14x, for which one film in 4K HDR at 60 pictures per second has shown 0.9: it counts by its test again; a card that gets a Full HD film every day and has one low value for 4K HDR: that value goes after a week, and the Full HD ones stay; a device and its line that are both too low: the line is tested; the line after 24 h; an old worker.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Step 4: **Run** with `placing`, `hardware-test`. Expected: PASS.
- [ ] **Step 5: Commit** `Sharing: a computer that gets no films is measured again now and then`.

---

### Task 25: Prepared starts ask again at Play (B4, *A prepared start*)

**Files:**
- Modify: `server/src/services/playback.ts` (`preparePlayback` 1356–1405, `startInTurn` 1484–1505), `server/src/services/warmup.ts` (`canWarm` 175)
- Test: `server/test/instant-play.test.ts`

**Interfaces:**
- Uses: `chooseMachine(…)` with its `place` (16).

**Decisions:** **Where the rule isn't in use** everything stays as in 1.0.64, but for the limit's new count (Task 15), and a prepared film whose worker is gone or takes no films is stopped at Play.
**Where it is:** prepared only when its place is of step 3, and below the limit when that is this server. What its device is playing goes on until Play, so it frees nothing for a prepared film: that needs real room. At Play the choice is asked anew with the prepared film left out. If its first machine is the prepared one's, or that one is there, takes films (this server: has room below the limit) and has at least 1.0 with this film, the prepared one is taken over; else it is stopped, and the film starts with the answer already in hand, in the same turn. A start that finds a device full only because of prepared ones (NVIDIA's 12, an entry's limit) stops those first, also one whose length isn't known. The best device decides, not the one where nothing has to end, and only as many end as hold its place. **A muted preview** runs beside what its own device has prepared: that film holds its place for the preview and never ends for it. A film taken over counts from then on.

- [ ] **Step 1: Write the failing tests:** "its helper went away between Prepare and Play: a new start elsewhere, no wait"; "the helper got two films meanwhile, another device is better: anew there"; "a prepared film on a machine that is below 1.0 by now, and nobody better: taken over, not started twice"; "the last place of a card is held by a prepared film: the real start gets it"; "a server alone with 2 threads prepares as in 1.0.64"; **Review Focus 4:** "through 30 titles in 60 s with Prepare and Play mixed: at the end one film counts, on one device, and no converter is left"; the present tests of the limit pass unchanged.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Step 4: **Run** with `share-jobs`, `conversion-limit`. Expected: PASS.
- [ ] **Step 5: Commit** `Prepared starts: checked again when Play is pressed`.

---

### Task 26: *Automatic* in the settings (B4, *Advanced mode*)

**Files:**
- Create: `web/src/admin/balancing.ts` (the list of choices, without React)
- Modify: `web/src/admin/TranscodeTargets.tsx` (196), `apps/mobile/src/admin/playback.ts` and `apps/mobile/src/admin/TranscodeParts.tsx` (369–390), `shared/src/locales/*`
- Test: `web/test/adminTargets.test.ts` (new), `apps/mobile/tests/admin-playback.test.mjs`, `server/test/i18n.test.ts`

**Decisions:** First in the list of *Load balancing*, not chosen for anybody: servers keep their present way. The choices become an exported list in a file that a test can load: on the web `balancing.ts`, on the phone `playback.ts`. (`TranscodeTargets.tsx` loads a CSS file, `TranscodeParts.tsx` React Native.) Texts, there since Task 13: `admin.targets.balancing.automatic` "Automatic", `.hint` "Each film goes to the device that has the most to spare: Vibe knows how fast every device is, what it is doing and how fast the network is. Graphics cards come first."; `admin.targets.softwareFallbackHint` gets two sentences more now: with this switch off, a new film is refused when only other computers could take it and none of them has room; with *Automatic*, "full entries are not used even then (except for what only this server converts): a new film is refused when no entry on this server has room for it and no other computer is fast enough." (As the server does it: point 10.) An older phone app shows the plain key for the new choice and sends the setting back unchanged. **A newer app at an older server:** that would take *Automatic* for the order of the list without a word, so the server says which ways it knows (`balancings` in the answer of `GET /admin/transcoding/load`, the very list that `normaliseTranscoding` goes by), and the app offers only those; without the field the three of 1.0.64.

- [ ] **Step 1: Write the failing tests:** both lists of choices hold `automatic` first; name and hint are in every catalogue; `softwareFallbackHint` names *Automatic* in each language.
- [ ] **Step 2: Run.** Expected: FAIL. Step 3: **Implement**, sync. Step 4: **Run** web, app and `i18n`. Expected: PASS.
- [ ] **Step 5: Commit** `Settings: Automatic as a way of balancing`.

---

### Task 27: What the server says of each computer (B1, *In Admin*)

**Files:**
- Create: `shared/src/computerLines.ts` (copied to `web/src/admin/computerLines.ts` and `apps/mobile/src/admin/computerLines.ts` by `sync-types.mjs`)
- Modify: `scripts/sync-types.mjs`, `server/src/services/workers/registry.ts` (`info`), `server/src/routes/workers.ts` (`withCards`), `shared/src/types.ts`, `shared/src/locales/*`
- Test: `web/test/computerLines.test.ts`, `server/test/remote-workers.test.ts`, `server/test/i18n.test.ts`

**Interfaces:**
- Produces:

```ts
// types.ts, all optional. TranscodeWorkerInfo gets state?, since?, films?, processor?: { name: string; cores: number | null; fullHd: number | null }, cards?: { name: string; works: boolean; fullHd: number | null; fourKHdr: number | null }[]
export type ComputerState = 'new' | 'ready' | 'converting' | 'paused' | 'battery' | 'inUse' | 'testing' | 'asleep' | 'away';
// computerLines.ts: pure, imports nothing, for it is copied as it is. It describes the fields it reads in a type of its own, and TranscodeWorkerInfo fits it
export interface Line { key: string; vars?: Record<string, string | number>; tone?: 'ok' | 'warn' }
export const filmsAtOnce = (speed: number): number => Math.floor(speed / 1.5);
// `time`: how the page writes a time (`since` comes as the server has it). `waits`: the answer of waitsFor (28); a computer that gets no films at all isn't said to help only when nobody else can
export function computerLines(c: ComputerFacts, page: { time: (iso: string) => string; waits?: string | null }): Line[];       // the state first, then what it converts with, then the network, then what holds it back
export const lineText: (line: Line, say, because) => string;       // one line as people read it; `because`: the page's hwText, for why a card doesn't work
```

**Decisions:** **Never call the shared file `otherComputers.ts`:** beside `OtherComputers.tsx` that is one name on Windows (L46), and only the release build would show it.
Order of states, the first that holds: `new` (never connected: "Not connected yet. Run the command on that computer.") · not reachable (asleep since / not reachable since) · paused · on battery · in use (only while its switch is on: otherwise it takes films as usual) · testing (the first report isn't there: "It is testing its hardware for the first time.") · converting n films · ready. `films`: the films that count there by B4, each once, whatever the number of its qualities.
What it converts with: "Processor: Intel Core i5-8500, 6 cores · about 2 Full HD films at a time"; a card "NVIDIA GeForce RTX 4070 · about 6 Full HD films at a time". "(R)", "(TM)" and "CPU @ …" are taken out of names; cores unknown, or no figure yet: that part left out. Speed 1.0 to 1.5: "one Full HD film when the other computers are busy"; below 1.0: "helps with films smaller than Full HD"; 0 is never shown. A card with `fourKHdr` of 1.5 or more adds "good for 4K films", otherwise nothing about 4K. A card that doesn't work: "{name} can't convert films." with its reason as today. One that is set aside isn't in `cards`: `cardsAside` names it, with the time. On Windows an adapter whose maker isn't known and that doesn't work (a virtual display, the video adapter of a virtual machine) isn't named here either: a PC without a card is no fault. Never "only", "no" or "fallback" about a processor.
"Network to this server: 640 Mbit/s". Held back: "Helps only when the others are busy: it was lost three times within an hour." / "… a full-screen program is running there."

- [ ] **Step 1: Write the failing tests:** one made-up computer for each state and each line, looked up in every catalogue; plural forms for 1, 2 and 5 films and cores in Romanian and French; speeds 0.8, 1.0, 1.49, 1.5, 2.9 and 3.0 give small, one when busy, one when busy, 1, 1, 2; a worker of 1.0.60 (no new field): connected or not, nothing else; `remote-workers`: `state`, `since` and `films` for each case, in Basic too, one viewer in Auto is one film.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Step 4: **Run** with `i18n`, the web suite and `sync-types` with an empty difference. Expected: PASS.
- [ ] **Step 5: Commit** `Workers: what each computer is doing and what it manages`.

---

### Task 28: *Other computers* on the web (B1, *In Admin*)

**Files:**
- Create: `web/src/admin/OtherComputers.tsx` (from `RemoteWorkers.tsx`, which goes)
- Modify: `web/src/admin/ServerSettings.tsx` (225–250), `web/src/admin/TranscodeTargets.tsx` (173, 212), `web/src/admin/nav.ts` (keywords), `web/src/api/endpoints.ts`, `shared/src/locales/*` (`admin.workers.*` 1340–1363, `admin.targets.modeBasicHint` 1286), `server/src/worker/main.ts` (55, and the warning at 412: the section's name; its first words "Another program has connected" stay, `worker-socket.test.ts:1254` counts them)
- Test: `server/test/i18n.test.ts`, `scripts/e2e-smoke.cjs`

**Interfaces:**
- Uses: `computerLines` (27); `PATCH /admin/workers/:id { name?, use?, paused? }` (8, 12).

**Decisions:** Shown in both modes, right under *Detect hardware*. Its list goes up to `ServerSettings` and down into `TranscodeTargets` in place of `onWorkers`, only when id, name, connection or report changed (`HardwareDetect.tsx:87` avoids drawing the whole page every 5 s on purpose).
***Use it*** as a select: *Automatically*, *Only when the server is busy*, *Never*, and *Not chosen yet* as long as it is so; **Pause / Go on** (absent for a worker that can't, disabled while it is away), **Rename**, **Test hardware again**, **Remove**: each its own request, saved at once, without "Save changes", and with its own error. Under the select in Basic, while nothing is chosen: "This computer gets films once you choose *Automatically*." In Advanced mode, as long as no enabled entry of the list is on that computer, whatever is chosen except *Never*: "This computer gets films once one of its devices is in the list above." With *Never* nothing is said under the select, in both modes: it gets no films whatever is in the list. (On the phone the same, Task 29.) The rule is `waitsFor` in `computerLines.ts`, so web and phone can't differ.
Below the list always *Add another computer*, for now with the present way: name, *Pair*, the command. `admin.workers.title` "Other computers"; `.intro` "Let other PCs, with or without a graphics card, convert films for this server. Install Vibe there, pair it here and run the command it shows. It reads each film from this server and sends the converted one back, so it needs no shared folders. Live TV and films with text subtitles drawn in stay on this server."; `modeBasicHint` "One hardware method on this server, with the CPU as the fallback. Computers that you let help take their share."
UI rules: visible labels, one filled button at most, targets of 44 px, 16 px inputs, words beside colours, works at 360 px.

- [ ] **Step 1: Write the failing test** in `e2e-smoke`: pair in Basic mode, choose *Automatically*, reload: still so, and the computer's name is the same; settings changed on the page and saved don't undo it.
- [ ] **Step 2: Run** (`npm run build` first). Expected: FAIL.
- [ ] **Step 3: Implement.** Step 4: **Run** web, `i18n`, `help`, `worker-socket`, the browser test, and look at the section in Chromium at 1100 and 360 px in English, French and Romanian, with a computer in each state, and one without an entry in Advanced mode (pictures into the task's report). Expected: PASS, no sideways scrolling.
- [ ] **Step 5: Commit** `Admin: Other computers, in Basic mode too`.

---

### Task 29: *Other computers* in the phone app

**Files:**
- Modify: `apps/mobile/src/admin/TranscodeParts.tsx` (482–), `apps/mobile/app/admin/transcoding.tsx` (166), `apps/mobile/src/api/admin.ts` (101–104), `apps/mobile/src/admin/playback.ts`
- Test: `apps/mobile/tests/computer-lines.test.mjs`

**Interfaces:**
- Uses: `computerLines` from its copy; `PATCH /admin/workers/:id`.

**Decisions:** The same lines, choices and actions as on the web, with the app's own parts: `computerLines(c, { time, waits: waitsFor(…) })`, each line by `lineText(line, tr, hwText)`. **`use` and `paused` are never sent to a server whose answer lacks the field:** 1.0.64 would rename the computer to "Worker"; the select and Pause don't appear there. No change on TVs: Admin isn't there.

- [ ] **Step 1: Write the failing test:** every state's lines; what is shown for an answer of 1.0.64, and that nothing can be sent for it; what each choice sends.
- [ ] **Step 2: Run.** Expected: FAIL. Step 3: **Implement.** Step 4: **Run** `npm test` and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `Phone app: Other computers`.

---

### Task 30: Help, records and the rig (*Texts, help and records*)

**Files:**
- Modify: `server/help/admin/admin-transcoding.md` (28–74), `server/help/troubleshooting/buffering.md`, each with four translations; `docs/{REMOTE_TRANSCODING,PLAYBACK,PERFORMANCE,API,FEATURES,INSTALL,decisions,backlog}.md`, `CODEMAP.md`; `scripts/conversion-rig.mjs` (a case `speed`), `server/src/services/diagnostics.ts`
- Test: `server/test/help.test.ts`, `server/test/diagnostics.test.ts` (new; today's test is in `help.test.ts:378`; one download every 30 s for each admin)

**Interfaces:**
- Uses: `lastChoices()` (16).

**Decisions:**
- The section "Other computers' GPUs: remote workers" becomes "Other computers": for both modes, with or without a card; what *Use it*, *Pause* and *Automatic* do (*Never* also holds in Advanced mode, whatever is in the list); one sentence that the server shows how many films each manages; that the limit counts the server's own conversions; that a line of 100 Mbit/s carries about three Full HD films at once. The paragraph *Load balancing* (36) says what the switch *Fall back to the CPU* now does for other computers (Task 26). The article "Let other computers help" waits for the app.
- `buffering`, new: a film can change computers when the one it is on is too slow. The rows for the notes of Tasks 18 to 20 are there already; read them once more together.
- `decisions.md`: new entries replace those of 2026-12-01 about Basic mode (44) and the limit (46) and of 2026-12-24 about no smaller picture on workers (304); new: making room goes by device, and the points 2 to 20 of *Where this plan reads the spec more closely*, with the measurements.
- `REMOTE_TRANSCODING.md`: the new messages with their fields, tickets, one address and when it is checked, the speed and line tests, choice by the rule; "When a worker is too slow" anew.
- The diagnostics file gets, for each device, its figures, the films' values, line, state and `lastChoices()`; no titles, no names of people.
- The rig's `speed`: the test's figure against a 60 s film of each kind with the server's own command; the table goes into PERFORMANCE.md with the machine it was measured on.
- `FEATURES.md` mentions other computers for the first time; `backlog.md`: 54, 192 and 212 looked at again.

- [ ] **Step 1: Write the failing tests:** in each language `admin-transcoding` quotes the section's name, the three choices, *Automatic* and *Pause* from the catalogue; the diagnostics file holds the figures and neither a title nor a user's name.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Write,** English first, then the four translations; run `node scripts/conversion-rig.mjs speed` with the shipped converter.
- [ ] **Step 4: Run** `help`, `i18n`, `diagnostics`, the whole web suite, `sync-types` with an empty difference. Expected: PASS.
- [ ] **Step 5: Commit** `Help and records: Other computers`.

---

### Task 31: All together, trial build and release (the last two only when the owner asks)

- [ ] **Step 1: One evening of films, here.** A real server without a card and two real workers by command, each with processor cores of its own (`taskset -c`, Linux only), as separate computers have, and a go-between in front of one; films of 360 lines, so that one core makes them faster than 1.5. (Not with the rig's `-readrate` converter: it holds each film and not the computer, and two films would show double the figure.) First one film on each of the three machines, alone there and all three at the same time, whose player takes every part as soon as it is there, until more than 300 s are made (about a minute), then closed: for films of 360 lines the test's figure is about 1.0 and the truth 5 to 6, and only that much film raises a figure (Task 23). Then ten films one after the other and up to five at once, with skips, a pause in Admin, a worker shut down, one line slowed to half. Pass: nobody stops for longer than a start takes, the limit is never crossed but by films that were playing, every figure is within 25 % of what a film alone shows afterwards, no converter, file or connection is left, memory is back where it was. As a script, `scripts/sharing-evening.mjs`, under 8 minutes; by hand, not in CI.
- [ ] **Step 2: Everything once more:** all suites, types, both builds, `worker-drops` `short` and `long`, `perf`, a review of the whole branch, the pull request green. Older versions by hand: the database of the new version opened by 1.0.60 and 1.0.64 (`git archive` into an empty folder): they start, a film plays, a worker by command connects; and forward again: choices and figures are still there.
- [ ] **Step 3: Trial build**, if the owner wants one: the next version with `-beta.1` on the branch, the Release workflow by hand with *publish* off. Never merge that version.
- [ ] **Step 4: Release**, on the owner's word only: the next free version in all version files, phone app too, the What's new files in five languages: said plainly that a home with one server sees little of it, what changes for homes with several computers, what was skipped, and the known limits. Pull request, merge; the tag and the release follow by themselves. Then the plan for the app.
