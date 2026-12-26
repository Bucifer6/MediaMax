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
type Root = { prefix: string; real: string };
let cached: { key: string; roots: Root[] } | null = null;

const asPrefix = (root: string) => {
  const r = path.resolve(root);
  return r.endsWith(path.sep) ? r : r + path.sep;
};

/** A folder as written, and as the file system spells it: links followed, on Windows short names (RUNNER~1) and case undone. */
function toRoot(root: string): Root {
  const prefix = asPrefix(root);
  try {
    return { prefix, real: asPrefix(fs.realpathSync.native(root)) };
  } catch {
    return { prefix, real: prefix };
  }
}

// Windows paths ignore case: "D:\Movies" and "d:\movies" are one folder.
const fold = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
const under = (p: string, prefix: string) => fold(p).startsWith(fold(prefix));

/** Reads the libraries table on every call (a tiny table), so a library added a moment ago is served at once. */
function load(): Root[] {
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
  const raw = [...libs, config.dataDir, config.recordingsDir, recordings, config.webDir, process.env.MEDIAMAX_ORT_DIR]
    .filter((p): p is string => typeof p === 'string' && p.trim() !== '');
  const seen = new Set<string>();
  const roots = raw.map(toRoot).filter((r) => !seen.has(r.prefix) && !!seen.add(r.prefix));
  cached = { key, roots };
  return roots;
}

/** Drop the cached folder list (tests). */
export function forgetServableRoots() {
  cached = null;
}

/**
 * `p` resolved to an absolute path when it lies inside one of the folders `load()` lists (or `extraRoots`), else null.
 * Exact prefix match on the resolved path (no `..` escapes; a sibling such as D:\Movies2 never matches D:\Movies).
 * `known`: where `p` really is, when the caller has looked already (confinedPathAsync).
 */
export function confinedPath(p: string, extraRoots: string[] = [], known?: string): string | null {
  const resolved = path.resolve(p);
  const roots = [...load(), ...extraRoots.map(toRoot)];
  if (!roots.some((r) => under(resolved, r.prefix))) return null;
  // A symlink in a library folder may point elsewhere (another drive is fine), but never at the server's own data
  // (the database, keys, backups): those are only served from where they really are, through their own routes.
  let real = resolved;
  try {
    real = known ?? fs.realpathSync.native(resolved);
  } catch {
    return resolved; // missing file: the caller answers 404
  }
  // Not a link at all: the same path below a root, with the root and the folder names spelled as the file system
  // spells them (image folders named from mixed-case ids, "jQ" stored and "JQ" on disk, are one folder on Windows;
  // so are C:\Users\RUNNER~1 and C:\Users\runneradmin).
  const same = (r: Root) => under(resolved, r.prefix) && under(real, r.real) && fold(resolved.slice(r.prefix.length)) === fold(real.slice(r.real.length));
  if (fold(real) === fold(resolved) || roots.some(same)) return resolved;
  const data = toRoot(config.dataDir);
  const isData = (prefix: string) => fold(prefix) === fold(data.prefix) || fold(prefix) === fold(data.real);
  const prefixes = roots.flatMap((r) => [r.prefix, r.real]);
  const inData = under(real + path.sep, data.prefix) || under(real + path.sep, data.real);
  if (inData && !prefixes.some((prefix) => !isData(prefix) && under(real, prefix))) return null;
  // ...nor at system or account files (/etc/shadow, ~/.ssh/…) dressed up as a film: a link may lead to media on
  // another drive, but its target must be inside a library or not in a system folder or a hidden folder.
  if (!prefixes.some((prefix) => under(real, prefix)) && isSystemPath(real)) return null;
  return resolved;
}

/** `confinedPath` with the links followed off the main thread, for scans and other reads that must not wait on a slow network share. */
export async function confinedPathAsync(p: string): Promise<string | null> {
  const resolved = path.resolve(p);
  return confinedPath(p, [], await fs.promises.realpath(resolved).catch(() => resolved));
}

const POSIX_SYSTEM = ['/etc/', '/proc/', '/sys/', '/dev/', '/root/', '/boot/', '/run/', '/var/lib/', '/var/log/', '/usr/', '/bin/', '/sbin/', '/lib/', '/lib64/'];
// Also administrative shares (\\host\C$\…, the same disk by another name) and \\?\ device paths.
const WINDOWS_SYSTEM = [/^[a-z]:\\windows\\/i, /^[a-z]:\\programdata\\/i, /\\appdata\\/i, /^\\\\[^\\]+\\[a-z]\$(\\|$)/i, /^\\\\[?.]\\/];
// macOS spells /etc, /var and /tmp as /private/…; account data lives in ~/Library (keychains, browser cookies).
const MAC_SYSTEM = ['/private/', '/System/', '/Library/'];
const MAC_ACCOUNT = /^\/Users\/[^/]+\/Library\//;

/** A path in an operating-system folder, or under any hidden (dot) folder such as ~/.ssh or ~/.config. */
export function isSystemPath(p: string, platform: NodeJS.Platform = process.platform): boolean {
  const windows = platform === 'win32';
  const normalized = windows ? path.win32.normalize(p) : p;
  const parts = normalized.split(windows ? path.win32.sep : path.posix.sep);
  if (parts.some(part => part.startsWith('.') && part !== '.' && part !== '..')) return true;
  if (windows) return WINDOWS_SYSTEM.some(rule => rule.test(normalized));
  if (platform === 'darwin' && (MAC_SYSTEM.some((dir) => (normalized + '/').startsWith(dir)) || MAC_ACCOUNT.test(normalized))) return true;
  return POSIX_SYSTEM.some(dir => (normalized + '/').startsWith(dir));
}
