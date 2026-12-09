import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db.js';
import { config } from '../config.js';
import { getSettings } from '../services/settings.js';
import { parseJson } from './misc.js';

/**
 * Folders the server may read files from when answering a request: the library folders, the data folder (cache,
 * uploads, stems, models), the DVR recordings folder and the bundled web files. Paths reach the file-serving code
 * from the database (scanned media, registered artwork), never directly from a request, but a path outside every one
 * of these folders is refused anyway: a bad row or a future bug must not turn into reading arbitrary files.
 */
let cached: { key: string; roots: string[] } | null = null;

const asPrefix = (root: string) => {
  const r = path.resolve(root);
  return r.endsWith(path.sep) ? r : r + path.sep;
};

/** Read on every call (a tiny table), so a library added a moment ago is served at once. */
export function servableRoots(): string[] {
  const libPaths = db.all<{ paths: string }>('SELECT paths FROM libraries ORDER BY id').map((l) => l.paths);
  let recordings: string | null = null;
  try {
    recordings = getSettings().dvr?.recordingsPath ?? null;
  } catch {
    recordings = null;
  }
  const key = JSON.stringify([libPaths, recordings]);
  if (cached?.key === key) return cached.roots;
  const libs = libPaths.flatMap((p) => parseJson<string[]>(p, []));
  const roots = [...libs, config.dataDir, config.recordingsDir, recordings, config.webDir, process.env.MEDIAMAX_ORT_DIR]
    .filter((p): p is string => typeof p === 'string' && p.trim() !== '')
    .map(asPrefix);
  cached = { key, roots: [...new Set(roots)] };
  return cached.roots;
}

/** Drop the cached folder list (tests). */
export function forgetServableRoots() {
  cached = null;
}

/**
 * `p` resolved to an absolute path when it lies inside one of `servableRoots()` (or `extraRoots`), else null.
 * Exact prefix match on the resolved path (no `..` escapes; a sibling such as D:\Movies2 never matches D:\Movies).
 */
export function confinedPath(p: string, extraRoots: string[] = []): string | null {
  const resolved = path.resolve(p);
  const roots = [...servableRoots(), ...extraRoots.map(asPrefix)];
  if (!roots.some((prefix) => resolved.startsWith(prefix))) return null;
  // A symlink in a library folder may point elsewhere (another drive is fine), but never at the server's own data
  // (the database, keys, backups): those are only served from where they really are, through their own routes.
  let real = resolved;
  try {
    real = fs.realpathSync.native(resolved);
  } catch {
    return resolved; // missing file: the caller answers 404
  }
  // Windows paths ignore case, and the real path spells each folder as it was created: image folders named from
  // mixed-case ids ("jQ" stored, "JQ" on disk) are the same folder, not a link.
  if (real === resolved || (process.platform === 'win32' && real.toLowerCase() === resolved.toLowerCase())) return resolved;
  if ((real + path.sep).startsWith(asPrefix(config.dataDir)) && !roots.some((prefix) => real.startsWith(prefix) && prefix !== asPrefix(config.dataDir))) return null;
  // ...nor at system or account files (/etc/shadow, ~/.ssh/…) dressed up as a film: a link may lead to media on
  // another drive, but its target must be inside a library or not in a system folder or a hidden folder.
  if (!roots.some((prefix) => real.startsWith(prefix)) && isSystemPath(real)) return null;
  return resolved;
}

const POSIX_SYSTEM = ['/etc/', '/proc/', '/sys/', '/dev/', '/root/', '/boot/', '/run/', '/var/lib/', '/var/log/', '/usr/', '/bin/', '/sbin/', '/lib/', '/lib64/'];
const WINDOWS_SYSTEM = [/^[a-z]:\\windows\\/i, /^[a-z]:\\programdata\\/i, /\\appdata\\/i];

/** A path in an operating-system folder, or under any hidden (dot) folder such as ~/.ssh or ~/.config. */
export function isSystemPath(p: string, platform: NodeJS.Platform = process.platform): boolean {
  const windows = platform === 'win32';
  const normalized = windows ? path.win32.normalize(p) : p;
  const parts = normalized.split(windows ? path.win32.sep : path.posix.sep);
  if (parts.some(part => part.startsWith('.') && part !== '.' && part !== '..')) return true;
  return windows ? WINDOWS_SYSTEM.some(rule => rule.test(normalized)) : POSIX_SYSTEM.some(dir => (normalized + '/').startsWith(dir));
}
