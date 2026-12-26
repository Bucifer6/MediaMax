# Vibe for Roku

A native Roku channel (BrightScript + SceneGraph) for Vibe. Roku can't run the web app, so this channel talks to
the REST API (`/api/v1`, see [docs/API.md](../../docs/API.md)) directly and plays media in the Roku `Video` and `Audio`
nodes.

It sends `X-Kinora-Platform: roku` and `X-Kinora-Device-Id` (the Roku's channel client id), so the server lists
its sessions and devices as **Roku**.

## Features

| Area | What it does |
|---|---|
| Look | Vibe Rose by default (one palette in [`components/common/Theme.brs`](components/common/Theme.brs)); at start-up `GET /branding` replaces it with the server's theme (the user's own theme when `allowUserThemes`) and its PNG / JPEG logos (`logoUrl`, `logoWideUrl`; SVG / WebP fall back to the stock mark). Focus is Vibe's TV styling: a light ring around cards, light fills on lists and buttons, the primary colour for accents. |
| Language | The user's interface language (`preferences.uiLanguage`, else the Roku's, else English). `build.mjs` copies the keys the channel uses from `shared/src/locales/*.ts` into `locales/<code>.json`; every string has an English fallback. Home row titles use `titleKey` / `titleVars`. |
| Server | Finds servers on the LAN with SSDP (needs **Settings → DLNA** on the server: Vibe only answers M-SEARCH while its DLNA server runs), or takes a typed address (a home-network one: `192.168.1.20` → `http://192.168.1.20:8484`; anything else, a public IP included, → `https://`; type `http://` to use plain http). Each candidate is checked with `GET /system/info`. |
| Sign-in | **Link code** (default): shows a 4-character code and `<server>/link`, polls `/auth/link/poll` every 3 s, gets a new code when it expires. Fallbacks: username + password on the on-screen keyboard (with the two-factor prompt when the account has TOTP), and the server's public profile picker (`features.profilePicker`) with a PIN pad. Lockouts show the wait from `retryAfter`. |
| Profiles | "Who's watching?" at launch and after sign-in when the account has profiles (`/auth/account/profiles`, `/auth/profiles/:id/switch`, PIN pad). Tiles use the avatar colour (built-in avatars are SVG, which Roku can't show). |
| Home | The server's home rows (`GET /home`): posters, square covers for music / podcast / audiobook rows, landscape cards for Continue watching / Next up / recordings with progress bars, live-channel rows, a header with the focused title's backdrop and overview. Tabs: Search, Libraries, My List, Live TV, Discover, Profiles, Settings, and Now playing while audio plays. |
| Libraries | My List (`/watchlist`), Collections (`/collections`), Playlists (`/playlists`) and every library: films, shows, home videos, IPTV VOD, music (albums / artists / songs), podcasts, audiobooks, photos. Paged grid; `*` for sort (and the music view). |
| Collections, playlists | Their members (`/items/:id/children`) in a grid with Play all / Shuffle (songs through the audio player, videos one after another). |
| Detail | Movies, episodes, videos: resume / play from start, audio and subtitle track choice, watched and My List toggles, Extras (`/items/:id/extras`) and More like this (`/items/:id/similar`). Shows: next-up button, seasons, episode list with progress, More like this. |
| Music | Album, artist, podcast and audiobook pages (tracks, albums, episodes, parts) with Play / Shuffle / Resume (`/items/:id/next`). Playback runs in the scene (`AudioService`), so it continues while you browse: a queue with next / previous / jump / shuffle, Now playing with cover, progress, the queue, an audiobook's chapters, and lyrics (`GET /items/:id/lyrics`, synced LRC lines highlighted, with the track's and the user's lyrics offset). Podcasts and audiobooks resume and skip back 15 s / forward 30 s. |
| Photos | Library grid, full-screen viewer (`/images/:id?w=1920`) with ← / → and a 5-second slideshow (OK / ▶). |
| Search | As you type (`GET /search`): every item type and live channels. |
| Live TV | Categories, favourites, channel list with now / next (refreshed every minute), plays through `/livetv/channels/:id/play` (HLS). `*` on a channel: favourite, start over, record, record series. |
| Guide | `GET /livetv/guide` in a Roku `TimeGrid` (half an hour back to 6.5 hours ahead, paged by channel, `*` for favourites). OK on a programme: watch, catch-up / start over on channels with `hasArchive` (`catchupStart` / `catchupDurationMin`), record / cancel, record series. |
| Recordings | With `features.dvr` and the account's `allowDvr`: recorded (play, delete), scheduled / recording (cancel) and series rules (delete) — `/dvr/recordings`, `/dvr/rules`. |
| Discover | The server's Discover rows (`/discover/sliders`, more pages from `/discover/list/:key`) and search (`/discover?q=`), films and series. Titles in the library open their page; others can be requested (`POST /requests`, all seasons) within the quota from `/requests/quota`. |
| Settings | Streaming quality, subtitles (none / smart / default / only forced / always), autoplay next episode, interface language, theme (when the server allows it) — saved on the Roku and in the account (`PATCH /auth/me { preferences }`, read back at sign-in) — switch profile, change server, sign out. Shows what the device decodes. |

### Playback

* `POST /playback/:itemId` with a **device profile built at runtime** from `roDeviceInfo`
  ([`components/common/DeviceProfile.brs`](components/common/DeviceProfile.brs)): `CanDecodeVideo` for HEVC / HEVC Main 10 /
  VP9 / VP9 profile 2 / AV1 / MPEG-2, `GetVideoMode` for the largest useful resolution (4K only when the Roku outputs
  2160p), `GetDisplayProperties` for HDR10 / HDR10+ / HLG / Dolby Vision, `CanDecodeAudio` for AC-3 / E-AC-3 / FLAC / ALAC /
  Opus / Vorbis / LPCM decoding and AC-3 / E-AC-3 / DTS passthrough, `GetAudioOutputChannel` for stereo vs. surround.
  Containers: MP4 / MOV / M4V and MKV; everything else is remuxed to HLS by the server. `adaptive: true` lets transcodes
  use the server's rendition ladder.
* Text subtitles are side-loaded as WebVTT (`subtitleTracks`); bitmap subtitles (PGS, VobSub, DVB) are burned in by the
  server when chosen. The `*` key in the player switches subtitles (instantly for text tracks) and audio (restarts the
  stream at the current position).
* Progress: `POST /playback/sessions/:id/progress` every 10 s, on pause / resume and when stopping (with `itemId`, so
  the resume point survives a server restart, and `subtitleIndex`, `null` when off, for the admin dashboard), then
  `DELETE /playback/sessions/:id`. These final
  requests run from the scene so they complete after the player screen has closed.
* **Audio** (music, podcasts, audiobooks) uses the same session protocol with an audio device profile (AAC / MP3,
  FLAC / ALAC / LPCM when the Roku decodes them; MP3 / M4A / M4B / FLAC containers, the rest as HLS), a final progress
  report and `DELETE` when a track ends or is replaced, one `forceTranscode` retry, then the next track. Starting a video
  stops the audio.
* Play all on a playlist or collection of videos plays them in order (Up next between them).
* Skip Intro / Recap / Preview / Ad buttons from `markers`; intros are skipped automatically when the user's
  `skipIntros` preference is on. At the credits marker (or 25 s before the end) an **Up next** card appears and the next
  episode (`nextItemId`) starts after 15 s when autoplay is on.
* If the Roku fails to play a direct / remuxed stream, the channel retries once with `forceTranscode` at the same position.
  A film that is being converted and stops after it has played starts again as it was, at the same position, at most
  5 times in 10 minutes: the computer that converted it may be gone. (The server says so with 410 `start_again`, but
  Roku documents no way for a channel to see that.)
* If the server answers a progress report with `{ ok: false }` (an admin stopped the stream, or the session was
  replaced), playback stops with a message.

### Not supported (compared with the web app)

* **Remote control / server messages**: Roku has no WebSocket client, and Vibe delivers `remote.command` /
  `session.message` only over WebSockets, so "Play on…" can't target a Roku and server messages aren't shown. A stream
  stopped by an admin is still noticed through the next progress report (within 10 s). A polling route would need a
  per-session message queue on the server and changes to how remote targets are listed; it isn't part of this channel.
* SyncPlay (watch together), karaoke, DJ, downloads, music requests (artists / albums / books in Discover), creating or
  editing playlists and collections, podcast subscriptions, managing requests.
* Trickplay thumbnails on the seek bar, SVG / WebP logos and avatars (Roku Posters show PNG / JPEG only), single sign-on
  (OIDC needs a browser: use a link code instead).
* H.264 profile / level limits aren't in the device profile (the server's profile format has no field for them). Older
  Rokus that can't decode, e.g., H.264 level 5.1 fall back to the automatic transcode retry.

## Requirements

* Roku OS 11 or newer (the channel uses the Standard keyboard, PIN pad and message dialogs).
* A Vibe server reachable from the Roku. Link codes need the server's `linkCodes` feature flag (on by default).

## Build

```bash
cd apps/roku
npm install            # BrighterScript, for the static check below (this folder is not a root workspace)
npm run lint           # bsc: parses and validates every BrightScript / XML file
node build.mjs         # → apps/roku/dist/Vibe.zip
node build.mjs --images  # re-render images/ from tv/shared/brand with ffmpeg, then zip
```

`build.mjs` writes the interface catalogues (`locales/<code>.json`, only the keys the BrightScript uses, from
`shared/src/locales/*.ts`; `--locales-only` does just that) and zips `manifest`, `source/`, `components/`, `images/` and
`locales/` with the server's ZIP writer
(`server/src/util/zip.ts`, loaded with Node's type stripping on Node ≥ 22.18; older Node versions use the `zip` CLI).

Images: focus icons 336×210 (FHD) and 290×218 (HD), splash 1920×1080 and 1280×720, all rendered from the stock artwork
in `tv/shared/brand/`. The UI's 9-patch fills, focus ring and spinner (`images/*.9.png`, `spinner.png`) are drawn by
`build.mjs` itself (`node build.mjs --ui-images`). Replace them (same names and sizes) for a white-label channel and change `title` in `manifest`.

## Sideload

1. **Enable developer mode** on the Roku: with the remote press **Home ×3, Up ×2, Right, Left, Right, Left, Right**.
   Accept the agreement, set a developer password, and note the IP address it shows. The Roku reboots.
2. Install:
   ```bash
   node apps/roku/build.mjs --deploy 192.168.1.50 --password <dev-password>
   ```
   This POSTs the zip to `http://<roku-ip>/plugin_install` (multipart `mysubmit=Install`, `archive=@Vibe.zip`)
   with HTTP digest authentication as user `rokudev`. You can also open `http://<roku-ip>` in a browser, sign in as
   `rokudev` and upload `dist/Vibe.zip`, or use curl:
   ```bash
   curl --user rokudev:<dev-password> --digest -F "mysubmit=Install" -F "archive=@apps/roku/dist/Vibe.zip" http://<roku-ip>/plugin_install
   ```
   The password can also come from `ROKU_DEV_PASSWORD`.

The sideloaded channel replaces any previous dev channel and appears at the end of the home screen row.

## Debug

* **BrightScript console:** `telnet <roku-ip> 8085` shows `print` output, runtime errors and a debugger prompt on crashes
  (`bt` backtrace, `var` locals, `cont` continue). Ports 8089–8093 carry the console of individual SceneGraph threads.
* **SceneGraph debug server:** `telnet <roku-ip> 8080` (`sgnodes all`, `chanperf`, `fps_display`).
* VS Code with the *BrightScript Language* extension (RokuCommunity) can deploy, set breakpoints and inspect nodes using
  the same `bsconfig.json`.
* Deep links for testing (ECP): `curl -d '' "http://<roku-ip>:8060/launch/dev?contentId=<itemId>&mediaType=movie"`
  (`episode` and `movie` start playback, `live` plays a channel id, anything else opens the detail screen).

## Package for the Roku Channel Store

1. Generate a signing key once: `telnet <roku-ip> 8080` → `genkey`. Keep the printed **DevID** and password safe; every
   update must be signed with the same key (back it up with the Packager's *Rekey* page, or `rekey` on 8080).
2. Sideload the build, then open `http://<roku-ip>/plugin_package`, enter an app name/version and the genkey password,
   and download the signed `.pkg`.
3. In the Roku Developer Dashboard create a channel (Public or Beta), upload the `.pkg`, add store artwork, and run the
   static analysis / certification checks. Bump `major_version` / `minor_version` / `build_version` in `manifest` for
   every upload.

Certification notes: the channel handles deep links (`contentId` + `mediaType`, also while running via `roInput`), the
Back key exits from Home, and playback stops when the player closes.

## Layout

```
apps/roku/
  manifest                  channel metadata, icons, splash, FHD UI
  source/main.brs           entry point: roSGScreen, deep links, roInput
  components/
    MainScene.*             globals, screen stack, startup / sign-in flow, toast, spinner, background requests
    common/                 Utils (registry, URLs, time), Api (task-based requests), Screen (focus, dialogs),
                            Content (API → ContentNode, where a card leads), Browse (paged grid sources),
                            Dvr (programme actions), Theme (palette, branding), I18n (strings),
                            DeviceProfile (roDeviceInfo → video and audio profiles)
    audio/AudioService.*    the audio player (queue, sessions, progress) that lives in MainScene
    tasks/ApiTask.*         one HTTP request per task (roUrlTransfer, X-Kinora-* headers, bearer token)
    tasks/DiscoveryTask.*   SSDP M-SEARCH over roDatagramSocket
    screens/                Server, SignIn, Profile, Home, Library, Browse, Detail, AudioDetail, NowPlaying, Photo,
                            Search, LiveTv, Guide, Recordings, Discover, Settings, Player
    items/                  PosterItem, EpisodeItem, ChannelItem, ProfileItem, NavItem (list / grid cells)
  images/                   generated from tv/shared/brand (icons, splash) and by build.mjs (UI 9-patches)
  locales/                  generated by build.mjs (not committed)
  build.mjs                 zip + sideload
  bsconfig.json             BrighterScript config used by `npm run lint`
```

## Testing status

`npm run lint` (BrighterScript `bsc`) compiles the channel with no diagnostics, which catches syntax errors, reserved
words, missing functions and wrong script references, but not runtime behaviour. The server side of the integration
(platform `roku`, link-code sign-in with Roku headers, `decide()` against Roku device profiles) is covered by
`server/test/roku.test.ts`. Everything that needs a device (layout, focus, playback, SSDP, dialogs) must be tried on a
Roku — in particular the newer parts: theming of server colours, the TimeGrid guide (its colour fields differ between
Roku OS versions and are set only when present), audio playback and lyrics sync, the photo viewer, Discover requests
and the language switch.
