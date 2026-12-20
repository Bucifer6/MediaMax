import fs from 'node:fs';
import { pullAllTrakt } from './trakt.js';
import { pullAllSimkl } from './simkl.js';
import { refreshAllMdbRatings } from './mdblist.js';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { ScheduledTask, VideoRangeInfo } from '@mediamax/shared';
import { imageToneMapFilters, toneMapAlgorithmFor } from './hwaccel.js';
import { autoDetectEnabled, hasFilter, placeboConfirmed } from './transcoder.js';
import { detectIfChanged } from './hwdetect.js';
import { db } from '../db.js';
import { config } from '../config.js';
import { getKv, setKv, getSettings } from './settings.js';
import { bus, events } from './events.js';
import { logger, pruneCrashReports } from '../util/log.js';
import { notFound } from '../util/errors.js';
import { parseJson } from '../util/misc.js';
import { sidecarStamp } from './subtitles.js';
import { checkThemeSchedule } from './branding.js';
import { recalculateDateAdded, scanLibrary } from './scanner.js';
import { refreshDueSources, refreshSource, pruneOldPrograms, liveJobIds } from './livetv/livetv.js';
import { maybeLogWeekly, pruneActivity } from './activity.js';
import { activitySummary, weeklyMessage } from './stats.js';
import { pruneImageCache, registerImage } from './images.js';
import { pruneJellyfinIds } from './jellyfin/ids.js';
import { listSessions, reapSessions, tickSessions, transcodeDirInUse } from './playback.js';
import { tick as dvrTick, applyRules, recordingInProgress } from './dvr.js';
import { detectAll } from './introdetect.js';
import { enrichLibrary, retryMissingMetadata, retryMissingMusicArt } from './metadata/index.js';
import { fillFallbackArt } from './fallbackArt.js';
import { syncWatchers } from './watcher.js';
import { generateMissing } from './trickplay.js';
import { pluginTasks } from './plugins.js';
import { createBackup } from './backup.js';
import { analyseAll, newTracksPending } from './dj/analysis.js';
import { ANALYSE_AFTER_SCAN_DELAY_MS, analyseAfterScan, analyseAfterScans } from './dj/afterScan.js';
import { learnStyles } from './music/learner.js';
import { pruneVoices } from './dj/ai.js';
import { pruneOrphanStems } from './stems.js';
import { autoDownload, autoDownloadEnabled } from './subtitleProviders/index.js';
import { runAutoSubtitles } from './autosubs/queue.js';
import { ocrSettings, runOcrQueue } from './subocr/queue.js';
import { buildEmbeddings, embeddingsEnabled } from './ask/embed.js';
import { pruneRecaps } from './recap.js';
import { featureEnabled } from './ai/llm.js';
import { refreshAll as refreshPodcasts } from './podcasts.js';
import { checkAvailability } from './requests.js';
import { refreshSchedules } from './calendar.js';
import { backfillVideoRanges } from './hdrBackfill.js';
import { identifyUntagged } from './music/acoustid.js';
import { recogniseMusic } from './music/recognise.js';
import { flushQueue as flushListenBrainz } from './listenbrainz.js';
import { getMusicSettings } from './music/settings.js';
import { refreshMadeForYou } from './music/publish.js';
import { checkForUpdates, maybeAutoInstall, updateStatus } from './updates.js';
import { planScheduledRun, taskRunFinished, isDiskTask, getStorageSettings, DISK_TASKS, type PathFilter, type RunPlan } from './storage/storage.js';
import { lowPriority } from '../util/lowPriority.js';
import { en } from './i18n/locales/en.js';
import type { Translate } from './i18n/core.js';

const log = logger('tasks');

interface TaskDef {
  id: string;
  name: string;
  description: string;
  interval: () => number | null; // minutes
  /**
   * `filter` (disk-friendly mode): only touch media whose path passes, i.e. files on disks that are awake.
   * `ctx.scheduled`: started by the scheduler rather than an admin's Run now.
   * Resolves 'skipped' when the filter left it nothing to do: that is not a run, so nothing is recorded.
   */
  run: (progress: (p: number) => void, filter?: PathFilter, ctx?: { scheduled: boolean }) => Promise<void | 'skipped'>;
  /** The task honours `filter`, so it can run one disk's share (piggybacking on a disk that is awake). */
  diskFilter?: boolean;
  /**
   * After a scheduled run failed, run it again this many minutes later instead of a whole interval later; twice as
   * long after each further failure in a row, until the interval comes sooner.
   */
  retryMinutes?: number;
}

interface TaskState {
  lastRunAt: string | null;
  lastDurationMs: number | null;
  lastResult: 'ok' | 'error' | null;
  lastError: string | null;
  /** Set by a failed scheduled run of a task with retryMinutes: due again from then. Not part of the API. */
  retryAt?: string;
  /** Scheduled runs of such a task that failed in a row (sets the next retry's delay). Not part of the API. */
  failures?: number;
}

/** ffmpeg arguments for an episode/video thumbnail; HDR sources are tone-mapped (at 360 lines) so they aren't washed out. */
function thumbArgs(file: string, atSec: number, dest: string, range: VideoRangeInfo | null, o: { toneMap: boolean; hasFilter?: (f: string) => boolean; placeboWorks?: boolean } = { toneMap: false }): string[] {
  const tm = o.toneMap ? imageToneMapFilters(range, 360, { hasFilter: o.hasFilter ?? hasFilter, placeboWorks: o.placeboWorks, algorithm: toneMapAlgorithmFor(range, getSettings().transcoding) }) : [];
  return ['-v', 'error', '-y', '-threads', '1', '-ss', String(atSec), '-i', file, '-frames:v', '1', '-vf', [...tm, "scale='min(640,iw)':-2"].join(','), '-q:v', '4', dest];
}

function grabThumb(file: string, atSec: number, dest: string, range: VideoRangeInfo | null = null): Promise<boolean> {
  const toneMap = !!range && range.hdrFormat !== 'sdr' && getSettings().transcoding.toneMapImages !== false;
  return new Promise((resolve) => {
    const p = lowPriority(spawn(config.ffmpeg, thumbArgs(file, atSec, dest, range, { toneMap, placeboWorks: toneMap && placeboConfirmed() })));
    p.on('error', () => resolve(false));
    p.on('exit', (c) => resolve(c === 0 && fs.existsSync(dest)));
  });
}

/** Updating now would interrupt someone: something is playing or recording. */
const serverBusy = () => listSessions().length > 0 || recordingInProgress();

const DEFS: TaskDef[] = [
  {
    id: 'scan-libraries', name: 'Scan all libraries', description: 'Look for new, changed and removed media in every library.',
    interval: () => getSettings().scanIntervalMinutes || null,
    // A share that was offline or asleep is looked at again in half an hour (then less and less often), not a whole
    // interval later.
    retryMinutes: 30,
    diskFilter: true,
    run: async (progress, filter) => {
      // With a disk filter, the libraries with a folder on an awake disk, and only those folders: a library spread over
      // several disks is scanned one disk at a time.
      const libs = db.all<{ id: string; name: string; paths: string }>("SELECT id, name, paths FROM libraries WHERE type NOT LIKE 'iptv-%'")
        .filter((l) => !filter || parseJson<string[]>(l.paths, []).some((p) => filter(p)));
      if (filter && !libs.length) return 'skipped';
      // Every library that can be scanned is; then the task fails naming what was not read and may hide media, so
      // Admin → Tasks doesn't show a success while a share was offline or a scan broke off.
      const problems: string[] = [];
      for (let i = 0; i < libs.length; i++) {
        const r = await scanLibrary(libs[i].id, filter ? { rootFilter: filter } : {});
        const folders = r.missed.slice(0, 3).join(', ') + (r.missed.length > 3 ? ` and ${r.missed.length - 3} more` : '');
        if (!r.complete) problems.push(`${libs[i].name} (${r.error ?? folders})`);
        progress(Math.round(((i + 1) / libs.length) * 100));
      }
      // New or changed music is analysed soon, not up to 6 hours later (scans that add items also announce them with
      // library.new; both land on the same debounced trigger, so one scan asks for one analysis run). Without the
      // scheduler (MEDIAMAX_NO_SCHEDULER) there is no trigger: analysis starts now, as it did before the trigger
      // (runTask is a no-op while the analysis task is already running).
      if (afterScan) afterScan.poke();
      else void analyseAfterScan(newTracksPending, () => runTask('dj-analysis', filter)).catch((e) => log.warn(`Analysis after scan failed: ${(e as Error).message}`));
      if (problems.length) throw new Error(`Could not read: ${problems.join('; ')}`);
    },
  },
  {
    id: 'recalculate-date-added', name: 'Recalculate date added',
    description: 'Re-apply each library\'s "Date added" rule (file creation or modification time) to the items it already has, without a full rescan.',
    interval: () => null,
    run: async () => {
      const n = await recalculateDateAdded();
      log.info(`Recalculate date added changed ${n} item(s)`);
    },
  },
  {
    id: 'refresh-livetv', name: 'Refresh Live TV & IPTV', description: 'Refresh channels, EPG guide data and Xtream VOD/series catalogues when due.',
    interval: () => 30,
    run: async () => refreshDueSources(),
  },
  {
    id: 'refresh-livetv-all', name: 'Force refresh all Live TV sources', description: 'Re-download every playlist, catalogue and guide now.',
    interval: () => null,
    run: async (progress) => {
      const s = db.all<{ id: string }>('SELECT id FROM live_sources WHERE enabled = 1');
      for (let i = 0; i < s.length; i++) {
        await refreshSource(s[i].id);
        progress(Math.round(((i + 1) / s.length) * 100));
      }
    },
  },
  {
    id: 'refresh-metadata', name: 'Refresh all metadata',
    description: 'Re-fetch metadata and artwork for every movie, show, artist, album and audiobook from TMDB and the providers enabled under Server settings → Metadata.',
    interval: () => null,
    run: async (progress) => {
      const libs = db.all<{ id: string }>("SELECT id FROM libraries WHERE type IN ('movies','shows','music','audiobooks') AND fetch_metadata = 1");
      for (let i = 0; i < libs.length; i++) {
        await enrichLibrary(libs[i].id, { refresh: true, local: true, onProgress: (d, t) => progress(Math.min(99, Math.round(((i + d / Math.max(t, 1)) / libs.length) * 100))) });
        progress(Math.round(((i + 1) / libs.length) * 100));
      }
    },
  },
  {
    id: 'missing-metadata', name: 'Fill in missing metadata',
    description: 'Ask TMDB and the metadata providers again for movies and shows that have no match or no poster yet, and for artists and albums without a picture (after a day, then less and less often).',
    interval: () => 6 * 60,
    run: async (progress) => {
      await retryMissingMetadata((d, t) => progress(Math.round((d / Math.max(t, 1)) * 50)));
      progress(50); // movies and shows done (also when there were none)
      await retryMissingMusicArt((d, t) => progress(50 + Math.round((d / Math.max(t, 1)) * 50)));
    },
  },
  {
    id: 'detect-intros', name: 'Detect intros & credits', description: 'Audio-fingerprint TV episodes to find intros and end credits for Skip buttons.',
    interval: () => 24 * 60,
    diskFilter: true,
    run: async (progress, filter) => {
      const n = await detectAll(progress, filter);
      log.info(`Intro detection updated ${n} episode(s)`);
    },
  },
  {
    id: 'episode-thumbnails', name: 'Generate missing thumbnails',
    description: 'Extract preview images for episodes and videos that have none, and draw posters from a frame for movies, videos and shows that no metadata gave any artwork.',
    interval: () => 12 * 60,
    diskFilter: true,
    run: async (progress, filter) => {
      const rows = db.all(`SELECT i.id, m.path, m.duration_ms, m.video_range FROM items i JOIN media m ON m.item_id = i.id
        WHERE i.type IN ('episode','video') AND i.thumb IS NULL AND m.path IS NOT NULL AND m.duration_ms > 0 GROUP BY i.id LIMIT 2000`).filter((r) => !filter || filter(r.path));
      const dir = path.join(config.cacheDir, 'thumbs');
      fs.mkdirSync(dir, { recursive: true });
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const dest = path.join(dir, `${r.id}.jpg`);
        if (fs.existsSync(dest) || (await grabThumb(r.path, Math.round((r.duration_ms / 1000) * 0.2), dest, parseJson<VideoRangeInfo | null>(r.video_range, null)))) {
          db.run('UPDATE items SET thumb = ? WHERE id = ?', registerImage(dest), r.id);
        }
        if (i % 10 === 0) progress(Math.round(((i + 1) / rows.length) * 50));
      }
      // Then fallback posters and backdrops for titles no metadata gave any (shows use the stills made above).
      await fillFallbackArt(grabThumb, filter, (d, t) => progress(50 + Math.round((d / Math.max(t, 1)) * 50)));
    },
  },
  {
    id: 'trickplay', name: 'Generate scrub previews', description: 'Build seek-bar preview thumbnails (trickplay) for movies and episodes. Enable in Settings → Trickplay.',
    interval: () => (getSettings().trickplay.enabled ? 6 * 60 : null),
    diskFilter: true,
    run: async (progress, filter) => {
      const n = await generateMissing(progress, 500, filter);
      log.info(`Trickplay generated for ${n} file(s)`);
    },
  },
  {
    id: 'subtitles', name: 'Download missing subtitles', description: 'Fetch the best-matching subtitles from your subtitle providers (OpenSubtitles, Subs.ro, plugins) in your preferred languages for recent media.',
    interval: () => (autoDownloadEnabled() ? 12 * 60 : null),
    diskFilter: true,
    run: async (progress, filter) => {
      const n = await autoDownload(progress, filter);
      log.info(`Downloaded ${n} subtitle file(s)`);
    },
  },
  {
    id: 'auto-subtitles', name: 'Generate missing subtitles',
    description: 'Create subtitles with speech-to-text (whisper) for media that still has none in your languages after the download task, translated by the language model when needed. One title at a time, low priority, only inside the night window set in Admin → AI.',
    interval: () => (featureEnabled('autoSubtitles') ? 30 : null),
    run: async (progress) => {
      const n = await runAutoSubtitles(progress);
      if (n) log.info(`Generated subtitles for ${n} title(s)`);
    },
  },
  {
    id: 'subtitle-ocr', name: 'OCR bitmap subtitles',
    description: 'Read bitmap subtitles (Blu-ray PGS, DVD, DVB) into text tracks with Tesseract, so players that can\'t draw them show text instead of a burned-in transcode. One track at a time, low priority. Turn it on in Server settings → Subtitles.',
    interval: () => (ocrSettings().scheduled ? 24 * 60 : null),
    diskFilter: true,
    run: async (progress, filter) => {
      const n = await runOcrQueue(progress, { enqueueMissing: true, filter });
      if (n) log.info(`Read ${n} bitmap subtitle track(s) into text`);
    },
  },
  {
    id: 'ask-embeddings', name: 'Build search embeddings',
    description: 'Compute semantic vectors of plots and taglines so Ask can match descriptions ("that heist film with red jumpsuits"). Enable under Admin → AI → Ask.',
    interval: () => (embeddingsEnabled() ? 12 * 60 : null),
    run: async (progress) => {
      await buildEmbeddings(progress);
    },
  },
  {
    id: 'podcasts', name: 'Refresh podcasts', description: 'Check subscribed podcast feeds for new episodes (and download them when auto-download is on).',
    interval: () => 60,
    run: async (progress) => {
      const n = await refreshPodcasts(progress);
      if (n) log.info(`${n} new podcast episode(s)`);
    },
  },
  {
    id: 'requests', name: 'Check requested titles', description: 'Mark approved requests as available once they arrive in a library.',
    interval: () => 30,
    run: async () => {
      const n = checkAvailability();
      if (n) log.info(`${n} request(s) now available`);
    },
  },
  {
    id: 'tv-schedules', name: 'Refresh TV schedules', description: 'Fetch the next airing episode of each show from TMDB for the calendar and the Coming Soon row.',
    interval: () => 24 * 60,
    run: async (progress) => {
      const n = await refreshSchedules(progress);
      if (n) log.info(`Refreshed the schedule of ${n} show(s)`);
    },
  },
  {
    id: 'dvr-rules', name: 'Apply series recording rules', description: 'Schedule upcoming programmes that match your series recording rules.',
    interval: () => 60,
    run: async () => applyRules(),
  },
  {
    id: 'dj-analysis', name: 'Analyse music for DJ mode', description: 'Detect tempo (BPM), musical key, energy and mix points of new or changed tracks, measure how each song sounds, and learn a style for songs that have no genre.',
    interval: () => 6 * 60,
    diskFilter: true,
    run: async (progress, filter) => {
      await analyseAll((p) => progress(Math.round(p * 0.9)), Infinity, filter);
      await learnStyles((p) => progress(90 + Math.round(p * 0.1)));
    },
  },
  {
    id: 'backup', name: 'Back up server', description: 'Snapshot the database, branding, artwork, avatars, plugins and subtitles (Admin → Backups).',
    interval: () => (getSettings().backups.intervalDays > 0 ? getSettings().backups.intervalDays * 24 * 60 : null),
    run: async () => {
      await createBackup('scheduled');
    },
  },
  {
    id: 'identify-untagged', name: 'Identify untagged tracks', description: 'Fingerprint music files without MusicBrainz ids or artist/title tags and look them up on AcoustID (needs an AcoustID key and fpcalc). Files are never modified.',
    interval: () => (getMusicSettings().acoustid.autoIdentify ? 24 * 60 : null),
    run: async (progress) => {
      await identifyUntagged(progress, 2000);
    },
  },
  {
    id: 'recognise-music', name: 'Recognise music',
    description: 'Identifies songs and looks up each song\'s genres and similar artists online, so radio and mixes stay in style.',
    interval: () => (getMusicSettings().recognition.enabled ? 12 * 60 : null),
    run: async (progress) => {
      await recogniseMusic(progress);
    },
  },
  {
    id: 'made-for-you', name: 'Make “Made for you” playlists',
    description: 'Refresh each active listener’s Daily Mixes, On Repeat and Liked Songs every day, Discover Weekly on Mondays and New on the server on Fridays, at the first run after 04:00 server time.',
    // Hourly: each run only does what is due (see music/publish.ts), so the first run after 04:00 does the day's work.
    interval: () => 60,
    run: async (progress) => {
      await refreshMadeForYou(progress);
    },
  },
  {
    id: 'tracking-sync', name: 'Sync Trakt and SIMKL', description: 'Pull watched history, resume points, watchlists and ratings from connected Trakt and SIMKL accounts.',
    interval: () => 360,
    run: async () => {
      await pullAllTrakt();
      await pullAllSimkl();
    },
  },
  {
    id: 'mdblist-ratings', name: 'Fetch MDBList ratings', description: 'Add IMDb, Rotten Tomatoes, Metacritic, Trakt, Letterboxd and MyAnimeList ratings to movies and shows (needs an MDBList key; at most 900 titles a day).',
    interval: () => 24 * 60,
    run: async (progress) => {
      await refreshAllMdbRatings(progress);
    },
  },
  {
    id: 'listenbrainz-queue', name: 'Send queued ListenBrainz listens', description: 'Retry listens that could not be sent to ListenBrainz (offline or rate limited).',
    interval: () => 30,
    run: async () => {
      await flushListenBrainz();
    },
  },
  {
    id: 'hardware-detection', name: 'Detect transcoding hardware',
    description: 'Test which GPUs, encoders, decoders and tone-mapping filters work for transcoding (Settings → Transcoding). Scheduled runs only test again when GPUs, drivers or ffmpeg change; Run now always does.',
    interval: () => 6 * 60,
    run: async (progress, _filter, ctx) => {
      // Scheduled runs follow the same rules as background detection (never under node --test or MEDIAMAX_NO_HWDETECT).
      if (ctx?.scheduled && !autoDetectEnabled()) return;
      await detectIfChanged(progress, !ctx?.scheduled);
    },
  },
  {
    id: 'hdr-formats', name: 'Detect HDR formats', description: 'Identify HDR10, HDR10+, HLG and Dolby Vision (profile, fallback layer) for HDR files scanned before HDR detection.',
    interval: () => 24 * 60,
    run: async (progress) => {
      await backfillVideoRanges(progress);
    },
  },
  {
    id: 'check-updates', name: 'Check for Vibe updates', description: 'Look for a new Vibe release on GitHub (Admin → Updates), and install it when automatic updates are on.',
    interval: () => (getSettings().updates.autoCheck ? 12 * 60 : null),
    run: async () => {
      const s = await checkForUpdates();
      if (s.lastError) throw new Error(s.lastError);
      await maybeAutoInstall(serverBusy());
    },
  },
  {
    id: 'auto-update', name: 'Install Vibe updates', description: 'Install a new Vibe release found by the update check once nothing is playing or recording (Admin → Updates → Install updates automatically).',
    interval: () => {
      const s = updateStatus();
      return s.autoInstall && s.canAutoInstall ? 30 : null;
    },
    run: async () => {
      await maybeAutoInstall(serverBusy());
    },
  },
  {
    id: 'cleanup', name: 'Clean up', description: 'Prune old activity, guide data, cached images, old crash reports and stale transcode files; add the weekly summary of who played what.',
    interval: () => 24 * 60,
    run: async () => {
      pruneActivity();
      maybeLogWeekly(() => weeklyMessage(activitySummary(7)));
      pruneOldPrograms();
      pruneImageCache();
      pruneJellyfinIds();
      pruneVoices();
      pruneOrphanStems((id) => !!db.get('SELECT 1 FROM items WHERE id = ?', id));
      pruneSubtitleCache();
      pruneRecaps();
      sweepTranscodeDir();
      pruneCrashReports();
      db.exec('PRAGMA optimize');
    },
  },
];

/** Transcode directories (named by job id) untouched for 6 hours whose job is no longer running. */
export function sweepTranscodeDir(dir = config.transcodeDir, maxAgeMs = 6 * 3600000): number {
  const inUse = transcodeDirInUse();
  const live = new Set(liveJobIds());
  let n = 0;
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return 0;
  }
  for (const d of names) {
    const p = path.join(dir, d);
    try {
      if (Date.now() - fs.statSync(p).mtimeMs > maxAgeMs && !inUse(d) && !live.has(d)) {
        fs.rmSync(p, { recursive: true, force: true });
        n++;
      }
    } catch {
      /* ignore */
    }
  }
  return n;
}

/**
 * Converted subtitles (cache/subs/<mediaId>_<index>_<mtime>[.s<sidecar mtime>x<size>].<ext>) and extracted fonts (cache/subfonts/<mediaId>_<mtime>)
 * of media that is gone or has changed since (a new mtime gets a new cache entry, the old one is never read again).
 */
export function pruneSubtitleCache(cacheDir = config.cacheDir): number {
  const mtimeOf = (id: string) => db.get<{ mtime: number | null }>('SELECT mtime FROM media WHERE id = ?', id);
  let n = 0;
  // A converted sidecar (<mtime>.s<sidecar mtime>x<size>) also goes once the sidecar itself has changed.
  const sidecarChanged = (id: string, index: string, stamp: string) => {
    const subs = parseJson<{ index: number; external?: boolean; path?: string }[]>(db.get<{ subs: string | null }>('SELECT subs FROM media WHERE id = ?', id)?.subs, []);
    const s = subs.find((x) => x.index === Number(index));
    return !s || sidecarStamp(s) !== stamp;
  };
  for (const [sub, re] of [['subs', /^(.+)_(\d+)_(-?\d+)(\.s\d+x\d+u?)?\.[\w.]+$/], ['subfonts', /^(.+)_()(-?\d+)()$/]] as const) {
    const dir = path.join(cacheDir, sub);
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      // UTF-8 copies of sidecars (subtitles.ts utf8Sidecar): made again on demand, so unused ones simply expire.
      if (sub === 'subs' && name.startsWith('utf8-')) {
        try {
          if (Date.now() - fs.statSync(path.join(dir, name)).atimeMs > 30 * 86400000 && Date.now() - fs.statSync(path.join(dir, name)).mtimeMs > 30 * 86400000) {
            fs.rmSync(path.join(dir, name), { force: true });
            n++;
          }
        } catch {
          /* gone already */
        }
        continue;
      }
      const m = re.exec(name);
      if (!m) continue;
      const row = mtimeOf(m[1]);
      if (row && String(row.mtime ?? 0) === m[3] && !(m[4] && sidecarChanged(m[1], m[2], m[4]))) continue;
      fs.rmSync(path.join(dir, name), { recursive: true, force: true });
      n++;
    }
  }
  return n;
}

const running = new Map<string, number>(); // id -> progress
/** Tasks asked to run soon (requestTaskRun): the scheduler starts them at its next check that its gates allow. */
const requested = new Set<string>();

function state(id: string): TaskState {
  return getKv<TaskState>(`task:${id}`, { lastRunAt: null, lastDurationMs: null, lastResult: null, lastError: null });
}

/** Built-in tasks' name and description in the reader's language (`t`); plugin tasks as the plugin wrote them. */
function toTask(d: TaskDef, t?: Translate): ScheduledTask {
  const { retryAt: _retryAt, failures: _failures, ...s } = state(d.id);
  const own = t && `server.task.${d.id}.name` in en;
  return { id: d.id, name: own ? t(`server.task.${d.id}.name`) : d.name, description: own ? t(`server.task.${d.id}.description`) : d.description, intervalMinutes: d.interval(), ...s, running: running.has(d.id), progress: running.get(d.id) ?? null };
}

/** Built-in tasks plus tasks registered by active plugins. */
const allDefs = (): TaskDef[] => [
  ...DEFS,
  ...pluginTasks().map((t) => ({ id: t.id, name: t.name, description: t.description ?? 'Plugin task', interval: () => t.intervalMinutes ?? null, run: t.run })),
];

export const listTasks = (t?: Translate) => allDefs().map((d) => toTask(d, t));

export const isTaskRunning = (id: string) => running.has(id);
export const taskSupportsDiskFilter = (id: string) => !!allDefs().find((x) => x.id === id)?.diskFilter;

/**
 * How long a postponed task waits before a woken disk runs its share again, after `failures` failed runs there in a
 * row: its retryMinutes (30 when it has none), twice as long after each further failure, at most its interval (a day
 * when it has none). Same steps as a failed scheduled run's retry.
 */
export function piggybackRetryMinutes(id: string, failures: number): number {
  const d = allDefs().find((x) => x.id === id);
  return Math.min((d?.retryMinutes ?? 30) * 2 ** (failures - 1), d?.interval() || 24 * 60);
}

/**
 * Run a task now; resolves whether it succeeded (false: it failed, or was not started). With `filter` (a disk-friendly
 * piggyback run) only that share of the work is done, so the task's last-run time is left alone and the rest still
 * runs in the maintenance window.
 */
export async function runTask(id: string, filter?: PathFilter, plan?: RunPlan): Promise<boolean> {
  const d = allDefs().find((x) => x.id === id);
  if (!d) throw notFound('Task not found');
  if (running.has(id)) return false;
  if (filter && !d.diskFilter) return false;
  running.set(id, 0);
  // A full run answers an earlier request; one asked for while it runs (new music since it started) stays asked.
  if (!filter || plan) requested.delete(id);
  events.toAdmins({ type: 'task.updated', task: toTask(d) });
  const started = Date.now();
  let lastEmit = 0;
  const piggyback = !!filter && !plan;
  try {
    const outcome = await d.run((p) => {
      running.set(id, p);
      if (Date.now() - lastEmit > 1000) {
        lastEmit = Date.now();
        events.toAdmins({ type: 'task.updated', task: toTask(d) });
      }
    }, filter, { scheduled: !!plan });
    if (outcome === 'skipped') return true;
    if (piggyback) setKv(`task:${id}`, { ...state(id), lastResult: 'ok', lastError: null });
    else setKv(`task:${id}`, { lastRunAt: new Date().toISOString(), lastDurationMs: Date.now() - started, lastResult: 'ok', lastError: null });
    if (!piggyback) taskRunFinished(id, plan);
    return true;
  } catch (e) {
    log.error(`Task ${id} failed`, e);
    const failed = { lastResult: 'error' as const, lastError: (e as Error).message };
    if (piggyback) setKv(`task:${id}`, { ...state(id), ...failed });
    else {
      const now = Date.now();
      let retry: Pick<TaskState, 'retryAt' | 'failures'> = {};
      if (plan && d.retryMinutes) {
        // 30 minutes, then 1, 2, 4 hours…: a share away for a week must not bring a full scan of every library (waking
        // every other disk) every half hour.
        const failures = (state(id).failures ?? 0) + 1;
        const delay = d.retryMinutes * 2 ** (failures - 1);
        const iv = d.interval();
        retry = { failures, ...(iv && delay < iv ? { retryAt: new Date(now + delay * 60000).toISOString() } : {}) };
      }
      setKv(`task:${id}`, { lastRunAt: new Date(now).toISOString(), lastDurationMs: now - started, ...failed, ...retry });
    }
    return false;
  } finally {
    running.delete(id);
    events.toAdmins({ type: 'task.updated', task: toTask(d) });
  }
}

/** Scheduled tasks that keep the CPU busy for a long time: at most one of them runs at once (manual runs are not held back). */
const HEAVY_TASKS = new Set([...DISK_TASKS, 'ask-embeddings', 'identify-untagged', 'recognise-music', 'auto-subtitles', 'refresh-metadata']);
const isHeavyTask = (id: string) => HEAVY_TASKS.has(id);

let timers: NodeJS.Timeout[] = [];
/** When the scheduler first looks for due tasks after it starts, and how long after a scan it asks for DJ analysis (tests shorten them). */
export const schedulerTiming = { firstCheckMs: 20000, analyseAfterScanMs: ANALYSE_AFTER_SCAN_DELAY_MS };
/** Scheduler housekeeping undone by stopScheduler (listeners, the after-scan trigger). */
let stops: (() => void)[] = [];
/** DJ analysis after a scan (any scan: Scan all libraries, watchers, arr webhooks, DVR); set while the scheduler runs. */
let afterScan: { poke(): void; stop(): void } | null = null;
/** The scheduler's due-task check, while it runs. */
let checkNow: (() => void) | null = null;

/**
 * Ask for a task to run soon, as a scheduled run: at the scheduler's next check, through the same gates as a due task
 * (one CPU-heavy task at a time, disk-friendly mode), so it waits for a heavy task that is running instead of starting
 * beside it. A request stays until the task runs in full.
 */
export function requestTaskRun(id: string) {
  requested.add(id);
  checkNow?.();
}

export function startScheduler() {
  // Fast housekeeping loops.
  timers.push(setInterval(() => void dvrTick().catch((e) => log.error('DVR tick failed', e)), 15000));
  timers.push(setInterval(() => reapSessions(), 30000));
  timers.push(setInterval(() => tickSessions(), 5000));
  // Seasonal themes: tell clients when one starts or ends.
  checkThemeSchedule();
  timers.push(setInterval(() => checkThemeSchedule(), 5 * 60000));
  if (process.env.MEDIAMAX_NO_WATCH !== '1') {
    syncWatchers();
    timers.push(setInterval(() => syncWatchers(), 60000));
  }
  // Interval tasks: check every minute which are due.
  // Disk-friendly mode (Admin → Storage) may postpone tasks that read media files to the maintenance window.
  let checking = false;
  const check = () => {
    if (checking) return;
    checking = true;
    void (async () => {
      for (const d of allDefs()) {
        const iv = d.interval();
        const asked = requested.has(d.id);
        if ((!iv && !asked) || running.has(d.id)) continue;
        const st = state(d.id);
        const since = st.lastRunAt ? Date.now() - Date.parse(st.lastRunAt) : Infinity;
        // A scheduled run that failed (a share offline) is due again sooner, for tasks that say so.
        const retry = !!st.retryAt && Date.now() >= Date.parse(st.retryAt);
        if (iv && since <= iv * 60000 && !retry && !asked) continue;
        // Disk-friendly: one media-disk job at a time (scan first), instead of all of them at window start.
        if (isDiskTask(d.id) && getStorageSettings().diskFriendly && [...running.keys()].some(isDiskTask)) continue;
        // CPU-heavy jobs (decoding media, fingerprinting, embeddings) run one at a time whatever the disk mode, so a
        // fresh start or a big library doesn't launch scans, thumbnails, intro detection and music analysis together.
        // The library scan waits too, but only until it is a whole extra interval late: it is the catch-all for files
        // automatic detection missed, and thumbnails or music analysis of a big library can take many hours.
        const overdue = d.id === 'scan-libraries' && !!iv && since > 2 * iv * 60000;
        if (isHeavyTask(d.id) && !overdue && [...running.keys()].some(isHeavyTask)) continue;
        const plan = await planScheduledRun(d.id).catch(() => ({ run: true }) as RunPlan);
        if (!plan.run) continue;
        if (plan.filter && !d.diskFilter) continue; // can't split this one by disk: wait for the window
        void runTask(d.id, plan.filter, plan);
      }
    })().finally(() => {
      checking = false;
    });
  };
  // Give the server a moment to boot before heavy work.
  timers.push(setTimeout(check, schedulerTiming.firstCheckMs));
  timers.push(setInterval(check, 60000));
  checkNow = check;
  // New music from any scan is analysed for DJ mode a quiet minute later, as a scheduled run (see requestTaskRun).
  // While the analysis task runs, the tracks it has not reached yet still count as waiting: the trigger checks again
  // after the run instead of asking for a second one.
  const trigger = analyseAfterScans(newTracksPending, async () => {
    requestTaskRun('dj-analysis');
    return true;
  }, schedulerTiming.analyseAfterScanMs, (e) => log.warn(`Analysis after scan failed: ${e.message}`), () => running.has('dj-analysis'));
  afterScan = trigger;
  const onNew = () => trigger.poke();
  bus.on('library.new', onNew);
  stops.push(() => {
    bus.off('library.new', onNew);
    trigger.stop();
    if (afterScan === trigger) afterScan = null;
    checkNow = null;
  });
}

export function stopScheduler() {
  timers.forEach((t) => clearInterval(t));
  timers = [];
  stops.forEach((f) => f());
  stops = [];
}
