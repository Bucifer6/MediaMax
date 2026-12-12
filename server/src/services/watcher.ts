import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db.js';
import { parseJson } from '../util/misc.js';
import { logger } from '../util/log.js';
import { withTimeout } from '../util/timeout.js';
import { scanLibrary, type ScanResult } from './scanner.js';
import { DirWatcher, folderSignatures, rootCheck } from './storage/dirwatch.js';
import { getStorageSettings, noteDiskAwake, stateForKey, diskKeyForPath, MIN_POLL_MINUTES } from './storage/storage.js';
import { inWindow } from './storage/window.js';
import { getKv, setKv } from './settings.js';
import { isNetworkPath, mountOf, mounts, networkRootsKnown, realPathsAsked, refreshNetworkRoots, resolveRealPaths, type MountEntry } from './storage/mounts.js';
import type { StorageLibraryInfo, StorageSettings } from '@mediamax/shared';

const log = logger('watcher');

type PathMode = StorageLibraryInfo['watch']['mode'];
/**
 * A native watcher on one library folder, when it was started (a failed one is started again after retryMs) and the
 * mount the folder was on then (Linux).
 */
interface FolderWatch { w: DirWatcher; since: number; lastEventAt: number; mount: string | null }
interface LibWatch { key: string; mode: PathMode; folders: Map<string, FolderWatch> }
interface LibRow { id: string; name: string; paths: string }
const LIBS_SQL = "SELECT id, name, paths FROM libraries WHERE type NOT LIKE 'iptv-%' AND type != 'podcasts'";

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
/** When the oldest change still waiting for each library's watcher scan came in. */
const firstChange = new Map<string, number>();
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
/**
 * Stored for a folder a poll found changed until the scan it started says it read it. Never a real digest, so until
 * then every poll scans it again: a share that dropped before the scan, a file that could not be read, or a restart
 * part-way would otherwise lose the change until the next full scan.
 */
const UNCONFIRMED = '';
/** Changed folders whose poll-started scan is still running, per polled library folder: a poll meanwhile leaves them be. */
const scanningUnits = new Map<string, Set<string>>();
/**
 * Scans in a row that could not read a changed folder. After UNREADABLE_LIMIT its signature is taken as it is: a file
 * that can never be read (no permission, a bad sector) would otherwise be scanned again by every poll.
 */
const unreadableRuns = new Map<string, number>();
const UNREADABLE_LIMIT = 3;
/** Counts replacements of the signatures in memory (another mode, a restart): a scan started before one confirms nothing. */
let generation = 0;

function useSignaturesOf(mode: string) {
  if (signaturesMode === mode) return;
  signatures.clear();
  scanningUnits.clear();
  generation++;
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
  scanningUnits.clear();
  unreadableRuns.clear();
  generation++;
  signaturesMode = null;
}
let pollTimer: NodeJS.Timeout | null = null;
let pollEvery = 0;
/**
 * Debounce for watcher scans (copies settle meanwhile), at most maxWaitMs after the first change; more changed folders
 * than MAX_PATHS → a full scan. retryMs: how soon a library folder that couldn't be watched (share offline, drive not
 * mounted) is tried again. copyMaxMs: how long files still changing after their scan are followed (followCopies).
 */
export const watchTiming = { settleMs: 30000, retryMs: 5 * 60000, maxWaitMs: 5 * 60000, copyMaxMs: 60 * 60000 };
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
  // Wait for copies to settle before scanning, but no longer than maxWaitMs since the first change: something writing
  // into the library all the time (a recording, a download) held back every other new file in it until it stopped.
  // The disk is awake (something just changed on it), so this scan — and any postponed work for the same disk —
  // costs no extra spin-up.
  const first = firstChange.get(libId) ?? Date.now();
  firstChange.set(libId, first);
  timers.set(libId, setTimeout(() => {
    timers.delete(libId);
    firstChange.delete(libId);
    const units = pending.get(libId);
    pending.delete(libId);
    void scanPaths(units ?? null).then((paths) => {
      log.info(`Changes detected in "${name}", scanning${paths ? ` ${paths.length} folder(s)` : ''}`);
      return scanLibrary(libId, paths ? { paths } : {});
    }).then((r) => {
      followCopies(libId, r.recent);
      noteDiskAwake(root, 5000);
    });
  }, Math.min(watchTiming.settleMs, Math.max(0, first + watchTiming.maxWaitMs - Date.now()))));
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
 * Units (per library) with files a watcher or poll scan saw modified just before it ran: a copy may have been under
 * way, and the scan indexed a part of the file. A poll would never notice the rest (a file growing changes no folder
 * signature), so they are looked at again every watchTiming.settleMs, and scanned again once they stopped changing if
 * they differ from what the scan stored. Per file: its size and time at the last look (null: as its scan stored them).
 */
const copying = new Map<string, { units: Map<string, { since: number; files: Map<string, string | null> }>; timer: NodeJS.Timeout | null; checking: boolean }>();

/** The unit (top-level folder, or the library folder for a file directly in it) a file belongs to. */
function unitOfFile(roots: string[], file: string): string | null {
  for (const root of roots) {
    const rel = path.relative(root, file);
    const u = path.isAbsolute(rel) ? null : unitOf(root, rel);
    if (u) return u.maybeFile ? root : u.unit;
  }
  return null;
}

/** Follow the files a scan saw recently modified (ScanResult.recent); one look at a time per library. */
function followCopies(libId: string, recent: string[]) {
  const c = copying.get(libId) ?? { units: new Map(), timer: null, checking: false };
  if (recent.length) {
    const roots = parseJson<string[]>(db.get<{ paths: string }>('SELECT paths FROM libraries WHERE id = ?', libId)?.paths, []);
    for (const f of recent) {
      const unit = unitOfFile(roots, f);
      if (!unit) continue;
      const u = c.units.get(unit) ?? { since: Date.now(), files: new Map<string, string | null>() };
      u.files.set(f, null);
      c.units.set(unit, u);
    }
  }
  if (!c.units.size) {
    copying.delete(libId);
    return;
  }
  copying.set(libId, c);
  if (c.timer || c.checking) return;
  c.timer = setTimeout(() => void checkCopies(libId), watchTiming.settleMs);
  c.timer.unref();
}

/**
 * Look at the followed files again. A unit whose files are as its scan stored them is done. One whose files still
 * change is only looked at again: each scan of it probes the part copied so far and tells every client, so scanning at
 * every look cost a scan each settleMs for as long as a copy took (and, under a linked top-level folder, a full scan).
 * One whose files stopped changing but differ from what its scan stored is scanned once more, then done (the scan
 * follows them again if they are still that fresh). All for at most copyMaxMs.
 */
async function checkCopies(libId: string) {
  const c = copying.get(libId);
  if (!c) return;
  c.timer = null;
  let recent: string[] = [];
  // Something in the library is still being written: its watcher scan is due anyway and looks at these too.
  if (!timers.has(libId)) {
    c.checking = true;
    try {
      const again: string[] = [];
      for (const [unit, u] of [...c.units]) {
        if (Date.now() - u.since >= watchTiming.copyMaxMs) {
          log.info(`Files in ${unit} were still changing after ${Math.round(watchTiming.copyMaxMs / 60000)} min; left to the next scan`);
          c.units.delete(unit);
          continue;
        }
        const now = await lookAgain(u.files);
        if (now === 'changed') again.push(unit);
        if (now !== 'copying') c.units.delete(unit);
      }
      if (again.length) {
        log.info(`Files changed since they were scanned (copied?), scanning ${again.length} folder(s) again`);
        recent = (await scanLibrary(libId, { paths: again })).recent;
      }
    } finally {
      c.checking = false;
    }
  }
  followCopies(libId, recent);
}

/**
 * How a unit's followed files look now (each one's size and time noted for the next look): 'copying' while one changed
 * since the last look, or did not answer (a slow share: looked at again rather than given up on, as no poll would see
 * the rest); 'changed' once none did but one differs from what its scan stored, or is gone; else 'done'.
 */
async function lookAgain(files: Map<string, string | null>): Promise<'copying' | 'changed' | 'done'> {
  let out: 'copying' | 'changed' | 'done' = 'done';
  for (const [f, last] of files) {
    const row = db.get<{ size: number | null; mtime: number | null }>('SELECT size, mtime FROM media WHERE path = ?', f);
    if (!row) continue;
    const st = await withTimeout(fs.promises.stat(f).then((s): fs.Stats | null => s, (e: NodeJS.ErrnoException) => (e.code === 'ENOENT' ? null : undefined)), rootCheck.timeoutMs, undefined);
    if (st === undefined) return 'copying';
    const stored = `${row.size}:${row.mtime}`;
    const seen = st ? `${st.size}:${Math.floor(st.mtimeMs)}` : 'gone';
    files.set(f, seen);
    if (seen !== (last ?? stored)) out = 'copying';
    else if (seen !== stored && out === 'done') out = 'changed';
  }
  return out;
}

/** Which mount a library folder is on (Linux; null elsewhere): a disk mounted, unmounted or remounted there changes it. */
function mountKey(p: string, list?: MountEntry[]): string | null {
  const m = mountOf(p, list);
  return m ? `${m.id}:${m.dev}` : null;
}

/**
 * Start the native watcher of one library folder. `again`: it couldn't be watched before, so changes were missed —
 * a full scan catches up, except on a polled share, whose next poll finds just the folders that changed (a NAS that
 * sleeps or a flaky connection would otherwise start a full scan each time it came back).
 */
function watchFolder(lib: { id: string; name: string }, p: string, again: boolean, polled = false): FolderWatch {
  const fw: FolderWatch = { w: null!, since: Date.now(), lastEventAt: 0, mount: mountKey(p) };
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
 * folder needs it. Runs every minute: a folder that couldn't be watched is tried again after watchTiming.retryMs, and
 * one whose disk was mounted, unmounted or remounted since its watcher started is watched afresh.
 */
export function syncWatchers() {
  // Windows / macOS: which drives are network shares is asked of the system first (a mapped drive watched natively
  // misses what other computers write to the share).
  if (!networkRootsKnown()) {
    void refreshNetworkRoots().then(() => syncWatchers());
    return;
  }
  const libs = db.all<LibRow>(LIBS_SQL);
  // A library folder that is a link onto a share is a share: its real path is asked for first (with a time limit; one
  // that has not answered counts as the folder itself until it does, and is asked again each minute).
  const roots = [...new Set(libs.flatMap((l) => parseJson<string[]>(l.paths, [])))];
  if (!realPathsAsked(roots)) {
    void resolveRealPaths(roots, rootCheck.timeoutMs).then(() => syncWatchers());
    return;
  }
  void resolveRealPaths(roots, rootCheck.timeoutMs);
  // The mount table as it is now (memory only, no disk is touched).
  const table = mounts(0);
  const mode = getStorageSettings().watchMode;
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
        // An automounter unmounted the folder's disk after it sat idle (only its 'autofs' entry is left): watching it
        // now would mount it again, and the scan after would keep it mounted. It is watched again, and what was added
        // meanwhile scanned (the access that mounted it may have been a copy onto it), once something else mounted it.
        if (mountOf(p, table)?.fsType === 'autofs') continue;
        // A disk mounted on the folder after its watcher started sends no event at all; one unmounted and mounted
        // again leaves watches on a file system that is gone.
        const remounted = f.mount !== mountKey(p, table);
        if (!remounted && (!f.w.failed || Date.now() - f.since < watchTiming.retryMs)) continue;
        if (remounted) log.info(`A disk was mounted or unmounted at ${p}: watching it afresh`);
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
  // A folder still being read by the last poll (a big share, or one that stopped answering) is skipped by this one.
  pollTimer = setInterval(() => void pollOnce(), every * 60000);
  pollTimer.unref();
  // Poll now: after a restart this finds what changed while the server was down (the signatures are kept), and the
  // first signatures after a mode switch are taken, so a change in the first interval is seen.
  void pollOnce();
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
  const s = getStorageSettings();
  // Signatures from another mode may be of folders that weren't polled then: they'd look changed.
  useSignaturesOf(s.watchMode);
  const gen = generation;
  const all = db.all<LibRow>(LIBS_SQL).flatMap((lib) => parseJson<string[]>(lib.paths, []).map((p) => ({ lib, p, k: `${lib.id}|${p}` })));
  // Only folders that no longer belong to a library lose their signatures. One not polled for now (a share taken for a
  // local folder until it was mounted) keeps them, so its first poll finds what changed meanwhile.
  const known = new Set(all.map(({ k }) => k));
  const gone = [...signatures.keys()].filter((k) => !known.has(k));
  for (const k of gone) signatures.delete(k);
  if (gone.length) saveSignatures(s.watchMode);
  const found = new Set<string>();
  // Each folder is compared, and its changes scanned, as soon as it has been read: one share that is asleep, slow or
  // stopped answering (each gets a time limit) holds up only itself. Auto mode polls only network shares (local
  // folders have native watchers).
  await Promise.all(all.filter(({ p }) => s.watchMode !== 'auto' || pathWatchMode('auto', p) === 'poll').map(async ({ lib, p, k }) => {
    // Disk-friendly: only poll inside the window or when the disk is known to be awake.
    if (s.diskFriendly && !inWindow(new Date(), s.windowStart, s.windowEnd) && (await stateForKey(diskKeyForPath(p))) !== 'active') return;
    const sig = await folderSignatures(p, { prev: signatures.get(k) });
    // The mode was switched while this walked the folders (a big share takes minutes): a poll in the new mode owns
    // the signatures now, and these would be filed under the wrong mode.
    if (sig && gen === generation && compareSignatures(lib, p, k, sig, s.watchMode)) found.add(lib.id);
  }));
  return found.size;
}

/** Compare one polled library folder's signatures with the stored ones and scan what changed. True when it scans. */
function compareSignatures(lib: LibRow, p: string, k: string, sig: Map<string, string>, mode: string): boolean {
  const prev = signatures.get(k);
  if (!prev) {
    signatures.set(k, sig);
    saveSignatures(mode);
    return false;
  }
  // A folder whose scan is still running was asked for already: it stays as it is until that scan answers.
  const busy = scanningUnits.get(k) ?? new Set<string>();
  const units = changedFolders(prev, sig).filter((u) => !busy.has(u));
  if (!units.length) return false;
  const next = new Map(sig);
  for (const u of busy) next.set(u, prev.get(u) ?? UNCONFIRMED);
  for (const u of units) {
    next.set(u, UNCONFIRMED);
    busy.add(u);
  }
  signatures.set(k, next);
  scanningUnits.set(k, busy);
  saveSignatures(mode);
  // On Windows SMB shares, ReadDirectoryChangesW can silently stop delivering events after a NAS sleep or reconnect
  // without firing 'error'. If polling found changes that a live watcher missed, recycle that watcher.
  const now = Date.now();
  const lw = watched.get(lib.id);
  const fw = lw?.folders.get(p);
  if (fw && !fw.w.failed && now - fw.since > 2 * 60000 && now - fw.lastEventAt > 2 * 60000) {
    log.info(`Recycling silent watcher for "${lib.name}" (${p}) after poll detected missed changes`);
    fw.w.close();
    lw!.folders.set(p, watchFolder(lib, p, false, true));
  }
  const paths = units.length <= MAX_PATHS ? units : null;
  log.info(`Folder changes found in "${lib.name}" (poll), scanning${paths ? ` ${paths.length} folder(s)` : ''}`);
  const gen = generation;
  void scanLibrary(lib.id, paths ? { paths } : {}).then((r) => {
    if (gen === generation) confirmScanned(lib.name, p, k, sig, units, r, mode);
    followCopies(lib.id, r.recent);
  });
  return true;
}

/**
 * After a poll's scan: the changed folders it read get the signatures that poll took (a later change shows against
 * them); the ones it could not read stay UNCONFIRMED, so the next poll scans them again.
 */
function confirmScanned(name: string, root: string, k: string, sig: Map<string, string>, units: string[], r: ScanResult, mode: string) {
  const busy = scanningUnits.get(k);
  for (const u of units) busy?.delete(u);
  if (busy && !busy.size) scanningUnits.delete(k);
  const stored = signatures.get(k);
  if (!stored) return; // no longer polled
  let dirty = false;
  for (const u of units) {
    if (stored.get(u) !== UNCONFIRMED) continue;
    const run = `${k}\0${u}`;
    if (r.error !== null || r.unreadable.some((bad) => mayHold(u, root, bad))) {
      const n = (unreadableRuns.get(run) ?? 0) + 1;
      if (n < UNREADABLE_LIMIT) {
        unreadableRuns.set(run, n);
        continue;
      }
      log.warn(`"${name}": ${u} could not be read by ${n} scans in a row; it is scanned again when it changes (scheduled scans still read it)`);
    }
    unreadableRuns.delete(run);
    const d = sig.get(u);
    if (d === undefined) stored.delete(u);
    else stored.set(u, d);
    dirty = true;
  }
  if (dirty) saveSignatures(mode);
}

/**
 * Whether a scan that could not read `bad` may have missed something in `unit`: a top-level folder of `root`, or `root`
 * itself for the files directly in it.
 */
function mayHold(unit: string, root: string, bad: string): boolean {
  const norm = (p: string) => {
    const r = path.resolve(p);
    return process.platform === 'win32' ? r.toLowerCase() : r;
  };
  const inside = (a: string, b: string) => a.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
  const [u, b] = [norm(unit), norm(bad)];
  // The folder itself, or a folder above it (the library folder did not answer).
  if (u === b || inside(u, b)) return true;
  // Something in it; for the library folder's own unit, only what is directly in it.
  return inside(b, u) && (u !== norm(root) || path.dirname(b) === u);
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
