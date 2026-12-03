# Spotify-like music: whole-library radio, Liked Songs, playlist sharing, Made for you

Status: draft for approval · 2026-12-03 · owner + Claude

## Why

The owner's household uses Vibe for music the way they'd use Spotify. Today the music side is a library browser plus a
DJ: no heart on songs, no personal playlists made for you, playlists can't be shared, and "Start radio" only draws
from an arbitrary 50,000-track sample (it even failed outright for songs outside it until 0.9.7). The goal is the
everyday Spotify experience, built from the server's own library and listening — no outside accounts needed.

## Goals

1. **Whole-library radio**: radio, Your DJ top-ups and mixes consider every track the listener may play, fast.
2. **Like songs**: a heart on every song (track rows, mini player, Now Playing, phone and TV), and an automatic
   **Liked Songs** playlist per person.
3. **Share playlists**: private by default; the owner can share one with everyone on the server.
4. **Made for you** (per person, refreshed on a schedule), like Spotify:
   - **Daily Mix 1–4** (daily), **Discover Weekly** (Mondays), **On Repeat** (daily),
   - **New on <server name>** (Fridays): songs added to the library this week, ordered for the person,
   - **New releases** (Fridays): new albums/singles by artists they listen to that the server doesn't have, each
     with a Request button (existing Requests → Lidarr flow).
   - Shown in a **Made for you** row on Home and on the Music page, on web, TV mode and the phone/TV app.

## Non-goals

- Collaborative playlists (several editors), following other people, playlist folders, social features.
- ListenBrainz replacement or removal (its rows stay as they are).
- Translating playlist content (titles of generated playlists are translated; songs are songs).
- Mood/valence models or any new audio analysis: only the features we already compute.

## Anti-goals (would be a failure even if it works)

- A private playlist or Liked Songs visible to anyone else — including admins.
- A kids' profile reaching songs its library access or ratings forbid through someone's shared playlist.
- Made-for-you generation that makes the server sluggish (it must run in the background, in small steps).
- Recommendations that are the same handful of songs every day, or that repeat what the person just played to death.

## Constraints (from the codebase)

- Playlists are `items` rows (`type='playlist'`, `library_id NULL`, `owner_id`), members in `collection_items`
  (server/src/db.ts:194). Visibility today: `accessClause` lets only the owner see a playlist (server/src/services/items.ts:38);
  `listContainers` / `getContainer` likewise (items.ts:759-766). Smart lists use `items.smart`.
- Song likes already exist as `user_data.favorite` (db.ts:189); ListenBrainz "love" and Subsonic "star" read it.
- Listening data: `play_history` (every play, `source` flags Your DJ), `user_data.play_count/last_played_at`,
  `dj_feedback` skips (DJ/radio only), `track_analysis` (bpm, camelot, energy, loudness, timbre JSON; filled by the
  6-hourly `dj-analysis` task, local files only), `items.genres` (album genres as fallback), `track_artists`.
- Radio/mix candidates come from `selectCandidates` with `LIMIT 50000` and no order; features via `getMixFeatures`
  (JSON-parses timbre per row); scoring in `scoreCand`/`candPool` (server/src/services/dj/mix.ts:245-463).
- Scheduled work goes through `server/src/services/tasks.ts` (interval tasks with progress).
- Requests already accept artists and albums by MusicBrainz ID (server/src/services/requests.ts); MusicBrainz release
  groups per artist and "missing from library" helpers exist (server/src/services/music/musicbrainz.ts:117-174).
- Everything user-facing is translated (en, ro, es, fr, it; shared/src/locales) and must work in web, TV mode and the
  phone/TV app; Subsonic clients see playlists too.

## Approaches considered

**Made-for-you playlists**
- **A. Real playlists regenerated on a schedule (chosen).** A background task builds each person's mixes and stores
  them as playlists marked "made for <user>". Everything playlists support works for free (all apps, offline
  downloads, Cast, Subsonic, save a copy); contents are stable for the day/week like Spotify. Cost: some scheduled work.
- B. Built live when opened. Always fresh, nothing stored, but reshuffles on every visit, can't be downloaded, slow on
  big libraries.

**Whole-library radio**
- **A. An in-memory feature map of the library (chosen).** Load every track's features once into packed arrays, keep
  it current as tracks are added/analysed, and score from the whole library in milliseconds. The same map powers
  Daily Mix and Discover Weekly.
- B. Remove the cap. Least code, but every radio start/top-up re-reads the whole library (seconds on big ones) and it
  does nothing for recommendations.

The owner picked A and A.

## Design

### 1. Music feature map (server/src/services/music/featureMap.ts — new)

- One in-memory structure per server: for every track with a media file — id, artist id, album id, library id,
  duration, year, genre ids (interned), and from `track_analysis`: bpm, camelot, energy, loudness, timbre (packed into
  one `Float32Array`, L2-normalised once; tracks without analysis have no timbre/bpm).
- Built lazily on first use and in the background at startup; rebuilt incrementally when the scanner adds/removes/
  changes tracks and when analysis writes a row (hook points: scanner upsert/delete of tracks, `track_analysis`
  writes). A full rebuild of 200k tracks must stay well under a few seconds and ~100 MB; measure and record.
- *Claude's call on play rules:* admin-enforced DJ restrictions apply everywhere songs are picked or listed for a
  person — radio, Your DJ, mixes, every Made-for-you playlist, shared playlists. The listener's own play-rules preset
  keeps applying where it does today (radio, Your DJ, mixes they start) but not to Made-for-you playlists, so a
  workout preset never quietly shrinks someone's Daily Mixes.
- Access, ratings and DJ play rules are still applied per request: the map gives candidate ids + features; a per-user
  allowed set (library access + content-rating limit, cached per user and invalidated on library/user changes) and the
  play-rule filter are applied as bitsets/sets over map indexes rather than SQL `LIMIT`.
- `buildMix` / `orderTracks` / radio top-ups switch from `selectCandidates`+`getMixFeatures` to the map. Behaviour of
  scoring stays the same (same weights); `candPool` sampling stays for speed but now samples from the whole allowed set.
  The 0.9.7 seed fallback becomes unnecessary but harmless.

### 2. Likes and Liked Songs

- A heart on every song: web album/playlist track rows, mini player, Now Playing (full screen), queue; phone track
  rows, Now Playing, CarPlay/Android Auto "like" where the platform offers it; TV mode the same as web. It toggles
  `user_data.favorite` (existing endpoints), so ListenBrainz love and Subsonic star stay in step.
- **Liked Songs** is a stored, read-only playlist per person (`items.generated = 'liked'`), kept in step with
  `favorite` on every like/unlike (and rebuilt by the Made-for-you task as a safety net). *Claude's call:* stored rather
  than virtual, so every path that works by playlist id — playback, shuffle, offline and smart downloads, Cast, radio
  seeds, Subsonic `getPlaylist`, the phone app — works without special cases. It appears first in Playlists and in
  Made for you, ordered by when the song was liked (`user_data.favorited_at`, set when `favorite` turns on). Always
  private, never shareable; "save a copy" works. Created on the first like.
- *Claude's call:* existing likes are dated `last_played_at` when there is one (as Subsonic already does for its
  "starred" date), else the migration time.

### 3. Playlist sharing

- New column `items.shared` (0/1) for playlists. Private by default. The owner toggles **Share with everyone on this
  server** (web playlist page ⋯ menu and edit dialog; phone playlist screen).
- Visibility rule (server): a playlist is visible to its owner, and to any user when `shared = 1`. No admin exception.
- *Claude's call:* only plain playlists can be shared. Smart playlists evaluate their rules with the viewer's own
  listening data (favourites, played…), so a shared one would mean something different to each person; generated
  playlists (Made for you, Liked Songs) are personal by definition.
  `accessClause`, `getItem`, `getChildren`, search, Home playlist rows, DJ seeds, `listContainers` follow it.
- Others can view, play, shuffle, download, start radio from, and **Save a copy** (creates their own private playlist).
  Only the owner can rename, reorder, add/remove songs, change sharing or delete.
- Inside a shared playlist each viewer only sees songs they may play: library access, content ratings, and the DJ
  restrictions an admin enforces for that person (`dj_restrictions`: clean only, excluded genres/artists — the real
  protection for kids' profiles, since music is rarely rated). A kids' profile sees the filtered list or nothing.
- Playlists page: **Your playlists**, **Made for you**, **Shared by others** (with the owner's name/avatar).
- Subsonic: shared playlists are `public: true` and listed for everyone; private ones stay owner-only.
- Missing today and needed for a sensible owner experience: rename and reorder for plain playlists (routes + web +
  phone). Included.

### 4. Made for you

Stored as playlists with `owner_id = <the person>`, a new `items.generated` kind (`daily-mix-1..4`, `discover-weekly`,
`on-repeat`, `new-on-server`) and `items.generated_at`. Generated playlists are read-only (no add/remove/rename),
always private, can be saved as a copy, and are replaced in place on each refresh (same item id, so links, downloads
and "smart download" rules keep working). Titles are translation keys rendered in the reader's language.

A task **Make "Made for you" playlists** (tasks.ts) runs hourly and, per active user (someone who played music in the
last 60 days), regenerates what is due: Daily Mixes and On Repeat once a day, Discover Weekly on Mondays,
New on <server> and New releases on Fridays — at the first run after 04:00 server time. Work is done user by user
with progress and yields between steps. A person with too little listening gets fewer mixes rather than bad ones
(thresholds below).

- **Listening profile** (per user, computed in the task): plays from `play_history` (Your DJ plays included at half
  weight; plays under 30 s ignored), likes, skips (`dj_feedback`), over 90 days with recency decay. Gives artist
  weights, genre weights, a taste centroid in timbre space, and per-track counts.
- **On Repeat** (≥ 10 qualifying plays in 30 days): top 30 songs of the last 30 days by play count (ties: recency).
- **Daily Mix 1–4** (≥ 3 artists with ≥ 3 plays each): cluster the person's top ~40 artists by genre overlap and
  timbre-centroid distance into up to 4 groups; each mix is ~50 songs: ~60 % favourites/known songs from that
  group's artists, ~40 % songs they haven't played from similar artists (nearest in the feature map + shared genres),
  ordered with the DJ ordering so it flows. Cover: a 2×2 of artist artwork + "Daily Mix n" + top artist names.
- **Discover Weekly** (≥ 20 plays in 90 days): 30 songs never played by the person (and not liked), scored by
  closeness to the taste centroid and genre weights, at most 2 per artist and 1 per album, excluding songs added in
  the last 7 days (those belong to New on <server>), varied from last week's list.
- **New on <server>** (always, if anything was added): songs added in the last 7 days (extend to 14/30 days until
  ≥ 20 songs), ordered by artist weight, then genre weight, then newest; excludes songs already played or liked.
- **New releases** (artists with ≥ 3 plays or a like in 180 days; top 50): MusicBrainz release groups released in
  the last 28 days that the library doesn't have (existing `releaseGroupsOf`/`missingFrom`), newest first. Stored per
  user as a small JSON list (not a playlist): title, artist, type, date, cover (Cover Art Archive), MusicBrainz id.
  Shown as a card list with **Request** (album request by release-group MBID through the existing requests flow;
  hidden if the person can't request music; shows request status if already requested). MusicBrainz calls go through
  the existing rate-limited client (1 req/s); artists shared between users are looked up once per run. *Claude's
  call:* the weekly run fetches each artist's recent release groups fresh (its own cache, at most a day old) rather
  than reusing the 7-day discography cache, so a release isn't up to a week late; ~50 artists per person, shared
  across people, keeps the Friday run to a few minutes at 1 req/s.
- **Where it shows**: a **Made for you** row (Liked Songs first, then Daily Mixes, Discover Weekly, On Repeat,
  New on <server>, New releases card) on Home (new built-in row, on by default for users with music access, admins can
  hide it like other rows) and on the Music library page; a Made for you section on Playlists; phone/TV app Home and
  Music tab. Empty mixes are simply absent; a short explainer card says what unlocks them ("Play more music to get
  Daily Mixes").

### 5. Radio over the whole library

Covered by §1: `startRadio` and its top-ups score from the whole allowed library. Radio top-ups also stop reloading
everything per call (the map is shared).

## Data changes (one migration)

- `items.shared INTEGER NOT NULL DEFAULT 0`, `items.generated TEXT`, `items.generated_at TEXT` (+ index on
  `(owner_id, generated)`).
- `user_data.favorited_at TEXT` (backfill where `favorite = 1`).
- `music_new_releases (user_id, data JSON, updated_at)`.
- `play_history` index on `(user_id, item_id)` if the profile queries need it (measure).

## Testing

- Server unit tests: feature map build/update and allowed-set filtering; mix over > 50 k tracks returns quickly and can
  reach any track; each generator's thresholds, exclusions and ordering on fixture listening data; sharing visibility
  matrix (owner / other / admin / kids profile; private / shared / generated); Liked Songs ordering; New releases with
  a mocked MusicBrainz.
- Web/phone tests where the projects have them; browser checks: heart in every place, Liked Songs updates, share
  toggle hides/shows for a second user, Made for you row, Request button.
- Translations: all new strings in the five catalogues (catalogue tests enforce placeholders/plurals).

## Left to the builder

- Exact cluster algorithm for Daily Mix (any simple, deterministic-per-day method that meets the rules above).
- Memory layout of the feature map and the incremental-update mechanics, within the measured budget.
- Visual details of the heart, cards and covers, following the existing design language (docs/DESIGN.md).
- Order of implementation, as long as each step ships working (suggested: feature map → likes/Liked Songs →
  sharing → Made for you → New releases).
