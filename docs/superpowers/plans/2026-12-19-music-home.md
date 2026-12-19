# Music Home, One-Tap Radio, Downloads by Library and More Made for You — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The phone's music library opens on a Home view (playlists, one-tap mood and big-genre Radio, genre search);
Downloads are sorted by library and rebuild old playlists; Made for you gains New releases (recently released),
Newly added (this week), genre/region mixes and chart playlists with a requestable missing list.

**Architecture:** Server first: a tag → family resolver with keyword fallback feeds a new `families` radio filter and a
`/music/genre-families` list; new generated playlist kinds are built in `services/music/` and published through the
existing Made for you schedule (`publish.ts`). The phone gets a pure `musicHome.ts` model, a `MusicHome` component as
the music library's first chip, and pure download grouping in `utils/savedLists.ts`. The web only gains the chart
missing list and the admin chart setting.

**Tech Stack:** Node/TypeScript, Fastify, SQLite (server, `node --test` via tsx); Expo/React Native (app, `node --test`
with a TS resolver); React (web, vitest).

**Spec:** `docs/superpowers/specs/2026-12-19-music-home-design.md` (read it: the sections are referred to as §1–§6).

## Global Constraints

- Shared types live in `shared/src/types.ts` and strings in `shared/src/locales/*.ts`; run `node scripts/sync-types.mjs`
  after changing them and commit the copies it writes. Never hand-edit the copies.
- Every new user-facing string in all five languages: en, es, fr, it, ro.
- Older phone apps keep working: a radio request without `families` behaves exactly as today; a generated kind a client
  doesn't know shows its English title (`items.ts generatedTitle` returns no key for it).
- No "Billboard" name anywhere; charts are named by country: "Top 100 USA", "Top 100 UK", "Top 100 Romania",
  "Top Worldwide".
- External calls only through `services/metadata/http.ts providerFetch` with a `BASES` entry and an `ENV` override
  (`MEDIAMAX_<NAME>_API_BASE`) so tests can point them at a local server; MusicBrainz only through the existing
  rate-limited `mbGet`.
- Numbers fixed by the spec: New releases window **90 days**; Newly added window **7 days**, no widening; hide a list
  with **fewer than 5** songs (New releases, Newly added) or **fewer than 10** (charts); genre mixes **50 songs**, at
  most **8** shown, a family qualifies at **100+** library songs, a person sees a mix at **30+** songs they may hear,
  favourites/most-played at most **a third**, at most **3 per artist**; Home genre tiles: top **8** then More genres;
  families with **under 20** songs left out of `/music/genre-families`; genre search shows up to **20** results;
  charts: at most **6** countries, default `['us','gb','ro']` plus Top Worldwide.
- Tests: server `cd server && npm test` (one file: `node --import tsx --import ./test/setup.ts --test test/X.test.ts`);
  app `cd apps/mobile && npm test && npm run typecheck`; web `cd web && npm test && npx tsc --noEmit`.
- The repository is public: no keys, ids or personal data in code, tests or docs.
- Commit trailer on every commit:
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and
  `Claude-Session: https://claude.ai/code/session_01GYpabQ3ATUBMRWaKzCWWxH`.

## Review Focus

1. A tag with no family and no keyword ("Death By Plane Crash", "_clean", "Songs") must resolve to null, never to a
   family by a stray substring ("Rocksteady" is Reggae, not Rock; "Trapped" is not Hip Hop). → Task 1 tests.
2. A library with no analysed or tagged music (new server): Home still shows playlists and Shuffle all, the Radio tiles
   still work (moods need analysis: a failure message, not a crash), and the Genres section is simply absent. → Task 3
   test `homeSections with no families`, Task 4 manual check.
3. Downloads made offline or before libraries were recorded (no `item.libraryId`) must not vanish: they show under All
   and Other. → Task 7 test `records without libraryId go to other`.
4. A release date in the future, a bare year, or a missing date must not put an old song in New releases: a bare year
   counts only when it is the current year; a future date counts as today. → Task 9 tests.
5. A chart source that is down, returns HTML, or returns an empty list keeps last week's chart and never empties a
   person's chart playlist. → Task 12 test `source failure keeps the previous chart`.

---

## Part A — Big genres (server)

### Task 1: `familyOf` — any tag to a big genre

**Files:**
- Modify: `server/src/services/music/genres.ts`
- Test: `server/test/genre-families.test.ts` (new)

**Interfaces:**
- Produces: `export function familyOf(tag: string): Family | null` and
  `export function familiesOf(tag: string): Family[]` (every family of every part of a split tag, deduplicated, in
  part order), both in `genres.ts`. `resolveStyle` is unchanged (the radio engine's similarity must not move).

- [ ] **Step 1: Write the failing test** `server/test/genre-families.test.ts`:

```ts
import { familyOf, familiesOf } from '../src/services/music/genres.js';
const cases: [string, string | null][] = [
  ['Rock', 'Rock'], ['australian indie rock', 'Rock'], ['mexican rock', 'Rock'], ['soft rock', 'Rock'],
  ['punk rock', 'Punk'], ['pop rock', 'Pop'], ['turkish pop', 'Pop'], ['chicago house', 'Electronic'],
  ['uk drill', 'Hip Hop'], ['german hip hop', 'Hip Hop'], ['rap francais', 'Hip Hop'], ['Rap/Hip-Hop', 'Hip Hop'],
  ['smooth jazz', 'Jazz'], ['chicago soul', 'R&B & Soul'], ['reggaeton', 'Latin'], ['Rocksteady', 'Reggae'],
  ['manele', 'World'], ['muzica populara romaneasca', 'World'],
  ['Death By Plane Crash', null], ['_clean', null], ['Songs', null], ['Trapped', null], ['', null],
];
for (const [tag, fam] of cases) test(`familyOf(${JSON.stringify(tag)})`, () => assert.equal(familyOf(tag), fam));
test('familiesOf splits a combined tag', () => assert.deepEqual(familiesOf('Rock, Hip-Hop/Rap'), ['Rock', 'Hip Hop']));
```

- [ ] **Step 2: Run it** — `cd server && node --import tsx --import ./test/setup.ts --test test/genre-families.test.ts`;
  expect FAIL (`familyOf` is not exported).

- [ ] **Step 3: Implement.** `familyOf`: for each part of `splitTag(tag)`, `resolveStyle(part).family`; if null, a
  whole-word keyword match on the normalised part (`norm`) against a `FAMILY_KEYWORDS: [Family, string[]][]` table
  checked in priority order (Punk and Metal before Rock; Pop-qualified rules after their genre rules as the tests
  pin). Keywords are whole words or word sequences ("hip hop", "drum and bass"), never substrings. First family found
  wins.

- [ ] **Step 4: Run the test** — expect PASS. Also run `test/track-genres.test.ts` and `test/radio-variety.test.ts`:
  unchanged PASS.

- [ ] **Step 5: Commit** `git commit -m "Genres: familyOf maps any tag to a big genre"`.

### Task 2: Radio by big genre, and the genre-families list

**Files:**
- Modify: `server/src/services/music/featureMap.ts` (TrackFeatures), `server/src/services/dj/mix.ts` (candidate
  filter ~line 466), `server/src/routes/music.ts`, `shared/src/types.ts`, then `node scripts/sync-types.mjs`
- Test: `server/test/radio-families.test.ts` (new)

**Interfaces:**
- Consumes: `familiesOf` (Task 1).
- Produces:
  - `TrackFeatures.families: Family[]` — union of `t.family` and `familiesOf(name)` for each of the track's genre names,
    computed once per map load.
  - `DjMixRequest.families?: string[]` (shared; doc: "Big genres (families from /music/genre-families); a song matches
    any of them; OR-ed with `genres`").
  - `GET /music/genre-families?libraryId=` → `GenreFamily[]` where
    `export interface GenreFamily { family: string; songs: number }` (shared), most songs first, families with < 20
    songs this user may hear left out. `libraryId` optional (all music libraries the user may access).
  - Phone API client gains `genreFamilies(libraryId?: string): Promise<GenreFamily[]>` (in Task 3).

- [ ] **Step 1: Write the failing tests** in `server/test/radio-families.test.ts`, using the fixture helpers that
  `test/radio-variety.test.ts` uses to make tracks with genre tags:
  - `families picks every rock tag`: library of tracks tagged "australian indie rock", "Rock", "soft rock", "chicago
    house"; `buildMix(user, { mode: 'radio', families: ['Rock'] })` returns only the three rock tracks.
  - `families and genres are OR-ed`: `{ families: ['Rock'], genres: ['chicago house'] }` returns all four.
  - `unknown family matches nothing`: `{ families: ['Polka Metal'] }` returns `[]`.
  - `no families behaves as before`: a request without `families` returns the same ids as before this change (compare
    with an identical request on the same seed).
  - `GET /music/genre-families`: 25 rock tracks and 5 jazz tracks → `[{ family: 'Rock', songs: 25 }]` (Jazz < 20 left
    out); with `libraryId` of another library → `[]`; a user without access to the library → `[]`.
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement** the field, the filter (a track matches when any `families` entry is in `t.families`; same
  place and same OR with `genres` as `want`), and the route (count over the feature map with the user's
  `allowedTracks`). Unknown names ignored; all unknown → `[]` like unknown genres.
- [ ] **Step 4: Run** the new file plus `radio-variety`, `radio-seed`, `track-genres` — PASS. Run `npx tsc --noEmit`.
- [ ] **Step 5: Commit** `"Radio: play a big genre; list the big genres of a library"`.

## Part B — Music home (phone)

### Task 3: Home model and API

**Files:**
- Create: `apps/mobile/src/player/musicHome.ts`
- Modify: `apps/mobile/src/player/radioOptions.ts`, `apps/mobile/src/api/client.ts`
- Test: `apps/mobile/tests/music-home.test.mjs` (new)

**Interfaces:**
- Consumes: `GenreFamily`, `DjMixRequest.families` (Task 2, synced types).
- Produces:
  - `radioOptions.ts`: `RadioChoice` gains `families?: string[]`; `radioRequest` copies it to `req.families`;
    `radioLabel` names it like genres ("Rock radio").
  - `musicHome.ts`:
    - `export const HOME_GENRES = 8; export const GENRE_RESULTS = 20;`
    - `export function genreTiles(families: GenreFamily[], expanded: boolean): { tiles: GenreFamily[]; more: boolean }`
      — first 8 unless expanded; `more` true when there are more than 8 and not expanded.
    - `export function searchGenres(query: string, tags: string[], families: GenreFamily[]): { kind: 'family' | 'tag'; name: string }[]`
      — empty for a blank query; case- and accent-insensitive "contains" match; families first, then tags, tags
      starting with the query before others, then alphabetical; at most 20; a tag equal (case-insensitively) to a
      family name is listed once, as the family.
    - `export function homeSections(input: { playlists: number; families: GenreFamily[] }): ('playlists' | 'radio' | 'genres' | 'shuffle' | 'madeForYou')[]`
      — always `playlists`, `radio`, `shuffle`, `madeForYou`; `genres` only when `families` is non-empty; in that order.
  - `client.ts`: `genreFamilies(libraryId?: string)` → `GET /music/genre-families`.

- [ ] **Step 1: Write the failing tests** in `music-home.test.mjs`:
  - `genreTiles` with 10 families → 8 tiles, `more: true`; expanded → 10, `more: false`; 3 families → 3, `more: false`.
  - `searchGenres('')` → `[]`; `searchGenres('chi', ['chicago house','Chill','chill pop','zouk'], [{family:'Hip Hop',songs:30}])`
    → `[{tag 'Chill'}, {tag 'chicago house'}, {tag 'chill pop'}]` in that order (all start with "chi"; alphabetical,
    case-insensitive); `searchGenres('rock', ['Rock','australian rock'], [{family:'Rock',songs:40}])` →
    `[{family 'Rock'}, {tag 'australian rock'}]`; 30 matching tags → 20 results; `searchGenres('cafe', ['Café Jazz'], [])`
    → one result.
  - `homeSections({ playlists: 0, families: [] })` → `['playlists','radio','shuffle','madeForYou']`.
  - `radioRequest({ families: ['Rock'] }).families` deep-equals `['Rock']`; `radioLabel({ families: ['Rock'] })`
    contains "Rock".
- [ ] **Step 2: Run** `cd apps/mobile && node --test tests/music-home.test.mjs` (as `npm test` runs it) — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test` and `npm run typecheck` — PASS.
- [ ] **Step 5: Commit** `"Phone: music home model, big-genre radio request"`.

### Task 4: The Home view and the Mix it sheet

**Files:**
- Create: `apps/mobile/src/components/MusicHome.tsx`, `apps/mobile/src/components/RadioMixSheet.tsx`
- Modify: `apps/mobile/app/library/[id].tsx`, `shared/src/locales/{en,es,fr,it,ro}.ts` (then sync)
- Test: `apps/mobile/tests/music-home.test.mjs` (source-level checks, below)

**Interfaces:**
- Consumes: Task 3's `musicHome.ts`, `radioRequest`/`radioLabel`, `api.genreFamilies`, `api.genres`,
  `music.startRadio`, `music.playRandom`, `MusicPlaylists`/`MadeForYouSection`, `openNowPlaying`.
- Produces: `export function MusicHome({ libraryId, bottom }: { libraryId: string; bottom: number })` and
  `export function RadioMixSheet({ visible, onClose, libraryId, seed }: { visible: boolean; onClose: () => void; libraryId?: string | null; seed?: { id: string; title: string } | null })`
  (seed optional: Task 5 opens it from Now Playing and `app/radio.tsx`).

Behaviour (spec §1): in `library/[id].tsx`, for `lib.type === 'music'` a **Home** chip is first and selected by
default (tab index `-1` or a `home` flag — implementer's choice); Albums/Artists/Songs/Playlists follow; sort / genre /
year / filter chips only on Albums/Artists/Songs; the Radio and Random chips are removed from that row. `MusicHome`
renders, in `homeSections` order: Your playlists (horizontal row from `api.playlists('mine','music')`, "+ New" card
first, See all → Playlists chip); Radio (one tile per `RADIO_MOODS`, tap → `startRadio(radioRequest({ mood, libraryId }), radioLabel(...))`
then `openNowPlaying()`; a busy spinner on the tapped tile; failure text under the row using the same message rules
as `app/radio.tsx` today; a "Mix it" link opening `RadioMixSheet`); Genres (`genreTiles`, tap → radio with
`families: [family]`; More genres expands); Find a genre (a text field; results from `searchGenres` over
`api.genres(libraryId)` and the families; tap a family → `families`, a tag → `genres: [tag]`); Shuffle all
(`music.playRandom({ libraryId, label })`); Made for you (`MadeForYouSection`). `RadioMixSheet` holds mood, beat, decade,
genres (big genres + the same search) and a Start radio button fixed at the bottom of the sheet, outside its scroll.
New strings: `app.musicHome.home`, `.yourPlaylists`, `.seeAll`, `.radio`, `.mixIt`, `.genres`, `.moreGenres`,
`.findGenre`, `.noGenreMatch`, `.shuffleAll` (5 languages).

- [ ] **Step 1: Write failing source checks** (the repo's pattern for screens, e.g. `tests/radio-plain.test.mjs`):
  `library/[id].tsx` imports `MusicHome` and no longer pushes `/radio?libraryId`; `MusicHome.tsx` calls
  `genreTiles`, `searchGenres` and `startRadio`; `RadioMixSheet.tsx` renders its Start radio button outside the
  `ScrollView`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** both components and the chip change; TV: tiles are `Focusable`, Home chip gets
  `hasTVPreferredFocus`; wide screens wrap rows.
- [ ] **Step 4: Run** `npm test`, `npm run typecheck` — PASS.
- [ ] **Step 5: Commit** `"Phone: music library opens on Home with one-tap Radio and big genres"`.

### Task 5: Retire the separate Radio page, Now Playing chip, car Radio folder

**Files:**
- Modify: `apps/mobile/app/(tabs)/libraries.tsx` (remove `RadioTile`), `apps/mobile/app/radio.tsx`,
  `apps/mobile/app/music.tsx` (Radio panel chip), `apps/mobile/src/utils/nav.ts`, `apps/mobile/src/car/tree.ts`,
  locales
- Test: `apps/mobile/tests/car-tree.test.mjs`, `apps/mobile/tests/music-home.test.mjs`

**Interfaces:**
- Consumes: `RadioMixSheet` (Task 4), `radioRequest`, `RADIO_MOODS`, `api.genreFamilies`.
- Produces: car node ids `music:moodradio` (folder) with playable children `moodradio:<moodKey>` and
  `familyradio:<family>`; `tree.ts` play handling starts `radioRequest({ mood })` / `radioRequest({ families: [f] })`
  through the env's existing radio start hook.

Behaviour: `app/radio.tsx` with a `seed` param shows only the seed choices (this song / album / artist) and Start
radio at the top; without a seed it `router.replace`s to the music library (the only music library's
`/library/<id>`, else the Library tab). Now Playing's Radio chip opens `RadioMixSheet` (seeded with the current track)
instead of pushing `/radio`. Library tab: no Radio tile.

- [ ] **Step 1: Failing tests**: car tree — `getChildren('music:moodradio')` lists 7 mood items then one item per family
  from a stubbed `genreFamilies` (`[{family:'Rock',songs:40}]` → `familyradio:Rock`); playing `moodradio:party` calls
  the radio start with `mood: 'party'`; source checks — `libraries.tsx` has no `RadioTile`, `music.tsx` has no
  `router.push('/radio'`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4:** `npm test`, `npm run typecheck` — PASS.
- [ ] **Step 5: Commit** `"Phone: Radio lives in Music; car gets mood and genre radio"`.

## Part C — Downloads

### Task 6: Playlist track ids in one call (server)

**Files:** Modify `server/src/routes/music.ts` (or the playlists route file that holds `/playlists`), `shared/src/types.ts`
(+ sync). Test: `server/test/playlist-track-ids.test.ts` (new).

**Interfaces:**
- Produces: `GET /music/playlists/track-ids` → `PlaylistTrackIds[]`,
  `export interface PlaylistTrackIds { id: string; type: 'playlist'; title: string; trackIds: string[] }` — the
  person's own music playlists and their generated ones (Liked Songs included: it can be downloaded like any
  playlist), members in playlist order, only tracks they may access. One query.

- [ ] **Step 1: Failing tests**: two own playlists and one generated → three entries with ordered ids; another user's
  private playlist absent; a track in a library the user can't access absent from `trackIds`.
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS) + `npx tsc --noEmit`.
- [ ] **Step 5: Commit** `"Music: every playlist's track ids in one call"`.

### Task 7: Grouping downloads by library and rebuilding lists (pure)

**Files:** Modify `apps/mobile/src/utils/savedLists.ts`. Test: `apps/mobile/tests/downloaded-lists.test.mjs`.

**Interfaces:**
- Produces:
  - `export const OTHER_LIBRARY = '__other';`
  - `export function libraryGroups<R extends GroupableDownload & { item: { libraryId?: string | null } }>(records: R[], libraries: { id: string; name: string; type: string }[]): { id: string; name: string; type: string; records: R[] }[]`
    — one group per library that has records, in the order of `libraries`; records whose `libraryId` is missing or
    not in `libraries` go to a last group `{ id: OTHER_LIBRARY, name: '', type: 'other' }` (the screen names it).
  - `export function listsToRebuild(records: { id: string; state: string }[], candidates: { id: string; type: 'playlist' | 'album'; title: string; trackIds: string[] }[], known: DownloadedList[]): typeof candidates`
    — candidates not in `known` with at least 2 tracks, every track id present in `records` with state `done`,
    `queued` or `downloading`.
  - `export function showsOf<R extends { item: { type: string; grandparentId?: string | null; grandparentTitle?: string | null } }>(records: R[]): { showId: string; title: string; episodes: R[] }[]`
    — episodes grouped by show, shows in first-seen order.

- [ ] **Step 1: Failing tests**: `libraryGroups` orders by the libraries list, skips empty libraries, puts a record
  without `libraryId` and one with an unknown id in the other group (Review Focus 3); `listsToRebuild` — a playlist with
  all 3 songs done → rebuilt; one song `error` → not; one song missing → not; already known → not; a 1-track list →
  not; queued counts; `showsOf` groups two episodes of one show and one of another.
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS).
- [ ] **Step 5: Commit** `"Downloads: group by library, rebuild fully downloaded lists"`.

### Task 8: The Downloads screen

**Files:** Modify `apps/mobile/app/(tabs)/downloads.tsx`, `apps/mobile/src/api/client.ts`
(`playlistTrackIds()` → `GET /music/playlists/track-ids`), `apps/mobile/src/state/downloads.tsx` (store a looked-up
`libraryId` back on a record), locales. Test: source checks in `apps/mobile/tests/downloaded-lists.test.mjs`.

**Interfaces:**
- Consumes: Task 6 endpoint, Task 7 helpers, `rememberList`, `api.libraries()`, the existing item fetch.

Behaviour (spec §3): a chip row **All** + one chip per `libraryGroups` group (names from `api.libraries()`, Other =
`app.downloads.other`), hidden when there is only one group. Music groups: playlists, albums, songs (as today); a
playlist shows under every music chip and All. Video groups: one row per show (`showsOf`, opening its episodes), films
one row each. When online, once per screen visit: fetch `playlistTrackIds()` and, for albums with 2+ downloaded
songs, their `children`; `listsToRebuild` → `rememberList` each. Records without `libraryId`: fetch those items once
(online), write the `libraryId` back to the record. Offline: no fetches, groups from what is stored.

- [ ] **Step 1: Failing source checks**: downloads screen imports `libraryGroups`, `listsToRebuild`, `showsOf` and calls
  `rememberList`. **Step 2:** FAIL. **Step 3:** implement. **Step 4:** `npm test`, `npm run typecheck` — PASS.
- [ ] **Step 5: Commit** `"Phone: Downloads by library; old playlists show as playlists again"`.

## Part D — New releases and Newly added (server)

### Task 9: New releases (recently released) and Newly added (this week)

**Files:** Modify `server/src/services/music/madeForYou.ts` (`newOnServer`, new `newReleaseSongs`),
`server/src/services/music/fresh.ts` (export a release-window helper), `server/src/services/music/publish.ts`
(step + title), `server/src/services/items.ts` (`GENERATED_TITLE_KEYS`, `GENERATED_ORDER`),
`server/src/services/music/covers.ts` (colour), `shared/src/types.ts` (`GeneratedKind` adds `'new-releases-songs'`),
`shared/src/locales/*` (values below), then sync. Test: `server/test/made-for-you.test.ts`.

**Interfaces:**
- Produces:
  - `export function releasedWithin(date: string | null | undefined, year: number | null | undefined, now: number, days: number): boolean`
    in `fresh.ts` — full or month dates: released within `days` before `now` (a future date counts as today); a bare
    year: true only when it equals `now`'s year; nothing: false.
  - `export function newReleaseSongs(p: ListeningProfile, ctx: MadeForYouCtx): string[]` — allowed tracks with
    `releasedWithin(track.release_date ?? album.release_date, track.year ?? album.year, ctx.now, 90)`, carols only in
    season (as other lists), newest release first then artist weight then id; at most 100; `[]` when fewer than 5.
  - `newOnServer` — 7 days only (drop the 14/30 widening, `NEW_WINDOWS`); `[]` when fewer than 5.
  - Step `'new-releases-songs'` on Fridays (weekday 5) publishing kind `'new-releases-songs'`.
  - Locale values: `music.made.newOnServer` → en "Newly added", es "Añadidas recientemente", fr "Ajouts récents",
    it "Aggiunti di recente", ro "Adăugate recent"; new `music.made.newReleasesSongs` → "New releases" / "Novedades" /
    "Nouveautés" / "Nuove uscite" / "Lansări noi"; new `music.made.newReleasesToRequest` → "New releases to request" /
    "Novedades para pedir" / "Nouveautés à demander" / "Nuove uscite da richiedere" / "Lansări noi de cerut", used by the
    New releases card on phone (`components/MadeForYou.tsx`) and web (`web/src/components/NewReleases.tsx`,
    `MadeForYou.tsx`) instead of `music.made.newReleases`.

- [ ] **Step 1: Failing tests** in `made-for-you.test.ts` (fixed `now` = 2026-12-18T12:00Z):
  - `releasedWithin('2026-11-01', null, now, 90)` true; `('2026-08-01', …)` false; `('2027-01-10', …)` true (future =
    today); `(null, 2026, now, 90)` true; `(null, 2023, …)` false; `('2023', null, …)` false; `(null, null, …)` false;
    `('2026-10', null, now, 90)` true.
  - `newReleaseSongs`: 6 tracks released in Nov 2026 and 10 from 2023 added yesterday → exactly the 6, newest first;
    4 recent tracks → `[]`.
  - `newOnServer`: 6 tracks added 3 days ago and 30 added 20 days ago → only the 6; 3 added this week → `[]`.
  - The Friday run publishes `new-releases-songs`; an empty list leaves no visible playlist (made-for-you view).
- [ ] **Step 2–4:** run (FAIL), implement, run `made-for-you*.test.ts`, `new-releases.test.ts` (PASS), web and app
  tests that render the card (`npm test` in `web` and `apps/mobile`).
- [ ] **Step 5: Commit** `"Made for you: New releases is recently released songs; Newly added is this week"`.

## Part E — Genre and region mixes (server)

### Task 10: Artist country from MusicBrainz

**Files:** Create `server/src/services/music/artistCountry.ts`. Modify `server/src/services/music/publish.ts` (call it
in the weekly Monday pass, before the mixes). Test: `server/test/artist-country.test.ts` (new).

**Interfaces:**
- Produces:
  - `export function artistCountry(artistId: string): string | null` — stored ISO code (upper case) from
    `items.external_ids.country`, or null.
  - `export async function fillArtistCountries(limit: number): Promise<number>` — for up to `limit` artists with a
    `musicbrainzArtist` id and no `country` key yet (prefer artists with most tracks), `mbGet('/artist/<mbid>', {})`,
    store `external_ids.country` = `country` (or the `area`'s ISO 3166-1 code), or `''` when MusicBrainz has none (so
    it is not asked again); returns how many were stored. Stops at the first MusicBrainz failure.
  - Called with `limit = 200` per weekly pass.
- [ ] **Step 1: Failing tests** with `MEDIAMAX_MUSICBRAINZ_API_BASE` pointed at a local stub server (pattern of
  `new-releases.test.ts`): an artist whose MB record has `country: 'RO'` → `artistCountry` = `'RO'`; no country →
  `''` stored and not fetched again; a 503 → stops, returns the count so far, nothing thrown.
- [ ] **Step 2–4:** FAIL, implement, PASS.
- [ ] **Step 5: Commit** `"Music: artists' country from MusicBrainz"`.

### Task 11: Genre and region mixes

**Files:** Create `server/src/services/music/genreMixes.ts`. Modify `publish.ts` (Monday step `'genre-mixes'`),
`items.ts` (titles, order: after `new-on-server`), `covers.ts`, `shared/src/types.ts` (`GeneratedKind` adds
`` `genre-${string}` ``), locales (titles), sync. Test: `server/test/genre-mixes.test.ts` (new).

**Interfaces:**
- Consumes: `familiesOf` (Task 1), `TrackFeatures.families` (Task 2), `artistCountry` (Task 10), `flow`,
  `ListeningProfile`, `MadeForYouCtx`.
- Produces:
  - `export const SPECIAL_MIXES = ['latin', 'hip-hop', 'manele', 'romanian'] as const;`
  - `export function mixKey(family: Family): string` — slug: lower case, `&` → `and`, spaces → `-`
    (`'R&B & Soul'` → `'r-and-b-and-soul'`, `'Hip Hop'` → `'hip-hop'`).
  - `export function genreMixCandidates(ctx: MadeForYouCtx): Map<string, string[]>` — key → allowed track ids:
    `latin` = family Latin; `hip-hop` = family Hip Hop; `manele` = any genre name whose normalised text contains the
    word "manele"; `romanian` = artist country `RO`, or a genre name matching
    `/\b(romanian|romanesc|romaneasca|romanesti|manele)\b/` after normalising; plus `mixKey(f)` for every other family
    with 100+ library tracks.
  - `export function genreMix(p: ListeningProfile, ctx: MadeForYouCtx, ids: string[]): string[]` — 50 songs: at most
    17 (a third) from the person's liked/most-played of `ids`, the rest by taste then freshness, at most 3 per artist,
    songs played in the last 7 days only if needed to reach 50, ordered with `flow`; `[]` when `ids` has fewer than 30.
  - `export function genreMixes(p, ctx): { kind: `genre-${string}`; trackIds: string[] }[]` — non-empty mixes ordered
    by the person's genre weight of the mix, then size; the first 8 kept; the publish step empties stored
    `genre-*` kinds not in the new set.
  - Titles: `music.made.genreMix` = "{name} Mix" (es "Mix de {name}", fr "Mix {name}", it "Mix {name}", ro "Mix
    {name}"); names: Latin → `music.made.genre.latin` "Latino", `hip-hop` "Hip Hop & Rap", `manele` "Manele",
    `romanian` "Romanian" (es "Rumano", fr "Roumain", it "Rumeno", ro "Românesc"); other families by their family name.
    `generatedTitle` returns `{ titleKey: 'music.made.genreMix', titleVars: { name } }`.
- [ ] **Step 1: Failing tests**: candidates — a track tagged "manele" by an RO artist is in `manele` and `romanian`; a
  "reggaeton" track in `latin`; an RO artist's untagged song in `romanian`; Rock with 120 tracks gets `rock`, Jazz with
  40 doesn't. `genreMix`: 100 candidates → 50, no artist more than 3, liked songs at most 17; 25 candidates → `[]`.
  `genreMixes`: 10 qualifying mixes → 8, the person's top genre first. Publishing twice with a mix gone removes that
  playlist.
- [ ] **Step 2–4:** FAIL, implement, PASS (plus `made-for-you-task.test.ts`).
- [ ] **Step 5: Commit** `"Made for you: genre and region mixes (Latino, Hip Hop & Rap, Manele, Romanian …)"`.

## Part F — Charts

### Task 12: Fetch and match charts (server, once per server)

**Files:** Create `server/src/services/music/charts.ts`. Modify `server/src/services/metadata/http.ts` (`BASES.appleCharts =
'https://rss.applemarketingtools.com'`, `ENV.appleCharts = 'MEDIAMAX_APPLECHARTS_API_BASE'`, rate entry like deezer;
Deezer base exists), `server/src/db.ts` (migration: table `music_charts(key TEXT PRIMARY KEY, title TEXT NOT NULL,
fetched_at TEXT NOT NULL, entries TEXT NOT NULL)`), `server/src/services/music/settings.ts` + `MusicSettings`
(`charts: { countries: string[] }`, default `['us','gb','ro']`, max 6, each `/^[a-z]{2}$/`), sync.
Test: `server/test/charts.test.ts` (new).

**Interfaces:**
- Produces:
  - `export interface ChartEntry { rank: number; title: string; artist: string; album: string | null; coverUrl: string | null; itemId: string | null; releaseGroup: string | null }` (shared, as `ChartEntry`).
  - `export function chartKeys(settings = getMusicSettings()): string[]` → `['us','gb','ro','world']` style keys
    (countries then `'world'`).
  - `export function chartTitle(key: string): { titleKey: string; titleVars?: Record<string, string> }` — `world` →
    `music.made.topWorldwide`; a country → `music.made.topCountry` with `{ country }` = `Intl.DisplayNames` region
    name in the reader's language at display time (server stores the code).
  - `export async function refreshCharts(): Promise<void>` — per key: fetch (Apple
    `/api/v2/<cc>/music/most-played/100/songs.json`, Deezer `/chart/0/tracks?limit=100`), map to entries, match each
    with `matchTrack(LibraryIndex.build(<a user with access to every music library>), …)` (status `matched` → itemId;
    `check`/`missing` → null), look up `releaseGroup` for unmatched entries through `mbGet('/recording', { query })`
    (artist + title, best result's first release group), store the row. A failed or empty fetch keeps the stored row.
  - `export function storedChart(key: string): { title: string; fetchedAt: string; entries: ChartEntry[] } | null`.
  - Locale: `music.made.topWorldwide` "Top Worldwide" (es "Top mundial", fr "Top mondial", it "Top mondiale", ro "Top
    mondial"); `music.made.topCountry` "Top 100 {country}" (all five: "Top 100 {country}").
- [ ] **Step 1: Failing tests** with local stub servers for both sources and MusicBrainz:
  - Apple feed of 3 songs, 2 in the library → entries ranked 1–3, two with `itemId`, the third with `releaseGroup`.
  - Deezer chart mapped to key `world`.
  - `source failure keeps the previous chart` (Review Focus 5): stored chart, then the stub answers 500, HTML, and `{
    "feed": { "results": [] } }` in turn → `storedChart` unchanged each time.
  - Settings: `countries: ['US','xx1','de','fr','es','it','nl','se']` → stored `['us','de','fr','es','it','nl']`
    (lower-cased, invalid dropped, at most 6).
- [ ] **Step 2–4:** FAIL, implement, PASS.
- [ ] **Step 5: Commit** `"Music: weekly charts matched to the library"`.

### Task 13: Chart playlists per person and the missing list (server)

**Files:** Modify `publish.ts` (Friday step `'charts'`: `refreshCharts()` once in the run, then per person),
`items.ts` (titles, order after genre mixes), `covers.ts`, `shared/src/types.ts` (`GeneratedKind` adds
`` `chart-${string}` ``; `ChartMissingResponse`), `server/src/routes/music.ts`, sync.
Test: `server/test/charts.test.ts`.

**Interfaces:**
- Consumes: Task 12.
- Produces:
  - Per person and key: publish kind `` `chart-${key}` `` with the matched `itemId`s they may access, chart order;
    `[]` (hidden) when fewer than 10. Keys removed from settings: their playlists emptied.
  - `GET /music/charts/:playlistId/missing` → `export interface ChartMissingResponse { entries: (ChartEntry & { request: { status: 'none' | 'requested' | 'available'; canRequest: boolean } })[] }`
    — only for the caller's own `chart-*` playlist (else 404); unmatched entries plus matched ones the caller may not
    access; `canRequest` = the caller's request permission for music (`requestLevel`) and a `releaseGroup`; status from
    the existing request store (`findAvailable`, existing requests by `externalId` = release group).
  - Requesting reuses `POST /requests` with `{ mediaType: 'album', tmdbId: releaseGroup, externalId: releaseGroup, title, subtitle: artist }`
    (no new request route).
- [ ] **Step 1: Failing tests**: two users, one without access to a library holding chart song 2 → their chart
  playlist lacks it and their missing list has it with `canRequest` per permission; 9 matched → no playlist; the
  missing route 404s for another user's playlist; a requested release group shows `requested`.
- [ ] **Step 2–4:** FAIL, implement, PASS (+ `made-for-you-task.test.ts`).
- [ ] **Step 5: Commit** `"Made for you: chart playlists and what is missing from them"`.

### Task 14: Missing list on phone and web; chart countries in admin

**Files:**
- Phone: `apps/mobile/src/screens/detail/MusicDetail.tsx` (`TrackListDetail`: under a `chart-*` playlist's tracks),
  new `apps/mobile/src/components/ChartMissing.tsx`, `src/api/client.ts` (`chartMissing(id)`), locales.
- Web: `web/src/pages/ItemDetail.tsx` (same place for `chart-*` playlists), new `web/src/components/ChartMissing.tsx`,
  `web/src/api/endpoints.ts`, `web/src/admin/MusicIdentification.tsx` (a "Charts" field: country codes, up to 6).
- Tests: `apps/mobile/tests/made-for-you.test.mjs`, a web test next to `NewReleases` tests.

**Interfaces:**
- Consumes: `GET /music/charts/:id/missing`, `POST /requests`.
- Behaviour: heading "Missing from this chart" (`music.made.chartMissing`; es "Lo que falta de esta lista", fr "Absents
  de ce classement", it "Mancanti da questa classifica", ro "Lipsesc din acest top"); one row per entry (rank, cover,
  title, artist) with Request (or its status) when `canRequest`; **Request all** requests every `none` entry with a
  release group, one release group once; rows without `canRequest` show no buttons. Hidden when the list is empty.
- [ ] **Step 1: Failing tests**: phone — a pure `chartRequests(entries)` (in `ChartMissing.tsx` or a small util)
  returns each release group once, skipping `requested`/`available`/no group; web — renders rows and calls the request
  endpoint once per release group on Request all.
- [ ] **Step 2–4:** FAIL, implement, PASS (`npm test` + typecheck/tsc in both).
- [ ] **Step 5: Commit** `"Charts: request what's missing, on phone and web; choose chart countries"`.

### Task 15: Docs

**Files:** `CODEMAP.md` (music home, families, downloads grouping, new generated kinds, charts),
`docs/decisions.md` (one entry: Home in the music library, one-tap radio, charts by country not Billboard),
`apps/mobile/README.md` if it lists screens, server help pages under `server/help/` that describe Made for you or
Radio (search for "New on" and "Radio").
- [ ] **Step 1:** update the docs; **Step 2:** run the help/docs tests (`cd server && node --import tsx --import
  ./test/setup.ts --test test/help*.test.ts`) — PASS. **Step 3: Commit** `"Docs: music home, downloads, new Made for you lists"`.
