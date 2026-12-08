// Style profiles and the widening ladder: pure scoring of how close a track is to a seed's musical style.
import { RELATED_FAMILIES, familyRelation, type Family } from './genres.js';
import type { FeatureMap, TrackFeatures } from './featureMap.js';

export interface StyleProfile {
  /** Style id -> weight, sums to 1 (empty = unknown). */
  styles: Map<number, number>;
  /** Family -> weight, sums to 1 (empty = unknown). */
  families: Map<Family, number>;
  /** Unit-length sound centroid, in the caller's z-space. */
  z: Float64Array | null;
  /** Unit-length centroid of the sound vectors (stage 2), in the caller's z-space. */
  sound: Float64Array | null;
  /** Share of Christmas tracks, 0-1. */
  christmas: number;
  artistIds: Set<string>;
}

export const EMPTY_PROFILE: StyleProfile = { styles: new Map(), families: new Map(), z: null, sound: null, christmas: 0, artistIds: new Set() };

function normalise<K>(m: Map<K, number>): Map<K, number> {
  let sum = 0;
  for (const v of m.values()) sum += v;
  if (!(sum > 0)) return new Map();
  return new Map([...m].map(([k, v]) => [k, v / sum]));
}

function unit(v: Float64Array): Float64Array | null {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = Math.sqrt(n);
  if (!(n > 0) || !Number.isFinite(n)) return null;
  return v.map((x) => x / n);
}

/** Each style's share of a track: its styleWeights, or equal shares when it has none (hand-built tracks). */
function weightsOf(t: Pick<TrackFeatures, 'styles'> & { styleWeights?: number[] }): number[] {
  return t.styleWeights?.length === t.styles.length ? t.styleWeights : t.styles.map(() => 1 / t.styles.length);
}

/**
 * The profile of a set of tracks: each track spreads one unit of weight over its styles by their style weights. zOf
 * supplies a track's z-scored timbre and soundOf its z-scored sound vector.
 */
export function profileOf(map: FeatureMap, ids: string[], zOf?: (id: string) => Float64Array | undefined,
  soundOf?: (id: string) => Float64Array | undefined): StyleProfile {
  const styles = new Map<number, number>();
  const families = new Map<Family, number>();
  const artistIds = new Set<string>();
  let christmas = 0, n = 0, sum: Float64Array | null = null, soundSum: Float64Array | null = null;
  for (const id of ids) {
    const t = map.byId(id);
    if (!t) continue;
    n++;
    if (t.christmas) christmas++;
    if (t.artistId) artistIds.add(t.artistId);
    const w = weightsOf(t);
    t.styles.forEach((s, i) => {
      styles.set(s, (styles.get(s) ?? 0) + w[i]);
      const f = map.styleFamily(s);
      if (f) families.set(f, (families.get(f) ?? 0) + w[i]);
    });
    const z = zOf?.(id);
    if (z) {
      if (!sum) sum = new Float64Array(z.length);
      if (z.length === sum.length) for (let i = 0; i < z.length; i++) sum[i] += z[i];
    }
    const sv = soundOf?.(id);
    if (sv) {
      if (!soundSum) soundSum = new Float64Array(sv.length);
      if (sv.length === soundSum.length) for (let i = 0; i < sv.length; i++) soundSum[i] += sv[i];
    }
  }
  return { styles: normalise(styles), families: normalise(families), z: sum ? unit(sum) : null, sound: soundSum ? unit(soundSum) : null, christmas: n ? christmas / n : 0, artistIds };
}

/** wA of a, the rest of b. A side with no styles contributes nothing to styles and families (it is "unknown"). */
export function blendProfiles(a: StyleProfile, b: StyleProfile, wA: number): StyleProfile {
  const mix = <K>(x: Map<K, number>, y: Map<K, number>) => {
    const wx = x.size ? wA : 0, wy = y.size ? 1 - wA : 0;
    const out = new Map<K, number>();
    for (const [k, v] of x) out.set(k, (out.get(k) ?? 0) + v * wx);
    for (const [k, v] of y) out.set(k, (out.get(k) ?? 0) + v * wy);
    return normalise(out);
  };
  let z: Float64Array | null = a.z ?? b.z;
  if (a.z && b.z && a.z.length === b.z.length) z = unit(a.z.map((x, i) => x * wA + b.z![i] * (1 - wA))) ?? a.z;
  let sound: Float64Array | null = a.sound ?? b.sound;
  if (a.sound && b.sound && a.sound.length === b.sound.length) sound = unit(a.sound.map((x, i) => x * wA + b.sound![i] * (1 - wA))) ?? a.sound;
  return {
    styles: mix(a.styles, b.styles),
    families: mix(a.families, b.families),
    z,
    sound,
    christmas: a.christmas * wA + b.christmas * (1 - wA),
    artistIds: new Set([...a.artistIds, ...b.artistIds]),
  };
}

export function topFamily(p: StyleProfile): Family | null {
  let best: Family | null = null, w = 0;
  for (const [f, v] of p.families) if (v > w) { best = f; w = v; }
  return best;
}

/** 0-1 closeness of a track's styles to the profile, weighted by its style weights; 0.5 (neutral) when either side has no styles. */
export function styleSimilarity(map: FeatureMap, p: StyleProfile, t: Pick<TrackFeatures, 'styles'> & { styleWeights?: number[] }): number {
  if (!p.styles.size || !t.styles.length) return 0.5;
  const w = weightsOf(t);
  let total = 0;
  t.styles.forEach((s, i) => {
    let term = p.styles.get(s) ?? 0;
    const f = map.styleFamily(s);
    if (f) {
      term += (p.families.get(f) ?? 0) * 0.5;
      for (const r of RELATED_FAMILIES[f]) term += (p.families.get(r) ?? 0) * 0.2;
    }
    total += w[i] * term;
  });
  return Math.min(1, total);
}

/** 0 shares a style, 1 same family, 2 related family, 3 anything. */
export type LadderLevel = 0 | 1 | 2 | 3;

/**
 * How close a track is to the profile on the ladder. A track with no styles is on level 3, or on level 2 (related) when
 * its artist's `affinity` to the profile's artists (similar artists, 0-1) is at least 0.5.
 */
export function ladderLevel(map: FeatureMap, p: StyleProfile, t: Pick<TrackFeatures, 'styles'>, affinity?: number): LadderLevel {
  if (!t.styles.length) return (affinity ?? 0) >= 0.5 ? 2 : 3;
  if (!p.styles.size) return 3;
  if (t.styles.some((s) => (p.styles.get(s) ?? 0) > 0)) return 0;
  let level: LadderLevel = 3;
  for (const s of t.styles) {
    const f = map.styleFamily(s);
    for (const [pf, w] of p.families) {
      if (!(w > 0)) continue;
      const rel = familyRelation(f, pf);
      if (rel === 'same') return 1;
      if (rel === 'related') level = 2;
    }
  }
  return level;
}

/** How many items a ladder level needs before it is used: 5% of the pool, between 8 and 50. */
export function ladderMin(total: number): number {
  return Math.max(8, Math.min(50, Math.round(total * 0.05)));
}

/** Items of the closest level that has at least `min` of them (cumulative), else everything. */
export function narrowByLadder<T>(items: T[], levelOf: (x: T) => LadderLevel, min: number): { items: T[]; level: LadderLevel } {
  const levels = items.map(levelOf);
  for (const L of [0, 1, 2] as const) {
    if (levels.filter((l) => l <= L).length >= min) return { items: items.filter((_, i) => levels[i] <= L), level: L };
  }
  return { items, level: 3 };
}
