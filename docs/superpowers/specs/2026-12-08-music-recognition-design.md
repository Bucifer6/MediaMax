# Better song and genre recognition for music recommendations

Status: draft for approval · 2026-12-08 · owner + Claude

## Why

The owner's household finds that song radio, Endless and Your DJ jump between unrelated music: rock, then dance,
then drum and bass, and a lot of Christmas carols that have nothing in common with what was playing. They want
suggestions that stay in the same kind of music, the way Spotify radio and Plexamp's sonic mixes do. Doing that
needs a better understanding of each song: which song it is, what genre and style it is, and what it sounds like.

What we found in the code (2026-12-08):

- **The picker values beat-matching over style.** Radio, Endless and Your DJ all use one DJ scorer
  (`server/src/services/dj/mix.ts` `scoreCand`). Key (0.30), tempo (0.30) and energy (0.25) together outweigh genre
  (0.15) and sound (0.12 + 0.08). A 120 BPM rock song in a matching key is followed by a 122 BPM house track.
- **Tracks that have not been analysed get a free pass.** With no analysis, a candidate scores a flat 0.25 + 0.08 =
  0.33 (`mix.ts:430-433`), more than a typical analysed track that isn't a close beat-match (about 0.15-0.2). Newly
  added albums (Christmas albums in December, say) float to the top until the 6-hourly analysis reaches them.
- **Radio forgets its seed.** Top-ups (`web/src/player/music.tsx` radio effect) send `seedItemId: undefined` and the
  history; `resolveSeed` then takes genres from the last track only and the "sounds like" anchor becomes the last
  track, so the radio random-walks away from the song it started from.
- **Genres are mostly per album, not per song.** Tags, MusicBrainz (release group), Deezer and TheAudioDB give album
  or artist genres; a compilation gives every track the same list; untagged files get nothing. Genre names are not
  normalised ("Drum & Bass", "dnb", "Drum 'n' Bass" are different genres to the scorer) and there is no notion of a
  genre family.
- **The sound fingerprint is coarse.** `dsp.ts timbre()` is 26 numbers (MFCC means/deviations, centroid,
  flatness): fine for DJ transitions, too coarse to tell rock from house reliably.
- **Data we already fetch is not used for picking.** ListenBrainz similar artists (`music/musicbrainz.ts
  similarArtists`) only appear on the artist page. AcoustID identification runs only for untagged tracks.
- **"More like this" for a song** (`items.ts similarItems`) matches any one shared genre and is random when the
  track has no genre.
- **Nothing knows what a Christmas song is.** No code treats holiday music specially; it competes as ordinary music.

## Goals

1. Radio and Endless stay in the same kind of music as what they started from, and keep doing so after an hour of
   top-ups. Your DJ keeps a current style across its segments and only moves to related styles gradually, or
   elsewhere when asked.
2. Every song gets per-song genre and style information, normalised to one vocabulary with families (Rock, Electronic,
   …) and styles (Hard Rock, Drum and Bass, Deep House, …).
3. A much richer "sounds like" fingerprint from a local AI model that listens to each song (stage 2), like Plexamp's
   sonic analysis, working offline and on untagged files.
4. Christmas music is recognised and only played when asked for:
   - Radio, Endless and Your DJ only play Christmas songs when they were started from a Christmas song or the
     person asked for Christmas music (Your DJ request "play Christmas music", genre filter, play rules).
   - Started from a Christmas song, they stay Christmas.
   - In the Christmas season (1 December – 6 January) there is a separate **Christmas mix**: a Made for you playlist
     and a Your DJ suggestion. Christmas songs are not mixed into everything else.
5. DJ mode (Automix / "DJ mix" and Your DJ's mixing) stays inside the same group of similar songs and then picks the
   most beat-mixable one from it: a less smooth blend is preferred to a jump to another genre.

## Non-goals

- The playlist transfer tool (Spotify, Deezer, Tidal, YouTube, YouTube Music, Plex …): a separate project, designed
  next.
- Changing the genres shown on album and track pages, or writing anything to media files. Recognition feeds the
  recommendations; displayed genres stay as they are (tags, providers, admin edits).
- Other occasions (Halloween, birthdays). The occasion flag is designed so they can be added later.
- Mood playlists ("sad", "focus"), lyrics analysis, a new recommendation UI.

## Anti-goals (a failure even if it works)

- Christmas carols in ordinary radio, Endless, Your DJ, Daily Mix or Discover Weekly, in any month.
- A radio that says "not enough music" or stops on a small or very mixed library. It must widen gracefully: same
  style, then same family, then related families, then anything, never nothing.
- Listening history, likes or anything about a person sent to an outside service by this feature. Only song
  identities (fingerprints, MusicBrainz ids, artist/title) go out, as metadata lookups already do.
- A server that feels sluggish: every new analysis runs in the background at low priority, a track at a time, and
  playback and transcodes come first (as `dj-analysis` and stem separation already do).
- Breaking installs: no native addon in the base install (the release is a single executable and the Docker build
  assumes no native addons, `Dockerfile:6-8`). Older phone/TV apps keep working against the new server.

## Constraints (from the codebase)

- Scoring and candidate selection: `server/src/services/dj/mix.ts` (`candidatesFor`, `resolveSeed`, `scoreCand`,
  `pickNext`, `buildMix`, `orderTracks`). Radio and Endless use `buildMix` (`POST /dj/mix`); "Play as mix" uses
  `orderTracks` (`POST /dj/order`). Your DJ's normal segments (On repeat, Throwbacks, Forgotten favourites, Deep
  cuts, Recently added, genre, decade, mood) are SQL pools with no seed, ordered 4–6 at a time by `orderTracks`
  (`dj/session.ts pickBatch`); only typed requests use `buildMix` (`dj/session.ts:417`). `orderTracks` also orders
  the Made for you lists, generated in `music/madeForYou.ts` (On Repeat, Daily Mix 1–4, Discover Weekly, New on
  <server>).
- Automix is on by default in the web and phone/TV apps (`AUTOMIX_DEFAULT = true`).
- The in-memory feature map (`music/featureMap.ts`) holds every track's genres (track, else album), bpm, key,
  energy and timbre; it is rebuilt incrementally when tracks or analyses change. New per-track features belong there.
- Analysis: `dj/analysis.ts` decodes 11 kHz mono PCM with FFmpeg at low priority, two workers, `ANALYSIS_VERSION`
  triggers lazy re-analysis; scheduled through `services/tasks.ts` (`dj-analysis`, every 6 h).
- AI runtime precedent: stem separation downloads onnxruntime-node on first use, verified by hash, only for this
  platform (`services/ortNode.ts`: Windows x64/arm64, Linux x64/arm64 glibc, macOS arm64) and runs the model in a
  forked child process at below-normal priority (`separation/native.ts`, `separation/child.ts`); the model is
  downloaded and pinned by SHA-256 with an admin override URL (`services/stems.ts`).
- Song identification: AcoustID (`music/acoustid.ts`, needs the admin's application key; Chromaprint via fpcalc or
  FFmpeg), file tags carry MusicBrainz recording ids (`music/tags.ts`). Outside lookups go through
  `metadata/http.ts providerFetch` (rate limits, caching, base-URL overrides). Last.fm has an API key setting
  (`settings.ts lastfm`).
- Per-person consent (`ai/hosted.ts`, release 1.0.2) covers hosted AI receiving someone's data. Song identity
  lookups carry no personal data and are server metadata, like the existing MusicBrainz/Deezer lookups.
- Clients: web (`web/src/player/music.tsx`), TV mode and the phone/TV app (`apps/mobile/src/state/music.tsx`,
  `state/dj.tsx`) call `POST /dj/mix` for radio and Endless; old app versions in the stores must keep working.
- Everything user-facing is translated (en, ro, es, fr, it) and admin help explains settings.
- Tests live in `server/test` (`dj.test.ts`, `feature-map.test.ts`, `your-dj.test.ts` …).

## Approaches considered

- **A. Online identification and tags only.** Identify every song (tags, AcoustID), fetch per-song genres and
  similar-artist data from MusicBrainz, ListenBrainz and Last.fm. Accurate for well-known music, cheap on the
  server; weak for obscure tracks, edits and bootlegs; needs internet.
- **B. A local AI model only.** A pre-trained audio model labels every song's genre/style and gives a rich "sounds
  like" fingerprint, offline and for every file. Costs a runtime + model download and hours of background CPU on a
  NAS; cannot know that a song is a Christmas song unless it sounds like one.
- **C. Both, in two stages (chosen; stage 2 later changed to our own learner, see Stage 2).** Stage 1: fix the picker and add online identification, per-song genres,
  similar artists and Christmas recognition. Stage 2: add the local AI model. The model gives every song a style
  and a sound fingerprint; online data names genres where a song is recognised and adds "people who play this play
  that". Picked by the owner on 2026-12-08 because it fixes what they hear quickly and ends up closest to Spotify
  and Plexamp.

DJ-mode behaviour: **similarity first, then beat-matching inside the similar group** (owner, 2026-12-08). The
alternative, keeping beat-matching dominant in DJ mode, was rejected: it is what produces the genre jumps.

Christmas behaviour: exactly as in Goal 4 (owner, 2026-12-08).

Your DJ segments (owner, 2026-12-08), after the review found that the segments mix genres on purpose:
- (a) Keep segments as they are; only Christmas and smoother ordering. Rejected: segments would still jump genres.
- (b) One style per segment, changing genre between segments. Rejected: still jumps, just less often.
- **(c) The session keeps a current style (chosen).** Segments are filtered to it; the session moves only to related
  styles, gradually; a big change only when the person presses "switch it up" or asks.

## Design

### Stage 1a — the picker (no new data needed)

1. **Two-step choice.** For every next track:
   - *Similarity* `S(c)` to the mix's **anchor profile** (below): style/family match, sound (embedding when stage 2
     has run, else the z-scored timbre), similar-artist score, era closeness, and the person's taste (likes,
     ratings, skips as today).
   - **Radio and Endless** pick the best `S(c)` plus a small flow term (energy close to the target, tempo not wildly
     different), roughly 80/20.
   - **DJ mode** (Automix / DJ mix on, Your DJ) takes the top ~40 by `S(c)` and picks the most mixable of those by the
     existing key/tempo/energy scoring.
   - *Claude's call:* the request gets `mode: 'radio' | 'mix'`; a missing `mode` means `'radio'` so older apps get
     the fixed behaviour. Clients send `'mix'` whenever Automix is on, which is the default. Both pickers stay inside
     the similar group, so most people hear the beat-matched one, and blends are smoother. The coherence tests
     cover both pickers, `'mix'` first.
2. **Widening ladder.** The candidate set is the anchor's styles; if fewer than ~50 allowed tracks are left there,
   widen to the family, then related families (a small fixed table: e.g. House ↔ Techno ↔ Electronic, Hard Rock ↔
   Metal), then everything. A radio never runs dry.
3. **Anchor profile.** The style mix and sound centroid of the seed (song, album, artist or playlist), blended with
   the last three played tracks at about 60/40 so a radio can drift a little but not walk away. Top-ups keep the
   anchor: the request gets `anchorId` (radio seed). The server also returns it in `mix.request`, which the web
   client already reuses for top-ups. When it is missing (older apps), the server uses the first id of `history`;
   radio queues start with the seed, but clients send only the last 200 ids, so this fallback drifts after about 200
   tracks, which is acceptable for old apps. Endless anchors on the style profile of the last ~10 tracks of the
   source it continues: for a single-style source that is the source's style, and for a mixed library it is
   whatever was playing when the source ran out. Typed Your DJ requests anchor on their seed, as today.
4. **No free pass for unanalysed tracks.** Missing tempo/key/energy count as the library average for those terms,
   never as a bonus. A track picked without analysis is queued for analysis on demand (the existing
   `analyseOnDemand` / `upgradeLazily`).
5. **"More like this" for songs** (`GET /items/:id/similar` for tracks) uses `S(c)` against that song.
6. **Play as mix (`orderTracks`) groups by style.** A source with mixed styles (a whole library, a folder, several
   genres, an artist's catalogue, a mixed playlist) is ordered into runs of one style or family, beat-matched within
   each run. Runs follow each other through related families where possible, so a library mix moves rock → hard
   rock → metal rather than rock → house → rock. A single-style source is ordered as today. This also applies where
   `orderTracks` orders Made for you lists and Your DJ batches (*Claude's call*: those pools are already themed, and
   grouping only makes them smoother).
7. *Claude's call:* Subsonic `getSimilarSongs` / `getSimilarSongs2` (used by Symfonium and other clients for radio)
   return the same radio picks; currently they are not implemented.

### Your DJ: a session that keeps its style (stage 1a)

1. **Current style.** Each Your DJ session holds a style profile (styles with weights, their family, a sound
   centroid). *Claude's call:* a new session starts from the style the person has played most recently at this time
   of day (from `play_history`), falling back to their most-played family overall, then to the library's largest
   family.
2. **Segments are filtered to it.** Every segment builder (On repeat, Throwbacks, Forgotten favourites, Deep cuts,
   Recently added, decade, mood) draws its pool only from tracks near the current style, using the same widening
   ladder as radio (styles → family → related families). A segment that has fewer than 4 tracks at the family +
   related level is skipped this time. Genre segments are only offered for styles in or related to the current
   family. Labels can name the style where it helps ("90s rock", "Deep cuts: indie") (*Claude's call*).
3. **Ordering inside a batch** uses the DJ-mode picker: the most similar first, then the most mixable among them
   (the `orderTracks` path gets the same two-step choice as `buildMix`).
4. **Gradual movement.** After each batch the profile is blended a little towards what was played, as for the radio
   anchor, so the session can move from rock to hard rock or indie over several segments. A move into a related
   family is announced by the DJ (voice or caption, as segment changes already are). It never jumps to an unrelated
   family by itself.
5. **Big changes on request.** "Switch it up" (the existing `switchSession`) picks a different family the person
   listens to and resets the profile to it, announced. A typed request ("play some jazz") sets the profile to the
   request. The Christmas suggestion in season sets it to Christmas.
6. **Christmas** is outside the profile unless the session was switched to Christmas, as in the Christmas section.
7. The profile is part of the session state the server already keeps for a few hours. An expired session that
   restarts silently (`music.tsx` 404 path) starts from the style of the client's recent history.

### Stage 1b — per-song genres, identification and similar artists (online)

1. **One genre vocabulary** (`server/src/services/music/genres.ts`, new): ~25 families and their styles, with
   aliases and spelling variants in the five UI languages mapped to a canonical style (e.g. "dnb", "Drum & Bass",
   "Drum 'n' Bass" → Drum and Bass, family Electronic). Unknown tags are kept as-is with no family. The AudioSet
   music genres (stage 2) map onto the same vocabulary.
2. **Per-song genres** in a new table `track_genres(item_id, style, family, weight, source)`, resolved by source in
   this order: the track's own tag (when it differs from its album's), MusicBrainz recording genres/tags,
   Last.fm track top tags (only when the admin set a Last.fm key), ListenBrainz recording tags, then album and artist
   genres. Weights fall with source rank and tag count. The feature map carries the resolved styles (interned ids)
   instead of the raw genre strings.
3. **Song identification.** A track's MusicBrainz recording id comes from its tags; tracks without one are
   identified by AcoustID when the admin has an AcoustID key (extends the existing auto-identify task from
   "untagged" to "no recording id"; it stores the recording id only and changes titles only for untagged tracks, as
   today). Without a recording id, artist + title lookups are used where the provider supports them.
4. **Similar artists** from ListenBrainz (`similarArtists`, already implemented) for every library artist with a
   MusicBrainz id, linked to library artists and stored in `artist_similarity(artist_id, similar_id, score)`;
   refreshed weekly by a background task and used in `S(c)`.
5. **Background task** "Recognise music" (tasks.ts): identification, per-song tags and similar artists for new and
   changed tracks, throttled to each provider's rate limit, resumable, with progress. Responses are cached as
   provider responses are today.
6. **Privacy:** only song identities go out (Chromaprint fingerprints, MusicBrainz ids, artist/title), through
   `providerFetch` and the admin's provider settings, like existing metadata lookups. No per-person consent is
   needed because nothing about a person is sent. The privacy policy and admin help say what is looked up where.

### Knowing what kind of song it is when the tags are wrong (owner, 2026-12-08)

The owner added this goal: the server should understand what kind of song each one is even when its metadata is
missing or inaccurate. Stage 1b does this in four ways:

1. **Identity comes from the sound.** Any track without a MusicBrainz recording id is fingerprinted when
   auto-identify is on, not only untagged tracks. The fingerprint names the recording even when the file's artist or
   title tags are wrong. Tagged tracks get only the id; their titles are left alone.
2. **Per-song evidence outvotes inherited labels.** A song's styles are a weighted vote over every source. A genre
   that a track only inherits from its album or artist, such as a compilation tagged "Rock" throughout, is outvoted
   when the recording's own MusicBrainz, ListenBrainz and Last.fm tags agree on something else. A track tag that
   differs from its album's is always kept. Genres the admin locked are final.
3. **Noise is ignored.** Online tags count only when they map to the genre vocabulary. Opinion and trivia tags
   ("seen live", "favourites", "british") are dropped.
4. **Similar artists fill gaps.** A song with no usable genre still ranks close to its seed when its artist is
   similar to the seed's artist.

Stage 2 finishes the job for songs that nobody online knows: the learner predicts their style from the sound.
*Claude's call, confirmed in the stage 2 plan:* a high-confidence learned style may outrank genres a track only
inherits from its album or artist, but never the track's own differing tag, its online recording tags or an admin
choice. High confidence also needs the learner to have proved itself on held-out tagged songs
(`docs/superpowers/plans/2026-12-08-music-recognition-stage-2.md`).

### Christmas music (stage 1, improved by stage 2)

1. **Recognition** sets `occasion = 'christmas'` on a track (new column or table; *Claude's call:* a generic
   `occasion` text so Halloween can follow). Signals:
   - holiday genres/tags from any source in the five languages (Christmas, Xmas, Holiday, Noël, Navidad, Natale,
     Crăciun, Weihnachten…);
   - album or track title keywords from a curated list (Christmas, Xmas, Noël, Jingle Bell(s), Silent Night,
     Feliz Navidad, O Holy Night, Santa Claus…);
   - stage 2: the model's "Christmas music" probability (AudioSet has that class; verified in the ontology).
   - An album is Christmas when its title/genres say so or at least half its tracks are flagged: then all its tracks
     are.
2. **Admin override** per album and per track: Christmas music Auto / Yes / No (web admin edit dialog and the app's
   admin edit), for false positives such as a band called "Christmas Island" or a carol on an ordinary album.
3. **Where Christmas songs may play:**
   - Radio, Endless, Your DJ: excluded unless the anchor is Christmas or the request asked for Christmas (genre filter,
     a Your DJ request matched by `parsePromptRules`, a play-rules preset). With a Christmas anchor, the candidates are
     Christmas songs only while at least ~15 are left, then Christmas first.
   - Made for you: excluded from Daily Mix and Discover Weekly; On Repeat and New on <server> are unchanged (they
     report what was played or added).
   - Anything the person chose directly (an album, a playlist, shuffle of either, a smart playlist, search) is
     untouched, including when an album or playlist is played as a mix.
   - Play as mix of a broad source (a whole library, a folder, an artist's catalogue, several genres) leaves
     Christmas songs out unless the source itself is Christmas (a Christmas genre, album or playlist), *Claude's
     call*, because a library mix in December should not be half carols.
   - Your DJ segments (On repeat, Throwbacks…) leave Christmas songs out, except the seasonal Christmas suggestion
     and typed requests for Christmas.
   - Play rules and genre filters keep matching the raw genres people see; the server also maps requested genres
     through the vocabulary's aliases, so "Christmas", "Xmas" and "Holiday" all count as asking for Christmas.
4. **Christmas season** (1 December – 6 January, *Claude's call*, fixed dates in the server's time zone):
   - a **Christmas mix** Made for you playlist per person (their liked and played Christmas songs first, then other
     Christmas songs that sound like them), built by the existing Made for you task, removed after the season. It
     is a new generated-playlist kind; older apps show generated playlists as ordinary playlists, so they cope;
   - a "Christmas music" suggestion in Your DJ (`dj/session.ts suggestions`).

### Stage 2 — our own listening (no third-party model)

**Decision (owner, 2026-12-08): build our own instead of running a pre-trained third-party model.** The section below
replaces the earlier "pre-trained model" design, which is kept only as the rejected alternative in Approaches.

1. **Richer sound measurements, computed by our own DSP** (`dj/dsp.ts`, same decode as `dj/analysis.ts`): beyond
   today's 26-number timbre, add spectral contrast per band, chroma statistics, onset/rhythm statistics (pulse
   clarity, tempo stability, swing), percussive/harmonic balance, vocal-band presence and dynamic range, measured
   over three excerpts (around 20 %, 50 % and 80 % of the track). Stored as a fixed-length vector per track with its
   own version number, like `ANALYSIS_VERSION`.
2. **A small learner trained on the library itself.** Tracks whose styles come from tags (stage 1a/1b) are the
   training examples; the learner (pure TypeScript: z-scored features with k-nearest-neighbours and/or a regularised
   logistic model per family/style, re-trained in the background when enough labels change) predicts styles and a
   Christmas probability for tracks with no tags, and a confidence. Predictions join `track_genres` with source
   `learned`, below every tag source; Christmas predictions only count above a high confidence and never override an
   admin choice.
3. **"Sounds like"** uses the new vector (z-scored, optionally reduced, e.g. by PCA computed in TypeScript) in place of
   timbre in `S(c)`; timbre stays for DJ transitions.
4. **Limits we accept:** less accurate than a large pre-trained model, especially for styles the library has few
   tagged examples of; a library with almost no tags learns little (sound similarity still works). The evaluation
   script reports the learner's accuracy on held-out tagged tracks so the owner can see it.
5. **Cost:** runs inside the existing low-priority analysis, a track at a time; no downloads, no native runtime, works
   on every platform Vibe ships for. No admin switch needed beyond the existing analysis task.

### Clients

- Web, TV mode and the phone/TV app send `mode` and `anchorId` with radio/Endless/Your DJ requests (older apps work
  without them).
- Admin edit dialogs get the Christmas override; Music settings get the AI analysis section and recognition status.
- The Christmas mix appears through the existing Made for you rows; no new screens.
- All new strings in en, ro, es, fr, it; admin help and `docs/METADATA.md` / `docs/AUDIO.md` describe recognition,
  the Christmas rules and the AI analysis.

## How we know it worked

- Tests that reproduce today's faults before fixing them: an unanalysed track beating analysed same-style tracks; a
  radio top-up drifting from its seed; a Christmas track entering a rock radio; a Your DJ decade segment mixing
  rock, dance and drum and bass.
- Your DJ: over a simulated two-hour session with no "switch it up", every batch stays within the starting family
  or a related one; "switch it up" changes family.
- Fixture library tests: for seeds in several styles, at least 90 % of the next 20 radio tracks share the seed's
  family when 50+ such tracks exist; no Christmas tracks in non-Christmas radio, Endless, Your DJ, Daily Mix or
  Discover Weekly; a Christmas seed yields Christmas tracks; a tiny mixed library still plays.
- An evaluation script the owner can run against a copy of their database that prints, per sample seed, the family
  coherence of 50 radio picks and any Christmas leakage, before and after.

## Delivery

1. Stage 1a (picker, anchor, unanalysed fix, Play as mix style runs, Your DJ current style, Christmas recognition
   from existing tags and titles, genre vocabulary) ships first: it needs no new data and should fix most of what the household hears.
2. Stage 1b (identification, per-song tags, similar artists).
3. Stage 2 (our own listening: richer DSP features and a learner trained on the library).
Each is its own release with the usual version bump and release notes.

## Left to the builder

- Exact weights, thresholds (widening sizes, Christmas minimums, model probability cut-offs) and the related-family
  table, tuned with the evaluation script.
- The genre vocabulary's contents.
- Table and column names, migration shape, feature-map packing.
- Stage 2: the exact feature set, the learner (k-NN, logistic or both) and its confidence thresholds, tuned with the evaluation script.
- Whether ListenBrainz similar-recordings data is worth adding next to similar artists.
