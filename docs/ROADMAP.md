# Roadmap

This is a gap analysis against Plex/Plexamp, Jellyfin, Emby and the specialist apps people pair with them:
Channels DVR, TiviMate, Audiobookshelf, Navidrome, Infuse and Kodi. It was researched in November 2026.
**✅ = done**, ⏳ = in progress, the rest are planned. Size: S = days, M = 1–3 weeks, L = a month or more.

## Must-have before launch
1. ⏳ **Better native playback.** Use an mpv/VLCKit-class engine in the apps, *or* add a Jellyfin-compatible API so Infuse, Swiftfin
   and Kodi can connect. Add frame-rate/range matching and Dolby Vision profile awareness on TV apps. (L)
2. ✅ (UPnP + status; relay later) **Easy remote access**: UPnP/NAT-PMP port mapping, a reachability status and HTTPS guidance. A relay can follow. (S→L)
3. ✅ (Fire TV profile, Tizen + webOS wrappers, web TV mode; Roku later) **Smart-TV reach**: a Fire TV store build, then Samsung Tizen and LG webOS apps built from the web app. Roku comes later. (M–L)
4. ✅ (API) **Subsonic/OpenSubsonic API** so Symfonium, Feishin, Sonos and similar apps work. Plus gapless playback and loudness levelling. (M)
5. ✅ (built; needs device testing + Apple entitlement) **CarPlay & Android Auto**, with offline downloads playable in the car, audiobook/podcast controls, voice search and an in-app car mode. (M)
6. ✅ **Backup & restore** of the database, settings, branding and plugins. (S)
7. ✅ **DVR robustness**: ✅ priorities and tuner-conflict detection, ✅ day/time-slot rules, ✅ repeat skipping,
   ✅ commercial detection (comskip/EDL). Plus ✅ **IPTV multiview** (web; apps next). (M)
8. ⏳ (✅ AniList, ✅ MusicBrainz/Cover Art Archive, ✅ OMDb/IMDb plugins) **Metadata breadth**: TVDB episode orderings, anime (AniList/AniDB), music (MusicBrainz, TheAudioDB, fanart.tv), RT/IMDb
   ratings. Ship these as metadata-provider plugins. (M)
9. ⏳ **Audiobook basics**: sleep timer, ✅ bookmarks, ✅ series, Audnexus metadata, per-book speed. (S/M)
10. ✅ **Security & sharing**: TOTP two-factor, invite links, per-user stream/remote/transcode limits, API keys for integrations. (S)

## By area
**Playback & video:** ✅ HEVC/AV1 transcode output and multichannel passthrough · per-user and remote bandwidth caps ·
✅ remote control of other clients ("play on TV") · ✅ cinema mode (pre-rolls, trailers) · ✅ local extras (trailers, featurettes) ·
✅ user-visible movie editions · subtitle/audio sync offset · ✅ commercial/preview segment types · client-side ASS/PGS rendering.

**Music:** gapless · ReplayGain/loudness · crossfade · artist/album/track radio and mixes, later sonic similarity · music videos ·
public share links · bulk offline sync of albums and playlists · headless player.

**Live TV / DVR / IPTV:** ✅ multiview (web) · ✅ comskip markers · ✅ multiple EPG sources per playlist and a fuzzy EPG mapping UI · virtual
channels built from the library · post-processing (convert) · ✅ Schedules Direct · last-channel recall, number entry, mini guide,
reminders, channel PIN lock.

**Audiobooks & podcasts:** sleep timer, bookmarks with notes · series and order · Audnexus · chapter editor, merge to .m4b ·
smart rewind · podcast retention rules · Podcasting 2.0 chapters and transcripts · ebooks/comics (L).

**Library & metadata:** labels and richer filters/sorts (codec, HDR, audio language) · photo timeline, map, memories ·
person/studio pages · fix-match UI and merge/split versions · ✅ theme songs and backdrop videos.

**Users & sharing:** invite links · TOTP and passkeys · LDAP (plugin) · ✅ per-user concurrent stream limits · watchlist.

**Clients:** see [Client apps](#client-apps) below · home-screen widgets, Siri/Shortcuts, dynamic Top Shelf ·
Sonos/Alexa · Vision Pro.

**Admin:** ✅ backup/restore · Prometheus metrics · storage maintenance (auto-delete watched recordings and podcasts) ·
database optimise · notification agents (Discord ✅ via plugin; Telegram, email and push next).

**Integrations:** API keys · \*arr "Connect" rescans and Bazarr · Simkl/AniList scrobbling · Discord rich presence.

## Client apps

The apps Vibe ships, one per platform. Each takes its branding, theme, home layout and features from the server.
**Not planned:** Xbox and PlayStation apps. On computers, Vibe is the web app in any browser (TV mode with `?tv=1`).

| App | Built from | Today | Still to do before it's in the store | Size |
|---|---|---|---|---|
| **iPhone & iPad** | `apps/mobile` (Expo / React Native) | ✅ Built; in TestFlight (1.0.47). CarPlay and Siri ("Play … in Vibe") included. Store builds leave out plugins, IPTV provider accounts and the playlist import | App Store review: screenshots, privacy labels, a demo server and account for Apple's reviewers, the CarPlay audio entitlement approved for the store build. Then submit | S |
| **Apple TV** | `apps/mobile` (tvOS target) | ✅ Built; CI builds it for the simulator. Top Shelf image, Siri Remote seeking, display matching (tvOS 17+) | A TestFlight build from the Mac (the release script builds iPhone / iPad only today), tvOS screenshots, the same review as the iPhone app | S–M |
| **Android phone & tablet** | `apps/mobile` | ✅ Built; sideloaded APKs on every GitHub release. Android Auto included | Google Play: a signed AAB with the Play upload key, store listing, data-safety form, closed testing with 12 testers for 14 days (new personal accounts), then production | S–M |
| **Android TV** | `apps/mobile` (TV build) | ✅ Built; sideloaded TV APK on every release. Leanback launcher, D-pad, Live TV guide | Google Play for TV: TV screenshots and banner, TV quality review (D-pad everywhere, no touch-only screens) | S |
| **Fire TV Stick** | `apps/mobile` (TV build, Fire TV profile) | ✅ Built; the TV APK installs on Fire TV, with Fire TV remote keys | Amazon Appstore: an Amazon developer account, the TV APK submitted with Fire TV screenshots, Amazon's app testing | S |
| **Samsung TV (Tizen)** | `tv/tizen` wrapper around the server's web app in TV mode | 🧪 Package builds (`node tv/build.mjs`); runs in developer mode on a TV | A Samsung certificate profile, testing on a 2020+ Tizen TV (remote keys, Back to exit, playback of HEVC / HDR via the TV's player), Samsung Seller Office submission with the app id Samsung assigns | M |
| **LG TV (webOS)** | `tv/webos` wrapper around the server's web app in TV mode | 🧪 `.ipk` and a Homebrew Channel manifest on every release; Dolby Vision through Vibe's own player | Testing on webOS 5+ TVs (Magic Remote pointer and D-pad, Back to exit), LG Seller Lounge submission with LG's own app id | M |
| **Roku** | `apps/roku` (native BrightScript / SceneGraph channel) | 🧪 Built: sign-in with a link code, profiles, home rows, libraries, detail pages, music player with lyrics, photos, Live TV with guide, recordings, Discover and requests, device-specific direct play | First run on a real Roku (developer mode sideload), fix what that finds, trick-play thumbnails (BIF), then Roku channel store certification | M |

## Servers

| Platform | Package | Today | Still to do | Size |
|---|---|---|---|---|
| **Windows** | Setup program (`vibe-setup-<v>.exe`), portable zip | ✅ Service, tray app, one-click updates | — | — |
| **Linux** | `vibe-<v>-linux-x64` / `linux-arm64` tarball with a systemd unit; Docker image; `deploy/` kit | ✅ Smoke-tested in CI (binary and systemd unit) | — | — |
| **macOS** | `vibe-<v>-macos-arm64` / `macos-x64` with a launchd agent | 🗺️ Runs only in Docker today | A single-executable build per Mac architecture with a bundled FFmpeg (VideoToolbox), a launchd agent, data in `~/Library/Application Support/Vibe`, a CI smoke test; later signed and notarised with the Developer ID | M |
| **NAS** | Docker image (Synology, QNAP, Unraid, TrueNAS) | ✅ | — | — |

## Closing the gaps (order of work)

1. **macOS server** (above). (M)
2. **Parental controls:** block and allow by tag, and viewing schedules per user. (S)
3. **Music videos** as a library type, linked to the artist and song. (S–M)
4. **Photos:** dates from EXIF, folder albums, a timeline and a slideshow on every app. (M)
5. **Camera upload** from the phone app to a chosen photo library. (M)
6. **LDAP sign-in**, alongside OIDC. (S–M)
7. **Ready-made streaming copies:** scheduled conversions of chosen titles for weak devices and remote viewing. (M)
8. **Folder Sync:** copy chosen titles, converted or not, to a folder or drive. (M)
9. **Books and comics:** EPUB, PDF, CBZ / CBR libraries with a reader on web and phone. (L)
10. **Remote access without port forwarding:** a built-in tunnel option (Tailscale / Cloudflare Tunnel guidance, then a relay). (M–L)
11. **Emby/Jellyfin-compatible API** so Infuse, Swiftfin and Emby for Kodi can connect. (L)
12. **Apple Watch** remote and music controls. (M)
13. **Alexa / Google Home:** needs a hosted skill and account linking; Home Assistant covers voice control until then. (M)

## Where Vibe is weaker today (honest list, December 2026)
Checked against the code and against Emby's own Premiere feature matrix, since Vibe is pitched as an Emby alternative
without a licence.
- **Apps in the stores.** The iOS, Android, Apple TV, Android TV, Fire TV, Samsung and LG apps are built, but none is in
  a store yet (iOS is in TestFlight). This is the biggest gap for someone moving from Emby.
- **Third-party clients.** There is no Emby/Jellyfin-compatible API, so Infuse, Swiftfin and Emby for Kodi can't
  connect (music apps can, over Subsonic).
- **The Roku channel** has not run on a real Roku yet. Xbox and PlayStation apps are not planned.
- **Remote access without port forwarding**: UPnP and TV link codes only, no relay like Emby Connect.
- **Photos** are a flat scan: no photo dates (EXIF), albums, timeline or slideshow.
- **Missing Emby Premiere extras**: camera upload, Folder Sync, scheduled pre-converted copies, Alexa / Google Home
  skills, LDAP (OIDC single sign-on instead) and an Apple Watch app.
- **No music-video library type**, and no ebook / comics reader.
- **Parental controls** are a rating limit and hide-unrated only: no tag blocking or viewing schedules.
