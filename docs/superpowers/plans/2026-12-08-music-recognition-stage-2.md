# Music recognition stage 2: our own listening — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The server measures how every song sounds with its own DSP, matches "sounds like" on that richer measurement, and learns from the library's tagged songs to predict the style (and Christmas) of songs whose tags are missing or only inherited.

**Architecture:** A new 58-number sound vector is measured from three 30-second excerpts inside the existing low-priority DJ analysis and stored in `track_sound`. The feature map carries it, the radio/mix similarity uses it in place of timbre, and a k-nearest-neighbours learner (pure TypeScript, run at the end of the analysis task) writes its predictions to `track_genres` with source `learned`. The genre vote weighs those below every tag source. A confident prediction only outranks genres a song inherits from its album or artist, and only when the learner proved itself on held-out tagged songs.

**Tech Stack:** TypeScript/Node, SQLite (append-only `MIGRATIONS` in `server/src/db.ts`), FFmpeg for decoding, `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-08-music-recognition-design.md` (sections "Stage 2 — our own listening" and "Knowing what kind of song it is when the tags are wrong").

## Decisions this plan makes (spec: "Left to the builder", and the Claude's call to confirm)

- **Confirmed:** a high-confidence learned style may outrank genres a track only inherits from its album or artist, never the track's own differing tag, its online recording tags, or an admin choice (locked genres, Christmas override). "High confidence" means the neighbours' top-family share is at least 0.8, and the learner's own held-out accuracy at that confidence is at least 0.85 on at least 50 songs. Otherwise learned styles keep the low weight 0.25.
- Learner: k-NN only (k = 15, cosine on library-z-scored vectors), no logistic model and no PCA. Neighbours from the song's own album are excluded, so an album's label never confirms itself.
- Training labels come from the genre vote **without** learned tags (own, online and album sources; artist-only labels are not used). Album-labelled examples count 0.6, others 1.0.
- Sound vectors are measured on three 30 s excerpts. New and changed files measure them from the decode the DJ analysis already does. Already-analysed libraries are back-filled with excerpt-only decodes, at most 3000 tracks per run.
- "Sounds like" changes in radio, Endless, Play as mix, Your DJ ordering and More like this (everything that uses `similarityScore`). Made for you and the listening profile (`madeForYou.ts`, `profile.ts`) keep the timbre for now, as a follow-up.
- No admin switch: the existing "Analyse music for DJ mode" task does the work. Music identification settings show three new status numbers.

## Global Constraints

- No native addon, no download, no third-party model: pure TypeScript and the FFmpeg the server already uses (spec Stage 2 item 5; `Dockerfile:6-8`).
- Background work stays gentle. FFmpeg runs at `PRIORITY_LOW` with at most two decode workers. The learner yields to the event loop (`setImmediate`) after every 50 songs it predicts.
- Displayed genres never change and nothing is written to media files (spec Non-goals).
- Learned evidence ranks below every tag source (`SOURCE_WEIGHT.learned = 0.25`). The only exception is the confirmed high-confidence rule above.
- Learned Christmas counts only at probability ≥ 0.8, never against an admin override (track or album), and never feeds the album "half its tracks" rule.
- Nothing about stage 2 leaves the server: no network calls.
- Migrations are appended to `MIGRATIONS` only; new tables reference `items(id) ON DELETE CASCADE`.
- Shared types are edited in `shared/src` and copied with `npm run sync-types` (CI fails on drift). New strings go in en, ro, es, fr and it.
- The API stays additive: older phone/TV apps keep working.
- Server test command: `cd server && node --disable-warning=ExperimentalWarning --import tsx --import ./test/setup.ts --test --test-timeout=120000 test/<file>.test.ts`
- Commit messages end with the session's `Co-Authored-By` and `Claude-Session` lines.

## Review Focus

1. A library half-way through the sound back-fill: songs with only a timbre are not pushed down a radio. Similarity falls back to timbre when either side lacks a sound vector (test in Task 3).
2. A library with almost no tags (or one family only): the learner writes nothing and nothing breaks. Sound similarity still works (test in Task 5).
3. A song deleted, or whose file changes, between measuring or predicting and saving: no foreign-key error. A changed file is measured again (tests in Tasks 2 and 5).
4. An admin "Not Christmas" override on the song or its album: a learned Christmas prediction never wins (test in Task 4).
5. Silent, undecodable or very short files: one error row, not retried every run until the file changes (test in Task 2).

---

### Task 1: Sound measurements (DSP)

**Files:**
- Create: `server/src/services/dj/sound.ts`
- Test: `server/test/sound-features.test.ts`

**Interfaces:**
- Consumes: `magnitudes`, `onsetEnvelope`, `chroma`, `estimateKey` from `server/src/services/dj/dsp.ts`; the mel bank and MFCC method of `dsp.ts timbre()` (export a helper from `dsp.ts` rather than copying it).
- Produces:
  - `SOUND_VERSION = 1`
  - `SOUND_FEATURES: readonly string[]` (58 names, in the order below) and `SOUND_DIM = SOUND_FEATURES.length`
  - `EXCERPT_SECONDS = 30`
  - `excerptWindows(durationMs: number): { startMs: number; lengthMs: number }[]`
  - `sliceExcerpts(pcm: Float32Array, rate: number, durationMs: number): Float32Array[]`
  - `excerptFeatures(pcm: Float32Array, rate: number): number[] | null` (55 values)
  - `soundVector(excerpts: Float32Array[], rate: number): number[] | null` (58 values)

Feature layout. Per excerpt, at 11025 Hz: spectral frames n = 2048 and hop = 1024 with a Hann window; onset envelope from `onsetEnvelope`. Silent frames (energy < 1e-5) are skipped. Bands b1–b6 are 0–172, 172–344, 344–689, 689–1378, 1378–2756 and 2756–5512 Hz.

| # | name | definition |
|---|---|---|
| 0–23 | `mfcc1_mean`, `mfcc1_std` … `mfcc12_std` | MFCC 1–12 mean and std, as `timbre()` computes them |
| 24–25 | `centroid_mean`, `centroid_std` | spectral centroid as a fraction of Nyquist |
| 26 | `rolloff_mean` | frequency below which 85 % of the magnitude lies, as a fraction of Nyquist |
| 27 | `flatness_mean` | spectral flatness |
| 28 | `zcr_mean` | zero crossings per sample |
| 29–34 | `contrast_b1`…`contrast_b6` | mean over frames of (mean of the top 20 % of the band's magnitudes in dB − mean of the bottom 20 %) / 40 |
| 35–40 | `band_share_b1`…`band_share_b6` | mean over frames of the band's share of frame energy (the six shares sum to 1) |
| 41 | `chroma_peak` | mean over frames of the max of the 12-bin frame chroma divided by its sum |
| 42 | `chroma_entropy` | mean entropy of the normalised frame chroma, divided by log 12 |
| 43 | `chroma_flux` | mean L1 change between consecutive normalised frame chromas |
| 44 | `key_clarity` | `estimateKey(chroma(excerpt)).confidence` |
| 45 | `onset_rate` | onset-envelope peaks above (mean + 1 std over 1 s) per second, / 10 |
| 46 | `pulse_clarity` | highest normalised autocorrelation of the mean-removed envelope at lags 0.25–2 s |
| 47 | `tempo_stability` | 1 − (std / mean of the best lag over 6 s windows with 3 s hop), clamped to 0–1; 0 when there are fewer than 2 windows |
| 48 | `swing` | with beat period B (the lag of `pulse_clarity`) and the phase where the envelope is strongest on the beat: mean envelope at 2/3 B ÷ (mean at 1/2 B + mean at 2/3 B), 0.5 when both are 0 |
| 49 | `low_onset_share` | sum of `low` ÷ sum of `env` from `onsetEnvelope` |
| 50 | `percussive_share` | median-filter HPSS on the magnitude spectrogram (17 frames along time for harmonic, 17 bins along frequency for percussive), Σ P² ÷ Σ (H² + P²) |
| 51 | `vocal_band_share` | mean over frames of the share of energy in 300–3400 Hz |
| 52 | `vocal_modulation` | share of the 300–3400 Hz energy envelope's modulation spectrum in 3–8 Hz, of 0.5–20 Hz |
| 53 | `dynamic_range` | (95th − 10th percentile of frame RMS dB) / 40 |
| 54 | `crest` | mean over frames of 20·log10(peak / RMS) / 20 |
| 55 | `loudness_spread` | std across excerpts of their mean frame RMS dB, / 10 |
| 56 | `centroid_spread` | std across excerpts of `centroid_mean` |
| 57 | `onset_rate_spread` | std across excerpts of `onset_rate` |

`soundVector` takes the per-feature mean of the excerpts that gave features, then appends 55–57 (0 with one excerpt). It returns null when none did. `excerptFeatures` returns null when the audio is shorter than 5 s or has fewer than 10 non-silent frames. Every value must be finite.

`excerptWindows`: a track of 120 s or longer gets three 30 s windows centred at 20 %, 50 % and 80 % of the track, shifted to stay inside it. A shorter track gets one window `{ startMs: 0, lengthMs: durationMs }`. `sliceExcerpts` cuts those windows from PCM already in memory, clamped to the PCM's length (a 15-minute decode cap on a longer file), and drops empty slices.

- [ ] **Step 1: Write the failing tests** in `server/test/sound-features.test.ts`. Build signals in the test, in the style of `dj-analysis.test.ts`: tones, a four-on-the-floor kick with hats, straight and swung hats, and band-limited noise amplitude-modulated at 5 Hz. Use `const f = (v, name) => v[SOUND_FEATURES.indexOf(name)]`.
  - `SOUND_FEATURES has 58 unique names and soundVector gives 58 finite numbers`
  - `silence and audio under 5 s give null`
  - `drums are more percussive than a sustained chord`: `f(drums,'percussive_share') > f(chord,'percussive_share') + 0.3`
  - `a steady kick has a clearer, steadier pulse than random clicks`: `pulse_clarity` and `tempo_stability` both higher
  - `swung hats score more swing than straight hats`: `f(swung,'swing') > f(straight,'swing') + 0.1`
  - `voice-band syllables raise vocal presence and modulation`: both `vocal_band_share` and `vocal_modulation` higher than for a 60 Hz bass tone plus hats
  - `loud/quiet alternation has more dynamic range than a steady tone`: `dynamic_range` higher by at least 0.2
  - `chroma statistics do not depend on the key`: a C-major and an F#-major chord give `chroma_peak`, `chroma_entropy`, `chroma_flux` and `key_clarity` within 0.05 of each other
  - `excerptWindows`: 300 000 ms gives starts 45 000, 135 000 and 225 000 with length 30 000; 100 000 ms gives `[{ startMs: 0, lengthMs: 100000 }]`; 125 000 ms keeps every window inside 0–125 000
  - `sliceExcerpts clamps to the decoded length`: 15 minutes of PCM with `durationMs` of 20 minutes gives slices that all end inside the PCM
  - `three 30 s excerpts are measured in under 1.5 s` (prints the time)
- [ ] **Step 2: Run the tests.** Expected: FAIL, cannot find `../src/services/dj/sound.ts`.
- [ ] **Step 3: Implement `server/src/services/dj/sound.ts`** to the table above. Export the MFCC frame helper from `dsp.ts` so the two share one implementation. `timbre()`'s output must not change; `dj-analysis.test.ts` must stay green.
- [ ] **Step 4: Run** `sound-features` and `dj-analysis`. Expected: PASS.
- [ ] **Step 5: Commit** `Sound measurements: a 58-number description of how a song sounds`

---

### Task 2: Measuring and storing every song's sound

**Files:**
- Create: `server/src/services/dj/soundAnalysis.ts`
- Modify:
  - `server/src/db.ts` (append a migration)
  - `server/src/services/dj/analysis.ts` (`analyseTrack`, `analyseAll`)
  - `server/src/services/music/featureMap.ts` (SQL, sound buffer, `hasSound`, `sound()`)
- Test: `server/test/sound-analysis.test.ts`, `server/test/feature-map.test.ts`

**Interfaces:**
- Consumes: Task 1 (`SOUND_VERSION`, `SOUND_DIM`, `excerptWindows`, `sliceExcerpts`, `soundVector`); `decodePcm`'s FFmpeg conventions in `analysis.ts`.
- Produces:
  - Migration:
    ```sql
    CREATE TABLE track_sound (
      item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
      media_mtime INTEGER,
      version INTEGER NOT NULL,
      vector BLOB,
      analyzed_at TEXT NOT NULL,
      error TEXT
    )
    ```
  - In `soundAnalysis.ts`:
    - `encodeVector(v: number[]): Uint8Array`, a little-endian float32 BLOB
    - `decodeVector(b: Uint8Array | null): Float32Array | null`, null unless exactly `SOUND_DIM` × 4 bytes
    - `saveSound(itemId: string, mtime: number | null, vector: number[] | null, error?: string): void`. It writes in a transaction only if the item still exists, then calls `invalidate([itemId])` from the feature map.
    - `decodeExcerpts(file: string, windows: { startMs: number; lengthMs: number }[]): Promise<Float32Array[]>`, one low-priority FFmpeg call per window with `-ss` before `-i`, mono at 11025 Hz
    - `analyseSound(itemId: string): Promise<boolean>`
    - `soundAll(onProgress?: (p: number) => void, limit?: number, filter?: (path: string) => boolean): Promise<number>`
    - `soundStatus(): { analysed: number; total: number }`
    - `SOUND_BACKFILL_PER_RUN = 3000`
  - In `featureMap.ts`: `TrackFeatures.hasSound: boolean` and `FeatureMap.sound(idx: number): Float32Array | null`, the stored raw vector, not normalised.

Pending means a track with a media file and no `track_sound` row at `SOUND_VERSION` for the current `media.mtime`. A row with an error at the current version and mtime is not retried until the file changes, as in `analysisFailed`. `analyseTrack` measures the sound from the PCM it already decoded (`sliceExcerpts(pcm, RATE, durationMs)`) and saves it, or saves the error when decoding or measuring fails. `analyseAll` first does its DJ work as today (progress 0–60). It then calls `soundAll` with `SOUND_BACKFILL_PER_RUN` (progress 60–100) and the same `filter`, with two workers. The feature map joins `track_sound` on `version = SOUND_VERSION AND error IS NULL`; a vector from an older file stays usable until it is measured again, like timbre. It packs the vectors into a second `Float32Array` buffer and copies them on swap-remove, like timbre.

- [ ] **Step 1: Write the failing tests.**
  - In `sound-analysis.test.ts`, create real files with FFmpeg (`-f lavfi -i "sine=frequency=220:duration=150"` mixed with `anoisesrc` into a temp WAV) and items/media rows pointing at them:
    - `analyseTrack stores a sound vector with the DJ analysis`: one `track_sound` row at `SOUND_VERSION`, no error, `decodeVector(vector).length === SOUND_DIM`
    - `soundAll back-fills a track that only has a DJ analysis, from excerpts`: returns 1, row stored; with `limit` 1 and two pending tracks, only one is stored
    - `a silent file stores one error and is not retried until the file changes`: the second `soundAll` returns 0; after `UPDATE media SET mtime = mtime + 1` it is retried
    - `a track deleted before its sound is saved is skipped without an error`: call `saveSound` for a missing id
    - `soundStatus counts measured tracks`
  - In `feature-map.test.ts`:
    - `sound vectors load into the map and survive a swap-remove`: `hasSound` true and `sound(idx)` equals the stored values (±1e-6), also after an earlier track is deleted and reloaded
    - Extend `scale: 60k tracks build in under 5 s` to give every track a sound BLOB; the limit stays 5 s and `hasSound` is true
- [ ] **Step 2: Run both files.** Expected: FAIL (missing module and table).
- [ ] **Step 3: Implement** the migration, `soundAnalysis.ts`, the `analysis.ts` changes and the feature-map changes.
- [ ] **Step 4: Run** `sound-analysis`, `feature-map`, `dj-analysis`, `dj` and `perf`. Expected: PASS. Fix any test that asserted the old `analyseAll` progress values by updating the expectation to the new 0–60/60–100 split.
- [ ] **Step 5: Commit** `Measure every song's sound in the background analysis`

---

### Task 3: "Sounds like" uses the sound vector

**Files:**
- Modify:
  - `server/src/services/dj/mix.ts` (`Cand`, `toCand`, `timbreIndex` → `zIndex`, `ScoreCtx`, `similarityScore`, and every place a `ScoreCtx` is built)
  - `server/src/services/music/similarity.ts` (`StyleProfile.sound`, `profileOf`, `blendProfiles`, `EMPTY_PROFILE`)
  - `server/src/services/dj/session.ts:347` (the literal profile gets `sound: null`)
- Test: `server/test/sound-similarity.test.ts`

**Interfaces:**
- Consumes: Task 2 (`FeatureMap.sound(idx)`, `hasSound`).
- Produces:
  - `Cand.sound: ArrayLike<number> | null`
  - `zIndex(cands: Cand[], vec: (c: Cand) => ArrayLike<number> | null | undefined): Map<string, Float64Array>`, with the same behaviour `timbreIndex` has today: empty below 5 vectors, z-scored over the candidates, unit length
  - `ScoreCtx.sound: Map<string, Float64Array>`
  - `StyleProfile.sound: Float64Array | null`
  - `profileOf(map, ids, zOf?, soundOf?)`
  - `blendProfiles` blends `sound` exactly as it blends `z`

`similarityScore`'s sound term (weight 0.25) becomes:
- `max(0, p.sound · sound(c))` when the profile and the candidate both have a sound vector of the same length;
- else the timbre term as today;
- else 0.5.

Both indexes are built wherever `timbreIndex` was called, over the same candidate list, and the anchor profile is given both centroids. Key, tempo and energy mixability are unchanged.

- [ ] **Step 1: Write the failing tests** in `sound-similarity.test.ts`:
  - `a candidate that sounds like the profile scores higher by sound even when timbre says the opposite`: unit vectors, so `similarityScore` with `p.sound` and `ctx.sound` set ranks the sound-near candidate first
  - `a candidate without a sound vector falls back to timbre`: candidate A has no sound and timbre dot 0.9; candidate B has sound dot 0.1; `score(A) > score(B)`
  - `neither vector gives the neutral 0.5 term`
  - `profileOf builds a unit sound centroid and blendProfiles mixes it`: the blended centroid is unit length and lies between the two
  - `radio from a seed keeps to songs that sound like it`: a fixture library, built as `dj.test.ts` builds one, has one style. In it, 10 tracks have sound vectors near the seed's and 10 far, all with identical timbre. `buildMix(user, { seedItemId, count: 10, mode: 'radio' })` picks at least 8 near ones.
- [ ] **Step 2: Run it.** Expected: FAIL (`sound` is not on `ScoreCtx` or `StyleProfile`).
- [ ] **Step 3: Implement** the changes above.
- [ ] **Step 4: Run** `sound-similarity`, `dj`, `dj-lite`, `your-dj`, `made-for-you`, `music-recognition` and `feature-map`. Expected: PASS.
- [ ] **Step 5: Commit** `Radio and mixes match songs by how they sound`

---

### Task 4: Learned styles in the genre vote

**Files:**
- Create: `server/src/services/music/learnerState.ts`
- Modify:
  - `server/src/services/music/trackGenres.ts` (learned weights, `learnedChristmas`, `saveLearnedGenres`)
  - `server/src/services/music/featureMap.ts` (`sourcesOf`/`resolveRow`, `tagged`, Christmas, trust flag, `familySourceCounts`)
  - `server/src/services/music/recognise.ts` (`recognitionStatus.withSongGenres` ignores `learned`)
- Test: `server/test/track-genres.test.ts`, `server/test/feature-map.test.ts`, `server/test/music-recognition.test.ts`

**Interfaces:**
- Consumes: `track_genres`, `resolveTrackStyles`, `getKv`/`setKv` (`server/src/services/settings.ts`).
- Produces:
  - In `trackGenres.ts`:
    - `LEARNED_HIGH = 0.8`, `LEARNED_HIGH_WEIGHT = 0.8`, `LEARNED_CHRISTMAS_MIN = 0.8`
    - `resolveTrackStyles({ sources, locked?, trustLearned? })`
    - `ResolvedStyles.learnedChristmas: boolean`
    - `saveLearnedGenres(predictions: Map<string, { name: string; count: number }[]>, opts: { replaceAll: boolean }): void`
  - In `learnerState.ts`:
    - `interface LearnerState { version: number; soundVersion: number; examples: number; labelHash: number; fullAt: number; trusted: boolean; accuracy: number | null; highAccuracy: number | null; samples: number; predicted: number }`
    - `getLearnerState(): LearnerState | null` and `setLearnerState(s: LearnerState): void` (key `musicLearner`)
  - In `featureMap.ts`:
    - `TrackFeatures.tagged: { styles: number[]; weights: number[]; family: Family | null; source: GenreSource | null; christmas: boolean }`
    - `TrackFeatures.learnedChristmas: boolean`
    - `TrackFeatures.learnable: boolean`: whether learned tags may count for this track (the condition in the rules below)
    - `FamilySourceGroup` gains `'learned'`

Rules:
- Learned tags are canonical style names with `count` = round(1000 × share), plus an optional tag `Christmas` whose `count` is round(1000 × probability).
- In `resolveTrackStyles`, the `learned` source weighs `LEARNED_HIGH_WEIGHT` when `trustLearned` is set and its largest non-Christmas count is ≥ 1000 × `LEARNED_HIGH`; otherwise it weighs `SOURCE_WEIGHT.learned`.
- A learned Christmas tag is never a style. At count ≥ 1000 × `LEARNED_CHRISTMAS_MIN` it sets `learnedChristmas`, never `christmas`.
- In the feature map, each track first resolves **without** learned tags; that result is `tagged`. The learned source is added only when the track is not locked, has no `own` source, and `tagged.source` is not `musicbrainz`, `lastfm` or `listenbrainz`. The final styles and family come from that second vote. When learned is not used, `tagged` shares the final arrays.
- `trustLearned` is `getLearnerState()?.trusted === true`, read once per `rebuild()` or `reload()`.
- A track becomes Christmas by `learnedChristmas` only when neither it nor its album has an occasion override, and that never counts towards its album's half rule. Keep it in `TrackOccasion` as `learned` and apply it in `applyAlbumOccasions` after the album verdict.
- `saveLearnedGenres` runs in one transaction. With `replaceAll` it deletes every `learned` row; otherwise it deletes only the rows of the given ids. It inserts only for items that still exist (`INSERT … SELECT … WHERE EXISTS`).

- [ ] **Step 1: Write the failing tests.**
  - In `track-genres.test.ts`:
    - `a learned style names the family of an untagged song`: only `learned` House 700 gives family Electronic, `familySource` `learned`
    - `a trusted confident prediction outranks album and artist genres`: album Rock, artist Rock and learned House 900 with `trustLearned` give family Electronic; without `trustLearned` they give Rock
    - `a prediction under the high mark keeps the low weight even when trusted`: learned House 790 with trust plus album Rock gives Rock
    - `learned Christmas is reported separately and never as a style`: count 850 gives `learnedChristmas` true, `christmas` false and no Christmas style; count 700 gives false
    - `saveLearnedGenres replaces stale rows and skips deleted songs`
  - In `feature-map.test.ts`:
    - `learned tags are ignored for a song with its own differing tag, locked genres or online family tags`: the styles equal the result without learned rows
    - `tagged keeps the vote without learned tags`: an album-labelled Rock track with learned House 900 and trusted state has `tagged.family` Rock and `family` Electronic; with untrusted state, `family` is Rock
    - `learned Christmas flags an untagged song but not against an override, and not its album-mates`: a two-track album where one track has learned Christmas 900: that track is Christmas and the other is not. The track override `none` blocks it, and so does the album override `none`.
  - In `music-recognition.test.ts`: `withSongGenres does not count learned rows`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** the rules above. Update the `GenreSource` comment, which says `learned` is never written.
- [ ] **Step 4: Run** `track-genres`, `feature-map`, `music-recognition`, `dj`, `your-dj` and `made-for-you`. Expected: PASS.
- [ ] **Step 5: Commit** `Learned styles join the genre vote below every tag source`

---

### Task 5: The learner

**Files:**
- Create: `server/src/services/music/learner.ts`
- Modify: `server/src/services/tasks.ts` (`dj-analysis` runs the learner after `analyseAll`)
- Test: `server/test/learner.test.ts`

**Interfaces:**
- Consumes:
  - Task 1: `SOUND_VERSION`
  - Task 2: `FeatureMap.sound`, `hasSound`, and `encodeVector` (for the test fixture)
  - Task 4: `TrackFeatures.tagged`, `TrackFeatures.learnable`, `saveLearnedGenres`, `LearnerState`, `getLearnerState`, `setLearnerState`, `LEARNED_HIGH`, `LEARNED_CHRISTMAS_MIN`
  - `refreshFeatureMap`
- Produces:
  - Constants: `LEARNER_VERSION = 1`, `K = 15`, `MAX_EXAMPLES = 10000`, `MIN_EXAMPLES = 200`, `MIN_FAMILIES = 2`, `ALBUM_LABEL_WEIGHT = 0.6`, `MIN_CONFIDENCE = 0.4`, `STYLE_MIN_SHARE = 0.15`, `MAX_LEARNED_STYLES = 3`, `CHRISTMAS_MIN_EXAMPLES = 20`, `TRUST_ACCURACY = 0.85`, `MIN_HIGH_SAMPLES = 50`, `CALIBRATION_SAMPLE = 2000`, `RETRAIN_SHARE = 0.02`, `RETRAIN_DAYS = 7`
  - `interface Prediction { family: Family; confidence: number; styles: { name: string; share: number }[]; christmas: number }`
  - `buildModel(map: FeatureMap): LearnerModel | null`
  - `predict(model: LearnerModel, map: FeatureMap, idx: number): Prediction | null`
  - `evaluate(model: LearnerModel, map: FeatureMap, sample?: number): { samples: number; accuracy: number; highSamples: number; highAccuracy: number }`
  - `learnStyles(progress?: (p: number) => void, opts?: { force?: boolean }): Promise<{ predicted: number; full: boolean; accuracy: number | null }>`

Behaviour:
- **Examples:** tracks with `hasSound` whose `tagged.source` is `own`, `musicbrainz`, `lastfm`, `listenbrainz` or `album` and whose `tagged.family` is set. When there are more than `MAX_EXAMPLES`, keep every n-th by id so the selection is repeatable. Album-labelled examples weigh `ALBUM_LABEL_WEIGHT`, the rest 1. The model is null below `MIN_EXAMPLES` examples or `MIN_FAMILIES` families.
- **Vectors:** z-score every sound vector with the mean and std of all tracks that have one (std 0 → 1), then make it unit length.
- **predict:** take the K most cosine-similar examples, excluding the track itself and its own album. Each neighbour's vote is its sample weight × max(0, cosine), spread over its `tagged` styles by `tagged.weights`.
  - `confidence` is the top family's share of all votes.
  - `styles` are that family's styles with a share ≥ `STYLE_MIN_SHARE`, at most `MAX_LEARNED_STYLES`, heaviest first.
  - `christmas` is the vote share of neighbours with `tagged.christmas`, and 0 when the model has fewer than `CHRISTMAS_MIN_EXAMPLES` Christmas examples.
  - The result is null when all votes are 0.
- **Targets:** tracks with `hasSound` and `learnable`. A prediction is stored when `confidence ≥ MIN_CONFIDENCE` for a target without `tagged.family`, or `confidence ≥ LEARNED_HIGH` for an album- or artist-labelled target. It is stored as the styles with `count = round(1000 × share)`, plus `Christmas` with round(1000 × christmas) when `christmas ≥ LEARNED_CHRISTMAS_MIN`.
- **evaluate:** take a repeatable sample of up to `sample` (default `CALIBRATION_SAMPLE`) examples whose `tagged.source` is `own` or online. Predict each as above (its own album excluded) and compare the family. `high*` counts only predictions with confidence ≥ `LEARNED_HIGH`. `trusted` is `highSamples ≥ MIN_HIGH_SAMPLES && highAccuracy ≥ TRUST_ACCURACY`.
- **learnStyles:** build the model from `getFeatureMap()`. `labelHash` is a 32-bit FNV-1a over the sorted `id:family` of the examples. A **full** run (`replaceAll: true`, every target) happens when:
  - there is no state, or `force` is set;
  - `version` ≠ `LEARNER_VERSION` or `soundVersion` ≠ `SOUND_VERSION`;
  - the number of examples changed by ≥ `RETRAIN_SHARE` since the last full run;
  - or `labelHash` changed and `fullAt` is more than `RETRAIN_DAYS` days ago.

  Otherwise the run is **incremental**: only targets that have no `learned` rows, saved with `replaceAll: false`.

  Every run yields with `setImmediate` after each 50 predictions. It saves the state (full runs also save `evaluate`'s numbers and `trusted`) and calls `refreshFeatureMap()` when it saved anything or `trusted` changed. Without a model it removes every `learned` row (full) and saves a state with `trusted: false`.
- **Task:** `dj-analysis` runs `analyseAll` with progress 0–90, then `learnStyles` with 90–100.

- [ ] **Step 1: Write the failing tests** in `learner.test.ts`. The fixture library has three families (Rock, Electronic, Jazz), with sound vectors drawn around three well-separated centres in 58 dimensions (seeded PRNG), written straight into `track_sound` with `encodeVector`. It has 30 albums of 10 tracks with album genres, a few tracks with their own differing tags, one untagged album and one compilation album tagged Rock whose tracks sound Electronic.
  - `no model below 200 examples or with one family`
  - `an untagged song is predicted from songs on other albums`: an untagged track in the Electronic cluster gives Electronic with confidence ≥ 0.8
  - `a mis-tagged compilation is predicted from other albums, not its own`: compilation tracks predict Electronic
  - `clean clusters evaluate as trusted`: accuracy and highAccuracy ≥ 0.9, highSamples ≥ 50
  - `learnStyles writes predictions only where they may count`: no `learned` rows for tracks with their own tags or online tags. Album-labelled tracks get rows only at ≥ 0.8. In the feature map afterwards, the compilation tracks' family is Electronic and a track with its own differing tag keeps its family.
  - `Christmas is learned only with enough examples`: with 25 Christmas-flagged tracks in a cluster, an untagged track in it becomes Christmas in the map; with 10, it does not
  - `a noisy library is not trusted and album genres stand`: random vectors with no relation to the labels give `trusted` false, and album-labelled tracks keep their album family
  - `the second run without changes is incremental; more examples or a new learner version retrain everything`: check `full`, and that a new untagged track is predicted incrementally
  - `a song deleted during a run is skipped without an error`
  - `3000 examples and 3000 targets are learned in under 10 s` (prints the time)
- [ ] **Step 2: Run it.** Expected: FAIL, missing module.
- [ ] **Step 3: Implement** `learner.ts` and the `dj-analysis` change.
- [ ] **Step 4: Run** `learner`, `feature-map`, `track-genres` and `dj-analysis`. Expected: PASS.
- [ ] **Step 5: Commit** `Learn the style of untagged songs from the library's own tagged songs`

---

### Task 6: Status, evaluation, docs and release notes

**Files:**
- Modify:
  - `shared/src/types.ts` (`RecognitionStatus`); copies via `npm run sync-types`
  - `server/src/services/music/recognise.ts` (`recognitionStatus`)
  - `web/src/admin/MusicIdentification.tsx` and `web/src/i18n/locales/{en,ro,es,fr,it}.ts`
  - `shared/src/locales/{en,ro,es,fr,it}.ts` (`server.task.dj-analysis.description`) and `server/src/services/tasks.ts` (its English text)
  - `server/scripts/music-eval.ts`
  - `docs/AUDIO.md`, `docs/METADATA.md`, `docs/FEATURES.md`, `CODEMAP.md`
  - `server/help/admin/admin-metadata.md` and `server/help/locales/{ro,es,fr,it}/admin/admin-metadata.md`
  - `server/help/whats-new.md` and `server/help/locales/{ro,es,fr,it}/whats-new.md`
- Test: `server/test/music-recognition.test.ts` (and the existing i18n/help/sync checks)

**Interfaces:**
- Consumes: `soundStatus()` (Task 2), `getLearnerState()` (Task 4), `buildModel`/`evaluate` (Task 5).
- Produces: `RecognitionStatus` gains optional `soundAnalysed?: number`, `learned?: number` (tracks with `learned` rows) and `learnerAccuracy?: number | null` (the state's `accuracy`). They are optional so a newer web client copes with an older server.

Copy (English; translate the rest in the voice of the existing strings):
- Badges: "Sound measured", "Styles learned from sound", "Learner accuracy" (shown as a percentage, or "not yet").
- Task description: "Detect tempo (BPM), musical key, energy and mix points of new or changed tracks, measure how each song sounds, and learn the style of songs without useful genre tags."
- What's new: a new section above the 1.0.5 ones, headed "**Songs recognised by how they sound in 1.0.6**". It explains:
  - radio and mixes now match songs by a much richer measurement of how they sound;
  - songs with missing or album-only genres get a style learned from the songs that do have tags;
  - all of it happens on the server, nothing is sent anywhere;
  - the first analysis after the update measures existing songs in the background, a few thousand per run.

  Leave the front-matter `version` alone: the release pull request bumps it.

- [ ] **Step 1: Write the failing test** in `music-recognition.test.ts`: `recognitionStatus reports measured sound, learned songs and the learner's accuracy`. With one `track_sound` row, one track with `learned` rows and a saved state with `accuracy: 0.9`, it returns `soundAnalysed: 1`, `learned: 1` and `learnerAccuracy: 0.9`.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement** the status fields, `npm run sync-types`, the admin badges and the strings.
- [ ] **Step 4: Extend `music-eval.ts`:**
  - add a `learned` row to the "family decided by" table;
  - print `learner: N held-out songs, accuracy X %, at high confidence Y % of Z songs, trusted yes/no` from `evaluate(buildModel(map), map)`, or `learner: not enough tagged songs with measured sound`;
  - document both in the header comment.
- [ ] **Step 5: Update the docs and help:**
  - AUDIO: the measurements, excerpts, back-fill pace and version;
  - METADATA: the learned source, its weight, the confidence and trust rule, and Christmas;
  - FEATURES and CODEMAP: the new files;
  - admin help in five languages: the new status numbers and what "learner accuracy" means;
  - what's new in five languages.
- [ ] **Step 6: Run** `music-recognition`, `i18n` and `help`, then the web tests (`cd web && npm test`), `npm run sync-types` (no drift) and the server, web and app type checks. Expected: PASS.
- [ ] **Step 7: Commit** `Song recognition status, evaluation and docs for learned styles`
