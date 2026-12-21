# Jellyfin apps on a Vibe server: design

Date: 2026-12-20 · Status: draft for owner approval · Roadmap: "Closing the gaps" item 11 (Emby/Jellyfin-compatible API)

## Why

Vibe's own apps are built but not yet in the stores: the iPhone app is in TestFlight, and Android, Android TV, Fire TV,
Samsung and LG are sideloaded or waiting on certification. Until they're approved, the owner wants people to install
the **Jellyfin apps from the stores** and use them **with a Vibe server, alongside the Vibe apps**. Success means a
household can install the official Jellyfin app on an Android TV, an Android phone or an iPhone, sign in with
their Vibe account, and watch films, TV, music and **Live TV**, with watched status, resume points and favourites shared
with the Vibe apps.

This is a bridge until the Vibe apps are certified, but it has to be solid enough to use every day.

## Goals

1. **Apps that must work:**
   - Jellyfin for Android TV (native app, Google Play and Amazon)
   - Jellyfin for Android (the official phone app, which loads Jellyfin's website from the server and plays video in
     its own player)
   - Jellyfin Mobile for iOS (the official iPhone/iPad app, which also loads Jellyfin's website from the server)
   - Swiftfin (Jellyfin's native iOS/tvOS app)
2. **Should also work with no extra effort** (same API): Findroid, Streamyfin, Infuse, and Jellyfin's website in a
   desktop browser at `/jellyfin/web`.
3. **Features:**
   - Sign in with Vibe usernames and passwords; profiles; Quick Connect.
   - Browse movies, TV, music, collections and playlists. Continue Watching, Next Up, Latest, search, genres,
     people. Artwork.
   - Playback: direct play, remux and transcode through Vibe's existing playback decision and HLS; audio and
     subtitle track choice; external and embedded subtitles.
   - Resume points, watched status, play counts and favourites, read from and written to Vibe's own user data,
     so a Jellyfin app and a Vibe app on the same account always agree.
   - **Live TV:** channel list, TV guide, watching channels; recordings (watch, delete) and scheduling (one-off and
     series), backed by Vibe's DVR.
   - Music: albums, artists, songs, playlists, instant mix (Vibe's radio), lyrics.
4. **Vibe's rules still apply:** library access, parental rating limits, blocked and allowed tags, viewing schedules,
   remote access and stream limits, transcode permission, disabled accounts. A Jellyfin app must never see or play
   anything the same user couldn't in a Vibe app.

## Non-goals

- Managing the server from Jellyfin apps or Jellyfin's website: the dashboard, library setup, user management,
  plugins, scheduled tasks and logs. These answer "manage this in Vibe" (read-only or a clear empty state) instead of
  breaking. Admin work stays in Vibe.
- SyncPlay (Jellyfin's watch-together), controlling one device from another ("Play on"), and Jellyfin's offline
  sync/downloads in the official apps. They may work partly by accident; they aren't promised or tested.
- Jellyfin server plugins, Jellyfin's own metadata editor, and Jellyfin's subtitle search inside the apps.
- Emby apps. The API is close enough that some may work later, but they aren't tested here.
- Changing any Vibe app or Vibe API. This is an add-on beside them.

## Anti-goals: these would mean failure, even if it technically works

- **Vibe ships Jellyfin's code.** Jellyfin's website is GPL-2.0, and Vibe is MIT. The website must never be in the
  repository, the installers, the Docker image or the release archives. It's downloaded by the server when an
  admin switches the feature on (owner's decision).
- **A Jellyfin app shows or plays something Vibe would hide.** This includes a library the user can't access, a
  title above their rating limit, a blocked tag, or anything outside their viewing schedule. Every list and every
  stream goes through the same checks the Vibe apps use (`services/items.ts`, `services/parental.ts`,
  `services/playback.ts`).
- **The feature is on without the admin knowing.** It's off by default. Turning it on is an admin action, logged in
  activity.
- **A Jellyfin app breaks Vibe's own data.** Watched status, resume points and play history must look the same as if
  the Vibe app had been used. There must be no duplicate history rows and no resume points left behind after an
  episode finishes.
- **A weaker sign-in path.** Jellyfin sign-in must go through the same password checks, lockout, rate limits,
  security log and disabled-account rules as Vibe's own sign-in (`routes/auth.ts`, `util/lockout.ts`,
  `util/securityLog.ts`).

## Constraints

- **Server version:** Jellyfin **12.4**, the current stable release (checked on repo.jellyfin.org on 2026-12-20; the
  current apps are Android TV 0.20.x and Android 2.7.x). Vibe reports 12.4, follows the 12.4 OpenAPI spec
  (`repo.jellyfin.org/files/openapi/`) for response shapes, and pins the 12.4 website. Moving to a newer Jellyfin version
  later is a Vibe update: change the pin and the hash, then re-run the shape tests.
- **IDs:** Jellyfin apps require item, user, library and channel IDs to be 32-character hex GUIDs (the Android TV app's
  Kotlin SDK parses them strictly). Vibe IDs are 16-character base64url strings (`util/ids.ts newId`), and some rows use
  other formats. A stable, two-way mapping is needed (see Design).
- **URL path:** everything lives under **`/jellyfin`**, so it can never clash with Vibe's web app (which owns `/`
  through the SPA fallback in `app.ts`) or with `/api`. Jellyfin apps accept a server address with a path
  (`https://host/jellyfin`). Jellyfin's routes are case-insensitive, and apps mix cases (`/Users/…`, `/users/…`), so
  matching under `/jellyfin` must be case-insensitive.
- **Same port and TLS** as Vibe. No second listener.
- **Jellyfin's website** is fetched from Jellyfin's official download site. Jellyfin doesn't publish the website on its
  own: it comes inside the portable server archive (`repo.jellyfin.org/files/server/portable/stable/…/jellyfin_12.4.tar.gz`,
  298,420,617 bytes (about 285 MB); Vibe keeps only its `jellyfin-web/` folder, about 58 MB), or in a Debian package that Node can't unpack without a new dependency. Vibe downloads the portable
  archive at **one pinned version**, with **a pinned SHA-512 hash of the whole archive** in Vibe's source. While it
  streams, Vibe hashes everything but writes only the `jellyfin-web/` folder to disk. Jellyfin's server program is never
  stored, and nothing is served unless the hash matches. It's extracted to a temporary folder and moved into place only after the hash matches, following the
  `services/ortRuntime.ts` pattern (onnxruntime-web). It's stored under `<data>/jellyfin-web/<version>/`. A server with
  no internet can be given the same archive, downloaded by the admin (a file path or an upload). The same hash check
  applies. A Vibe update can pin a newer version; the old folder is removed once the new one is ready.
- **Privacy:** the download is the only new outside connection. It happens only when an admin turns the feature on, and
  is documented in `docs/PRIVACY.md`. Jellyfin apps themselves don't call Jellyfin's servers.
- **No new runtime dependencies** beyond what the server already uses. HLS, transcoding, tuner sharing and DVR all reuse
  Vibe's own services.
- **Vibe conventions apply:** every new route gets tests (`server/test/*.test.ts`), the Help Centre gets an article (with
  translations, as for other admin articles), the feature matrix, roadmap and CODEMAP are updated, and decisions go in
  `docs/decisions.md`.

## Approaches considered

1. **Download Jellyfin's website when an admin switches the feature on (chosen by the owner).**
   - Vibe never distributes GPL code. The same download-check-store pattern already exists for onnxruntime-web.
   - Needs internet once, plus an offline fallback (an admin-supplied copy). A Vibe update is needed if Jellyfin moves
     its download location.
2. **Ship Jellyfin's website inside Vibe's installers and image.**
   - Works offline straight away.
   - But Vibe would carry GPL-2.0 code: licence texts, a source offer, and a messier "MIT, no licence" story.
   - Rejected by the owner.
3. **API only, with no Jellyfin website.**
   - Much smaller.
   - But the official Android and iOS phone apps wouldn't work, and the owner needs them.
   - Rejected.

Inside approach 1, an alternative was to put Jellyfin's routes at the server root (`/Users`, `/Items`…), like a real
Jellyfin server. It was rejected because those paths would collide with Vibe's web app routes and SPA fallback.
`/jellyfin` costs users nothing beyond typing it in the address.

## Design

### How it fits together

A new route module, registered like `routes/subsonic.ts` (a sibling at the top level, not under `/api`):

```
/jellyfin/System/Info/Public, /jellyfin/Users/AuthenticateByName, /jellyfin/Items, …   → Jellyfin API (JSON)
/jellyfin/socket                                                                    → Jellyfin WebSocket
/jellyfin/web/*                                                                     → Jellyfin's website (downloaded copy)
/jellyfin/Videos/{id}/stream, /jellyfin/Videos/{id}/master.m3u8, /jellyfin/Audio/…  → Vibe playback and HLS
```

- **Translators:** they turn Vibe objects (items, media, users, channels, programmes, recordings) into Jellyfin's
  `BaseItemDto`, `MediaSourceInfo`, `UserDto` and so on, and Jellyfin queries into Vibe queries (`services/items.ts
  queryItems`, `getChildren`, `itemsByIds`). There's no second copy of the library and no second user table.
- **Sign-in:** this uses Vibe's own devices and tokens. Jellyfin apps send `Authorization: MediaBrowser Client="…",
  Device="…", DeviceId="…", Version="…", Token="…"` (also `X-Emby-Authorization`, `X-Emby-Token`, `X-MediaBrowser-Token`,
  `api_key` / `ApiKey` query). `AuthenticateByName` checks the password the way Vibe's sign-in does and calls
  `issueToken`. The token it returns is a normal Vibe device token, so the device appears in Vibe's device list and
  signing it out there signs out the Jellyfin app. The device platform is recorded as the closest Vibe platform, with
  the app name kept in the device name, for example "Jellyfin Android TV · Living room".
- **Profiles inside an account** (for example a child's profile under a parent) sign in to Jellyfin apps by **Quick
  Connect only** (owner's decision). The parent opens that profile on any signed-in Vibe device and approves the code
  the Jellyfin app shows; the app then stays in that profile, with its rating limits and viewing schedules. Profiles
  are never listed on Jellyfin's sign-in screen and can't sign in with a password or PIN there, so Vibe's existing rule
  (profiles are entered through their owner's account, `services/auth.ts publicProfiles` / `profileLogin`) is
  unchanged. `/Users/Public` lists only the main accounts Vibe already shows on its own sign-in screen.
- **Quick Connect:** supported from phase 1. The app shows a code, and the user approves it on a device that's already
  signed in to Vibe, in the profile they want to use. It's built on Vibe's existing "sign in with a code" flow
  (`/auth/link/*`, `requestLinkCode` / `approveLinkCode`); Jellyfin's 6-character code is shown in the same approve
  box.
- **Two-step codes and single sign-on:** Jellyfin's username-and-password screen has nowhere to type a two-step code, and
  single sign-on accounts have no password. For these accounts, password sign-in from a Jellyfin app is refused with
  a message to use Quick Connect. They are never let in with the password alone.

### IDs

- A table `jellyfin_ids (guid TEXT PRIMARY KEY, kind TEXT NOT NULL, vibe_id TEXT NOT NULL, UNIQUE(kind, vibe_id))`
  gives every Vibe object a random GUID the first time a Jellyfin app sees it. The same object always gets the same GUID.
- `kind` covers item, user, library, channel, programme, recording, series rule, person, genre, studio, media and
  session, because Jellyfin treats people, genres and studios as items with IDs.
- Unknown GUIDs return 404. Rows for deleted objects are pruned with the existing housekeeping.
- Lookups are cached in memory, since lists can hold hundreds of IDs.

### Jellyfin's website (`/jellyfin/web`)

- **Admin → Jellyfin apps** (a new admin page) has:
  - an on/off switch (off by default);
  - the address to give people (`https://<server>/jellyfin`);
  - the website download state (idle / downloading with progress / ready / error);
  - "use a copy I downloaded" for offline servers;
  - short instructions per app.
- Turning it on starts the download. The API works as soon as the switch is on. Only the official phone apps and the
  browser need the website, and until it's ready `/jellyfin/web` shows a plain "still downloading" page.
- The website is served with long caching for hashed files and no caching for `index.html` and `config.json`. Vibe
  writes Jellyfin's `config.json` so the website connects to this server only, with no server picker, and hides menu
  entries that don't apply (plugins, dashboard links for non-admins).
- **Branding:** the website shows Vibe's name and logo through Jellyfin's own branding endpoints
  (`/Branding/Configuration`, `/Branding/Css`), using Vibe's branding settings.
- The admin pages of Jellyfin's website (Dashboard and below) answer read-only where it's cheap (server name, version,
  libraries list) and with "Manage this in Vibe: <link>" otherwise.

### Playback

- `/Items/{id}/PlaybackInfo` turns the app's `DeviceProfile` into a Vibe `DeviceProfile` and runs Vibe's own decision
  (`services/playback.ts decide` / `startPlayback`). It returns one `MediaSource` per Vibe media version, for
  editions and versions.
  - With direct play: `SupportsDirectPlay` and a `/Videos/{id}/stream?static=true` URL served from the file.
  - With transcode or remux: a `TranscodingUrl` pointing at `/jellyfin/Videos/{id}/master.m3u8`, which maps to Vibe's
    HLS session (`/stream/hls/:sessionId/:file`).
- **Reasons, Dolby Vision, HDR tone mapping, audio fallbacks, burn-in and the transcode permission** all come from
  Vibe's decision, with no separate logic.
- **Subtitles:** these are returned as `MediaStreams` with `DeliveryMethod` External (WebVTT/SRT/ASS through Vibe's
  subtitle routes), Embed or Encode, depending on what Vibe decided.
- **Reporting:** `/Sessions/Playing`, `/Sessions/Playing/Progress` and `/Sessions/Playing/Stopped` map to Vibe's
  session progress and stop (`sessionProgress`, `stopSession`), so resume points, watched status, play history,
  scrobbling, webhooks, stream limits and "who's watching" in Vibe all behave as for a Vibe app.
  - `/UserPlayedItems` and `/UserFavoriteItems` (and the older `/Users/{u}/PlayedItems` forms) write Vibe user data.
  - Positions convert from Jellyfin ticks (100 ns) to milliseconds.
- **Music:** `/Audio/{id}/universal` and `/Audio/{id}/stream` go through the same decision, with an audio profile.
- **Skip intro and credits:** Vibe's markers are exposed through Jellyfin 10.11's media segments API
  (`/MediaSegments/{id}`), which the newer apps read for their skip buttons.
- **Trickplay:** Vibe's scrub previews are exposed through Jellyfin's trickplay endpoints when the format fits (tile
  sheets plus a manifest). If it doesn't fit cheaply, trickplay is left off; it's not required.

### Live TV

- `/LiveTv/Info`, `/LiveTv/Channels`, `/LiveTv/Programs`, `/LiveTv/Programs/Recommended`, `/LiveTv/Guide` map to Vibe's
  channel list, categories, favourites and guide (`services/livetv/livetv.ts`).
  - Channel numbers, logos, favourites and the user's channel order carry over.
  - Programmes become `Program` items with start and end times, episode details and artwork.
- **Watching a channel:** `PlaybackInfo` on a channel ID, then `/LiveStreams/Open` and `/LiveStreams/Close`, map to
  Vibe's channel play (`/livetv/channels/:id/play`) and its HLS. Tuner sharing, tuner limits and catch-up stay Vibe's.
  A live stream closed by the app ends the Vibe session.
- **Recordings:** `/LiveTv/Recordings` (with series grouping) lists Vibe DVR recordings. Recordings play like library
  items and can be deleted by users allowed to manage DVR.
- **Scheduling:** `/LiveTv/Timers` (one-off) and `/LiveTv/SeriesTimers` (series rules) map to Vibe's scheduled
  recordings and recording rules (`services/dvr.ts`), with defaults from `/dvr/defaults`. Conflicts are reported the
  way Vibe reports them.
- **Permissions:** users without Live TV permission see no Live TV section (`EnableLiveTvAccess: false` in their
  policy). Users without DVR permission can watch but not record.

### Discovery

Jellyfin apps look for servers on the local network by UDP broadcast on port **7359** ("Who is JellyfinServer?"). Vibe
answers with its name, the GUID of the server, and `http(s)://<lan address>:<port>/jellyfin`, but only while the
feature is on. The answer follows the pattern of the existing UDP listeners (`services/dlna.ts`, `services/remote.ts`).

### Admin and users

- **Admin → Jellyfin apps:** described above. It also has a list of signed-in Jellyfin devices, with a link to Vibe's
  device list.
- **Per user:** no new switch. A user can use Jellyfin apps if they can sign in to Vibe. Library access and
  permissions come from their Vibe account, shown to the apps as Jellyfin's `UserPolicy`.
- **Help Centre:** a new article, "Use Jellyfin apps with Vibe", covering which apps, the address with `/jellyfin`,
  Quick Connect, and what's not supported. It's translated like the other admin articles.

## Delivery

This is a big piece of work, delivered as stacked phase branches with one PR per phase, as in earlier multi-phase work
(decisions 2026-11-28 and 2026-12-01). The order is the builder's to refine, but every phase leaves something usable:

1. **Foundation and Android TV:**
   - the switch, ID mapping, sign-in (with Quick Connect), users and libraries;
   - browsing, Continue Watching, Next Up and Latest, images;
   - video playback and reporting;
   - discovery.
   - Testable with Jellyfin for Android TV and Swiftfin.
2. **Jellyfin's website and the official phone apps:**
   - the download and offline copy;
   - the endpoints the website needs (display preferences, localisation, branding, configuration, socket);
   - the admin-page stand-ins.
   - Testable with the official Android and iOS apps and a browser.
3. **Music:** albums, artists, songs, playlists, instant mix and lyrics.
4. **Live TV:** channels, guide, watching, recordings and scheduling.
5. **Polish:** media segments (skip intro), trickplay, search and filters edge cases, the Help Centre article and
   translations, docs, and a manual test pass on real devices.

## Testing

- Server tests for each route group: response shapes checked against Jellyfin's OpenAPI types for the pinned version;
  access rules (a hidden library, a rating limit, a blocked tag and outside-schedule never leak through lists, search,
  `Items/{id}`, images, PlaybackInfo or streams); tick and ID conversions; sign-in lockout.
- A download test with a fake fetch: bad hash refused, partial download never served (as `ortRuntime` tests do).
- A recorded smoke script that signs in and walks the main flows the way the Android TV app does.
- **Manual testing on real apps:** Jellyfin Android TV, Jellyfin Android, Jellyfin Mobile (iOS), Swiftfin, Findroid.
  Each phase's PR lists what was checked on which app. Apps that can't be run in the cloud environment are tested by
  the owner, using a checklist in the PR.

## Decided by the owner

- The official Jellyfin phone apps must work, so Vibe serves Jellyfin's website.
- Jellyfin's website is downloaded when the feature is switched on, never shipped with Vibe.
- Live TV is included.
- Purpose: use the Jellyfin apps alongside the Vibe apps until the Vibe apps are certified in the stores.
- Profiles inside an account sign in to Jellyfin apps by Quick Connect only.

## Calls made by Claude (owner can change)

- Everything under `/jellyfin`; reports and targets Jellyfin 12.4.
- The website comes from Jellyfin's portable server archive; only its `jellyfin-web/` folder is kept.
- Accounts with two-step codes or single sign-on use Quick Connect; Quick Connect is in phase 1.
- Off by default; turning it on is logged.
- The full Live TV set (watching, guide, recordings, scheduling) rather than watching only.
- Quick Connect included, approved from a signed-in Vibe device.
- Jellyfin's website shows Vibe's branding.
- Admin and dashboard pages are stand-ins, not working Jellyfin admin.
- SyncPlay, remote control and Jellyfin's offline sync are out.

## Left to the builder

- The exact endpoint list per phase (start from what each target app calls on its main flows; Jellyfin's OpenAPI spec
  for the pinned version is the reference for shapes).
- Module layout under `server/src/routes/jellyfin/` and `server/src/services/jellyfin/`.
- How Jellyfin's `DeviceProfile` maps onto Vibe's `DeviceProfile`, field by field.
- Caching for ID lookups and list translation.
- Phase boundaries if a different split tests better.
