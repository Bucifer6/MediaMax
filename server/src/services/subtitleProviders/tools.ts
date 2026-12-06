/**
 * Optional external tools for the subtitle pipeline, found on PATH: alass (re-timing against the video),
 * unrar / 7z (RAR and 7-Zip archives; ZIP is handled in-process) and Tesseract (OCR of bitmap subtitles, subocr/).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { SubtitleToolsReport } from '@mediamax/shared';
import { logger } from '../../util/log.js';

const log = logger('subtitles');

/** Absolute path of an executable on PATH, or null. */
export function findOnPath(names: string[], envPath = process.env.PATH ?? ''): string | null {
  const exts = process.platform === 'win32' ? ['', ...(process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').map((e) => e.toLowerCase())] : [''];
  for (const dir of envPath.split(path.delimiter).filter(Boolean)) {
    for (const name of names) {
      for (const e of exts) {
        const p = path.join(dir, name + e);
        try {
          const st = fs.statSync(p);
          if (st.isFile() && (process.platform === 'win32' || (st.mode & 0o111) !== 0)) return p;
        } catch {
          /* not here */
        }
      }
    }
  }
  return null;
}

let cached: { at: number; report: SubtitleToolsReport } | null = null;

export function subtitleTools(force = false): SubtitleToolsReport {
  if (!force && cached && Date.now() - cached.at < 60000) return cached.report;
  const report: SubtitleToolsReport = {
    alass: process.env.MEDIAMAX_ALASS || findOnPath(['alass', 'alass-cli']),
    unrar: findOnPath(['unrar', 'unrar-free']),
    sevenZip: findOnPath(['7z', '7zz', '7za']),
    // Same lookup as subocr/engine.ts resolveTesseract (not imported: engine.ts uses findOnPath from here).
    tesseract: process.env.MEDIAMAX_TESSERACT ? (fs.existsSync(process.env.MEDIAMAX_TESSERACT) ? process.env.MEDIAMAX_TESSERACT : findOnPath([process.env.MEDIAMAX_TESSERACT])) : findOnPath(['tesseract']),
  };
  cached = { at: Date.now(), report };
  return report;
}

export interface RunResult { ok: boolean; code: number | null; error: string | null; timedOut: boolean }

/** Run a tool with a timeout (killed on expiry); stderr tail is kept for the error. */
/** Bytes of all files under `dir` (missing entries count as 0). */
function dirBytes(dir: string): number {
  let n = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) n += dirBytes(p);
    else if (e.isFile()) {
      try {
        n += fs.statSync(p).size;
      } catch {
        /* removed meanwhile */
      }
    }
  }
  return n;
}

/**
 * Run a helper tool. `limit`: stop it once the files it writes under `limit.dir` pass `limit.maxBytes` (checked a few
 * times a second), so an archive that unpacks to gigabytes can't fill the disk.
 */
export function runTool(bin: string, args: string[], timeoutMs: number, limit?: { dir: string; maxBytes: number }): Promise<RunResult> {
  return new Promise((resolve) => {
    let err = '';
    let timedOut = false;
    let tooLarge = false;
    let p: ReturnType<typeof spawn>;
    try {
      p = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (e) {
      resolve({ ok: false, code: null, error: (e as Error).message, timedOut: false });
      return;
    }
    const timer = setTimeout(() => {
      timedOut = true;
      p.kill('SIGKILL');
    }, timeoutMs);
    const watch = limit
      ? setInterval(() => {
          if (dirBytes(limit.dir) > limit.maxBytes) {
            tooLarge = true;
            p.kill('SIGKILL');
          }
        }, 100)
      : null;
    p.stderr?.on('data', (d) => (err = (err + d).slice(-2000)));
    p.on('error', (e) => {
      clearTimeout(timer);
      if (watch) clearInterval(watch);
      resolve({ ok: false, code: null, error: e.message, timedOut });
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (watch) clearInterval(watch);
      if (!tooLarge && limit && dirBytes(limit.dir) > limit.maxBytes) tooLarge = true;
      if (tooLarge) return resolve({ ok: false, code, error: 'the archive unpacks to too much data', timedOut: false });
      resolve({ ok: code === 0 && !timedOut, code, error: timedOut ? `timed out after ${Math.round(timeoutMs / 1000)}s` : code === 0 ? null : err.trim() || `exited with ${code}`, timedOut });
    });
  });
}

/**
 * Re-time `subtitle` against `video` with alass. Returns the synced text, or null (keep the original) when alass is
 * missing, fails, times out or produces an empty file.
 */
export async function syncWithAlass(video: string, subtitle: Buffer, ext: string, timeoutMs = 5 * 60000, bin = subtitleTools().alass): Promise<Buffer | null> {
  if (!bin || !fs.existsSync(video)) return null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-alass-'));
  try {
    const input = path.join(dir, `in.${ext}`);
    const output = path.join(dir, `out.${ext}`);
    fs.writeFileSync(input, subtitle);
    const r = await runTool(bin, [video, input, output], timeoutMs);
    if (!r.ok) {
      log.warn(`alass failed, keeping the original timing: ${r.error}`);
      return null;
    }
    const out = fs.existsSync(output) ? fs.readFileSync(output) : null;
    return out && out.length > 0 ? out : null;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
