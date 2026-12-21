# Roadmap

What's left for Vibe to be a complete Emby alternative with no licence, checked against the code and Emby's own
Premiere feature matrix in December 2026. **✅ = done**, 🧪 = built, not released yet, 🗺️ = planned.
Size: S = days, M = 1–3 weeks, L = a month or more.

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
11. ✅ Jellyfin apps (stages 1–5): Jellyfin for Android TV, Android, iPhone/iPad and Swiftfin, and Jellyfin's website, with films, TV, collections, music, Live TV, skip intro, scrub previews and AC-3/E-AC-3 passthrough. Device checks: see `docs/JELLYFIN-APPS-CHECKLIST.md` (Infuse, Findroid and Streamyfin are "should work" until checked there). Still not covered: TrueHD passthrough when a remux becomes a transcode (no target app lists it for HLS); Emby apps; SyncPlay, "Play on" and downloads in the Jellyfin apps; Jellyfin for Android's external-player option; Jellyfin's admin pages are read-only stand-ins. (L)
12. **Apple Watch** remote and music controls. (M)
13. **Alexa / Google Home:** needs a hosted skill and account linking; Home Assistant covers voice control until then. (M)
