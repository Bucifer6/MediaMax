/**
 * Generated playlist artwork (Made for you and Liked Songs): a 600 px square JPEG made with ffmpeg, cached under
 * the image cache (`mixes/`) by a digest of everything drawn, so the same inputs reuse one file.
 *
 *  - Daily Mix, Discover Weekly, On Repeat, Newly added, New releases, genre mixes, charts, Christmas Mix: a 2×2 of the
 *    playlist's artist pictures (Daily Mix, genre mixes) or album covers (the others), one picture when fewer than
 *    four, a gradient when none; tinted in the kind's accent colour, darkened at the bottom, with the title in the
 *    owner's language and an accent bar.
 *  - Liked Songs: the same for everyone, a violet-to-pink gradient with a heart.
 *
 * The title needs the bundled font (config.fontsDir); without it the cover is drawn without text. Any failure
 * (no ffmpeg, unreadable art) answers null and the caller falls back to plain artwork.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { GeneratedKind } from '@mediamax/shared';
import { db } from '../../db.js';
import { config } from '../../config.js';
import { stableId } from '../../util/ids.js';
import { lowPriority } from '../../util/lowPriority.js';
import { logger } from '../../util/log.js';
import { registerImage, resolveImage } from '../images.js';

const log = logger('covers');

/** Bump when the drawing changes: every cover is made again (old files go as their playlists are refreshed). */
const COVER_VERSION = 2;
const COVER_SIZE = 600;
export const MIX_COVER_DIR = () => path.join(config.imageCacheDir, 'mixes');
const FONT = 'Outfit-Bold.ttf';

/** Accent colours (RRGGBB) per kind; Daily Mixes 1–4 each have their own. */
const ACCENTS: Record<string, string> = {
  'daily-mix-1': 'E8457A',
  'daily-mix-2': '2EC4B6',
  'daily-mix-3': 'F4A93B',
  'daily-mix-4': '5B7CFA',
  'discover-weekly': '3DDC97',
  'on-repeat': 'C246F0',
  'new-on-server': 'FF7A3D',
  'new-releases-songs': '0EA5E9',
  'christmas-mix': 'D7263D',
  'new-releases': 'F5B83D',
};
/** What gets a drawn cover: the generated playlists, the New releases card and people's own playlists without art. */
export type CoverKind = GeneratedKind | 'new-releases' | 'playlist';
/** Accents for people's own playlists (autoCovers.ts), picked by the playlist's id so each keeps its colour. */
export const PLAYLIST_ACCENTS = ['E8457A', '2EC4B6', 'F4A93B', '5B7CFA', '3DDC97', 'C246F0', 'FF7A3D'];
/** Genre mixes: the special ones have their own colour, a big genre's is picked from GENRE_PALETTE by its key. */
const GENRE_ACCENTS: Record<string, string> = { 'genre-latin': 'FF5E5B', 'genre-hip-hop': 'FFC233', 'genre-manele': 'E040FB', 'genre-romanian': '2B6CD9' };
const GENRE_PALETTE = ['14B8A6', '8B5CF6', 'F97316', '22C55E', 'EC4899', '6366F1', 'EAB308', '06B6D4'];
/** Charts: Top Worldwide has its own colour, a country's is picked from CHART_PALETTE by its key. */
const WORLD_CHART_ACCENT = '22D3EE';
const CHART_PALETTE = ['EF4444', 'F59E0B', '10B981', '3B82F6', 'A855F7', 'F43F5E'];

/** A stable pick from `palette` for `kind`. */
function paletteOf(kind: string, palette: string[]): string {
  let h = 0;
  for (const ch of kind) h = (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
}

/** A kind's accent colour (RRGGBB). */
export function accentOf(kind: CoverKind): string {
  if (ACCENTS[kind]) return ACCENTS[kind];
  if (kind.startsWith('genre-')) return GENRE_ACCENTS[kind] ?? paletteOf(kind, GENRE_PALETTE);
  if (kind.startsWith('chart-')) return kind === 'chart-world' ? WORLD_CHART_ACCENT : paletteOf(kind, CHART_PALETTE);
  return 'E8457A';
}

const hex = (c: string) => [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16));

/** Up to four distinct pictures for a cover: the artists' (Daily Mix, genre mixes) or the tracks' album covers, in list
 *  order. */
export function coverArt(kind: GeneratedKind | 'playlist', trackIds: string[], artistIds: string[] = []): string[] {
  const out: string[] = [];
  const add = (p: string | null | undefined) => {
    if (p && !out.includes(p) && out.length < 4) out.push(p);
  };
  if (kind.startsWith('daily-mix-') || kind.startsWith('genre-')) {
    for (const a of artistIds) add(db.get<{ poster: string | null }>('SELECT poster FROM items WHERE id = ?', a)?.poster);
  }
  if (out.length < 4) {
    for (const r of db.iterate<{ p: string | null }>(
      `SELECT COALESCE(al.poster, i.poster, ar.poster) p FROM json_each(?) j CROSS JOIN items i ON i.id = j.value
       LEFT JOIN items al ON al.id = i.parent_id LEFT JOIN items ar ON ar.id = i.grandparent_id ORDER BY j.key`,
      JSON.stringify(trackIds.slice(0, 200)))) {
      add(r.p);
      if (out.length === 4) break;
    }
  }
  // A mosaic needs four; with two or three, the first alone looks better than a gap.
  return out.length >= 4 ? out : out.slice(0, 1);
}

/** The title is read from this file in ffmpeg's work folder: no filter-graph escaping of what people named things. */
const TITLE_FILE = 'title.txt';

/**
 * The filter graph for a playlist cover from `n` pictures (inputs 0…n-1); the title (when drawn) comes from TITLE_FILE.
 * Pure, for tests.
 */
export function coverFilter(n: number, accent: string, title: string | null, hasFont: boolean): string {
  const S = COVER_SIZE;
  const h = S / 2;
  const [r, g, b] = hex(accent);
  const parts: string[] = [];
  if (n >= 4) {
    for (let i = 0; i < 4; i++) parts.push(`[${i}:v]scale=${h}:${h}:force_original_aspect_ratio=increase,crop=${h}:${h},setsar=1,format=rgb24[v${i}]`);
    parts.push('[v0][v1][v2][v3]xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0[bg0]');
  } else if (n === 1) {
    parts.push(`[0:v]scale=${S}:${S}:force_original_aspect_ratio=increase,crop=${S}:${S},setsar=1,format=rgb24[bg0]`);
  } else {
    // No art: a diagonal gradient from the accent to a dark shade of it.
    parts.push(`color=c=black:s=${S}x${S},format=rgb24,geq=r='${r}*(1-0.75*(X+Y)/${2 * S})':g='${g}*(1-0.75*(X+Y)/${2 * S})':b='${b}*(1-0.75*(X+Y)/${2 * S})'[bg0]`);
  }
  // Tint in the accent, then darken the lower part for the title.
  parts.push(`color=c=0x${accent}@0.30:s=${S}x${S},format=rgba[tint]`);
  parts.push('[bg0][tint]overlay=format=auto[bg1]');
  parts.push(`color=c=black:s=${S}x${S},format=rgba,geq=r=0:g=0:b=0:a='if(gt(Y,${S * 0.45}),pow((Y-${S * 0.45})/${S * 0.55},1.3)*215,0)'[shade]`);
  parts.push('[bg1][shade]overlay=format=auto[bg2]');
  const bar = Math.round(S * 0.03);
  let last = `[bg2]drawbox=x=0:y=${S - bar}:w=${S}:h=${bar}:color=0x${accent}:t=fill`;
  if (title && hasFont) {
    const size = title.length > 16 ? Math.round(S * 0.085) : Math.round(S * 0.11);
    last += `,drawtext=fontfile=${FONT}:expansion=none:textfile=${TITLE_FILE}:fontcolor=white:fontsize=${size}:x=${Math.round(S * 0.06)}:y=${S - bar - Math.round(S * 0.07)}-text_h`
      + `:shadowcolor=black@0.45:shadowx=0:shadowy=2`;
  }
  parts.push(`${last},format=yuvj420p[out]`);
  return parts.join(';');
}

/** The Liked Songs cover graph: violet → pink diagonal gradient with a white heart (no inputs, no font). Pure. */
function likedFilter(): string {
  const S = COVER_SIZE;
  const grad = (a: number, b: number) => `'${a}+(${b - a})*(X+Y)/${2 * S}'`;
  // Heart: (x²+y²−1)³ − x²y³ ≤ 0 around the centre, scaled to a third of the cover.
  const k = S * 0.2;
  const x = `((X-${S / 2})/${k})`;
  const y = `((${S * 0.52}-Y)/${k})`;
  const heart = `lte(pow(${x}*${x}+${y}*${y}-1,3)-${x}*${x}*${y}*${y}*${y},0)*255`;
  return [
    `color=c=black:s=${S}x${S},format=rgb24,geq=r=${grad(0x4b, 0xe0)}:g=${grad(0x1f, 0x4a)}:b=${grad(0xd6, 0x8c)}[bg]`,
    `color=c=white:s=${S}x${S},format=rgba,geq=r=255:g=255:b=255:a='${heart}'[heart]`,
    '[bg][heart]overlay=format=auto,format=yuvj420p[out]',
  ].join(';');
}

function runFfmpeg(args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = lowPriority(spawn(config.ffmpeg, args, { cwd }));
    let err = '';
    p.stderr?.on('data', (d) => {
      if (err.length < 2000) err += String(d);
    });
    p.on('error', reject);
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${err.trim()}`))));
  });
}

/** Render `filter` (inputs = image files) to `dest` atomically. ffmpeg runs in a work folder holding the font and title. */
async function render(dest: string, inputs: string[], filter: string, title?: string): Promise<void> {
  const work = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'vibe-cover-'));
  try {
    if (title) await fs.promises.writeFile(path.join(work, TITLE_FILE), title.replace(/[\r\n]+/g, ' '));
    const font = path.join(config.fontsDir, FONT);
    // Relative font name in the filter: no drive-letter or quote escaping on any system.
    if (fs.existsSync(font)) await fs.promises.copyFile(font, path.join(work, FONT));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const part = dest.replace(/\.jpg$/, `.${process.pid}.part.jpg`);
    await runFfmpeg(['-v', 'error', '-y', ...inputs.flatMap((f) => ['-i', f]), '-filter_complex', filter, '-map', '[out]', '-frames:v', '1', '-q:v', '3', part], work);
    fs.renameSync(part, dest);
  } finally {
    await fs.promises.rm(work, { recursive: true, force: true });
  }
}

const hasFont = () => fs.existsSync(path.join(config.fontsDir, FONT));

/** Where the cover for these inputs is kept (a digest of everything drawn). */
const coverDest = (kind: CoverKind, title: string, art: string[], accent = accentOf(kind)) =>
  path.join(MIX_COVER_DIR(), `${stableId('playlist-cover', String(COVER_VERSION), kind, accent, title, String(hasFont()), ...art)}.jpg`);

const drawing = new Set<string>();

/**
 * For synchronous callers (the Home row): the cover when it was drawn already, else null while it is drawn in the
 * background (the next load has it).
 */
export function cachedCover(kind: CoverKind, title: string, art: string[]): string | null {
  const dest = coverDest(kind, title, art);
  if (fs.existsSync(dest)) return registerImage(dest);
  if (!drawing.has(dest)) {
    drawing.add(dest);
    void playlistCover(kind, title, art).catch(() => null).finally(() => drawing.delete(dest));
  }
  return null;
}

/**
 * A generated cover for one of a person's playlists, registered as an image (made once per set of inputs), or null
 * when it can't be drawn. `title` is drawn in the owner's language.
 */
export async function playlistCover(kind: CoverKind, title: string, art: string[], accentIn?: string): Promise<string | null> {
  if (kind === 'liked') return likedCover();
  const accent = accentIn && /^[0-9A-F]{6}$/i.test(accentIn) ? accentIn.toUpperCase() : accentOf(kind);
  const font = hasFont();
  const dest = coverDest(kind, title, art, accent);
  if (!fs.existsSync(dest)) {
    try {
      const files: string[] = [];
      for (const p of art) files.push((await resolveImage(p)).path);
      await render(dest, files, coverFilter(files.length, accent, title, font), title);
    } catch (e) {
      log.debug(`Cover for ${kind} failed`, e);
      return null;
    }
  }
  return registerImage(dest);
}

/** The Liked Songs cover (the same for everyone). */
export async function likedCover(): Promise<string | null> {
  const dest = path.join(MIX_COVER_DIR(), `liked-v${COVER_VERSION}.jpg`);
  if (!fs.existsSync(dest)) {
    try {
      await render(dest, [], likedFilter());
    } catch (e) {
      log.debug('Liked Songs cover failed', e);
      return null;
    }
  }
  return registerImage(dest);
}

/* ------------------------------ posters from a video frame ------------------------------ */

const POSTER_W = 400;
const POSTER_H = 600;
/** Drawn fallback posters (and the frames they come from) live here; nothing else writes into it. */
export const FALLBACK_ART_DIR = () => path.join(config.imageCacheDir, 'fallback');

/** A title broken into at most `maxLines` lines of about `width` characters (the last one shortened with "…"). Pure. */
export function wrapTitle(title: string, width = 14, maxLines = 3): string[] {
  const words = title.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= width) cur += ' ' + w;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length <= maxLines) return lines.map((l) => (l.length > width + 6 ? l.slice(0, width + 5) + '…' : l));
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = kept[maxLines - 1].slice(0, width - 1).replace(/\s+$/, '') + '…';
  return kept;
}

/** The graph of a 2:3 poster from one frame (input 0): cropped, darkened at the bottom, title (and year) from files. Pure. */
function framePosterFilter(lines: number, hasYear: boolean, hasFont: boolean): string {
  const W = POSTER_W;
  const H = POSTER_H;
  const parts = [
    `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,format=rgb24[bg0]`,
    `color=c=black:s=${W}x${H},format=rgba,geq=r=0:g=0:b=0:a='40+if(gt(Y,${H * 0.35}),pow((Y-${H * 0.35})/${H * 0.65},1.2)*195,0)'[shade]`,
    '[bg0][shade]overlay=format=auto[bg1]',
  ];
  let last = '[bg1]null';
  if (hasFont && lines > 0) {
    const size = 42;
    const yearGap = hasYear ? 40 : 0;
    last += `,drawtext=fontfile=${FONT}:expansion=none:textfile=${TITLE_FILE}:fontcolor=white:fontsize=${size}:line_spacing=6:x=26:y=${H - 30 - yearGap}-text_h`
      + ':shadowcolor=black@0.5:shadowx=0:shadowy=2';
    if (hasYear) last += `,drawtext=fontfile=${FONT}:expansion=none:textfile=year.txt:fontcolor=white@0.75:fontsize=24:x=26:y=${H - 30}-text_h`;
  }
  parts.push(`${last},format=yuvj420p[out]`);
  return parts.join(';');
}

/**
 * A fallback poster drawn from a video frame (an image file) with the title and year, registered as an image, or
 * null when it can't be drawn. Reused for the same frame, title and year.
 */
export async function framePoster(frame: string, title: string, year: number | null): Promise<string | null> {
  // Only frames this server made or cached (in its data folder: grabbed frames, episode stills, cached artwork).
  const file = path.resolve(frame);
  if (!file.startsWith(path.resolve(config.dataDir) + path.sep)) return null;
  const font = hasFont();
  const lines = wrapTitle(title);
  const st = await fs.promises.stat(file).catch(() => null);
  if (!st) return null;
  const dest = path.join(FALLBACK_ART_DIR(), `${stableId('frame-poster', String(COVER_VERSION), file, String(st.mtimeMs), title, String(year ?? ''), String(font))}.jpg`);
  if (!fs.existsSync(dest)) {
    const work = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'vibe-poster-'));
    try {
      await fs.promises.writeFile(path.join(work, TITLE_FILE), lines.join('\n'));
      if (year) await fs.promises.writeFile(path.join(work, 'year.txt'), String(year));
      const fontFile = path.join(config.fontsDir, FONT);
      if (font) await fs.promises.copyFile(fontFile, path.join(work, FONT));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const part = dest.replace(/\.jpg$/, `.${process.pid}.part.jpg`);
      await runFfmpeg(['-v', 'error', '-y', '-i', file, '-filter_complex', framePosterFilter(lines.length, !!year, font), '-map', '[out]', '-frames:v', '1', '-q:v', '3', part], work);
      fs.renameSync(part, dest);
    } catch (e) {
      log.debug(`Fallback poster for ${title} failed`, e);
      return null;
    } finally {
      await fs.promises.rm(work, { recursive: true, force: true });
    }
  }
  return registerImage(dest);
}
