import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db.js';
import { parseJson } from '../util/misc.js';
import { logger } from '../util/log.js';
import { scanLibrary } from './scanner.js';
import { DirWatcher, folderSignatures } from './storage/dirwatch.js';
import { getStorageSettings, noteDiskAwake, stateForKey, diskKeyForPath, MIN_POLL_MINUTES } from './storage/storage.js';
import { inWindow } from './storage/window.js';
import { getKv, setKv } from './settings.js';
import { isNetworkPath, networkRootsKnown, refreshNetworkRoots } from './storage/mounts.js';
import type { StorageLibraryInfo, StorageSettings } from '@mediamax/shared';

const log = logger('watcher');

type PathMode = StorageLibraryInfo['watch']['mode'];
/** A native watcher on one library folder, and when it was started (a failed one is started again after retryMs). */
interface FolderWatch { w: DirWatcher; since: number; lastEventAt: number }
interface LibWatch { key: string; mode: PathMode; folders: Map<string, FolderWatch> }

/**
 * How one library folder is watched. Auto: native on local disks, polling on network shares, where native watching
 * either misses changes or (Windows SMB) reports bursts that start scans while people are watching.
 */
export function pathWatchMode(mode: StorageSettings['watchMode'], p: string): PathMode {
  if (mode !== 'auto') return mode;
  return isNetworkPath(p) ? 'poll' : 'native';
}

/**
 * Whether polled network shares are also watched natively (auto mode). Windows asks the file server for change
 * notifications over SMB (Windows servers and Samba NAS boxes send them for every client's writes), so new media
 * shows up within a minute; the poll stays as the backstop for what a dropped connection or an overflowing
 * notification buffer misses. Elsewhere a network mount reports only this computer's own writes: polling alone.
 */
export const liveOnShares = (mode: StorageSettings['watchMode'], platform: NodeJS.Platform = process.platform) => mode === 'auto' && platform === 'win32';

/** Whether one library folder gets a native watcher: local folders, and on Windows network shares too (liveOnShares). */
export function nativelyWatched(mode: StorageSettings['watchMode'], p: string, platform: NodeJS.Platform = process.platform): boolean {
  const m = pathWatchMode(mode, p);
  return m === 'native' || (m === 'poll' && liveOnShares(mode, platform));
}

const watched = new Map<string, LibWatch>();
const timers = new Map<string, NodeJS.Timeout>();
/** Changed top-level entries per library since its last watcher scan (with their root); null = scan it all. */
const pending = new Map<string, Map<string, { root: string; maybeFile: boolean }> | null>();
/** Poll signatures per library folder: one per top-level folder (and the folder itself), see folderSignatures. */
const signatures = new Map<string, Map<string, string>>();
/**
 * Poll signatures are kept across restarts: kept only in memory, the first poll after each restart (an automatic
 * update, a reboot) could only take new ones, so a slow poll interval with frequent restarts never found anything.
 * They belong to the watch mode they were taken in; another mode starts afresh.
 */
const SIGNATURES_KV = 'watch:pollSignatures';
interface StoredSignatures { mode: string; roots: Record<string, Record<string, string>> }
/** The watch mode the signatures in memory were taken in; null until the stored ones are read. */
let signaturesMode: string | null = null;

function useSignaturesOf(mode: string) {
  if (signaturesMode === mode) return;
  signatures.clear();
  if (signaturesMode === null) {
    const stored = getKv<StoredSignatures | null>(SIGNATURES_KV, null);
    if (stored?.mode === mode) for (const [k, units] of Object.entries(stored.roots ?? {})) signatures.set(k, new Map(Object.entries(units)));
  }
  signaturesMode = mode;
}

function saveSignatures(mode: string) {
  setKv(SIGNATURES_KV, { mode, roots: Object.fromEntries([...signatures].map(([k, m]) => [k, Object.fromEntries(m)])) } satisfies StoredSignatures);
}

/** Tests only: forget the signatures in memory, as a restart does. */
export function _restartPolling() {
  signatures.clear();
  signaturesMode = null;
}
let pollTimer: NodeJS.Timeout | null = null;
let pollEvery = 0;
let pollInFlight = false;
/**
 * Debounce for watcher scans (copies settle meanwhile); more changed folders than MAX_PATHS → a full scan.
 * retryMs: how soon a library folder that couldn't be watched (share offline, drive not mounted) is tried again.
 */
export const watchTiming = { settleMs: 30000, retryMs: 5 * 60000 };
const MAX_PATHS = 50;

/**
 * The top-level folder a change under `root` belongs to (a show, a movie folder, an artist — what a scan groups by),
 * and whether the change was the top-level entry itself (then it may be a file directly in the root). Null: the root
 * itself changed, no telling what. Touches no disk.
 */
function unitOf(root: string, rel: string): { unit: string; maybeFile: boolean } | null {
  if (!rel || rel === '.') return null;
  const top = rel.split(/[\\/]/)[0];
  if (top === '..') return null;
  return { unit: path.join(root, top), maybeFile: top === rel };
}

/** Whether `p` is a folder, without blocking (false when it's gone or unreadable). */
const isDir = (p: string) => fs.promises.stat(p).then((st) => st.isDirectory(), () => false);

/**
 * The scan unit a change under `root` belongs to: its top-level folder. A change directly in the root (a file, or
 * something that vanished) also needs the root's own files. Asynchronous: on Windows this runs for every change on a
 * library folder, often a network share, and a blocking stat there froze the server whenever the share was slow.
 */
export async function changedUnits(root: string, rel: string): Promise<string[] | null> {
  const u = unitOf(root, rel);
  if (!u) return null;
  return !u.maybeFile || (await isDir(u.unit)) ? [u.unit] : [u.unit, root];
}

export function changed(libId: string, name: string, root: string, rel?: string) {
  clearTimeout(timers.get(libId));
  // Nothing touches the disk per event (an app writing into a library folder sends a stream of them): whether a
  // changed top-level entry is a folder is checked once, asynchronously, when the debounced scan starts.
  const u = rel === undefined ? null : unitOf(root, rel);
  const units = pending.has(libId) ? pending.get(libId)! : new Map<string, { root: string; maybeFile: boolean }>();
  if (!u || !units) pending.set(libId, null);
  else {
    units.set(u.unit, { root, maybeFile: !!units.get(u.unit)?.maybeFile || u.maybeFile });
    pending.set(libId, units.size > MAX_PATHS ? null : units);
  }
  // Wait for copies to settle before scanning. The disk is awake (something just changed on it), so this
  // scan — and any postponed work for the same disk — costs no extra spin-up.
  timers.set(libId, setTimeout(() => {
    timers.delete(libId);
    const units = pending.get(libId);
    pending.delete(libId);
    void scanPaths(units ?? null).then((paths) => {
      log.info(`Changes detected in "${name}", scanning${paths ? ` ${paths.length} folder(s)` : ''}`);
      return scanLibrary(libId, paths ? { paths } : {});
    }).then(() => noteDiskAwake(root, 5000));
  }, watchTiming.settleMs));
}

/** The folders a watcher scan covers (changedUnits for each changed entry), or null for a full scan. */
async function scanPaths(units: Map<string, { root: string; maybeFile: boolean }> | null): Promise<string[] | null> {
  if (!units) return null;
  const list = [...units];
  const dirs = await Promise.all(list.map(([unit, u]) => (u.maybeFile ? isDir(unit) : true)));
  const out = new Set<string>();
  list.forEach(([unit, u], k) => {
    out.add(unit);
    if (!dirs[k]) out.add(u.root);
  });
  return out.size > MAX_PATHS ? null : [...out];
}

/**
 * Start the native watcher of one library folder. `again`: it couldn't be watched before, so changes were missed —
 * a full scan catches up, except on a polled share, whose next poll finds just the folders that changed (a NAS that
 * sleeps or a flaky connection would otherwise start a full scan each time it came back).
 */
function watchFolder(lib: { id: string; name: string }, p: string, again: boolean, polled = false): FolderWatch {
  const fw: FolderWatch = { w: null!, since: Date.now(), lastEventAt: 0 };
  const w = new DirWatcher(p, (rel) => {
    fw.lastEventAt = Date.now();
    changed(lib.id, lib.name, p, rel);
  });
  fw.w = w;
  // The folder walk is asynchronous (a big library has tens of thousands of folders); counts fill in as it ends.
  void w.start().then((r) => {
    if (w.failed) log.warn(`Cannot watch ${p}: ${r.error} (tried again every ${Math.round(watchTiming.retryMs / 60000)} min; scheduled scans still apply)`);
    else if (r.error) log.warn(`Cannot fully watch ${p}: ${r.error} (scheduled scans still apply)`);
    if (again && !w.failed) {
      // Back after being unreachable: whatever was added meanwhile was never reported, so scan the library.
      log.info(`Watching "${lib.name}" again (${p})`);
      if (!polled) changed(lib.id, lib.name, p);
    }
  });
  return fw;
}

/**
 * Watch library folders (inotify on directories only) and trigger a debounced rescan on changes; start polling if any
 * folder needs it. Runs every minute: a folder that couldn't be watched is tried again after watchTiming.retryMs.
 */
export function syncWatchers() {
  // Windows / macOS: which drives are network shares is asked of the system first (a mapped drive watched natively
  // misses what other computers write to the share).
  if (!networkRootsKnown()) {
    void refreshNetworkRoots().then(() => syncWatchers());
    return;
  }
  const mode = getStorageSettings().watchMode;
  const libs = db.all<{ id: string; name: string; paths: string }>("SELECT id, name, paths FROM libraries WHERE type NOT LIKE 'iptv-%' AND type != 'podcasts'");
  // The key holds each folder's mode too: a drive found to be a share later (mapped meanwhile) is polled from then on.
  const keyOf = (l: { paths: string }) => `${mode}|${l.paths}|${parseJson<string[]>(l.paths, []).map((p) => pathWatchMode(mode, p)).join(',')}`;
  const wanted = new Map(libs.map((l) => [l.id, keyOf(l)]));
  for (const [id, w] of watched) {
    if (wanted.get(id) !== w.key) {
      for (const f of w.folders.values()) f.w.close();
      watched.delete(id);
    }
  }
  let anyPolled = mode === 'poll';
  for (const lib of libs) {
    const paths = parseJson<string[]>(lib.paths, []);
    const modes = paths.map((p) => pathWatchMode(mode, p));
    if (modes.includes('poll')) anyPolled = true;
    const existing = watched.get(lib.id);
    if (existing) {
      for (const [p, f] of existing.folders) {
        if (!f.w.failed || Date.now() - f.since < watchTiming.retryMs) continue;
        f.w.close();
        existing.folders.set(p, watchFolder(lib, p, true, pathWatchMode(mode, p) === 'poll'));
      }
      continue;
    }
    // A library with folders on both kinds of disk shows as native (its folder count); its shares are still polled.
    // On Windows shares are watched natively too (liveOnShares), so the library shows as native there.
    const live = paths.map((p) => nativelyWatched(mode, p));
    const libMode = live.includes(true) ? 'native' : pathWatchMode(mode, paths[0] ?? '');
    const entry: LibWatch = { key: wanted.get(lib.id)!, mode: libMode, folders: new Map() };
    paths.forEach((p, i) => {
      if (live[i]) entry.folders.set(p, watchFolder(lib, p, false, modes[i] === 'poll'));
    });
    watched.set(lib.id, entry);
  }
  syncPolling(anyPolled);
}

/** Polling (poll mode, or network shares in auto mode): compare folder timestamps every N minutes. */
function syncPolling(needed: boolean) {
  const s = getStorageSettings();
  const every = needed ? Math.max(MIN_POLL_MINUTES, s.pollIntervalMinutes) : 0;
  if (every === pollEvery) return;
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
  pollEvery = every;
  if (!every) return;
  pollTimer = setInterval(() => {
    if (!pollInFlight) void pollOnce();
  }, every * 60000);
  pollTimer.unref();
  // Poll now: after a restart this finds what changed while the server was down (the signatures are kept), and the
  // first signatures after a mode switch are taken, so a change in the first interval is seen.
  if (!pollInFlight) void pollOnce();
}

/** The folders whose poll signature differs between two polls of a library folder (new and removed ones included). */
function changedFolders(prev: Map<string, string>, next: Map<string, string>): string[] {
  const out: string[] = [];
  for (const [unit, sig] of next) if (prev.get(unit) !== sig) out.push(unit);
  for (const unit of prev.keys()) if (!next.has(unit)) out.push(unit);
  return out;
}

/**
 * One poll of the polled library folders: libraries with changes get a scan of just the changed top-level folders
 * (a full scan when there are more than MAX_PATHS). Returns how many libraries had changes.
 */
export async function pollOnce(): Promise<number> {
  pollInFlight = true;
  try {
    const s = getStorageSettings();
    // Signatures from another mode may be of folders that weren't polled then: they'd look changed.
    useSignaturesOf(s.watchMode);
    const libs = db.all<{ id: string; name: string; paths: string }>("SELECT id, name, paths FROM libraries WHERE type NOT LIKE 'iptv-%' AND type != 'podcasts'");
    // Every root is read at once: one share that is asleep or slow (each gets a time limit) mustn't hold up the others.
    // Auto mode polls only network shares (local folders have native watchers).
    const roots = libs.flatMap((lib) => parseJson<string[]>(lib.paths, []).map((p) => ({ lib, p })))
      .filter(({ p }) => s.watchMode !== 'auto' || pathWatchMode('auto', p) === 'poll');
    const sigs = await Promise.all(roots.map(async ({ p }) => {
      // Disk-friendly: only poll inside the window or when the disk is known to be awake.
      if (s.diskFriendly && !inWindow(new Date(), s.windowStart, s.windowEnd) && (await stateForKey(diskKeyForPath(p))) !== 'active') return null;
      return folderSignatures(p);
    }));
    // The mode was switched while this poll walked the folders (a big share takes minutes): a poll in the new mode owns
    // the signatures now, and these would be filed under the wrong mode.
    if (signaturesMode !== s.watchMode) return 0;
    // Changed folders per library, in library order (null: too many, scan it all).
    const found = new Map<string, { name: string; paths: string[] | null }>();
    // Folders no longer polled (library removed or changed) are dropped.
    const polled = new Set(roots.map(({ lib, p }) => `${lib.id}|${p}`));
    let dirty = false;
    for (const k of signatures.keys()) {
      if (!polled.has(k)) {
        signatures.delete(k);
        dirty = true;
      }
    }
    const now = Date.now();
    roots.forEach(({ lib, p }, i) => {
      const sig = sigs[i];
      if (sig == null) return;
      const k = `${lib.id}|${p}`;
      const prev = signatures.get(k);
      signatures.set(k, sig);
      if (!prev) {
        dirty = true;
        return;
      }
      const units = changedFolders(prev, sig);
      if (!units.length) return;
      dirty = true;
      // On Windows SMB shares, ReadDirectoryChangesW can silently stop delivering events after a NAS sleep or reconnect
      // without firing 'error'. If polling found changes that a live watcher missed, recycle that watcher.
      const lw = watched.get(lib.id);
      const fw = lw?.folders.get(p);
      if (fw && !fw.w.failed && now - fw.since > 2 * 60000 && now - fw.lastEventAt > 2 * 60000) {
        log.info(`Recycling silent watcher for "${lib.name}" (${p}) after poll detected missed changes`);
        fw.w.close();
        lw!.folders.set(p, watchFolder(lib, p, false, true));
      }
      const f = found.get(lib.id) ?? { name: lib.name, paths: [] };
      f.paths = f.paths && f.paths.length + units.length <= MAX_PATHS ? [...f.paths, ...units] : null;
      found.set(lib.id, f);
    });
    if (dirty) saveSignatures(s.watchMode);
    for (const [libId, f] of found) {
      log.info(`Folder changes found in "${f.name}" (poll), scanning${f.paths ? ` ${f.paths.length} folder(s)` : ''}`);
      void scanLibrary(libId, f.paths ? { paths: f.paths } : {});
    }
    return found.size;
  } finally {
    pollInFlight = false;
  }
}

export function watchInfo(libId: string): StorageLibraryInfo['watch'] {
  const w = watched.get(libId);
  if (w) {
    const folders = [...w.folders.values()].map((f) => f.w.result());
    return { mode: w.mode, directories: folders.reduce((n, r) => n + r.directories, 0), error: folders.find((r) => r.error)?.error ?? null };
  }
  const mode = getStorageSettings().watchMode;
  return { mode: mode === 'auto' ? 'native' : mode, directories: 0, error: null };
}
