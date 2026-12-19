# Music home, one-tap Radio, tidy Downloads and more Made for you

Date: 2026-12-19. Owner's requests, in their words where it matters:

- "The radio page … is just too long. You have to scroll through all that to get to the play button."
- "Radio … as part of the music player and not separate. When you go into the music library you should have the
  playlists come up first on the main page, then radio with amalgamated categories and moods like party, workout,
  chill … for genres, only a few main categories and users can type/search for more refined categories."
- "One tap plays."
- "In downloads, music appears as individual songs rather than an entire playlist, where I previously downloaded a
  playlist. Downloads should be sorted in their own libraries such as music, movies, series."
- "Expand the automatically generated playlists: something like top Billboard, or Latino, rap, manele, Romanian."
  Chart songs the library lacks: "B" (playable list of what we have, plus a list of the missing ones to request).
- "New releases should only contain recently released songs; newly added gets its own playlist."

## Why

Getting music playing on the phone takes too long and Radio feels like a separate app. Today the phone's Radio page
(`apps/mobile/app/radio.tsx`) lists every raw genre tag in the library as a chip — thousands on the owner's server —
with Start radio under all of them, and it hangs off its own tile on the Library tab. The music library itself opens
on Albums with Playlists as a chip. Success: open Music, see your playlists, tap Party (or Rock) and it plays.

Downloads look messy: a playlist saved before 2026-12-11 (when Download all started remembering the list,
`src/state/downloadedLists.ts`) shows as loose songs, and films and series share one "Movies & TV" section.

Made for you feels thin and New releases feels wrong. "New on <server>" (`madeForYou.ts newOnServer`) is songs added
in the last 7 days, widened to 14 then 30 days when there are fewer than 20, whatever their release year — so it fills
with 2023 songs.

## Goals

1. The phone's music library opens on a **Home** view: your playlists first, then Radio (moods and occasions), then a
   few big genres and a genre search, then Shuffle all and Made for you.
2. **One tap plays**: every Radio and genre tile starts that radio straight away and opens Now Playing.
3. Big genres catch every tag that belongs to them ("Rock" plays "australian indie rock" too).
4. Downloads are sorted by the library they came from, and a playlist whose songs are all downloaded shows as that
   playlist, including ones downloaded before 2026-12-11.
5. New Made for you playlists: genre and region mixes (Latin, Hip Hop/Rap, Manele, Romanian …) and chart playlists
   (Top 100 USA, Top Romania …) with a "Missing from this chart" list you can request.
6. **New releases** holds only recently released songs; **Newly added** holds songs added this week.

## Non-goals

- No change to how a radio picks songs (the Radio variety work of 1.0.46 stays as is), beyond matching big genres.
- No web redesign: the web has no Radio page like the phone's. The web gets the new playlists and the missing-songs
  list through the existing Made for you views.
- No DJ features on the phone (decided earlier: the DJ stays server and web only).
- No paid or keyed chart sources, and no scraping of billboard.com.

## Anti-goals

- A home that is long again: the Home view must show playlists, Radio and genres on a phone without scrolling past
  hundreds of items. No list of raw tags anywhere unless the person typed a search.
- A "Billboard" name or logo: Billboard is a trademark and its charts are licensed. Name lists by source and country
  ("Top 100 USA").
- Grouping songs into a playlist they were not downloaded as by guesswork (a playlist is shown only when all of its
  songs are downloaded).

## Approaches considered

**Music home**
- *A. Home view inside the music library (chosen).* A new first chip, Home, in `app/library/[id].tsx` for music
  libraries, holding playlists, Radio, genres, Shuffle all and Made for you; Albums / Artists / Songs / Playlists stay as
  chips. Radio lives where the music is, one place to look. Owner agreed ("that sounds right").
- *B. Slimmer Radio page, kept separate.* Fixes the scroll but not "part of the music player".
- *C. Radio inside Now Playing.* Only reachable once something plays.

**Tapping a tile**: *one tap plays (chosen by the owner)* over pick-then-Play. Combining (Party + Rock + 90s) stays
available behind a small **Mix it** sheet.

**Big genres**: *server families (chosen)* — `server/src/services/music/genres.ts` already maps tags to 21 families —
over a hand list in the app, which would not catch the owner's thousands of variant tags.

**Chart songs not in the library**: *B (chosen by the owner)* — the chart playlist holds the songs the library has, in
chart order, and a "Missing from this chart" list offers the rest to request — over *A*, only the songs we have.

**New releases**: *recently released songs only, with Newly added as its own playlist (chosen by the owner)* over
"added this week" alone, which keeps old albums added this week.

## Design

### 1. Music home (phone)

`app/library/[id].tsx`, music libraries only: a **Home** chip first and selected by default; Albums, Artists, Songs,
Playlists follow. The sort / genre / year / filter chips show only on Albums / Artists / Songs (as today they hide on
Playlists). The Radio and Random chips leave that row (their jobs move into Home).

Home, top to bottom:

```
Music                                         🔍
[Home] Albums  Artists  Songs  Playlists
Your playlists                         See all ▸
 (row of covers: + New, Liked Songs, the person's playlists, newest first)
Radio
 [Party] [Workout] [Chill] [Focus]
 [Driving] [Feel-good] [Club]          Mix it ▸
Genres
 [Rock] [Pop] [Electronic] [Hip Hop] [Latin] [R&B & Soul] …
 🔍 Find a genre…
[Shuffle all]
Made for you ▸ (the existing MadeForYouSection)
```

- **Your playlists**: a horizontal row; See all opens the Playlists chip. Empty: a single "+ New playlist" card.
- **Radio**: the existing moods (`src/player/radioOptions.ts RADIO_MOODS`: Chill, Feel-good, Party, Club, Workout,
  Driving, Focus) as tiles. Tap = `music.startRadio(radioRequest({ mood, libraryId }), label)` then Now Playing, as
  Start radio does today. A failure shows inline under the row ("not enough music" or the server's message), and the
  tile can be tapped again.
- **Genres**: big genres present in this library, most songs first, from a new server call (below). Show the top 8 and
  a "More genres" tile that expands the rest of the families (never raw tags). Tap = radio of that family.
- **Find a genre**: a search field. Typing filters this library's real tags (the existing genres list) and families;
  up to 20 results as rows; tap = radio of that tag. Nothing is listed until something is typed.
- **Mix it**: a sheet with the old choices — mood, beat, decade and genres (big genres plus the same search) — and one
  Start radio button pinned at the bottom of the sheet, always visible. This is the only place beat and decade remain.
- **Shuffle all**: the existing Random play for this library (`music.playRandom({ libraryId })`).
- Song, album and artist radio stay where they are (song menu, Now Playing, album/artist pages).

Removed / redirected:
- The Library tab's Radio tile (`app/(tabs)/libraries.tsx RadioTile`) goes.
- `app/radio.tsx` stays as a route for links that open it with a seed (`src/utils/nav.ts`), slimmed to: the seed
  choice (this song / album / artist) and Start radio at the top; without a seed it sends you to the music library's
  Home (the only music library, or the Library tab when there are several).
- Now Playing's Radio panel chip (`app/music.tsx`) keeps showing the current radio; tapping it opens the Mix it sheet.
- Car (`src/car/tree.ts`): under Music, a **Radio** folder lists the moods and the big genres as playable items, next
  to the existing Song radio.

TV and tablets: the same Home; tiles are focusable in rows; on wide screens rows wrap rather than scroll.

### 2. Big genres (server)

- `genres.ts` gains `familyOf(tag): Family | null`: each part of a split tag (`splitTag`) resolved by `resolveStyle`;
  when that finds no family, a whole-word keyword match per family (e.g. "rock" → Rock, "rap" / "hip hop" / "drill" →
  Hip Hop, "house" / "techno" / "edm" → Electronic, "latin" / "reggaeton" / "salsa" → Latin, "manele" → World).
  Families are checked in a fixed priority so "punk rock" is Punk, "pop rock" is Pop … the builder sets the table and
  pins the owner's real-world examples in tests (from the screen recording: "australian indie rock", "chicago house",
  "uk drill", "german hip hop", "mexican rock", "turkish pop", "rap francais", "smooth jazz", "soft rock",
  "Rap/Hip-Hop", "Death By Plane Crash" → none).
- The radio request (`DjMixRequest`) gains `families?: string[]`: a song matches when any of its tags' family is one of
  them. Same filter place as `genres` in `dj/mix.ts` candidate building; `genres` and `families` together are OR-ed.
  Unknown family names are ignored; a request whose families match nothing returns no tracks, as `genres` does.
  The per-track family set is computed once per feature-map load, not per request.
- New `GET /music/genre-families?libraryId=` → `{ family, songs }[]` for the families this user can hear in that
  library, most songs first, families under 20 songs left out. Cached with the feature map.
- `shared/src/types.ts` gets the new request field and response type; `scripts/sync-types.mjs` copies them.

### 3. Downloads (phone)

`app/(tabs)/downloads.tsx` and `src/utils/savedLists.ts`:

- A row of library chips at the top: **All**, then one per library that has downloads, named and ordered as on the
  Library tab (Music, Movies, Older Movies, Kids Movies, Series …), using each record's `item.libraryId`. A record
  whose library is gone or unknown goes under **Other**. With downloads from only one library, no chip row.
- Music libraries list: playlists, then albums, then single songs (as today, but per library). Playlists hold songs from
  any library, so they show under every music library chip and All.
- Video libraries: series grouped by show (one row per show, opening its episodes), films one row each.
- **Rebuilding old playlists**: when online, the Downloads screen fetches the person's playlists (their own and Made
  for you) with their track ids, at most once per visit and cached for the session. A playlist whose every song is
  downloaded (state done, or queued / downloading) and that is not already remembered is remembered with
  `rememberList`, so from then on it shows as the playlist, offline too. A playlist with a song missing is not
  rebuilt. Same for albums (all of an album's tracks downloaded → the album row).
- Removing a rebuilt playlist behaves as removing any saved list (`songsToRemove`).

### 4. New releases and Newly added (server)

- **Newly added** (the existing `new-on-server` kind, titled "New on <server>" today, renamed **Newly added**): songs
  added in the last 7 days only — the 14 / 30-day widening goes. Still leaves out songs already played or liked, still
  ordered by artist weight, genre weight, newest. Fewer than 5 songs: the playlist is emptied and hidden from Made for
  you that week (as other generated lists with no songs are).
- **New releases** (new generated kind `new-releases-songs`, title **New releases**): songs in the library whose
  release date (track's, else album's; `fresh.ts releaseTime`) is within the last 90 days — my call, the owner said
  "recently released" — newest release first, then artist weight; at most 100; the person's library access applies;
  carols out of season. A bare year counts only when it is the current year (a 2023 song can never qualify). Fewer
  than 5 songs: hidden that week. Refreshed with the Friday step, like Newly added.
- The existing New releases card (albums from MusicBrainz the library lacks, `newReleases.ts`) stays, renamed
  **New releases to request** so the two are not confused.

### 5. Genre and region mixes (server)

- New generated kinds, one playlist each, refreshed weekly (Mondays, with Discover Weekly): **Latin**, **Hip Hop &
  Rap**, **Manele**, **Romanian**, plus one per other big family the library has at least 100 songs of (Rock, Pop,
  Electronic, R&B & Soul, Jazz, Country …). A person sees the ones with at least 30 songs they may hear; at most 8
  shown, ordered by how much they play each (their genre weights), then by size.
- Matching: family mixes by `familyOf`; **Manele** by its style tag ("manele" and its variants); **Romanian** by artist
  country = Romania (below) or a Romanian-language tag ("romanian …", "muzica … romaneasca", "manele", "hip hop
  romanesc" …).
- Each mix: 50 songs, the person's favourites and most-played of that style first (no more than a third), the rest by
  taste score and freshness, at most 3 per artist, no song played in the last 7 days when enough others exist; ordered
  with the existing `flow` helper. Covers like the Daily Mixes (title over artist art).
- **Artist country**: a new step in the MusicBrainz artist lookup stores the artist's country (ISO code from `area` /
  `country`) on the artist item (`external_ids.country` or a column — builder's call), filled for artists that have a
  MusicBrainz id, through the existing rate-limited client, during the weekly run; missing ones are filled a batch at a
  time.

### 6. Chart playlists (server, with the missing list on phone and web)

- Sources, free and keyless: Apple's public chart feed (most-played songs per country,
  `rss.applemarketingtools.com/api/v2/<cc>/music/most-played/100/songs.json`) for country charts, and Deezer's chart
  API (`api.deezer.com/chart/0/tracks`) for **Top Worldwide**. Fetched through `metadata/http.ts providerFetch` (new
  provider entries, env-overridable base URLs like the others). If a source fails, the previous chart is kept.
- Default charts: **Top 100 USA**, **Top 100 UK**, **Top 100 Romania**, **Top Worldwide**. Admin can choose the
  countries in the music settings (a list of country codes; at most 6).
- Weekly (Fridays), once per server: fetch each chart, match each entry to the library by normalised artist + title
  (reuse the playlist import matcher in `services/playlistImport`), keep chart order.
- Each person gets each chart as a generated playlist of the matched songs they may hear (hidden when fewer than 10).
- **Missing from this chart**: the unmatched entries, shown as a list under the chart playlist (phone `TrackListDetail`
  for that playlist, and the web's playlist page) with title, artist, cover and a **Request** button per song and a
  **Request all**. Request = the album the song is on, through the existing album request path (MusicBrainz
  release-group lookup by artist + title, then Lidarr, as New releases does); people without request rights see the
  list without buttons. Missing entries are stored with the chart run, not as playlist members.

## Constraints

- Server, web and app share types through `shared/src/types.ts` and `node scripts/sync-types.mjs`; never edit copies.
- New UI text in all five app languages (en, es, fr, it, ro) and server titles through the server's i18n.
- Older phone apps keep working: the server accepts requests without `families`; new generated kinds fall back to
  their English titles on clients that don't know them.
- Tests: server `cd server && npm test`; app `cd apps/mobile && npm test && npm run typecheck`; web `npm test` and
  `npx tsc --noEmit`. Pure logic (family matching, download grouping and rebuilding, release-window rules, chart
  matching) unit-tested.
- MusicBrainz stays within its rate limit (the existing client); chart fetches are once a week per server.
- The repository is public: no keys, team ids or personal data in code or docs.

## Left to the builder

- Exact keyword table and priority for `familyOf`, within the examples above.
- Layout details of tiles (size, icons for genres), the More genres expansion, TV focus order.
- Where artist country is stored; how the chart match threshold is tuned.
- Which existing component shows the missing-songs list on the web.

## Calls I made (for the owner to check)

- New releases window: released in the last **90 days**.
- Lists with fewer than 5 songs (New releases, Newly added) or 10 (charts) are hidden that week.
- Genre mixes: at most 8 shown per person, 50 songs each, weekly on Mondays; Manele and Romanian always offered when
  the library has 30+ songs of them.
- Charts: Top 100 USA / UK / Romania and Top Worldwide by default, Fridays; Request asks for the song's album.
- Beat and decade move into the Mix it sheet; Home shows moods and big genres only.
- A downloaded playlist is rebuilt only when all its songs are downloaded.

## Settled after the builder check

- **Base**: build on main at release 1.0.46 (a79ff51d) in this repository; the owner's Mac copy is already at main.
- **Requesting a missing chart song** uses the existing request system: a MusicBrainz recording search (artist +
  title, existing rate-limited client) gives the song's release group; that is requested as `mediaType: 'album'` by its
  MBID (`services/requests.ts`, Lidarr `foreignAlbumId`), as the New releases card does. Gated by the person's normal
  request permission (`requestLevel`). A song whose release group can't be found has no Request button; one already
  requested or in Lidarr shows its request status instead. Lookups run in the weekly chart job, not on tap.
- **Overlaps are fine**: a song may sit in several mixes (Manele, Romanian, Hip Hop & Rap). "Hip Hop & Rap" is the
  display title of the `Hip Hop` family; Latin is the `Latin` family only, with no region logic. Home genre tiles and
  the genre mixes use the same family list from `familyOf`.
- **Home** shows only for libraries of type music. Genre tiles are per library (`?libraryId=`); Made for you
  (including genre mixes and charts) is per person across all their music, the same under every music library.
- **Download rebuild fetch**: one new call, `GET /music/playlists/track-ids` → `{ id, type, title, trackIds }[]` for
  the person's own and generated music playlists (ids only, one query), so the Downloads screen makes a single request.
  Albums are rebuilt from the downloaded songs' `parentId` with one `children` call per candidate album (only albums
  with 2+ downloaded songs).
- **Old download records without `item.libraryId`**: grouped by a one-off lookup of those ids when online (the
  existing item fetch), stored back on the record; offline they show under Other until then.
- **Windows**: Newly added uses the track's own `added_at`; New releases uses the track's release date, else the
  album's. The two may overlap.
- **Older clients**: an unknown generated kind gets no title key from the server (`items.ts generatedTitle` returns
  none), so older apps show its English title; no version gate needed.
