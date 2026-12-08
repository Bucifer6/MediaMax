# Music recognition, stage 1b (identification, per-song genres, similar artists): Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every song gets its own genre and style information. The information comes from the song's identity (fingerprint or MusicBrainz id) and per-song online tags, with album and artist genres only as a fallback, so the picker knows what kind of song it is even when the file's tags are missing or wrong. Library artists also get "similar artist" links, which the picker uses.

**Architecture:** A new background task, "Recognise music", runs three steps.
1. Identify tracks that have no recording id. This uses AcoustID and only runs when the admin turned on auto-identify.
2. Fetch per-recording tags from MusicBrainz, ListenBrainz and Last.fm into `track_genres`.
3. Store ListenBrainz similar artists in `artist_similarity`.

A pure function, `resolveTrackStyles`, combines every source by a weighted vote: the track's own tag, the online recording tags, the album genres and the artist genres. The feature map carries the result: weighted styles, the family and the Christmas signal. `similarityScore` and the ladder then use the similar-artist links.

**Tech Stack:** TypeScript, Node, Fastify, SQLite (better-sqlite3 through `server/src/db.ts`), `providerFetch` (`server/src/services/metadata/http.ts`), node:test with a local http mock server, React (web admin).

**Spec:** `docs/superpowers/specs/2026-12-08-music-recognition-design.md`, section "Stage 1b" (lines 192-215) and the owner's goal added on 2026-12-08 ("Knowing what kind of song it is when the tags are wrong"). The stage 1a plan, `docs/superpowers/plans/2026-12-08-music-recognition-stage-1a.md`, built the vocabulary (`genres.ts`), the profiles (`similarity.ts`) and the feature map that this plan extends.

## Global Constraints

- Only song identities go out: Chromaprint fingerprints, MusicBrainz ids, artist + title. Nothing about a person (no history, likes or user ids) is sent, and every call goes through `providerFetch`.
- Online lookups are gated:
  - MusicBrainz and ListenBrainz run only when `metadata.providers.musicbrainz.enabled`.
  - Last.fm runs only when `ServerSettings.lastfm.apiKey` is set.
  - AcoustID runs only when `MusicSettings.acoustid.apiKey` is set and `acoustid.autoIdentify` is true.
  - Everything runs only when the new `MusicSettings.recognition.enabled` is true (default `true`).
- Displayed genres never change. `items.genres` on tracks, albums and artists is not written by this feature, and media files are never written.
- Titles change only for untagged tracks, as today. For tracks with artist and title tags, identification stores the recording id only.
- Rate limits are per-provider minimum gaps:
  - MusicBrainz 1100 ms (existing)
  - ListenBrainz 500 ms (new entry)
  - Last.fm 250 ms (new)
  - AcoustID 334 ms (existing)
- The task runs in `HEAVY_TASKS`, at most one provider call in flight per provider, and never blocks playback.
- Online tags count only when `resolveStyle` gives them a family, or when `isChristmasTag` is true. Other online tags ("seen live", "favourites", "british", "female vocalists", "00s") are dropped. Local tags (file, album, artist) keep unknown styles as stage 1a does.
- The Christmas signal comes only from track-level sources (own tag, MusicBrainz recording, Last.fm track, ListenBrainz recording), never from artist genres. The album rule from stage 1a is unchanged.
- An admin-locked track genre list (`'genres'` in `locked_fields`) is exclusive: no other source adds styles to that track.
- Everything user-facing is in en, ro, es, fr and it. The admin help and `docs/METADATA.md` say what is looked up where.
- Old apps keep working: no API response shape is removed or renamed. Additions are optional fields only.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_01TfF6Gx7xybjgHyfr7LVkt6`.
- Server tests: `cd server && node --disable-warning=ExperimentalWarning --import tsx --import ./test/setup.ts --test --test-timeout=120000 test/<file>.test.ts`.

## Review Focus

1. **Junk and opinion tags from Last.fm / ListenBrainz** ("seen live", "favourites", "awesome", "british", "00s", "female vocalists") must never become styles. A track with only such tags resolves from its album and artist instead. Test in Task 1.
2. **A provider that is down, slow or answering 503 / 429 mid-run.** The run carries on with the next track and source. The failed (track, source) pair is not marked checked, so it is retried next run. A single failure never fails the whole task. Test in Task 4.
3. **A wrong artist + title search hit**: a cover, a live or karaoke version, or the same title by another artist. A search result is used only when the score is ≥ 95, `titleSimilarity` is ≥ 0.9, the artist name matches, and the duration is within 7 s when both durations are known. Otherwise no MusicBrainz tags come from search. Test in Task 2.
4. **Offline, or providers switched off.** With recognition disabled, MusicBrainz disabled, or no keys, a run makes zero network calls and the feature map still resolves from local tags. Test in Task 4.
5. **A rerun over an already-recognised library.** It makes no provider calls for tracks checked within 90 days whose recording id is unchanged. A changed recording id, for example after identification, is re-fetched. Test in Task 4.

---

### Task 1: The per-song genre resolver and its tables

**Files:**
- Create: `server/src/services/music/trackGenres.ts`
- Modify: `server/src/db.ts` (append one entry to `MIGRATIONS`)
- Test: `server/test/track-genres.test.ts`

**Interfaces:**
- Produces:
  - `type GenreSource = 'own' | 'musicbrainz' | 'lastfm' | 'listenbrainz' | 'album' | 'artist' | 'learned'`. `'learned'` is reserved for stage 2 and not written here.
  - `interface SourceTags { source: GenreSource; tags: { name: string; count?: number }[] }`
  - `interface ResolvedStyles { styles: { style: string; family: Family | null; weight: number }[]; family: Family | null; christmas: boolean }`. Styles are sorted by weight descending and the weights sum to 1.
  - `resolveTrackStyles(input: { sources: SourceTags[]; locked?: boolean }): ResolvedStyles`
  - `SOURCE_WEIGHT: Record<GenreSource, number>` with own 1.0, musicbrainz 0.8, lastfm 0.7, listenbrainz 0.6, album 0.45, artist 0.3, learned 0.25.
  - `saveTrackGenres(itemId: string, source: 'musicbrainz' | 'lastfm' | 'listenbrainz', tags: { name: string; count?: number }[]): void`. Replaces that source's rows. It does nothing when the item no longer exists.
  - `loadTrackGenres(ids?: string[]): Map<string, SourceTags[]>`
- Tables (one migration string):
  - `track_genres(item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE, source TEXT NOT NULL, tag TEXT NOT NULL, count REAL, PRIMARY KEY (item_id, source, tag))`. It stores the raw online tag and its count, so a vocabulary change needs no re-fetch.
  - `recognition_checks(item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE, source TEXT NOT NULL, checked_at INTEGER NOT NULL, ref TEXT, PRIMARY KEY (item_id, source))`. `ref` is the recording MBID the check used, or the artist MBID for `'similar-artists'`.
  - `artist_similarity(artist_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE, similar_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE, score REAL NOT NULL, PRIMARY KEY (artist_id, similar_id))`, plus an index on `similar_id`.

How the resolver works:
1. Online sources use only tags that pass the online filter in Global Constraints.
2. Each source spreads its `SOURCE_WEIGHT` over its tags in proportion to `count`, or equally when there are no counts. Compound local tags are split on `/ , ;` as in `featureMap.splitTag`.
3. Weights are summed per canonical style (`resolveStyle(..).style`).
4. Styles under 0.25 × the top weight are dropped, and at most 6 styles are kept. The `'own'` styles are always kept.
5. The weights are normalised.
6. `family` is the family of the heaviest style that has one.
7. `christmas` is true when any non-album, non-artist source has a tag where `isChristmasTag` is true.
8. With `locked: true`, only the `'own'` source is used.

`'own'` means the track's own tags, but only when they differ from the album's genres as a set, case-insensitively. When they are equal, the caller passes them as `'album'`. Task 3 does this.

- [ ] **Step 1: Write the failing tests** in `server/test/track-genres.test.ts`:
  - `online junk tags are dropped`: `resolveTrackStyles({ sources: [{ source: 'lastfm', tags: [{ name: 'seen live', count: 100 }, { name: 'british', count: 80 }] }, { source: 'album', tags: [{ name: 'Rock' }] }] })` gives styles `['Rock']` and family `'Rock'`.
  - `recording tags outvote an inherited album genre`: sources `album: ['Rock']`, `musicbrainz: [{house,5}]`, `lastfm: [{house,100},{deep house,40}]`. The family is `'Electronic'`, the first style is `'House'`, and `'Rock'` (if kept) has weight < 0.25. The arithmetic: House is 0.8 + 0.5 = 1.3, Deep House 0.2 and Rock 0.45, so Rock normalises to about 0.23.
  - `own tag is always kept`: sources `own: ['Rock']`, `musicbrainz: [{house,9}]`, `lastfm: [{house,100}]`, `listenbrainz: [{house,3}]`. `'Rock'` is among the styles, and the family is `'Electronic'`.
  - `locked genres are exclusive`: the same input with `locked: true` gives styles `['Rock']` only.
  - `christmas from recording tags but not from artist`: `musicbrainz: [{christmas,3},{pop,2}]` gives `christmas === true`. `artist: ['Christmas', 'Pop']` alone gives `christmas === false`.
  - `weights sum to 1 and at most 6 styles` for an input of 10 distinct known styles.
  - `saveTrackGenres replaces and survives deletion`: save two tags, save one tag for the same source, and `loadTrackGenres` gives one. Saving for a deleted item id throws nothing and writes nothing.

- [ ] **Step 2: Run the tests and confirm they fail.** Run: `cd server && node --disable-warning=ExperimentalWarning --import tsx --import ./test/setup.ts --test --test-timeout=120000 test/track-genres.test.ts`. Expected: FAIL, cannot find module `trackGenres.js`.

- [ ] **Step 3: Implement the migration and `trackGenres.ts`** to the interfaces above.

- [ ] **Step 4: Run the tests and confirm they pass.** Run the same command, plus `test/music-schema.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit.** Message: `Music: per-song genre resolver and recognition tables`.

---

### Task 2: Provider clients for recording tags

**Files:**
- Create: `server/src/services/music/recordingTags.ts`
- Modify: `server/src/services/metadata/http.ts`. Add `lastfm` to `DEFAULT_BASE` (`https://ws.audioscrobbler.com`), to `ENV` (`MEDIAMAX_LASTFM_API_BASE`) and to `MIN_INTERVAL_MS` (250). Add `listenbrainz: 500` to `MIN_INTERVAL_MS`.
- Test: `server/test/recording-tags.test.ts`. Copy the mock-server pattern from `server/test/musicbrainz.test.ts`: `http.createServer` with `setProviderHttpOptions(id, { base, minIntervalMs: 0 })`.

**Interfaces:**
- Consumes: `mbGet` and `titleSimilarity` from `music/musicbrainz.ts`, and `providerFetch` and `url` from `metadata/http.ts`.
- Produces:
  - `mbRecordingTags(mbid: string): Promise<{ name: string; count: number }[]>`. Calls `/recording/{mbid}?inc=genres+tags` with a 30-day TTL, merges `genres` and `tags`, and keeps count > 0.
  - `mbFindRecording(q: { artist: string; title: string; durationMs: number | null }): Promise<string | null>`. Searches `/recording?query=recording:"…" AND artist:"…"` with a 30-day TTL. It returns the first result with score ≥ 95, `titleSimilarity` ≥ 0.9, an artist-credit name equal to the queried artist (case and accents ignored), and `|length − durationMs| ≤ 7000` when both are known. Otherwise it returns null.
  - `lbRecordingTags(mbids: string[]): Promise<Map<string, { name: string; count: number }[]>>`. Uses `providerFetch('listenbrainz', …/1/metadata/recording/?recording_mbids=a,b&inc=tag)`, at most 25 MBIDs per call, with a 30-day TTL. It uses the response's `tag.recording` tags only.
  - `lastfmTrackTags(q: { artist: string; title: string; mbid?: string | null; apiKey: string }): Promise<{ name: string; count: number }[]>`. Calls `/2.0/?method=track.gettoptags&artist=…&track=…&autocorrect=1&api_key=…&format=json` with a 30-day TTL. It returns `toptags.tag[]` with count > 0. A Last.fm error body (`{ error: 6 }`, track not found) returns `[]`.
- Every function throws on network and 5xx errors after `providerFetch`'s retries. "Not found" (404, or an empty result) returns empty. Task 4 relies on this difference.

- [ ] **Step 1: Write the failing tests:**
  - `mbRecordingTags merges genres and tags`: the mock returns `{genres:[{name:'house',count:3}],tags:[{name:'deep house',count:2},{name:'x',count:0}]}`. The result is two entries.
  - `mbFindRecording rejects a cover by another artist`: the mock returns a score-100 match whose artist is "Someone Else". The result is `null`.
  - `mbFindRecording rejects a long live version`: same title and artist, length 245000 against `durationMs` 200000. The result is `null`.
  - `mbFindRecording accepts the matching recording`: score 98, same artist with different case or accents, and length within 7 s. The result is that id.
  - `lbRecordingTags batches by 25`: 30 MBIDs give two mock hits, and the map has entries from both.
  - `lastfmTrackTags returns [] for error 6`, and returns tags for a normal body. The request URL carries `api_key` and `autocorrect=1`.
  - `a 503 throws, a 404 returns empty` for `mbRecordingTags`.

- [ ] **Step 2: Run the tests and confirm they fail** (`test/recording-tags.test.ts`). Expected: FAIL, module not found.

- [ ] **Step 3: Implement `recordingTags.ts` and the `http.ts` entries.**

- [ ] **Step 4: Run the tests and confirm they pass.** Run `test/recording-tags.test.ts` and `test/musicbrainz.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit.** Message: `Music: MusicBrainz, ListenBrainz and Last.fm recording tag lookups`.

---

### Task 3: The feature map uses resolved per-song styles

**Files:**
- Modify: `server/src/services/music/featureMap.ts`. Change the `SQL` (lines 50-54): join `items ar ON ar.id = i.grandparent_id` for `ar.genres artist_genres`, and add `i.locked_fields`. Change `toFeatures` (line 194) and `TrackFeatures` (line 9). `rebuild()` and `reload(ids)` load `loadTrackGenres` for their ids.
- Modify: `server/src/services/music/similarity.ts`. `profileOf` (line 35) and `styleSimilarity` (line 87) use the style weights.
- Test: `server/test/feature-map.test.ts` and `server/test/music-recognition.test.ts` (extend both).

**Interfaces:**
- Consumes: `resolveTrackStyles`, `loadTrackGenres` and `GenreSource` from Task 1.
- Produces:
  - `TrackFeatures.styleWeights: number[]`, parallel to `styles` and summing to 1 (empty when `styles` is empty).
  - `TrackFeatures.styles`, now the resolved styles, heaviest first.
  - `TrackFeatures.family`, now `ResolvedStyles.family`.
  - `TrackFeatures.genres` keeps its stage 1a meaning (raw own, else album), because rules and filters use it.
  - The track's own Christmas signal is `ov === 'christmas' || (ov !== 'none' && (christmasByText({ title, genres: ownGenres }) || resolved.christmas))`.
  - The album rule (`applyAlbumOccasions`) is unchanged.
- `profileOf` spreads each track's unit of weight by `styleWeights`, or equally when the array is missing. This keeps hand-built test fixtures working.
- `styleSimilarity` is the `styleWeights`-weighted sum of the existing per-style term, in place of `/ t.styles.length`.

- [ ] **Step 1: Write the failing tests:**
  - `feature-map.test.ts`, `online recording tags set the family of a mis-tagged compilation track`:
    1. Seed an album with genres `["Rock"]` and a track with genres `["Rock"]`, so it equals the album and becomes the `'album'` source.
    2. `saveTrackGenres(track, 'musicbrainz', [{name:'house',count:4}])` and `saveTrackGenres(track, 'lastfm', [{name:'house',count:100}])`.
    3. `refreshFeatureMap()`.
    4. `byId(track).family === 'Electronic'`.
  - `artist genres fill an untagged track`: a track and album with no genres, and an artist item with genres `["Jazz"]`. The family is `'Jazz'`.
  - `locked track genres ignore online tags`: `locked_fields` is `["genres"]` and the genres are `["Rock"]`. MusicBrainz `house` tags are saved. The family is `'Rock'`.
  - `recording Christmas tag flags the track; artist Christmas genre does not`.
  - `reload(ids) picks up new track_genres rows`: save tags, call `invalidate([id])`, then `getFeatureMap()`, and the family has changed.
  - `music-recognition.test.ts`, `profileOf uses style weights`: a track with styles `[House 0.8, Rock 0.2]` gives a profile where `families.get('Electronic') > 0.7`.

- [ ] **Step 2: Run the tests and confirm they fail.** Run `test/feature-map.test.ts` and `test/music-recognition.test.ts`. Expected: the new tests FAIL.

- [ ] **Step 3: Implement.** In `toFeatures`, build `SourceTags[]` like this:
  - `'own'` when the own genres differ from the album genres as a set, else `'album'` from the own genres.
  - `'album'` from the album genres when the own genres are empty.
  - `'artist'` from the artist genres.
  - The online rows from `loadTrackGenres`.

  Then call `resolveTrackStyles({ sources, locked })` and intern its styles. Keep `keepStylesOf` style-id stability.

- [ ] **Step 4: Run the tests and confirm they pass.** Run `feature-map.test.ts`, `music-recognition.test.ts`, `your-dj.test.ts`, `dj.test.ts` and `made-for-you-task.test.ts`. Expected: PASS. Stage 1a coherence tests must not regress.

- [ ] **Step 5: Commit.** Message: `Music: the feature map resolves each song's styles from all sources`.

---

### Task 4: The "Recognise music" task (identification and per-song tags)

**Files:**
- Create: `server/src/services/music/recognise.ts`
- Modify: `server/src/services/music/acoustid.ts`. Add `UNIDENTIFIED_WHERE` and `identifyUnidentified`. `applyIdentification` gets an `idsOnly` mode.
- Modify: `server/src/services/music/settings.ts` and `shared/src/types.ts` (`MusicSettings.recognition: { enabled: boolean }`, default `true`; `MusicSettingsResponse.recognition?: RecognitionStatus`).
- Modify: `server/src/services/tasks.ts`. Add the `recognise-music` def and add it to `HEAVY_TASKS`. Add the task name and description in `server/src/services/i18n/locales/{en,ro,es,fr,it}.ts`.
- Test: `server/test/recognise-music.test.ts`. Use the mock server and the fake `fpcalc` from `musicbrainz.test.ts` (lines 669-672).

**Interfaces:**
- Consumes: Task 1 (`saveTrackGenres`, `recognition_checks`), Task 2 (all four clients) and Task 3 (`invalidate` from `featureMap.ts`).
- Produces:
  - `recogniseMusic(progress: (p: number) => void, opts?: { limit?: number }): Promise<RecogniseResult>`.
    - `RecogniseResult` is `{ identified: number; tagged: number; artists: number; errors: number }`.
    - The default limit is 1500 tracks per run.
    - Progress runs identification 0-30, tags 30-85 and similar artists 85-100. Task 5 fills the artists step, which until then reports 100.
  - `identifyUnidentified(progress, limit): Promise<{ checked: number; applied: number }>`.
    - It covers tracks with no `musicbrainzRecording`, whether tagged or not. It uses the same `acoustid_results` retry rules as `identifyUntagged`.
    - Untagged tracks (the existing `UNTAGGED_WHERE`) go through the existing `applyIdentification`.
    - For tagged tracks the best candidate is applied with `idsOnly: true` when its score is ≥ 0.9. That writes `external_ids.musicbrainzRecording`, `external_ids.acoustid` and `provider_meta.identified`. It leaves the title and credits alone.
  - `recognitionStatus(): RecognitionStatus`, where `RecognitionStatus` is `{ tracks: number; identified: number; withSongGenres: number; artistsLinked: number }`, added to `shared/src/types.ts`.
  - Task def: `{ id: 'recognise-music', interval: () => (getMusicSettings().recognition.enabled ? 12 * 60 : null), run: (progress) => recogniseMusic(progress) }`.
- Per-track tag step:
  - Select tracks with media where some enabled source has no `recognition_checks` row, or a row older than 90 days, or a row whose `ref` differs from the current recording MBID. Order by `added_at` descending.
  - For each enabled source, fetch that source's tags:
    - MusicBrainz: by MBID, else `mbFindRecording` from the `extra.tags` artist and title.
    - ListenBrainz: only with an MBID, batched 25 at a time.
    - Last.fm: by artist and title.
  - Then `saveTrackGenres`, upsert the check row with `ref = mbid`, and `invalidate([id])` in batches of 100.
  - On a thrown error: count it, do not write the check row, and continue.
  - Abort the provider after 5 consecutive errors from it, for this run only.

- [ ] **Step 1: Write the failing tests:**
  - `no network when recognition is off`: `updateMusicSettings({ recognition: { enabled: false } })`. Then `recogniseMusic` and mock `hits.length === 0`.
  - `no network when musicbrainz is disabled and no lastfm key`: `hits.length === 0`, and the result counts are 0.
  - `tags a tagged track by recording id from all three sources`:
    1. A track with `external_ids.musicbrainzRecording`, a Last.fm key set and MusicBrainz enabled.
    2. The mock answers `/recording/{id}`, `/1/metadata/recording/` and `/2.0/`.
    3. `track_genres` has rows for `musicbrainz`, `listenbrainz` and `lastfm`.
    4. `getFeatureMap().byId(id).family` matches the mocked tags.
  - `a 503 from MusicBrainz does not mark checked and does not stop Last.fm`: `errors ≥ 1`, there is no `musicbrainz` check row, and there is a `lastfm` check row.
  - `a rerun makes no calls`: run twice, and the second run adds 0 hits.
  - `a changed recording id is re-fetched`: change `external_ids.musicbrainzRecording` and rerun, and the MusicBrainz recording is hit again.
  - `a tagged track gets its recording id but keeps its title`:
    1. `acoustid.apiKey` set, `autoIdentify: true` and the fake fpcalc.
    2. The mock AcoustID answers score 0.95 with a different title.
    3. After `recogniseMusic`, `external_ids.musicbrainzRecording` is set and `title` is unchanged.
  - `a tagged track below 0.9 is not applied`.
  - `identification is skipped when autoIdentify is false` (0 AcoustID hits).

- [ ] **Step 2: Run the tests and confirm they fail** (`test/recognise-music.test.ts`). Expected: FAIL.

- [ ] **Step 3: Implement**:
  - `recognise.ts`;
  - the `acoustid.ts` additions;
  - the settings default, merged in `getMusicSettings` so stored settings without `recognition` get `{ enabled: true }`;
  - the shared types;
  - the task def;
  - the task locale strings: en `Recognise music` and "Identifies songs and looks up each song's genres and similar artists online, so radio and mixes stay in style.", translated for ro, es, fr and it.

- [ ] **Step 4: Run the tests and confirm they pass.** Run `recognise-music.test.ts`, `musicbrainz.test.ts` and `songid.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit.** Message: `Music: Recognise music task identifies songs and fetches per-song genres`.

---

### Task 5: Similar artists in the picker

**Files:**
- Create: `server/src/services/music/artistSimilarity.ts`
- Modify: `server/src/services/music/musicbrainz.ts`. Split `similarArtists` (line 266) into an exported `similarArtistScores(mbid)`, which keeps the score, and the existing `similarArtists`, which maps it. Export `linkToLibrary` (line 277).
- Modify: `server/src/services/music/recognise.ts`. Add the 85-100 step.
- Modify: `server/src/services/music/similarity.ts`. `ladderLevel` takes an optional `affinity`.
- Modify: `server/src/services/dj/mix.ts`. `ScoreCtx` gets `artistAffinity`, `similarityScore` (line 516) uses it, and the ladder call sites pass it.
- Test: `server/test/artist-similarity.test.ts` and `server/test/music-recognition.test.ts`.

**Interfaces:**
- Consumes: `artist_similarity` and `recognition_checks` (source `'similar-artists'`, `ref` = artist MBID) from Task 1, and `recogniseMusic` from Task 4.
- Produces:
  - `similarArtistScores(mbid: string): Promise<{ mbid: string; name: string; score: number }[]>`. The top 20, without the seed. The raw score is kept.
  - `refreshArtistSimilarity(progress: (p: number) => void, limit = 300): Promise<number>`.
    - It covers library artists with `musicbrainzArtist` whose check is missing, older than 7 days, or has a different `ref`.
    - It links them to the library with `linkToLibrary`.
    - It stores `score / max score in the list` (0-1) for linked artists only, in both directions as the max of the two, and replaces the old rows for that artist.
    - Gated like MusicBrainz in Global Constraints.
  - `artistAffinity(seedArtistIds: Set<string>): Map<string, number>`. Maps a library artist id to its highest similarity to any seed artist. It is cached in memory and cleared by `refreshArtistSimilarity`.
  - `ScoreCtx.artistAffinity?: Map<string, number>`. `similarityScore` adds `0.08 * (ctx.artistAffinity?.get(c.artistId) ?? 0)` when `c.artistId` is not already in `p.artistIds`.
  - `ladderLevel(map, p, t, affinity?: number)`. A track with no styles and `affinity ≥ 0.5` returns level 2 (related) in place of 3.

- [ ] **Step 1: Write the failing tests:**
  - `artist-similarity.test.ts`, `stores normalised scores for linked artists only`:
    1. Mock labs returns 3 artists: two are in the library, one by MBID and one by name only, and the third is not in the library.
    2. Two rows, the top one 1.0, the other `score/max`.
  - `does not refetch within 7 days`, and `refetches when the artist MBID changes`.
  - `artistAffinity takes the max over seeds`.
  - `music-recognition.test.ts`, `a similar artist's untagged track is preferred over an unrelated untagged one`:
    1. A Rock seed artist A.
    2. Candidates: untagged artist B (affinity 0.9 to A) and untagged artist C (no link).
    3. `similarityScore` of B > C.
    4. `ladderLevel` is 2 for B and 3 for C.

- [ ] **Step 2: Run the tests and confirm they fail.**

- [ ] **Step 3: Implement.** `buildMix` and `orderTracks` compute `artistAffinity(profile.artistIds)` once per request and put it in `ScoreCtx`.

- [ ] **Step 4: Run the tests and confirm they pass.** Run `artist-similarity.test.ts`, `music-recognition.test.ts`, `dj.test.ts`, `your-dj.test.ts` and `musicbrainz.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit.** Message: `Music: similar artists from ListenBrainz guide radio and mixes`.

---

### Task 6: Admin settings, status, docs and the evaluation

**Files:**
- Modify: `server/src/routes/music.ts` and `server/src/services/music/acoustid.ts`. `musicSettingsState` adds `recognition: recognitionStatus()`. `PUT /admin/music` accepts `recognition.enabled`.
- Modify: `web/src/admin/MusicIdentification.tsx`. Add a "Song recognition" section: an on/off switch, the four status counts, a "Recognise now" button that runs `recognise-music` through the existing task-run route, and a line saying which services are used (MusicBrainz and ListenBrainz when MusicBrainz is on, Last.fm when a key is set). Also change the AcoustID auto-identify description: it now covers every track without a MusicBrainz id, and titles change only for untagged ones.
- Modify: `web/src/i18n/locales/{en,ro,es,fr,it}.ts` with the new labels.
- Modify the docs:
  - `server/help/admin/admin-metadata.md` and `server/help/locales/{es,fr,it,ro}/admin/admin-metadata.md`. In the provider table add AcoustID, ListenBrainz and Last.fm (tags), add a "Song recognition" section, and name the UI labels in each locale's own words.
  - `docs/METADATA.md` ("MusicBrainz, AcoustID and ListenBrainz" and "Privacy and network use"; correct `VIBE_FPCALC` to `MEDIAMAX_FPCALC`).
  - `docs/PRIVACY.md` and `website/_src/pages/privacy.html` (song identities only), then rebuild `website/privacy/index.html` with the site's existing build step.
  - `CODEMAP.md` and `docs/FEATURES.md`.
- Modify: `server/help/whats-new.md` and its four locale copies. Add a top section, "**Songs recognised by sound and by name**", under the next release's version. The version bump itself is part of the release, not this task.
- Modify: `server/scripts/music-eval.ts`. Print the share of tracks with a family, by deciding source (own, online, album, artist, none), before and after.
- Test: `server/test/recognise-music.test.ts` (route test).

**Interfaces:**
- Consumes: `recognitionStatus` and `RecognitionStatus` from Task 4.
- Produces: `GET /admin/music` returns `recognition: RecognitionStatus` (optional in the type, so older clients are unaffected).

- [ ] **Step 1: Write the failing test** `GET /admin/music reports recognition status and PUT toggles it`. Use the admin test helper used by the existing music route tests. Set `{ recognition: { enabled: false } }`, then GET, and `settings.recognition.enabled === false`. Check that `recognition.tracks` is a number.

- [ ] **Step 2: Run it and confirm it fails.**

- [ ] **Step 3: Implement the route, the web section, the locales, the docs and the eval output.**

- [ ] **Step 4: Verify.** Run `recognise-music.test.ts`. Run `npm run sync-types`, then `cd web && npx tsc --noEmit` and `cd server && npx tsc --noEmit`. Run the web unit tests that touch admin settings, if any exist (`grep -l MusicIdentification web/src -r`). Expected: all PASS, no type errors.

- [ ] **Step 5: Commit.** Message: `Music: song recognition settings, status and docs`.
