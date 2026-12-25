# Smoother conversions on the server Implementation Plan

Tasks 1 to 13 were released in 1.0.57, Tasks 14 to 19 in 1.0.58.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Films that need converting start faster, don't freeze after skipping about, and cost the server less work, on a Windows server first of all.

**Architecture:** The decisions live in small pure modules that take facts and return an answer, so they are tested without a converter: which file to play (`fileChoice.ts`), what the next converter run must be (`filmRuns.ts`), who gives room (`room.ts`), what to do when it is too slow (`keepUp.ts`). `TranscodeJob` keeps the one converter process and one `step()` that asks those modules in a fixed order and acts on the answer. The apps keep one shared description of "which file am I on, and where do my track numbers come from" (`shared/src/fileFollow.ts`).

**Tech Stack:** TypeScript (NodeNext, strict), Node 22, Fastify 5, node:sqlite, node:test, the shipped ffmpeg 8.1.3 (Jellyfin build), React web player with hls.js, Expo phone and TV app, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-22-smoother-conversions-design.md` (approved by the owner on 2026-12-22). Read both; where they differ, the spec wins.

**Baseline:** branch `claude/intelligent-volta-lo3byb`, on top of release 1.0.56 (`feed4ea`). Line numbers below are from `db757b1`; find the name if a line has moved. Whole server suite on that commit (Linux, 2026-12-22): 2378 tests, 2372 pass, 6 skipped, 0 fail, 7 minutes.

**Commands** (from the repository root unless said otherwise):

| What | Command |
|---|---|
| One server test | `cd server && node --disable-warning=ExperimentalWarning --import tsx --import ./test/setup.ts --test --test-timeout=90000 test/<file>` |
| Server types and whole suite | `npm run build -w shared && npx tsc --noEmit -p server && npm test` |
| One web test / whole web | `cd web && node --import tsx --test test/<file>` / `npm run build -w web && npm test -w web` |
| One app test | `cd apps/mobile && node --experimental-strip-types --no-warnings --import ./tests/ts-resolve.mjs --test tests/<file>` |
| Copy shared files | `node scripts/sync-types.mjs` (commit every copy it makes) |

Below, "server test `x`" means the first command with `test/x`. "The task's tests" always means the new ones plus those `CODEMAP.md` lists under "change → retest" for the files touched.

## Global Constraints

- No new settings and no database change: going back to 1.0.56 must stay possible. Apps already installed get today's answers.
- Live TV, copied video (remux) in play, converted downloads, Play To and DLNA keep their present code and behaviour. The one change for a remux: a *prepared* one waits for Play on Windows too.
- These tests pass **unchanged**: `live-*.test.ts`, `hls-continuity`, `livetv-*`, `converted-download`, `renderers`, `jellyfin-playback`, `perf`.
- Limits are seconds of film, whatever the part length (the setting allows 1 to 10 s). At 4 s: pause above 45 parts (180 s) ahead, go on below 20 (80 s); a request up to 3 beyond the part being made (12 s) waits; the next run starts within 20 parts; "half a part" is 2 s and "four parts" are 16 s.
- A gap counts after more than 1 s. One start per 0.5 s from skipping, the latest wins.
- Stuck: the longest of 20 s, five parts' length, or three times the run's own slowest part; a run's first part gets 40 s or ten times its length, whichever is longer. Paused time never counts.
- A request waits at most 30 s, then 503 "not ready yet, ask again". A part Vibe has given up on answers 4xx.
- Making room: ask while the lead is under 8 s in the first 20 s after a start, skip or quality change, or when running short; at most 20 s per ask and 20 s per viewer in any minute. Give with a lead of at least 16 s until it is down to 8 s, or with at least 30 s in hand until it is down to 16 s.
- Running short: a player is asking for an unfinished part and has less than 10 s in hand.
- Keep up: "superfast" when at least 2 s behind 1.1x. A smaller picture (two thirds of the height, at most twice, never below 360) only under 1.0x both over the latest 16 s and over the latest 160 s of film (or all since the last step), and 2 s behind. One part counts for at most 1 s of delay.
- Stopping always ends the converter at once, without resuming it first. `SIGCONT` does not exist on Windows and throws.
- Never write `p` followed by a newline: every key except `p` resumes the converter.
- Every decision (start, pause, room, step, restart) writes one debug line with the session's or job's id and the reason, once per decision, not once per tick.
- Every text a person sees exists in en, es, fr, it and ro, edited only in `shared/src/locales`, then synced.
- For tests and the rig only there is one environment variable, `VIBE_CONVERSION_TEST` (Task 12): not a setting, never stored, not in Help.
- Write multi-line edits through a script file, not a heredoc (lesson L10). A pass on Linux proves nothing about Windows (L11). A check that could pass for the wrong reason gets a positive control (L30).

## Review Focus

Five cases the spec implies but doesn't spell out, most likely first. Each has a test in the task named.

1. **The film is really shorter than its file says** (common with old rips): the converter ends early and there is nothing left to make. Expected: the film ends normally, without a loop of restarts, a false "disk is full" or an error (Tasks 6 and 10).
2. **Names that look like marks**: "The Final Cut", "Part Two" in a title, "ou" as a French word, "Extended" only in the folder name. Expected: two copies of the same film still match, and a real cut never slips in (Task 2).
3. **The network share or the PC goes away for a minute, or the PC sleeps.** Expected: finished parts keep playing, Vibe tries again when a part is needed, never judges the film slow, and playback carries on (Tasks 10 and 15).
4. **Two players of one account ask for parts far apart, or an iPhone asks for several parts at once and out of order.** Expected: no fight between two starts (Task 8).
5. **The admin saves the transcoding settings in the middle of a film** (part length, speed setting). Expected: open films keep both and carry on, also after a change of quality (Task 9).

## File structure

| File | Responsibility |
|---|---|
| Create `scripts/windows-converter-check.mjs` | The seven checks of the shipped `ffmpeg.exe` on GitHub's Windows machine |
| Create `server/src/util/freeSpace.ts` | Free bytes of a folder's disk, replaceable in tests |
| Create `server/src/services/fileChoice.ts` | Pure: marks in names, interchangeable copies, track matching, rules 1 to 6 |
| Create `server/src/services/playedMedia.ts` | The file a per-title request means (the played one, else the widest) |
| Create `shared/src/fileFollow.ts` | Pure, for web and app: which file and track numbers to send, what to do when a file fails |
| Create `apps/mobile/src/player/playbackBody.ts` | The app's start request without React Native, so that tests can call it |
| Create `server/src/services/partStore.ts` | The finished parts of one job's folder |
| Create `server/src/services/filmRuns.ts` | Pure: limits, lead, next run, stuck, cut-short parts, retry rule |
| Create `server/src/services/pauseControl.ts` | Reasons to pause; pausing by signal or by key |
| Create `server/src/services/filmInHand.ts` | Pure: how much film a player has left |
| Create `server/src/services/room.ts` | Who is held while someone else waits |
| Create `server/src/services/keepUp.ts`, `readTest.ts` | Pure: measuring a run, choosing a step, remembering; whether the source can be read fast enough |
| Create `server/test/fake-converter.mjs` | A converter for tests that also runs on Windows |
| Create `scripts/conversion-rig.mjs` | The repeatable measurements in the spec's table |

---

### Task 1: Check the shipped converter on Windows

**Files:**
- Create: `scripts/windows-converter-check.mjs`
- Modify: `.github/workflows/ci.yml` (a job after `windows-paths`), `docs/decisions.md`

**Interfaces:**
- Produces: `node scripts/windows-converter-check.mjs --ffmpeg <file>`; exit 0 when every required check passes, 1 otherwise. Node builtins only. One line per check: `PASS|FAIL|INFO <n> <name>: <measured>`.

- [ ] **Step 1: Write the script.** It makes a ten-minute 1080p test source, then runs the converter with the arguments `buildArgs` writes for libx264 veryfast, 4 s MPEG-TS parts, without `-nostdin`, `stdio: ['pipe', 'ignore', 'pipe']`. Every wait has a limit, every process it starts is ended by its own pid in a `finally`.

| # | Check | Passes when |
|---|---|---|
| 1 | Pause | Files grow over 3 s first (control). After `p`: "Transcoding is paused" within 2 s; 2 s later names and sizes stay the same for 10 s |
| 2 | Resume | After `u` a file changes within 10 s; three times. `INFO`: `p` plus newline does not stay paused |
| 3 | Pause before the first part | `p` straight after the start: no new part for 5 s after the pause line; `u` then gives one |
| 4 | End while paused | `SIGKILL` without resuming: exit event within 2 s, the folder can be deleted |
| 5 | Vibe killed while paused | A helper Node process holds the paused converter and is ended with `taskkill /F /PID` (no `/T`): the converter is gone within 5 s. Control: one started with `detached: true` survives. Windows only, `INFO skipped` elsewhere |
| 6 | A run that ends at a finished part | Parts 8 and 9 exist; a run from part 5 with `-t 12` exits 0, writes 5, 6, 7 only, and 8 and 9 keep their bytes and times; at 24, 23.976, 25 and 29.97 fps |
| 7 | Replacing the source while paused | `INFO` only: result of rename, delete, and rename-over in Node and `[IO.File]::Move` in PowerShell, while open and after ending |

- [ ] **Step 2: Prove it can fail.** Run it with a converter that has no pause keys: `node scripts/windows-converter-check.mjs --ffmpeg /usr/bin/ffmpeg`. Expected: `FAIL 1 Pause` and exit code 1.
- [ ] **Step 3: Run it with the shipped Linux build** (`node scripts/fetch-ffmpeg.mjs --target linux-x64 --out build/ffmpeg`, then `--ffmpeg build/ffmpeg/ffmpeg`). Expected: 1 to 4 and 6 `PASS`, exit 0.
- [ ] **Step 4: Add the job** `windows-converter`, name `Windows converter checks`, `runs-on: windows-latest`, `timeout-minutes: 15`, `env: GITHUB_TOKEN: ${{ github.token }}`, steps: checkout@v7, setup-node@v7 (node 22), `node scripts/fetch-ffmpeg.mjs --target windows-x64 --out build/ffmpeg`, `node scripts/windows-converter-check.mjs --ffmpeg build/ffmpeg/ffmpeg.exe`.
- [ ] **Step 5: Commit, push, and read the job's output.** Record the measured lines for 1 to 7 in `docs/decisions.md` as `- 2026-12-22 — …`. **Gate:** if check 1, 2, 3 or 4 fails on Windows, leave out the key transport in Task 12 (`pauseWay` answers `'none'` on Windows), say so to the owner, and carry on with everything else. If 5 fails, stop and ask the owner: a converter left behind is an anti-goal. If 6 fails on Windows only, the job ends the runs there itself, as for workers (Task 9).

---

### Task 2: The rules for choosing a file

**Files:**
- Create: `server/src/services/fileChoice.ts`
- Test: `server/test/file-choice.test.ts`

**Interfaces:**
- Produces (used by Task 3):

```ts
export interface CopyRow { id: string; path: string | null; remote_url: string | null; probed_at: string | null; duration_ms: number | null; width: number | null; height: number | null; bitrate: number | null; size: number | null; edition: string | null }
export type NotUsed =
  | { why: 'unread' | 'remote' | 'missing' | 'edition' | 'marks' | 'no-length' | 'audio' | 'subtitle' | 'sound' | 'size' | 'converts' | 'space' }
  | { why: 'length'; seconds: number }; // negative: shorter than the main file
export function nameMarks(file: string, edition: string | null): string;           // sorted, joined with ' '; '' = none
export function interchangeable(main: CopyRow, other: CopyRow): NotUsed | null;    // null = yes
export function sizeClass(width: number | null, height: number | null): number;    // 2160 | 1440 | 1080 | 720 | 576 | 480 | 0
export function matchAudio(from: AudioStream, to: AudioStream[]): AudioStream | null;
export function matchSubtitle<T extends Pick<SubtitleStream, 'language' | 'title' | 'forced'>>(from: Pick<SubtitleStream, 'language' | 'title' | 'forced'>, to: T[]): T | null;
export interface Assessed {
  id: string; order: number;            // order: today's order (getItem), the main file first
  sizeClass: number; bitrate: number; method: 'direct' | 'remux' | 'transcode';
  picture: 'kept' | 'converted' | 'refused'; // refused: direct only because converting isn't permitted
  hdrShown: boolean; sourceHdr: boolean;
  out: { sizeClass: number; hdr: boolean };  // what this device would get from this file
  channels: number; objects: boolean;        // sound this device would get; objects: Atmos or DTS:X kept
  tracks: NotUsed | null; space: boolean;
}
export interface FileChoice { id: string; rule: 1 | 3 | 5 | 6 | 'tracks'; notUsed: { id: string; why: NotUsed }[] }
/** `others`: the copies that are interchangeable, first four count. `from`: the file the track numbers came from; when the main file has no match for them (`main.tracks`), that copy stays ('tracks'). */
export function chooseFile(main: Assessed, others: Assessed[], o: { byHand4k: boolean; from?: string | null }): FileChoice;
```

Decisions:
- The size class uses the thresholds of `sessionDetails.ts` `resolutionLabel`.
- Marks come from the file name only (not its folder) plus the `edition` column, whole words between separators, case ignored: `extended`, `unrated`, `uncut`, `theatrical`, `director('s) cut`, `final cut`, `ultimate`, `special edition`, `remastered`, `imax`, `open matte`, `fan edit`; one mark `3d` for `3d|sbs|hsbs|h-sbs|half-sbs|ou|hou|h-ou|half-ou|mvc`; and `disc N` / `part N` for `cd|disc|disk|dvd|part|pt` with a number, a roman numeral or a number word (all three give the same mark).
- Languages are compared with `lang2()` from `services/playerPrefs.ts` (`fre` = `fra` = `fr`; null, `und` and `mul` give '' and count as no language), not the one in `subtitleProviders/lang.ts`. A track without a language matches only another one without.
- Track kinds come from the title. Sound has four, first match wins, never matched with one another: description (`/descri|narrat|\bAD\b/i`), commentary (`/comment|director/i`), music only (`/karaoke|instrumental|isolated|music only|m&e/i`), normal. Subtitles: commentary (`/comment/i`) or not, hard of hearing as in `subocr/queue.ts:287`, and the `forced` flag. When several tracks match, `matchAudio` takes the one with the same number of channels, else the most channels, else the first; `matchSubtitle` takes the first.
- Rule 5 looks only at copies whose `picture` is `'converted'`: one that would be repackaged but has no space stays unused. Only a copy that is less work than the main file counts: SDR for an HDR one, or the same kind in a smaller size class; otherwise rule 6 (`converts`). Of those that keep languages and sound and are at least the size being sent it takes SDR before HDR, then the smaller size class, then the higher bitrate, then today's order (least work first).
- Under rule 6 `notUsed` lists each copy with the first reason that applies, in the order tracks, size, sound, space, converts. Under the other rules it is empty.

- [ ] **Step 1: Write the failing tests** (table-driven; `row()`, `film()`, `audio()`, `sub()` are local helpers that fill the unused fields):

```ts
test('marks: the same film under different release names has the same marks', () => {
  const same = [
    ['The Final Cut (2004) 2160p.mkv', 'The.Final.Cut.2004.1080p.BluRay.x264.mkv'],
    ['Dune Part Two (2024) - 2160p.mkv', 'Dune.Part.2.2024.1080p.mkv'],
    ['La vie ou la mort (1987) 4K.mkv', 'La.vie.ou.la.mort.1987.1080p.mkv'],
  ];
  for (const [a, b] of same) assert.equal(nameMarks(a, null), nameMarks(b, null), `${a} / ${b}`);
});
test('marks: another cut, 3D, disc and part never match the plain film', () => {
  for (const n of ['X (2001) Extended.mkv', 'X.2001.UNRATED.mkv', 'X (2001) IMAX.mkv', 'X.2001.3D.HSBS.mkv', 'X.2001.Half-OU.mkv', 'X (2001) - Open Matte.mkv',
    'X (2001) CD2.mkv', 'X (2001) - part2.mkv', 'X (2001) Remastered.mkv', "X (2001) Director's Cut.mkv", 'X.2001.Directors.Cut.mkv'])
    assert.notEqual(nameMarks(n, null), nameMarks('X (2001) 1080p.mkv', null), n);
  assert.equal(nameMarks('/films/X Extended/X (2001).mkv', null), '');
  assert.notEqual(nameMarks('X (2001) CD1.mkv', null), nameMarks('X (2001) CD2.mkv', null));
  assert.equal(nameMarks('X (2001).mkv', 'Extended'), nameMarks('X (2001) extended.mkv', null));
});
test('interchangeable: length, edition, unread, remote', () => {
  const main = row({ duration_ms: 7_200_000 });
  assert.equal(interchangeable(main, row({ duration_ms: 7_202_000 })), null);
  assert.deepEqual(interchangeable(main, row({ duration_ms: 7_186_000 })), { why: 'length', seconds: -14 });
  assert.deepEqual(interchangeable(main, row({ duration_ms: null })), { why: 'no-length' });
  assert.deepEqual(interchangeable(main, row({ duration_ms: 0 })), { why: 'no-length' });
  assert.deepEqual(interchangeable(main, row({ duration_ms: 7_200_000, edition: 'Extended' })), { why: 'edition' });
  assert.deepEqual(interchangeable(main, row({ probed_at: null })), { why: 'unread' });
  assert.deepEqual(interchangeable(main, row({ path: null, remote_url: 'http://x' })), { why: 'remote' });
});
test('tracks: same language and kind, never the commentary', () => {
  const eng = audio({ index: 1, language: 'eng' }), com = audio({ index: 2, language: 'eng', title: 'Director commentary' }), fre = audio({ index: 3, language: 'fre' });
  assert.equal(matchAudio(eng, [com, fre, { ...eng, index: 7 }])?.index, 7);
  assert.equal(matchAudio(eng, [com, fre]), null);
  assert.equal(matchAudio(com, [{ ...com, index: 5 }, { ...eng, index: 6 }])?.index, 5);
  assert.equal(matchAudio(fre, [audio({ index: 4, language: 'fra' })])?.index, 4);
  assert.equal(matchAudio(audio({ language: 'eng', title: 'Audio Description' }), [com]), null);
  assert.equal(matchAudio(audio({ language: null }), [eng]), null);
  assert.equal(matchAudio(audio({ language: 'eng', channels: 6 }), [audio({ index: 1, language: 'eng', channels: 2 }), audio({ index: 2, language: 'eng', channels: 6 })])?.index, 2);
  const forced = sub({ index: 1, language: 'eng', forced: true });
  assert.equal(matchSubtitle(forced, [sub({ index: 4, language: 'eng' })]), null);
  assert.equal(matchSubtitle(sub({ language: 'eng', title: 'English SDH' }), [sub({ index: 4, language: 'eng' }), sub({ index: 5, language: 'eng', title: 'SDH' })])?.index, 5);
  assert.equal(matchSubtitle(sub({ language: 'ger' }), [sub({ index: 6, language: 'deu' })])?.index, 6);
});
test('rule 1: a main file that keeps its picture is played, whatever else exists', () => {
  assert.deepEqual(chooseFile(film({ id: 'm', picture: 'kept' }), [film({ id: 'c', picture: 'kept' })], { byHand4k: false }), { id: 'm', rule: 1, notUsed: [] });
});
test('rule 3: a 1080p copy that plays replaces a 4K file that would be converted', () => {
  const m = film({ id: 'm', sizeClass: 2160, picture: 'converted', out: { sizeClass: 2160, hdr: false } });
  const c = film({ id: 'c', sizeClass: 1080, picture: 'kept' });
  assert.equal(chooseFile(m, [c], { byHand4k: false }).id, 'c');
  assert.deepEqual(chooseFile(m, [c], { byHand4k: true }), { id: 'm', rule: 6, notUsed: [{ id: 'c', why: { why: 'size' } }] });
});
test('rule 3: too small, too few channels, Atmos lost, no space, wrong tracks: not used, with the reason', () => {
  const m = film({ id: 'm', picture: 'converted', out: { sizeClass: 1080, hdr: false }, channels: 6 });
  const left = (o: Partial<Assessed>) => chooseFile(m, [film({ id: 'c', picture: 'kept', channels: 6, ...o })], { byHand4k: false }).notUsed[0]?.why;
  assert.deepEqual(left({ sizeClass: 720 }), { why: 'size' });
  assert.deepEqual(left({ channels: 2 }), { why: 'sound' });
  assert.deepEqual(left({ method: 'remux', space: false }), { why: 'space' });
  assert.deepEqual(left({ tracks: { why: 'audio' } }), { why: 'audio' });
  assert.deepEqual(chooseFile({ ...m, objects: true }, [film({ id: 'c', picture: 'kept', channels: 6, objects: false })], { byHand4k: false }).notUsed[0].why, { why: 'sound' });
});
test('rule 4: size, then HDR the device shows, then direct play, then bitrate, then today’s order', () => {
  const m = film({ id: 'm', picture: 'converted', out: { sizeClass: 1080, hdr: false } });
  const pick = (...c: Partial<Assessed>[]) => chooseFile(m, c.map((o, i) => film({ id: String(i), order: i + 1, picture: 'kept', ...o })), { byHand4k: false }).id;
  assert.equal(pick({ sizeClass: 1080 }, { sizeClass: 1440, method: 'remux' }), '1');
  assert.equal(pick({ method: 'direct' }, { method: 'remux', hdrShown: true }), '1');
  assert.equal(pick({ method: 'remux', bitrate: 9000 }, { method: 'direct', bitrate: 4000 }), '1');
  assert.equal(pick({ bitrate: 4000 }, { bitrate: 9000 }), '1');
  assert.equal(pick({}, {}), '0');
});
test('rule 5: when all need converting, convert the 1080p copy, not the 4K HDR one', () => {
  const m = film({ id: 'm', sizeClass: 2160, sourceHdr: true, picture: 'converted', out: { sizeClass: 1080, hdr: false } });
  const c = film({ id: 'c', sizeClass: 1080, picture: 'converted' });
  const rule = (main: Assessed, copy: Assessed) => chooseFile(main, [copy], { byHand4k: false }).rule;
  assert.equal(rule(m, c), 5);
  assert.equal(rule({ ...m, out: { sizeClass: 2160, hdr: false } }, c), 6);
  assert.equal(rule({ ...m, out: { sizeClass: 1080, hdr: true } }, c), 6);
  assert.equal(rule(m, film({ id: 'c', sizeClass: 720, picture: 'converted' })), 6);
  assert.equal(rule(m, { ...c, picture: 'refused' }), 6);
  assert.equal(rule(m, { ...c, sizeClass: 2160, sourceHdr: true }), 6);
  assert.equal(rule({ ...m, sourceHdr: false }, { ...c, sourceHdr: true }), 6);
  assert.equal(rule(m, { ...c, sizeClass: 2160 }), 5);
  assert.deepEqual(chooseFile(m, [{ ...c, picture: 'kept', method: 'remux', space: false }], { byHand4k: false }), { id: 'm', rule: 6, notUsed: [{ id: 'c', why: { why: 'space' } }] });
});
test('numbers from a copy that the main file can’t match: that copy stays, converted if needed', () => {
  const m = film({ id: 'm', picture: 'kept', tracks: { why: 'audio' } }), c = film({ id: 'c', picture: 'converted' });
  assert.deepEqual(chooseFile(m, [c], { byHand4k: false, from: 'c' }), { id: 'c', rule: 'tracks', notUsed: [] });
  assert.equal(chooseFile(m, [c], { byHand4k: false, from: 'm' }).id, 'm');
});
```

- [ ] **Step 2: Run** server test `file-choice.test.ts`. Expected: FAIL, "Cannot find module … fileChoice.ts".
- [ ] **Step 3: Implement** the functions above in `fileChoice.ts`.
- [ ] **Step 4: Run it again.** Expected: PASS.
- [ ] **Step 5: Commit** `File choice: rules for playing an equal copy instead of converting`.

---

### Task 3: The server opens the right file

**Files:**
- Create: `server/src/util/freeSpace.ts` (`export const freeSpace = { bytes(dir: string): number }`, by `fs.statfsSync`)
- Modify: `shared/src/types.ts` (then sync), `server/src/services/playback.ts` (`planPlayback` 612, `playbackPlanKey` 586, `PlaybackPlan` 561, `startPlayback` 941, the answer at about 1062), `shared/src/i18n.ts` (`REASONS`), `web/src/utils/serverText.ts` (`SESSION_RULES`), `shared/src/locales/*`, `web/src/utils/helpLinks.ts`, `server/help/troubleshooting/why-transcoding.md` and its es, fr, it, ro copies (section `{#another-copy}`)
- Test: `server/test/file-choice-play.test.ts` (new), `web/test/serverText.test.ts` (its `SESSION` list)

**Interfaces:**
- Consumes: Task 2.
- Produces, in new merged interface blocks of `shared/src/types.ts`:

```ts
export interface PlaybackRequest {
  /**
   * The file `audioStreamIndex`, `subtitleShown` and `subtitleStreamIndex` were read from ('none': the app knows no file yet). Sent by
   * apps that can play another file than the main one: without `mediaId`, the server may then choose an equal copy that needs no converting.
   */
  tracksFrom?: string;
  /** The subtitle on screen or picked on the title page (null: off; absent: the viewer's rules). Only for choosing the file: burning in stays `subtitleStreamIndex`. */
  subtitleShown?: number | null;
}
export interface PlaybackInfo {
  /** The sound track and subtitle the server chose, as numbers of `mediaId` (subtitle null: off; burned in: that track). */
  audioIndex?: number | null;
  subtitleIndex?: number | null;
  /** The title's main (widest) file. `speedOnly`: another file plays only because of the measured connection speed. */
  mainFile?: { mediaId: string; bitrate: number | null; speedOnly: boolean };
}
```

- `PlaybackPlan` gains `choice: FileChoice | null`, `mainFile: PlaybackInfo['mainFile']`, `subtitleIndex: number | null`.
- Reason lines, exact English: `Playing the {1080p} version: the {4K} file would need converting` (rule 3), `Converting the {1080p} version: the {4K} file takes more work` (rule 5), both in `decision.reasons` (player and dashboard). Dashboard only, in `details.stream.reasons`, one per `choice.notUsed`: `{1080p} copy not used: {why}`, with `14 s shorter`, `14 s longer`, `another edition`, `another cut by its name`, `no matching sound track`, `no matching subtitle`, `fewer sound channels`, `smaller picture`, `it would need converting too`, `not enough space in the segment folder`, `could not be read`, `its length is not known`, `its file is missing`, `it is not on this server`.

Decisions, the choice:
- It runs only when `tracksFrom` is a string, no `mediaId` is given, the title is a film, episode or other video, it isn't a preview, `forceTranscode` and `fullTimeline` are not set, and the main file is local. Otherwise the file is today's.
- Split `planPlayback` into the part that decides for one media row and the part that picks the row. Refreshing probes (HDR, audio formats) stays with the row that is finally used, plus the main file as today. The main file stays the exact query of today.
- Every other file of the title, in `getItem` order, goes through `interchangeable(main, row)` and then the check that it is on disk (`missing`). The first four that pass both are assessed and given to `chooseFile`. One that fails takes none of the four places; under rule 6 it is added to `choice.notUsed` with its reason.
- `out` is what the converter really makes, never the screen's limit alone. With a ladder of more than one size: `sizeClass(ladder[0].width, ladder[0].height)`. Otherwise `h = targetHeight(opts.bitrate, media.height, opts.maxHeight)` (`transcoder.ts:205`) and `sizeClass(Math.round(h × media.width / media.height), h)`. So 3840×1600 on a 1080p screen comes out as 1920×800, which is 1080p. A file that isn't converted has no job options: its own size class counts.
- `channels` is `decision.audio.channels`, or the track's own when it is copied; a copied track counts at most `maxAudioChannels` when the profile sends that and the format isn't in `audioPassthrough`. `objects`: `decision.audio.objects === 'kept'`.
- `byHand4k`: the request isn't `adaptive` and its profile's `maxBitrate` is above 20000.
- Space for a remux: `freeSpace.bytes(config.transcodeDir)` against `size × (1 − startMs / duration)`; `startMs` is the request's, else the saved position, as in `startPlayback`.
- If a file the server chose (`choice.id` is not the main file) can't start (`waitForPlaylist` fails in `startPlayback`, 1043–1048), stop that session and answer the same request once more with `mediaId` set to the main file and `tracksFrom` kept. The app can't do this: it has no answer yet.

Decisions, the tracks:
- Track numbers are read from `tracksFrom`, else `mediaId`, else the main file, and matched into each file with Task 2. Without a sound number `pickAudio` chooses for the main file and that choice is matched in the copies; without `subtitleShown`, `pickSubtitle` does.
- `pickSubtitle` and `matchSubtitle` for `subtitleShown` work, for each file, on `subtitleTrackList('', id, rawSubs, req.subtitleFormats, { preferOcr }).tracks`: the tracks this app can draw. One that would need burning in is no match.
- With `tracksFrom`, the number to burn in (`subtitleStreamIndex`) is matched over the file's raw subtitle streams before `burnSub` and `imageSubSelected` are looked up. When such a number is sent it alone decides the subtitle; `subtitleShown` (the apps send both, with the same number) is then not matched. No match counts like a missing `subtitleShown`.
- No match: the copy doesn't qualify, or the copy the numbers came from stays (rule `'tracks'`). Where the file is fixed (`mediaId`, or nothing else fits), the viewer's settings choose and nothing is burned in.
- A named file that no longer exists: choose as at a start when `tracksFrom` was sent, else 404 as today.

Decisions, the answer and the key:
- Every film, episode or video request with `tracksFrom` gets `audioIndex`, `subtitleIndex` and `mainFile` in the answer, also with `mediaId` or `forceTranscode`; only the choice is skipped then.
- `speedOnly`, whenever the file used isn't the main one: the main file has the chosen tracks and keeps its picture when decided with `caps.capKbps` instead of the measured speed. `bandwidthLimited` keeps its meaning for a converted main file.
- Plan key: add `tf` (`tracksFrom`, but `'none'` when none of the three numbers was sent), `ss` (`subtitleShown`), and the viewer's `subtitleMode`, `subtitleLanguage`, `secondarySubtitleLanguage`.

- [ ] **Step 1: Write the failing tests** with the `film()`/`plan()` harness of `playback-diag.test.ts` (several `media` rows per item, `formatLabel` set, real small files for copies that must exist, and `freeSpace.bytes` answering 1 TB in every test that doesn't say otherwise). `play(body)` calls `prepare` with `metered: true` and reads the plan:

```ts
const main4k = { codec: 'hevc', width: 3840, height: 2160, bitrate: 60_000, hdr: true }, copy1080 = { codec: 'h264', width: 1920, height: 1080, bitrate: 9_000 };
test('H.264 browser, 4K HDR film with a 1080p copy: plays the copy, converts nothing', async () => {
  const p = await play(item(main4k, copy1080), { tracksFrom: 'none', deviceProfile: h264 });
  assert.equal(p.media.height, 1080); assert.equal(p.decision.method, 'direct');
  assert.ok(p.decision.reasons.includes('Playing the 1080p version: the 4K file would need converting'));
});
```

The rest in the same style. "4K" is the 4K HDR HEVC file, "copy" the 1080p H.264 one, both with English stereo unless said:

| Test name | Request (H.264 browser on a 1080p screen unless said) | Assert |
|---|---|---|
| an app that doesn't send the field gets the main file | no `tracksFrom` | 4K, `transcode` |
| a device that plays the 4K file gets it | HEVC + HDR profile | 4K, `direct` |
| a named file always wins | `mediaId` 4K, `tracksFrom` 4K | 4K, `transcode` |
| a deleted named file is chosen again; older apps get 404 | `mediaId: 'gone'` with / without `tracksFrom: 'gone'` | copy / 404 |
| 4K by hand, 1080p by hand | 4K screen (`maxWidth` 3840, `maxOutputHeight` 2160): `maxBitrate` 40000 / 20000; 1080p screen: 40000 | 4K `transcode` / copy `direct`; copy `direct` |
| 720p by hand | `maxBitrate` 4000, copy is 720p H.264 at 3500 kbps | copy, `direct` |
| a wide film | 4K is 3840×1600, copy 1280×536 / 1920×800 | 4K / copy |
| rule 5 | copy is 1080p HEVC, `maxWidth` 3840, `maxOutputHeight` 2160, `maxBitrate` 8000 | copy, `transcode`, reasons hold `Converting the 1080p version: the 4K file takes more work` |
| a copy that isn't the same film | copy 14 s shorter / copy named `… Extended.mkv` | 4K; `details.stream.reasons` holds `1080p copy not used: 14 s shorter` / `1080p copy not used: another cut by its name`; `decision.reasons` doesn't |
| the copy lacks the chosen language | `tracksFrom` 4K, its French track; copy English only | 4K; session reasons hold `1080p copy not used: no matching sound track` |
| tracks in another order | `tracksFrom` 4K, French is number 1 there and 2 in the copy | copy, `audioIndex` 2 |
| a needed subtitle keeps a copy out | 4K has an English subtitle, the copy none: `subtitleShown` that one / `null` / absent with the viewer's mode `always` | 4K / copy / 4K |
| the copy has the subtitle only as pictures | 4K English SRT, copy English PGS, `subtitleShown` the SRT; `subtitleFormats` srt,vtt,ass / srt,vtt,ass,pgs | 4K / copy |
| burned-in subtitle after a quality change | 4K screen, `tracksFrom` copy, `burnSubtitles`, `subtitleStreamIndex` and `subtitleShown` both 3 (the copy's French PGS; 5 in 4K), `subtitleFormats` srt,vtt,ass, `maxBitrate` 40000 | 4K, burns stream 5, `subtitleIndex` 5 |
| numbers from the copy, no match in the main file | `tracksFrom` copy, a track only it has, `maxBitrate` 2000 | copy, `transcode`, `mainFile.speedOnly` false |
| surround | 4K has AAC 5.1, copy stereo: `maxAudioChannels` 6 / 2 | 4K / copy |
| no room for repackaging | copy is MKV (remux), `freeSpace.bytes` answers 1 GB / 100 GB for a 5 GB file | 4K / copy |
| measured speed alone | a device that plays 4K, `adaptive`, `measuredBandwidth` 20000 / not measured but `maxBitrate` 20000 | copy, `speedOnly` true / copy, `speedOnly` false |
| a skip keeps the way back | the same two, with `mediaId` and `tracksFrom` copy | copy, `mainFile.mediaId` 4K, `speedOnly` true / false, both numbers set |
| a chosen repackaged copy that can't start | `POST /playback/:id`, the copy's MKV file holds rubbish | 4K, `transcode`, no 500, only one session is left |
| prepared start and Play | prepare with `'none'`, start with `tracksFrom` 4K and no numbers | `planCache.map.size` is 1; the warm job is adopted |
| a changed subtitle language decides again | the same request before and after the change | two plans |
| the answer | `POST /playback/:id` | `mediaId`, `audioIndex`, `subtitleIndex` (null when off), `mainFile.mediaId` |
| unchanged for others | Jellyfin start, preview, a song, Play To, a title with one file | the plan equals the one made without the field |

- [ ] **Step 2: Run** server test `file-choice-play.test.ts`. Expected: the first test FAILS with height 2160.
- [ ] **Step 3: Implement** as decided above, sync the types, and add the texts: `REASONS` → `player.reason.playingCopy`, `player.reason.convertingCopy`; `SESSION_RULES` → `admin.sessionText.copyNotUsed` with one key per `why`. Both rule-3 and rule-5 lines link to `why-transcoding` `#another-copy`; write that section now in all five languages (`help.test.ts` checks it). Check that the web player's statistics show `reasons` for direct play as well.
- [ ] **Step 4: Run** the new test, `playback-diag`, `playback-prefs`, `instant-play`, `qa-playback`, `qa-playback-log`, `decide`, `help`, `i18n`, `jellyfin-playback`, `renderers`, and web tests `serverText`, `help`, `decide`. Expected: PASS.
- [ ] **Step 5: Commit** `Play an equal copy that needs no converting`.

---

### Task 4: Subtitles, scrub pictures and song search follow the played file

**Files:**
- Create: `server/src/services/playedMedia.ts`
- Modify: `server/src/routes/extras.ts` (47, 287–323), `services/subtitleProviders/index.ts` (73, 78, 165, 241), `services/autosubs/queue.ts:86`, `routes/ai.ts:85`, `services/subocr/queue.ts` (108, 164), `routes/subtitleOcr.ts`, `services/songid.ts:123`, `routes/pair.ts` (48, 97, 102), `services/pairing.ts:345` (`remoteStateExtras`: `mediaId`, a string of at most 64 characters, else null), `shared/src/types.ts` (`RemotePlayerState.mediaId?: string | null`, `RendererPlayRequest.tracksFrom?: string`), `services/renderers/index.ts` (377, 498)
- Test: `server/test/played-media.test.ts`

**Interfaces:**
- Produces:

```ts
/** The row a request about a title means: the named file (404 when it isn't one of the title's), else the widest, as before. `localOnly`: only files on this server. */
export function playedMedia(itemId: string, mediaId: string | null | undefined, o?: { localOnly?: boolean }): Row | undefined
```

- `mediaId` becomes an optional last input of: `GET /items/:id/subtitles/search`, `DELETE /items/:id/subtitles/:index`, `GET /items/:id/subtitles/ocr` (query); `POST /items/:id/subtitles/download`, `POST /admin/subtitles/ocr/queue`, the "Generate with AI" route in `ai.ts`, `POST /songid/items/:id` (body); and of `searchSubtitles`, `downloadSubtitle`, `buildQuery`, `enqueue`, `enqueueOcr`, `ocrItemStatus`, `identifyAt`.
- Paired TV: trick pictures and song search use the TV's reported `mediaId` when it is one of the title's files, else the main file; never a 404 because of it (the state may already name the next episode).
- Play To matches the track numbers from `tracksFrom` into the main file with Task 2; no match: the viewer's settings.

- [ ] **Step 1: Write the failing tests:** a title with a 4K and a 1080p file. For each route above, called with the 1080p file's id, assert that the stored or returned row belongs to it (`ai_subtitle_jobs.media_id`, `subtitle_ocr_jobs.media_id`, the deleted subtitle's file, the query's `releaseName` and `movieHash`, trick pictures' `mediaId`); called without it, the 4K file's, as today; with another title's file id, 404. `identifyAt` for the two files at one position gives two cache entries. `POST /renderers/:id/play` with `tracksFrom` the 1080p file and its French track number selects the French track of the 4K file. A `remote.state` sent over the socket with the 1080p file's id gives its trick pictures in `/pair/targets/:id/now`; with another title's file id the request still answers 200 with the main file's.
- [ ] **Step 2: Run.** Expected: FAIL (the 4K file's id everywhere).
- [ ] **Step 3: Implement** `playedMedia` and pass `mediaId` through. Validate it as a string at each route (`typeof b.mediaId === 'string'`). The queue routes in `ai.ts` and `subtitleOcr.ts` turn every error into a 400: rethrow an `HttpError` as it is.
- [ ] **Step 4: Run** the new test plus every existing test whose name contains `subtitle`, `ocr`, `songid`, `pair` or `renderer`. Expected: PASS.
- [ ] **Step 5: Commit** `Subtitles, scrub pictures and song search use the file being played`.

---

### Task 5: The web player follows the chosen file

**Files:**
- Create: `shared/src/fileFollow.ts` (add it to `scripts/sync-types.mjs` for `web/src/player/fileFollow.ts` and `apps/mobile/src/player/fileFollow.ts`)
- Modify: `web/src/player/warmupCore.ts` (`buildPlaybackRequest`), `warmup.ts`, `VideoPlayer.tsx`, `web/src/remote/useRemoteTarget.ts` (snapshot, `toState`, `key`), `web/src/api/endpoints.ts` (145, 170–178), `web/src/components/{SubtitleSearch,AiSubtitleOffer,OcrSubtitleOffer}.tsx`, `web/src/api/ai.ts` (16)
- Test: `web/test/fileFollow.test.ts` (new), `web/test/warmup.test.ts` (changes on purpose: the new fields), `server/test/file-choice-apps.test.ts` (new)

**Interfaces:**
- Consumes: the fields of Task 3.
- Produces (also for Tasks 6 and 7). No imports, like every synced file, so it has its own types:

```ts
export interface FileFields { mediaId?: string; tracksFrom?: string; audioStreamIndex?: number; subtitleShown?: number | null; forceTranscode?: boolean }
export interface FileAnswer { mediaId?: string; audioIndex?: number | null; subtitleIndex?: number | null; mainFile?: { mediaId: string; bitrate: number | null; speedOnly: boolean } }
export interface FileFollow {
  picked: string | null;    // a version the viewer picked: always sent
  stay: string | null;      // for the rest of this film, after a chosen copy failed: the main file
  convert: boolean;         // that file can't be played as it is either
  playing: string | null;   // from the last answer
  main: string | null;
  from: string | null;      // the file `audio` and `subtitle` are numbers of
  audio?: number;
  subtitle?: number | null; // undefined: nothing said, the viewer's rules
}
export function newFollow(o?: { picked?: string | null; from?: string | null; audio?: number; subtitle?: number | null }): FileFollow;
/** 'start': the server may choose (Play, resume, next episode, casting, a quality picked in the menu). 'carry': the file playing now. 'main': Auto goes back up to the main file (Task 6), with the numbers of the playing one. */
export type FileKind = 'start' | 'carry' | 'main';
export function fileFields(f: FileFollow, kind: FileKind): FileFields;
/** An answer without `audioIndex` / `subtitleIndex` (an older server) keeps the numbers already known. */
export function fileAnswered(f: FileFollow, info: FileAnswer): FileFollow;
/** The viewer changed the sound or subtitle of the playing file, with or without a new request (`from` becomes the playing file; before the first answer it stays). */
export function fileTracks(f: FileFollow, o: { audio?: number; subtitle?: number | null }): FileFollow;
/** That file, else the first one. */
export function playedFile<T extends { id: string }>(media: T[] | null | undefined, mediaId: string | null | undefined): T | undefined;
```

- `StartOpts` gains `kind: FileKind`; `PlaybackRequestInput` gains `file: FileFields`.

Which is which in `VideoPlayer.tsx`: **start**: first load (730), cast to and back (754, 760), `selectQuality` (1311–1321). **carry**: skip restart (1123), sound (1254, 1257), subtitle (1264, 1268, 1299, 1306), `setComfort` (894), Auto's own restarts (`seamlessRestart` 572, 577, 637), reconnect (554–560), Retry (1742), Try lower (1745).

- [ ] **Step 1: Write the failing tests:**

```ts
const ans = (mediaId: string, speedOnly = false): FileAnswer => ({ mediaId, audioIndex: 2, subtitleIndex: null, mainFile: { mediaId: 'm', bitrate: 60000, speedOnly } });
test('first start says "none"; the answer names file and tracks; a skip names them back', () => {
  let f = newFollow();
  assert.deepEqual(fileFields(f, 'start'), { tracksFrom: 'none' });
  f = fileAnswered(f, ans('c'));
  assert.deepEqual(fileFields(f, 'carry'), { mediaId: 'c', tracksFrom: 'c', audioStreamIndex: 2, subtitleShown: null });
  assert.deepEqual(fileFields(f, 'start'), { tracksFrom: 'c', audioStreamIndex: 2, subtitleShown: null });
  assert.deepEqual(fileFields(f, 'main'), { mediaId: 'm', tracksFrom: 'c', audioStreamIndex: 2, subtitleShown: null });
});
test('tracks picked on the title page go with the file they were listed for', () => {
  assert.deepEqual(fileFields(newFollow({ from: 'm', audio: 3, subtitle: null }), 'start'), { tracksFrom: 'm', audioStreamIndex: 3, subtitleShown: null });
});
test('subtitles switched off without a request are off after the next skip', () => {
  const f = fileTracks(fileAnswered(newFollow(), { ...ans('c'), subtitleIndex: 4 }), { subtitle: null });
  assert.deepEqual(fileFields(f, 'carry'), { mediaId: 'c', tracksFrom: 'c', audioStreamIndex: 2, subtitleShown: null });
});
test('a version the viewer picked stays with every request', () => {
  const f = fileAnswered(newFollow({ picked: 'c' }), ans('c'));
  for (const k of ['start', 'carry'] as const) assert.equal(fileFields(f, k).mediaId, 'c');
});
test('an older server answers without the new fields: the file is known, the numbers stay', () => {
  assert.deepEqual(fileFields(fileAnswered(newFollow(), { mediaId: 'm' }), 'carry'), { mediaId: 'm', tracksFrom: 'm' });
  assert.deepEqual(fileFields(fileAnswered(newFollow({ from: 'm', audio: 3, subtitle: null }), { mediaId: 'm' }), 'carry'), { mediaId: 'm', tracksFrom: 'm', audioStreamIndex: 3, subtitleShown: null });
});
test('playedFile: the playing one, else the first', () => {
  const m = { id: 'm' }, c = { id: 'c' };
  assert.deepEqual([playedFile([m, c], 'c'), playedFile([m, c], 'gone'), playedFile([m, c], null), playedFile([], 'c')], [c, m, m, undefined]);
});
```

`file-choice-apps.test.ts` drives the real server with the real builders (`buildPlaybackRequest`, `fileFields`, `fileAnswered`, `fileTracks`) for a 4K HDR title with a 1080p copy that has the tracks in another order, and asserts after every step which file, sound language and subtitle language play: Play → skip → French sound → subtitles off → 40 Mbps by hand (browser profile with a 4K screen: `maxWidth` 3840, `maxOutputHeight` 2160) → skip → 8 Mbps by hand → cast (H.264 profile) → back → a dropped session → a subtitle downloaded with the copy's `mediaId` (it is in the copy's list, and a carry request with its number answers that `subtitleIndex`) → the copy deleted meanwhile → resume next day. The second half sends the exact bodies of 1.0.56 (web, app 1.0.49, Roku from `roku.test.ts`, Jellyfin) and asserts the main file each time.

- [ ] **Step 2: Run** both. Expected: FAIL (module missing).
- [ ] **Step 3: Implement the requests.** Drop the player's own choice of a start sound track (`preferredAudioIndex` and its tests go; the server chooses). First load: `newFollow({ from: it.media[0].id, audio, subtitle })` with `audio` from `?audio=` and `subtitle` from `?sub=` ('off' → null), each only when that track exists in `it.media[0]` and `?then=` is not set; without either `newFollow()`, so that prepare and Play match. `selectAudio` and `selectSubtitle` call `fileTracks` before any `start()`, also when no request follows.
- [ ] **Step 4: Implement the answers.** When an answer with `audioIndex` / `subtitleIndex` is the film's first, or its `mediaId` is not the file the shown numbers belong to (start, seamless restart, cast), set the shown sound track, the shown subtitle and the numbers in `optsRef` (a burned-in one too) from the answer, before the cast body picks its active subtitle. For the same file keep what is shown, as today. `pendingSubPick` comes first. The old default-subtitle effect stays only for answers without the fields.
- [ ] **Step 5: Implement what follows the played file.** Everything that reads `item.media[0]` after the start uses `playedFile(item.media, info.mediaId)`: statistics (1066, 1093, 1719), burn-in list (1263), `onSubtitlesChanged` (1300–1304, for the old and the new item), sound list (1610), and the downloaded list in `SubtitleSearch.tsx:163`: `SubtitleSearchModal` gets an optional `mediaId` (the player fills it, the title page doesn't), uses it for that list and every call, and passes it to both offers. Downloads are numbered from 2000 in every file, so a number from the main file's list would delete another subtitle of the copy. A subtitle that was added, or removed while shown, goes through `fileTracks` before the restart. Send `mediaId` with subtitle search, download, delete, AI, OCR, song search, trick pictures (asked again when it changes), `RemotePlayerState` and Play To (`tracksFrom`).
- [ ] **Step 6: Run** the web suite and both new tests, then build the web app. List every `start(` and `seamlessRestart(` call in `VideoPlayer.tsx` with its line and kind in the commit message. Expected: PASS, and no call without a kind.
- [ ] **Step 7: Commit** `Web player: play and follow the file the server chose`.

---

### Task 6: The web player when a file fails, and Auto's way back up

**Files:**
- Modify: `shared/src/fileFollow.ts` (then sync), `web/src/player/engine.ts`, `hlsRecovery.ts`, `useAdaptive.ts`, `abr.ts` (`restartLevels` 270), `VideoPlayer.tsx` (`streamFailedRef` 547, `start()`'s catch 538, `onRestart` 315)
- Test: `web/test/fileFollow.test.ts`, `web/test/abr.test.ts`, `web/test/hlsRecovery.test.ts`

**Interfaces:**
- Consumes: Task 5.
- Produces, in `fileFollow.ts` (also for Task 7):

```ts
/** The playing file can't be played here: the main file next, then that file converted; null: nothing left. */
export function fileFailed(f: FileFollow): FileFollow | null;
/** What to do when a film stops with an error. `shown`: this file has shown a picture in this film, in any load. `request`: the start request itself failed, with this error code. */
export function afterFailure(o: { shown: boolean; decode: boolean; request?: { code: string | null }; canReconnect: () => boolean }): 'file' | 'reconnect' | 'error';
```

- `onFatal(kind, message, o?: { status?: number; decode?: boolean })`: `status` is the HTTP status of the request that failed for good; `decode` is `MediaError.code` 3 for native playback (native HLS too) and error type `mediaError` for hls.js, passed on by `hlsRecovery`'s `fatal`.
- `restartLevels(sourceKbps, capKbps, mainKbps?)`; `onRestart(kbps, direction, target: 'step' | 'original' | 'main')`.

Decisions:
- `afterFailure`: a failed request → `file` when its code is `stream_failed` and the file hasn't been shown, else `error` (no network, 403, 404, 429, `transcoder_busy` show their message as today). A stream error: not shown → `file`; `decode` → `file`; anything else → `reconnect` to the same file while `canReconnect()`, else `error`. `file` means `fileFailed` and a new start at the same position; `error` when it answers null. This replaces the 20 Mbps guess.
- Status 416 (Task 10: past the film's real end) comes before all of this: the film ends normally, with the "Up next" card, however much time the file claims is left. It ends when the picture reaches the end of what is buffered, not when the 416 arrives (hls.js asks 30 s ahead); until then nothing is torn down. Every 404 reconnects as today.
- **main** is only for Auto when its target level is the main file itself. While `info.mainFile.speedOnly` is true and `picked` and `stay` are null, `useAdaptive` adds one level above the playing file's own 'original': bitrate `mainFile.bitrate × 1000 × 1.1`, kind `'main'`, in restart mode and in renditions mode. The steps and 'original' stay those of the playing file. For direct play and remux the current level is the index of 'original', no longer `lv.length - 1`. Target `'main'` → kind `'main'`; every other step, up or down → `'carry'`.

- [ ] **Step 1: Write the failing tests.** `fileFailed`: a chosen copy → `carry` and `start` name the main file, `tracksFrom` still the copy; then `forceTranscode: true`; then null. A picked version → that version converted, then null. A film that fails again and again makes at most three starts. `afterFailure`, one line each: not shown + network error → `file`; shown + `decode` → `file`; shown + native network error → `reconnect`; a reconnect that fails before its own first picture (`shown` true) → `reconnect`, not `file`; budget spent → `error`; request `stream_failed`, not shown → `file`; the same, shown → `error`; request 429 → `error`. Player: 416 with 3 minutes left and 25 s buffered plays those 25 s, then ends the film; 404 with 10 s left reconnects. Auto, copy of 9 Mbps playing directly, main file 60 Mbps: at 30 Mbps no switch, at 120 Mbps target `'main'`; a converted copy at 20 Mbps goes to `'original'` with kind `'carry'`; without `speedOnly` the levels are today's.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Put "416 or reconnect or file" into one pure function in `web/src/player` so that the player tests above need no browser.
- [ ] **Step 4: Run** the web suite and build. Expected: PASS. In a real browser (Playwright, scratch folder): a copy that can't be decoded goes on with the main file at the same position.
- [ ] **Step 5: Commit** `Web player: fall back to the main file, and go back up to it`.

---

### Task 7: The phone and TV app follows the chosen file

**Files:**
- Create: `apps/mobile/src/player/playbackBody.ts`
- Modify: `apps/mobile/src/player/{warmup,failurePolicy}.ts`, `apps/mobile/src/player/{VideoPlayerScreen,ExternalPlayerScreen,VibeEngineScreen,Trickplay,OnlineSubtitlesSheet}.tsx`, `src/state/remote.tsx` (`sameState` 55), `src/screens/detail/VideoDetail.tsx` (48, 55, 56), `src/utils/nav.ts`, `app/player/[id].tsx`, `src/api/client.ts` (893–901)
- Test: `apps/mobile/tests/file-follow.test.mjs` (new), `failure-policy.test.mjs` (two lines change on purpose), `playback-tracks.test.mjs`, `playback-stalls.test.mjs`, `player-exits.test.mjs` (they pin source text: adjust only the lines that name `load(`)

**Interfaces:**
- Consumes: `fileFollow.ts` (Tasks 5 and 6).
- Produces: `videoPlaybackBody({ …, file: FileFields, deviceProfile, comforts })` in `playbackBody.ts`, today's body of `videoPlaybackRequest` with `file` in place of `mediaId` and `audio`. It has type imports only, so the app's plain-Node tests and the server test can load it; `videoPlaybackRequest` just fills in profile and comforts. `playItem` and the player route gain `from`: the file whose tracks the title page listed. `FailureAction` gains `'otherFile'`; `failureAction` gains `streamFailed: boolean` (a request answered `stream_failed`) and `canPlayOther: boolean` (`fileFailed(f) !== null`).

Which is which (line numbers of `VideoPlayerScreen.tsx`): **start** 781, 969, 973, 1758, 1766; **carry** 666, 723, 1214, 1252, 1644, 1734, 1774. Line 2223 goes through `selectQuality`. The cast body (406–462) sends the same fields. An external player and the Vibe engine send them at the start only; "Play here instead" stays the way out there.

- [ ] **Step 1: Write the failing tests.** `file-follow.test.mjs`: `videoPlaybackBody` for prepare and for Play of the same episode are deep-equal; a list entry without files sends `tracksFrom: 'none'`; a version picked on the title page sends `mediaId` on both; tracks picked there send `tracksFrom` with the listed file; and, in the source text, trick pictures, subtitle search, subtitle download, song search and the reported player state each pass the played file's id. `failure-policy.test.mjs`, for a film: `source: 'player'`, nothing shown yet, `canPlayOther: true` → `'otherFile'`; `canPlayOther: false` → `'fail'`; shown → `'reconnect'` first; `source: 'request'` with `streamFailed` and nothing shown → `'otherFile'`; every other request error → `'fail'`; casting and offline → as today.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement the requests and answers.** For films `played` means that this file has shown a picture in this film, not only in this load, and `load()`'s catch asks `failureAction` too. Every pick of sound or subtitle calls `fileTracks`, also the native track switch in `selectAudio` (1634) and `selectSub` (1725). After every `load()` and cast answer with the new fields: set `audioIndex`, and `sub` to the track with that number in `pi.subtitles` (null: off; burned in: `{ kind: 'burn', index }`), only on the first load or when the file changed; `autoPickSub` comes first. Against an older server the answer has no `audioIndex`: keep the app's present choice then.
- [ ] **Step 4: Implement what follows the played file.** Send `mediaId: info.mediaId` with subtitle search and download (`OnlineSubtitlesSheet` gets a `mediaId` prop), scrub pictures (`Trickplay.tsx:80`, asked again when it changes), song search (2158) and in the reported state (1863; `sameState` compares it).
- [ ] **Step 5: Run** all app tests and, after `npm ci` in `apps/mobile`, its type check. Expected: PASS.
- [ ] **Step 6: Add the app's order of requests** to `server/test/file-choice-apps.test.ts` (phone: quality, sound, skip, cast to and back, an hour's pause, leave and come back; Android TV: next episode, Continue watching). Run it. Expected: PASS.
- [ ] **Step 7: Commit** `Phone and TV app: play and follow the file the server chose`.

---

### Task 8: The rules for converter runs

**Files:**
- Create: `server/src/services/filmRuns.ts`, `server/src/services/partStore.ts`
- Test: `server/test/film-runs.test.ts`

**Interfaces:**
- Produces (used by Tasks 9 to 16):

```ts
export interface PartLimits { seconds: number; pauseAbove: number; resumeBelow: number; waitAhead: number; startWithin: number; gapMs: number; skipEveryMs: number; stuckFloorMs: number; firstPartMs: number }
export function partLimits(partSeconds: number): PartLimits;
export type Has = (n: number) => boolean;
export function leadOf(has: Has, asked: number, total: number): number;                       // finished parts without a gap from `asked`
export function firstMissing(has: Has, from: number, total: number): number | null;
export function firstFinished(has: Has, from: number, total: number): number | null;         // where a run from `from` must stop
export interface RunView {
  running: boolean; start: number; stopBefore: number | null; made: number;   // made: newest part of this run, start - 1 before the first
  asked: number; waiting: number[];                                            // the part last asked for; parts with an open request
  gapSince: number | null; now: number; total: number;
  lastSkipAt: number;                                                          // when the last run with why 'skip' was started, not when the viewer skipped
  auto: boolean;                                                               // false: a quality the player has left
}
export type RunAction =
  | { do: 'nothing'; gapSince: number | null }
  | { do: 'start'; from: number; stopBefore: number | null; why: 'first' | 'skip' | 'next' | 'gap' }
  | { do: 'end'; why: 'reached' | 'gap' };
export function nextRun(v: RunView, has: Has, l: PartLimits): RunAction;
export function stuckAfterMs(l: PartLimits, firstPart: boolean, slowestPartMs: number): number;
/** The run's last part when it is shorter than planned (more than 0.25 s); the film's last planned part never is. */
export function shortLastPart(playlist: string, partSeconds: number, total: number): { n: number; seconds: number } | null;
/** Waits 1 s, then 3 s; given up at the third failure in a row that is the same once every `0x…` address and every number is taken out. */
export class RetryRule {
  /** `source`: the run could not read its file. It then waits 1 s, then 3 s each time, and gives up only two minutes after the first of these failures. */
  failed(message: string, now: number, source?: boolean): void;
  ok(): void;
  state(now: number): 'try' | 'wait' | 'given-up';
}

export class PartStore {
  constructor(dir: string, ext: 'ts' | 'm4s');
  refresh(): void;                                     // list the folder (at a run's start and end)
  has(n: number): boolean;                             // an empty file (0 bytes, or an `.m4s` under 100 bytes) is deleted, sets `sawEmpty`, and doesn't count
  newest(from: number, stopBefore: number | null): number; // looks at most 4 parts past the newest known
  drop(n: number): void;
  path(n: number): string;
  sawEmpty: boolean;
}
```

`nextRun`, in this order:
1. Only the **lowest** missing waiting part near `asked` decides; no other waiting part starts a run. Near: within 8 parts of `asked`, or below it with every part in between finished or waited for itself (the player got there over finished parts, it didn't skip). Covered by the run (`made < n ≤ made + 1 + waitAhead` and `n < stopBefore`), or held back by the half second: go on to 2. `start ≤ n ≤ made`: it is a gap, handled by 3. Otherwise start there (`next` when it follows a finished stretch directly, else `skip`).
2. The run reached `stopBefore`: `end`, `reached`.
3. A part missing between that waiting part (without one: `asked`) and the part being made: after more than `gapMs` start there when it is the waiting part itself or within `startWithin` of `asked` (`gap`), else `end`, `gap`. This rule never ends or replaces a run that hasn't finished its first part, or two players far apart would throw away each other's runs. While `auto` is false, only a part somebody is waiting for starts a run here. `end`, `gap` also when the run works behind the viewer for more than `gapMs`: `asked` is finished and lies after the part being made, and no request waits for a part this run still has to make.
4. Not running, `auto`, and the first missing part is less than `startWithin` parts from `asked`: `next`.

- [ ] **Step 1: Write the failing tests.** `on(...ranges)` builds a `Has`; `v({...})` fills a running view with `now: 10_000`, `total: 1800`, `auto: true`; `L` is `partLimits(4)`:

```ts
test('limits: 4 s, and the same seconds of film at another length', () => {
  assert.deepEqual(partLimits(4), { seconds: 4, pauseAbove: 45, resumeBelow: 20, waitAhead: 3, startWithin: 20, gapMs: 1000, skipEveryMs: 500, stuckFloorMs: 20_000, firstPartMs: 40_000 });
  const ten = partLimits(10); assert.deepEqual([ten.pauseAbove, ten.resumeBelow, ten.waitAhead, ten.stuckFloorMs, ten.firstPartMs], [18, 8, 1, 50_000, 100_000]);
  assert.equal(partLimits(1).waitAhead, 12);
});
test('skip ahead, back, then to the end of the converted part', () => {
  const has = on([0, 10], [100, 110]);
  assert.equal(leadOf(has, 5, 1800), 6);
  assert.deepEqual(nextRun(v({ running: false, start: 0, made: 10, asked: 5 }), has, L), { do: 'start', from: 11, stopBefore: 100, why: 'next' });
});
test('a run ends at the finished stretch; the next one starts within 20 parts, or at once when asked', () => {
  const has = on([0, 60]);
  assert.equal(nextRun(v({ running: true, start: 40, stopBefore: 61, made: 60, asked: 30 }), has, L).do, 'end');
  assert.equal(nextRun(v({ running: false, start: 40, made: 60, asked: 30 }), has, L).do, 'nothing');
  assert.equal(nextRun(v({ running: false, start: 40, made: 60, asked: 42 }), has, L).do, 'start');
  assert.deepEqual(nextRun(v({ running: false, start: 40, made: 60, asked: 61, waiting: [61] }), has, L), { do: 'start', from: 61, stopBefore: null, why: 'next' });
});
test('3 beyond the part being made waits; 4 beyond starts a run', () => {
  const has = on([0, 5]); // 6 is being made
  assert.equal(nextRun(v({ made: 5, asked: 9, waiting: [9] }), has, L).do, 'nothing');
  assert.deepEqual(nextRun(v({ made: 5, asked: 10, waiting: [10] }), has, L), { do: 'start', from: 10, stopBefore: null, why: 'skip' });
});
```

The rest in the same style:

| Test name | Given | Assert |
|---|---|---|
| one start per half second, the latest skip wins | running at 0–5; `asked` 300, `waiting` [200, 300], `lastSkipAt` 9 800 / 9 400 | nothing / start from 300, `skip` |
| an iPhone asks for 10 to 15 at once | run from 10, made 9, `waiting` [10..15], `asked` 15 | nothing |
| the same, out of order, nothing running | `waiting` [12, 10, 11], `asked` 11, 0–9 finished | start from 10 |
| a lost part counts after more than 1 s | start 0, made 9, 7 missing, `asked` 6: `gapSince` null / 9 000 / 8 999 | nothing with `gapSince` 10 000 / nothing / start from 7, stop before 8, `gap` |
| still waited for, although later parts were asked | start 0, made 12, 7 missing, `waiting` [7], `asked` 12, `gapSince` null / 8 000; the same with `asked` 40 | nothing with `gapSince` 10 000 / start from 7, `gap` / not from 7 |
| back behind a gap far away | run at 300, 0–50 finished, `asked` 0, `gapSince` 8 000 | `end`, `gap`; then, not running: nothing |
| a request before the run's start | run from 40, 10 missing, `asked` 10, `waiting` [10] | start from 10 at once |
| two players of one account far apart | `waiting` [10, 500], `asked` 500, not running | start from 500 |
| a quality the player has left | `auto` false, not running, 11 missing, `asked` 5 / the same with `waiting` [11] | nothing / start from 11 |
| a quality the player has left, with a gap | `auto` false, not running, start 100, made 139, 0–10 and 100–139 finished, `asked` 5, `gapSince` 8 000 / the same with `waiting` [11] | nothing / start from 11 |
| a run behind the viewer | running from 11, stop 100, made 40, 100–139 finished, `asked` 130, `gapSince` null / 8 000 / then not running / 8 000 with `waiting` [41] | nothing with `gapSince` 10 000 / `end`, `gap` / start from 140, `next` / nothing |
| the end of the film | `total` 61, 0–60 finished, not running, `asked` 50 | nothing |
| stuck | `stuckAfterMs(L, true, 0)`, `(L, false, 3_000)`, `(L, false, 9_000)` | 40 000, 20 000, 27 000 |
| a cut-short last part | `ff.m3u8` whose last part 17 is 1.2 s / 4.004 s / 2.1 s and the film's last | `{ n: 17, seconds: 1.2 }` / null / null |
| retry rule | the same message at 0, 1 000, 4 000 / another message in between / `ok()` in between | `wait` until 1 000, then until 4 000, then `given-up` / starts over / starts over |
| retry rule, real messages | `[in#0 @ 0x56007e374600] Invalid data`, then the same with `0x564e2125e600` and `0x55959cd47600` | `given-up` after the third |
| retry rule, source failures | the same message with `source` every 3 s | never `given-up` before 120 000, then `given-up` |
| PartStore | files `seg0.ts` (10 bytes), `seg1.ts` (0 bytes), `seg2.ts.part`, `seg3.ts.tmp`, `seg4.m4s` | has only 0; `seg1.ts` is gone; `sawEmpty` true |

- [ ] **Step 2: Run** server test `film-runs.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run it again.** Expected: PASS.
- [ ] **Step 5: Commit** `Rules for where a conversion starts, stops and carries on`.

---

### Task 9: Conversions carry on after finished parts

**Files:**
- Create: `server/test/fake-converter.mjs`: a Node script, not a shell script, which Windows can't start. It obeys `-ss`, `-start_number`, `-t`, `-hls_time` and `-preset`, writes parts and `ff.m3u8` at a set speed, reads `p`/`u` on its input, and logs every part it writes. What it should do wrong (hang, cut short, empty parts, fail with a message) comes from environment variables.
- Modify: `server/src/services/transcoder.ts`, `server/src/services/abr.ts`, `server/src/services/playback.ts:781`
- Test: `server/test/film-job.test.ts` (new; fake converter), `server/test/film-seam.test.ts` (new; real ffmpeg)

**Interfaces:**
- Consumes: Task 8.
- Produces, in `transcoder.ts`. A *film job* is a `TranscodeJob` with `mode: 'transcode'` and a known `durationSec`; live, remux, downloads and a film of unknown length keep today's code:

```ts
/** Starts every local converter. Tests replace `run` to start the fake one with process.execPath. */
export const converterSpawn: { run(file: string, args: string[], o: SpawnOptions): ChildProcess } = { run: spawn };
interface TranscodeOptions { segmentSeconds?: number; preset?: string }                          // added
interface BuildContext { stopBefore?: number | null; preset?: string; heightLimit?: number | null } // added; the last two for Tasks 15, 16
get busy(): boolean;            // film job: started and not stopped, so it keeps its place while waiting between two runs; any other job: !exited, as today
setWanted(on: boolean): void;   // false: a quality the player has left
waitForSegment(n: number, timeoutMs?: number, signal?: AbortSignal): Promise<string>; // signal: Task 10
```

- `RenditionJob` gains optional `busy?: boolean` and `setWanted?(on: boolean): void`, so the fakes in `streaming.test.ts` and `live-hls-abr-switch.test.ts` stay as they are. `RenditionManager` calls `setWanted` when `activeId` changes and counts `busy ?? !exited`.

Decisions:
- One private `step()` decides everything, in this order: take in new parts; end of a run; `nextRun`; pause reasons (Task 12). Tasks 15 and 16 put "keep up" before `nextRun`. It runs on every request, when a run ends, and from one shared 500 ms timer (unref'd) that exists only while film jobs do. It does nothing for a job that was never started or is stopped.
- `start(from)` keeps its one argument and always works out `stopBefore` itself with `firstFinished`, whoever calls it (`tryFallback` and `spawnJob` too). `buildArgs` adds `-t` with `(stopBefore − startNumber) × part length` just before `-output_ts_offset`. A run with `-t` is left to exit by itself. For a worker there is no `-t` (its command list doesn't know it): the job ends that run on `end`/`reached`.
- Part length and speed setting are fixed for the whole film: `createRenditionManager` passes its own values to every job it makes; a single film job takes them from the settings once, in its constructor. A film job's `segmentSeconds`, `buildArgs` and playlist use only these; live and remux read the settings as today.
- `tryFallback` and `initSegment` use `made` for a film job, not files left by earlier runs. A film job's `initSegment` never starts a run itself: it waits like a request for the run's first part. `latestSegment()` stays for the rest and for `perf.test.ts`.
- `step()` takes its time from a clock that never goes back (`performance.now()`). It ends a run in a quality the player has left when nobody waits any more, and uses the `stopBefore` that `nextRun` answered instead of looking for it again. A worker's part at or past `stopBefore` counts as having reached it, so a lost upload of the last part before it doesn't let the worker run on.
- For a film job `jobLoad` is set at every start, because a fallback changes the entry, and removed only in `stop()`. The count in `playback.ts:781` uses `busy`.

- [ ] **Step 1: Write the failing tests** (`film-job`, fake converter at 0.1 s a part unless said):
  - The spec's freeze: finish 0–10, skip to 100 and wait until 100–139 are finished (fewer than the 45 at which it pauses later), go back to 90 (never made), and once 99 is finished ask for the first part after that stretch that isn't there yet. No wait over 2 s, no part made twice, at most four runs.
  - A check that passes today and must stay so: 0–10, skip to 100, back to 5, play on to 11.
  - Parts 20 to 30 are finished and the run from 11 falls back to the next entry at 14: the new run stops before 20, and 20 to 30 keep their bytes; `jobLoad` then counts the job on the new entry only.
  - Between two runs `jobLoad` still counts the job and `RenditionManager.runningCount()` stays 1; a finished remux is not counted in `playback.ts:781`.
  - A rendition the player left makes no part after `setWanted(false)`.
  - After changing `segmentSeconds` from 4 to 6 and the preset in the settings mid-film, the playlist and the next run keep the old values, also in a quality not used before.
  - `film-seam`, real ffmpeg: a 60 s source at 23.976 fps, 1 s parts, two runs meeting at a finished part: every part has its planned duration by ffprobe within one frame, and decoding the joined parts gives no error and no timestamp going backwards by more than the present seam after a skip.
- [ ] **Step 2: Run.** Expected: the first `film-job` test FAILS: today it waits about 4 s and makes the 40 parts again.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** both, then `streaming`, `instant-play`, `hwaccel`, `perf`, `live-*`, `hls-continuity`, `remote-workers`. Expected: PASS.
- [ ] **Step 5: Commit** `No freeze after skipping: conversions carry on after finished parts`.

---

### Task 10: Stuck, cut short, disk full, and answers that let the player ask again

**Files:**
- Modify: `server/src/services/transcoder.ts`, `abr.ts` (`segment`, `init`, `renditionRequest`), `server/src/routes/playback.ts` (`serveHls`), `server/src/services/playback.ts` (`spawnJob`, the answer's length), `server/src/services/sessionDetails.ts` (`withJob`), `server/src/services/workers/registry.ts`, `server/src/routes/workers.ts` (`upload`), `shared/src/types.ts` (`ActiveSession.transcodeInfo` gains `notes?: string[]`)
- Test: `server/test/film-job-failures.test.ts`, `server/test/film-requests.test.ts` (real HTTP: `app.listen(0)`)

**Interfaces:**
- Consumes: Tasks 8 and 9, `freeSpace` (Task 3).
- Produces: `RenditionManager.segment(id, n, ext?, signal?)`, `init(id, signal?)`, `renditionRequest(m, file, query, signal?)`; `filmTiming`, exported from `transcoder.ts`, with the limits and the request wait, replaceable in tests; `RemoteProcess.heardAt: number`, set when the run is made, on every chunk `upload` receives and on every `job.stderr` message; `jobAccess(token)` also returns `run: RemoteProcess`; `filmEnd(input: string): number | null` (seconds; see below). A job's notes are `info.notes`. The answers:

| When | Answer |
|---|---|
| Not finished within 30 s | 503 `not_ready`, "This part is not ready yet, ask again", `Retry-After: 1` (`retryLater`) |
| Given up after three identical failures | 410 `conversion_failed`, "This film could not be converted" |
| The disk is full | 503 `segment_disk_full`, "The segment disk is full"; note on the dashboard and one warning in the log |
| Past the film's real end | 416 `past_end` (no other HLS part answers 416, and hls.js never repeats a 4xx) |
| The viewer has skipped away (more than 8 parts) and no run is going | 404 `segment_superseded`, as today; while a run is going the request keeps waiting |

The init segment gets the same answers as a part.

Decisions:
- **Requests.** `serveHls` makes an `AbortController`, aborted on `reply.raw` `close` when `!reply.raw.writableFinished`. An aborted request leaves `waiting`; `asked` stays, and the run goes on.
- **Full disk.** The converter reports nothing when the disk fills up (exit 0, no output) and leaves cut-off parts as well as empty ones. So `step()` reads `freeSpace.bytes(dir)` whenever it takes in new parts. Full means under 32 MB or under four parts' worth, after an empty part or "No space left on device" in the output, until there is that much again. The run is then ended, every part of it taken in since the last `step()` that still had room is dropped, and nothing is started. This is checked before `tryFallback`: a full disk never moves a film to another entry. With room on the disk an empty part is only deleted.
- **Cut short.** For a run that ended by itself or was ended at its stop point: `shortLastPart` on its `ff.m3u8`; the part is dropped and made again. Short by the same length twice: the part is kept.
- **The real end.** Only runs that make nothing find it: two in a row from the same part end with exit 0, their first part missing or empty, and without `Error during demuxing` or `Read error` in their output (with either line it is a failed run for `RetryRule`). A part that is short by the same length twice is only kept, and the next run starts after it. (A part with bytes but 0 s in the playlist, only sound left, counts as short, not as nothing; the film's last planned part is always kept.) Later parts answer `past_end`. The end is remembered in memory by the source's path and size (`filmEnd`), and a later start of the same file uses it as the film's length in playlist and answer, starting at the last part at most. So an app that reconnects gets a film that simply ends. When the part before it isn't finished (a skip past the end), the end is read from the file: the last packet's time from `ffprobe -select_streams v:0 -show_entries packet=pts_time -read_intervals <seconds of that part>%`, less the file's start time. Without an answer nothing is remembered.
- **Stuck.** Only while a request waits for a part this run should make; time paused is taken off; one restart from the missing part, then a `RetryRule` failure. For a worker's run the clock starts again whenever `heardAt` moves: slow is not gone.
- **Trying again.** The hardware fallback (`tryFallback`) stays first; `RetryRule` counts what is left after it. After a failed run only a request that is waiting for a missing part starts the next try: a start from a part nobody is waiting for, whatever its `why`, waits until a run has finished a part (`ok()`). A failed run counts as `source` when `inputFailure(stderr, input)` answers with a kind other than 'invalid', or its output holds `Error during demuxing` or `Read error`; until it gives up, requests wait and get 503. `hwaccel.test.ts:595` must still see its rejection quickly.

- [ ] **Step 1: Write the failing tests.** Jobs:
  - A converter that hangs after part 3 is restarted once at part 4 after the stuck time; one that is slow but moving is not. A worker's run whose part arrives in small pieces for longer than the stuck time is not restarted; one from which nothing arrives is restarted once.
  - A part of 1.2 s instead of 4 s is made again. One just before a finished stretch that is 2.5 s both times is kept after one extra run, and the parts after it still play.
  - A film whose file says 100 s but ends at 81 s: at most four extra runs, then part 20 plays and part 21 answers `past_end` within 1 s; a new start at 90 s answers a length of 81 s and plays part 20. The fake converter behaves as the shipped one past the end (one empty part, `#EXTINF:0.000000`, exit 0): a film that ends exactly on a part boundary and a skip past the real end both answer `past_end`, never `segment_disk_full`. A film of 40.06 s still serves part 10. A part whose reading always fails at the same place is kept short and the parts after it play. Two runs that make nothing but print `Error during demuxing: Input/output error` never answer `past_end`. A real MKV cut off at two thirds, skipped to near its stated end: `past_end`, and the next start answers the true length and plays its last part.
  - Disk: the fake converter leaves one half-size part and then empty ones: `segment_disk_full`, no new run while `freeSpace.bytes` answers 0; when it answers 1 GB the half-size part is made again and playback goes on.
  - Three identical failures give 410 within 6 s. A source that comes back on the second try plays on. A source away for 60 s while the viewer plays finished parts, or while the film is paused: no new run in that time, and a missing part asked for afterwards plays. A source away for 60 s while a request waits for a missing part: no 410, and the part plays within 5 s after the source is back.

  Requests: 503 with `Retry-After` after the (shortened) wait instead of 500, for a part and for an fMP4 init segment; a destroyed socket removes the waiting request, and the same request again starts no new run.
- [ ] **Step 2: Run.** Expected: FAIL (500 after 45 s, no restart).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Check the web player's answer to a 4xx** with a small Playwright script in the scratch folder: hls.js gets 410 for one part of a running film. Expected: a new session at the same position within 10 s. The same with 416: the buffered film plays out, then the film ends. If either takes longer, make `engine.ts` treat both as final at once.
- [ ] **Step 5: Run** both tests plus those of Task 9's step 4. Expected: PASS.
- [ ] **Step 6: Commit** `Conversions recover from a stall, a cut-short part and a full disk`.

---

### Task 11: Workers: the last upload, and silence

**Files:**
- Modify: `server/src/services/workers/registry.ts` (`RemoteProcess`, `jobAccess`), `server/src/routes/workers.ts` (`upload`), `server/src/worker/main.ts`
- Test: `server/test/remote-workers.test.ts`, `server/test/worker-socket.test.ts` (new cases)

**Interfaces:**
- Consumes: `jobAccess(token).run` and the full-disk rule (Task 10).
- Produces: `uploadGrace = { ms: 5000 }` (exported, for tests); `RemoteProcess.uploading(delta: 1 | -1): void`; in the worker `workerTiming = { silenceMs: 60_000 }`.

Decisions:
- A run's upload address stays valid for `uploadGrace.ms` after the run ended or was ended by the server. An upload of a part that already exists is read and thrown away with 200, except `ff.m3u8` and `init.mp4` of the current run.
- When the worker reports its run as ended, `RemoteProcess` emits `exit` once no upload is in progress, at most `uploadGrace.ms` later, so that the last part isn't taken for a gap.
- When writing an upload fails, `upload` deletes the `.part` file. For `ENOSPC` it also emits "No space left on device" on the run's `stderr`, so that the full-disk rule applies, and answers 507.
- The worker notes the time of every message; after `silenceMs` without one it ends its converters and closes the socket, and the normal reconnect follows.

- [ ] **Step 1: Write the failing tests:** an upload that finishes 300 ms after `job.exit` arrives and `exit` comes after it; an upload 6 s later (timing shortened) gets 404; an upload over an existing part leaves its bytes; the server ends a run at `stopBefore` and the late next part doesn't overwrite; a write that fails with `ENOSPC` leaves no `.part` file, gives `segment_disk_full`, and starts no new run until there is room; a worker whose server goes silent (a WebSocket server that stops answering) kills its converter and connects again; one that gets pings doesn't.
- [ ] **Step 2: Run.** Expected: FAIL (404 for the late upload; the worker stays connected).
- [ ] **Step 3: Implement. Step 4: Run** both files. Expected: PASS.
- [ ] **Step 5: Commit** `Workers: keep the last part, and end conversions when the server goes silent`.

---

### Task 12: Pause conversions on Windows

**Files:**
- Create: `server/src/services/pauseControl.ts`
- Modify: `transcoder.ts` (`throttle`, `hold`, `release`, `stopProcess`, `start`), `server/src/worker/main.ts` (`startJob`, `job.signal`), `.github/workflows/ci.yml` (the job of Task 1)
- Test: `server/test/pause-control.test.ts`, `server/test/pause-keys.test.ts` (real converter with the keys; skipped with a message unless `VIBE_PAUSE_FFMPEG` names one)

**Interfaces:**
- Produces:

```ts
export type HoldReason = 'ahead' | 'prepared' | 'room';
export type PauseWay = 'signals' | 'keys' | 'none';
/** Live: always 'none', so its arguments and input stay as today. Otherwise a worker is always 'signals': it translates them itself. */
export function pauseWay(o: { platform: string; remote: boolean; mode: 'transcode' | 'remux' | 'live' }): PauseWay;
/** For tests and the rig: filled once at start from envVar('CONVERSION_TEST'), a comma list of `keys`, `signals`, `no-room`; one warning line in the log. `pause` replaces pauseWay's answer for local films and remuxes. */
export const conversionTest: { pause: PauseWay | null; room: boolean };
export function converterStart(args: string[], way: PauseWay): { args: string[]; stdin: 'ignore' | 'pipe' }; // keys: without -nostdin
export function sendPause(p: { kill(s: NodeJS.Signals): boolean; stdin?: Writable | null }, way: PauseWay, on: boolean): void; // keys: exactly 'p' or 'u'
export class PauseLineFilter { push(chunk: string): { text: string; paused: boolean } }  // takes the pause line out, also when split over chunks
export class PauseControl {
  constructor(o: { send(on: boolean): void; way: PauseWay; now(): number; ignored(): void }); // ignored: no pause line within 2 s after the key or 40 s after the run's start, whichever is later (the keys are read only once the source is open); called once
  set(reason: HoldReason, on: boolean): void;
  readonly paused: boolean; readonly works: boolean; readonly reasons: ReadonlySet<HoldReason>;
  sawPauseLine(): void; pausedMs(): number;
}
```

Decisions:
- `PauseControl` belongs to one run; a restart makes a new one, and `step()` works the reasons out again. `ahead` is set above `pauseAbove` and cleared below `resumeBelow`, counted with `leadOf` from the lower of `asked` and the nearest waiting part (rule 1 of Task 8). A run is never paused while a request waits for a part it still has to make.
- With `way: 'keys'` a remux uses `prepared` only, never `ahead`; with signals remux and its present `throttle()` stay as they are.
- `stopProcess()` sends `SIGKILL` only: a stopped process is ended by it on Linux and macOS too.
- A converter that ignored the key once is remembered per ffmpeg path, so later runs don't ask again. The pipe gets an `error` listener that does nothing.
- On a Windows worker `startJob` runs the output through `PauseLineFilter` before it sends `job.stderr`, and keeps its own `PauseControl` for the run, so the check for an ignored key happens there, with one line in the worker's log. An older server never sees the pause line.

- [ ] **Step 1: Write the failing tests.** `pause-control`: clearing `room` while `ahead` holds sends nothing; the last reason cleared sends one resume; keys never contain a newline; the filter with the line cut at every position returns the other text unchanged; no pause line in time: `works` false, `ignored` called once, `paused` false, no more keys; a key sent at the run's start and answered after 6 s is not ignored, one without a pause line 40 s after the start is; `stop()` of a paused job calls `kill` once, with `SIGKILL` (fake converter, `way: 'keys'`); a live job on `win32` keeps `-nostdin` and stdin `ignore`. With `way: 'keys'`: a prepared remux gets one `p` after its first parts, one `u` when Play takes it over, and nothing after that, also when it is 60 parts ahead of its player; a prepared conversion does the same, and is paused again once it is more than 45 parts ahead. `pause-keys`, with a real job forced to `'keys'` through `conversionTest`: pauses, stays paused for 5 s, resumes, is ended while paused; the job's `failed` and stderr never hold the pause line. Worker: on `win32` (passed in) `SIGSTOP` writes `p`, `SIGCONT` writes `u`, `-nostdin` is gone after the check, not before, and no `job.stderr` message holds the pause line, also when it is split over two chunks.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** both (the second with the shipped Linux build), `instant-play`, `remote-workers`. Expected: PASS.
- [ ] **Step 5: Extend the Windows job** with `npm ci`, `npm run build -w shared`, and in `server/` the two pause tests, `film-job` and `film-job-failures` with `VIBE_PAUSE_FFMPEG` and `MEDIAMAX_FFMPEG` set to the shipped `ffmpeg.exe`. None may be skipped: the job fails when the output shows a skipped test. Push and read it. Expected: PASS on Windows.
- [ ] **Step 6: Commit** `Pause conversions on Windows servers and workers`.

---

### Task 13: How much film a player has in hand

**Files:**
- Create: `server/src/services/filmInHand.ts`
- Modify: `server/src/services/playback.ts` (`PlaySession`, `sessionProgress`), `server/src/routes/playback.ts` (`metered`), `shared/src/types.ts` (`ProgressReport.playbackRate?: number`), web `VideoPlayer.tsx:397` and the app's report (send the rate)
- Test: `server/test/film-in-hand.test.ts`

**Interfaces:**
- Produces:

```ts
export class FilmInHand {
  started(now: number): void;                                          // a start, a skip or a quality change: forget position and parts sent
  position(ms: number, playing: boolean, rate: number, now: number): void;
  sent(untilMs: number): void;                                         // a part has gone out completely, up to this point of the film
  value(now: number): number | null;                                   // ms; null until a position was reported since the last start or skip
  readonly reports: boolean;                                           // has ever reported a position
}
export function isSkip(lastAsked: number | null, n: number, l: PartLimits): boolean; // more than 2 back, or more than waitAhead + 1 on
```

- `PlaySession.hand?: FilmInHand`. `metered(reply, sessionId, file, untilMs?)` reports `sent` on `reply.raw`'s `finish`, not when it starts. A rate outside 0.25 to 4 counts as 1.
- `serveHls` checks every part request of a conversion before it waits: the session keeps the last part asked for and its quality, and when `isSkip` says so or the quality differs it calls `hand.started(now)`. Task 14 uses the same moment for `sinceStartMs` and to wake the coordinator. A run that starts by itself (carrying on, a gap, a step, a fallback) is no start here.

- [ ] **Step 1: Write the failing tests:** parts sent to 60 s, position 20 s playing: 40 s; 10 s later 30 s; paused: stays; at 2x: 20 s after 10 s; after `started` null until the next report; two parallel parts out of order are no skip; the same part again is no skip; a reply cut half-way counts as not sent (real socket, a 32 MB part: smaller ones fit into the system's buffers and `finish` comes anyway); part 300 asked after part 20: `value` is null until the next report; a run that carries on after a finished stretch leaves it unchanged; `POST` progress with `playbackRate: 'x'` is ignored.
- [ ] **Step 2: Run.** Expected: FAIL. **Step 3: Implement. Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `Estimate how much film each player has in hand`.

---

### Task 14: Make room for a film that is starting

**Files:**
- Create: `server/src/services/room.ts`
- Modify: `transcoder.ts` (`start`, `stop`, `release`, `roomView()`, `holdForRoom(on)`), `playback.ts` (`preparePlayback`, `startPlayback`, `spawnJob`), `abr.ts` (`createRenditionManager`)
- Test: `server/test/room.test.ts` (pure), `server/test/room-jobs.test.ts` (fake converters)

**Interfaces:**
- Consumes: `leadOf` (Task 8), `PauseControl` reason `room` and `conversionTest.room` (Task 12), `FilmInHand` (Task 13).
- Produces, also for Tasks 15 to 17:

```ts
/** Whose film a job converts. One object per film, shared by all its qualities. */
export interface FilmFor { viewer: string; handCounts: boolean; midFilm: boolean; hand: FilmInHand }
export interface RoomView {
  id: string; machine: string; viewer: string;       // machine: 'local' or the worker's id
  leadMs: number; handMs: number | null;             // handMs null: unknown, or handCounts is false
  sinceStartMs: number; short: boolean;              // short: running short, see Global Constraints
  waitedOn: boolean; spare: boolean; held: boolean;  // spare: prepared and not started, or a quality the player has left
  canPause: boolean;                                 // also false while it is already paused for being far ahead or waits between two runs: then it gives nothing and uses up nobody's 20 s
}
export class RoomBudget { spend(viewer: string, ms: number, now: number): void; left(viewer: string, now: number): number }
export function planRoom(all: RoomView[], budget: (viewer: string) => number): { hold: Set<string>; asking: Set<string> };
export function joinRoom(member: { view(now: number): RoomView; hold(on: boolean): void }): () => void; // returns "leave"
/** True while this film is asking and either its viewer's 20 s for this minute are used up, or no other film on this machine gives way right now: there is none, none has enough lead or film in hand, or none can be paused. */
export function roomTried(id: string, now: number): boolean;
```

- `spawnJob(plan, startMs, who: FilmFor, id?)`: puts `who` into a copy of the job options (`TranscodeOptions.film?: FilmFor`), never into the cached plan. `viewer` is `ctx.deviceRowId`; `handCounts` is `!req.adaptive || ctx.device.platform === 'web'`; `midFilm` stays false until Task 16. Prepare and Play both build it; for a prepared start, Play sets `handCounts` and `midFilm` again on that object. `startPlayback` puts its `hand` into `PlaySession.hand`.

Decisions:
- A film job with `opts.film` calls `joinRoom` at its first `start()` and "leave" in its own `stop()`, so reaped qualities and dropped prepared jobs leave too. A job without it never joins.
- `sinceStartMs` counts from Play for a prepared film (`release()`), otherwise from the last start, skip or quality change.
- A film gives for one of two reasons. **Film in hand**: at least 30 s in hand; it stays held until 16 s, also while its player is asking (`waitedOn` doesn't matter here: players ask again as soon as their buffer isn't full). **Lead**: at least 16 s of lead and not `waitedOn`; released at 8 s of lead or as soon as a player waits for it. A film that gives for either reason doesn't ask, not even in its first 20 s. `spare` ones give at once. *(Corrected 2026-12-25: only while nobody waits for a part of them, and never for another quality of the same film.)*
- The coordinator works every 500 ms while anyone is a member, and at once when a film starts or skips. The 20 s per ask and per minute are one budget, spent only while somebody is actually held for this viewer. A film waiting between two runs, or paused for being far ahead, neither asks nor needs to be held. With `conversionTest.room` false nobody is held.

- [ ] **Step 1: Write the failing tests:**
  - A starting film (lead 0, 1 s old) holds the one with 20 s of lead on the same machine, not the one with 12 s, not one on a worker, not a `waitedOn` one; the held one goes on at 8 s although the ask continues.
  - A player with 31 s in hand gives with a lead of 4 s and `waitedOn: true`, and stays held at 17 s in hand, not at 15 s; with `handMs: null` and `waitedOn: true` it isn't held.
  - Lead 4 s and 31 s in hand: held for a web player in Auto and for an Android TV with a fixed quality, not for an Android TV in Auto.
  - A held film doesn't ask; a prepared start is held at once and one with Play pressed isn't; a film prepared 30 s before Play still asks.
  - After 20 s of holding nobody is held for that viewer until the minute is over (sliding); four films started together hold nobody.
  - `roomTried`: alone on the machine and running short: true; beside a film with 12 s of lead and `canPause: true`: true; `canPause` false everywhere: true; beside a film with 20 s of lead that is being held: false until the 20 s are used up.
  - Fake converters: `room` and `ahead` together resume only when both are gone; stopping the asking film resumes the others within 1 s; a dropped prepared job and a reaped quality are no longer members.
- [ ] **Step 2: Run.** Expected: FAIL. **Step 3: Implement. Step 4: Run** both, `instant-play` and `streaming`. Expected: PASS.
- [ ] **Step 5: Commit** `Make room for a film that is starting`.

---

### Task 15: Measure the speed; the faster setting

**Files:**
- Create: `server/src/services/keepUp.ts`
- Modify: `transcoder.ts` (`buildArgs` preset at 496, `step()`), `abr.ts`
- Test: `server/test/keep-up.test.ts`, `server/test/keep-up-job.test.ts`

**Interfaces:**
- Consumes: Tasks 9, 13, 14.
- Produces:

```ts
export class DelayMeter {
  constructor(partSeconds: number);
  part(wallMs: number): void;               // time spent on this part, without pauses; the caller leaves out a run's first part
  behind(speed: 1 | 1.1): number;           // seconds behind this speed: never credit, one part at most 1 s
  average(filmSeconds: number): number | null;   // speed over the latest parts that make up this much film; null until there are that many
  averageUpTo(filmSeconds: number): number | null; // the same, over as much as there is
  newRun(): void;                           // behind() and average() begin again, averageUpTo() goes on
  reset(): void;
}
export type Step = { do: 'nothing' } | { do: 'faster' } | { do: 'faster-next-film' } | { do: 'smaller'; height: number } | { do: 'smaller-next-film'; height: number } | { do: 'test-reading' } | { do: 'reading-is-slow' };
export interface KeepUpView {
  cpu: boolean;                                                                         // false also for a worker whose encoder profile sets the preset: nothing to make faster
  remote: boolean; preset: string; fmp4: boolean; faster: boolean;       // faster: already on superfast
  behind11: number; behind10: number; average16s: number | null; average160s: number | null; // the second with averageUpTo, since the last reset
  short: boolean; asksWithoutReports: boolean; roomTried: boolean;
  reading: 'untested' | 'testing' | 'fine' | 'slow';                                    // testing: answers nothing
  midFilm: boolean; adaptive: boolean;                                                  // midFilm: this player can take a smaller picture now
  height: number; stepsDown: number;
  learned: { faster: boolean; height: number | null };                                  // what this film has already passed on to the next one
}
export function nextStep(v: KeepUpView): Step;
```

Decisions:
- "superfast" is no step when the film's setting is already `superfast` or `ultrafast`, or when a worker's own encoder profile decides the preset. For fMP4 only a setting of `veryfast` can change mid-film; slower ones answer `faster-next-film`.
- `faster-next-film` and `smaller-next-film` are answered only while `learned` doesn't hold them yet. While `learned.faster` is true and `faster` is false, `nextStep` answers `nothing`: no smaller picture before a film has run with the faster setting.
- A step restarts from the first missing part through `nextRun`'s one start path. Every start that isn't a step (a skip, carrying on, a fallback) calls `newRun()`, a step calls `reset()`; a run's first part never counts.
- `step()` skips measuring while paused, held or between runs. A part is left out when two ticks of the shared 500 ms timer were more than 5 s apart by `Date.now()` while it was made (the PC slept or the server stood still).
- The keep-up notes (faster setting, smaller picture, slow reading, 4K HDR on the processor) share one place in `info.notes`: a new one replaces the last. The full-disk note stands beside it.

- [ ] **Step 1: Write the failing tests:**

```ts
const run = (speed: number, parts: number, m = new DelayMeter(4)) => { for (let i = 0; i < parts; i++) m.part(4000 / speed); return m; };
test('an hour of fast converting is no credit for a slowdown', () => {
  const m = run(5, 900); assert.equal(m.behind(1), 0); run(0.9, 6, m); assert.ok(m.behind(1) >= 2);
});
test('one hiccup is not enough for a step', () => { const m = run(1.3, 10); m.part(60_000); assert.ok(m.behind(1.1) < 2); });
test('1.05x for ten minutes is never behind the film', () => assert.equal(run(1.05, 150).behind(1), 0));
test('the same seconds of film at every part length', () => {
  for (const [sec, need] of [[1, 16], [10, 2]] as const) {
    const m = new DelayMeter(sec); for (let i = 0; i < need - 1; i++) m.part(sec * 1000); assert.equal(m.average(16), null);
    m.part(sec * 1000); assert.equal(m.average(16), 1);
  }
});
```

| `nextStep` with | Answer |
|---|---|
| `cpu`, `short`, `behind11` 2, preset `veryfast` | `faster` |
| the same, but `short` false and `asksWithoutReports` false; or `behind11` 1.9; or `cpu` false | `nothing` |
| `short` false, `asksWithoutReports` true, `behind11` 2 | `faster`; once `faster` is set: `nothing`, whatever `behind10` is |
| `fmp4`, preset `medium`, `short`, `behind11` 2 | `faster-next-film`; with `learned.faster`: `nothing` |
| preset `superfast` or `ultrafast`, `behind10` 0 | `nothing` |

`keep-up-job`: a fake converter at 0.9x that is 1.3x with `-preset superfast`: the job restarts once with it, at a missing part, `info` unchanged in size, note `Faster setting used: this server could not keep up`; paused for an hour in between: no step; a gap of 60 s between two ticks leaves the part out of `behind` and of `average`; a skip out of a scene that was 5 s behind: no step until the new run has four slow parts of its own; after 200 s at 1.4x a skip into ten parts at 0.85x, no faster step left: never `smaller`. The 1.05x case with preset `superfast` over 150 parts is a pure `DelayMeter` + `nextStep` test: never `smaller`.
- [ ] **Step 2: Run.** Expected: FAIL. **Step 3: Implement** (only `faster` acts so far; `faster-next-film` sets `learned` and writes its debug line, Task 17 passes it on). **Step 4: Run** both plus `hwaccel`. Expected: PASS.
- [ ] **Step 5: Commit** `Use a faster setting when a conversion can't keep up`.

---

### Task 16: A smaller picture when nothing else helps

**Files:**
- Create: `server/src/services/readTest.ts`
- Modify: `keepUp.ts`, `transcoder.ts` (`heightLimit`), `playback.ts`, `shared/src/types.ts` (`PlaybackRequest.midFilmSize?: boolean`), `web/src/player/warmupCore.ts`, `warmup.ts`, `VideoPlayer.tsx`
- Test: `server/test/keep-up.test.ts`, `keep-up-job.test.ts`, `server/test/read-test.test.ts`, `web/test/warmup.test.ts`

**Interfaces:**
- Consumes: `roomTried`, `FilmFor.midFilm` (Task 14), `nextStep` (Task 15).
- Produces: `smallerHeight(h: number): number | null` (two thirds, even, not under 360; null at 360 or less); `testReading(file: string, atByte: number, needBytesPerSec: number): Promise<'fine' | 'slow'>` (at most 64 MB or 1.5 s; fine at twice the film's bitrate); `midFilmSize`, sent by the web player only in Chromium with hls.js, never when casting or on the TV apps (`isTvPlatform`, `capabilities.ts:27`). The server combines it with `segmentType === 'mpegts'`, one variant, and a local converter.

Decisions: read from about 60 s of film past the converter's position, so that the answer doesn't come from memory. Reading is tested once per film before the first smaller picture (local files only: a film from an address, or a file the test can't open, counts as 'fine'; *corrected 2026-12-25:* a film from an address isn't tested, never gets a smaller picture and teaches nothing, see docs/decisions.md); `slow` gives the note and one debug line and no step, and is tested again after five minutes at the earliest. `average160s` is there so that one hard scene doesn't lower a film the server manages on the whole. The notes: `Picture lowered to 720p: this server could not convert 1080p as fast as it plays`; `Reading the file is slower than playback: check the disk or network share`; for a 4K HDR film on the CPU that still can't keep up `4K HDR is too much for this server's processor: turn on hardware conversion`.

- [ ] **Step 1: Write the failing tests.** `smallerHeight`: 1080 → 720 → 480, 2160 → 1440, 480 → 360, 360 → null. `nextStep`, base case: `cpu`, `faster` true, preset `veryfast`, `behind11` 2, `behind10` 2, `average16s` 0.9, `average160s` 0.9, `short`, `roomTried`, `reading` 'fine', not `remote`, `midFilm`, not `adaptive`, height 1080, `stepsDown` 0 → `smaller` 720. One change each:

| Change | Answer |
|---|---|
| `average16s` 1.0; `average160s` 1.0; `behind10` 1.9; `short` false; `roomTried` false; `stepsDown` 2; height 360; `reading` 'testing' | `nothing` |
| `remote` | `nothing`: a worker is never remembered as too slow for a size |
| `reading` 'untested' / 'slow' | `test-reading` / `reading-is-slow` |
| `midFilm` false; `adaptive` | `smaller-next-film` 720 |
| `faster` false | `faster` |
| `fmp4`, preset `medium`, `faster` false, `learned.faster` true | `nothing` |
| `cpu` false | `smaller` 720, never `faster` |

  Uneven films, running short, no faster step: five parts at 1.26x then five at 0.9x, repeated 15 times: never `smaller`; five at 1.26x and then only 0.9x: `smaller` in the end; a steady 0.98x: `smaller`. Job: 0.9x also with superfast: one restart at 720p from a missing part, parts already made at 1080p still served, `info.height` 720 and `onInfoChange` called, the note is the only keep-up note, never back up. 100 calls of `step()` in the same state give one debug line and one read test. The read test with an injected slow reader.
- [ ] **Step 2: Run.** Expected: FAIL. **Step 3: Implement. Step 4: Run** them and the web test. Expected: PASS.
- [ ] **Step 5: Check a real size change in the browser:** a Playwright run in the scratch folder with Chromium, hls.js and a film whose converter is slowed down: the picture size changes, the player doesn't stop for longer than one part, no error. Expected: `video.videoHeight` goes from 1080 to 720 while `currentTime` keeps growing.
- [ ] **Step 6: Commit** `Lower the picture size when the server can't convert fast enough`.

---

### Task 17: Remember what this server manages

**Files:**
- Modify: `keepUp.ts`, `transcoder.ts` (`selectChain` 581, `setDetectReport` 276), `playback.ts` (`spawnJob`, `SpawnedJob` 765, the answer), `abr.ts`, `services/settings.ts` (`updateSettings` 303), `workers/registry.ts:197` (`saveReport`)
- Test: `server/test/keep-up-memory.test.ts`

**Interfaces:**
- Produces:

```ts
export interface WorkKind { codec: TranscodeVideoCodec; above1080: boolean; hdr: boolean; burnIn: boolean }
export interface Level { faster: boolean; height: number | null }
export class SpeedMemory {
  learn(device: string, kind: WorkKind, level: Partial<Level>, running: number, height: number): void; // height: the picture height of the film that was measured
  level(device: string, kind: WorkKind, running: number): Level;     // everything learned with this many running or fewer: faster if any says so, the lowest height
  plenty(device: string, kind: WorkKind, running: number, height: number): void;
  clear(): void;
}
export const speedMemory: SpeedMemory;                                // device: ResolvedTarget.physicalKey
export function firstTarget(o: TranscodeOptions): ResolvedTarget;     // transcoder.ts: the first entry of selectChain, asked before a job is made
export function onTranscodingChange(fn: () => void): void;            // settings.ts: after saving, when the contents of `transcoding` differ
interface SpawnedJob { ladder: HlsRendition[]; startRendition: number | null; note: string | null } // added
```

Decisions:
- `running` is the number of film conversions on that device, **including the one that asks**, without prepared ones nobody has started and without the sessions this start replaces (`replacedSessionIds`). A film alone is 1, when learning and when starting. The memory keeps one entry per number.
- "Plenty to spare" is an average over the latest 40 s of film of at least 1.6x at the faster setting, or 2.5x at a smaller height (what going back one step would cost). It has its own `DelayMeter`, which starts again whenever `running` changes or another film counted in it is paused, held or between two runs: that share of the machine is only lent. The faster setting is forgotten only by a film whose picture is at least as high as the highest one it was learned at. A remembered height is forgotten only by a film converted at exactly that height because of it, and it goes back one step (480 → 720 → none for a 1080p film).
- The level is applied in `spawnJob`, for prepared starts and Play alike; `planPlayback` and the plan key never see it. In Auto, sizes above the remembered height go; if none is left, the lowest stays; ids stay as they are; if the start size was cut, start at the highest one left. A plan whose ladder had more than one size always uses the rendition manager, even with one size left. `faster` goes to every size.
- The answer uses `SpawnedJob.ladder` and `startRendition`, also for an adopted prepared job, never `plan.ladder`. The viewer's line `Starting at 720p: this server could not keep up at 1080p` is `SpawnedJob.note`; the answer's `reasons` and `details` get it in a new array, because the cached plan is shared.
- Cleared by `onTranscodingChange`, by a new hardware test here and by a worker's new report.

- [ ] **Step 1: Write the failing tests:**
  - Learned with three running: applies at three and four, not at two; another device or kind isn't touched. Learned 720 at three and `faster` at one: with one running only `faster`, with three both.
  - Learned `faster` at 1080: `plenty` at 720 leaves it, at 1080 forgets it; `plenty` with fewer running leaves it. Three films, `faster` learned at three: one pauses far ahead and the others reach 2x: still remembered; the third film joins two that run at 2x: still remembered. Remembered 720: `plenty` at 360 leaves it. Remembered 480: `plenty` at 480 gives 720.
  - Cleared by a changed transcoding setting, a new hardware test and a worker's new report, not by saving the same settings.
  - A film alone learns, and the next film alone on the same device, replacing it, starts at that level: its command has `superfast` and the height. Task 15's fMP4 "medium" film uses superfast from the next film.
  - An Auto film's master playlist and `renditions` stop at the remembered height, also when Play adopts a prepared one; a ladder cut to one size converts at that size's height.
  - A prepared and a direct start both answer the `Starting at 720p…` line exactly once; the same request after `clear()` has no such line. Prepare and Play still share the warm job after a level was learned in between.
- [ ] **Step 2: Run.** Expected: FAIL. **Step 3: Implement. Step 4: Run** it, `streaming`, `instant-play`. Expected: PASS.
- [ ] **Step 5: Commit** `Start films at the size this server manages`.

---

### Task 18: What people read

**Files:**
- Modify: `shared/src/locales/{en,es,fr,it,ro}.ts`, `shared/src/i18n.ts`, `web/src/utils/serverText.ts`, `web/src/utils/helpLinks.ts`; `server/help/watching/streaming-quality.md`, `server/help/troubleshooting/buffering.md`, `why-transcoding.md` and their es, fr, it, ro copies; `CODEMAP.md` (Transcoding, Playback, web player, change → retest table; the line on `jobLoad` is wrong after Task 9), `docs/PLAYBACK.md` ("Original quality" now means "without converting"), `docs/PERFORMANCE.md`, `docs/REMOTE_TRANSCODING.md`, `docs/decisions.md`, `docs/backlog.md`
- Test: `web/test/serverText.test.ts`, `web/test/help.test.ts`, server tests `help` and `i18n`

- [ ] **Step 1: Add every note of Tasks 10, 15, 16 and 17** to the `SESSION` list of `serverText.test.ts`, and the ones the player shows to the `REASONS` test. Run. Expected: FAIL, "no translation for …".
- [ ] **Step 2: Add the texts** in five languages and the help sections `{#faster-setting}`, `{#smaller-picture}`, `{#segment-disk-full}`, with the same anchors in every language. Say plainly what changes on Windows: a skip of more than about 3 minutes takes about 2 seconds or more, and the graphics card and the film's file stay in use while the film is watched.
- [ ] **Step 3: Write the docs.** `docs/PERFORMANCE.md` also says that a film whose speed swings strongly around real time can still be lowered. `docs/backlog.md` gets `- (Should) Delete converted parts that were already watched: a long film can fill Docker's small memory disk (about 65 minutes for 4 GB at 8 Mbps)`.
- [ ] **Step 4: Run** the web and server suites. Expected: PASS. **Step 5: Commit** `Explain file choice, faster setting and smaller picture`.

---

### Task 19: All together, measured

**Files:**
- Create: `scripts/conversion-rig.mjs`; the results go into `docs/PERFORMANCE.md`

**Interfaces:**
- Produces: `node scripts/conversion-rig.mjs <start|skip|copy|skipper|encoder-105|encoder-09|together|all> [--root <checkout>] [--server <url> --user <name> --password <password>] [--keys|--signals]`, one JSON line of results per check. Without `--server` it starts the built server of `--root` (default: this checkout) as a child process in a temporary data folder, creates the admin and makes its own test films. `--keys`, `--signals` and the checks that need `VIBE_CONVERSION_TEST` only work with a server it starts from this branch.

- [ ] **Step 1: Write the rig** from the spec's table.
  - Its players ask as hls.js does (a 30 s buffer, 10 s time-out, four repeats) and report progress every 10 s. **Every player signs in by itself with its own device id**: a server keeps one playback per device. The rig fails at once when a player that hasn't been closed gets 404 `session_ended`.
  - `start`: 1080p at 8000 kbps. The three others fetch their first part, report `paused` and stay paused until each has five more finished parts than it asked for (seen in the transcode folder); only then does the fourth press Play.
  - `skipper`: all four films at 720p (4000 kbps), because the machine must be able to carry all four. It first runs them without skipping and with `no-room`, and stops with "too slow for this check" if any of them stops.
  - `encoder-*`: a shell script set with `MEDIAMAX_FFMPEG` that always ends with `exec` of the real converter, so that signals, keys and kill reach it. Calls without `-f hls` pass through unchanged. For a film it adds `-readrate <speed>` in front of `-i`: the check's base, times 1.4 when the arguments hold `-preset superfast` (switched off for "without the faster setting", where the server's own setting is `superfast`), times 1.36 when the picture is scaled to 720 lines and 1.8 at 480. One film plays alone, with a fixed quality (not Auto), as H.264 in MPEG-TS, with `midFilmSize: true`.
  - `--keys` needs a converter that has the pause keys; the rig tests that first and stops with a message.
- [ ] **Step 2: Run it against 1.0.56** (a worktree at `feed4ea`, after `npm ci` and a build there, with `--root`). Expected: about today's numbers (8.5 s; 67 to 82 s with errors; the 4K is converted). If not, the rig is wrong: fix it before going on.
- [ ] **Step 3: Run it against this branch.** Every line must hold:

| Check | Must be |
|---|---|
| Start beside three films that are each 20 s ahead | under 3.5 s with keys, under 2.5 s with signals |
| Skip ahead, back, to the end of the converted part, 10 times | no wait over 5 s, no errors |
| 4K HDR file with a 1080p copy, H.264-only browser | converts no picture |
| One viewer skipping every 5 s beside three others, 5 minutes | the others stop no longer than with `no-room` |
| Encoder at 1.05x, 10 minutes, with and without the faster setting | never a smaller picture |
| Encoder at 0.9x, player in a browser | at most one more stop after the first step |
| Control: encoder at 0.9x without the faster setting | exactly one smaller picture; without this the 1.05x result doesn't count |
| Three viewers with different qualities, one skipping while another starts, 5 minutes | no error, no converter left after closing, and the server's debug lines explain every pause and restart |

- [ ] **Step 4: Leave nothing behind:** close every player, stop the server while a film is paused, and list the processes. Expected: no ffmpeg of ours. On Windows this is check 5 of Task 1 plus the `film-job` tests.
- [ ] **Step 5: Run everything:** server suite, web suite and build, app tests and type check, `node scripts/sync-types.mjs` with an empty `git diff`, and the Windows job on the pull request. Expected: PASS.
- [ ] **Step 6: Write the measured table** into `docs/PERFORMANCE.md` with date and machine, and that on an overloaded server the others may stop earlier, by at most the lead they gave (about 15 s each). **Step 7: Commit** `Measured: smoother conversions`.

---

### Task 20: Trial build and release (each only when the owner asks)

**Files:** `package.json`, `server/package.json`, `shared/package.json`, `web/package.json`, `package-lock.json`, `server/src/config.ts:117`, `server/help/whats-new.md` and `server/help/locales/{es,fr,it,ro}/whats-new.md`, `apps/mobile/package.json` and its lock file.

- [ ] **Step 1: Trial build.** Version `1.0.57-beta.1` on this branch (it sorts below 1.0.57, so the release installs over it). Actions → Release → Run workflow on `claude/intelligent-volta-lo3byb` with *publish* unticked. Expected: every job green, "GitHub Release" skipped, file `vibe-windows-x64` attached to the run.
- [ ] **Step 2: Give the owner the link and the ten-minute list:** pause a film for five minutes; skip ahead and back; two films at once; a 4K title that has a 1080p copy; close Vibe mid-film and look in Task Manager that no `ffmpeg.exe` stays. Ask which copies the dashboard left out and why (is 2 s too strict?). Wait for their answer. Fix what they find, test first.
- [ ] **Step 3: Release,** on the owner's word: 1.0.57 or the next free number, app 1.0.50, What's new in five languages including the trade on Windows, pull request "Release 1.0.57: …". Merging starts the release by itself.
- [ ] **Step 4: Check the release** has the Windows installer and that `/api/v1` reports the version.

**For the owner, not blocked by anything above:** the Android phone, Android TV and Fire TV files are only attached to a release when the four Android signing secrets are set in the repository (today they aren't); the iPhone app is uploaded from the owner's Mac; Roku keeps today's behaviour until its next channel version.
