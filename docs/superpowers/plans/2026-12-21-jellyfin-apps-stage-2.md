# Jellyfin apps, stage 2 (Jellyfin's website and the official phone apps) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Jellyfin's own website (downloaded by the server, never shipped) runs at `/jellyfin/web/`, so Jellyfin for Android, Jellyfin Mobile for iOS and a desktop browser can sign in, browse (collections included), play video with the right audio and subtitle tracks, and report playback so Vibe's history, resume points and "who's watching" stay right.

**Architecture:** A new service downloads Jellyfin's pinned 12.4 portable archive (or takes an admin's offline copy), hashes the whole stream with SHA-512 and writes only `jellyfin/jellyfin-web/` into a temporary folder that is moved into place when the hash matches. A Fastify route serves that folder at `/jellyfin/web/*` with Vibe's generated `config.json`, cache rules and a strict CSP; `/jellyfin/socket` is a minimal keep-alive WebSocket. The website's API needs are added to the stage-1 router (`server/src/routes/jellyfin/`) as small handlers over Vibe's existing services, and the stage-1 playback layer is fixed where the website reads it differently from Android TV (stream indices, MediaSource ids, PlaySessionId, subtitle delivery).

**Tech Stack:** TypeScript (NodeNext, strict), Fastify 5 with `@fastify/static`, `@fastify/websocket` and `@fastify/multipart` (already dependencies), node:zlib and `extractTar` (`services/stems.ts`), node:sqlite via `server/src/db.ts`, node:test, React web admin, Playwright + Chromium for the final manual check (as `scripts/e2e-smoke.cjs`).

**Spec:** `docs/superpowers/specs/2026-12-20-jellyfin-apps-design.md` (stage 2 = "Delivery" item 2). Stage 1's plan (`docs/superpowers/plans/2026-12-20-jellyfin-apps-stage-1.md`) and the merged stage-1 code are the conventions model. Controller rulings R2-1 to R2-10 (recorded in `docs/decisions.md` by Task 13) bind this plan; each is quoted where it applies.

**Scope of this plan:** stage 2 only. Music (`/Audio/{id}/universal`, `/Artists`, lyrics), Live TV, media segments, trickplay and the Help Centre article are stages 3-5. Four stage-5 "deferred minors" (recon-polish §7 items 1, 3, 5 and 8) are done here because a stage-2 task rewrites the same lines: the Quick Connect step on the admin page when Link codes is off (Task 3), `DefaultAudio/SubtitleStreamIndex` echoing the requested tracks, a malformed `DeviceProfile` answering 400 instead of 500, and `SubtitleStreamIndex: null` read as 0 (Task 11). The other deferred minors stay in stage 5.

## Global Constraints

- **Pinned website** (R2-9): version `12.4.0`; URL `https://repo.jellyfin.org/files/server/portable/stable/v12.4/any/jellyfin_12.4.tar.gz` (fetched with `redirect: 'follow'`, it 302s to a mirror); SHA-512 of the whole archive, hex: `6306db1701fb81cde94e767514e9159c71162372578dabf85726b5280cc86fc596ca4b9fcbbd5ebe949b35b0494986e0f9f56681819b3c4834659eb72f068784`; size 298,420,617 bytes; `MAX_BYTES = 400 * 1024 * 1024`. Only entries under `jellyfin/jellyfin-web/` are written (about 2,362 files, 57.7 MB), to `<data>/jellyfin-web/12.4.0/`. Nothing is served unless the hash matched.
- **GPL stays out:** Jellyfin's website, its files, `openapi.json` and any part of them are never added to the repository, installers, Docker image or release archives, and never pasted into code or tests beyond short identifiers (file names, CSS class names, route names, field names). Tests build their own tiny fake `.tar.gz` (`tar -czf`, as `server/test/ort-runtime.test.ts`). `server/test/setup.ts` sets `process.env.MEDIAMAX_JELLYFIN_WEB_URL ??= 'http://127.0.0.1:9/jellyfin_12.4.tar.gz'` so no test can reach repo.jellyfin.org.
- **When the download happens:** only when an admin turns Jellyfin apps on (`PUT /api/v1/admin/jellyfin`), or presses Download / Try again. Never at boot, never from `setJellyfinEnabled` (stage-1 tests call it). It is the only new outside connection (spec Privacy).
- **Off means off:** while the switch is off, `/jellyfin`, `/jellyfin/`, `/jellyfin/web/*` and `/jellyfin/socket` answer 404 like every other `/jellyfin` path. The downloaded files stay on disk.
- **CSP** (R2-2), sent on every `/jellyfin/web/*` response, exactly: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; child-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' ws://<host> wss://<host>; manifest-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'` (the `ws://`/`wss://` pair only when the Host header matches `/^[\w.:[\]-]+$/`, as `webAppCsp` in `app.ts`). The YouTube, Chromecast, SyncPlay, remote-session, book, comics and PDF plugins are left out of `config.json`.
- **Website admin pages are stand-ins** (R2-10): read-only answers where cheap, otherwise 403 `{ Message: 'Manage this in Vibe: <path>' }` (path such as `/admin/users`). No Jellyfin route ever changes users, libraries, server settings, plugins or passwords.
- **Downloads stay off** (R2-3): `Policy.EnableContentDownloading` stays `false`; no `/Items/{id}/Download`.
- **Socket token** (R2-1): `/jellyfin/socket` alone accepts the user's session token from the query (the names `parseJellyfinAuth` reads: `ApiKey`, `api_key` and `token`, any case), as well as in headers; media tokens (`mmd_`, `mmu_`) and API keys (`mmk_`) are refused there. Everywhere else stage 1's rule stands: a query token opens `GET` media routes only.
- **Stream indices** (R2-7): in every Jellyfin answer `MediaStreams[i].Index === i`. Each media's map between Jellyfin index and Vibe stream index is a pure function of its `MediaSource` (`jfStreamIndex`, Task 11) and is applied at every entry point.
- **MediaSource ids** (R2-6): `MediaSource.Id` stays `toGuid('media', m.id)`; `resolveItemGuid` accepts a `media` GUID and answers with the owning item.
- **Access:** every new list goes through `services/items.ts` functions that apply `accessClause` (or `assertCanSee`); dashboard stand-ins that Jellyfin limits to admins check `auth.user.isAdmin` and answer 403 otherwise. `GET /Users` lists only the caller for non-admins.
- **Response shapes:** every new Jellyfin answer type gets a required-key test in the stage-1 style (`for (const k of [...]) assert.ok(k in x, k)`), with the keys taken from the field names of the matching schema in Jellyfin 12.4's OpenAPI (only names, never text from it). The lists are written out in each task's tests.
- Stage-1 constraints still hold: PascalCase fields, Jellyfin's exact enum spellings, 32-hex GUIDs, ticks = ms × 10 000, URLs returned to apps are relative to the base and don't start with `/jellyfin`.
- No new npm dependencies. New admin strings: add the key to `shared/src/locales/{en,es,fr,it,ro}.ts`, run `node scripts/sync-types.mjs` and commit every copy it makes: `web/src/i18n/locales/`, `server/src/services/i18n/locales/` and `apps/mobile/src/i18n/locales/`. New shared types go in `shared/src/types.ts`; `node scripts/sync-types.mjs` copies it to `apps/mobile/src/api/types.ts`, which is committed in the same commit. CI's "Shared copies are in sync" step (`.github/workflows/ci.yml`) fails on any drift.
- Server imports use `.js` specifiers; tests import `../src/…ts` dynamically after setup. Export only what another file or a test imports. Migrations: append to the end of `MIGRATIONS` in `server/src/db.ts`, never edit earlier entries.
- Commands:
  - One server test file: `cd server && node --disable-warning=ExperimentalWarning --import tsx --import ./test/setup.ts --test test/<file>.test.ts`
  - Typecheck: `npm run build -w shared && npx tsc --noEmit -p server`
  - Web: `npm run build -w web && npm test -w web`
  - Whole suite: `npm test`
- Commit messages are plain English starting `Jellyfin apps: `.

## Review Focus

1. **The download or upload is cut off, the disk fills, or the server restarts in the middle.** Nothing half-written is ever served; the install never hangs in "downloading" (a failure in any stage ends it within seconds); the admin page shows the error (or "Not downloaded yet" after a restart) and Try again downloads it cleanly. Pinned in Task 1 (stream that errors halfway must reject within 2 s, then a successful retry) and Task 2 (retry route).
2. **The admin gives the wrong offline file** (a newer Jellyfin archive, a `.zip`, a truncated copy, a 1 GB file). It is refused with a message that names `jellyfin_12.4.tar.gz`, and a website already installed keeps working. Pinned in Task 1 (bad copy after a good install) and Task 2 (upload of a non-archive → 400, path to a directory → 400).
3. **The address in other forms:** `/Jellyfin`, `/jellyfin/`, `/jellyfin/web`, `/jellyfin/Web/index.html`, and the Android app's `main.jellyfin.bundle.js?<hash>?deferred=true&ts=…`. All reach the site (redirect or file). Pinned in Task 4.
4. **A non-admin opens the website's dashboard pages or user list.** They see only themselves and get 403 on admin data; counts include only what they can see. Pinned in Task 7 (`GET /Users`) and Task 10.
5. **Odd or huge preference saves** (a CustomPrefs value that is a number or an object, a 1 MB body, a JSON array, an unknown `SubtitleMode`). The answer is 400 or the bad field is dropped; never a 500 and never a stored value the apps' decoders then choke on. Pinned in Task 7.

---

### Task 1: Website archive service (download, offline copy, check, install)

**Files:**
- Create: `server/src/services/jellyfin/webArchive.ts`
- Modify: `shared/src/types.ts` (add `JellyfinWebState`), then `node scripts/sync-types.mjs` (updates `apps/mobile/src/api/types.ts`)
- Modify: `server/test/setup.ts` (the `MEDIAMAX_JELLYFIN_WEB_URL` line from Global Constraints)
- Test: `server/test/jellyfin-web-archive.test.ts`

**Interfaces:**
- Consumes: `extractTar(readable: AsyncIterable<Buffer>, pick: (name: string) => Writable | null)` from `services/stems.ts`; `renameWithRetry` from `util/renameRetry.ts`; `logActivity` from `services/activity.ts`; `HttpError` (`http.ts`); `config.dataDir`.
- Produces:
  - `shared/src/types.ts`: `interface JellyfinWebState { state: 'idle' | 'downloading' | 'ready' | 'error'; received: number; total: number; error: string | null; version: string; installedVersion: string | null; source: 'download' | 'upload' | 'file' | null }`. `version` is the pinned version; `installedVersion` is the version `readyDir()` serves (null when none). `state` is `ready` only when the pinned version is installed. While `state === 'downloading'`, `source` is the source of the install that is running.
  - `JF_WEB_VERSION = '12.4.0'`.
  - `jellyfinWebRoot(dataDir = config.dataDir): string` → `<dataDir>/jellyfin-web`.
  - `webEntryPath(name: string): string | null`: the path relative to the website folder for a tar entry name under `jellyfin/jellyfin-web/` (a leading `./` is ignored), or null for anything else or anything unsafe: an empty segment, a whole segment `.` or `..` (a name such as `a..b.js` is fine), `\`, `:`, or any character below U+0020 or U+007F.
  - `createJellyfinWeb(opts?: { dataDir?: string; fetchImpl?: typeof fetch; url?: string; sha512?: string; maxBytes?: number; maxWritten?: number; maxEntries?: number }): JellyfinWeb` where `interface JellyfinWeb { dir: string; status(): JellyfinWebState; readyDir(): string | null; busy(): boolean; ensure(): Promise<void>; installFrom(source: Readable, from: 'upload' | 'file'): Promise<void> }`. Defaults: `maxBytes = MAX_BYTES` (400 MiB of archive), `maxWritten = 128 * 1024 * 1024` (bytes written to disk), `maxEntries = 5000` (files kept).
    - `dir` is `<root>/12.4.0`. A folder `<root>/<v>` is *complete* when `.complete`, `index.html` and `main.jellyfin.bundle.js` all exist in it. `readyDir()` is `dir` when it is complete; otherwise the complete folder under `<root>` with the highest version (compare dotted numbers), so a website installed before a Vibe update keeps serving until the new pin is installed (spec: "the old folder is removed once the new one is ready"); else null. The result is cached and recomputed only after an install finishes (success or failure), not checked on every request.
    - `busy()`: true while any install (download, upload or file) runs.
    - `ensure()`: resolves at once when `dir` is complete; returns the running install's promise when one runs (of any source: a download started during an upload shares the upload and starts no fetch); otherwise starts a download. One `current: Promise<void> | null` per instance covers every install.
    - `installFrom()`: rejects with `HttpError(409, 'The Jellyfin website is already being installed', 'busy')` when `busy()`; otherwise runs the same check-and-install on the given byte stream with `source = from`.
  - `jellyfinWeb(): JellyfinWeb`: lazy singleton with `url = process.env.MEDIAMAX_JELLYFIN_WEB_URL || <pinned URL>`.
  - `_setJellyfinWeb(rt: JellyfinWeb | null): void` (tests only: replaces the singleton).
- Error messages (exact): HTTP failure `Download failed (HTTP <status>)`; length header or bytes above `maxBytes` → `Larger than Jellyfin's 12.4.0 archive`; hash mismatch, not gzip, bad tar, more than `maxWritten` bytes or `maxEntries` files written, or the website files missing → `Not Jellyfin's 12.4.0 archive (jellyfin_12.4.tar.gz), or it is damaged`; an error from the source stream (network, aborted upload, unreadable file) → `Download failed: <message>`; an error writing to disk → `Could not write Jellyfin's website: <message>`.

- [ ] **Step 1: Write the failing tests** in `jellyfin-web-archive.test.ts`. Helpers: `makeArchive(work)` writes `jellyfin/jellyfin-web/{index.html, main.jellyfin.bundle.js, config.json (with a "themes" array), assets/img/banner-light.png}`, plus `jellyfin/jellyfin` and `jellyfin/lib/libfake.so` (not kept), plus `ln -s /etc/passwd jellyfin/jellyfin-web/evil` (a symbolic link) and `ln jellyfin/jellyfin jellyfin/jellyfin-web/hard.bin` (a hard link), and runs `tar -czf <out> jellyfin/jellyfin jellyfin/lib jellyfin/jellyfin-web` in that order, so `hard.bin` is stored as a link entry to the earlier `jellyfin/jellyfin`; `sha512Hex(buf)`; `fetchServing(body, calls, opts?: { noLength?: boolean })` as in `ort-runtime.test.ts` (with `noLength` it sends no content-length header); `freshDir()` a new empty temp folder; `deferred()` a promise with its `resolve`; `listFiles(dir)` recursive, relative, `/`-separated; `writeComplete(dir, version)` writes the three files that make a folder complete.

```ts
test('downloads once, keeps only jellyfin/jellyfin-web/ regular files, verifies SHA-512, removes old versions', async () => {
  fs.mkdirSync(path.join(data, 'jellyfin-web', '12.3.0'), { recursive: true });
  fs.writeFileSync(path.join(data, 'jellyfin-web', '12.3.0', 'index.html'), 'old');
  const rt = createJellyfinWeb({ dataDir: data, fetchImpl: fetchServing(tgz, calls), url: 'https://example.invalid/jf.tgz', sha512: sha512Hex(tgz) });
  assert.equal(rt.status().state, 'idle');
  assert.equal(rt.readyDir(), null);
  await Promise.all([rt.ensure(), rt.ensure()]);
  assert.equal(calls.n, 1);
  assert.deepEqual({ ...rt.status(), error: null }, { state: 'ready', received: tgz.length, total: tgz.length, error: null, version: '12.4.0', installedVersion: '12.4.0', source: 'download' });
  assert.equal(rt.readyDir(), path.join(data, 'jellyfin-web', '12.4.0'));
  assert.deepEqual(listFiles(rt.dir).sort(), ['.complete', 'assets/img/banner-light.png', 'config.json', 'index.html', 'main.jellyfin.bundle.js']); // no evil, no hard.bin
  assert.deepEqual(fs.readdirSync(path.join(data, 'jellyfin-web')), ['12.4.0']); // old version and temp folders gone
  await rt.ensure();
  assert.equal(calls.n, 1);
  // The source survives a restart: a new instance on the same folder reads it from .complete.
  assert.equal(createJellyfinWeb({ dataDir: data }).status().source, 'download');
});
test('an older complete version keeps serving until the pinned one is installed', async () => {
  writeComplete(path.join(data2, 'jellyfin-web', '12.3.0'), '12.3.0');
  const rt = createJellyfinWeb({ dataDir: data2, fetchImpl: fetchServing(tgz, calls), url: 'https://example.invalid/jf.tgz', sha512: sha512Hex(tgz) });
  assert.equal(rt.readyDir(), path.join(data2, 'jellyfin-web', '12.3.0'));
  assert.equal(rt.status().state, 'idle');
  assert.equal(rt.status().installedVersion, '12.3.0');
  await rt.ensure();
  assert.equal(rt.readyDir(), rt.dir);
  assert.deepEqual(fs.readdirSync(path.join(data2, 'jellyfin-web')), ['12.4.0']);
});
test('wrong hash, tampered byte, cut-off stream or oversized length installs nothing; a retry then works (Review Focus 1)', async () => {
  // Cases: sha512 of other bytes; one byte flipped near the end; a body (ReadableStream) that enqueues half the
  // archive then errors; a content-length header of 500 MiB. For each, with a fresh dataDir:
  await assert.rejects(rt.ensure());
  assert.equal(rt.status().state, 'error');
  assert.ok(rt.status().error);
  assert.equal(rt.readyDir(), null);
  assert.deepEqual(fs.existsSync(root) ? fs.readdirSync(root) : [], []);
  // Hash cases: error matches /Not Jellyfin's 12\.4\.0 archive/; size case: /Larger than/; cut-off case: /^Download failed: /.
  // Retry: one instance whose fetchImpl errors on the first call and serves tgz on the second:
  await assert.rejects(rt2.ensure());
  await rt2.ensure();
  assert.equal(rt2.status().state, 'ready');
});
test('a failing source or too many bytes ends the install within 2 s instead of hanging (Review Focus 1)', async () => {
  const failing = new Readable({ read() { this.push(tgz.subarray(0, 4096)); this.destroy(new Error('connection reset')); } });
  const within2s = <T>(p: Promise<T>) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('hung')), 2000))]);
  await assert.rejects(within2s(rt.installFrom(failing, 'upload')), /Download failed: connection reset/);
  assert.equal(rt.busy(), false);
  // No content-length header and maxBytes: 4096: the counter trips; the same 2 s bound.
  const small = createJellyfinWeb({ dataDir: freshDir(), fetchImpl: fetchServing(tgz, calls, { noLength: true }), url: 'https://example.invalid/jf.tgz', sha512: sha512Hex(tgz), maxBytes: 4096 });
  await assert.rejects(within2s(small.ensure()), /Larger than/);
  assert.equal(small.busy(), false);
});
test('a decompression bomb is stopped: written bytes and file count are capped', async () => {
  // Same archive; maxWritten: 10 (bytes) on one instance and maxEntries: 2 on another.
  await assert.rejects(tiny.ensure(), /Not Jellyfin's 12\.4\.0 archive/);
  assert.deepEqual(fs.existsSync(root) ? fs.readdirSync(root) : [], []);
});
test('HTTP errors are reported', async () => { /* fetch → new Response('no', { status: 404 }) */ await assert.rejects(rt.ensure(), /HTTP 404/); });
test('offline copy: checked the same way, one install at a time, a bad copy keeps the current install (Review Focus 2)', async () => {
  // A download whose fetch waits on a gate is running:
  assert.equal(rt.busy(), true);
  await assert.rejects(rt.installFrom(Readable.from([tgz]), 'file'), (e: any) => e.statusCode === 409);
  // After it is released and finished, on a fresh instance with its own call counter:
  const gate = deferred();
  const p = fresh.installFrom(Readable.from((async function* () { await gate.promise; yield tgz; })()), 'file');
  assert.equal(fresh.status().state, 'downloading');
  assert.equal(fresh.status().source, 'file');
  const shared = fresh.ensure(); // shares the running install
  gate.resolve();
  await Promise.all([p, shared]);
  assert.equal(freshCalls.n, 0); // ensure() during an offline install made no fetch
  assert.equal(fresh.status().source, 'file');
  assert.ok(fresh.readyDir());
  await assert.rejects(fresh.installFrom(Readable.from([Buffer.from('not a tarball')]), 'upload'), /Not Jellyfin's 12\.4\.0 archive/);
  assert.equal(fresh.readyDir(), fresh.dir);
  assert.equal(fresh.status().state, 'ready');
  assert.match(fresh.status().error!, /Not Jellyfin's/);
  assert.ok(fs.existsSync(path.join(fresh.dir, 'index.html')));
});
test('webEntryPath keeps only safe paths under jellyfin/jellyfin-web/', () => {
  assert.equal(webEntryPath('jellyfin/jellyfin-web/index.html'), 'index.html');
  assert.equal(webEntryPath('./jellyfin/jellyfin-web/assets/a.png'), 'assets/a.png');
  assert.equal(webEntryPath('jellyfin/jellyfin-web/a..b.js'), 'a..b.js');
  for (const bad of ['jellyfin/jellyfin', 'jellyfin/jellyfin-web/', 'jellyfin/jellyfin-web/../x', 'jellyfin/jellyfin-web/a/../../x',
    'jellyfin/jellyfin-web//etc/passwd', 'jellyfin/jellyfin-web/a\\b', 'jellyfin/jellyfin-web/a\0b', 'jellyfin/jellyfin-web/./x', 'other/jellyfin/jellyfin-web/x',
    'jellyfin/jellyfin-web/a.js:stream', 'jellyfin/jellyfin-web/C:/x', 'jellyfin/jellyfin-web/a\nb', 'jellyfin/jellyfin-web/a\x7fb'])
    assert.equal(webEntryPath(bad), null, JSON.stringify(bad));
});
```

- [ ] **Step 2: Run** `cd server && node --disable-warning=ExperimentalWarning --import tsx --import ./test/setup.ts --test test/jellyfin-web-archive.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement `webArchive.ts`** on the `services/ortRuntime.ts` pattern, with these differences:
  - One internal `install(source: Readable, from)` used by both `ensure()` (source = `Readable.fromWeb(res.body)` after the HTTP and length checks) and `installFrom()`. Build the chain with `stream.pipeline(source, counter, gunzip, () => {})`, never `.pipe()` (which does not forward errors, so `extractTar`'s `for await` would wait for ever), and pass `gunzip` to `extractTar`: a failure in any stage destroys `gunzip` and the `for await` rejects. The counter `Transform` adds to `received`, enforces `maxBytes` and feeds `sha512`. Record which stage failed first (a `source.on('error')` flag, the counter's own error, else zlib/tar) to choose the message in Interfaces.
  - `pick(name)` closes the previous file, returns null unless `webEntryPath(name)` gives a path, counts kept entries against `maxEntries`, requires `path.resolve(tmp, rel).startsWith(tmp + path.sep)` (second check), then `mkdirSync(dirname, { recursive: true })` under the temp folder and returns a write stream that counts written bytes against `maxWritten`. Each write stream gets `out.on('error', (e) => gunzip.destroy(e))` so a disk error (full disk) ends `extractTar`'s `'drain'` wait. Going over either limit calls `gunzip.destroy(new Error(<Not Jellyfin's … message>))`. `extractTar` already skips link entries (types other than `0`, `\0`, `7`); the symlink and hard link in the test pin that.
  - The source must be read to the end even after the last website entry (the hash covers the whole archive).
  - Compare `hash.digest('hex')` with the pinned hex; then require `index.html` and `main.jellyfin.bundle.js` in the temp folder; write `.complete` (`{ version, sha512, source, at }`); `rm` the final dir, `renameWithRetry(tmp, dir)`; then remove every other entry of `jellyfinWebRoot()` (old versions, stale temp folders); clear the `readyDir()` cache.
  - The temp folder is `${dir}.tmp-${process.pid}-${Date.now()}`, removed on any failure. A failed `installFrom` after a good install leaves `dir` untouched (its temp folder is separate).
  - `status()`: when not installing, `state` is `ready` if `dir` is complete, else `error` if an error is recorded, else `idle`; `error` stays visible next to `ready` after a failed offline copy. `installedVersion` is the folder name of `readyDir()`. `source` is the running install's source while installing, else the last install's in this process, else `.complete`'s `source` field of `readyDir()`, else null.
  - Log with `logActivity('settings', 'Jellyfin website downloaded (12.4.0)')` on a downloaded install and `logActivity('settings', 'Jellyfin website download failed: <error>', { severity: 'warning' })` on a failed download (offline copies are logged by the admin route, Task 2).
  - Then run `node scripts/sync-types.mjs` (from the repo root) so `apps/mobile/src/api/types.ts` matches `shared/src/types.ts`.
- [ ] **Step 4: Run the test.** Expected: PASS. Run the typecheck. Expected: no errors.
- [ ] **Step 5: Commit.** `git add server/src/services/jellyfin/webArchive.ts shared/src/types.ts apps/mobile/src/api/types.ts server/test/setup.ts server/test/jellyfin-web-archive.test.ts && git commit -m "Jellyfin apps: download and check Jellyfin's website archive"`

---

### Task 2: Admin API: download state, retry, offline copy, signed-in Jellyfin devices

**Files:**
- Modify: `server/src/routes/jellyfinAdmin.ts`
- Create: `server/src/services/jellyfin/devices.ts`
- Modify: `server/src/routes/jellyfin/router.ts` (note the device after authentication)
- Modify: `server/src/db.ts` (migration)
- Modify: `shared/src/types.ts`, then `node scripts/sync-types.mjs` (updates `apps/mobile/src/api/types.ts`)
- Modify: `server/test/security-audit.test.ts` only if its route walk flags the new admin routes (they are not public)
- Test: `server/test/jellyfin-admin.test.ts`

**Interfaces:**
- Consumes: Task 1 (`jellyfinWeb()`, `_setJellyfinWeb`, `createJellyfinWeb`, `JellyfinWebState`, `JellyfinWeb.busy()`); `requireAdmin`, `requireAdminDevice` (`http.ts`); `jellyfinAddress`, `jellyfinEnabled`, `setJellyfinEnabled` (`services/jellyfin/settings.ts`).
- Produces:
  - `shared/src/types.ts`: `interface JellyfinAdminState { enabled: boolean; address: string; webUrl: string; web: JellyfinWebState }` (`webUrl = address + '/web/'`) and `interface JellyfinDevice { id: string; deviceName: string; client: string; platform: string; appVersion: string | null; userName: string; lastSeenAt: string }` (`id` is the Vibe device row id, the one `DELETE /api/v1/auth/devices/:id` takes).
  - Migration (appended to `MIGRATIONS` before Task 7's): `CREATE TABLE jellyfin_devices (device_row_id TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE, client TEXT NOT NULL);`
  - `services/jellyfin/devices.ts`: `noteJellyfinDevice(deviceRowId: string, client: string): void` (stores `client.slice(0, 64)`, as the header value is the app's to choose; `INSERT OR IGNORE`; an in-memory `Set` of row ids already noted keeps it to one write per row per process) and `listJellyfinDevices(): JellyfinDevice[]` (join `jellyfin_devices`, `devices`, `users`; newest `last_seen_at` first; `userName` as `listDevices` builds it, "Owner › Profile" for profiles).
  - `router.ts dispatch`: after a session token authenticates (not `mmd_`, `mmu_`, `mmk_`), when `client.client` is non-empty, call `noteJellyfinDevice(auth.deviceRowId, client.client)`. This also catches devices signed in under stage 1.
  - Routes under `/api/v1`:
    - `GET /admin/jellyfin` (`requireAdmin`) → `JellyfinAdminState`.
    - `PUT /admin/jellyfin {enabled}` (`requireAdminDevice`): as stage 1; when it turns the switch **on**, also `jellyfinWeb().ensure().catch(() => {})`. Returns `JellyfinAdminState`.
    - `POST /admin/jellyfin/web/download` (`requireAdminDevice`) → starts `ensure()` (fire and forget), returns `JellyfinWebState`.
    - `POST /admin/jellyfin/web/upload` (`requireAdminDevice`, multipart, field `file`, `req.file({ limits: { fileSize: 400 * 1024 * 1024 } })`): checks `jellyfinWeb().busy()` first (409, with `file.file.resume()` so the request body is drained), then streams `file.file` into `installFrom(…, 'upload')` and awaits it; a truncated stream (`file.file.truncated`, or the client aborting) is an error. 200 → `JellyfinWebState`; a refused archive → 400 with the Task 1 message; busy → 409.
    - `POST /admin/jellyfin/web/from-file {path}` (`requireAdminDevice`): 400 `Give the full path to jellyfin_12.4.tar.gz on the server` unless `path` is an absolute string naming an existing regular file; then, synchronously and before opening the file, 409 `{ message: 'The Jellyfin website is already being installed' }` when `jellyfinWeb().busy()`; then `void jellyfinWeb().installFrom(fs.createReadStream(path), 'file').then(() => logActivity(…), () => {})` (the failure is already in `status().error`; no unhandled rejection, no leaked file handle) and returns `JellyfinWebState`.
    - Each successful offline copy logs `logActivity('settings', 'Jellyfin website installed from an uploaded copy' | 'Jellyfin website installed from a copy on the server', { userId })`.
    - `GET /admin/jellyfin/devices` (`requireAdmin`) → `JellyfinDevice[]`.

- [ ] **Step 1: Write the failing tests** in `jellyfin-admin.test.ts`. Before `buildApp`, install a fake runtime: `_setJellyfinWeb(createJellyfinWeb({ dataDir: work, fetchImpl: fetchServing(tgz, calls), url: 'https://example.invalid/jf.tgz', sha512: sha512Hex(tgz) }))` (copy `makeArchive` from Task 1's test). `waitFor(pred)` polls every 20 ms for up to 5 s.

```ts
test('state: off, idle, address and website URL', async () => {
  const s = (await app.inject({ url: '/api/v1/admin/jellyfin', headers: bearer(adminTok) })).json();
  assert.equal(s.enabled, false);
  assert.equal(s.webUrl, s.address + '/web/');
  assert.equal(s.web.state, 'idle');
  assert.equal(s.web.version, '12.4.0');
});
test('turning on starts the download once; off and on again does not download again', async () => {
  const on = (await put({ enabled: true })).json();
  assert.ok(['downloading', 'ready'].includes(on.web.state));
  await waitFor(async () => (await state()).web.state === 'ready');
  await put({ enabled: false }); await put({ enabled: true });
  assert.equal(calls.n, 1);
  assert.ok(activity().some((a) => a.message === 'Jellyfin apps turned on'));
});
test('retry, upload and from-file need an admin on a device; API keys and normal users get 403', async () => { /* 403 for viewer bearer and for an mmk_ key on each POST */ });
test('upload: a non-archive is refused with a message naming the file; the install stays (Review Focus 2)', async () => {
  const r = await upload(Buffer.from('hello'));
  assert.equal(r.statusCode, 400);
  assert.match(r.json().message, /jellyfin_12\.4\.tar\.gz/);
  assert.equal((await state()).web.state, 'ready');
});
test('from-file: relative path, directory or missing file → 400; a real copy installs and is logged', async () => {
  for (const p of ['jf.tgz', os.tmpdir(), path.join(os.tmpdir(), 'nope.tgz')]) assert.equal((await fromFile(p)).statusCode, 400, p);
  // On a fresh runtime (not ready):
  assert.equal((await fromFile(tgzPath)).statusCode, 200);
  await waitFor(async () => (await state()).web.state === 'ready');
  assert.equal((await state()).web.source, 'file');
  assert.ok(activity().some((a) => a.message === 'Jellyfin website installed from a copy on the server' && a.userId === admin.id));
});
test('upload or from-file while an install runs → 409; turning on during an offline install fetches nothing', async () => {
  // A gated fetch: the download started by PUT {enabled:true} is running.
  assert.equal((await upload(tgz)).statusCode, 409);
  assert.equal((await fromFile(tgzPath)).statusCode, 409);
  // Release the gate. Fresh runtime with its own counter calls2; start installFrom(gatedReadable, 'file') on it directly, then:
  await put({ enabled: false }); await put({ enabled: true });
  assert.equal(calls2.n, 0);
});
test('signed-in Jellyfin devices are listed; Vibe devices are not; signing out removes them', async () => {
  const signIn = await app.inject({ method: 'POST', url: '/jellyfin/Users/AuthenticateByName',
    headers: { authorization: 'MediaBrowser Client="Jellyfin Android TV", Device="Living room", DeviceId="jfa-1", Version="0.20.2"', 'content-type': 'application/json' },
    payload: { Username: 'jfa-viewer', Pw: 'pass1234' } });
  const jfTok = signIn.json().AccessToken;
  await app.inject({ url: '/jellyfin/Users/Me', headers: { authorization: `MediaBrowser Client="Jellyfin Android TV", Device="Living room", DeviceId="jfa-1", Version="0.20.2", Token="${jfTok}"` } });
  const list = (await app.inject({ url: '/api/v1/admin/jellyfin/devices', headers: bearer(adminTok) })).json();
  assert.deepEqual(list.map((d: any) => [d.client, d.deviceName]), [['Jellyfin Android TV', 'Living room (Jellyfin Android TV)']]);
  await app.inject({ method: 'POST', url: '/jellyfin/Sessions/Logout', headers: { 'x-emby-token': jfTok } });
  assert.deepEqual((await app.inject({ url: '/api/v1/admin/jellyfin/devices', headers: bearer(adminTok) })).json(), []);
});
test('a long client name is cut to 64 characters', async () => { /* sign in with Client="x".repeat(100); the listed client has length 64 */ });
```

- [ ] **Step 2: Run** the file. Expected: FAIL.
- [ ] **Step 3: Implement** the migration, `devices.ts`, the router call and the routes as listed in Interfaces. Then run `node scripts/sync-types.mjs` from the repo root.
- [ ] **Step 4: Run** `jellyfin-admin.test.ts`, `jellyfin-router.test.ts` and `security-audit.test.ts`. Expected: PASS. Typecheck. Expected: no errors.
- [ ] **Step 5: Commit.** `git add server/src/routes/jellyfinAdmin.ts server/src/services/jellyfin/devices.ts server/src/routes/jellyfin/router.ts server/src/db.ts shared/src/types.ts apps/mobile/src/api/types.ts server/test/jellyfin-admin.test.ts && git commit -m "Jellyfin apps: admin API for the website download, offline copy and signed-in devices"`

---

### Task 3: Admin page: website state, offline copy, devices, per-app instructions

**Files:**
- Modify: `web/src/admin/JellyfinApps.tsx`
- Create: `web/src/admin/jellyfinWeb.ts`
- Modify: `web/src/api/endpoints.ts`
- Modify: `shared/src/locales/{en,es,fr,it,ro}.ts`; run `node scripts/sync-types.mjs` (copies to `web/src/i18n/locales/`, `server/src/services/i18n/locales/` and `apps/mobile/src/i18n/locales/`)
- Test: `web/test/jellyfin-admin.test.ts`

**Interfaces:**
- Consumes: Task 2 routes and types (`JellyfinAdminState`, `JellyfinWebState`, `JellyfinDevice` from `@mediamax/shared`); `upload<T>(path, file, field)` from `web/src/api/client.ts`; `useApp().features.linkCodes` (as `web/src/components/shell/TopBar.tsx`).
- Produces:
  - `endpoints.ts` under `api.admin`: `jellyfin(): Promise<JellyfinAdminState>`, `setJellyfin(enabled: boolean): Promise<JellyfinAdminState>`, `jellyfinWebDownload(): Promise<JellyfinWebState>`, `jellyfinWebUpload(file: File): Promise<JellyfinWebState>`, `jellyfinWebFromFile(path: string): Promise<JellyfinWebState>`, `jellyfinDevices(): Promise<JellyfinDevice[]>`.
  - `jellyfinWeb.ts`: `webPercent(w: JellyfinWebState): number | null` (`ready` → 100; `downloading` with `total > 0` → `Math.floor(received * 100 / total)`; otherwise null), `mb(bytes: number): string` (one decimal, 1 MB = 1,048,576 bytes) and `webLine(w: JellyfinWebState): 'idle' | 'update' | 'downloading' | 'checking' | 'ready' | 'error'` (`downloading` with `source` `upload` or `file` → `checking`; `idle` or `error` with an `installedVersion` other than `version` → `update`; otherwise `state`).

- [ ] **Step 1: Write the failing test** `web/test/jellyfin-admin.test.ts`:

```ts
const w = (o: Partial<JellyfinWebState>): JellyfinWebState => ({ state: 'idle', received: 0, total: 0, error: null, version: '12.4.0', installedVersion: null, source: null, ...o });
test('webPercent', () => {
  assert.equal(webPercent(w({ state: 'downloading', received: 149_210_308, total: 298_420_617, source: 'download' })), 50);
  assert.equal(webPercent(w({ state: 'downloading', received: 5, source: 'download' })), null);
  assert.equal(webPercent(w({ state: 'ready', installedVersion: '12.4.0' })), 100);
  assert.equal(webPercent(w({})), null);
});
test('mb', () => { assert.equal(mb(298_420_617), '284.6'); assert.equal(mb(0), '0.0'); });
test('webLine: offline copies say checking; an older installed version says update', () => {
  assert.equal(webLine(w({ state: 'downloading', source: 'upload' })), 'checking');
  assert.equal(webLine(w({ state: 'downloading', source: 'file' })), 'checking');
  assert.equal(webLine(w({ state: 'downloading', source: 'download' })), 'downloading');
  assert.equal(webLine(w({ installedVersion: '12.3.0' })), 'update');
  assert.equal(webLine(w({ state: 'error', error: 'x', installedVersion: '12.3.0' })), 'update');
  assert.equal(webLine(w({ state: 'error', error: 'x' })), 'error');
});
```

- [ ] **Step 2: Run** `npm test -w web`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement the helpers and the page.** While on, the page shows, in this order (all copy is new `admin.jellyfin.*` keys in five locales; English below):
  - the address block (as today) plus a link "Open in this browser" (`web.open`) to the relative `/jellyfin/web/` (not `webUrl`, the plain-http LAN address an admin on the public HTTPS address may not reach), shown when `web.installedVersion` is set;
  - **Jellyfin's website** (`web.title`), with `web.why`: "The official Jellyfin apps for Android and iPhone, and web browsers, use Jellyfin's own website. This server downloads it from Jellyfin (about 285 MB, once) when you turn Jellyfin apps on." Then one status line chosen by `webLine`: `web.idle` "Not downloaded yet." + button `web.download` "Download now"; `web.update` "Jellyfin {installedVersion} is in use. Version {version} is available." + the same Download button (and `web.error` below it when `error` is set); `web.checking` "Checking the file…" (no progress bar); `web.downloading` "Downloading… {received} MB of {total} MB" (or `web.downloadingNoTotal` "Downloading… {received} MB") with a progress bar from `webPercent`; `web.ready` "Ready (Jellyfin {version})."; `web.error` "The download failed: {error}" + button `web.retry` "Try again". The page polls `api.admin.jellyfin()` every 2 s while `state === 'downloading'`.
  - the offline copy, behind a `<details>` summary `web.offline` "No internet on this server? Download jellyfin_12.4.tar.gz from repo.jellyfin.org on another computer, then give it to the server here.": a file input with button `web.upload` "Upload the file" (shows `web.uploading` "Uploading and checking…" while the request runs) and a text field `web.path` "Or the file's full path on the server" with button `web.usePath` "Use this file". Errors go to `toast.error`.
  - **Which app, and how** (`perApp.title`) as a list: `perApp.androidTv` "Jellyfin for Android TV and Fire TV: the server shows up by itself on the home network, or add the address above."; `perApp.swiftfin` "Swiftfin (iPhone, iPad, Apple TV): add the address above."; `perApp.phone` "Jellyfin for Android and Jellyfin Mobile for iPhone and iPad: add the address above. They need Jellyfin's website, so wait until it says Ready."; `perApp.browser` "A web browser: open the address above followed by /web/."
  - the three sign-in steps (as today), except step 3: when `features.linkCodes` is false, show `step3Off` "Quick Connect is off. To use it, turn on Link codes in" followed by a `Link` to `/admin/branding` with the existing branding nav label.
  - **Signed-in Jellyfin apps** (`devices.title`): `api.admin.jellyfinDevices()` as a table (device name, app and version, user, last seen with `toLocaleString()`), `devices.none` "No Jellyfin app is signed in yet." when empty, and a `Link` to `/admin/devices` with `devices.manage` "Sign devices out in Devices".
  - Change the English of `admin.jellyfin.apps` to "Tested with Jellyfin for Android TV, Swiftfin, and the official Jellyfin apps for Android and iPhone." and update its four translations.
- [ ] **Step 4: Run** `node scripts/sync-types.mjs && npm run build -w shared && npm run build -w web && npm test -w web`. Expected: PASS (including the locale tests). `git status --porcelain` shows only the intended files.
- [ ] **Step 5: Commit.** `git add web/src/admin/JellyfinApps.tsx web/src/admin/jellyfinWeb.ts web/src/api/endpoints.ts web/test/jellyfin-admin.test.ts shared/src/locales web/src/i18n/locales server/src/services/i18n/locales apps/mobile/src/i18n/locales && git commit -m "Jellyfin apps: admin page shows the website download, offline copy, devices and per-app steps"`

---

### Task 4: Serving `/jellyfin/web/*`

**Files:**
- Create: `server/src/routes/jellyfin/web.ts`
- Modify: `server/src/routes/jellyfin/index.ts` (register the web routes and redirects; remove the bare-path 404 stand-in)
- Modify: `server/src/routes/jellyfin/system.ts` (`/web/ConfigurationPages`, `/web/ConfigurationPage`)
- Modify: `server/src/app.ts` (`rewriteUrl` lower-cases a `web` or `socket` segment right after `/jellyfin`)
- Modify: `server/src/util/rateLimit.ts` (`allowList` also passes `/jellyfin/web/` paths)
- Modify: `web/sw/core.js` (`BYPASS` also matches `jellyfin(/|$)`)
- Modify: `server/test/security-audit.test.ts` (`PUBLIC`: add `'GET /jellyfin/'`, `'GET /jellyfin/web'` and `'GET /jellyfin/web/*'` next to the stage-1 entries; while off they answer 404 rather than 401, which the audit would otherwise flag)
- Modify: `server/test/jellyfin-router.test.ts` (line 46: `GET /jellyfin` while on is now 302 `Location: jellyfin/web/`; lines 79-80: `/JELLYFIN` is now 302 to `jellyfin/web/` instead of 404 JSON; keep the `/JELLYFINX` check)
- Test: `server/test/jellyfin-web-serve.test.ts`, `web/test/sw.test.ts`

**Interfaces:**
- Consumes: Task 1 `jellyfinWeb().readyDir()`, `status()`, `jellyfinWebRoot()`, `JF_WEB_VERSION`; `jellyfinEnabled()`; `dispatch` (router).
- Produces (`web.ts`):
  - `registerJellyfinWeb(app: FastifyInstance): Promise<void>`: registers its own `@fastify/static` instance inside the Jellyfin plugin (`root: jellyfinWebRoot(), serve: false, wildcard: false, cacheControl: false, preCompressed: false`) and four explicit routes: `GET /jellyfin` (replaces stage 1's bare-path 404 stand-in), `GET /jellyfin/`, `GET /jellyfin/web` and `GET /jellyfin/web/*` (`/jellyfin/web/*` does not match `/jellyfin/web`).
  - `jellyfinWebCsp(host?: string): string`: the Global Constraints CSP.
  - `jellyfinWebConfig(shipped: unknown): Record<string, unknown>`: `{ includeCorsCredentials: false, multiserver: false, servers: [], themes: <shipped.themes if an array, else []>, menuLinks: [{ name: 'Open Vibe', icon: 'open_in_new', url: '../../' }], plugins: ['playAccessValidation/plugin', 'experimentalWarnings/plugin', 'htmlAudioPlayer/plugin', 'htmlVideoPlayer/plugin', 'photoPlayer/plugin', 'backdropScreensaver/plugin', 'logoScreensaver/plugin', 'stillWatching/plugin'] }`.
- Behaviour:
  - Off → 404 JSON `{ Message: 'Not found' }` for all of the below.
  - `GET /jellyfin` → 302 `Location: jellyfin/web/`; `GET /jellyfin/` → 302 `web/`; `GET /jellyfin/web` → 302 `web/` (relative, so a reverse-proxy path prefix survives).
  - `GET /jellyfin/web/<rel>` (query string ignored; `rel` empty means `index.html`):
    - `rel` matching `/^configurationpages?$/i` → hand the request to `dispatch` (the API router serves `GET /web/ConfigurationPages` → `[]` and `GET /web/ConfigurationPage` → 404, both authenticated).
    - `rel` that, decoded, has an empty segment, a whole segment `.` or `..`, a `\`, a `:` or a character below U+0020 → 404 (substrings such as `a..b.js` are fine; the same segment rule as Task 1's `webEntryPath`).
    - Website not ready → `index.html` (and empty `rel`) answers 200 `text/html` with `Cache-Control: no-store`, `<meta http-equiv="refresh" content="15">`, no script, and the text "Jellyfin's website is still being set up on this server. This page reloads by itself." plus, when `status().state === 'error'`, "Ask the server's admin to check Admin → Jellyfin apps."; any other `rel` → 503 with `Retry-After: 30`.
    - `config.json` → `jellyfinWebConfig(<shipped config.json parsed, cached by mtime>)`, `application/json`, `Cache-Control: no-cache`.
    - Otherwise `reply.sendFile(rel, readyDir())` (which may be an older complete version, Task 1); a missing file → 404.
    - `Cache-Control`: `no-cache` for `index.html`, `config.json`, `serviceworker.js`, `manifest.json` and every `*.bundle.js`; `public, max-age=31536000, immutable` when the file name matches `/\.[0-9a-f]{20}\.[a-z0-9.]+$/i`; `public, max-age=3600` otherwise.
    - Every response from this route, including the setup page, 404s and 503s, carries `Content-Security-Policy: jellyfinWebCsp(req.host)`.

- [ ] **Step 1: Write the failing tests** in `jellyfin-web-serve.test.ts`. At the top, before importing anything from `src`: `process.env.MEDIAMAX_WEB_DIR = <tmp dir holding index.html "VIBE">` and `process.env.MEDIAMAX_RATE_LIMIT = '5'`. Install a fake website by writing `index.html`, `main.jellyfin.bundle.js`, `1234.0123456789abcdef0123.chunk.js`, `a..b.js`, `config.json` (`{"themes":[{"id":"dark","name":"Dark"}],"plugins":["syncPlay/plugin"]}`) and `.complete` into `path.join(jellyfinWebRoot(), '12.4.0')` (only for the tests after "not ready").

```ts
test('off: everything under /jellyfin is 404', async () => {
  for (const u of ['/jellyfin', '/jellyfin/', '/jellyfin/web', '/jellyfin/web/', '/jellyfin/web/index.html']) assert.equal((await app.inject({ url: u })).statusCode, 404, u);
});
test('redirects to web/ in any case (Review Focus 3)', async () => {
  const loc = async (u: string) => { const r = await app.inject({ url: u }); assert.equal(r.statusCode, 302, u); return r.headers.location; };
  assert.equal(await loc('/jellyfin'), 'jellyfin/web/');
  assert.equal(await loc('/jellyfin/'), 'web/');
  assert.equal(await loc('/jellyfin/web'), 'web/');
  assert.equal(await loc('/Jellyfin/Web'), 'web/');
});
test('not ready: a setup page that reloads itself; assets 503', async () => {
  const r = await app.inject({ url: '/jellyfin/web/' });
  assert.equal(r.statusCode, 200);
  assert.match(r.body, /still being set up/);
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.match(String(r.headers['content-security-policy']), /frame-src 'none'/);
  assert.equal((await app.inject({ url: '/jellyfin/web/main.jellyfin.bundle.js' })).statusCode, 503);
});
test('ready: files, cache rules, CSP, query strings ignored (Review Focus 3)', async () => {
  const idx = await app.inject({ url: '/jellyfin/Web/index.html', headers: { host: 'vibe.lan:8484' } });
  assert.equal(idx.statusCode, 200);
  assert.equal(idx.headers['cache-control'], 'no-cache');
  assert.equal(idx.headers['content-security-policy'], jellyfinWebCsp('vibe.lan:8484'));
  assert.match(jellyfinWebCsp('vibe.lan:8484'), /connect-src 'self' ws:\/\/vibe\.lan:8484 wss:\/\/vibe\.lan:8484;/);
  assert.match(jellyfinWebCsp('vibe.lan:8484'), /script-src 'self' 'wasm-unsafe-eval';/);
  const main = await app.inject({ url: '/jellyfin/web/main.jellyfin.bundle.js?d66e3c06?deferred=true&ts=1' });
  assert.equal(main.statusCode, 200);
  assert.equal(main.headers['cache-control'], 'no-cache');
  assert.equal((await app.inject({ url: '/jellyfin/web/1234.0123456789abcdef0123.chunk.js' })).headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal((await app.inject({ url: '/jellyfin/web/nope.js' })).statusCode, 404);
});
test('config.json: this server only, safe plugins, shipped themes', async () => {
  const c = (await app.inject({ url: '/jellyfin/web/config.json' })).json();
  assert.deepEqual(c.servers, []);
  assert.equal(c.multiserver, false);
  assert.deepEqual(c.themes, [{ id: 'dark', name: 'Dark' }]);
  assert.equal(c.menuLinks[0].url, '../../'); // relative: survives a reverse-proxy path prefix
  for (const p of ['syncPlay/plugin', 'chromecastPlayer/plugin', 'sessionPlayer/plugin', 'youtubePlayer/plugin', 'pdfPlayer/plugin']) assert.ok(!c.plugins.includes(p), p);
  assert.ok(c.plugins.includes('htmlVideoPlayer/plugin'));
});
test('traversal is 404', async () => {
  for (const u of ['/jellyfin/web/..%2f..%2fetc%2fpasswd', '/jellyfin/web/%2e%2e/index.html', '/jellyfin/web/a%5cb', '/jellyfin/web/a%00b', '/jellyfin/web/x%3a%3aDATA']) assert.equal((await app.inject({ url: u })).statusCode, 404, u);
  assert.equal((await app.inject({ url: '/jellyfin/web/a..b.js' })).statusCode, 200);
});
test('ConfigurationPages goes to the API router', async () => {
  assert.equal((await app.inject({ url: '/jellyfin/web/ConfigurationPages?enableInMainMenu=true' })).statusCode, 401);
  const r = await app.inject({ url: '/jellyfin/web/configurationpages', headers: { 'x-emby-token': tok } });
  assert.deepEqual(r.json(), []);
});
test("Vibe's own web app still serves /; a cold load from the LAN isn't rate-limited", async () => {
  assert.match((await app.inject({ url: '/', remoteAddress: '192.168.1.9' })).body, /VIBE/); // first: the limit is 5 per minute
  for (let i = 0; i < 12; i++) assert.equal((await app.inject({ url: '/jellyfin/web/index.html', remoteAddress: '192.168.1.9' })).statusCode, 200);
});
```

  In `web/test/sw.test.ts` add: `assert.equal(classify({ method: 'GET', mode: 'navigate', url: 'https://h/jellyfin/web/' }, 'https://h/'), 'network')`.

- [ ] **Step 2: Run** `jellyfin-web-serve.test.ts` and `npm test -w web`. Expected: FAIL.
- [ ] **Step 3: Implement** `web.ts` and the other edits as listed. `rewriteUrl` becomes: lower-case the `/jellyfin` prefix (as today), then lower-case a following `/web` or `/socket` segment when it is a whole segment (`(?=[/?]|$)`).
- [ ] **Step 4: Run** `jellyfin-web-serve.test.ts`, `jellyfin-router.test.ts`, `security-audit.test.ts` and `npm test -w web`. Expected: PASS. Typecheck.
- [ ] **Step 5: Commit.** `git add server/src/routes/jellyfin/web.ts server/src/routes/jellyfin/index.ts server/src/routes/jellyfin/system.ts server/src/app.ts server/src/util/rateLimit.ts web/sw/core.js web/test/sw.test.ts server/test/jellyfin-web-serve.test.ts server/test/jellyfin-router.test.ts server/test/security-audit.test.ts && git commit -m "Jellyfin apps: serve Jellyfin's website at /jellyfin/web with its own config and CSP"`

---

### Task 5: `/jellyfin/socket` (keep-alive WebSocket)

**Files:**
- Create: `server/src/routes/jellyfin/socket.ts`
- Modify: `server/src/routes/jellyfin/index.ts` (register it before the `/jellyfin/*` wildcard)
- Modify: `server/src/routes/ws.ts` (export `wsRecheckMs = () => WS_RECHECK_MS`)
- Modify: `server/test/security-audit.test.ts` (`PUBLIC`: add `'GET /jellyfin/socket'`)
- Test: `server/test/jellyfin-socket.test.ts`

**Interfaces:**
- Consumes: `parseJellyfinAuth(req)` (`clientAuth.ts`), `authenticate(token)` and `currentDeviceSession(deviceRowId)` (`services/auth.ts`), `jellyfinEnabled()`, `wsRecheckMs()`, `rememberValidToken`.
- Produces: `registerJellyfinSocket(app: FastifyInstance): void` registering `GET /jellyfin/socket` with `{ websocket: true }` and a `preValidation` hook:
  - off → 404 `{ Message: 'Not found' }` (no upgrade);
  - token from header or query (R2-1): exactly what `parseJellyfinAuth` returns, so the query names `ApiKey`, `api_key` and `token` all work. Missing, unknown, or starting `mmd_`, `mmu_` or `mmk_` → 401 `{ Message: 'Authentication required' }` (no upgrade).
- Socket behaviour (R2-1, nothing more):
  - Every message sent is the outbound envelope `{ MessageType, MessageId, Data? }` with `MessageId` a fresh 32-hex GUID (`crypto.randomUUID()` without dashes), as Jellyfin's outbound messages carry one.
  - On open send `{ MessageType: 'ForceKeepAlive', MessageId, Data: 60 }`.
  - On `{"MessageType":"KeepAlive"}` reply `{ MessageType: 'KeepAlive', MessageId }`.
  - Every other message (`SessionsStart`, `ScheduledTasksInfoStart`, `ActivityLogEntryStart`, their `Stop`s, unknown types, bad JSON) is ignored; nothing is pushed.
  - Every `wsRecheckMs()` ms: close with `4001` when `currentDeviceSession(deviceRowId)` no longer names the same user, or when `jellyfinEnabled()` is false; otherwise `ping()`.
  - The socket is never added to `events` (Vibe's event bus).

- [ ] **Step 1: Write the failing tests.** `app.listen({ port: 0 })`; `const { WebSocket } = await import('ws')` (as `worker-socket.test.ts`); `setWsRecheckMs(50)`. Helper `open(url, headers?)` resolves `{ ws, first }` with the first message, or the HTTP status from `'unexpected-response'`.

```ts
test('query ApiKey: ForceKeepAlive, then KeepAlive replies, in the outbound envelope', async () => {
  const { ws, first } = await open(`/jellyfin/socket?ApiKey=${tok}`);
  const f = JSON.parse(first);
  for (const k of ['MessageType', 'MessageId', 'Data']) assert.ok(k in f, k); // ForceKeepAliveMessage
  assert.equal(f.MessageType, 'ForceKeepAlive');
  assert.equal(f.Data, 60);
  assert.match(f.MessageId, /^[0-9a-f]{32}$/);
  ws.send(JSON.stringify({ MessageType: 'KeepAlive' }));
  const k = JSON.parse(await next(ws));
  assert.equal(k.MessageType, 'KeepAlive');
  assert.match(k.MessageId, /^[0-9a-f]{32}$/); // OutboundKeepAliveMessage
  assert.notEqual(k.MessageId, f.MessageId);
});
test('header token, api_key and token work; the path ignores case', async () => {
  assert.ok((await open('/jellyfin/socket', { authorization: `MediaBrowser Client="Jellyfin Android TV", Token="${tok}"` })).first);
  assert.ok((await open(`/Jellyfin/Socket?api_key=${tok}`)).first);
  assert.ok((await open(`/jellyfin/socket?token=${tok}`)).first);
});
test('no token, a media token or an API key → 401; off → 404', async () => {
  assert.equal(await statusOf('/jellyfin/socket'), 401);
  assert.equal(await statusOf(`/jellyfin/socket?ApiKey=${mediaToken}`), 401);
  assert.equal(await statusOf(`/jellyfin/socket?ApiKey=${apiKey}`), 401);
  setJellyfinEnabled(false, admin);
  assert.equal(await statusOf(`/jellyfin/socket?ApiKey=${tok}`), 404);
  setJellyfinEnabled(true, admin);
});
test('subscriptions get nothing pushed', async () => {
  const { ws } = await open(`/jellyfin/socket?ApiKey=${tok}`);
  ws.send(JSON.stringify({ MessageType: 'SessionsStart', Data: '0,1000' }));
  assert.equal(await nextOrNull(ws, 300), null);
});
test('signing the device out, or turning the switch off, closes the socket with 4001', async () => {
  const { ws } = await open(`/jellyfin/socket?ApiKey=${tok2}`);
  await app.inject({ method: 'POST', url: '/jellyfin/Sessions/Logout', headers: { 'x-emby-token': tok2 } });
  assert.equal(await closeCode(ws), 4001);
  const { ws: ws2 } = await open(`/jellyfin/socket?ApiKey=${tok}`);
  setJellyfinEnabled(false, admin);
  assert.equal(await closeCode(ws2), 4001);
  setJellyfinEnabled(true, admin);
});
```

- [ ] **Step 2: Run** `jellyfin-socket.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `socket.ts`; call `rememberValidToken(token)` after a successful check.
- [ ] **Step 4: Run** `jellyfin-socket.test.ts` and `security-audit.test.ts`. Expected: PASS. Typecheck.
- [ ] **Step 5: Commit.** `git add server/src/routes/jellyfin/socket.ts server/src/routes/jellyfin/index.ts server/src/routes/ws.ts server/test/jellyfin-socket.test.ts server/test/security-audit.test.ts && git commit -m "Jellyfin apps: keep-alive WebSocket at /jellyfin/socket"`

---

### Task 6: System, branding and localisation endpoints

**Files:**
- Modify: `server/src/routes/jellyfin/system.ts`
- Create: `server/src/services/jellyfin/branding.ts`
- Create: `server/src/services/jellyfin/localization.ts`
- Modify: `server/src/routes/jellyfin/users.ts` (`ForgotPassword`)
- Test: `server/test/jellyfin-system.test.ts`

**Interfaces:**
- Consumes: `getBranding()` / `updateBranding(patch)` (`services/branding.ts`); `remoteAddr` (`http.ts`); `isLocalAddress` (`util/net.ts`); `isLoopback` (`util/rateLimit.ts`).
- Produces:
  - `branding.ts`: `assetPath(url: string | null | undefined): string | null` (the URL only when it matches `/^\/api\/v1\/branding\/assets\/[\w.-]+$/`, else null, so nothing else can reach the CSS); `jellyfinCss(b: Branding): string` (empty string when there is no logo; otherwise `.pageTitleWithDefaultLogo{background-image:url("<wide or square logo>")}` and `.splashLogo{background-image:url("<same>")}`); `brandingConfiguration(b: Branding): { LoginDisclaimer: string | null; CustomCss: string | null; SplashscreenEnabled: boolean }` (`LoginDisclaimer` = `loginMessage` or null; `CustomCss` = `jellyfinCss` or null when empty; `SplashscreenEnabled` = `assetPath(loginBackgroundUrl) !== null`).
  - `localization.ts`: `cultures(): CultureDto[]` (`{ Name, DisplayName, TwoLetterISOLanguageName, ThreeLetterISOLanguageName, ThreeLetterISOLanguageNames }`, `Name === DisplayName` from `new Intl.DisplayNames(['en'], { type: 'language' })`, sorted by `Name`) from a hand-written table of ISO 639 codes `[two, bibliographic, terminology?]` covering at least en/eng, fr/fre/fra, de/ger/deu, es/spa, it/ita, ro/rum/ron, pt/por, nl/dut/nld, sv/swe, no/nor, da/dan, fi/fin, pl/pol, cs/cze/ces, hu/hun, el/gre/ell, tr/tur, ru/rus, uk/ukr, ar/ara, he/heb, hi/hin, ja/jpn, ko/kor, zh/chi/zho; `ThreeLetterISOLanguageName` is the bibliographic code. `countries(): CountryInfo[]` (`{ Name, DisplayName, TwoLetterISORegionName, ThreeLetterISORegionName }`) from a hand-written ISO 3166 table of at least 30 countries (including GB/GBR, US/USA, RO/ROU, MD/MDA, FR/FRA, DE/DEU), names from `Intl.DisplayNames` type `region`.
- Routes:
  - `GET /System/Endpoint` (auth) → `{ IsLocal: isLoopback(ip), IsInNetwork: isLocalAddress(ip) }`.
  - `GET /Branding/Configuration` (public) → `brandingConfiguration(getBranding())` (replaces stage 1's constant).
  - `GET /Branding/Css` and `GET /Branding/Css.css` (public) → `text/css; charset=utf-8`, `Cache-Control: no-cache`, body `jellyfinCss(getBranding())` (200 even when empty).
  - `GET /Branding/Splashscreen` (public, media) → 302 to `assetPath(loginBackgroundUrl)`, else 404.
  - `GET /Localization/Cultures`, `/Localization/Countries` (auth) → the lists; `/Localization/Options` → `[{ Name: 'English', Value: 'en-US' }]`; `/Localization/ParentalRatings` → `[]`.
  - `GET /SyncPlay/List` (auth) → `[]`.
  - `POST /Users/ForgotPassword` (public) → `{ Action: 'ContactAdmin', PinFile: null, PinExpirationDate: null }`; `POST /Users/ForgotPassword/Pin` (public) → `{ Success: false, UsersReset: [] }`.

- [ ] **Step 1: Write the failing tests:**

```ts
test('System/Endpoint follows the caller address', async () => {
  assert.deepEqual((await app.inject({ url: '/jellyfin/System/Endpoint', headers: hdr(), remoteAddress: '192.168.1.5' })).json(), { IsLocal: false, IsInNetwork: true });
  assert.deepEqual((await app.inject({ url: '/jellyfin/System/Endpoint', headers: hdr(), remoteAddress: '8.8.8.8' })).json(), { IsLocal: false, IsInNetwork: false });
  assert.equal((await app.inject({ url: '/jellyfin/System/Endpoint' })).statusCode, 401);
});
test("branding comes from Vibe's; only Vibe asset URLs reach the CSS", async () => {
  assert.deepEqual((await pub('/Branding/Configuration')).json(), { LoginDisclaimer: null, CustomCss: null, SplashscreenEnabled: false });
  updateBranding({ loginMessage: 'Hello **there**', logoWideUrl: '/api/v1/branding/assets/logoWide-1.png', loginBackgroundUrl: '/api/v1/branding/assets/loginBackground-2.jpg' } as any);
  const b = (await pub('/Branding/Configuration')).json();
  assert.equal(b.LoginDisclaimer, 'Hello **there**');
  assert.match(b.CustomCss, /\.pageTitleWithDefaultLogo\{background-image:url\("\/api\/v1\/branding\/assets\/logoWide-1\.png"\)\}/);
  assert.equal(b.SplashscreenEnabled, true);
  const css = await pub('/Branding/Css.css');
  assert.match(String(css.headers['content-type']), /^text\/css/);
  assert.equal(css.body, b.CustomCss);
  assert.equal((await pub('/Branding/Splashscreen')).headers.location, '/api/v1/branding/assets/loginBackground-2.jpg');
  updateBranding({ logoWideUrl: 'https://evil.example/x.png");}body{display:none' } as any);
  assert.doesNotMatch((await pub('/Branding/Css')).body, /evil/);
});
test('cultures and countries', async () => {
  const c = (await get('/Localization/Cultures')).json();
  assert.deepEqual(c.find((x: any) => x.TwoLetterISOLanguageName === 'en'), { Name: 'English', DisplayName: 'English', TwoLetterISOLanguageName: 'en', ThreeLetterISOLanguageName: 'eng', ThreeLetterISOLanguageNames: ['eng'] });
  assert.deepEqual(c.find((x: any) => x.TwoLetterISOLanguageName === 'ro').ThreeLetterISOLanguageNames, ['rum', 'ron']);
  assert.ok(c.every((x: any) => /^[a-z]{2}$/.test(x.TwoLetterISOLanguageName)));
  assert.ok((await get('/Localization/Countries')).json().some((x: any) => x.TwoLetterISORegionName === 'GB' && x.ThreeLetterISORegionName === 'GBR'));
});
test('SyncPlay list, forgot password and options answer without errors', async () => {
  assert.deepEqual((await get('/SyncPlay/List')).json(), []);
  assert.equal((await app.inject({ method: 'POST', url: '/jellyfin/Users/ForgotPassword', payload: { EnteredUsername: 'x' } })).json().Action, 'ContactAdmin');
});
test('response shapes (OpenAPI field names)', async () => {
  const has = (x: any, keys: string[]) => { for (const k of keys) assert.ok(k in x, k); };
  has((await get('/System/Endpoint')).json(), ['IsLocal', 'IsInNetwork']); // EndPointInfo
  has((await pub('/Branding/Configuration')).json(), ['LoginDisclaimer', 'CustomCss', 'SplashscreenEnabled']); // BrandingOptionsDto
  has((await get('/Localization/Cultures')).json()[0], ['Name', 'DisplayName', 'TwoLetterISOLanguageName', 'ThreeLetterISOLanguageName', 'ThreeLetterISOLanguageNames']); // CultureDto
  has((await get('/Localization/Countries')).json()[0], ['Name', 'DisplayName', 'TwoLetterISORegionName', 'ThreeLetterISORegionName']); // CountryInfo
  has((await get('/Localization/Options')).json()[0], ['Name', 'Value']); // LocalizationOption
  has((await app.inject({ method: 'POST', url: '/jellyfin/Users/ForgotPassword', payload: { EnteredUsername: 'x' } })).json(), ['Action', 'PinFile', 'PinExpirationDate']); // ForgotPasswordResult
  has((await app.inject({ method: 'POST', url: '/jellyfin/Users/ForgotPassword/Pin', payload: { Pin: '1' } })).json(), ['Success', 'UsersReset']); // PinRedeemResult
});
```

- [ ] **Step 2: Run** `jellyfin-system.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the two services and the routes.
- [ ] **Step 4: Run** `jellyfin-system.test.ts` and `jellyfin-router.test.ts` (its branding test changes from the constant to the same nulls). Expected: PASS. Typecheck.
- [ ] **Step 5: Commit.** `git add server/src/routes/jellyfin/system.ts server/src/routes/jellyfin/users.ts server/src/services/jellyfin/branding.ts server/src/services/jellyfin/localization.ts server/test/jellyfin-system.test.ts server/test/jellyfin-router.test.ts && git commit -m "Jellyfin apps: endpoint info, Vibe branding and localisation lists for the website"`

---

### Task 7: Users list, user configuration and saved display preferences

**Files:**
- Create: `server/src/services/jellyfin/prefs.ts`
- Modify: `server/src/db.ts` (migration)
- Modify: `server/src/services/jellyfin/dto/user.ts` (Configuration from the store)
- Modify: `server/src/routes/jellyfin/users.ts`
- Modify: `server/src/routes/jellyfin/browse.ts` (DisplayPreferences moves to `prefs.ts`)
- Modify: `server/src/routes/jellyfin/router.ts` (`manageInVibe`)
- Test: `server/test/jellyfin-prefs.test.ts`

**Interfaces:**
- Consumes: `userDto(u)`; `getUser` (`services/auth.ts`); `vibeIdOf(guid, 'user')`.
- Produces:
  - `router.ts`: `manageInVibe(path: string): HttpError`, a 403 `HttpError` with message `'Manage this in Vibe: ' + path` and code `manage_in_vibe` (Task 10 uses it too).
  - Migration (appended after Task 2's `jellyfin_devices`): `CREATE TABLE jellyfin_prefs (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, pref_id TEXT NOT NULL, client TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, pref_id, client));`
  - `prefs.ts`:
    - `getDisplayPrefs(userId: string, id: string, client: string): Record<string, unknown>` → the stage-1 defaults (`Id`, `SortBy: 'SortName'`, `RememberIndexing: false`, `PrimaryImageHeight: 250`, `PrimaryImageWidth: 250`, `CustomPrefs: {}`, `ScrollDirection: 'Horizontal'`, `ShowBackdrop: true`, `RememberSorting: false`, `SortOrder: 'Ascending'`, `ShowSidebar: false`, `Client`, plus `IndexBy: null` and `ViewType: null` so every DisplayPreferencesDto field is present) overlaid with the stored values; `Id` and `Client` always from the request.
    - `saveDisplayPrefs(userId: string, id: string, client: string, body: unknown): void`. `id` and `client` must each be 1-128 characters matching `/^[\w.@-]+$/i`, else `badRequest('Invalid display preferences id or client')` (the GET answers the defaults for such values and stores nothing). A user keeps at most 300 display-preference rows (rows other than `pref_id '#configuration'`): an insert of a new row past that deletes the user's oldest such row (`ORDER BY updated_at, rowid LIMIT 1`) in the same transaction. Body must be a JSON object and at most 65,536 bytes as JSON, else `badRequest('Display preferences are too large or not an object')`. Kept fields: `SortBy` (string ≤ 64), `SortOrder` (`Ascending` | `Descending`), `IndexBy` (string ≤ 64 or null), `ViewType` (string ≤ 64), `ScrollDirection` (`Horizontal` | `Vertical`), `RememberIndexing`, `RememberSorting`, `ShowBackdrop`, `ShowSidebar` (booleans), `PrimaryImageHeight`, `PrimaryImageWidth` (integers 0-10000), `CustomPrefs` (at most 500 keys ≤ 128 chars; values kept only when a string ≤ 4096 chars or null). Anything else is dropped.
    - `getUserConfiguration(userId: string): Record<string, unknown>` and `saveUserConfiguration(userId: string, body: unknown): void` (stored as `pref_id '#configuration'`, `client ''`). Kept fields: strings `AudioLanguagePreference`, `SubtitleLanguagePreference`, `CastReceiverId` (≤ 64); `SubtitleMode` only `Default` | `Always` | `OnlyForced` | `None` | `Smart`; booleans `PlayDefaultAudioTrack`, `DisplayMissingEpisodes`, `DisplayCollectionsView`, `EnableLocalPassword`, `HidePlayedInLatest`, `RememberAudioSelections`, `RememberSubtitleSelections`, `EnableNextEpisodeAutoPlay`; string arrays `GroupedFolders`, `OrderedViews`, `LatestItemsExcludes`, `MyMediaExcludes` (≤ 200 strings of ≤ 64 chars; other entries dropped). A non-object body → `badRequest`.
  - `userDto(u)`: `Configuration` = the stage-1 defaults overlaid with `getUserConfiguration(u.id)`.
  - Routes (authenticated; a `userId` query or path value, when present, must be the caller's GUID, else 403 `Manage this in Vibe: /admin/users`):
    - `GET /DisplayPreferences/{id}` and `POST /DisplayPreferences/{id}` (`client` query, default `emby`) → `getDisplayPrefs` / `saveDisplayPrefs` (204).
    - `POST /Users/Configuration` and `POST /Users/{userId}/Configuration` → `saveUserConfiguration` (204).
    - `GET /Users` → non-admin: `[userDto(self)]`; admin: `userDto` of every main account (`parent_user_id IS NULL`), by username. Profiles are never listed.
    - `GET /Users/{userId}` (stage 1 answers 404 for anyone but the caller, `users.ts:43`): an admin also gets a read-only `userDto` of any main account (the website's dashboard user page opens it); a profile or another user for a non-admin stays 404.
    - `GET /Users/{userId}/GroupingOptions` and `GET /UserViews/GroupingOptions` → `[]`.
    - `POST /Users/Password`, `POST /Users/{userId}/Password` → 403 `Manage this in Vibe: /settings`; `POST /UserImage`, `DELETE /UserImage` → same.

- [ ] **Step 1: Write the failing tests:**

```ts
test('display preferences round-trip per user, id and client', async () => {
  assert.deepEqual((await get('/DisplayPreferences/usersettings?client=emby')).json().CustomPrefs, {});
  assert.equal((await post('/DisplayPreferences/usersettings?client=emby', { CustomPrefs: { homesection0: 'resume', 'landing-x': 'suggestions' }, SortBy: 'SortName', SortOrder: 'Descending' })).statusCode, 204);
  const p = (await get('/DisplayPreferences/usersettings?client=emby')).json();
  assert.deepEqual(p.CustomPrefs, { homesection0: 'resume', 'landing-x': 'suggestions' });
  assert.equal(p.SortOrder, 'Descending');
  assert.equal(p.Id, 'usersettings');
  assert.deepEqual((await get('/DisplayPreferences/usersettings?client=other')).json().CustomPrefs, {});
  assert.deepEqual((await get('/DisplayPreferences/usersettings?client=emby', otherTok)).json().CustomPrefs, {});
});
test('odd preference bodies: bad fields dropped, too large or not an object → 400 (Review Focus 5)', async () => {
  await post('/DisplayPreferences/x?client=emby', { CustomPrefs: { a: 5, b: { c: 1 }, d: null, e: 'ok' }, SortOrder: 'Sideways', PrimaryImageHeight: 'big' });
  const p = (await get('/DisplayPreferences/x?client=emby')).json();
  assert.deepEqual(p.CustomPrefs, { d: null, e: 'ok' });
  assert.equal(p.SortOrder, 'Ascending');
  assert.equal(p.PrimaryImageHeight, 250);
  assert.equal((await post('/DisplayPreferences/x?client=emby', { CustomPrefs: { big: 'x'.repeat(70_000) } })).statusCode, 400);
  assert.equal((await post('/DisplayPreferences/x?client=emby', [1, 2])).statusCode, 400);
  assert.equal((await post(`/DisplayPreferences/x?client=emby&userId=${toGuid('user', other.id)}`, {})).statusCode, 403);
});
test('user configuration is kept and shows in UserDto', async () => {
  assert.equal((await post(`/Users/Configuration?userId=${toGuid('user', viewer.id)}`, { SubtitleMode: 'Always', EnableNextEpisodeAutoPlay: false, OrderedViews: ['a', 5], Bogus: 1 })).statusCode, 204);
  const cfg = (await get('/Users/Me')).json().Configuration;
  assert.equal(cfg.SubtitleMode, 'Always');
  assert.equal(cfg.EnableNextEpisodeAutoPlay, false);
  assert.deepEqual(cfg.OrderedViews, ['a']);
  assert.ok(!('Bogus' in cfg));
  await post('/Users/Configuration', { SubtitleMode: 'Nonsense' });
  assert.equal((await get('/Users/Me')).json().Configuration.SubtitleMode, 'Always');
  assert.equal((await post(`/Users/${toGuid('user', other.id)}/Configuration`, {})).statusCode, 403);
});
test('GET /Users: self for non-admins, main accounts for admins, never profiles (Review Focus 4)', async () => {
  assert.deepEqual((await get('/Users')).json().map((u: any) => u.Id), [toGuid('user', viewer.id)]);
  const all = (await get('/Users', adminTok)).json().map((u: any) => u.Id);
  assert.ok(all.includes(toGuid('user', viewer.id)) && all.includes(toGuid('user', admin.id)));
  assert.ok(!all.includes(toGuid('user', kidProfile.id)));
  assert.equal((await get(`/Users/${toGuid('user', viewer.id)}`, adminTok)).json().Name, viewer.username);
  assert.equal((await get(`/Users/${toGuid('user', admin.id)}`)).statusCode, 404);
  assert.equal((await get(`/Users/${toGuid('user', kidProfile.id)}`, adminTok)).statusCode, 404);
});
test('grouping options, password and avatar changes', async () => {
  assert.deepEqual((await get(`/Users/${toGuid('user', viewer.id)}/GroupingOptions`)).json(), []);
  assert.deepEqual((await get('/UserViews/GroupingOptions')).json(), []);
  const r = await post('/Users/Password', { CurrentPw: 'pass1234', NewPw: 'x' });
  assert.equal(r.statusCode, 403);
  assert.equal(r.json().Message, 'Manage this in Vibe: /settings');
});
test('display preference ids and clients are bounded; the 301st id evicts the oldest', async () => {
  assert.equal((await post(`/DisplayPreferences/${'x'.repeat(129)}?client=emby`, {})).statusCode, 400);
  assert.equal((await post('/DisplayPreferences/ok?client=' + encodeURIComponent('a b'), {})).statusCode, 400);
  for (let i = 0; i < 301; i++) await post(`/DisplayPreferences/p${i}?client=emby`, { SortBy: 'SortName' }, thirdTok); // a user with no other rows
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) n FROM jellyfin_prefs WHERE user_id = ? AND pref_id <> '#configuration'", third.id)!.n, 300);
  assert.equal(db.get("SELECT 1 FROM jellyfin_prefs WHERE user_id = ? AND pref_id = 'p0'", third.id), undefined);
});
test('response shapes (OpenAPI field names)', async () => {
  const p = (await get('/DisplayPreferences/usersettings?client=emby')).json();
  for (const k of ['Id', 'ViewType', 'SortBy', 'IndexBy', 'RememberIndexing', 'PrimaryImageHeight', 'PrimaryImageWidth', 'CustomPrefs', 'ScrollDirection', 'ShowBackdrop', 'RememberSorting', 'SortOrder', 'ShowSidebar', 'Client']) assert.ok(k in p, k); // DisplayPreferencesDto
  await post('/Users/Configuration', { SubtitleMode: 'Smart' });
  const cfg = (await get('/Users/Me')).json().Configuration;
  // UserConfiguration's non-null fields (the Kotlin SDK fails to decode the user without them), still there after a save:
  for (const k of ['PlayDefaultAudioTrack', 'DisplayMissingEpisodes', 'GroupedFolders', 'SubtitleMode', 'DisplayCollectionsView', 'EnableLocalPassword', 'OrderedViews', 'LatestItemsExcludes', 'MyMediaExcludes', 'HidePlayedInLatest', 'RememberAudioSelections', 'RememberSubtitleSelections', 'EnableNextEpisodeAutoPlay']) assert.ok(k in cfg && cfg[k] !== null, k);
});
test('deleting a user deletes their saved preferences', async () => { /* delete `other` through the auth service; COUNT(*) in jellyfin_prefs for them is 0 */ });
```

- [ ] **Step 2: Run** `jellyfin-prefs.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the migration, `prefs.ts`, the `userDto` change and the routes.
- [ ] **Step 4: Run** `jellyfin-prefs.test.ts`, `jellyfin-signin.test.ts` and `jellyfin-browse.test.ts`. Expected: PASS. Typecheck.
- [ ] **Step 5: Commit.** `git add server/src/services/jellyfin/prefs.ts server/src/db.ts server/src/services/jellyfin/dto/user.ts server/src/routes/jellyfin/users.ts server/src/routes/jellyfin/browse.ts server/src/routes/jellyfin/router.ts server/test/jellyfin-prefs.test.ts && git commit -m "Jellyfin apps: user list, saved user configuration and display preferences"`

---

### Task 8: Collections (BoxSets) and the Collections view

**Files:**
- Modify: `server/src/services/jellyfin/ids.ts` (`JfKind` gains `'view'`)
- Modify: `server/src/services/jellyfin/dto/item.ts` (`viewDto`, `resolveItemGuid` for views)
- Modify: `server/src/services/jellyfin/query.ts`
- Modify: `server/src/routes/jellyfin/items.ts` (views list, single view)
- Modify: `server/src/routes/jellyfin/browse.ts` (`/Items/{id}/Collections`)
- Test: `server/test/jellyfin-collections.test.ts`

**Interfaces:**
- Consumes: `getChildren`, `selectItems`, `queryWhere`, `accessClause` (`services/items.ts`); `libraryDto`.
- Produces:
  - `JfKind = 'item' | 'library' | 'user' | 'media' | 'person' | 'genre' | 'studio' | 'view'` (R2-5). `view` is not in `TABLE_OF`, so `pruneJellyfinIds` never deletes it. The only view in this stage has vibe id `collections`.
  - One rule for which collections a user sees, everywhere: at least one member the user can see (`accessClause` alone lets every `collection` row through, `items.ts:55`, so no Jellyfin list of collections may rely on it).
  - `visibleCollections(user: User, libraryId?: string): Item[]` (in `query.ts`, exported; Task 10 uses it): collections with at least one member the user can see, optionally a member in that library: `selectItems(user, "i.type = 'collection' AND EXISTS (SELECT 1 FROM collection_items ci JOIN items m ON m.id = ci.item_id WHERE ci.collection_id = i.id [AND m.library_id = ?] AND <accessClause(user, 'm').sql>)", …, 'ORDER BY i.sort_title')`.
  - `hasVisibleCollection(user: User): boolean` (in `query.ts`): the same condition with `LIMIT 1`, for the `/UserViews` check.
  - `viewDto(view: 'collections'): JfItem` → `{ Id: toGuid('view', 'collections'), ServerId, Name: 'Collections', Type: 'CollectionFolder', CollectionType: 'boxsets', IsFolder: true, ImageTags: {}, BackdropImageTags: [] }`.
  - `resolveItemGuid` gains `{ kind: 'view'; view: 'collections' }`.
  - `itemsQuery` changes:
    - `ParentId` naming a collection or playlist the user can see → `getChildren(user, id, { limit, offset })`.
    - `ParentId` naming the Collections view → `visibleCollections(user)` paged.
    - `IncludeItemTypes` naming only `BoxSet`, with a library `ParentId` → `visibleCollections(user, libraryId)` paged; with no `ParentId` (search, Android TV's and Swiftfin's collection rows, `Recursive=true`) → `visibleCollections(user)` paged. A `SearchTerm` filters those by name (case-insensitive substring).
  - `/UserViews` (both paths) appends `viewDto('collections')` after the libraries when `hasVisibleCollection(user)`; `GET /Items/{viewGuid}` → `viewDto`.
  - `GET /Items/{itemId}/Collections` → `{ Items, TotalRecordCount, StartIndex: 0 }`: visible collections containing the item; 404 when the item is hidden.

- [ ] **Step 1: Write the failing tests.** Fixture: movies library `jfc-movies` with `m1`, `m2`; library `jfc-secret` (viewer has no access) with `s1`; `createContainer('collection', 'Trilogy', null, ['m1', 'm2'])`; `createContainer('collection', 'Secret set', null, ['s1'])`; a user `nobody` with access to no library.

```ts
test('a collection lists its members', async () => {
  const r = (await get(`/Items?ParentId=${toGuid('item', trilogy)}`)).json();
  assert.deepEqual(r.Items.map((i: any) => i.Name).sort(), ['M1', 'M2']);
  assert.equal(r.TotalRecordCount, 2);
});
test("a library's BoxSet tab shows collections with a visible member there", async () => {
  const r = (await get(`/Items?ParentId=${toGuid('library', 'jfc-movies')}&IncludeItemTypes=BoxSet&Recursive=true`)).json();
  assert.deepEqual(r.Items.map((i: any) => i.Name), ['Trilogy']);
});
test('collections with no visible member are never listed by name, with or without a parent', async () => {
  const all = (await get('/Items?IncludeItemTypes=BoxSet&Recursive=true')).json();
  assert.deepEqual(all.Items.map((i: any) => i.Name), ['Trilogy']);
  assert.equal(all.TotalRecordCount, 1);
  assert.deepEqual((await get('/Items?IncludeItemTypes=BoxSet&Recursive=true&SearchTerm=secret')).json().Items, []);
  assert.deepEqual((await get('/Items?IncludeItemTypes=BoxSet&Recursive=true', nobodyTok)).json().Items, []);
});
test('the Collections view: listed when there is something to show, browsable, resolvable', async () => {
  const v = (await get('/UserViews')).json().Items.find((i: any) => i.CollectionType === 'boxsets');
  assert.equal(v.Id, toGuid('view', 'collections'));
  assert.deepEqual((await get(`/Items?ParentId=${v.Id}`)).json().Items.map((i: any) => i.Name), ['Trilogy']);
  assert.equal((await get(`/Items/${v.Id}`)).json().Name, 'Collections');
  assert.ok(!(await get('/UserViews', nobodyTok)).json().Items.some((i: any) => i.CollectionType === 'boxsets'));
});
test('a hidden collection shows nothing; Items/{id}/Collections; hidden item 404', async () => {
  assert.equal((await get(`/Items?ParentId=${toGuid('item', secretSet)}`)).json().TotalRecordCount, 0);
  assert.deepEqual((await get(`/Items/${toGuid('item', 'm1')}/Collections`)).json().Items.map((i: any) => i.Name), ['Trilogy']);
  assert.equal((await get(`/Items/${toGuid('item', 's1')}/Collections`)).statusCode, 404);
});
test('prune never removes the view GUID', () => {
  const g = toGuid('view', 'collections');
  pruneJellyfinIds();
  assert.deepEqual(fromGuid(g), { kind: 'view', vibeId: 'collections' });
});
```

- [ ] **Step 2: Run** `jellyfin-collections.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run** `jellyfin-collections.test.ts`, `jellyfin-browse.test.ts`, `jellyfin-items.test.ts` and `jellyfin-ids.test.ts`. Expected: PASS. Typecheck.
- [ ] **Step 5: Commit.** `git add server/src/services/jellyfin/ids.ts server/src/services/jellyfin/dto/item.ts server/src/services/jellyfin/query.ts server/src/routes/jellyfin/items.ts server/src/routes/jellyfin/browse.ts server/test/jellyfin-collections.test.ts && git commit -m "Jellyfin apps: browse collections, with a Collections view"`

---

### Task 9: Item page stand-ins: intros, theme media, recommendations, genre/person/studio by name

**Files:**
- Modify: `server/src/routes/jellyfin/browse.ts`
- Test: `server/test/jellyfin-itempage.test.ts`

**Interfaces:**
- Consumes: `itemId(c, guid)` helper (browse.ts), `similarItems`, `queryItems`, `queryWhere`, `genres` (`services/items.ts`), `nameItemDto`.
- Produces (all authenticated):
  - `GET /Users/{userId}/Items/{itemId}/Intros` → `{ Items: [], TotalRecordCount: 0, StartIndex: 0 }` (alias of stage 1's `/Items/{itemId}/Intros`).
  - `GET /Items/{itemId}/ThemeMedia` → `{ ThemeVideosResult: e, ThemeSongsResult: e, SoundtrackSongsResult: e }` with `e = { Items: [], TotalRecordCount: 0, StartIndex: 0, OwnerId: <item guid> }`; `GET /Items/{itemId}/ThemeSongs` and `/ThemeVideos` → `e`. 404 when the item is hidden.
  - `GET /Movies/Recommendations` (`ParentId` optional library, `ItemLimit` default 8, max 20) → `[]`, or one `{ BaselineItemName, CategoryId: <guid of the baseline item>, RecommendationType: 'SimilarToRecentlyPlayed', Items }` where the baseline is the user's most recently played movie (`queryItems(user, { type: 'movie', played: true, sort: 'lastPlayed', order: 'desc', limit: 1, libraryId })`) and `Items` are `similarItems(user, baseline.id, ItemLimit)` as DTOs; `[]` when there is no baseline or no similar item.
  - `GET /Genres/{genreName}`: `nameItemDto('genre', <canonical name>)` when `genres(user)` has it (compared without regard to case), else 404.
  - `GET /Persons/{name}`: `nameItemDto('person', name)` when an item the user can see has that person (`queryWhere(user, "EXISTS (SELECT 1 FROM item_people p WHERE p.item_id = i.id AND p.name = ?)", [name], 'title', 'asc', 1, 0).total > 0`), else 404.
  - `GET /Studios/{name}`: same with `EXISTS (SELECT 1 FROM json_each(i.studios) j WHERE j.value = ?)`.

- [ ] **Step 1: Write the failing tests.** Fixture: visible movies `a` (genre Drama, person "Ann Lee", studio "Big Studio") and `b` (genre Drama); hidden-library movie `h` (genre Secretgenre, person "Hidden Person").

```ts
test('intros alias and theme media', async () => {
  assert.deepEqual((await get(`/Users/${uid}/Items/${toGuid('item', 'a')}/Intros`)).json(), { Items: [], TotalRecordCount: 0, StartIndex: 0 });
  const t = (await get(`/Items/${toGuid('item', 'a')}/ThemeMedia?inheritFromParent=true`)).json();
  assert.equal(t.ThemeSongsResult.OwnerId, toGuid('item', 'a'));
  assert.equal((await get(`/Items/${toGuid('item', 'h')}/ThemeMedia`)).statusCode, 404);
});
test('recommendations: none before anything is watched, then similar to the last watched', async () => {
  assert.deepEqual((await get('/Movies/Recommendations?categoryLimit=6&ItemLimit=8')).json(), []);
  await post(`/UserPlayedItems/${toGuid('item', 'a')}`, {});
  const [r] = (await get('/Movies/Recommendations?categoryLimit=6&ItemLimit=8')).json();
  assert.equal(r.RecommendationType, 'SimilarToRecentlyPlayed');
  assert.equal(r.BaselineItemName, 'A');
  assert.ok(r.Items.every((i: any) => i.Id !== toGuid('item', 'h')));
  for (const k of ['Items', 'RecommendationType', 'BaselineItemName', 'CategoryId']) assert.ok(k in r, k); // RecommendationDto
});
test('response shapes (OpenAPI field names)', async () => {
  const t = (await get(`/Items/${toGuid('item', 'a')}/ThemeMedia`)).json();
  for (const k of ['ThemeVideosResult', 'ThemeSongsResult', 'SoundtrackSongsResult']) assert.ok(k in t, k); // AllThemeMediaResult
  for (const r of [t.ThemeVideosResult, (await get(`/Items/${toGuid('item', 'a')}/ThemeSongs`)).json()])
    for (const k of ['Items', 'TotalRecordCount', 'StartIndex', 'OwnerId']) assert.ok(k in r, k); // ThemeMediaResult
});
test('genre, person and studio by name: only when visible', async () => {
  assert.equal((await get('/Genres/drama')).json().Name, 'Drama');
  assert.equal((await get('/Genres/Secretgenre')).statusCode, 404);
  assert.equal((await get('/Persons/Ann%20Lee')).json().Type, 'Person');
  assert.equal((await get('/Persons/Hidden%20Person')).statusCode, 404);
  assert.equal((await get('/Studios/Big%20Studio')).json().Type, 'Studio');
  assert.equal((await get('/Studios/Nope')).statusCode, 404);
});
```

- [ ] **Step 2: Run** `jellyfin-itempage.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the routes.
- [ ] **Step 4: Run** `jellyfin-itempage.test.ts` and `jellyfin-browse.test.ts`. Expected: PASS. Typecheck.
- [ ] **Step 5: Commit.** `git add server/src/routes/jellyfin/browse.ts server/test/jellyfin-itempage.test.ts && git commit -m "Jellyfin apps: item page extras for the website (theme media, recommendations, names)"`

---

### Task 10: Dashboard stand-ins (read-only, "Manage this in Vibe")

**Files:**
- Create: `server/src/routes/jellyfin/dashboard.ts` (imported for side effects in `index.ts`)
- Modify: `server/src/routes/jellyfin/index.ts`
- Test: `server/test/jellyfin-dashboard.test.ts`

**Interfaces:**
- Consumes: `queryItems` (counts through access rules), `listSessions` (`services/playback.ts`), `listJellyfinDevices` (Task 2), `libraryDto` and `COLLECTION_TYPE` (`dto/item.ts`), `toLibrary` (`services/scanner.ts`), `config`, `getBranding`.
- Consumes also: `manageInVibe(path)` from `router.ts` (Task 7); `visibleCollections(user)` from `query.ts` (Task 8); `jellyfinWebRoot()` (Task 1).
- Produces: `adminOnly(c: JfCall): void` → 403 `{ Message: 'Forbidden' }` unless `c.auth.user.isAdmin`.
- Routes (R2-10):
  - Any signed-in user:
    - `GET /Items/Counts` → `{ MovieCount, SeriesCount, EpisodeCount, ArtistCount, ProgramCount: 0, TrailerCount: 0, SongCount, AlbumCount, MusicVideoCount, BoxSetCount, BookCount: 0, ItemCount }`. `MovieCount`, `SeriesCount`, `EpisodeCount`, `ArtistCount`, `SongCount`, `AlbumCount` are `queryItems(user, { type, limit: 1 }).total` for `movie`, `show`, `episode`, `artist`, `track`, `album`. There is no music-video item type (music videos are `video` items in `musicvideos` libraries), so `MusicVideoCount = queryItems(user, { type: 'video', limit: 1 }, { where: "i.library_id IN (SELECT id FROM libraries WHERE type = 'musicvideos')", params: [] }).total`. `BoxSetCount = visibleCollections(user).length` (Task 8's rule, so a collection with no visible member is not counted). `ItemCount` is the sum.
    - `GET /System/Configuration` → `{ ServerName: getBranding().serverName, UICulture: 'en-US', PreferredMetadataLanguage: 'en', MetadataCountryCode: 'US', IsStartupWizardCompleted: true, EnableMetrics: false, MinResumePct: 5, MaxResumePct: 90, MinResumeDurationSeconds: 300, LibraryMonitorDelay: 60 }`; `GET /System/Configuration/{key}` → `{}`.
    - `GET /Sessions` → non-admin `[]`.
  - Admins only (`adminOnly`):
    - `GET /Sessions` → `listSessions()` as `{ Id, UserId: <guid>, UserName, Client, DeviceName, DeviceId, LastActivityDate, LastPlaybackCheckIn: <same as LastActivityDate>, IsActive: true, SupportsMediaControl: false, SupportsRemoteControl: false, HasCustomDeviceName: false, SupportedCommands: [], PlayableMediaTypes: [], ServerId, PlayState: { PositionTicks, IsPaused, CanSeek: false, IsMuted: false, RepeatMode: 'RepeatNone', PlaybackOrder: 'Default' }, NowPlayingItem?: { Id: <item guid>, Name, Type } }` (every non-null field of SessionInfoDto and PlayerStateInfo is present).
    - `GET /System/Info/Storage` → `{ ProgramDataFolder, CacheFolder, ImageCacheFolder, LogFolder, InternalMetadataFolder, TranscodingTempFolder, WebFolder, Libraries: [] }`, each `{ Path, FreeSpace, UsedSpace, StorageType: null, DeviceId: null }` from `fs.statfsSync` of `config.dataDir` (cache folders from `config.cacheDir`; `WebFolder` = `jellyfinWebRoot()`).
    - `GET /Library/VirtualFolders` → per library `{ Name, Locations: <paths>, CollectionType, ItemId: <library guid>, LibraryOptions: {}, RefreshStatus: 'Idle' }`; `GET /Library/MediaFolders` → `{ Items: libraries.map(libraryDto), TotalRecordCount, StartIndex: 0 }`.
    - `GET /Devices` → `{ Items: listJellyfinDevices().map(d => ({ Id: d.id, Name: d.deviceName, AppName: d.client, AppVersion: d.appVersion, LastUserName: d.userName, DateLastActivity: d.lastSeenAt, Capabilities: { PlayableMediaTypes: [], SupportedCommands: [], SupportsMediaControl: false, SupportsPersistentIdentifier: false } })), TotalRecordCount, StartIndex: 0 }`.
    - `GET /ScheduledTasks`, `/Plugins`, `/Packages`, `/Repositories`, `/Backup`, `/System/Logs` → `[]`; `GET /System/ActivityLog/Entries` and `GET /Auth/Keys` → `{ Items: [], TotalRecordCount: 0, StartIndex: 0 }`; `GET /Auth/Providers` and `/Auth/PasswordResetProviders` → `[{ Name: 'Vibe', Id: 'Vibe' }]`.
  - Writes, for everyone (`manageInVibe`): `POST /System/Configuration` and `/System/Configuration/{key}` → `/admin`; `POST /Users/New`, `POST /Users/{userId}`, `POST /Users/{userId}/Policy`, `DELETE /Users/{userId}` → `/admin/users`; `POST /Library/Refresh`, `POST|DELETE /Library/VirtualFolders` → `/admin/libraries`; `POST /System/Restart`, `POST /System/Shutdown` → `/admin`; `POST /Devices/Options`, `DELETE /Devices` → `/admin/devices`; `POST|DELETE /Branding/Splashscreen` → `/admin/branding`.

- [ ] **Step 1: Write the failing tests.** Fixture: one visible movie that is a real ffmpeg-made film (PlaybackInfo probes the file; the same `spawnSync(config.ffmpeg, …)` line as `jellyfin-progress.test.ts`) and one movie in a library the viewer can't access; an admin and the viewer; `directProfile` copied from `jellyfin-playback.test.ts:60` (direct play, so no transcode is spawned); `movieGuid` the visible film's GUID and `hiddenMovie` the hidden one's item id; one Jellyfin sign-in by the viewer (AuthenticateByName with a MediaBrowser header, then one authenticated call, as Task 2's devices test) so `/Devices` has a row.

```ts
test('item counts follow the access rules (Review Focus 4)', async () => {
  const c = (await get('/Items/Counts')).json();
  for (const k of ['MovieCount', 'SeriesCount', 'EpisodeCount', 'ArtistCount', 'ProgramCount', 'TrailerCount', 'SongCount', 'AlbumCount', 'MusicVideoCount', 'BoxSetCount', 'BookCount', 'ItemCount']) assert.equal(typeof c[k], 'number', k); // ItemCounts
  assert.equal(c.MovieCount, 1);
  assert.equal((await get('/Items/Counts', adminTok)).json().MovieCount, 2);
  createContainer('collection', 'Hidden only', null, [hiddenMovie]);
  assert.equal((await get('/Items/Counts')).json().BoxSetCount, 0);
});
test('admin-only reads: 403 for others; admins get read-only data', async () => {
  for (const u of ['/Library/VirtualFolders', '/Library/MediaFolders', '/Devices', '/System/Info/Storage', '/ScheduledTasks', '/System/ActivityLog/Entries'])
    assert.equal((await get(u)).statusCode, 403, u);
  const vf = (await get('/Library/VirtualFolders', adminTok)).json();
  assert.ok(vf.some((f: any) => f.CollectionType === 'movies' && /^[0-9a-f]{32}$/.test(f.ItemId)));
  for (const k of ['Name', 'Locations', 'CollectionType', 'LibraryOptions', 'ItemId', 'RefreshStatus']) assert.ok(k in vf[0], k); // VirtualFolderInfo
  const st = (await get('/System/Info/Storage', adminTok)).json();
  for (const k of ['ProgramDataFolder', 'WebFolder', 'ImageCacheFolder', 'CacheFolder', 'LogFolder', 'InternalMetadataFolder', 'TranscodingTempFolder', 'Libraries']) assert.ok(k in st, k); // SystemStorageDto
  for (const k of ['Path', 'FreeSpace', 'UsedSpace', 'StorageType', 'DeviceId']) assert.ok(k in st.ProgramDataFolder, k); // FolderStorageDto
  const dv = (await get('/Devices', adminTok)).json();
  for (const k of ['Items', 'TotalRecordCount', 'StartIndex']) assert.ok(k in dv, k); // DeviceInfoDtoQueryResult
  // With one Jellyfin sign-in made in the fixture: every DeviceInfoDto key we send, Capabilities included.
  for (const k of ['Id', 'Name', 'AppName', 'AppVersion', 'LastUserName', 'DateLastActivity', 'Capabilities']) assert.ok(k in dv.Items[0], k);
  assert.deepEqual((await get('/ScheduledTasks', adminTok)).json(), []);
  assert.equal((await get('/System/ActivityLog/Entries', adminTok)).json().TotalRecordCount, 0);
  assert.equal(typeof (await get('/System/Info/Storage', adminTok)).json().ProgramDataFolder.FreeSpace, 'number');
});
test('sessions: admins see who is playing; others an empty list', async () => {
  await post(`/Items/${movieGuid}/PlaybackInfo`, { DeviceProfile: directProfile }, tok);
  assert.deepEqual((await get('/Sessions')).json(), []);
  const s = (await get('/Sessions', adminTok)).json().find((x: any) => x.NowPlayingItem?.Id === movieGuid);
  assert.ok(s);
  for (const k of ['PlayableMediaTypes', 'UserId', 'LastActivityDate', 'LastPlaybackCheckIn', 'IsActive', 'SupportsMediaControl', 'SupportsRemoteControl', 'HasCustomDeviceName', 'SupportedCommands', 'Id', 'UserName', 'Client', 'DeviceName', 'DeviceId', 'ServerId', 'PlayState']) assert.ok(k in s, k); // SessionInfoDto
  for (const k of ['CanSeek', 'IsPaused', 'IsMuted', 'RepeatMode', 'PlaybackOrder']) assert.ok(k in s.PlayState, k); // PlayerStateInfo
});
test('server configuration reads; every write says Manage this in Vibe', async () => {
  assert.equal((await get('/System/Configuration', adminTok)).json().IsStartupWizardCompleted, true);
  for (const [m, u, where] of [['POST', '/System/Configuration', '/admin'], ['POST', '/Users/New', '/admin/users'], ['DELETE', `/Users/${toGuid('user', viewer.id)}`, '/admin/users'],
    ['POST', '/Library/Refresh', '/admin/libraries'], ['POST', '/System/Restart', '/admin'], ['DELETE', '/Devices?id=x', '/admin/devices']] as const) {
    const r = await app.inject({ method: m, url: `/jellyfin${u}`, headers: hdr(adminTok) });
    assert.equal(r.statusCode, 403, u);
    assert.equal(r.json().Message, `Manage this in Vibe: ${where}`);
  }
});
```

- [ ] **Step 2: Run** `jellyfin-dashboard.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `dashboard.ts`. Literal routes such as `/Users/New` must win over `/Users/{userId}` (the router already ranks literal segments first).
- [ ] **Step 4: Run** `jellyfin-dashboard.test.ts`, `jellyfin-prefs.test.ts` and `jellyfin-router.test.ts`. Expected: PASS. Typecheck.
- [ ] **Step 5: Commit.** `git add server/src/routes/jellyfin/dashboard.ts server/src/routes/jellyfin/index.ts server/test/jellyfin-dashboard.test.ts && git commit -m "Jellyfin apps: read-only dashboard answers for the website; writes point to Vibe"`

---

### Task 11: Playback for the website: stream index map, MediaSource ids, subtitle delivery

**Files:**
- Modify: `server/src/services/jellyfin/dto/media.ts`
- Modify: `server/src/services/jellyfin/dto/item.ts` (`resolveItemGuid` for `media`)
- Modify: `server/src/services/jellyfin/deviceProfile.ts` (`externalSubtitleFormats`)
- Create: `server/src/services/jellyfin/subtitles.ts`
- Modify: `server/src/routes/jellyfin/playback.ts`
- Modify: `server/src/routes/jellyfin/userData.ts`
- Test: `server/test/jellyfin-streams.test.ts`, extend `server/test/jellyfin-playback.test.ts` and `server/test/jellyfin-progress.test.ts`

**Interfaces:**
- Consumes: `extractSubtitle(mediaId, index, 'srt')` and `partialContent(ex)` (`services/subtitles.ts`); `parseSrt` (`services/autosubs/srt.ts`); `mediaRowToSource`, `assertCanSee`, `getItem` (`services/items.ts`); `lang2` from `services/playerPrefs.ts` (not the one in `services/subtitleProviders/lang.ts`: this one returns `''` for unknown and `und`); `getSession` (`services/playback.ts`); `badRequest` (`http.ts`); `msToTicks`.
- Produces:
  - `dto/media.ts`:
    - `jfStreamIndex(m: MediaSource): { toVibe(jf: number): number | undefined; toJf(vibe: number): number | undefined }`. Jellyfin order is: the video stream (position 0) when `m.videoCodec` is set, then `m.audioStreams` in order, then `m.subtitleStreams` in order. The video position maps to `undefined` (Vibe has no index for it).
    - `mediaStreamsDto` emits that order with `Index` = position (R2-7). Subtitle streams gain `DisplayTitle` = `<language name or 'Unknown'> - <CODEC upper case>` plus ` - Forced` when forced and ` - External` when external (language name from `Intl.DisplayNames(['en'], { type: 'language' })` of `lang2(language)`; `lang2` returning `''` (missing, `und`, `mul`, `zxx`), or `DisplayNames` throwing, gives `Unknown`; e.g. `English - SUBRIP - External`, `Unknown - SUBRIP`). `DeliveryUrl` (text subtitles, with a token) is `/videos/{item}/{media}/subtitles/{position}/stream.{fmt}?ApiKey=…` where `fmt` is the stream's own format (`srt`, `vtt` or `ass`) when the client's External formats include it, else `vtt` when they include `vtt`/`webvtt`, else the own format.
    - `mediaSourceDto(it, m, play)` with `play: { info: PlaybackInfo; token: string; audioIndex?: number | null; subtitleIndex?: number | null; externalSubs?: string[] } | null` (indices in Jellyfin positions). `DefaultAudioStreamIndex` = `play.audioIndex` when given, else the position of the default audio; `DefaultSubtitleStreamIndex` = `play.subtitleIndex` when given (−1 for off), else the position of the default/forced subtitle or −1. `TranscodingSubProtocol` = `'hls'` only when `TranscodingUrl` is set, else `'http'`.
  - `deviceProfile.ts`: `externalSubtitleFormats(dp: JfDeviceProfile | undefined): string[]` (lower-case `Format` of every `SubtitleProfiles` entry with `Method` `External`). The profile is the client's JSON: `SubtitleProfiles` that is not an array gives `[]`; an entry that is not an object, or whose `Format` or `Method` is not a string, is skipped. Never throws.
  - `resolveItemGuid(user, guid, withMedia)`: a `media` GUID resolves to `{ kind: 'item', item }` for the owning item (404 rules as for items) with that media moved first in `item.media` (R2-6).
  - `subtitles.ts`: `subtitleTrackEvents(user: User, mediaId: string, vibeIndex: number): Promise<{ TrackEvents: { Id: string; Text: string; StartPositionTicks: number; EndPositionTicks: number }[] }>`: `assertCanSee` on the media's item, `extractSubtitle(…, 'srt')`, await `done`, `parseSrt`, `Id` = 1-based position as a string.
  - `playback.ts` routes:
    - PlaybackInfo translates `AudioStreamIndex` / `SubtitleStreamIndex` with `jfStreamIndex(media).toVibe` before `startPlayback` (−1 stays "off"), passes the requested Jellyfin positions and `externalSubtitleFormats(dp)` into `mediaSourceDto`. The `toVibeProfile` call (`playback.ts:63-65`, rewritten here anyway) is wrapped in `try`/`catch` that throws `badRequest('Invalid DeviceProfile')` (stage-5 deferred minor 5), so a malformed profile is a 400, never a 500.
    - The subtitle routes translate `{index}` with `toVibe` (404 when undefined) and accept `format` `js` → `subtitleTrackEvents` as JSON.
  - `userData.ts report()`: `SubtitleStreamIndex` that is `null`, `''` or missing is "unchanged" (stage-5 minor 8); a number is translated before `sessionProgress` with the map of the session `report()` resolved (today the `PlaySessionId` one; after Task 12, also the device-session fallback, with no further change here because the translation reads the resolved session). Its `MediaSource` is `getItem(user, s.itemId, true).media.find((m) => m.id === s.mediaId)` for `s = getSession(sid)`; with no such media the index is treated as unchanged. −1 stays "off".

- [ ] **Step 1: Write the failing tests.**
  - `jellyfin-streams.test.ts` (pure; build a `MediaSource` with `videoCodec: 'h264'`, audio indices `[1, 4]`, subtitle indices `[6, 1000]` (the second `external: true`, codec `subrip`, language `eng`)):

```ts
test('Index is the array position; the map goes both ways', () => {
  const s = mediaStreamsDto(m, { itemGuid: 'a'.repeat(32), mediaGuid: 'b'.repeat(32), token: 't' });
  assert.deepEqual(s.map((x) => x.Index), [0, 1, 2, 3, 4]);
  assert.deepEqual(s.map((x) => x.Type), ['Video', 'Audio', 'Audio', 'Subtitle', 'Subtitle']);
  const map = jfStreamIndex(m);
  assert.equal(map.toVibe(2), 4); assert.equal(map.toVibe(4), 1000); assert.equal(map.toVibe(0), undefined); assert.equal(map.toVibe(9), undefined);
  assert.equal(map.toJf(6), 3); assert.equal(map.toJf(5), undefined);
  assert.equal(s[4].DisplayTitle, 'English - SUBRIP - External');
});
test('TranscodingSubProtocol is http without a TranscodingUrl', () => {
  assert.equal(mediaSourceDto(item, m, null).TranscodingSubProtocol, 'http');
});
```

  - `jellyfin-playback.test.ts` (the film with its English SRT; move `hiddenMedia` from inside the 'hidden item' test (`jellyfin-playback.test.ts:111`) to module level as `hiddenMediaId`; `webProfile` = `directProfile` with `SubtitleProfiles: [{ Format: 'vtt', Method: 'External' }, { Format: 'ass', Method: 'External' }, { Format: 'ssa', Method: 'External' }]`):

```ts
test('website: indexes are positions, the requested tracks come back as defaults, subtitles as vtt and js', async () => {
  const probe = (await get(`/Items/${g}`)).json().MediaSources[0];
  const subPos = probe.MediaStreams.findIndex((s: any) => s.Type === 'Subtitle');
  const audioPos = probe.MediaStreams.findIndex((s: any) => s.Type === 'Audio');
  const pi = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: webProfile, AudioStreamIndex: String(audioPos), SubtitleStreamIndex: String(subPos) })).json();
  const ms = pi.MediaSources[0];
  ms.MediaStreams.forEach((s: any, i: number) => assert.equal(s.Index, i));
  assert.equal(ms.DefaultSubtitleStreamIndex, subPos);
  assert.equal(ms.DefaultAudioStreamIndex, audioPos);
  assert.equal(ms.TranscodingSubProtocol, 'http');
  const url = ms.MediaStreams[subPos].DeliveryUrl;
  assert.match(url, new RegExp(`^/videos/${g}/${ms.Id}/subtitles/${subPos}/stream\\.vtt\\?ApiKey=`));
  const js = await app.inject({ url: '/jellyfin' + url.replace('.vtt', '.js') });
  assert.equal(js.statusCode, 200);
  assert.deepEqual(js.json().TrackEvents[0], { Id: '1', Text: 'Hello from SRT', StartPositionTicks: 5_000_000, EndPositionTicks: 20_000_000 });
});
test('Android TV still gets srt; transcode answers say hls', async () => {
  const pi = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile })).json();
  assert.match(pi.MediaSources[0].MediaStreams.find((s: any) => s.Type === 'Subtitle').DeliveryUrl, /stream\.srt\?/);
  assert.equal((await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: hlsProfile })).json().MediaSources[0].TranscodingSubProtocol, 'hls');
});
test('MediaSource.Id resolves through /Users/{u}/Items/{id} to the owning item (R2-6)', async () => {
  const ms = (await get(`/Items/${g}`)).json().MediaSources[0];
  const r = await get(`/Users/${toGuid('user', viewer.id)}/Items/${ms.Id}`);
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().Id, g);
  assert.equal(r.json().MediaSources[0].Id, ms.Id);
  assert.equal((await get(`/Users/x/Items/${toGuid('media', hiddenMediaId)}`)).statusCode, 404);
});
test('a malformed DeviceProfile is a 400, never a 500', async () => {
  assert.equal((await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: { DirectPlayProfiles: 'x', CodecProfiles: [{ Conditions: 5 }] } })).statusCode, 400);
  for (const dp of [{ DirectPlayProfiles: 'x', SubtitleProfiles: 'x' }, { SubtitleProfiles: [null, 5, { Format: 7, Method: 'External' }] }])
    assert.ok((await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: dp })).statusCode < 500, JSON.stringify(dp));
});
```

  - `jellyfin-streams.test.ts` also: `assert.deepEqual(externalSubtitleFormats({ SubtitleProfiles: 'x' } as any), [])`, `assert.deepEqual(externalSubtitleFormats({ SubtitleProfiles: [null, { Format: 5, Method: 'External' }, { Format: 'VTT', Method: 'External' }, { Format: 'ass', Method: 'Embed' }] } as any), ['vtt'])`, and a subtitle with `language: 'und'` has `DisplayTitle` `Unknown - SUBRIP`.

  - `jellyfin-progress.test.ts`: first add the fixtures Tasks 11 and 12 use: `directProfile` copied from `jellyfin-playback.test.ts:60`; a second real film `Prog Two (2021).mp4` (same ffmpeg line) as `otherFilm`, and an English SRT beside `Prog One` so the film has a subtitle stream; look the films up by title (`SELECT id FROM items WHERE library_id = ? AND title = ?`) now that the library holds two; import `getSession`. Tests, with `sid` from PlaybackInfo (no `SubtitleStreamIndex`) and `pos` the SRT's position in its `MediaStreams`: a Progress report with `PlaySessionId: sid, SubtitleStreamIndex: pos` makes `getSession(sid)!.details!.subtitle?.action` `'external'` (the position was translated to the SRT's Vibe index; untranslated it would name no stream); then `SubtitleStreamIndex: null` leaves it `'external'`; then `-1` makes `details.subtitle` null.
- [ ] **Step 2: Run** the three files. Expected: FAIL on the new tests.
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run** all `jellyfin-*.test.ts` files and `streaming.test.ts`. Expected: PASS (stage-1 tests that pinned `Index` values or `.srt` keep passing or are updated to positions where they assumed ffprobe indices). Typecheck.
- [ ] **Step 5: Commit.** `git add server/src/services/jellyfin/dto/media.ts server/src/services/jellyfin/dto/item.ts server/src/services/jellyfin/deviceProfile.ts server/src/services/jellyfin/subtitles.ts server/src/routes/jellyfin/playback.ts server/src/routes/jellyfin/userData.ts server/test/jellyfin-streams.test.ts server/test/jellyfin-playback.test.ts server/test/jellyfin-progress.test.ts && git commit -m "Jellyfin apps: stream positions, media source ids and subtitle delivery the website understands"`

---

### Task 12: Playback reporting without a PlaySessionId; HEAD safety; external players

**Files:**
- Modify: `server/src/services/playback.ts` (one exported lookup)
- Modify: `server/src/services/jellyfin/dto/media.ts` (`PlaySessionId` in `TranscodingUrl`)
- Modify: `server/src/routes/jellyfin/userData.ts`
- Modify: `server/src/routes/jellyfin/playback.ts`
- Modify: `server/src/routes/jellyfin/router.ts` (`startsSession` route option)
- Test: extend `server/test/jellyfin-progress.test.ts`, `server/test/jellyfin-playback.test.ts`

**Interfaces:**
- Consumes: Task 11's `jfStreamIndex` and its `report()` subtitle translation (which reads whichever session `report()` resolves); Task 11's `jellyfin-progress.test.ts` fixtures (`directProfile`, `otherFilm`, the SRT); `sessionProgress`, `getSession` (`services/playback.ts`).
- Produces:
  - `services/playback.ts`: `deviceSession(deviceRowId: string, itemId?: string): string | undefined` → the id of the newest non-preview session on that device (for that item when given).
  - `TranscodingUrl` = `/videos/{item}/hls/{sid}/master.m3u8?ApiKey=<token>&PlaySessionId=<sid>` (G1).
  - `report()`: when `PlaySessionId` is empty or not a live session of the caller, use `deviceSession(c.auth.deviceRowId, itemId)` (R2-8); when that finds nothing, stage 1's ItemId-only path stays.
  - `stream()`: with no `tag`, a `playSessionId` query value is passed to `serveDirect` as `session` (it only links bytes to a session of the same user and media).
  - `route(…, { startsSession: true })`: on a `HEAD` request, `dispatch` answers 200 with no body and never calls the handler. `GET /Items/{itemId}/PlaybackInfo` is marked. Media routes already start no session (pinned by a test).
  - External players (R2-4): Vibe session ids come from `newId()` (12 random bytes, 96 bits), below the 128 bits the ruling requires, so an anonymous `/Videos/{id}/stream?static=true&playSessionId=…` stays 401. Task 13 records the limitation.

- [ ] **Step 1: Write the failing tests.**

```ts
// jellyfin-progress.test.ts
test('the website reports with an empty PlaySessionId: the session stops and history has one row (G1, R2-8)', async () => {
  const before = db.get<{ n: number }>('SELECT COUNT(*) n FROM play_history WHERE user_id = ? AND item_id = ?', viewer.id, film)!.n;
  const pi = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile })).json();
  for (const [u, extra] of [['/Sessions/Playing', {}], ['/Sessions/Playing/Progress', { PositionTicks: 30_000_000 }], ['/Sessions/Playing/Stopped', { PositionTicks: 40_000_000 }]] as const)
    assert.equal((await post(u, { ItemId: g, PlaySessionId: '', ...extra })).statusCode, 204);
  assert.equal(getSession(pi.PlaySessionId), undefined);
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) n FROM play_history WHERE user_id = ? AND item_id = ?', viewer.id, film)!.n, before + 1);
});
test('an empty PlaySessionId with a subtitle position: the device session gets the translated index', async () => {
  const pi = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile })).json();
  const pos = pi.MediaSources[0].MediaStreams.findIndex((x: any) => x.Type === 'Subtitle');
  assert.equal((await post('/Sessions/Playing/Progress', { ItemId: g, PlaySessionId: '', PositionTicks: 10_000_000, SubtitleStreamIndex: pos })).statusCode, 204);
  assert.equal(getSession(pi.PlaySessionId)!.details!.subtitle?.action, 'external');
});
test("a report for another item never touches this device's session", async () => {
  const pi = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile })).json();
  await post('/Sessions/Playing/Stopped', { ItemId: toGuid('item', otherFilm), PlaySessionId: '' });
  assert.ok(getSession(pi.PlaySessionId));
});
// jellyfin-playback.test.ts
test('TranscodingUrl carries PlaySessionId', async () => {
  const pi = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: hlsProfile })).json();
  assert.match(pi.MediaSources[0].TranscodingUrl, new RegExp(`[?&]PlaySessionId=${pi.PlaySessionId}(&|$)`));
});
test('HEAD never starts a session or a history row', async () => {
  const count = () => db.get<{ n: number }>('SELECT COUNT(*) n FROM play_history')!.n;
  const n = count();
  const h = await app.inject({ method: 'HEAD', url: `/jellyfin/Items/${g}/PlaybackInfo`, headers: hdr() });
  assert.equal(h.statusCode, 200);
  assert.equal(count(), n);
  const pi = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile })).json();
  const ms = pi.MediaSources[0];
  const m = count();
  for (const u of [`/Videos/${g}/stream?static=true&mediaSourceId=${ms.Id}&tag=${encodeURIComponent(ms.ETag)}`, ms.MediaStreams.find((s: any) => s.DeliveryUrl)?.DeliveryUrl])
    assert.ok((await app.inject({ method: 'HEAD', url: '/jellyfin' + u })).statusCode < 400, u);
  assert.equal(count(), m);
});
test('remux still goes through the TranscodingUrl (SupportsDirectStream false)', async () => {
  const mkvOnly = { DirectPlayProfiles: [{ Type: 'Video', Container: 'mkv', VideoCodec: 'h264', AudioCodec: 'aac' }], TranscodingProfiles: hlsProfile.TranscodingProfiles };
  const ms = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: mkvOnly })).json().MediaSources[0];
  assert.equal(ms.SupportsDirectStream, false);
  assert.ok(ms.TranscodingUrl);
});
test('external players without a token stay 401; session ids are 96 bits (R2-4: revisit if this changes)', async () => {
  const pi = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile })).json();
  assert.equal(Buffer.from(pi.PlaySessionId, 'base64url').length, 12);
  assert.equal((await app.inject({ url: `/jellyfin/Videos/${g}/stream?static=true&playSessionId=${pi.PlaySessionId}` })).statusCode, 401);
});
```

- [ ] **Step 2: Run** `jellyfin-progress.test.ts` and `jellyfin-playback.test.ts`. Expected: FAIL on the new tests.
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run** all `jellyfin-*.test.ts`, `instant-play.test.ts` and `streaming.test.ts`. Expected: PASS. Typecheck.
- [ ] **Step 5: Commit.** `git add server/src/services/playback.ts server/src/services/jellyfin/dto/media.ts server/src/routes/jellyfin/userData.ts server/src/routes/jellyfin/playback.ts server/src/routes/jellyfin/router.ts server/test/jellyfin-progress.test.ts server/test/jellyfin-playback.test.ts && git commit -m "Jellyfin apps: tie the website's reports to the playback session; HEAD starts nothing"`

---

### Task 13: Docs, smoke script and the headless-browser check

**Files:**
- Modify: `docs/PRIVACY.md`, `website/_src/pages/privacy.html` (then `python3 website/_src/build.py`)
- Modify: `docs/decisions.md`, `CODEMAP.md`, `docs/ROADMAP.md`
- Modify: `docs/superpowers/specs/2026-12-20-jellyfin-apps-design.md` (size fix, R2-9)
- Modify: `scripts/jellyfin-smoke.mjs`
- Create: `scripts/jellyfin-web-check.cjs`

**Interfaces:**
- Consumes: everything above, running on a dev server.
- Produces: `node scripts/jellyfin-smoke.mjs <baseUrl> <user> <password>` (extended) and `node scripts/jellyfin-web-check.cjs <baseUrl> <user> <password> [--admin]` (Playwright, as `scripts/e2e-smoke.cjs`; run with `NODE_PATH=$(npm root -g)`).

- [ ] **Step 1: Docs.**
  - `docs/PRIVACY.md` and the website page: a `## Jellyfin apps` section in the file's bullet style: the server downloads Jellyfin's website once from repo.jellyfin.org (which redirects to a mirror) when an admin turns Jellyfin apps on or presses Download; it is a plain GET of a fixed address and sends nothing about users; an offline copy given by the admin makes no connection at all; Jellyfin's apps and the website talk only to this server (the Chromecast and YouTube parts of the website are switched off).
  - `docs/decisions.md`, one dated line each (2026-12-21, "— owner's controller ruling" for R2 lines, "— Claude" otherwise): R2-1 socket query token (the names `parseJellyfinAuth` reads: `ApiKey`, `api_key`, `token`), R2-2 same-origin website with CSP, R2-3 downloads stay off, R2-4 external players stay 401 because Vibe session ids are 96 bits (Jellyfin for Android's "external player" option does not work; a known limitation), R2-5 Collections view and the `view` GUID kind, R2-6 media GUIDs resolve to items, R2-7 stream index = position, R2-8 report fallback to the device session, R2-9 archive size and pin, R2-10 dashboard stand-ins; plus: the download starts only on an admin action, never at boot; `config.json` drops the SyncPlay, Chromecast, session, YouTube, book, comics and PDF plugins; redirects to `web/` are relative; display preferences and user configuration are kept per user in `jellyfin_prefs`; Jellyfin devices are recorded in `jellyfin_devices` when they first call the API (client name cut to 64 characters); display preferences are capped at 300 rows per user (oldest evicted) with ids and clients of at most 128 safe characters; the install writes at most 128 MiB and 5,000 files before the hash is checked, and keeps serving an older complete version until the pinned one is installed; `extractTar` does not read GNU `L` long-name entries, so a path over 100 characters would be written under a cut name: the 12.4 archive's longest website path is 97 characters, re-check when the pin changes.
  - `CODEMAP.md`, Jellyfin apps area: add the website (`services/jellyfin/webArchive.ts`, `routes/jellyfin/web.ts`, data `<data>/jellyfin-web/<version>/`), the socket, prefs, dashboard stand-ins and devices; "Owns data" gains `jellyfin_prefs` and `jellyfin_devices`; "Watch out" gains: the website is never committed or shipped, the CSP must change with any new website feature, `MediaStreams[].Index` is a position (`jfStreamIndex`). The Change → retest row gains every new test file (`jellyfin-web-archive`, `jellyfin-admin`, `jellyfin-web-serve`, `jellyfin-socket`, `jellyfin-system`, `jellyfin-prefs`, `jellyfin-collections`, `jellyfin-itempage`, `jellyfin-dashboard`, `jellyfin-streams`), `web/test/sw.test.ts`, `web/test/jellyfin-admin.test.ts`, and `node scripts/jellyfin-web-check.cjs`.
  - `docs/ROADMAP.md` item 11: "🧪 Jellyfin apps, stage 2 of 5 (Android TV, Swiftfin, the official Android and iPhone apps, Jellyfin's website)"; keep the rest of the line.
  - Spec: "about 130 MB" → "298,420,617 bytes (about 285 MB); Vibe keeps only its `jellyfin-web/` folder, about 58 MB".
- [ ] **Step 2: Extend `scripts/jellyfin-smoke.mjs`** with stage-2 steps after the existing ones (same `step`/`call` helpers, `redirect: 'manual'`):
  - `6a GET /jellyfin/` → 302 with `Location: web/`;
  - `6b GET /jellyfin/web/` → 200, body contains `main.jellyfin.bundle.js` (FAIL text "website not ready" when it is the setup page), header `content-security-policy` present;
  - `6c GET /jellyfin/web/config.json` → `servers` is `[]`;
  - `6d GET /System/Endpoint` → has `IsInNetwork`;
  - `6e GET /Localization/Cultures` → non-empty;
  - `6f POST /DisplayPreferences/smoke?client=emby` with a `CustomPrefs` value, then GET returns it;
  - `6g` WebSocket (Node's global `WebSocket`) to `<base>/socket?ApiKey=<token>` → first message `ForceKeepAlive`;
  - `6h` PlaybackInfo on the first movie, then `Sessions/Playing` and `Stopped` with `PlaySessionId: ''` → 204 each.
- [ ] **Step 3: Write `scripts/jellyfin-web-check.cjs`.** It opens `<base>/jellyfin/web/` in headless Chromium, clicks `.btnManual`, fills `#txtManualName` / `#txtManualPassword`, submits `.manualLoginForm`, waits for the home page, opens the first movie (`#/details?id=…` from `ApiClient.getItems`), clicks `.mainDetailButtons .btnPlay`, and passes when the `<video>` element's `currentTime` exceeds 2 s within 30 s. Then it opens `#/mypreferencesmenu`, `#/mypreferencesdisplay`, `#/mypreferenceshome`, `#/mypreferencesplayback`, `#/mypreferencessubtitles`, and with `--admin` `#/dashboard`, `#/dashboard/users`, `#/dashboard/libraries`. It fails on: any console message containing `Content-Security-Policy` or `Refused to`, any page error, any response ≥ 500, a video that never advances; it prints every 404 under `/jellyfin/` that is not a static file (for the PR notes, not a failure).
- [ ] **Step 4: Run both against a dev server with the real archive.**
  - `MEDIAMAX_DATA=$(mktemp -d) npm run dev -w server`; do first-time setup and add a movies library with an ffmpeg-made film and a `.en.srt` beside it, as `scripts/e2e-smoke.cjs` does; turn Jellyfin apps on in Admin → Jellyfin apps.
  - Get the archive outside the repository: `curl -L -o /tmp/jellyfin_12.4.tar.gz https://repo.jellyfin.org/files/server/portable/stable/v12.4/any/jellyfin_12.4.tar.gz && sha512sum /tmp/jellyfin_12.4.tar.gz` (expected: the Global Constraints hex). Give the offline copy: `POST /api/v1/admin/jellyfin/web/from-file {"path":"/tmp/jellyfin_12.4.tar.gz"}` with the admin's token (or the page's path field). Expected: the page reaches "Ready (Jellyfin 12.4.0)"; `ls <data>/jellyfin-web` shows only `12.4.0`.
  - `node scripts/jellyfin-smoke.mjs http://127.0.0.1:8484 <user> <password>`. Expected: every step PASS.
  - `NODE_PATH=$(npm root -g) node scripts/jellyfin-web-check.cjs http://127.0.0.1:8484 <admin> <password> --admin` and again as a normal user. Expected: PASS, no CSP violations. If the CSP blocks a main flow, widen only the directive the violation names, update Global Constraints' CSP text in `decisions.md`, the CSP test (Task 4) and this plan's record in the PR, and re-run.
  - Check Vibe's history for the account shows exactly one new row for the film played.
- [ ] **Step 5: Run the whole suite and builds:** `npm run build -w shared && npx tsc --noEmit -p server && npm test && npm run build -w web && npm test -w web`. Expected: PASS. Then `git ls-files | grep -i -E 'jellyfin-web/|jellyfin_12' ` prints nothing (no website file in the repository).
- [ ] **Step 6: Commit.** `git add docs/PRIVACY.md website/_src/pages/privacy.html website docs/decisions.md CODEMAP.md docs/ROADMAP.md docs/superpowers/specs/2026-12-20-jellyfin-apps-design.md scripts/jellyfin-smoke.mjs scripts/jellyfin-web-check.cjs && git commit -m "Jellyfin apps: stage 2 docs, smoke steps for the website and a headless browser check"`. The PR description carries the owner's manual checklist:
  - **Jellyfin for Android** (Google Play): add `https://<host>/jellyfin` (or `http://<lan-ip>:<port>/jellyfin`); the website loads; sign in; a film plays in the native player and Vibe's history has one row; subtitles switch on; the external-player option is a known limitation; no CSP errors in the WebView's console (`chrome://inspect` on a computer with the phone attached). Headless Chromium cannot run the apps' injected scripts, so this is the only check of them under the CSP.
  - **Jellyfin Mobile for iOS** (App Store): the same list; no CSP errors in Safari Web Inspector (Develop menu on a Mac with the phone attached).
  - **A browser** at `/jellyfin/web/`: sign in, browse, Collections, play with subtitles, user settings save and survive a reload; as an admin the dashboard opens read-only.
  - **Offline copy:** on a server with no internet, upload `jellyfin_12.4.tar.gz` from Admin → Jellyfin apps.
  - **Android TV and Swiftfin** regression: sign in, play, subtitles, resume.

## Execution notes

- **Run the tasks in numeric order, one at a time.** Several tasks edit the same files, so no two may run in parallel:
  - `server/src/routes/jellyfin/system.ts`: Tasks 4 and 6.
  - `server/src/routes/jellyfin/users.ts`: Tasks 6 and 7.
  - `server/src/routes/jellyfin/browse.ts`: Tasks 7, 8 and 9.
  - `server/src/routes/jellyfin/router.ts`: Tasks 2, 7 and 12.
  - `server/src/services/jellyfin/dto/item.ts` (`resolveItemGuid` and its result union): Tasks 8 and 11.
  - `server/src/services/jellyfin/dto/media.ts`, `routes/jellyfin/playback.ts`, `routes/jellyfin/userData.ts`: Tasks 11 and 12.
  - `server/src/db.ts` `MIGRATIONS`: Task 2's `jellyfin_devices` is appended before Task 7's `jellyfin_prefs`.
  - `shared/src/types.ts` (and its synced copy): Tasks 1 and 2.
  - `server/test/security-audit.test.ts`: Tasks 2, 4 and 5.
  - `server/test/jellyfin-progress.test.ts` and `jellyfin-playback.test.ts`: Tasks 11 and 12.
- Real dependencies, beyond file order: Task 2 needs Task 1; Task 3 needs Task 2; Task 4 needs Task 1; Task 5 needs Task 4 (the `rewriteUrl` change for `/jellyfin/socket`); Task 10 needs Tasks 1 (`jellyfinWebRoot`), 2 (`listJellyfinDevices`), 7 (`manageInVibe`) and 8 (`visibleCollections`); Task 11 needs Task 8 (both extend `resolveItemGuid`); Task 12 needs Task 11 (its subtitle translation and test fixtures); Task 13 comes last.
