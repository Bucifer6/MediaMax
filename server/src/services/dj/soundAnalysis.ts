/** Measuring every song's sound (stage 2): decodes excerpts, measures them (sound.ts) and stores the vector in track_sound. */
import { spawn } from 'node:child_process';
import { db } from '../../db.js';
import { config } from '../../config.js';
import { logger } from '../../util/log.js';
import { lowPriority } from '../../util/lowPriority.js';
import { nowIso } from '../../util/misc.js';
import { invalidate as invalidateFeatures } from '../music/featureMap.js';
import { zeroNonFinite } from './dsp.js';
import { EXCERPT_SECONDS, SOUND_DIM, SOUND_VERSION, excerptWindows, soundVectorAsync } from './sound.js';

const log = logger('dj');
/** Sample rate of the decoded PCM (decodeWindow); analysis.ts measures at the same rate. */
export const RATE = 11025;
/** Background runs measure at most this many tracks that have no sound yet (new files first). */
export const SOUND_BACKFILL_PER_RUN = 3000;

/** A little-endian float32 BLOB. */
export function encodeVector(v: number[]): Uint8Array {
  const out = new Uint8Array(v.length * 4);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < v.length; i++) dv.setFloat32(i * 4, v[i], true);
  return out;
}

/**
 * The stored vector, or null unless the BLOB is exactly SOUND_DIM finite float32 values: one NaN would poison the
 * learner's statistics and the radio's sound index for every song. soundAll measures such a track again.
 */
export function decodeVector(b: Uint8Array | null): Float32Array | null {
  if (!b || b.byteLength !== SOUND_DIM * 4) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out = new Float32Array(SOUND_DIM);
  for (let i = 0; i < SOUND_DIM; i++) {
    out[i] = dv.getFloat32(i * 4, true);
    if (!Number.isFinite(out[i])) return null;
  }
  return out;
}

/**
 * Delete stored measurements whose vector cannot be used (wrong size, NaN or Inf), so they count as pending again.
 * Reads 5,000 rows at a time and yields between them (about 15 ms each).
 */
async function dropUnusableVectors(): Promise<number> {
  const bad: string[] = [];
  let after = '';
  for (;;) {
    const rows = db.all<{ item_id: string; vector: Uint8Array | null }>(
      `SELECT item_id, vector FROM track_sound WHERE version = ${SOUND_VERSION} AND error IS NULL AND item_id > ? ORDER BY item_id LIMIT 5000`, after);
    for (const r of rows) if (!decodeVector(r.vector)) bad.push(r.item_id);
    if (rows.length < 5000) break;
    after = rows[rows.length - 1].item_id;
    await new Promise((r) => setImmediate(r));
  }
  if (!bad.length) return 0;
  db.tx(() => {
    for (const id of bad) db.run(`DELETE FROM track_sound WHERE item_id = ? AND version = ${SOUND_VERSION} AND error IS NULL`, id);
  });
  log.warn(`Measuring the sound again of ${bad.length} track(s) whose stored vector is unusable`);
  return bad.length;
}

/**
 * Store a measurement (or the reason there is none). Skipped when the track was deleted meanwhile. The track's learned
 * style came from its previous sound: it is dropped with it, so the learner's next run predicts the track again.
 */
export function saveSound(itemId: string, mtime: number | null, vector: number[] | null, error?: string): void {
  const saved = db.tx(() => {
    if (!db.get('SELECT 1 FROM items WHERE id = ?', itemId)) return false;
    db.run("DELETE FROM track_genres WHERE item_id = ? AND source = 'learned'", itemId);
    db.run(
      'INSERT OR REPLACE INTO track_sound (item_id, media_mtime, version, vector, analyzed_at, error) VALUES (?, ?, ?, ?, ?, ?)',
      itemId, mtime, SOUND_VERSION, vector ? encodeVector(vector) : null, nowIso(), vector ? null : (error ?? 'Not measurable').slice(0, 300),
    );
    return true;
  });
  if (saved) invalidateFeatures([itemId]);
}

/**
 * Decode `lengthMs` of a file from `startMs` to mono float PCM at 11025 Hz (seek before the input: fast, no full
 * decode), at low CPU priority: background work, playback and transcodes come first.
 */
export function decodeWindow(file: string, startMs: number, lengthMs: number, timeoutMs = 60000): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const seek = startMs ? ['-ss', (startMs / 1000).toFixed(3)] : [];
    const p = lowPriority(spawn(config.ffmpeg, ['-v', 'error', '-nostdin', '-threads', '1', ...seek, '-i', file, '-t', (lengthMs / 1000).toFixed(3), '-map', '0:a:0', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'] }));
    const chunks: Buffer[] = [];
    let size = 0;
    let err = '';
    p.stdout.on('data', (c: Buffer) => {
      chunks.push(c);
      size += c.length;
    });
    p.stderr.on('data', (d) => (err = (err + d).slice(-500)));
    const t = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.on('error', (e) => {
      clearTimeout(t);
      reject(e);
    });
    p.on('close', (code) => {
      clearTimeout(t);
      if (code !== 0 && !size) return reject(new Error(err.trim() || `ffmpeg exited with ${code}`));
      const buf = Buffer.concat(chunks, size);
      const aligned = new Uint8Array(buf.length - (buf.length % 4));
      aligned.set(buf.subarray(0, aligned.length));
      const pcm = new Float32Array(aligned.buffer);
      zeroNonFinite(pcm); // NaN/Inf samples from float files would poison every measurement
      resolve(pcm);
    });
  });
}

/** One low-priority FFmpeg call per window; windows that decode to nothing (past the end) are left out. */
export async function decodeExcerpts(file: string, windows: { startMs: number; lengthMs: number }[]): Promise<Float32Array[]> {
  const out: Float32Array[] = [];
  for (const w of windows) {
    const pcm = await decodeWindow(file, w.startMs, w.lengthMs);
    if (pcm.length) out.push(pcm);
  }
  return out;
}

/** Measure one track from excerpts of its file and store the result (or the error). True when a vector was stored. */
async function analyseSound(itemId: string): Promise<boolean> {
  const m = db.get<{ path: string; mtime: number | null; duration_ms: number | null }>(
    "SELECT m.path, m.mtime, COALESCE(m.duration_ms, i.duration_ms) duration_ms FROM media m JOIN items i ON i.id = m.item_id WHERE i.id = ? AND i.type = 'track' AND m.path IS NOT NULL LIMIT 1", itemId);
  if (!m) return false;
  try {
    const dur = m.duration_ms && m.duration_ms > 0 ? m.duration_ms : EXCERPT_SECONDS * 1000; // unknown length: the first window
    const v = await soundVectorAsync(await decodeExcerpts(m.path, excerptWindows(dur)), RATE);
    if (!v) throw new Error('Silent or too short to measure');
    saveSound(itemId, m.mtime, v);
    return true;
  } catch (e) {
    saveSound(itemId, m.mtime, null, (e as Error).message);
    log.warn(`Sound measurement failed for ${m.path}: ${(e as Error).message}`);
    return false;
  }
}

/** Pending: a track with a media file and no row at the current version for the current file. Failed rows count as done. */
const PENDING_SQL = `FROM items i JOIN media m ON m.item_id = i.id
  LEFT JOIN track_sound s ON s.item_id = i.id AND s.version = ${SOUND_VERSION} AND s.media_mtime IS m.mtime
  WHERE i.type = 'track' AND +m.path IS NOT NULL AND s.item_id IS NULL`;

/** The track has no sound measurement (vector or error) at the current version for its current file. */
export function soundPending(itemId: string): boolean {
  return !!db.get(`SELECT 1 ${PENDING_SQL} AND i.id = ? LIMIT 1`, itemId);
}

let running = false;

/** Measure the sound of every track that has none (two at a time, newest first). Returns how many were attempted. */
export async function soundAll(onProgress?: (p: number) => void, limit = Infinity, filter?: (mediaPath: string) => boolean): Promise<number> {
  if (running) return 0;
  running = true;
  try {
    await dropUnusableVectors();
    const ids = db.all<{ id: string; path: string }>(`SELECT i.id, MIN(m.path) path ${PENDING_SQL} GROUP BY i.id ORDER BY i.added_at DESC`)
      .filter((r) => !filter || filter(r.path))
      .map((r) => r.id)
      .slice(0, limit === Infinity ? undefined : limit);
    let done = 0;
    const queue = [...ids];
    const worker = async () => {
      for (let id = queue.shift(); id; id = queue.shift()) {
        try {
          await analyseSound(id);
        } catch (e) {
          log.warn(`Sound measurement of ${id} failed: ${(e as Error).message}`); // one track never stops the run
        }
        onProgress?.(Math.round((++done / ids.length) * 100));
      }
    };
    await Promise.all([worker(), worker()]);
    if (ids.length) log.info(`Measured the sound of ${ids.length} track(s)`);
    return ids.length;
  } finally {
    running = false;
  }
}

export function soundStatus(): { analysed: number; total: number } {
  const total = db.get<{ n: number }>("SELECT COUNT(*) n FROM items i WHERE i.type = 'track' AND EXISTS (SELECT 1 FROM media m WHERE m.item_id = i.id AND +m.path IS NOT NULL)")?.n ?? 0;
  const analysed = db.get<{ n: number }>(
    `SELECT COUNT(DISTINCT i.id) n FROM items i JOIN media m ON m.item_id = i.id JOIN track_sound s ON s.item_id = i.id
     WHERE i.type = 'track' AND +m.path IS NOT NULL AND s.version = ${SOUND_VERSION} AND s.media_mtime IS m.mtime AND s.error IS NULL`)?.n ?? 0;
  return { analysed, total };
}
