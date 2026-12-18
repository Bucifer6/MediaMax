import type { TrackAnalysis } from '@mediamax/shared';
import { db } from '../../db.js';
import { logger } from '../../util/log.js';
import { nowIso } from '../../util/misc.js';
import { chroma, energyScore, estimateKey, estimateTempo, loudness, mixPoints, onsetEnvelope, timbre } from './dsp.js';
import { invalidate as invalidateFeatures } from '../music/featureMap.js';
import { measureWindows } from './mixProfile.js';
import { detectPhrases, trackCues } from './phrases.js';
import { sliceExcerpts, soundVectorAsync } from './sound.js';
import { RATE, SOUND_BACKFILL_PER_RUN, decodeWindow, saveSound, soundAll, soundPending } from './soundAnalysis.js';
import { gridFromBeats } from './beatThis.js';
import { beatModel, type BeatResult } from './beatModel.js';
import { getSettings } from '../settings.js';

const log = logger('dj');
/**
 * Bump when the algorithm changes so tracks are re-analysed. Older analyses stay usable until then: they are
 * upgraded lazily (on demand when a mix uses them, plus a throttled batch per background run), never all at once.
 * v3: phrase structure + downbeat.
 * v5: local spectral, vocal and groove windows, gated mono loudness.
 * v6: loudness-weighted band densities, per-window RMS contour, 16th-note swing and recurrence-checked section labels.
 * v4: beat-grid and key-detection fixes (DJ lite), cue points for automix and the radio host's talk-over window.
 *
 * beat_model records the optional Beat This! model's part (beatModel.ts): NULL = not run, 'applied' = the grid and
 * downbeat come from it, 'kept' = it ran but found no steady beat to improve on, 'failed' = it failed on this file.
 * With the model on, background runs refine tracks whose beat_model is NULL (a capped batch per run, as upgrades).
 */
export const ANALYSIS_VERSION = 6;
/** Background runs re-analyse at most this many outdated (but still usable) tracks; new/changed files are not capped. */
const UPGRADE_PER_RUN = 150;

/** Columns added after the original table (added in place so no schema migration number is needed). */
let columnsReady = false;
export function ensureAnalysisColumns() {
  if (columnsReady) return;
  const have = new Set(db.all<{ name: string }>('PRAGMA table_info(track_analysis)').map((c) => c.name));
  if (!have.has('phrases')) db.exec('ALTER TABLE track_analysis ADD COLUMN phrases TEXT');
  if (!have.has('downbeat_ms')) db.exec('ALTER TABLE track_analysis ADD COLUMN downbeat_ms INTEGER');
  if (!have.has('beat_model')) db.exec('ALTER TABLE track_analysis ADD COLUMN beat_model TEXT');
  if (!have.has('mix_profile')) db.exec('ALTER TABLE track_analysis ADD COLUMN mix_profile TEXT');
  columnsReady = true;
}
/** Longest stretch decoded per track (long DJ sets/podcasts are capped). */
const MAX_SECONDS = 15 * 60;

/** Decode a file (at most `maxSeconds` of it) to mono float PCM at `RATE`. */
export const decodePcm = (file: string, maxSeconds = MAX_SECONDS): Promise<Float32Array> => decodeWindow(file, 0, maxSeconds * 1000, 120000);

/**
 * Run the full analysis on PCM (exported for tests). `beats`: the Beat This! model's beats and downbeats for the same
 * audio (s), when it ran: they correct the tempo's metrical level, the beat phase and the bar phase of the DSP grid.
 */
export function analysePcm(pcm: Float32Array, durationMs?: number, beats?: BeatResult | null) {
  const dur = durationMs ?? Math.round((pcm.length / RATE) * 1000);
  const l = loudness(pcm, RATE);
  const meter = measureWindows();
  const { env, fps, low } = onsetEnvelope(pcm, RATE, 1024, 256, meter.observe);
  const tempo = estimateTempo(env, fps, low);
  const key = estimateKey(chroma(pcm, RATE));
  const points = mixPoints(l, Math.min(dur, Math.round((pcm.length / RATE) * 1000)));
  // Tracks longer than the decoded window: the real ending lies beyond what we heard.
  if (dur > (pcm.length / RATE) * 1000 + 2000) {
    points.cueOutMs = dur;
    points.outroStartMs = null;
  }
  let beatOffsetMs = tempo.beatOffsetMs != null ? tempo.beatOffsetMs + 90 : null;
  let bpm = tempo.bpm, bpmConfidence = tempo.confidence;
  const grid = beats ? gridFromBeats(beats.beats, beats.downbeats, { bpm, beatOffsetMs }) : null;
  if (grid) {
    bpm = grid.bpm;
    beatOffsetMs = grid.beatOffsetMs;
    bpmConfidence = Math.max(bpmConfidence, grid.fit);
  }
  if (!grid && bpm && beatOffsetMs != null) beatOffsetMs = meter.kickOffset(bpm, beatOffsetMs);
  const structure = bpm && beatOffsetMs != null
    ? detectPhrases(pcm, RATE, bpm, beatOffsetMs, { startMs: points.cueInMs, endMs: Math.min(points.cueOutMs, Math.round((pcm.length / RATE) * 1000)), downbeatMs: grid?.downbeatMs ?? null })
    : { phrases: [], downbeatMs: null as number | null };
  const mixProfile = meter.finish(pcm, RATE, fps, bpm, beatOffsetMs);
  const texture = timbre(pcm, RATE);
  const brightness = texture?.at(-2) ?? 0;
  const intensity = energyScore(mixProfile.lufs ?? l.meanDb, env, fps);
  return {
    mixProfile,
    bpm, bpmConfidence, beatOffsetMs, key: key.key, camelot: key.camelot,
    energy: Math.round(1000 * (0.9 * intensity + 0.1 * Math.min(1, brightness * 3))) / 1000, timbre: texture, loudnessDb: Math.round(l.meanDb * 10) / 10, durationMs: dur, ...points,
    downbeatMs: structure.downbeatMs, phrases: structure.phrases.length ? structure.phrases : null,
    beatModel: beats === undefined ? null : beats === null ? 'failed' as const : grid ? 'applied' as const : 'kept' as const,
  };
}

const toAnalysis = (r: any): TrackAnalysis => {
  const a: TrackAnalysis = {
    itemId: r.item_id, bpm: r.bpm, bpmConfidence: r.bpm_confidence, beatOffsetMs: r.beat_offset_ms, key: r.key_name, camelot: r.camelot, energy: r.energy,
    loudnessDb: r.loudness_db, cueInMs: r.cue_in_ms, cueOutMs: r.cue_out_ms, introEndMs: r.intro_end_ms, outroStartMs: r.outro_start_ms,
    durationMs: r.duration_ms, analyzedAt: r.analyzed_at, timbre: r.timbre ? JSON.parse(r.timbre) : null,
    downbeatMs: r.downbeat_ms ?? null, phrases: r.phrases ? JSON.parse(r.phrases) : null,
    mixProfile: r.mix_profile ? JSON.parse(r.mix_profile) : null,
    beatSource: r.beat_model === 'applied' ? 'beat-this' : 'dsp',
  };
  a.cues = trackCues(a);
  return a;
};

/** The few analysis fields mix ordering scores on (no phrases), for whole-library candidate lists. */
export interface MixFeatures {
  bpm: number | null;
  bpmConfidence: number;
  camelot: string | null;
  energy: number;
  timbre: number[] | null;
}

/** True when a stored analysis predates the current algorithm (still usable, upgraded lazily). */
export function analysisOutdated(itemId: string): boolean {
  const r = db.get<{ version: number }>('SELECT version FROM track_analysis WHERE item_id = ? AND error IS NULL', itemId);
  return !!r && r.version < ANALYSIS_VERSION;
}

export function getAnalysis(itemId: string): TrackAnalysis | null {
  ensureAnalysisColumns();
  const r = db.get('SELECT * FROM track_analysis WHERE item_id = ? AND error IS NULL', itemId);
  return r ? toAnalysis(r) : null;
}

export function getAnalyses(ids: string[]): Map<string, TrackAnalysis> {
  ensureAnalysisColumns();
  const out = new Map<string, TrackAnalysis>();
  if (!ids.length) return out;
  // One JSON parameter, not a `?` per id: one prepared statement whatever the number of ids.
  for (const r of db.all('SELECT * FROM track_analysis WHERE error IS NULL AND item_id IN (SELECT value FROM json_each(?))', JSON.stringify(ids))) out.set(r.item_id, toAnalysis(r));
  return out;
}

/** True when the last attempt on the current file failed (undecodable, too short): not retried until the file changes. */
function analysisFailed(itemId: string): boolean {
  const r = db.get<{ ok: number }>(
    `SELECT 1 ok FROM track_analysis a JOIN media m ON m.item_id = a.item_id WHERE a.item_id = ? AND a.error IS NOT NULL AND a.version >= ? AND a.media_mtime IS m.mtime LIMIT 1`,
    itemId, ANALYSIS_VERSION);
  return !!r;
}

/** On-demand analyses (API requests): one per track at a time, at most this many decodes in parallel. */
const ON_DEMAND_SLOTS = 2;
const inflight = new Map<string, Promise<TrackAnalysis | null>>();
let activeOnDemand = 0;
const slotWaiters: (() => void)[] = [];

/**
 * Analyse a track for an API request: the stored analysis when it is current, else analyse it now (deduplicated
 * per track and throttled). Null when it cannot be analysed (not a local file, undecodable, shorter than 5 s).
 */
export async function analyseOnDemand(itemId: string): Promise<TrackAnalysis | null> {
  const have = getAnalysis(itemId);
  if (have && !analysisOutdated(itemId) && !analysisStale(itemId)) return have;
  if (!have && analysisFailed(itemId)) return null;
  let p = inflight.get(itemId);
  if (!p) {
    p = (async () => {
      if (activeOnDemand >= ON_DEMAND_SLOTS) await new Promise<void>((r) => slotWaiters.push(r));
      activeOnDemand++;
      try {
        return (await analyseTrack(itemId)) ?? getAnalysis(itemId);
      } finally {
        activeOnDemand--;
        slotWaiters.shift()?.();
        inflight.delete(itemId);
      }
    })();
    inflight.set(itemId, p);
  }
  return p;
}

/** True when the file changed since it was analysed. */
function analysisStale(itemId: string): boolean {
  return !!db.get(`SELECT 1 FROM track_analysis a JOIN media m ON m.item_id = a.item_id WHERE a.item_id = ? AND a.media_mtime IS NOT m.mtime LIMIT 1`, itemId);
}

/** The Beat This! model can run for background analysis now (turned on, downloaded, runtime there). */
function beatModelOn(): boolean {
  return beatModel().usable(getSettings().djAnalysis);
}

/** Tracks whose current analysis used the beat model, of all analysed tracks. */
export function beatModelCounts(): { refined: number; analyzed: number } {
  ensureAnalysisColumns();
  const r = db.get<{ refined: number; analyzed: number }>("SELECT SUM(CASE WHEN beat_model = 'applied' THEN 1 ELSE 0 END) refined, COUNT(*) analyzed FROM track_analysis WHERE error IS NULL");
  return { refined: r?.refined ?? 0, analyzed: r?.analyzed ?? 0 };
}

/** Run a write for a track only if it still exists (a rescan may delete it during the decode): false when it is gone. */
function whileExists(itemId: string, write: () => void): boolean {
  return db.tx(() => {
    if (!db.get('SELECT 1 FROM items WHERE id = ?', itemId)) return false;
    write();
    return true;
  });
}

/**
 * Analyse one track (by item id) and store the result. A track deleted meanwhile is skipped (null). useModel: also run the Beat This! model when it is on (the
 * background runs do; requests that wait for the result don't). withSound (the background run only) also measures the
 * sound from the same decode when the track has no current measurement (a re-analysis for a beat-model or version
 * upgrade keeps it); on-demand analyses leave it to the next background run (soundAll), so a request never waits for it.
 */
export async function analyseTrack(itemId: string, { useModel = false, withSound = false }: { useModel?: boolean; withSound?: boolean } = {}): Promise<TrackAnalysis | null> {
  const m = db.get<{ path: string; mtime: number; duration_ms: number | null }>("SELECT m.path, m.mtime, m.duration_ms FROM media m JOIN items i ON i.id = m.item_id WHERE i.id = ? AND i.type = 'track' AND m.path IS NOT NULL LIMIT 1", itemId);
  if (!m) return null;
  ensureAnalysisColumns();
  const measureSound = withSound && soundPending(itemId);
  try {
    const model = useModel && beatModelOn();
    const beatsP = model ? beatModel().detect(m.path, getSettings().djAnalysis) : undefined;
    const pcm = await decodePcm(m.path);
    if (pcm.length < RATE * 5) throw new Error('Too short to analyse');
    const beats = beatsP ? await beatsP : undefined;
    await new Promise((r) => setImmediate(r)); // let pending requests run before the (synchronous) DSP
    // 0 or missing = unknown (piped or streamed files): analysePcm then uses the decoded length.
    const a = analysePcm(pcm, m.duration_ms && m.duration_ms > 0 ? m.duration_ms : undefined, beats);
    const stored = whileExists(itemId, () => db.run(
      `INSERT OR REPLACE INTO track_analysis (item_id, media_mtime, version, bpm, bpm_confidence, beat_offset_ms, key_name, camelot, energy, loudness_db, cue_in_ms, cue_out_ms, intro_end_ms, outro_start_ms, duration_ms, analyzed_at, timbre, phrases, downbeat_ms, beat_model, mix_profile, error)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      itemId, m.mtime, ANALYSIS_VERSION, a.bpm, a.bpmConfidence, a.beatOffsetMs, a.key, a.camelot, a.energy, a.loudnessDb, a.cueInMs, a.cueOutMs, a.introEndMs, a.outroStartMs, a.durationMs, nowIso(), a.timbre ? JSON.stringify(a.timbre) : null,
      a.phrases ? JSON.stringify(a.phrases) : null, a.downbeatMs, a.beatModel, JSON.stringify(a.mixProfile),
    ));
    if (!stored) return null;
    invalidateFeatures([itemId]);
    if (measureSound) {
      // The sound is measured from the PCM already decoded, after a yield so the two DSP passes are separate
      // blocks; its failure never fails the DJ analysis.
      try {
        const v = await soundVectorAsync(sliceExcerpts(pcm, RATE, a.durationMs), RATE);
        saveSound(itemId, m.mtime, v, v ? undefined : 'Silent or too short to measure');
      } catch (e) {
        saveSound(itemId, m.mtime, null, (e as Error).message);
      }
    }
    return getAnalysis(itemId);
  } catch (e) {
    const stored = whileExists(itemId, () => db.run(
      "INSERT OR REPLACE INTO track_analysis (item_id, media_mtime, version, analyzed_at, error) VALUES (?, ?, ?, ?, ?)",
      itemId, m.mtime, ANALYSIS_VERSION, nowIso(), (e as Error).message.slice(0, 300),
    ));
    if (!stored) return null;
    invalidateFeatures([itemId]); // a failed re-analysis replaces a previous good row
    if (measureSound) saveSound(itemId, m.mtime, null, (e as Error).message);
    log.warn(`Analysis failed for ${m.path}: ${(e as Error).message}`);
    return null;
  }
}

const pendingSql = (model = false) => `FROM items i JOIN media m ON m.item_id = i.id
  LEFT JOIN track_analysis a ON a.item_id = i.id
  WHERE i.type = 'track' AND +m.path IS NOT NULL AND (a.item_id IS NULL OR a.version < ${ANALYSIS_VERSION} OR a.media_mtime IS NOT m.mtime${model ? ' OR (a.error IS NULL AND a.beat_model IS NULL)' : ''})`;
const PENDING_SQL = pendingSql();
/** Pending because the file is new or changed (not just an older algorithm version). Failed attempts are not retried until the file changes. */
const NEEDS_FULL = `(a.item_id IS NULL OR a.media_mtime IS NOT m.mtime)`;

let running = false;

export function analysisStatus() {
  const total = db.get<{ n: number }>("SELECT COUNT(*) n FROM items i WHERE i.type = 'track' AND EXISTS (SELECT 1 FROM media m WHERE m.item_id = i.id AND +m.path IS NOT NULL)")?.n ?? 0;
  // Outdated-but-usable analyses count as analysed (they are upgraded lazily).
  const pending = db.get<{ n: number }>(`SELECT COUNT(DISTINCT i.id) n ${PENDING_SQL} AND ${NEEDS_FULL}`)?.n ?? 0;
  // Failed for the file as it is now (a changed file is retried, so an older failure is not counted).
  const failed = db.get<{ n: number }>("SELECT COUNT(*) n FROM items i JOIN track_analysis a ON a.item_id = i.id WHERE i.type = 'track' AND a.error IS NOT NULL AND EXISTS (SELECT 1 FROM media m WHERE m.item_id = i.id AND +m.path IS NOT NULL AND a.media_mtime IS m.mtime)")?.n ?? 0;
  return { analyzed: Math.max(0, total - pending), total, failed, running };
}

/**
 * New or changed tracks waiting for their first analysis (not older-version upgrades, not failures already tried): no
 * analysis, or none of the track's files has the mtime it stored. analyseTrack stores the mtime of one file, so a track
 * with two files (different mtimes) would otherwise wait for ever and every scan would start an analysis run.
 */
export function newTracksPending(): number {
  return db.get<{ n: number }>(`SELECT COUNT(*) n FROM items i LEFT JOIN track_analysis a ON a.item_id = i.id
    WHERE i.type = 'track' AND EXISTS (SELECT 1 FROM media m WHERE m.item_id = i.id AND +m.path IS NOT NULL)
    AND (a.item_id IS NULL OR NOT EXISTS (SELECT 1 FROM media m WHERE m.item_id = i.id AND +m.path IS NOT NULL AND m.mtime IS a.media_mtime))`)?.n ?? 0;
}

/** Analyse every new/changed track (two at a time). */
export async function analyseAll(onProgress?: (p: number) => void, limit = Infinity, filter?: (mediaPath: string) => boolean, upgradeCap = UPGRADE_PER_RUN): Promise<number> {
  if (running) return 0;
  running = true;
  try {
    // New/changed files first and uncapped; tracks that only have an older-version analysis are upgraded a
    // batch at a time so a version bump never re-analyses the whole library in one go.
    // With the beat model on, tracks it hasn't refined yet count as upgrades (a capped batch per run).
    ensureAnalysisColumns();
    const model = beatModelOn();
    const rows = db.all<{ id: string; path: string; needs_full: number }>(`SELECT i.id, MIN(m.path) path, MAX(${NEEDS_FULL}) needs_full ${pendingSql(model)} GROUP BY i.id ORDER BY needs_full DESC, i.added_at DESC`)
      .filter((r) => !filter || filter(r.path));
    const fresh = rows.filter((r) => r.needs_full).map((r) => r.id);
    const upgrades = rows.filter((r) => !r.needs_full).map((r) => r.id).slice(0, upgradeCap);
    const ids = [...fresh, ...upgrades].slice(0, limit === Infinity ? undefined : limit);
    let done = 0;
    const queue = [...ids];
    const worker = async () => {
      for (let id = queue.shift(); id; id = queue.shift()) {
        try {
          await analyseTrack(id, { useModel: model, withSound: true });
        } catch (e) {
          log.warn(`Analysis of ${id} failed: ${(e as Error).message}`); // one track never stops the run
        }
        onProgress?.(Math.round((++done / ids.length) * 60));
      }
    };
    await Promise.all([worker(), worker()]);
    if (ids.length) log.info(`Analysed ${ids.length} track(s) for DJ mode`);
    // Then the sound of every track that has none yet (new files and the back-fill of older analyses).
    await soundAll((p) => onProgress?.(60 + Math.round(p * 0.4)), SOUND_BACKFILL_PER_RUN, filter);
    return ids.length;
  } finally {
    running = false;
  }
}

/** Upgrade outdated analyses of tracks a mix is about to use, one at a time in the background (fire-and-forget). */
const upgradeQueue = new Set<string>();
let upgrading = false;
export function upgradeLazily(ids: string[], max = 8) {
  ensureAnalysisColumns();
  for (const id of ids) {
    if (upgradeQueue.size >= 200) break;
    if (analysisOutdated(id)) upgradeQueue.add(id);
    if (--max <= 0) break;
  }
  if (upgrading || !upgradeQueue.size) return;
  upgrading = true;
  void (async () => {
    try {
      for (const id of upgradeQueue) {
        upgradeQueue.delete(id);
        if (running) break; // the background task is on it
        await analyseTrack(id);
      }
    } finally {
      upgrading = false;
    }
  })();
}
