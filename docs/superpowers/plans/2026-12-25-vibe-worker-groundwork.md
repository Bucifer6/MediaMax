# Vibe Worker, release A: the groundwork on the server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Converted films survive a short network drop, a computer that goes away and a graphics card that fails, wherever the player allows it, and the faults found on the way are repaired.

**Architecture:** The decisions live in small pure modules that take facts and return an answer: which form a film has and whether a header fits (`filmForm.ts`), what becomes of a film whose machine can't go on (`filmAway.ts`), when a card is set aside and tested again (`cardsAside.ts`). `TranscodeJob.step()` gets one new stage, `lookAtMachine`, that asks them. On the worker a relay on 127.0.0.1 stands between FFmpeg and the server, so a broken line never reaches FFmpeg. The server keeps a worker's runs while its line is gone and answers at its return which to keep, pause or end.

**Tech Stack:** TypeScript (NodeNext, strict), Node 22, Fastify 5, node:sqlite, node:test, `ws`, the shipped FFmpeg 8.1.3 (Jellyfin build), React web player with hls.js 1.7.5, BrightScript, PowerShell and Inno Setup, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-25-vibe-worker-design.md`, *Release A*, *Texts, help and records*, *Tests* and *Before it goes out* (approved by the owner on 2026-12-25). Read both; where they differ, the spec wins, except for the points under *Where this plan reads the spec more closely*.

**Baseline:** branch `claude/intelligent-volta-lo3byb` at `f790dc58`; the code is that of release 1.0.58 (`3099d990`). Line numbers are from there; find the name if a line has moved. Suites on that code (GitHub, Linux, 2026-12-25): server 3311 tests, 3296 pass, 15 skipped, 0 fail; web 479, 477 pass, 2 skipped; phone and TV app 743, all pass.

**Version:** 1.0.59 to 1.0.61 became other releases while this was being built. Where this plan says 1.0.59, read 1.0.62.

**Commands** (from the repository root unless said otherwise):

| What | Command |
|---|---|
| One server test | `cd server && node --disable-warning=ExperimentalWarning --import tsx --import ./test/setup.ts --test --test-timeout=90000 test/<file>` |
| Server types and whole suite | `npm run build -w shared && npx tsc --noEmit -p server && npm test` |
| One web test / whole web | `cd web && node --import tsx --test test/<file>` / `npm run build -w web && npm test -w web` |
| One app test | `cd apps/mobile && node --experimental-strip-types --no-warnings --import ./tests/ts-resolve.mjs --test tests/<file>` |
| Roku | `cd apps/roku && npm ci && npm run lint` |
| Copy shared files | `node scripts/sync-types.mjs` (commit every copy it makes) |

Below, "server test `x`" means the first command with `test/x`. "The task's tests" always means the new ones plus those `CODEMAP.md` lists under "change → retest" for the files touched. **Every task ends the same way**, so its last step only names the commit: the task's tests, the server's types and whole suite pass; `CODEMAP.md` knows the new files and tests; a new server test about films, workers or cards is on the Windows list (`.github/workflows/ci.yml:80`), where none may be skipped.

## Global Constraints

- Only additions to the database (one new settings key, `transcodeCardsAside`; optional fields in stored reports and hellos): going back to 1.0.58 must stay possible.
- Old and new work together. A 1.0.58 worker (`vw_` key) converts as today with the new server, and a new worker as today with a 1.0.58 server. Apps already installed get today's answers; one that doesn't know `start_again` sees a 410, as before.
- A worker opens no port to the network. Its relay listens on 127.0.0.1 only. It runs only commands that pass its own strict check, exactly as today; the relay's addresses are put in after that check.
- Live TV, copied video (remux), converted downloads, Play To and DLNA keep their code and behaviour, except that live TV shares the repairs of Tasks 5 and 6 (same functions, no exemption for it) and, like every conversion, isn't offered a card that is set aside (Task 18). These pass **unchanged**: `live-*`, `hls-continuity`, `livetv-*`, `converted-download`, `renderers`, `jellyfin-playback`, `perf`.
- In hand: what the player has (the estimate from step 1) plus the finished parts after it on the server. At **15 s** in hand *(start)* a film that can move moves. A film that can't gets "start again" only when its film is used up, and while its worker is away only after **5 s** of being away *(start)*. A run whose worker is away for **60 s** *(start)* is lost. If the film in hand isn't known or not to be trusted, 15 s count from the player's first request for a missing part.
- Workers that keep their runs are asked every **5 s** and given up after **10 s** without a word; all others every 20 s and after 60 s, as today.
- A worker's converters go on for up to **120 s** without the server. It tries again after 1, 2, 4, then every 5 s for 2 minutes, later up to every 30 s. Each try gets 3 s, and the pause counts from the start of the try.
- Relay: opening a line at most 3 s, a line that stands still for 10 s is dropped, at most 256 MB wait in memory.
- A card set aside is tested at once, after 1, 5 and 30 minutes, then every hour, and at each start of Vibe on that PC. Failing in a film again within a day of passing: aside for at least 1 h, then twice as long each time *(start)*. Such a test is one short conversion on that card alone.
- NVIDIA's limit: 12 films for the whole PC (checked on 2026-12-25; professional cards stay without a limit, as today).
- "Start again" is HTTP 410 with the code `start_again`. `conversion_failed` keeps its meaning.
- The debug lines `Conversion <id>: run from part <n> (<why>)`, `… the run from part <n> ended after part <m> …`, `nothing new for <s> s` and `…; continued on …` keep their words: `scripts/worker-drops.mjs` counts by them. Every new decision (away, back, moves, lost, start again, card suspected, set aside, back in use) writes one line with the job's id and the reason, once.
- Every text a person sees exists in en, es, fr, it and ro, edited only in `shared/src/locales`, then synced. Old wordings that older servers and workers still send stay translatable.
- *(start)* values stand together in one exported object per module, so that a trial can change them in one place.
- The repository is public: until 1.0.59 is out, commits and the pull request say what is protected, not how it could be used.
- Multi-line edits go through a script file (L10). A pass on Linux proves nothing about Windows (L11). A check that could pass for the wrong reason gets a positive control (L30).

## Where this plan reads the spec more closely

Found while planning; the owner sees this list with the plan.

1. **Only another machine's header is judged.** The same machine, made the same way, carries on as today: newly encoded FLAC differs by 22 bytes between two runs of the same machine, and a strict comparison would stop such films for nothing.
2. **The 5 s count from the moment the worker is away**, and hold also before a try on a machine of the same kind. Otherwise a drop of 1 s right after a skip would end in a stop.
3. **Nothing sent since a start or skip counts as nothing with the player**, for every player: only the parts that lie finished on the server from there on count. Without any, such a film moves at once instead of after 15 s.
4. **A card is blamed only with proof**: another device has made the very place at which it failed, and the processor of the same PC hasn't failed there too. Until then only this film avoids the card, for 10 minutes. A single card with *CPU fallback* off is therefore never set aside.
5. **The same film failing again on a card doesn't lengthen its time aside** (some films are too large for a card for good). The time aside grows to 24 h at most.
6. **"If it fails: Stop" holds for failures only.** A machine that is away hasn't failed, so its film may move.
7. **At 256 MB the relay holds back the film**, not the answers: FFmpeg ignores the answers to its uploads (measured) and only waits when it gets no more film.
8. **In release A a worker says goodbye** on Ctrl+C, SIGTERM and a closed console window. Sleep and shutdown are noticed as silence after 10 s; the app in release B says goodbye there too.
9. **Roku** can't see the code of an answer. Its new rule holds for a converted film that has already shown a picture.
10. **Vibe's own Android player** (an option in the app's settings) doesn't start again by itself in release A. It shows its error screen with *Play with the standard player*, which goes on at the same place, as today.

## Review Focus

Five cases the spec implies but doesn't spell out, most likely first. Each has a test in the task named.

1. **Weak Wi-Fi: the line drops for 2 s again and again.** Expected: one run, every part once, no pile-up of converters or connections (Tasks 17 and 24).
2. **The viewer pauses, skips or closes the film while its worker is away.** Expected: a paused film just waits; a skip goes on at once elsewhere if it can; after closing nothing is left running on the worker (Task 17).
3. **Two people watch films from the same worker when it goes away**, one that can move and one that can't. Expected: each is judged by its own film in hand, and the return of the worker serves both (Task 17).
4. **The server itself restarts (an update) while a worker converts.** Expected: the worker's old converters end when it is back, films start again at the same place, nothing converts for nobody (Tasks 16 and 24).
5. **A damaged film, or one that no card can do, is played again and again.** Expected: it plays or fails as far as it can, and the card isn't taken away from everybody else for hours (Task 20).

## File structure

| File | Responsibility |
|---|---|
| `server/src/services/filmForm.ts` (new) | Pure: codec and container of a film; which films get a header with each part; whether a new header fits the one already sent |
| `server/src/services/filmAway.ts` (new) | Pure: a film whose machine can't go on waits, moves or starts again |
| `server/src/services/cardsAside.ts` (new) | Which cards are set aside, why and until when; when they are tested again; which card is only suspected |
| `server/src/worker/relay.ts` (new) | Between FFmpeg and the server on a worker: whole parts until they arrive, the film from the byte where it broke off |
| `scripts/worker-drops.mjs` (new) | Real server, real worker and a go-between that closes or silences the line; decodes what came out |
| `server/src/services/transcoder.ts` | The job: new stage `lookAtMachine`, one way to change machine (`switchTo`), headers per run and per part |
| `server/src/services/partStore.ts` | Also: which run made a part |
| `server/src/services/filmInHand.ts` | Also: nothing sent yet; the part after what the player has |
| `server/src/services/gpuSelect.ts` | Also: cards set aside, the processor in their place, room by PC |
| `server/src/services/hwdetect.ts`, `util/tool.ts` | Tests that end in time, processor first, cards compared at each start, one card alone |
| `server/src/services/workers/{protocol,registry}.ts`, `routes/workers.ts`, `worker/main.ts` | Runs that outlive the line, on both sides |
| `server/src/services/abr.ts`, `playback.ts`, `room.ts` | One form and one memory of headers for all qualities of a film; `headerPerPart` |
| `web/src/player/*`, `apps/roku/…/PlayerScreen.brs` | "Start again" at the same place |
| `packaging/windows*/…`, `.github/workflows/{ci,release}.yml` | The program folder in tray mode; the drops in CI |

**Order.** As numbered, except Task 1, which comes after Task 27. Tasks 1 to 9 repair and stand alone. 10 to 13 let films change machines. 14 to 17 deal with a machine that is gone, 18 to 21 with cards, 22 to 25 with the worker. The branch could be released after every task except 8, which needs 9 (only there is what is incomplete tested again): no worker names its runs before Task 24, and by then the server keeps them. Tasks that change `transcoder.ts` are never built side by side.

---

### Task 1: Setup locks the program folder in tray mode too (A1, 13)

**Files:**
- Modify: `packaging/windows-installer/tray-data-access.ps1`, `packaging/windows-installer/vibe.iss` (`SetupTrayMode` 417, `CurStepChanged` 517), `packaging/windows/install-service.ps1` (248–259), `.github/workflows/release.yml` (setup test 269–496: a new part 3b between part 3, 452, and part 4, 463), `docs/INSTALL.md` (after "Who can open the data folder", 132)

**Interfaces:**
- Produces: `tray-data-access.ps1 -ProtectAppDir -AppDir <folder> -ResultFile <file>` (writes `locked`, or `program-files` when nothing was to be done; exit code 1 on failure); in it `Test-UnderProgramFiles([string]$Dir)` and `Set-ExactAccess([string]$Dir, $Rules)` (today `[string]$ModifySid`).

**Decisions:** The same list as in background mode: SYSTEM and Administrators full control, users read and execute, nothing inherited. The list is *replaced* in one step, contents included, in both modes. Both scripts ask `Test-UnderProgramFiles`, which is true only for a folder that really lies in one of the two Program Files folders. Locking is the first thing `SetupTrayMode` does. If it fails (exFAT has no access lists): an error like the one for the data folder, and the updater isn't registered.

- [ ] **Step 1: Write the check** in `release.yml`, part 3b, with two helpers after `Probe` (350): `AssertAppAccess` (only the three entries, users without any right to write) and `ProbeApp` (as `vibeother`: reading and starting what is in the folder works, creating a file or changing one of Vibe's doesn't). The program folder is one of the test's own, outside Program Files. A folder without protection must fail `ProbeApp` first (positive control, in place of a run that fails). Then: install in tray mode; update; install with the service task; after each both checks pass. Uninstall, set `$app` back.
- [ ] **Step 2: Implement** both scripts and `vibe.iss`.
- [ ] **Step 3: INSTALL.md:** a program folder outside Program Files is locked too: only administrators may change it, other accounts may start what is in it. Give Vibe a folder of its own.
- [ ] **Step 4: Push and run** the Release workflow by hand on the branch, *publish* off, once. (Built and pushed after Task 27, shortly before the release: the check can only run once it is public.) Expected: PASS, parts 1 to 4 too (they prove that the data folder's access hasn't changed). These tests run nowhere else. If GitHub refuses the run for the budget: go on, and write into Task 28's list that this wasn't checked.
- [ ] **Step 5: Commit** `Setup: the tray app's program folder is locked too`.

**Watch out:** if the data folder lies inside the program folder, the lock comes before the data folder's grant. `vibeother` is deleted at the end of part 4. Setup runs Windows PowerShell 5.1, the workflow `pwsh`.

---

### Task 2: The rig's 4K HDR film is HDR again (A1, 15)

**Files:**
- Modify: `scripts/conversion-rig.mjs` (`makeFilms` 213–243), `docs/PERFORMANCE.md` (203–210, 244–248, 257)

**Interfaces:**
- Produces: `const FILMS_VERSION = 2` (in `made.txt`; another or none: the films are made again); `checkHdr(file)` throws unless ffprobe says `color_transfer` `smpte2084` and `color_primaries` `bt2020`; `film(…, marks = '')`, added to the picture's filter.

- [ ] **Step 1: Write `checkHdr`** and call it right after the 4K film is made. Run `node scripts/conversion-rig.mjs copy` with the shipped converter and an empty `--films` folder. Expected: FAIL, "the 4K film has no HDR mark (color_transfer unknown)". (With Ubuntu's FFmpeg 6.1 it passes before the repair.)
- [ ] **Step 2: Mend it:** `setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc` at the end of the 2160p film's filter only. Remove old names before `linkSync`. Run again: PASS, `ok: true`, `pictures: 0`. A folder with the old `made.txt` is made again.
- [ ] **Step 3: Measure** 12 s of the film with the server's own command (`veryfast`, 1080p, 8 Mbit/s, 4 s parts), two runs each, the converter's CPU time divided by 12. Measured while planning (4-core Xeon, 2.3 GHz): 4K HDR 3.3 and 3.2, its 1080p copy 0.9 and 0.9 CPU-seconds per second of film. More than a quarter off: write both down with their machines.
- [ ] **Step 4: Correct PERFORMANCE.md:** 3.2 and 0.9, the old 5.7 and 1.3 beside them with their date and the remark that their film wasn't recorded; the `copy` row says that it was measured with the unmarked film.
- [ ] **Step 5: Commit** `Rig: the 4K HDR film is HDR again, its cost measured anew`.

---

### Task 3: A test that breaks the line between a real server and a real worker

**Files:**
- Create: `scripts/worker-drops.mjs`

**Interfaces:**
- Uses: the built server, `vibe worker --server --key --ffmpeg --data`, the debug lines named in Global Constraints.
- Produces:

```
node scripts/worker-drops.mjs <short|long|<how>:<seconds>[:<film>]>
     [--root <checkout or unpacked release>] [--ffmpeg <folder>] [--work <folder>]
```

`<how>`: `closed` (both sides reset, new connections refused), `silent` (nothing closes, nothing passes), `closed-worker` (only the worker's side is reset). One line of JSON per case: `{ how, seconds, films: [{ name, sessions, startAgain, runs, stops, errors, parts, pictures, wanted, decoderErrors }], convertersLeft, ok, why }`; exit code 1 when one fails.

**Decisions:** One film of 15 minutes, 640x360 H.264 at a constant 2 Mbit/s with AC-3, watched by two players at once: *movable* can't play AC-3 (`.ts` parts), *fixed* can (`.m4s`). The go-between passes four times the film's rate. Players keep 30 s ahead, ask for one part at a time and report every 10 s. The list has one entry, the worker's processor, with *CPU fallback* on. Every film is decoded at the end: counting pictures isn't enough (a broken film had them all). "Another header" gives the worker's entry *Higher quality* and the server `ultrafast`.

| Case | movable | fixed, same header | fixed, other header |
|---|---|---|---|
| 2 s and 30 s, three ways, 60 s ready | one session, **exactly one run**, no stop | the same | the same |
| 30 s, about 18 s in hand | moves once, no stop | moves once, no stop | one 410, only when all is used up; new session within 4 s of the old place, playing within 10 s |
| 300 s, three ways | as the row above; the worker's old run isn't taken up again; its converters are gone 130 s after the drop | the same | the same |

Always: pictures = 96 × parts, no decoder errors, no errors but that 410, no converter left. `short` is the first two rows (about 3.5 minutes), `long` the third (about 6).

- [ ] **Step 1: Write the script** with the table as its checks.
- [ ] **Step 2: Run `short`** against today's code. Expected, as measured on 1.0.58: FAIL for `closed` and `closed-worker` (both films leave the worker at once), for `silent:30` ("nothing new for 20 s") and for the other header (`decoderErrors` far above 0); PASS for `silent:2`. No viewer stops in any of the plain cases: that alone would prove nothing.
- [ ] **Step 3: Commit** the script alone, not yet in CI: `A test that breaks the line between server and worker`.

**Watch out:** drop after 20 s of playing in the 30 s cases; watch well past the change (12 s weren't enough, 26 s were); take proxy and `VIBE_*`/`MEDIAMAX_*` variables out of the children's environment; count only errors of the h264 decoder, not `non monotonically increasing dts`.

---

### Task 4: Copied DTS sound on workers, making a key, and Remove at once (A1, 7 and 14; A4)

**Files:**
- Modify: `server/src/services/workers/protocol.ts` (`VALUE_OPTIONS` 82–109), `server/src/routes/workers.ts` (201–204, the `attach` call 73, `watchSource` 111–119), `server/src/services/workers/registry.ts` (`Connection.close` 36, `deleteWorker` 98–104, `RemoteProcess.release` 376), `docs/REMOTE_TRANSCODING.md`
- Test: `server/test/remote-workers.test.ts`, `server/test/security-fixes-2.test.ts`; helper `workerJob` in `server/test/film-jobs.ts`

**Interfaces:**
- Produces: `VALUE_OPTIONS['-bsf:a'] = /^dca_core$/`; `attach(id, hello, send, close: (now?: boolean) => void)`, where `close(true)` cuts the line and `close()` stays the polite one for a replaced connection; `RemoteProcess.sends(film: Readable): void`, broken off (without an error) by `release`. `workerJob()` also returns `closes: (boolean | undefined)[]`.

**Decisions:** Making a key uses `requireAdminDevice` and writes one line in Activity, type `worker.pair`, `<name> paired the worker <worker>`, severity `warning`, never the key. List, rename, remove and detect stay as they are. `deleteWorker`: save the list, take the connection out, end every run of that worker (`finish(1, null, 'the worker disconnected')`, then `release`), then `close(true)`. Its films then look for the next machine with this one already gone.

- [ ] **Step 1: Write the failing tests.** In the sweep "every command the transcoder builds…" a variant with a DTS core (`audioPlan: { codec: 'copy', delivery: 'dts-core', bsf: 'dca_core', … }`). Among the refused commands, as positive controls: `-bsf:a dca_core,noise=drop=1` and `-bsf:a noise=amount=1`. "an API key can't pair a worker, and pairing one leaves a line in Activity": 403 `api_key_not_allowed` and no new worker; with a device 200, and the newest `worker.pair` line has the admin's id, names the worker and doesn't contain the key. And:

```ts
test('a computer that is removed: its line is cut, its run ends and its addresses give and take nothing more, at once', async () => {
  // a 64 MB film, half read when the worker is deleted
  assert.equal(reg.deleteWorker(w.worker.id), true);
  assert.deepEqual(w.closes, [true]);
  assert.equal(reg.workerOnline(w.worker.id), false);
  assert.deepEqual([await w.put(0, 'late', 1), await w.read()], [404, 404]);
  assert.equal(await complete, false, 'what is being sent then breaks off');
});
```

- [ ] **Step 2: Run** both files. Expected: `option refused: -bsf:a`; 200 instead of 403; `closes` is `[undefined]`.
- [ ] **Step 3: Implement.** Loop over a copy of `jobTokens`: `finish` can start a new run at once.
- [ ] **Step 4: Run** them again, also `worker-socket`, `film-source-lost`, `film-job-failures`. Expected: PASS.
- [ ] **Step 5: Commit** `Workers: copied DTS sound, keys only from an admin's device, Remove at once`.

---

### Task 5: Count, search and step down by the machine that does the work (A1, 1 to 3)

**Files:**
- Modify: `server/src/services/transcoder.ts` (`workerEncoderWorks` 683–687, the `jobLoad.set` lines 1180–1185, `tryFallback` 1509–1581), `docs/decisions.md`
- Test: `server/test/film-job-failures.test.ts`, `server/test/remote-workers.test.ts`, `server/test/hwaccel.test.ts`

**Interfaces:**
- Produces, private to `TranscodeJob`, for Tasks 15, 17 and 20:

```ts
/** Go on with this entry of the list: device and codec, and nothing left of the ways tried on the last one. Starts nothing. */
private switchTo(pos: number): void;
/** The last part of tryFallback, from `onFailure === 'stop'` on: the next entry, and its run. */
private moveOn(resumeAt: number, msg: string, codecSwitchOk: boolean): boolean;
```

- `nextEntry(codecSwitchOk: boolean): number` keeps its signature (a test calls it).

**Decisions:**
- A listed processor counts under its own entry; a card's entry whose command fell back to the processor still counts as `software`.
- A processor skips the steps only a card has and goes on to `moveOn`: the search no longer ends at the server's processor. The last resort `software` is left out when the entry that failed is `local:cpu` itself.
- The order on one card is the spec's: tone-mapping curve, subtitles, tone mapping, **decoding, then H.264** (today H.264 comes before decoding). The step to H.264 no longer asks this server's encoders.
- `switchTo` also clears the subtitle override and `film.restarted`: the next device gets its own tries.
- `workerEncoderWorks('none', 'h264', …)`: true when the report lists libx264 and that test is missing or skipped; false when it failed or there is no report. So a worker always offers its processor.
- When the entry that failed is a worker's or a processor, the reason reads `<from>: <msg>; continued on <next | this server's CPU>` (the web translates it already). `… failed, used software` stays for a card of this server.

- [ ] **Step 1: Write the failing tests:**

```ts
test('a processor that stands in the list counts at its entry', …)            // [entry('cpu'), entry(SOFTWARE_ENTRY)] is [1, 0]
test('after this server\'s processor the next machine in the list is tried', …) // [cpu, card], the first run fails: entry 'card', hwFallback /^My processor: .*; continued on Card$/
test('the last resort is no other machine than the listed processor of this server', …) // [cpu, software] fails always: 3 runs, 410
test('HEVC that fails on a worker is made in H.264 there, whatever this server can make', …)
  // encoders: ['hevc_videotoolbox', 'hevc_videotoolbox', 'h264_videotoolbox']
test('a worker\'s processor is offered without its test, but not when it failed it', …)
```

`hwaccel.test.ts` 550–554 changes on purpose: the reasons for decoding and for H.264 swap places.
- [ ] **Step 2: Run.** Expected: `[0, 1]`; entry `cpu` instead of `card` (its second try works); two runs, both HEVC; `false` for the worker's processor.
- [ ] **Step 3: Implement**, `switchTo` first: with that alone every old test still passes.
- [ ] **Step 4: Run** the three files and `film-job`, `film-source-lost`, `film-disk-full`, `live-input-failure`, `room-jobs`. Expected: PASS.
- [ ] **Step 5: Commit** `Conversions: count, search and step down by the machine that does the work`.

---

### Task 6: NVIDIA's number, its limit for the whole PC, and Auto by machine (A1, 4 to 6)

**Files:**
- Modify: `shared/src/types.ts` (`HwMethodResult` 1973), `server/src/services/hwdetect.ts` (`Candidate` 214, `planCandidates`, `testMethod` 362), `gpuSelect.ts` (`ResolvedTarget` 47–70, `resolveTarget` 135, `planChain` 189, `jobLoad` 204–221), `hwaccel.ts` (`maxEncoderSessions` 665), `transcoder.ts` (`detectCacheKey` 309, `jobLoad.set`), `workers/registry.ts` (`normaliseReport` 177), `abr.ts` (232–234, 412–450), `playback.ts` (1128–1129, 1194), `config.ts` (133)
- Test: `gpu-select`, `hwaccel`, `streaming`, `film-job`, `remote-workers`

**Interfaces:**
- Produces:

```ts
// shared HwMethodResult: NVENC on Windows, the card's number among NVIDIA's cards, which FFmpeg wants. `gpuIndex` counts every graphics card.
cudaIndex?: number;
// gpuSelect.ts
interface ResolvedTarget { /** What `physicalLimit` is counted over, when that isn't this card alone. */ limitKey?: string }  // 'local:nvenc' | 'worker:<id>:nvenc'
interface RunningJob { limitKey?: string }                    // LoadView.physical(k): jobs whose physicalKey or limitKey is k
export function hasRoom(e: ResolvedTarget, load: LoadView): boolean;
```

- Goes: `sessionEncoderLimit`, `hardwareHasRoom`, `adaptiveEncoderCount`, `managers`, `singleEncoders`, the hook `otherEncoders`.

**Decisions:** `gpuIndex` keeps its meaning, so stored settings and device keys stay valid; only the command uses `cudaIndex ?? gpuIndex`. `cudaIndex` is the rank among adapters of vendor `nvidia`; adapters of unknown vendor (virtual displays), which are offered as NVENC too, are numbered after them. For a Windows report without the field (older worker) `normaliseReport` fills in the same rank, the vendor taken from `deviceName` (`vendorFromName`). The stored report's key becomes `v: 5` (the old test ran with the wrong number); no later task raises it again. `process.env.CUDA_DEVICE_ORDER ??= 'PCI_BUS_ID'`, so that NVIDIA counts by slot like `nvidia-smi`. Auto quality: at most two encoders, and the second only while every busy quality's machine still has room (`hasRoom` of its entry).

- [ ] **Step 1: Write the failing tests:** "on Windows NVIDIA's number counts only its own cards" (Intel first, then NVIDIA: `[gpuIndex, cudaIndex]` is `[1, 0]`, the resolved number 0, the key unchanged; with an unknown adapter before both NVIDIA still has 0 and that one 1); "two GeForce cards share the PC's twelve films; a professional one beside them doesn't count" (six on each: only `software` is left); "an old Windows worker's NVIDIA cards are numbered among themselves"; "Auto quality: the old quality is stopped first when its machine has no second place, and only then" (processor with `maxJobs` 1: `killed` true; a leftover Basic method in Advanced: false). On purpose 8 becomes 12 in `gpu-select` ("an entry follows its device key…") and `hwaccel` 634; `streaming` 285–288 and `film-job` 425–446 go with the functions they test.
- [ ] **Step 2: Run.** Expected: `cudaIndex` undefined and number 1; both cards still in the list; `killed` false, then true.
- [ ] **Step 3: Implement.** `canStartExtra` runs inside `RenditionManager`'s constructor: use only `latest` in it. `testMethod` builds its own target: it needs the number too. `normaliseReport` drops every field it doesn't name.
- [ ] **Step 4: Run** the five files, `live-hls-abr-switch`, `room-jobs`. Expected: PASS. *A real PC with an Intel and an NVIDIA card stays on Task 28's list.*
- [ ] **Step 5: Commit** `Conversions: NVIDIA's own card number, its limit for the whole PC, and Auto by machine`.

---

### Task 7: A hardware test is over when its time is up (A1, 9)

**Files:**
- Modify: `server/src/util/tool.ts` (`ToolResult` 4, `askTool` 27–78), `server/src/services/hwdetect.ts` (`runFfmpeg` 27–62), `server/src/worker/main.ts` (`stop` 205–217)
- Test: `server/test/hardware-test.test.ts` (new), `server/test/worker-socket.test.ts`

**Interfaces:**
- Produces:

```ts
export interface ToolResult {
  status: number | null; stdout: string; stderr: string;
  timedOut: boolean;
  /** It couldn't be started: the system's words. */ failed: string | null;
  /** Only when it was given up: whether it is still there. */ stillThere?: () => boolean;
}
export interface RunResult { ok: boolean; error: string | null; fps: number | null; timedOut: boolean; stillThere?: () => boolean }
export function runFfmpeg(args: string[], timeoutMs = TEST_TIMEOUT_MS, bin = config.ffmpeg): Promise<RunResult>
/** What the hardware tests run (tests give another one). */
export const hardwareTest = { run: runFfmpeg };
```

**Decisions:** `runFfmpeg` goes through `askTool`, so one place ends programs. Limits (20 s; 60 s for the HDR clip) and error texts stay letter for letter: the apps translate them. While a card's last program is still there, no new test starts on that card; it answers with the same error. The worker's `stop` no longer waits for a test.

- [ ] **Step 1: Write the failing tests:** "a test that would never end is over at its limit" (the real converter with `-re` and an endless picture, limit 1000 ms: `[false, true, 'Timed out after 1s']` in under 4 s, and it is gone); "also when another program keeps its output open" (a script, not on Windows; limit 500 ms, under 3 s). In `worker-socket` (not on Windows): "a worker that is stopped while a hardware test hangs ends at once and takes the converter with it" (within 4 s).
- [ ] **Step 2: Run.** Expected: the second takes 15 s and FAILS, the worker still runs.
- [ ] **Step 3: Implement.** `failed` carries the system's words (`hwaccel.test.ts` 516 wants `/ENOENT/`).
- [ ] **Step 4: Run** both, `hwdetect-tools`, `hwaccel`. Expected: PASS, none changed.
- [ ] **Step 5: Commit** `Hardware test: over when its time is up`.

---

### Task 8: The processor first, each result stored at once (A1, 9 and 12)

**Files:**
- Modify: `shared/src/types.ts` (`HwMethodResult`, `HwDetectReport`), `server/src/services/hwdetect.ts` (`recommend` 274–288, `testMethod` 362, `initHardwareDetection` 465, `detectHardware` 504, `runDetection` 535), `transcoder.ts` (`setDetectReport` 360, `detectedMethod` 388), `gpuSelect.ts` (`methodFor` 106), `workers/registry.ts` (`normaliseReport`, `saveReport` 213), `workers/protocol.ts` (`welcome` 16), `routes/workers.ts` (75), `worker/main.ts` (59, 70), `shared/src/locales/*` (`admin.hwText.noHwEncoder`), `web/src/utils/hwText.ts` (62), `web/src/admin/HardwareDetect.tsx` (54), `apps/mobile/src/admin/{playback.ts,TranscodeParts.tsx}`
- Test: `hardware-test`, `gpu-select`, `keep-up-memory`, `worker-socket`, `hwaccel`; `web/test/hwText.test.ts`; `apps/mobile/tests/admin-playback.test.mjs`

**Interfaces:**
- Produces:

```ts
// shared, both optional
interface HwMethodResult { /** Its test took too long or hasn't run yet. This computer tests it again by itself. */ incomplete?: boolean }
interface HwDetectReport { /** Something in it is incomplete. */ incomplete?: boolean }
// gpuSelect.ts: not tried yet, neither a yes nor a no
export const untested = (m: Pick<HwMethodResult, 'incomplete' | 'encode'>): boolean => !!m.incomplete && !!m.encode.h264.skipped;
// hwdetect.ts
export const hardwareTest = { run: runFfmpeg, cards: () => findDevices() };
export function onHardwareTest(l: { running?: (on: boolean) => void; stored?: (r: HwDetectReport) => void }): () => void;
// transcoder.ts. `forget`: the device keys whose speeds are no longer true; left out: all, as today
export function setDetectReport(r: HwDetectReport | null, forget?: string[]): void;
// protocol.ts: the server's `welcome` gets
/** This server takes reports from the middle of a test. */ partReports?: true;
```

**Decisions:**
- Order of running: the processor's H.264, stored; the test clips; the processor's rest, stored; then each card whole, stored after each. The report keeps its order.
- A report from the middle holds what is new, for the rest what the last valid one said, else `works: false, error: 'not tested', incomplete: true`. It keeps the last `ranAt` (without one: the time this test began); only the last one gets a new `ranAt`, and only that one forgets speeds. For a worker the server decides by content: another `ranAt` or `ffmpeg` forgets the whole worker, otherwise only the devices whose methods differ.
- `methodFor` and `detectedMethod` skip `untested` methods: a card that wasn't tried counts as unknown, as without a report today. The server keeps a worker's stored result for a method that comes in untested.
- After a time-out the rest of that card isn't tested. Hardware is switched on by itself only from the last report of a test, never from one from the middle.
- A worker posts its stored reports one at a time; of those that wait only the newest, and a lost connection gives up the post under way. Reports from the middle go only to a server whose `welcome` has `partReports`; every other server gets only a test's last report, also at the welcome (1.0.58 would take a card that waits for its turn for a broken one).
- `Converts with its processor.` replaces the old sentence. Web and phone app translate both wordings to the same text: es *Convierte con su procesador.* · fr *Convertit avec son processeur.* · it *Converte con il suo processore.* · ro *Convertește cu procesorul său.* The badge uses the existing `admin.hardwareDetect.notTested`.

- [ ] **Step 1: Write the failing tests:**

```ts
test('the processor is first, and its result counts while a card is still being tested', async () => {
  const whole = detectHardware();                        // the card's run waits
  await until('the processor', () => method('none')?.works === true);
  assert.equal(tried[0], 'libx264');
  assert.deepEqual([report().incomplete, method('nvenc')!.works, untested(method('nvenc')!)], [true, false, true]);
  letGo();
  assert.equal((await whole).incomplete, undefined);
});
test('a card that hangs costs one time limit; the next card is tested', …)   // one run on card 0; [works, incomplete]: [[false, true], [true, false]]
test('until its turn comes a card keeps what the last test found, and films their speeds', …)
test('nothing is switched on from half a test', …)
```

`gpu-select`: "a card that hasn't been tried yet has no result". `keep-up-memory`: "a worker's report that differs in one card: only that card's figures go" (keys `nvidia:1` and `nvidia:10`), "a card that a worker hasn't tried yet keeps its result". `worker-socket`: "a worker sends its results one after the other, the newest last" (its server's welcome has `partReports`; the old tests' doesn't). Web and app: both sentences give `Converts with its processor.`; server: `recommend([]).reason` is that text.
- [ ] **Step 2: Run.** Expected: `untested` doesn't exist, the processor comes last, the old sentence.
- [ ] **Step 3: Implement.** `worker-socket` 259–293 count reports: give their `program()` the option `cards: []`; the assertions stay.
- [ ] **Step 4: Run** them, `remote-workers`, `hwdetect-tools`, `i18n`, whole web and app suites. Expected: PASS.
- [ ] **Step 5: Commit** `Hardware test: the processor first, each result at once`.

**Watch out:** ask `decodeTestArgs` before looking for the clip, or the processor says "No H.264 test clip". Forget one device's speeds with `` `${physicalKey}|` ``: without the bar `nvidia:1` takes `nvidia:10` along.

---

### Task 9: Compare the cards at every start and test what has changed (A1, 10)

**Files:**
- Modify: `shared/src/types.ts` (`HwDevice` 1953, `HwMethodResult`, `HwDetectReport`), `server/src/services/hwdetect.ts` (`parseNvidiaPci` 112, `parseWindowsAdapters` 125, `linuxDevices` 158, `windowsDevices` 197, `findDevices` 204, `initHardwareDetection`, `detectIfChanged` 519, `runDetection`; `devicesFingerprint` 510 goes), `workers/registry.ts` (`normaliseReport`), `worker/main.ts` (`welcome` 121–129), `docs/INSTALL.md` (390), `docs/REMOTE_TRANSCODING.md`, `docs/decisions.md`
- Test: `hardware-test`, `hwdetect-tools`, `gpu-select`, `worker-socket`

**Interfaces:**
- Produces:

```ts
// shared: HwDevice and HwMethodResult get `driverVersion?: string | null`; HwDetectReport gets
/** Windows: before anybody signs in, or on somebody's desktop. null: not known. */ runsIn?: 'background' | 'desktop' | null;
// hwdetect.ts
export interface CardList { devices: HwDevice[]; /** Kinds nobody answered for: that is no "none". */ unanswered: HwDevice['kind'][]; runsIn: 'background' | 'desktop' | null }
export async function askCards(platform = process.platform): Promise<CardList>;      // hardwareTest.cards becomes this; findDevices() stays: its `devices`
export function compareCards(before: Pick<HwDetectReport, 'devices' | 'runsIn'>, now: CardList):
  { devices: HwDevice[]; runsIn: CardList['runsIn']; /** Device keys. */ test: string[]; gone: string[] };
export function testDevices(keys: string[]): Promise<HwDetectReport>;                // these with everything, the others keep their results
export const watchTiming = { firstMs: 5000, soonMs: 600_000, hourMs: 3_600_000 };
export function watchHardware(o?: { firstMs?: number; restMs?: number }): () => void;
```

**Decisions:**
- Windows, one PowerShell call as today: `$ErrorActionPreference='Stop'; "session|$([Diagnostics.Process]::GetCurrentProcess().SessionId)"; Get-CimInstance Win32_VideoController | ForEach-Object { "$($_.Name)|$($_.PNPDeviceID)|$($_.DriverVersion)" }`. Session 0 is `background`. Linux: `nvidia-smi` with `driver_version` as a third column; if that is refused, today's two columns; for VA-API the text of `vainfo`.
- Different means: a new device key, or another version when both are known, or another way of running (then all cards, not the processor). A name alone is no difference. No answer keeps the last list. Gone counts only when Windows answered.
- When: the server 5 s after its start and every 6 h as today; a worker once per start of the program after its first `welcome`, then every 6 h. Again after 10 minutes, then hourly, while something was different, unanswered or incomplete. `VIBE_NO_HWDETECT=1` switches off the server's look only.
- `testDevices` keeps the stored `ranAt` (only a whole test renews it) and forgets only the tested devices' speeds. Its end counts as the end of a test: hardware may be switched on by itself then.
- A kept result takes its numbers (`id`, `gpuIndex`, `cudaIndex`, `device`) from the new list, also when another card has gone.
- All tests stand in one queue. A look that meets a test under way waits for it and judges the report stored then. Somebody who presses *Detect hardware* during a test of one card gets a whole one after it.

- [ ] **Step 1: Write the failing tests:**

```ts
test('compareCards', () => {
  assert.deepEqual(diff([rtx('1')], [rtx('1')]), { test: [], gone: [] });
  assert.deepEqual(diff([rtx('1')], [rtx('2')]).test, [KEY]);                                    // another driver
  assert.deepEqual(diff([rtx(null)], [rtx('2')]).test, []);                                      // wasn't known before
  assert.deepEqual(diff([rtx('1')], { devices: [], unanswered: ['windows-gpu'] }), { test: [], gone: [] });
  assert.deepEqual(diff([rtx('1')], []).gone, [KEY]);                                            // answered: no card
  assert.deepEqual(diff([rtx('1')], [{ ...rtx('1'), pci: null }]), { test: [], gone: [] });      // names only
});
test('another way of running tests every card, not the processor', …)
test('a new driver: only that card is tested, the other\'s result and figures stay', …)
test('a second card takes number 0: the first keeps its result under its new number', …)          // Windows: gpuIndex and cudaIndex; and back when that card is gone
test('a version that is learned later is stored without a test', …)
test('somebody presses Detect during such a test: a whole one follows', …)
```

`gpu-select`: three columns and the `session|0` line are read, `Name|PNP` alone still is. `hwdetect-tools`: programs slower than their limit give `unanswered`; on Windows for real `askCards()` names `runsIn` and leaves nothing unanswered, and the same call with an unknown class fails (positive control). `worker-socket`: "a worker with a stored report compares its cards once, not at each connection".
- [ ] **Step 2: Run.** Expected: `compareCards` doesn't exist; the worker never asks.
- [ ] **Step 3: Implement.** Parsers first: with today's a `session|0` line would become a graphics card.
- [ ] **Step 4: Run** them and `remote-workers`. Expected: PASS, none changed.
- [ ] **Step 5: Commit** `Hardware: cards compared at every start, only what changed is tested`.

---

### Task 10: The form of a film is settled once (A2)

**Files:**
- Create: `server/src/services/filmForm.ts`
- Modify: `server/src/services/transcoder.ts` (`TranscodeOptions` 137–208, `selectChain` 700–716, constructor 1066–1081), `abr.ts` (`createRenditionManager` 424–450), `playback.ts` (`spawnJob` 1187–1213)
- Test: `server/test/film-form.test.ts` (new), `server/test/remote-workers.test.ts` (287–306)

**Interfaces:**
- Produces:

```ts
// filmForm.ts
export interface FilmForm { codec: TranscodeVideoCodec; segmentType: SegmentType }
/** `first`: the first entry of the list for the wished codec. */
export function formOf(first: { hw: HwAccel; codec: TranscodeVideoCodec }, soundNeedsFmp4: boolean): FilmForm;
// transcoder.ts
export function settleForm(o: TranscodeOptions): FilmForm;
/** TranscodeOptions. Settled once per film, before its first part; missing: the job settles it itself. */ form?: FilmForm;
```

**Decisions:** H.264 when the first entry is a processor, else that entry's codec; fMP4 when the codec or the sound needs it, else MPEG-TS. A film settled as H.264 stays H.264 on every machine, also when only its sound makes it fMP4: `selectChain` then asks for H.264, so every entry of its list makes that. A film settled as HEVC or AV1 keeps the entries for its codec and for H.264 and never goes back up. `spawnJob` settles it before `levelFor`, so remembered speeds are those of the machine that gets the film; `createRenditionManager` settles it once (`base.form ?? settleForm(base)`) for all qualities. Live TV, copied video and sound alone keep today's lines.

- [ ] **Step 1: Write the failing tests:** the table of `formOf` (`nvenc h264` → h264, mpegts; `none hevc` → h264, mpegts; `nvenc hevc` → hevc, fmp4; `nvenc h264` with such sound → h264, fmp4); "a HEVC card further down the list changes nothing about an H.264 film"; "Auto: the card is gone between two qualities, and the second one has the names its list gives" (`setDetectReport` with the card failing; the part is served, no 404); "Auto: a card that comes back doesn't turn an H.264 film into HEVC"; "the remembered speed is looked up for the machine that gets the film". `remote-workers` 287 changes on purpose (all three entries H.264, MPEG-TS); its second half stays with a list set by hand.
- [ ] **Step 2: Run** `film-form.test.ts`. Expected: FAIL, no such module; with an empty module the Auto test gets 404.
- [ ] **Step 3: Implement.** The Basic mode warning in the constructor looks at the list after the form is applied.
- [ ] **Step 4: Run** it with `remote-workers`, `film-job`, `streaming`, `hwaccel`, `room-jobs`, `keep-up-memory`. Expected: PASS.
- [ ] **Step 5: Commit** `Conversions: codec and container are settled once for a film`.

---

### Task 11: Every run keeps its own header (A2)

**Files:**
- Modify: `server/src/services/partStore.ts`, `transcoder.ts` (`runFiles` 272, `run` 1148 ff., `initSegment` 1633, `beginRun` 1787–1829, `clearFiles` 1832, uploads 1967–1980, `filmPart` 2631, `filmInit` 2684), `workers/registry.ts` (`FilmUploads` 246, `whyNot` 302), `routes/workers.ts` (`store` 136–182, DELETE 185)
- Test: `server/test/film-headers.test.ts` (new), `remote-workers` (about 639), `film-job-failures` (514); helpers `film-stand-in.ts`, `fake-converter.mjs` (148)

**Interfaces:**
- Produces, for Tasks 12 and 15:

```ts
const runFiles = (run?: number, remote = false) => ({ list, init });   // () ff.m3u8 init.mp4 · (3) ff3.m3u8 init3.mp4 · (3, true) ff.m3u8 init3.mp4
// PartStore
run: number;
begin(run: number, from: number, stopBefore: number | null): void;
madeBy(n: number): number | null;
arrived(n: number, run: number): void;       // a worker's upload, by its own run
dropRun(run: number): number[];              // the parts thrown away
// FilmUploads
nameFor(file: string): string;               // 'init.mp4' -> 'init3.mp4', everything else unchanged
arrived(n: number): void;
```

**Decisions:** Workers go on sending `init.mp4`; the server stores it under the run's number, so nothing changes in their commands. A header is taken also after the end of its run (a late part needs it), a list isn't. A part of an fMP4 film is ready only when the header of its run is there and not empty. A run has lost its header when there is none, none is on its way, and either the run is over and its uploads are finished, or (a worker's run) its first part has been here for 5 s (`uploadGrace`). Then the run is ended if it is still at work, all its parts are thrown away (`dropRun`), and the next run begins at the part that is asked for. A second time in a row counts as a failed run, as with a run that is stuck. Who made a part: an upload says it; a part first seen when a run begins, or outside its range, belongs to the run before; any other to the present one. Films need no `init.served.mp4` any more: `filmInit` answers with the file of the run whose header went out first. Remux keeps it.

- [ ] **Step 1: Helpers:** `FAKE_HEADER` replaces the fake header's text; the stand-in converter writes a header of 200 bytes with its first fMP4 part.
- [ ] **Step 2: Write the failing tests:** "each run has its own header, and a part says which run made it" (parts from 0, then a skip to 300: `init1.mp4`, `init2.mp4`, `[madeBy(0), madeBy(300), madeBy(5000)]` is `[1, 2, null]`); "two runs of a worker both send init.mp4: both are kept"; "a part that arrives before its header waits for it"; "a run that ended without its header: one new run makes its parts again"; "a worker's header is lost while its run goes on: the run is ended after 5 s, and one new run makes its parts again"; "a late header of a run that is over is kept, a late list is not"; "the last part of a run that got its name after the next one began belongs to the run before"; "MPEG-TS parts wait for no header". On purpose: `remote-workers` ~639 gets the new names, `film-job-failures` 514 loses its `init.mp4` case.
- [ ] **Step 3: Run** `film-headers.test.ts`. Expected: FAIL, no `init2.mp4`.
- [ ] **Step 4: Implement** in this order: `PartStore`, `runFiles` and `beginRun`, uploads and DELETE, `filmPart`, `filmInit`. The new name is worked out before `run.unwanted(upload)` is asked, with nothing awaited between that question and the rename.
- [ ] **Step 5: Run** it with `film-job`, `film-disk-full`, `film-small-disk`, `film-requests`, `film-seam`, `film-in-hand`, `keep-up-job`, `keep-up-memory`, `room-converter`. Expected: PASS.
- [ ] **Step 6: Commit** `Conversions: every run keeps its own header`.

---

### Task 12: A header with each part, for players that ask for it (A2)

**Files:**
- Modify: `shared/src/types.ts` (`PlaybackRequest`, after `midFilmSize` 4836), `server/src/services/room.ts` (`FilmFor` 16–27), `filmForm.ts`, `playback.ts` (`partAsked` 361–385, `filmFor` 1152–1155, line 1482), `transcoder.ts` (`codecSwitchOk` 1544, `filmPart` 2631, `vodPlaylist` 2741), `abr.ts` (`renditionPlaylist` 174, `RenditionJob` 189, `media` 325, `segment` 338, `renditionRequest` 395), `server/src/routes/playback.ts` (279–417), `web/src/player/{deviceProfile,warmupCore,warmup}.ts`, `VideoPlayer.tsx` (388), `docs/API.md` (201–216)
- Test: `server/test/film-header-per-part.test.ts` (new), `room-jobs`, `streaming`; `web/test/{warmup,deviceProfile}.test.ts`

**Interfaces:**
- Produces:

```ts
// PlaybackRequest: the client goes on when every part brings its own header (EXT-X-MAP before each part), also from another encoder or codec. Also with `adaptive`.
headerPerPart?: boolean;
// FilmFor
headerPerPart: boolean;                                   // req.headerPerPart === true
// filmForm.ts: HEVC changes its header in mid-film only once that was seen on a real PC: then true
export const HEVC_HEADER_PER_PART = false;
export function takesHeaderPerPart(form: FilmForm, asks: boolean, hevc = HEVC_HEADER_PER_PART): boolean;
// TranscodeJob, and optional in RenditionJob
get headerPerPart(): boolean;
partHeader(n: number, ms?: number, signal?: AbortSignal): Promise<string>;
// abr.ts: renditionPlaylist(…, query, headerPerPart = false); RenditionManager.partHeader(id, n, signal?)
// web deviceProfile.ts
export const headerPerPart = (): boolean;                 // today the same players as midFilmSize, a function of its own
```

Addresses: `seg5_init.mp4`, in Auto `r1_seg5_init.mp4`, each as `#EXT-X-MAP:URI="…"` directly before the `#EXTINF` of its part, with the token's query. `init.mp4` and `r1_init.mp4` go on working.

**Decisions:**
- Decided by the settled codec and never changed later: the list is fetched once. MPEG-TS never; AV1 and H.264 when asked; HEVC when the switch is on.
- The web player always says so, for HEVC too, so the switch alone lifts that later. It isn't sent for casting, nor by apps, TVs, Safari, Firefox or Jellyfin apps. Not part of the plan's key: a prepared film takes what Play says (line 1482).
- The request for header *n* is a request for part *n*: same start, same 30 s, same answers. Header and part come 1 ms apart from hls.js, so whichever comes first counts as the ask, the other changes nothing; only parts count as film sent and for the speed.
- For these films `codecSwitchOk` holds also after parts went out.

- [ ] **Step 1: Write the failing tests.**
  - Lists: two parts give `['r0_seg0_init.mp4?q', 'r0_seg1_init.mp4?q']`; without the argument `['r0_init.mp4?q']`; for `ts` none.
  - The switch: `HEVC_HEADER_PER_PART` is `false`, and `takesHeaderPerPart` in both positions.
  - The job: "the header of part n waits for part n and is the one of the run that made it"; "the next machine may make another codec: parts and headers belong together" (AV1 card fails after part 3, H.264 from 4, no 410); "a header request that is given up no longer waits"; past the end 416, given up 410, not ready 503.
  - Over HTTP: "header and part asked for together count as one request" (`atOnce` 1); "only parts give a speed sample"; "Auto: r1_seg7_init.mp4 starts that quality at part 7".
  - `room-jobs`, like line 630: `true, false, 'true', 1, null`, missing → `[true, false, false, false, false, false]`; in Auto `true`; prepared and played both ways round.
  - Web: sent in Auto too, left out when false, never in `buildCastRequest`; `[Chromium, TV mode, iPhone]` → `[true, false, false]`.
- [ ] **Step 2: Run.** Expected: FAIL (404 for the new names, one map line, field missing).
- [ ] **Step 3: Implement.** The patterns at `routes/playback.ts` 280 and 330 don't match the new names: without a change such a request passes uncounted.
- [ ] **Step 4: Run** them with `film-in-hand`, `film-requests`, `live-hls-abr-switch`, whole web suite. Expected: PASS, no old test changed.
- [ ] **Step 5: Commit** `Conversions: a header with each part for players that can take it`.

---

### Task 13: Web player and Roku start again at the same place (A2)

**Files:**
- Modify: `web/src/player/hlsRecovery.ts` (4–40), `engine.ts` (125–135), `streamFailure.ts` (9–11), `VideoPlayer.tsx` (692), `apps/roku/components/screens/PlayerScreen.{brs,xml}` (`init` 28, `requestPlayback` 93, `onVideoState` 223, `onVideoError` 338, `playNext` 519, `restartAtCurrentPosition` 620), `apps/roku/README.md` (56), `docs/API.md` (214–217), `docs/backlog.md` (215 goes)
- Test: `web/test/{hlsRecovery,engine-hls,streamFailure}.test.ts`, `server/test/roku.test.ts`

**Interfaces:**
- Produces:

```ts
export const START_AGAIN = 'start_again';                 // hlsRecovery.ts: the `error` field of a 410 (server/src/app.ts:208)
export interface FatalCause { status?: number; decode?: boolean; reach?: number; again?: true }
export function answerCode(xhr: unknown): string | undefined;   // reads `response` only, text or bytes
error(type: string, message: string, status?: number, again?: boolean): void
```

```brightscript
function mayStartAgain() as boolean   ' at most 5 times in 10 minutes, the phone app's rule
```

**Decisions:** Web: `start_again` means a new session with the same file, quality, tracks and place, whether a picture was shown or not, within today's budget (5 in 10 minutes), and never counts against the file. Any other 410 stays as it is. Roku: a converted film whose conversion has shown a picture starts again as it was (`m.forced` kept), at most 5 times in 10 minutes, then "Playback failed"; everything else keeps today's single forced conversion; Live TV unchanged. The standard player of the phone and TV app has this rule already and needs no code; `VibeEngineScreen` keeps its error screen. No new text anywhere.

- [ ] **Step 1: Write the failing tests:** `hlsRecovery`: a 410 with `again` gives `{ status: 410, decode: false, again: true }`, without it exactly today's cause; `answerCode` for bytes, text and six kinds of rubbish. `engine-hls`: a 410 with that body on a part, a level and the manifest ends the stream once and says `again`. `streamFailure`: `again` reconnects whether shown or gone, until the budget is empty, and isn't given to `fileStopped`. `roku.test.ts` reads the source: `onVideoError` asks `convertedShown` and `mayStartAgain()` before the old way; `playNext` and `restartAtCurrentPosition` clear `convertedShown`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Never read `responseText` on a part: the browser throws there. In `onVideoError` first `if m.sessionId = "" then return`.
- [ ] **Step 4: Run** them, whole web suite, Roku lint, and unchanged `failure-policy`, `player-reconnect`, `file-follow` of the app. Expected: PASS.
- [ ] **Step 5: Commit** `Players: start again at the same place when the server says so`.

---

### Task 14: The rules for a film whose machine can't go on (A2 and A4)

**Files:**
- Create: `server/src/services/filmAway.ts`
- Modify: `server/src/services/filmForm.ts`, `server/src/services/filmInHand.ts` (beside `around` 80 and `value` 95)
- Test: `server/test/film-away.test.ts` (new), `film-form.test.ts`, `film-in-hand.test.ts`

**Interfaces:**
- Produces:

```ts
// filmAway.ts
export type Gone =
  | 'away'    // its worker is gone, and the run goes on there
  | 'lost'    // its worker is gone and the run is over; the worker may come back
  | 'left'    // its worker said goodbye, or was removed
  | 'failed'  // its card failed
  | 'header'; // the machine tried next writes another header
export interface GoneView {
  why: Gone; goneMs: number;
  /** The next machine: the film goes on there without a stop, or it may (its header is compared first); null: there is none. */
  next: 'yes' | 'compare' | null;
  /** What the player has plus the finished parts after it; Infinity: up to the film's end; null: unknown. */ inHandMs: number | null;
  /** How long ago the player first asked for a part that isn't there; null: it hasn't. */ missingMs: number | null;
}
export const goneLimits = { moveMs: 15_000, askedMs: 15_000, waitMs: 5_000, lostMs: 60_000, usedUpMs: 1_000 };
export function whatNow(v: GoneView, l = goneLimits): 'wait' | 'move' | 'start-again';
// filmForm.ts
export interface HeaderMemory { sent: { bytes: Buffer; maker: string } | null }   // one per film, in Auto one per quality
export function judgeHeader(sent: HeaderMemory['sent'], bytes: Buffer, maker: string): 'first' | 'same-maker' | 'same' | 'different';
// FilmInHand
get nothingSent(): boolean;       // nothing has gone out since the last start or skip
next(): number | null;            // the part after the film that the player has where the viewer is
```

`whatNow` asks in this order:
1. `inHandMs` is Infinity: wait.
2. `next` is `yes`: move at once, unless `away`. Then: under `moveMs` in hand, or, unknown, `missingMs` ≥ `askedMs`.
3. `away` and `lost` in their first `waitMs`: wait.
4. `next` is `compare`, and under `moveMs` in hand (unknown: `missingMs` ≥ `waitMs`): move.
5. Somebody asks, and under `usedUpMs` in hand (unknown: `missingMs` ≥ `askedMs`): start again.
6. Wait.

- [ ] **Step 1: Write the failing tests:**

```ts
const at = (o: Partial<GoneView>) => whatNow({ why: 'away', goneMs: 30_000, next: 'yes', inHandMs: 30_000, missingMs: null, ...o });
test('it can go on elsewhere: at its worker for as long as 15 s are in hand', () => {
  assert.deepEqual([at({ inHandMs: 15_000 }), at({ inHandMs: 14_999 }), at({ goneMs: 0, inHandMs: 0 })], ['wait', 'move', 'move']);
  for (const why of ['lost', 'left', 'failed', 'header'] as const) assert.equal(at({ why, goneMs: 0 }), 'move', why);
  assert.equal(at({ why: 'lost', inHandMs: Infinity }), 'wait');
});
test('it can\'t: a machine of the same kind is tried, then the player starts again when its film is used up', () => {
  const fixed = (o: Partial<GoneView>) => at({ next: null, inHandMs: 0, missingMs: 0, ...o });
  assert.deepEqual([at({ next: 'compare', inHandMs: 14_999 }), at({ next: 'compare', inHandMs: 0, goneMs: 4_999 })], ['move', 'wait']);
  assert.deepEqual([fixed({ inHandMs: 1_000 }), fixed({ goneMs: 4_999 }), fixed({ goneMs: 5_000 })], ['wait', 'wait', 'start-again']);
  assert.deepEqual([fixed({ why: 'left', goneMs: 0 }), fixed({ missingMs: null })], ['start-again', 'wait']);
});
test('nobody knows what is in hand: 15 s from the first request for a missing part', …)   // 14 999 wait, 15 000 move or start-again; compare from 5 000
test('a header is judged only when another machine made it', …)                            // null first; same maker, other bytes same-maker; other maker equal same, one byte off different
test('nothing sent since the start or a skip, and the part that comes after what the player has', …) // [true, null] → [false, 2] → after a skip [true, null]
```

- [ ] **Step 2: Run** the three files. Expected: FAIL, no such module.
- [ ] **Step 3: Implement.** `asked()` leaves an *empty* stretch, so `nothingSent` means that every stretch is empty. 1 s counts as used up because a player stops a little before the end of what it has.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `Conversions: the rules for a film whose machine can't go on`.

---

### Task 15: A film changes its machine, or starts again (A2)

**Files:**
- Modify: `server/src/services/transcoder.ts` (`TranscodeOptions`, `FilmState` 842–940, `moveOn`, `step` 1862, `giveUp` 2209, `refusal` 2622, `filmPart`, `filmInit`), `abr.ts` (`createRenditionManager`), `workers/registry.ts` (beside `workerReport` 69), `docs/API.md` (214–217), `docs/decisions.md`
- Test: `server/test/film-start-again.test.ts` (new); helper `pass(ms)` in `film-jobs.ts` (puts the film clock ahead in steps of 500 ms and calls `TranscodeJob.stepFilms`)

**Interfaces:**
- Consumes: `switchTo`, `moveOn` (Task 5), `PartStore.madeBy`, `dropRun` (Task 11), `takesHeaderPerPart` (Task 12), `whatNow`, `judgeHeader`, `HeaderMemory`, `nothingSent`, `next()` (Task 14).
- Produces:

```ts
// TranscodeOptions: missing: the job makes its own
headerMemory?: HeaderMemory;
// FilmState
/** Its machine can't go on with it (lookAtMachine): why, for how long, and the first part somebody has asked for since that isn't there. */
gone: { why: Gone; ms: number; lookedAt: number; missing: { n: number; ms: number } | null } | null;
startAgain: boolean;
// TranscodeJob, private
lookAtMachine(f: FilmState): void;
/** Ends the run and leaves the rest to lookAtMachine. */ leaveMachine(f: FilmState, why: 'failed' | 'header'): void;
goesOnAt(t: ResolvedTarget): 'yes' | 'compare' | 'no';
/** Forward in the list only, as today, without entries whose worker isn't online; the first 'yes', else the first 'compare'. Release B's rule takes its place. */
nextMachine(f: FilmState): { pos: number; how: 'yes' | 'compare' } | null;
inHandMs(f: FilmState): number | null;
giveUp(msg: string, startAgain = false): void;          // refusal: 410, 'This film has to be started again from here', 'start_again'
// registry.ts
export const workerFfmpegVersion = (id: string): string | null;   // hello.ffmpegVersion: the same text as ffmpegVersionString() here, not the report's number
```

**Decisions:**
- `goesOnAt`: *yes* while nothing of the film has gone out (a film with one header then begins anew there: the parts made so far are thrown away with `dropRun`, and the run begins at the part last asked for), for MPEG-TS (a machine that makes H.264 there), and for a film with a header per part; *compare* for the same codec, the same kind of encoder and the same FFmpeg version as the machine that wrote the header the player has (a version unknown on one side is worth the try); else *no*. After `header` no second machine is tried.
- For films `moveOn` asks `nextMachine` instead of `nextEntry`: *yes* moves at once; otherwise, when another machine stands further down the list (offline, or one it can't simply go on at), `leaveMachine(f, 'failed')`; when none does, as today: the same device is tried again, then `conversion_failed`. `onFailure: 'stop'` is honoured first.
- `maker` of a run: machine, encoder, FFmpeg version, height limit and the ways round tone mapping, subtitles and decoding; not the faster setting (its headers are equal, measured). The judgement falls once per run, before its first part goes out. *different*: end the run, `dropRun`, `leaveMachine(f, 'header')`. *same-maker* with other bytes: one line in the log.
- In hand, asked in this order: no player, or a prepared film nobody has started: unknown; `nothingSent`: the finished parts from the part last asked for; `!handCounts`, or no value yet: unknown; else `value` + the finished parts from `next()`. Up to the film's end: Infinity.
- `lookAtMachine` stands in `step()` between `filmRunEnded` and `restartStuck`. While `gone` is set nothing starts, gets stuck, steps down or makes room; finished parts still go out. `missing` stays when the request is closed (the web player asks again every 10 s), and after a try that ended in `header` it goes on from before that try. It ends when the part can go out (there, and its header not refused) or when the player skips.
- Before a film goes to **another** machine its old converter has gone (`waitUntilGone` 2454), as `keepUp` does it.
- The memory of the sent header lives in `createRenditionManager`, one per quality: it must outlive the job.
- The session stays after `start_again` and goes on answering reports with `{ ok: true }`.

- [ ] **Step 1: Write the failing tests** (`FAKE_HEADER`, a real `FilmInHand`; `onCard` with a second card of the same kind behind the first wherever a header is compared, plain `onCard` for "no machine with the same encoder"): "the next machine writes the same header: the film goes on" (runs from `[0, 4]`, no 410); "another header: nothing of that run goes out, and 410 only when the film in hand is used up" (20 s in hand: the request waits; 0.9 s: `{ statusCode: 410, code: 'start_again' }`); "nobody knows what the player has: 15 s after its first request for a missing part, a try in between included; a skip back into finished parts ends the count"; "a paused viewer isn't told to start again" (503); "finished parts still go out while it waits, and no run starts"; "a skip then is told at once"; "no machine with the same encoder: start again without another try" (one run); "one part alone with FLAC on the same machine is no other header"; "Auto: a quality that is made again on another machine is compared with what the player has"; "a film with a header per part goes on instead"; "a film that moves freely and fails on the last machine is tried there again, and then ends with `conversion_failed`"; "a prepared film with one header whose card fails before Play: the next machine makes it from its first part, no 410".
- [ ] **Step 2: Run.** Expected: FAIL; "another header" serves the wrong part.
- [ ] **Step 3: Implement:** memory and judgement, then `goesOnAt` and `nextMachine`, then the stage, then `giveUp` and `refusal`. End the run before `giveUp(…, true)`: `giveUpPlace` needs that, or the new session finds the card taken.
- [ ] **Step 4: Run** it with `film-headers`, `film-job` (796–829), `film-job-failures`, `film-disk-full`, `keep-up-job` (775), `keep-up-memory`, `room-jobs`, `remote-workers`, `hwaccel` (534–566). Expected: PASS, none changed. If one with fMP4 and `onCard` fails, look first whether its fake headers differ only because the run starts elsewhere.
- [ ] **Step 5: Commit** `Conversions: a film changes its machine where it can and starts again where it can't`.

---

### Task 16: A worker's runs outlive its line, on the server (A4)

**Files:**
- Modify: `server/src/services/workers/protocol.ts` (15–31), `registry.ts` (`Connection` 34, `workerOnline` 71, `attach` 119, `detach` 133, `endJobsOf` 142, `onWorkerMessage` 147, `RemoteProcess` 268–408, `startRemoteJob` 429), `server/src/routes/workers.ts` (`workerSocketTiming` 23, 42–94), `docs/REMOTE_TRANSCODING.md`
- Test: `server/test/remote-workers.test.ts`, `server/test/worker-socket.test.ts`; helper `workerJob`

**Interfaces:**
- Produces:

```ts
// worker → server. `runs`: every run it still has, also one whose converter ended while the line was gone. Missing: an older worker.
| { type: 'hello'; /* as today */ runs?: string[] }
| { type: 'job.alive'; jobId: string; waitsFor: 'network' | 'converter' | null }
| { type: 'goodbye' }
// server → worker. One answer per run named. Missing: an older server.
export interface RunAnswer { jobId: string; do: 'keep' | 'pause' | 'end' }
| { type: 'welcome'; /* as before, with Task 8's partReports */ runs?: RunAnswer[] }
export const MAX_UPLOAD = 512 * 1024 * 1024;            // from routes/workers.ts
// registry.ts
export const workerOnline: (id: string) => boolean;     // connected, with a server address, and no goodbye said
export const workerPaired: (id: string) => boolean;     // not removed
class RemoteProcess {
  away: 'line' | 'goodbye' | null;                      // emits 'line' when it changes
  /** The run ended because its worker is gone, can't be reached or no longer has it: nobody's failure. */ lost: boolean;
  waitsFor: 'network' | 'converter' | null;
}
// routes/workers.ts
export const workerSocketTiming = { pingMs: 20000, quietMs: 60000, keeps: { pingMs: 5000, quietMs: 10_000 } };
```

- `workerJob(name, options, hello: { runs?: string[] } = {})` also returns `leaves()`, `returns(runs?)` (left out: the latest run, or no list for an older worker), `goodbye()`, `welcomes()`. Every later task uses these.

**Decisions:**
- `attach` sends `welcome` itself, as the first message on the new line. Order: close the old connection; put in the new one; work out the answers; send; then tell the runs.
- Answers: a run of this worker that hasn't ended here gets `keep`, or `pause` when its film wants that; everything else `end`. A run it doesn't name is over: well if all of it is here, else `lost`. A worker without `runs`: all its runs end as today, now marked `lost`.
- `detach` of a worker with `runs`: its **films** are away, other jobs end as today. After `goodbye` the same with `'goodbye'`; that connection gets nothing more.
- While away the clocks of a run stand still (`RemoteProcess` has its own), uploads that still arrive are taken, a wish to pause is remembered.
- Silence: a look every `pingMs / 5`, and each look counts at most two look lengths, so a server that stood still doesn't cut off healthy workers.
- For a worker with `runs`, a film answer that succeeds sets `run.sourceLost = false` again (`watchSource`): its relay reads on after a failure. For older workers it stays as today.
- `job.alive` counts as something heard. Lists from a worker: at most 1000 texts of at most 200 characters, else it counts as an older one. `runs` never goes into the database.

- [ ] **Step 1: Write the failing tests:**

```ts
test('a worker that names its runs when it comes back keeps them, and hears which to pause and which to end', async () => {
  const w = await workerJob('Garage', {}, { runs: [] });
  w.job.start(0);
  const { jobId } = w.starts()[0], run = (w.job as any).proc;
  w.leaves();
  assert.deepEqual([run.exited, run.away, reg.workerOnline(w.worker.id)], [false, 'line', false]);
  run.kill('SIGSTOP');
  w.returns([jobId, 'gone.7']);
  assert.deepEqual(w.welcomes().at(-1).runs, [{ jobId, do: 'pause' }, { jobId: 'gone.7', do: 'end' }]);
  assert.equal(run.away, null);
});
```

Also: "a run that its worker no longer has: over well when all of it is here, lost otherwise" (`[0, false]` / `[1, true]`); "while its worker is away no upload counts as lost, and parts still arrive"; "a worker that can keep its runs reconnects before its old socket closes: they go on"; "goodbye: nothing new is started there, and its runs know it"; "the answer comes before anything else on the new line, and still says `partReports`"; "after a restart of the server every run a worker names is ended" (Review Focus 4). `worker-socket`, `keeps` at 50 and 200 ms: "a worker that can keep its runs is asked more often and given up sooner" (its twin without `runs` stays), "a server that stood still doesn't give up a worker that is there".
- [ ] **Step 2: Run** both. Expected: the new ones FAIL (`away` undefined, `exited` true), the old ones pass.
- [ ] **Step 3: Implement.** Loop over copies of `remoteJobs`: `finish` can start a run on the same worker within the loop, for ever. The new connection stands in `connections` before any run is told. `workerOnline` and `startRemoteJob` ask the same question. The timer is made anew at hello.
- [ ] **Step 4: Run** them with `film-job`, `film-job-failures`, `film-source-lost`, `room-jobs`, `keep-up-job`. Expected: PASS, none changed.
- [ ] **Step 5: Commit** `Workers: the server keeps their runs while the line is gone`.

---

### Task 17: A film whose worker is gone (A4; A1, 8)

**Files:**
- Modify: `server/src/services/transcoder.ts` (`ProcLike` 818, `run` 1148, `takeInParts` 1908, `filmRunEnded` 2087, `restartStuck`, `keepUp`, `chooseRun` 2487, `roomView` 2575, `lookAtMachine`), `docs/REMOTE_TRANSCODING.md`, `docs/decisions.md` (50 is replaced)
- Test: `server/test/film-away-job.test.ts` (new); the stub hands in `film-stand-in.ts` (92) and `room-jobs.test.ts` (57) get `nothingSent` and `next()`

**Interfaces:**
- Consumes: Tasks 14 to 16.
- Produces: `ProcLike` with `away?`, `lost?`, `waitsFor?` and the event `'line'`.

**Decisions:**
- `gone` begins when `proc.away` is set (`'line'` → `away`, `'goodbye'` → `left`), or when the run is over and its worker isn't online (`lost`; `left` when no longer paired). `away`, `lost` and `left` end when the worker is online again; `failed` and `header` stay until the film moves, also while their worker is online. At 60 s a run that is away is ended here and is `lost`.
- Time counts in looks of at most two steps, as in `takeInParts`: a server that stood still doesn't use up the 60 s.
- `proc.lost` is neither a failed try nor a fallback: that is A1, 8. Being online again while `lost` means: start there at once.
- When the machine changes: `f.rule.ok()`, and neither the pause between two skips nor the second for a gap applies.
- The reason keeps its words: `<from>: the worker disconnected; continued on <next | this server's CPU>`.
- A film that can move but has nowhere to go is treated like one that can't.
- Jobs that aren't films keep today's way.

| Stage in `step()` | While `gone` is set |
|---|---|
| `takeInParts` | parts are taken in; no time counts (for a lost header neither), and the part isn't timed |
| `restartStuck`, `keepUp`, `lookAtRoom` | nothing |
| `chooseRun` | still ends a run of a quality that was left or one that reached its last part; starts nothing |
| `pace` | as always: Task 16 remembers it |

- [ ] **Step 1: Write the failing tests:**

```ts
test('a drop of 2 s: the film goes on at its worker, and nothing is made twice', async () => {
  const { w, fake } = await playing({ seconds: 24 });       // parts 0 to 5 are here and with the player
  w.leaves(); pass(2000); w.returns();
  assert.equal(w.welcomes().at(-1).runs[0].do, 'keep');
  await w.put(6, 'part 6'); await ask(w.job, 6);
  assert.deepEqual([w.starts().length, fake.runs.length], [1, 0]);
});
test('away for longer: it moves to the next machine when less than 15 s are in hand', …)
  // 8 s: nothing; 10 s: one run here from 6; at the return 'end'; hwFallback /^Garage: the worker disconnected; continued on this server's CPU$/
test('one header: the player starts again only when its film is used up, and not in the first 5 s', …)
  // 23 s: part 5 is still served, 6 waits; then { statusCode: 410, code: 'start_again' }
```

Also: "a skip while its worker is away moves it at once"; "nobody knows what is in hand: 15 s from the first request, also when the player asks again every 10 s"; "finished parts on the server count as in hand"; "after 60 s the run is lost; a film with one header still goes on there when the worker is back"; "a wanted run that the worker no longer has starts at once"; "while its worker is away it isn't stuck, has no gap and makes no room"; "a worker that says goodbye: a film that can move does so at once"; "an older worker: a film that can move does so at once, one with a single header isn't given up"; "nowhere to go: as with one header"; "the next entry is the same worker's: the film waits for it, and goes on in its old run"; "a card that failed on a worker that is still there isn't started again". Review Focus: "ten drops of 2 s in a row: one run, every part once"; "paused, skipped or closed while its worker is away" (paused for 50 s: nothing happens; closed: the return answers `end`); "two films on one worker: each goes by its own film in hand".
- [ ] **Step 2: Run.** Expected: FAIL (nothing moves, no `start_again`). The drops of 2 s pass already since Task 16: they are the control.
- [ ] **Step 3: Implement.** `chooseRun`'s branch for `nextWhy` needs the same guard. The event `'line'` arrives in the middle of `attach`: an error in one film's `step()` is logged and doesn't keep the others from hearing it.
- [ ] **Step 4: Run** it with all `film-*`, `room*`, `keep-up*`, `remote-workers` (also 455 and 671, whose `job.error` isn't a lost line), `worker-socket`, `pause-control`. Expected: PASS.
- [ ] **Step 5: Commit** `Conversions: a film waits for its worker, moves, or starts again`.

---

### Task 18: Cards set aside, and when they are tested again (A3)

**Files:**
- Create: `server/src/services/cardsAside.ts`
- Modify: `server/src/services/hwdetect.ts` (`testCard`), `hwaccel.ts` (`noFreePlace`), `gpuSelect.ts` (`ChainDeps` 252, `buildChain` 266, `matchingEntries` 279), `transcoder.ts` (`selectChain`, constructor 1070–1074, `setDetectReport`), `playback.ts` (`transcodeCodecFor` 632–647, `planCache` 728), `workers/registry.ts` (`deleteWorker`, `saveReport`), `server/src/index.ts` (99)
- Test: `server/test/cards-aside.test.ts` (new)

**Interfaces:**
- Produces:

```ts
export interface CardRecord {
  key: string;                                          // ResolvedTarget.physicalKey
  hwAccel: HwAccel; deviceKey: string | null; name: string; driverVersion: string | null;
  why: string; /** A file of this server; null: an address, which may hold a password. */ film: string | null;
  since: number | null;                                 // null: it passed, and is remembered for a day
  tests: number; nextAt: number | null; passedAt: number | null; holds: number; heldUntil: number | null;
  /** `ranAt` of its computer's report when it failed. */ reportRanAt: string | null;
}
export type FailedCard = Pick<CardRecord, 'key' | 'hwAccel' | 'deviceKey' | 'name' | 'driverVersion' | 'why' | 'film' | 'reportRanAt'> & { computer: string | null };
export type CardTest = { works: boolean; error: string | null } | 'busy' | 'unreachable';
export const retestTiming = { stepsMs: [0, 60_000, 300_000, 1_800_000], thenMs: 3_600_000, busyMs: 300_000, dayMs: 86_400_000, holdMs: 3_600_000, maxHoldMs: 86_400_000 };
// pure
export function cardFailed(was: CardRecord | undefined, card: FailedCard, now: number): CardRecord;
export function cardTested(was: CardRecord, result: CardTest, now: number): CardRecord;
export function cardAtStart(was: CardRecord, now: number): CardRecord;
// with memory (settings key `transcodeCardsAside`)
export function setAside(card: FailedCard): boolean;    // false: it already was; else one line in Activity
export function isAside(key: string): boolean;
export function cardsAside(workerId: string | null): CardRecord[];
export function reportArrived(workerId: string | null, report: HwDetectReport): void;
export function forgetCards(prefix: string): void;
export function onCardChange(fn: () => void): () => void;
export const cardTester: { here(c: CardRecord): Promise<CardTest>; there(workerId: string, c: CardRecord): Promise<CardTest> };
export function watchCardsAside(): () => void;
// hwdetect.ts, hwaccel.ts
export function testCard(c: Pick<CardRecord, 'hwAccel' | 'deviceKey'>): Promise<CardTest>;
export function noFreePlace(stderr: string): boolean;   // OpenEncodeSessionEx failed: out of memory (10) | incompatible client key (21)
// gpuSelect.ts
interface ChainDeps { aside?: (physicalKey: string) => boolean }
export function processorStandsIn(t: Transcoding, workerId: string | null): boolean;
export function processorInPlaceOf(t: Transcoding, entryId: string, r: SelectionRequest, deps: ChainDeps): ResolvedTarget | null;
```

**Decisions:**
- The first minutes count from the failure, the hours from the last test. While a card is held no test runs, not even at a start; the first comes when that time is over. Steps that are already past are skipped; when none is left, the next test is an hour after the last one. A day without a failure after passing, or a new driver, sets the time back. A whole test in which it works brings it back at once, if it is a new one (`ranAt` differs; never compare clocks), and so does a report in which it works with another driver version than the record's (both known). `busy` is neither a pass nor a failure: again after 5 minutes. `unreachable` means that the worker is offline: the test stays due until it is back.
- `reportArrived` drops the record of a card whose `deviceKey` no method of a complete report has any more (a worker's stored report has no `devices`).
- `testCard`: one H.264 conversion of 2 s, the way the report knows for that card, 20 s at most, in Task 9's queue. The stored report stays; only if it says that the card doesn't work, a pass is followed by `testDevices([key])`. When a card comes back only its own speeds are forgotten.
- In an Advanced list the PC's processor takes the card's place (same entry, limit and conditions), unless *CPU fallback* is off or the processor has an enabled entry of its own; with two cards of one PC aside only the first gets it. With *CPU fallback* off and nothing else left the cards are used anyway, as for full entries today. In Basic mode this server's processor alone; the dashboard says `<hw> is set aside until it passes its test again, used software`.
- No HEVC is planned for a card that is aside; a change empties the kept plans.
- Activity: `<computer>: <card> failed in a film and is set aside until it passes its test`, type `transcoding`, severity `warning`; for this server's cards without the computer. The converter's words go to the log only.
- A processor is never set aside. The list is read once and kept in memory; nothing starts by importing the module; the timer is `unref`ed.

- [ ] **Step 1: Write the failing tests:**

```ts
test('at once, after 1, 5 and 30 minutes, then every hour', () => {
  let c = cardFailed(undefined, CARD, T0);
  const at: number[] = [];
  for (let i = 0; i < 6; i++) { at.push((c.nextAt! - T0) / MIN); c = cardTested(c, NO, c.nextAt!); }
  assert.deepEqual(at, [0, 1, 5, 30, 90, 150]);
});
test('fails in another film within a day of passing: 1, 2, 4 hours; never more than 24', …)
test('the same film failing again, or a day later: a first time again', …)
test('a start tests at once, but not while it is held; after a hold the steps that are past are skipped', …)
test('no free place is neither a pass nor a failure', …)
test('a card set aside is offered to nobody; its computer\'s processor takes its place in the list', …)
  // [['gpu', 'none', 'worker:w1:cpu'], ['b', 'nvenc', 'local:pci:b'], ['software', 'none', 'local:cpu']], and maxJobs stays 2
test('not when CPU fallback is off, nor when the processor has an entry of its own', …)
test('CPU fallback off and every card aside: they are used rather than this server\'s processor', …)
test('Basic: this server\'s processor alone, and the dashboard says why', …)
test('no HEVC is planned for a card that is set aside, also not from a kept plan', …)
test('it is still aside after a restart, and through the old report a worker sends when it connects', …)
test('one conversion, on that card, the way it is known to work', …)
test('a card is offered again when it has passed, and only its own figures are forgotten', …)
test('two films fail on it at the same time: one line, one test', …)
test('a test of another card alone doesn\'t bring it back', …)
test('a card that was replaced leaves nothing behind, and its entry uses the new one', …)
test('a removed computer leaves nothing behind', …)
```

- [ ] **Step 2: Run.** Expected: FAIL. (Begin with an empty module, so that each fails for its own reason.)
- [ ] **Step 3: Implement**, the pure functions first. `cardsAside.ts` imports neither `transcoder.ts` nor `registry.ts`.
- [ ] **Step 4: Run** it with `gpu-select`, `hwaccel`, `remote-workers`, `keep-up-memory`, `room-jobs`. Expected: PASS, none changed: nothing sets a card aside yet.
- [ ] **Step 5: Commit** `Cards can be set aside and come back by themselves`.

---

### Task 19: The same for a worker's cards (A3)

**Files:**
- Modify: `server/src/services/workers/protocol.ts`, `registry.ts` (`attach`, `detach`, `onWorkerMessage`, `saveReport`, `requestDetection` 224), `server/src/worker/main.ts` (`detect` 131, hello 190), `docs/REMOTE_TRANSCODING.md`
- Test: `cards-aside`, `worker-socket`

**Interfaces:**
- Consumes: `testCard`, `cardTester`, `cardAtStart` (Task 18).
- Produces:

```ts
| { type: 'detect'; card?: { hwAccel: HwAccel; deviceKey: string } }     // an older worker runs its whole test
| { type: 'card.tested'; card: { hwAccel: HwAccel; deviceKey: string }; result: 'works' | 'fails' | 'busy'; error: string | null }
// hello
startId?: string;        // another one at each start of the program, the same when it only connects again
cardTests?: boolean;
// registry.ts
export function requestCardTest(id: string, card: { hwAccel: HwAccel; deviceKey: string }): Promise<CardTest>;
export const cardTestTiming = { answerMs: 60_000 };
```

**Decisions:** The server keeps the times, the worker only tests and answers; it builds the command from its own report, none comes from the server. "A start of Vibe on that PC" is a hello with another `startId` than the stored one. Offline: nothing is sent and nothing counts; a test that is due runs when it is back. No answer within 60 s while the worker is connected: `busy`. Offline, or the line closes: `unreachable`. Older workers get the whole `detect`, only at once, after 30 minutes and then hourly, and their report counts for the card. An answer nobody asked for changes nothing.

- [ ] **Step 1: Write the failing tests:** "a worker is asked about that card alone, and its answer brings the card back" (the other devices' figures stay); "a new start tests at once, a new connection doesn't"; "offline: nothing is sent and nothing counts; due when it is back"; "an answer nobody asked for changes nothing"; "an older worker runs its whole test, and its report counts for the card". `worker-socket`, the real program: "asked about one card, a worker tries that one, answers, and sends no report"; "its startId stays the same over connections".
- [ ] **Step 2: Run.** Expected: FAIL, no `card` in the message.
- [ ] **Step 3: Implement.** Read the stored `startId` before `attach` writes the new hello over it. `registry.ts` fills in `cardTester.there`, so the two modules don't import each other. Open questions end in `detach` and when `attach` replaces a connection. Shorten texts from a worker to 300 characters.
- [ ] **Step 4: Run** them with `remote-workers`, `room-jobs`, `film-job`. Expected: PASS, none changed.
- [ ] **Step 5: Commit** `Workers: a card set aside is tested alone`.

---

### Task 20: A film shows that its card has failed (A3)

**Files:**
- Modify: `server/src/services/cardsAside.ts`, `transcoder.ts` (`ProcLike`, `selectChain`, `tryFallback`, `moveOn`, `nextMachine`, `takeInParts`, `restartStuck` 2237–2248), `workers/registry.ts` (`onWorkerMessage`), `docs/REMOTE_TRANSCODING.md`, `docs/decisions.md`
- Test: `cards-aside`, `film-job-failures`, `hwaccel`

**Interfaces:**
- Consumes: `moveOn`, `switchTo` (Task 5), `leaveMachine` (Task 15), Task 18.
- Produces, in `cardsAside.ts`, in memory only:

```ts
export const suspectMs = 600_000;
/** It failed in this film at this place: for `suspectMs` this film isn't offered to it, and whoever makes that place proves that it was the card. */
export function suspect(card: FailedCard, input: string, atSec: number): void;
/** The film has left this machine, whoever is to blame: for `suspectMs` it isn't offered to this film while there is another. (`suspect` says so too.) */
export function avoid(input: string, key: string, why: string): void;
export function avoidedIn(input: string, key: string): string | null;            // why; null: this film may use it
/** `byKey` has made this stretch of the film: other cards that failed in it since they last passed their test are set aside. A failure from before that pass proves nothing any more; the film only goes on avoiding the card. */
export function placeMade(input: string, byKey: string, fromSec: number, toSec: number): void;
/** The processor of the same computer ('local:' or 'worker:<id>:') failed there as well: it wasn't the card. */
export function clearSuspects(input: string, computer: string): void;
// ProcLike and RemoteProcess: a worker refused the command or couldn't start its converter (`job.error`)
readonly notRun?: boolean;
```

**Decisions:**
- **Why it outlives the job:** a film with one header can't go on elsewhere, so it starts again as a new session. That session must not begin on the same card, and it is the one that brings the proof.
- **Avoiding and blaming are two things.** Every machine a film leaves through `leaveMachine(f, 'failed')`, a processor and a failure that is never suspected included, is left out of `selectChain` for this film for `suspectMs`, as long as the list holds another one (`avoid`); `clearSuspects` ends only the blame. The list of what is never suspected is about the blame alone. For films `selectChain` therefore leaves out every entry with `isAside(key) || avoidedIn(input, key)`; the last resort `software` stays. In Basic mode a session that leaves out a card only because this film avoids it says `<hw> failed, used software: <why>` (constructor 1070–1074), as a fallback within a film does today, and not the sentence about the hardware test.
- Never suspected: a processor; a run whose worker is `lost`; `notRun`; a converter that couldn't be started; a source or disk failure; `noFreePlace` (straight to the next machine, without easier ways); a damaged film (`Invalid data found when processing input`); a stuck run whose worker isn't online or waits for the network.
- Stuck a second time on one device: no easier ways, straight on, as a failure of the card. On a card `restartStuck` first asks `testFilmReading` at that place (1.5 s at most; nothing starts meanwhile). `slow`: `tryLater` as today, no suspicion. `fine`: the card's failure. A film at an address can't be tested: it goes on elsewhere, but the card isn't suspected. Failing after more than 10 s of work: the first time on the same card, as today; the second time in the same film like an early failure.
- Where a running film goes on: the entries after it, and before the first processor among them the processor of the worker whose card failed (`processorInPlaceOf`), when it isn't in the list yet.
- A card already aside, or avoided by this film, gets no easier ways as long as its list holds another machine to go to. Films that run well on a card that was set aside stay on it.
- Films only. Live TV falls back as today and blames nobody.

- [ ] **Step 1: Write the failing tests:**

```ts
test('a card that fails is set aside once another device has made the part it failed at', async () => {
  fakeConverter((run) => (run === 1 ? { FAKE_FAIL_AT: 0, FAKE_MESSAGE: 'Error while opening encoder' } : { FAKE_FIRST_MS: 500 }));
  onCard(job); job.start(0);
  await until('the processor', () => job.info!.hwAccel === 'none');
  assert.equal(isAside('local:card'), false, 'no proof yet');
  await ask(job, 0);
  await until('it is set aside', () => isAside('local:card'));
});
test('a film with one header starts again without the card that failed, and its new session is the proof', …)
test('not when the processor fails at the same place', …)                       // 410, not aside; the film goes on avoiding the card
test('not when NVIDIA has no free place, and no easier way is tried', …)
test('not for a damaged film, a locked converter, a full disk or a worker that went away', …)
test('a film with one header whose listed processor fails, or whose card fails on a damaged place, starts again once, on the next machine', …)
test('not when the film couldn\'t be read while the card hung', …)              // `disk.open` never answers
test('a card that hangs twice is left, and the next device gets its own second try', …)   // runs from [0, 0, 0, 0], hwAccel 'none', aside
test('a card that fails late twice in one film is left the second time', …)
test('a worker\'s card fails: its processor goes on, then this server', …)
test('two cards that fail one after the other are both set aside', …)
test('two films fail on it at the same time, and the second proof comes after the card has passed: it stays in use', …)   // holds stays 0
test('a film whose card was set aside meanwhile skips the easier ways', …)
test('a film no card can do, played five times: the card is back for other films each time', …)   // Review Focus 5: holds stays 0
```

- [ ] **Step 2: Run.** Expected: FAIL: never aside; the hanging card ends in 410 after four runs; the late one starts again and again.
- [ ] **Step 3: Implement.** Note the suspect before `chainPos` changes. `placeMade` is called in `takeInParts` for new parts and returns at once when nothing is suspected.
- [ ] **Step 4: Run** it with `film-job-failures`, `film-job` (230), `film-source-lost`, `film-disk-full`, `room-jobs`, `live-input-failure`, `keep-up-*`. Expected: PASS. Some existing tests forget the cards first, on purpose, because a test before them has failed on the same card (nothing that they expect changes): in `hwaccel` "a failing GPU entry hands over to the next entry, then the CPU…" and "an entry set to stop on failure…" (`forgetCards('local:')`), in `film-start-again` "Auto: the card that wrote the header fails when its quality is made again…", and all that use `film-jobs.ts` (its `afterEach`). From this task on `forgetCards` also forgets the suspicions against these cards.
- [ ] **Step 5: Commit** `Conversions: a card that fails in a film is set aside, and the film goes on`.

---

### Task 21: What people read about a card set aside (A3)

**Files:**
- Modify: `shared/src/types.ts` (before `TranscodeWorkerInfo` 2024), `shared/src/locales/*`, `server/src/services/workers/registry.ts` (`info` 56), `server/src/routes/transcoding.ts` (10–19), `web/src/utils/{hwText,serverText}.ts`, `web/src/admin/{RemoteWorkers,HardwareDetect}.tsx`, `apps/mobile/src/admin/{playback.ts,TranscodeParts.tsx}`, `apps/mobile/src/api/admin.ts` (93), `docs/API.md` (304)
- Test: `remote-workers`; `web/test/{hwText,serverText}.test.ts`; `apps/mobile/tests/admin-playback.test.mjs`

**Interfaces:**
- Consumes: `cardsAside(workerId | null)`, `processorStandsIn` (Task 18).
- Produces:

```ts
export interface CardAsideInfo { deviceKey: string | null; name: string; since: string; /** Its computer's processor converts instead. */ processor: boolean }
interface TranscodeWorkerInfo { cardsAside?: CardAsideInfo[] }          // GET and POST /admin/transcoding/detect: { report, cardsAside? }
export function cardAsideText(c: CardAsideInfo, time: string, where: 'computer' | 'server'): string;   // web hwText.ts and app playback.ts
```

**Decisions:** Two sentences, two keys; the second only when it is true (the processor stands in or has an enabled entry; in Basic mode a worker gets no films, so there it is left out). The time is a clock time, with the date when it isn't today. A card that is aside isn't listed under "Works". Drafts below; a native speaker should read them.

| Key | en | es | fr | it | ro |
|---|---|---|---|---|---|
| `admin.workers.cardAside` | {card} hasn't worked since {time}. | {card} ha dejado de funcionar ({time}). | {card} ne fonctionne plus depuis {time}. | {card} non funziona più ({time}). | {card} nu mai funcționează ({time}). |
| `admin.workers.cardAsideProcessor` | This computer goes on with its processor. | Este equipo sigue con su procesador. | Cet ordinateur continue avec son processeur. | Questo computer continua con il suo processore. | Acest calculator continuă cu procesorul său. |
| `admin.hardwareDetect.cardAsideProcessor` | This server goes on with its processor. | Este servidor sigue con su procesador. | Ce serveur continue avec son processeur. | Questo server continua con il suo processore. | Acest server continuă cu procesorul său. |
| `admin.sessionText.fallbackAside` | {hw} is set aside until it passes its test again, used software | {hw} queda apartado hasta que vuelva a superar su prueba, se usó software | {hw} est mis de côté jusqu'à ce que son test réussisse à nouveau, transcodage logiciel utilisé | {hw} è messo da parte finché non supera di nuovo il test, usato il software | {hw} este pus deoparte până trece din nou testul, s-a folosit transcodarea software |

- [ ] **Step 1: Write the failing tests:** web and app: `NVIDIA GeForce RTX 4070 hasn't worked since 14:05. This computer goes on with its processor.` and without the second sentence; `serverText`: the Basic mode line. Server: "a computer's entry names its cards that are set aside, and whether its processor goes on" (Advanced true; *CPU fallback* off false; Basic false; own processor entry true).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement**, English first, then the others, then sync.
- [ ] **Step 4: Run** them with `i18n` and both whole suites. Expected: PASS. Look at the web page at 390 px and wide with one card aside, in the Advanced list and under *Detect hardware*.
- [ ] **Step 5: Commit** `Transcoding pages: a card that is set aside`.

---

### Task 22: The relay between FFmpeg and the server (A4)

**Files:**
- Create: `server/src/worker/relay.ts`
- Modify: `server/src/services/workers/protocol.ts` (`throughRelay`, after `withInputProtocols` 189)
- Test: `server/test/worker-relay.test.ts` (new)

**Interfaces:**
- Produces:

```ts
// protocol.ts: only for a command that validateWorkerArgs has passed; changes the value after -i, the one after -hls_segment_filename and the last argument
export function throughRelay(args: string[], server: string, relay: string): { args: string[]; media: string; out: string };
// relay.ts
export const relayTiming = { openMs: 3000, stillMs: 10_000, againMs: 500, settleMs: 100, bytesPerMs: 64, refusals: 5, maxBytes: 256 * 1024 * 1024, windowMs: 8000, aliveMs: 5000 };
export type WaitsFor = 'network' | 'converter';
export interface RunListener { /** The converter has begun its first upload, which shows that its film is open. */ begun(): void; alive(waitsFor: WaitsFor | null): void; /** The run is over, for this reason. */ over(why: string): void }
export class RelayRun {
  readonly waitsFor: WaitsFor | null;
  /** After the converter's exit: when the server has everything of it, or nothing is wanted any more. */ sent(): Promise<void>;
  close(): void;
}
export class Relay {
  static start(server: string): Promise<Relay>;
  readonly url: string;                                    // http://127.0.0.1:<port>
  open(media: string, out: string, on: RunListener): RelayRun;
  /** The control connection is new (its address), or lost (null): requests under way begin again. */ newLine(address: string | null): void;
  close(): void;
}
```

**Decisions:** One queue per run, one upload at a time, in FFmpeg's order; the 256 MB count over all runs. FFmpeg gets its 200 once a body is whole; a broken one is thrown away. At the limit uploads are still taken, but no more of the film is passed on. Once all of an upload is with the system, the answer gets 10 s plus 1 s per 64 KB. Reading goes on with `Range` and `If-Range`. The control connection's address goes in through the request's `lookup`; host name and certificate check stay the server's.

| Answer | Upload | Film |
|---|---|---|
| 2xx, 416 | done | passed on |
| none, reset, silence, 502 to 504 ("not now" too), 404 without the server's own `error: 'not_found'` | again, without limit | again, without limit |
| 404 `not_found` | `over` | before the first byte passed on to FFmpeg; later `over` |
| 507, 413 | dropped, one line in the log | – |
| other 4xx, 5xx | five times, then dropped (the server makes the part again) | five in a row that bring no byte: `over` |
| 200 instead of 206 in mid-film | – | `over('the film has changed')` |

`waitsFor`: looked at every 250 ms over the last 8 s: `network` when for more than half of it FFmpeg had taken all the film it was given or a finished part was waiting, else `converter`; null until 8 s are full. `alive` when that changes, and every 5 s while FFmpeg takes or sends anything.

- [ ] **Step 1: Write the failing tests** against a stand-in server with short times: closed and silent in mid-film (the whole body, asked on from the byte); every other upload cut or silent (all whole and in order); both columns of the table; an unfinished upload is never sent; `maxBytes` 1 MB and a server that says not now (under 200 KB of film arrive, all of it later); unknown and closed runs 404 without asking the server; a server name nobody knows with `newLine('127.0.0.1')`; a trickling line gives `network`, a reader that doesn't read `converter`; `sent()` waits for an upload that begins 20 ms later; `throughRelay` changes exactly three arguments, also under a path. And the real converter (`-c copy`, 40 s of film) through a line that is cut all the time: the same MD5 for every file as through a smooth one, with more than five film requests as the positive control.
- [ ] **Step 2: Run.** Expected: FAIL, no such module.
- [ ] **Step 3: Implement**, reading and sending as two pieces. Write received buffers one by one, without joining them. While FFmpeg takes nothing (paused) the 10 s clock of the film stands still. The listener is `unref`ed.
- [ ] **Step 4: Run** it with `remote-workers`. Expected: PASS; the check of commands itself hasn't changed.
- [ ] **Step 5: Commit** `Worker: a relay between the converter and the server`.

---

### Task 23: The worker converts through the relay (A4)

**Files:**
- Modify: `server/src/worker/main.ts` (10–24, `startJob` 83–119, `job.signal` 133–146, `connect` 150–203), `server/package.json` and `package-lock.json` (`ws` ^8.23.0 as a direct dependency; it is in the tree already), `docs/REMOTE_TRANSCODING.md`, `docs/decisions.md`
- Test: `server/test/worker-socket.test.ts`

**Interfaces:**
- Consumes: Task 22; `job.alive` (Task 16).
- Produces: `workerTiming.openMs = 3000`; the worker's map of runs `{ p: ChildProcess; pause: PauseControl; atWork: boolean; run: RelayRun }`.

**Decisions:** The command is checked exactly as today, then `throughRelay`, then `withInputProtocols`. The control connection uses the `ws` client, because Node's own doesn't tell the address it uses. A silent connection is given up with `close()`, not `terminate()`; the clock for silence starts at 'open'. FFmpeg's environment loses `http_proxy` in every spelling: with it FFmpeg asked the proxy even for 127.0.0.1. `job.exit` goes out only after `await run.sent()`. `begun` sets the run's `atWork`; the server's `atWork` stays valid too. After a try that never opened the pause already counts from the start of that try; Task 24 only changes the row of pauses. SIGKILL and SIGTERM from the server also close the relay's run. A lost connection still ends the converters: that changes in Task 24.

- [ ] **Step 1: Write the failing tests:** "the converter talks to the worker, not to the server"; "a proxy in the environment doesn't come between them"; "the word that a run is over comes after its last part" (the server holds an upload for 500 ms); "a run that the server doesn't know any more is ended" (404 `not_found` → `job.error` with its words, the converter is gone); "signs of life" (while it works, none while it hangs).
- [ ] **Step 2: Run.** Expected: FAIL (the server's port, no film, too early, never).
- [ ] **Step 3: Implement.** Swap the socket first and run the 13 old tests, then the relay. A run whose converter has ended but whose parts are still on their way must obey SIGKILL: ask that before `exitCode`. Compare the run's entry, not its process.
- [ ] **Step 4: Run** `worker-socket`, `worker-relay`, `remote-workers`, `pause-control`, and start the packaged program once (`node scripts/package.mjs`). Expected: PASS, the 13 old tests unchanged.
- [ ] **Step 5: Commit** `Worker: converts through its relay`.

---

### Task 24: Converters outlive a lost connection (A4)

**Files:**
- Modify: `server/src/worker/main.ts` (`workerTiming`, `backoff` 49 and 172–174, `onMessage` 121–148, `connect`, `stop` 205–217), `docs/REMOTE_TRANSCODING.md`, `docs/decisions.md`
- Test: `server/test/worker-socket.test.ts`

**Interfaces:**
- Consumes: Tasks 16, 22, 23.
- Produces:

```ts
export const workerTiming = { silenceMs: 60_000, quietMs: 10_000, openMs: 3000, goOnMs: 120_000, endedMs: 30_000, reportMs: 30_000 };
/** How long after the start of a try the next one begins. `n`: tries since the loss, from 0; `lostMs`: how long ago that was. */
export function pauseBefore(n: number, lostMs: number): number;
```

`hello.runs` from now on, in every hello, `[]` too; `goodbye` when it is stopped.

**Decisions:**
- What the server can do is what its last `welcome` said: without `runs` in it everything ends at the loss, and 60 s of silence, as today. Until the first welcome a server counts as older.
- 120 s by the clock on the wall from the first loss. Tries: 1, 2, 4, then 5 s while `lostMs < 120 000`, then 10, 20 and 30 s, one minute each; after a connection that had been open the pause counts from the loss; the row begins again at `welcome`.
- At `welcome` only runs named in this connection's hello are judged: `keep` goes on (also one that was paused), `pause` stands still, `end` or not mentioned ends.
- While nobody listens a run keeps the last 4000 characters of its words, and its end; both go out after the welcome, the end once more if the line breaks within 30 s of sending it.
- Goodbye on SIGINT and SIGTERM, on Windows also on SIGHUP (a closed console window): `goodbye`, SIGKILL to the converters, `close()`; whole parts still go out within `STOP_MS`.
- Silence is looked at once more in `setImmediate` before the line is given up: messages that lie there are read in between.

- [ ] **Step 1: Write the failing tests:** `pauseBefore`: `[0, 1, 2, 3, 9]` → `[1000, 2000, 4000, 5000, 5000]`; after 120, 180, 600 s → 10 000, 20 000, 30 000. "a converter goes on while the connection is gone, and the worker names it when it is back" (a run that starts with the welcome survives although nobody named it; at the third connection `end` ends it). "silence is found after quietMs, and after goOnMs the converters end". "how a run ended while the connection was gone" (its words and end come on the second line, the end once more on the third). "paused before, wanted now". "an older server after an update back: the converter ends". "a worker that is stopped says goodbye" (within 1500 ms, a waiting part still arrives). "a key that was removed: the converters end" (passes already: a control). Review Focus: "ten short drops in a row: one converter, one connection at a time"; "a server that restarted answers end: the converter is gone".
- [ ] **Step 2: Run.** Expected: FAIL: the converter dies with the connection.
- [ ] **Step 3: Implement:** `pauseBefore`, the loss, welcome and ends, goodbye. On Linux don't listen for SIGHUP: `askTool` counts its listeners. Take the smaller of the stored time and now: a clock can be set back.
- [ ] **Step 4: Run** it with Task 22's and 23's tests. Expected: PASS; the 13 old tests are the older server now, unchanged. Add to the Windows list a case "the worker program is ended hard in mid-film: its converter is gone soon after".
- [ ] **Step 5: Run** `node scripts/worker-drops.mjs short`. Expected: every line of the table PASSES; if not, find the cause before going on.
- [ ] **Step 6: Commit** `Worker: conversions go on while the connection is gone`.

---

### Task 25: A slow line is no longer taken for a slow converter (A4)

**Files:**
- Modify: `server/src/services/keepUp.ts` (`KeepUpView` 92–124, `tooSlow` 178, `nextStep` 188), `transcoder.ts` (`takeInParts` 1916–1938, `keepUpView` 2429), `docs/PLAYBACK.md` (174), `docs/backlog.md` (195 and 201 keep their IPTV half)
- Test: `server/test/keep-up.test.ts`, `server/test/keep-up-job.test.ts`

**Interfaces:**
- Produces: `KeepUpView.slowLine: boolean` (`proc.waitsFor === 'network'`).

**Decisions:** While the line is what holds things up there is no step at all, nothing is learned, and the parts made then aren't timed. `converter`, or a worker that doesn't say: the faster setting only, as today. A smaller picture for workers stays release B (decision of 2026-12-24).

- [ ] **Step 1: Write the failing tests:** `keep-up`: the row `['the line to its worker is slow', { remote: true, slowLine: true }, 'nothing']` for both steps. `keep-up-job`: a worker's film at 0.7 of its speed with `job.alive` `network` gets no second run and leaves `speedMemory` empty; with `converter` it gets the faster setting; `network` for 20 s, then `converter` at full speed: nothing.
- [ ] **Step 2: Run.** Expected: the first gets the faster setting.
- [ ] **Step 3: Implement.** `waitsFor` is null again when a run goes away or its worker returns.
- [ ] **Step 4: Run** them with `keep-up-memory`. Expected: PASS.
- [ ] **Step 5: Commit** `Conversions: a slow line to a worker is no slow converter`.

---

### Task 26: All together

**Files:**
- Create: `server/test/player-headers.test.ts`
- Modify: `.github/workflows/ci.yml` (new job `worker-drops` after `server`, 17–32), `docs/REMOTE_TRANSCODING.md` ("Verified")

**Decisions:** CI job `worker-drops`: Linux, 15 minutes at most, `short` with the shipped converter, on every pull request. `long` runs by hand before a release. The browser check stays out of the repository; its figures go into the plan's ledger and the release notes.

- [ ] **Step 1: Write `player-headers.test.ts`:** what each kind of player gets from the real routes. "a header before each part only for a player that asks for it" (one quality and Auto; assert `segmentType` `fmp4` first, or it proves nothing); "a Jellyfin app gets one header, as ever"; "a Chromecast's film has none"; "after start again the same device starts at once, also when the server is full" (`maxConcurrent` 1; the old session still answers a report with `{ ok: true }`). Check the two guards once by letting the server send a map line per part to everybody: the Jellyfin test must fail then.
- [ ] **Step 2: Run `worker-drops`** `short` and `long`. Expected: PASS. Then add the CI job; expected: green in under 10 minutes.
- [ ] **Step 3: Chromium**, real server and web player, a stand-in converter as the other encoder: (a) one quality that moves to another encoder and codec and back, (b) the same in Auto with a step down and up, (c) the control: the same film without `headerPerPart` must fail, (d) `start_again` in mid-film. Pass: in (a) and (b) no wait over 500 ms and no fatal error; in (d) one stop, the same file, quality and place, a picture within 2 s, no message.
- [ ] **Step 4: One evening of films:** six films one after the other and two at a time through one worker with drops in between. No converter, no file and no connection is left at the end, and memory is back where it was.
- [ ] **Step 5: Commit** `CI: worker drops`, and what the players get.

---

### Task 27: What people read (A1, 11; Texts)

**Files:**
- Modify: `server/help/admin/admin-transcoding.md` (30, 48, 72), `server/help/troubleshooting/hwaccel-problems.md` (last line), `server/help/troubleshooting/buffering.md`, each with its four translations; `shared/src/locales/*` (`admin.targets.maxJobsHint`), `docs/{REMOTE_TRANSCODING,PLAYBACK,INSTALL,decisions,backlog}.md`, `CODEMAP.md`
- Test: `server/test/help.test.ts`

**Decisions:**
- Line 48, instead of the promise: "When the connection to a worker breaks for a short time, the film goes on from what is ready and the worker carries on when it is back. If it stays away, the next entry or this server's CPU takes over. Not every film can change computers in the middle, for example many with surround sound or in HEVC: such a film stops once for a moment and starts again at the same place. In a Jellyfin app it may end with an error."
- The article on buffering gets one sentence: when the computer that converts a film drops out, some films stop once for a moment and start again at the same place.
- Line 72, and *When a worker is too slow* in `REMOTE_TRANSCODING.md`: a worker of this version says when its connection is what is slow, and its film then gets no faster setting. For older workers and films from an IPTV provider everything stays as written.
- NVIDIA's 8 becomes 12 for the whole PC in the help, the hint and INSTALL.md (400). Hardware results are kept until FFmpeg, the cards or their drivers change.
- `decisions.md`: line 50 is replaced; one line each for the relay, the times of "away", the form of a film, headers with each part and HEVC's switch, `start_again`, blame only with proof, the renewed report, keys, the program folder. Lines 44, 46 and 305 stay until release B. `backlog.md`: 203 goes if a film no longer steps down again on the processor after its card was set aside; new: a film whose file lacks the HDR mark although its pictures carry it is taken for SDR.
- `REMOTE_TRANSCODING.md`: the relay in the picture and in "How a job runs"; "Failures" and "Security" as they are now; server and worker both need this version for a film to survive a drop; "Verified" with the figures of Task 26.
- Not now: the name "Other computers" and the article "Let other computers help" (release B).

- [ ] **Step 1: Write the failing test:** in each language `admin-transcoding` says that such a film stops once and names Jellyfin, and the *Max transcodes* row no longer says 8.
- [ ] **Step 2: Run** `help.test.ts`. Expected: FAIL in all five.
- [ ] **Step 3: Write** the texts, English first, then sync.
- [ ] **Step 4: Run** `help`, `i18n`, whole web suite, `node scripts/sync-types.mjs` with an empty difference. Expected: PASS.
- [ ] **Step 5: Commit** `Texts and records: films on other computers`.

---

### Task 28: Trial build and release (each only when the owner asks)

- [ ] **Step 1: Everything once more:** all suites, types, both builds, `worker-drops` `short` and `long`, a review of the whole branch, the pull request green.
- [ ] **Step 2: Trial build**, if the owner wants one: 1.0.59-beta.1 on the branch, the Release workflow by hand with *publish* off. The What's new files stay at 1.0.58 (`help.test.ts` refuses notes newer than the server). Never merge that version.
- [ ] **Step 3: The owner's short look;** every point may be skipped:
  1. A film that a graphics card makes in HEVC, in Chrome or Edge on Windows, played through and then moved to a processor. If it goes on without a stop, `HEVC_HEADER_PER_PART` becomes `true` with its test. If it isn't tried, it stays `false`.
  2. A PC with an Intel and an NVIDIA card, if there is one: *Detect hardware* shows NVENC as working.
  3. A worker switched off during a film on an iPhone, a TV and in a Jellyfin app.
  4. One PC as a background service and once signed in: *Detect hardware* shows the driver's version and a new test.
- [ ] **Step 4: Release**, on the owner's word only: 1.0.59 in all version files and the five What's new files, with one plain sentence on what was skipped (it has no other place), and the known limits: on an iPhone or Apple TV "start again" can take up to 30 s, Vibe's own Android player shows its error screen, Jellyfin apps decide for themselves, making a worker key with an API key no longer works. Pull request, merge; the tag and the release follow by themselves.
