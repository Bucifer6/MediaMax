# Jellyfin apps, stage 1 (sign-in, browsing, video) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Jellyfin for Android TV and Swiftfin can find a Vibe server, sign in (password or Quick Connect), browse movies and TV, play video (direct, remux, transcode) with subtitles, and keep resume points, watched and favourites in step with Vibe.

**Architecture:** One wildcard route `/jellyfin/*` (registered next to Subsonic, outside `/api/v1`) dispatches through a small case-insensitive router to Jellyfin handlers. The handlers translate Jellyfin requests into calls to Vibe's existing services (`services/items.ts`, `services/playback.ts`, `services/auth.ts`) and translate the results into Jellyfin DTOs. Vibe IDs are mapped to Jellyfin GUIDs through a new `jellyfin_ids` table. Media URLs carry Vibe's own media token (`mmd_…`). Nothing in the Vibe apps or the Vibe API changes, except two small additions: a `fullTimeline` playback flag, and a Quick Connect approve endpoint.

**Tech Stack:** TypeScript (NodeNext, strict), Fastify 5, node:sqlite via `server/src/db.ts`, node:test, React web admin.

**Spec:** `docs/superpowers/specs/2026-12-20-jellyfin-apps-design.md` (stage 1 = "Delivery" item 1). The research behind this plan lists Jellyfin 12.4 shapes and what the apps call, and lives in the session scratchpad. Everything the implementer needs from it is copied below.

**Scope of this plan:** stage 1 only. Stages 2–5 (Jellyfin's website and the official phone apps, music, Live TV, polish) each get their own plan once the stage before them has merged.

## Global Constraints

- All Jellyfin routes live under `/jellyfin`. Route matching ignores case; path parameter values keep their case.
- `/System/Info/Public` reports `Version: "12.4.0"` (exactly three parts), `ProductName: "Jellyfin Server"` (exact), `StartupWizardCompleted: true`, and `Id` as the server GUID. Android TV refuses anything else.
- GUIDs go out as **32-character lowercase hex**. On input, dashed or undashed GUIDs in any case are accepted.
- Response field names are PascalCase. Enum values are emitted exactly as Jellyfin spells them (Swiftfin fails a whole response on an unknown enum value). Dates are ISO 8601 with `Z`.
- Ticks = milliseconds × 10 000 (`msToTicks`, `ticksToMs` in `services/jellyfin/ticks.ts`).
- URLs returned to clients (`TranscodingUrl`, `DeliveryUrl`) are relative to the base and do **not** start with `/jellyfin`, because the apps prepend their base URL.
- The feature is **off by default**. While it's off, every `/jellyfin` request answers 404 and the UDP listener is closed. Turning it on or off is written to the activity log.
- Every list and single item goes through `services/items.ts` functions, which apply `accessClause`. No raw `SELECT … FROM items` in Jellyfin code without `accessClause`. Playback goes through `startPlayback`, so remote access, stream limits, viewing schedule and transcode permission apply unchanged.
- Password sign-in uses `auth.login(…, lanTrusted = false)` behind the per-IP sign-in limiter. A two-step account gets 401 with the message `This account uses a two-step code. Sign in with Quick Connect.`. Profiles inside an account and single sign-on accounts have no password, so `login` refuses them (they use Quick Connect).
- Media-only tokens (`mmd_`, `mmu_`) are accepted only on routes marked `media`. On every other route they get a 401.
- A session token that arrives in the **query string** (`ApiKey`, `api_key`, `token`) opens media only, exactly as Vibe's own `authHook` rule: it is accepted on `GET` routes marked `media`; on any other route it gets 403 `url_token_media_only`, and the context carries `viaUrlToken: true, inAddress: true`. Session tokens in headers are full sessions.
- Quick Connect follows the admin's "Link codes" switch (`getBranding().features.linkCodes`).
- The server name shown to apps is `getBranding().serverName`.
- No new npm dependencies. No help article and no `whats-new.md` bullet in stage 1 (those need four translations; stage 5 adds them).
- New admin strings: add the key to `shared/src/locales/en.ts` and the four other locales, run `node scripts/sync-types.mjs`, and commit the copies.
- Server imports use `.js` specifiers; tests import `../src/…ts` dynamically after setup. Export only what another file or a test imports.
- Commands:
  - One test file: `cd server && node --import tsx --import ./test/setup.ts --test test/<name>.test.ts`
  - Typecheck: `npm run build -w shared && npx tsc --noEmit -p server`
  - Whole suite: `npm test`
  - Web: `npm run build -w web`
  - Run `npm ci` once first if `node_modules` is missing.

## Review Focus

1. **GUIDs in other forms.** A GUID sent dashed, upper-case, or both resolves to the same item as the lowercase hex form. An unknown or malformed GUID gives 404, never 500. Pinned in Task 1.
2. **Query names and lists in other forms.** `Fields=A,B` and `fields=A&fields=B` give the same result. `ParentId` and `parentId` are the same parameter. Pinned in Task 2.
3. **A hidden item reached directly by GUID.** An item the user can't see (other library, above their rating limit, blocked tag) gives 404 from `/Items/{id}`, `/Items/{id}/Images/Primary` (without a valid signed tag), `/Items/{id}/PlaybackInfo`, `/Videos/{id}/stream`, `/Shows/{id}/Episodes` and `/Items/{id}/Similar`. Pinned in Tasks 5, 7 and 8.
4. **The server restarts during playback.** The Vibe session and the `mmd_` media token are gone. Progress and Stopped reports carrying `ItemId` still save the resume point (204). A stale stream URL gives 401, not 500. Pinned in Task 9.
5. **The admin switches the feature off while apps are signed in.** Every `/jellyfin` route answers 404. Switching back on makes the same tokens work again. Discovery follows the switch. Pinned in Tasks 2 and 10.

---

### Task 1: Jellyfin ID mapping

**Files:**
- Modify: `server/src/db.ts`. Append one entry to the end of `MIGRATIONS`; never edit or reorder the earlier entries.
- Create: `server/src/services/jellyfin/ids.ts`
- Create: `server/src/services/jellyfin/ticks.ts`
- Modify: `server/src/services/tasks.ts`. Call `pruneJellyfinIds()` in the `cleanup` task, next to `pruneImageCache()`.
- Test: `server/test/jellyfin-ids.test.ts`

**Interfaces:**
- Produces:
  - `type JfKind = 'item' | 'library' | 'user' | 'media' | 'person' | 'genre' | 'studio'`
  - `toGuid(kind: JfKind, vibeId: string): string`: lowercase 32-character hex. It creates a mapping on first use and returns the same GUID ever after.
  - `fromGuid(guid: string | null | undefined): { kind: JfKind; vibeId: string } | null`: accepts dashed or undashed input in any case; returns null when the GUID is malformed or unknown.
  - `vibeIdOf(guid: string | null | undefined, kind: JfKind): string | null`: like `fromGuid`, but returns null when the kind is different.
  - `serverGuid(): string`: a stable GUID stored with `getKv`/`setKv` under the key `jellyfinServerId`.
  - `pruneJellyfinIds(): number`: deletes item, media, library and user rows whose Vibe row no longer exists, and returns how many it deleted.
  - In `ticks.ts`: `msToTicks(ms: number | null | undefined): number | undefined` and `ticksToMs(t: unknown): number | undefined`.
- For `person`, `genre` and `studio`, `vibeId` is the name string (Vibe has no IDs for these).

- [ ] **Step 1: Write the failing tests** in `jellyfin-ids.test.ts`:

```ts
test('same object, same GUID; lowercase 32-hex', () => {
  const g = toGuid('item', 'abcDEF123_-xyz12');
  assert.match(g, /^[0-9a-f]{32}$/);
  assert.equal(toGuid('item', 'abcDEF123_-xyz12'), g);
  assert.notEqual(toGuid('media', 'abcDEF123_-xyz12'), g);
});
test('dashed / upper-case input resolves (Review Focus 1)', () => {
  const g = toGuid('library', 'lib1');
  const dashed = `${g.slice(0, 8)}-${g.slice(8, 12)}-${g.slice(12, 16)}-${g.slice(16, 20)}-${g.slice(20)}`.toUpperCase();
  assert.deepEqual(fromGuid(dashed), { kind: 'library', vibeId: 'lib1' });
  assert.equal(vibeIdOf(dashed, 'item'), null);
  assert.equal(fromGuid('not-a-guid'), null);
  assert.equal(fromGuid('0'.repeat(32)), null);
});
test('names are case-sensitive vibe ids for people', () => {
  assert.notEqual(toGuid('person', 'Tom Hanks'), toGuid('person', 'tom hanks'));
});
test('prune removes rows for deleted items only', () => {
  db.insert('libraries', { id: 'L', name: 'M', type: 'movies', paths: '[]', created_at: now });
  db.insert('items', { id: 'keep', library_id: 'L', type: 'movie', title: 'A', sort_title: 'a', added_at: now, updated_at: now });
  toGuid('item', 'keep'); toGuid('item', 'gone'); toGuid('genre', 'Drama');
  assert.equal(pruneJellyfinIds(), 1);
  assert.ok(fromGuid(toGuid('genre', 'Drama')));
});
test('serverGuid is stable', () => assert.equal(serverGuid(), serverGuid()));
test('ticks', () => { assert.equal(msToTicks(1500), 15_000_000); assert.equal(ticksToMs('15000000'), 1500); assert.equal(ticksToMs('x'), undefined); });
```

- [ ] **Step 2: Run** `cd server && node --import tsx --import ./test/setup.ts --test test/jellyfin-ids.test.ts`. Expected: FAIL, because the modules don't exist yet.
- [ ] **Step 3: Implement.**
  - Migration SQL:
    ```sql
    /* Jellyfin apps: Vibe id ↔ Jellyfin GUID */
    CREATE TABLE jellyfin_ids (guid TEXT PRIMARY KEY, kind TEXT NOT NULL, vibe_id TEXT NOT NULL);
    CREATE UNIQUE INDEX jellyfin_ids_kind ON jellyfin_ids(kind, vibe_id);
    ```
  - New GUIDs come from `crypto.randomUUID().replace(/-/g, '')`.
  - Cache both directions in memory. Clear both caches when they pass 50 000 entries.
  - `pruneJellyfinIds` must also drop the cache entries for the deleted rows.
- [ ] **Step 4: Run the test.** Expected: PASS. Then run the typecheck command from Global Constraints. Expected: no errors.
- [ ] **Step 5: Commit.** `git add server/src/db.ts server/src/services/jellyfin/ids.ts server/src/services/jellyfin/ticks.ts server/src/services/tasks.ts server/test/jellyfin-ids.test.ts && git commit -m "Jellyfin apps: GUID mapping for Vibe ids"`

---

### Task 2: Switch, router, Jellyfin auth parsing, public system routes

**Files:**
- Create: `server/src/services/jellyfin/settings.ts`
- Create: `server/src/routes/jellyfin/router.ts` (the dispatcher)
- Create: `server/src/routes/jellyfin/index.ts` (the Fastify plugin; registers `/jellyfin` and `/jellyfin/*`)
- Create: `server/src/routes/jellyfin/system.ts`
- Create: `server/src/services/jellyfin/clientAuth.ts`
- Modify: `server/src/http.ts`. `authHook` returns at once for paths `/jellyfin` and `/jellyfin/…` (matched without regard to case), leaving `req.auth` null. That way Jellyfin's `api_key` query is never treated as a Vibe API key, so it never writes an `AUTH_FAIL` line.
- Modify: `server/src/app.ts`. Register the plugin right after `subsonicRoutes`.
- Modify: `server/test/security-audit.test.ts`. Add `'GET /jellyfin/*'`, `'POST /jellyfin/*'`, `'DELETE /jellyfin/*'` and `'GET /jellyfin'` to `PUBLIC` with the comment `// Jellyfin apps: own auth per route (jellyfin-router.test.ts)`.
- Create: `server/src/routes/jellyfinAdmin.ts`. It holds `GET /admin/jellyfin` (`requireAdmin`) and `PUT /admin/jellyfin` (`requireAdminDevice`). Register it in the `/api/v1` block of `app.ts`.
- Test: `server/test/jellyfin-router.test.ts`

**Interfaces:**
- Produces (`services/jellyfin/settings.ts`):
  - `jellyfinEnabled(): boolean`
  - `setJellyfinEnabled(on: boolean, actor: User): void`. It stores `{ enabled }` with `getKv`/`setKv` under the key `jellyfin`, and calls `logActivity('settings', on ? 'Jellyfin apps turned on' : 'Jellyfin apps turned off', { userId: actor.id })`. It also calls `syncJellyfinDiscovery()`; that function arrives in Task 10, so until then call a no-op exported from `services/jellyfin/discovery.ts`, which Task 10 replaces.
  - `jellyfinAddress(): string`: `http://${lanAddress()}:${config.port}/jellyfin`. `lanAddress` is in `services/dlna.ts`.
- Produces (`services/jellyfin/clientAuth.ts`):
  - `interface JfClient { client: string; device: string; deviceId: string; version: string; token: string | null; tokenFrom: 'header' | 'query' | null }`
  - `parseJellyfinAuth(req: FastifyRequest): JfClient`. It reads, in this order:
    1. the `Authorization` header with scheme `MediaBrowser` or `Emby` (any case);
    2. `X-Emby-Authorization`;
    3. for the token alone, `X-Emby-Token`, then `X-MediaBrowser-Token`;
    4. then the query parameters `ApiKey`, `api_key` and `token`, matched without regard to case.

    Split the header on commas outside quotes. Trim spaces and quotes, then URL-decode each value. `tokenFrom` records whether the token came from a header (1–3) or the query (4).
  - `jfDevice(c: JfClient): Partial<DeviceInfo>`:
    - `deviceId` is `c.deviceId`, or a new id if it's empty.
    - `deviceName` is `${c.device} (${c.client})`.
    - `platform` is `androidtv` if the client matches `/android tv/i`; `tvos` if it matches `/tvos/i`; `ios` if it matches `/ios|swiftfin/i`; `android` if it matches `/android/i`; otherwise `other`.
    - `appVersion` is `c.version`.
- Produces (`routes/jellyfin/router.ts`):
  - `interface JfCall { req: FastifyRequest; reply: FastifyReply; params: Record<string, string>; q: JfQuery; body: any; auth: AuthContext | null; client: JfClient }`
  - `interface JfQuery { get(name: string): string | undefined; list(name: string): string[]; bool(name: string): boolean | undefined; int(name: string): number | undefined }`. Names match without regard to case. `list` merges repeated keys and comma-separated values.
  - `route(method: 'GET' | 'POST' | 'DELETE', pattern: string, handler: (c: JfCall) => unknown, opts?: { public?: boolean; media?: boolean; headerTokenOnly?: boolean }): void`. The pattern is written like `/Users/{userId}/Views`.
  - **Route precedence:** whatever the order routes are registered in, a route whose segment is a literal beats one with a `{param}` in that position, compared segment by segment from the left. So `/Users/Public` and `/Users/Me` beat `/Users/{userId}`; `/Items/Root`, `/Items/Latest`, `/Items/Filters` and `/Items/Filters2` beat `/Items/{itemId}`; `/Users/{userId}/Items/Resume` and `/Users/{userId}/Items/Latest` beat `/Users/{userId}/Items/{itemId}`. Sort once at first dispatch.
  - `dispatch(req, reply): Promise<void>`. In order:
    1. If the feature is off, answer 404.
    2. Match the route; if none matches, answer 404.
    3. Authenticate the token with `authenticateApiKey` for `mmk_` tokens, otherwise `authenticate`. When an `mmk_` token fails, call `securityEvent('AUTH_FAIL', req.ip, { reason: 'api_key' })`; other failed tokens are not logged.
    4. Refuse an `mmd_` or `mmu_` token on a route without `media` (401).
    5. A token with `tokenFrom === 'query'`: on a `GET` route marked `media`, set `auth = { ...auth, viaUrlToken: true, inAddress: true }`; on any other route (any `POST`/`DELETE`, any JSON route, any `headerTokenOnly` route) answer 403 `url_token_media_only`.
    6. If the route isn't `public` and there's no auth, answer 401.
    7. Call `rememberValidToken(token)` (from `util/rateLimit.ts`) once auth succeeds.
    8. **Sending the result:**
       - If `reply.sent` is true, or the handler returned the `reply` object, do nothing more (the media helpers send for themselves).
       - On a `media` route, a string, `Buffer` or stream is passed to `reply.send()` as it is, keeping whatever `Content-Type` the handler set.
       - `undefined` answers 204.
       - A plain object or array is sent as JSON. (A bare string on a non-media route, such as `/System/Ping`, is sent as JSON too, which is what Jellyfin does.)
    9. An `HttpError` answers with its status and the body `{ Message }`.
  - `JF_ROUTES: ReadonlyArray<{ method: string; pattern: string; public: boolean; media: boolean }>`, exported for tests.
  - Inside the plugin, add a content-type parser for `'*'` that parses JSON when it can and gives `{}` otherwise (apps send empty POSTs with odd content types).
- Modify `server/src/util/rateLimit.ts`: `clientKey` uses `parseJellyfinAuth(req).token` when the path starts with `/jellyfin` (case-insensitive), so each signed-in Jellyfin device gets its own bucket after `rememberValidToken`. Other paths are unchanged.
- System routes in `routes/jellyfin/system.ts`, all public:
  - `GET /System/Info/Public` returns `{ LocalAddress: jellyfinAddress(), ServerName: getBranding().serverName, Version: '12.4.0', ProductName: 'Jellyfin Server', OperatingSystem: '', Id: serverGuid(), StartupWizardCompleted: true }`.
  - `GET|POST /System/Ping` returns `'Jellyfin Server'`.
  - `GET /Branding/Configuration` returns `{ LoginDisclaimer: null, CustomCss: null, SplashscreenEnabled: false }`.
  - `GET /System/Info` is authenticated. It returns the public fields plus `{ HasPendingRestart: false, IsShuttingDown: false, SupportsLibraryMonitor: true, WebSocketPortNumber: config.port, CanSelfRestart: false, CanLaunchWebBrowser: false }`.
- Admin API:
  - `GET /api/v1/admin/jellyfin` returns `{ enabled: boolean; address: string }`.
  - `PUT /api/v1/admin/jellyfin` takes the body `{ enabled: boolean }` and returns the same shape as GET.

- [ ] **Step 1: Write the failing tests** in `jellyfin-router.test.ts`, using `buildApp()` and `app.inject`.

```ts
test('off by default: 404 everywhere (Review Focus 5)', async () => {
  assert.equal((await app.inject('/jellyfin/System/Info/Public')).statusCode, 404);
});
test('on: public info has the exact strings the apps check', async () => {
  setJellyfinEnabled(true, admin);
  const b = (await app.inject('/jellyfin/system/info/public')).json();
  assert.equal(b.Version, '12.4.0'); assert.equal(b.ProductName, 'Jellyfin Server');
  assert.match(b.Id, /^[0-9a-f]{32}$/); assert.equal(b.StartupWizardCompleted, true);
});
test('every non-public route is 401 without a token', async () => {
  for (const r of JF_ROUTES.filter((r) => !r.public)) {
    const url = '/jellyfin' + r.pattern.replace(/\{[^}]+\}/g, '0'.repeat(32));
    assert.equal((await app.inject({ method: r.method as any, url })).statusCode, 401, `${r.method} ${r.pattern}`);
  }
});
test('MediaBrowser header and X-Emby-Token authenticate', async () => {
  const tok = issueToken(user.id, { deviceId: 'd1', deviceName: 't', platform: 'other' }).token;
  for (const headers of [{ authorization: `MediaBrowser Client="Jellyfin%20for%20Android%20TV", Device="TV", DeviceId="x", Version="0.20.2", Token="${tok}"` }, { 'x-emby-token': tok }, { authorization: `MediaBrowser DeviceId=x, Device=TV, Client=Swiftfin iOS, Version=1.4.1, Token=${tok}` }])
    assert.equal((await app.inject({ url: '/jellyfin/System/Info', headers })).statusCode, 200);
});
test('a session token in the query opens media only', async () => {
  assert.equal((await app.inject(`/jellyfin/System/Info?ApiKey=${tok}`)).statusCode, 403);
  assert.equal((await app.inject({ method: 'POST', url: `/jellyfin/Sessions/Logout?api_key=${tok}` })).statusCode, 403);
  assert.ok(authenticate(tok)); // still signed in
});
test('literal segments beat parameters, whatever the registration order', async () => {
  assert.equal((await app.inject('/jellyfin/Users/Public')).statusCode, 200); // public, no token
  /* with a token: GET /Items/Latest answers an array, never the /Items/{itemId} 404 */
});
test('media handlers send their own body', async () => {
  /* register a test-only media route returning a string with reply.type('application/x-mpegURL'), and one that calls reply.send(stream) and returns reply:
     content-type kept, body not JSON-quoted, no double-send error */
});
test('two Jellyfin devices on one address get separate rate-limit buckets', () => {
  /* clientKey for two requests from one IP with different X-Emby-Token values (both remembered) differ, and start with 't:' */
});
test('a media token is refused on JSON routes', async () => {
  const media = authenticate(tok)!.token; // mmd_…
  assert.equal((await app.inject(`/jellyfin/System/Info?ApiKey=${encodeURIComponent(media)}`)).statusCode, 401);
});
test('api_key=junk on /jellyfin writes no AUTH_FAIL line; a wrong mmk_ key does', async () => { /* read <config.logDir>/security.log length before/after ?api_key=junk → unchanged; ?api_key=mmk_wrong → one AUTH_FAIL reason api_key */ });
test('query names and lists in any form (Review Focus 2)', () => {
  /* unit-test the JfQuery built from 'Fields=A,B&fields=C&ParentId=p': list('fields') deepEqual ['A','B','C']; get('parentid') === 'p' */
});
test('switching off then on keeps tokens working (Review Focus 5)', async () => { /* off → 404 with a valid token; on → 200 */ });
test('admin API: normal user 403, admin toggles and activity is logged', async () => { /* PUT as admin {enabled:false} → enabled false; SELECT from activity WHERE message LIKE 'Jellyfin apps turned off' */ });
```

- [ ] **Step 2: Run** the test file. Expected: FAIL.
- [ ] **Step 3: Implement** the files listed above with the signatures given.
  - Register both `app.route({ method: ['GET', 'POST', 'DELETE'], url: '/jellyfin/*', handler: dispatch })` and `GET /jellyfin`. In stage 1, `GET /jellyfin` answers 404 even when the feature is on.
  - The pattern compiler turns `{name}` into `([^/]+)`, with the whole pattern matched case-insensitively and anchored. A segment like `stream.{container}` compiles to `stream\.([^/]+)`. Sort by the precedence rule above.
- [ ] **Step 4: Run** this test file and `security-audit.test.ts`, then the typecheck. Expected: PASS, and no type errors.
- [ ] **Step 5: Commit.** Message: `"Jellyfin apps: switch, router and public system info"`.

---

### Task 3: Password sign-in and users

**Files:**
- Create: `server/src/services/jellyfin/dto/user.ts`
- Create: `server/src/routes/jellyfin/users.ts`
- Modify: `server/src/routes/auth.ts`. Export the private per-IP limiter as `export async function signInLimited<T>(ip: string | null, fn: () => Promise<T>): Promise<T>`, and keep using it at the existing call sites.
- Test: `server/test/jellyfin-signin.test.ts`

**Interfaces:**
- Consumes: from Task 2, `route` and `jfDevice`; from Task 1, `toGuid` and `serverGuid`.
- Produces:
  - `userDto(u: User): JfUserDto`.
    - `Id` is `toGuid('user', u.id)`. `Name` is `qualifiedName(u)`. `ServerId` is `serverGuid()`.
    - `HasPassword` and `HasConfiguredPassword` are `u.hasPassword`. `HasConfiguredEasyPassword` is false. `PrimaryImageTag` is null in stage 1.
    - `Configuration` holds every required `UserConfiguration` field:
      - `PlayDefaultAudioTrack: true`, `DisplayMissingEpisodes: false`, `GroupedFolders: []`, `SubtitleMode: 'Default'`, `DisplayCollectionsView: false`, `EnableLocalPassword: false`, `OrderedViews: []`, `LatestItemsExcludes: []`, `MyMediaExcludes: []`, `HidePlayedInLatest: true`, `RememberAudioSelections: true`, `RememberSubtitleSelections: true`, `EnableNextEpisodeAutoPlay: true`.
    - `Policy` holds every required `UserPolicy` field:
      - `IsAdministrator: u.isAdmin`, `IsHidden: true`, `IsDisabled: u.disabled`.
      - `EnableRemoteAccess: u.allowRemote || u.isAdmin`.
      - `EnableLiveTvAccess: false` (Live TV comes in stage 4), `EnableLiveTvManagement: false`.
      - `EnableMediaPlayback: true`, `EnableAudioPlaybackTranscoding: u.allowTranscode`, `EnableVideoPlaybackTranscoding: u.allowTranscode`, `EnablePlaybackRemuxing: true`.
      - `EnableContentDownloading: false`, `EnableContentDeletion: false`.
      - `EnableAllFolders: u.libraryIds == null`, `EnabledFolders: allowedLibraryIds(u).map(id => toGuid('library', id))`.
      - `MaxActiveSessions: u.maxStreams ?? 0`, `RemoteClientBitrateLimit: 0`.
      - `AuthenticationProviderId: 'Vibe'`, `PasswordResetProviderId: 'Vibe'`, `SyncPlayAccess: 'None'`.
      - Every other required boolean is false, and the required ints are 0.
  - `authResult(r: AuthResponse, c: JfClient): JfAuthenticationResult`. It returns `{ User, AccessToken: r.token, ServerId, SessionInfo }`.
    - `SessionInfo` is a minimal `SessionInfoDto`: `PlayableMediaTypes: ['Video']`, `UserId`, `LastActivityDate` and `LastPlaybackCheckIn` set to now, `IsActive: true`, `SupportsMediaControl: false`, `SupportsRemoteControl: false`, `HasCustomDeviceName: false`, `SupportedCommands: []`, `DeviceId`, `DeviceName`, `Client`, `ApplicationVersion`.
- Routes:
  - Public:
    - `POST /Users/AuthenticateByName` takes `{ Username, Pw }`. It runs `signInLimited(ip, () => login(Username, Pw ?? '', jfDevice(c), ip, undefined, false))`. A `totp_required` or `totp_invalid` error becomes 401 with the Global Constraints message.
    - `GET /Users/Public` returns `[]` unless `isLanTrustedRequest(req)`. Otherwise it returns `publicProfiles(ip).filter(p => p.requiresPassword).map(...)`, as UserDto with `Id`, `Name`, `ServerId`, `HasPassword: true`, `HasConfiguredPassword: true`, `HasConfiguredEasyPassword: false`.
  - Authenticated:
    - `GET /Users/Me` returns `userDto(auth.user)`.
    - `GET /Users/{userId}` returns 404 unless the GUID is `auth.user`'s.
    - `POST /Sessions/Logout` (`headerTokenOnly`) calls `logout(auth)` and returns 204.
    - `POST /Sessions/Capabilities` and `POST /Sessions/Capabilities/Full` return 204.
    - `GET /UserImage` returns 404 in stage 1.

- [ ] **Step 1: Write the failing tests:**

```ts
test('password sign-in returns a working Vibe device token', async () => {
  const r = await signIn('jf-user', 'pass1234'); assert.equal(r.statusCode, 200);
  const b = r.json(); assert.ok(b.AccessToken); assert.match(b.User.Id, /^[0-9a-f]{32}$/); assert.equal(b.User.Name, 'jf-user');
  for (const k of ['IsAdministrator','EnableRemoteAccess','EnableMediaPlayback','AuthenticationProviderId','PasswordResetProviderId','SyncPlayAccess']) assert.ok(k in b.User.Policy, k);
  const dev = db.get('SELECT device_name, platform FROM devices WHERE token_hash = ?', sha256(b.AccessToken));
  assert.equal(dev.platform, 'androidtv'); assert.match(dev.device_name, /Jellyfin for Android TV/);
});
test('wrong password: 401 and lockout after 5', async () => { /* 5 wrong then right → 429 */ });
test('two-step account: correct password still 401 with the Quick Connect message', async () => { /* createUser then UPDATE users SET totp_enabled = 1; message includes 'Quick Connect' */ });
test('a profile inside an account cannot sign in by name', async () => { /* createUser with parentUserId (follow profiles.test.ts) → 401 */ });
test('Users/Public is empty from the internet, lists password accounts on the LAN', async () => { /* remoteAddress '203.0.113.7' → []; '192.168.1.20' → contains showOnSignIn user */ });
test('Users/{id} for another user is 404; Users/Me works; Logout kills the token', async () => {});
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the files and functions above.
- [ ] **Step 4: Run** this file, `auth-followups.test.ts` and `security-audit.test.ts`, then the typecheck. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `"Jellyfin apps: password sign-in and users"`.

---

### Task 4: Quick Connect

**Files:**
- Create: `server/src/services/jellyfin/quickConnect.ts`
- Create: `server/src/routes/jellyfin/quickConnect.ts`
- Modify: `server/src/routes/jellyfinAdmin.ts`. Add `GET /jellyfin/quick-connect/preview?code=` (`qcPreview`) and `POST /jellyfin/quick-connect` (`qcApprove`), which mount under `/api/v1`. Both need a signed-in session (`requireUser`); a profile session is enough.
- Modify: `web/src/api/endpoints.ts`. Add `api.auth.previewJellyfin(code: string) => http.get<JfQuickConnectPreview>('/jellyfin/quick-connect/preview?code=…')` and `api.auth.approveJellyfin(code: string) => http.post<{ ok: true; deviceName: string }>('/jellyfin/quick-connect', { code })`.
- Modify: `web/src/pages/LinkDevice.tsx`. When the typed code is exactly 6 digits, `submit` calls `previewJellyfin` (never `previewLink`, which would count a wrong link-code guess) and shows the same confirm screen as a link code: the device name, the app, and whether it asked from the home network. Only the confirm button calls `approveJellyfin`. A code can arrive in a link someone else sent, so the confirm step is never skipped. The page must be usable from a profile session.
- Modify: the locale files, for any new strings.
- Test: `server/test/jellyfin-quick-connect.test.ts`

**Interfaces:**
- Produces (in `services/jellyfin/quickConnect.ts`):
  - `qcInitiate(c: JfClient, ip: string | null): JfQuickConnectResult`. It creates:
    - `Code`: 6 decimal digits;
    - `Secret`: 64 upper-case hex characters (32 random bytes).

    It returns `{ Authenticated: false, Secret, Code, DeviceId, DeviceName, AppName: c.client, AppVersion: c.version, DateAdded }`. Limits: 5 pending per address, 1 000 in total; above either, HttpError 429. Requests expire after 10 minutes. The code is drawn again while it equals the code of any unexpired request. When `features.linkCodes` is off, 403.
  - `qcState(secret: string): JfQuickConnectResult`. It doesn't consume the request; an unknown or expired secret gives 404.
  - `qcApprove(ctx: AuthContext, code: string, ip: string | null): { deviceName: string }`.
    - It refuses `ctx.viaUrlToken` and `ctx.deviceRowId.startsWith('apikey:')` with 403.
    - It **allows profile sessions**: the app is signed in as `ctx.user`, the user who approved.
    - Guess limits: 10 wrong codes per account (`ctx.user.parentUserId || ctx.user.id`) and 30 per address in 10 minutes; beyond that, 429.
    - It matches only requests that are unexpired and **not yet approved**. An unknown code, or the code of an already approved request, gives 404 and counts as a wrong guess.
    - When `features.linkCodes` is off, 403.
  - `qcPreview(ctx: AuthContext, code: string, ip: string | null): { deviceName: string; appName: string; homeNetwork: boolean; sameNetwork: boolean; requestedAt: string }`. Same refusals, matching and guess counting as `qcApprove` (its own counters, never the link-code ones); it approves nothing. `homeNetwork` and `sameNetwork` are worked out the way `previewLinkCode` in `services/auth.ts` does.
  - `qcRedeem(secret: string, ip: string | null): AuthResponse`. It works once, only after approval. It calls `issueToken(approvedUserId, initiatorDevice, ip)`, then deletes the request.
  - `_resetQuickConnect()`, for tests.
- Routes:
  - Public:
    - `GET /QuickConnect/Enabled` returns `getBranding().features.linkCodes`.
    - `POST /QuickConnect/Initiate`.
    - `GET /QuickConnect/Connect?secret=`.
    - `POST /Users/AuthenticateWithQuickConnect` takes `{ Secret }` and returns `authResult(...)`.
  - Authenticated:
    - `POST /QuickConnect/Authorize?code=&userId=` (`headerTokenOnly`) calls `qcApprove`. A `userId` that isn't the caller's gives 403. It returns `true`.

- [ ] **Step 1: Write the failing tests:**

```ts
test('initiate → approve from a profile session → connect → authenticate', async () => {
  const init = (await jf('POST', '/QuickConnect/Initiate', {}, ATV_HEADERS)).json();
  assert.match(init.Code, /^\d{6}$/); assert.match(init.Secret, /^[0-9A-F]{64}$/);
  assert.equal((await jf('GET', `/QuickConnect/Connect?secret=${init.Secret}`)).json().Authenticated, false);
  const profileTok = /* issueToken(profile.id, …).token */;
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/jellyfin/quick-connect', headers: { authorization: `Bearer ${profileTok}` }, payload: { code: init.Code } })).statusCode, 200);
  assert.equal((await jf('GET', `/QuickConnect/Connect?secret=${init.Secret}`)).json().Authenticated, true);
  assert.equal((await jf('GET', `/QuickConnect/Connect?secret=${init.Secret}`)).json().Authenticated, true); // polling does not consume
  const auth = (await jf('POST', '/Users/AuthenticateWithQuickConnect', { Secret: init.Secret })).json();
  assert.equal(auth.User.Id, toGuid('user', profile.id));
  assert.equal((await jf('POST', '/Users/AuthenticateWithQuickConnect', { Secret: init.Secret })).statusCode, 404); // once only
});
test('authenticate before approval is 401', async () => {});
test('wrong codes: 11th from one account is 429', async (t) => { t.mock.timers.enable({ apis: ['Date'], now: Date.now() }); });
test('an expired request is 404 after 10 minutes', async (t) => {});
test('a URL token or API key cannot approve', async () => {});
test('a two-step account can sign in via Quick Connect', async () => {});
test('preview shows the device and never touches the link-code guess counters', async () => { /* 12 previews of wrong 6-digit codes → the link-code approve still works for a fresh link code (its counter untouched); a correct preview returns deviceName 'TV (Jellyfin for Android TV)' and approves nothing */ });
test('an approved request cannot be approved again', async () => { /* approve twice → second is 404 */ });
test('pending codes are unique', async () => { /* mock crypto so the first draw repeats a pending code; the returned code differs */ });
test('link codes switched off: Enabled false, Initiate and approve 403', async () => {});
test('Authorize with the token in the query is refused', async () => { /* POST /jellyfin/QuickConnect/Authorize?code=…&ApiKey=<session token> → 403 */ });
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Mirror the structure of the link-code code in `services/auth.ts` (`requestLinkCode`, `LINK_GUESS_LIMITS`), but keep the store separate.
- [ ] **Step 4: Run** this file, `link-code-guessing.test.ts` and `profiles.test.ts`, then the typecheck and `npm run build -w web`. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `"Jellyfin apps: Quick Connect, approvable from any signed-in Vibe profile"`.

---

### Task 5: Item and library DTOs, views, single items

**Files:**
- Create: `server/src/services/jellyfin/dto/item.ts`
- Create: `server/src/routes/jellyfin/items.ts`
- Test: `server/test/jellyfin-items.test.ts`

**Interfaces:**
- Consumes: `getItem`, `allowedLibraryIds` and `rowToItem` (only through `getItem` and list functions) from `services/items.ts`; `toLibrary` from `services/scanner.ts`; Task 1 IDs.
- Produces (`dto/item.ts`):
  - `KIND: Record<ItemType, string>`:
    - `movie: 'Movie'`, `show: 'Series'`, `season: 'Season'`, `episode: 'Episode'`, `video: 'Video'`, `collection: 'BoxSet'`
    - `artist: 'MusicArtist'`, `album: 'MusicAlbum'`, `track: 'Audio'`, `playlist: 'Playlist'`
    - `audiobook: 'AudioBook'`, `bookpart: 'Audio'`, `photo: 'Photo'`
    - `podcast: 'Folder'`, `podcastepisode: 'Audio'`, `station: 'Folder'`
  - `COLLECTION_TYPE: Record<LibraryType, string>`:
    - `movies` and `iptv-movies`: `'movies'`
    - `shows` and `iptv-shows`: `'tvshows'`
    - `music`: `'music'`, `musicvideos`: `'musicvideos'`, `videos`: `'homevideos'`, `photos`: `'photos'`
    - `audiobooks`: `'books'`, `podcasts`: `'folders'`
  - `imageTag(url: string | null | undefined): string | null`: the last path segment of a signed `/api/v1/images/<id>.<sig>` URL, so the tag is `id.sig`. Anything else gives null.
  - `itemDto(it: Item, opts?: { full?: boolean; token?: string }): JfItem`. It always fills:
    - `Id`, `ServerId`, `Name`, `OriginalTitle`, `SortName`, `Type: KIND[it.type]`, `IsFolder`, `ParentId`;
    - `MediaType`: `'Video'` for movie, episode or video, `'Audio'` for track, otherwise `'Unknown'`;
    - `Overview`, `Taglines`, `Genres`, `GenreItems: [{ Name, Id: toGuid('genre', name) }]`;
    - `Studios: [{ Name, Id: toGuid('studio', name) }]`;
    - `ProductionYear`, `PremiereDate` (from releaseDate), `DateCreated` (addedAt);
    - `OfficialRating`, `CommunityRating`, `RunTimeTicks`, `IndexNumber`, `ParentIndexNumber`;
    - `SeriesId`, `SeriesName`, `SeasonId`, `SeasonName`: for an episode, the series is the grandparent and the season is the parent;
    - `ChildCount`, `ProviderIds: { Tmdb, Imdb, Tvdb }`, `LocationType: 'FileSystem'`, `PlayAccess: 'Full'`, `CanDelete: false`, `CanDownload: false`;
    - `UserData` (see below);
    - images: `ImageTags { Primary, Logo, Thumb }`, `BackdropImageTags`, `PrimaryImageAspectRatio`, and `ParentBackdropItemId` / `ParentBackdropImageTags` for an episode or season with no own backdrop.
      - `ImageTags` holds only the keys whose tag is non-null; an absent image leaves its key out (Kotlin's `Map<ImageType, String>` and Swift's `[String: String]` fail on a null value). `BackdropImageTags` and `ParentBackdropImageTags` never contain null.
      - `Primary` uses the episode's `thumbUrl` first, otherwise `posterUrl`.
      - `PrimaryImageAspectRatio` is 0.6667 for posters and 1.7778 for episode thumbs.
  - With `full`, it also fills:
    - `People: [{ Name, Id: toGuid('person', name), Role, Type, PrimaryImageTag }]`. `Type` is the capitalised kind (Actor, Director, Writer, Producer). `PrimaryImageTag` is `registerRemoteImage(imageUrl)`'s id plus signature, through `imageUrl()` then `imageTag()`.
    - `MediaSources` and `MediaStreams`, built with Task 8's `mediaSourceDto(it, media, null)`. Until Task 8, leave both as empty arrays and leave a TODO-free stub function in `dto/media.ts` that Task 8 fills.
    - `Chapters: [{ StartPositionTicks, Name, ImageDateModified: '0001-01-01T00:00:00.000Z' }]`.
  - `userDataDto(it: Item): JfUserData`:
    - `PlaybackPositionTicks`, `PlayCount`, `IsFavorite`, `Played`;
    - `Key` and `ItemId`, both set to the item GUID;
    - `LastPlayedDate`, `UnplayedItemCount`;
    - `PlayedPercentage` when both the position and the duration are known.
  - `libraryDto(lib: Library): JfItem`: `{ Id: toGuid('library', lib.id), Name, Type: 'CollectionFolder', CollectionType: COLLECTION_TYPE[lib.type], IsFolder: true, ServerId, ImageTags: {}, BackdropImageTags: [] }`.
  - `nameItemDto(kind: 'person' | 'genre' | 'studio', name: string): JfItem`. Its `Type` is `Person`, `Genre` or `Studio`.
  - `resolveItemGuid(user: User, guid: string): { kind: 'item'; item: Item } | { kind: 'library'; lib: Library } | { kind: 'person' | 'genre' | 'studio'; name: string } | null`. Items go through `getItem` (which throws 404 when the item is hidden). Libraries must be in `allowedLibraryIds(user)`.
- Routes (all authenticated):
  - `GET /UserViews` and `GET /Users/{userId}/Views` return `{ Items: libraries.map(libraryDto), TotalRecordCount, StartIndex: 0 }`. The libraries come in the same order and with the same filter as `GET /api/v1/libraries`.
  - `GET /Items/{itemId}` and `GET /Users/{userId}/Items/{itemId}` return the DTO for whatever `resolveItemGuid` found, with `itemDto(..., { full: true })` for items; 404 when it found nothing.
  - `GET /Items/Root` returns `{ Id: serverGuid(), Type: 'UserRootFolder', Name: 'Media Folders', IsFolder: true }`.

- [ ] **Step 1: Write the failing tests.** The fixtures are:
  - a movies library and a shows library: one show, one season, two episodes;
  - a second movies library the user can't access;
  - a movie with `content_rating 'R'` for a user with `maxContentRating 'PG'`.

```ts
test('views list only allowed libraries, with collection types', async () => { /* TotalRecordCount 2; CollectionType 'movies' and 'tvshows' */ });
test('episode DTO: series/season links, ticks, user data', async () => {
  const e = (await get(`/Items/${toGuid('item','ep1')}`)).json();
  assert.equal(e.Type, 'Episode'); assert.equal(e.SeriesId, toGuid('item','show1')); assert.equal(e.SeasonId, toGuid('item','s1'));
  assert.equal(e.RunTimeTicks, 1_800_000 * 10_000); assert.equal(e.UserData.ItemId, e.Id);
});
test('hidden items are 404 by GUID (Review Focus 3)', async () => { /* other-library movie and the R movie → 404 */ });
test('person, genre and library GUIDs resolve', async () => {});
test('required BaseItemDto / UserItemDataDto keys present', async () => { /* Id, Type; PlaybackPositionTicks, PlayCount, IsFavorite, Played, Key, ItemId */ });
test('an item with no logo or thumb has no null in ImageTags or backdrop arrays', async () => {
  const m = (await get(`/Items/${toGuid('item','m1')}`)).json();
  assert.ok(!('Logo' in m.ImageTags)); assert.ok(Object.values(m.ImageTags).every((v) => typeof v === 'string'));
  assert.ok(m.BackdropImageTags.every((v: unknown) => typeof v === 'string'));
});
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, then typecheck.** Expected: PASS.
- [ ] **Step 5: Commit.** Message: `"Jellyfin apps: item DTOs, views and item details"`.

---

### Task 6: Browsing lists

**Files:**
- Create: `server/src/routes/jellyfin/browse.ts`
- Create: `server/src/services/jellyfin/query.ts`
- Modify: `server/src/services/items.ts`. Export `recentlyAdded`; its body doesn't change.
- Test: `server/test/jellyfin-browse.test.ts`

**Interfaces:**
- Consumes: from `services/items.ts`, `queryItems`, `queryWhere`, `itemsByIds`, `getChildren`, `continueWatching`, `nextUp`, `nextItem`, `recentlyAdded`, `genres`, `similarItems` and `searchItems`; Task 5 DTOs; Task 1 `vibeIdOf`.
- Produces: `itemsQuery(user: User, q: JfQuery): Paged<Item>` in `services/jellyfin/query.ts`. It follows these rules:
  - **`ids`**: `itemsByIds`, after mapping each GUID with `vibeIdOf(…, 'item')`. Every other filter is ignored.
  - **`parentId`**:
    - a library GUID becomes `libraryId`;
    - an item GUID becomes `parentId`;
    - when `recursive=true` and the parent is a show, it becomes `ancestorId` instead.
  - **`includeItemTypes`**: mapped with the inverse of `KIND`, where `Series` is `show` and `BoxSet` is `collection`. Types Vibe doesn't have are dropped. If any were asked for and none are left, the result is empty.
  - **`recursive=true` with a library and no types**: types default to the library's leaf-browsable types: movie for movies libraries, show for shows libraries.
  - **`searchTerm`**: `search`.
  - **`genres` or `genreIds`**: `genre`. Only the first value is used, because Vibe filters by one genre.
  - **`years`**: `year`, the first value.
  - **`isFavorite`**, **`filters`**`=IsFavorite`, and **`isPlayed`**, **`filters`**`=IsPlayed`/`IsUnplayed`: the favourite and played filters.
  - **`filters=IsResumable`**: `queryWhere` with `ud.position_ms > 0`.
  - **`personIds`**: `queryWhere` with `EXISTS (SELECT 1 FROM json_each(i.people) j WHERE json_extract(j.value,'$.name') = ?)`.
  - **`nameStartsWith`**: `letter`.
  - **`sortBy`** (first value):
    - `SortName`, `Name`: title
    - `DateCreated`: addedAt
    - `PremiereDate`: releaseDate
    - `ProductionYear`: year
    - `CommunityRating`: rating
    - `DatePlayed`: lastPlayed
    - `Random`: random
    - `IndexNumber`, `ParentIndexNumber`: index
    - otherwise the `queryItems` default
  - **`sortOrder=Descending`**: `order: 'desc'`.
  - **`startIndex` and `limit`**: offset and limit. With no limit, use 100; the maximum is 500.
  - **`excludeItemIds`**: filtered out after the query.
- Routes (all authenticated; list results are `{ Items, TotalRecordCount, StartIndex }`):
  - `GET /Items` and `GET /Users/{userId}/Items`: `itemsQuery`.
  - `GET /UserItems/Resume` and `GET /Users/{userId}/Items/Resume`: `continueWatching(user, limit)`. When `mediaTypes` holds only `Audio`, the result is empty in stage 1.
  - `GET /Shows/NextUp`: with `seriesId`, `nextItem(user, showId)` as a 0- or 1-item list; without it, `nextUp(user, limit)`.
  - `GET /Items/Latest` and `GET /Users/{userId}/Items/Latest`: a **plain array** from `recentlyAdded(user, libraryIdOrNull, limit, libType)`, where `limit` is `toInt(q.get('limit'), 16, 1, 100)` (`recentlyAdded` puts it into SQL unclamped).
  - `GET /Shows/{seriesId}/Seasons`: `getChildren(user, showId)`.
  - `GET /Shows/{seriesId}/Episodes`:
    - with `seasonId`, `getChildren(user, seasonId)`;
    - with `season=N`, the season of that number;
    - otherwise every episode of the show: `queryWhere`/`selectItems` with the ancestor clause and `accessClause`, ordered by season then episode number. (`queryItems` clamps to 500, which would cut off long shows.)
    - `startItemId` skips up to that episode. `startIndex` and `limit` page the result.
  - `GET /Genres`: `genres(user, libraryId)` mapped to `nameItemDto('genre', …)`, filtered by `searchTerm` and paged.
  - `GET /Persons`: needs a `searchTerm`, otherwise the result is empty. It runs `SELECT DISTINCT name FROM item_people WHERE name LIKE ? LIMIT ?`, limited to people on items the user can see: build the item list with `queryWhere(… EXISTS item_people …)`, then collect the names.
  - `GET /Studios`: the result is empty in stage 1.
  - `GET /Items/{itemId}/Similar`: `similarItems(user, id, limit ?? 12)`.
  - `GET /Items/{itemId}/SpecialFeatures`: a plain array of `queryItems({ parentId: id, type: 'video' })`.
  - `GET /Items/{itemId}/LocalTrailers`: `[]`.
  - `GET /Items/{itemId}/Intros`: `{ Items: [], TotalRecordCount: 0, StartIndex: 0 }`.
  - `GET /Shows/Upcoming`: the empty list result.
  - `GET /DisplayPreferences/{id}`: `{ Id: id, SortBy: 'SortName', RememberIndexing: false, PrimaryImageHeight: 250, PrimaryImageWidth: 250, CustomPrefs: {}, ScrollDirection: 'Horizontal', ShowBackdrop: true, RememberSorting: false, SortOrder: 'Ascending', ShowSidebar: false, Client: q.get('client') ?? 'emby' }`.
  - `POST /DisplayPreferences/{id}`: 204, and nothing is stored in stage 1.
  - `GET /MediaSegments/{itemId}`: `{ Items: [], TotalRecordCount: 0, StartIndex: 0 }`.
  - `GET /Items/Filters` and `/Items/Filters2`: `{ Genres: [...], Years: [], OfficialRatings: [], Tags: [] }` for the Filters form, and `{ Genres: [{Name, Id}], Tags: [] }` for Filters2.

- [ ] **Step 1: Write the failing tests:**

```ts
test('library browse: Movies with sort and paging', async () => { /* ParentId=lib, IncludeItemTypes=Movie, SortBy=SortName, Limit=1 → 1 item, TotalRecordCount 2 */ });
test('search: recursive with searchTerm finds the episode by title', async () => {});
test('resume and next up reflect Vibe user_data', async () => { /* position_ms on ep1 → Resume contains ep1; played ep1 → NextUp seriesId gives ep2 */ });
test('Latest is a plain array', async () => { assert.ok(Array.isArray((await get(`/Items/Latest?ParentId=${libGuid}`)).json())); });
test('Episodes by seasonId, by season number and all', async () => {});
test('Latest with Limit=-1 or Limit=abc is clamped, not the whole library or a 500', async () => {});
test('hidden item never appears in any list or via Similar/Episodes of a hidden show (Review Focus 3)', async () => {});
test('personIds and genreIds filter', async () => {});
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** this file and the existing `home*.test.ts` files (to check that exporting `recentlyAdded` changed nothing), then typecheck. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `"Jellyfin apps: browsing lists"`.

---

### Task 7: Images

**Files:**
- Create: `server/src/routes/jellyfin/images.ts`
- Test: `server/test/jellyfin-images.test.ts`

**Interfaces:**
- Consumes: `resolvePublicImage(ref, width)` and `resolveImage` from `services/images.ts`; `sendFileRange` from `routes/playback.ts` (or stream the file the way `GET /images/:id` in `routes/library.ts` does, with the same cache headers); Task 5 `imageTag` and `resolveItemGuid`.
- Routes, all `public` and `media`:
  - `GET /Items/{itemId}/Images/{imageType}`
  - `GET /Items/{itemId}/Images/{imageType}/{imageIndex}`
- Rules:
  - The width is `maxWidth ?? width ?? fillWidth`, or 0 for the original size.
  - When `tag` is present and is a valid `id.sig`, serve `resolvePublicImage(tag, width)`. No sign-in is needed: the signature is the permission, exactly as for Vibe's own public image URLs.
  - When there's no valid tag but the request has auth, find the item with `resolveItemGuid`, pick the image for the requested type and serve it.
    - The image types are Primary, Backdrop (with `imageIndex` 0), Logo and Thumb.
  - Every other case answers 404.
  - Responses carry `Cache-Control: public, max-age=604800`.

- [ ] **Step 1: Write the failing tests:**
  - a valid tag from `itemDto().ImageTags.Primary` gives 200 with no auth;
  - a tampered tag gives 404;
  - no tag and no auth gives 404;
  - no tag with auth on a hidden item gives 404 (Review Focus 3);
  - no tag with auth on a visible item gives 200.

  Register an image whose source is a small local PNG. Follow the fixture pattern in the existing images tests: grep `registerImage(` in `server/test`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, then typecheck.** Expected: PASS.
- [ ] **Step 5: Commit.** Message: `"Jellyfin apps: artwork"`.

---

### Task 8a: Device profile mapping and the full-timeline flag

**Files:**
- Create: `server/src/services/jellyfin/deviceProfile.ts`
- Modify: `shared/src/types.ts`. Add a declaration-merged `PlaybackRequest` block with `fullTimeline?: boolean`, documented as: "The client plays a stream from media time 0 and seeks inside it itself (Jellyfin apps). Vibe's remux is a growing playlist that can't be seeked ahead, so it is transcoded instead." Also add `noDirectPlay?: boolean`: "Direct play is not allowed; remux and transcode still are (Jellyfin's retry after a failed direct play)." Run `node scripts/sync-types.mjs` and commit the copies, `apps/mobile/src/api/types.ts` included.
- Modify: `server/src/services/playback.ts`. In `startPlayback`, after `startMs` is computed (around line 933) and before the warm-start, decision or media values are read:
  - if `req.fullTimeline && plan.decision.method === 'remux'` (whatever `startMs` is: Swiftfin and Android TV's newer player send no `StartTimeTicks` and seek to the resume point themselves, and a mid-play seek past the end of the playlist fails too), resolve the plan again with `forceTranscode: true`;
  - if `req.noDirectPlay && plan.decision.method === 'direct'`, resolve it again so that the result is remux (or transcode when remux isn't possible). Do this through `decide`'s inputs, not by editing the result.
  - The `fullTimeline` check runs after the `noDirectPlay` one.
- Test: `server/test/jellyfin-profile.test.ts`, plus one new case in `server/test/instant-play.test.ts`

**Interfaces:**
- Produces: `toVibeProfile(dp: JfDeviceProfile | undefined, opts: { maxStreamingBitrate?: number; maxAudioChannels?: number; client: string; media?: MediaSource }): { profile: DeviceProfile; subtitleFormats: string[] }`
  - `containers`: the union of every `DirectPlayProfiles` entry with `Type: 'Video'`, its `Container` split on commas.
  - `videoCodecs` and `audioCodecs`: the unions of `VideoCodec` and `AudioCodec` (Video and Audio entries), passed through Vibe's codec names: `h265` and `hevc` become `hevc`, `avc` and `h264` become `h264`.
  - `supportsHls`: true if any `TranscodingProfiles` entry has `Protocol 'hls'`.
  - `maxBitrate`: `maxStreamingBitrate ?? dp.MaxStreamingBitrate`, divided by 1000 and rounded (kbps).
  - **Codec profiles are read per codec.** Vibe's profile has one set of limits, so only the `CodecProfiles` entries of `Type 'Video'` whose `Codec` list contains the media's video codec (or that have no `Codec`) count; `opts.media` gives that codec. Without `opts.media`, no width/height/range limits are set. A condition with `ApplyConditions` counts only when those apply to the media (`Width`, `Height`, `VideoBitDepth`, `VideoRangeType`, `VideoProfile`; an apply-condition on any other property is treated as met).
  - **Condition types:** `Equals`/`EqualsAny` list supported values; `NotEquals`/`NotEqualsAny` list unsupported ones, so the supported set is the complement. Values are split on `|`.
  - `maxWidth` and `maxHeight`: the `Width`/`Height` `LessThanEqual` conditions of the counted entries; the smallest value wins.
  - `tenBitCodecs`: the media's video codec is in it unless a counted entry has `VideoBitDepth LessThanEqual` below 10, or a `VideoProfile` condition whose supported set has no 10-bit profile (`main 10`, `high 10`, `main10`, any value containing `10`). Other codecs are left out.
  - `videoRange`: set only if a counted entry has a `VideoRangeType` condition. Ignore the value `DOVIInvalid`. Then, over the supported set:
    - `hdr10`: HDR10 is supported;
    - `hlg`: HLG is supported;
    - `hdr10Plus`: HDR10Plus is supported;
    - `dolbyVision`: `DOVI` or any `DOVIWith…` value is supported.
  - **Codec tags (Swiftfin/AVPlayer):** when a counted HEVC entry has a required `VideoCodecTag` condition, HEVC in mp4/mov is not direct-playable, because Vibe doesn't store the codec tag: remove `mp4`, `m4v` and `mov` from `containers` when the media is HEVC, so Vibe remuxes. Check while implementing that Vibe's HEVC remux writes `hvc1`; if it doesn't, remove `hevc` from `videoCodecs` instead (transcode).
  - `maxAudioChannels`: `opts.maxAudioChannels`, else the `MaxAudioChannels` of the first HLS `TranscodingProfiles` entry, else the smallest `AudioChannels LessThanEqual` condition.
  - `subtitleFormats`: from `SubtitleProfiles` with `Method` External or Embed, mapped:
    - `srt`, `subrip`: `srt`
    - `vtt`, `webvtt`: `vtt`
    - `ass`, `ssa`: `ass`
    - `pgs`, `pgssub`: `pgs`
    - `dvdsub`, `vobsub`: `vobsub`
    - `dvbsub`: `dvb`
  - `canSelectAudioTrack`: true.
  - `player`: `'exoplayer'` when the client matches `/android/i`, otherwise unset.
- `subtitleFormats` is returned next to the profile. Task 8b passes it on the `PlaybackRequest` if Vibe has such a field (`grep subtitleFormats shared/src/types.ts`); otherwise it decides which text subtitles are delivered as External.

- [ ] **Step 1: Write the failing tests.** Fixtures are real profiles, not hand-written ones:
  - `server/test/fixtures/jellyfin/androidtv-sdr-profile.json`: the JSON that Android TV 0.20.2's `createDeviceProfile` (`app/src/main/java/org/jellyfin/androidtv/util/profile/deviceProfile.kt`) sends on a 1080p SDR device with an HEVC Main10 decoder and no VC1 decoder. Capture it from the app (log the PlaybackInfo body) or serialise the function's output; keep its `NotEquals` `VideoRangeType` condition with `ApplyConditions` and its `DOVIInvalid` value.
  - `server/test/fixtures/jellyfin/swiftfin-avplayer-profile.json`: Swiftfin's AVPlayer profile (`Shared/Objects/MediaPlayerType/MediaPlayerType+AVPlayer.swift`), with its required `VideoCodecTag` `hvc1|dvh1` condition.

  Then assert:

```ts
const hevcHdr = { ...media, videoCodec: 'hevc', bitDepth: 10, videoRange: 'hdr10', height: 2160 };
const { profile: p } = toVibeProfile(atvSdr, { maxStreamingBitrate: 120_000_000, client: 'Jellyfin for Android TV', media: hevcHdr });
assert.ok(p.containers!.includes('mkv')); assert.ok(p.videoCodecs!.includes('hevc')); assert.equal(p.maxBitrate, 120_000);
assert.deepEqual(p.videoRange, { hdr10: false, hlg: false, hdr10Plus: false, dolbyVision: false }); // SDR TV: HDR goes to transcode
assert.ok(p.tenBitCodecs!.includes('hevc'));        // from VideoProfile 'main 10', not VideoBitDepth
assert.notEqual(p.maxHeight, 0);                    // the missing VC1 decoder doesn't limit HEVC
assert.equal(p.supportsHls, true); assert.equal(p.player, 'exoplayer');
const h264 = toVibeProfile(atvSdr, { client: 'Jellyfin for Android TV', media: { ...media, videoCodec: 'h264', bitDepth: 8 } }).profile;
assert.ok(!(h264.tenBitCodecs ?? []).includes('hevc'));
const sw = toVibeProfile(swiftfin, { client: 'Swiftfin iOS', media: { ...media, videoCodec: 'hevc', container: 'mp4' } }).profile;
assert.ok(!sw.containers!.includes('mp4') || !sw.videoCodecs!.includes('hevc')); // hev1 risk: no direct play
assert.equal(toVibeProfile(undefined, { client: 'x' }).profile.videoRange, undefined);
```

  In `instant-play.test.ts`, next to the existing remux-resume case, add cases that go through `start()` (the endpoint `startPlayback` serves), not through prepare:
  - a remux-able item with `user_data.position_ms > 0`, a request with **no** `startMs` and `fullTimeline: true`: `method` is `'transcode'`;
  - the same item from position 0 with `fullTimeline: true`: also `'transcode'`;
  - control: the same request without `fullTimeline` still remuxes;
  - a direct-playable item with `noDirectPlay: true`: `method` is `'remux'`.
- [ ] **Step 2: Run both files.** Expected: FAIL.
- [ ] **Step 3: Implement.** Then run `npm run build -w shared` and `node scripts/sync-types.mjs`.
- [ ] **Step 4: Run** both files and the existing `playback*.test.ts` files, then typecheck. Expected: PASS.
- [ ] **Step 5: Commit**, including the synced type copies (`apps/mobile/src/api/types.ts` among them). Message: `"Jellyfin apps: device profile mapping; full-timeline playback flag"`.

---

### Task 8b: PlaybackInfo, streams, HLS, subtitles

**Files:**
- Create: `server/src/services/jellyfin/dto/media.ts`. Fill the stub from Task 5.
- Create: `server/src/routes/jellyfin/playback.ts`
- Modify: `server/src/routes/playback.ts`. Move `hlsHandler` out of `playbackRoutes` to module scope and export it as `export async function serveHls(req: FastifyRequest<{ Params: { sessionId: string; file: string } }>, reply: FastifyReply)`. Pass in any closure variables it uses. Also extract the body of `GET /stream/direct/:mediaId` into `export async function serveDirect(req: FastifyRequest<{ Params: { mediaId: string }; Querystring: { session?: string } }>, reply: FastifyReply)`. The existing routes call both, so their behaviour doesn't change.
- Test: `server/test/jellyfin-playback.test.ts`

**Interfaces:**
- Consumes: `startPlayback`, `getSession` and `stopSession` from `services/playback.ts`; `serveHls` and `serveDirect` (above); `serveSubtitle` from `routes/streaming.ts`; Task 8a `toVibeProfile`; Task 1 IDs.
- Produces (`dto/media.ts`):
  - `mediaSourceDto(it: Item, m: MediaSource, play: { info: PlaybackInfo; token: string } | null): JfMediaSource`
    - Fields:
      - `Id: toGuid('media', m.id)`, `Protocol: 'File'`, `Type: 'Default'`, `IsRemote: false`
      - `Container`, `Size`, `Bitrate` (×1000), `Name` (edition or resolution label), `RunTimeTicks`
      - `MediaStreams`, `DefaultAudioStreamIndex`, `DefaultSubtitleStreamIndex` (−1 when there is none)
      - these booleans, always present (the Kotlin SDK has no default for them, and one missing key fails the whole item): `ReadAtNativeFramerate: false`, `IgnoreDts: false`, `IgnoreIndex: false`, `GenPtsInput: false`, `IsInfiniteStream: false`, `RequiresOpening: false`, `RequiresClosing: false`, `RequiresLooping: false`, `SupportsProbing: false`, plus `SupportsDirectPlay`, `SupportsDirectStream`, `SupportsTranscoding` (below)
      - `TranscodingSubProtocol: 'hls'`, `HasSegments: false`
    - With `play` set:
      - `ETag: \`${Id}~${play.info.sessionId}~${play.token}\``.
      - `SupportsDirectPlay = info.method === 'direct'`, `SupportsDirectStream = info.method === 'remux'`, `SupportsTranscoding = info.method !== 'direct'`.
      - `TranscodingUrl` is null for direct play. Otherwise it is `` `/videos/${itemGuid}/hls/${info.sessionId}/master.m3u8?ApiKey=${encodeURIComponent(play.token)}` ``, with `TranscodingContainer: 'ts'`.
    - Without `play`: `ETag` is the `Id`, and `SupportsDirectPlay` is true.
  - `mediaStreamsDto(m: MediaSource, opts: { itemGuid: string; mediaGuid: string; token?: string }): JfMediaStream[]`
    - One `Video` stream, with `Index` set to the smallest non-negative integer not used by any audio or subtitle index. It carries `Codec`, `Width`, `Height`, `BitDepth`, `VideoRange` and `VideoRangeType`. The range comes from `m.videoRange`: SDR, HDR10, HLG, DOVI or DOVIWithHDR10, and `Unknown` when it isn't known.
    - `Audio` streams use Vibe's index unchanged. They carry `Codec`, `Language`, `Title`, `DisplayTitle` (the formatLabel or the codec plus channels), `Channels`, `ChannelLayout`, `IsDefault`, and `AudioSpatialFormat` (`DolbyAtmos` for atmos, `DTSX` for dtsX, otherwise `None`).
    - `Subtitle` streams use Vibe's index unchanged. They carry `Codec`, `Language`, `Title`, `IsDefault`, `IsForced`, `IsExternal`, and `IsTextSubtitleStream` (the codec isn't pgs, dvd or dvb). `SupportsExternalStream` equals `IsTextSubtitleStream`.
    - For text tracks, when `token` is given, set `DeliveryMethod: 'External'` and `DeliveryUrl: \`/videos/${itemGuid}/${mediaGuid}/subtitles/${index}/stream.${fmt}?ApiKey=${encodeURIComponent(token)}\``. `fmt` is `ass` for ass/ssa, `vtt` for webvtt, otherwise `srt`. Image subtitles get `DeliveryMethod: 'Encode'`.
    - **Every** stream, whatever its type, has `Type`, `Index`, `IsInterlaced`, `IsDefault`, `IsForced`, `IsHearingImpaired`, `IsExternal`, `IsTextSubtitleStream` and `SupportsExternalStream` (false unless the type rules above set them), plus `IsOriginal: false`.
- Routes:
  - `POST /Items/{itemId}/PlaybackInfo` (authenticated; `GET` also accepted). Read the values from the body, falling back to the query:
    - `MediaSourceId` maps to `mediaId` through `vibeIdOf(…, 'media')`.
    - `StartTimeTicks` becomes `startMs` (0 when absent).
    - `AudioStreamIndex` passes straight through.
    - `SubtitleStreamIndex` passes through, except that −1 or absent becomes null.
    - `DeviceProfile` goes through `toVibeProfile`, with `media` set to the chosen media source (`MediaSourceId`, or the item's first media).
    - `MaxStreamingBitrate` and `MaxAudioChannels` go to `toVibeProfile`'s options.
    - `EnableDirectPlay === false && EnableDirectStream === false` sets `forceTranscode`.
    - `EnableDirectPlay === false` alone sets `noDirectPlay` (Android TV's retry after a failed direct play), so the answer is a remux or a transcode with a `TranscodingUrl`.
    - `AlwaysBurnInSubtitleWhenTranscoding && SubtitleStreamIndex >= 0` sets `burnSubtitles`.
    - Always send `fullTimeline: true`.

    Then call `startPlayback(auth, vibeItemId, req, ip, clientHints(req))` and return `{ MediaSources: [mediaSourceDto(item, chosenMedia, { info, token: auth.token })], PlaySessionId: info.sessionId }`.

    Errors:
    - `remote_not_allowed`, `outside_viewing_hours` and `forbidden` give 200 with `{ MediaSources: [], ErrorCode: 'NotAllowed' }`.
    - `stream_limit` and `transcoder_busy` give 200 with `ErrorCode: 'RateLimitExceeded'`.
    - A hidden item gives 404.
    - Any other HttpError keeps its status.
  - `GET /Videos/{itemId}/stream` and `GET /Videos/{itemId}/stream.{container}` (`public`, `media`). Authentication is the first of:
    1. `tag`, parsed as `guid~sid~token` and run through `authenticate(token)`;
    2. the normal client auth from Task 2.

    No auth gives 401. The Vibe media id comes from `mediaSourceId` or the tag's GUID, or else the item's widest media (`getItem(…).media[0]`). Then set `req.auth` to the context, set `req.params.mediaId`, set `req.query.session` to the tag's sid, and call `serveDirect(req, reply)`.
  - `GET /videos/{itemId}/hls/{sessionId}/{file}` (`public`, `media`). Authenticate from `ApiKey` or `token` (Task 2 parser). Set `req.auth`, set the params, and call `serveHls`. Relative child URIs in Vibe's playlists (`stream.m3u8?token=…`, `seg3.ts?token=…`) resolve back to this same route.
  - `GET /Videos/{itemId}/{mediaSourceId}/Subtitles/{index}/Stream.{format}` and `GET /Videos/{itemId}/{mediaSourceId}/Subtitles/{index}/{startTicks}/Stream.{format}` (`public`, `media`). Authenticate from `ApiKey`. Set `req.params = { mediaId, index: \`${index}.${format}\` }` and call `serveSubtitle`.
  - `DELETE /Videos/ActiveEncodings?deviceId=&playSessionId=` (authenticated). Stop `playSessionId` if it is the caller's (`stopSession(sid, 'stopped')`), then return 204.
  - `GET /Playback/BitrateTest?size=` (authenticated). Send `min(size, 10 MB)` zero bytes as `application/octet-stream`.

- [ ] **Step 1: Write the failing tests.**
  - Use a tiny real video made with the fake-ffmpeg or real-ffmpeg pattern from `instant-play.test.ts` or `streaming.test.ts`. Pick whichever of those makes a playable mp4 fixture, and reuse its helper.
  - Use a profile that direct-plays it (h264/aac/mp4) and one that doesn't (`DirectPlayProfiles: []`).

```ts
test('direct play: PlaybackInfo → stream via tag, no auth header', async () => {
  const pi = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile })).json();
  const ms = pi.MediaSources[0]; assert.equal(ms.SupportsDirectPlay, true); assert.equal(ms.TranscodingUrl, null); assert.ok(pi.PlaySessionId);
  const r = await app.inject({ url: `/jellyfin/Videos/${g}/stream?static=true&mediaSourceId=${ms.Id}&tag=${encodeURIComponent(ms.ETag)}`, headers: { range: 'bytes=0-99' } });
  assert.equal(r.statusCode, 206);
});
test('transcode: TranscodingUrl is relative, under /videos, and plays', async () => {
  const ms = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: { DirectPlayProfiles: [], TranscodingProfiles: [{ Container: 'ts', Type: 'Video', Protocol: 'hls', VideoCodec: 'h264', AudioCodec: 'aac' }] } })).json().MediaSources[0];
  assert.match(ms.TranscodingUrl, /^\/videos\/[0-9a-f]{32}\/hls\/[^/]+\/master\.m3u8\?ApiKey=/);
  assert.equal((await app.inject('/jellyfin' + ms.TranscodingUrl)).statusCode, 200);
});
test('hidden item: PlaybackInfo and stream 404 (Review Focus 3)', async () => {});
test('required MediaSourceInfo and MediaStream keys are present', async () => {
  const pi = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile })).json();
  const item = (await get(`/Items/${g}`)).json();
  for (const ms of [pi.MediaSources[0], item.MediaSources[0]]) {
    for (const k of ['ReadAtNativeFramerate','IgnoreDts','IgnoreIndex','GenPtsInput','IsInfiniteStream','RequiresOpening','RequiresClosing','RequiresLooping','SupportsProbing','Protocol','Type','IsRemote','SupportsDirectPlay','SupportsDirectStream','SupportsTranscoding','TranscodingSubProtocol','HasSegments']) assert.ok(k in ms, k);
    for (const s of ms.MediaStreams) for (const k of ['Type','Index','IsInterlaced','IsDefault','IsForced','IsHearingImpaired','IsExternal','IsTextSubtitleStream','SupportsExternalStream']) assert.ok(k in s, `${s.Type}.${k}`);
  }
});
test('EnableDirectPlay:false alone gives a TranscodingUrl (Android TV retry)', async () => {
  const ms = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile, EnableDirectPlay: false })).json().MediaSources[0];
  assert.equal(ms.SupportsDirectPlay, false); assert.ok(ms.TranscodingUrl);
});
test('stream without tag or token is 401; restart-stale token is 401 not 500 (Review Focus 4)', async () => { /* use a garbage mmd_ token */ });
test('outside viewing hours → ErrorCode NotAllowed', async () => {});
test('external subtitle DeliveryUrl serves text', async () => {});
test('ActiveEncodings stops only the caller’s session', async () => {});
test('remote user without remote access → NotAllowed (internet remoteAddress)', async () => {});
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Refactor `routes/playback.ts` first and run `streaming.test.ts`, `instant-play.test.ts` and `address-token-cors.test.ts` to show the refactor changed nothing. Then build the Jellyfin routes.
- [ ] **Step 4: Run** this file plus those three, then typecheck. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `"Jellyfin apps: playback info, direct play, HLS and subtitles"`.

---

### Task 9: Progress reporting, watched and favourites

**Files:**
- Create: `server/src/routes/jellyfin/userData.ts`
- Test: `server/test/jellyfin-progress.test.ts`

**Interfaces:**
- Consumes: `sessionProgress` and `getSession` from `services/playback.ts`; `setPlayed`, `setFavorite` and `getItem` from `services/items.ts`; Task 5 `userDataDto`.
- Routes (all authenticated):
  - `POST /Sessions/Playing`, `POST /Sessions/Playing/Progress` and `POST /Sessions/Playing/Stopped` call `sessionProgress(auth, body.PlaySessionId ?? '', ticksToMs(body.PositionTicks) ?? 0, state, undefined, sub, vibeItemId)` and return 204.
    - `state` is `'stopped'` for Stopped, `'paused'` when `IsPaused`, otherwise `'playing'`.
    - `sub` is `body.SubtitleStreamIndex >= 0 ? it : null`.
    - An unknown `PlaySessionId` is still saved through `itemId`.
    - Another user's session gives 403.
  - `POST /Sessions/Playing/Ping` returns 204.
  - `POST /UserPlayedItems/{itemId}` and `POST /Users/{userId}/PlayedItems/{itemId}` call `setPlayed(user, id, true)`. The `DELETE` forms call it with `false`. All return `userDataDto(getItem(user, id, false))`.
  - `POST /UserFavoriteItems/{itemId}` and `POST /Users/{userId}/FavoriteItems/{itemId}` call `setFavorite(user, id, true)`. The `DELETE` forms call it with `false`. All return the same DTO.
  - `GET /UserItems/{itemId}/UserData` returns the DTO.

- [ ] **Step 1: Write the failing tests:**

```ts
test('progress then stopped saves the resume point Vibe apps see', async () => {
  /* PlaybackInfo → Playing → Progress PositionTicks 600_000_000 → Stopped → SELECT position_ms FROM user_data = 60000 */
});
test('unknown PlaySessionId (server restarted) still saves via ItemId (Review Focus 4)', async () => {});
test('watched via UserPlayedItems marks the episode played in Vibe; DELETE unmarks', async () => {});
test('favourite round-trips', async () => {});
test('hidden item → 404', async () => {});
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, then typecheck.** Expected: PASS.
- [ ] **Step 5: Commit.** Message: `"Jellyfin apps: progress, watched and favourites"`.

---

### Task 10: Network discovery (UDP 7359)

**Files:**
- Modify: `server/src/services/jellyfin/discovery.ts`. It replaces the Task 2 no-op.
- Modify: `server/src/index.ts`. Call `syncJellyfinDiscovery()` after `syncDlna()`, and `stopJellyfinDiscovery()` wherever `stopDlna()` is called.
- Test: `server/test/jellyfin-discovery.test.ts`

**Interfaces:**
- Produces:
  - `discoveryReply(text: string, from: string): string | null` (pure). It returns null unless both of these hold:
    - `text.toLowerCase().includes('who is jellyfinserver?')`;
    - `isLocalAddress(from)`.

    Otherwise it returns `JSON.stringify({ Address: \`http://${localAddressFor(from)}:${config.port}/jellyfin\`, Id: serverGuid(), Name: getBranding().serverName, EndpointAddress: null })`. `localAddressFor` comes from `services/renderers/lan.ts`. The reply is under 1 024 bytes; cut `Name` to 200 characters.
  - `syncJellyfinDiscovery(): void`. While the feature is on, it opens a UDP socket bound to port 7359 with `reuseAddr`, and closes it when the feature is off. If the bind fails (for example, a real Jellyfin runs on the same machine), it logs one warning and carries on.
  - `stopJellyfinDiscovery(): void`.
- [ ] **Step 1: Write the failing tests:**
  - `discoveryReply('who is JellyfinServer?', '192.168.1.20')` parses to `Address` ending in `/jellyfin`, with `Id` matching the 32-hex form.
  - It returns null for `'203.0.113.7'` and for `'hello'`.
  - Turning the feature on in a test makes `syncJellyfinDiscovery()` answer a real `dgram` request sent to `127.0.0.1:7359`; it may skip with `t.skip()` if the bind fails. Turning it off makes it stop answering.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Follow the socket lifecycle in `services/dlna.ts` (`syncDlna` and `stopDlna`).
- [ ] **Step 4: Run, then typecheck.** Expected: PASS.
- [ ] **Step 5: Commit.** Message: `"Jellyfin apps: answer Jellyfin network discovery"`.

---

### Task 11: Admin page, docs and the manual check

**Files:**
- Create: `web/src/admin/JellyfinApps.tsx`
- Modify: `web/src/admin/nav.ts`. Add `{ to: '/admin/jellyfin', get label() { return tr('admin.jellyfin.title'); }, icon: <an existing device/tv icon name from IconName>, group: 'Server', keywords: 'jellyfin swiftfin android tv apps' }`.
- Modify: `web/src/admin/AdminRoutes.tsx`. Add `<Route path="jellyfin" element={<JellyfinApps />} />`.
- Modify: `web/src/api/endpoints.ts`. Add `api.admin.jellyfin()` and `api.admin.setJellyfin(enabled)`.
- Modify: `shared/src/locales/{en,es,fr,it,ro}.ts`, then run `node scripts/sync-types.mjs` and commit the copies.
- Modify: `docs/decisions.md`, `CODEMAP.md` and `docs/ROADMAP.md`.
- Create: `scripts/jellyfin-smoke.mjs`
- [ ] **Step 1: Build the page,** following `web/src/admin/RemoteAccess.tsx`. It has:
  - an `AdminHeader` with the title "Jellyfin apps" and the subtitle "Use the Jellyfin apps from the app stores with this server while the Vibe apps are on their way.";
  - one `Switch`;
  - when on, the address from `GET /admin/jellyfin` with a copy button, plus three short lines:
    - "In the Jellyfin app, add a server and enter this address."
    - "Sign in with your Vibe username and password."
    - "Profiles, and accounts with two-step sign-in, use Quick Connect: approve the code at <link to /link>."
  - an apps line: "Tested with Jellyfin for Android TV and Swiftfin. The official Jellyfin phone apps come in a later update."

  Add every string as an `admin.jellyfin.*` key in all five locales.
- [ ] **Step 2: Run** `npm run build -w shared && npm run build -w web && npm test -w web`. Expected: PASS. Run `node scripts/sync-types.mjs && git status --porcelain`. Expected: only the intended files.
- [ ] **Step 3: Write `scripts/jellyfin-smoke.mjs <baseUrl> <user> <password>`.** Against a running server it walks the Android TV startup sequence:
  1. `GET /System/Info/Public`, `GET /Branding/Configuration`, `GET /Users/Public`
  2. `AuthenticateByName`, `GET /Users/Me`, `POST /Sessions/Capabilities`
  3. `GET /DisplayPreferences/usersettings?client=emby`, `GET /UserViews`
  4. Resume, NextUp, Latest for each view
  5. the first movie's `GET /Items/{id}`, `PlaybackInfo` with the Android TV fixture profile, a stream or playlist fetch, then `Sessions/Playing`, `Progress` and `Stopped`

  It prints PASS or FAIL for each step and exits non-zero on any FAIL. Run it against `npm run dev` with a small library. Expected: all steps PASS.
- [ ] **Step 4: Update the docs.**
  - `docs/decisions.md`: one line each for these decisions:
    - `/jellyfin` with a wildcard router;
    - reporting 12.4.0;
    - the media token in the ETag for direct play;
    - `fullTimeline` turning every remux for a Jellyfin app into a transcode (the apps seek inside the stream themselves);
    - a session token in a Jellyfin query string opens media only;
    - Quick Connect approvable from profile sessions;
    - `EnableLiveTvAccess` false until stage 4.
  - `CODEMAP.md`: a new area, `### Jellyfin apps (routes/jellyfin/, services/jellyfin/)`, with Does / Key files / Watch out, where Watch out covers the GUID map, `authHook` skipping `/jellyfin`, and media-only tokens. Also add a `Change -> retest` row listing every `jellyfin-*.test.ts` file plus `security-audit.test.ts`, `instant-play.test.ts` and `streaming.test.ts`.
  - `docs/ROADMAP.md`: change item 11 to "🧪 Jellyfin apps, stage 1 of 5 (Android TV, Swiftfin)".
- [ ] **Step 5: Run the whole server suite and typecheck:** `npm run build -w shared && npx tsc --noEmit -p server && npm test`. Expected: PASS.
- [ ] **Step 6: Commit and push.** Commit message: `"Jellyfin apps stage 1: admin page, docs, smoke script"`. Push the branch. The PR description carries the owner's manual checklist:
  - **Jellyfin for Android TV** (Google Play):
    - The server appears under "discovered servers".
    - Adding `http://<lan-ip>:<port>/jellyfin` works.
    - Password sign-in works.
    - Quick Connect works, approved from a profile in the Vibe web app.
    - Home rows load.
    - A movie direct-plays.
    - An HEVC/HDR film plays on a non-HDR TV (transcode).
    - Resuming an episode starts at the right time.
    - Subtitles can be switched on.
    - Watched status shows up in the Vibe app.
  - **Swiftfin (iOS / tvOS):** the same list.
  - **A Kids profile** never sees a title above its rating.
  - **Outside viewing hours**, playback is refused.

## Execution notes

- Tasks 1, 2, 3, 5 and 8a are sequential foundations.
- Task 4 needs Tasks 2 and 3.
- Tasks 6 and 7 need Task 5.
- Task 8b needs Tasks 5 and 8a.
- Task 9 needs Task 8b.
- Task 10 needs Task 2.
- Task 11 comes last.
