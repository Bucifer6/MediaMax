<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branding/vibe/wordmark-tagline-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="branding/vibe/wordmark-tagline-light.svg">
  <img alt="Vibe: your media, your vibe." src="branding/vibe/wordmark-tagline-light.svg" width="460">
</picture>

**Your own home cinema: one self-hosted server for movies, TV, music, audiobooks, podcasts, photos and live TV from your own tuners and TV sources, with apps that wear *your* brand.**

[![Built with Claude Code](https://img.shields.io/badge/Built%20with-Claude%20Code-D97757?logo=anthropic&logoColor=white)](https://claude.com/claude-code)
[![License: MIT](https://img.shields.io/badge/License-MIT-2362FA.svg)](LICENSE)
[![CI](https://github.com/Bucifer6/MediaMax/actions/workflows/ci.yml/badge.svg)](https://github.com/Bucifer6/MediaMax/actions/workflows/ci.yml)
[![Native apps](https://github.com/Bucifer6/MediaMax/actions/workflows/apps.yml/badge.svg)](https://github.com/Bucifer6/MediaMax/actions/workflows/apps.yml)

[Features](#features) · [Screenshots](#screenshots) · [Themes](#themes) · [Install](#install) · [Apps](#apps) · [Docs](#documentation) · [Built with Claude Code](#built-with-claude-code)

![Vibe home screen](docs/screenshots/home.jpg)

</div>

**Vibe** is the feeling of watching and listening together at home: your films, shows, music and photos on hardware
you own, presented like a premium streaming service. The logo is a disc (a screen, a lens and a record at once) with a
V cut through it, in a sunset-to-evening gradient; the interface stays quiet so the artwork supplies the colour.

> [!NOTE]
> **Renamed to Vibe.** The product was called MediaMax, then Kinora. Servers now use Vibe names throughout: `vibe.exe` /
> `vibe`, the `Vibe` Windows task and registry key, the `vibe` systemd unit and user, `%ProgramData%\Vibe`,
> `/var/lib/vibe`, `vibe.db` and `VIBE_*` environment variables. Upgrading moves an existing install over (the
> `KINORA_*` / `MEDIAMAX_*` variables keep working). Kept for the apps already installed on phones and TVs: the
> `X-Kinora-*` / `X-MediaMax-*` headers, the app URL schemes
> (`kinora://`, `mediamax://`), package names (`@mediamax/*`), app bundle ids (`uk.burdujeni82.kinora`) and this
> GitHub repository. The Docker image is now `ghcr.io/bucifer6/vibe` (`…/kinora` is still published with the same
> tags), and the deploy kit installs to `/opt/vibe` (an existing `/opt/kinora` is kept). Existing installs, apps and
> links keep working without changes.

For the exact names you will still see in file paths, service tools and integrations, see
[Rebranding and compatibility names](docs/REBRANDING.md). Do not rename an existing data folder or database by hand.

Vibe plays the media you own, from films and series to your **music collection** with a beat-matching **DJ mode** and an optional **AI DJ**, plus **photos**, audiobooks and podcasts, with the polish of a premium streaming service. It has 26 **themes**, built-in **requests** and **profiles**, **live TV and DVR** from your own tuners, **Home Assistant** and **Play to** support, and a **one-command secure deployment** that fits next to the reverse proxy you already run. Every client (web, iOS, Android, Apple TV, Android TV, Fire TV, Samsung and LG TVs) takes its logo, colours, fonts, home layout and features from your server, applied live with no app rebuild.

### An Emby alternative with no licence

Vibe covers what Emby keeps behind its paid **Emby Premiere** licence, free and with no per-device unlocks or playback
time limits: hardware transcoding and HDR tone mapping, Live TV and DVR, offline and converted downloads, intro and
credits skip, cinema intros, theme songs, lyrics, webhooks, backup and restore, per-user stream limits and CarPlay /
Android Auto. Moving over is one import: users, watch history, resume points, favourites and playlists come across from
Emby (or Jellyfin and Plex). The [feature matrix](docs/FEATURES.md) marks every Premiere-only Emby feature, and the
[roadmap](docs/ROADMAP.md#closing-the-gaps-order-of-work) lists honestly what Vibe doesn't do
yet. Vibe is an independent project, not affiliated with or endorsed by Emby.

> [!NOTE]
> **This entire project, from the server and web app to the mobile and TV apps, deployment kit, docs and tests, was designed and written by [Claude Code](https://claude.com/claude-code)**, Anthropic's agentic coding tool, working from a short brief. See [Built with Claude Code](#built-with-claude-code).

---

## Features

<table>
<tr><td width="50%" valign="top">

**🎬 Libraries & playback**
- Movies, TV, music, audiobooks, podcasts, photos, home videos
- Local NFO/artwork, TMDB, plus TheTVDB, fanart.tv, TheAudioDB, Audnexus, MusicBrainz and more ([docs/METADATA.md](docs/METADATA.md))
- Direct play, remux or transcode per device, with on-demand HLS and instant seeking
- **Hardware transcoding** (VA-API, QSV, NVENC, AMF, VideoToolbox, V4L2, Rockchip) with one-click detection and test transcodes
- **Automatic quality**: bandwidth probe at start, adaptive multi-rendition transcodes and seamless direct-play ↔ transcode switching ([docs/PLAYBACK.md](docs/PLAYBACK.md))
- Our own subtitle renderer in every player (SRT/WebVTT, ASS with libass and embedded fonts, PGS), with styling and sync
- Skip intro, credits, recaps and ad breaks; editions and extras; cinema mode; watch-together rooms
- **Trickplay** scrub previews on the web, Samsung/LG TVs, phones, Android TV and Apple TV, offline too
- OpenSubtitles search, picture-in-picture, stats overlay that explains every playback decision

</td><td width="50%" valign="top">

**🌈 Picture & sound**
- HDR10, HDR10+, HLG and **Dolby Vision** detection (profile, level, fallback layer) with badges ([docs/HDR.md](docs/HDR.md))
- **Real Dolby Vision** through a remux that keeps the Dolby Vision signalling, for devices that decode it (LG TVs, Safari and other Dolby Vision browsers, Android, Apple TV); the HDR10/HLG base layer or a natural SDR tone-map for everything else
- Dolby Atmos, DTS:X and DTS-HD MA detection; passthrough to your receiver when the device can take it, and **smart fallbacks** when it can't (DTS core by stream copy, E-AC-3 5.1 for soundbars, a clear stereo downmix) ([docs/AUDIO.md](docs/AUDIO.md))
- Night mode, dialogue boost, loudness normalisation and per-device lip-sync

</td></tr>
<tr><td valign="top">

**📺 Live TV & tuners**
- **HDHomeRun**, **TVHeadend, SAT>IP and Enigma2** receivers, limited to the device's tuner count ([docs/TUNERS.md](docs/TUNERS.md))
- M3U playlists and Xtream-compatible portals from a TV provider you subscribe to, with on-demand titles as real libraries
- TV guide from XMLTV, Schedules Direct, HDHomeRun and community guides, with **fuzzy channel matching** and a review page ([docs/EPG.md](docs/EPG.md))
- Catch-up and timeshift, plus tuner sharing (one upstream connection per channel)
- **Multiview**: up to four channels at once
- DVR with series rules, priorities, conflict detection and comskip ad markers

</td><td valign="top">

**🎧 Music, lyrics & DJ**
- Gapless playback, crossfade, ReplayGain, song and artist radio
- **MusicBrainz**: Picard tags, multi-artist credits, discographies with missing albums, AcoustID "identify by sound"
- **Lyrics & karaoke**: word-by-word highlighting, a lyrics editor, instant vocal removal and AI vocal separation (the onnxruntime-web runtime is downloaded on first use and checked against its SHA-512 hash) ([docs/KARAOKE.md](docs/KARAOKE.md))
- **Visualisers** in the full-screen player and a music screensaver on TVs
- **DJ mode**: BPM, key, energy and phrase analysis; harmonic mixes that change track on phrase boundaries with beat-matched EQ bass swaps, filter fades and echo-outs, tempo-matched with key lock
- **AI DJ**: ask in plain words ("chilled 90s house, 1 hour"); a voice host talks between songs. Free by default; can use local models (Ollama) or free and cheap hosted APIs
- Last.fm and ListenBrainz scrobbling, Subsonic/OpenSubsonic API for Symfonium, Feishin, Sonos and more
- **CarPlay and Android Auto**: ±15/30 s skips for audiobooks, podcasts and long mixes, a speed button, and voice commands

</td></tr>
<tr><td valign="top">

**🙋 Requests, discovery & profiles**
- **Built-in requests** (Overseerr/Jellyseerr-style) into Radarr, Sonarr, Lidarr and Readarr: per-user permissions per kind, quotas, auto-approve, request managers, edit-before-approve, comments and notifications
- **Issues**: report video, audio or subtitle problems; admins reply and resolve
- Recommended for you, Because you watched, Top 10, trailer previews, upcoming-episodes calendar, My List, per-user "Wrapped"
- **Profiles** ("Who's watching?") with PINs and **kids mode** (rating limit, kids theme, no requests)
- **Help Centre** built into every server, with search and keyboard shortcuts ([docs/HELP.md](docs/HELP.md))

</td><td valign="top">

**📡 Play to & smart home**
- **Play to** DLNA/UPnP TVs and receivers, **Kodi** and **Sonos** from the server, alongside Chromecast and **AirPlay**, in one cast menu
- **Home Assistant** over MQTT discovery: now-playing sensors per device, "someone is watching", streams and bandwidth, plus a webhook preset and a REST sensor ([docs/HOME_ASSISTANT.md](docs/HOME_ASSISTANT.md))
- **NAS disk spin-down**: background work waits for a maintenance window or a disk that is already awake ([docs/INSTALL.md](docs/INSTALL.md#nas--disk-spin-down))
- **TV remote keys** on Samsung, LG and Android TV: media keys, channel ±, digits, colour keys, Info and Guide

</td></tr>
<tr><td valign="top">

**🔐 Network & security**
- **No reverse proxy by default**: Vibe drops in behind the Nginx, Traefik, Caddy or tunnel you already run. Choose *Direct*, *Behind my reverse proxy* or **built-in HTTPS** (Caddy, bundled in the Docker image; free certificate) on the admin **Network** page ([docs/DEPLOY.md](docs/DEPLOY.md#network--https-admin--network))
- **Security dashboard**: sign-in attempts, proxy traffic, HTTPS certificate, and CrowdSec/fail2ban bans with one-click unban
- Two-factor sign-in, invite links, single sign-on (OIDC), API keys, per-user stream limits, home-network-only accounts
- Hardened by an audit: content security policy, SSRF-safe fetching with DNS pinning, sessions revoked on password change, remote-streaming rules on every media endpoint

</td><td valign="top">

**🧩 Integrations, admin & branding**
- *arr hub (several Radarr/Sonarr/Lidarr/Readarr/Bazarr instances) with a **downloads dashboard** and instant imports
- Trakt, OpenSubtitles, Bazarr, DLNA server, webhooks, notification agents (Discord, Telegram, ntfy, email…), Prometheus metrics
- **Import from Plex, Jellyfin or Emby**: users, watch history, resume points, favourites and playlists ([docs/FEATURES.md](docs/FEATURES.md#migrating-from-emby-jellyfin-or-plex))
- Plugin system, backups and restore, UPnP port mapping, scheduled tasks, activity log
- **Branding studio** and 26 themes; every app re-skins live from the server. The Vibe **brand kit** (logo, app icons, splash and store art) lives in [`branding/vibe`](branding/vibe/README.md)

</td></tr>
</table>

The full feature list is in **[docs/FEATURES.md](docs/FEATURES.md)**.

## Screenshots

All screenshots come from a fictional demo library and are regenerated with `npm run screenshots` (see [Development & testing](#development--testing)).

**Watching**

| | |
|---|---|
| ![Movie details](docs/screenshots/item-movie.jpg) **Movie details**: editions, extras, cast, ratings | ![Show](docs/screenshots/item-show.jpg) **TV shows**: seasons, next up, upcoming episodes |
| ![Player](docs/screenshots/player.jpg) **Player**: skip markers, subtitles, audio and quality menus | ![Dolby Vision in the player](docs/screenshots/player-hdr.jpg) **Stats for nerds**: a Dolby Vision 8.1 film with E-AC-3 5.1, and why this browser gets a tone-mapped transcode |
| ![Trickplay](docs/screenshots/trickplay.jpg) **Trickplay**: a preview of every point on the seek bar | ![Play to](docs/screenshots/play-to.jpg) **Play to** Kodi, DLNA TVs and Sonos from the player |
| ![TV guide](docs/screenshots/livetv-guide.jpg) **TV guide** with catch-up and one-click recording | ![Multiview](docs/screenshots/multiview.jpg) **Multiview**: four live channels at once |
| ![Calendar](docs/screenshots/calendar.jpg) **Calendar** of new and upcoming episodes | ![My List](docs/screenshots/my-list.jpg) **My List** |

**Music & DJ**

| | |
|---|---|
| ![Music](docs/screenshots/music.jpg) **Music** with gapless playback and radio | ![Lyrics](docs/screenshots/lyrics.jpg) **Lyrics** highlighted word by word, with karaoke controls |
| ![Visualiser](docs/screenshots/visualiser.jpg) **Visualisers**: cover ring, bars, waveform, starfield, ambient | ![AI DJ](docs/screenshots/dj-ask.jpg) **AI DJ**: describe the mix, the host does the rest |
| ![DJ booth](docs/screenshots/dj.jpg) **DJ mode**: beat-matched two-deck mixing, mid bass swap | ![DJ set list](docs/screenshots/dj-mix.jpg) **The set list**: each transition's style, phrase and tempo change |

**Requests & household**

| | |
|---|---|
| ![Who's watching?](docs/screenshots/profiles.jpg) **Profiles** with PINs and a kids profile | ![Discover](docs/screenshots/discover.jpg) **Discover**: request what isn't in the library yet |
| ![Requests](docs/screenshots/requests.jpg) **Requests** waiting for approval | ![Issues](docs/screenshots/issues.jpg) **Issues**: viewers report problems, admins reply and resolve |
| ![Help Centre](docs/screenshots/help.jpg) **Help Centre**, built into every server | ![Downloads](docs/screenshots/admin-downloads.jpg) **Downloads**: Radarr and Sonarr queues, upcoming and missing |

**Running the server**

| | |
|---|---|
| ![Admin](docs/screenshots/admin-dashboard.jpg) **Admin dashboard**: live sessions, stats, tasks | ![Network](docs/screenshots/admin-network.jpg) **Network**: Direct by default, your own proxy, or built-in HTTPS |
| ![Security](docs/screenshots/admin-security.jpg) **Security**: sign-ins, CrowdSec, fail2ban, proxy and certificate | ![Smart home](docs/screenshots/admin-smarthome.jpg) **Smart home**: Home Assistant over MQTT |
| ![Storage](docs/screenshots/admin-storage.jpg) **Storage**: let NAS disks sleep | ![Guide matching](docs/screenshots/guide-matching.jpg) **Guide matching**: every channel matched to the guide, with confidence |
| ![Branding studio](docs/screenshots/branding-studio.jpg) **Branding studio**: live preview, every app re-skins | ![Starter looks](docs/screenshots/starter-looks.jpg) **Starter looks**: one click to a whole new feel |

<p align="center">
  <img src="docs/screenshots/mobile-home.jpg" alt="Phone" height="420">
  &nbsp;&nbsp;
  <img src="docs/screenshots/tv-mode.jpg" alt="TV mode" height="420">
  <br><em>On a phone, and on a TV with remote-control navigation</em>
</p>

## Themes

26 built-in themes, each with its own colours, font, card shape and hero style, and every one meets **WCAG AA contrast**. New servers start on the **Vibe** theme (graphite surfaces with the brand's rose and violet, Outfit for display and Figtree for text); admins pick the default, can let people choose their own, or design new ones in the Branding Studio. **Starter looks** (Home Cinema, Family & Kids, Music Lover, Live TV & IPTV, Minimal, Easy to See) set the theme, home rows and features in one click.

![Theme gallery](docs/screenshots/themes-grid.jpg)

<details>
<summary>All 26 themes</summary>

| Dark | | | Light & special |
|---|---|---|---|
| **Vibe** (default) | | | **Vibe Light** |
| Midnight | Cinema Gold | Oceanic | Daylight |
| Crimson | Emerald | Pure OLED | Paper White |
| Synthwave | Nordic Frost | Velvet Night | Sakura |
| Sunset Boulevard | Forest Cabin | Retro Arcade | Fresh Mint |
| Film Noir | Aurora | Espresso | Playground (Kids) |
| Slate Pro | Stadium (Sports) | Festive | High Contrast (accessibility) |

</details>

## Install

FFmpeg is included in every option except macOS (one `brew install ffmpeg`). Then open `http://<server>:8484` and follow the setup wizard.

| Platform | How |
|---|---|
| **Linux server, secure & public** | `curl -fsSL https://raw.githubusercontent.com/Bucifer6/MediaMax/main/deploy/install.sh \| sudo bash` sets up Docker, **CrowdSec** and/or **fail2ban**, your media folders read-only, hardware transcoding and hardened defaults. It installs **no reverse proxy by default** (`--proxy none`), so it fits behind the one you already run; add `--proxy caddy` or `--proxy nginx` for HTTPS with a free certificate, `--proxy tunnel` for Cloudflare Tunnel, or `--builtin-https` to turn on Vibe's own HTTPS later from **Admin → Network**. See [docs/DEPLOY.md](docs/DEPLOY.md) |
| **Docker** (amd64, arm64) | `docker run -d -p 8484:8484 -v "$PWD/config:/config" -v "$PWD/recordings:/recordings" -v /path/to/media:/media:ro ghcr.io/bucifer6/vibe` |
| **NAS**: Synology, QNAP, Unraid, TrueNAS SCALE, OpenMediaVault | ready-made templates in [`nas/`](nas) |
| **Windows** x64 | `vibe-<version>-windows-x64-setup.exe` from [Releases](https://github.com/Bucifer6/MediaMax/releases/latest): a setup wizard that runs Vibe as a tray app or as a background service (a portable zip is there too). A second Windows PC at home can help convert films: `vibe-worker-<version>-windows-x64-setup.exe` ([how](docs/INSTALL.md#vibe-worker-another-windows-pc)) |
| **Linux** x64 / arm64 | `vibe-<version>-linux-<arch>.tar.gz`: run `./vibe`, or install the included systemd unit |
| **macOS** 13+ (Apple Silicon or Intel) | `vibe-<version>-macos-<arch>.tar.gz`: `brew install ffmpeg`, then `./install.sh` runs Vibe in the background whenever you're signed in. New Mac downloads are paused: the latest is in [1.0.56](https://github.com/Bucifer6/MediaMax/releases/tag/v1.0.56) |

Step-by-step guides, hardware transcoding, upgrades and backups are in **[docs/INSTALL.md](docs/INSTALL.md)**. Optional free add-ons for the AI DJ (Ollama, Kokoro, Piper) are covered there too.

<details>
<summary><b>From source</b></summary>

Requires **Node.js 22.5+** and **FFmpeg 5.0+** on the PATH.

```bash
npm install
```
```bash
npm run build
```
```bash
npm start
```

The server listens on port **8484** and serves the web app and API. For development, run `npm run dev:server` and `npm run dev:web`.

</details>

<details>
<summary><b>Configuration (environment variables)</b></summary>

| Variable | Default | Purpose |
|---|---|---|
| `VIBE_PORT` | `8484` | HTTP port |
| `VIBE_HOST` | `0.0.0.0` | Address to listen on (`127.0.0.1` behind a local reverse proxy) |
| `VIBE_WORKER_SEARCH` | on | `0` closes UDP 8484, by which computers that are to help with converting find this server on the home network |
| `VIBE_DATA` | `./data` ([binaries and Docker](docs/INSTALL.md#where-your-data-lives-and-backups) differ) | Database, caches, branding assets, logs |
| `VIBE_TRANSCODE_DIR` | `$DATA/transcodes` | HLS segment scratch space (a RAM disk is ideal) |
| `VIBE_RECORDINGS` | `$DATA/recordings` | DVR output folder |
| `VIBE_FFMPEG` / `VIBE_FFPROBE` | bundled, else on the PATH | Custom binaries, FFmpeg 5.0 or newer (e.g. jellyfin-ffmpeg) |
| `VIBE_PIPER` / `VIBE_WHISPER` / `VIBE_COMSKIP` | `piper` / the downloaded whisper.cpp, else `whisper-cli` / `comskip` on the PATH | Helper programs for the Piper voice, automatic subtitles and DVR ad detection. Only settable here: admin pages can't choose a program for the server to run |
| `VIBE_HWACCEL` | `none` | Initial hardware accelerator |
| `VIBE_TRUSTED_PROXIES` | loopback + private ranges | Proxies whose `X-Forwarded-*` headers are trusted |
| `TMDB_API_KEY` | | Online metadata (also settable in the admin UI) |
| `OPENSUBTITLES_API_KEY`, `SUBSRO_API_KEY`, `TRAKT_CLIENT_ID` / `TRAKT_CLIENT_SECRET`, `LASTFM_API_KEY` / `LASTFM_SECRET`, `ACOUSTID_API_KEY` | | Initial integration keys (the admin UI can set them too) |
| `VIBE_WEB_DIR` / `VIBE_HELP_DIR` | bundled | Serve the web app / Help Centre articles from another folder |
| `VIBE_ALLOW_PRIVATE_URLS` | unset | `1` lets podcast feeds and other user-supplied URLs point at LAN addresses |
| `VIBE_CADDY` | bundled in the Docker image | Caddy binary for **built-in HTTPS** (Admin → Network) |
| `VIBE_ORT_DIR` | downloaded on first use | A local copy of onnxruntime-web for AI vocal separation on air-gapped servers |
| `VIBE_LOG_LEVEL` | `info` | `debug` for verbose logs |

More, including the security dashboard and integration variables, is in [docs/INSTALL.md](docs/INSTALL.md) and [docs/DEPLOY.md](docs/DEPLOY.md).

Every `VIBE_*` variable also works under its former `KINORA_*` and original `MEDIAMAX_*` names (Vibe was called
Kinora and MediaMax before), so existing configurations keep working; when more than one is set, the `VIBE_*` value wins.

</details>

## Apps

| Client | Status |
|---|---|
| **Web** (any browser) | ✅ Served by the server; responsive down to phones |
| **Samsung (Tizen), LG (webOS) & Hisense (VIDAA)** | ✅ Wrapper apps in [`tv/`](tv) that load the web app in TV mode (VIDAA: 🧪 hosted web app, not yet tested on a set): D-pad navigation, remote keys, and Vibe's own hls.js/MSE player and subtitle renderer instead of the TV's ([tv/README.md](tv/README.md)) |
| **iOS / iPadOS, Android** | 🧪 Built from [`apps/mobile`](apps/mobile) with Expo. Compiled in CI ([Native apps](https://github.com/Bucifer6/MediaMax/actions/workflows/apps.yml)). The iPhone / iPad app will be on the App Store; store release of a white-label build needs your own developer accounts |
| **Apple TV, Android TV, Fire TV** | 🧪 Same codebase, TV builds compiled in CI; installable Android TV/Fire TV APKs are produced for every pull request that changes the apps, and on `main` |
| **Roku** | 🧪 Native BrightScript/SceneGraph channel in [`apps/roku`](apps/roku): link-code sign-in, profiles, home rows, libraries, search, Live TV, direct play / HLS with a device profile read from the Roku at runtime. Passes BrighterScript's static checks; not yet run on a Roku ([apps/roku/README.md](apps/roku/README.md)) |
| **CarPlay, Android Auto** | 🧪 Native module in the mobile app: browse, search, ±15/30 s for audiobooks, podcasts and long mixes, speed, Assistant voice commands, opt-in Siri "Play … in Vibe"; CarPlay needs Apple's audio entitlement |
| **Subsonic apps, DLNA players** | ✅ Through the built-in Subsonic API and DLNA server |

🧪 means it compiles and is ready for device testing and store submission; it hasn't been through store review yet. Debug-signed Android APKs can be downloaded from the latest [Native apps](https://github.com/Bucifer6/MediaMax/actions/workflows/apps.yml) run. White-labelling (your own name, icon and colours in the store) is one command; see [apps/mobile/README.md](apps/mobile/README.md).

## Documentation

| | |
|---|---|
| **Help Centre** | Built into every server: open **Help** in the sidebar (`/help`). Articles live in [`server/help`](server/help); see [docs/HELP.md](docs/HELP.md) to edit them |
| [docs/INSTALL.md](docs/INSTALL.md) | Install on Docker, NAS, Windows and Linux; NAS disk spin-down; upgrades, backups, hardware transcoding; Play to devices |
| [docs/DEPLOY.md](docs/DEPLOY.md) | One-command secure deployment and the admin **Network** page: no proxy by default, Caddy/Nginx, your own proxy, built-in HTTPS, CrowdSec, fail2ban, Cloudflare Tunnel, Tailscale |
| [docs/FEATURES.md](docs/FEATURES.md) | The full feature list, and importing from Plex, Jellyfin or Emby |
| [docs/PLAYBACK.md](docs/PLAYBACK.md) | Subtitles (formats, styling, sync) and automatic quality (bandwidth detection, adaptive streaming) |
| [docs/HDR.md](docs/HDR.md) | HDR10, HDR10+, HLG and Dolby Vision: detection, per-device decisions, real Dolby Vision over HLS |
| [docs/AUDIO.md](docs/AUDIO.md) | Dolby Atmos, DTS:X, passthrough, fallbacks, downmix, night mode, dialogue boost, lip-sync |
| [docs/KARAOKE.md](docs/KARAOKE.md) | Lyrics, word-by-word karaoke, AI vocal separation and visualisers |
| [docs/TUNERS.md](docs/TUNERS.md) | HDHomeRun, TVHeadend, SAT>IP and Enigma2 tuners |
| [docs/EPG.md](docs/EPG.md) | TV guide sources and channel matching |
| [docs/METADATA.md](docs/METADATA.md) | TMDB and the built-in metadata providers (TheTVDB, fanart.tv, MusicBrainz…) |
| [docs/HOME_ASSISTANT.md](docs/HOME_ASSISTANT.md) | Home Assistant: MQTT discovery sensors, webhook preset, REST now-playing, automation YAML |
| [docs/API.md](docs/API.md) | REST and WebSocket API reference |
| [docs/PLUGINS.md](docs/PLUGINS.md) | Writing plugins; examples in [`plugins/examples`](plugins/examples) |
| [docs/ROADMAP.md](docs/ROADMAP.md) | What's next |
| [apps/mobile/README.md](apps/mobile/README.md) | Building the phone, tablet, TV and car apps |
| [tv/README.md](tv/README.md) | The Samsung and LG TV apps |
| [apps/roku/README.md](apps/roku/README.md) | The Roku channel: build, sideload, debug, package |
| [branding/vibe/README.md](branding/vibe/README.md) | The Vibe brand kit: logo, colours, app icons and store art |

<details>
<summary><b>Live TV sources</b></summary>

Go to **Admin → Live TV sources → Add source** and pick the kind of source:

- **HDHomeRun**, **SAT>IP**, **TVHeadend** and **Enigma2** tuners and receivers on your network (HDHomeRun and SAT>IP devices can be discovered automatically), limited to each device's tuner count ([docs/TUNERS.md](docs/TUNERS.md)).
- **M3U playlist** (`url-tvg`, `tvg-*`, `catchup-source`) or an **Xtream-compatible portal** for a TV service you subscribe to: enter the URL and your account details, and press **Test** to see the account status and channel counts.

On save, Vibe imports the channels and categories and loads the source's guide (add more guide sources, and check how channels were matched, under **Admin → TV guide**). It streams through the server so your account details stay private, shares one upstream connection per channel, warns before you go over the source's connection limit, and turns on **catch-up** for channels that support it. Where a provider's portal includes on-demand titles, they appear as their own libraries.

Only add sources you are entitled to watch.

</details>

<details>
<summary><b>Profiles ("Who's watching?")</b></summary>

Give everyone in the household their own profile under one account, Netflix / Plex Home style. Each profile has its own watch progress, history, Continue Watching, Next Up, My List, ratings, recommendations, subtitle/audio and theme settings.

1. Sign in as the account owner and open **Settings → Profiles → Add profile**. Pick a built-in avatar (or upload a picture), a colour and a name. Optionally set a 4–8 digit **PIN**, a **maturity rating limit**, which **libraries** it sees, an audio/subtitle language, and whether it may use Live TV and downloads.
2. Turn on **Kids profile** for children: it starts with a rating limit (PG by default), hides unrated titles, uses the playful kids theme, has no Discover/requests and no Live TV (unless the admin allows it). Leaving a kids profile for the owner's asks for the owner's PIN when one is set.
3. From now on every device shows **Who's watching?** after signing in (big tiles; arrow keys / D-pad work in TV mode). Switch any time from the avatar menu → **Switch profile** (Settings → Switch profile in the phone/TV apps).

Profiles never have more access than their owner: library access is the owner's subset, the stricter rating limit wins, and the owner's stream limit is shared by the whole account. Profile sessions can't open the admin dashboard, change the account password/2FA/API keys, link devices or manage profiles, even if the owner is an admin. Requests inherit the owner's permissions and count toward the owner's quota unless an admin gives the profile its own (Admin → Users shows profiles nested under their owner; **Profile settings** there sets the per-account limit, default 6, and the kids defaults).

</details>

<details>
<summary><b>Branding your server</b></summary>

**Admin → Branding studio** controls everything the apps show:

- server name, tagline, login message, footer and support link;
- logo, wide logo, favicon, app icon, splash and login background (until you upload your own, the Vibe logo from [`branding/vibe/`](branding/vibe/README.md) is used);
- themes, starter looks, and your own themes (13 colour tokens, radius, font, poster shape, card size, hero style);
- the home screen rows and their order;
- feature toggles that hide areas in every app;
- custom CSS.

Every connected app receives a `branding.updated` event and re-themes instantly.

</details>

<details>
<summary><b>Use your favourite music apps (Subsonic)</b></summary>

Vibe speaks the **Subsonic / OpenSubsonic API** at `http://<server>:8484/rest`. Players such as Symfonium, Feishin, play:Sub, Amperfy, Substreamer and Sonos bridges can browse, search, stream (with transcoding and ReplayGain), star, scrobble, edit playlists and show synced lyrics. Sign in with your Vibe username and password, or with an API key if you use two-factor sign-in.

</details>

<details>
<summary><b>Security notes</b></summary>

- Use the [deploy kit](docs/DEPLOY.md), your own reverse proxy (pick *Behind my reverse proxy* in **Admin → Network** so only your proxy's `X-Forwarded-For` is believed) or **built-in HTTPS**, and set **Public URL** in settings.
- Failed sign-ins are written to a security log that fail2ban and CrowdSec read. Accounts lock for 15 minutes after 5 failures, whatever the client IP.
- Administrators always need a password; passwordless profiles are for non-admin, non-SSO accounts only.
- Content from live TV playlists and podcast feeds is treated as untrusted: only network URLs are accepted, images must be raster images, and user-added feeds can't reach private addresses.
- API keys for AI and integration services are write-only in the admin UI.
- The web app ships a content security policy; server-side fetches of user-supplied URLs pin the address they checked, so DNS rebinding can't reach your LAN; changing your password signs out your other devices; "allow remote streaming" off is enforced on every media endpoint.
- Play to streams use signed, per-item links that only work from your local network while playback runs.

</details>

## Repository layout

```
shared/        API contract (TypeScript types used by every client)
server/        Vibe server (Fastify, node:sqlite, FFmpeg)
web/           Web app and admin dashboard (React + Vite)
apps/mobile/   iOS, Android, Apple TV, Android TV and Fire TV apps (Expo / React Native) + CarPlay/Android Auto
apps/roku/     Roku channel (BrightScript + SceneGraph)
tv/            Samsung Tizen, LG webOS and Hisense VIDAA wrapper apps
deploy/        One-command installer, Caddy/Nginx, CrowdSec and fail2ban configs
nas/           Templates for Synology, QNAP, Unraid, TrueNAS SCALE and OpenMediaVault
packaging/     Files shipped in the Windows and Linux release archives, and the Windows installer (packaging/windows-installer)
plugins/       Plugin SDK and examples
scripts/       Release packaging, end-to-end smoke test and user journeys, screenshot generator
branding/      The Vibe brand kit (logo, icons, splash and store art)
docs/          Install, deploy, API, features, playback, HDR, audio, tuners, plugins
```

## Development & testing

```bash
npm test
```

That runs the server unit tests: parsing, playback decisions, live TV/XMLTV, DSP for DJ mode, recommendations, security, and more; `npm test -w web` runs the web app's tests. CI also builds the web app, type-checks and compiles the native apps, builds the Docker image and a standalone binary, and runs a browser smoke test over every page (`node scripts/e2e-smoke.cjs`). `node scripts/e2e-journeys.mjs` walks through what people actually do (first run, admin, viewer, TV remote, phone, kids profile, errors) in a real browser against a real server, with local stand-ins for TMDB, Radarr, Sonarr, ListenBrainz and a live TV source.

To refresh the screenshots above:

```bash
npm run screenshots
```

It generates fictional demo media and artwork (including a Dolby Vision film and word-timed lyrics), boots a throwaway server against local mocks (live TV source, TMDB, Radarr/Sonarr, an MQTT broker, Kodi and DLNA devices), and captures every screen. It needs FFmpeg with libx265 and Playwright's Chromium; no internet connection is required.

## Built with Claude Code

Vibe was built end to end by **[Claude Code](https://claude.com/claude-code)**, Anthropic's agentic coding tool. It started from a short brief: *"build a self-hosted media server for your own films, shows, music and photos, with apps for phones and TVs, all customisable from the server."*

Claude Code designed the architecture and wrote the server, web app, mobile, TV and car apps, deployment kit, tests and documentation. It worked through the usual engineering loop: building features, running unit tests, end-to-end browser tests and real tools (FFmpeg, CrowdSec, fail2ban, Caddy, Nginx), reading CI logs and fixing what failed. For larger pieces it ran several agents in parallel, each on a separate part of the codebase. Every change went through pull requests with CI before merging.

The project's owner steered the direction with feature requests; the code is Claude Code's.

## License

Vibe is open source under the [MIT License](LICENSE). You're free to use, modify and redistribute it, including publishing your own branded builds of the apps, as long as the licence notice is kept.

Third-party services you connect (TMDB, Trakt, Last.fm, OpenSubtitles, TV providers, Schedules Direct, AI providers) have their own terms; make sure your use of them complies. FFmpeg is used as a separate program and is licensed under the LGPL/GPL. Bundled and downloadable third-party components (onnxruntime-web, the optional HT-Demucs and Beat This! models) and code adapted from OpenDJ are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

<div align="center"><sub>Made with <a href="https://claude.com/claude-code">Claude Code</a></sub></div>
