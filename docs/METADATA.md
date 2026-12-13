# Metadata providers

Vibe reads local metadata first (NFO files, embedded tags, `cover.jpg`/`poster.jpg`/`fanart.jpg`, `.lrc` files), then
asks online services for what is still missing. **TMDB** is the main source for movies and shows; on top of that Vibe
ships nine **built-in providers**, so you get rich metadata without installing plugins.

Configure them in **Admin → Server settings → Metadata**:

* **Enable** each provider and enter its **API key** where one is needed. Keys are write-only: once saved the field shows
  "Saved"; type to replace it or press × to remove it. The API never returns a key (it sends `••••`).
* **Test** makes a live request with the key in the form (saved or not) and shows what came back.
* **Priority**: providers run top to bottom and only fill **empty, unlocked** fields, so the first one that has a value wins.
  TMDB always runs first for movies and shows. MusicBrainz sits above fanart.tv and TheAudioDB by default because its
  MBIDs let those two find exact matches.
* **Preferred artwork source** per type (movies, shows, artists, albums, audiobooks): *Automatic* keeps local and TMDB art
  and lets providers fill gaps. Choosing a provider lets it replace *downloaded* artwork. Local artwork files and artwork you
  locked or uploaded are never replaced.
* **Cache**: every response (including "not found") is stored in the `metadata_cache` table. Hits are kept for the
  configured number of hours (default 168 = 7 days) and misses for up to 24 hours. Use *Clear cache* to forget everything.
* The **missing** counter on each provider shows how many items in libraries with metadata enabled it could still fill
  (for example "audiobooks without an ASIN"). **Refresh all metadata** runs every enabled provider for every library. You
  can follow its progress in *Scheduled tasks*.

Everything is free or has a free tier.

| Provider | Fills | Key | Cost / limits |
|---|---|---|---|
| [TMDB](https://www.themoviedb.org) | Movies & shows: titles, plots, cast, posters, backdrops, logos, trailers, collections, TMDB rating | Required (General tab) | Free for non-commercial use |
| [TheTVDB](https://thetvdb.com) | Shows: overview, genres, network, artwork, season posters; **episode titles/overviews/dates/thumbnails in aired, DVD or absolute order** | Required (+ optional subscriber PIN) | Free personal keys; "user-supported" keys need the user's subscriber PIN |
| [fanart.tv](https://fanart.tv) | Movies/shows: HD logos, clear art, backgrounds, disc art, banners, thumbs, season posters. Artists: backgrounds, logos, thumbs. Albums: covers, CD art (by MusicBrainz id) | Required (free personal key) | Free |
| [TheAudioDB](https://www.theaudiodb.com) | Artists: biography, genre, mood, style, formed year, country, thumb/fanart/logo/banner. Albums: description, genre, year, cover, CD art | Required (`2` works for testing) | Free key; 30 requests/minute (enforced) |
| [Audnexus](https://audnex.us) | Audiobooks: title, authors, narrators, series + position, description, genres, publisher, release date, cover, **chapters** | None | Free |
| [Open Library](https://openlibrary.org) | Audiobooks (book fallback): description, cover, first publish year, ISBN, subjects | None | Free |
| [Google Books](https://books.google.com) | Audiobooks (book fallback): description, cover, publish date, ISBN, categories, publisher | Optional | Free; without a key a small shared quota, with a free key 1,000 requests/day |
| [LRCLIB](https://lrclib.net) | Tracks: synced lyrics when there is no `.lrc` file or embedded lyrics | None | Free |
| [OMDb](https://www.omdbapi.com) | Movies/shows: **IMDb, Rotten Tomatoes and Metacritic ratings** (badges on the item page); fills missing plot, genres, content rating, poster | Required | Free key: 1,000 requests/day (enforced) |
| [MusicBrainz](https://musicbrainz.org) + [Cover Art Archive](https://coverartarchive.org) | Artists & albums: MBIDs, genres, short artist description; album cover only when the album has none | None | Free; **1 request/second** (enforced) |

The providers that need no key are **on by default**. The ones that need a key stay off until you enter one.

## Getting the keys

**TMDB.** Create a free account at themoviedb.org, then go to *Settings → API* (<https://www.themoviedb.org/settings/api>)
and request a developer key (choose "personal/non-commercial"). Either the *API Key (v3)* or the *Read Access Token* works.
Paste it on the **General** tab, or set `TMDB_API_KEY`.

**TheTVDB.** Create an account at thetvdb.com and request a v4 API key at <https://thetvdb.com/api-information>. Personal,
non-commercial keys are free. If you get a *user-supported* key, or are told a PIN is required, also enter your **subscriber
PIN** (from your TheTVDB subscription) in the PIN field. TheTVDB's licensing changes from time to time, so check its current
terms. Env var: `TVDB_API_KEY`.

**fanart.tv.** Sign up at fanart.tv, then open <https://fanart.tv/get-an-api-key/> and copy your **personal API key**.
Env var: `FANART_API_KEY`.

**TheAudioDB.** The public test key `2` works for trying it out (limited data). For a personal key, see
<https://www.theaudiodb.com/free_key> (Patreon supporters get a premium key). Env var: `AUDIODB_API_KEY`.

**Google Books (optional).** In the Google Cloud console create a project, enable the *Books API*
(<https://console.cloud.google.com/apis/library/books.googleapis.com>) and create an *API key* under *Credentials*.
Restrict it to the Books API. Env var: `GOOGLE_BOOKS_API_KEY`.

**OMDb.** Request a free key at <https://www.omdbapi.com/apikey.aspx> (it is e-mailed to you and needs one click to
activate). The free key allows 1,000 requests a day. Vibe stops calling OMDb for the rest of the day once that is used
up, and the cache avoids repeat lookups. Env var: `OMDB_API_KEY`.

**Audnexus, Open Library, LRCLIB and MusicBrainz** need no key.

The env vars only seed the defaults; a key saved in the UI wins.

## Episode orderings (TheTVDB)

Some shows, anime especially, are released in an order different from how they aired. Open a show, choose **Edit metadata**
and set **Episode order**:

* **Aired order**: the default. TMDB matches episodes; TheTVDB only fills gaps.
* **DVD order**: episodes are matched against TheTVDB's DVD order (`S01E01` = the first DVD episode).
* **Absolute order (anime)**: episode numbers are absolute (`Show - 105.mkv` → episode 105). Files in season 1, or with no
  season, are matched by absolute number.

Saving re-matches the episodes in the background. With DVD or absolute order (or when TMDB isn't configured), TheTVDB's
titles, overviews, air dates and thumbnails replace the unlocked episode fields. The setting is stored per show in the item's
`extra.episodeOrder` and survives rescans. Enable TheTVDB first.

## Audiobooks and ASINs

Audnexus looks books up by **Audible ASIN** only; it has no title search. Vibe finds the ASIN, in this order:

1. an ASIN already on the item (set by **Fix match**);
2. the folder or file name: `Project Hail Mary [B08G9PRS1K]`, `Project Hail Mary (B08G9PRS1K).m4b`, or
   `B08G9PRS1K - Project Hail Mary` (10-digit ISBN-style ASINs of older books must be in brackets);
3. the first file's `ASIN` / `AUDIBLE_ASIN` tag (as written by tools such as Libation, OpenAudible or Mp3tag).

Vibe does **not** use Audible's undocumented catalogue search. When no ASIN is found, **Google Books** and
**Open Library** fill the description, cover, year, ISBN and subjects by title + author ("(Unabridged)" and similar noise is
stripped). To pin a book to the exact Audible edition, open it, choose **Edit metadata → Fix match**, pick *Audnexus (ASIN)*
and paste the ASIN from the book's Audible URL (`audible.com/pd/…/B08G9PRS1K`).

Audnexus chapters are shown on the book when the files have no embedded chapters. The series and position fill in when the
folder layout and tags don't name one.

## Fix match

For movies, shows, artists, albums and audiobooks: **Edit metadata → Fix match…**. Search the provider for the item's type
(TMDB or TheTVDB for shows; MusicBrainz for music; Audnexus by ASIN, Google Books or Open Library for audiobooks) and pick
the right entry. Vibe drops the old match's ids and downloaded artwork, then re-fetches everything in *replace* mode:
unlocked fields take the new match's values. Locked fields and local or uploaded artwork stay. Seasons and episodes follow
their show.

## Lyrics (LRCLIB)

When a track has no `.lrc`/`.txt` file next to it and no embedded lyrics, Vibe asks LRCLIB by track title, artist, album
and duration. Synced lyrics are preferred, then plain lyrics. Hits and misses are cached, so each track is looked up at most
once per cache period. Turn the LRCLIB toggle off to stop all lookups.

## Ratings (OMDb)

OMDb adds `Item.ratings` = `{ imdb, rottenTomatoes, metacritic }`, and TMDB adds `tmdb`. The web item page shows them as
badges next to the star rating.

## MusicBrainz, AcoustID and ListenBrainz

### Tags Vibe reads (MusicBrainz Picard)

The best way to get exact music metadata is to tag your files with [MusicBrainz Picard](https://picard.musicbrainz.org)
(or beets / foobar2000 with the MusicBrainz plugin). Vibe reads the ids and never writes to your files:

| Vorbis (FLAC, Ogg, Opus) | ID3 (MP3) | MP4 (M4A/ALAC) | Stored as |
|---|---|---|---|
| `MUSICBRAINZ_TRACKID` | UFID `http://musicbrainz.org` | `MusicBrainz Track Id` | track recording MBID |
| `MUSICBRAINZ_RELEASETRACKID` | TXXX `MusicBrainz Release Track Id` | `MusicBrainz Release Track Id` | track |
| `MUSICBRAINZ_WORKID` | TXXX `MusicBrainz Work Id` | `MusicBrainz Work Id` | track |
| `ACOUSTID_ID` | TXXX `Acoustid Id` | `Acoustid Id` | track |
| `MUSICBRAINZ_ALBUMID` | TXXX `MusicBrainz Album Id` | `MusicBrainz Album Id` | album release MBID |
| `MUSICBRAINZ_RELEASEGROUPID` | TXXX `MusicBrainz Release Group Id` | `MusicBrainz Release Group Id` | album release group |
| `MUSICBRAINZ_ALBUMARTISTID` / `MUSICBRAINZ_ARTISTID` | TXXX `MusicBrainz Album Artist Id` / `… Artist Id` | same | artist MBID / track credits |
| `ARTISTS`, `ALBUMARTISTS` | TXXX `ARTISTS` | `ARTISTS` | track credits (multi-value) |
| `RELEASETYPE`, `RELEASESTATUS` | TXXX `MusicBrainz Album Type` / `… Album Status` | same | album release type / status |
| `ORIGINALDATE` / `ORIGINALYEAR`, `LABEL`, `CATALOGNUMBER`, `BARCODE`, `DISCSUBTITLE` | TDOR, TPUB, TXXX | same | album facts, disc titles |

Keys are compared case-insensitively; values that aren't valid UUIDs are ignored; multi-valued ids may be joined with
`;`, `/` or repeated. ffprobe shows only the first value of a multi-valued ID3 TXXX frame and doesn't show UFID, so MP3s
are also read directly for those.

**What the ids change:**

* **Grouping.** With MBIDs, albums are told apart by release MBID (the deluxe and standard editions of an album stay
  separate even with the same name), artists by artist MBID (two different bands called "Nirvana" stay apart; "Beyonce"
  and "Beyoncé" with the same id are one artist). Files without ids are grouped by name exactly as before, so existing
  libraries keep their item ids. The first rescan after upgrading re-reads the tags of every music file once.
* **No searching.** The MusicBrainz provider uses tagged ids directly. A tagged release is fetched once
  (`/release/<id>?inc=recordings+artist-credits+release-groups+labels`) to fill the release group, release type, label and
  catalogue number, and the **recording MBIDs and artist credits of tracks that don't have them** (matched by disc + track
  number when the length is within ±3 s or the title agrees, else by title + length). Albums whose tracks all have ids are
  not looked up again.
* **Multi-artist credits.** "A feat. B & C" is stored as three credited artists with their join phrases: each name links
  to its artist page, featured artists' pages list the track under **Appears on**, and search finds it by any of them.
  Without tags, an artist string is split on `feat.`, `&`, `x`, `,` … only when every part is already an artist in the
  library and the whole string isn't (so "Simon & Garfunkel" stays one artist).
* **Artist pages** group the library's albums by release type (Album, EP, Single, Live, Compilation, Soundtrack, Remix,
  Demo) with a type filter, show **Missing from your library** (the artist's official release groups on MusicBrainz, cached
  for 7 days, compared by release-group MBID, then by title + year) with a one-click **Request** / **Monitor in Lidarr**
  (the normal request flow, permissions and quotas; Lidarr gets the release-group MBID as `foreignAlbumId`), and
  **Members / Member of / Collaborations / Related** from MusicBrainz relationships plus **Similar artists** from the
  ListenBrainz labs API. Server settings → Metadata → Music identification chooses which types "missing" leaves out
  (singles, compilations, live albums and other releases are hidden by default).

### AcoustID: identify by sound

For files with no tags (or wrong ones) Vibe can fingerprint the first two minutes with Chromaprint and look the sound up
on [AcoustID](https://acoustid.org):

1. **Fingerprinter.** `fpcalc` (Debian/Ubuntu package `libchromaprint-tools`, included in the Docker image) on the
   `PATH` or at `VIBE_FPCALC`; otherwise an ffmpeg built with `--enable-chromaprint` (`ffmpeg -muxers | grep chromaprint`).
2. **Key.** AcoustID needs a free *application* key: sign in at acoustid.org, open
   [acoustid.org/new-application](https://acoustid.org/new-application), register "Vibe" (any version / website) and
   paste the API key under Server settings → Metadata → Music identification (write-only, shown as ••••).
3. **Use.** Edit a track → **Identify by sound…** shows the matches with their score; picking one stores the title,
   credits, recording MBID and AcoustID id **in the database only** (your files are never modified, and a rescan keeps it).
   The **Identify untagged tracks** task (Server settings → Tasks, or the button in the settings) checks tracks with no
   recording MBID and no artist or title tag; turn on *Identify untagged tracks automatically* to run it after scans and
   daily, and set *Apply matches automatically from score* (e.g. 0.9) to apply confident matches without asking.
   With that switch on, song recognition (below) also identifies every other track without a recording MBID: for tracks
   that already have artist and title tags it stores only the recording MBID and AcoustID id (score 0.9 or more) and never
   changes the title or credits. The task and the identification after scans follow only the AcoustID switch, not the
   song recognition switch.

Lookups are limited to 3 per second and cached for 30 days; only fingerprints and durations are sent.

### Song recognition

The **Recognise music** task (every 12 hours while *Recognise songs online* is on, the default; **Recognise now** under
Server settings → Metadata → Music identification → Song recognition) gives each song genre tags of its own, so radio,
Endless, Play as mix, Your DJ and Made for you can place songs whose files have vague or no genre tags:

1. **Identify** (AcoustID, only with a key and *Identify untagged tracks automatically* on): tracks without a recording
   MBID, as described above.
2. **Recording tags** into `track_genres`, from each source the settings allow:
   * **MusicBrainz** (while the MusicBrainz provider is on): the recording's genres and tags by recording MBID; a track
     without one is first matched by a strict artist + title search (score ≥ 95, same artist credit, title and length
     agree).
   * **ListenBrainz** (while the MusicBrainz provider is on): recording-level tags, 25 recording MBIDs per request, only for
     tracks with a stored recording MBID (a track matched only by the MusicBrainz search gets none).
   * **Last.fm** (only with an API key in Server settings → Last.fm): `track.getTopTags` by artist and title.
3. **Similar artists** (while the MusicBrainz provider is on): the ListenBrainz labs similar artists of each library artist
   with an artist MBID, linked to library artists and stored in `artist_similarity`; rechecked weekly.

Each source's answer is remembered in `recognition_checks`, so a rerun asks only about new tracks, tracks whose recording
MBID changed, and checks older than 90 days; a run handles up to 1,500 tracks. Only the 20 heaviest tags per source and
track are kept. Online tags count only when they name a known style or Christmas ("seen live", "favourites", "british" are
dropped). The Christmas signal comes only from a song's own tag and its MusicBrainz, ListenBrainz and Last.fm recording
tags, never from artist genres. An online source says Christmas only with whole-word Christmas tags ("christmas",
"xmas music", "Weihnachten"; a bare "noel" or "holiday" only next to a music word, no negations such as "not christmas")
that hold at least a fifth of that source's tag count, so a "noel gallagher" or a low-count tail tag does not count.

**Displayed genres never change**: `items.genres` of tracks, albums and artists is not written and media files are never
touched; the tags only feed the style used by radio, mixes, Your DJ and Made for you. A track whose genres an admin edited
(locked) uses only those genres, and ignores online Christmas tags; the **Christmas music** override in the edit dialog
still applies. Server settings → Metadata → Music identification shows tracks, identified tracks, tracks with song genres,
artists linked to similar artists, tracks with sound measured, tracks with a learned style and the learner's accuracy.
"Sound measured" shows how many of all tracks are measured; "Styles learned from sound" counts only songs whose learned
style is in effect (songs whose genres give no family). `server/scripts/music-eval.ts` prints which source decides each
track's family (own tags, online, album, artist, learned or none) without and with the stored online tags, the learner's
held-out accuracy and whether it is trusted (`isTrusted`, the same rule the server uses).

#### Learned styles

The end of the **Analyse music for DJ mode** task also runs the style learner (`server/src/services/music/learner.ts`).
It learns what each family sounds like from the songs whose family is known and gives a style to the songs that have no
genre at all, from how they sound. **Genres you or your tags set are never changed.** Nothing leaves the server.

- **Method**: k-NN with k = 15 over library-z-scored sound vectors (see AUDIO.md), never counting the song's own album.
  Examples are songs whose family comes from their own tags, online tags or album genres (album labels weigh 0.6; at most
  10,000 examples). It needs at least 200 examples and 2 families.
- **Who gets a prediction**: only songs whose genres give no family at all (no family from their own tags, online tags,
  album or artist genres), at confidence 0.4 or more. Never songs with their own tags, online tags that name a genre, or
  genres an admin locked. Predictions are stored in `track_genres` with source `learned`; displayed genres and files
  never change.
- **Weight**: a learned style always weighs 0.25 (`SOURCE_WEIGHT.learned`), below every tag source, and it is only used
  for a song with no family, so it never outranks or replaces an album or artist genre (edited and locked or not).
  Learned rows on a song that has a family (stored by an older learner, or before the song got a tag) are ignored.
- **Trust** (`isTrusted` in `learnerState.ts`): the accuracy gate. On up to 2,000 held-out songs with their own or online
  tags, predictions with confidence 0.8 or more must be right at least 85 % of the time, over at least 50 such songs.
  Trust decides only whether a learned Christmas counts; learned styles fill songs with no family either way. A state
  saved before learner version 2 (no high-confidence count) is not trusted until the next full run.
- **"Learner accuracy"** in the admin page is the overall held-out accuracy over every prediction, so a trusted learner
  can show a lower number. It shows **not yet** until the learner has something to learn from and to check itself on:
  at least 200 tagged songs with measured sound, in at least two genre families, some of them with genres of their own
  or online genres (a library whose songs only repeat their album's genre has nothing to hold out).
- **Christmas**: a learned Christmas share counts at probability 0.8 or more, with at least 20 Christmas examples, and
  only once the learner is trusted. It applies only to songs with no family and without a track or album override, and
  never makes an album Christmas.
- **When it runs**: it retrains fully when the learner or sound version changes, the number of examples changes by 2 % or
  more, or the labels changed and the last full run is over 7 days old; otherwise it only predicts new songs and songs
  whose sound was measured again (a new measurement drops the song's learned rows). `learnerState.ts` keeps its state
  (accuracy, high-confidence measurements, trusted, samples, predicted).

### ListenBrainz

Each user can connect [ListenBrainz](https://listenbrainz.org) under Settings → Connected services with their **user token**
(listenbrainz.org → Settings → User token; stored write-only). A self-hosted ListenBrainz API URL can be set too (only
admins may use a local-network address).

* **Listens.** "Playing now" when a track starts and a listen once half of it or 4 minutes were played (whichever is less),
  with `recording_mbid`, `release_mbid`, `release_group_mbid`, `artist_mbids`, `track_mbid`, `work_mbids`, `tracknumber`,
  `duration_ms`, `media_player`/`submission_client` "Vibe" and versions. The same events reach Last.fm: players, the DJ mix
  player and Subsonic apps' `scrobble` calls all go through one dispatcher.
* **Offline queue.** Listens that can't be sent (network down, 5xx, rate limit) are kept in the database and sent later as
  `import` batches (oldest first, every 5 minutes, after the next successful listen, or with **Send now**). Vibe follows
  `X-RateLimit-Remaining` / `X-RateLimit-Reset-In`; rejected (400) listens are dropped one by one so they don't block the rest.
* **Loves and hates** (optional): favourites and ratings of 4★ or more send `love`, 1★ sends `hate` for tracks with a
  recording MBID.
* **From ListenBrainz** on the music library page: your Weekly Jams, Daily Jams, Weekly Exploration and collaborative-filtering
  recommendations, matched to library tracks by recording MBID (else artist + title). Play them, **Save as playlist**, or
  request the artists of missing tracks in Lidarr.

## Plugins

The example plugins **omdb-ratings** and **musicbrainz** keep working: plugin providers run after the built-in ones and also
fill only empty fields. The **musicbrainz** plugin keeps its own once-a-second queue next to the built-in one, though, so
running both doubles the requests to MusicBrainz and makes "busy" replies (503) more likely. Uninstall the plugins once the
built-in providers are enabled.

## Privacy and network use

* Requests carry only search terms (titles, years, artist/album names, track durations) and ids (TMDB/IMDb/TheTVDB ids,
  MBIDs, ASINs). They never carry user names, play history or file paths.
* Every request sends `User-Agent: Vibe/<version> ( https://github.com/Bucifer6/MediaMax )` (the project's page as the
  contact MusicBrainz asks for; nothing about your server), has a 15-second timeout, and goes through a per-service
  client-side rate limit (MusicBrainz 1/s, TheAudioDB 30/min, Open Library ~2/s, others ~5–10/s).
* A `429` or `503` holds that whole service for a while (from a second, doubling up to 5 minutes, or as long as its
  `Retry-After` asks, up to an hour) and is logged once. The titles it turned away are not counted as failures: the next
  scan or retry asks again.
* Images from providers are downloaded and cached by the server (through the SSRF guard for third-party URLs), so clients
  never contact the providers.
* A first scan of a large music library takes a while because of MusicBrainz's 1 request/second (about 2 requests per album
  or artist). Later scans only look up new items. Albums tagged with a release MBID need no search request.
* AcoustID gets fingerprints and durations (3 requests/second); the ListenBrainz labs API gets artist MBIDs. ListenBrainz
  gets a user's own listens and feedback only after that user connects their token.
* Song recognition sends only song identities: fingerprints and durations to AcoustID, recording MBIDs and artist + title
  searches to MusicBrainz (1/s), recording MBIDs to ListenBrainz (2/s), artist + title to Last.fm
  (4/s, with the server's API key), artist MBIDs to the ListenBrainz labs API. Never anything about a user: no history,
  likes or user ids. At most one request per service is in flight, and the task runs as a heavy background task so it
  never holds up playback. MusicBrainz and ListenBrainz run only while the MusicBrainz provider is on, Last.fm only with an
  API key, AcoustID only with a key and automatic identification on, and nothing runs with *Recognise songs online* off.

## Self-hosted mirrors and testing

Each service's base URL can be overridden with an env var (used by the test suite's mock servers):
`VIBE_TVDB_API_BASE`, `VIBE_FANART_API_BASE`, `VIBE_AUDIODB_API_BASE`, `VIBE_AUDNEXUS_API_BASE`,
`VIBE_OPENLIBRARY_API_BASE`, `VIBE_OPENLIBRARY_COVERS_BASE`, `VIBE_GOOGLEBOOKS_API_BASE`,
`VIBE_LRCLIB_API_BASE`, `VIBE_OMDB_API_BASE`, `VIBE_MUSICBRAINZ_API_BASE`, `VIBE_COVERART_API_BASE`,
`VIBE_LISTENBRAINZ_API_BASE` (default for users without their own server URL), `VIBE_LISTENBRAINZ_LABS_BASE`,
`VIBE_ACOUSTID_API_BASE`, `VIBE_LASTFM_API_BASE`
(and `VIBE_TMDB_API_BASE` / `VIBE_TMDB_IMAGE_BASE` for TMDB's API and image server).
