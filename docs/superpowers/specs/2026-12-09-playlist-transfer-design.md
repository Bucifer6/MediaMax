# Playlist transfer — design

Status: for the owner's approval. Date: 2026-12-09.

## Intent

People moving to MediaMax leave years of playlists behind on Spotify, Tidal, YouTube / YouTube Music, Deezer and
Plex. The owner asked for "a playlist transfer tool built in so that users can transfer their playlists from plex,
deezer, spotify, tidal, youtube, youtube music, etc". Transfers will be rare ("won't be many playlist transfers
anyway"), so it should be quick and easy for the person doing it, not a sync engine.

**What it is:** each user brings their own playlists from another service into MediaMax. Every song is matched to a
song in the server's library; matched songs become a normal MediaMax playlist in the original order; songs the
library doesn't have are skipped and listed in a report.

## Decisions the owner made

- **Missing songs: skip and report** (option A). No placeholders, no automatic Lidarr requests.
- **Sign-in where it is quick and easy**: "Sign in with Spotify", "Sign in with Tidal", "Sign in with Google" (YouTube
  and YouTube Music) and the existing Plex sign-in. The owner has Spotify Premium and serves MediaMax over `https://`.
- **Links and files as well** (the earlier option A): public Deezer / YouTube links, and export files (Spotify account
  data, Exportify / TuneMyMusic / Soundiiz CSV, Google Takeout, any artist/title CSV) for whoever has no sign-in.
- **Built into MediaMax** (no separate tool, no third-party converter).

## Goals

1. A user picks a source, signs in (or pastes a link / uploads a file), ticks one or more playlists and imports them.
2. Matching that a person would agree with: the same song, preferring the same version (studio vs live, remaster,
   explicit/clean) when the library has several; a clear list of what was not found.
3. Re-importing the same source playlist tops up the MediaMax playlist it made before instead of making a duplicate.
4. Works on a library of 50k+ tracks and playlists of several thousand songs without blocking the server.
5. Admin setup once per service, documented step by step in the admin help (5 languages).

## Non-goals

- Keeping playlists in sync over time, or exporting MediaMax playlists to other services.
- Fetching missing music (Lidarr, downloads), or placeholders for missing songs.
- Saved albums / followed artists. (Liked songs **are** in: the owner asked for them on 2026-12-09. Each sign-in
  source's liked list — Spotify "Liked Songs", Tidal "My tracks", YouTube "Liked videos" — appears at the top of the
  playlist list as "Liked Songs" and imports like any playlist, re-import top-up included; Spotify's account-data
  `YourLibrary.json` file gives the same list. Plex has no liked list.)
- Phone and TV app screens for the transfer itself (imported playlists appear there like any other).
- Video playlists (music only; Plex video playlists are already covered by the admin server import).

## Anti-goals (would make it a failure even if it works)

- Storing a user's Spotify / Tidal / Google / Plex access token after the transfer, or sending anything about the
  user other than what the service needs to return their playlists.
- Wrong matches presented as right: a different song with the same title by another artist, or a karaoke / cover /
  live version silently chosen when the original is in the library.
- One user seeing or importing into another user's playlists, or matching against libraries the user can't access.
- A transfer that blocks the server (event loop) or hammers a service into rate-limiting the whole server.

## Constraints

- **Spotify (Feb 2026 rules):** development-mode app owned by a Premium account, at most **5 allowlisted Spotify
  accounts** (added by e-mail in Spotify's dashboard), Authorization Code + PKCE, redirect to an `https://` address
  registered in the app. Scopes: `playlist-read-private playlist-read-collaborative`. Items come from
  `/playlists/{id}/items` and only for playlists the user **owns or collaborates on**; followed playlists by others
  and Spotify-made ones can't be read. Tracks carry ISRCs (`external_ids`, removed in Feb 2026 and restored in March
  2026); the matcher must still work without them.
- **Google / YouTube:** OAuth **device flow** ("enter this code at google.com/device"), client type "TVs and Limited
  Input devices", scope `youtube.readonly`. Unverified apps: users added as test users (≤ 100), refresh tokens last
  7 days (irrelevant: tokens are used once). YouTube Music playlists are YouTube playlists (same ids). Video titles
  are often "Artist - Title (Official Video)" and need cleaning; YouTube Music "topic" videos carry clean metadata.
- **Tidal:** official API (openapi.tidal.com v2), Authorization Code + PKCE with a free developer app, scope
  `playlists.read`; returns ISRCs. Tidal's TV-style device code exists only on its unofficial API: not used.
- **Deezer:** no new API apps; public playlists are readable without a key (`api.deezer.com/playlist/{id}/tracks`).
  Private Deezer playlists need the user to make them public first (say so in the UI). Deezer returns ISRCs.
- **Plex:** reuse the plex.tv PIN sign-in from "Import my watch history"; read the user's **audio** playlists
  (`playlistType=audio`) from the servers they can reach. Plex tracks often carry a file path and MusicBrainz GUIDs.
- **Public YouTube links without sign-in:** read the way YouTube's own web page does (keyless, unofficial; may break),
  falling back to the admin's Google API key when set. Google Takeout playlist CSVs hold only video ids, so titles
  come from the same lookup.
- All outbound requests go through the existing SSRF-guarded helpers; secrets are write-only in settings like Trakt
  and OIDC; redirects use the configured public URL (as OIDC does).
- Version bump and What's new in 5 languages at release time, as usual.

## Approaches considered

1. **Built into the MediaMax server (chosen).** One small connector per source (sign in, list playlists, read songs)
   plus file/link parsers, all producing the same list of songs; one shared matcher; a per-user background job;
   web UI. Reuses the server's settings, sign-in patterns, matcher ideas and playlist storage.
2. **Separate tool / CLI** talking to the MediaMax API: against "built in", another thing to install. Dropped.
3. **Third-party converters** (Soundiiz, TuneMyMusic): can't write into MediaMax and send the user's data to a third
   party. Dropped (their CSV exports are still accepted as files).

## How it works

### Sources

Every connector yields `{ name, sourceId, tracks: [{ title, artists[], album?, durationMs?, isrc?, mbid?, plexPath?,
position }] }`.

| Source | How the user gets in | Admin setup |
|---|---|---|
| Spotify | Sign in with Spotify (redirect, PKCE) | Spotify app client id (+ secret if the flow needs it), up to 5 users allowlisted in Spotify's dashboard |
| Tidal | Sign in with Tidal (redirect, PKCE) | Tidal developer app client id / secret |
| YouTube / YouTube Music | Sign in with Google (device code) | Google Cloud OAuth client (TV type); optional API key for links/Takeout |
| Deezer | Paste a public playlist link | none |
| YouTube link | Paste a public or unlisted playlist link | none (optional API key) |
| Plex | Existing plex.tv PIN sign-in | none |
| Files | Upload Spotify account-data JSON, Exportify / TuneMyMusic / Soundiiz CSV, Google Takeout CSV, generic CSV (artist, title, album optional), M3U/M3U8/XSPF/JSPF | none |

A source whose admin setup is missing is shown greyed out with "Ask your admin to set up Spotify" (admins get a link
to the settings). Sign-in tokens live in memory only for the transfer (≤ 30 min), as the Plex history import does.

### Matching (shared, per user)

Order, stopping at the first confident hit, only among tracks the user may see:
1. MusicBrainz recording id; ISRC (stored per track when tags or recognition provide it; *builder: check where ISRC is
   available today and add it to the track index if cheap*); Plex: same file path.
2. Normalised artist + title (accents, case, "feat.", "&"/"and", brackets like "(Remastered 2011)", "- Live",
   YouTube noise like "(Official Video)", "[HD]", "lyrics"), any of the track's credited artists.
3. Tie-break by album name, then duration (±3 s preferred, ±10 s accepted), then prefer studio over live / karaoke /
   instrumental unless the source title says so.
- **Confident** vs **check this**: a hit that needed a loose step (different album, duration off by > 10 s, partial
  artist) is kept but flagged "check this" in the report.
- The matcher indexes the library once per job (like the server import) instead of a query per song.

### Import job

- One job per user at a time, a few server-wide; runs in the background with progress (reading, matching, saving).
- Creates a playlist named as at the source (description: "Imported from Spotify on 2026-12-09").
- **Re-import (Claude's call):** each user's imports remember the source playlist (source + its id; for files and
  links without an id, source + playlist name) and which source songs were already added. Importing it again:
  - adds only source songs not added before, at the end: songs that were missing last time and are now in the
    library come in; songs the user removed from the MediaMax playlist do **not** come back;
  - leaves songs that were removed from the source playlist, the user's order and the name alone;
  - makes a new playlist if the user deleted the earlier one;
  - is per kind of source: a Spotify sign-in import and a Spotify file import of the same playlist are separate.
- **Playlists that can't be read (Claude's call):** sign-in sources list them greyed out with the reason and a way
  round it (Spotify: "copy it into a playlist of your own in Spotify, or export it with TuneMyMusic and upload the
  file").
- Result per playlist: matched count, "check this" list, missing list (title, artist, album) — viewable, copyable,
  downloadable as CSV — kept until the user dismisses it.

### Who can use it (Claude's call)

- Every signed-in user, for themselves, behind its own admin switch **Playlist import** (default on), separate from
  "Import my watch history" (`allowSelfImport`): the Plex PIN sign-in is shared code, not shared permission.
- Kids profiles can't use it (as with history import): the profile owner imports instead.
- Matching only sees tracks the user may access, so songs outside their libraries count as missing.

### Web UI

**Playlists → Import playlists** (also linked from Settings): pick a source → sign in / paste / upload → tick
playlists (name, song count) → Import → progress → results with the three lists. Admin: **Server settings →
Playlist import** with the Spotify / Tidal / Google fields and step-by-step help.

## Left to the builder

- Exact table/column names, API routes, connector module layout, and whether ISRC indexing is worth adding now.
- Which CSV dialects to auto-detect beyond those listed (detect by header names).
- Rate limiting and paging per service (respect `Retry-After`), and the per-job caps (suggest 10k songs per playlist).
- Whether Spotify needs the client secret with PKCE (it doesn't for PKCE; keep the field optional).

Builder's choices (recorded 2026-12-09): 10,000 songs per playlist, 50 playlists per import, 25 MB per file, at most
500 playlists read from one file (reported when exceeded), Google Takeout files resolve at most 2,500 videos per
playlist without an admin Google API key (10,000 with one; the result says when the list was cut). File and link
imports may run past 30 minutes; sign-ins never do.

## Testing

- Connector unit tests against recorded API responses (no live calls in CI), file-parser tests per format,
  matcher tests for every normalisation and tie-break rule above (including the wrong-match anti-goals),
  an end-to-end import into a test library with a re-import top-up, permission tests (other users' libraries and
  playlists), and a 50k-track / 5k-song timing test.
