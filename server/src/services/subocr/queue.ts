/**
 * Subtitle OCR: the job queue and pipeline that turn bitmap subtitle tracks (PGS, VobSub, DVB) into text tracks.
 *
 * Mirrors automatic subtitles (autosubs/queue.ts): one job per track in `subtitle_ocr_jobs`, one job at a time, every
 * program at low priority. Jobs come from an admin's "Convert to text" (per title or track, runs at once) or from the
 * "OCR bitmap subtitles" scheduled task (off by default). A stopped job starts again from the beginning: reading a
 * track takes minutes, not hours.
 *
 * Pipeline: ffmpeg draws the track as pictures (engine.ts) → each screen change's text blocks are cut out (image.ts) →
 * Tesseract reads them in batches → clean-up and timed cues (text.ts) → SRT → the subtitle clean-up step → saved like
 * a download, titled after the source ("English (OCR)") and linked to it (`ocrOf`), so every client lists it.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { SubtitleOcrItemStatus, SubtitleOcrJob, SubtitleOcrSettings, SubtitleOcrStatus, SubtitleStream } from '@mediamax/shared';
import { db } from '../../db.js';
import { config } from '../../config.js';
import { newId } from '../../util/ids.js';
import { parseJson } from '../../util/misc.js';
import { logger } from '../../util/log.js';
import { confinedPath } from '../../util/servablePaths.js';
import { getSettings } from '../settings.js';
import { lang2 } from '../playerPrefs.js';
import { playedMedia } from '../playedMedia.js';
import { assertPlainSidecar, formatForCodec, isImageFormat } from '../subtitles.js';
import { cleanSubtitle } from '../subtitleProviders/cleanup.js';
import { refreshMediaSubs, saveSubtitle, setProviderLabel } from '../subtitleProviders/storage.js';
import type { PathFilter } from '../storage/storage.js';
import type { Translate } from '../i18n/core.js';
import { ocrEngineReport, readBitmapTrack, recognise, tesseractInfo, type RawEvent } from './engine.js';
import { buildCues, cleanOcrText, ocrSrt, pickTesseractLanguage, type OcrEvent } from './text.js';

const log = logger('subtitle-ocr');

const OCR_PROVIDER_ID = 'ocr';
setProviderLabel(OCR_PROVIDER_ID, 'OCR');

const DEFAULT_OCR_SETTINGS: SubtitleOcrSettings = { scheduled: false, preferOverBurnIn: true };
export const ocrSettings = (): SubtitleOcrSettings => ({ ...DEFAULT_OCR_SETTINGS, ...(getSettings().subtitles?.ocr ?? {}) });

const workDir = (jobId: string) => path.join(config.cacheDir, 'subtitle-ocr', jobId.replace(/[^\w-]/g, '_'));

type Sub = SubtitleStream & { path?: string };

/** Bitmap tracks of a media file that can be read (PGS, VobSub, DVB). */
const bitmapTracks = (subs: Sub[]) => subs.filter((s) => isImageFormat(formatForCodec(s.codec)));
/** The text copy OCR made of a bitmap track, if any. */
const ocrCopyOf = (subs: Sub[], index: number) => subs.find((s) => s.ocrOf === index);

/** "English (OCR)": the source track's own title, else its language's English name. */
function ocrTitle(track: Pick<SubtitleStream, 'title' | 'language'>): string {
  let name = track.title?.trim() || '';
  if (!name) {
    const code = lang2(track.language);
    try {
      name = code ? new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code : '';
    } catch {
      name = code;
    }
  }
  return `${name || 'Unknown'} (OCR)`.slice(0, 120);
}

/* ------------------------------------ queue ------------------------------------ */

function rowToJob(r: Record<string, any>): SubtitleOcrJob {
  const title = r.type === 'episode' && r.show_title
    ? `${r.show_title} · S${String(r.parent_idx ?? 0).padStart(2, '0')}E${String(r.idx ?? 0).padStart(2, '0')} · ${r.title}`
    : `${r.title ?? '(removed)'}${r.year ? ` (${r.year})` : ''}`;
  return {
    id: r.id, itemId: r.item_id, mediaId: r.media_id, title, streamIndex: r.stream_index, language: r.language ?? null, format: r.format,
    status: r.status, phase: r.phase ?? null, progress: r.progress ?? 0, ocrLanguage: r.ocr_language ?? null, cues: r.cues ?? null,
    error: r.error ?? null, createdAt: r.created_at, startedAt: r.started_at ?? null, finishedAt: r.finished_at ?? null,
  };
}

const JOB_SELECT = `SELECT j.*, i.title, i.year, i.type, i.idx, i.parent_idx, s.title show_title FROM subtitle_ocr_jobs j
  LEFT JOIN items i ON i.id = j.item_id LEFT JOIN items s ON s.id = i.grandparent_id`;

export function getOcrJob(id: string): SubtitleOcrJob | null {
  const r = db.get(`${JOB_SELECT} WHERE j.id = ?`, id);
  return r ? rowToJob(r) : null;
}

function updateJob(id: string, patch: Record<string, unknown>) {
  const keys = Object.keys(patch);
  if (!keys.length) return;
  db.run(`UPDATE subtitle_ocr_jobs SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...keys.map((k) => patch[k] as never), id);
}

function addJob(itemId: string, mediaId: string, track: Sub, source: 'manual' | 'task'): SubtitleOcrJob {
  const existing = db.get<{ id: string; status: string }>('SELECT id, status FROM subtitle_ocr_jobs WHERE media_id = ? AND stream_index = ?', mediaId, track.index);
  const priority = source === 'manual' ? 10 : 0;
  if (existing) {
    if (existing.status !== 'running') updateJob(existing.id, { status: 'queued', error: null, phase: null, progress: 0, priority, finished_at: null });
    return getOcrJob(existing.id)!;
  }
  const id = newId();
  db.insert('subtitle_ocr_jobs', {
    id, item_id: itemId, media_id: mediaId, stream_index: track.index, language: track.language ?? null, format: formatForCodec(track.codec) ?? track.codec,
    status: 'queued', source, priority, created_at: new Date().toISOString(),
  });
  return getOcrJob(id)!;
}

/**
 * Queue a title's bitmap tracks (admin "Convert to text"), or one of them (`index`), of one file (`mediaId`; none: the
 * main one). Finished jobs are queued again, which replaces their text copy.
 */
export function enqueueOcr(itemId: string, index?: number | null, mediaId?: string | null): SubtitleOcrJob[] {
  const media = playedMedia(itemId, mediaId, { localOnly: true });
  if (!media) throw new Error('This title has no local media file');
  const tracks = bitmapTracks(parseJson<Sub[]>(media.subs, [])).filter((s) => index == null || s.index === index);
  if (!tracks.length) throw new Error(index == null ? 'This title has no bitmap subtitles' : 'No bitmap subtitle track with that index');
  return tracks.map((t) => addJob(itemId, media.id, t, 'manual'));
}

/**
 * The scheduled task's share: bitmap tracks without a text copy or a job, newest titles first. Only languages
 * Tesseract has data for (or unknown ones, read as English), and with Server settings → Subtitles → languages set,
 * only those languages.
 */
export function enqueueMissingOcr(installed: string[], opts: { limit?: number; filter?: PathFilter } = {}): number {
  const limit = opts.limit ?? 200;
  const wanted = (getSettings().subtitles?.languages ?? []).map((l) => lang2(l)).filter(Boolean);
  const rows = db.all<{ id: string; mid: string; subs: string; path: string }>(
    `SELECT i.id, m.id mid, m.subs, m.path FROM items i JOIN media m ON m.item_id = i.id
     WHERE i.type IN ('movie','episode') AND m.path IS NOT NULL AND (m.subs LIKE '%pgs%' OR m.subs LIKE '%dvd%' OR m.subs LIKE '%dvb_sub%' OR m.subs LIKE '%dvbsub%' OR m.subs LIKE '%vobsub%')
     ORDER BY i.added_at DESC LIMIT 5000`);
  let added = 0;
  for (const r of rows) {
    if (added >= limit) break;
    if (opts.filter && !opts.filter(r.path)) continue;
    const subs = parseJson<Sub[]>(r.subs, []);
    for (const t of bitmapTracks(subs)) {
      if (ocrCopyOf(subs, t.index)) continue;
      const l = lang2(t.language);
      if (wanted.length && !wanted.includes(l)) continue;
      if (l && pickTesseractLanguage(t.language, installed).missing) continue;
      if (db.get('SELECT 1 FROM subtitle_ocr_jobs WHERE media_id = ? AND stream_index = ?', r.mid, t.index)) continue;
      addJob(r.id, r.mid, t, 'task');
      added++;
    }
  }
  return added;
}

export function cancelOcrJob(id: string) {
  const row = db.get<{ id: string }>('SELECT id FROM subtitle_ocr_jobs WHERE id = ?', id);
  if (!row) return;
  // Only this job stops; the runner goes on with the next one.
  if (current?.jobId === row.id) current.jobCtrl?.abort();
  db.run('DELETE FROM subtitle_ocr_jobs WHERE id = ?', row.id);
  const base = path.resolve(config.cacheDir, 'subtitle-ocr');
  const dir = path.resolve(base, row.id.replace(/[^\w-]/g, '_'));
  if (dir.startsWith(base + path.sep)) fs.rmSync(dir, { recursive: true, force: true });
}

/** Clear finished jobs from the list (the task may queue a track again once its text copy is deleted). */
export function clearFinishedOcr(status: 'done' | 'error' | 'skipped' | 'all' = 'all') {
  if (status === 'all') db.run("DELETE FROM subtitle_ocr_jobs WHERE status IN ('done','error','skipped')");
  else db.run('DELETE FROM subtitle_ocr_jobs WHERE status = ?', status);
}

/** The bitmap tracks of a title's file (`mediaId`; none: the main one), each with its text copy and job (the per-title "Convert to text" list). */
export async function ocrItemStatus(itemId: string, t?: Translate, mediaId?: string | null): Promise<SubtitleOcrItemStatus> {
  const engine = await ocrEngineReport(t);
  const media = playedMedia(itemId, mediaId, { localOnly: true });
  if (!media) return { ready: engine.ready, problems: engine.problems, tracks: [] };
  const subs = parseJson<Sub[]>(media.subs, []);
  const jobs = new Map(db.all(`${JOB_SELECT} WHERE j.media_id = ?`, media.id).map((r) => [r.stream_index as number, rowToJob(r)]));
  return {
    ready: engine.ready, problems: engine.problems,
    tracks: bitmapTracks(subs).map((s) => ({
      index: s.index, language: s.language, title: s.title, format: formatForCodec(s.codec) ?? s.codec, forced: !!s.forced,
      textIndex: ocrCopyOf(subs, s.index)?.index ?? null, job: jobs.get(s.index) ?? null,
    })),
  };
}

export async function ocrStatus(t?: Translate, force = false): Promise<SubtitleOcrStatus> {
  const running = db.get(`${JOB_SELECT} WHERE j.status = 'running' LIMIT 1`);
  return {
    engine: await ocrEngineReport(t, force),
    running: running ? rowToJob(running) : null,
    queued: db.all(`${JOB_SELECT} WHERE j.status = 'queued' ORDER BY j.priority DESC, j.created_at LIMIT 100`).map(rowToJob),
    recent: db.all(`${JOB_SELECT} WHERE j.status IN ('done','error','skipped') ORDER BY j.finished_at DESC LIMIT 50`).map(rowToJob),
  };
}

/* ----------------------------------- pipeline ---------------------------------- */

export interface OcrDeps {
  read: typeof readBitmapTrack;
  recognise: (images: Parameters<typeof recognise>[0], language: string, dir: string, signal?: AbortSignal) => Promise<string[]>;
  languages: () => Promise<string[]>;
}

const defaultOcrDeps = (): OcrDeps => ({
  read: readBitmapTrack,
  recognise: (images, language, dir, signal) => recognise(images, language, dir, signal),
  languages: async () => {
    const i = await tesseractInfo();
    if (!i.binary) throw new Error('Tesseract is not installed');
    return i.languages;
  },
});

class SkipJob extends Error {}

/** Text blocks read per Tesseract run. */
const BATCH = 24;

/** Run one job. Resolves to its final status ('queued' when it was stopped). */
export async function processOcrJob(jobId: string, deps: OcrDeps = defaultOcrDeps(), signal?: AbortSignal): Promise<SubtitleOcrJob['status']> {
  const job = db.get<{ id: string; item_id: string; media_id: string; stream_index: number; started_at: string | null }>('SELECT * FROM subtitle_ocr_jobs WHERE id = ?', jobId);
  if (!job) throw new Error('Job not found');
  const now = () => new Date().toISOString();
  updateJob(jobId, { status: 'running', started_at: job.started_at ?? now(), error: null, progress: 0, phase: 'starting' });
  const dir = workDir(jobId);
  try {
    const media = db.get<{ path: string | null; subs: string; duration_ms: number | null }>('SELECT path, subs, duration_ms FROM media WHERE id = ?', job.media_id);
    if (!media?.path || !fs.existsSync(media.path)) throw new SkipJob('The media file is missing');
    const subs = parseJson<Sub[]>(media.subs, []);
    const track = subs.find((s) => s.index === job.stream_index);
    if (!track || !isImageFormat(formatForCodec(track.codec))) throw new SkipJob('The bitmap subtitle track is gone');
    const input = track.external ? track.path && confinedPath(track.path) : media.path;
    if (!input || !fs.existsSync(input)) throw new SkipJob('The subtitle file is missing');
    if (track.external) {
      try {
        assertPlainSidecar(input);
      } catch {
        throw new SkipJob('The subtitle file is not a subtitle');
      }
    }
    const pick = pickTesseractLanguage(track.language, await deps.languages());
    if (!pick.code) throw new Error('Tesseract has no language data installed');
    const note = pick.missing ? `Tesseract has no "${pick.missing}" language data; read with "${pick.code}" instead` : null;
    updateJob(jobId, { ocr_language: pick.code, phase: 'reading the track' });

    const durationMs = media.duration_ms ?? null;
    const events: OcrEvent[] = [];
    let pending: RawEvent[] = [];
    let blocks = 0;
    let read = 0;
    let lastPct = -1;
    const flush = async () => {
      if (!pending.length) return;
      const batch = pending;
      pending = [];
      const texts = await deps.recognise(batch.flatMap((e) => e.blocks.map((b) => b.image)), pick.code!, path.join(dir, `batch-${blocks}`), signal);
      let k = 0;
      for (const e of batch) {
        events.push({ startMs: e.startMs, endMs: e.endMs, regions: e.blocks.map((b) => ({ top: b.top, text: cleanOcrText(texts[k++] ?? '', track.language) })) });
      }
      blocks += texts.length;
      updateJob(jobId, { phase: `recognising (${events.length} lines)` });
    };
    await deps.read(input, track.external ? null : track.index, {
      durationMs, signal,
      onTime: (ms) => {
        const pct = durationMs ? Math.min(97, Math.floor((ms / durationMs) * 97)) : 0;
        if (pct !== lastPct) {
          lastPct = pct;
          updateJob(jobId, { progress: pct });
        }
      },
      onEvent: async (e) => {
        read++;
        pending.push(e);
        if (pending.reduce((n, x) => n + x.blocks.length, 0) >= BATCH) await flush();
      },
    });
    await flush();
    if (signal?.aborted) throw new Error('stopped');
    const cues = buildCues(events);
    if (!cues.length) throw new SkipJob(read ? 'No text was recognised' : 'The track shows no subtitles');

    // Same clean-up as downloaded subtitles (encoding, Romanian comma-below diacritics, line endings).
    const language = lang2(track.language) || 'und';
    const cleaned = cleanSubtitle(Buffer.from(ocrSrt(cues), 'utf8'), language, 'srt');
    // A track converted again replaces its earlier copy (whatever its flag was).
    for (const r of db.all<{ path: string }>("SELECT path FROM subtitle_downloads WHERE media_id = ? AND provider = ? AND provider_file_id = ?", job.media_id, OCR_PROVIDER_ID, `s${track.index}`)) {
      fs.rmSync(r.path, { force: true });
      db.run('DELETE FROM subtitle_downloads WHERE path = ?', r.path);
    }
    saveSubtitle({
      mediaId: job.media_id, videoPath: media.path, data: Buffer.from(cleaned.text, 'utf8'), ext: 'srt', language,
      flag: track.forced ? 'forced' : /\b(sdh|hearing|cc)\b/i.test(track.title ?? '') ? 'hi' : 'std',
      provider: OCR_PROVIDER_ID, fileId: `s${track.index}`, release: ocrTitle(track), score: null, synced: false, mode: 'data',
    });
    refreshMediaSubs(job.media_id);
    updateJob(jobId, { status: 'done', phase: null, progress: 100, cues: cues.length, error: note, finished_at: now() });
    log.info(`Read ${cues.length} subtitle lines from track ${track.index} of ${job.item_id} (${track.codec}, ${pick.code})`);
    return 'done';
  } catch (e) {
    if (signal?.aborted && !(e instanceof SkipJob)) {
      updateJob(jobId, { status: 'queued', phase: 'stopped (starts again on the next run)', progress: 0 });
      return 'queued';
    }
    const skip = e instanceof SkipJob;
    updateJob(jobId, { status: skip ? 'skipped' : 'error', phase: null, error: (e as Error).message.slice(0, 500), finished_at: now() });
    if (!skip) log.warn(`Subtitle OCR failed for ${job.item_id} track ${job.stream_index}: ${(e as Error).message}`);
    return skip ? 'skipped' : 'error';
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/* ------------------------------------ runner ----------------------------------- */

let current: { jobId: string | null; ctrl: AbortController; jobCtrl: AbortController | null } | null = null;

export const ocrRunning = () => !!current;

/** Stop the running job; it goes back to the queue. */
export function stopOcr() {
  current?.ctrl.abort();
}

/**
 * Process the queue, one job at a time, until it is empty. `enqueueMissing`: the scheduled task first queues tracks
 * without a text copy. `filter` (disk-friendly mode): only media on awake disks. Returns the number of tracks read.
 */
export async function runOcrQueue(progress: (p: number) => void = () => {}, opts: { enqueueMissing?: boolean; filter?: PathFilter; deps?: OcrDeps; maxJobs?: number } = {}): Promise<number> {
  if (current) return 0;
  const ctrl = new AbortController();
  current = { jobId: null, ctrl, jobCtrl: null };
  let done = 0;
  try {
    const deps = opts.deps ?? defaultOcrDeps();
    let installed: string[];
    try {
      installed = await deps.languages();
    } catch (e) {
      log.info(`Subtitle OCR is not available: ${(e as Error).message}`);
      return 0;
    }
    if (opts.enqueueMissing) enqueueMissingOcr(installed, { filter: opts.filter });
    // A job left "running" by a restart starts again.
    db.run("UPDATE subtitle_ocr_jobs SET status = 'queued' WHERE status = 'running'");
    const startCount = db.get<{ n: number }>("SELECT COUNT(*) n FROM subtitle_ocr_jobs WHERE status = 'queued'")?.n ?? 0;
    const skipped = new Set<string>();
    for (let n = 0; n < (opts.maxJobs ?? Infinity); n++) {
      if (ctrl.signal.aborted) break;
      const next = db.all<{ id: string; path: string | null }>(
        "SELECT j.id, m.path FROM subtitle_ocr_jobs j LEFT JOIN media m ON m.id = j.media_id WHERE j.status = 'queued' ORDER BY j.priority DESC, j.created_at LIMIT 50",
      ).find((r) => !skipped.has(r.id) && (!opts.filter || !r.path || opts.filter(r.path)));
      if (!next) break;
      // Stopping the runner stops the job; cancelling the job (cancelOcrJob) stops only it.
      const jobCtrl = new AbortController();
      const stop = () => jobCtrl.abort();
      ctrl.signal.addEventListener('abort', stop, { once: true });
      current.jobId = next.id;
      current.jobCtrl = jobCtrl;
      const r = await processOcrJob(next.id, deps, jobCtrl.signal).finally(() => ctrl.signal.removeEventListener('abort', stop));
      current.jobCtrl = null;
      if (r === 'queued' && ctrl.signal.aborted) break;
      if (r === 'done') done++;
      else skipped.add(next.id);
      progress(Math.min(99, Math.round(((n + 1) / Math.max(1, startCount)) * 100)));
    }
    return done;
  } finally {
    current = null;
  }
}

/** Start working through the queue in the background (admin "Convert to text" / "Run now"). */
export function kickOcrQueue() {
  if (current) return;
  void runOcrQueue().catch((e) => log.warn(`Subtitle OCR: ${(e as Error).message}`));
}
