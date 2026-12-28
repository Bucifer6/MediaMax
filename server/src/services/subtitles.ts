/**
 * Subtitle delivery for the clients' own renderers.
 *
 * Players never use the platform's text-track renderer or subtitle parser: they fetch each track in its original
 * format and draw it themselves (web: text overlay / libass (jassub) / PGS canvas decoder; native apps: overlay).
 * This module extracts single tracks from media files (`-map 0:N` only — never the whole file's subtitle set),
 * caches them, serves partial results while a long file is still being read, and lists/extracts embedded fonts
 * (Matroska attachments) for libass.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { SubtitleFont, SubtitleFormat, SubtitleStream, SubtitleTrack } from '@mediamax/shared';
import { db } from '../db.js';
import { config } from '../config.js';
import { badRequest, notFound } from '../util/errors.js';
import { parseJson, REMOTE_PROTOCOLS } from '../util/misc.js';
import { logger } from '../util/log.js';
import { decodeAs, detectEncoding } from './subtitleProviders/cleanup.js';
import { downloadTimes, subtitleKey } from './subtitleProviders/storage.js';
import crypto from 'node:crypto';
import { ffmpegInput, remoteInputArgs } from './untrustedMedia.js';
import { opensOtherSources, PROBE_WINDOW } from '../util/sniff.js';
import { confinedPath } from '../util/servablePaths.js';

const log = logger('subtitles');

/* ------------------------------ formats ------------------------------ */

/** Text codecs ffmpeg converts to SRT/WebVTT (the original is kept where it already is one of srt/vtt/ass). */
const TEXT_CODECS = new Set(['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'vtt', 'mov_text', 'text', 'microdvd', 'subviewer', 'sami', 'smi', 'ttml', 'sub']);

/** How the client renders a probed codec. */
export function formatForCodec(codec: string): SubtitleFormat | null {
  const c = codec.toLowerCase();
  if (c === 'ass' || c === 'ssa') return 'ass';
  if (c === 'webvtt' || c === 'vtt') return 'vtt';
  if (c === 'hdmv_pgs_subtitle' || c === 'pgssub' || c === 'sup') return 'pgs';
  if (c === 'dvd_subtitle' || c === 'dvdsub' || c === 'vobsub') return 'vobsub';
  if (c === 'dvb_subtitle' || c === 'dvbsub') return 'dvb';
  if (c === 'dvb_teletext') return 'teletext';
  if (TEXT_CODECS.has(c)) return 'srt';
  return null;
}

export const isImageFormat = (f: SubtitleFormat | null) => f === 'pgs' || f === 'vobsub' || f === 'dvb';

/** Raw file extension the client fetches for a format (null: can't be served raw, needs burn-in). */
function rawExtFor(f: SubtitleFormat | null): RawExt | null {
  if (f === 'srt' || f === 'vtt' || f === 'ass') return f;
  // DVB teletext (recordings) is decoded to text by ffmpeg's libzvbi decoder.
  if (f === 'teletext') return 'srt';
  if (f === 'pgs') return 'sup';
  return null;
}

export type RawExt = 'srt' | 'vtt' | 'ass' | 'sup';
const MIME: Record<RawExt, string> = {
  srt: 'application/x-subrip; charset=utf-8', vtt: 'text/vtt; charset=utf-8', ass: 'text/x-ssa; charset=utf-8', sup: 'application/octet-stream',
};
export const rawMime = (ext: RawExt) => MIME[ext];

type StoredSub = SubtitleStream & { path?: string };

/**
 * Subtitle list for PlaybackInfo. Text tracks keep their WebVTT `url` (older clients, Cast, DLNA) and gain `rawUrl`.
 * Bitmap tracks are listed only for clients that render that format (`clientFormats`), otherwise they appear in
 * `burnIn` — the explicit last-resort path where the server draws them into the video. With `preferOcr`, a bitmap
 * track that has a text copy made by OCR (listed like any text track) is not offered for burn-in: such a client
 * shows the text copy instead of costing a transcode.
 */
export function subtitleTrackList(tokenQuery: string, mediaId: string, subs: StoredSub[], clientFormats?: SubtitleFormat[] | null, opts: { preferOcr?: boolean } = {}): { tracks: SubtitleTrack[]; burnIn: SubtitleTrack[] } {
  const tracks: SubtitleTrack[] = [];
  const burnIn: SubtitleTrack[] = [];
  const base = `/api/v1/stream/subtitles/${mediaId}`;
  // A number can mean another file after a download or delete, and browsers keep a subtitle for a day: `v` names the file
  // (subtitleNumber) and changes when it is downloaded again.
  const times = subs.some((s) => s.path) ? downloadTimes(mediaId) : null;
  for (const s of subs) {
    const format = formatForCodec(s.codec);
    if (!format) continue;
    const ext = rawExtFor(format);
    const image = isImageFormat(format);
    const query = s.path ? `${tokenQuery}${tokenQuery ? '&' : '?'}v=${subtitleKey(s.path)}.${times?.get(s.path) ?? 0}` : tokenQuery;
    const t: SubtitleTrack = {
      index: s.index, language: s.language, title: s.title, default: s.default, forced: s.forced,
      url: image ? (ext ? `${base}/${s.index}.${ext}${query}` : '') : `${base}/${s.index}.vtt${query}`,
      codec: s.codec, format, isImage: image, external: !!s.external,
      ...(ext ? { rawUrl: `${base}/${s.index}.${ext}${query}` } : {}),
      ...(format === 'ass' ? { fontsUrl: `${base}/fonts${tokenQuery}` } : {}),
      ...(s.ocrOf != null ? { ocrOf: s.ocrOf } : {}),
    };
    if (!image) tracks.push(t);
    else if (clientFormats?.includes(format) && ext) tracks.push(t);
    else if (!(opts.preferOcr && subs.some((o) => o.ocrOf === s.index && !isImageFormat(formatForCodec(o.codec))))) burnIn.push(t);
  }
  return { tracks, burnIn };
}

/* ----------------------------- extraction ----------------------------- */

export interface Extraction {
  /** Final file (exists once complete). */
  file: string;
  part: string;
  ext: RawExt;
  complete: boolean;
  failed: string | null;
  /** 0..1 (by media time read), null when unknown. */
  progress: number | null;
  done: Promise<string>;
}

const extractions = new Map<string, Extraction>();
const cacheDir = () => path.join(config.cacheDir, 'subs');

const TEXT_SIDECAR = /\.(srt|vtt|ass|ssa|sub|txt)$/i;
/**
 * A text sidecar as UTF-8: the file itself when it already is, otherwise a converted copy in the cache (keyed by path,
 * size and mtime). ffmpeg reads subtitles as UTF-8 and silently drops cues it can't decode, so a Windows-1252 or
 * ISO-8859 .srt lost every line with an accented letter, and that truncated result was cached. A path that leads out of
 * the folders the server reads from (servablePaths) is no subtitle.
 */
export function utf8Sidecar(file: string, language: string | null = null): string {
  if (!confinedPath(file)) throw notFound('Subtitle not found');
  assertPlainSidecar(file);
  if (!TEXT_SIDECAR.test(file)) return file;
  try {
    const st = fs.statSync(file);
    if (st.size > 20 * 1024 * 1024) return file;
    const buf = fs.readFileSync(file);
    const enc = detectEncoding(buf, language);
    if (enc === 'utf-8' || enc === 'utf-8-bom') return file;
    const key = crypto.createHash('sha1').update(`${file}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 16);
    const out = path.join(cacheDir(), `utf8-${key}${path.extname(file).toLowerCase()}`);
    if (!fs.existsSync(out)) {
      fs.mkdirSync(cacheDir(), { recursive: true });
      fs.writeFileSync(`${out}.tmp`, decodeAs(buf, enc));
      fs.renameSync(`${out}.tmp`, out);
      log.debug(`Subtitle ${path.basename(file)} is ${enc}: serving a UTF-8 copy`);
    }
    return out;
  } catch {
    return file;
  }
}

/**
 * A sidecar that FFmpeg would open as a manifest (DASH, HLS, concat, SDP…) rather than as subtitles is refused before
 * it reaches FFmpeg: the probe goes by content, not by name, and would fetch the URLs inside it.
 */
export function assertPlainSidecar(file: string) {
  let head: Buffer;
  try {
    const fd = fs.openSync(file, 'r');
    try {
      head = Buffer.alloc(PROBE_WINDOW);
      head = head.subarray(0, fs.readSync(fd, head, 0, PROBE_WINDOW, 0));
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return; // missing or unreadable: FFmpeg reports it
  }
  if (opensOtherSources(head)) throw badRequest('This subtitle file is not a subtitle');
}

/** FFmpeg input format for a subtitle file, so it is never guessed from the file's content. */
export function sidecarDemuxer(codec: string): string[] {
  const c = codec.toLowerCase();
  if (c === 'subrip' || c === 'srt') return ['-f', 'srt'];
  if (c === 'ass' || c === 'ssa') return ['-f', 'ass'];
  if (c === 'webvtt' || c === 'vtt') return ['-f', 'webvtt'];
  if (c === 'hdmv_pgs_subtitle' || c === 'pgs' || c === 'sup') return ['-f', 'sup'];
  return [];
}

interface MediaRowLite { id: string; item_id: string | null; path: string | null; remote_url: string | null; subs: string | null; mtime: number | null; duration_ms: number | null }

function mediaRow(mediaId: string): MediaRowLite {
  const m = db.get<MediaRowLite>('SELECT id, item_id, path, remote_url, subs, mtime, duration_ms FROM media WHERE id = ?', mediaId);
  if (!m) throw notFound('Media not found');
  return m;
}

/**
 * Cache-name stamp of a sidecar's own version (".s<mtime>x<size>", empty for embedded tracks or a missing file): the
 * converted copies are keyed by the media file's mtime, which doesn't change when a sidecar .srt is replaced.
 */
/**
 * Cache file name for a media row's subtitle: built from the database row's own id (never the request's value) and
 * checked to be a plain id, so it can't reach outside the cache directory.
 */
export function subtitleCacheName(mediaRowId: unknown, index: number, mtime: unknown, stamp: string, ext: string): string {
  const id = String(mediaRowId);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || !Number.isInteger(index)) throw badRequest('Invalid subtitle reference');
  return `${id}_${index}_${Number(mtime) || 0}${stamp}.${ext}`;
}

export function sidecarStamp(s: { external?: boolean; path?: string }): string {
  if (!s.external || !s.path) return '';
  try {
    const st = fs.statSync(s.path);
    // 'u': conversions made since sidecars are decoded to UTF-8 first (older cached ones may be missing cues).
    return `.s${Math.floor(st.mtimeMs)}x${st.size}u`;
  } catch {
    return '';
  }
}

function findSub(m: MediaRowLite, index: number): StoredSub {
  const s = parseJson<StoredSub[]>(m.subs, []).find((x) => x.index === index);
  if (!s) throw notFound('Subtitle not found');
  return s;
}

/** The number of the subtitle an address was made for: its `v` (subtitleTrackList) says which file, whatever has been downloaded or deleted since. */
export function subtitleNumber(mediaId: string, index: number, v: unknown): number {
  if (typeof v !== 'string') return index;
  const [key] = v.split('.');
  const s = parseJson<StoredSub[]>(mediaRow(mediaId).subs, []).find((x) => x.path && subtitleKey(x.path) === key);
  if (!s) throw notFound('Subtitle not found');
  return s.index;
}

/** Output codec / muxer for a raw extension. */
function codecArgs(ext: RawExt, srcFormat: SubtitleFormat | null, srcCodec: string): string[] {
  switch (ext) {
    case 'sup': return ['-c:s', 'copy', '-f', 'sup'];
    case 'ass': return srcCodec === 'ass' ? ['-c:s', 'copy', '-f', 'ass'] : ['-c:s', 'ass', '-f', 'ass'];
    case 'srt': return srcCodec === 'subrip' || srcCodec === 'srt' ? ['-c:s', 'copy', '-f', 'srt'] : ['-c:s', 'srt', '-f', 'srt'];
    case 'vtt': return srcFormat === 'vtt' ? ['-c:s', 'copy', '-f', 'webvtt'] : ['-c:s', 'webvtt', '-f', 'webvtt'];
  }
}

/** Which raw extensions a source can be served as. Text sources: their own format plus vtt/srt; ASS also as ASS. */
function allowedExts(format: SubtitleFormat | null): RawExt[] {
  if (format === 'pgs') return ['sup'];
  if (format === 'ass') return ['ass', 'vtt', 'srt'];
  if (format === 'vtt') return ['vtt', 'srt'];
  if (format === 'srt') return ['srt', 'vtt'];
  return [];
}

/** ffmpeg arguments that extract one subtitle stream (exported for tests). `inputArgs`: options for a remote input. */
export function extractArgs(input: string, streamIndex: number | null, ext: RawExt, srcCodec: string, out: string, inputArgs: string[] = []): string[] {
  const args = ['-hide_banner', '-v', 'error', '-nostdin', '-y', '-progress', 'pipe:1', '-nostats'];
  if (!path.isAbsolute(input)) args.push(...REMOTE_PROTOCOLS);
  // Only the subtitle stream is wanted: let the demuxer drop audio/video packets early.
  if (streamIndex != null) args.push('-discard:v', 'all', '-discard:a', 'all');
  if (srcCodec === 'dvb_teletext') args.push('-txt_format', 'text');
  if (streamIndex == null) args.push(...sidecarDemuxer(srcCodec));
  args.push(...inputArgs, '-i', input);
  if (streamIndex != null) args.push('-map', `0:${streamIndex}`);
  else args.push('-map', '0:s:0');
  // Each line is written as soon as it is read: players show the file while it grows (partialContent). FFmpeg collects
  // 256 KB before it writes to a file otherwise, more than most films have in text: nothing showed until the end.
  args.push(...codecArgs(ext, formatForCodec(srcCodec), srcCodec.toLowerCase()), '-flush_packets', '1', out);
  return args;
}

/**
 * Extract (or reuse) one subtitle track as `ext`. Returns immediately; `done` resolves with the final file.
 * Concurrent requests for the same track share one ffmpeg run, and finished files are cached by media mtime (and a
 * sidecar's own mtime and size).
 */
export function extractSubtitle(mediaId: string, index: number, ext: RawExt): Extraction {
  const m = mediaRow(mediaId);
  const s = findSub(m, index);
  const format = formatForCodec(s.codec);
  if (!allowedExts(format).includes(ext)) {
    throw badRequest(isImageFormat(format) ? `${s.codec} subtitles can't be served as .${ext}${format === 'pgs' ? ' (use .sup)' : ' — they must be burned in'}` : `Unsupported subtitle conversion to .${ext}`);
  }
  // Before the cache is looked at: a copy converted earlier is no way around it either.
  if (s.external && !(s.path && confinedPath(s.path))) throw notFound('Subtitle not found');
  const dir = cacheDir();
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, subtitleCacheName(m.id, index, m.mtime, sidecarStamp(s), ext));
  const existing = extractions.get(file);
  if (existing && !existing.failed) return existing;
  // A sidecar already in the wanted format is served as is.
  if (s.external && s.path && path.extname(s.path).slice(1).toLowerCase() === (ext === 'sup' ? 'sup' : ext) && fs.existsSync(s.path)) {
    const served = utf8Sidecar(s.path, s.language ?? null);
    return { file: served, part: served, ext, complete: true, failed: null, progress: 1, done: Promise.resolve(served) };
  }
  if (fs.existsSync(file)) {
    const ready: Extraction = { file, part: file, ext, complete: true, failed: null, progress: 1, done: Promise.resolve(file) };
    return ready;
  }
  const input = s.external ? utf8Sidecar(s.path!, s.language ?? null) : ffmpegInput(m);
  if (!input) throw notFound('Media file not available');
  // An IPTV film: the provider's user agent, reconnects, and a read timeout, so a provider that stops sending fails
  // the extraction (it can be asked again) instead of leaving it running, unfinished, until a restart.
  const inputArgs = s.external || path.isAbsolute(input) ? [] : [...remoteInputArgs(m), ...(/^https?:/i.test(input) ? ['-rw_timeout', '20000000'] : [])];
  const part = `${file}.part`;
  const durUs = (m.duration_ms ?? 0) * 1000;
  const ex: Extraction = { file, part, ext, complete: false, failed: null, progress: s.external ? null : 0, done: null as unknown as Promise<string> };
  ex.done = new Promise<string>((resolve, reject) => {
    const args = extractArgs(input, s.external ? null : s.index, ext, s.codec, part, inputArgs);
    const started = Date.now();
    const proc = spawn(config.ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    let buf = '';
    proc.stdout.on('data', (d) => {
      buf += d.toString();
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        const mm = line.match(/^out_time_us=(\d+)/);
        if (mm && durUs > 0) ex.progress = Math.min(0.999, Number(mm[1]) / durUs);
      }
    });
    proc.stderr.on('data', (d) => (err = (err + d).slice(-2000)));
    proc.on('error', (e) => {
      ex.failed = e.message;
      reject(e);
    });
    proc.on('exit', (code) => {
      if (code === 0 && fs.existsSync(part)) {
        try {
          fs.renameSync(part, file);
        } catch (e) {
          ex.failed = (e as Error).message;
          fs.rmSync(part, { force: true });
          return reject(e);
        }
        ex.part = file;
        ex.complete = true;
        ex.progress = 1;
        log.debug(`Extracted subtitle ${mediaId}#${index} as .${ext} in ${Date.now() - started} ms`);
        resolve(file);
      } else {
        ex.failed = err.trim() || `ffmpeg exited with ${code}`;
        fs.rmSync(part, { force: true });
        reject(new Error(ex.failed));
      }
    });
  }).finally(() => {
    // Keep finished entries out of the map (the cached file is found on disk); failed ones can be retried.
    setTimeout(() => extractions.get(file) === ex && extractions.delete(file), 1000).unref?.();
  });
  ex.done.catch(() => {});
  extractions.set(file, ex);
  return ex;
}

/**
 * Start extracting the subtitle track a player is about to show, as playback starts. Embedded tracks are read from the
 * start of the file, so the lines at the resume point used to appear only once the player asked and ffmpeg had read
 * that far; starting here saves the player's own start-up time. `app`: the phone/TV app (it loads the .vtt), else the
 * web player (it loads the track in its own format, rawUrl). Never throws.
 */
export function prefetchSubtitle(mediaId: string, track: SubtitleTrack, app: boolean): void {
  try {
    if (track.isImage) return;
    const url = app ? track.url : track.rawUrl ?? track.url;
    const ext = url.match(/\/\d+\.(vtt|srt|ass|sup)(?:\?|$)/)?.[1] as RawExt | undefined;
    if (ext) extractSubtitle(mediaId, track.index, ext);
  } catch (e) {
    log.debug(`Subtitle prefetch skipped: ${(e as Error).message}`);
  }
}

/**
 * What can be served right now from a running extraction: text cut at the last complete cue (SRT/WebVTT blank
 * line, ASS line), or the raw .sup bytes (the client's PGS parser stops at the last complete segment).
 */
export function partialContent(ex: Extraction): Buffer {
  let data: Buffer;
  try {
    data = fs.readFileSync(ex.complete ? ex.file : ex.part);
  } catch {
    return Buffer.alloc(0);
  }
  if (ex.complete || ex.ext === 'sup') return data;
  const text = data.toString('utf8');
  const cut = ex.ext === 'ass' ? text.lastIndexOf('\n') : Math.max(text.lastIndexOf('\n\n'), text.lastIndexOf('\r\n\r\n'));
  return Buffer.from(cut > 0 ? text.slice(0, cut + 1) : ex.ext === 'vtt' ? 'WEBVTT\n\n' : '', 'utf8');
}

/** Wait up to `ms` for an extraction to finish (resolves either way). */
export async function settle(ex: Extraction, ms: number): Promise<void> {
  if (ex.complete || ex.failed) return;
  await Promise.race([ex.done.catch(() => undefined), new Promise((r) => setTimeout(r, ms))]);
}

/* -------------------------------- fonts -------------------------------- */

const FONT_EXT = /\.(ttf|otf|ttc|otc|woff2?|pfb)$/i;
const FONT_MIME = /font|truetype|opentype|sfnt/i;
const fontLists = new Map<string, Promise<AttachmentInfo[]>>();

interface AttachmentInfo { index: number; name: string; mimeType: string | null }

/** Matroska attachments that are fonts (ffprobe), cached per file version. */
function fontAttachments(mediaId: string): Promise<AttachmentInfo[]> {
  const m = mediaRow(mediaId);
  const key = `${mediaId}_${m.mtime ?? 0}`;
  let p = fontLists.get(key);
  if (!p) {
    const input = m.path;
    p = !input || !/\.(mkv|mka|mks|webm)$/i.test(input) || !fs.existsSync(input)
      ? Promise.resolve([])
      : new Promise<AttachmentInfo[]>((resolve) => {
        const proc = spawn(config.ffprobe, ['-v', 'error', '-select_streams', 't', '-show_entries', 'stream=index:stream_tags=filename,mimetype', '-of', 'json', input]);
        let out = '';
        proc.stdout.on('data', (d) => (out += d));
        proc.on('error', () => resolve([]));
        proc.on('exit', () => {
          try {
            const streams = (JSON.parse(out).streams ?? []) as { index: number; tags?: { filename?: string; mimetype?: string } }[];
            resolve(streams
              .map((s) => ({ index: s.index, name: path.basename(String(s.tags?.filename ?? '')), mimeType: s.tags?.mimetype ?? null }))
              .filter((a) => a.name && a.name !== '.' && a.name !== '..' && (FONT_EXT.test(a.name) || FONT_MIME.test(a.mimeType ?? ''))));
          } catch {
            resolve([]);
          }
        });
      });
    fontLists.set(key, p);
  }
  return p;
}

export async function listFonts(mediaId: string, tokenQuery: string): Promise<SubtitleFont[]> {
  const list = await fontAttachments(mediaId);
  return list.map((a) => ({ name: a.name, url: `/api/v1/stream/subtitles/${mediaId}/fonts/${encodeURIComponent(a.name)}${tokenQuery}`, mimeType: a.mimeType }));
}

const fontDumps = new Map<string, Promise<string>>();

/** Path of one extracted font (all font attachments are dumped in one ffmpeg run, then cached). */
export async function fontFile(mediaId: string, name: string): Promise<{ file: string; mime: string }> {
  const list = await fontAttachments(mediaId);
  const a = list.find((x) => x.name === name);
  if (!a) throw notFound('Font not found');
  const m = mediaRow(mediaId);
  const dir = path.join(config.cacheDir, 'subfonts', `${mediaId}_${m.mtime ?? 0}`);
  let p = fontDumps.get(dir);
  if (!p) {
    p = new Promise<string>((resolve, reject) => {
      if (fs.existsSync(path.join(dir, '.done'))) return resolve(dir);
      fs.mkdirSync(dir, { recursive: true });
      const args = ['-hide_banner', '-v', 'error', '-nostdin', '-y'];
      for (const f of list) args.push(`-dump_attachment:${f.index}`, path.join(dir, f.name));
      // ffmpeg dumps attachments while opening the input, then complains there is no output: that exit code is expected.
      args.push('-i', m.path!, '-t', '0', '-f', 'null', '-');
      const proc = spawn(config.ffmpeg, args, { stdio: ['ignore', 'ignore', 'pipe'] });
      proc.on('error', reject);
      proc.on('exit', () => {
        if (list.every((f) => fs.existsSync(path.join(dir, f.name)))) {
          fs.writeFileSync(path.join(dir, '.done'), '');
          resolve(dir);
        } else reject(new Error('Could not extract fonts'));
      });
    });
    fontDumps.set(dir, p);
    p.catch(() => fontDumps.delete(dir));
  }
  const d = await p;
  const ext = path.extname(name).slice(1).toLowerCase();
  const mime = ext === 'otf' ? 'font/otf' : ext === 'woff' ? 'font/woff' : ext === 'woff2' ? 'font/woff2' : ext === 'ttc' || ext === 'otc' ? 'font/collection' : 'font/ttf';
  return { file: path.join(d, name), mime };
}
