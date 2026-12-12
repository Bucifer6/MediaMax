/**
 * Directory-only change watching. Node's recursive fs.watch on Linux stats and watches every single file (one
 * inotify watch per file, a stat of the whole library at start-up); this watches directories only — inotify on a
 * directory already reports its files — so start-up is one readdir per folder, no per-file stat, and far fewer
 * watches. inotify itself never touches the disk, so sleeping disks stay asleep. macOS and Windows use the native
 * recursive watcher.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { logger } from '../../util/log.js';
import { probeRoot } from '../../util/rootProbe.js';
import { AUDIO_EXT, IMAGE_EXT, SUB_EXT, VIDEO_EXT, ext } from '../parser.js';
import { mountOf, mounts, type MountEntry } from './mounts.js';

const log = logger('watcher');

/** Folders nobody wants scanned (NAS metadata, recycle bins, snapshots). */
const IGNORED_DIRS = /^(\..*|@eaDir|@Recycle|#recycle|#snapshot|\$RECYCLE\.BIN|System Volume Information|lost\+found|\.snapshots?)$/i;
const IGNORED_FILES = /(^|[\\/])\.|\.(part|tmp|!qb|crdownload|partial|aria2)$/i;

export interface DirWatchResult { directories: number; error: string | null }

/**
 * Folder walks (walkFolders) give the event loop a turn every this many folders, read this many at once, and ask
 * where this many links lead at once (for the whole walk, not per folder: see linkSlots).
 */
const YIELD_EVERY = 200;
const WALK_CONCURRENCY = 8;
const LINK_CONCURRENCY = 4;
/**
 * timeoutMs: how long a library root gets to answer before it counts as unreachable (a sleeping network share can take
 * minutes). stallMs: how long a poll's walk of it waits for any folder read to answer before giving up on the share.
 * Far longer than the root's check: one big folder on a slow mount (rclone, WebDAV, SMB over a VPN, a NAS spinning its
 * disks up) can take longer than that to list while the share is fine, and giving up at 15 s meant such a share was
 * never compared again. Waiting costs nothing meanwhile: later polls share the walk, and it holds no more threads.
 */
export const rootCheck = { timeoutMs: 15000, stallMs: 5 * 60000 };

/**
 * Whether `root` can be reached, without blocking and without waiting on an unreachable share for long. One check at a
 * time per folder, shared with the scanner's: on a share that never answers, each poll would leave one more behind.
 */
const reachable = (root: string) => probeRoot(root, 'access', () => fs.promises.access(root).then(() => true, () => false), rootCheck.timeoutMs, false);

/** A folder's device and inode: another folder in its place (a disk mounted, unmounted or remounted there) has others. */
const identityOf = (st: fs.Stats) => `${st.dev}:${st.ino}`;

export class DirWatcher {
  private watchers = new Map<string, fs.FSWatcher>();
  private error: string | null = null;
  private closed = false;
  private started = false;
  /** The library folder's identity when its watch started (Linux). */
  private identity: string | null = null;
  /** The library folder's real path when its watch started (Linux): links into it or above it are not followed. */
  private real = '';
  /** The mount table while the events of one read are handled (see idleUnmounted). */
  private table: MountEntry[] | null = null;

  constructor(private readonly root: string, private readonly onChange: (rel: string) => void, private readonly maxDirs = 100000) {}

  async start(): Promise<DirWatchResult> {
    try {
      return await this.begin();
    } finally {
      this.started = true;
    }
  }

  /**
   * Started, but not watching its folder: it couldn't be reached at start (share offline or asleep, drive not
   * mounted yet) or its watch failed since. syncWatchers starts such a library's watchers again.
   */
  get failed(): boolean {
    return this.started && !this.closed && !this.watchers.has(this.root);
  }

  private async begin(): Promise<DirWatchResult> {
    if (process.platform === 'darwin' || process.platform === 'win32') {
      // fs.watch opens the folder synchronously: on a sleeping network share that blocks the whole server until
      // Windows gives up. Check (asynchronously, with a time limit) that it answers first; syncWatchers retries later.
      if (!(await reachable(this.root))) {
        this.error = 'Folder not reachable (network share offline or asleep?)';
        return this.result();
      }
      if (this.closed) return this.result();
      try {
        const w = fs.watch(this.root, { recursive: true, persistent: false }, (_ev, file) => {
          if (this.closed) return;
          if (!file) {
            // Buffer overflow (ERROR_NOTIFY_ENUM_DIR) or coalesced SMB notification without a path: trigger a scan.
            this.onChange('');
            return;
          }
          const rel = String(file);
          if (!IGNORED_FILES.test(rel) && !rel.split(/[\\/]/).some((p) => IGNORED_DIRS.test(p))) this.onChange(rel);
        });
        w.on('error', (e) => {
          this.error = e.message;
          this.drop(this.root); // the share went away: watch it again when it's back
        });
        w.on('close', () => {
          if (!this.closed && this.watchers.has(this.root)) {
            this.error ??= 'Watcher closed unexpectedly';
            this.drop(this.root);
          }
        });
        this.watchers.set(this.root, w);
      } catch (e) {
        this.error = (e as Error).message;
      }
      return this.result();
    }
    this.identity = await fs.promises.stat(this.root).then(identityOf, () => null);
    this.real = await fs.promises.realpath(this.root).catch(() => path.resolve(this.root));
    await this.addTree(this.root);
    return this.result();
  }

  result(): DirWatchResult {
    return { directories: this.watchers.size, error: this.error };
  }

  private async addTree(dir: string) {
    await walkFolders(dir, (d) => {
      if (this.closed) return 'stop';
      if (this.watchers.has(d)) return 'skip';
      if (this.watchers.size >= this.maxDirs) {
        this.error = `Stopped at ${this.maxDirs} folders`;
        return 'stop';
      }
      return this.watchDir(d) ? 'descend' : 'skip';
    }, { stops: [this.real] });
  }

  private watchDir(d: string): boolean {
    try {
      const w = fs.watch(d, { persistent: false }, (ev, name) => this.event(d, ev, name ? String(name) : null));
      w.on('error', () => this.drop(d));
      this.watchers.set(d, w);
      return true;
    } catch (e) {
      const err = e as NodeJS.ErrnoException;
      if (err.code === 'ENOSPC') this.error = 'inotify watch limit reached — raise fs.inotify.max_user_watches (see docs: NAS & disk spin-down)';
      else if (d === this.root) this.error = err.message;
      return false;
    }
  }

  private event(dir: string, ev: string, name: string | null) {
    if (this.closed) return;
    if (name && (IGNORED_FILES.test(name) || IGNORED_DIRS.test(name))) return;
    // inotify reports a watch on the folder itself going away (its disk unmounted, the folder deleted or moved) as a
    // 'rename' named like the folder (or with no name).
    const self = ev === 'rename' && (!name || name === path.basename(dir));
    if (self && this.idleUnmounted()) return;
    // On the library folder, its identity tells that from a child of the same name being renamed.
    if (dir === this.root && self) void this.checkRoot();
    const full = name ? path.join(dir, name) : dir;
    if (ev === 'rename' && name) void this.appeared(full);
    this.onChange(path.relative(this.root, full));
  }

  /**
   * Something appeared or vanished: watch a new folder, drop the watches of one that's gone. Never a blocking stat in
   * an event handler: on a slow disk or share it would hold up every request. A new link is followed as the walk at
   * start-up follows one, so not into the library folder or above it: `Up -> ..` made while watched had the whole tree
   * above watched (up to maxDirs inotify watches, a limit shared with every other library) and every change there
   * reported as the library's.
   */
  private async appeared(full: string) {
    try {
      if (!(await fs.promises.stat(full)).isDirectory() || this.closed) return;
      if ((await fs.promises.lstat(full)).isSymbolicLink() && nested(await fs.promises.realpath(full), this.real)) return;
    } catch {
      this.dropTree(full);
      return;
    }
    await this.addTree(full);
  }

  /**
   * Whether an automounter (x-systemd.automount, autofs) unmounted the library folder's disk after it sat idle: only
   * its 'autofs' entry is left in the mount table (memory, not the disk). Looking inside the folder now would mount
   * the disk again, and scanning it would keep it mounted: a scan, a remount and a full scan every idle timeout, around
   * the clock. So the watches are dropped and nothing is looked at; syncWatchers watches the folder again (and scans
   * what was added) once something else has mounted it.
   */
  private idleUnmounted(): boolean {
    // One look at the table for all the events inotify delivered at once: an unmount sends two for every watched
    // folder, and reading it for each blocked the server for seconds on a big library.
    if (!this.table) {
      this.table = mounts(0);
      setImmediate(() => (this.table = null));
    }
    if (mountOf(this.root, this.table)?.fsType !== 'autofs') return false;
    this.error = 'The disk was unmounted after sitting idle (automount); it is watched again once it is mounted';
    for (const d of [...this.watchers.keys()]) this.drop(d);
    return true;
  }

  /**
   * The library folder is gone, or another folder is in its place (a disk unmounted or mounted there): its watches see
   * nothing any more, so it counts as failed and syncWatchers watches it afresh, then scans what was missed.
   */
  private async checkRoot() {
    const now = await fs.promises.stat(this.root).then(identityOf, () => null);
    if (this.closed || (now !== null && now === this.identity) || !this.watchers.has(this.root)) return;
    this.error = 'The folder went away (disk unmounted?); it is watched again once it is back';
    this.drop(this.root);
  }

  private drop(d: string) {
    this.watchers.get(d)?.close();
    this.watchers.delete(d);
  }

  private dropTree(d: string) {
    const prefix = d + path.sep;
    for (const k of [...this.watchers.keys()]) if (k === d || k.startsWith(prefix)) this.drop(k);
  }

  close() {
    this.closed = true;
    for (const w of this.watchers.values()) w.close();
    this.watchers.clear();
  }
}

/**
 * Errors a folder read gives while a share hiccups (a dropped connection, a server slow to answer, too many files open
 * here for a moment, or one Windows has no name for): the folder may well read next time. Others (no permission, a
 * link loop, not a folder) stay until someone changes the folder.
 */
const PASSING_ERRORS = /^(EIO|ETIMEDOUT|EHOSTDOWN|EHOSTUNREACH|ENETDOWN|ENETUNREACH|ENETRESET|ENOTCONN|ECONNRESET|ECONNABORTED|ECONNREFUSED|ESTALE|EAGAIN|EBUSY|EINTR|ENODEV|ENXIO|EMFILE|ENFILE|ENOMEM|UNKNOWN)$/;

/** What one walk of a library folder read: a digest per top-level folder, and the ones a hiccup kept from being read. */
interface FolderSums { sums: Map<string, Buffer>; unread: Set<string> }
/**
 * Walks under way, per library folder. Two libraries on one folder (Photos and Home videos on a camera folder) share
 * one: a poll asks for both at once, and refusing the second while the first ran left that library never polled.
 */
const walks = new Map<string, Promise<FolderSums | null>>();
/** Library folders whose last walk gave up with reads still waiting for an answer (see folderSignatures). */
const stalled = new Set<string>();

/**
 * Poll-mode signatures, one per top-level folder of `root` (a show, a movie folder, an artist: what a scan groups by)
 * plus one for `root` itself, so a poll can scan just the folders that changed. Uses folder modification times AND the
 * directory entry names already returned by readdir (no per-file stat), so added/removed/renamed files are caught even
 * when a NAS/SMB share caches or preserves folder mtimes. Digests (SHA-1 per folder, XORed per top-level folder), not
 * joined lists: those were multi-MB strings per big library, kept between polls. Linked folders count as the
 * top-level folder they are reached through.
 *
 * Null when the root can't be reached or read, or when the share stops answering part-way. A folder below it that a
 * hiccup kept from being read (PASSING_ERRORS) leaves its top-level folder's signature as it was in `prev` (a new one
 * is left out until it can be read): the hiccup must not look like a change, and a scan now would read nothing. One
 * that can never be read (no permission, a link loop) counts as its error instead: the rest of its top-level folder is
 * still compared (a new episode next to an Extras folder nobody may read), and it shows as a change once it can be read.
 */
export async function folderSignatures(root: string, o: { prev?: Map<string, string>; maxDirs?: number } = {}): Promise<Map<string, string> | null> {
  const resolved = path.resolve(root);
  const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  // On a share that stopped answering part-way, the reads left waiting each hold a libuv thread until it answers
  // again, and every poll would leave more behind. It is read again once they answered.
  if (stalled.has(key)) return null;
  let walk = walks.get(key);
  if (!walk) {
    walk = sumFolders(root, key, o.maxDirs ?? 100000).finally(() => walks.delete(key));
    walks.set(key, walk);
  }
  const read = await walk;
  if (!read) return null;
  const out = new Map<string, string>();
  for (const [unit, sum] of read.sums) if (!read.unread.has(unit)) out.set(unit, sum.toString('hex'));
  for (const unit of read.unread) {
    const was = o.prev?.get(unit);
    if (was !== undefined) out.set(unit, was);
  }
  return out;
}

/** One walk of a library folder for folderSignatures. */
async function sumFolders(root: string, key: string, maxDirs: number): Promise<FolderSums | null> {
  if (!(await reachable(root))) return null;
  // Folders are read a few at a time, in no fixed order: XOR makes the result independent of the order (paths are
  // unique, so entries can't cancel out).
  const sums = new Map<string, Buffer>();
  const unread = new Set<string>();
  const unitOf = (d: string) => {
    const rel = path.relative(root, d);
    return rel ? path.join(root, rel.split(path.sep)[0]) : root;
  };
  const fold = (d: string, digest: Buffer) => {
    const unit = unitOf(d);
    let sum = sums.get(unit);
    if (!sum) sums.set(unit, (sum = Buffer.alloc(20)));
    for (let i = 0; i < 20; i++) sum[i] ^= digest[i];
  };
  const cannotRead = (d: string, code: string) => {
    if (PASSING_ERRORS.test(code)) unread.add(unitOf(d));
    else fold(d, crypto.createHash('sha1').update(`${d}\0unreadable:${code}`).digest());
  };
  let rootRead = false;
  let n = 0;
  const stallMs = rootCheck.stallMs;
  const walk = await walkFolders(root, async (d, entries) => {
    if (n >= maxDirs) return 'stop';
    n++;
    let mtime: number;
    try {
      mtime = (await fs.promises.stat(d)).mtimeMs;
    } catch (e) {
      const code = codeOf(e);
      if (code !== 'ENOENT') cannotRead(d, code);
      return 'skip'; // vanished
    }
    if (d === root) rootRead = true;
    const h = crypto.createHash('sha1').update(`${d}:${mtime}`);
    if (entries) {
      const names = entries
        .filter((e) => !IGNORED_DIRS.test(e.name) && !IGNORED_FILES.test(e.name))
        .map((e) => e.name)
        .sort();
      for (const name of names) h.update('\0').update(name);
    }
    fold(d, h.digest());
    return 'descend';
  }, { entries: true, stallMs });
  if (walk.stalled) {
    // Said once each time, here and when it answers: a share left out of polling must not be left out silently.
    log.warn(`Polling ${root}: no folder read answered for ${Math.round(stallMs / 1000)} s (share stopped answering?); it is polled again once those reads answer`);
    stalled.add(key);
    void walk.settled.then(() => {
      stalled.delete(key);
      log.info(`Polling ${root}: its reads answered again; it is polled again from the next poll`);
    });
    return null;
  }
  for (const f of walk.failed) cannotRead(f.dir, f.code);
  return !rootRead || unread.has(root) ? null : { sums, unread };
}

/** The whole tree's poll signature in one string (all of folderSignatures together), or null when unreachable. */
export async function folderSignature(root: string, maxDirs = 100000): Promise<string | null> {
  const sigs = await folderSignatures(root, { maxDirs });
  if (!sigs) return null;
  const sum = Buffer.alloc(20);
  for (const hex of sigs.values()) {
    const b = Buffer.from(hex, 'hex');
    for (let i = 0; i < 20; i++) sum[i] ^= b[i];
  }
  return sum.toString('hex');
}

/** One folder of a walk, with the real paths of the linked folders the walk went through to reach it. */
interface Folder { dir: string; links: string[] }

interface WalkOpts {
  /** Read each folder before `visit` and pass it the entries. */
  entries?: boolean;
  /** Give up once no folder read has answered for this long while some are waiting (a share that stopped answering). */
  stallMs?: number;
  /**
   * Real paths links must not lead into or above, besides the walk's own folder: the library folder's, for a walk of a
   * folder that appeared in it while watched, so that walk follows links as the one at start-up does.
   */
  stops?: string[];
}

interface Walk {
  /** Folders (and linked folders) that could not be read and why, not counting ones that vanished meanwhile. */
  failed: { dir: string; code: string }[];
  /** Given up: no read answered within stallMs. */
  stalled: boolean;
  /** Settles once every read of the walk has answered: never, on a share that stopped answering for good. */
  settled: Promise<void>;
}

/** Whether one of two paths is the other or lies inside it. */
const nested = (a: string, b: string) => {
  const under = (x: string, y: string) => x.startsWith(y.endsWith(path.sep) ? y : y + path.sep);
  return a === b || under(a, b) || under(b, a);
};

const codeOf = (e: unknown) => (e as NodeJS.ErrnoException).code ?? 'UNKNOWN';

/**
 * Whether a name is that of a file a library holds (video, audio, image, subtitle, NFO). A link so named is taken for
 * a file without asking where it leads: debrid and rclone libraries are folders of thousands of such links, and asking
 * made each poll stat every file in them, which plain folders never cost.
 */
const fileName = (name: string) => {
  const e = ext(name);
  return VIDEO_EXT.has(e) || AUDIO_EXT.has(e) || IMAGE_EXT.has(e) || SUB_EXT.has(e) || e === 'nfo';
};

/**
 * Walk the folders below `root` (NAS metadata / recycle folders left out) without blocking the event loop: folders
 * are read asynchronously, a few at once (one after another takes several times as long as a sync walk), with a
 * turn for other work every YIELD_EVERY folders. `visit` decides per folder: read its subfolders, skip them, or stop.
 * Symlinked folders are followed, as the scanner follows them, under the link's own path (links named like media files
 * are taken for files).
 */
async function walkFolders(root: string, visit: (dir: string, entries?: fs.Dirent[]) => WalkStep | Promise<WalkStep>, opts: WalkOpts = {}): Promise<Walk> {
  const stack: Folder[] = [{ dir: root, links: [] }];
  const failed: Walk['failed'] = [];
  let realRoot: Promise<string> | null = null;
  let n = 0;
  let busy = 0;
  let stopped = false;
  let stalled = false;
  let lastRead = Date.now();
  let idle: (() => void)[] = [];
  const wake = () => {
    const waiting = idle;
    idle = [];
    for (const w of waiting) w();
  };
  // Each answer counts as the share answering, not only a whole folder: a folder of many links on a slow mount (each
  // asked where it leads) is still being read, not a share that stopped.
  const answered = <T>(p: Promise<T>) => p.finally(() => void (lastRead = Date.now()));
  // Links are asked about LINK_CONCURRENCY at a time for the whole walk. On a share that stops answering every call in
  // flight holds a libuv thread until it answers: per folder, 8 folders of links left 32 of the pool's 64 waiting, and
  // two such shares would leave nothing on the server able to read a file.
  let linkSlots = LINK_CONCURRENCY;
  const slotWaits: (() => void)[] = [];
  // A linked folder is followed to its real path, unless that leads back into the tree or into a linked folder this
  // branch already went through: a loop, or folders the walk reaches anyway.
  const linked = async (link: string, f: Folder): Promise<string | null> => {
    try {
      if (!(await answered(fs.promises.stat(link))).isDirectory()) return null;
      const real = await answered(fs.promises.realpath(link));
      realRoot ??= fs.promises.realpath(root).catch(() => path.resolve(root));
      return [await realRoot, ...(opts.stops ?? []), ...f.links].some((r) => nested(real, r)) ? null : real;
    } catch (e) {
      const code = codeOf(e);
      if (code !== 'ENOENT') failed.push({ dir: link, code }); // a link to nothing is no folder
      return null;
    }
  };
  const worker = async () => {
    while (!stopped) {
      const f = stack.pop();
      if (!f) {
        if (!busy) return;
        // Other workers are still reading folders that may add more: wait for one of them to finish. Waiting a turn
        // at a time instead kept a CPU core busy for as long as a slow share took to answer.
        await new Promise<void>((r) => idle.push(r));
        continue;
      }
      busy++;
      try {
        if (++n % YIELD_EVERY === 0) await nextTurn();
        const entries = opts.entries ? await fs.promises.readdir(f.dir, { withFileTypes: true }) : undefined;
        if (stopped) return;
        const step = await visit(f.dir, entries);
        if (step === 'stop') stopped = true;
        if (step !== 'descend' || stopped) continue;
        const links: string[] = [];
        for (const e of entries ?? (await fs.promises.readdir(f.dir, { withFileTypes: true }))) {
          if (IGNORED_DIRS.test(e.name)) continue;
          const child = path.join(f.dir, e.name);
          if (e.isDirectory()) stack.push({ dir: child, links: f.links });
          else if (e.isSymbolicLink() && !fileName(e.name)) links.push(child);
        }
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(LINK_CONCURRENCY, links.length) }, async () => {
          while (next < links.length && !stopped) {
            if (!linkSlots) {
              await new Promise<void>((r) => slotWaits.push(r));
              continue;
            }
            linkSlots--;
            const child = links[next++];
            try {
              const real = await linked(child, f);
              if (real) stack.push({ dir: child, links: [...f.links, real] });
            } finally {
              linkSlots++;
              // Every waiter looks again: one woken alone whose folder has no links left would leave the others waiting.
              for (const w of slotWaits.splice(0)) w();
            }
          }
        }));
      } catch (e) {
        // Unreadable; a folder that vanished meanwhile is just gone.
        const code = codeOf(e);
        if (code !== 'ENOENT') failed.push({ dir: f.dir, code });
      } finally {
        busy--;
        lastRead = Date.now();
        // Wake the waiting workers: for the folders just found, or to finish if this was the last one.
        wake();
      }
    }
  };
  let timer: NodeJS.Timeout | undefined;
  const settled = Promise.all(Array.from({ length: WALK_CONCURRENCY }, worker)).then(() => clearTimeout(timer));
  const stallMs = opts.stallMs;
  if (stallMs) {
    // Not a limit on the whole walk (a big share takes minutes): on no read answering for stallMs.
    const gaveUp = new Promise<void>((resolve) => {
      const check = () => {
        const quiet = Date.now() - lastRead;
        if (busy && quiet >= stallMs) {
          stalled = stopped = true;
          wake();
          resolve();
        } else timer = setTimeout(check, busy ? stallMs - quiet : stallMs);
      };
      timer = setTimeout(check, stallMs);
    });
    await Promise.race([settled, gaveUp]);
    clearTimeout(timer);
  } else await settled;
  return { failed, stalled, settled };
}
type WalkStep = 'descend' | 'skip' | 'stop';
