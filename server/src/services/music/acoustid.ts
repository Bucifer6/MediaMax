import { spawn } from 'node:child_process';
import type { AcoustIdCandidate, IdentifyResponse, MusicSettingsResponse } from '@mediamax/shared';
import { db, type Row } from '../../db.js';
import { config } from '../../config.js';
import { nowIso, parseJson } from '../../util/misc.js';
import { logger } from '../../util/log.js';
import { badRequest, notFound } from '../../util/errors.js';
import { baseUrl, inBackground, isUnavailable, providerFetch, url } from '../metadata/http.js';
import { rebuildCredits } from './credits.js';
import { recognitionStatus } from './recognise.js';
import { getMusicSettings, publicMusicSettings } from './settings.js';
import { isMbid } from './tags.js';

/**
 * AcoustID: identify tracks by sound. A Chromaprint fingerprint (fpcalc, or ffmpeg's chromaprint muxer) of the first
 * two minutes is looked up at api.acoustid.org (application key from the admin; 3 requests/second). Matches are
 * stored in the database only — media files are never written to.
 */

const log = logger('acoustid');

export interface Fingerprinter { available: boolean; tool: 'fpcalc' | 'ffmpeg' | null; detail: string; path: string | null }
let detected: Promise<Fingerprinter> | null = null;

function run(cmd: string, args: string[], timeoutMs = 60000): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    let out = '', err = '';
    let p;
    try {
      p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      return resolve({ code: -1, out: '', err: (e as Error).message });
    }
    const t = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => {
      clearTimeout(t);
      resolve({ code: -1, out, err: e.message });
    });
    p.on('close', (code) => {
      clearTimeout(t);
      resolve({ code, out, err });
    });
  });
}

/** What to install when no fingerprinter was found: Windows and macOS have no libchromaprint-tools package. */
export function fingerprinterHint(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') return 'Install fpcalc.exe (acoustid.org/chromaprint) and set VIBE_FPCALC to its path, or use an ffmpeg built with the chromaprint muxer';
  if (platform === 'darwin') return 'Install Chromaprint (Homebrew: brew install chromaprint) or set VIBE_FPCALC';
  return 'Install Chromaprint (fpcalc: Debian/Ubuntu package libchromaprint-tools) or set VIBE_FPCALC';
}

/** fpcalc (MEDIAMAX_FPCALC or PATH), else ffmpeg built with --enable-chromaprint. */
export function detectFingerprinter(force = false): Promise<Fingerprinter> {
  if (detected && !force) return detected;
  detected = (async () => {
    const fp = process.env.MEDIAMAX_FPCALC || 'fpcalc';
    if (fp !== 'none') {
      const r = await run(fp, ['-version'], 10000);
      if (r.code === 0) return { available: true, tool: 'fpcalc', detail: (r.out || r.err).trim().split('\n')[0] || 'fpcalc', path: fp } as Fingerprinter;
    }
    const m = await run(config.ffmpeg, ['-hide_banner', '-muxers'], 10000);
    if (m.code === 0 && /\bchromaprint\b/.test(m.out)) return { available: true, tool: 'ffmpeg', detail: 'ffmpeg chromaprint muxer', path: config.ffmpeg } as Fingerprinter;
    return { available: false, tool: null, detail: fingerprinterHint(), path: null } as Fingerprinter;
  })();
  return detected;
}

/** Chromaprint fingerprint (compressed, base64) of the first 120 seconds. */
export async function fingerprint(file: string, durationMs: number | null): Promise<{ fingerprint: string; duration: number }> {
  const f = await detectFingerprinter();
  if (!f.available || !f.path) throw badRequest(f.detail);
  if (f.tool === 'fpcalc') {
    const r = await run(f.path, ['-json', '-length', '120', file]);
    const j = parseJson<{ duration?: number; fingerprint?: string }>(r.out, {});
    if (r.code !== 0 || !j.fingerprint) throw new Error(`fpcalc failed: ${r.err.trim().slice(0, 200) || `exit ${r.code}`}`);
    return { fingerprint: j.fingerprint, duration: Math.round(j.duration ?? (durationMs ?? 0) / 1000) };
  }
  const r = await run(f.path, ['-v', 'error', '-i', file, '-t', '120', '-map', '0:a:0', '-f', 'chromaprint', '-fp_format', 'base64', '-']);
  const fpStr = r.out.trim();
  if (r.code !== 0 || !fpStr) throw new Error(`ffmpeg chromaprint failed: ${r.err.trim().slice(0, 200) || `exit ${r.code}`}`);
  return { fingerprint: fpStr, duration: Math.round((durationMs ?? 0) / 1000) };
}

/** AcoustID lookup results → candidates, best first (one per linked recording). */
function mapAcoustIdResults(results: any[]): AcoustIdCandidate[] {
  const out: AcoustIdCandidate[] = [];
  for (const r of results ?? []) {
    const score = Number(r.score) || 0;
    const recs: any[] = r.recordings ?? [];
    if (!recs.length) {
      out.push({ score, acoustid: String(r.id), recordingMbid: null, title: null, artists: [], releaseGroup: null, durationSec: null });
      continue;
    }
    for (const rec of recs) {
      const rg = (rec.releasegroups ?? [])[0];
      out.push({
        score, acoustid: String(r.id), recordingMbid: isMbid(rec.id) ? rec.id : null, title: rec.title ?? null,
        artists: (rec.artists ?? []).map((a: any) => ({ name: String(a.name ?? ''), mbid: isMbid(a.id) ? a.id : null, joinPhrase: String(a.joinphrase ?? '') })),
        releaseGroup: rg ? { mbid: rg.id, title: rg.title, type: rg.type ? String(rg.type).toLowerCase() : null } : null,
        durationSec: rec.duration ? Math.round(rec.duration) : null,
      });
    }
  }
  return out.sort((a, b) => b.score - a.score || Number(!!b.title) - Number(!!a.title)).slice(0, 10);
}

export async function lookup(fp: string, duration: number): Promise<AcoustIdCandidate[]> {
  const key = getMusicSettings().acoustid.apiKey;
  if (!key) throw badRequest('Add an AcoustID application key in Server settings → Metadata');
  const r = await providerFetch('acoustid', url(baseUrl('acoustid'), '/v2/lookup', { client: key, meta: 'recordings releasegroups compress', duration, fingerprint: fp }), { ttlHours: 24 * 30 });
  const d = r.data as any;
  if (d?.status === 'error') throw new Error(`AcoustID: ${d.error?.message ?? 'lookup failed'}`);
  return mapAcoustIdResults(d?.results ?? []);
}

/** Why identifying can't run right now (null = it can). */
export async function unavailableReason(): Promise<string | null> {
  if (!getMusicSettings().acoustid.apiKey) return 'No AcoustID application key yet (Server settings → Metadata → Music identification).';
  const f = await detectFingerprinter();
  return f.available ? null : f.detail;
}

export async function identifyTrack(itemId: string): Promise<IdentifyResponse> {
  const t = db.get<{ id: string; type: string; duration_ms: number | null }>('SELECT id, type, duration_ms FROM items WHERE id = ?', itemId);
  if (!t) throw notFound('Item not found');
  if (t.type !== 'track') throw badRequest('Only tracks can be identified by sound');
  const reason = await unavailableReason();
  if (reason) return { available: false, reason, candidates: [] };
  const m = db.get<{ path: string | null }>('SELECT path FROM media WHERE item_id = ? AND path IS NOT NULL LIMIT 1', itemId);
  if (!m?.path) throw badRequest('This track has no local file');
  try {
    const fp = await fingerprint(m.path, t.duration_ms);
    const candidates = await lookup(fp.fingerprint, fp.duration);
    db.upsert('acoustid_results', { item_id: itemId, candidates: JSON.stringify(candidates), status: candidates.length ? 'pending' : 'nomatch', error: null, checked_at: nowIso(), applied_at: null }, 'item_id');
    return { available: true, reason: null, candidates };
  } catch (e) {
    // AcoustID busy (429/503, or held back): not a failed identification, which would wait 30 days (RETRY_WHERE).
    if (!isUnavailable(e)) {
      db.upsert('acoustid_results', { item_id: itemId, candidates: '[]', status: 'error', error: (e as Error).message.slice(0, 300), checked_at: nowIso(), applied_at: null }, 'item_id');
    }
    throw e;
  }
}

/**
 * Apply a chosen match: title, credits, recording MBID and AcoustID id — in the database only. `idsOnly` (tracks with
 * their own artist/title tags) stores the ids and the identification note but leaves the title and credits alone.
 */
export function applyIdentification(itemId: string, c: Pick<AcoustIdCandidate, 'recordingMbid' | 'acoustid' | 'title' | 'artists' | 'score'>, opts: { idsOnly?: boolean } = {}) {
  const row = db.get<Row>('SELECT * FROM items WHERE id = ?', itemId);
  if (!row || row.type !== 'track') throw notFound('Track not found');
  if (c.recordingMbid && !isMbid(c.recordingMbid)) throw badRequest('Invalid recording id');
  const locked = new Set(parseJson<string[]>(row.locked_fields, []));
  const ids = parseJson<Record<string, string>>(row.external_ids, {});
  if (c.recordingMbid) ids.musicbrainzRecording = c.recordingMbid;
  if (c.acoustid && isMbid(c.acoustid)) ids.acoustid = c.acoustid;
  const artists = (c.artists ?? []).filter((a) => a?.name).slice(0, 20).map((a) => ({ name: String(a.name).slice(0, 300), mbid: isMbid(a.mbid) ? a.mbid : null, joinPhrase: String(a.joinPhrase ?? '').slice(0, 40) }));
  const artistString = artists.map((a, i) => a.name + (i < artists.length - 1 ? a.joinPhrase || ', ' : '')).join('');
  const pm = parseJson<Record<string, unknown>>(row.provider_meta, {});
  const patch: Row = {
    external_ids: JSON.stringify(ids), updated_at: nowIso(), metadata_fetched_at: row.metadata_fetched_at ?? nowIso(),
    provider_meta: JSON.stringify({ ...pm, identified: { title: c.title, artist: artistString || null, score: c.score, at: nowIso() }, ...(artists.length && !opts.idsOnly ? { credits: artists } : {}) }),
  };
  if (c.title && !locked.has('title') && !opts.idsOnly) patch.title = String(c.title).slice(0, 500);
  db.update('items', itemId, patch);
  db.run("UPDATE acoustid_results SET status = 'applied', applied_at = ? WHERE item_id = ?", nowIso(), itemId);
  if (!opts.idsOnly) rebuildCredits(row.library_id, [itemId]);
}

/** Tracks with no recording MBID and no usable artist/title tags, not yet identified. */
const UNTAGGED_WHERE = `i.type = 'track' AND json_extract(i.external_ids, '$.musicbrainzRecording') IS NULL
  AND (COALESCE(json_extract(i.extra, '$.tags.artist'), '') = '' OR COALESCE(json_extract(i.extra, '$.tags.title'), '') = '')
  AND json_extract(i.provider_meta, '$.identified') IS NULL`;

export const countUntagged = () => db.get<{ n: number }>(`SELECT COUNT(*) n FROM items i WHERE ${UNTAGGED_WHERE}`)!.n;

/** Tracks with no recording MBID, tagged or not, not yet identified. */
const UNIDENTIFIED_WHERE = `i.type = 'track' AND json_extract(i.external_ids, '$.musicbrainzRecording') IS NULL
  AND json_extract(i.provider_meta, '$.identified') IS NULL`;

/** Not looked up yet, or a failed / empty lookup more than 30 days ago. */
const RETRY_WHERE = "(r.item_id IS NULL OR (r.status IN ('nomatch','error') AND r.checked_at < ?))";
const retryBefore = () => new Date(Date.now() - 30 * 86400_000).toISOString();

/**
 * An identification run: tracks looked up (answered or failed), matches applied, lookups that failed, lookups a busy
 * AcoustID turned away (asked again next run), and why nothing ran (no key, no fingerprinter).
 */
export interface IdentifyRun { checked: number; applied: number; failed: number; busy: number; skipped: string | null }

/** After this many lookups in a row turned away by a busy AcoustID, the rest of the tracks wait for the next run. */
const MAX_BUSY_IN_A_ROW = 5;

async function identifyEach<R extends { id: string }>(rows: R[], apply: (row: R, best: AcoustIdCandidate | undefined) => boolean, progress: (p: number) => void): Promise<IdentifyRun> {
  const run: IdentifyRun = { checked: 0, applied: 0, failed: 0, busy: 0, skipped: null };
  let busyInARow = 0;
  for (let i = 0; i < rows.length && busyInARow < MAX_BUSY_IN_A_ROW; i++) {
    try {
      const r = await identifyTrack(rows[i].id);
      run.checked++;
      busyInARow = 0;
      if (apply(rows[i], r.candidates[0])) run.applied++;
    } catch (e) {
      if (isUnavailable(e)) {
        run.busy++;
        busyInARow++;
      } else {
        run.checked++;
        run.failed++;
        busyInARow = 0;
      }
      log.debug(`identify ${rows[i].id}: ${(e as Error).message}`);
    }
    progress(((i + 1) / rows.length) * 100);
  }
  if (busyInARow >= MAX_BUSY_IN_A_ROW) log.info(`acoustid: busy, ${rows.length - run.checked - run.busy} more track(s) wait for the next run`);
  return run;
}

/**
 * Identify untagged tracks (admin task, and after scans when enabled). Matches at or above the admin's
 * auto-apply score are applied; others wait for confirmation in the track's Fix match dialog.
 */
export function identifyUntagged(progress: (p: number) => void = () => undefined, limit = 500): Promise<IdentifyRun> {
  return inBackground(async () => { // a background job: may wait longer for a busy service
    const skipped = await unavailableReason();
    if (skipped) return { checked: 0, applied: 0, failed: 0, busy: 0, skipped };
    const rows = db.all<{ id: string }>(`SELECT i.id FROM items i LEFT JOIN acoustid_results r ON r.item_id = i.id WHERE ${UNTAGGED_WHERE}
      AND ${RETRY_WHERE} ORDER BY i.added_at DESC LIMIT ?`, retryBefore(), limit);
    const auto = getMusicSettings().acoustid.autoApplyScore;
    return identifyEach(rows, (row, best) => {
      if (!(auto > 0 && best && best.score >= auto && best.recordingMbid && best.title)) return false;
      applyIdentification(row.id, best);
      return true;
    }, progress);
  });
}

/** Tagged tracks get a match applied (ids only) at this score or above. */
const TAGGED_APPLY_SCORE = 0.9;

/**
 * Identify every track without a recording MBID (the "Recognise music" task). Untagged tracks follow the admin's
 * auto-apply score and get their title and credits as in identifyUntagged; tracks with their own artist/title tags
 * get only the recording id, from a match scoring at least 0.9.
 */
export async function identifyUnidentified(progress: (p: number) => void = () => undefined, limit = 500): Promise<IdentifyRun> {
  const skipped = await unavailableReason();
  if (skipped) return { checked: 0, applied: 0, failed: 0, busy: 0, skipped };
  const rows = db.all<{ id: string; untagged: number }>(`SELECT i.id, (${UNTAGGED_WHERE}) untagged FROM items i LEFT JOIN acoustid_results r ON r.item_id = i.id
    WHERE ${UNIDENTIFIED_WHERE} AND ${RETRY_WHERE} AND EXISTS (SELECT 1 FROM media m WHERE m.item_id = i.id AND m.path IS NOT NULL)
    ORDER BY i.added_at DESC LIMIT ?`, retryBefore(), limit);
  const auto = getMusicSettings().acoustid.autoApplyScore;
  return identifyEach(rows, (row, best) => {
    if (row.untagged) {
      if (!(auto > 0 && best && best.score >= auto && best.recordingMbid && best.title)) return false;
      applyIdentification(row.id, best);
      return true;
    }
    if (!(best && best.score >= TAGGED_APPLY_SCORE && best.recordingMbid)) return false;
    applyIdentification(row.id, best, { idsOnly: true });
    return true;
  }, progress);
}

/** After a music scan: only when the admin turned automatic identification on. */
export async function autoIdentifyAfterScan() {
  if (!getMusicSettings().acoustid.autoIdentify) return;
  const r = await identifyUntagged(undefined, 200);
  if (r.checked || r.busy) {
    log.info(`AcoustID: checked ${r.checked} untagged track(s), applied ${r.applied}${r.failed ? `, ${r.failed} failed` : ''}${r.busy ? `; ${r.busy} not answered (asked again next time)` : ''}`);
  }
}

export async function musicSettingsState(): Promise<MusicSettingsResponse> {
  const f = await detectFingerprinter();
  return { settings: publicMusicSettings(), fingerprinter: { available: f.available, tool: f.tool, detail: f.detail }, untagged: countUntagged(), recognition: recognitionStatus() };
}
