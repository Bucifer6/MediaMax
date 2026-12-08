# Music recognition, stage 1a (the picker) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Radio, Endless, Play as mix and Your DJ stay in the same kind of music, and Christmas songs play only when asked for, using only data the server already has.

**Architecture:** A canonical genre vocabulary (styles grouped into families) and a Christmas flag are added to the in-memory feature map. A new similarity module builds "style profiles" from tracks and narrows candidates through a widening ladder (style → family → related families → all). `buildMix` and `orderTracks` choose similarity first, then beat-matching among the most similar. Your DJ keeps a session profile, and Made for you gets a seasonal Christmas mix. No outside services or AI.

**Tech Stack:** TypeScript (Node, Fastify, better-sqlite3-style `db` wrapper), `node:test` + `node:assert/strict`, React (web), React Native (app).

**Spec:** `docs/superpowers/specs/2026-12-08-music-recognition-design.md` (stage 1a sections, Christmas music, Your DJ). Read it before starting.

## Global Constraints

- No outbound network requests and no AI calls anywhere in stage 1a.
- No native addons; no new npm dependencies.
- Displayed genres (`items.genres`) are never rewritten; the vocabulary is used only for picking.
- Media files are never written to.
- Older phone/TV apps must keep working: every new request field is optional, and a missing `mode` means `'radio'`.
- Christmas season: 1 December – 6 January inclusive, server local time.
- A radio never returns nothing just because of style or Christmas filtering; the ladder ends at "all".
- User-facing strings go in `shared/src/locales/{en,ro,es,fr,it}.ts`, then `npm run sync-types` copies them (and `shared/src/types.ts`) to server, web and app. Your DJ segment titles and reasons stay English, as today.
- Server tests: `cd server && node --disable-warning=ExperimentalWarning --import tsx --import ./test/setup.ts --test --test-timeout=120000 test/<file>.test.ts`. Run the whole suite with `npm test` before the final commit, excluding `livetv-followups.test.ts` on Windows (docs/lessons.md L1).
- Commit after each task on branch `claude/determined-albattani-bzc5yk`, ending messages with the session's attribution lines.

## Review Focus

1. **Libraries with mostly untagged tracks** (no track or album genres): radio must still play, falling back to sound similarity. Expected: the ladder goes straight to "all" and sound decides. *Test:* Task 4 "untagged library still plays coherent sound".
2. **A play-rules preset or genre filter that excludes the anchor's style.** Expected: the radio plays within the rules and widens the ladder; it never errors. *Test:* Task 4 "rules exclude the anchor style".
3. **A seed album that is half Christmas, half not**, e.g. a pop album with one carol. Expected: the album is not Christmas, and the carol alone is. Starting radio from the carol plays Christmas; starting from the album does not. *Test:* Task 2 "one carol on an ordinary album".
4. **Existing Your DJ behaviour on small libraries** (`your-dj.test.ts`: 60 tracks, 3 genres). Expected: sessions still open, switch still changes something, and requests still work. Filtering must not empty segments; the existing tests must pass unchanged except where this plan says otherwise. *Test:* Task 6 runs `your-dj.test.ts`.
5. **The Christmas season boundary across midnight and New Year**, on 30 Nov 23:59, 1 Dec 00:00, 6 Jan 23:59 and 7 Jan 00:00. Expected: in season from 1 Dec to 6 Jan inclusive. *Test:* Task 2 "season boundaries".

---

## File Structure

| File | Responsibility |
|---|---|
| `server/src/services/music/genres.ts` (new) | Canonical vocabulary: raw tag → style + family, related families, Christmas tags |
| `server/src/services/music/occasion.ts` (new) | Christmas recognition from titles/genres, album rule, season dates |
| `server/src/services/music/similarity.ts` (new) | Style profiles, style similarity, ladder levels, narrowing |
| `server/src/services/music/featureMap.ts` | Adds styles, family, Christmas flag per track |
| `server/src/db.ts` | Migration: `items.occasion` |
| `server/src/services/items.ts` | `occasion` in `rowToItem` and `updateItem`; track "more like this" |
| `server/src/services/dj/mix.ts` | Anchor, mode, ladder, two-step pick, unanalysed fix, Christmas gating, style runs |
| `server/src/routes/dj.ts` | Echo `anchorIds` in `request` |
| `server/src/services/dj/session.ts` | Your DJ session profile |
| `server/src/services/dj/ai.ts` | Christmas words → `occasion: 'christmas'` |
| `server/src/services/music/madeForYou.ts`, `publish.ts` | Christmas exclusion, Christmas mix |
| `server/src/routes/subsonic.ts` | `getSimilarSongs`, `getSimilarSongs2` |
| `shared/src/types.ts`, `shared/src/locales/*.ts` | New fields, kind, strings |
| `web/src/player/music.tsx`, `apps/mobile/src/state/music.tsx` | Send `mode` / `anchorIds` |
| `web/src/components/ItemModals.tsx` | Christmas override field |
| `server/scripts/music-eval.ts` (new) | Before/after evaluation on a copy of a real database |
| `server/test/music-recognition.test.ts` (new) | Fixture library and all new behaviour tests |

---

### Task 1: Genre vocabulary

**Files:**
- Create: `server/src/services/music/genres.ts`
- Test: `server/test/music-recognition.test.ts` (create; first section)

**Interfaces:**
- Produces:
  ```ts
  export type Family = 'Rock' | 'Metal' | 'Punk' | 'Pop' | 'Electronic' | 'Hip Hop' | 'R&B & Soul' | 'Funk & Disco' | 'Jazz'
    | 'Blues' | 'Classical' | 'Country' | 'Folk' | 'Reggae' | 'Latin' | 'World' | 'Soundtrack' | 'Easy Listening'
    | 'Children' | 'Religious' | 'Spoken Word';
  export interface StyleInfo { style: string; family: Family | null }   // style is the canonical display name
  export function resolveStyle(raw: string): StyleInfo;
  export const RELATED_FAMILIES: Record<Family, Family[]>;              // symmetric
  export function familyRelation(a: Family | null, b: Family | null): 'same' | 'related' | 'none';
  export function isChristmasTag(raw: string): boolean;
  ```

- [ ] **Step 1: Write the failing tests** in a new `server/test/music-recognition.test.ts` (header comment, imports via `await import('../src/services/music/genres.ts')`):

```ts
test('vocabulary: aliases resolve to one style and family', () => {
  for (const raw of ['dnb', 'Drum & Bass', "Drum 'n' Bass", 'drum and bass', 'Drum n Bass'])
    assert.deepEqual(resolveStyle(raw), { style: 'Drum and Bass', family: 'Electronic' });
  assert.deepEqual(resolveStyle('Deep House'), { style: 'Deep House', family: 'Electronic' });
  assert.deepEqual(resolveStyle('Hard Rock'), { style: 'Hard Rock', family: 'Rock' });
  assert.deepEqual(resolveStyle('Rock'), { style: 'Rock', family: 'Rock' });
  assert.deepEqual(resolveStyle('Hip-Hop'), { style: 'Hip Hop', family: 'Hip Hop' });
  assert.deepEqual(resolveStyle('Muzică populară'), { style: 'Muzică populară', family: null }); // unknown: kept, no family
  assert.equal(resolveStyle('  ROCK ').style, 'Rock');
});
test('vocabulary: related families are symmetric and never self', () => {
  for (const [f, rel] of Object.entries(RELATED_FAMILIES)) for (const r of rel) {
    assert.notEqual(r, f);
    assert.ok(RELATED_FAMILIES[r].includes(f as Family), `${f} ↔ ${r}`);
  }
  assert.equal(familyRelation('Rock', 'Rock'), 'same');
  assert.equal(familyRelation('Rock', 'Metal'), 'related');
  assert.equal(familyRelation('Rock', 'Electronic'), 'none');
  assert.equal(familyRelation(null, 'Rock'), 'none');
});
test('vocabulary: Christmas tags in five languages', () => {
  for (const t of ['Christmas', 'Xmas', 'Holiday', 'Christmas Music', 'Noël', 'Navidad', 'Natale', 'Crăciun', 'Weihnachten', 'colinde'])
    assert.ok(isChristmasTag(t), t);
  for (const t of ['Rock', 'Holiday House', 'Christian']) assert.ok(!isChristmasTag(t), t);
});
```

- [ ] **Step 2: Run them and check they fail.** Run: the single-file test command on `test/music-recognition.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement `genres.ts`.** Matching is on a normalised key (lower-case, NFKD with diacritics removed, `&`/`'n'`/` n `/`-`/`_` folded to `and`/space, whitespace collapsed). Hold one table of `style → family` plus an alias table. Cover at least the common styles of each family; the full contents are the builder's call (spec). `RELATED_FAMILIES` must include Rock↔Metal, Rock↔Punk, Rock↔Blues, Rock↔Folk, Pop↔Electronic, Pop↔R&B & Soul, R&B & Soul↔Hip Hop, R&B & Soul↔Funk & Disco, Funk & Disco↔Electronic, Jazz↔Blues, Jazz↔R&B & Soul, Folk↔Country, Latin↔World, Reggae↔World, Classical↔Soundtrack, Easy Listening↔Jazz. `isChristmasTag` matches whole normalised tags or tags containing the words christmas/xmas/noel/navidad/natale/craciun/weihnacht/colind, or exactly `holiday`/`holidays`/`holiday music`. It does not match "Holiday House".

- [ ] **Step 4: Run the tests and check they pass.**

- [ ] **Step 5: Commit** with the message `Music: a canonical genre vocabulary (styles, families, Christmas tags)`.

---

### Task 2: Christmas recognition, the `occasion` override and new feature-map fields

**Files:**
- Create: `server/src/services/music/occasion.ts`
- Modify: `server/src/db.ts` (append a migration to `MIGRATIONS`), `server/src/services/music/featureMap.ts`, `server/src/services/items.ts` (`rowToItem`, `updateItem`), `shared/src/types.ts` (`Item`, `UpdateItemRequest`)
- Test: `server/test/music-recognition.test.ts`

**Interfaces:**
- Consumes: `resolveStyle`, `isChristmasTag` (Task 1).
- Produces:
  ```ts
  // occasion.ts
  export type OccasionOverride = 'christmas' | 'none' | null;
  export function christmasByText(x: { title?: string | null; albumTitle?: string | null; genres: string[] }): boolean;
  export function inChristmasSeason(now: Date): boolean;
  // featureMap.ts — TrackFeatures gains:
  styles: number[];          // interned canonical style ids (resolveStyle of the track's genres, else its album's)
  family: Family | null;     // family of the first style that has one
  christmas: boolean;        // final flag after overrides and the album rule
  // FeatureMap gains:
  styleName(id: number): string;
  styleFamily(id: number): Family | null;
  styleId(name: string): number | undefined;
  // shared types
  Item.occasion?: 'christmas' | 'none' | null;            // albums and tracks only
  UpdateItemRequest.occasion?: 'christmas' | 'none' | null;
  ```

- [ ] **Step 1: Write the failing tests.** Add a fixture section to `music-recognition.test.ts` that later tasks reuse. Use helper `track(id, artist, album, genre, opts)`, written in the same style as `made-for-you.test.ts`. It inserts artist, album, track, media and (unless `opts.unanalysed`) `track_analysis` with `bpm`, `camelot`, `energy` and a 4-d `timbre` from a per-genre base vector plus small variation. The library:
  - Rock: 3 artists × 2 albums × 10 tracks, bpm 120, camelot `8B`, energy 0.6. Album titles are "Rock Album …".
  - House: 3 × 2 × 10, bpm 122, camelot `8B`, energy 0.65. The House timbre base is far from Rock's. 10 of the House tracks are `unanalysed`.
  - Drum and Bass (genre tag `dnb`): 2 × 1 × 15, bpm 174.
  - Jazz: 2 × 1 × 10, bpm 95.
  - Christmas: album "A Very Merry Christmas" with album genre `Pop`, 1 artist × 2 albums × 10 tracks, titles such as "Jingle Bells", "Silent Night" and "Track n", **unanalysed**.
  - Ordinary pop album "Summer Hits" (genre `Pop`, 9 tracks), with one track titled "Last Christmas" and one track tagged `Holiday`.
  - A track on a rock album with title "Christmas Island Blues" whose occasion is overridden to `'none'`.

```ts
test('Christmas: album rule, single carols, overrides', () => {
  const m = getFeatureMap();
  assert.ok(m.byId('xmas-al0-t3')!.christmas);                       // album title says Christmas
  assert.ok(m.byId('pop-summer-last-christmas')!.christmas);          // title alone
  assert.ok(m.byId('pop-summer-holiday-tag')!.christmas);             // genre tag alone
  assert.ok(!m.byId('pop-summer-t0')!.christmas);                     // one carol on an ordinary album: album stays ordinary
  assert.ok(!m.byId('rock-xmas-island')!.christmas);                  // override 'none' wins
});
test('Christmas: an override on the album applies to its tracks; a track override beats the album', async () => {
  updateItem('rock0-al0', { occasion: 'christmas' });
  updateItem('rock0-al0-t1', { occasion: 'none' });
  const m = getFeatureMap();
  assert.ok(m.byId('rock0-al0-t0')!.christmas);
  assert.ok(!m.byId('rock0-al0-t1')!.christmas);
  updateItem('rock0-al0', { occasion: null }); updateItem('rock0-al0-t1', { occasion: null });
  assert.ok(!getFeatureMap().byId('rock0-al0-t0')!.christmas);
  assert.throws(() => updateItem('rock0-al0', { occasion: 'easter' as never }), /occasion/);
});
test('Christmas: season boundaries (local time)', () => {
  assert.equal(inChristmasSeason(new Date(2026, 10, 30, 23, 59)), false);
  assert.equal(inChristmasSeason(new Date(2026, 11, 1, 0, 0)), true);
  assert.equal(inChristmasSeason(new Date(2027, 0, 6, 23, 59)), true);
  assert.equal(inChristmasSeason(new Date(2027, 0, 7, 0, 0)), false);
});
test('feature map: styles and families resolved through the vocabulary', () => {
  const t = getFeatureMap().byId('dnb0-al0-t0')!;
  assert.deepEqual(t.styles.map((s) => getFeatureMap().styleName(s)), ['Drum and Bass']);
  assert.equal(t.family, 'Electronic');
});
```

- [ ] **Step 2: Run the tests and check they fail** (no `christmas` field, no `occasion` column).

- [ ] **Step 3: Migration.** Append to `MIGRATIONS` in `server/src/db.ts`, with the comment `/* Music: occasion override per album/track (NULL auto, 'christmas', 'none'); see music/occasion.ts. */` and the SQL `ALTER TABLE items ADD COLUMN occasion TEXT;`.

- [ ] **Step 4: Implement `occasion.ts`.**
  - `christmasByText` is true when any genre `isChristmasTag`, or a title or album title matches the curated keyword list as whole words, case- and diacritic-insensitive. The list: christmas, xmas, noël, navidad, natale, crăciun, weihnacht, jingle bell, silent night, holy night, santa claus, feliz navidad, deck the halls, white christmas, little drummer boy, o tannenbaum, rudolph, sleigh ride, colind.
  - `inChristmasSeason` uses local month and day.

- [ ] **Step 5: Feature map.**
  - Extend `SQL` with `i.title, al.title album_title, i.occasion, al.occasion album_occasion`.
  - In `toFeatures`, intern styles from `resolveStyle` of the same names used for `genres`.
  - Set a provisional `christmas` from the track's own override, else `christmasByText({ title, genres: own track genres })`.
  - Add a private `applyAlbumOccasions(albumIds?: Set<string>)`, called at the end of `rebuild()` (all albums) and `reload()` (albums of the reloaded ids). An album is Christmas when its override is `'christmas'`, or (override not `'none'`) its title or album genres pass `christmasByText`, or at least half its tracks are Christmas by their own signals. Then every track without its own override takes the album's verdict OR its own signal. A track override always wins.
  - The album's override and title come from the rows; keep a per-album record `{ override, byText, tracks: idx[] }` in the map.

- [ ] **Step 6: Items.**
  - `rowToItem` sets `occasion` for `album` and `track` rows (`r.occasion ?? null`).
  - `updateItem` accepts `occasion` (`'christmas' | 'none' | null`). Anything else gives `badRequest('occasion must be christmas, none or null')`. It is not added to `lockedFields`, and it uses the existing feature-map invalidation (`refreshFeatureMap()` for albums, `invalidateFeatures([id])` for tracks).
  - Add the fields to `shared/src/types.ts` with doc comments and run `npm run sync-types`.

- [ ] **Step 7: Run the tests and check they pass;** also run `feature-map.test.ts` and `made-for-you.test.ts`. Expected: all PASS.

- [ ] **Step 8: Commit** with the message `Music: recognise Christmas songs (titles, tags, album rule, admin override) in the feature map`.

---

### Task 3: Style profiles and the widening ladder

**Files:**
- Create: `server/src/services/music/similarity.ts`
- Test: `server/test/music-recognition.test.ts`

**Interfaces:**
- Consumes: `FeatureMap`, `TrackFeatures.styles/family/christmas`, `familyRelation`, `RELATED_FAMILIES`.
- Produces:
  ```ts
  export interface StyleProfile {
    styles: Map<number, number>;        // style id → weight, sums to 1 (empty = unknown)
    families: Map<Family, number>;      // sums to 1
    z: Float64Array | null;             // unit-length sound centroid, in the caller's z-space
    christmas: number;                  // share of Christmas tracks 0–1
    artistIds: Set<string>;
  }
  export const EMPTY_PROFILE: StyleProfile;
  export function profileOf(map: FeatureMap, ids: string[], zOf?: (id: string) => Float64Array | undefined): StyleProfile;
  export function blendProfiles(a: StyleProfile, b: StyleProfile, wA: number): StyleProfile;
  export function topFamily(p: StyleProfile): Family | null;
  export function styleSimilarity(map: FeatureMap, p: StyleProfile, t: TrackFeatures): number;   // 0–1
  export type LadderLevel = 0 | 1 | 2 | 3;   // 0 shares a style, 1 same family, 2 related family, 3 anything
  export function ladderLevel(map: FeatureMap, p: StyleProfile, t: TrackFeatures): LadderLevel;
  export function ladderMin(total: number): number;   // max(8, min(50, round(total * 0.05)))
  export function narrowByLadder<T>(items: T[], levelOf: (x: T) => LadderLevel, min: number): { items: T[]; level: LadderLevel };
  ```

- [ ] **Step 1: Write the failing tests.**

```ts
test('similarity: style beats family beats related beats nothing', () => {
  const m = getFeatureMap();
  const p = profileOf(m, ['rock0-al0-t0']);
  const sameStyle = styleSimilarity(m, p, m.byId('rock1-al0-t0')!);
  const dnb = styleSimilarity(m, p, m.byId('dnb0-al0-t0')!);
  assert.ok(sameStyle > 0.9 && dnb === 0);
  assert.equal(ladderLevel(m, p, m.byId('rock1-al0-t0')!), 0);
  assert.equal(ladderLevel(m, p, m.byId('house0-al0-t0')!), 3);
  assert.equal(topFamily(p), 'Rock');
});
test('similarity: an empty profile puts everything on level 3 with similarity 0.5', () => {
  const m = getFeatureMap();
  assert.equal(ladderLevel(m, EMPTY_PROFILE, m.byId('rock0-al0-t0')!), 3);
  assert.equal(styleSimilarity(m, EMPTY_PROFILE, m.byId('rock0-al0-t0')!), 0.5);
});
test('ladder: narrows to the closest level with enough items, else widens', () => {
  const lv = (x: { l: LadderLevel }) => x.l;
  const items = [...Array(3)].map(() => ({ l: 0 as LadderLevel })).concat([...Array(10)].map(() => ({ l: 1 as LadderLevel })), [{ l: 3 as LadderLevel }]);
  assert.equal(narrowByLadder(items, lv, 8).level, 1);
  assert.equal(narrowByLadder(items, lv, 8).items.length, 13);      // levels ≤ 1
  assert.equal(narrowByLadder(items, lv, 50).level, 3);
  assert.equal(ladderMin(100), 8); assert.equal(ladderMin(2000), 50); assert.equal(ladderMin(400), 20);
});
test('profiles: blending keeps weights normalised; Christmas share', () => {
  const m = getFeatureMap();
  const b = blendProfiles(profileOf(m, ['rock0-al0-t0']), profileOf(m, ['jazz0-al0-t0']), 0.6);
  assert.ok(Math.abs([...b.families.values()].reduce((s, x) => s + x, 0) - 1) < 1e-9);
  assert.ok(b.families.get('Rock')! > b.families.get('Jazz')!);
  assert.equal(profileOf(m, ['xmas-al0-t0', 'xmas-al0-t1']).christmas, 1);
});
```

- [ ] **Step 2: Run the tests and check they fail.**

- [ ] **Step 3: Implement `similarity.ts`.**
  - `styleSimilarity` returns 0.5 for an empty profile or a track with no styles. Otherwise it is `min(1, Σ over track styles of (p.styles[s]·1.0 + p.families[family(s)]·0.5 + Σ related families' weight·0.2))`, normalised by the number of track styles.
  - `ladderLevel` returns 3 when the profile is empty or the track has no styles.
  - `narrowByLadder` returns items with level ≤ L for the smallest L whose count ≥ `min`, else all with level 3.

- [ ] **Step 4: Run the tests and check they pass.**

- [ ] **Step 5: Commit** with the message `Music: style profiles, style similarity and the widening ladder`.

---

### Task 4: Similarity-first radio and Endless (`buildMix`)

**Files:**
- Modify: `server/src/services/dj/mix.ts`, `server/src/routes/dj.ts`, `shared/src/types.ts` (`DjMixRequest`, `DjMix`)
- Test: `server/test/music-recognition.test.ts`

**Interfaces:**
- Consumes: Tasks 2–3.
- Produces:
  ```ts
  // shared/src/types.ts, DjMixRequest gains:
  mode?: 'radio' | 'mix';          // default 'radio'
  anchorIds?: string[];            // up to 50; what the mix should stay close to
  occasion?: 'christmas';          // asked for Christmas music
  // DjMix gains:
  anchorIds?: string[];            // the resolved anchor (the route copies it into `request.anchorIds`)
  // mix.ts exports (for tests and later tasks):
  export const MIX_TOP_K = 40, CHRISTMAS_MIN = 15, ANCHOR_WEIGHT = 0.6;
  export function similarityScore(ctx: ScoreCtx, p: StyleProfile, c: Cand, prev: Cand | null): number;
  export function mixability(ctx: ScoreCtx, prev: Cand | null, c: Cand, target: number): number | null; // null = a side unanalysed
  // Cand gains: styles: number[]; christmas: boolean;
  ```

- [ ] **Step 1: Write the failing tests.** Use `buildMix(user, req)` directly with a `createUser` viewer, plus one route test.

```ts
const fam = (id: string) => getFeatureMap().byId(id)!.family;
const ids = (mix: DjMix) => mix.tracks.map((t) => t.item.id);
test('radio from a rock song stays rock, even though house matches its key and tempo', () => {
  const mix = buildMix(viewer, { seedItemId: 'rock0-al0-t0', count: 20 });
  assert.ok(ids(mix).filter((id) => fam(id) === 'Rock').length >= 18, ids(mix).join());
});
test('unanalysed tracks get no free pass', () => {
  const mix = buildMix(viewer, { seedItemId: 'rock0-al0-t0', count: 20, mode: 'mix' });
  assert.ok(!ids(mix).some((id) => fam(id) === 'Electronic'));
  assert.ok(!ids(mix).some((id) => getFeatureMap().byId(id)!.christmas));
});
test('top-ups keep the anchor: explicit anchorIds, and history[0] for older apps', () => {
  const drift = ['rock0-al0-t0', 'rock0-al0-t1', 'jazz0-al0-t0', 'jazz0-al0-t1', 'jazz0-al0-t2'];
  for (const req of [{ anchorIds: ['rock0-al0-t0'], history: drift.slice(1) }, { history: drift }]) {
    const mix = buildMix(viewer, { ...req, count: 10 });
    assert.ok(ids(mix).filter((id) => fam(id) === 'Rock').length >= 8, JSON.stringify(req));
  }
});
test('mix mode beat-matches inside the similar group', () => {
  const mix = buildMix(viewer, { seedItemId: 'dnb0-al0-t0', count: 10, mode: 'mix' });
  assert.ok(ids(mix).every((id) => fam(id) === 'Electronic' && getFeatureMap().byId(id)!.styles.length));
  assert.ok(ids(mix).filter((id) => id.startsWith('dnb')).length >= 9);
});
test('Christmas: never in ordinary radio; a carol seed or occasion gives Christmas', () => {
  const rock = buildMix(viewer, { seedItemId: 'rock0-al0-t0', count: 100 });
  assert.ok(!ids(rock).some((id) => getFeatureMap().byId(id)!.christmas));
  for (const req of [{ seedItemId: 'xmas-al0-t0' }, { occasion: 'christmas' as const }]) {
    const x = buildMix(viewer, { ...req, count: 15 });
    assert.ok(ids(x).every((id) => getFeatureMap().byId(id)!.christmas), JSON.stringify(req));
  }
  const pop = buildMix(viewer, { seedItemId: 'pop-summer', count: 20 });            // album with one carol
  assert.ok(!ids(pop).some((id) => getFeatureMap().byId(id)!.christmas && id !== 'pop-summer-last-christmas'));
});
test('a genre filter of "Xmas" means Christmas music', () => {
  const x = buildMix(viewer, { genres: ['Xmas'], count: 10 });
  assert.ok(ids(x).length === 10 && ids(x).every((id) => getFeatureMap().byId(id)!.christmas));
});
test('rules exclude the anchor style: plays within the rules, no error', () => {
  const mix = buildMix(viewer, { seedItemId: 'rock0-al0-t0', count: 10, genres: ['Jazz'] });
  assert.ok(ids(mix).every((id) => fam(id) === 'Jazz' || id === 'rock0-al0-t0'));
});
test('untagged library still plays coherent sound', () => { /* separate libraryId 'mr-untagged' of 20 tracks, no genres, two timbre clusters; radio from cluster A: ≥ 8 of 10 from A */ });
test('tiny mixed library: radio still plays', () => { /* libraryId 'mr-tiny', 5 tracks of 5 families: count 4 returns 4 */ });
test('POST /dj/mix echoes the anchor in request.anchorIds', async () => {
  const r = await post('/dj/mix', V, { seedItemId: 'rock0-al0-t0', count: 5 });
  assert.deepEqual(r.json().request.anchorIds, ['rock0-al0-t0']);
});
```
(The two library-specific tests insert their own small libraries in the test body and pass `libraryId`; write their assertions exactly as described in the comments.)

- [ ] **Step 2: Run the tests and check they fail** (expect the rock, unanalysed and Christmas tests to fail on today's scorer).

- [ ] **Step 3: Implement the changes in `mix.ts`.**
  - `toCand` copies `styles` and `christmas`.
  - **Anchor:** add `resolveAnchor(user, req, cands, byId): string[]`, which returns the first of these that applies:
    1. `req.anchorIds` (≤ 50, visible ones);
    2. the seed's tracks (the `resolveSeed` pool; for a track seed, just it);
    3. `[]` when `req.genres` or `req.occasion` is set;
    4. `[history[0]]` when there is history;
    5. `[]`.
  - Build `anchorP = profileOf(map, anchor, zOf)` once. At each step, use `p = blendProfiles(anchorP, profileOf(map, last 3 played/added, zOf), ANCHOR_WEIGHT)`, or the recent profile alone when `anchorP` is empty.
  - **Christmas:**
    - A requested genre that `isChristmasTag` is removed from `req.genres` before `candidatesFor` and sets `req.occasion = 'christmas'` instead. A play rule or request for "Xmas" must work even when no library genre is called that.
    - `allowChristmas = req.occasion === 'christmas' || anchorP.christmas >= 0.5`.
    - Without it, drop Christmas candidates, except a seed track itself.
    - With `occasion` or `anchorP.christmas >= 0.5`, keep only Christmas candidates while ≥ `CHRISTMAS_MIN` unused remain; otherwise Christmas candidates get +0.5.
  - **Each step:**
    1. Unused candidates are narrowed with `narrowByLadder(…, ladderLevel(map, p, t), ladderMin(cands.length))`. For libraries above `SAMPLE_OVER`, sample within the narrowed set.
    2. Score each with `similarityScore`:
       - 0.45 × style similarity;
       - 0.25 × max(0, dot(p.z, z)) (0.5 when either is missing);
       - 0.10 if the artist is in `p.artistIds`;
       - 0.05 × era closeness (`1 - min(1, |Δyear| / 30)`, 0.5 unknown);
       - the existing favourite/rating bonus and skip penalties;
       - −0.1 for the same album as `prev`.
    3. In `mode !== 'mix'`, the pick is the best `S + 0.2 × flow`. Flow is 0.5 × energy closeness to target + 0.5 × `exp(-(tempoDistance.d / 0.12)²)`; unanalysed sides use 0.5.
    4. In `mode === 'mix'`, take the top `MIX_TOP_K` by S and pick the best `mixability + 0.1 × S`. An unanalysed candidate's mixability is the median of the analysed ones in that top group (0.15 if none).
    5. The artist gap and fallback logic of `pickNext` stay.
  - `mixability` is the old key/tempo/energy part of `scoreCand`, returning null when either side lacks analysis. Remove the flat 0.25/0.08 branches.
  - `buildMix` returns `anchorIds: anchor`.

- [ ] **Step 4: Route.** In `routes/dj.ts` `/dj/mix`, include `anchorIds: mix.anchorIds` in the returned `request`. Add the fields to `shared/src/types.ts` with doc comments, then run `npm run sync-types`.

- [ ] **Step 5: Run the tests and check they pass;** then run `dj.test.ts`, `dj-lite.test.ts`, `aidj.test.ts`, `your-dj.test.ts` and `feature-map.test.ts`. Expected: PASS. If an existing assertion relied on beat-match-first ordering, change it only where the spec's new order is intended, and say so in the commit message.

- [ ] **Step 6: Commit** with the message `DJ: similarity-first radio and Endless; anchor kept across top-ups; no free pass for unanalysed tracks; Christmas only when asked`.

---

### Task 5: Play as mix in style runs; Christmas left out of broad sources (`orderTracks`)

**Files:**
- Modify: `server/src/services/dj/mix.ts` (`orderTracks`)
- Test: `server/test/music-recognition.test.ts`

**Interfaces:**
- Consumes: Task 4's `similarityScore`, `mixability`, ladder.
- Produces: `orderTracks` keeps its signature. Exported `ORDER_LADDER_MIN = 1`.

- [ ] **Step 1: Write the failing tests.**

```ts
test('Play as mix: a whole library comes in style runs, related families next', () => {
  const { ids } = orderTracks(viewer, { source: { type: 'library', id: LIB }, limit: 200 });
  const fams = ids.map(fam);
  const changes = fams.filter((f, i) => i && f !== fams[i - 1]).length;
  assert.ok(changes <= 6, fams.join(' '));                                // runs, not a shuffle
  assert.ok(!ids.some((id) => getFeatureMap().byId(id)!.christmas));       // broad source: no carols
});
test('Play as mix: a Christmas album or an ordinary album is played whole', () => {
  assert.equal(orderTracks(viewer, { source: { type: 'album', id: 'xmas-al0' }, limit: 50 }).ids.length, 10);
  assert.ok(orderTracks(viewer, { source: { type: 'album', id: 'pop-summer' }, limit: 50 }).ids.includes('pop-summer-last-christmas'));
});
test('Play as mix: a Christmas genre source keeps its carols', () => {
  assert.ok(orderTracks(viewer, { source: { type: 'genre', id: 'Holiday' }, limit: 50 }).ids.includes('pop-summer-holiday-tag'));
});
```

- [ ] **Step 2: Run the tests and check they fail.**

- [ ] **Step 3: Implement.**
  - For `source.type` in `library | folder | artist`, or `genre` whose id is not `isChristmasTag`, drop Christmas candidates. Leave `itemIds`, `album` and `playlist` untouched.
  - At each step, the run profile is `profileOf(map, last 8 taken)`. Candidates are narrowed with `narrowByLadder(…, ORDER_LADDER_MIN)` against it, so a run continues until its style, then family, then related families are used up.
  - Choose by `mixability + 0.1 × similarityScore` (the DJ-mode rule), with the same median fallback for unanalysed tracks.
  - The opener logic stays.

- [ ] **Step 4: Run the tests and check they pass;** also run `made-for-you.test.ts`, `made-for-you-task.test.ts` and `your-dj.test.ts` (they use `orderTracks`). Expected: PASS.

- [ ] **Step 5: Commit** with the message `DJ: Play as mix orders mixed sources into style runs and leaves carols out of broad sources`.

---

### Task 6: Your DJ keeps a current style

**Files:**
- Modify: `server/src/services/dj/session.ts`, `server/src/services/dj/ai.ts` (`parsePromptRules`)
- Test: `server/test/music-recognition.test.ts` (new section) and the existing `server/test/your-dj.test.ts`

**Interfaces:**
- Consumes: `StyleProfile`, `profileOf`, `blendProfiles`, `topFamily`, `ladderLevel`, `narrowByLadder`, `inChristmasSeason`, `buildMix` with `occasion`.
- Produces:
  ```ts
  // Sess gains: profile: StyleProfile; family: Family | null (the announced family)
  export function startingProfile(user: User, hour: number, now?: number): StyleProfile;
  export function suggestions(user: User, hourIn?: unknown, now?: number): string[];   // adds 'Christmas music' in season
  // ParsedPrompt.request.occasion = 'christmas' when the text names Christmas (isChristmasTag on any word or the whole text)
  ```
  `SEGMENT_POOL = 400` replaces `LIMIT = 60` for builder queries. The pool is filtered and then cut to 60.

- [ ] **Step 1: Write the failing tests.** Give a new user `dj-rock` 40 plays of Rock tracks spread over the last 30 days, at hours 18–20, and 5 plays of Jazz.

```ts
test('Your DJ: a session stays in its family over many batches', async () => {
  const s = await startSession(djRock, { hour: 19 });
  const seen = [...s.items.map((i) => i.id)];
  let cur = s;
  for (let b = 0; b < 6; b++) { cur = await moreSession(djRock, getSession(djRock, s.id)!, { history: seen, hour: 19 }); seen.push(...cur.items.map((i) => i.id)); }
  assert.ok(seen.every((id) => ['Rock', 'Metal', 'Punk', 'Blues', 'Folk'].includes(fam(id)!)), seen.map(fam).join());
  assert.ok(!seen.some((id) => getFeatureMap().byId(id)!.christmas));
});
test('Your DJ: a restarted session keeps the style of the history it is given', async () => {
  const jazz = ['jazz0-al0-t0', 'jazz0-al0-t1', 'jazz1-al0-t0', 'jazz1-al0-t1'];
  const s = await startSession(djRock, { hour: 19, history: jazz });
  assert.ok(s.items.every((i) => ['Jazz', 'Blues', 'R&B & Soul', 'Easy Listening'].includes(fam(i.id)!)));
});
test('Your DJ: switch it up changes family and says so', async () => {
  const s = await startSession(djRock, { hour: 19 });
  const sw = await switchSession(djRock, getSession(djRock, s.id)!, { history: s.items.map((i) => i.id), hour: 19 });
  assert.ok(sw.items.length >= 4 && sw.items.every((i) => fam(i.id) !== 'Rock'));
  assert.match(sw.segment.reason, /^Moving into /);
});
test('Your DJ: "Christmas music" request and the seasonal chip', async () => {
  const s = await startSession(djRock, { hour: 19 });
  const r = await requestSession(djRock, getSession(djRock, s.id)!, { text: 'Christmas music', hour: 19 });
  assert.ok('items' in r && r.items.every((i) => getFeatureMap().byId(i.id)!.christmas));
  assert.ok(suggestions(djRock, 19, new Date(2026, 11, 10).getTime()).includes('Christmas music'));
  assert.ok(!suggestions(djRock, 19, new Date(2026, 6, 10).getTime()).includes('Christmas music'));
});
```

- [ ] **Step 2: Run the tests and check they fail.**

- [ ] **Step 3: Implement.**
  - **Restart:** `startSession` accepts an optional `history` (string ids, as `cleanHistory`). With at least 3 known tracks in it, the session starts from `profileOf(last 10 of history)`, so an expired session that the client restarts silently keeps its style.
  - **Start:** otherwise, `startingProfile` is the profile of the person's REAL_PLAY tracks from the last 30 days whose local start hour is within ±2 of `hour`. If there are fewer than 10, use the last 90 days at any hour. If there are none, use the largest family among `allowedTracks(user)`.
  - **Building segments:** `nextSegment` wraps `build` as `buildNear(kind, ctx, used, s.profile)`:
    - Drop Christmas rows unless `s.profile.christmas >= 0.5`.
    - Narrow with `narrowByLadder(rows, ladderLevel, 4)`. If the level reached is 3 while the profile is non-empty, the builder is skipped (`null`) so the rotation tries the next kind. `anything()` still takes level 3.
    - `genre()` only tries genres whose resolved family is in or related to `topFamily(s.profile)`.
    - When a non-empty style family is reached, labels name it: decade → `Back to the 90s: Rock`, rare → `Deep cuts: Rock`.
  - **Ordering:** `pickBatch` is unchanged; it gets the new ordering from Task 5.
  - **Movement:** after each batch, `s.profile = blendProfiles(s.profile, profileOf(batch), 0.85)`. When `topFamily` differs from `s.family`, the segment's `reason` becomes `Moving into ${family}`, and then `s.family` is updated.
  - **Switch:**
    - `switchSession` picks the person's next most-played family (90 days) that is not current and has at least 20 allowed tracks; otherwise it picks a random such family in the library.
    - It resets `s.profile` to that family's styles, sets the reason `Moving into ${family}`, and then avoids the current kind as today.
  - **Requests:**
    - In `parsePromptRules`, Christmas words set `request.occasion = 'christmas'`, and the summary becomes 'Christmas music'.
    - `requestBatch` passes `occasion` to `buildMix`.
    - After a request batch, `s.profile = profileOf(batch ids)`.
  - **Suggestions:** in season, `'Christmas music'` is the first chip.

- [ ] **Step 4: Run the tests and check they pass, then run `your-dj.test.ts`.** Expected: PASS. Its fixture has families Rock/Pop/Jazz with `Pop` related to nothing in the fixture. If "switch picks another kind" now also changes family, keep its assertion on kind; do not weaken any other assertion.

- [ ] **Step 5: Commit** with the message `Your DJ: the session keeps its style, moves gradually, switches family on request; Christmas on request and in season`.

---

### Task 7: Made for you: no carols in Daily Mix and Discover Weekly; a seasonal Christmas mix

**Files:**
- Modify: `server/src/services/music/madeForYou.ts`, `server/src/services/music/publish.ts`, `server/src/services/items.ts` (`GENERATED_TITLE_KEYS`), `shared/src/types.ts` (`GeneratedKind`), `shared/src/locales/*.ts`
- Test: `server/test/music-recognition.test.ts`

**Interfaces:**
- Consumes: `TrackFeatures.christmas`, `inChristmasSeason`, `orderTracks`.
- Produces:
  ```ts
  export function christmasMix(p: ListeningProfile, ctx: MadeForYouCtx): string[];   // [] out of season or < 15 songs
  // GeneratedKind gains 'christmas-mix'; MadeForYouStep gains 'christmas-mix' (daily)
  // locale key 'music.made.christmasMix': en 'Christmas Mix', ro 'Mix de Crăciun', es 'Mix navideño', fr 'Mix de Noël', it 'Mix di Natale'
  ```

- [ ] **Step 1: Write the failing tests.** Give a user `mfy-x` plays on Rock, Pop-summer and 3 Christmas tracks, and like 2 Christmas tracks. Build `ctx` as `made-for-you.test.ts` does.

```ts
test('Made for you: Daily Mix and Discover Weekly never include Christmas songs', () => {
  const all = [...dailyMixes(p, ctx).flatMap((m) => m.trackIds), ...discoverWeekly(p, ctx, [])];
  assert.ok(!all.some((id) => getFeatureMap().byId(id)!.christmas));
});
test('Made for you: the Christmas mix exists only in season, liked carols first', () => {
  assert.deepEqual(christmasMix(p, { ...ctx, now: new Date(2026, 6, 1).getTime() }), []);
  const x = christmasMix(p, { ...ctx, now: new Date(2026, 11, 10).getTime() });
  assert.ok(x.length >= 15 && x.every((id) => getFeatureMap().byId(id)!.christmas));
  assert.deepEqual(new Set(x.slice(0, 2)), new Set(likedCarols));
});
test('publish: out of season the Christmas mix is removed', () => { /* publishGenerated(u,'christmas-mix', ids) then refresh with an out-of-season now → no playlist with generated='christmas-mix' */ });
```

- [ ] **Step 2: Run the tests and check they fail.**

- [ ] **Step 3: Implement.**
  - Skip `t.christmas` in `similarSongs`, in `discoverWeekly`, and in the known-songs part of `dailyMixes`, including when choosing artists for groups.
  - `christmasMix`: liked Christmas songs, then played ones, then other allowed Christmas songs ranked by dot with the timbre centroid of the first two groups (or by album, artist when there is no timbre). Take up to 50, ordered by `orderTracks({ itemIds })`; return `[]` below 15 or out of season.
  - Add the step `{ step: 'christmas-mix', weekday: null }` to `STEPS`. `refreshUser` publishes `christmasMix(...)`, an empty list out of season, which removes it.
  - Add the `englishTitle`/`GENERATED_TITLE_KEYS` entries and the locale strings, then run `npm run sync-types`.

- [ ] **Step 4: Run the tests and check they pass;** also run `made-for-you*.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit** with the message `Made for you: Christmas songs kept out of Daily Mix and Discover Weekly; a Christmas Mix in season`.

---

### Task 8: "More like this" for songs, and Subsonic similar songs

**Files:**
- Modify: `server/src/routes/library.ts` (`/items/:id/similar`), `server/src/routes/subsonic.ts`
- Test: `server/test/music-recognition.test.ts`

**Interfaces:**
- Consumes: `buildMix`.
- Produces: track `/items/:id/similar` returns `buildMix(user, { seedItemId: id, count: limit + 1, mode: 'radio' })` items without the seed. Subsonic `getSimilarSongs(id, count = 50)` accepts a track, album or artist id, and `getSimilarSongs2` an artist id. They return `{ similarSongs: { song } }` and `{ similarSongs2: { song } }`, and errors use the existing `SubsonicError(70)`.

- [ ] **Step 1: Write the failing tests.**

```ts
test('more like this: a rock song gives rock songs', async () => {
  const r = await app.inject({ method: 'GET', url: '/api/v1/items/rock0-al0-t0/similar?limit=10', headers: V });
  assert.ok(r.json().length === 10 && r.json().every((i: Item) => fam(i.id) === 'Rock' && i.id !== 'rock0-al0-t0'));
});
test('Subsonic getSimilarSongs2 returns songs in the artist\'s style', async () => {
  const r = await app.inject({ method: 'GET', url: `/rest/getSimilarSongs2.view?f=json&apiKey=${key}&id=rock0&count=10` });
  assert.ok(r.json()['subsonic-response'].similarSongs2.song.every((s: { id: string }) => fam(s.id) === 'Rock'));
});
```

- [ ] **Step 2: Run the tests and check they fail.**

- [ ] **Step 3: Implement** both endpoints. For non-tracks, `/items/:id/similar` keeps today's path.

- [ ] **Step 4: Run the tests and check they pass,** plus `subsonic-download.test.ts`.

- [ ] **Step 5: Commit** with the message `Music: "more like this" for songs and Subsonic getSimilarSongs use the radio picker`.

---

### Task 9: Clients send mode and anchor; the admin Christmas override

**Files:**
- Modify: `web/src/player/music.tsx`, `apps/mobile/src/state/music.tsx`, `web/src/components/ItemModals.tsx`, `shared/src/locales/*.ts`
- Test: typecheck and manual checks (no client test harness covers these effects)

**Interfaces:**
- Consumes: `DjMixRequest.mode`, `anchorIds`, `DjMix.request.anchorIds`, `UpdateItemRequest.occasion`, `Item.occasion`.
- Produces: locale keys `web.itemModals.field.christmas`, `web.itemModals.christmasAuto` ("Automatic"), `web.itemModals.christmasYes` ("Christmas music"), `web.itemModals.christmasNo` ("Not Christmas music"), with ro/es/fr/it translations.

- [ ] **Step 1: Web player.**
  - `startRadio` sends `mode: automixOn ? 'mix' : 'radio'`.
  - Top-ups already reuse `mix.request`; make sure `anchorIds` survives (`radioReq.current = { ...mix.request, ... }`).
  - Endless: the first Endless request in a mix session sends `anchorIds: ids.slice(-10)`. Store the returned `request.anchorIds` in a ref cleared when `mixSession` changes, and send it on later top-ups with `mode`.

  - Your DJ: when a session expired (the 404 path in the mix effect), pass `history` to `api.dj.session(...)` so the new session keeps the style. Add `history?: string[]` to the client's session call.

- [ ] **Step 2: Phone/TV app.** Make the same changes in `apps/mobile/src/state/music.tsx` (radio start and top-up, the Endless effect near line 1741) and in `apps/mobile/src/state/dj.tsx` (the expired-session restart). The app has no item-edit dialog, so the Christmas override is web-only (admins edit metadata there today).

- [ ] **Step 3: Admin edit dialog.**
  - `ItemModals.tsx` gains a "Christmas music" select (Automatic / Christmas music / Not Christmas music) for `album` and `track` items.
  - It sends `occasion: null | 'christmas' | 'none'`, and only when it changed.
  - Add the strings to all five locales and run `npm run sync-types`.

- [ ] **Step 4: Verify.**
  - Run `npm run build` (shared, server, web) and the app's typecheck (`cd apps/mobile && npx tsc --noEmit`). Expected: no errors.
  - Run `npm test -w web`. Expected: PASS.
  - Start the server against the test fixture data, or a copy of a real data folder. In the web app, start radio from a rock song, let it top up twice, and confirm the network requests carry `anchorIds` and `mode`. Set a Christmas override on an album and check it in the item's page JSON (`GET /items/:id` returns `occasion`).

- [ ] **Step 5: Commit** with the message `Web and app: radio and Endless send their anchor and mode; admin Christmas override on albums and tracks`.

---

### Task 10: Evaluation script, docs and help

**Files:**
- Create: `server/scripts/music-eval.ts`
- Modify: `docs/FEATURES.md` (music section), `server/help/watching/{music,dj-mode,made-for-you}.md` and their copies under `server/help/locales/*` (keep the existing structure), `server/help/whats-new.md`, `CODEMAP.md` (music section: genres/occasion/similarity files)

**Interfaces:**
- Consumes: `buildMix`, `getFeatureMap`, `getUser`.

- [ ] **Step 1: Write `music-eval.ts`.**
  - **Usage:** `MEDIAMAX_DATA=<copy of a data folder> node --import tsx server/scripts/music-eval.ts [--user <username>] [--seeds 20]`. The header comment warns to use a **copy**, because opening the database runs migrations.
  - It picks `--seeds` random analysed, non-Christmas tracks with a family, seeded so the run repeats.
  - For each seed and each mode (`radio`, `mix`), it runs `buildMix({ seedItemId, count: 50, mode })` and prints the seed title, its family, the share of picks in the same family, the share in the same or related family, and the number of Christmas picks.
  - It ends with averages and a non-zero exit when any non-Christmas seed produced a Christmas pick.

- [ ] **Step 2: Run it** against the test fixture: set `MEDIAMAX_DATA` to a temp folder seeded by running `music-recognition.test.ts` with `KEEP_DATA=1`, or a small sample folder. Expected: an average same-family share ≥ 0.9 and 0 Christmas picks.

- [ ] **Step 3: Docs and help.**
  - Describe, in plain words: radio and Your DJ staying in style; "switch it up"; Christmas songs only when asked and the seasonal Christmas Mix; the admin "Christmas music" override; "Play as mix" style runs.
  - Translate the help changes into the existing locale copies.
  - Add a What's new entry.

- [ ] **Step 4: Run the full verification.** Run `npm run sync-types`, `npm run build` and `npm test` (all server tests). Expected: PASS.

- [ ] **Step 5: Commit and push** with the message `Music: evaluation script, help and docs for similarity-first picks and Christmas music`, then `git push -u origin claude/determined-albattani-bzc5yk`.
