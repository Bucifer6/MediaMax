import { db } from '../../db.js';
import { logger } from '../../util/log.js';
import { SOUND_DIM, SOUND_VERSION } from '../dj/sound.js';
import type { Family } from './genres.js';
import { getFeatureMap, refreshFeatureMap, type FeatureMap } from './featureMap.js';
import { getLearnerState, isTrusted, setLearnerState, type LearnerState } from './learnerState.js';
export { isTrusted, MIN_HIGH_SAMPLES, OVERRIDE_MIN_PRECISION, OVERRIDE_MIN_SAMPLES, TRUST_ACCURACY } from './learnerState.js';
import { LEARNED_CHRISTMAS_MIN, LEARNED_HIGH, saveLearnedGenres, type GenreSource } from './trackGenres.js';

const log = logger('music');

/**
 * The k-nearest-neighbours learner: it predicts the style (and Christmas) of songs whose tags are missing or only
 * inherited from each song's sound vector, using the library's own tagged songs as examples. Pure TypeScript.
 */
/** v2: trust also needs override precision (states without it are not trusted until the next full run). */
export const LEARNER_VERSION = 2;
export const K = 15;
export const MAX_EXAMPLES = 10000;
export const MIN_EXAMPLES = 200;
export const MIN_FAMILIES = 2;
/** Examples whose label is only the album's count less than ones with the song's own or online tags. */
export const ALBUM_LABEL_WEIGHT = 0.6;
export const MIN_CONFIDENCE = 0.4;
export const STYLE_MIN_SHARE = 0.15;
export const MAX_LEARNED_STYLES = 3;
export const CHRISTMAS_MIN_EXAMPLES = 20;
export const CALIBRATION_SAMPLE = 2000;
/** A full run happens when the examples changed by this share, or after RETRAIN_DAYS when only their labels changed. */
export const RETRAIN_SHARE = 0.02;
export const RETRAIN_DAYS = 7;
/** Predictions between two yields to the event loop. */
const YIELD_EVERY = 50;

const EXAMPLE_SOURCES: ReadonlySet<GenreSource | null> = new Set(['own', 'musicbrainz', 'lastfm', 'listenbrainz', 'album']);
/** Examples the model is measured on: the song's own or online tags, not the album's. */
const HELD_OUT_SOURCES: ReadonlySet<GenreSource | null> = new Set(['own', 'musicbrainz', 'lastfm', 'listenbrainz']);

export interface Prediction {
  family: Family;
  /** The top family's share of all votes, 0 to 1. */
  confidence: number;
  /** The top family's styles with a share of all votes of at least STYLE_MIN_SHARE, heaviest first (stored scaled to sum to the confidence). */
  styles: { name: string; share: number }[];
  /** Vote share of neighbours that are Christmas music; 0 when the model has too few Christmas examples. */
  christmas: number;
}

export interface LearnerModel {
  n: number;
  /** Unit-length z-scored vectors, SOUND_DIM per example. */
  vecs: Float32Array;
  ids: string[];
  albumIds: (string | null)[];
  weight: number[];
  family: Family[];
  styles: number[][];
  styleWeights: number[][];
  christmas: boolean[];
  heldOut: boolean[];
  /** The family the example's album and artist genres alone give (null without one). */
  inherited: (Family | null)[];
  christmasCount: number;
  families: number;
  mean: Float64Array;
  std: Float64Array;
  /** 32-bit FNV-1a over the sorted `id:family` of the examples. */
  labelHash: number;
}

function fnv1a(parts: string[]): number {
  let h = 0x811c9dc5;
  for (const p of parts) {
    for (let i = 0; i < p.length; i++) h = Math.imul(h ^ p.charCodeAt(i), 0x01000193) >>> 0;
    h = Math.imul(h ^ 10, 0x01000193) >>> 0; // separator
  }
  return h >>> 0;
}

/** z-score with the library's mean and std, then unit length (a zero vector stays zero). */
function normalise(raw: ArrayLike<number>, mean: Float64Array, std: Float64Array, out: Float32Array, offset = 0) {
  let n = 0;
  for (let d = 0; d < SOUND_DIM; d++) {
    const z = (raw[d] - mean[d]) / std[d];
    out[offset + d] = z;
    n += z * z;
  }
  n = Math.sqrt(n);
  if (n > 0) for (let d = 0; d < SOUND_DIM; d++) out[offset + d] /= n;
}

export function buildModel(map: FeatureMap): LearnerModel | null {
  // Mean and standard deviation over every song that has a sound vector, not only the examples.
  const mean = new Float64Array(SOUND_DIM), m2 = new Float64Array(SOUND_DIM);
  let count = 0;
  const candidates: number[] = [];
  for (let i = 0; i < map.size; i++) {
    const v = map.sound(i);
    if (!v) continue;
    count++;
    for (let d = 0; d < SOUND_DIM; d++) {
      const delta = v[d] - mean[d];
      mean[d] += delta / count;
      m2[d] += delta * (v[d] - mean[d]);
    }
    const t = map.at(i);
    if (t.tagged.family && EXAMPLE_SOURCES.has(t.tagged.source)) candidates.push(i);
  }
  if (candidates.length < MIN_EXAMPLES) return null;
  const std = m2.map((s) => {
    const sd = Math.sqrt(s / count);
    return sd > 0 && Number.isFinite(sd) ? sd : 1;
  });
  // Repeatable thinning: sorted by id, every n-th.
  candidates.sort((a, b) => (map.at(a).id < map.at(b).id ? -1 : 1));
  const step = Math.ceil(candidates.length / MAX_EXAMPLES);
  const chosen = step > 1 ? candidates.filter((_, i) => i % step === 0) : candidates;
  const n = chosen.length;
  const model: LearnerModel = {
    n, vecs: new Float32Array(n * SOUND_DIM), ids: [], albumIds: [], weight: [], family: [], styles: [], styleWeights: [], christmas: [], heldOut: [], inherited: [],
    christmasCount: 0, families: 0, mean, std, labelHash: 0,
  };
  const families = new Set<Family>();
  chosen.forEach((idx, e) => {
    const t = map.at(idx);
    normalise(map.sound(idx)!, mean, std, model.vecs, e * SOUND_DIM);
    model.ids.push(t.id);
    model.albumIds.push(t.albumId);
    model.weight.push(t.tagged.source === 'album' ? ALBUM_LABEL_WEIGHT : 1);
    model.family.push(t.tagged.family!);
    model.styles.push(t.tagged.styles);
    model.styleWeights.push(t.tagged.weights);
    model.christmas.push(t.tagged.christmas);
    model.heldOut.push(HELD_OUT_SOURCES.has(t.tagged.source));
    model.inherited.push(t.tagged.inherited);
    families.add(t.tagged.family!);
    if (t.tagged.christmas) model.christmasCount++;
  });
  model.families = families.size;
  if (model.families < MIN_FAMILIES) return null;
  model.labelHash = fnv1a(model.ids.map((id, e) => `${id}:${model.family[e]}`));
  return model;
}

/** The vote of the K nearest examples to a unit vector, leaving out the song itself and its album. */
function vote(model: LearnerModel, map: FeatureMap, vec: Float32Array, selfId: string, albumId: string | null): Prediction | null {
  const simTop = new Float64Array(K).fill(-Infinity);
  const idxTop = new Int32Array(K).fill(-1);
  let minAt = 0;
  const { vecs, ids, albumIds, n } = model;
  for (let e = 0; e < n; e++) {
    if (ids[e] === selfId || (albumId !== null && albumIds[e] === albumId)) continue;
    let dot = 0;
    const o = e * SOUND_DIM;
    for (let d = 0; d < SOUND_DIM; d++) dot += vecs[o + d] * vec[d];
    if (dot <= simTop[minAt]) continue;
    simTop[minAt] = dot;
    idxTop[minAt] = e;
    minAt = 0;
    for (let k = 1; k < K; k++) if (simTop[k] < simTop[minAt]) minAt = k;
  }
  const byFamily = new Map<Family, number>();
  const byStyle = new Map<number, number>();
  let total = 0, xmas = 0;
  for (let k = 0; k < K; k++) {
    const e = idxTop[k];
    if (e < 0) continue;
    const v = model.weight[e] * Math.max(0, simTop[k]);
    if (v <= 0) continue;
    total += v;
    if (model.christmas[e]) xmas += v;
    const styles = model.styles[e], weights = model.styleWeights[e];
    for (let s = 0; s < styles.length; s++) {
      const part = v * weights[s];
      byStyle.set(styles[s], (byStyle.get(styles[s]) ?? 0) + part);
      const f = map.styleFamily(styles[s]);
      if (f) byFamily.set(f, (byFamily.get(f) ?? 0) + part);
    }
  }
  if (!(total > 0)) return null;
  let top: Family | null = null, topVotes = 0;
  for (const [f, v] of byFamily) if (v > topVotes) [top, topVotes] = [f, v];
  if (!top) return null;
  const styles = [...byStyle]
    .filter(([id]) => map.styleFamily(id) === top)
    .map(([id, v]) => ({ name: map.styleName(id), share: v / total }))
    .filter((s) => s.share >= STYLE_MIN_SHARE)
    .sort((a, b) => b.share - a.share)
    .slice(0, MAX_LEARNED_STYLES);
  return { family: top, confidence: topVotes / total, styles, christmas: model.christmasCount >= CHRISTMAS_MIN_EXAMPLES ? xmas / total : 0 };
}

export function predict(model: LearnerModel, map: FeatureMap, idx: number): Prediction | null {
  const raw = map.sound(idx);
  if (!raw) return null;
  const vec = new Float32Array(SOUND_DIM);
  normalise(raw, model.mean, model.std, vec);
  const t = map.at(idx);
  return vote(model, map, vec, t.id, t.albumId);
}

export interface Evaluation {
  samples: number;
  accuracy: number;
  highSamples: number;
  highAccuracy: number;
  /** High-confidence predictions whose family differs from the one the song's album and artist alone give... */
  overrideSamples: number;
  /** ...and the share of them that match the song's own or online tags. */
  overridePrecision: number;
}

/** A repeatable sample (every n-th) of the examples with their own or online tags. */
function evaluationSample(model: LearnerModel, sample: number): number[] {
  const held: number[] = [];
  for (let e = 0; e < model.n; e++) if (model.heldOut[e]) held.push(e);
  const step = Math.max(1, Math.ceil(held.length / Math.max(1, sample)));
  return held.filter((_, i) => i % step === 0);
}

class Tally {
  samples = 0; right = 0; highSamples = 0; highRight = 0; overrides = 0; overridesRight = 0;
  /** `truth`: the example's family from its own or online tags; `inherited`: the family its album and artist alone give. */
  add(p: Prediction | null, truth: Family, inherited: Family | null) {
    if (!p) return;
    this.samples++;
    const ok = p.family === truth;
    if (ok) this.right++;
    if (p.confidence >= LEARNED_HIGH) {
      this.highSamples++;
      if (ok) this.highRight++;
      // The case trust unlocks: a confident prediction that would move the song away from its inherited family.
      if (inherited && p.family !== inherited) {
        this.overrides++;
        if (ok) this.overridesRight++;
      }
    }
  }
  result(): Evaluation {
    return {
      samples: this.samples, accuracy: this.samples ? this.right / this.samples : 0,
      highSamples: this.highSamples, highAccuracy: this.highSamples ? this.highRight / this.highSamples : 0,
      overrideSamples: this.overrides, overridePrecision: this.overrides ? this.overridesRight / this.overrides : 0,
    };
  }
}

function predictExample(model: LearnerModel, map: FeatureMap, e: number) {
  return vote(model, map, model.vecs.subarray(e * SOUND_DIM, (e + 1) * SOUND_DIM), model.ids[e], model.albumIds[e]);
}

/** How well the model predicts the family of held-out examples (their own album left out). Blocks: the scripts use it; the task uses the yielding version. */
export function evaluate(model: LearnerModel, map: FeatureMap, sample = CALIBRATION_SAMPLE): Evaluation {
  const tally = new Tally();
  for (const e of evaluationSample(model, sample)) tally.add(predictExample(model, map, e), model.family[e], model.inherited[e]);
  return tally.result();
}

const yieldLoop = () => new Promise<void>((r) => setImmediate(r));

async function evaluateAsync(model: LearnerModel, map: FeatureMap, onProgress: (share: number) => void): Promise<Evaluation> {
  const tally = new Tally();
  const picks = evaluationSample(model, CALIBRATION_SAMPLE);
  for (let i = 0; i < picks.length; i++) {
    tally.add(predictExample(model, map, picks[i]), model.family[picks[i]], model.inherited[picks[i]]);
    if ((i + 1) % YIELD_EVERY === 0) {
      onProgress((i + 1) / picks.length);
      await yieldLoop();
    }
  }
  return tally.result();
}

/**
 * Predict the style of every song whose tags are missing or only inherited and store it as learned tags. A full run
 * replaces all learned tags and recalibrates trust; otherwise only songs without learned tags are predicted.
 * `progress` gets 0 to 100. Yields to the event loop after every 50 predictions.
 */
export async function learnStyles(progress?: (p: number) => void, opts: { force?: boolean } = {}): Promise<{ predicted: number; full: boolean; accuracy: number | null }> {
  progress?.(0);
  const map = getFeatureMap();
  const prev = getLearnerState();
  const model = buildModel(map);
  const hadRows = !!db.get("SELECT 1 FROM track_genres WHERE source = 'learned' LIMIT 1");

  if (!model) {
    saveLearnedGenres(new Map(), { replaceAll: true });
    setLearnerState({
      version: LEARNER_VERSION, soundVersion: SOUND_VERSION, examples: 0, labelHash: 0, fullAt: Date.now(), trusted: false,
      accuracy: null, highAccuracy: null, samples: 0, highSamples: 0, overrideSamples: 0, overridePrecision: null, predicted: 0,
    });
    if (hadRows || isTrusted(prev)) refreshFeatureMap();
    progress?.(100);
    return { predicted: 0, full: true, accuracy: null };
  }

  const full = !!opts.force || !prev || prev.version !== LEARNER_VERSION || prev.soundVersion !== SOUND_VERSION
    || Math.abs(model.n - prev.examples) >= RETRAIN_SHARE * Math.max(1, prev.examples)
    || (model.labelHash !== prev.labelHash && Date.now() - prev.fullAt > RETRAIN_DAYS * 86400_000);

  // Targets by id: the feature map may reload in place while this run yields.
  const have = full ? new Set<string>() : new Set(db.all<{ item_id: string }>("SELECT DISTINCT item_id FROM track_genres WHERE source = 'learned'").map((r) => r.item_id));
  const targets: string[] = [];
  for (let i = 0; i < map.size; i++) {
    const t = map.at(i);
    if (t.hasSound && t.learnable && !have.has(t.id)) targets.push(t.id);
  }
  const predictShare = full ? 80 : 100;
  const predictions = new Map<string, { name: string; count: number }[]>();
  for (let i = 0; i < targets.length; i++) {
    const t = map.byId(targets[i]);
    const p = t?.hasSound ? predict(model, map, t.idx) : null;
    if (t && p && p.confidence >= (t.tagged.family ? LEARNED_HIGH : MIN_CONFIDENCE) && p.styles.length) {
      // Counts sum to about 1000 x confidence, so the vote sees the prediction's confidence however many styles share it.
      const kept = p.styles.reduce((a, s) => a + s.share, 0);
      const tags = p.styles.map((s) => ({ name: s.name, count: Math.round((1000 * p.confidence * s.share) / kept) }));
      if (p.christmas >= LEARNED_CHRISTMAS_MIN) tags.push({ name: 'Christmas', count: Math.round(1000 * p.christmas) });
      predictions.set(t.id, tags);
    }
    if ((i + 1) % YIELD_EVERY === 0) {
      progress?.(Math.round(((i + 1) / targets.length) * predictShare));
      await yieldLoop();
    }
  }

  let state: LearnerState;
  if (full) {
    const ev = await evaluateAsync(model, map, (s) => progress?.(80 + Math.round(s * 20)));
    state = {
      version: LEARNER_VERSION, soundVersion: SOUND_VERSION, examples: model.n, labelHash: model.labelHash, fullAt: Date.now(),
      trusted: isTrusted(ev), accuracy: ev.samples ? ev.accuracy : null, highAccuracy: ev.highSamples ? ev.highAccuracy : null,
      samples: ev.samples, highSamples: ev.highSamples, overrideSamples: ev.overrideSamples,
      overridePrecision: ev.overrideSamples ? ev.overridePrecision : null, predicted: predictions.size,
    };
  } else {
    state = { ...prev!, predicted: prev!.predicted + predictions.size };
  }
  saveLearnedGenres(predictions, { replaceAll: full });
  setLearnerState(state);
  if (predictions.size || (full && hadRows) || isTrusted(state) !== isTrusted(prev)) refreshFeatureMap();
  progress?.(100);
  const fmt = (x: number | null | undefined) => (x == null ? 'n/a' : x.toFixed(2));
  log.info(`Learner: ${predictions.size} songs predicted (${full ? 'full' : 'incremental'}) from ${model.n} examples${full
    ? `, accuracy ${fmt(state.accuracy)}, override precision ${fmt(state.overridePrecision)} of ${state.overrideSamples ?? 0}, trusted ${isTrusted(state)}` : ''}`);
  return { predicted: predictions.size, full, accuracy: state.accuracy };
}
