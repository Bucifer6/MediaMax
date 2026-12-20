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

**Clients:** Fire TV, Tizen, webOS, Roku, Xbox · desktop app with mpv · home-screen widgets, Siri/Shortcuts, dynamic Top Shelf ·
Sonos/Alexa · Vision Pro.

**Admin:** ✅ backup/restore · Prometheus metrics · storage maintenance (auto-delete watched recordings and podcasts) ·
database optimise · notification agents (Discord ✅ via plugin; Telegram, email and push next).

**Integrations:** API keys · \*arr "Connect" rescans and Bazarr · Simkl/AniList scrobbling · Discord rich presence.

## Where Vibe is weaker today (honest list, December 2026)
Checked against the code and against Emby's own Premiere feature matrix, since Vibe is pitched as an Emby alternative
without a licence.
- **Apps in the stores.** The iOS, Android, Apple TV, Android TV, Fire TV, Samsung and LG apps are built, but none is in
  a store yet (iOS is in TestFlight). This is the biggest gap for someone moving from Emby.
- **Third-party clients.** There is no Emby/Jellyfin-compatible API, so Infuse, Swiftfin and Emby for Kodi can't
  connect (music apps can, over Subsonic).
- **Desktop / HTPC player** (mpv-class) and an **Xbox** app don't exist. The Roku channel has not run on a real Roku.
- **Remote access without port forwarding**: UPnP and TV link codes only, no relay like Emby Connect.
- **Photos** are a flat scan: no photo dates (EXIF), albums, timeline or slideshow.
- **Missing Emby Premiere extras**: camera upload, Folder Sync, scheduled pre-converted copies, Alexa / Google Home
  skills, LDAP (OIDC single sign-on instead) and an Apple Watch app.
- **No music-video library type**, and no ebook / comics reader.
- **Parental controls** are a rating limit and hide-unrated only: no tag blocking or viewing schedules.
