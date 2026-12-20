---
title: Bringing your playlists from Spotify, Tidal, YouTube and more
summary: Import your playlists from Spotify, Tidal, YouTube / YouTube Music, Deezer, Plex or an export file, see what was found in your library and top them up later.
section: watching
store-apps: no
audience: everyone
keywords: playlist, import, transfer, move, spotify, tidal, youtube, youtube music, deezer, plex, liked songs, csv, m3u, xspf, exportify, tunemymusic, soundiiz, takeout, missing songs, check these
related: music, my-list, admin-import
order: 17
---

**Playlists → Import playlists** brings your playlists from another music service into {{product}}. Each song is matched to a song in the libraries you can access, and the matches become a normal {{product}} playlist in the original order. Songs the server doesn't have are skipped and listed for you. Nothing is changed at the other service.

The page isn't available on kids profiles, and not at all if your admin has turned it off.

## Ways in {#ways-in}

Pick where your playlists are:

- **Spotify**, **Tidal**, **YouTube / YouTube Music** and **Plex**: sign in and tick the playlists you want. Spotify and Tidal open their own sign-in page. YouTube shows a code to enter at google.com/device. Plex shows a code for the Plex sign-in page. If a service is greyed out, ask your admin to set it up.
- **Deezer or YouTube link**: paste the link of a **public** playlist (a YouTube playlist can also be unlisted). A private Deezer playlist has to be made public first.
- **Export file**: upload a file when you can't sign in. These are understood: Spotify account data (the playlist `.json` files, and `YourLibrary.json` for your Liked Songs), Exportify, TuneMyMusic or Soundiiz CSV, a Google Takeout YouTube playlist CSV, any CSV with artist and title columns, and M3U, M3U8, XSPF or JSPF playlists.

Limits: 25 MB and 500 playlists per file (the page says when a file had more), 50 playlists in one import and 10,000 songs per playlist (the result says when a playlist was longer). The songs of a Google Takeout file are looked up on YouTube while the import runs, so a long one can take a few minutes. Without a Google API key at most 2,500 videos per playlist are looked up (about 10 minutes; the result says when a playlist was cut): a Google API key set by your server admin lifts this and makes the lookups much faster.

**Liked Songs** appears first in the list when you sign in with Spotify, Tidal or YouTube, and imports like any other playlist. It becomes a playlist called *Liked Songs (Spotify)* (or Tidal, YouTube), so it isn't mixed up with your own Liked Songs. Plex has no liked list.

## Spotify: only playlists you own or collaborate on {#spotify-limits}

Since 2026 Spotify only lets {{product}} read playlists you **own or collaborate on**. Playlists by others that you follow, and Spotify's own, are listed as *Can't be read*. To bring one over, copy its songs into a playlist of your own in Spotify, or export it with TuneMyMusic or Exportify and upload the file. If Spotify doesn't share your Liked Songs, download your account data from Spotify (Account → Privacy settings) and upload `YourLibrary.json`.

## What the results mean {#results}

For each playlist you see how many songs were found, then:

- **Open playlist**: the new playlist.
- **Not in your library**: songs that were skipped, with artist and album. They are only searched among libraries you can access.
- **Check these**: songs that were added, but not a sure match, so have a look. The note under each says why:
  - *A different version (live, remix, …) of this song*: the library only has another version.
  - *Only some of the artists match*.
  - *The title only nearly matches*.
  - *From another album, with no length to confirm it*.
  - *The length differs by more than 10 seconds*.
  - *More than one copy of this song matched*: one of them was picked.
- **Download list (CSV)**: the full lists, for example to see what to add to your library. Long lists are cut on screen.

The results wait for you until you dismiss them, so you can leave the page while the import runs.

## Importing again {#re-import}

Run the same import again whenever you like, for example after the library got new music:

- Only songs that are new at the source are added, at the end of the playlist. Songs that were missing last time and are in the library now are added too.
- Songs you removed from the {{product}} playlist don't come back.
- Your order and the playlist's name stay as you left them. Songs removed at the source aren't removed here.
- If you deleted the playlist, a new one is made.
- Each kind of source is separate: a Spotify sign-in and a Spotify file of the same playlist make two playlists.

## Your privacy {#privacy}

Sign-ins are kept in the server's memory only while you import (30 minutes at most) and are never saved. {{product}} reads only your playlists (and liked songs), nothing else from your account.

## Trouble signing in {#trouble}

Start a sign-in and finish it in the same browser, at the server's usual address. If you're told it ended or expired, start again.
