/**
 * Where downloaded subtitles live and how they join the media row's subtitle list.
 *
 *  - "data" (default, the original behaviour): <data>/subtitles/<mediaId>/<lang>.<std|hi|forced>.<id>.<ext>, so
 *    read-only libraries work. Listed with index 2000+.
 *  - "sidecar": next to the video as "<Video name>.<lang>[.forced|.sdh].<ext>", with the provider's name before the
 *    extension when that name is taken. Falls back to the data folder when both names are taken or the library is
 *    read-only. Sidecars Vibe wrote are recorded in `subtitle_downloads` and listed with index 3000+ so the UI can
 *    delete them; other sidecars keep 1000+. One saved for a video with a longer name ("Film - Extended") is never
 *    listed for "Film", though its name begins with that too.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { SubtitleStream } from '@mediamax/shared';
import { db } from '../../db.js';
import { config } from '../../config.js';
import { notFound } from '../../util/errors.js';
import { stableId } from '../../util/ids.js';
import { parseJson } from '../../util/misc.js';
import { normLang } from '../probe.js';
import { ext, parseSubtitleName, stripExt, SUB_EXT } from '../parser.js';
import { logger } from '../../util/log.js';
import { isValidUtf8Name } from '../../util/fsnames.js';

/** Entry names usable as paths: names that aren't valid UTF-8 (legacy character sets) are left out, as in the scanner. */
const usableNames = (dir: string) => fs.readdirSync(dir, { encoding: 'buffer' }).filter(isValidUtf8Name).map((b) => b.toString('utf8'));

const log = logger('subtitles');

export const subtitlesDir = (mediaId: string) => path.join(config.dataDir, 'subtitles', mediaId);

type StoredSub = SubtitleStream & { path: string };

const labels = new Map<string, string>([['opensubtitles', 'OpenSubtitles'], ['subsro', 'Subs.ro']]);
/** Display names for provider ids (plugins register theirs). */
export const setProviderLabel = (id: string, name: string) => labels.set(id, name);
export const providerLabel = (id: string) => labels.get(id) ?? id;

interface DownloadRecord { provider: string; provider_file_id?: string | null; release?: string | null; created_at?: string }

function recorded(mediaId: string): Map<string, DownloadRecord> {
  try {
    return new Map(db.all<DownloadRecord & { path: string }>('SELECT path, provider, provider_file_id, release, created_at FROM subtitle_downloads WHERE media_id = ?', mediaId).map((r) => [r.path, r]));
  } catch {
    return new Map();
  }
}

/** Names a subtitle file for good: its number is its place in the list, which another download or delete changes. */
export const subtitleKey = (file: string) => stableId(file);

/** When each of a file's subtitles (by path) was last downloaded: a new download can replace the file of an older one. */
export const downloadTimes = (mediaId: string) => new Map([...recorded(mediaId)].map(([file, r]) => [file, Date.parse(r.created_at ?? '') || 0]));

/** Generated text tracks: whisper (AI) and OCR of a bitmap track. They sort after every real download. */
const GENERATED = new Set(['ai-whisper', 'ocr']);
/** An OCR track's source: its record's file id is "s<stream index>". */
const ocrSource = (r: DownloadRecord | undefined) => (r?.provider === 'ocr' && /^s\d+$/.test(r.provider_file_id ?? '') ? Number(r.provider_file_id!.slice(1)) : null);

const flagTitle = (flag: string | undefined) => (flag === 'hi' ? ' (SDH)' : flag === 'forced' ? ' (Forced)' : '');
const codecFor = (f: string) => (f.endsWith('.vtt') ? 'webvtt' : f.endsWith('.ass') ? 'ass' : 'subrip');

/** Downloaded subtitles in the data folder (stored outside media folders so read-only libraries work). */
function downloadedSubs(mediaId: string, startIndex: number): StoredSub[] {
  const dir = subtitlesDir(mediaId);
  if (!fs.existsSync(dir)) return [];
  const rec = recorded(mediaId);
  // Auto-generated (AI, OCR) subtitles sort after every downloaded one, so players that pick "the first subtitle in
  // my language" prefer a real download.
  const generated = (f: string) => GENERATED.has(rec.get(path.join(dir, f))?.provider ?? '');
  return fs.readdirSync(dir).filter((f) => /\.(srt|vtt|ass)$/i.test(f)).sort((a, b) => Number(generated(a)) - Number(generated(b)) || (a < b ? -1 : a > b ? 1 : 0)).map((f, i) => {
    const [lang, flag] = f.split('.');
    const p = path.join(dir, f);
    // Files from before providers existed have no record: they all came from OpenSubtitles.
    const r = rec.get(p);
    const provider = r?.provider ?? 'opensubtitles';
    const ocrOf = ocrSource(r);
    return {
      // An OCR track is titled after its source ("English (OCR)", kept in the record's release field).
      index: startIndex + i, codec: codecFor(f), language: normLang(lang), title: ocrOf != null && r?.release ? r.release : providerLabel(provider) + flagTitle(flag),
      default: false, forced: flag === 'forced', external: true, path: p, ...(ocrOf != null ? { ocrOf } : {}),
    };
  });
}

function safeIsDir(p: string) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** Sidecar subtitles next to a video (and in Subs/Subtitles folders). Ones Vibe downloaded get 3000+. */
export function sidecarSubs(videoPath: string, mediaId?: string): SubtitleStream[] {
  const dir = path.dirname(videoPath);
  let files: string[] = [];
  try {
    files = usableNames(dir);
  } catch {
    return [];
  }
  const subsDirs = SUBS_DIRS.map((d) => path.join(dir, d)).filter(safeIsDir);
  const candidates = [...files.map((f) => path.join(dir, f)), ...subsDirs.flatMap((d) => usableNames(d).map((f) => path.join(d, f)))];
  return subsFromCandidates(videoPath, candidates, mediaId);
}

const SUBS_DIRS = ['subs', 'subtitles', 'Subs', 'Subtitles'];

/**
 * sidecarSubs without blocking the server (the scanner runs it for every file, usually on a network share). The
 * sub-folders are found in the folder listing, so a name matches exactly once even on a case-insensitive disk.
 */
async function sidecarSubsAsync(videoPath: string, mediaId?: string, listing?: string[] | null): Promise<SubtitleStream[]> {
  const dir = path.dirname(videoPath);
  const list = async (d: string) => (await fs.promises.readdir(d, { encoding: 'buffer' })).filter(isValidUtf8Name).map((b) => b.toString('utf8'));
  let names: string[];
  if (listing) names = listing;
  else {
    try {
      names = await list(dir);
    } catch {
      return [];
    }
  }
  // A listed name that is a file, not a folder, fails to list and adds nothing.
  const subsDirs = names.filter((n) => SUBS_DIRS.includes(n)).map((n) => path.join(dir, n));
  const inDirs = await Promise.all(subsDirs.map((d) => list(d).then((ns) => ns.map((n) => path.join(d, n)), () => [] as string[])));
  return subsFromCandidates(videoPath, [...names.map((f) => path.join(dir, f)), ...inDirs.flat()], mediaId);
}

/** How saveSubtitle names a subtitle next to the video `base`, without its extension: the second one is for when the first is taken. */
const sidecarNames = (base: string, lang: string, flag: SaveRequest['flag'], provider: string) =>
  ['', `.${safePart(provider)}`].map((by) => `${base}.${lang}${flag === 'forced' ? '.forced' : flag === 'hi' ? '.sdh' : ''}${by}`);

/**
 * Whether Vibe saved the subtitle `p`, whose name begins with `base`, for a video whose own name goes on after it: the
 * subtitle of "Film - Extended.mkv" is out of step with "Film.mkv". The name tells, not the record's video: that one may
 * have been replaced or deleted since, and files that differ only in their extension share what is next to them.
 */
function savedForLongerName(p: string, base: string): boolean {
  const name = stripExt(path.basename(p));
  // "Film.en", "Film.en.forced": nothing to look up. (A scan asks this for every subtitle of every video.)
  if (/^\.[a-z]{2,3}(\.forced|\.sdh)?$/i.test(name.slice(base.length))) return false;
  const r = db.get<{ provider: string; language: string | null }>('SELECT provider, language FROM subtitle_downloads WHERE path = ?', p);
  if (!r) return false;
  const own = (['std', 'hi', 'forced'] as const).flatMap((flag) => sidecarNames(base, r.language ?? 'und', flag, r.provider));
  return !own.some((n) => n.toLowerCase() === name.toLowerCase());
}

function subsFromCandidates(videoPath: string, candidates: string[], mediaId?: string): SubtitleStream[] {
  const dir = path.dirname(videoPath);
  const base = stripExt(path.basename(videoPath));
  const rec = mediaId ? recorded(mediaId) : new Map<string, DownloadRecord>();
  const out: StoredSub[] = [];
  let n = 0;
  let own = 0;
  for (const p of candidates) {
    const e = ext(p);
    if (!SUB_EXT.has(e)) continue;
    const fname = path.basename(p);
    const inSubDir = path.dirname(p) !== dir;
    // Next to the video: named after it ("Movie.en.srt"). In a Subs folder: named after the video, or read whole
    // ("English.srt", "2_English.srt", "en.srt", a release name), without a leading track number.
    const info = parseSubtitleName(fname, base) ?? (inSubDir ? parseSubtitleName(fname.replace(/^\d+[_. -]+/, ''), '') : null);
    if (!info) continue;
    const r = rec.get(p);
    if (r) {
      out.push({ index: 3000 + own++, codec: e === 'srt' ? 'subrip' : e, language: normLang(info.language), title: providerLabel(r.provider) + (info.forced ? ' (Forced)' : /SDH/.test(info.title ?? '') ? ' (SDH)' : ''), default: info.default, forced: info.forced, external: true, path: p });
      continue;
    }
    if (!inSubDir && savedForLongerName(p, base)) continue;
    out.push({ index: 1000 + n++, codec: e === 'srt' ? 'subrip' : e, language: normLang(info.language), title: info.title, default: info.default, forced: info.forced, external: true, path: p });
  }
  return out;
}

/** Sidecar + downloaded subtitle entries for a media file (what the scanner and a download both store). */
function externalSubs(mediaId: string, videoPath: string | null): SubtitleStream[] {
  return [...(videoPath ? sidecarSubs(videoPath, mediaId) : []), ...downloadedSubs(mediaId, 2000)];
}

/** externalSubs for the scanner: the media folder is read asynchronously (downloads live in the local data dir). */
export async function externalSubsAsync(mediaId: string, videoPath: string | null, listing?: string[] | null): Promise<SubtitleStream[]> {
  return [...(videoPath ? await sidecarSubsAsync(videoPath, mediaId, listing) : []), ...downloadedSubs(mediaId, 2000)];
}

/** Re-merge sidecar and downloaded subtitles into the media row (embedded entries are kept). */
export function refreshMediaSubs(mediaId: string) {
  const m = db.get<{ subs: string; path: string | null }>('SELECT subs, path FROM media WHERE id = ?', mediaId);
  if (!m) return;
  const stored = parseJson<(SubtitleStream & { path?: string })[]>(m.subs, []);
  const embedded = m.path ? stored.filter((s) => !s.external) : stored.filter((s) => !s.path?.startsWith(subtitlesDir(mediaId)));
  db.run('UPDATE media SET subs = ? WHERE id = ?', JSON.stringify([...embedded, ...externalSubs(mediaId, m.path)]), mediaId);
}

/** refreshMediaSubs, also for the title's files that differ from this one only in their extension: what is next to it is next to them. */
export function refreshSharedSubs(mediaId: string) {
  refreshMediaSubs(mediaId);
  const m = db.get<{ item_id: string; path: string | null }>('SELECT item_id, path FROM media WHERE id = ?', mediaId);
  if (!m?.path) return;
  for (const other of db.all<{ id: string; path: string }>('SELECT id, path FROM media WHERE item_id = ? AND id != ? AND path IS NOT NULL', m.item_id, mediaId)) {
    if (stripExt(other.path) === stripExt(m.path)) refreshMediaSubs(other.id);
  }
}

export function deleteDownloadedSubtitle(mediaId: string, index: number) {
  const m = db.get<{ path: string | null }>('SELECT path FROM media WHERE id = ?', mediaId);
  const s = externalSubs(mediaId, m?.path ?? null).find((x) => x.index === index && x.index >= 2000) as StoredSub | undefined;
  if (!s) throw notFound('Subtitle not found');
  fs.rmSync(s.path, { force: true });
  db.run('DELETE FROM subtitle_downloads WHERE path = ?', s.path);
  refreshSharedSubs(mediaId);
}

const safePart = (s: string) => s.replace(/[^\w-]+/g, '_').slice(0, 80) || 'x';

export interface SaveRequest {
  mediaId: string;
  videoPath: string | null;
  data: Buffer;
  ext: 'srt' | 'ass' | 'vtt';
  /** ISO 639-1 or 639-2. */
  language: string;
  flag: 'std' | 'hi' | 'forced';
  provider: string;
  fileId: string;
  release: string | null;
  score: number | null;
  synced: boolean;
  mode: 'data' | 'sidecar';
}

/** Write a processed subtitle and record it. Returns the file path. */
export function saveSubtitle(r: SaveRequest): string {
  const lang = /^[a-z]{2,3}$/i.test(r.language ?? '') ? r.language.toLowerCase() : 'und';
  let file: string | null = null;
  if (r.mode === 'sidecar' && r.videoPath) {
    const dir = path.dirname(r.videoPath);
    const base = stripExt(path.basename(r.videoPath));
    // (A record stays when its video goes: a .mp4 that took the place of an .mkv takes over the subtitle saved for that one.)
    const mine = (p: string) => !!db.get('SELECT 1 FROM subtitle_downloads d WHERE path = ? AND (media_id = ? OR NOT EXISTS (SELECT 1 FROM media WHERE id = d.media_id))', p, r.mediaId);
    // Never overwrite a sidecar that isn't this file's own: the admin put it there, or it was saved for a file that differs
    // from this one only in its extension. Then the provider is an extra tag, and with that name taken too it's the data folder.
    // Whatever the names are made of, the file stays in the video's own folder. (path.join doesn't double the separator of a drive's root.)
    const folder = path.join(path.resolve(dir), path.sep);
    const target = sidecarNames(base, lang, r.flag, r.provider).map((name) => path.resolve(folder, `${name}.${r.ext}`))
      .find((p) => p.startsWith(folder) && (!fs.existsSync(p) || mine(p)));
    if (target?.startsWith(folder)) try {
      fs.writeFileSync(target, r.data);
      file = target;
    } catch (e) {
      log.warn(`Could not write a sidecar next to the video (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}); using the data folder`);
    }
  }
  if (!file) {
    const dir = subtitlesDir(r.mediaId);
    fs.mkdirSync(dir, { recursive: true });
    // OpenSubtitles keeps its original naming (numeric file id); other providers are prefixed.
    const idPart = r.provider === 'opensubtitles' && /^\d+$/.test(r.fileId) ? r.fileId : `${safePart(r.provider)}_${safePart(r.fileId)}`;
    file = path.join(dir, `${lang}.${r.flag}.${idPart}.${r.ext}`);
    fs.writeFileSync(file, r.data);
  }
  db.upsert('subtitle_downloads', {
    path: file, media_id: r.mediaId, provider: r.provider, provider_file_id: r.fileId, language: lang, release: r.release,
    score: r.score, synced: r.synced ? 1 : 0, created_at: new Date().toISOString(),
  }, 'path');
  return file;
}
