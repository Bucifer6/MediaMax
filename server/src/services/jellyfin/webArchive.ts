/**
 * Jellyfin's website (the files behind /jellyfin/web/) is not shipped with Vibe. When an admin turns Jellyfin apps on,
 * the server downloads Jellyfin's pinned 12.4 portable archive (or takes an offline copy the admin gives it), hashes the
 * whole stream with SHA-512 and keeps only `jellyfin/jellyfin-web/` regular files under `<data>/jellyfin-web/<version>/`.
 * Files go into a temporary folder that is moved into place only after the hash matches, so nothing half-written or
 * unchecked is ever served.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { pipeline, Readable, Transform, Writable } from 'node:stream';
import type { JellyfinWebState } from '@mediamax/shared';
import { config } from '../../config.js';
import { HttpError } from '../../util/errors.js';
import { logger } from '../../util/log.js';
import { renameWithRetry } from '../../util/renameRetry.js';
import { logActivity } from '../activity.js';
import { extractTar } from '../stems.js';

const log = logger('jellyfin-web');

export const JF_WEB_VERSION = '12.4.0';
const JF_WEB_URL = 'https://repo.jellyfin.org/files/server/portable/stable/v12.4/any/jellyfin_12.4.tar.gz';
/** SHA-512 (hex) of the whole archive above. */
const JF_WEB_SHA512 = '6306db1701fb81cde94e767514e9159c71162372578dabf85726b5280cc86fc596ca4b9fcbbd5ebe949b35b0494986e0f9f56681819b3c4834659eb72f068784';
const MAX_BYTES = 400 * 1024 * 1024;
const MAX_WRITTEN = 128 * 1024 * 1024;
const MAX_ENTRIES = 5000;
const PREFIX = 'jellyfin/jellyfin-web/';

const MSG_LARGER = `Larger than Jellyfin's ${JF_WEB_VERSION} archive`;
const MSG_NOT = `Not Jellyfin's ${JF_WEB_VERSION} archive (jellyfin_12.4.tar.gz), or it is damaged`;

export const jellyfinWebRoot = (dataDir = config.dataDir) => path.join(dataDir, 'jellyfin-web');
/** The one place an offline copy is read from on the server: `<data>/jellyfin_12.4.tar.gz` (admins never type a path). */
export const offlineCopyPath = (dataDir = config.dataDir) => path.join(dataDir, 'jellyfin_12.4.tar.gz');

/** A tar entry name under `jellyfin/jellyfin-web/` as a safe relative path, or null for anything else or unsafe. */
export function webEntryPath(name: string): string | null {
  const n = name.startsWith('./') ? name.slice(2) : name;
  if (!n.startsWith(PREFIX)) return null;
  const rel = n.slice(PREFIX.length);
  if (!rel) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\\:\u0000-\u001f\u007f]/.test(rel)) return null;
  for (const seg of rel.split('/')) if (seg === '' || seg === '.' || seg === '..') return null;
  return rel;
}

export interface JellyfinWeb {
  dir: string;
  /** Where the admin puts an offline copy for "Use this file" (`offlineCopyPath` of this runtime's data folder). */
  offlinePath: string;
  status(): JellyfinWebState;
  readyDir(): string | null;
  busy(): boolean;
  ensure(): Promise<void>;
  installFrom(source: Readable, from: 'upload' | 'file'): Promise<void>;
}

type Source = 'download' | 'upload' | 'file';

const isComplete = (d: string) => ['.complete', 'index.html', 'main.jellyfin.bundle.js'].every((f) => fs.existsSync(path.join(d, f)));
const versionParts = (v: string) => v.split('.').map(Number);
function compareVersions(a: string, b: string): number {
  const x = versionParts(a);
  const y = versionParts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

export function createJellyfinWeb(
  opts: { dataDir?: string; fetchImpl?: typeof fetch; url?: string; sha512?: string; maxBytes?: number; maxWritten?: number; maxEntries?: number } = {},
): JellyfinWeb {
  const root = jellyfinWebRoot(opts.dataDir);
  const dir = path.join(root, JF_WEB_VERSION);
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const url = opts.url ?? JF_WEB_URL;
  const expected = (opts.sha512 ?? JF_WEB_SHA512).toLowerCase();
  const maxBytes = opts.maxBytes ?? MAX_BYTES;
  const maxWritten = opts.maxWritten ?? MAX_WRITTEN;
  const maxEntries = opts.maxEntries ?? MAX_ENTRIES;

  let current: Promise<void> | null = null;
  let runningSource: Source | null = null;
  let lastSource: Source | null = null;
  let received = 0;
  let total = 0;
  let error: string | null = null;
  let cache: string | null | undefined;

  function readyDir(): string | null {
    if (cache !== undefined) return cache;
    let found: string | null = null;
    if (isComplete(dir)) found = dir;
    else {
      let best: string | null = null;
      let names: string[] = [];
      try {
        names = fs.readdirSync(root);
      } catch {
        /* no folder yet */
      }
      for (const n of names) {
        if (!/^\d+(\.\d+)*$/.test(n) || !isComplete(path.join(root, n))) continue;
        if (best === null || compareVersions(n, best) > 0) best = n;
      }
      found = best ? path.join(root, best) : null;
    }
    return (cache = found);
  }

  function completeSource(): Source | null {
    const d = readyDir();
    if (!d) return null;
    try {
      const s = JSON.parse(fs.readFileSync(path.join(d, '.complete'), 'utf8')).source;
      return s === 'download' || s === 'upload' || s === 'file' ? s : null;
    } catch {
      return null;
    }
  }

  /** Checks and installs the archive bytes of `source`; every failure is an Error whose message is shown to the admin. */
  async function install(source: Readable, from: Source): Promise<void> {
    const tmp = `${dir}.tmp-${process.pid}-${Date.now()}`;
    let failure: Error | null = null;
    let open: Writable | null = null;
    const writers: Promise<void>[] = [];
    let gunzip: zlib.Gunzip | null = null;
    const fail = (e: Error) => {
      failure ??= e;
      gunzip?.destroy(failure);
      // extractTar may be waiting for 'drain' of the file being written: wake it so it sees the broken stream.
      open?.emit('drain');
      open?.destroy();
    };
    const closeOpen = () => {
      open?.end();
      open = null;
    };
    try {
      await fs.promises.mkdir(tmp, { recursive: true });
      const hash = crypto.createHash('sha512');
      const counter = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          received += chunk.length;
          if (received > maxBytes) {
            const e = new Error(MSG_LARGER);
            failure ??= e;
            return cb(e);
          }
          hash.update(chunk);
          cb(null, chunk);
        },
      });
      gunzip = zlib.createGunzip();
      const gz = gunzip;
      // The source may already have failed while we waited (its 'error' event is gone), so look at `errored` too.
      if (source.errored) failure = new Error(`Download failed: ${source.errored.message}`);
      source.on('error', (e) => {
        failure ??= new Error(`Download failed: ${e.message}`);
      });
      gz.on('error', () => {
        failure ??= new Error(MSG_NOT);
      });
      const piped = new Promise<void>((resolve) => pipeline(source, counter, gz, () => resolve()));
      let kept = 0;
      let written = 0;
      await extractTar(gz as unknown as AsyncIterable<Buffer>, (name) => {
        closeOpen();
        const rel = webEntryPath(name);
        if (!rel) return null;
        if (++kept > maxEntries) {
          fail(new Error(MSG_NOT));
          return null;
        }
        const target = path.resolve(tmp, rel);
        if (!target.startsWith(tmp + path.sep)) return null;
        fs.mkdirSync(path.dirname(target), { recursive: true });
        const file = fs.createWriteStream(target);
        const out: Writable = new Writable({
          write(chunk: Buffer, _enc, cb) {
            written += chunk.length;
            if (written > maxWritten) return cb(new Error(MSG_NOT));
            file.write(chunk, cb);
          },
          final(cb) {
            file.end(cb);
          },
          destroy(err, cb) {
            file.destroy();
            cb(err);
          },
        });
        out.on('error', (e) => {
          if (e.message === MSG_NOT) fail(e);
          else fail(new Error(`Could not write Jellyfin's website: ${e.message}`));
        });
        file.on('error', (e) => out.destroy(e));
        writers.push(new Promise<void>((resolve) => out.once('close', () => resolve())));
        open = out;
        return out;
      });
      closeOpen();
      await Promise.all(writers);
      await piped;
      if (failure) throw failure;
      if (hash.digest('hex') !== expected) throw new Error(MSG_NOT);
      if (!fs.existsSync(path.join(tmp, 'index.html')) || !fs.existsSync(path.join(tmp, 'main.jellyfin.bundle.js'))) throw new Error(MSG_NOT);
      fs.writeFileSync(path.join(tmp, '.complete'), JSON.stringify({ version: JF_WEB_VERSION, sha512: expected, source: from, at: Date.now() }));
      await fs.promises.rm(dir, { recursive: true, force: true });
      await renameWithRetry(tmp, dir);
      for (const n of fs.readdirSync(root)) if (n !== JF_WEB_VERSION) await fs.promises.rm(path.join(root, n), { recursive: true, force: true }).catch(() => {});
    } catch (e) {
      (open as Writable | null)?.destroy();
      open = null;
      (source as Readable).destroy();
      await Promise.allSettled(writers);
      await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => {});
      throw failure ?? (e instanceof Error ? e : new Error(MSG_NOT));
    }
  }

  /** Runs one install; bookkeeping is set up synchronously so status() shows "downloading" at once. */
  function start(from: Source, getSource: () => Promise<Readable>): Promise<void> {
    received = 0;
    total = 0;
    error = null;
    runningSource = from;
    const p = (async () => {
      let source: Readable;
      try {
        source = await getSource();
      } catch (e) {
        throw e instanceof Error ? e : new Error(String(e));
      }
      await install(source, from);
    })()
      .then(() => {
        lastSource = from;
        if (from === 'download') {
          try {
            logActivity('settings', `Jellyfin website downloaded (${JF_WEB_VERSION})`);
          } catch {
            /* logging must not fail an install */
          }
          log.info(`Jellyfin website ${JF_WEB_VERSION} downloaded`);
        }
      })
      .catch((e: Error) => {
        error = e.message;
        if (from === 'download') {
          log.warn(`Jellyfin website download failed: ${e.message}`);
          try {
            logActivity('settings', `Jellyfin website download failed: ${e.message}`, { severity: 'warning' });
          } catch {
            /* ignore */
          }
        }
        throw e;
      })
      .finally(() => {
        current = null;
        runningSource = null;
        cache = undefined;
      });
    current = p;
    p.catch(() => {});
    return p;
  }

  async function fetchSource(): Promise<Readable> {
    let res: Response;
    try {
      res = await fetchImpl(url, { redirect: 'follow' });
    } catch (e) {
      throw new Error(`Download failed: ${(e as Error).message}`);
    }
    if (!res.ok || !res.body) {
      void res.body?.cancel().catch(() => {});
      throw new Error(`Download failed (HTTP ${res.status})`);
    }
    total = Number(res.headers.get('content-length')) || 0;
    if (total > maxBytes) {
      void res.body.cancel().catch(() => {});
      throw new Error(MSG_LARGER);
    }
    const source = Readable.fromWeb(res.body as never);
    source.on('error', () => {}); // install() reads `errored`; an error before it attaches must not be uncaught
    return source;
  }

  return {
    dir,
    offlinePath: offlineCopyPath(opts.dataDir),
    readyDir,
    busy: () => current !== null,
    status(): JellyfinWebState {
      const installed = readyDir();
      const state = current ? 'downloading' : isComplete(dir) ? 'ready' : error ? 'error' : 'idle';
      return {
        state,
        received,
        total,
        error,
        version: JF_WEB_VERSION,
        installedVersion: installed ? path.basename(installed) : null,
        source: current ? runningSource : lastSource ?? completeSource(),
      };
    },
    ensure(): Promise<void> {
      if (isComplete(dir)) return Promise.resolve();
      return current ?? start('download', fetchSource);
    },
    installFrom(source: Readable, from: 'upload' | 'file'): Promise<void> {
      if (current) {
        source.destroy();
        return Promise.reject(new HttpError(409, 'The Jellyfin website is already being installed', 'busy'));
      }
      return start(from, async () => source);
    },
  };
}

let instance: JellyfinWeb | null = null;
export const jellyfinWeb = (): JellyfinWeb => (instance ??= createJellyfinWeb({ url: process.env.MEDIAMAX_JELLYFIN_WEB_URL || JF_WEB_URL }));
/** Tests only: replaces the singleton. */
export const _setJellyfinWeb = (rt: JellyfinWeb | null) => {
  instance = rt;
};
