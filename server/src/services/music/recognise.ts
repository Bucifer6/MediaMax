import type { RecognitionStatus } from '@mediamax/shared';
import { db } from '../../db.js';
import { parseJson } from '../../util/misc.js';
import { logger } from '../../util/log.js';
import { soundStatus } from '../dj/soundAnalysis.js';
import { analysisStatus } from '../dj/analysis.js';
import { getMetadataSettings } from '../metadata/config.js';
import { inBackground } from '../metadata/http.js';
import { getSettings } from '../settings.js';
import { identifyUnidentified } from './acoustid.js';
import { refreshArtistSimilarity } from './artistSimilarity.js';
import { countFailure, failureSummary, newCallStats, type CallStats } from './callStats.js';
import { getFeatureMap, invalidate } from './featureMap.js';
import { lastfmTrackTags, lbRecordingTags, mbFindRecording, mbRecordingTags, type RecordingTag } from './recordingTags.js';
import { getLearnerState } from './learnerState.js';
import { getMusicSettings } from './settings.js';
import { saveTrackGenres } from './trackGenres.js';

/**
 * "Recognise music" (admin task): identify songs by sound, then fetch each song's own genre tags from MusicBrainz,
 * ListenBrainz and Last.fm into track_genres. Only song identities go out (fingerprints, MBIDs, artist + title).
 * Each source's result is remembered in recognition_checks, so a rerun only asks about new, changed or stale tracks.
 */

const log = logger('recognise');

/**
 * `errors`: calls that failed; `busy`: calls a busy service turned away (429/503, or not sent while it was held back).
 * Neither stores a check, so those tracks and artists are asked again in the next run.
 */
export interface RecogniseResult { identified: number; tagged: number; artists: number; errors: number; busy: number }

type Source = 'musicbrainz' | 'listenbrainz' | 'lastfm';

const DEFAULT_LIMIT = 1500;
const RECHECK_MS = 90 * 86400_000;
const MAX_CONSECUTIVE_ERRORS = 5;
const CHUNK = 25; // one ListenBrainz batch
const INVALIDATE_BATCH = 100;

/** The tag sources the admin's settings allow. */
function enabledSources(): Source[] {
  const out: Source[] = [];
  if (getMetadataSettings().providers.musicbrainz?.enabled) out.push('musicbrainz', 'listenbrainz');
  if (getSettings().lastfm?.apiKey) out.push('lastfm');
  return out;
}

const MBID_SQL = "json_extract(i.external_ids, '$.musicbrainzRecording')";

/**
 * SQL for "this source has to look at the track": never checked, checked over 90 days ago, or checked for another
 * recording id than the track has now. ListenBrainz needs a recording id.
 */
function needSql(source: Source): string {
  const fresh = `EXISTS (SELECT 1 FROM recognition_checks c WHERE c.item_id = i.id AND c.source = '${source}' AND c.checked_at >= ?
    AND (${MBID_SQL} IS NULL OR c.ref IS ${MBID_SQL}))`;
  return source === 'listenbrainz' ? `(${MBID_SQL} IS NOT NULL AND NOT ${fresh})` : `(NOT ${fresh})`;
}

interface Pending {
  id: string;
  mbid: string | null;
  duration_ms: number | null;
  extra: string | null;
  provider_meta: string | null;
  need_musicbrainz: number;
  need_listenbrainz: number;
  need_lastfm: number;
}

/** Artist and title to look the song up by: its own tags, else what identification found. */
function songOf(t: Pending): { artist: string; title: string } | null {
  const tags = parseJson<{ tags?: { artist?: string | null; title?: string | null } }>(t.extra, {}).tags ?? {};
  const ident = parseJson<{ identified?: { artist?: string | null; title?: string | null } }>(t.provider_meta, {}).identified ?? {};
  const artist = String(tags.artist || ident.artist || '').trim();
  const title = String(tags.title || ident.title || '').trim();
  return artist && title ? { artist, title } : null;
}

async function tagTracks(sources: Source[], limit: number, progress: (p: number) => void, result: RecogniseResult, stats: CallStats): Promise<void> {
  const cutoff = Date.now() - RECHECK_MS;
  const cols = (['musicbrainz', 'listenbrainz', 'lastfm'] as Source[]).map((s) => (sources.includes(s) ? `${needSql(s)} AS need_${s}` : `0 AS need_${s}`));
  const params = sources.map(() => cutoff);
  const rows = db.all<Pending>(`SELECT * FROM (
      SELECT i.id, ${MBID_SQL} AS mbid, i.duration_ms, i.extra, i.provider_meta, i.added_at, ${cols.join(', ')}
      FROM items i WHERE i.type = 'track' AND EXISTS (SELECT 1 FROM media m WHERE m.item_id = i.id)
    ) WHERE need_musicbrainz OR need_listenbrainz OR need_lastfm ORDER BY added_at DESC LIMIT ?`, ...params, limit);
  if (!rows.length) return;

  const apiKey = getSettings().lastfm?.apiKey ?? '';
  const fails: Record<Source, number> = { musicbrainz: 0, listenbrainz: 0, lastfm: 0 };
  const busyFails: Record<Source, number> = { musicbrainz: 0, listenbrainz: 0, lastfm: 0 };
  const aborted = new Set<Source>();
  const tagged = new Set<string>();
  let dirty = new Set<string>();

  /**
   * Run one provider call; undefined when it failed or the provider was given up on for this run (after 5 failures in
   * a row, a busy service's refusals included: once its hold is longer than a background job waits, they come at once).
   */
  const attempt = async <T>(source: Source, fn: () => Promise<T>): Promise<T | undefined> => {
    if (aborted.has(source)) return undefined;
    try {
      const v = await fn();
      fails[source] = busyFails[source] = 0;
      return v;
    } catch (e) {
      const busy = countFailure(stats, source, e);
      busyFails[source] = busy ? busyFails[source] + 1 : 0;
      log.debug(`${source}: ${(e as Error).message}`);
      if (++fails[source] >= MAX_CONSECUTIVE_ERRORS) {
        aborted.add(source);
        if (busyFails[source] >= fails[source]) log.info(`${source}: busy, skipped for the rest of this run (its tracks are asked again next run)`);
        else log.warn(`${source}: ${MAX_CONSECUTIVE_ERRORS} errors in a row, skipped for the rest of this run`);
      }
      return undefined;
    }
  };
  /** Store a source's tags and its check; nothing when the track was removed (e.g. by a scan) during the run. */
  const record = (t: Pending, source: Source, tags: RecordingTag[], ref: string | null) => {
    const stored = db.tx(() => {
      saveTrackGenres(t.id, source, tags);
      return db.run('INSERT OR REPLACE INTO recognition_checks (item_id, source, checked_at, ref) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM items WHERE id = ?)',
        t.id, source, Date.now(), ref, t.id).changes > 0;
    });
    if (!stored) return;
    if (tags.length) tagged.add(t.id);
    dirty.add(t.id);
  };
  const flush = (force: boolean) => {
    if (dirty.size && (force || dirty.size >= INVALIDATE_BATCH)) {
      invalidate([...dirty]);
      dirty = new Set();
    }
  };

  try {
    for (let i = 0; i < rows.length && aborted.size < sources.length; i += CHUNK) {
      const chunk = rows.slice(i, i + CHUNK);
      const lb = chunk.filter((t) => t.need_listenbrainz && t.mbid);
      if (lb.length && !aborted.has('listenbrainz')) {
        const found = await attempt('listenbrainz', () => lbRecordingTags([...new Set(lb.map((t) => t.mbid!))]));
        if (found) for (const t of lb) record(t, 'listenbrainz', found.get(t.mbid!) ?? [], t.mbid);
      }
      for (const t of chunk) {
        const song = songOf(t);
        if (t.need_musicbrainz && !aborted.has('musicbrainz')) {
          if (t.mbid) {
            const tags = await attempt('musicbrainz', () => mbRecordingTags(t.mbid!));
            if (tags) record(t, 'musicbrainz', tags, t.mbid);
          } else if (!song) {
            record(t, 'musicbrainz', [], null); // nothing to look it up by
          } else {
            const mbid = await attempt('musicbrainz', () => mbFindRecording({ ...song, durationMs: t.duration_ms }));
            if (mbid === null) record(t, 'musicbrainz', [], null);
            else if (mbid) {
              const tags = await attempt('musicbrainz', () => mbRecordingTags(mbid));
              if (tags) record(t, 'musicbrainz', tags, mbid);
            }
          }
        }
        if (t.need_lastfm && !aborted.has('lastfm')) {
          if (!song) record(t, 'lastfm', [], t.mbid);
          else {
            const tags = await attempt('lastfm', () => lastfmTrackTags({ ...song, apiKey }));
            if (tags) record(t, 'lastfm', tags, t.mbid);
          }
        }
      }
      flush(false);
      progress(30 + 55 * (Math.min(i + CHUNK, rows.length) / rows.length));
    }
  } finally {
    flush(true);
    result.tagged = tagged.size;
  }
}

/**
 * The "Recognise music" run: identification (0-30 %), per-song tags (30-85 %) and similar artists (85-100 %).
 * Does nothing, and makes no network call, when recognition is off; each step only uses the services the admin enabled.
 * Identification by sound needs an AcoustID key and "Identify untagged tracks automatically". The summary line says
 * whether identification ran (and if not, why), and which sources did not answer (asked again next run) or failed.
 */
export function recogniseMusic(progress: (p: number) => void = () => undefined, opts: { limit?: number } = {}): Promise<RecogniseResult> {
  return inBackground(() => recognise(progress, opts)); // a background job: may wait longer for a busy service
}

async function recognise(progress: (p: number) => void, opts: { limit?: number }): Promise<RecogniseResult> {
  const result: RecogniseResult = { identified: 0, tagged: 0, artists: 0, errors: 0, busy: 0 };
  const ms = getMusicSettings();
  if (!ms.recognition.enabled) return result;
  const limit = opts.limit ?? DEFAULT_LIMIT;
  const stats = newCallStats();

  let identification: string;
  let tried = false;
  if (!ms.acoustid.apiKey) identification = 'identification off (no AcoustID key)';
  else if (!ms.acoustid.autoIdentify) identification = 'identification off (automatic identification is off)';
  else {
    const r = await identifyUnidentified((p) => progress(p * 0.3), limit);
    result.identified = r.applied;
    tried = !!(r.checked || r.busy || r.skipped);
    const busy = r.busy ? `${r.busy} not answered (asked again next run)` : '';
    identification = r.skipped ? `identification skipped (${r.skipped})`
      : r.checked ? `identified ${r.applied} of ${r.checked} checked${r.failed ? `, ${r.failed} failed` : ''}${busy ? `, ${busy}` : ''}`
        : busy ? `identification: ${busy}` : 'no new tracks to identify';
  }
  progress(30);

  const sources = enabledSources();
  if (sources.length) await tagTracks(sources, limit, progress, result, stats);
  progress(85);

  result.artists = await refreshArtistSimilarity((p) => progress(85 + p * 0.15), undefined, stats); // gated like MusicBrainz
  progress(100);
  result.errors = stats.errors;
  result.busy = stats.busy;
  if (tried || result.tagged || result.artists || result.errors || result.busy) {
    const failures = failureSummary(stats);
    log.info(`Recognise music: ${identification}; tagged ${result.tagged}, linked ${result.artists} artist(s)${failures ? `; ${failures}` : ''}`);
  }
  return result;
}

/**
 * How many tracks are identified, have their own online genres, have their sound measured (of how many) or a learned
 * style in effect, and how many artists have similar artists linked.
 */
export function recognitionStatus(): RecognitionStatus {
  const t = db.get<{ tracks: number; identified: number; withSongGenres: number }>(`SELECT COUNT(*) tracks,
      TOTAL(${MBID_SQL} IS NOT NULL) identified,
      TOTAL(EXISTS (SELECT 1 FROM track_genres g WHERE g.item_id = i.id AND g.source <> 'learned')) withSongGenres
    FROM items i WHERE i.type = 'track' AND EXISTS (SELECT 1 FROM media m WHERE m.item_id = i.id)`)!;
  const a = db.get<{ n: number }>('SELECT COUNT(DISTINCT artist_id) n FROM artist_similarity')!;
  const sound = soundStatus();
  const dj = analysisStatus();
  return {
    tracks: t.tracks, identified: Math.round(t.identified), withSongGenres: Math.round(t.withSongGenres), artistsLinked: a.n,
    soundAnalysed: sound.analysed, soundTotal: sound.total, learned: getFeatureMap().learnedInUse(), learnerAccuracy: getLearnerState()?.accuracy ?? null,
    djAnalysed: Math.max(0, dj.analyzed - dj.failed), djAnalysisTotal: dj.total, djAnalysisFailed: dj.failed,
  };
}
