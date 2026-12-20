---
title: Libraries, scanning and folder naming
summary: Add libraries, name folders so titles match correctly, and control scanning.
section: admin
audience: admin
keywords: library, add library, folder, network share, nas, smb, unc, mapped drive, scan, rescan, naming, file names, movies, tv shows, music, audiobooks, photos, home videos, music videos, nfo, artwork, extras, trailers, editions, refresh metadata
related: admin-metadata, missing-items, admin-storage
order: 2
---

## Adding a library

1. **Admin → Libraries → Add library**.
2. Choose the type: **Movies**, **TV Shows**, **Music**, **Audiobooks**, **Photos**, **Home videos** or **Music videos**.
3. Give it a name and add one or more **Folders**. The server must be able to read them (in Docker, the folders must be mounted into the container).
4. Leave **Fetch online metadata** on to get posters, plots and cast.

### Network shares (NAS, another PC)

On Windows, add a share by its network path: type `\\nas\media\Movies` in the folder box and press Enter, or in
**Browse** type it at the top and press **Go**. **Browse** also lists the network drives mapped on this PC
(`Z: \\nas\media`) and adds them by their network path, because drive letters belong to one Windows sign-in.

{{product}} opens shares as the Windows account it runs as:

- **Tray app:** your own account, with the passwords Windows has saved for you.
- **Background service:** SYSTEM by default, which most NAS shares refuse. Run setup again, keep **As a background
  service**, and on the **Service account** page enter a Windows account that can open the share in File Explorer
  (an administrator, so Admin → Updates can still install updates). Sign in to the share once as that account and
  tick *Remember my credentials*, or use the same user name and password on the NAS.

Each library has **Scan** (look for new and changed files) and, under **More**, **Edit**, **Refresh all metadata** and **Delete**. Use the arrows to change the order in the sidebar. Deleting a library never deletes your files.

## Naming folders and files

{{product}} understands the naming used by Plex, Jellyfin, Emby and Kodi.

**Movies** — one folder per movie:

```
Movies/The Matrix (1999)/The Matrix (1999).mkv
Movies/Blade Runner (1982)/Blade Runner (1982) - Director's Cut.mkv
Movies/Heat (1995) [tmdbid-949]/Heat.mkv
```

The year matters most. `{edition-Extended}` or words such as *Director's Cut* mark an edition. `[tmdbid-…]` or an IMDb id (`tt0133093`) forces the match.

**TV shows** — one folder per show, seasons inside:

```
TV Shows/Breaking Bad (2008)/Season 01/Breaking Bad - S01E01 - Pilot.mkv
TV Shows/Breaking Bad (2008)/Specials/Breaking Bad - S00E01.mkv
```

**Music** — `Artist/Album/01 - Track.flac`. Tags inside the files (artist, album, track number) take priority.

**Music videos** — `Artist - Title (Year).mp4`, or `Artist/Title.mp4`. A Kodi-style `<musicvideo>` `.nfo` with the same name as the video (title, artist, album, year, genre, plot) comes first, then the tags inside the file, then the file name. `Name-thumb.jpg` or `Name.jpg` beside the video is its picture. A video whose artist (or MusicBrainz artist id in the `.nfo`) matches an artist in a music library shows on that artist's page, and a song with the same artist and title offers **Watch the music video**. The library can be sorted by artist, and Home can show **Recently added music videos** (**Admin → Branding studio → Home rows**).

**Extras** — folders named `Trailers`, `Featurettes`, `Behind The Scenes`, `Deleted Scenes`, `Interviews` or `Extras` next to the video are shown as extras, not as separate titles.

## Local metadata

`.nfo` files, `poster.jpg`, `folder.jpg`, `fanart.jpg`, embedded tags and `.lrc` lyrics next to your media are used first. Libraries with **Fetch online metadata** off show a *Local metadata* badge.

Fields from an `.nfo` win over online metadata, and the providers leave them alone (a field you lock wins over both). NFOs and artwork added later are picked up by the next scan, or straight away by **Refresh metadata** on the title, which reads its folder again before going online.

**Theme media**: a `theme.mp3` (or a `theme-music` folder of songs) in a movie's or show's folder plays quietly on its page, and videos in a `backdrops` folder play silently behind it. Viewers can turn either off in **Settings → Display**.

## When scans happen

- New files are picked up automatically when the folder changes (on network shares this may need polling: see **Admin → Storage & disks**).
- A full scan runs every **Library scan interval** (**Admin → Server settings → General**, default 360 minutes).
- Press **Scan** to scan now.

### "Files skipped: unsupported character set"

Files whose names are not valid UTF-8 are skipped, because they would break playback links and subtitle matching. This usually happens with files copied from an old Windows PC or Samba share that used a legacy character set (such as Windows-1252 or Shift-JIS). The library shows how many were skipped and lists them (unreadable characters appear as `\xNN`); the server log has a warning for each. Rename them, for example with `convmv -f cp1252 -t utf8 -r --notest <folder>`, then press **Scan**.

Something missing or matched wrongly? See [Missing titles or wrong matches](help:missing-items).
