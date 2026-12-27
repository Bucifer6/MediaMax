import crypto from 'node:crypto';
import path from 'node:path';
import type { ArrInstance, ArrKind, ArrPathMapping, ArrWebhookInfo, ArrWebhookStatus } from '@mediamax/shared';
import { db } from '../../db.js';
import { getKv, getSettings, setKv } from '../settings.js';
import { isScanning, scanLibrary, type ScanOptions } from '../scanner.js';
import { checkAvailability } from '../requests.js';
import { logActivity } from '../activity.js';
import { parseJson, trimTrailing, trimTrailingSlashes } from '../../util/misc.js';
import { logger } from '../../util/log.js';
import { badRequest, notFound } from '../../util/errors.js';
import { ARR_LABEL, allInstances, arrFetch, invalidate } from './client.js';

const log = logger('arr-webhook');

/* ------------------------------- token ------------------------------ */

const TOKEN_KEY = 'arrWebhookToken';

export function webhookToken(): string {
  let t = getKv<string | null>(TOKEN_KEY, null);
  if (!t) {
    t = crypto.randomBytes(24).toString('base64url');
    setKv(TOKEN_KEY, t);
  }
  return t;
}

export function regenerateWebhookToken(): string {
  setKv(TOKEN_KEY, crypto.randomBytes(24).toString('base64url'));
  return webhookToken();
}

/** Constant-time comparison (hashing first makes both sides the same length). */
export function tokenMatches(given: string): boolean {
  const a = crypto.createHash('sha256').update(String(given ?? '')).digest();
  const b = crypto.createHash('sha256').update(webhookToken()).digest();
  return crypto.timingSafeEqual(a, b);
}

export function webhookInfo(): ArrWebhookInfo {
  const token = webhookToken();
  const p = `/api/v1/arr/webhook/${token}`;
  const pub = trimTrailingSlashes(getSettings().publicUrl ?? '') || null;
  return { path: p, url: pub ? pub + p : null, token };
}

/* ------------------------------ payloads ---------------------------- */

const SCAN_EVENTS = new Set([
  'Download', 'Rename', 'Retag', 'TrackRetag', 'BookFileRetag', 'ImportComplete',
  'MovieDelete', 'MovieFileDelete', 'SeriesDelete', 'EpisodeFileDelete', 'SeriesAdd',
  'ArtistDelete', 'AlbumDelete', 'TrackFileDelete', 'AuthorDelete', 'BookDelete', 'BookFileDelete',
]);
const HEALTH_EVENTS = new Set(['Health', 'HealthRestored', 'ApplicationUpdate', 'ManualInteractionRequired']);

/** Which *arr sent this payload. */
export function payloadKind(p: any): Exclude<ArrKind, 'bazarr'> | null {
  if (p?.movie || p?.remoteMovie || p?.movieFile) return 'radarr';
  if (p?.series || p?.episodes || p?.episodeFile) return 'sonarr';
  if (p?.artist || p?.albums || p?.album || p?.trackFiles) return 'lidarr';
  if (p?.author || p?.book || p?.books || p?.bookFiles) return 'readarr';
  return null;
}

const isAbs = (p: unknown): p is string => typeof p === 'string' && (p.startsWith('/') || /^[a-z]:[\\/]/i.test(p) || p.startsWith('\\\\'));
const dirOf = (p: string) => (p.includes('\\') && !p.includes('/') ? p.replace(/\\[^\\]*$/, '') : path.posix.dirname(p));
const join = (a: string, b: string) => (a.includes('\\') && !a.includes('/') ? `${trimTrailing(a, '\\')}\\${b}` : path.posix.join(a, b));
/** A payload field as a list. The delete events send `deletedFiles` as a flag (were the files deleted too?), upgrades as a list. */
const listOf = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/**
 * The folders an event touched, as the *arr sees them: the title's folder (movie/series/artist/author),
 * plus the folders of any files it lists (a file's own folder catches season folders and album folders).
 */
export function affectedPaths(p: any): string[] {
  const out = new Set<string>();
  const add = (v: unknown) => isAbs(v) && out.add(trimTrailing(String(v), '\\/'));
  const addFile = (file: any, folder?: string) => {
    if (!file) return;
    if (isAbs(file.path)) add(dirOf(file.path));
    else if (folder && file.relativePath) add(dirOf(join(folder, file.relativePath)));
  };
  // Radarr
  add(p?.movie?.folderPath);
  addFile(p?.movieFile, p?.movie?.folderPath);
  for (const f of listOf(p?.deletedFiles)) addFile(f, p?.movie?.folderPath ?? p?.series?.path);
  // Sonarr
  add(p?.series?.path);
  addFile(p?.episodeFile, p?.series?.path);
  for (const f of listOf(p?.episodeFiles)) addFile(f, p?.series?.path);
  for (const r of listOf(p?.renamedEpisodeFiles)) addFile(r, p?.series?.path);
  for (const r of listOf(p?.renamedMovieFiles)) addFile(r, p?.movie?.folderPath);
  // Lidarr
  add(p?.artist?.path);
  for (const f of listOf(p?.trackFiles)) addFile(f, p?.artist?.path);
  if (p?.trackFile) addFile(p.trackFile, p?.artist?.path);
  // Readarr
  add(p?.author?.path);
  add(p?.book?.path);
  for (const f of listOf(p?.bookFiles)) addFile(f, p?.author?.path);
  if (p?.bookFile) addFile(p.bookFile, p?.author?.path);
  return [...out];
}

/** Translate an *arr path with the first matching mapping (longest remote prefix wins). */
export function mapPath(p: string, mappings: ArrPathMapping[]): string {
  const norm = (s: string) => trimTrailingSlashes(s.replace(/\\/g, '/'));
  const winLike = (s: string) => s.includes('\\') || /^[a-z]:/i.test(s);
  const src = norm(p);
  const sorted = [...mappings].sort((a, b) => b.remotePath.length - a.remotePath.length);
  for (const m of sorted) {
    const remote = norm(m.remotePath);
    if (!remote) continue;
    const ci = winLike(m.remotePath) || winLike(p);
    const a = ci ? src.toLowerCase() : src;
    const b = ci ? remote.toLowerCase() : remote;
    if (a === b || a.startsWith(b + '/')) return norm(m.localPath) + src.slice(remote.length);
  }
  return winLike(p) ? src : trimTrailingSlashes(p);
}

/** Libraries that contain a path (or that live inside it, e.g. a deleted root). */
function librariesForPath(p: string): { id: string; name: string }[] {
  const target = path.resolve(p);
  return db.all('SELECT id, name, type, paths FROM libraries').filter((l) => {
    if (String(l.type).startsWith('iptv-') || l.type === 'podcasts') return false;
    return parseJson<string[]>(l.paths, []).some((root) => {
      const r = path.resolve(root);
      return target === r || target.startsWith(r + path.sep) || r.startsWith(target + path.sep);
    });
  }).map((l) => ({ id: l.id, name: l.name }));
}

/** The configured instance that sent a payload (by instanceName / applicationUrl), else all of that kind. */
function sendersOf(kind: ArrKind | null, p: any): ArrInstance[] {
  const list = allInstances().filter((i) => !kind || i.kind === kind);
  const name = String(p?.instanceName ?? '').toLowerCase();
  const app = trimTrailingSlashes(String(p?.applicationUrl ?? '')).toLowerCase();
  const exact = list.filter((i) => (name && i.name.toLowerCase() === name) || (app && i.url.toLowerCase() === app));
  return exact.length ? exact : list;
}

/* ----------------------------- debounce ----------------------------- */

let debounceMs = 10_000;
let scanFn: (libId: string, opts: ScanOptions) => Promise<unknown> = (id, opts) => scanLibrary(id, opts);
/** Per library: why it is to be scanned, and the folders to look at (null: the whole library). */
const pending = new Map<string, { timer: NodeJS.Timeout; reasons: Set<string>; paths: Set<string> | null }>();
let lastRun: Promise<void> = Promise.resolve();

/** Tests: shorten the debounce window and observe scans. */
export function _configure(opts: { debounceMs?: number; scan?: (libId: string, opts: ScanOptions) => Promise<void> }) {
  if (opts.debounceMs !== undefined) debounceMs = opts.debounceMs;
  if (opts.scan) scanFn = opts.scan;
}
/** Tests: resolves once every scheduled scan has run. */
export async function _flush() {
  while (pending.size) await new Promise((r) => setTimeout(r, Math.max(5, debounceMs)));
  await lastRun;
}

/**
 * Queue a rescan of one library; bursts within the window collapse into a single scan. Like Emby's "media updated"
 * hook, only the folders the event touched are walked (`paths`, see ScanOptions.paths); no paths means the whole library.
 */
function scheduleScan(libId: string, reason: string, paths: string[] = []) {
  const cur = pending.get(libId);
  if (cur) {
    cur.reasons.add(reason);
    if (!paths.length) cur.paths = null;
    else if (cur.paths) for (const p of paths) cur.paths.add(p);
    return;
  }
  const entry = { reasons: new Set([reason]), paths: paths.length ? new Set(paths) : null, timer: setTimeout(() => void run(libId), debounceMs) };
  entry.timer.unref?.();
  pending.set(libId, entry);
}

async function run(libId: string) {
  const entry = pending.get(libId);
  pending.delete(libId);
  const job = (async () => {
    const lib = db.get<{ name: string }>('SELECT name FROM libraries WHERE id = ?', libId);
    if (!lib) return;
    try {
      // scanLibrary() joins a scan that's already running, which may have walked the folder before the
      // import landed; scan again afterwards so the new files are seen.
      const opts: ScanOptions = entry?.paths ? { paths: [...entry.paths] } : {};
      if (isScanning(libId)) await scanFn(libId, opts).catch(() => undefined);
      await scanFn(libId, opts);
      const reasons = [...(entry?.reasons ?? [])];
      log.info(`Rescanned "${lib.name}" after ${reasons.join(', ')}`);
      const n = checkAvailability();
      if (n) log.info(`${n} request(s) are now available`);
    } catch (e) {
      log.warn(`Rescan of "${lib.name}" after an *arr event failed: ${(e as Error).message}`);
    }
  })();
  lastRun = lastRun.then(() => job);
  await job;
}

/* ------------------------------ handler ----------------------------- */

export interface WebhookResult {
  ok: true;
  event: string;
  kind: ArrKind | null;
  libraries: string[];
  paths: string[];
}

export function handleWebhook(p: any): WebhookResult {
  const event = String(p?.eventType ?? 'Unknown');
  const kind = payloadKind(p);
  const app = kind ? ARR_LABEL[kind] : 'An *arr app';
  const senders = sendersOf(kind, p);
  const from = p?.instanceName ? `${app} (${p.instanceName})` : app;
  const title = p?.movie?.title ?? p?.series?.title ?? p?.artist?.name ?? p?.artist?.artistName ?? p?.author?.name ?? p?.author?.authorName ?? p?.book?.title ?? null;
  const result: WebhookResult = { ok: true, event, kind, libraries: [], paths: [] };

  if (event === 'Test') {
    logActivity('arr.webhook', `${from} webhook test received`);
    return result;
  }
  if (event === 'Grab') {
    invalidate('queue:');
    logActivity('arr.webhook', `${from} grabbed ${title ?? 'a release'}${p?.release?.quality ? ` (${p.release.quality})` : ''}`);
    return result;
  }
  if (HEALTH_EVENTS.has(event)) {
    invalidate('health:');
    logActivity('arr.webhook', `${from}: ${p?.message ?? event}`, { severity: event === 'Health' ? 'warning' : 'info' });
    return result;
  }
  if (!SCAN_EVENTS.has(event)) {
    log.debug(`Ignoring ${event} from ${from}`);
    return result;
  }

  invalidate('queue:');
  invalidate('wanted:');
  invalidate('calendar');
  const mappings = senders.flatMap((s) => s.pathMappings ?? []);
  const local = [...new Set(affectedPaths(p).map((x) => mapPath(x, mappings)))];
  result.paths = local;
  const libs = new Map<string, string>();
  const libPaths = new Map<string, string[]>();
  for (const lp of local) for (const l of librariesForPath(lp)) {
    libs.set(l.id, l.name);
    libPaths.set(l.id, [...(libPaths.get(l.id) ?? []), lp]);
  }
  const verb = event === 'Download' ? (p?.isUpgrade ? 'upgraded' : 'imported') : event === 'Rename' ? 'renamed' : /Delete/.test(event) ? 'deleted' : event.toLowerCase();
  if (!libs.size) {
    logActivity('arr.webhook', `${from} ${verb} ${title ?? 'something'}, but no library contains ${local[0] ?? 'its folder'}${local.length ? ' (add a path mapping if the *arr sees a different path)' : ''}`, { severity: 'warning' });
    return result;
  }
  for (const [id] of libs) scheduleScan(id, `${event} of ${title ?? 'a title'}`, libPaths.get(id));
  result.libraries = [...libs.values()];
  logActivity('arr.webhook', `${from} ${verb} ${title ?? 'a title'}; rescanning ${[...libs.values()].join(', ')}`);
  return result;
}

/* ------------------- connect: set the webhook up in the *arr ------------------- */

/** The *arr apps that can call the webhook (Bazarr has no Connect settings). */
export const WEBHOOK_KINDS: readonly ArrKind[] = ['radarr', 'sonarr', 'lidarr', 'readarr'];
const VIBE_HOOK = /\/arr\/webhook\/[^/?#]+\/?$/;

const urlField = (n: any): string | null => {
  const v = (Array.isArray(n?.fields) ? n.fields : []).find((f: any) => f?.name === 'url')?.value;
  return typeof v === 'string' ? v : null;
};
/** Webhook connections in an *arr that point at a Vibe server (any token). */
const vibeHooks = (list: unknown): any[] =>
  (Array.isArray(list) ? list : []).filter((n) => n?.implementation === 'Webhook' && VIBE_HOOK.test(urlField(n) ?? ''));
const isCurrent = (n: any, token: string) => trimTrailingSlashes(urlField(n) ?? '').endsWith(`/arr/webhook/${token}`);
/** The import trigger: "On File Import" (Radarr/Sonarr) or "On Release Import" (Lidarr/Readarr). */
const importsOn = (n: any) => (n?.onDownload ?? n?.onReleaseImport) !== false;

function hookState(list: unknown, token: string): Pick<ArrWebhookStatus, 'state' | 'message'> {
  const ours = vibeHooks(list);
  const current = ours.find((n) => isCurrent(n, token));
  if (current && importsOn(current)) return { state: 'connected', message: null };
  if (current) return { state: 'outdated', message: 'The import trigger is turned off' };
  if (ours.length) return { state: 'outdated', message: 'It still uses an old webhook URL' };
  return { state: 'missing', message: null };
}

const canConnect = (i: ArrInstance) => WEBHOOK_KINDS.includes(i.kind) && !!i.url && !!i.apiKey;

/** For each Radarr/Sonarr/Lidarr/Readarr instance: is Vibe's webhook set up in it? */
export async function webhookStatus(): Promise<ArrWebhookStatus[]> {
  const token = webhookToken();
  return Promise.all(allInstances().filter(canConnect).map(async (i): Promise<ArrWebhookStatus> => {
    const base = { id: i.id, name: i.name || ARR_LABEL[i.kind], kind: i.kind };
    try {
      return { ...base, ...hookState(await arrFetch(i, '/notification', { timeoutMs: 10000 }), token) };
    } catch (e) {
      return { ...base, state: 'error', message: (e as Error).message };
    }
  }));
}

/**
 * Add Vibe's webhook to an *arr's Settings → Connect (or fix the one there), with every trigger it offers turned on, so
 * imports, upgrades, renames and deletes rescan the matching library folders at once. `url` is the webhook URL as the
 * *arr must call it (the browser's address or the public URL); the *arr tests it before saving, so a URL it cannot
 * reach is reported rather than saved.
 */
export async function connectWebhook(instanceId: string, url: string): Promise<ArrWebhookStatus> {
  const inst = allInstances().find((i) => i.id === instanceId);
  if (!inst) throw notFound('*arr instance not found (save the settings first)');
  if (!WEBHOOK_KINDS.includes(inst.kind)) throw badRequest(`${ARR_LABEL[inst.kind]} has no webhook connections`);
  if (!inst.url || !inst.apiKey) throw badRequest('Set the address and API key first');
  const target = String(url ?? '').trim();
  const { path: hookPath, token } = webhookInfo();
  if (!/^https?:\/\/[^/]/i.test(target) || !trimTrailingSlashes(target).endsWith(hookPath)) throw badRequest('url must be this server\'s webhook URL');

  const list = await arrFetch<any[]>(inst, '/notification');
  const ours = vibeHooks(list);
  const existing = ours.find((n) => isCurrent(n, token)) ?? ours[0] ?? null;
  const template = existing ?? (await arrFetch<any[]>(inst, '/notification/schema')).find?.((n: any) => n?.implementation === 'Webhook');
  if (!template) throw badRequest(`This ${ARR_LABEL[inst.kind]} has no Webhook connection type`);

  const { presets: _presets, ...body } = template;
  body.name = existing?.name || 'Vibe';
  // Every trigger the app offers: imports and upgrades scan, deletes and renames clean up, the rest feed the dashboard.
  for (const k of Object.keys(template)) {
    const m = /^supportsOn(.+)$/.exec(k);
    if (m && template[k] === true) body[`on${m[1]}`] = true;
  }
  const fields: any[] = Array.isArray(template.fields) ? template.fields.map((f: any) => ({ ...f })) : [];
  const set = (name: string, value: unknown) => {
    const f = fields.find((x) => x?.name === name);
    if (f) f.value = value;
    else fields.push({ name, value });
  };
  set('url', target);
  set('method', 1); // POST
  body.fields = fields;

  if (existing) await arrFetch(inst, `/notification/${existing.id}`, { method: 'PUT', body: JSON.stringify({ ...body, id: existing.id }) });
  else await arrFetch(inst, '/notification', { method: 'POST', body: JSON.stringify({ ...body, id: 0 }) });
  const app = ARR_LABEL[inst.kind];
  logActivity('arr.webhook', `${existing ? 'Updated' : 'Added'} the Vibe webhook in ${app}${inst.name && inst.name !== app ? ` (${inst.name})` : ''}`);
  return { id: inst.id, name: inst.name || app, kind: inst.kind, state: 'connected', message: null };
}
