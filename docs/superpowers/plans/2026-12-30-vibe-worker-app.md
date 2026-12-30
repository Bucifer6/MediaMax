# Vibe Worker, release B, part 2 "The app": another PC joins with one Approve Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Somebody installs Vibe Worker on another Windows PC, it finds the Vibe server by itself, an admin approves it once, and from then on it converts films, gives way to whoever uses that PC, and keeps itself at the server's version.

**Architecture:** The present worker program becomes something that can be told things (`startWorker`), with two ways in: the command's key, and a line on which both sides prove who they are (Ed25519). The app is that program packed under its own name, with a page on 127.0.0.1 built from the web app's parts, an icon program in C# that also does what Node can't on Windows, a setup program and an updater. The server gets the search on UDP 8484, asking and approving, and the word for updates.

**Tech Stack:** TypeScript (NodeNext, strict), Node 22, Fastify 5, `ws`, React with Vite, Expo phone app, C# 5 with Windows Forms (.NET Framework 4), Inno Setup 6.7.1, PowerShell 5.1, Playwright 1.63.0, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-25-vibe-worker-design.md`, *B1*, *B2*, *B3*, *B5*, *B6*, from *B4* what the tasks name, *Texts, help and records*, *Tests* and *Before it goes out* (approved by the owner on 2026-12-25). Where the two differ the spec wins, except for the points under *Where this plan reads the spec more closely*. "The design's words" in a task means the texts in its *B1*, word for word.

**Not in this plan:** setup programs for Mac and Linux, helpers outside the home network, copies prepared ahead, signed programs (the spec's non-goals); a measured free share for workers by command (backlog). Built and released already: who converts what, *Other computers* in Admin, tickets, the test of the line (`docs/superpowers/plans/2026-12-28-vibe-worker-sharing.md`).

**Baseline:** branch `claude/intelligent-volta-lo3byb` at `87f77396` = release 1.0.67. Line numbers are from there; find the name if a line has moved. Suites there (GitHub, 2026-12-30): server on Linux 5121 tests, 16 skipped; on Windows 2353, none skipped; web 561, phone and TV app 779; all pass (web's "a long queue is shuffled at once" can fail on a slow machine).

**Version:** the next free one after 1.0.67 when it goes out (other work on this repository releases too).

**Commands** (from the repository root unless said otherwise):

| What | Command |
|---|---|
| One server test | `cd server && node --disable-warning=ExperimentalWarning --import tsx --import ./test/setup.ts --test --test-timeout=90000 test/<file>` |
| Server types and whole suite | `npm run build -w shared && npx tsc --noEmit -p server && npm test` |
| One web test / whole web | `cd web && node --import tsx --test test/<file>` / `npm run build -w web && npm test -w web` |
| One app test / whole app | `cd apps/mobile && node --experimental-strip-types --no-warnings --import ./tests/ts-resolve.mjs --test tests/<file>` / `npm test && npx tsc --noEmit` there |
| Broken lines / browser test | `npm run build`, then `node scripts/worker-drops.mjs short` (Linux, 6 minutes) / `node scripts/e2e-smoke.cjs`. Both run what lies in `server/dist` |
| Copy shared files | `node scripts/sync-types.mjs` (commit every copy it makes) |
| Windows parts | GitHub only: the workflow "Vibe Worker app" (Task 14) in the pull request |

Below, "server test `x`" means the first command with `test/x.test.ts`. **Every task goes the same way.** Step 1: write the failing tests. Step 2: run them, they fail. Step 3: implement; types, texts and shared files are synced. Step 4: run them again, with what is named there, what `CODEMAP.md` lists under "Change -> retest" for the files touched, the types and the whole suite of what was touched: all pass. Step 5: commit; the message says in a line what the task's title says. Everything in an *Interfaces* block is exported. `CODEMAP.md` knows the new files and tests; a new server test about workers, pairing or Windows is on the list in `ci.yml:127`, where none may be skipped. For most tasks there are small trials from before this plan; whoever hands out a task adds them.

## Global Constraints

- **Paths:** `S/` is `server/src/`, `SW/` is `server/src/services/workers/`, `W/` is `server/src/worker/`, `T/` is `server/test/`, `PW/` is `packaging/windows-worker/`; `ci.yml`, `release.yml` and `worker-app.yml` lie in `.github/workflows/`.
- **Asleep until Task 33.** `APP_IS_OUT = false` (`SW/asking.ts`) is the only switch: as long as it is false new computers may not ask, Admin shows neither that switch nor a download, and releases are built without the app. Tests switch asking on over the API. Until then an owner can only notice three things: a firewall rule more (Task 3), a line in Activity for a computer that is removed (2), and that a line without a name ends after 10 s (6).
- **Only additions to the database:** rows `approvedComputers` and `workerServerKey`, a member `mayAsk` in `workerComputers`, `targetsRev` in `transcoding`, `added` in an entry of its list. 1.0.60 to 1.0.67 must start on such a database, play films and serve workers by command. Nothing but workers paired by command is ever written to the row `transcodeWorkers`.
- **What has been in a release is fixed:** messages and stored values get additions, never another meaning (`guest`, `goodbye.why`, `ticket`, `pause`, `line.test`, `speeds.test`, `oneAddress`, `port`). Every later app goes on speaking `v: 1` of search and pairing, and every later server lets a helper with `v: 1` in on `/workers/link` far enough that it hears `update`: else a PC that was off for a month needs a visit. A new field of the hello goes into `helloOf` (`registry.ts:328`) in the same task, or it is lost without a word.
- **`vibe worker --server … --key …` stays as it is:** arguments, exit codes 2 and 3, log lines, signals, data folder; also a new worker with an old server and the other way round.
- **The server's setup program, icon and updater stay as they are**, but for that rule. The worker's files lie in `packaging/windows-worker/`, never in `packaging/windows/`, which goes into the server's zip whole.
- The worker opens no port to the network: page and relay listen on 127.0.0.1 only. The strict check of the server's commands (`validateWorkerArgs`) isn't touched. For updates the server gives a version number and nothing else.
- Whatever comes from the network is checked field by field, and names go through `shownName` (Task 3) before they are shown, stored or logged. No film title and no viewer's name reaches a worker or its logs.
- **A PC without a card is a full helper.** No line about its processor says "only", "no" or "fallback", in any language.
- The page works at 360 px and by keyboard alone; targets of 44 px, 16 px inputs, visible labels, words beside colours, one filled button at most.
- **Texts** of the web app, the phone app and the page exist in en, es, fr, it and ro, edited only in `shared/src/locales`, then synced, with real plural forms. A missing translation shows as English and no test notices, so each new key goes into the list *texts that must be in every catalogue* (`T/i18n.test.ts:74`). Setup program, icon and Activity are English, as the server's. The app is called "Vibe Worker" in every language.
- **Tests on Windows** (red there in the first half): measure by the clock, never by counting ticks (an interval of 10 ms is about 16); a folder has one clean-up, `removeAll` (`T/film-fake.ts`), after everything started in it has ended; wait for what is to come, never for a fixed time; lines end with CR LF; don't wait for the answer to a refused upload; intervals of helpers get `unref()`.
- **GitHub's minutes are a budget.** In pull requests one Windows job for the app, only when its files changed, 25 minutes at most, older runs cancelled. What needs a server beside it runs under a label while it is built (Task 31), by hand before the merge, and in every release with the app.
- *(start)* values stand together in one exported object per module.
- The repository is public: code, tests, comments, commits and the pull request say what is protected, not how it could be got round, and name nobody.
- Multi-line edits go through a script file (L10). A pass on Linux proves nothing about Windows (L11). A check that could pass for the wrong reason gets a positive control (L30). No two files that differ only by upper and lower case (L46).

**Names on Windows** (spec B6):

| What | Name |
|---|---|
| Programs, program folder | `vibe-worker.exe`, `VibeWorkerTray.exe` in `C:\Program Files\Vibe Worker` (`{app}`) |
| Settings folder | `%ProgramData%\Vibe Worker`: `worker.db`, `running.db`, `test.json`, `update-request.json` |
| Page folder | `%ProgramData%\Vibe Worker Page`: `page.json` `{ port, startId }`, `key\page.key` (32 random bytes, made by setup), `logs\` |
| Tasks | `Vibe Worker`, `Vibe Worker updater` |
| Registry | `HKLM\SOFTWARE\Vibe Worker`: `ServiceMode` (1 background, 0 tray), `TrayUser` (SID of the person at setup, in both modes), `Account`, `UpdateBase` |
| AppId | `{97A58AA9-E590-41D4-A59E-E4702BF29EA4}`, never to change |
| Sign-in entry | value `Vibe Worker`, in HKLM Run (background) or HKCU Run (tray) |
| Start menu | `{autoprograms}\Vibe Worker`, which starts `VibeWorkerTray.exe --open` |
| Mutex, quit signal | `Local\VibeWorkerTray.Running`, one event `Global\VibeWorkerTray.Quit.<process number>` for each process |
| Page | `http://127.0.0.1:8485` or the next free port. No firewall rule for the worker |
| Exit codes | `vibe-worker.exe` 4: folder of a server, or not writable; 5: runs already. Setup 7: refused, nothing changed |
| For tests only | server `VIBE_PAIR_THIS_COMPUTER=1`; app `test.json` `{ "thisComputer": true }` in the settings folder |

## Where this plan reads the spec more closely

Found while planning; the owner sees this list with the plan. **What people at home notice most: 2, 5, 16, 25, 27 and 30 to 33.**

1. **Approve sets a computer to *Automatically***, also one that had been set to *Never*: whoever approves expects help. *Only when the server is busy* stays.
2. **A PC that already helps by command and now asks as an app** would get twice the films it can carry. When name and address fit, the request says so; Approve sets the old entry to *Never*, which can be undone, and the new one takes over its *Use it*, or *Automatically*.
3. **Computers paired by command** stay "not chosen yet", with entries by hand (decided on 2026-12-28).
4. **Two computers with one name:** the second is stored as "Laptop (2)". A PC that was set up again is a new one; its old entry goes with *Remove*.
5. **Remove takes an approved computer's entries out of the Advanced list** too: it holds 32. Those of computers paired by command stay.
6. **"New entries at the end, cards first":** a card goes before the processor of its own computer, since that one's result comes first.
7. **A request that a proxy passed on** is also known by the worker's own port, which it says; not in a container, nor when a trusted proxy names the worker. Behind a second router a try can fail now and then; the next one mostly works.
8. **A typed address where the server names another one:** that pairing ends, and *Go on* begins a new one, which counts again. In a container a whole house can have one address: there 10 instead of 5 pairings in 10 minutes may begin from one, and still 20 in all.
9. **"Removed by an admin" counts only when it is signed.** A word on the line only makes the worker ask again at once.
10. **Tailscale's IPv6 addresses aren't home** for search and pairing. A paired laptop away from home isn't let in either.
11. **‹It isn't there› and *Change server*** say goodbye for good on the proven line, and the server forgets that computer ("Garage PC has left"). So does uninstalling with its settings.
12. **A typed address without a port** means 8484, then 80; with `http://` or `https://` exactly what it says. Path and sign-in are cut off, so a server under a path pairs by command.
13. **The open UDP port has no switch in Admin:** it answers home addresses only, with less than `/system/info` says. `VIBE_WORKER_SEARCH=0` turns it off.
14. **A worker whose stored address is https doesn't follow the search** to a plain one; it keeps trying its own.
15. **Key and server lie in the worker's own database**, where Pause lies already.
16. **On battery neither speed nor line is tested**, only whether each device works. The page says: "Plug it in: on battery Vibe Worker neither tests its speed nor converts." The rest begins within a minute of mains power. Speed tests also wait while paused or beside a full-screen program, but not because somebody is at the PC: at setup somebody always is.
17. **"No server found"** names two causes more: an older server, a VPN on either computer.
18. **"Good for 4K films"** needs 1.5 times playing speed with 4K HDR, as in Admin since 1.0.67; other cards "about 6 Full HD films at a time". The network counts as slow for large 4K films below 150 Mbit/s *(start)*.
19. **The Hardware page waits for the processor's figure only**, whose test begins at once. *Continue* always works.
20. **"Update ready" on that PC has no button**, only "An admin can update it under Other computers." In Admin it is a line with a button, not a state: such a helper goes on converting.
21. **The server says when a helper may install**, in the same step in which it stops giving films there.
22. **An update cut off because the PC was switched off** is finished at the next start of Windows.
23. **"Update this server first"** appears only when a newer release is known; else the server's own isn't on GitHub yet, and nobody is told anything.
24. **Logs lie in the page folder**, readable for the person at setup and administrators, since the settings folder is closed.
25. **Setup refuses where it can't lock the program folder**; the server's goes on with a warning. On the server's own PC it asks Yes or No, No picked; a silent installation goes on and says so in its log.
26. **An account for the cards:** SYSTEM only when a card works there and not as LOCAL SERVICE; decided at setup and kept by updates.
27. **The bell line can't be switched off** (it is about safety). It names the place, never the code, which is to be compared. A phone app from before this release shows no request there, and a tap on the line leads nowhere: so the line and the page with the code say "in a browser or in the newest app".
28. **The hint under Basic** keeps 1.0.67's words, "Computers that you let help take their share.", true for both kinds.
29. **While a helper updates itself** it is "Not reachable since …" for a minute or two.
30. **A release with the app takes about 29 minutes instead of 21:** Docker's `latest` waits for the test beside a server. A red one holds the release up; the way out is "Re-run failed jobs".
31. **A server set up anew without its backup** needs *Ask again* and one Approve for each helper: a false server would look the same. The page, a Windows message and the help say so.
32. ***New computers may ask to join* is on from the first day**, on every server that updates.
33. **Helpers follow their server by themselves from the beginning**, on Docker and Linux too, where the switch for it stands under *Other computers*. On Windows they don't while *Check for new versions* is off.
34. **The tab with the setup pages can change things for 2 hours**, then the page is opened anew from the Start menu or the icon.
35. **"In use" because of other programs' work** holds for 5 minutes each time.
36. **A graphics card that is replaced later** keeps the Windows account chosen at setup until setup is run again by hand.

## Review Focus

Five cases that the spec implies but doesn't spell out, each with a test in the task named.

1. **The PC already helps, started by command**, as every helper today. Expected: after Approve only the app gets films, and *Use it* is kept (Task 9).
2. **The address isn't typed quite right:** too short, a pasted page, `\\NAS`. Expected: the right server or a plain word, never another computer (Task 5).
3. **A laptop is set up on battery.** Expected: the page says what is missing, and tests by itself once it is plugged in (Tasks 17 and 18).
4. **A laptop in its dock has cable and Wi-Fi at once.** Expected: all that it sends counts; the cable pulled, the film goes on (Task 12).
5. **The PC is switched off in the middle of its update.** Expected: at the next start one whole version runs (Task 26).

Also tested: two computers with one name (9, 28), a server in a container that is made anew (12), a tab left open for 20 minutes (21), a setup left in the middle, and a server at a new address that the search doesn't reach (22).

## File structure

| Where | New | What for |
|---|---|---|
| `SW/` | `proof`, `computers`, `searchFormat`, `searchAnswer`, `asking`, `gate`, `fromHome`, `about`, `entries`, `updates` | Proofs, approved computers; the search; who may ask; what a helper hears, brings along and gets |
| `S/routes/` | `workerJoining` | Asking and approving. In `workers.ts` the proven line beside the command's |
| `W/` | `search`, `follow`, `identity`, `joining`, `link` | The way to the server. `main.ts`: `startWorker`, and `runWorker` for the command |
| `W/`, `S/worker-entry.ts` | `packaged`, `app`, `watch`, `load`, `update`, `page`, `pageKeys`, `pageData` | The app: a program that can only be a worker, and its parts |
| `web/worker/`, `shared/src/workerPage.ts` | all | The page on that PC |
| `PW/`, `scripts/`, `worker-app.yml` | all of `PW/` | Setup, icon, updater; packing and checks |
| `web/src/admin/`, `apps/mobile/src/admin/` | `ComputerRequests` | The request; adding and updating in the present parts |

**Order.** As numbered: 1 to 12 the server and the way between the two, 13 to 17 the program, 18 to 22 the page, 23 to 27 Windows, 28 to 30 Admin, 31 to 36 all together. A repair release can go out after any task but 33, which belongs to 36. Never two builders at a time in one of these groups: `W/{main,relay,guest}.ts` (4, 16, 17, 21) · `registry.ts`, `routes/workers.ts`, `protocol.ts` (2, 4, 6, 7, 9, 10, 22, 27) · `asking.ts`, `workerJoining.ts` (3, 8 to 10, 27, 33) · `W/app.ts` (13, 22, 24 to 27) · setup script, `.iss`, icon, `worker-app.yml` (14, 15, 23 to 26, 31, 32) · `hwdetect.ts` (17, 21, 25) · `updates.ts` (26, 27) · `release.yml` (1, 3, 31) · `ci.yml`'s jobs (5, 12, 13, 20) · texts with `i18n.test.ts` (9, 18, 21, 28 to 30, 33) · `e2e-smoke.cjs` (28, 29, 33). Free of these: 11 and 19. `CODEMAP.md`, `types.ts` and the list at `ci.yml:127` are touched by nearly all: a line each, merged by hand.

### Task 1: A release names every file it must have (B6, last point)

**Files:**
- Create: `scripts/release-files.mjs`
- Modify: `release.yml` (`github-release`: a checkout as its first step, since it empties the folder; the check at 864–865)
- Test: `T/release-files.test.ts`

**Interfaces:**
- Produces: `function filesOf(version: string, o: { app: boolean }): string[]`; `function missingFiles(dir: string, version: string, o: { app: boolean }): string[]` (a sentence for each fault); command `node scripts/release-files.mjs <dir> <version> [--with-app]`, exit code 1 with these sentences.

**Decisions:** Asked for by exact name, not empty, and with its line in `SHA256SUMS.txt`: `vibe-<v>-windows-x64-setup.exe`, `vibe-<v>-windows-x64.zip`, `vibe-<v>-linux-x64.tar.gz`, `vibe-<v>-linux-arm64.tar.gz`; with the app also `vibe-worker-<v>-windows-x64-setup.exe`. The apps for phones and TVs stay optional.

- [ ] **Step 1, test:** each file missing, empty, without its line in the sums, or of another version is named, also a worker's setup program of another version beside the right one; the worker's doesn't stand in for the server's; without `--with-app` nobody asks for it; all there: `[]`; `release.yml` calls the script (read as text).
- [ ] **Steps 2 to 5.**

### Task 2: Keys, proofs and approved computers (B3, steps 1 to 4 and the paragraph after them)

**Files:**
- Create: `SW/proof.ts` (imports `node:crypto`, `node:net`, `plainAddress`), `SW/computers.ts` (rows only, doesn't import `registry.ts`)
- Modify: `SW/registry.ts` (`records`, `save`, `update` 92–94, `stateOf` 109, `info` 121, `deleteWorker` 222, `workerForKey` 257), `SW/protocol.ts`, `S/routes/workers.ts` (`DELETE` 361), `shared/src/types.ts`
- Test: `T/worker-proof.test.ts`, `T/worker-computers.test.ts`

**Interfaces:**
- Produces:

```ts
// proof.ts, for both sides. Keys, random numbers, promises and proofs travel as base64url without "="
const JOIN_PROTOCOL = 1;
interface Talk { serverId: string; server: Buffer; worker: Buffer; workerNonce: Buffer; serverNonce: Buffer; address: string }
function newKeys(): { privateKey: string /* PKCS8 DER */; publicKey: string /* the raw 32 bytes */ };
function isKey(text: unknown): text is string;   // 43 characters, 32 bytes; for random numbers and promises too
function promiseOf(worker: Buffer, workerNonce: Buffer): Buffer;
function codeOf(t: Talk): string;   // "482913"
function serverSays(t: Talk, state: 'known' | 'unknown' | 'removed'): Buffer;
function workerSays(t: Talk, startId: string): Buffer;
function signed(bytes: Buffer, privateKey: string): string;
function proves(bytes: Buffer, publicKey: Buffer, signature: unknown): boolean;   // never throws
function addressOf(ip: string | undefined, port: number | undefined): string;
// computers.ts. Row 'approvedComputers' = { format: 1, computers, removed: { publicKey, name, at }[] /* the last 50 */ }; row 'workerServerKey' = { format: 1, privateKey, publicKey }
type ApprovedComputer = Omit<WorkerRecord, 'keyHash'> & { publicKey: string; approvedBy: string; offered: string[] /* Task 10 */ };
function approvedComputers(): ApprovedComputer[];
function saveApproved(list: ApprovedComputer[], removed?: { publicKey: string; name: string }): void;
function computerWithKey(publicKey: string): ApprovedComputer | null;
function standing(publicKey: string): 'known' | 'unknown' | 'removed';
function serverKeys(): { privateKey: string; publicKey: string };   // made at first need
// registry.ts. A known key keeps its id; clears it from `removed`
function approveComputer(o: { name: string; publicKey: string; approvedBy: string }): TranscodeWorkerInfo;
// server → worker: { type: 'removed' }        TranscodeWorkerInfo: paired?: 'command' | 'approved'; address?: string | null (its line's: the present or the last one since this server started)
```

**The bytes:**
```
pack(f1, f2, …) = for each field its length as 4 bytes, big endian, then its bytes. Text is UTF-8; keys and random numbers are their raw 32 bytes.
promise = SHA-256( pack("vibe worker pairing 1: promise", worker, workerNonce) )
code    = the first 6 bytes of SHA-256( pack("vibe worker pairing 1: code", worker, server, workerNonce, serverNonce, address) )
          as a big-endian number, modulo 1 000 000, 6 digits with zeros in front
server's proof = Ed25519( server's key, pack("vibe worker line 1: server", serverId, server, worker, workerNonce, serverNonce, address, state) )
worker's proof = Ed25519( worker's key, pack("vibe worker line 1: worker", serverId, server, worker, workerNonce, serverNonce, address, startId) )
address = what the server says of its end of this very connection: "192.168.1.20:8484", "[fe80::1]:8484"; without "::ffff:" before an IPv4 address
          and without a zone (%eth0, %12), in small letters
```
A raw key becomes a key object by `createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' })`. The promise is compared with `timingSafeEqual`.

**Decisions:** A row of its own, or every question for *Use it* would read all hardware reports. `records()` answers both lists; `update` and `save` write only the row that has the id; `workerForKey` looks at the command's alone. *Use it* stays in `workerComputers.choices` for both kinds. `approveComputer` stores first (when that fails nothing has changed, and it throws), then `setUse(id, 'auto')`, unless `busy` is chosen. A name that another computer has, whatever the letters' size, gets " (2)", " (3)", 60 characters at most in all. `deleteWorker` of an approved computer keeps its key in `removed` and says `{ type: 'removed' }` before it cuts the line. An approved one that has never connected is `testing`, not `new` (there today's pages say "Run the command"). **`workerServerKey` keeps a name that ends in "Key":** the diagnostics file leaves such rows out. Activity: `worker.remove`, "… removed the computer Garage PC", for both kinds.

- [ ] **Step 1, tests.** `worker-proof`: worker 32×01, server 32×02, workerNonce 32×03, serverNonce 32×04, address `192.168.1.20:8096`, serverId `c2VydmVyLWlk` → promise `f640c982bcb15fea014acb30c16903e554a9d265f00b3fb5858069076c523a44`, code `712984`, `serverSays(…, 'known')` 220 bytes with SHA-256 `c47883e2936c26afcc95bc1b6503fdb7b8f782388ddaf5bc1c0b7dd930de3d5f`, `workerSays(…, 'one')` `dfe83c1d53532445c447cda3e820e9eb99363b0d86f62eb8a2512cf9950b1975`; one bit of any field, the two roles exchanged, another state or address: `proves` is false; a signature of 10 bytes, a key of 31, no text at all: false, and nothing throws; a code with zeros in front keeps 6 digits; `addressOf('::ffff:192.168.1.20', 8484)` and `('fe80::1%12', 8484)` as above. `worker-computers`: every function of the registry that takes an id, for both kinds; `transcodeWorkers` never holds a record without `keyHash`; the 51st removed key pushes the first out; approved twice: same id, new name; after Remove another id; *Never* becomes *Automatically*, *Only when the server is busy* stays; "Laptop" twice → "Laptop (2)"; the disk is full: Approve throws and nothing has changed; a line in Activity for both kinds. The reads that `placing.test.ts` counts (203, 219) stay as they are.
- [ ] **Steps 2 to 5**, with `placing`, `remote-workers`, `worker-helpers`, `diagnostics`.

### Task 3: The server answers the search (B2)

**Files:**
- Create: `SW/searchFormat.ts` (pure), `SW/searchAnswer.ts`, `SW/asking.ts` (the switch only; Task 8 fills it), `S/util/shownName.ts`
- Modify: `S/util/net.ts`, `S/index.ts` (after 102, 77), `packaging/windows-installer/vibe.iss` (516–523), `packaging/windows/install-service.ps1` (16, 533–539), `release.yml` (the checks of rules at 225, 235, 464, 514, 534, 685), `docs/INSTALL.md` (87, 122, 180, 236, 305), `docs/REBRANDING.md` (38), `README.md` (252), `packaging/windows/README.txt` (37), `packaging/linux/README.txt` (39)
- Test: `T/worker-search.test.ts`, `T/setup-scripts.test.ts`

**Interfaces:**
- Uses: `JOIN_PROTOCOL` (Task 2). The model for the socket is `jellyfin/discovery.ts`.
- Produces:

```ts
// util/shownName.ts: code points, no control or direction characters, single spaces, trimmed; '' when it isn't text
function shownName(text: unknown, most = 60): string;
// util/net.ts: a real IP address, isLocalAddress without loopback and without fd7a:115c:a1e0::/48
function isHomeAddress(ip: string | null | undefined): boolean;
// searchFormat.ts, for both sides
const SEARCH_PORT = 8484, SEARCH_BYTES = 512;
interface Question { v: number; asker: string; name?: string; id?: string }
interface Answer { v: number; id: string; name: string; version: string; port: number }
function questionBytes(q: Omit<Question, 'v'>): Buffer;  function readQuestion(b: Buffer): Question | null;
function answerBytes(a: Omit<Answer, 'v'>): Buffer | null;  function readAnswer(b: Buffer): Answer | null;
// searchAnswer.ts
function answerTo(b: Buffer, from: string): Buffer | null;   // also notes the name
function startWorkerSearch(o?: { port?: number }): void;  function stopWorkerSearch(): void;
function askers(): { name: string; address: string; at: string }[];   // newest first
function forgetAsker(address: string, name: string): void;
// asking.ts
const APP_IS_OUT = false;
function mayAsk(): boolean;  function setMayAsk(on: boolean): void;   // member `mayAsk` of 'workerComputers'; not stored: APP_IS_OUT
```

**The datagrams,** JSON in UTF-8; fields that aren't named here are ignored:
```
question, exactly 512 bytes, filled up with spaces:   {"vibe":"find","v":1,"asker":"<16 characters>","name":"Garage PC"}       not paired yet
                                                      {"vibe":"find","v":1,"asker":"<16 characters>","id":"<server id>"}       has lost its server
answer, at most 512 bytes, never filled up:           {"vibe":"here","v":1,"id":"<server id>","name":"Vibe at home","version":"1.0.68","port":8484}
```
`asker`: another one at each start of the program, so that a PC with two network cards is one. The server drops without a word: another length than 512; a sender that isn't `isLocalAddress` (loopback counts: "This PC is the server"), or whose port is 0; no JSON object; `vibe` ≠ `find`; an `id` that isn't its own. It answers every `v` with its own. `readAnswer` takes: at most 512 bytes, `vibe` = `here`, `id` a text of 1 to 64 characters, `port` a whole number from 1 to 65535, `version` a text of at most 40.

**Decisions:** UDP 8484 is fixed, also when the web port is another; the answer names that. At most 100 questions a second in all *(start)*, the rest unread. Names: at most 10, by `asker`, forgotten after 3 minutes, an eleventh waits; none is kept while `mayAsk()` is false, and the question is answered all the same. Bind with `reuseAddr` to 0.0.0.0 and `unref()`. An error after that never closes the socket, each `send` has a callback; a bind that fails is one `warn` and tried again every 60 s. Not opened with a loopback `VIBE_HOST` or with `VIBE_WORKER_SEARCH=0`; with one IPv4 address as `VIBE_HOST` only questions from the network of the card with that address are answered (its own netmask; `localAddressFor` gives the first card that fits, or the first of all). With a single IPv6 address it isn't opened either.
**Firewall**, in both modes, at every setup and update: `Vibe (worker discovery)`, inbound, allow, UDP, 8484, program and profiles as the DLNA rule beside it. (Only names that begin with `Vibe (` are found at a removal; in `vibe.iss` the command may hold no double quote.) In `release.yml` a function `AssertRules([int]$port)` checks name, protocol, port, program and profile. Docker's files get no port: people there type the address (a sentence beside DLNA's).

- [ ] **Step 1, tests.** `worker-search`: "a question is exactly 512 bytes" (511 and 513: nothing); "the answer is never longer": 60 emoji, 60 quotes, half characters; "home addresses only" (203.0.113.7 and 100.64.1.2: nothing, 127.0.0.1: answered); port 0 doesn't throw; "at most 10 names, 60 characters each, forgotten after 3 minutes"; "none while new computers are switched off, but answered"; an asker that is gone, and the next one gets its answer; `VIBE_HOST=127.0.0.1` and `VIBE_WORKER_SEARCH=0`: no socket; it keeps nothing alive; one real question over 127.0.0.1. `setup-scripts`: both files open UDP 8484 with the profiles of the DLNA rule. As released, `mayAsk()` is false.
- [ ] **Steps 2 to 5.** The rule in both modes, also after an update: Release by hand with *publish* off, result into the task's report.

### Task 4: A worker program that can be told things (ground for B1, B3, B5 and B6)

**Files:**
- Modify: `W/main.ts` (`runWorker` 141–, the fixed address at 150, 186, 227, 329, 338, 461, 526, 577, 616), `W/relay.ts` (`Shared` 95–, `newLine` 607), `SW/protocol.ts` (exports `Hello`), `T/worker-program.ts` (a second way to start it, beside the command)
- Test: `T/worker-socket.test.ts`, `T/worker-reconnect.test.ts`, `T/worker-relay.test.ts`

**Interfaces:**
- Uses: `addressOf` (Task 2).
- Produces:

```ts
interface ServerAddress { url: string; found: boolean /* by the search: the server must name this very address */;
  agreed?: true /* typed, and somebody has agreed that the server there names another one */ }
type Said = Omit<Hello, 'type' | 'key' | 'proof'>;
interface OpenLine { at: ServerAddress; dialled: string /* addressOf what the socket has reached */; say(m: object): void;
  next(): Promise<any> /* the next message; throws after 10 s, and when the line closes */ }
type WhyNot = 'unknown' | 'removed' | 'changed' | 'otherAddress' | 'taken' | 'version' | 'not_home' | 'proxied' | 'this_computer' | 'certificate';
class NotLetIn extends Error { constructor(readonly why: WhyNot, readonly againMs: number | null /* null: not by itself */, readonly says?: string /* otherAddress: the server's word */) }
interface Ended { close?: number; http?: { status: number; error: string | null }; failed?: string /* an error's code */ }
interface WayIn {
  path: string;
  lookup?: net.LookupFunction;   // for the socket; the command's way in has none
  greet(line: OpenLine, hello: Said): Promise<void>;   // ends when the hello is out; throws NotLetIn when this server mustn't be believed
  refusal(ended: Ended): NotLetIn | null;   // null: an ordinary loss, tried again as ever
  reportWith(ticket: () => Promise<string | null>): Promise<Record<string, string> | null>;   // headers for the hardware report; null: not now
}
type LinkNow = { state: 'connecting' | 'connected' | 'lost' | 'left' } | { state: 'refused'; why: WhyNot; says?: string };
interface WorkerRun { jobId: string; pid: number | null; onCard: boolean /* by -c:v */; stillSince: number | null }
interface WorkerProgram {
  readonly link: LinkNow; readonly lostMs: number | null; readonly runs: WorkerRun[]; readonly guest: Guest;
  readonly testing: boolean /* of hardware or speed */; readonly line: { down: number | null; up: number | null } | null /* its last test */;
  say(m: WorkerToServer): void /* only while connected */; tryNow(): void;
  stop(why?: 'shutdown' | 'update' | 'stop'): Promise<void> /* never ends the process */ }
function startWorker(o: { server: () => ServerAddress /* asked at each try */; way: WayIn; platform?: string; says?: Partial<Said> /* laid over the hello */;
  tried?: (at: ServerAddress, how: 'in' | 'refused' | 'unreachable') => void; changed?: () => void;
  hears?: (m: ServerToWorker) => void /* what comes after the welcome and this program doesn't know itself */ }): Promise<WorkerProgram>;
// relay.ts; `server`: where it is from now on
newLine(address: string | null, from: string | null = null, server?: string): void;
```

**Decisions:** `runWorker` keeps the command: arguments, `usage`, exit codes, signals, log, and calls `startWorker` with a way in of its own (`WORKER_API.connect`, the key in the hello, `x-worker-key`; close code 4001 is `NotLetIn('unknown', null)` and ends the program with 3).
**Nothing of this program goes out before the greeting is through:** `send` goes by that and no longer by "the socket is open", and so does `relay.newLine`. What has changed meanwhile is said right after it. The address of films and commands changes only at that moment, together with `relay.newLine(address, from, url)`: a film under way reads on at its byte, and the upload that waits goes to the new place.
The hardware report goes by `Relay.request` instead of `fetch`: with cable and Wi-Fi the system can choose another address for it than the line's, from which alone a ticket is good. It follows no redirect any more: 301, 302, 303, 307 and 308 are logged as `Could not send the hardware report:` with the message of `RedirectedElsewhereError(<host of location>)`, which `worker-socket.test.ts:305` waits for. `askTicket(purpose)` matches answers by `for`. `stop` also ends the look at runs (447), the listener of hardware tests (240), relay and guest, so that another `startWorker` can follow in the same program.

- [ ] **Step 1, tests.** `worker-socket`: "a way in that takes 300 ms: only its own words go out before that, also when free memory changes and a hardware test begins"; "a way in that throws: the relay asks for nothing"; "`stop` leaves the process alive, and another one starts in it"; "the report comes from the line's address" (127.0.0.2). `worker-relay`: "the server is at another port from now on: the film is whole and the upload arrives". `worker-reconnect`: "`tryNow` doesn't wait for the pause". All present tests of these three files, of `worker-line` and `worker-tickets` stay as they are.
- [ ] **Steps 2 to 5**, with `worker-line`, `worker-tickets`, `worker-line-films`, `remote-workers`, and `worker-drops` `short`.

### Task 5: The worker searches, and finds its server again (B2)

**Files:**
- Create: `W/search.ts` (neither settings nor database), `W/follow.ts`, `scripts/worker-search-check.sh`
- Modify: `ci.yml` (job `server` runs the script, with `sudo`)
- Test: `T/worker-search-client.test.ts`, `T/worker-follow.test.ts`

**Interfaces:**
- Uses: `questionBytes`, `readAnswer`, `isHomeAddress` (Task 3), `startWorker`, `ServerAddress` (Task 4).
- Produces:

```ts
interface Card { address: string; broadcast: string }
function homeCards(ifs?: NodeJS.Dict<os.NetworkInterfaceInfo[]>): Card[];   // IPv4, home, not internal, with a broadcast address; 16 at most
type FoundState = 'checking' | 'ready' | 'this-pc' | 'not-set-up' | 'unreachable';
interface FoundServer { id: string; name: string; version: string; protocol: number | null /* typed: not known */; address: string; port: number; url: string; state: FoundState }
const searchTiming = { againMs: 1000, everyMs: 3000, quietMs: 60_000, listenMs: 4000, goneMs: 10_000, askInfoMs: 3000, infoAgainMs: 30_000 };
interface ServerSearch { found(): FoundServer[]; since(): number; ask(): void; stop(): void }
/** 'page': at once, after 1 s, every 3 s. 'quiet': once a minute, nothing is looked up. 'paired': only this id, without the PC's name; after a minute every 30 s (start). */
function searchServers(o: { how: 'page' | 'quiet' | 'paired'; name?: string; serverId?: string; onChange?: () => void; cards?: () => Card[]; port?: number; timing?: Partial<typeof searchTiming> }): ServerSearch;
class AddressError extends Error { readonly code: 'bad_address' | 'not_found' | 'not_home' | 'no_answer' | 'not_vibe' | 'certificate' }
function serverAt(typed: string): Promise<FoundServer>;   // throws AddressError
const homeLookup: net.LookupFunction;   // a name's home addresses only, IPv4 first; for serverAt and the WebSocket
// follow.ts
const followTiming = { lostMs: 30_000, aloneMs: 300_000 };
interface Follower { server(): ServerAddress; typed(at: ServerAddress): void /* somebody has typed it: tried at once */; tried(at: ServerAddress, how: 'in' | 'refused' | 'unreachable'): void; close(): void }
function followServer(o: { paired: () => { id: string; at: ServerAddress } | null; keep: (at: ServerAddress) => void; program: () => Pick<WorkerProgram, 'lostMs' | 'tryNow'>; search?: typeof searchServers }): Follower;
```

**Decisions:** For each card a socket of its own, bound to its address and **port 0** (another port makes Windows ask the person), `setBroadcast`, to that card's own broadcast address; new sockets each round, closed after 4 s; one that fails is left out this time. An answer counts only from the port that was asked and from `isLocalAddress`. Then `/api/v1/system/info` there by `node:http(s)`, 3 s, no redirects, 64 KB at most, once for each server and address and again after 30 s: another id is dropped; its own address is `this-pc`; `setupRequired` is `not-set-up`; no answer `unreachable`. For an address that is typed the name is looked up once, before any port is asked, with 10 s of its own (a lookup alone can take more than 5 s); the 3 s are for each request after it. At most 32 servers are looked at, 4 at each address. A server is known by id, address and port; it goes when it hasn't answered for 10 s.
**What is typed:** trimmed; path, `#…` and sign-in cut off. Without scheme and port 8484, then 80; with a scheme exactly that. Digits and dots alone must be a whole IPv4 address (`net.isIPv4`), asked **before** `new URL`, which makes another address of a short one. Loopback is `this-pc`. A certificate that isn't accepted is `certificate`, and the check is never switched off.
**`followServer`:** after 30 s without its server a paired worker searches by id, and the new address, or one that is typed, takes turns with the old one. Only `in` (after the proof) stores it; `refused` leaves that address alone for 5 minutes, unless it is typed again, and stores nothing. A stored https address: no search. It ends as soon as the old address is back.

- [ ] **Step 1, tests.** `worker-search-client`, with a small server and made-up cards: "one question for each IPv4 card" (two cards; a /32, a 100.x address and none are left out; one that can't send fails alone); "at once, after 1 s, then every 3 s"; "with the page closed once a minute"; each state; a wrong id isn't shown, two addresses with one id both are; silent for 10 s: gone; "what people type" (**Review Focus 2**): `192.168.1.20`, `192.168.1.20:9000`, `http://192.168.1.20:8484/#/home`, `\\NAS`, a name with a public IPv6 and a home IPv4 address (the latter is dialled); 100.64.1.2 → `not_home`; `192.168.1`, `192.168.1.020`, `1921681020`, `http//192.168.1.20` → `bad_address`; a certificate of its own → `certificate`. `worker-follow`, with search and clock made up: not before 30 s; found or typed, proven, stored; refused: not stored, the search goes on; the old address is back: the search ends; https: none. With the real worker, by the command's way in: "the server comes back at another port in mid-film": the same run goes on.
- [ ] **Steps 2 to 5**, with the script. It puts a server and two cards into network namespaces: both servers found, one with a new address found again by its id, a server that finds itself says `this-pc`; under 10 s.

### Task 6: Who may knock (B3: home network only, held connections, the general limit)

**Files:**
- Create: `SW/gate.ts`, `SW/fromHome.ts`
- Modify: `S/routes/workers.ts` (`/workers/connect` 57–133, `workerSocketTiming` 34), `S/util/rateLimit.ts` (68)
- Test: `T/worker-gate.test.ts`, `T/worker-socket.test.ts` (37, 98: they lower `quietMs`, and get `identifyMs` beside it), `T/rate-limit.test.ts`

**Interfaces:**
- Uses: `isHomeAddress` (Task 3), `trustProxy`, `limitAddress`, `detectInstall`, `retryLater`.
- Produces:

```ts
const gateLimits = { lines: 30, linesPerAddress: 5, logMs: 60_000 };
function enter(req: FastifyRequest, address: string): () => void;   // throws 429 'too_many_lines' with Retry-After 10; what it answers frees the place, once
function refusedLine(address: string, why: string): void;   // one log line a minute for each address
interface Caller { address: string; via: string | null /* the trusted proxy that passed it on */; place: 'home' | 'unknown' /* in a container */ }
function whoAsks(req: FastifyRequest): Caller;   // throws 403 web_page | proxied | this_computer | not_home
// the worker's own port isn't the one that has connected. false in a container, and when a trusted proxy names the worker (`x-forwarded-for` is there; whoAsks has refused the others), as routes/workers.ts:117
function throughSomebody(req: FastifyRequest, port: unknown): boolean;
// workerSocketTiming.identifyMs = 10_000
```

**Decisions:** Asked in `preValidation`, so that the refusal is an ordinary HTTP answer `{ error, message, retryAfter? }`. **`/workers/connect` gets `enter` and the 10 s, and nothing else.** `whoAsks` is for `pair` and `link`, in this order: a request with `Origin` is `web_page`; passed on by a proxy (`x-forwarded-for`, `x-real-ip`, `forwarded`, `via`, `cf-connecting-ip` or `true-client-ip` is there) without being trusted, or without `x-forwarded-for`, is `proxied`; not passed on and from loopback (127.0.0.0/8, `::1`), or from one of this server's own addresses, also when a trusted proxy has passed it on, is `this_computer` (in a container only loopback, for there every caller can arrive with the container's own address); not `isHomeAddress(req.ip)` is `not_home`, and its message names the address that the server saw. `place` is `unknown` in a container (`detectInstall() === 'docker'`, or `KUBERNETES_SERVICE_HOST`). `VIBE_PAIR_THIS_COMPUTER=1`, for tests only, lets in this computer itself, by loopback and by its own addresses, with `place` `home`. Addresses are counted by `limitAddress` (IPv6 by /64).
A line that hasn't identified itself holds a place until its right hello, or until it closes; also when the upgrade fails after `preValidation` (`req.socket`'s `close`), where no handler runs. A pairing gives its place back at its `ask`, where the limits of Task 8 begin: computers that wait don't shut out helpers behind the same address. **10 s from the opening to a right hello**, looked at every second: every version says hello at once. General limit: only `connect`, `report`, `line`, `media` and `out` stay exempt, not `pair` and `link`.

- [ ] **Step 1, tests:** each header with a trusted proxy and without; `X-Real-IP` alone; loopback and the server's own address, each with the variable and without; 100.64.1.2; `fd7a:115c:a1e0::1`; `Origin`; a container; each answer with its code. A real go-between on loopback with a port of its own: trusted and naming the worker: let in; without the header: `throughSomebody`. **A worker by command from 100.64.1.2, from 203.0.113.7 and through a silent proxy is let in as today.** "The 6th line of an address, the 31st in all": 429 with `Retry-After`; the place is free after the hello, after closing and after a failed upgrade; one /64 is one address; one log line a minute; a line that says other things but no hello is cut after 10 s. `rate-limit`: `/workers/pair` and `/workers/link` count.
- [ ] **Steps 2 to 5**, with `worker-socket`, `worker-tickets`, `security-audit`, `network`.

### Task 7: A line that is proven (B3, *At every later connection*)

**Files:**
- Modify: `S/routes/workers.ts` (what 57–133 does goes into one function for both routes; `/workers/report` 136), `SW/protocol.ts`, `SW/registry.ts`, `SW/tickets.ts`, `T/security-audit.test.ts` (70, `PUBLIC`)
- Test: `T/worker-link.test.ts`

**Interfaces:**
- Uses: Task 2; `enter`, `whoAsks`, `throughSomebody` (6); `attach` (`registry.ts:372`).
- Produces: `WORKER_API.link = '/api/v1/workers/link'`; `ticket.for: 'network' | 'report'` in `giveTicket` and `takeTicket`, the second for approved computers only; `isTaken(id: string, startId: string): boolean`; worker → server `{ type: 'leaves' }`; and the greeting:

```
W → S  {"type":"link","v":1,"key":<its public key>,"nonce":<random>}
S → W  {"type":"server","v":1,"id":<server id>,"key":…,"nonce":…,"address":"192.168.1.20:8484","state":"known"|"unknown"|"removed","proof":<server's proof>}
W → S  {"type":"hello","proof":<worker's proof>, and all that the command's hello has but `key`}
```

**Decisions:** Before the upgrade `whoAsks` and `enter`. The server looks in this order: the computer is still known; the proof is right; `startId` and `oneAddress` are there; no other start of it is connected; nobody stands in between; then `attach` with `welcome`: from there on it is today's line, with 4002 and 4003. `isTaken` (there, not leaving, another `startId`) is asked **before** `attach`, which closes the present line first; the same `startId` replaces it as today.
Close codes: 4000 not understood; 4001 after `unknown` or `removed`; 4009 `taken`; 4010 `proxied` (`throughSomebody` with `hello.port`); 4011 another `v`. No `ping` before the hello. `state` is part of what is signed, so only this server can say that a computer was removed. `/workers/report` takes `x-worker-ticket` for `report`, or `x-worker-key` as today. `leaves` is `deleteWorker` and in Activity "Garage PC has left".

- [ ] **Step 1, tests:** let in, and a film's run goes over it; a proof by another key, for another `startId` or address: closed, and the present line isn't touched; a removed computer gets `removed`, signed; 4009 while the first is there, let in after its goodbye or 10 s of silence; the same `startId` replaces; no hello for 10 s: cut; another port than the socket's: 4010; let in in a container, and behind a real go-between that is trusted and names the worker; a ticket for the report: once, 30 s, not for `network`, not from elsewhere, not for a worker by command; Remove says `removed` before the line is cut; `leaves`: gone, with its line in Activity. Addresses by `X-Forwarded-For` over loopback, as `worker-tickets.test.ts` has it.
- [ ] **Steps 2 to 5**, with `worker-socket`, `worker-tickets`, `worker-reconnect`, `remote-workers`, `security-audit`, and `worker-drops` `short`.

### Task 8: Asking to join (B3, steps 1 to 3 and the limits)

**Files:**
- Create: `S/routes/workerJoining.ts` (socket `GET /api/v1/workers/pair`)
- Modify: `SW/asking.ts`, `S/app.ts` (241), `T/security-audit.test.ts` (`PUBLIC`)
- Test: `T/worker-joining.test.ts`

**Interfaces:**
- Uses: Task 2; `shownName`, `forgetAsker` (3); `enter`, `whoAsks`, `throughSomebody` (6).
- Produces:

```ts
const joinLimits = { begun: 20, begunPerAddress: 5, begunUnknownPlace: 10, begunMs: 600_000, waiting: 10, waitingPerAddress: 3, waitingMs: 600_000, silentMs: 10_000, pingMs: 3000, bellMs: 3_600_000, askLineMs: 3_600_000 };
function lookBefore(who: () => Caller /* whoAsks */): Caller;   // throws in the order below
function begin(ask: unknown, caller: Caller, address: string, say: (m: object) => void, end: (code: number, why: string) => void): { open(nonce: unknown): void; gone(): void };
function waiting(): Waiting[];   // oldest first, for Task 9: { id, name, host, platform, arch, version, publicKey, code, caller, askedAt, expiresAt }
function onWaitingChange(fn: () => void): () => void;
```
```
W → S  {"type":"ask","v":1,"name":"Garage PC","host":"DESKTOP-7","version":"1.0.68","platform":"win32","arch":"x64","port":<its own>,"key":…,"promise":…}
S → W  {"type":"offer","v":1,"id":<server id>,"name":"Vibe at home","version":"1.0.68","key":…,"nonce":…,"address":"192.168.1.20:8484"}
W → S  {"type":"open","nonce":…}                only now does the request exist for Admin, if the promise fits
S → W  {"type":"waiting","forMs":600000}        and {"type":"ping"} every 3 s, answered by {"type":"pong"}
S → W  {"type":"approved","workerId":…,"name":…} | {"type":"declined"} | {"type":"expired"} | {"type":"off"} | {"type":"refused","why":"proxied"}, then closed with 1000
```

**Decisions:** Before the upgrade, in this order: 403 `not_set_up` (no account yet, so nobody could approve), 403 `pairing_off`, what `who()` throws (403 `web_page`, `proxied`, `this_computer`, `not_home`), 429 `too_many_waiting` (3 for an address, 10 in all), 429 `too_many_begun` (in 10 minutes 5 for an address, 10 where `place` is `unknown`, 20 in all), then `enter` (429 `too_many_lines`); the 429s with `Retry-After`. **A pairing counts as begun at its `ask`**, whatever becomes of it, and both limits are looked at once more there. 10 s of silence ends it at every step, also while it waits: that computer is gone. A second `ask` or `open`, `open` first, a wrong promise, more than 4 KB: closed with 4000; another `v`: 4011. `throughSomebody` with `port`: `refused`. `version` `^\d+\.\d+\.\d+(-[0-9A-Za-z.-]{1,40})?$`, `platform` and `arch` `^\w{1,16}$`, `name` and `host` through `shownName`; no name left: the host's. `setMayAsk(false)` ends all that wait with `off`. All in memory, by `performance.now()`. When a request appears, `forgetAsker(address, name)`.

- [ ] **Step 1, tests:** each refusal with its code; "the 4th waiting of an address, the 11th in all, the 6th begun of an address, the 21st in all", also when each one breaks off right after the offer; in a container the 10th of an address is let in and the 11th not; free again after 10 minutes; three that wait leave all five places of their address free; gone after 10 s of silence at each step; each wrong order: 4000; `v: 2`: 4011; nothing for Admin before `open`; both sides work out the same code; a name of line breaks and direction marks is one line; switched off meanwhile: `off`; behind a real go-between that is trusted: goes on when it names the worker, else `refused`, `proxied`; **as released: `pairing_off`**, whoever asks, from loopback and through a proxy too.
- [ ] **Steps 2 to 5**, with `worker-gate`, `security-audit`, `rate-limit`.

### Task 9: Approving (B3, B1 *In Admin*)

**Files:**
- Create: `SW/about.ts`
- Modify: `S/routes/workerJoining.ts`, `SW/asking.ts`, `SW/protocol.ts`, `S/routes/workers.ts` (a look of the socket), `S/services/notifications.ts` (66, 84, 142, 199), `shared/src/types.ts` (3853, 3865), `shared/src/locales/*`, `web/src/components/NotificationBell.tsx` (12)
- Test: `T/worker-joining.test.ts`, `T/notification-topics.test.ts` (29), `T/i18n.test.ts`

**Interfaces:**
- Uses: `waiting`, `onWaitingChange` (8), `approveComputer` (2), `askers` (3), `filmsAt` (`gpuSelect.ts:490`), `setUse`, `useOf`.
- Produces:

```ts
GET /admin/workers/asking → ComputersAsking · PUT /admin/workers/asking { mayAsk: boolean } · POST /admin/workers/asking/:id/decline   (requireAdmin)
POST /admin/workers/asking/:id/approve → TranscodeWorkerInfo   (requireAdminDevice)
interface JoinRequest { id: string; name: string; host: string; platform: string; arch: string; version: string; address: string; via: string | null; place: 'home' | 'unknown';
  code: string; askedAt: string; expiresAt: string; before: string | null /* its name when its key is known */; helpsAlready: string | null /* the entry by which it helps, started by command */; namesake: boolean }
interface ComputersAsking { out: boolean /* APP_IS_OUT */; mayAsk: boolean; requests: JoinRequest[] /* oldest first */; seen: { name: string; address: string; at: string }[];
  limited: { address: string; count: number; at: string }[]; download: { version: string; url: string } | null /* Task 27; null until then */ }
function approve(id: string, by: User): TranscodeWorkerInfo;   // 404 unknown, 410 gone, 409 already
// protocol.ts, server → worker, to approved computers after the welcome and before any `update`, then when it has changed (looked at every second; othersHaveCard once a minute)
interface About { type: 'about'; name: string; server: string /* its name */; version: string /* the server's own */; films: number; othersHaveCard: boolean; update: { to: string; waits: 'films' | 'admin' | null } | null /* Task 27 */ }
function aboutOf(id: string): About;   // about.ts
// NotificationKind: 'computer', without a topic: NOTIFICATION_TOPIC becomes Partial, wantsTopic(user, undefined) is true
```

**Decisions:** `approve` stores first, then says `approved`; only while that line is open, only once. **The same computer by command** (**Review Focus 1**) is known by `host`, `platform` and address: the request comes from where the old entry's line is, or was last. The new entry takes over its *Use it* (*Automatically* where that was none or *Never*), and the old one is set to *Never*. The new one gets a number behind its name, as any second one. With another address it is a `namesake`: the card says so, and Approve changes nothing there.
**Bell:** to every admin who isn't disabled or a profile, one request in an hour: "{name} wants to help convert films", "Approve it in Admin → Overview, in a browser or in the newest app.", link `/admin`; never the code. Activity: `worker.ask` (one for each address and hour), `worker.approve`, `worker.decline`, `worker.asking` (the switch). `limited`: who met a limit in the last 10 minutes.

- [ ] **Step 1, tests:** an API key gets 403 for Approve and the request stays; a viewer 403 for all; both sides show one code; the line is closed: 410; twice: 409; two requests with one name: the one that is meant gets in, the other goes on waiting; a second line in the bell only after an hour; a known key keeps id and *Use it*; the PC that helps by command: connected, away and already *Never*: old entry *Never*, new one with the old choice, the next film goes to the new one; the same host from another address: `namesake`, and the old entry keeps its *Use it*; `films` follows within 2 s, a renamed server and a renamed computer too; an older worker gets no `about`. `notification-topics`: every kind but `computer` has a topic, and this one reaches somebody who has switched all topics off. `i18n`: the two texts.
- [ ] **Steps 2 to 5**, with `worker-computers`, `placing`, `discovery`, the web build and suite.

### Task 10: Its devices go to the Advanced list, once (B4, *Advanced mode*)

**Files:**
- Create: `SW/entries.ts`
- Modify: `S/services/settings.ts` (`normaliseTargets` 558, `normaliseTranscoding` 594, `transcodingUnchanged` 304, `updateSettings`), `S/routes/system.ts` (147), `S/routes/workers.ts` (142), `SW/{asking,registry}.ts`, `shared/src/types.ts`, `shared/src/settingsPatch.ts` with its copies
- Test: `T/worker-entries.test.ts`, `web/test/settingsDraft.test.ts` (37), `apps/mobile/tests/admin-form.test.mjs`

**Interfaces:**
- Uses: `devicesOf` (`gpuSelect.ts:135`), `resolveTarget(…).physicalKey`, `ApprovedComputer.offered` (2), `deviceAside`.
- Produces:

```ts
function offerDevices(workerId: string): number;   // how many were added; 0 in Basic mode, for a worker by command, without a report
function offerAll(): number;   // when the mode goes to Advanced; PUT /settings then answers with the settings after it
function changeTargets(change: (list: TranscodeTarget[]) => TranscodeTarget[]): void;   // settings.ts: past onTranscodingChange; raises targetsRev
// types: transcoding.targetsRev?: number (only the server sets it); TranscodeTarget.added?: number (the number with which it came)
// settingsPatch.ts: what the server has added goes to the end of both, with the new number; all else stays (for Task 29)
function withAdded<T extends { transcoding: object }>(loaded: T, draft: T, now: T): { loaded: T; draft: T };
```

**Decisions:** Called at Approve, at each new report and at the switch to Advanced. Each device that passed, with `id: newId()`; without what `offered` holds, what has an entry already, cards that are set aside and a processor whose test failed. A card goes before its own computer's processor, else at the end. At 32 entries nothing is added, `offered` stays, and the log says so. `deleteWorker` takes an approved computer's entries along.**Saves meanwhile:** `settingsToSave` sends `targetsRev` with a changed `targets`. A lower number than the stored one: entries whose `added` is higher come back at the end. None (older phone apps): the list counts as it is sent. The stored number never goes down.

- [ ] **Step 1, tests:** processor first and then the card, and the other way round: card before processor; a second report adds nothing; an entry that was taken out stays out, also after a restart; a card that appears later: one entry more; Basic, then the switch: all at once; 32; a page of before saves its list: the new entries are there; without the number: as sent; `speedMemory` isn't touched; Remove; a worker by command: nothing, ever; several methods of one card make one entry. `settingsDraft`: "a new computer's entries come into a page that is being edited": the list there keeps its order and its changes, one taken out stays out, "Save changes" doesn't wake by itself.
- [ ] **Steps 2 to 5**, with `gpu-select`, `placing`, `worker-computers`, `qa-api`, web and app suites.

### Task 11: The worker pairs (B3, the worker's side of steps 1 to 4)

**Files:**
- Create: `W/identity.ts`, `W/joining.ts`
- Test: `T/worker-app-line.test.ts` (a real server with `VIBE_PAIR_THIS_COMPUTER=1`, the worker's side in a process of its own)

**Interfaces:**
- Uses: Task 2; `ServerAddress` (4); `homeLookup` (5); the messages of Task 8.
- Produces:

```ts
function identity(): { privateKey: string; publicKey: string };  function renewIdentity(): void;   // row 'workerIdentity' of the worker's own database
interface PairedServer { id: string; name: string; key: string; at: ServerAddress }
type AskedServer = PairedServer & { until: number };
// row 'workerServer' = { format: 1, paired: PairedServer | null, asked: AskedServer | null }. asked: a request went there, and nobody knows its answer yet
function pairedServer(): PairedServer | null;  function keepServer(s: PairedServer | null): void;   // the second forgets `asked` too
function askedServer(): AskedServer | null;    function forgetAsked(): void;
type Joining = { state: 'asking' } | { state: 'waiting'; code: string; until: number } | { state: 'otherAddress'; says: string; dialled: string } | { state: 'approved' }
  | { state: 'declined' | 'expired' | 'off' | 'brokenOff' } | { state: 'version'; server: string | null } | { state: 'refused'; why: string; againMs: number | null };
function join(o: { at: ServerAddress; name: string; serverId?: string }, say: (s: Joining) => void): { stop(): void };
```

**Decisions:** The socket goes by `homeLookup`. After the offer the worker looks in this order: the id is `serverId`, if that is given; the address is the one it has dialled (`addressOf` of its own socket at `upgrade`, never the name that was typed). Another one: `otherAddress`, over; for a typed server a new `join` with `at.agreed` goes on. That belongs to the typed address; the other one isn't kept. Only then `open`, and the code only after `waiting`.
**Before `open` the server is written down as `asked`**, beside the paired one, which stays as it is. `approved` makes it the paired one; declined, expired, off, refused and `stop` forget it. After `brokenOff` it stays until its 10 minutes are over: the word `approved` can get lost with the line, and Task 22 finds out. No pairing begins again by itself. **5 codes in 10 minutes**, in memory; the sixth press is `refused`, `too_many_codes`, with the time left. 404: ask `/api/v1/system/info` for the version first, then `version`. The clock is `Date.now()`: a PC can sleep while it waits. `renewIdentity` only after `taken` (Task 12) and a press on Ask again.

- [ ] **Step 1, tests:** approved, declined, expired, switched off, and what is `asked` and `paired` after each, also with a paired server from before; the server ends while it waits: `brokenOff`, and nothing begins by itself; found with another address: refused, no code was shown; typed: `otherAddress`, with `agreed` a code (**the go-between of these two stands for Docker**: its server runs with `KUBERNETES_SERVICE_HOST` set; control: without that, `refused`, `proxied`); the sixth code within 10 minutes, free after them; an older server (404 with its `system/info`): `version` and its number; each refusal of Task 8 arrives with its word and its time; the same identity after a restart.
- [ ] **Steps 2 to 5**, with `worker-joining`.

### Task 12: The worker comes back, also with somebody in between (B3, *At every later connection*, table of risks)

**Files:**
- Create: `W/link.ts`
- Modify: `ci.yml` (job `docker` 181)
- Test: `T/worker-app-line.test.ts`, `T/worker-between.test.ts`

**Interfaces:**
- Uses: `WayIn`, `NotLetIn`, `Ended` (4), `homeLookup` (5), `PairedServer` (11), the greeting of Task 7.
- Produces: `provenWay(server: () => PairedServer | null): WayIn`, whose `lookup` is `homeLookup`, for the line as for pairing; `leaveForGood(p: WorkerProgram): Promise<void>` (says `leaves` if there is a line, waits up to 1 s, stops the program and forgets the server; the key pair stays).

**Decisions:** The worker looks in this order: id and key are the stored ones, else `changed`, and the stored key stays; the server's proof is right, else `changed`; the address is the one it has dialled, unless `at.agreed`, else `otherAddress` with the server's word; then `state`. Again: `removed` never; `unknown` after 10 minutes; `taken` after 5 s (a PC after a power cut finds itself), said to the person only after 20 s; everything else after 30 s. The word `removed` only makes it ask again at once: what counts is the signed `state`. Never `/workers/connect`; 404 is `version`. **From the loss of a line until the greeting of the next one is through, the relay asks nobody:** what is under way waits and goes on at its byte, for somebody else can have the old address by then. The command goes on asking meanwhile, as before. The report goes with a ticket for `report`. HTTP refusals and certificate errors become their `WhyNot`.

- [ ] **Step 1, tests.** `worker-app-line`: back after a restart of either side, with its runs; a name with a public IPv6 and a home IPv4 address pairs, and its line is back after a restart of the worker; another key or another id: only `link` was said, and the stored key stays; a `removed` that isn't signed changes nothing; removed; unknown (a backup from before the pairing); a copied folder: the second says `taken`, the first goes on; the line breaks for 2 s in mid-film: nothing is lost, and between the two lines the server, and whoever has its address meanwhile, gets no request of the relay (control: the command's worker asks there); ‹It isn't there›: the server has forgotten it. **Review Focus 4**, with 127.0.0.1 and 127.0.0.2: the server runs in the test's own process, where an `onRequest` hook notes `req.socket.remoteAddress` for `/workers/report`, `/line`, `/media` and `/out`; all four are there, from 127.0.0.2 (for the server that isn't a home address, `net.ts:41`, so it wouldn't mind another one; control: with a report by `fetch` it is red); that address goes: a new line, and the run goes on. `worker-between`, real server and real worker: somebody passes everything on, before a server as in Docker (Task 11): found refused, typed asked, paired refused, or let in when agreed; before another: `proxied`, and 4010 when paired; somebody with keys of his own: the codes differ, and later it is `changed`. CI's `docker`: the image with a published port: ask, agree, approve by the API, the report arrives, the container made anew with the same data: the line is back without a question.
- [ ] **Steps 2 to 4**, with `worker-link`, and `worker-drops` `short`.
- [ ] **Step 5: By hand,** result into the task's report: 1.0.64 and 1.0.67 on a database with an approved computer, its entries and `targetsRev`: they start, a film plays here and at a worker by command; forward again the approved computer connects.
- [ ] **Step 6:** commit.

### Task 13: A program that can only be a worker (B6, second point)

**Files:**
- Create: `S/worker-entry.ts`, `W/packaged.ts`, `W/app.ts`, `scripts/lib/sea.mjs` (`parseArgs`, `stripAuthenticode`, `bundle(outFile, { entry, version })`, blob and injection out of `package.mjs`, which then calls it with today's values), `scripts/package-worker.mjs`, `T/worker-app.ts`
- Modify: `S/config.ts` (130), `scripts/package.mjs`, `scripts/fetch-ffmpeg.mjs` (161), `ci.yml` (job `standalone` 232)
- Test: `T/packaged-worker.test.ts`

**Interfaces:**
- Produces:

```ts
// worker/packaged.ts: the entry's first import; loads no other module of ours
const folders: { settings: string; page: string; key: string; logs: string; program: string };
const how: { run: 'background' | 'tray' } | { testCards: string };
const trial: { thisComputer?: true; debug?: true };   // <settings>/test.json: only administrators write there
// worker/app.ts: first the lock, then the parts (wired in Task 22)
function startApp(): Promise<void>;
```
- `node scripts/package-worker.mjs --target windows-x64|linux-x64 --version <v> --ffmpeg-dir <dir>` → folder `release/.worker-app-<target>/`: the program, `ffmpeg`, its licence and source files, `LICENSE.txt`, `pages/` (`web/worker/dist`, once Task 20 makes it), on Windows the scripts of `PW/` with CR LF. No `ffprobe`, web app, help or fonts. Linux only to test the program.

**Decisions:** `packaged.ts`, in this order: notes the arguments and sets `process.argv.length = 2`, since modules read them while they load; deletes every variable `/^(VIBE|KINORA|MEDIAMAX)_/i` and `PORT`; sets `MEDIAMAX_DATA` (settings folder), `_DB` (`worker.db`), `_LOG_DIR` (new in `config.ts`: `process.env.MEDIAMAX_LOG_DIR ?? <data>/logs`), `_NO_HWDETECT=1`, `_FFMPEG` (the one beside the program, never another); refuses. It knows nothing, `--tray` and `--test-cards <file>`; everything else is left out. Code 4 when the folder holds `vibe.db` or `mediamax.db`, or can't be written (tried with a file: `fs.access` doesn't look at Windows' rights). The lock is `BEGIN EXCLUSIVE` on `running.db` without waiting; taken: code 5; until Task 22 the program just stays up with it. `--test-cards` works in a temporary folder that goes at the end. `sea-config.json` with `execArgvExtension: "none"` and the option that hides node:sqlite's warning; the server's stays as it is.
**Version:** a program says of itself what stands in `config.ts:121`. `bundle` puts `version` there (an esbuild `onLoad`; it throws when the line isn't found), and both packers hand their `--version` over.
**Folders:** `folders.program` is the folder of `process.execPath`, packed or not; the others go by `ProgramData` on Windows and `HOME` elsewhere (`~/.vibe-worker-app`). For tests, also in Tasks 22 and 25, `worker-app.ts` makes a program folder: a copy of node (a link would lead to node's own folder), the bundle, FFmpeg, `pages/`, and a `page.key`. No variable leads anywhere else. Without `page.key` the page has `view` only.
**`ffmpeg` is gone:** no line to the server, which would go on giving films; a look every minute, and the page says: "A part of Vibe Worker is missing (ffmpeg.exe). A virus scanner may have removed it. Run the setup program again."

- [ ] **Step 1, tests:** started with nothing, `serve`, `--vibe-child=beat-this`, `worker --server … --data <a server's folder>`, each with `VIBE_DATA`, `Vibe_Db`, `VIBE_PORT`, `PORT` and `VIBE_FFMPEG` set: the server's folder is unchanged (hash, no new file), nothing listens on 8484, the database is `worker.db`; a folder with `vibe.db`: 4; a second start: 5, and after a hard end of the first it runs; the names it refuses are those of `config.ts:39–40`; one packed as 9.9.9 says so of itself; the bundle holds no `routes/`, `app.ts`, `index.ts`, `sea-entry.ts` of the server. `standalone`: the packed worker beside the packed server, whose database and port aren't touched.
- [ ] **Steps 2 to 5**, and pack the server as before.

### Task 14: Folders, account and task (B6: *Folders*, *The background task*)

**Files:**
- Create: `PW/vibe-worker-setup.ps1`, `scripts/lib/shared-ps1.mjs`, `scripts/worker-setup-test.ps1` (parts `Fresh`, `Refusals`; later `Modes`, `Update`, `Uninstall`), `scripts/windows-account-check.ps1`, `worker-app.yml`
- Modify: `scripts/package-worker.mjs`, `T/setup-scripts.test.ts` (22: `functionsOf` moves)
- Test: `T/worker-setup.test.ts`

**Interfaces:**
- Produces:

```js
function functionsOf(script: string): Map<string, string>;
function sharedPs1(read: (file: string) => string): string;   // the folder functions of the server's two scripts and the version comparison of its updater, as `shared.ps1`; throws "<file> has no <function>"
```
```
vibe-worker-setup.ps1 -Check -AppDir <dir> [-Mode background|tray]      refuses with a sentence and exit code 1, before anything is stopped or changed
                      -Stop -AppDir <dir>                               ends only what runs from that folder, then makes it ready: there, and closed
                      -Mode background|tray [-Person <SID>] [-Update]   folders, account, task, registry values; starts the task
                      -Uninstall [-RemoveData]
```
- `worker-app.yml` "Vibe Worker app": for pull requests that change `packaging/windows*/**`, `server/src/worker/**`, `server/src/worker-entry.ts`, `web/worker/**`, `scripts/*worker*`, `scripts/lib/{sea,shared-ps1}.mjs` or itself, and by `workflow_call` with `version` and `part`; job "Vibe Worker (Windows)", 25 minutes, older runs cancelled.

**Rights** (F full, M modify, R read and start). Owner everywhere: administrators; SYSTEM and administrators have F; nothing is inherited from above. In tray mode the account is the person.

| Folder | Worker's account | Person at setup | Everybody |
|---|---|---|---|
| `{app}` | R | R | R |
| `Vibe Worker` (settings) | M | – | – |
| `Vibe Worker Page` | M | R | R |
| `…\key` | R | R | – |
| `…\logs` | M | R | – |

**Decisions:** **First a trial on GitHub's machine**, by a task that runs as LOCAL SERVICE, one line `yes|no <what>` each: start another task whose list names that account; `ffmpeg.exe` from Program Files makes 2 s of film; make, rename and delete files and use node:sqlite where it has M; listen on 127.0.0.1; the question for graphics cards within 13 s; UDP broadcast and https out; `Stop-ScheduledTask` ends Node and its FFmpeg. A no to starting the task, the folder, FFmpeg or listening: the account is SYSTEM. The result goes into `docs/decisions.md`, the trial's job goes away.
`-Check` refuses a folder that holds, is, contains or lies in a Vibe server's program or data folder, whatever `Assert-OwnFolder` refuses today, one that can't be locked, and tray mode without a `TrayUser`. **Only administrators may change where the program lies, all the way up:** outside `Program Files` each folder above it belongs to administrators, SYSTEM or Windows' installer, gives nobody else a right to delete, rename or re-list it, and is no link; else it is refused, and the sentence names a place that works (`C:\Vibe Worker`, straight on a drive, or `Program Files`). A folder that is there already is taken when it is empty or was closed by this setup; else refused. A settings folder that isn't owned by administrators or SYSTEM is put aside as `Vibe Worker (before <date>)` and a clean one made. Contents are set item by item, stopping at links. `-Stop`: refuses what isn't a folder of its own; disable the task, `VibeWorkerTray.exe --quit` (Task 15; only from a folder that is closed already), end the task, then end by path what is left; then the program folder is there and closed, before a file is copied into it. Task `Vibe Worker`: at start-up and every 5 minutes, `IgnoreNew`, no time limit, also on batteries, `-Priority 4`, account `NT AUTHORITY\LOCAL SERVICE` without the highest level. Task names stand in quotes.
**The person at setup** (`TrayUser`): `-Person`, else `Get-SessionUserSid` (`tray-data-access.ps1:76`, shared too): whoever is signed in at the screen, also when Windows asked for another administrator's password. Nobody there (session 0): it stays as it was, or empty: then only administrators can change anything.

- [ ] **Step 1, tests:** `worker-setup`: `sharedPs1` holds the functions wanted and throws when one is renamed; none of the server's names (task, folder, registry key, AppId) stands in a file of the worker. `Fresh`, with the packed folder copied to its place, and **once more in `C:\Vibe Worker`, which the second account had made, empty, in both modes** (`Program Files` is locked by Windows itself): owner and list of all five folders exactly as above; a second, ordinary account: settings neither read nor written, key and logs not read, `page.json` read (until Task 22 the test puts one there, as the worker's account), program started, no file there changed, exchanged or added; the task runs as that account, at normal priority. `Refusals`: whole drive, a folder with a link in it, a server's folders, one with `vibe.exe`, `C:\Games\Vibe Worker` where the second account made `C:\Games`, a folder with somebody else's file in it, a link further up; a settings folder of the second account's making, with a link in it: put aside, nothing changed where the link leads.
- [ ] **Steps 2 to 5**, in the pull request.

### Task 15: The copy without an icon (B5, last paragraph)

**Files:**
- Create: `PW/VibeWorkerTray.cs` (C# 5; the icon itself comes in Task 24), `scripts/worker-tray-check.mjs`
- Modify: `worker-app.yml` (compile with `csc.exe` of the .NET Framework, then the check)

**Interfaces:**
- Produces: `VibeWorkerTray.exe --watch`, started by the worker, one line each way:

```
in    awake 1|0 · films <pid>,<pid> · done sleep · done shutdown
out   {"type":"hello","session":0,"sleepNotice":true,"sleepAfterS":1800}   sleepAfterS: the power plan on mains, 0 = never
      {"type":"state","battery":false,"awake":true,"cpu":[[<pid>,<ms>]],"sessions":[[<id>,true|false|null]]}   every 2 s; each session that is active, and whether it is locked
      {"type":"sleep"} {"type":"wake"} {"type":"shutdown"} {"type":"quit"} {"type":"error","what":"awake","code":<n>}
```
- `VibeWorkerTray.exe --quit`: tells every program of that name in its own folder, in all sessions, to end; exit code 0 when `vibe-worker.exe` and all icons of that folder are gone, 1 after 10 s.

**Decisions:** Awake by a power request with a reason that people can read (`powercfg /requests`); it ends with the program. Sleep by the notice for services, answered by up to 1.5 s of waiting for `done sleep`; shutdown by a window that is never shown. On battery only when Windows says so; "unknown" counts as mains. The quit events may be set only by SYSTEM, administrators and the program's own account. It ends when its input ends. Callbacks given to Windows stay in static fields; each line is flushed.

- [ ] **Step 1, check,** run as the signed-in runner and, by a task, as LOCAL SERVICE: `hello` with the right session, `sleepNotice` true and a `sleepAfterS`; `awake 1`: `powercfg /requests` names program and reason, `awake 0`: gone, the worker ended hard: gone; the time of a process given with `films` grows; as LOCAL SERVICE it sees the runner's session (else it takes the console's session, and the result says so); a shutdown message sent to its window: `shutdown`, answered within 1.5 s; `--quit` by an administrator reaches session 0, by an ordinary account nothing happens; input closed: gone.
- [ ] **Steps 2 to 5**, in the pull request; in the report how much memory it takes.

### Task 16: Awake, sleep and load (B5: kept awake, goodbye before sleep, free share)

**Files:**
- Create: `W/watch.ts`, `W/load.ts` (pure)
- Modify: `W/main.ts`, `T/worker-program.ts` (a stand-in for the copy, a Node script that speaks its words)
- Test: `T/worker-watch.test.ts`, `T/worker-load.test.ts`, `T/worker-reconnect.test.ts`

**Interfaces:**
- Uses: Task 4, the words of Task 15, `cpuTimes` (`speedTest.ts:30`).
- Produces:

```ts
// WorkerProgram gets:  leave(why: 'sleep'): Promise<void>;  comeBack(): void;
interface WatchState { battery: boolean; awake: boolean; cpu: [pid: number, ms: number][]; sessions: [id: number, locked: boolean | null][] }
const watchTiming = { answerMs: 1500, againMs: [5000, 10_000, 20_000, 60_000], stillMs: 1_800_000, afterMs: 120_000 };
const watchSpawn: { run(): ChildProcess | null };   // null: there is none (Linux, by command)
class Watch { constructor(on: { state(s: WatchState | null): void; sleep(): Promise<void>; wake(): void; shutdown(): Promise<void>; quit(): void });
  awake(on: boolean): void; films(pids: number[]): void; readonly sleepAfterS: number | null; close(): void }
function keepsAwake(runs: WorkerRun[], lastEndedAt: number | null, now: number): boolean;   // pure
interface LoadSample { at: number; busyMs: number; threads: number; ownMs: number; films: ReadonlyMap<number, number> }
interface Load { others: number; free: number }   // 0 to 1. others: without all films of ours; free: a card's film counts as taken
function loadBetween(a: LoadSample, b: LoadSample, onCard: (pid: number) => boolean): Load | null;   // null: leave this one out
```

**Decisions:** `leave`: the goodbye is out (1 s at most), the line closed, converters stay, no new try; after 20 s without `comeBack` it connects by itself. `comeBack` connects at once and looks at cards and speeds anew (after Windows' fast start-up nothing else would). Awake while a run isn't over and hasn't stood still for 30 minutes, and 2 minutes after the last one. A sample is left out when a converter of ours ended in it, while a speed test runs, and when a process number comes again with a smaller time. Without the copy (it comes again after 5, 10, 20, then every 60 s, said once in the log): battery no, free share unknown.

- [ ] **Step 1, tests.** `worker-reconnect`: "leaves before sleep": last word `{ type: 'goodbye', why: 'sleep' }`, the converter lives, no new connection for 20 s, after `comeBack` the hello names the run; asleep for 120 s: the converter ends. `worker-watch`: awake while a film counts, also while its converter rests; a film that its viewer has paused: 30 minutes; 2 minutes after the last one; the goodbye is out before `done sleep`; `shutdown` and `quit` stop the program with their word; a copy that dies, and one that can't be started. `worker-load`: a film on the processor doesn't count as taken, one on a card does; one that ends; a number used again; a busy neighbour of one thread in four: `others` 0.25.
- [ ] **Steps 2 to 5**, with `worker-socket`, `speed-test`.

### Task 17: In use, paused, on battery; a busy PC isn't a broken card (B5)

**Files:**
- Modify: `W/guest.ts` (the class that is there), `W/main.ts` (305, 473: `guest.paused` → `guest.rests`), `S/services/hwdetect.ts` (547), `S/services/transcoder.ts` (3685)
- Test: `T/worker-guest.test.ts` (new), `T/cards-aside.test.ts` (beside 2187), `T/hardware-test.test.ts`

**Interfaces:**
- Uses: `WatchState`, `Load` (16), `helperNow(id).free`.
- Produces:

```ts
const guestTiming = { lookMs: 30_000, restMs: 5000, inputMs: 300_000, reportMs: 15_000, busyShare: 0.5, busyWindowMs: 60_000, shareWindowMs: 10_000, freeStep: 0.05 };
interface SessionReport { session: number; idleMs: number; fullScreen: boolean; locked: boolean; remote: boolean; going?: 'sleep' | 'shutdown' }   // from an icon, Task 24
// class Guest, besides what it has. The switch is kept in the worker's database, 'workerOnlyWhenUnused'
onlyWhenUnused: boolean; report(r: SessionReport): void; watched(s: WatchState | null): void; load(l: Load | null): void;
readonly busy: 'input' | 'fullScreen' | 'programs' | 'noReport' | null; readonly remote: boolean; readonly rests: boolean;   // rests: paused, on battery or beside a full-screen program: no test of speed or line now
const remoteDesktop: { now(): boolean };   // hwdetect.ts: false; Task 25 puts `guest.remote` in, in tray mode
```

**Decisions:** In use: a key or the mouse in the last 5 minutes, a full-screen program, or others have taken more than half of the processor over the last 60 s, which then holds for 5 minutes. A session that is active and not locked, and whose icon hasn't reported for 15 s, counts as in use; a locked one without a report doesn't. Without the copy `free` is unknown, and the PC counts as in use while the switch is on. A worker by command says all of this as today. `free` over 10 s, told when it changed by 0.05 and at most every 5 s; everything else at once. Being in use holds no test back. On battery the hardware test itself, some seconds, runs too, so that report and entries are there; speed and line wait.
**Over Remote Desktop** (`remoteDesktop.now()`) a card that fails is stored as `incomplete`, as one without a free place is, not as broken. When that ends and a card in the report is incomplete or doesn't work, `main.ts` calls `detectHardware` once: by itself a test begins anew only between background and desktop (`hwdetect.ts:312`), and both of these are the desktop.
A card that hangs twice isn't suspected while other programs leave less than 0.1 of that helper's processor (`TOO_BUSY` *(start)*); the film moves on as ever.

- [ ] **Step 1, tests** with a clock: 299 s after a key in use, 301 s not; full screen; others at 0.51 over 60 s yes, at 0.49 no; no report; locked without one; signed out; two sessions; no copy, with the switch on and off; both switches after a restart; how often the server is told; **Review Focus 3:** on battery at the start there is a report, but no figure and no test of the line; on mains the first figure comes within a minute; a full-screen program holds speed tests back, somebody at the keys doesn't. `hardware-test`, with made-up reports: a card fails over Remote Desktop, then somebody sits at the PC: one test, and it works; remote again: none. `cards-aside`: "a worker's card hangs twice on a busy PC: the film goes on elsewhere, and nobody is to blame": `free` 0.05: not set aside; 0.6 and unknown: set aside.
- [ ] **Steps 2 to 5**, with `worker-socket`, `worker-line`, `share-jobs`.

### Task 18: Rules and texts of every state (B1, the main way through and the table of states)

**Files:**
- Create: `shared/src/workerPage.ts` (types only, imports nothing; copied to `W/` and `web/worker/`), `web/worker/lines.ts`, `web/test/worker-states.ts` (a made-up page for each row)
- Modify: `scripts/sync-types.mjs`, `shared/src/computerLines.ts` (`codeText`), `shared/src/locales/*` (about 110 keys `worker.*`), `T/i18n.test.ts`
- Test: `web/test/workerLines.test.ts`

**Interfaces:**
- Produces:

```ts
type ServerProblem = 'blocked' | 'certificate' | 'notHome' | 'proxied' | 'elsewhere' | 'self' | 'notSetUp' | 'serverTooOld' | 'workerTooOld' | 'another' | 'nothing' | 'badAddress';
interface SeenServer { key: string /* id@address:port */; id: string; name: string; address: string; url: string; version: string; checking: boolean; problem: ServerProblem | null }
type PageStep = 'welcome' | 'server' | 'approval' | 'hardware' | 'done' | 'status';
interface PageStatus { link: 'ok' | 'away' | 'removed' | 'unknown' | 'posing' | 'twice' | 'versions'; why: ServerProblem | null; lostMs: number | null; films: number; paused: boolean; battery: boolean;
  inUse: boolean; noIcon: boolean /* in use, because somebody's icon says nothing */; testing: boolean; broken: 'ffmpeg' | 'nothing' /* no device passes */ | null; hasCard: boolean; othersHaveCard: boolean;
  update: { to: string; waits: 'films' | 'admin' | null; failed?: true } | null }
interface WorkerPage { version: string; startId: string; access: 'view' | 'full'; step: PageStep; name: string; serverName: string | null; status: PageStatus | null;
  full: null /* always, with 'view' */ | { mode: 'background' | 'tray'; server: SeenServer | null; onlyWhenUnused: boolean; sleepsAfterMin: number | null; search: { sinceMs: number; found: SeenServer[] } | null;
    typed: { text: string; problem: ServerProblem | null } | null; confirm: { typed: string; seen: string } | null /* the server there names another address */;
    pairing: { code: string | null; ended: 'declined' | 'expired' | 'full' | 'tooOften' | 'off' | 'brokenOff' | null; againInMs: number | null } | null;
    hardware: { test: 'running' | 'done' | 'unfinished' | 'broken'; error: string | null; againInMs: number | null; processor: { name: string; fullHd: number | null } | null;
      cards: { name: string; works: boolean; error: string | null; fullHd: number | null; fourKHdr: number | null }[]; fourKHdr: number | null /* of the best device */;
      cardNeedsDesktop: string | null; remote: boolean; battery: boolean; networkMbps: number | null } | null } }
type PageAction = 'name' | 'search' | 'address' | 'connect' | 'goOn' | 'stop' | 'askAgain' | 'test' | 'onlyWhenUnused' | 'continue' | 'mode' | 'forget';
// web/worker/lines.ts, pure; `Line` from computerLines.ts
interface PageLine extends Line { does?: { key: string; what: PageAction | 'why' | 'details'; body?: object }[]; strong?: true }
function serverLines(p: WorkerPage): PageLine[];   // and approvalLines, hardwareLines, doneLines, statusLines, headline first
const codeText = (code: string): string;   // computerLines.ts: '482913' → '482 913' with a no-break space
```

**Decisions:** The design's words for every row of its table and its main way through; `filmsAtOnce` and the words of states from `computerLines.ts`; "Other computers", "Admin" and "Overview" from the menu's own keys. Beside them:

| What | Line |
|---|---|
| card with 4K HDR ≥ 1.5 | "{card} works: good for 4K films."; the processor then under Details |
| card below that / without figures | "{card} works: about {count} Full HD films at a time." / "{card} works." |
| processor 3.0 / 1.5 / 1.49 / 0.99 / no figure | about 2 / about 1 / one when the others are busy / too much, smaller ones / "It converts with its processor." |
| best 4K HDR < 1.3 | "4K HDR films go to other computers when they can." Unknown: nothing |
| network < 150 and best 4K HDR ≥ 1.3 | "Large 4K films go to other computers or stay on the server. A cable helps." |
| on battery | "Plug it in: on battery Vibe Worker neither tests its speed nor converts." |
| nothing passes | "Vibe Worker can't convert on this computer yet." with Why and Test again; Done then says "{name} is approved, but can't convert films yet." |

Status, the first that holds: removed · not recognised, posing, twice · versions · broken · can't be reached · paused · on battery · in use · testing · converting · ready. The three from paused on with films there add "{count} films are finished here first." "Update ready" stands under it: "Vibe {version} comes when no film is converted here." or "An admin can update it under Other computers."

**Texts that the design only describes, or doesn't have:**

| Where | Lines |
|---|---|
| No server found; the paired one out of reach for 30 s | "Is the computer with Vibe switched on?" · "Are both computers on the same network?" · "Is the network of the computer with Vibe set to Private in Windows' settings?" · "Vibe on the server is older than {version}: update it first." · "Switch off a VPN on either computer." ‹Type the address› |
| Problems of a server | checking "Asking {server}…" · blocked "{server} answers, but its page can't be reached. A firewall on that computer probably blocks port {port}." · certificate "The certificate of {address} isn't accepted here. Type the plain address that you use at home." · notHome "{address} isn't an address at home. Type the server's address at home. For everything else pair with a command." · proxied "Something between the two computers passed the request on (a proxy or a second router). Type the server's own address, or try again." · notSetUp "Open {address} and finish setting it up first." · serverTooOld "Vibe on {server} is too old for Vibe Worker {version}: update it first." · workerTooOld "Vibe Worker is too old for this server. Get the new one there under Other computers." · another "This is another Vibe server. To help that one, press Change server." · nothing "No Vibe server answers at {address}." · badAddress "This isn't an address. Example: 192.168.1.20" |
| Approval, under the design's sentence | "In a browser, or in the newest version of Vibe's phone app." |
| Approval, over: [Ask again] ‹Back› | declined "{server} said no." · expired "Nobody approved it within 10 minutes." · full "Too many computers have asked there. Try again in {count} minutes." · tooOften "You have asked five times. Try again in {count} minutes." · off "{server} takes no new computers now. An admin can switch that on under Other computers." · brokenOff "The connection to {server} broke off." |
| Status: [Ask again] ‹Change server› | removed "An admin has removed this computer." · unknown "{server} doesn't recognise this computer any more." · posing "{server} was set up again, or another computer is posing as it." · twice "Another computer uses the same pairing. Was this disk copied?" [Pair this computer anew] |
| Status | away with notHome "This computer isn't at home now.", else the problem's line · noIcon "Vibe Worker's icon is closed for somebody who is signed in, so this computer counts as in use. Open Vibe Worker from the Start menu." · update failed "The update to {version} didn't work. It is tried again tomorrow." |
| The page itself | "Vibe Worker is starting again…" · "Vibe Worker doesn't answer. Open it from the Start menu, or from its icon next to the clock (it may be behind the small arrow)." · "To change something, open Vibe Worker from the Start menu, signed in as the person who set it up." · "Nothing was changed." |

- [ ] **Step 1, tests:** each row of the design's table and of both tables above, in five languages: no `{` is left, nothing English but names in another language; every value of `ServerProblem`, `link`, `broken` and `ended` has its line; 1, 2 and 5 films and minutes in Romanian and French; no line about a processor has "only", "no" or "fallback", nor their translations; the order of the status, two states at once each time. `i18n`: every key `worker.` in every catalogue, with a control.
- [ ] **Steps 2 to 5**, with `i18n`, `computerLines` and the web suite.

### Task 19: The page's server (B3: another website, another person on that PC)

**Files:**
- Create: `W/page.ts` (`node:http`, nothing of the server's API), `W/pageKeys.ts`
- Test: `T/worker-page.test.ts`

**Interfaces:**
- Uses: `WorkerPage`, `PageAction` (18).
- Produces:

```ts
interface PageDeps { files: string /* folder of the page */; key: Buffer; startId: string; state(access: 'view' | 'full'): WorkerPage; act(what: PageAction, body: Record<string, unknown>): Promise<void> | void;
  pause(on: boolean): void; report(): HwDetectReport | null; session?(body: unknown): unknown /* Task 24 */; cards?(body: unknown): void /* Task 25 */; firstPort?: number }
function startPage(d: PageDeps): Promise<{ port: number; askedAgoMs(): number /* since the last look at the state */; close(): Promise<void> }>;
function makeTicket(key: Buffer, o: { startId: string; port: number; at?: number; nonce?: Buffer }): string;
function helloProof(key: Buffer, port: number, challenge: string): string;
```
```
ticket = "t1." + ms + "." + nonce + "." + HMAC(key, "ticket\n" + startId + "\n" + port + "\n" + ms + "\n" + nonce)   nonce: 16 random bytes. Opened as http://127.0.0.1:<port>/#ticket=<ticket>
secret = "s1." + untilMs + "." + nonce + "." + HMAC(key, "tab\n" + port + "\n" + untilMs + "\n" + nonce)   for this port and 2 h (start), in the header x-vibe-tab
hello  = HMAC(key, "hello\n" + port + "\n" + challenge)   HMAC-SHA256; all as base64url without "="
```

**Decisions:** 127.0.0.1 only: 8485, else the next free one; EADDRINUSE and EACCES both mean "next", and first it is asked whether somebody answers there. `Host` must be exactly `127.0.0.1:<port>`, else 403; `GET /` as `localhost` is sent on. Every answer has the policy `default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, `X-Frame-Options: DENY`, `nosniff`, `no-referrer`, `same-origin` for opener and resource, `no-store`, and no CORS header. Under `/local/`: `Sec-Fetch-Site`, when it is there, is `same-origin` or `none`; anything but GET needs its own origin with the port, or no `Origin` together with the header `x-vibe-worker`. Bodies up to 16 KB (else 413), known actions only, the list of files is read at the start.
For everybody: `GET /local/hello?c=`, `/local/state` (`view`: name, server's name, status), `POST /local/open` (a ticket for a secret), `/local/pause { on }`, `/local/session`. With the secret: `POST /local/do/<action>`, `GET /local/report`. With a ticket in the header `x-vibe-ticket`: `POST /local/cards`. A ticket is good once, for a minute, for this start and port. The secret outlives a restart, on its own port only. An action answers when it has begun; the same one twice does nothing the second time.

- [ ] **Step 1, tests** with raw requests: key 32×01, nonce 16×02, `start1`, 8485, 1767081600000 → `t1.1767081600000.AgICAgICAgICAgICAgICAg.uaaZnIDPmaJGRO77qfrsR8DRi7D6NwT3yU8kmTFxQvg`, `helloProof(key, 8485, 'abc')` → `09yHnSSPrWGV5ryouTqYWXwkn-C2Sr1po21oN6uH9k0` (the icon is tested with the same two); another `Host`; the origin of another site, `null` and `http://127.0.0.1:8484`: 403 and nothing has changed; no origin only with the header; a ticket twice, after 61 s, after a restart, for another port; the secret after a restart: good; for another port, also after a restart, and after 2 h: not; `/local/cards` without a ticket: 403; `view` has `full: null` at every step; a taken port, also with EACCES: the next one; a path that leads out of the folder: 404.
- [ ] **Steps 2 to 5.**

### Task 20: The page's frame; Welcome, Server, Approval (B1)

**Files:**
- Create: `web/worker/{index.html,main.tsx,i18n.ts,texts.ts,virtual.d.ts,parts.tsx,ask.ts,Welcome.tsx,FindServer.tsx,Approval.tsx}`, `web/vite.worker.config.ts`, `scripts/worker-pages-check.cjs` (parts `states`, `guard`)
- Modify: `web/package.json` (9: `… && vite build -c vite.worker.config.ts`), `web/tsconfig.json`, `ci.yml` (job `e2e`: the check after the browser test)
- Test: `web/test/workerTexts.test.ts`

**Interfaces:**
- Uses: Tasks 18 and 19; `askAgain`, `ui.tsx`, `hwText.ts`, the styles of the server's wizard.
- Produces: `web/worker/dist/`; `Card({ step, children })`, `Steps({ at })`, `Lines({ lines, onAction })`; `state(): Promise<WorkerPage>`, `act(what: PageAction, body?: object): Promise<void>`, `open(): Promise<void>` (ticket out of the address for a secret in `sessionStorage`, then the address is cleared); `PICKED: RegExp`, the keys that go into the page.

**Decisions:** Root `worker`, `base: './'`, out `worker/dist`, never into `web/dist`. A small plugin puts the picked keys in, one file for each language, and takes `web/worker/i18n.ts` for the web app's `i18n` (paths compared after Vite's `normalizePath`: Windows). The mark is `MARK_FULL`, since `BrandLogo` needs the app's state. Language: the browser's, else English. It asks every 2 s and at once when the tab is seen again (after a missing answer first without its secret); the step is the worker's, not the tab's.
Bodies: `name { name }` (60 characters; empty: the PC's own), `address { text }`, `connect { key }`. One server: its card with [Connect]; several: a list to pick from; `checking` or a problem: no Connect. The address field opens by itself for `elsewhere` (empty) and after 10 s without an answer. [Open Vibe at home] opens a new tab at the server's `/admin`; the code isn't to be translated by the browser.

- [ ] **Step 1, tests.** `workerTexts`: every key that the page and the parts it uses name is picked and in every catalogue, with a control. The check, with every state of `worker-states.ts` for these steps, in five languages, at 360 and 1100 px: no sideways scrolling, no error in the console, its buttons there and 44 px high; from Welcome to the code by keyboard alone; `guard`: the built page works under the policy, another site can't show it in a frame nor act on it; the main script under 400 KB.
- [ ] **Steps 2 to 5**, with the web suite, `npm run build`, `node scripts/e2e-smoke.cjs`; pictures into the report.

### Task 21: Hardware test, Done and the status page (B1)

**Files:**
- Create: `web/worker/{HardwareTest,AllSet,Status}.tsx`
- Modify: `S/services/hwdetect.ts` (`measureSpeeds` 1120–), `W/main.ts`, `shared/src/locales/*` where a text needs it
- Test: `T/hardware-test.test.ts`, `scripts/worker-pages-check.cjs`

**Interfaces:**
- Produces: `lookAtSpeeds(): void` in `hwdetect.ts` (looks at once instead of at the next minute; for a device whose test had failed too). "Test again" = `detectHardware`, then that.

**Decisions:** A worker's first speed test begins right after its hardware test instead of at the next minute; otherwise tests run when they do today, the server's own too. A processor with one or two threads whose test failed is due again after "Test again". `test` is `running` until the processor has a figure or can't be measured, 3 minutes at most *(start)*, then `unfinished`, again in 10 minutes. [Continue] always works. The switch *Convert only when nobody uses this computer* saves at once. ‹It isn't there› and *Change server* ask first, then `forget`. Where a card works only while signed in, the processor is picked and the other choice is `mode { mode: 'tray' }`.
Status: headline, lines, Pause or Go on for everybody; with the secret *Test again*, *Change server*, *Settings* (the switch, background or tray), and *Ask again*, the address field and `confirm` where Task 18 has them. No answer: "… is starting again…", after 60 s "… doesn't answer. Open it …"; another `version` in the state: the page loads itself anew.

- [ ] **Step 1, tests.** `hardware-test`: the first figure comes without waiting for the minute; `lookAtSpeeds` twice runs one test; beside a film it waits; a server of its own is as before. The check: every row of Task 18's tables and of the status, running, 3 minutes over; the worker is gone for 70 s and back; it is back on another port; the clock jumps by 20 minutes while a code is shown: never an old code.
- [ ] **Steps 2 to 5**, with `speed-test`, `worker-line`, web suite, `worker-pages-check` whole.

### Task 22: The parts wired to the page (B1, B2 *during the first day after setup*)

**Files:**
- Create: `W/pageData.ts` (pure)
- Modify: `W/app.ts`, `S/routes/workers.ts` (`plainName` 271 → `S/util/deviceName.ts`)
- Test: `T/worker-page-data.test.ts`, `T/worker-app-setup.test.ts` (the real program, a real server, a made-up search)

**Interfaces:**
- Uses: `startWorker` (4), `searchServers`, `serverAt`, `followServer` (5), `About` (9), `join`, `pairedServer`, `askedServer` and what sets them (11), `provenWay`, `leaveForGood` (12), `folders`, `trial`, `worker-app.ts` (13), `Watch`, `keepsAwake`, `loadBetween` (16), `Guest` (17), `startPage` (19), `lookAtSpeeds` (21).
- Produces: `workerPage(p: PageParts, access: 'view' | 'full', now?: number): WorkerPage`, `PageParts` one function for each source; row `workerPage` `{ format: 1, name, at: 'hardware' | 'done' | 'status', setupAt }` in the worker's database.

**Decisions:** `startApp`: lock, page (writes `page.json`), copy, then, with a server that is `asked` or paired and `ffmpeg` in its place, `startWorker` by `provenWay(() => askedServer() ?? pairedServer())` with `followServer`. **Step:** no name yet → welcome; a pairing that runs, or has ended without a yes → approval; no paired server → server; else the row's `at`, which `continue` moves on by one and `forget` sets back. `stop` ends a pairing or a `confirm` and puts away what is left of it.
`FoundState`: this-pc → self, not-set-up → notSetUp, unreachable → blocked; `AddressError`: bad_address → badAddress, not_home → notHome, certificate, all else nothing. The search runs as `page` while the state was asked for within 10 s; `quiet` with the page closed, once a minute, during the first 24 h after `setupAt` (written when an unpaired worker starts for the first time, and by *Change server*) and only before pairing. A refused pairing: `pairing_off` → off, `too_many_codes` → tooOften, other `too_many_*` → full, `this_computer` → self, `not_set_up` → notSetUp, `not_home`, `proxied`, `certificate` as they are; `version` → serverTooOld or workerTooOld; `otherAddress` → `confirm` when typed, `elsewhere` when found. What is a `ServerProblem` stands at the server, with a paired one in the status (`why`). The link: removed, unknown, changed → posing, taken → twice, version → versions, all else away with why. Best 4K HDR: the largest of the cards' figures and the processor's × 0.34 (`speedFactors.processor.above1080Hdr`). `test.json` `thisComputer` lets it pair with a server on the same PC.
**`asked`, after `brokenOff` or at a start:** tried until its 10 minutes are over. Let in: `keepServer`, on to Hardware. `unknown`, `removed` or time over: `forgetAsked`, Approval with `brokenOff`, no Windows message.
**`askAgain` with a paired server** (removed, unknown, posing; twice, after `renewIdentity`): its line stops, and `join` runs at the stored address without `serverId`. It stays the paired one until `approved`; after a no ‹Back› leads to the status page, and its line begins again.
**`address` with a paired server** (out of reach for 30 s; the search doesn't find one in a container): `serverAt`; another id is `another`, else `Follower.typed`. If that server names another address: `confirm` once, then `agreed`. Only a line that is let in stores the address. No new code, no new Approve.

- [ ] **Step 1, tests.** `worker-page-data`: each state of each source gives its field; the order of steps, `continue` from Hardware to status; `view` never has `full`; a code never outlives its pairing. `worker-app-setup`: from Welcome to status *Ready* by the page's own actions, with the same code on both sides; closed and opened again at each step; Approve comes 9 minutes later, and the PC is ended hard right after: at the next start it goes on at Hardware by itself; the word `approved` lost on the way: the same; the PC off while it waits, and nobody approves: Approval with `brokenOff`; after Decline no line begins; removed, unknown and posing: *Ready* again after *Ask again* and one Approve, and after Decline the old key is still there; a typed server moves to another port, its new address is typed: still paired; `ffmpeg` taken away: no line, `broken`; back: *Ready*; two tabs at once; *Change server*: the first server has forgotten it.
- [ ] **Steps 2 to 5**, with `packaged-worker`, `worker-app-line`, `worker-page`.

### Task 23: The setup program (B1, B6)

**Files:**
- Create: `PW/vibe-worker.iss`, `scripts/build-worker-installer.mjs` (`--version`, `--fast`)
- Modify: `worker-app.yml` (builds it, artifact `vibe-worker-windows-x64`), `scripts/worker-setup-test.ps1` (`Fresh` and `Refusals` through it; `Uninstall`)
- Test: `T/worker-setup.test.ts`

**Interfaces:**
- Uses: Tasks 13 to 15, 20. Until Task 24 the icon's `--autostart on|off` and `--open` only end with 0, and `--leave` with 1.
- Produces: `vibe-worker-<v>-windows-x64-setup.exe [/VERYSILENT] [/TASKS="background" | "tray,tray\autostart"] [/FROMUPDATER=1]` and its `.sha256`; exit code 7.

**Decisions:** English: licence, folder, "How should Vibe Worker run?" with the design's two choices and its last line, start. `background` stands first and is picked. Order: `-Check` → `-Stop` (which also closes the folder) → files, icon last → `-Mode` → updater (Task 26). An update that is refused leaves the old one running. The mode comes from `/TASKS`, else from `ServiceMode`, else `background`, never from Inno's own memory (`UsePreviousTasks=no`). Where the server's AppId is installed: "Vibe Worker is for other computers: here it wouldn't take any load off. Install it all the same?", No picked; silent: on, with a line in the log. `{app}\pages` is emptied first. The Start menu gets "Vibe Worker" (`--open`), for Windows 11 hides new icons, and a closed one has to come back. The last page starts the icon with `--open`; silent without the updater the icon alone; with `/FROMUPDATER=1` nothing. Both run with `runasoriginaluser`, like `--autostart`. No firewall rule, no machine-wide variable.
**Uninstalling** asks Yes or No about settings and key; silent keeps them. On Yes `--leave` comes first (Task 24), so that the server says "… has left"; if it couldn't, the last window says "Remove this computer in Vibe under Admin → Other computers too." The sign-in entry of `TrayUser` goes as well, under `HKU\<SID>` when that is loaded.

- [ ] **Step 1, tests.** `worker-setup` reads the `.iss`: AppId, `background` before `tray`, `-Check` before `-Stop`, task names in quotes. Script: without `/TASKS` it is the background; the page answers, `page.json` is right, the Start menu's entry opens it; `Fresh` with `/DIR="C:\Vibe Worker"` as in Task 14, in both modes, and the same rights after an update; over itself while a converter runs: none is left behind; the refusals end with 7 and the old one goes on; uninstalled: no task, key, sign-in or Start menu entry, process, converter or program folder, the settings stay, with `-RemoveData` they don't.
- [ ] **Steps 2 to 5**, in the pull request; the size (53 to 56 MB expected) goes into the report.

### Task 24: The icon (B1, B5 *The icon*, B6 *The page*)

**Files:**
- Create: `PW/vibe-worker.ico`
- Modify: `PW/VibeWorkerTray.cs`, `W/app.ts` (`/local/session`), `T/worker-app-setup.test.ts`, `scripts/worker-tray-check.mjs`, `scripts/worker-setup-test.ps1`

**Interfaces:**
- Uses: Task 19's hello, ticket, `/local/session`, `/local/pause`; `SessionReport` (17).
- Produces: the icon for one session: menu with the state, *Open*, *Pause* or *Go on*, *Open logs*, *Close this icon*; `--open`, `--autostart on|off`; `--leave` for the uninstaller: a ticket, then `forget`, code 0 when the server has heard it, else 1, 3 s at most. The answer of `POST /local/session`: `{ state, films, serverName, paused, onlyWhenUnused, message: 'removed' | 'unknown' | 'changed' | 'update' | null, switchTo: 'background' | 'tray' | null }`.

**Decisions:** Every 5 s it reports its session: idle time (`GetLastInputInfo`; a time in the future counts as 0), full screen (a full-screen or presentation state of Windows, or the window in front covers its whole screen and isn't the desktop), locked, Remote Desktop, and `going` before sleep and shutdown, where session 0 may hear nothing. `app.ts` gives the report to `guest.report`; `going` is `program.leave('sleep')` for both words, never `stop`: every account may report, so the line comes back by itself after 20 s (Task 16). `--open`: "Starting…", up to 60 s until the worker proves with its key that it is the one that answers, then the browser with a ticket; else "Vibe Worker didn't answer" with *Open logs*. Whoever may not read the key opens the page without a ticket; another administrator has *Change settings…*: the icon starts itself once with Windows' permission, only to make the ticket; the ordinary one opens the browser. A second start without `--open` ends silently. Windows messages, once each: removed by an admin, not recognised any more (`changed`: "{server} was set up again, or another computer is posing as it. Open Vibe Worker."), an update went wrong. *Close this icon* asks first while `onlyWhenUnused` is on, for this computer then counts as in use while somebody is signed in.
Told to quit while the task "Vibe Worker updater" runs, it leaves a waiting script behind: until that task no longer runs, 1 h at most, 2 s more, then it starts the icon if none runs in this session. (Started through the shell with a hidden window: without a console PowerShell does nothing; the path in single quotes, `'` doubled.)

- [ ] **Step 1, checks:** the two values of Task 19 come out of the C# too; one icon after setup, and one after a second start; a moved mouse: `idleMs` is small and grows afterwards; a window over the whole screen: `fullScreen`; the menu for a made-up answer of each state; `--quit`: icon and copy are gone, and a stand-in server has heard `goodbye`; another program answers on the port: no ticket goes there, the message comes after 60 s; the second account can't make a ticket, but can pause; `--leave`: the server has forgotten this computer. `worker-app-setup`: a report with `going`: the goodbye is out, the converter lives, the line is back after 20 s.
- [ ] **Steps 2 to 5**, in the pull request.

### Task 25: Tray mode, switching, and the account for the cards (B1 *works only while signed in*, B6)

**Files:**
- Modify: `PW/{VibeWorkerTray.cs,vibe-worker-setup.ps1}`, `W/{app,packaged}.ts`, `S/services/hwdetect.ts`, `scripts/worker-setup-test.ps1` (part `Modes`)
- Test: `T/hardware-test.test.ts`, `T/packaged-worker.test.ts`

**Interfaces:**
- Uses: `testEncoders` (`hwdetect.ts:590`), `withQsvFallback`, `planCandidates`, `askCards`; page action `mode` (18), `/local/cards` (19).
- Produces: `tryCards(): Promise<{ key: string; name: string; works: boolean; error: string | null }[]>` (no report is read or stored; neither processor nor adapters of unknown make); `vibe-worker.exe --test-cards <file>` writes `{ "cards": […] }` beside it and renames, code 0 also when a card fails; in the script `Select-Account($asService, $asSystem)`.

**Decisions:** Tray mode: the icon starts `vibe-worker.exe --tray` hidden, with its output in `logs\worker-console.log`, and starts it again when it ends, but gives up after 5 ends within 30 s. The worker says goodbye and ends when its input ends: Exit, signing out and a crash of the icon all end it cleanly. *Exit* here, *Close this icon* in background mode. `--open` by anybody but `TrayUser` starts no worker; if none answers it says "Vibe Worker runs here only while the person who set it up is signed in."
**Switching** from page or icon: the worker answers the icon with `switchTo`, and only the icon of the person at setup (`TrayUser`) starts the script with `-Mode`, `-Person <SID>` and Windows' one question. Refused: "Nothing was changed." The person's own sign-in entry is written by the icon, not by the elevated script. The hardware test then runs anew by itself. In tray mode `remoteDesktop.now` is `guest.remote` (Task 17).
**Cards:** setup runs `--test-cards` as LOCAL SERVICE, at most 60 s; if a card fails there, also as SYSTEM. `Select-Account`: SYSTEM only if a card works there alone; no card, all work or none works: LOCAL SERVICE. An update keeps `Account`. If a card works in neither, the icon tries it in the person's session and tells the page (`/local/cards`): that is `cardNeedsDesktop`.

- [ ] **Step 1, tests.** `hardware-test`: `tryCards` with a card that works, one that fails, one that works only with low power or over DXVA2, a virtual display: not named; no card: `[]`; the stored report is unchanged. `packaged-worker`: `--tray` says goodbye and ends when its input ends. `Modes`: there and back as the icon does it; public key and server id are the same afterwards; the sign-in entry stands in one place only, never in both; setup started by a second administrator in the runner's session: `TrayUser` is the runner, whose icon can make a ticket; an update keeps the mode; the table of `Select-Account`; GitHub's machine has no card: LOCAL SERVICE.
- [ ] **Steps 2 to 5.**

### Task 26: The updater (B6, *Updates*)

**Files:**
- Create: `PW/update-vibe-worker.ps1`, `W/update.ts`, `S/util/semver.ts` (`compareSemver` moves there; `updates.ts` hands it on)
- Modify: `W/app.ts`, `PW/{vibe-worker.iss,vibe-worker-setup.ps1}`, `scripts/worker-setup-test.ps1` (part `Update`)
- Test: `T/worker-update.test.ts`

**Interfaces:**
- Produces:

```ts
type UpdateState = 'fetching' | 'fetched' | 'installing' | 'gone' | 'failed';
type UpdateResult = { ok: boolean; version: string; step: 'fetch' | 'install'; reason: null | 'gone' | 'offline' | 'checksum' | 'setup'; message: string; at: string };   // {app}\updates\result.json
const updateTiming = { againMs: 4 * 3_600_000, afterFailureMs: 24 * 3_600_000 };
class Updates { constructor(o: { serverVersion(): string | null; stop(): Promise<void>; say(s: UpdateState): void; run?: (task: string) => Promise<void> });
  asked(m: { version: string; install: boolean; byHand?: true }): void; close(): void }
```

**Decisions:** `update-request.json` `{ version, step }` in the settings folder, then the task is started: once to fetch, once to install. Taken is only a version `^\d+\.\d+\.\d+(-[0-9A-Za-z.-]{1,40})?$` that is the server's own (`serverVersion`: the `version` of the last `about`, which comes before any `update`) and newer than this one. The task (SYSTEM, 1 h; everybody may read its state, only the worker's account may start it) fetches `<UpdateBase>/v<version>/vibe-worker-<version>-windows-x64-setup.exe` and `SHA256SUMS.txt`, `UpdateBase` being this repository's downloads unless the registry says otherwise, compares after the download and again before it runs, and never asks GitHub's API. **Without a request it does nothing**, with one exception (**Review Focus 5**): the checked file and `installing.json` stay until setup has ended; the task also starts with Windows, compares once more and finishes that one.
404 is `gone`; no answer, a full disk or anything unknown while fetching is `offline`: both quiet, again after 4 h. `checksum` and `setup`: a Windows message and `update.failed` on the page, again after 24 h or by hand. Before `install` the worker says goodbye with `update`.

- [ ] **Step 1, tests.** `worker-update`: a version that isn't the server's, the same, an older one, a text that is none: refused; `gone`, `offline`: quiet, again after 4 h; `checksum`, `setup`: `failed`, again after 24 h, also after a restart, or by hand; first fetched, then installed only at `install: true`; paired with `z`, the server comes back as `z+1`: its request is taken. `Update`, with a web server on 127.0.0.1 as `UpdateBase` and a second setup of `z+1`, made in a folder outside `release/`, asked as the worker's account: `DisplayVersion` is new, worker and icon are back, mode, key and Pause as before; no request, the same, an older one: nothing; a wrong checksum: nothing has run, the file is gone; 404; the second account can't start the task; setup ended hard after its first file, then the task as at a start of Windows: one whole version runs.
- [ ] **Steps 2 to 5**, with `updates`, `release-prune`.

### Task 27: Who asks for an update (B6, *Updates* and *Only the five latest releases*)

**Files:**
- Create: `SW/updates.ts`
- Modify: `SW/{protocol,registry,helpers,about}.ts`, `S/services/updates.ts` (604), `S/routes/{workers,workerJoining}.ts`, `shared/src/types.ts`, `W/app.ts`
- Test: `T/worker-updates.test.ts`, `T/updates.test.ts`

**Interfaces:**
- Produces:

```ts
hello: selfUpdate?: true   // in `Hello` and `helloOf`; app.ts gives it (`says`, Task 4) only where the task "Vibe Worker updater" is there
server → worker { type: 'update'; version: string; install: boolean; byHand?: true }     worker → server { type: 'update.state'; state: UpdateState; message?: string }
TranscodeWorkerInfo.update?: 'wanted' | 'running' | 'notYet' | 'serverFirst' | 'failed'
POST /admin/workers/:id/update (requireAdmin); 409 'worker_offline' | 'worker_cant_update'
function workerDownload(): Promise<{ version: string; url: string } | null>;   // services/updates.ts; null: the pages link to the releases page
```

**Decisions:** Asked after the first `about` of a line, when it becomes automatic, and by *Update*: only a worker with `selfUpdate` whose version is older. **Automatic** is `autoInstall`, and on a server with `canSelfUpdate` only together with `autoCheck`, as on its own Updates page. `install: true` only when it has said `fetched` and `filmsAt(id)` is 0, **and from that very step on it gets no new film** (`helperNow().takesNew` is false) until its line comes back, 10 minutes at most. `about.update` tells its page: `waits: 'films'`, or `'admin'` where it isn't automatic. `gone` is `serverFirst` when this server knows a newer release, else `notYet`; a trial version stays quiet.
`workerDownload` gives this version's file, else the newest release that has one, and remembers its answer for an hour, as `latestAppBuild` does; with *Check for new versions* off nobody is asked: null. `ComputersAsking.download` is that, and null while `APP_IS_OUT` is false. `GET …/asking`, asked for every 5 s, never waits for GitHub: it says what is known and has the rest looked up meanwhile.

- [ ] **Step 1, tests:** older: asked; same or newer: not; automatic by both switches, for a server that updates itself and for one that can't; else only by hand; the packed app says `selfUpdate`, a worker by command doesn't: never asked, 409; no `install` while a film counts there, and none is given there after it, also with two starts at the same moment; it doesn't go within 10 minutes: films again; `gone` with a newer release known and without; a trial version. `updates`: `workerDownload` for this version, for one that is gone, with releases that have no such file, with checks switched off; `asking` 20 times: GitHub is asked once; GitHub silent: the answer with its requests comes at once.
- [ ] **Steps 2 to 5**, with `worker-helpers`, `placing`, `worker-joining`.

### Task 28: Admin on the web: the request (B1, *In Admin*)

**Files:**
- Create: `web/src/admin/ComputerRequests.tsx`
- Modify: `web/src/admin/Overview.tsx` (302), `web/src/admin/OtherComputers.tsx` (238), `web/src/api/endpoints.ts` (456), `web/src/api/client.ts` (272), `shared/src/computerLines.ts`, `shared/src/locales/*`, `scripts/e2e-smoke.cjs` (143, 212)
- Test: `web/test/computerLines.test.ts`, `T/i18n.test.ts`

**Interfaces:**
- Uses: Task 9's API, `codeText` (18), `askAgain`, `oneAtATime`.
- Produces: `requestLine(r: { platform: string; address: string; via: string | null; place: string; askedAt: string }, page: { ago: (iso: string) => string }): Line`; `api.admin.computersAsking()`, `approveComputer(id)`, `declineComputer(id)`, `letComputersAsk(on)`.

**Decisions:** The design's card, on Overview under the update banner and on top of *Other computers*: oldest first, one card for each. "asked from your home network" only with place `home` and without `via`; with it "192.168.1.31, passed on by 192.168.1.5". With `helpsAlready`: "{name} already helps, started by command. After Approve only this one gets films." For a `namesake`: "Another computer with this name helps already. If it is this same PC, set the other entry to Never after Approve." (After a restart of the server the address of a worker by command isn't known until it is back.) With `before`: "It was approved before as {name}." Asked for every 15 s on Overview, every 5 s in the section, and at once when a notification of kind `computer` comes. A request that is gone meanwhile says so. After an answer the focus goes to the heading; what can't be pressed just now is `aria-disabled`, not disabled.

- [ ] **Step 1, tests.** `computerLines`: the line for both places, and with `via`, in five languages. Browser test, with a small program that asks (`VIBE_PAIR_THIS_COMPUTER=1`): the card with its code on Overview → Approve → the computer stands in *Other computers* in Basic mode with *Automatically*; two with one name: the one that is pressed gets in, also when the list changes in that moment, and is "Laptop (2)" if the first is there already. It doesn't look at the words about the home network, for GitHub runs it in a container. The present test of the section answers `asking` by itself.
- [ ] **Steps 2 to 5**, with web, `i18n`, the browser test; pictures at 1100 and 360 px in English, French and Romanian into the report.

### Task 29: Admin on the web: add another computer, Update (B1, *In Admin*)

**Files:**
- Modify: `web/src/admin/OtherComputers.tsx` (243–264), `web/src/admin/ServerSettings.tsx` (266), `shared/src/computerLines.ts`, `shared/src/locales/*`, `scripts/e2e-smoke.cjs` (`otherComputers`)
- Test: `web/test/computerLines.test.ts`, `T/i18n.test.ts`

**Interfaces:**
- Uses: `ComputersAsking` (9), `update` (27), `withAdded` (10), `paired`.
- Produces: `updateLine(c: ComputerFacts): Line | null`; `twiceHere(c, all): boolean` (same `host` and platform, one of them approved, both connected).

**Decisions:** *Add another computer*, always below the list: two steps (install Vibe Worker on the other PC, approve it here), [Download Vibe Worker {version}] (null: the releases page), folded "Linux or Docker: pair with a command" (today's form), *New computers may ask to join*, "{name} has Vibe Worker, but nobody has pressed Connect there yet." for `seen`, who met a limit, and on servers without `canSelfUpdate` *Update the other computers automatically* (`updates.autoInstall`, saved at once). **While `out` is false: none of it, only the command's form, as in 1.0.67.**
On the card: `wanted` "Vibe {version} is ready for it." with [Update], `running`, `notYet`, `serverFirst` "Update this server first.", `failed`; "This computer is in the list twice."; for approved computers wording of their own: never connected "Approved, but not connected yet.", removing "It stops helping at once. To use it again, approve it again." Once `out` is true the section's intro names the app instead of "Install Vibe there …".
In Advanced mode, when a computer or its report is new, `ServerSettings` asks for the settings again and takes the server's new entries into its draft by `withAdded`.

- [ ] **Step 1, tests:** each `update`, the wordings for both kinds, twice, in every catalogue; browser test: `out` false: neither switch nor download, and the present test passes; `out` true (made up): the form is folded, the switch saves at once, "Save changes" stays asleep; Advanced mode with an unsaved change in the list: the new computer's entries appear at its end.
- [ ] **Steps 2 to 5**, as Task 28.

### Task 30: The same in the phone app (B1, *In Admin*)

**Files:**
- Create: `apps/mobile/src/admin/ComputerRequests.tsx`, `apps/mobile/src/utils/notificationTarget.ts` (out of `app/notifications.tsx:23`)
- Modify: `apps/mobile/src/admin/TranscodeParts.tsx` (654–703), `apps/mobile/app/admin/{overview,transcoding}.tsx`, `apps/mobile/src/api/admin.ts` (123), `apps/mobile/src/admin/playback.ts` (222)
- Test: `apps/mobile/tests/computer-lines.test.mjs`, `apps/mobile/tests/notification-target.test.mjs`

**Decisions:** The same lines, card and actions as Tasks 28 and 29, with the app's own parts. 404 to `/admin/workers/asking`: an older server, the command as today and no error. The download is an address to share. The bell line leads to `/admin/overview`; on a TV nowhere, since Admin isn't there. An unedited page takes new entries by itself.

- [ ] **Step 1, tests:** request, Update and wordings; an answer of 1.0.67; `out` false; what each press sends; `notificationTarget` for `/admin`, requests, issues, a title, and on a TV.
- [ ] **Steps 2 to 5**, with `npm test` and `npx tsc --noEmit`.

### Task 31: Beside a server, and a release that builds both (B6, *Tests*)

**Files:**
- Create: `scripts/worker-beside-server-test.ps1`, `scripts/app-is-out.mjs`
- Modify: `worker-app.yml` (part `beside`, job "Vibe Worker beside a server"), `release.yml` (`version` 25, `github-release` 842–907, `docker` 948)
- Test: `T/release-files.test.ts`

**Interfaces:**
- Uses: `APP_IS_OUT` (3), `release-files.mjs --with-app` (1).
- Produces: `node scripts/app-is-out.mjs` prints `true` or `false`, read from `asking.ts`; the output `app` of the job `version`: that, or, in a run with *publish* off, the new input *with the app* (on at first).

**Decisions:** With `app` true the release calls `worker-app.yml` twice: `worker-app` beside `binaries`, then `worker-beside` after both. With `app` false both are left out. GitHub skips a job when one that it needs was skipped, and the tag would stand without release or image. So `docker` gets `if: ${{ !cancelled() && needs.version.result == 'success' && needs.binaries.result == 'success' && (needs.version.outputs.app != 'true' || (needs.worker-app.result == 'success' && needs.worker-beside.result == 'success')) }}`, and `github-release` the same last bracket. With the app the table of downloads has a last row "Vibe Worker: lets **another** Windows PC help convert films", and the server's row says "the computer with your films". Uploaded by exact name: the setup program and its `.sha256`; the release takes all that lies in artifacts named `vibe-*`, so pictures and logs are called otherwise, and the server's setup, taken as an artifact, lies outside `release/`.
**In a pull request** `beside` runs only while it has the label `beside` (type `labeled` in the workflow, `contains(github.event.pull_request.labels.*.name, 'beside')`), and then makes the server's setup itself. The label is there while this task and the next are built: a workflow that isn't on `main` can't be started by hand, and a Release run takes 29 minutes.
**The test:** each product's task, process, registry key, folder rights, program hashes, machine-wide variables, firewall rules and server id before and after each step of the other one: install, update by SYSTEM, uninstall; both in both modes, in either order. Then with the server stopped and machine-wide `VIBE_DATA`, `VIBE_PORT` and `VIBE_DB` set: `vibe-worker.exe` by a double click and with a server's arguments leaves `vibe.db` as it was, and nothing listens on 8484. The server's firewall rule is back after an update; the server's setup after the worker's: the worker stays with its own server.

- [ ] **Step 1, test** (`release.yml` as text): `docker` and `github-release` name both jobs in `needs`; both conditions worked out for `app` true and false, with the two jobs green, red and skipped; `--with-app` goes with `app`.
- [ ] **Steps 2 to 5**, then Release by hand on the branch with *publish* off, once with and once without the app. Expected: all green, both setup programs among the artifacts, about 29 minutes; the times go into the report.

### Task 32: The whole way on GitHub's Windows machine (*Goals*, first point; *Tests*)

**Files:**
- Create: `scripts/worker-whole-way.mjs` (Playwright with Edge; `call`, `signIn`, `until` of `scripts/lib/programs.mjs`)
- Modify: `worker-app.yml` (part `beside`, a job of its own next to Task 31's)

**Decisions:** `VIBE_PAIR_THIS_COMPUTER=1` is set for the whole machine before the server is installed, `test.json` written before the worker's page is used. Then: the server's setup, its first account, a film; asking switched on over the API; the worker's setup; in Edge **only the suggested buttons and no typed address**; the page's code is the one that Admin shows; one Approve; "You're all set". Then a Full HD film: its converter runs from `C:\Program Files\Vibe Worker`, `TranscodeInfo.computer` is its name, 20 parts; *Pause* in the icon: the next film starts on the server; the line goes over to a second address of the machine in mid-film: the film goes on; both updated to `z+1`, which this job packs itself, server and app, with `--version` (Task 13): still paired, no second Approve, the icon is back; ‹It isn't there›: gone from Admin. If that machine's network carries no broadcast, the script types the address and says so.

- [ ] **Step 1: Write it:** each step prints `PASS` or `FAIL` with its time; a failure leaves pictures of both pages and all logs as an artifact.
- [ ] **Step 2: Run** under the label, then by hand with *publish* off. Expected: PASS within 15 minutes, packing included. Into the report: the times from starting setup to "You're all set" and from Approve to the first figure.
- [ ] **Step 3:** commit.

### Task 33: Help, records, and the app switched on (*Texts, help and records*)

**Files:**
- Create: `server/help/admin/admin-other-computers.md` with four translations
- Modify: `SW/asking.ts` (`APP_IS_OUT = true`), `server/help/admin/admin-transcoding.md`, `server/help/troubleshooting/buffering.md`, each with four translations; `docs/{REMOTE_TRANSCODING,INSTALL,PRIVACY,FEATURES,API,decisions,backlog}.md`, `CODEMAP.md`, `README.md` (221), `website/_src/pages/server.html` (16) and `website/server/index.html`, which `build.py` makes of it
- Test: `T/help.test.ts`, `T/worker-joining.test.ts`, `scripts/e2e-smoke.cjs`

**Decisions:** The article "Let other computers help": installing, approving and comparing the code, what each state means, *Use it*, Pause, in use and battery, updates, background and tray. Also: how much memory it takes (B5); the design's three points under "What remains"; one PC runs either the app or the command; a server set up anew without its backup needs *Ask again* at each PC; of two servers from one backup only one may run; the diagnostics file names films and viewers; a replaced graphics card gets an entry of its own, and setup run again finds the Windows account for it; an uninstalled computer goes with *Remove*; the new address of a server in Docker is typed on the status page.
`INSTALL.md`: the warning about an unknown publisher as for the server, and that Windows' *Smart App Control*, where it is on, can refuse programs without a signature altogether; so *Run anyway* isn't promised for every PC; the icon may be behind the small arrow. `PRIVACY.md`: who asks at home on UDP 8484 hears the server's name, id and version; helpers fetch updates from GitHub, on Docker and Linux by a switch of their own. `decisions.md`: the points under *Where this plan reads the spec more closely*, the rule about `v: 1`, and what replaces those of 2026-12-28 about *Pause* and "not chosen yet". `backlog.md`: 236 goes for approved computers; new: a measured free share for workers by command, Jellyfin's search has no firewall rule on Windows.
**The constant goes to true here**, and the tests that expected it asleep are turned round: computers may ask, switch and download are shown, the release builds the app.

- [ ] **Step 1, tests:** in each language the article quotes the section's name, *Use it* with its choices, *Pause*, *Approve* and the switch from the catalogue; as released a request appears.
- [ ] **Steps 2 to 5**, English first, with `help`, `i18n`, `worker-joining`, the web suite, the browser test.

### Task 34: Review of the whole branch

- [ ] **Step 1: Everything once more** on the last commit: suites, types, builds, `worker-drops` `short` and `long`, `sharing-evening`, `perf` beside the last release, `worker-search-check`, `worker-pages-check`, the pull request green, Release by hand with *publish* off.
- [ ] **Step 2: Fresh readers** go through all of it, each with one question: pairing and the proven line against the design's table of risks, row by row; who may write, read and start what on Windows; what 1.0.67 did and does no longer (server's setup, workers by command, Basic mode without helpers); the page and Admin in five languages; what is public and says too much. Then a security review of the branch.
- [ ] **Step 3: Mend** what is Important, each with a test and a commit of its own; the rest goes into `docs/backlog.md`. Older versions by hand once more (Task 12, step 5) on the final code.

### Task 35: The owner's evening

Only when the owner wants it; it covers both halves, for 1.0.67 went out without a trial. **Each point may be skipped, and is then named in the release notes.**

- [ ] **Step 1: Trial build:** the next version with `-beta.1` on the branch, Release by hand with *publish* off; both setup programs go to the owner, with a page that says what to do and that the diagnostics file names films and viewers. Never merge that version.
- [ ] **Step 2: The evening,** one PC with a graphics card and one without:
  1. Setup on the PC with a card, by the owner alone: where do they stop? Is the server found, and does Windows ask anything?
  2. The card before anybody has signed in, then as a tray app; its figures (10 times is assumed, never measured).
  3. A film in HEVC made by that card, in Chrome or Edge, played and then moved to a processor. It decides `HEVC_HEADER_PER_PART` (`filmForm.ts:20`), else that stays off.
  4. With a film on the TV, on an iPhone and in a Jellyfin app: the helper is shut down, its cable pulled, it goes to sleep.
  5. A game and everyday work there while it converts, also with `ffmpeg.exe` at the lowest priority (Task Manager).
  6. The PC without a card, over Wi-Fi if it has it: real speeds, and a large 4K film.
  7. Waking up, a restart of Windows, the next morning: is it still there?
  8. An update of both by hand, to a second trial build. By themselves helpers fetch from GitHub, where trial builds never are: that is seen for the first time after the release, and the release notes say so.
- [ ] **Step 3: Write down** what was seen in `docs/PERFORMANCE.md` and `docs/decisions.md`; correct *(start)* values; mend what stops people. If tray mode makes trouble, setup shows one choice: the background service.

### Task 36: The release

Only on the owner's word.

- [ ] **Step 1:** Take `main` in, run the suites again. The next free version in all version files, the phone app too. *What's new* in five languages: how to add a PC, what a home without a second PC sees (nothing but one firewall rule on Windows), what was skipped or not tried, known limits (Windows' warning, a helper that sleeps, up to 30 s of standing still on iPhone and Apple TV when a helper is lost).
- [ ] **Step 2:** Pull request, green, Release by hand once more on the merge's code with *publish* off, merge. Tag and release follow by themselves: both setup programs, `SHA256SUMS.txt` and Docker's image are there.
- [ ] **Step 3:** Afterwards: a server of 1.0.67 has updated itself, *Add another computer* gives the right file. Tell the owner what is new, what was skipped and what is known.
