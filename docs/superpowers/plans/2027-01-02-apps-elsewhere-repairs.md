# Apps in another place, release 1 "The repairs" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Library folders that a sync program or a mounted drive fills work properly: every folder is matched, only whole files count, a title whose file is away for a while keeps its place and all that hangs on it, and two Radarrs aren't mixed up.

**Architecture:** Small modules on the server, each with one question: is this path in this folder (`util/libraryPaths.ts`), is this file whole (`services/wholeFile.ts`), which files wait (`services/heldFiles.ts`), which titles have no file just now (`services/missing.ts`). The scanner asks all four. A fifth, `services/reunite.ts`, finds a missing title again under another name. Everything else that reads files or titles uses two conditions from `missing.ts`, and a test that lists every reader sees to it that none is forgotten.

**Tech Stack:** TypeScript (NodeNext, strict), Node 22.5+, Fastify 5, `node:sqlite`, React with Vite, Expo phone and TV app, BrightScript (Roku), GitHub Actions. No new dependency.

**Spec:** `docs/superpowers/specs/2027-01-02-apps-elsewhere-design.md`, sections 1.1 to 1.4 (steps 1a to 1d), with what they need from *What must be right from the beginning*, *What goes into the database*, *Texts, help and records* and *How it is proven*; "old and new together" as its *Constraints* say (approved by the owner on 2027-01-02). Where the two differ the spec wins, except for the points under *Where this plan reads the spec more closely*. Words in quotes or in *italics* that people read are the spec's, to be used word for word.

**Not in this plan:** places, the grouped list, the apps' history, *On its way*, matching folders by itself (1.5 to 1.8, all of release 2 and later), and anything of Vibe Worker. Nothing here has to be rebuilt for them; each task says in a line, **Room**, where they come in.

**Baseline:** branch `claude/intelligent-volta-lo3byb` at `361315d5` = release 1.0.69 and the design; `e58a0a96`, where the branch stands now, has the same code. Line numbers are from there; find the name if a line has moved. Suites, as counted on 2026-12-30: server on Linux 5121 tests, 16 skipped; on Windows 2353, none skipped; web 561; phone and TV app 779. Count anew before Task 3.

**Version:** the next free one after 1.0.69 when it goes out.

**Commands** (from the repository root unless said otherwise):

| What | Command |
|---|---|
| One server test | `cd server && node --disable-warning=ExperimentalWarning --import tsx --import ./test/setup.ts --test --test-timeout=90000 test/<file>` |
| Server types and whole suite | `npm run build -w shared && npx tsc --noEmit -p server && npm test` |
| One web test / whole web | `cd web && node --import tsx --test test/<file>` / `npm run build -w web && npm test -w web` |
| One app test / whole app | `cd apps/mobile && node --experimental-strip-types --no-warnings --import ./tests/ts-resolve.mjs --test tests/<file>` / `npm test && npx tsc --noEmit` there |
| Roku | `npm ci && npm run build` in `apps/roku`; server test `roku` |
| Browser test | `npm run build`, then `node scripts/e2e-smoke.cjs` (runs what lies in `server/dist`) |
| Speed | `npm run build`, then `npm run perf -- --label=<name>`; `node scripts/perf/compare.mjs <before>.json <after>.json` |
| Copy shared files | `node scripts/sync-types.mjs` (commit every copy it makes) |
| Windows parts | GitHub only, in the pull request |

Below, "server test `x`" means the first command with `test/x.test.ts`. **Every task goes the same way.** Step 1: write the failing tests. Step 2: run them, they fail for the reason named. Step 3: implement; types, texts and shared files are synced. Step 4: run them again, with what `CODEMAP.md` lists under "Change -> retest" for the files touched, the types, and the whole suite of what was touched: all pass. Step 5: commit; the message says in a line what the task's title says. Where a task shows only steps 1 and 3, the others are these. Everything in an *Interfaces* block is exported. `CODEMAP.md` learns the new files and tests in the same commit.

## What holds in release 1

The spec's 1.2 and 1.3 lean on things that come only with release 2. Until then:

| The spec leans on | In release 1 |
|---|---|
| The size that an app announces | Not known. Only for a missing title whose file comes back with exactly the size in its own record does that count as the announced size |
| The app is asked again when the size differs; the rows "larger" and "smaller" | Nobody is asked. Another size than the record's says nothing, for it may be another version: the rows for "not known" hold |
| "The apps have been asked and know no size" → here after 30 min | Doesn't happen. A file that can't show by itself that it is whole is held back, as where "the app can't be asked just now": it stands in *Needs attention* at once, with *Use it as it is* after a day without a change |
| Waiting for a file outside marked folders (1.6) | Doesn't happen. There everything is taken in as today |
| "Any folder for a title that has an upgrade on its way" | Marked folders only. At home an upgrade goes as today |
| The mark set by itself, and "until that is clear all folders count as marked" | Only by hand. `auto` counts as off |
| Days stand still while a place isn't connected, an upgrade is on its way or others are overdue | They stand still while the folder can't be read or is empty, while Vibe itself doesn't run, while nobody has looked there for a day, and while a part of the title's new file is there |
| "Two weeks away with an upgrade half done" | Covered as soon as any part of the new file is here. If the old file is gone and nothing of the new one has come, Vibe can't know of the upgrade yet: the days go on, and after 7 of them the title goes. Help and the release notes say so; release 2, which asks the app, closes it |
| "It stays here until Garage is connected again." | "It stays here until {folder} can be read again." and "It stays here until the new file is complete." |
| *On its way* | *Needs attention*, a new card in Admin → Overview |

## Global Constraints

- **Paths:** `S/` is `server/src/services/`, `R/` is `server/src/routes/`, `U/` is `server/src/util/`, `T/` is `server/test/`, `W/` is `web/src/`, `M/` is `apps/mobile/`; `ci.yml` and `release.yml` lie in `.github/workflows/`.
- **Asleep until Task 23.** `FILLED_IS_OUT = false` (`S/filled.ts`) is the only switch for 1b and 1c: as long as it is false no library says anything about its folders, a mark that is sent is dropped, and so no file is held and none is missing. Tests set marks in the database. So each task can be merged and released by itself without promising what isn't built. 1a and 1d have no switch.
- **Only additions to the database**, as new entries at the end of the migrations in `server/src/db.ts`: three columns in `media`, one in `libraries`, one in `media_requests`, two tables. No triggers, since an older version would run them too. 1.0.69 must start on such a database, show every title and scan (Task 23).
- **Installed apps keep working:** no field disappears, no status gets a new word, no request becomes compulsory. A list of apps or a library saved by an older page keeps what that page doesn't name.
- **Someone whose apps and folders are all at home notices only the repairs:** the scan still comes 10 s after an app's message, nothing is held back, a deleted film goes at the next scan.
- **No watched mark is lost** because a file was away for less than 7 counted days. What can't be told apart is kept: of two mistakes, waiting is the smaller.
- **Time alone never turns half a film into a whole one.** A whole one that can show it is never held for more than 30 minutes.
- **A path that an app names is only text** until it lies in a library folder (Task 3). No look at a disk outside a time limit (`U/timeout.ts`, `rootTiming`), none at a disk that sleeps.
- **Waiting is measured by Vibe's own clock** and by what Vibe itself saw. A file's own time may come from a PC whose clock is wrong: it never makes a wait longer.
- *(start)* values stand together in one exported object per module.
- **Queries over titles** are tried without `ANALYZE` and their `EXPLAIN QUERY PLAN` is read (L15, L24, L39). No rebuild of the whole library within a request (L40).
- **Texts** exist in en, es, fr, it and ro, edited only in `shared/src/locales`, then synced, with real plural forms. A new file in `shared/src` that the web or the phone needs goes into `scripts/sync-types.mjs` in the same commit. Each new key goes into the list *texts that must be in every catalogue* (`IN_EVERY_CATALOGUE`, `T/i18n.test.ts:63`). "Filled from another place", "missing", "whole": the same words everywhere.
- Pages work at 360 px and by keyboard alone; targets of 44 px, words beside colours and icons.
- **Tests on Windows:** measure by the clock, never by counting ticks; a folder has one clean-up, `removeAll` (`T/film-fake.ts`); wait for what is to come, never for a fixed time; intervals of helpers get `unref()`. A new server test about paths, whole files or missing files goes on the list at `ci.yml:129` (job `windows-converter`, step *Film conversions, paused with keys*), where none may be skipped. A pass on Linux proves nothing about Windows (L11).
- The repository is public: code, tests, comments, commits and the pull request say what is protected, not how it could be got round, and name nobody.
- Multi-line edits go through a script file (L10). A check that could pass for the wrong reason gets a positive control (L30). A new check must let real files and old values pass (L21). Only what was positively seen to be gone is removed (L31). No two files that differ only by upper and lower case (L46).

## Where this plan reads the spec more closely

Found while planning and in two checks; the owner sees this list with the plan. **What people notice most: 1, 5, 7, 9, 14 and 16.**

1. **Files that can't show that they are whole wait for a button.** TV recordings (`.ts`), DVD files (`.vob`, `.mpg`), older MP3s without a length at the front, and MKV and MP4 files written "live" say nowhere how long they are. In release 1 no app can be asked, so in a marked folder each new one waits for *Use it as it is*, which comes after a day. An album or a season is one line with one button. Release 2 asks the apps.
2. **FLAC, Ogg and WavPack do say it, but at the end:** the last piece of sound carries its number. Without that every album in FLAC would wait for a button. So "its own word" is read at the front or at the end.
3. **An MP4 "fits" only if its index is there too.** In many the index comes last, and then all the front promises is there before the file is whole. One written in fragments fits only if it has its closing list.
4. **Silence isn't emptiness.** In WAV and AIFF files silence is zeros. There an empty place counts only if its neighbours 64 KiB before and after are empty too and the file changed in the last day *(start)*.
5. **A marked folder is looked at every 5 minutes** *(start)* instead of 15, whatever *Detecting new files* is set to, *Off* too; more rarely where one look takes long, and after the rules for sleeping disks. Each look also reads the size of every film there, since a file written over under its own name changes nothing in its folder's list.
6. **"It was last here" is the time at which a look didn't find it.** That can be some minutes late.
7. **A film that is changed but still whole stays playable** for the 30 s until the second look (new tags, a new subtitle track). Only when the new file shows that it isn't whole does the title count as missing.
8. **Waiting for the second look isn't listed.** It is over in half a minute. A file that still changes after 5 minutes stands in *Needs attention* with a sentence of its own, everything else that waits at once.
9. **Switching the mark off** takes nothing away at once: titles that are missing already keep their 7 days. Files that waited there are taken in by the next scan, as everywhere without the mark.
10. **Photos** aren't asked whether they are whole (the spec names films, episodes, songs and audio books). Their place is kept like all others.
11. **A message about a folder that is a link** works as today: only the top folder of a title in the library is looked at, which every scan does too. A single file that an app names (release 2) must really lie in the library folder after links.
12. **Random play, *Surprise me* and every random list of songs** never pick a missing title, but a library of films sorted by *Random* does show it.
13. **A request that was *available* stays so** when its file disappears later. Whoever wants can ask for it again.
14. **TVs that use DLNA get the same as Jellyfin apps:** a title whose file is missing isn't in their lists until it is back, since they can't grey it.
15. **The apps' own message addresses lie in a row of their own,** not in `settings.arr[]`: an older version that saves its list would drop them there. *New URL* renews the shared one and all others.
16. **Next Up doesn't jump over a missing episode.** The show leaves the row until the file is back, so nobody is led past a part of the story. An audio book stops before the gap too. Songs do go on to the next one.
17. **Found again under another name:** by the same file, or by number (TMDB or TVDB; for a song its disc and track number in the same album; for a book its part). Only a title whose file Vibe first read in the last 7 days takes the marks, so two copies that have long stood side by side are never made one. Home videos, photos and music videos have no number: with another name **and** another size the old one stays grey beside the new one for its 7 days, or until *Remove now*.
18. **The recordings of Vibe's own Live TV** are never filled from another place: that library has no mark and no question.
19. **One column more than the design has:** `media.first_read_at`, for point 17.

## Review Focus

Five cases that the spec implies but doesn't spell out, each with a test in the task named.

1. **The server was off, or the PC slept, for ten days while files were missing.** Expected: at the first scan nothing is removed; the days go on where they stopped (Task 13).
2. **The mark is set for a folder that is added with 10,000 films in it.** Expected: they are in the library after the first scan, not one by one over hours, and no card with 10,000 lines (Tasks 7 and 8).
3. **A film lies twice in the library,** in 4K in the synced folder and in Full HD on the home disk, and the synced one is away. Expected: it plays, shows the mark of the copy that is there, and isn't grey (Tasks 11 and 14).
4. **An album or a playlist has three songs whose files are missing.** Expected: the others play on without an error in between, on the web, on the phone and on a speaker (Tasks 16 and 22).
5. **The sync program's own half files** lie beside the films (`Heat.mkv.part`, `.syncthing.Heat.mkv.tmp`, `Heat.mkv.!sync`). Expected: they are neither a title nor a line in *Needs attention* (Task 7).

Also tested: an app that spells a folder in another way than the disk (4), a file time that lies in the future (6), samples and trailers that never become a title (8), an album of MP3s without a length (9), the mark taken off while titles are missing (13), a film that was being watched when its file went (14), a playlist edited in a Jellyfin app while one of its songs is missing (20), a download on the phone whose title is missing on the server (22), an older page that saves a library with two marked folders (5), one of two apps deleted that had taken requests (25).

## File structure

| Where | New | What for |
|---|---|---|
| `U/` | `libraryPaths.ts` | Is this path in this folder. Text only |
| `S/` | `filled.ts` | The mark of a folder; `FILLED_IS_OUT` |
| `S/` | `wholeFile.ts`, `ownWord.ts` | Is this file whole; how each format says its length |
| `S/` | `heldFiles.ts` | Which files wait, when they are looked at again, *Use it as it is* |
| `S/` | `missing.ts` | The two conditions, since when, the days, *Remove now* |
| `S/` | `reunite.ts` | A missing title found again under another name |
| `S/arr/` | `hookTokens.ts`, `targets.ts` | Message addresses; which app requests go to and which took them |
| `R/` | `heldFiles.ts` | Admin's list |
| `T/` | `library-paths`, `whole-files`, `held-files`, `filled-folders`, `file-readers` (with its list `file-readers.list.ts`), `missing-files`, `missing-renamed`, `missing-days`, `missing-play`, `missing-rows`, `missing-music`, `missing-requests`, `missing-work`, `missing-jellyfin`, `arr-two`; `helpers/missing-library.ts` | One for each question |
| `W/components/`, `M/src/components/` | `FileMissing.tsx` | The lines on a title's page |
| `W/admin/`, `M/src/admin/` | `HeldFiles.tsx` | The card *Needs attention* |
| `scripts/` | `whole-file-trial.mjs`, `perf/missing.mjs`, `perf/many-files.mjs`; `synced-folder-check.mjs`, `windows-folders-check.mjs` | Measuring; the two trials at the end |

**Order.** As numbered. 1 and 2 first: they settle what the rest stands on. After 2, the repairs 1a (3, 4) and 1d (24 to 27) depend on nothing else here and can be built and released at any time. 5 to 23 are one chain: 5 → 6 → 7 → 8 → 9 and 2 → 10 → 11 → 12 → 13 → 14 to 22 → 23, with 14 to 20 free of each other, and 18 before 21 before 22. Never two builders at a time in `scanner.ts` (4, 7, 11, 12), `heldFiles.ts` (7, 8, 11), `items.ts` (10, 15, 17, 19, 20), `requests.ts` (18, 25), `types.ts` and the locales.

**Sizes.** Small (one question, a handful of files): 2, 3, 17, 26, 27. Middle: 1, 4, 5, 6, 8, 9, 12, 13, 16, 18, 24, 25, 28, 30. Large (the scanner's heart, or many readers or pages at once): 7, 10, 11, 14, 15, 19, 20, 21, 22, 23, 29. What 31 and 32 need depends on what is found.

---

### Task 1: How a file says that it is whole (trial first)

The builder's first question in the spec's last section. Checked for this plan on 2027-01-02 with files of 40 s made by FFmpeg, whole and cut at 60 %:

| Format | Its own word | Cut at 60 % |
|---|---|---|
| MKV, WebM | Length of the `Segment`, in the first 64 bytes. Written to a pipe it says "unknown" | seen |
| MP4, M4A, M4B, MOV | The chain of top boxes ends at the end, and `moov` is among them (4 reads). `moof` in it: only with a closing `mfra` | seen; with `moov` last a cut just after the film data is seen only by the missing `moov` |
| AVI, WAV | Length in `RIFF`; large AVIs are several in a row | seen |
| WMV, WMA | File size in its header | seen |
| MP3 | Number of bytes in `Xing`/`Info`. Without one (many with a constant rate): none | seen; without one not |
| FLAC, Ogg, TS, M2TS, VOB, AAC | None at the front | not seen |

**Every ending that the scanner knows gets its line** (`VIDEO_EXT`, `AUDIO_EXT`, `S/parser.ts:6`), and its check or the word "none":
| Ending | Check |
|---|---|
| mkv, webm; mp4, m4v, mov, 3gp, m4a, m4b, alac; avi, divx; wav; wmv, wma; mp3 | As above |
| flac; ogg, opus, ogv; wv | At the end (step 1) |
| aiff; dsf; ape | The length in their headers |
| iso | The number of blocks in its volume descriptor (at 32 KiB), where it has one |
| ts, m2ts, mts, vob, mpg, mpeg, flv, aac | None |

None of the 15 whole files had an empty place among the 17, but for the WAV with 20 s of silence (6 of 17).

**Files:**
- Create: `scripts/whole-file-trial.mjs` (stays in the repository; makes its files in a folder given as `--dir`), a section "Whole files, measured" in `docs/PERFORMANCE.md`

**Interfaces:**
- Produces: the table above, completed and final, as the comment at the head of `S/ownWord.ts` (Task 6); the numbers for `WHOLE` (Task 6).

- [ ] **Step 1: Settle the open formats.** FLAC: the header's number of samples against the number in the last frame found in the last 64 KiB (sync word, header with a right CRC-8). Ogg: the last page carries the mark "end of stream". AVI above 1 GB: a header list `odml` and only one `RIFF` means "no word". MKV made by mkvmerge and by HandBrake, MP4 with a `free` box at the end, MP3 with an ID3v1 tag at the end: whole ones must fit. For each: whole, cut at 60 %, cut at the last 1 %, grown to full size with zeros at the end and with a hole at 40 %. For each ending that stays at "none" the trial says how common such files are among the owner's kinds (an older MP3, a DVD copy), for point 1 and the help.
- [ ] **Step 2: Empty places in whole films.** Run the 17 looks over every real file at hand: the repository's test files, a 2 h film made with black picture and silence (x264, HEVC, AAC, AC-3, FLAC, PCM in MKV and MOV), a film with large attachments. Expected: none outside PCM. If one turns up, the rule of point 4 above holds for that format too.
- [ ] **Step 3: Cost.** One look at a folder with 10,000 films in folders of their own, names only and with every file's size and time, on the same three: that decides whether `FILLED.stretch` (Task 5) is enough. Time 17 reads of 4 KiB per file for 200 files on: a local disk, `sshfs` or NFS with 30 ms delay, an `rclone mount` of a local WebDAV server with 100 ms delay. Count the bytes that the WebDAV server really sends. Expected: below 2 s and 20 MB a film on the mount; if more, fewer places on network folders, down to 4, and the plan's `WHOLE.places` becomes `{ local: 16, network: n }`.
- [ ] **Step 4: Write down** the table and the numbers; commit "Measured: how films and songs say that they are whole".

### Task 2: The two conditions and what they cost (trial first)

Measured for this plan on a database of 40,000 films and 60,000 episodes (Node 22, this machine, middle of 9):

| Form of "this title has a file here" | One page of 50 | Counting 40,000 |
|---|---|---|
| None | 0.02 ms | 1 ms |
| `EXISTS` a file that is here | 0.07 ms | 159 ms, and titles that never have a file would vanish |
| No file is missing, or one is here; partial index on `missing_since` | 0.03 ms | 55 ms (101 ms with 10,000 missing) |
| `NOT IN` a view over that index | 0.04 ms; 24 ms with 10,000 missing | 52 ms |

**So:** a small table `titles_without_file(item_id)`, holding every title without a file here, a show, season, album, artist or book too when nothing in it is here. It is worked out from the partial index, which is empty in most homes, after each change and at every start (an older version may have run in between). Its rows go with their title (`ON DELETE CASCADE`; foreign keys are on, `db.ts:44`). The condition is "not in that table", and **nothing at all while no file is missing**: then every query reads exactly as in 1.0.69.

**Files:**
- Create: `scripts/perf/missing.mjs`, results into `docs/PERFORMANCE.md`

**Interfaces:**
- Produces: the decision in `docs/PERFORMANCE.md`, and `scripts/perf/results/before-missing.json`, which Task 23 compares with.

- [ ] **Step 1:** `npm run build`, `npm run perf -- --label=before-missing --scale=1.25` (25,000 films and 75,000 episodes: 100,000 files).
- [ ] **Step 2:** With `missing.mjs`, on that database: the table and its condition against the partial index alone, for the statements of Home, one library page, Next Up, search, a show's seasons and Jellyfin's "all films" with its total; with 0, 200 and 10,000 missing. Write the query plans down.
- [ ] **Step 3: Decide.** The table stays if it is as fast as the index alone at 200 and faster at 10,000, and if working it out anew takes less than 50 ms at 200 missing. Else `titleHere` (Task 10) takes the other form; its name and use stay the same.
- [ ] **Step 4:** Commit.

## 1a. Folders are matched correctly

### Task 3: One function for "is this path in this folder?" (1.1)

**Files:**
- Create: `U/libraryPaths.ts`
- Test: `T/library-paths.test.ts` (on the list at `ci.yml:129`)

**Interfaces:**
- Produces:
```ts
export type PathStyle = 'windows' | 'posix';
/** A letter with a colon, or two slashes at the front of which one is a backslash: windows. Else posix. */
export function styleOf(p: string): PathStyle;
/** The path as it is compared and looked up: absolute, `.` and `..` worked out, one kind of slash, no slash at the end but at a root. Null: relative, empty, over 4096 characters, with a NUL, or the name of a device. */
export function plainPath(p: string): string | null;
/** `p` is `folder` or below it. */
export function isIn(p: string, folder: string): boolean;
/** The innermost of `folders` that holds `p`, as it is written in the list. */
export function folderOf<T extends string>(p: string, folders: readonly T[]): T | null;
/** From and to, for `path >= ? AND path < ?`. Right for `/`, `D:\` and `\\nas\films` too. */
export function belowRange(folder: string): [string, string];
```

**Decisions:** Text only: the module imports `node:path` and nothing that reads a disk. Names are compared in Unicode's form NFC; Windows paths without upper and lower case; what is given back is the original. A Windows path never lies in a posix folder; `//nas/films`, which can be meant either way, is read in the folder's way. Devices: `\\.\…`, `\\?\…` (but `\\?\C:\…` and `\\?\UNC\…` are read as the paths they stand for), and the names `CON`, `PRN`, `AUX`, `NUL`, `COM1` to `COM9`, `LPT1` to `LPT9` as any part of a Windows path, with or without an ending. `folderOf` on the server's own folders and the scanner's own files works the same way, so a Windows server needs no second rule.

- [ ] **Step 1: Write the failing tests**
```ts
const IN: [string, string, boolean][] = [
  ['X:\\Heat (1995)\\Heat.mkv', 'X:\\', true], ['x:/heat (1995)/heat.mkv', 'X:\\', true], ['X:\\Films 4K\\a.mkv', 'X:\\Films', false],
  ['\\\\nas\\films\\a.mkv', '\\\\NAS\\Films', true], ['//nas/films/a.mkv', '\\\\nas\\films\\', true], ['\\\\nas\\films2\\a.mkv', '\\\\nas\\films', false],
  ['X:\\Films\\..\\Private\\a.mkv', 'X:\\Films', false], ['X:\\Films', 'X:\\Films\\', true],
  ['/media/films/a.mkv', '/', true], ['/media/Films/a.mkv', '/media/films', false], ['/media/films 4k/a', '/media/films', false],
  ['/media/Ame\u0301lie/a.mkv', '/media/Am\u00e9lie', true], ['/media/AC\\DC/a.flac', '/media', true], ['X:\\a.mkv', '/', false],
];
test('a path in a folder', () => { for (const [p, f, want] of IN) assert.equal(isIn(p, f), want, `${p} in ${f}`); });
test('the innermost folder wins', () => assert.equal(folderOf('D:\\M\\Films\\a.mkv', ['D:\\', 'D:\\M\\Films', 'D:\\M']), 'D:\\M\\Films'));
test('what isn\'t a path', () => {
  for (const p of ['', 'Films\\a.mkv', '\\\\.\\C:', '\\\\?\\GLOBALROOT\\x', 'X:\\Films\\NUL', 'X:\\nul.mkv', 'X:\\a\0b', '/' + 'a'.repeat(5000)]) assert.equal(plainPath(p), null, JSON.stringify(p));
  assert.equal(plainPath('\\\\?\\X:\\Films\\a.mkv'), 'X:\\Films\\a.mkv');
});
test('a range for a whole drive', () => { const [a, b] = belowRange('D:\\'); assert.ok('D:\\Films\\x' >= a && 'D:\\Films\\x' < b && !('E:\\x' < b)); });
test('it reads no disk', () => assert.ok(!/node:(fs|child_process)/.test(fs.readFileSync(new URL('../src/util/libraryPaths.ts', import.meta.url), 'utf8'))));
```
- [ ] **Steps 2 to 5** (fails with "Cannot find module"). **Room:** 1.5 and 1.6 ask the same functions; nothing here knows who asks.

### Task 4: Messages, scans and settings use it (1.1)

**Files:**
- Modify: `S/arr/webhook.ts` (`librariesForPath`, `mapPath`, `handleWebhook`), `S/scanner.ts` (`under` 336, `scanScope` 1399–1413, `rootOf` 519, `inScope` 1528, `unreadBelow`, and 298), `S/watcher.ts` (`unitOfFile`, `mayHold`), `R/library.ts` (`within`, `folderClash`), `S/damaged.ts` (`inside`), `S/dj/mix.ts` (1444–1447)
- Test: `T/arr.test.ts`, `T/library-paths.test.ts`, `T/library-folders.test.ts`, `T/scanner-followups.test.ts`

**Interfaces:**
- Consumes: Task 3. Produces: `librariesForPath(p: string, libraries?: { id: string; name: string; type: string; paths: string[] }[]): { id: string; name: string }[]` (the list only for tests of Windows paths on Linux); `_configure(o)` now gives back what holds: `{ debounceMs: number; … }`.

**Decisions:** An app's path goes through `plainPath` before mapping and after it; a dropped one counts as none, with a line in the log without the path. A folder that holds the library folder (a deleted root) still leads to a scan of that library, as today. What a scan is then asked for is the library folder and the first name below it, never the path itself.
**The disk's spelling counts, not the message's.** A title's id is made from its folder's name as the disk writes it. So `scanScope` lists the library folder (within its time limit, once per scan), takes the entry that is the same by `isIn`'s rule, and goes on with the entry's own spelling. Two such entries: the one written exactly as sent, else both. None, but the disk finds it all the same (a share that ignores case): the entry that differs only by case. None at all: only titles recorded under exactly the name that was sent can count as gone; one that is merely similar is left to the next whole scan. `inScope`, `unreadBelow` and the removal compare with that same spelling; this belongs in one commit with `librariesForPath`, for a message that finds more libraries than before must not find another spelling.
A mapping to a whole drive keeps its root: `/data` → `X:\` gives `X:\Heat`, and `X:\` for `/data` itself. `folderClash` and `inScope` ignore case on Windows, as the spec wants for all; the backlog's point about `under()` at a drive's root is done with this and goes from `docs/backlog.md`. `U/servablePaths.ts` keeps its own rule: it follows links and guards what is given out.

- [ ] **Step 1: Write the failing tests**
```ts
const libs = [{ id: 'f', name: 'Films', type: 'movies', paths: ['X:\\'] }, { id: 's', name: 'Shows', type: 'shows', paths: ['\\\\nas\\tv'] }, { id: 'k', name: 'Films 4K', type: 'movies', paths: ['D:\\Films 4K'] }];
test('a message finds whole drives, shares and any case', () => {
  const ids = (p: string) => librariesForPath(p, libs).map((l) => l.id);
  assert.deepEqual(ids('x:/Heat (1995)'), ['f']); assert.deepEqual(ids('\\\\NAS\\TV\\Show'), ['s']);
  assert.deepEqual(ids('D:\\Films\\Heat'), []); assert.deepEqual(ids('D:\\films 4k\\Heat'), ['k']); assert.deepEqual(ids('\\\\other\\tv\\Show'), []);
});
test('the same folder, spelt in another way: the same title', async () => { /* on the disk 'Ame\u0301lie (2001)', in the message 'Am\u00e9lie (2001)' */
  const before = [id(), marks()]; news.length = 0; await handleWebhook({ eventType: 'Download', movie: { folderPath: `${lib}/Am\u00e9lie (2001)` } }); await _flush();
  assert.deepEqual([id(), marks()], before); assert.equal(titles().length, 1); await scanWhole(); assert.deepEqual([id(), marks()], before); assert.deepEqual(news, []);
});
test('a path outside every library folder isn\'t looked at', async () => { /* arr.test's app with fs.promises watched; holds today already and must go on holding */
  await handleWebhook({ eventType: 'Download', movie: { folderPath: `${lib}/../elsewhere/Heat` } }); await _flush();
  assert.deepEqual(touched.filter((p) => p.includes('elsewhere')), []);
  await handleWebhook({ eventType: 'Download', movie: { folderPath: `${lib}/Heat (1995)` } }); await _flush();
  assert.ok(touched.some((p) => p.includes('Heat (1995)'))); // the positive control
});
test('the scan still comes after the same wait', () => assert.equal(_configure({}).debounceMs, 10_000)); // in library-paths.test, a process of its own: arr.test sets 60 ms
```
Also: a library whose folder is written with a slash at its end, as a drive's root is (`{root}/`): a scan of one of its two deleted titles removes that one and leaves the other until the next whole scan. A message with the composed name of a folder that is gone and was recorded decomposed: nothing is removed, the next whole scan does it. `mapPath` to a whole drive, and to a share. For Windows alone (the list at `ci.yml:129` runs it there, here it is skipped): `HEAT (1995)` in the message, `Heat (1995)` on the disk: one title, the same id after the message and after a whole scan.
- [ ] **Steps 2 to 5**; also the whole of `arr`, `scan-offline-roots`, `scan-results`, `scanner-renames`, `detect-confirm`. **Room:** arrivals call `librariesForPath` with the path they have mapped.

## 1b. When a file is whole

### Task 5: The mark "filled from another place" and looking regularly (1.3, *The mark*)

**Files:**
- Create: `S/filled.ts`
- Modify: `server/src/db.ts` (migration: `ALTER TABLE libraries ADD COLUMN filled TEXT`), `R/library.ts` (GET, POST, PATCH), `S/scanner.ts` (`toLibrary`), `S/watcher.ts` (`LIBS_SQL`, `pathWatchMode`, `nativelyWatched`, `syncWatchers`, `syncPolling`, `pollOnce`), `S/storage/dirwatch.ts` (the signature), `shared/src/types.ts` (`Library`, `CreateLibraryRequest`, `UpdateLibraryRequest`)
- Test: `T/filled-folders.test.ts` (on the list at `ci.yml:129`), `T/detect-poll.test.ts`

**Interfaces:**
- Consumes: Task 3 `folderOf`, `isIn`.
- Produces:
```ts
// shared/src/types.ts
export type FilledMark = 'auto' | 'on' | 'off';
export interface LibraryFolder { path: string; filled: FilledMark; /** What holds now: `on`, and later `auto` where apps in another place bring the files. */ marked: boolean; /** On a network drive, so the page asks. */ network: boolean }
// Library: folders?: LibraryFolder[] (admins only)   Create-/UpdateLibraryRequest: filled?: Record<string, FilledMark>
// S/filled.ts
export const FILLED_IS_OUT: boolean;            // false until Task 23
export const FILLED = { pollMinutes: 5, stretch: 4 };       // (start); a look that takes 3 min is made every 12
export function marksOf(filled: string | null): Record<string, FilledMark>;
export function isMarked(folder: string, filled: string | null): boolean;
export function markedFolders(lib: { paths: string; filled: string | null }): string[];
export function mergeMarks(current: string | null, sent: Record<string, unknown> | undefined, paths: string[]): string | null;
// S/watcher.ts: with `onlyDue` a folder whose own interval isn't over is passed over; without it each is looked at, as today
export async function pollOnce(onlyDue?: boolean): Promise<number>;
// S/storage/dirwatch.ts
export async function folderSignatures(root: string, o?: { prev?: Map<string, string>; sizes?: boolean /* … today's */ }): Promise<Map<string, string> | null>;
```

**Decisions:** The column holds JSON by folder, `{"X:\\Films":"on"}`; folders are found in it with `isIn` both ways, so case and slashes don't matter. `auto` isn't stored. A folder that leaves the library takes its mark along; a request without `filled` keeps all. Podcast libraries have no folders and no marks, and neither has the library that Live TV records into (`libraries.dvr = 1`): `markedFolders` gives nothing for it, whatever its column says. `folders` is left out for everybody but admins, as `paths` is today.
**Looking:** a marked folder is polled every `FILLED.pollMinutes`, or `FILLED.stretch` times as long as its last look took if that is more; in every mode, *native* and *off* too, and on a fixed disk, and it is watched natively besides where it is today. In *native* and *off* only marked folders are polled. One timer runs at the smaller of the two intervals and calls `pollOnce(true)`, so nothing at home is read more often. Disk-friendly mode and sleeping disks are asked first, as today. `syncWatchers` runs when only marks change, and its key holds them.
**Written over under the same name:** in a marked folder the signature also holds the size and time of each film or song (16 questions at a time). The first look after the mark is set takes them down without a scan.

- [ ] **Step 1: Write the failing tests**
```ts
test('marks by folder: kept when a page doesn\'t name them, gone with the folder', () => {
  assert.equal(mergeMarks('{"/a":"on"}', undefined, ['/a', '/b']), '{"/a":"on"}');
  assert.equal(mergeMarks('{"/a":"on"}', { '/b': 'off' }, ['/a', '/b']), '{"/a":"on","/b":"off"}');
  assert.equal(mergeMarks('{"/a":"on"}', undefined, ['/b']), null);
  assert.equal(mergeMarks(null, { '/a': 'auto', '/else': 'on' }, ['/a']), null);
  assert.equal(isMarked('x:/films/', '{"X:\\\\Films":"on"}'), true);
});
test('asleep: no folder list, and a mark that is sent is dropped', async () => {
  assert.equal((await patch(lib, { filled: { [root]: 'on' } })).folders, undefined); assert.equal(filledColumn(lib), null);
});
```
Also, with *Detecting new files* on `native` and again on `off`, `pollIntervalMinutes` 60 and a clock of the test's own: in 20 minutes the marked folder is read 4 or 5 times, the other one never; with looks that take 3 minutes, twice at most. Only the mark is changed: looked at from then on. `poll` and no mark: as often as today. A film overwritten in place with other bytes, its folder's time put back: one scan of that folder; in a folder without the mark none (as today). The list of libraries for somebody who is no admin has no `folders`. The library of Live TV has none either, and a mark sent for it is dropped. In disk-friendly mode with its disk in `standby`: never, and again once it is awake.
- [ ] **Steps 2 to 5**, also `detect-walk`, `detect-confirm`, `watcher-detect`, `storage`. **Room:** 2c changes only `isMarked` for `auto`.

### Task 6: Is this file whole? (1.2)

**Files:**
- Create: `S/ownWord.ts`, `S/wholeFile.ts`
- Test: `T/whole-files.test.ts` (on the list at `ci.yml:129`)

**Interfaces:**
- Consumes: Task 1's table and numbers.
- Produces:
```ts
// S/ownWord.ts
export type OwnWord = 'fits' | 'short' | 'none';
export type ReadAt = (from: number, length: number) => Promise<Buffer>;
export async function ownWord(read: ReadAt, size: number): Promise<OwnWord>;   // at most 64 reads, by content, not by the file's ending
export const WORD_OF: Record<string, 'front' | 'end' | 'none'>;               // by ending: Task 1's table, for the help and the test
// S/wholeFile.ts
export const WHOLE = { places: 16, readBytes: 4096, stillMs: 30_000, slowMs: 30 * 60_000, useAsItIsMs: 24 * 60 * 60_000, readMs: 15_000, silentDayMs: 24 * 60 * 60_000 };  // (start)
export interface FileLook { size: number; mtime: number; word: OwnWord; empty: 'none' | 'end' | 'inside' }
export async function lookInto(file: string, size: number, mtime: number): Promise<FileLook | null>;      // null: no answer, or it changed meanwhile
/** What an app says about the size. Release 1 only ever passes the size of a missing title's record if the file has just that size, else 'cannot-ask'. */
export type Announced = { size: number } | 'asked-unknown' | 'cannot-ask';
export type Verdict = { whole: true } | { whole: false; why: 'settling' | 'empty' | 'short' | 'cantTell'; againInMs: number | null };
/** `unchangedMs`: since the last change that Vibe saw (the first sight of the file is one), by Vibe's clock. `ownAgeMs`: now minus the file's own time; it only ever shortens, and only the 30 s of a file as announced. */
export function judge(look: FileLook, announced: Announced, unchangedMs: number, ownAgeMs?: number): Verdict;
```

**Decisions:** `judge` is the spec's table in its order, pure. `settling`: it passes, but hasn't stood still long enough; `againInMs` says when. The other three have `null`: no time helps, only a change. The file's own time never makes a wait longer: a PC whose clock is an hour or ten years ahead must not hold a film back. Nor does an old one prove anything, for sync programs give a file its old time; only together with the announced size does it spare the second look, as the spec's first row says. In the rule for silence a time in the future counts as old. Files of 0 bytes are `empty`. Files below 68 KiB are read whole. A read that fails, or a size that changed during it, gives `null`: that is no verdict.

- [ ] **Step 1: Write the failing tests.** The files are made by the test with FFmpeg (40 s, as in Task 1), one of each format; `dsf`, `ape` and `iso`, which it can't write, from a header made by hand.
```ts
const S = 30_000, M30 = 30 * 60_000, FOREVER = 365 * 86400_000, MB = 1e6;
const look = (o: Partial<FileLook> = {}): FileLook => ({ size: 100 * MB, mtime: 1, word: 'fits', empty: 'none', ...o });
const T: [string, Partial<FileLook>, Announced, number, string][] = [
  ['as announced, older than 30 s', {}, { size: 100 * MB }, S, 'whole'], ['as announced, just changed', {}, { size: 100 * MB }, 5000, 'settling 25000'],
  ['as announced, word disagrees: the size wins', { word: 'short' }, { size: 100 * MB }, S, 'whole'],
  ['as announced, zeros only at the end', { empty: 'end' }, { size: 100 * MB }, S, `settling ${M30 - S}`], ['the same, half an hour', { empty: 'end' }, { size: 100 * MB }, M30, 'whole'],
  ['as announced, empty inside', { empty: 'inside' }, { size: 100 * MB }, FOREVER, 'empty'],
  ['larger', {}, { size: 90 * MB }, M30, 'whole'], ['larger, no word', { word: 'none' }, { size: 90 * MB }, M30, 'whole'], ['larger, too early', {}, { size: 90 * MB }, S, `settling ${M30 - S}`],
  ['smaller, fits', {}, { size: 110 * MB }, M30, 'whole'], ['smaller, no word', { word: 'none' }, { size: 110 * MB }, FOREVER, 'short'],
  ['unknown, fits', {}, 'cannot-ask', S, 'whole'], ['unknown, asked, no word', { word: 'none' }, 'asked-unknown', M30, 'whole'],
  ['unknown, can\'t ask, no word', { word: 'none' }, 'cannot-ask', FOREVER, 'cantTell'], ['short', { word: 'short' }, 'asked-unknown', FOREVER, 'short'],
  ['unknown, zeros at the end', { empty: 'end' }, 'cannot-ask', FOREVER, 'empty'],
];
test('the table', () => { for (const [name, l, a, ms, want] of T) { const v = judge(look(l), a, ms, ms); assert.equal(v.whole ? 'whole' : v.againInMs === null ? v.why : `${v.why} ${v.againInMs}`, want, name); } });
test('a file\'s own time: an hour or ten years ahead holds nothing back, an old one proves nothing', () => {
  for (const own of [-3600_000, -10 * 365 * 86400_000]) { assert.equal(judge(look(), 'cannot-ask', S, own).whole, true); assert.equal(judge(look(), { size: 100 * MB }, S, own).whole, true); }
  assert.deepEqual(judge(look(), 'cannot-ask', 0, FOREVER), { whole: false, why: 'settling', againInMs: S }); assert.equal(judge(look(), { size: 100 * MB }, 0, FOREVER).whole, true);
});
test('every ending the scanner knows has its check or the word none', () => assert.deepEqual([...VIDEO_EXT, ...AUDIO_EXT].filter((e) => !(e in WORD_OF)), []));
test('each format: whole, cut at 60 %, cut at 99 %, full size with an empty middle, with an empty end', async () => {
  const at = async (f: string) => { const s = fs.statSync(f); return (await lookInto(f, s.size, Math.floor(s.mtimeMs)))!; };
  for (const f of files) {
    assert.deepEqual([(await at(f)).empty, (await at(f)).word], ['none', NO_WORD.has(ext(f)) ? 'none' : 'fits'], f);
    assert.notEqual((await at(cut60(f))).word, 'fits', f); assert.notEqual((await at(cut99(f))).word, 'fits', f);
    assert.equal((await at(hole(f))).empty, 'inside', f); assert.equal((await at(zeroEnd(f))).empty, 'end', f);
  }
});
```
Also: an MP4 cut just behind its film data, with `moov` still to come: `short`. A WAV with 20 s of silence, two days old: `empty: 'none'`; the same changed an hour ago with 1 MB of zeros in it: `inside`. A file that grows by a byte between two reads: `null`. An MP4 whose box says it is 0 or 2^63 long and an MKV of 64 bytes: an answer other than `fits`, after 64 reads at most, none of them past the end.
- [ ] **Steps 2 to 5** (L21: run `lookInto` over every media file in the repository's tests; each that is meant to be readable passes). **Room:** release 2 passes `{ size }` and `'asked-unknown'`.

### Task 7: Files that aren't whole wait (1.2)

**Files:**
- Create: `S/heldFiles.ts`
- Modify: `server/src/db.ts` (migration: table below), `S/scanner.ts` (`FileEntry`, `ScanCtx`, `doScan` after the walk, `scanMovies`, `scanShows`, `scanMusic`, `scanAudiobooks`, `scanFlat`, `rereadChanged`; `upsertMedia`'s callers stay)
- Test: `T/held-files.test.ts` (on the list at `ci.yml:129`)

**Interfaces:**
- Consumes: Task 5 `markedFolders`; Task 6 `lookInto`, `judge`, `WHOLE`.
- Produces:
```sql
CREATE TABLE held_files (id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  size INTEGER NOT NULL, mtime INTEGER NOT NULL, why TEXT NOT NULL /* or 'whole' */, found_at TEXT NOT NULL, changed_at TEXT NOT NULL, next_look_at TEXT, as_it_is INTEGER NOT NULL DEFAULT 0);
```
```ts
// S/heldFiles.ts
export const HELD = { lookEveryMs: 60_000, atOnce: 4, waitInScanFrom: 50, togetherMs: 5 * 60_000, listGrowingAfterMs: 5 * 60_000 };   // (start)
export type Why = 'settling' | 'empty' | 'short' | 'cantTell';
export type Found = { path: string; size: number; mtime: number };
/** The files that count, and those that wait. Files with an unchanged row, and those in folders without the mark, pass untouched. */
export async function sift<F extends Found>(libraryId: string, files: F[], now?: number): Promise<{ whole: F[]; held: (F & { why: Why })[] }>;
// S/scanner.ts: FileEntry gets `away?: 'held' | 'missing'` (Task 11 adds the missing ones)
```

**Decisions:**
- **Which:** films, episodes, home and music videos, extras, songs and audio books in marked folders, new or with another size or time than their row. Not photos, and not what the scanner passes over anyway (samples, pictures' folders, hidden names, the endings of sync and download programs).
- **Held** means: not read, no probe, no title, no notice, no "damaged". A subtitle or picture beside it changes nothing.
- **A title that is there already stays.** If the file of a row is held, its media row, its title, and the season, show, album, artist or book above it count as seen, and `ctx.kept` is true for it: nothing is removed because a file waits, in a partial scan neither.
- **What is away still counts where files are counted.** Several decisions in a scan depend on which files lie together: whether a folder is one film's own or shared by several (`perDir`), which folder a show is keyed by (`primaryShowDir`), a book's first file and the numbers of its parts. Held files go into those with `away` set and are left out only where something is read or written. Else a film's neighbour that is half there would change the film's id.
- **Standing still** needs two looks at least 30 s apart. The walk of a scan is the first one. With more than 50 files *(start)* that aren't known to be whole, the scan looks into them, waits once for what is left of the 30 s, compares size and time of all again and takes them in; so a big folder is there after its first scan. Fewer wait in the table and come with the next minute's look (Task 8). Four files are looked into at a time.
- **The verdict "whole" is kept too,** with its size and time, for files that get no row in `media` (an extra whose film isn't there). So no file is looked into twice, and none asks for a scan again and again.
- `rereadChanged` (Play on a file that changed since its scan) asks `sift` too: whole → read again as today; settling → plays by its old row; else the row counts as missing (Task 11).

- [ ] **Step 1: Write the failing tests** (a marked temp folder, real files, a clock of the test's own)
```ts
test('cut at 60 % and left for two hours: no title, no notice', async () => {
  cut60(`${root}/Heat (1995)/Heat.mkv`); await scan(); tick(2 * H); await scan();
  assert.deepEqual(titles(), []); assert.equal(newEvents.length, 0); assert.equal(heldRow('Heat.mkv').why, 'short');
});
test('a title whose file waits loses nothing', async () => { const before = [id('Heat'), marks()]; growAgain('Heat.mkv'); await scanWhole(); await scanPart('Heat (1995)'); assert.deepEqual([id('Heat'), marks()], before); });
test('a half neighbour changes nobody\'s id', async () => { /* Pixar/Cars.mkv whole, Pixar/Up.mkv half, then whole */ const cars = id('Cars'); await complete('Up.mkv'); assert.equal(id('Cars'), cars); assert.deepEqual(titles(), ['Cars', 'Up']); });
```
Also, a test for each row:

| What lies there | Expected |
|---|---|
| Full size reserved, filled from both ends | `empty`, no title, no probe |
| 10,000 whole files, a day old, in a folder that is new | All there after one scan, none held, `lookInto` called 10,000 times, 4 at once at most |
| Half a film in a folder **without** the mark | Taken in as today (the positive control) |
| `Heat.mkv.part`, `.syncthing.Heat.mkv.tmp`, `Heat.mkv.!sync`, `~Heat.mkv.tmp` | Neither title nor row |
| A book in three files, the first one half | Parts 2 and 3 with their numbers, title and cover not taken from part 2; whole: part 1 comes, 2 and 3 have the same ids |
| A whole film in the library gets new tags | Plays by its old row for 30 s, then is read again; never missing, not new |
| The disk doesn't answer within `readMs` | No verdict, the row stays |
- [ ] **Steps 2 to 5**, also `scan-stalls`, `scan-results`, `changed-file`, `scanner-renames`. **Room:** `held_files` is found by path; an arrival (1.6) uses the same look and takes its line over.

### Task 8: Files that wait are looked at again, and *Use it as it is* (1.2)

**Files:**
- Create: `R/heldFiles.ts`
- Modify: `S/heldFiles.ts`, `S/watcher.ts` (`lookAgain`, `followCopies`: files that wait aren't followed twice), `server/src/index.ts` (the minute's look), `server/src/app.ts`, `R/library.ts` (PATCH), `shared/src/types.ts`
- Test: `T/held-files.test.ts`

**Interfaces:**
- Consumes: Task 7.
- Produces:
```ts
// S/heldFiles.ts
export async function lookAtHeld(now?: number): Promise<string[]>;   // the folders that it had scanned again
export function heldFiles(now?: number): HeldEntry[];
export function useAsItIs(ids: string[], now?: number): { used: string[] };
export function dropUnmarked(libraryId: string): boolean;            // after a library is saved; true: a scan is due
// shared/src/types.ts
/** One line: one file, or several of one top folder that wait for the same reason. */
export interface HeldEntry { id: string; libraryId: string; libraryName: string; folder: string; /** The file's name, or null for several. */ name: string | null; count: number; size: number; why: Why; changedAt: string; /** 24 h without a change, all of them. */ mayUse: boolean }
```
- Routes, admins only: `GET /admin/held-files` → `{ files: HeldEntry[]; more: number }` (100 at most, newest first); `POST /admin/held-files/use` `{ ids: string[] }` → `{ used: string[] }` (409 `too_early` if none of them may be used yet).

**Decisions:**
- **When again:** once a minute the ones whose `next_look_at` is over, and all others only for size and time (a `stat`, nothing read). A change begins anew (`changed_at`), and while a file grows it is looked at for as long as it grows; `copyMaxMs` doesn't end it. Files that are gone leave the table. In disk-friendly mode `stateForKey` is asked before any folder is touched, as for a poll.
- **Several of one folder come together.** A file that has become whole waits for others in its top folder that still change or settle, at most `togetherMs`; then one scan of that folder. So a season or an album is one notice.
- **A line in the list:** all but `settling` at once; `settling` when the file still changes `listGrowingAfterMs` after it was found; `whole` never.
- **Use it as it is** holds for that size and time, and for every file of its line. A change ends it.
- **The mark goes, or the folder leaves the library:** `dropUnmarked` takes those rows away, and if the folder is still in the library one normal scan brings the files in as everywhere. `lookAtHeld` passes over and removes what has no marked folder (an older version may have run in between).

- [ ] **Step 1: Write the failing tests**
```ts
test('grown to the end: there, with one notice', async () => {
  cut60(`${root}/Heat (1995)/Heat.mkv`); await scan(); assert.equal(heldFiles()[0].why, 'short'); assert.equal(heldFiles()[0].mayUse, false);
  complete(); await lookAtHeld(); tick(31_000); await lookAtHeld(); assert.deepEqual(titles(), ['Heat']); assert.deepEqual(heldFiles(), []); assert.equal(newEvents.length, 1);
});
```
Also, a test for each row:

| What happens | Expected |
|---|---|
| `short`, unchanged for 24 h, then *Use it as it is* | 409 `too_early` a minute before; then the title is there. One byte more: it waits again |
| Ten episodes, one whole every minute | All there, no more than three scans and three notices |
| A whole sample, a theme film in `backdrops`, a trailer whose film isn't there; ten minutes pass | No line, and no scan after the first |
| A film that grows for an hour | No line for 5 minutes, then one with `settling`; gone once it is whole |
| The file's own time is an hour, or ten years, ahead | There after the second look, like any other |
| Twelve MP3s without a length in one album | One line, `count: 12`; one *Use it as it is* brings all twelve |
| The mark is taken off while three files wait | One scan, all three are titles, the list is empty. The folder is taken out of the library: the list is empty, no scan |
| Disk-friendly and the disk asleep | Nothing is touched; looked at once it is awake |
| A viewer asks for the list, or presses *Use it as it is* | 403 |
- [ ] **Steps 2 to 5**, also `watcher-detect`, `detect-confirm`, `scan-stalls`.

### Task 9: The switch, the question and *Needs attention* on the web and the phone (1.2, 1.3)

**Files:**
- Create: `W/admin/HeldFiles.tsx`, `M/src/admin/HeldFiles.tsx`, `shared/src/heldFiles.ts` (the lines, for both)
- Modify: `W/components/LibraryForm.tsx`, `M/app/admin/libraries/[id].tsx`, `W/admin/Overview.tsx`, `M/app/admin/overview.tsx`, `W/api/endpoints.ts`, `M/src/api/admin.ts`, `scripts/sync-types.mjs`, `shared/src/locales/*`
- Test: `web/test/heldFiles.test.ts`, `M/tests/held-files.test.mjs`, `T/i18n.test.ts`, `scripts/e2e-smoke.cjs`

**Interfaces:**
- Consumes: Task 5 `Library.folders`; Task 8's routes.
- Produces: `heldLine(f: HeldEntry, t: Translate): { title: string; text: string }`, `forAll(files: HeldEntry[]): string[]` (the ids behind the button for all); `folderQuestion(f: LibraryFolder): boolean` (network and `auto`).

**Decisions:** In the library's settings each folder's line gets the switch *Filled from another place* with the spec's sentence below it. Where `folderQuestion` is true one line more: "Does a sync program or a drive from elsewhere bring these files?" with *Yes* (`on`) and *No* (`off`, and the line is gone). Without `folders` in the answer the page looks as today.
*Needs attention* stands in Admin → Overview under the requests of computers, and only when there is something: a heading, one line for each entry with its name (or "{count} files"), folder and size, and one of four sentences:
| `why` | Sentence |
|---|---|
| `settling` | "This file is still changing. Vibe adds it once it is complete." |
| `short` | "Only part of this file is here. Vibe adds it once it is complete." |
| `empty` | "Parts of this file are still empty. Vibe adds it once it is complete." |
| `cantTell` | "This kind of file doesn't say how long it is, so Vibe can't tell whether it is complete." |

With `mayUse`: "It hasn't changed for a day." and *Use it as it is*. From two lines with `cantTell` and `mayUse` on, *Use all {count} as they are* stands above them, asks first, and means only those. For `short` and `empty` the button stands at its own line alone, and asks: "Only a part of this file is here. Use it all the same?" Five lines, then *Show all*.

- [ ] **Step 1: Write the failing tests:** `heldLine` for each `why` in five languages, with the names of the buttons from the catalogue; `folderQuestion` for the four cases, and none for the library of Live TV; a list of three `cantTell` and two `short`: `forAll` names the three; until Task 23 the browser test answers the two routes and `folders` by itself (Playwright's `route`), from then on it uses real ones: it sets a mark, sees a cut film in *Needs attention* and not in the library. 360 px and keyboard alone.
- [ ] **Steps 2 to 5.** **Room:** the card takes other kinds of lines later (1.5's question, a place that is away).

## 1c. A title whose file is missing keeps its place

### Task 10: The list of all readers, the two conditions, and what a title says (1.3)

This test comes before anything is ever missing, so no reader is forgotten, now or later.

**Files:**
- Create: `T/file-readers.test.ts`, `T/file-readers.list.ts`, `T/helpers/missing-library.ts`, `S/missing.ts`
- Modify: `server/src/db.ts` (migration below), `S/items.ts` (`rowToItem`, `getItem`, `cardItem`), `server/src/index.ts` (`refreshWithoutFile` at the start), `T/scanner-renames.test.ts` (its list of tables that are worked out anew, 189: `titles_without_file`), `shared/src/types.ts`

**Interfaces:**
- Produces:
```sql
ALTER TABLE media ADD COLUMN missing_since TEXT;
ALTER TABLE media ADD COLUMN missing_counted INTEGER NOT NULL DEFAULT 0;   -- ms of the 7 days that have counted
ALTER TABLE media ADD COLUMN first_read_at TEXT;                          -- set once, when the row is made; null: before this version
CREATE INDEX media_missing ON media(item_id) WHERE missing_since IS NOT NULL;
CREATE TABLE titles_without_file (item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE) WITHOUT ROWID;
```
```ts
// S/missing.ts
export const MISSING = { keepMs: 7 * 24 * 60 * 60_000, countEveryMs: 10 * 60_000, lookedWithinMs: 24 * 60 * 60_000 };   // (start)
export function anyMissing(): boolean;                     // kept in memory
export function missingVersion(): number;                  // one more with each change; for what is kept by caches (Tasks 15, 16, 20)
export function fileHere(alias?: string): string;          // "m.missing_since IS NULL"; default alias m
export function titleHere(alias?: string): string;         // '1' while nothing is missing, else "NOT EXISTS (SELECT 1 FROM titles_without_file w WHERE w.item_id = i.id)"; default alias i
export function isHere(itemId: string): boolean;
export function refreshWithoutFile(): void;
export function markMissing(mediaIds: string[], at: string): void;
export function clearMissing(mediaIds: string[]): void;
export function fileMissing(itemId: string, user: Pick<User, 'isAdmin'>, now?: number): Item['fileMissing'];
// shared/src/types.ts, Item:
/** Its file isn't here just now. `removesAt` and `waitsFor` (why the days stand still) only for admins. */
fileMissing?: { since: string; removesAt?: string | null; waitsFor?: { folder: string } | 'newFile' | null };
```
- `T/helpers/missing-library.ts`: `missingLibrary(): Promise<{ movie, episode, show, song, album, book, twoCopies: { here: string; missing: string }; user, kid, admin, setMissing(ids), back(ids) }>`: one title of each kind whose file is missing beside one of each whose file is here.

**Decisions:** *How readers are found:* the test reads every `.ts` below `server/src` and names, by file and function (or route),
- each statement with `FROM`, `JOIN`, `UPDATE` or `INTO` and `media` or `items` (about 140 in 107 functions, and 560 in 296),
- each `db.insert`, `db.update` and `db.upsert` on them (about 40), and
- each call of the functions that hand out titles: `selectItems`, `queryItems`, `queryWhere`, `getChildren`, `getItem`, `itemsByIds`, `recentlyAdded`, `nextItem`, `nextUp`, `similarItems`, `continueWatching`, `searchItems`, `genres` (about 200). A caller may say `via:` the function that decides for it.

Two statements make the table's name at run time (`carryOver` in `S/scanner.ts`, `pruneJellyfinIds` in `S/jellyfin/ids.ts`); they are on the list by hand, and a further `` FROM ${ `` fails the test until it is named. The true numbers are the test's. Each stands in the list with one word:
| Word | Means | The test also wants |
|---|---|---|
| `here` | Passes over what is missing | `fileHere(`, `titleHere(` or `isHere(` in that function, or `via:` the function that does it |
| `shows` | Shows or keeps it, greyed or not | – |
| `same` | Its file is known, and which file isn't the question (rows written by a scan, tags, a cleaner that must not throw away what belongs to a missing title) | a reason |
| `todo` | A later task of this plan, with its number | none is left after Task 20 |

A new reader fails the test with: "`S/x.ts newThing` reads titles: does it suggest or play them? Say so in file-readers.list.ts."
`titleHere` answers differently from one moment to the next, so it is asked for each query and never kept in a constant of a module (`HAS_MEDIA`, `RT`, `PENDING_SQL` and their like become functions where they need it); the test refuses a call outside a function.
An item that is missing gives `media: []` if no file of it is here, else only the files that are; `quality` the same way. `fileMissing` stands on cards too.

- [ ] **Step 1: Write the failing tests**
```ts
test('every reader of files and titles is on the list, and every line of the list is a reader', () => { assert.deepEqual(found.filter((r) => !listed.has(r)), []); assert.deepEqual([...listed].filter((r) => !foundSet.has(r)), []); });
test('who passes over missing ones asks for it', () => { for (const r of LIST.filter((x) => x.word === 'here')) assert.match(source(r.via ?? r.name), /\b(fileHere|titleHere|isHere)\(/, r.name); });
test('a reader that is made up is noticed', () => assert.deepEqual(readersIn('export function f() { return db.all("SELECT 1 FROM media") }'), ['f']));  // positive control
test('while nothing is missing queries read as before', () => { assert.equal(titleHere(), '1'); });
test('since when, and the day it goes, which only admins read', () => { assert.deepEqual(fileMissing(movie, kid), { since: '2027-01-02T21:10:00.000Z' }); assert.equal(fileMissing(movie, admin, NOW)!.removesAt, '2027-01-09T21:10:00.000Z'); });
```
Also: with 3 of 4 episodes of a season missing neither season nor show is in `titles_without_file`, with 4 both are. A podcast episode, a collection, a playlist and a live TV film have no row in `media` and are here. Both tables changed by hand while the server is off: `refreshWithoutFile()` at the start puts it right. A title in `titles_without_file` is deleted: its row goes too, and the same title made again counts as here.
- [ ] **Steps 2 to 5.** The list is filled in with all names; each `here` of Tasks 14 to 20 begins as `todo`. Also `library-queries`, `home-rows`. **Room:** a place that isn't connected gives `waitsFor` another name.

### Task 11: A file goes, comes back or is written over (1.3, *How*)

**Files:**
- Modify: `S/scanner.ts` (`doScan` 1595–1617, `ctx.kept`, `upsertMedia`, `rereadChanged`, and the passes that Task 7 taught `away`), `S/heldFiles.ts` (`sift`)
- Test: `T/missing-files.test.ts` (on the list at `ci.yml:129`), `T/scanner-renames.test.ts`

**Interfaces:**
- Consumes: Tasks 5, 7, 8, 10. Produces: nothing new to call; `FileEntry.away: 'missing'`.

**Decisions:**
- **Gone in a marked folder:** instead of deleting, `markMissing`. The same guards stand before it: unless every folder of the library answers and still lists something, nothing is marked either. The row's item stays, so none of the clean-up statements after it touches the title.
- **A missing file still counts where files are counted,** as a held one does (Task 7): its row goes into the passes as an entry with `away: 'missing'`, and `ctx.kept` is true for it. So *Cars* keeps its id when *Up* beside it is away, a book keeps the numbers of its parts when part 1 is away, and a show that lies in two library folders keeps its place when its folder in the first one is away. All three would change today.
- **Back:** a row that is missing and whose file is there again goes through `sift`, also when size and time are those of the row: with the row's size `{ size: row.size }` counts as announced, with any other `'cannot-ask'`. So the same file is here again in the very scan that finds it, without a second look, and 5,000 of them in one scan. Whole → `clearMissing`; `added_at`, marks and place in lists are untouched, `ctx.newItems` doesn't get it. Not whole → held, the title stays missing.
- **Written over:** a row whose file waits for another reason than `settling` is marked missing.
- **Another file of the title is there and whole:** its missing rows go, in the same transaction. So a title in two places (4K and Full HD) plays from the other and simply has its copy again when that comes back.
- **Folders without the mark** delete as today, in a library with both kinds too, and renamed titles go on as today there. A library or folder that is taken out of Vibe takes its titles along as today.

- [ ] **Step 1: Write the failing tests** (before and after each: `marks()` = id, watched, position, favourite, rating, My List, playlist place, collection, date added)
```ts
test('gone and back: everything is as it was, and nothing is new', async () => {
  const before = marks(); hide('Heat.mkv'); await scan(); assert.ok(item().fileMissing); assert.deepEqual(item().media, []);
  show('Heat.mkv'); await scan(); assert.equal(item().fileMissing, undefined); assert.deepEqual(marks(), before); assert.equal(newEvents.length, 0);   // one scan, no second look
});
```
Also, a test for each row:

| What happens | Expected |
|---|---|
| 5,000 titles go and come back at once | One scan marks, one clears them all; `newEvents` empty |
| Back with half its size | Still missing, one `short` line; complete: cleared after 30 s, `marks()` as before |
| Written over by a larger `.ts` file that stops half way, above the old size | Missing, `cantTell`, and not taken in after 30 minutes or a day |
| Written over by a new version, half there | Missing at once; whole: it plays, `marks()` as before, no notice |
| Old file gone, a scan, an hour later the new one under another name in the same folder | One title all the time, its missing row gone, `marks()` as before |
| `Pixar/Cars.mkv` and `Pixar/Up.mkv`, *Up* goes; `Marvel/` the same with years | *Cars* keeps its id and name; both are back: as before |
| A book of three files, `01` goes; part 3 of 5 goes | The others keep id, number, title and cover |
| A show in two marked folders, the folder in the first goes | One show, the second folder's episodes with the same ids |
| One of two copies goes, then comes back | Never `fileMissing`; one copy, then two |
| The folder is empty, or doesn't answer | Nothing marked, nothing removed |
| A folder without the mark, also beside a marked one in the same library | Gone at the next scan (the positive control) |
| Every episode of a show goes | Show, seasons and episodes stay, all three `fileMissing` |
| A song, a whole album, an audio book of 12 files, a photo, a home video, a trailer beside a film | The same: kept and back |
- [ ] **Steps 2 to 5**, also `scan-offline-roots`, `movie-folder-dots`, `changed-file`, `held-files`. **Room:** "an upgrade is on its way" becomes another reason to mark instead of delete, at the same place.

### Task 12: Found again under another name or in another folder (1.3, *How*)

**Files:**
- Create: `S/reunite.ts`
- Modify: `S/scanner.ts` (`doScan`, after `enrichLibrary` and before `library.new`; `carryOver` exported; `upsertMedia` and the other places that make a media row set `first_read_at`)
- Test: `T/missing-renamed.test.ts`

**Interfaces:**
- Consumes: Tasks 10, 11; `carryOver(pairs)` with `ITEM_ROWS`.
- Produces: `export const REUNITE = { newForMs: 7 * 24 * 60 * 60_000 }` *(start)*; `export function reunite(libraryId: string, newItems: string[], now?: number): string[]` (the new items that were returns: they are taken off the news).

**Decisions:** Today's match (`carryOverMovedFiles`) sees only files of one and the same scan. A sync brings the new folder and takes the old one away minutes apart, in either order, and each is a scan of one folder. So after **every** scan of a library with a marked folder, and only while `anyMissing()`, `reunite` compares over the whole library, in both directions: each missing title with those that are here, wherever they lie in it.
- **Who matches,** the first rule that fits: the same file (size, and time or name); the same TMDB or TVDB number for films and shows, then episodes by season and number, and what hangs on the show itself once none of the old one's episodes is here; a song with the same disc and track number in the same album; a part with the same number in the same book.
- **Only a title that is new here:** its file was first read within `newForMs`. And only one to one: two candidates on either side change nothing.
- **What moves:** `ITEM_ROWS`, and the date added. The old row and its title go in the same transaction, so no grey twin stays. What the new title has already stays with it, as today.
- When the new one came first, its notice has gone out already; that isn't taken back. When the old one went first, there is none.
- No number and no same file: the old one keeps its 7 days beside the new one (point 17).

- [ ] **Step 1: Write the failing tests**
```ts
for (const order of ['old goes first', 'new comes first']) test(`a folder renamed, each half a scan of its own: ${order}`, async () => {
  const before = marks('Heat'); await inOrder(order, () => scanPart('Heat (1995)'), () => scanPart('Heat (1995) [tmdbid-949]'));
  assert.equal(titles().length, 1); assert.deepEqual(marks('Heat'), { ...before, id: id('Heat') }); assert.equal(newEvents.length, order === 'old goes first' ? 0 : 1);
});
```
Also, each in both orders with partial scans:

| What happens | Expected |
|---|---|
| Folder renamed and another file in it, same TMDB number | One title, `marks()` moved |
| A show's folder is renamed and its ten episodes come one by one while the old ones go one by one | Each episode's marks move with it, the show's own at the last one; one show in the end |
| A song, and a book's part, under another name and with another size | Moved; the album, or book, has as many as before |
| Two missing films with that number, or two new ones | Nothing moves, both keep their days |
| Two copies of a film have stood in the library for a year as two titles, one goes | It stays grey for its days, the other's marks are its own |
| A home video under another name and with another size | The old one grey, the new one new |
| A folder without the mark | As today (`scanner-renames`) |
- [ ] **Steps 2 to 5**, also `scanner-renames`, `missing-files`. **Room:** release 2 knows from the app which file replaced which; that pair goes in as the first rule.

### Task 13: The seven days and *Remove now* (1.3)

**Files:**
- Modify: `S/missing.ts`, `S/scanner.ts` (`doScan`), `S/watcher.ts` (`pollOnce`), `server/src/index.ts`, `R/library.ts`
- Test: `T/missing-days.test.ts`

**Interfaces:**
- Produces:
```ts
export function lookedAt(folder: string, answered: boolean, now?: number): void;      // told by every scan and poll; in memory only
/** Why the days of this title's file stand still, or null. */
export function standsStill(row: { item_id: string; path: string }, now?: number): { folder: string } | 'newFile' | null;
export function countMissing(now?: number): { libraryId: string; folder: string }[];   // every MISSING.countEveryMs; gives the top folders whose time is up, to be scanned
export function timeIsUp(libraryId: string): string[];                                // media ids, asked by doScan
export function removeMissing(itemId: string): number;
```
- Route, admins only: `POST /items/:id/remove-missing` → `{ removed: number }`; 409 `file_is_here` if a file of it is here. A show, season, album, artist or book removes only what is missing in it.

**Decisions:** `missing_counted` grows by the time since the last count, never by more than two intervals and never backwards: a server that was off, or a PC that slept, counts nothing for it, and neither does a clock that is put right. It grows only while the last look at that folder answered and isn't older than 24 h. **Answered** means that it lists something, or that the library has no file recorded there: an empty folder is what an unplugged drive leaves behind, and the same rule stands before every removal today (`rootLists`); polls keep to it too.
**While a part of the new file is here the days stand still:** a file that waits at the missing one's path, or in the title's own folder (for an episode: with the same season and number), gives `'newFile'`. Else a title could go with its marks while its new version waits for a button.
Nothing is removed by the clock. When `missing_counted` reaches 7 days, `countMissing` has that title's top folder scanned, and the scan that sees the file gone once more removes it; so it also goes where *Scan libraries* is set to never, and never while the folder doesn't answer. After a start with `anyMissing()` every marked folder is scanned once: an older version, or nobody, may have been running.
The mark switched off: rows already missing go on counting. `removesAt` = now + what is left, or null while the days stand still; then `waitsFor` says why. *Remove now* deletes nothing on a disk, and is one line in Activity. If the file comes back later, it is a new title.

- [ ] **Step 1: Write the failing tests**
```ts
test('the server was off for ten days', async () => { const at = removesAt(); tickWithoutRunning(10 * D); start(); await scan(); assert.ok(item()); assert.equal(removesAt() - at, 10 * D); });
```
Also, a test for each row:

| What happens | Expected |
|---|---|
| 6 days 23 h counted, a scan; then 7 days | Kept; before the next scan still there, after it gone |
| After 3 counted days the folder can't be read for 14 days; then it answers and one of two files is there | `removesAt` null and `waitsFor` the folder; then one title is back, the other has 4 days left |
| Nobody has looked there for 25 h (disk-friendly, a sleeping disk) | Counts nothing from the 24th hour on |
| The drive is unplugged for 10 days after 3 counted ones, an empty folder in its place, seen by polls alone | Nothing counted; 4 days left |
| Beside a missing film a `.ts` waits with `cantTell`; 20 days later *Use it as it is*. The same with one written over in place | `removesAt` null, `waitsFor: 'newFile'`; then the same title, `marks()` as before |
| The same, but the waiting file is deleted | The days go on from where they stood |
| The days are up and *Scan libraries* is set to never | Scanned once, gone. The folder doesn't answer just then: stays |
| The mark is taken off on day 2, then a second film goes | The first goes after its 7 days, the second at the next scan |
| *Remove now* on a show with 3 of 10 episodes missing | `{ removed: 3 }`, the show stays; on a film whose file is here 409 `file_is_here`; for a viewer 403 |
- [ ] **Steps 2 to 5.** **Room:** `standsStill` is where a place that isn't connected, an upgrade on its way and overdue files come in.

### Task 14: Playing and everything that sends a file (1.3, *Who has to know*)

**Files:**
- Modify: `S/playedMedia.ts` (`playedMedia`), `S/playback.ts` (`planPlayback`, `chooseCopy`, `catchUp`, `refreshProbes`, `planCache`), `R/playback.ts` (`serveDirect`, `GET /stream/download/:itemId`), `R/streaming.ts` (`assertMedia`), `R/pair.ts` (`fileOnTv`), `R/renderers.ts` (`deviceStream`), `S/renderers/index.ts` (`mediaRowFor`, `playOnRenderer`: its queue, 564), `R/dlna.ts` (`/dlna/stream`, `/dlna/subtitle`), `R/extras.ts` (`GET /items/:id/intros`), `R/karaoke.ts` (`stems/prepare`, `stems/source`), `R/dj.ts` (`/dj/transitions`, `/dj/transition-preview`), `S/subtitles.ts` (`mediaRow`), `S/jellyfin/subtitles.ts` (`subtitleTrackEvents`), `R/jellyfin/playback.ts` (`subtitle`), `S/autosync.ts` (`autoSync`), `S/storage/storage.ts` (`onPlaybackStart`), the texts `server.playback.fileMissing…` in `shared/src/locales`
- Test: `T/missing-play.test.ts`, `T/roku.test.ts`

**Interfaces:**
- Produces, in `S/missing.ts`: `export function fileMissingError(itemId: string, user: User | null): HttpError` (422, code `file_missing`).

**Decisions:** Each picks among files that are here. If there is none: one error, its message in the viewer's language (`userT`): "This film's file isn't here at the moment. It was last here {when}.", with "episode", "song", "book" and "video" as texts of their own, `{when}` in words ("yesterday at 21:10"). Installed apps and the Roku show the message of an error already, so all get the sentence. An installed phone app that plays an album stops at a missing song with that sentence instead of going on (its `startStream`); the new one doesn't come to it (Task 22), and the release notes say it. An audio book ends before a missing part, and the part behind the gap can be started by hand. A running film whose file goes stops as today; *Continue* afterwards gives the sentence. `shows`: pictures for jumping (`/trickplay/:mediaId`, `GET` of a paired TV's), chapters, what a smart home says is playing (`mediaInfo`) and `/internal/remote-media`, which never has a file on a disk.

- [ ] **Step 1: Write the failing tests**
```ts
test('Play, its preparation, a download, Play To, DLNA, a paired TV: one sentence, in the viewer\'s language', async () => { for (const start of STARTS) { const e = await start(movie, french); assert.equal(e.code, 'file_missing'); assert.match(e.message, /^Le fichier de ce film n'est pas là pour le moment/); } });
```
Also: with two copies, one of them missing, the other one plays, also when the app names the missing one. A film stopped at 41:07 whose file goes and comes back goes on at 41:07. An album with one missing song sent to a speaker: the others in order; a book of five with part 3 missing: 1 and 2, then the sentence; part 4 started by hand plays. The answer's status is 422, its body has `error` and `code` as for a file that can't be read.
- [ ] **Steps 2 to 5**, also `file-choice-play`, `changed-file`, `renderers`, `streaming`; the list's `todo 14` are gone.

### Task 15: What suggests something to watch (1.3)

**Files:**
- Modify: `S/items.ts` (`nextItem`, `nextUp`, `continueWatching`, `spotlightItems`, `similarItems`, `queryItems` for `sort=random`: songs always, films and shows only with a `limit` up to 50, `buildHomeRows`), `S/recommend.ts` (its caches ask `missingVersion`; `loadRows`, `becauseSeed`, `candidatesByFeatures`, `visibleIds`, `recommendedIds`, `similarIds`, `chartScores`), `S/decide/common.ts` (`filterSql`), `S/decide/match.ts` (`pool`, `resultFor`), `S/decide/roulette.ts` (`candidates`, `chooseEpisode`), `S/mdblist.ts` (`loadList`), `S/ask/search.ts` (`candidates`, when something to watch is asked for; a search by name shows it, and `findLikeItem` may start from it), `S/recap.ts` (`getRecap`), `S/smartDownloads.ts` (`nextUnwatched`, `listRules`), `S/musicVideos.ts` (`musicVideoForTrack`), `R/extras.ts` (`/smart` with random order, `/items/:id/intros`), `S/sources.ts` (`catalogRows`)
- Test: `T/missing-rows.test.ts`

**Decisions:** `nextItem` by kind:
| After or within | The one it would name is missing |
|---|---|
| A show or season | `null`, also when it is the episode that was begun: the show waits, and isn't in Next Up |
| An episode, a part of a book, a book | `null`: nothing starts by itself. What lies behind the gap can be started by hand |
| A song | The next song that is here |

*Smart downloads:* missing episodes are left out of what is to be fetched, and the show waits as above; an episode that the phone already has is never named as gone because the server's file is missing. Library pages, search by name, My List, collections, playlists, calendars (`S/calendar.ts`), counts and watched marks are `shows`. Random: lists of songs (Shuffle all, the car, *Random* in a music library) leave missing ones out whatever the `limit`, and pages with one `seed` go on fitting together; the rows of films that ask for up to 50 (Home, the TV's idle pictures) leave them out; a library page (60 at a time) shows all.

- [ ] **Step 1: Write the failing tests:** one table of calls, run with the library of `helpers/missing-library.ts`, once with nothing missing (each call returns the title: the positive control) and once missing (none does); then the same list of `shows` calls, which return it both times with `fileMissing`. And:
```ts
test('the next episode is missing: the show waits, it doesn\'t skip the story', () => { setMissing(s1e4); assert.equal(nextItem(user, show), null); assert.ok(!ids(nextUp(user)).includes(s1e5)); back(s1e4); assert.equal(nextItem(user, show)!.id, s1e4); });
```
Also: the episode that was begun goes missing: `nextItem(show)` is null; a song's next one skips the gap; a book's doesn't. `nextUnwatched` with episode 4 of 1–6 missing, 2 and 3 on the phone: nothing of it gone, 4 not in `want`. `sort=random&type=track&limit=200`, twice with one `seed` and two pages: no missing song, none twice. The last missing episode of a show that was watched to the end brings nothing new into Next Up. My List, a collection's members and a library's count are the same before and after.
- [ ] **Steps 2 to 5**, also `home-rows`, `library-queries`, `smart-downloads`, `decide`, `ask`.

### Task 16: Music, radio, the DJ and queues (1.3)

**Files:**
- Modify: `S/music/allowed.ts` (`compute`), `S/music/featureMap.ts` (`HAS_MEDIA`, `SQL`, `PAGE_SQL`, `refreshFeatureMap`), `S/dj/session.ts` (`baseWhere`), `S/dj/mix.ts` (`sourceWhere`, `seedPool`, `idsCandidates`, `similarSongs`, `buildMix`, `orderTracks`), `S/dj/rules.ts` (`ruleSetWhere`), `S/dj/ai.ts` (`findSeed`, `libraryGenres`), `S/music/madeForYou.ts` (`addedSince`, `recentReleases`), `S/music/fresh.ts` (`freshTracks`), `S/music/publish.ts` (`publishGenerated`), `S/items.ts` (`playlistTrackIds`), `S/listenbrainz.ts` (`matchToLibrary`), `S/missing.ts` (tells the map's `invalidate`, by song, and the gate's `invalidateAllowed`)
- Test: `T/missing-music.test.ts`

**Decisions:** `allowed.ts` is the gate that most of it goes through; the others are checked against it. A song that is missing leaves the map of sounds without being analysed anew when it is back: its rows in `track_analysis` and `track_sound` stay. `playlistTrackIds` names only songs that are here (phones fetch playlists by it and would try the missing ones); the playlist itself shows all. `shows`: likes, charts of what was heard, covers, `ROW_SQL` (matching an imported playlist), `libraryMatch` (recognising a song) and `ownedReleaseGroups` with `releasesOf` (an album that is away for a day isn't offered as a new release).

- [ ] **Step 1: Write the failing tests:** radio from a song, from an artist, Made for You, Your DJ, a mix, Endless: never the missing song in 200 picks, and always among them once it is back; `playlistTrackIds` without it while the playlist has the same count as before; in a library of 30,000 songs marking 1,000 missing takes below 200 ms and changes the map in place; above the 5 % at which the map rebuilds itself today (`REBUILD_SHARE`), one rebuild and not one per song (L40). ListenBrainz's weekly list names the copy that is here, and leaves a song out that is only missing.
- [ ] **Steps 2 to 5**, also `feature-map`, `feature-map-hooks`, `dj-coverage`, `radio-*`.

### Task 17: What is new (1.3)

**Files:**
- Modify: `S/items.ts` (`recentlyAdded`), `S/discoverPlus.ts` (`recentlyAdded`), `S/smarthome/nowplaying.ts` (`recentlyAdded`), `S/notifications.ts` (`notifyNewEpisodes`, `notifyNewContent`), `S/webhooks.ts` (`initWebhooks`), `S/music/madeForYouView.ts` (`newReleaseSummary`), `S/musicVideos.ts` (`recentMusicVideos`), `R/pair.ts` (59, 62, 85: what a phone may start on a TV)
- Test: `T/missing-rows.test.ts`, `T/missing-files.test.ts`

**Decisions:** A show stands in Recently Added by its newest episode that is here. Back in the library a title stands there where its old date puts it. Between a scan and its notices a file can go: the notice looks once more.

- [ ] **Step 1: Write the failing tests:** not in any of the three rows, nor among the newest music videos or the phone's *Play on TV*, while missing; back at the same place, no notice, no webhook `library.new`, no Home Assistant event in either direction.
- [ ] **Steps 2 to 5.**

### Task 18: Requests and Discover (1.3, the row in bold)

**Files:**
- Modify: `S/requests.ts` (`findAvailable`, `libraryEpisodes`, `showItemFor`, `tvInfo`, `decorate`, `discoverArr`, `createRequest`, `recentlyRequested`, `checkAvailability`), `S/music/charts.ts` (`albumStatus`, `chartMissing`), `S/arr/dashboard.ts` (`itemRow` stays), `shared/src/types.ts` (`DiscoverResult`), `W/components/DiscoverCards.tsx`, `W/pages/Discover.tsx`, `M/src/components/Requests.tsx` (`discoverBadge`, `RequestSheet`), locales
- Test: `T/missing-requests.test.ts`, `T/requests-seerr.test.ts`

**Interfaces:**
- Produces: `DiscoverResult.missingSince?: string` (only for titles the viewer may see), `missingLine(since: string, now: Date, t: Translate): string` in `shared/src/fileMissing.ts` (used again in Task 21).

**Decisions:** `findAvailable` answers with a title only if it is here, and `availableItemId` is null for a missing one, so an old app offers *Request* too. `missingSince` brings "Was in the library until yesterday; its file is missing just now." A season is `available` by today's rule (as many episodes as it has, `tvInfo`), with the only change that missing ones don't count. `createRequest` refuses only what is here (409 as today). A request that waits is never *available* because of a missing title, and becomes so when the file is back: a scan that cleared one calls `checkAvailability`, since there is no `library.new` to do it. "Requests: *available*" from before stays.

- [ ] **Step 1: Write the failing tests**
```ts
test('a season whose files are missing isn\'t available, and can be asked for', async () => { setMissing(season2); assert.equal((await tvInfo(id, user)).seasons[1].status, 'missing'); const r = await createRequest(user, { mediaType: 'show', tmdbId: id, seasons: [2] }); checkAvailability(); assert.notEqual(status(r.id), 'available'); back(season2); checkAvailability(); assert.equal(status(r.id), 'available'); });
```
Also: Discover gives `missingSince` to somebody who may see the library and neither that nor an item id to somebody who may not. A request that was *available* before the file went still is. A film with one of its two copies here is available. `missingLine` in five languages, for an hour ago, yesterday and last week.
- [ ] **Steps 2 to 5**, also `arr`, the web's and the app's Discover tests. **Room:** release 2 adds "on its way" beside `missingSince`.

### Task 19: Quality marks, sizes, and work on files (1.3)

**Files:**
- Modify, *reads files that are here:* `S/items.ts` (`SELECT_COLS`'s `q_media`, `getItem`), `S/smart.ts` (`ruleSql`), `S/ask/search.ts` (`RT`, `buildWhere`), `S/damaged.ts` (`findUnreadable`, `deleteDamaged`, `listDamaged` names it as missing), `S/introdetect.ts` (`detectSeason`, `detectAll`), `S/trickplay.ts` (`generateMissing`), `S/hdrBackfill.ts` (`backfillVideoRanges`, `refreshVideoRange`), `S/fallbackArt.ts` (`fillFallbackArt`), `S/audio.ts` (`refreshAudioStreams`), `S/autosubs/queue.ts` (`enqueueMissing`, `processJob`), `S/subocr/queue.ts` (`enqueueMissingOcr`, `processOcrJob`, `runOcrQueue`), `S/subtitleProviders/index.ts` (`autoDownload`), `S/subtitleProviders/storage.ts` (`saveSubtitle`, `refreshMediaSubs`, `refreshSharedSubs`), `S/lyrics.ts` (`getLyrics`, `hasLocalLyrics`, `saveEdit`), `S/dj/analysis.ts` (`pendingSql`, `analyseTrack`, `analysisFailed`, `analysisStale`, `analysisStatus`, `newTracksPending`), `S/dj/soundAnalysis.ts` (`PENDING_SQL`, `analyseSound`, `soundStatus`), `S/music/acoustid.ts` (`identifyTrack`, `identifyUnidentified`), `S/music/recognise.ts` (`tagTracks`, `recognitionStatus`), `S/metadata/providers/audnexus.ts` (`asinFromTags`), `S/tasks.ts` (`DEFS`, 206), `S/scanner.ts` (`itemDuration`), `S/diagnostics.ts` (`libraryInfo`: how many are missing and held, no titles)
- *Must keep what belongs to a missing title,* `same`: `S/tasks.ts` (`pruneSubtitleCache` and the other cleaners), `S/trakt.ts` (`durationOf`), `S/skipSegments.ts` (`markersWithCrowd`, `submitMarker`), `S/import/common.ts`, `S/watcher.ts` (`lookAgain`), `S/dvr.ts` (`saveRecording`, `deleteRecordingFiles`), `S/podcasts.ts` (`syncFeed`, `downloadNew`), `S/livetv/livetv.ts` (`ensureIptvDetails`), `S/subtitleProviders/storage.ts` (`deleteDownloadedSubtitle`), `S/scanner.ts` (`refreshLocalMetadata`, `applyDateAdded`, `scan…`), `UNKNOWN_DURATION_RETRY` in `server/src/db.ts`
- Test: `T/missing-work.test.ts`

**Decisions:** Work skipped isn't marked as done (L32): it is taken up when the file is back. A job already in a queue whose file goes ends without an error line and waits for the next round. `deleteDamaged` leaves a missing title alone and says "Its file isn't here at the moment". An analysis that a title already has is neither thrown away nor repeated.

- [ ] **Step 1: Write the failing tests:** for each kind of work, by one table: with the file here it is picked up (positive control), missing it isn't, back it is; no probe is started for a missing path (`probe` counted); the cleaners run over a missing title and its trick pictures, subtitles, stems and analysis are still there; counts in Admin → *damaged*, *sound analysis* and *subtitles* don't include it.
- [ ] **Steps 2 to 5**, also `damaged`, `intro-detect`, `dj-analysis`, `subtitle-*`, `auto-subtitles`.

### Task 20: Jellyfin and Subsonic apps, and DLNA (1.3)

**Files:**
- Modify: `S/items.ts` (`accessClause`, `genres`, `reorderPlaylist`), `S/missing.ts` (`hereOnly`), `R/jellyfin/router.ts` (160–178), `R/jellyfin/playlists.ts` (`visibleOrder`, its edits), `S/jellyfin/query.ts` (`scopeWhere`, `filterValues`, `visibleStudios`, `visibleCollections`, `hasVisibleCollection`, `withVisibleMember`, `hasVisiblePlaylist`, `itemsQuery`), `S/jellyfin/dto/item.ts` (`resolveItemGuid`), `S/jellyfin/dto/trickplay.ts` (`mediaIdsByItem`), `R/subsonic.ts` (`handle`, `createPlaylist`, `updatePlaylist`, `songOf`, `songsOf`), `S/dlna.ts` (`dlnaUser`, `itemXml`, `systemUpdateId`)
- Test: `T/missing-jellyfin.test.ts`, `T/subsonic-lists.test.ts`, `T/dlna-update-id.test.ts`

**Interfaces:**
- Produces, in `S/missing.ts`:
```ts
/** The same user, for whom titles without a file don't exist. The sign is a symbol, so it goes along with a copy and never into an answer. */
export function hereOnly(user: User): User;
export function isHereOnly(user: User): boolean;
```

**Decisions:** **The wish goes with the viewer, not with each call.** About fifty places in these three ask for titles, through a dozen functions. `hereOnly` is put on the user once, at the entrance of each of the three, and `accessClause` adds `titleHere(alias)` for such a user; so every list, total, letter, filter and page goes by it, and a place that is added later does too. What *writes* by id (watched marks, positions, favourites, ratings) takes the plain user, `auth.user` before the sign: an app that sends late loses nothing.
Left out of every list, its total, its letters and filters, of shows whose episodes are all missing, and of playlists; by its id it is a 404. Counts of a show are those of its episodes that are here. `genres` is kept by `missingVersion` too.
**Playlists are edited by place, and the app counts only what it sees.** So the list shown and the list edited are both the ones without missing songs, and a missing one keeps its place behind the song that it stood behind: moving, adding at a place, removing by number and Subsonic's "replace the whole list" neither drop it nor send it to the end. `reorderPlaylist` does so for a `hereOnly` user; for others it stays as it is.
**DLNA** has no word for it either: left out, `TotalMatches` fits, and `SystemUpdateID` takes `missingVersion` in, so a TV asks again when a file goes or comes.

- [ ] **Step 1: Write the failing tests:** every list route of Jellyfin and Subsonic and every container of DLNA, with one title of each kind missing: left out, totals one less, next page complete (no gap, no double); `POST /UserPlayedItems/{id}` while missing, back: played; Subsonic `getAlbum`, `getPlaylist`, `getRandomSongs`, `search3`, `stream` (error 70). A genre that only the missing film has is gone, and there again once it is back. And:
```ts
test('a playlist A, B (missing), C, D in a Jellyfin and a Subsonic app', async () => {
  await jfMove(D, 0); assert.deepEqual(members(), [D, A, B, C]); await subsonicRemove(2); assert.deepEqual(members(), [D, A, B]);   // number 2 of D, A, C
  await subsonicReplace([A, D]); assert.deepEqual(members(), [A, B, D]); back(B); assert.deepEqual(await shown(), [A, B, D]);
});
```
- [ ] **Steps 2 to 5**, all `jellyfin-*`, `subsonic-*` and `dlna*`. The list has no `todo` left, and its test now refuses one.

### Task 21: The title's page and posters on the web (1.3, *What people see*)

**Files:**
- Create: `W/components/FileMissing.tsx`; `shared/src/fileMissing.ts` exists since Task 18
- Modify: `W/pages/ItemDetail.tsx` (Play at 1003, `EpisodeList` 185, lists of songs), `W/components/Cards.tsx` (`PosterCard`, `LandscapeCard`, `RankedCard`), `W/components/Peek.tsx`, `W/components/PeekCard.tsx`, `W/pages/Containers.tsx`, `W/pages/MyList.tsx`, where a music queue is made (`playQueue` and who calls it), `W/player/warmupCore.ts` (75), `W/api/endpoints.ts`, `W/utils/serverText.ts`, `W/styles/*`, locales
- Test: `web/test/fileMissing.test.ts`, `web/test/warmup.test.ts`, `scripts/e2e-smoke.cjs`

**Interfaces:**
- Produces, in `shared/src/fileMissing.ts`: `missingText(item: Pick<Item, 'type' | 'fileMissing'>, now: Date, locale: string, t: Translate): { first: string; second: string | null }` and `canPlay(item: Pick<Item, 'fileMissing'>): boolean`.

**Decisions:** Under the title the spec's two lines, the second for admins: "If it doesn't come back, Vibe removes the title on 9 January." or "It stays here until {folder} can be read again." or "It stays here until the new file is complete.", all with *Remove now*, which asks first: "Remove {title} from the library? Its watched marks go too. No file is deleted." *Play* stays in its place, greyed, `aria-disabled` with the first line as its description, so a remote can reach it and hear why. Trailer, My List, rating and marks go on working. Posters of missing titles are at 45 % with the title at full strength; the small cloud mark with "Its file isn't here at the moment" is for admins. An episode says the first sentence in its row. Song rows are greyed, and every queue leaves them out.

- [ ] **Step 1: Write the failing tests**
```ts
test('the two lines', () => { assert.deepEqual(missingText(heat({ since: YESTERDAY_2110, removesAt: '2027-01-09T21:10:00Z' }), NOW, 'en', t), { first: "This film's file isn't here at the moment. It was last here yesterday at 21:10.", second: "If it doesn't come back, Vibe removes the title on 9 January." }); assert.equal(missingText(heat({ since }), NOW, 'en', t).second, null); });
```
Also: both lines in five languages for a film, an episode, a song, a book and a video, and with both kinds of `waitsFor`. A queue of 10 songs, 3 of them missing, started at the fifth: 7 songs, starting with the one that was pressed, or the next that is here. `warmupCore` asks for nothing when `fileMissing` is set.
The browser test: a film goes, its poster is grey, Play can't be pressed, *Remove now*, it is gone. At 360 px, in TV mode with arrow keys.
- [ ] **Steps 2 to 5.**

### Task 22: The phone and TV app, and the Roku (1.3)

**Files:**
- Create: `M/src/components/FileMissing.tsx`
- Modify: `M/src/screens/detail/{VideoDetail,ShowDetail,MusicDetail,CollectionDetail}.tsx`, `M/src/components/MediaCard.tsx`, `M/src/state/music.tsx` (`playQueue`), `M/src/state/downloads.tsx`, `M/src/state/smartDownloads.ts`, `M/src/car/tree.ts`, `M/src/player/watchNextEntries.ts`, `M/src/api/types.ts` (synced), `apps/roku/components/screens/{DetailScreen.brs,DetailScreen.xml}`, `apps/roku/components/items/{PosterItem,EpisodeItem}.brs`, `apps/roku/build.mjs` (the keys it packs), locales
- Test: `M/tests/file-missing.test.mjs`, `M/tests/smart-downloads.test.mjs`, `T/roku.test.ts`

**Decisions:** As on the web, with `missingText` and `canPlay`. **What is on the phone plays:** a title that was downloaded isn't greyed there and starts from the phone, whatever the server says; a download that is running when the file goes waits and goes on when it is back, instead of failing. New downloads aren't offered. On a TV the focus starts on Play although it is greyed, and OK shows the sentence. The Roku greys the poster and, pressing Play, shows the first sentence without opening the player; its older channel gets it as the error. The launchers of TVs (Watch Next, Top Shelf) and the car don't get missing titles. Samsung, LG and VIDAA run the web app.
**The app that is installed today** is tried against the new server too (its last released version, by hand or in an emulator): a missing film, an album with a missing song, a playlist, a download. What it does goes into the release notes as it is; expected is the sentence, and that an album stops there.

- [ ] **Step 1: Write the failing tests:** `canPlay` with and without a local file; a queue with three missing songs plays the rest in order, without an error; `watchNextEntries` and the car's tree without it; for the Roku the texts of its source (`roku.test.ts`'s way): `fileMissing` is asked before `navigate("PlayerScreen"`, and the keys are packed.
- [ ] **Steps 2 to 5**; the Roku builds.

### Task 23: What it costs, going back to 1.0.69, and the switch goes on

**Files:**
- Create: `T/back-to-before.test.ts`, `scripts/perf/many-files.mjs` (makes 100,000 small files that the scanner takes for films, in a folder given by `--dir`, and times a scan that finds nothing new, with the mark and without)
- Modify: `S/filled.ts` (`FILLED_IS_OUT = true`), `scripts/perf/run.mjs` (Jellyfin's "all films", Next Up, random), `docs/PERFORMANCE.md`, tests that expected it asleep

**Going back, what has to hold** (The test uses 1.0.69's own statements on such a database, since GitHub's checkout has no tags. The real 1.0.69, built from its tag into the scratch folder, is run once by hand on the same database, and the result goes into the pull request):
| What | At 1.0.69 |
|---|---|
| A title whose file is missing | Shown as an ordinary one until its next scan, then gone, as that version does it. The release notes say: bring the files back first. Forward again, before such a scan: every marked folder is scanned once at the start |
| A half file in a marked folder | Taken in at its next scan, as it always did. Forward again it is a changed file and is asked |
| A missing file that came back there, and its row | Plays. `missing_since` is still set; forward again the first scan clears it, and `missing_counted` with it |
| `filled`, `held_files`, `titles_without_file`, `sent_to` | Not read. They are there again after the next update; the last table is worked out anew at every start |
| Saving a library or the list of apps there | Marks, message addresses and defaults stay, since they lie in columns and rows that version doesn't write |
| An app set up with its own message address | Gets a 401 there until *Update webhook*; imports are found by watching meanwhile. The release notes say: press *Update webhook* after going back |

- [ ] **Step 1: Cost.** `npm run perf -- --label=after-missing --scale=1.25`, with nothing missing and again with 200 and 10,000. Expected against Task 2's run: with nothing missing no endpoint above the noise (15 %) and the same number of statements; with 200 at most 10 ms more anywhere. `many-files.mjs`: with the mark at most 10 % longer than without. If not, mend it here. The numbers go into `docs/PERFORMANCE.md`.
- [ ] **Step 2: Going back.** The test for the table above, each row with an assertion; forward again, the title that stayed has all its marks.
- [ ] **Step 3: Switch on,** turn the sleeping tests round, whole suites of server, web, phone app; the browser test. By hand in a browser: mark a folder, take a film away, bring it back.
- [ ] **Step 4:** Commit.

## 1d. Two apps of one kind

Nothing here depends on 1b and 1c. Each task can be released by itself.

### Task 24: Each app has its own message address (1.4)

**Files:**
- Create: `S/arr/hookTokens.ts`
- Modify: `S/arr/webhook.ts` (`tokenMatches`, `webhookInfo`, `regenerateWebhookToken`, `handleWebhook`, `hookState`, `webhookStatus`, `connectWebhook`), `R/arr.ts` (19–50), `S/settings.ts` (`normaliseArr`: fields a list leaves out stay as they are), `shared/src/types.ts` (`ArrWebhookInfo`), `W/admin/ArrSettings.tsx`, `M/src/admin/settings/Arr.tsx`, locales
- Test: `T/arr-two.test.ts`, `T/arr.test.ts`

**Interfaces:**
- Produces:
```ts
// S/arr/hookTokens.ts, in the row `arrWebhookTokens` { [instanceId]: token }
export function tokenOf(instanceId: string): string;                                   // made when first asked for
export function whoSpeaks(token: string): { instance: ArrInstance } | 'shared' | null;  // compared in constant time, all of them
export function renewTokens(): void;                                                    // New URL
// S/arr/webhook.ts
export function handleWebhook(p: any, from?: ArrInstance): WebhookResult;
// shared/src/types.ts, ArrWebhookInfo: apps?: { id: string; path: string; url: string | null }[]
```

**Decisions:** With `from` the sender isn't guessed, and only its path mappings are used. The shared address works for ever. Tokens appear only in `GET /arr/webhook` and nowhere in the settings' answer, the log or the diagnostics file; `app.ts:45` already hides that part of an address. An app that was deleted speaks to nobody (401), and its token goes at the next writing.
`connectWebhook` takes an address that ends in the shared path (older pages) or in the app's own, and always writes the app's own. `hookState`: the own address is *connected*; the shared one is *connected* while the app is the only enabled one of its kind and *outdated* ("It uses the address that all apps share") with two; 4K ones count here, since they send messages too. *New URL* renews them all, and says that every app then needs *Update webhook*. The steps by hand show an app's own address when there are two of its kind. Nothing is changed in an app by itself.

- [ ] **Step 1: Write the failing tests** (two pretend Radarrs, both named "Radarr" in themselves, with mappings `/data → roots.a` and `/data → roots.b`)
```ts
test('two Radarrs with the same paths inside: each scans its own library', () => { assert.deepEqual(post(tokenOf('a'), imported('/data/Heat')).libraries, ['A']); assert.deepEqual(post(tokenOf('b'), imported('/data/Heat')).libraries, ['B']); });
test('the shared address goes on working', () => assert.equal(post(webhookToken(), imported('/data/Heat')).status, 200));
test('one app on the shared address is connected, two need updating', async () => { assert.equal((await status([a]))[0].state, 'connected'); assert.deepEqual((await status([a, b])).map((s) => s.state), ['outdated', 'outdated']); });
test('an older page connects with the shared address, the app gets its own', async () => { await connectWebhook('a', base + webhookInfo().path); assert.ok(saved('a').endsWith(tokenOf('a'))); });
test('no token in settings, log or diagnostics', () => { for (const s of [settingsAnswer, logText, diagnosticsText]) assert.ok(!s.includes(tokenOf('a'))); });
test('a deleted app gets 401, and New URL ends every old address', () => { remove('b'); assert.equal(post(oldB, {}).status, 401); renewTokens(); assert.equal(post(oldA, {}).status, 401); });
```
- [ ] **Steps 2 to 5**, also `arr`, `requests-seerr`. **Room:** `placeId` is one more field that a list may leave out; for an app in another place `from` is known from the line it came over.

### Task 25: Where requests go, and which apps took them (1.4)

**Files:**
- Create: `S/arr/targets.ts`
- Modify: `server/src/db.ts` (migration: `ALTER TABLE media_requests ADD COLUMN sent_to TEXT`), `S/arr/client.ts` (`instanceFor`), `S/settings.ts` (`arrDefaults`), `S/requests.ts` (`doApprove`, `sendToArr`, `addToRadarr`, `addToSonarr`, `addArtist`, `addAlbum`, `addBook`, `withDownloads`, `removeFromArr`), `shared/src/types.ts` (`ServerSettings`)
- Test: `T/arr-two.test.ts`, `T/requests-seerr.test.ts`

**Interfaces:**
- Produces:
```ts
// shared/src/types.ts
arrDefaults?: Partial<Record<ArrKind, string>>;     // ServerSettings: the app that requests of that kind go to
// S/arr/targets.ts
export type SentTo = Record<string, { state: 'waiting' | 'sent' | 'refused'; at: string; titleId: number | null; error?: string }>;   // by instance id
export function sentTo(row: { sent_to: string | null }): SentTo | null;                  // null: from before, look in all
export function noteSent(requestId: string, instanceId: string, e: SentTo[string]): void;
export function appsOf(row: { sent_to: string | null }, kind: ArrKind): ArrInstance[];   // those that took it and still exist; all enabled ones for null
// addTo…: Promise<number | null>, the title's number in that app
```

**Decisions:** `instanceFor(kind)` gives the default if it exists, is enabled and isn't a 4K one, else the first in the list as today. Saving a default that is none of these drops it. Release 1 never writes `waiting`.
Progress looks only at the queues of `appsOf`; two Radarrs with the same film no longer add up. "Also remove it from Radarr" goes to those, by `titleId` after comparing its TMDB or TVDB number there (a number may have been given anew). If an app that took it was deleted, it is passed over. `sent_to` is written anew each time a request is sent. **Retry** is offered only where it is today, when no app took the request, and it asks the chosen app, or the default as it is at that moment. If one took it and one refused, the status is *processing* with the error, as today. Searching again, from *Downloads* and from a title's page, already names its app (`search(instanceId, …)`, `S/arr/dashboard.ts:204`), so nothing is to be done there.
An app that says "already added" gives no number: the title is then looked up there by its TMDB or TVDB number.
Requests from before keep `null` until they are sent again.

- [ ] **Step 1: Write the failing tests**
```ts
test('the default, until somebody chooses the first', () => { assert.equal(instanceFor('radarr')!.id, 'a'); save({ arrDefaults: { radarr: 'b' } }); assert.equal(instanceFor('radarr')!.id, 'b'); disable('b'); assert.equal(instanceFor('radarr')!.id, 'a'); });
test('a 4K app is no default, and an older page that saves the list keeps the choice', () => { save({ arrDefaults: { radarr: 'uhd' } }); assert.equal(settings().arrDefaults?.radarr, undefined); save({ arrDefaults: { radarr: 'b' } }); save({ arr: listFromOldPage }); assert.equal(settings().arrDefaults!.radarr, 'b'); });
test('progress and removing go to the app that took it', async () => { await approve(r, { arr: { instanceId: 'b' } }); assert.equal(sentTo(row(r))!.b.titleId, 12); assert.equal((await list())[0].download!.instance, 'Radarr B'); await deleteRequest(admin, r, { removeFromArr: true }); assert.deepEqual(deletedIn('a'), []); assert.deepEqual(deletedIn('b'), [12]); });
test('a number that means another film now isn\'t removed', async () => { giveNumberTo('b', 12, 'other film'); await deleteRequest(admin, r, { removeFromArr: true }); assert.deepEqual(deletedIn('b'), []); });
test('a request from before is looked for in all', async () => { old(r); await deleteRequest(admin, r, { removeFromArr: true }); assert.deepEqual([deletedIn('a'), deletedIn('b')], [[7], [12]]); });
test('Retry asks the default of that moment', async () => { refuse('a'); await approve(r); save({ arrDefaults: { radarr: 'b' } }); await retry(r); assert.deepEqual(posts(), { a: 1, b: 1 }); assert.deepEqual(Object.keys(sentTo(row(r))!), ['b']); });
test('already added there: its number is looked up', async () => { has('b', 12, heat); await approve(r, { arr: { instanceId: 'b' } }); assert.equal(sentTo(row(r))!.b.titleId, 12); });
test('one of the two apps is deleted: progress and removing go on with the other', async () => { remove('b'); assert.deepEqual(appsOf(row(r), 'radarr'), []); await list(); });
```
- [ ] **Steps 2 to 5.** **Room:** `waiting` is for an app whose place isn't connected.

### Task 26: Bazarr is asked about the right title (1.4)

**Files:**
- Modify: `S/arr/dashboard.ts` (`bazarrSearch` 283–301)
- Test: `T/arr-two.test.ts`

**Decisions:** A Bazarr belongs to one Radarr and one Sonarr and knows titles by their numbers there, and the same number means another film in the second Radarr. So for each Bazarr and each app that knows the title, Bazarr is first asked for that number (`GET /movies?radarrid[]=12`, `GET /series?seriesid[]=12`; check both names in Bazarr's official source first), and taken only if its answer is the same title: TVDB number for a show, IMDb number for a film, else the same folder name. The first pair that fits gets the search. None: today's message that Bazarr doesn't know it.

- [ ] **Step 1: Write the failing tests**
```ts
test('number 12 is another film in the first Radarr: the right Bazarr search is sent', async () => { await bazarrSearch(heat); assert.deepEqual(bazarrPatches(), ['/movies?radarrid=31&action=search-missing']); });
test('two Bazarrs, one for each Radarr', async () => { await bazarrSearch(heat4k); assert.deepEqual(bazarrPatches(), ['B2 /movies?radarrid=12&action=search-missing']); });
test('no Bazarr knows it: nothing is sent', async () => { await assert.rejects(bazarrSearch(unknown), /Bazarr doesn't know it/); assert.deepEqual(bazarrPatches(), []); });
```
- [ ] **Steps 2 to 5.** **Room:** pairs are formed only within one place.

### Task 27: The lines in Settings, on the web and the phone (1.4)

**Files:**
- Modify: `W/admin/ArrSettings.tsx`, `W/pages/Requests.tsx` (149), `M/src/admin/settings/Arr.tsx`, `M/src/components/RequestReview.tsx` (131), `M/src/api/admin.ts`, `shared/src/locales/*`, `scripts/e2e-smoke.cjs`
- Create: `shared/src/arrDefaults.ts`
- Test: `web/test/arrDefaults.test.ts`, `M/tests/admin-settings.test.mjs`

**Interfaces:**
- Produces: `requestLine(app: ArrInstance, all: ArrInstance[], defaults: ServerSettings['arrDefaults']): 'here' | 'offer' | null`; `defaultApp(kind, all, defaults): ArrInstance | null`, with the server's rule (Task 25).

**Decisions:** With two enabled apps of a kind, 4K ones aside: "Requests go here" as text at one and the button *Send requests here* at the others; else nothing. It is saved with the page, like the rest of the list. The review of a request selects `defaultApp` instead of the first. The phone app shows each app's state ("Connected", "Webhook needs updating") and *Update webhook* as the web does, where today it only shows the address.

- [ ] **Step 1: Write the failing tests:** `requestLine` for one app, two, two and a 4K one, one of two switched off, a default that is gone; the web's and the phone's `defaultApp` against the server's for the same list; browser test: choose, save, load again.
- [ ] **Steps 2 to 5.**

## Finish

### Task 28: Help, What's new and the records

**Files:**
- Modify: `server/help/admin/{admin-libraries,admin-requests,admin-storage}.md`, `server/help/troubleshooting/missing-items.md`, `server/help/requests/requesting.md`, `server/help/whats-new.md`, each with its four translations in `server/help/locales/`; `docs/API.md` ("*arr suite", libraries, items, errors, `held-files`), `docs/DEPLOY.md` (folders filled by a sync program or a mounted drive: what to switch on), `docs/FEATURES.md`, `CODEMAP.md`, `docs/decisions.md`, `docs/backlog.md`
- Test: `T/help.test.ts`, `T/i18n.test.ts`

**Decisions:**
- *Libraries*: what *Filled from another place* does, when to switch it on, that it is never by itself yet, what stands in *Needs attention*, which kinds of files need *Use it as it is* and why (TV recordings, DVD copies, older MP3s: for a folder of music that is full of them it says to leave the mark off for now), and that the mark is for what another program brings, not for Live TV's recordings. *Storage*: 5 minutes. *Missing titles*: "Its file isn't here at the moment", the 7 days, when they stand still, and when they don't (an upgrade whose new file hasn't begun to come), *Remove now*. *Requests, \*arr apps…*: two apps of a kind, *Update webhook*.
- *What's new* begins with whom it concerns: "Do films reach your library by a sync program or a mounted drive? Switch on *Filled from another place* for that folder." Then, for two Radarrs, *Update webhook*. Then what a home with neither sees: nothing. Then what other apps do: Jellyfin, Subsonic and DLNA leave such a title out, and an installed phone app stops an album at a missing song until it is updated.
- **Decisions**, a line each: when a file is whole and that time alone never decides; `missing_since` and its 7 counted days; titles without a file as a table worked out from an index; `hereOnly` on the viewer; the disk's spelling before the message's; `first_read_at`; no triggers; the apps' tokens in a row of their own; and the nineteen points under *Where this plan reads the spec more closely*, as the owner settled them.
- **Backlog**, new: a second copy in `.ts` can't show that it is whole until release 2; what the trials left open.

- [ ] **Step 1: Write the failing tests:** in each language the articles quote the switch, *Needs attention*, *Use it as it is*, *Remove now*, *Send requests here* and *Update webhook* from the catalogue (`help.test.ts`'s way); every new text exists in five languages with the plural forms of each; `whats-new.md` names the new version.
- [ ] **Steps 2 to 5,** English first.

### Task 29: A trial with a folder that really is synced

**Files:**
- Create: `scripts/synced-folder-check.mjs` (starts a built server with its own data folder in a place given by `--dir`, prints `PASS` or `FAIL` with a time for each row, and stops only what it started)

**Decisions:** Real programs, no pretend ones: Syncthing twice on this machine (its release, with its checksum, into a folder of its own), `rsync` with and without `--inplace`, `rclone mount` of a local WebDAV server. Runs here and by hand, not in the normal tests. One that can't be had is named in the report as not tried.

| Row | Expected |
|---|---|
| Syncthing brings a film of 2 GB at 20 MB/s, and a season of ten | Nothing of them before each is whole; then there within 6 minutes without a message from an app; ten episodes, at most one notice every 5 minutes, none twice |
| `rsync --inplace`; a program that reserves the full size and fills it from both ends; the sending side is stopped at 60 % for 40 minutes, then goes on | One line in *Needs attention*, no title; then whole |
| A file goes at the sending side and comes back an hour later (a day, by the server's own clock moved) | Title, marks, position, My List as before; no notice |
| An upgrade: the old file goes, the new one under another name comes 20 minutes later; and one with the same name, written over | One title all the time, its marks kept; grey in between |
| The film's folder is renamed at the sending side, with and without another file in it | One title in the end, its marks kept, whichever half comes first |
| An album of older MP3s | One line, one *Use it as it is* after a day (the server's own clock moved) |
| The mounted drive is taken away and is an empty folder, or doesn't answer, for a while | Nothing is marked and nothing removed; the pages stay quick |
| The server is stopped while files go and come | The same as with it running |
| The same library without the mark | As 1.0.69 does it (the positive control) |
| `rclone mount`: what a scan of 300 new films really reads | Written down, beside Task 1's numbers |

- [ ] **Step 1: Write the script.** **Step 2: Run** it: every row `PASS`. **Step 3:** What fails is mended in the task that owns it, with a test there. **Step 4:** Numbers into `docs/PERFORMANCE.md`; *(start)* values that were wrong are corrected with the reason in `docs/decisions.md`; commit.

### Task 30: A trial on GitHub's Windows: drives and shares

**Files:**
- Create: `scripts/windows-folders-check.mjs`
- Modify: `ci.yml` (job `windows-converter`: one more step beside *Film conversions, paused with keys*, in part 2; the list at 129)

**Decisions:** On GitHub's machine: a folder as drive `X:` by `subst`, the same kind of folder as share `vibetest` by `net share` and reached as `\\localhost\vibetest`. Both are taken away at the end, also after a failure. The step runs under 5 minutes.
1. A library on `X:\` and one on `\\localhost\vibetest`, both with the mark. An app's message with `x:/heat (1995)/Heat.mkv` and one with `\\LOCALHOST\VibeTest\…` each scans the right title: the same id before the message, after it and after a whole scan, all marks there, nothing new. `D:\Films` isn't matched by a message about `D:\Films 4K`.
2. `robocopy` and a copy held open half way: no title until it is whole; no file is left locked by Vibe's look into it (it can be renamed and deleted at once).
3. The drive is taken away (`subst X: /d`) and the share stopped: nothing marked; back: everything plays.
4. A file deleted on the share: grey; back: its marks.
5. What `isNetworkPath` says for `X:` and for the share goes into the report. A mapped drive that Vibe takes for a local one is in the backlog (58): the question in Task 9 then doesn't come, and the switch is there by hand.

- [ ] **Step 1: Write it;** each row prints `PASS` or `FAIL`. **Step 2: Run** in the pull request: green, none of the new tests on the list skipped. **Step 3:** What fails is mended where it belongs. **Step 4:** Commit.

### Task 31: Review of the whole branch

- [ ] **Step 1: Everything once more** on the last commit: suites, types and builds of server, web, phone app and Roku, the browser test, Task 23's measurement beside 1.0.69, Task 29's script, the pull request green.
- [ ] **Step 2: Fresh readers,** each with one question: can a watched mark be lost, and by which way; does any half film get in, or any whole one never; is a reader in the wrong column of the list (each `shows` and `same` line by line); can a title get another id because something beside it is away; what does a home with everything in one place notice; what does 1.0.69 do with such a database; the pages in five languages; what in the repository says too much. Then a security review of the branch (`/security-review`): which paths are looked at, who reads the new lists.
- [ ] **Step 3: Mend** what is Important, each with a test and a commit of its own; the rest goes into `docs/backlog.md`.

### Task 32: The release

Only on the owner's word.

- [ ] **Step 1:** Take `main` in, run the suites again. The next free version in all version files, the phone app too. *What's new* in five languages, with what wasn't tried. Ask the owner for one look at their own folder beforehand (Release by hand with *publish* off, `-beta.1`, never merged): switch the mark on, leave it for a day, read *Needs attention*. If they don't want it, the release notes say that it wasn't tried there.
- [ ] **Step 2:** Pull request, green, Release by hand once more on the merge's code with *publish* off, merge. Tag and release follow by themselves; the setup programs, `SHA256SUMS.txt` and Docker's image are there.
- [ ] **Step 3:** Afterwards: a server of 1.0.69 has updated itself, its libraries have the switch, nothing was held or marked where no mark is set. The owner is told what is new, what to switch on, what wasn't tried, that an upgrade whose line breaks before the new file has begun isn't covered yet, and that a step back to 1.0.69 takes missing titles away and needs *Update webhook*.
