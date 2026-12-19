/**
 * Made-for-you generators: On Repeat, Daily Mix 1–4, Discover Weekly, Newly added (kind new-on-server), New releases
 * (kind new-releases-songs) and (in season) the Christmas Mix; the genre and region mixes are in genreMixes.ts. Each
 * is a function of the person's listening profile and a context (who, which tracks they may hear, the feature map, the
 * time) returning ordered track ids; an empty list means "don't publish". The few facts the profile does not carry
 * (30-day play counts, songs ever played, when songs were added or released) come from the small query helpers at the
 * bottom.
 *
 * Variety: every random choice uses a generator seeded with the person and the day (server local time), so a list is
 * stable for a day and changes the next. Made for you only ever uses `ctx.allowed` (library access, rating cap,
 * admin-enforced restrictions) — never the listener's personal play-rules preset.
 */
import type { User } from '@mediamax/shared';
import { db } from '../../db.js';
import { orderTracks } from '../dj/mix.js';
import { getEnforced } from '../dj/rules.js';
import type { FeatureMap, TrackFeatures } from './featureMap.js';
import { freshTracks, releasedWithin, releaseTime } from './fresh.js';
import { inChristmasSeason } from './occasion.js';
import type { ListeningProfile } from './profile.js';

export interface MadeForYouCtx {
  user: User;
  /** allowedTracks(user) — enforced rules only. */
  allowed: Uint8Array;
  map: FeatureMap;
  now: number;
  /** playedTrackIds(user.id), when the caller computed it once for several generators. */
  played?: Set<string>;
  /** freshTracks(now), when the caller computed it once for the starter lists. */
  fresh?: Map<string, number>;
  /** recentReleases(now), when the caller computed it once for every listener of a pass. */
  released?: Map<string, number>;
  /** genreMixPools(map), when the caller computed it once for every listener of a pass. */
  genrePools?: Map<string, string[]>;
}

const DAY = 86400000;
const MIN_PLAY_MS = 30_000;

export const ON_REPEAT_DAYS = 30;
export const ON_REPEAT_MIN_PLAYS = 10;
const ON_REPEAT_SIZE = 30;

export const MIX_MIN_ARTIST_PLAYS = 3;
export const MIX_MIN_ARTISTS = 3;
const MIX_TOP_ARTISTS = 40;
const MIX_GROUPS = 4;
const MIX_KNOWN = 30; // ~60 % of ~50
const MIX_SIMILAR_SHARE = 2 / 3; // similar = 40 / 60 of the known part
const MIX_MAX_IN_A_ROW = 3;
const MIX_SIMILAR_ARTISTS = 10;
const MIX_PER_SIMILAR_ARTIST = 4;

export const DW_MIN_PLAYS = 20;
const DW_SIZE = 30;
const DW_PER_ARTIST = 2;
const DW_PER_ALBUM = 1;
const DW_MAX_REPEAT = Math.floor(DW_SIZE * 0.3);
const DW_NEW_DAYS = 7;

const XMAS_SIZE = 50;

const NEW_DAYS = 7;
const NEW_MAX = 100;
/** Newly added and New releases with fewer songs than this are not published that week. */
const MIN_NEW = 5;

const RELEASED_DAYS = 90;
const RELEASED_MAX = 100;

/** Lists shorter than this are not worth publishing (no one-song mixes). */
const MIN_ON_REPEAT = 5;
const MIN_MIX = 15;
const MIN_DISCOVER = 10;

/* ------------------------------ randomness ------------------------------ */

/** YYYY-MM-DD in server local time. */
export function dayKey(now: number): string {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** A small seeded generator (FNV-1a hash of the parts → mulberry32), values in [0, 1). */
function seededRandom(...parts: string[]): () => number {
  let h = 0x811c9dc5;
  for (const ch of parts.join('|')) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 0x01000193);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const rngFor = (ctx: MadeForYouCtx, kind: string) => seededRandom(ctx.user.id, dayKey(ctx.now), kind);

/** Shuffled copy (Fisher–Yates). */
function shuffle<T>(arr: T[], rng: () => number): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Weighted sample without replacement (Efraimidis–Spirakis keys), at most `cap` per group key when possible. */
function weightedSample<T extends { w: number; key: string }>(items: T[], n: number, cap: number, rng: () => number): T[] {
  const keyed = items.map((it) => ({ it, k: Math.log(Math.max(rng(), 1e-12)) / it.w })).sort((a, b) => b.k - a.k);
  const out: T[] = [];
  const per = new Map<string, number>();
  const rest: T[] = [];
  for (const { it } of keyed) {
    if (out.length >= n) break;
    const c = per.get(it.key) ?? 0;
    if (c >= cap) {
      rest.push(it);
      continue;
    }
    per.set(it.key, c + 1);
    out.push(it);
  }
  for (const it of rest) if (out.length < n) out.push(it);
  return out;
}

/* ------------------------------ shared bits ------------------------------ */

export function allowedTrack(ctx: MadeForYouCtx, id: string): TrackFeatures | undefined {
  const t = ctx.map.byId(id);
  return t && ctx.allowed[t.idx] ? t : undefined;
}

export function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function normalise(v: Float32Array): Float32Array | null {
  const n = Math.sqrt(dot(v, v));
  if (!(n > 0)) return null;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}

/** Genre weight of a track for the person: its best genre, relative to their top genre (0–1). */
export function genreScorer(weights: Map<number, number>): (t: TrackFeatures) => number {
  let max = 0;
  for (const w of weights.values()) max = Math.max(max, w);
  return (t) => {
    if (!(max > 0)) return 0;
    let best = 0;
    for (const g of t.genres) best = Math.max(best, weights.get(g) ?? 0);
    return best / max;
  };
}

/** The DJ ordering (key, tempo, energy flow) with a seeded tie-break, under the admin-enforced rules only. */
export function flow(ctx: MadeForYouCtx, ids: string[], rng: () => number): string[] {
  if (ids.length < 2) return ids;
  const enforced = getEnforced(ctx.user.id);
  const ordered = orderTracks(ctx.user, { itemIds: ids, limit: ids.length }, { effective: enforced, enforced, sets: [enforced] }, { random: rng }).ids;
  // orderTracks drops nothing it may play; keep anything it left out at the end rather than losing it.
  const got = new Set(ordered);
  return [...ordered, ...ids.filter((id) => !got.has(id))];
}

/**
 * Reorder so no artist plays more than `max` times in a row: a track that would break the limit waits until it fits,
 * and what is still waiting at the end is slotted in wherever it fits (dropped only when it fits nowhere).
 */
function limitRuns(ids: string[], artistOf: (id: string) => string | null, max: number): string[] {
  const out: string[] = [];
  const waiting: string[] = [];
  /** Length of the same-artist run that `id` would make if inserted at position j. */
  const runAt = (id: string, j: number) => {
    const a = artistOf(id);
    if (!a) return 1;
    let n = 1;
    for (let i = j - 1; i >= 0 && artistOf(out[i]) === a; i--) n++;
    for (let i = j; i < out.length && artistOf(out[i]) === a; i++) n++;
    return n;
  };
  for (const id of ids) {
    if (runAt(id, out.length) > max) {
      waiting.push(id);
      continue;
    }
    out.push(id);
    for (let i = 0; i < waiting.length; i++) {
      if (runAt(waiting[i], out.length) <= max) {
        out.push(waiting.splice(i, 1)[0]);
        i = -1;
      }
    }
  }
  for (const id of waiting) {
    for (let j = out.length; j >= 0; j--) {
      if (runAt(id, j) <= max) {
        out.splice(j, 0, id);
        break;
      }
    }
  }
  return out;
}

/* ------------------------------ On Repeat ------------------------------ */

/** Top 30 songs of the last 30 days by play count (ties: most recent), once there are ≥ 10 qualifying plays. */
export function onRepeat(_p: ListeningProfile, ctx: MadeForYouCtx): string[] {
  const counts = recentPlayCounts(ctx.user.id, ctx.now, ON_REPEAT_DAYS);
  let total = 0;
  for (const c of counts.values()) total += c.count;
  if (total < ON_REPEAT_MIN_PLAYS) return [];
  const out = [...counts]
    .filter(([id]) => allowedTrack(ctx, id))
    .sort((a, b) => b[1].count - a[1].count || b[1].last - a[1].last || (a[0] < b[0] ? -1 : 1))
    .slice(0, ON_REPEAT_SIZE)
    .map(([id]) => id);
  return out.length >= MIN_ON_REPEAT ? out : [];
}

/* ------------------------------ Daily Mix ------------------------------ */

interface ArtistProfile {
  id: string;
  weight: number;
  /** Share of the artist's tracks per genre (sums to 1), from the feature map. */
  genres: Map<number, number>;
  centroid: Float32Array | null;
  qualifies: boolean;
}

function artistProfile(map: FeatureMap, id: string, weight: number, idxs: number[], qualifies: boolean): ArtistProfile {
  const genres = new Map<number, number>();
  let n = 0;
  let sum: Float32Array | null = null;
  for (const i of idxs) {
    const t = map.at(i);
    for (const g of t.genres) {
      genres.set(g, (genres.get(g) ?? 0) + 1);
      n++;
    }
    const tim = map.timbre(i);
    if (tim) {
      if (!sum) sum = new Float32Array(tim.length);
      for (let d = 0; d < tim.length; d++) sum[d] += tim[d];
    }
  }
  for (const [g, c] of genres) genres.set(g, c / n);
  return { id, weight, genres, centroid: sum ? normalise(sum) : null, qualifies };
}

/** 0 (same) … 1 (unrelated): genre overlap (weighted Jaccard) and timbre-centroid distance, half each. */
function artistDistance(a: ArtistProfile, b: ArtistProfile): number {
  let dg = 0.5;
  if (a.genres.size && b.genres.size) {
    let lo = 0, hi = 0;
    for (const [g, w] of a.genres) {
      const v = b.genres.get(g) ?? 0;
      lo += Math.min(w, v);
      hi += Math.max(w, v);
    }
    for (const [g, v] of b.genres) if (!a.genres.has(g)) hi += v;
    dg = hi > 0 ? 1 - lo / hi : 0.5;
  }
  if (a.centroid && b.centroid) return 0.5 * dg + 0.5 * ((1 - dot(a.centroid, b.centroid)) / 2);
  return dg;
}

/** Up to k groups (indexes into `arts`, heaviest group first): farthest-point seeds, then a few k-medoid rounds. */
function groupArtists(arts: ArtistProfile[], k: number, rng: () => number): number[][] {
  const n = arts.length;
  const d = arts.map((a) => arts.map((b) => artistDistance(a, b)));
  // First seed: one of the three heaviest artists (varies by day); then the artist farthest from every seed.
  const seeds = [Math.floor(rng() * Math.min(3, n))];
  while (seeds.length < k) {
    let best = -1, bestS = 0;
    for (let i = 0; i < n; i++) {
      if (seeds.includes(i)) continue;
      const s = Math.min(...seeds.map((j) => d[i][j])) * Math.sqrt(arts[i].weight);
      if (s > bestS) {
        bestS = s;
        best = i;
      }
    }
    if (best < 0) break;
    seeds.push(best);
  }
  let groups: number[][] = [];
  for (let round = 0; round < 4; round++) {
    groups = seeds.map(() => []);
    for (let i = 0; i < n; i++) {
      let g = 0;
      for (let s = 1; s < seeds.length; s++) if (d[i][seeds[s]] < d[i][seeds[g]]) g = s;
      groups[g].push(i);
    }
    let moved = false;
    for (let s = 0; s < seeds.length; s++) {
      const members = groups[s];
      if (!members.length) continue;
      let best = seeds[s], bestCost = Infinity;
      for (const i of members) {
        let cost = 0;
        for (const j of members) cost += d[i][j] * arts[j].weight;
        if (cost < bestCost - 1e-12) {
          bestCost = cost;
          best = i;
        }
      }
      if (best !== seeds[s]) {
        seeds[s] = best;
        moved = true;
      }
    }
    if (!moved) break;
  }
  const weightOf = (g: number[]) => g.reduce((s, i) => s + arts[i].weight, 0);
  return groups.filter((g) => g.length).sort((a, b) => weightOf(b) - weightOf(a));
}

/**
 * Up to four ~50-song mixes, one per group of the person's top artists (grouped by genre overlap and sound): ~60 %
 * favourites/known songs of the group's artists, ~40 % songs they have not played by similar artists (nearest in the
 * feature map, sharing genres), in DJ flow order with at most 3 songs by one artist in a row.
 * Needs ≥ 3 artists with ≥ 3 plays each.
 */
export function dailyMixes(p: ListeningProfile, ctx: MadeForYouCtx): { trackIds: string[]; artistIds: string[] }[] {
  const { map, allowed } = ctx;
  const artistPlays = new Map<string, number>();
  for (const [id, e] of p.plays) {
    const t = map.byId(id);
    const a = t && !t.christmas ? t.artistId : null; // carols never make an artist a Daily Mix favourite
    if (a) artistPlays.set(a, (artistPlays.get(a) ?? 0) + e.count);
  }
  let qualifying = 0;
  for (const c of artistPlays.values()) if (c >= MIX_MIN_ARTIST_PLAYS) qualifying++;
  if (qualifying < MIX_MIN_ARTISTS) return [];

  const byArtist = new Map<string, number[]>();
  for (let i = 0; i < map.size; i++) {
    if (!allowed[i]) continue;
    const t = map.at(i);
    if (t.christmas || !t.artistId) continue;
    const a = t.artistId;
    const l = byArtist.get(a);
    if (l) l.push(i);
    else byArtist.set(a, [i]);
  }
  const top = [...p.artists]
    .filter(([a, w]) => w > 0 && byArtist.has(a))
    .sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1))
    .slice(0, MIX_TOP_ARTISTS);
  if (top.length < MIX_MIN_ARTISTS) return [];
  const arts = top.map(([a, w]) => artistProfile(map, a, w, byArtist.get(a)!, (artistPlays.get(a) ?? 0) >= MIX_MIN_ARTIST_PLAYS));

  const rng = rngFor(ctx, 'daily-mix');
  const k = Math.min(MIX_GROUPS, Math.floor(arts.length / 3));
  const groups = groupArtists(arts, k, rng).filter((g) => g.some((i) => arts[i].qualifies));
  const played = ctx.played ?? playedTrackIds(ctx.user.id);
  const used = new Set<string>();
  const out: { trackIds: string[]; artistIds: string[] }[] = [];
  for (const g of groups) {
    const members = g.map((i) => arts[i]).sort((a, b) => b.weight - a.weight || (a.id < b.id ? -1 : 1));
    const memberIds = new Set(members.map((a) => a.id));

    // Known: songs played or liked (weighted by how much, flattened so the same few don't win every day), topped up
    // with other songs of the same artists.
    const knownPool: { id: string; w: number; key: string }[] = [];
    const fill: string[] = [];
    for (const a of members) {
      for (const i of byArtist.get(a.id)!) {
        const t = map.at(i);
        const skips = p.skipped.get(t.id) ?? 0;
        if (skips >= 2 || used.has(t.id)) continue;
        const w = (p.plays.get(t.id)?.weight ?? 0) + (p.liked.has(t.id) ? 1 : 0);
        if (w > 0) knownPool.push({ id: t.id, w: Math.sqrt(w) / (1 + skips), key: a.id });
        else fill.push(t.id);
      }
    }
    const cap = Math.max(6, Math.ceil((MIX_KNOWN / members.length) * 1.5));
    const known = weightedSample(knownPool, MIX_KNOWN, cap, rng).map((x) => x.id);
    if (known.length < MIX_KNOWN) known.push(...shuffle(fill, rng).slice(0, MIX_KNOWN - known.length));

    const similar = similarSongs(p, ctx, members, memberIds, played, used, Math.round(known.length * MIX_SIMILAR_SHARE), rng);
    const ids = [...known, ...similar];
    if (ids.length < MIN_MIX) continue;
    for (const id of ids) used.add(id);
    const artistOf = (id: string) => map.byId(id)?.artistId ?? null;
    out.push({ trackIds: limitRuns(flow(ctx, ids, rng), artistOf, MIX_MAX_IN_A_ROW), artistIds: members.map((a) => a.id) });
  }
  return out;
}

/** Unplayed songs by artists near the group: close to its timbre centroid and sharing its genres. */
function similarSongs(p: ListeningProfile, ctx: MadeForYouCtx, members: ArtistProfile[], memberIds: Set<string>, played: Set<string>, used: Set<string>, n: number, rng: () => number): string[] {
  if (n <= 0) return [];
  const { map, allowed } = ctx;
  let centroid: Float32Array | null = null;
  const gw = new Map<number, number>();
  for (const a of members) {
    if (a.centroid) {
      if (!centroid) centroid = new Float32Array(a.centroid.length);
      for (let d = 0; d < a.centroid.length; d++) centroid[d] += a.centroid[d] * a.weight;
    }
    for (const [g, s] of a.genres) gw.set(g, (gw.get(g) ?? 0) + s * a.weight);
  }
  if (centroid) centroid = normalise(centroid);
  const genreOf = genreScorer(gw);
  const perArtist = new Map<string, { id: string; s: number }[]>();
  for (let i = 0; i < map.size; i++) {
    if (!allowed[i]) continue;
    const t = map.at(i);
    if (t.christmas || !t.artistId || memberIds.has(t.artistId) || played.has(t.id) || p.liked.has(t.id) || p.skipped.has(t.id) || used.has(t.id)) continue;
    const g = genreOf(t);
    if (gw.size && g === 0) continue; // must share a genre with the group
    const tim = centroid ? map.timbre(i) : null;
    const cs = centroid && tim ? dot(centroid, tim) : null;
    if (cs === null && !gw.size) continue;
    const s = 0.6 * (cs ?? 0.3) + 0.4 * g;
    const l = perArtist.get(t.artistId);
    if (l) l.push({ id: t.id, s });
    else perArtist.set(t.artistId, [{ id: t.id, s }]);
  }
  // Similar artists: the mean of their three closest songs, with a little daily variation.
  const ranked = [...perArtist].map(([a, l]) => {
    l.sort((x, y) => y.s - x.s);
    const best = l.slice(0, 3);
    return { a, l, sim: best.reduce((s, x) => s + x.s, 0) / best.length };
  }).sort((x, y) => y.sim - x.sim || (x.a < y.a ? -1 : 1));
  const chosen = ranked.slice(0, MIX_SIMILAR_ARTISTS * 2)
    .map((r) => ({ ...r, k: r.sim + rng() * 0.1 }))
    .sort((x, y) => y.k - x.k)
    .slice(0, MIX_SIMILAR_ARTISTS)
    .map((r) => r.l.map((x) => ({ id: x.id, k: x.s + rng() * 0.1 })).sort((x, y) => y.k - x.k).slice(0, MIX_PER_SIMILAR_ARTIST));
  // Round-robin over the similar artists so the part is broad, not one artist's catalogue.
  const out: string[] = [];
  for (let r = 0; r < MIX_PER_SIMILAR_ARTIST && out.length < n; r++) {
    for (const l of chosen) if (l[r] && out.length < n) out.push(l[r].id);
  }
  return out;
}

/* ---------------------------- Discover Weekly ---------------------------- */

/**
 * 30 songs the person has never played (nor liked), scored by closeness to their taste centroid and genre weights,
 * at most 2 per artist and 1 per album, leaving out songs added in the last 7 days (Newly added has those) and
 * repeating at most 30 % of last week's list. Needs ≥ 20 plays in 90 days.
 */
export function discoverWeekly(p: ListeningProfile, ctx: MadeForYouCtx, lastWeek: string[]): string[] {
  if (p.totalPlays < DW_MIN_PLAYS) return [];
  const { map, allowed } = ctx;
  const genreOf = genreScorer(p.genres);
  if (!p.centroid && !p.genres.size) return [];
  const played = ctx.played ?? playedTrackIds(ctx.user.id);
  const fresh = addedSince(ctx.now - DW_NEW_DAYS * DAY);
  const rng = rngFor(ctx, 'discover-weekly');
  const scored: { t: TrackFeatures; s: number }[] = [];
  for (let i = 0; i < map.size; i++) {
    if (!allowed[i]) continue;
    const t = map.at(i);
    if (t.christmas || played.has(t.id) || p.plays.has(t.id) || p.liked.has(t.id) || p.skipped.has(t.id) || fresh.has(t.id)) continue;
    const g = genreOf(t);
    const tim = p.centroid ? map.timbre(i) : null;
    const cs = p.centroid && tim ? dot(p.centroid, tim) : null;
    if (cs === null && g === 0) continue; // nothing ties it to the person's taste
    scored.push({ t, s: 0.6 * (cs ?? 0.3) + 0.4 * g + rng() * 0.15 });
  }
  scored.sort((a, b) => b.s - a.s);
  return pickDiscover(scored, lastWeek);
}

/** Up to DW_SIZE tracks in score order: DW_PER_ARTIST per artist, DW_PER_ALBUM per album, DW_MAX_REPEAT from last week. */
function pickDiscover(scored: { t: TrackFeatures }[], lastWeek: string[]): string[] {
  const last = new Set(lastWeek);
  const perArtist = new Map<string, number>();
  const perAlbum = new Map<string, number>();
  const out: string[] = [];
  let repeats = 0;
  for (const { t } of scored) {
    if (out.length >= DW_SIZE) break;
    if (t.artistId && (perArtist.get(t.artistId) ?? 0) >= DW_PER_ARTIST) continue;
    if (t.albumId && (perAlbum.get(t.albumId) ?? 0) >= DW_PER_ALBUM) continue;
    if (last.has(t.id)) {
      if (repeats >= DW_MAX_REPEAT) continue;
      repeats++;
    }
    if (t.artistId) perArtist.set(t.artistId, (perArtist.get(t.artistId) ?? 0) + 1);
    if (t.albumId) perAlbum.set(t.albumId, (perAlbum.get(t.albumId) ?? 0) + 1);
    out.push(t.id);
  }
  return out.length >= MIN_DISCOVER ? out : [];
}

/* ----------------------------- Christmas Mix ----------------------------- */

/**
 * In season (1 Dec – 6 Jan), up to 50 Christmas songs: the ones the person liked, then the ones they played, then other
 * allowed carols nearest to the sound of those two groups (by album, then artist, when none has a sound), in DJ flow
 * order after the liked ones. Empty out of season or with fewer than 15 songs.
 */
export function christmasMix(p: ListeningProfile, ctx: MadeForYouCtx): string[] {
  if (!inChristmasSeason(new Date(ctx.now))) return [];
  const { map, allowed } = ctx;
  const liked: string[] = [];
  const playedIds: string[] = [];
  const other: TrackFeatures[] = [];
  for (let i = 0; i < map.size; i++) {
    const t = map.at(i);
    if (!allowed[i] || !t.christmas) continue;
    if (p.liked.has(t.id)) liked.push(t.id);
    else if (p.plays.has(t.id)) playedIds.push(t.id);
    else other.push(t);
  }
  const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  liked.sort(byId);
  playedIds.sort((a, b) => p.plays.get(b)!.weight - p.plays.get(a)!.weight || byId(a, b));
  let centroid: Float32Array | null = null;
  for (const id of [...liked, ...playedIds]) {
    const tim = map.timbre(map.byId(id)!.idx);
    if (!tim) continue;
    centroid ??= new Float32Array(tim.length);
    for (let d = 0; d < tim.length; d++) centroid[d] += tim[d];
  }
  if (centroid) centroid = normalise(centroid);
  const score = (t: TrackFeatures) => {
    const tim = centroid ? map.timbre(t.idx) : null;
    return centroid && tim ? dot(centroid, tim) : -1;
  };
  const rest = other
    .map((t) => ({ t, s: score(t) }))
    .sort((a, b) => b.s - a.s || byId(a.t.albumId ?? '', b.t.albumId ?? '') || byId(a.t.artistId ?? '', b.t.artistId ?? '') || byId(a.t.id, b.t.id))
    .map((x) => x.t.id);
  const picked = [...liked, ...playedIds, ...rest].slice(0, XMAS_SIZE);
  if (picked.length < MIN_MIX) return [];
  // Liked songs lead (the flow ordering regroups by style); the rest follow in DJ order.
  const lead = picked.slice(0, liked.length);
  return [...lead, ...flow(ctx, picked.slice(lead.length), rngFor(ctx, 'christmas-mix'))];
}

/* ---------------------------- Newly added ---------------------------- */

/**
 * Newly added (kind new-on-server): songs added in the last 7 days, leaving out songs already played or liked; ordered
 * by artist weight, then genre weight, then newest. At most 100; none when fewer than 5.
 */
export function newOnServer(p: ListeningProfile, ctx: MadeForYouCtx): string[] {
  const added = addedSince(ctx.now - NEW_DAYS * DAY, ctx.now);
  if (!added.size) return [];
  const played = ctx.played ?? playedTrackIds(ctx.user.id);
  const genreOf = genreScorer(p.genres);
  const cands: { id: string; at: number; aw: number; gw: number }[] = [];
  for (const [id, at] of added) {
    const t = allowedTrack(ctx, id);
    if (!t || played.has(id) || p.plays.has(id) || p.liked.has(id)) continue;
    cands.push({ id, at, aw: t.artistId ? p.artists.get(t.artistId) ?? 0 : 0, gw: genreOf(t) });
  }
  if (cands.length < MIN_NEW) return [];
  return cands
    .sort((a, b) => b.aw - a.aw || b.gw - a.gw || b.at - a.at || (a.id < b.id ? -1 : 1))
    .slice(0, NEW_MAX)
    .map((c) => c.id);
}

/* ---------------------------- New releases ---------------------------- */

/**
 * New releases (kind new-releases-songs): the songs the person may hear released in the last 90 days (the track's
 * release date, else its album's; fresh.ts releasedWithin — a bare year only in that year), carols only in season;
 * newest release first, then artist weight, then id. At most 100; none when fewer than 5.
 */
export function newReleaseSongs(p: ListeningProfile, ctx: MadeForYouCtx): string[] {
  const carols = inChristmasSeason(new Date(ctx.now));
  const cands: { id: string; at: number; aw: number }[] = [];
  for (const [id, at] of ctx.released ?? recentReleases(ctx.now)) {
    const t = allowedTrack(ctx, id);
    if (!t || (t.christmas && !carols)) continue;
    cands.push({ id, at, aw: t.artistId ? p.artists.get(t.artistId) ?? 0 : 0 });
  }
  if (cands.length < MIN_NEW) return [];
  return cands
    .sort((a, b) => b.at - a.at || b.aw - a.aw || (a.id < b.id ? -1 : 1))
    .slice(0, RELEASED_MAX)
    .map((c) => c.id);
}

/* ------------------------- starter lists (new listeners) ------------------------- */

const STARTER_MIX_SIZE = 50;
const STARTER_PER_ARTIST = 4;

/** Daily Mix can't be built from this profile yet: fewer than 3 artists with 3 qualifying plays each. */
export function mixNeedsHistory(p: ListeningProfile, map: FeatureMap): boolean {
  const perArtist = new Map<string, number>();
  for (const [id, e] of p.plays) {
    const t = map.byId(id);
    if (t?.artistId && !t.christmas) perArtist.set(t.artistId, (perArtist.get(t.artistId) ?? 0) + e.count);
  }
  let n = 0;
  for (const c of perArtist.values()) if (c >= MIX_MIN_ARTIST_PLAYS) n++;
  return n < MIX_MIN_ARTISTS;
}

/** Discover Weekly can't be built from this profile yet (fewer than 20 plays in 90 days). */
export const discoverNeedsHistory = (p: ListeningProfile) => p.totalPlays < DW_MIN_PLAYS;

/**
 * Allowed songs (no carols, none skipped twice, none liked or played yet) with their weight for a starter list:
 * freshness (newly added and newly released first), tilted towards the genres of any songs the person did like or play.
 */
function starterPool(p: ListeningProfile, ctx: MadeForYouCtx): { t: TrackFeatures; w: number }[] {
  const fresh = ctx.fresh ?? freshTracks(ctx.now);
  const played = ctx.played ?? playedTrackIds(ctx.user.id);
  const genreOf = genreScorer(p.genres);
  const out: { t: TrackFeatures; w: number }[] = [];
  for (let i = 0; i < ctx.map.size; i++) {
    if (!ctx.allowed[i]) continue;
    const t = ctx.map.at(i);
    if (t.christmas || played.has(t.id) || p.liked.has(t.id) || (p.skipped.get(t.id) ?? 0) >= 2) continue;
    // A small floor keeps an old library usable; freshness decides the order everywhere else.
    out.push({ t, w: (0.02 + (fresh.get(t.id) ?? 0)) * (1 + 0.5 * genreOf(t)) });
  }
  return out;
}

/**
 * Daily Mixes for a new listener (see mixNeedsHistory): up to four ~50-song mixes of new music, one per family of
 * styles the library's freshest songs belong to (biggest share of freshness first), each a freshness-weighted pick
 * with at most 4 songs per artist, in DJ flow order with at most 3 in a row by one artist.
 */
export function starterMixes(p: ListeningProfile, ctx: MadeForYouCtx): { trackIds: string[]; artistIds: string[] }[] {
  const pool = starterPool(p, ctx);
  const byFamily = new Map<string, { t: TrackFeatures; w: number }[]>();
  for (const x of pool) {
    const f = x.t.family ?? '';
    const l = byFamily.get(f);
    if (l) l.push(x);
    else byFamily.set(f, [x]);
  }
  // Families by how much new music they hold (the sum of the top 50 weights), songs without a family last.
  const top = (l: { w: number }[]) => l.map((x) => x.w).sort((a, b) => b - a).slice(0, STARTER_MIX_SIZE).reduce((s, w) => s + w, 0);
  let groups = [...byFamily].filter(([f, l]) => f && l.length >= MIN_MIX).sort((a, b) => top(b[1]) - top(a[1]) || (a[0] < b[0] ? -1 : 1)).slice(0, MIX_GROUPS).map(([, l]) => l);
  if (!groups.length && pool.length >= MIN_MIX) groups = [pool];
  const rng = rngFor(ctx, 'starter-mix');
  const artistOf = (id: string) => ctx.map.byId(id)?.artistId ?? null;
  const out: { trackIds: string[]; artistIds: string[] }[] = [];
  for (const g of groups) {
    const picked = weightedSample(g.map((x) => ({ id: x.t.id, w: x.w, key: x.t.artistId ?? x.t.id })), STARTER_MIX_SIZE, STARTER_PER_ARTIST, rng).map((x) => x.id);
    if (picked.length < MIN_MIX) continue;
    const counts = new Map<string, number>();
    for (const id of picked) {
      const a = artistOf(id);
      if (a) counts.set(a, (counts.get(a) ?? 0) + 1);
    }
    const artistIds = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([a]) => a);
    out.push({ trackIds: limitRuns(flow(ctx, picked, rng), artistOf, MIX_MAX_IN_A_ROW), artistIds });
  }
  return out;
}

/**
 * Discover Weekly for a new listener (see discoverNeedsHistory): 30 of the freshest songs they haven't heard, at most
 * 2 per artist and 1 per album, with a little weekly variation and at most 30 % of last week's list again.
 */
export function starterDiscover(p: ListeningProfile, ctx: MadeForYouCtx, lastWeek: string[]): string[] {
  const rng = rngFor(ctx, 'starter-discover');
  const scored = starterPool(p, ctx).map((x) => ({ t: x.t, s: x.w * (0.85 + rng() * 0.3) })).sort((a, b) => b.s - a.s || (a.t.id < b.t.id ? -1 : 1));
  return pickDiscover(scored, lastWeek);
}

/* ------------------------------ queries ------------------------------ */

/** Qualifying plays (tracks, ≥ 30 s or unknown length) per track in the last `days` days up to `now`. */
function recentPlayCounts(userId: string, now: number, days: number): Map<string, { count: number; last: number }> {
  const out = new Map<string, { count: number; last: number }>();
  for (const r of db.iterate<{ item_id: string; started_at: string }>(
    `SELECT p.item_id, p.started_at FROM play_history p JOIN items i ON i.id = p.item_id
     WHERE p.user_id = ? AND i.type = 'track' AND p.started_at >= ? AND p.started_at <= ? AND (p.duration_ms IS NULL OR p.duration_ms >= ?)`,
    userId, new Date(now - days * DAY).toISOString(), new Date(now).toISOString(), MIN_PLAY_MS)) {
    const at = Date.parse(r.started_at);
    if (!Number.isFinite(at)) continue;
    const e = out.get(r.item_id);
    if (e) {
      e.count++;
      e.last = Math.max(e.last, at);
    } else out.set(r.item_id, { count: 1, last: at });
  }
  return out;
}

/** Every item the person has ever played (play history of any length, or marked played / counted). */
export function playedTrackIds(userId: string): Set<string> {
  const out = new Set<string>();
  for (const r of db.iterate<{ item_id: string }>(
    `SELECT item_id FROM user_data WHERE user_id = ? AND (played = 1 OR play_count > 0)
     UNION SELECT DISTINCT item_id FROM play_history WHERE user_id = ? AND item_id IS NOT NULL`, userId, userId)) out.add(r.item_id);
  return out;
}

/** Tracks added since `from` (and up to `to`, when given): id → added time. */
function addedSince(from: number, to?: number): Map<string, number> {
  const out = new Map<string, number>();
  const params = [new Date(from).toISOString(), ...(to != null ? [new Date(to).toISOString()] : [])];
  for (const r of db.iterate<{ id: string; added_at: string }>(
    `SELECT id, added_at FROM items WHERE type = 'track' AND added_at >= ?${to != null ? ' AND added_at <= ?' : ''}`, ...params)) {
    const at = Date.parse(r.added_at);
    if (Number.isFinite(at)) out.set(r.id, at);
  }
  return out;
}

/**
 * Every track released in the New releases window (90 days) before `now`, whoever listens: fresh.ts releasedWithin over
 * the track's date and year, else its album's. A reissue is not new: a track whose own year is earlier than the year
 * of that date (a 1975 recording on an album out in 2026) is left out. id → release time, a future date counted as
 * `now` and a bare year (this year) as 1 January, so songs with a real date come first. Library access is not applied
 * here: newReleaseSongs keeps what the person may hear.
 */
export function recentReleases(now: number): Map<string, number> {
  const out = new Map<string, number>();
  // Anything dated before the window's year can't qualify; the rest is decided by releasedWithin.
  const fromYear = new Date(now - RELEASED_DAYS * DAY).getUTCFullYear();
  for (const r of db.iterate<{ id: string; rel: string | null; yr: number | null; own_yr: number | null }>(
    `SELECT i.id, COALESCE(i.release_date, al.release_date) rel, COALESCE(i.year, al.year) yr, i.year own_yr
     FROM items i LEFT JOIN items al ON al.id = i.parent_id
     WHERE i.type = 'track' AND (COALESCE(i.release_date, al.release_date) >= ? OR COALESCE(i.year, al.year) >= ?)`, String(fromYear), fromYear)) {
    if (!releasedWithin(r.rel, r.yr, now, RELEASED_DAYS)) continue;
    const relYear = /^(\d{4})/.exec(r.rel?.trim() ?? '')?.[1];
    if (r.own_yr && r.own_yr > 1800 && relYear && r.own_yr < +relYear) continue; // a reissue or compilation
    const dated = /^\d{4}-\d{2}/.test(r.rel?.trim() ?? '');
    out.set(r.id, dated ? Math.min(now, releaseTime(r.rel, null)!) : Date.UTC(new Date(now).getUTCFullYear(), 0, 1));
  }
  return out;
}
