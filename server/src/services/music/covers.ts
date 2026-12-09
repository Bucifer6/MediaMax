/**
 * Generated playlist artwork (Made for you and Liked Songs): a 600 px square JPEG made with ffmpeg, cached under
 * the image cache (`mixes/`) by a digest of everything drawn, so the same inputs reuse one file.
 *
 *  - Daily Mix, Discover Weekly, On Repeat, New on <server>, Christmas Mix: a 2×2 of the playlist's artist pictures
 *    (Daily Mix) or album covers (the others), one picture when fewer than four, a gradient when none; tinted in the
 *    kind's accent colour, darkened at the bottom, with the title in the owner's language and an accent bar.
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
export const COVER_SIZE = 600;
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
  'christmas-mix': 'D7263D',
  'new-releases': 'F5B83D',
};
/** What gets a drawn cover: the generated playlists and the New releases card. */
export type CoverKind = GeneratedKind | 'new-releases';
export const accentOf = (kind: CoverKind) => ACCENTS[kind] ?? 'E8457A';

const hex = (c: string) => [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16));

/** Up to four distinct pictures for a cover: the artists' (Daily Mix) or the tracks' album covers, in list order. */
export function coverArt(kind: GeneratedKind, trackIds: string[], artistIds: string[] = []): string[] {
  const out: string[] = [];
  const add = (p: string | null | undefined) => {
    if (p && !out.includes(p) && out.length < 4) out.push(p);
  };
  if (kind.startsWith('daily-mix-')) {
    for (const a of artistIds) add(db.get<{ poster: string | null }>('SELECT poster FROM items WHERE id = ?', a)?.poster);
  }
  if (out.length < 4) {
    for (const r of db.iterate<{ p: string | null }>(
      `SELECT COALESCE(al.poster, i.poster, ar.poster) p FROM json_each(?) j JOIN items i ON i.id = j.value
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
export function likedFilter(): string {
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
const coverDest = (kind: CoverKind, title: string, art: string[]) =>
  path.join(MIX_COVER_DIR(), `${stableId('playlist-cover', String(COVER_VERSION), kind, accentOf(kind), title, String(hasFont()), ...art)}.jpg`);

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
export async function playlistCover(kind: CoverKind, title: string, art: string[]): Promise<string | null> {
  if (kind === 'liked') return likedCover();
  const accent = accentOf(kind);
  const font = hasFont();
  const dest = coverDest(kind, title, art);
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
