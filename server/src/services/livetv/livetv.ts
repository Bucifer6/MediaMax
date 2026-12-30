import { USER_AGENT } from '../../util/userAgent.js';
import { clientLabel } from '../../util/clientLabel.js';
import type {
  Channel, ChannelCategory, ChannelQuery, CreateLiveSourceRequest, GuideResponse, HomeRow, LiveDecodeCapabilities, LivePlayRequest, LiveSource, Paged,
  PlaybackInfo, Program, TestSourceResponse, UpdateLiveSourceRequest, User, XtreamAccountInfo,
} from '@mediamax/shared';
import { db, type Row } from '../../db.js';
import { newId, stableId } from '../../util/ids.js';
import { HttpError, badRequest, forbidden, notFound } from '../../util/errors.js';
import { keptSecret } from '../../util/secrets.js';
import { nowIso, parseJson, sortTitle, toInt, isSafeRemoteUrl, sleep, trimTrailingSlashes } from '../../util/misc.js';
import { logger } from '../../util/log.js';
import { registerRemoteImage, imageUrl } from '../images.js';
import { isPrivateAddress, textLimited } from '../../util/net.js';
import net from 'node:net';
import { getBranding } from '../branding.js';
import { getSettings } from '../settings.js';
import { events, bus } from '../events.js';
import { logActivity } from '../activity.js';
import { homeHooks } from '../items.js';
import { TranscodeJob, type InputFailure } from '../transcoder.js';
import { countEncoders, freesPlace, roomHere, takesOver } from '../conversionLimit.js';
import { assertCanStartSession, encoderLoad, getSession, leftBehind, reclaimWarmTranscodes, registerSession, replacedSessionIds, wasPlaying, type PlaySession } from '../playback.js';
import { liveDetails, type ClientHints } from '../sessionDetails.js';
import { isLocalAddress } from '../dlna.js';
import { bitrateCaps, streamingSettings } from '../abr.js';
import type { AuthContext } from '../auth.js';
import * as xt from './xtream.js';
import { parseM3u, m3uCatchupUrl } from './m3u.js';
import * as epg from './epg/epg.js';
import * as tuners from './tuners/index.js';
import { Readable } from 'node:stream';

const log = logger('livetv');
/** Largest M3U playlist that is read. */
const MAX_PLAYLIST_BYTES = 256 * 1024 * 1024;

/* ------------------------------ mapping ----------------------------- */

function toSource(r: Row): LiveSource {
  const tuner = tuners.isTunerType(r.type);
  const device = tuner ? parseJson<(LiveSource['deviceInfo'] & { tunerCount?: number | null }) | null>(r.account_info, null) : null;
  return {
    id: r.id, name: r.name, type: r.type, url: r.url, username: r.username ?? null, password: r.password ? '••••••••' : null,
    epgUrl: r.epg_url ?? null, enabled: !!r.enabled, proxyStreams: !!r.proxy_streams, importVod: !!r.import_vod, importSeries: !!r.import_series,
    userAgent: r.user_agent ?? null, refreshIntervalHours: r.refresh_hours, maxConnections: r.max_connections ?? null,
    lastRefreshAt: r.last_refresh_at ?? null, lastError: r.last_error ?? null,
    channelCount: db.get<{ n: number }>('SELECT COUNT(*) n FROM channels WHERE source_id = ?', r.id)!.n,
    accountInfo: tuner ? null : parseJson<XtreamAccountInfo | null>(r.account_info, null),
    ...(tuner ? {
      options: parseJson<tuners.TunerOptions>(r.options, {}), tunerCount: device?.tunerCount ?? null,
      deviceInfo: device ? { name: device.name, model: device.model, version: device.version, tuners: device.tuners ?? [] } : null,
    } : {}),
  };
}

/**
 * Artwork links a source hands us (channel logos, VOD posters): fetched through the SSRF guard unless the source
 * itself is on the home network (a TVHeadend or Enigma2 box serving its own picons). A provider on the internet can
 * therefore never make the server request LAN addresses through its logo URLs.
 */
function sourceOnLan(url: string | null | undefined): boolean {
  let host: string;
  try {
    host = new URL(/^https?:\/\//i.test(url ?? '') ? String(url) : `http://${url}`).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  } catch {
    return false;
  }
  if (net.isIP(host)) return isPrivateAddress(host);
  return host === 'localhost' || !host.includes('.') || /\.(local|lan|home|internal|home\.arpa)$/.test(host);
}
const sourceImage = (src: Row | null | undefined) => {
  const untrusted = !sourceOnLan(src?.url);
  return (url: string | null | undefined) => registerRemoteImage(url, { untrusted });
};

const creds = (r: Row): xt.XtreamCreds => ({ url: r.url, username: r.username ?? '', password: r.password ?? '', userAgent: r.user_agent });

export function toProgram(r: Row, channelId: string): Program {
  return {
    id: r.id, channelId, title: r.title, subtitle: r.subtitle ?? null, description: r.description ?? null, start: r.start, end: r.end,
    category: r.category ?? null, iconUrl: r.icon ?? null, episodeNum: r.episode_num ?? null, isNew: !!r.is_new, recordingId: r.recording_id ?? null,
  };
}

const CHANNEL_SELECT = `SELECT c.*, cat.name cat_name, (SELECT 1 FROM channel_favorites f WHERE f.channel_id = c.id AND f.user_id = ?) fav FROM channels c
  LEFT JOIN channel_categories cat ON cat.id = c.category_id JOIN live_sources s ON s.id = c.source_id`;

function toChannel(r: Row): Channel {
  const custom = parseJson<Record<string, any>>(r.custom, {});
  return {
    id: r.id, sourceId: r.source_id, number: custom.number ?? r.number ?? null, name: custom.name ?? r.name,
    logoUrl: imageUrl(custom.logo ? registerRemoteImage(custom.logo) : r.logo), categoryId: r.category_id ?? null, categoryName: r.cat_name ?? null,
    hasArchive: !!r.has_archive, archiveDays: r.archive_days ?? 0, favorite: !!r.fav, hidden: !!r.hidden,
    epgChannelId: r.guide_status != null ? (r.guide_key ? r.guide_channel_id ?? null : null) : custom.epgChannelId ?? r.epg_channel_id ?? null,
    epgSourceId: r.guide_key ? r.guide_source_id ?? null : null, guideStatus: r.guide_status ?? null, epgOffsetHours: (r.guide_offset ?? 0) / 60,
    radio: isRadioRow(r),
  };
}

/**
 * Channels by id (no now/next), in chunks of 500. Callers pass only ids that came out of an access-filtered query
 * (channelWhere, or recordings that passed the DVR's visibility rule): this applies no access rule itself.
 */
export function channelsByIds(user: User, ids: string[]): Map<string, Channel> {
  const out = new Map<string, Channel>();
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += 500) {
    const chunk = unique.slice(i, i + 500);
    for (const r of db.all(`${CHANNEL_SELECT} WHERE c.id IN (${chunk.map(() => '?').join(',')})`, user.id, ...chunk)) out.set(r.id, toChannel(r));
  }
  return out;
}

/** Radio station: the admin's override (custom.radio) or what the source reported. */
const isRadioRow = (r: Row): boolean => {
  const o = parseJson<Record<string, any>>(r.custom, {}).radio;
  return typeof o === 'boolean' ? o : !!r.radio;
};
const RADIO_SQL = (a: string) => `COALESCE(json_extract(${a}.custom, '$.radio'), ${a}.radio, 0)`;

/* ---------------------- fallback sources (same channel on two tuners) ---------------------- */

/**
 * Every source's copy of a channel shares this key: the name and number the source itself reports (admin renames don't
 * split them). Indexed as written (db.ts channels_dup_key): change both together.
 */
const DUP_KEY = (a: string) => `lower(trim(${a}.name)) || '|' || COALESCE(${a}.number, '')`;
const failoverMode = () => getSettings().liveTvSourceMode !== 'separate';

/**
 * A channel's name as copies are matched by it when the numbers differ (copiesBySource). Indexed as written (db.ts
 * channels_name_key): change both together.
 */
const NAME_KEY = (a: string) => `lower(trim(${a}.name))`;

/**
 * Out of other sources' channels with the same name (in source order), the copies: on each source, the one with the same
 * number too; when that source has none, its only channel of that name. Two devices number the same channel
 * differently (an aerial HDHomeRun and a cable one: up to 1.0.35 the second was never tried and the viewer got "all the
 * tuners are in use"); two or more of that name and none with the number is a guess, so none.
 */
function copiesBySource<T extends { source_id: string; number?: unknown }>(sameName: T[], number: string): T[] {
  const bySource = new Map<string, T[]>();
  for (const c of sameName) {
    let list = bySource.get(c.source_id);
    if (!list) bySource.set(c.source_id, (list = []));
    list.push(c);
  }
  const out: T[] = [];
  for (const list of bySource.values()) {
    const exact = list.filter((c) => String(c.number ?? '') === number);
    if (exact.length) out.push(...exact);
    else if (list.length === 1) out.push(list[0]!);
  }
  return out;
}

/** Other enabled sources' copies of this channel (copiesBySource), in source order (oldest source first). */
function backupRows(r: Row): Row[] {
  const own = db.get<{ n: string; k: string }>(`SELECT ${NAME_KEY('x')} n, COALESCE(x.number, '') k FROM channels x WHERE x.id = ?`, r.id);
  if (!own) return [];
  return copiesBySource(db.all(
    `SELECT c.* FROM channels c JOIN live_sources s ON s.id = c.source_id
     WHERE s.enabled = 1 AND c.hidden = 0 AND c.source_id <> ? AND ${NAME_KEY('c')} = ? ORDER BY s.rowid, c.rowid`,
    r.source_id, own.n), String(own.k));
}

/**
 * A channel and, in fallback mode, its copies on other sources (`backupRows`), in the order they are tried. Separate
 * mode: the channel alone. Live playback (`channelCandidates`) and the DVR (`dvr.ts planRecordings`, `recordingCopy`)
 * use this. Needs only `id` and `source_id` of `r`.
 */
export const channelCopies = (r: Row): Row[] => (failoverMode() ? [r, ...backupRows(r)] : [r]);

export interface ChannelCopy { id: string; source_id: string }

/**
 * `channelCopies` of many channels at once, ids and sources only, for the DVR's plan (`dvr.ts planRecordings`): one
 * query for all of them, not one per channel. With a single source there is nothing to look up.
 */
export function channelCopyIds(chans: ChannelCopy[]): Map<string, ChannelCopy[]> {
  const out = new Map(chans.map((c) => [c.id, [c]]));
  if (!chans.length || !failoverMode() || db.get<{ n: number }>('SELECT COUNT(*) n FROM live_sources')!.n < 2) return out;
  const ids = JSON.stringify([...out.keys()]);
  const keyOf = new Map(db.all<{ id: string; n: string; k: string }>(`SELECT x.id, ${NAME_KEY('x')} n, COALESCE(x.number, '') k FROM json_each(?) j CROSS JOIN channels x ON x.id = j.value`, ids).map((r) => [r.id, r]));
  const byName = new Map<string, (ChannelCopy & { number: unknown })[]>();
  for (const c of db.all<ChannelCopy & { number: unknown; n: string }>(
    `SELECT c.id, c.source_id, c.number, ${NAME_KEY('c')} n FROM channels c JOIN live_sources s ON s.id = c.source_id
     WHERE s.enabled = 1 AND c.hidden = 0 AND ${NAME_KEY('c')} IN (SELECT ${NAME_KEY('x')} FROM json_each(?) j CROSS JOIN channels x ON x.id = j.value) ORDER BY s.rowid, c.rowid`, ids)) {
    let list = byName.get(c.n);
    if (!list) byName.set(c.n, (list = []));
    list.push({ id: c.id, source_id: c.source_id, number: c.number });
  }
  for (const c of out.values()) {
    const own = c[0]!;
    const key = keyOf.get(own.id);
    if (!key) continue;
    const others = (byName.get(key.n) ?? []).filter((x) => x.source_id !== own.source_id);
    c.push(...copiesBySource(others, String(key.k)).map((x) => ({ id: x.id, source_id: x.source_id })));
  }
  return out;
}

/** HDHomeRun status.json: every tuner is tuned (a busy tuner reports its channel or the client it streams to). */
export function hdhrAllBusy(status: unknown): boolean {
  if (!Array.isArray(status)) return false;
  const list = status.filter((t) => typeof t?.Resource === 'string' && /^tuner/i.test(t.Resource));
  return list.length > 0 && list.every((t) => !!(t.VctNumber || t.ChannelNumber || t.TargetIP || t.Frequency));
}

/** Sources that carry over-the-air or satellite broadcast video (MPEG-2, interlaced H.264): HDHomeRun and the tuner backends. */
export const isBroadcastSource = (type: string | null | undefined): boolean => type === 'hdhomerun' || tuners.isTunerType(type);

/** An HDHomeRun's own address (the source URL may be the device or its lineup.json). */
function hdhrBase(url: string): string {
  const base = trimTrailingSlashes(url).replace(/\/lineup\.json$/, '');
  return /^https?:/.test(base) ? base : `http://${base}`;
}

/** An HDHomeRun's status.json (what each tuner is doing), or null when it doesn't answer in time. */
async function hdhrStatus(src: Row, timeoutMs = 1500): Promise<unknown> {
  try {
    const res = await fetch(`${hdhrBase(src.url)}/status.json`, { signal: AbortSignal.timeout(timeoutMs) });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

async function sourceBusy(src: Row): Promise<boolean> {
  if (src.max_connections && activeUpstreams(src.id) >= src.max_connections) return true;
  if (src.type !== 'hdhomerun') return false;
  return hdhrAllBusy(await hdhrStatus(src)); // unknown: try it
}

/** An HDHomeRun's tuner count (discover.json TunerCount), or null when it doesn't say within `timeoutMs`. */
async function hdhrTunerCount(url: string, timeoutMs = 1500): Promise<number | null> {
  try {
    const res = await fetch(`${hdhrBase(url)}/discover.json`, { signal: AbortSignal.timeout(timeoutMs) });
    const n = res.ok ? Number(((await res.json()) as { TunerCount?: unknown } | null)?.TunerCount) : NaN;
    return Number.isInteger(n) && n > 0 && n <= 64 ? n : null;
  } catch {
    return null;
  }
}

/**
 * An HDHomeRun's connection limit is its tuner count, so checkConnectionLimit gives up this server's warm channels
 * (kept 15 s for flipping back) before asking it for one tuner too many. A limit set by hand is kept: only an empty one,
 * or the one a refresh stored before (options.tunerCount), follows the device.
 */
function applyTunerCount(src: Row, count: number | null) {
  if (!count) return;
  const o = parseJson<Record<string, unknown>>(src.options, {});
  if (src.max_connections != null && src.max_connections !== o.tunerCount) return;
  if (src.max_connections === count && o.tunerCount === count) return;
  db.run('UPDATE live_sources SET max_connections = ?, options = ? WHERE id = ?', count, JSON.stringify({ ...o, tunerCount: count }), src.id);
}

/** Why an HDHomeRun refused a stream: the HTTP status and its X-HDHomeRun-Error header ("805 All Tuners In Use"). */
export interface HdhrRefusal { status: number; code: number | null; text: string | null }

const parseHdhrError = (h: string | null): Pick<HdhrRefusal, 'code' | 'text'> => {
  const m = (h ?? '').trim().match(/^(\d{3})\b\s*(.*)$/);
  return { code: m ? Number(m[1]) : null, text: (m ? m[2] : (h ?? '').trim()) || null };
};

/**
 * Ask an HDHomeRun why it refused a stream: one GET of the same URL, reading the status and X-HDHomeRun-Error, closed
 * at once (a tuner it gives us this time is free again straight away). Only after a refusal, never before a start: the
 * GET tunes a tuner. Null when it doesn't answer.
 */
export async function hdhrRefusal(url: string, userAgent: string, timeoutMs = 5000): Promise<HdhrRefusal | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': userAgent }, signal: ctrl.signal, redirect: 'manual' });
    void res.body?.cancel().catch(() => {});
    return { status: res.status, ...parseHdhrError(res.headers.get('x-hdhomerun-error')) };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    ctrl.abort();
  }
}

const tunersBusy = (src: Row) =>
  new HttpError(503, `All the tuners on "${src.name}" are in use (recordings, other viewers or other apps). Stop one and try again.`, 'tuner_busy');

/**
 * The error for an HDHomeRun's refusal, by its X-HDHomeRun-Error code: 804/805 (tuners in use) → tuner_busy, 806 (tune
 * failed) and 807 (no video) → no_signal, both of which send playChannel to the same channel on another device;
 * another code → stream_failed with the device's words. Null without a code.
 */
export function hdhrError(src: Row, channelName: string, r: HdhrRefusal): HttpError | null {
  if (r.code === 804 || r.code === 805) return tunersBusy(src);
  if (r.code === 806) return new HttpError(502, `"${src.name}" could not tune "${channelName}": check the aerial or cable.`, 'no_signal');
  if (r.code === 807) return new HttpError(502, `"${channelName}" has no picture on "${src.name}" right now (no signal, or the channel is encrypted).`, 'no_signal');
  if (r.code != null) return new HttpError(502, `"${src.name}" refused "${channelName}": ${r.code} ${r.text ?? ''}`.trim(), 'stream_failed');
  return null;
}

/** Log what holds an HDHomeRun's tuners (status.json: the channel and the address it streams to), for the admin. */
async function logTunerHolders(src: Row) {
  const status = await hdhrStatus(src);
  if (!Array.isArray(status)) return;
  const held = status.filter((t) => typeof t?.Resource === 'string' && /^tuner/i.test(t.Resource) && (t.VctNumber || t.ChannelNumber || t.TargetIP || t.Frequency)).map((t) => {
    const what = t.VctName || t.VctNumber || t.ChannelNumber || (t.Frequency ? `${t.Frequency} Hz` : 'in use');
    return `${t.Resource}: ${what}${t.TargetIP ? ` for ${t.TargetIP}` : ''}`;
  });
  if (held.length) log.info(`"${src.name}" refused a stream with every tuner in use (${held.join('; ')})`);
}

/**
 * The error a viewer gets when a channel's ffmpeg could not open its source (job.inputFailure). An HDHomeRun is asked
 * why (hdhrRefusal) after an HTTP refusal; otherwise, and when it can't say, stream_failed with ffmpeg's reason.
 */
async function upstreamStartError(src: Row, r: Row, channelName: string, f: InputFailure, why: string): Promise<HttpError> {
  if (src.type === 'hdhomerun' && f.kind === 'http') {
    const probe = await hdhrRefusal(channelStreamUrl(r), channelUserAgent(r));
    const err = probe ? hdhrError(src, channelName, probe) : null;
    const busy = err?.code === 'tuner_busy' || (!err && probe?.status === 503 && hdhrAllBusy(await hdhrStatus(src)));
    if (busy) {
      void logTunerHolders(src);
      return err ?? tunersBusy(src);
    }
    if (err) return err;
  }
  return new HttpError(502, `The channel did not start: ${why}`, 'stream_failed');
}

/**
 * The copies of a channel to try, best first: in fallback mode the requested one and its backups on other sources,
 * free tuners before busy ones. Separate mode (or catch-up) only ever uses the requested channel.
 */
export async function channelCandidates(r: Row, opts: { catchup?: boolean } = {}): Promise<Row[]> {
  if (opts.catchup) return [r];
  const all = channelCopies(r);
  if (all.length === 1) return all;
  const free: Row[] = [];
  const busy: Row[] = [];
  for (const c of all) ((await sourceBusy(getSourceRow(c.source_id))) ? busy : free).push(c);
  return [...free, ...busy];
}

/**
 * Why a channel whose source was full had no other source to try (playChannel logs it): the admin otherwise sees only
 * "all the tuners are in use" while another device has tuners free. Null with a single source.
 */
export function noBackupReason(r: Row): string | null {
  const others = db.all<{ name: string; enabled: number }>('SELECT name, enabled FROM live_sources WHERE id <> ? ORDER BY rowid', r.source_id);
  if (!others.length) return null;
  if (!failoverMode()) return `no other source is tried: "Live TV sources with the same channels" (Server settings) is set to Separate`;
  const same = db.all<{ source_id: string; source: string; enabled: number; hidden: number; number: unknown }>(
    `SELECT c.source_id, s.name source, s.enabled, c.hidden, c.number FROM channels c JOIN live_sources s ON s.id = c.source_id
     WHERE c.source_id <> ? AND ${NAME_KEY('c')} = lower(trim(?)) ORDER BY s.rowid, c.rowid`, r.source_id, String(r.name ?? ''));
  if (!same.length) return `no other source (${others.map((o) => `"${o.name}"`).join(', ')}) has a channel named "${r.name}"`;
  const usable = same.filter((c) => c.enabled && !c.hidden);
  // A copy there after all (copiesBySource): the reason is not one of these.
  if (copiesBySource(usable, String(r.number ?? '')).length) return null;
  const why: string[] = [];
  for (const src of [...new Set(same.map((c) => c.source))]) {
    const here = same.filter((c) => c.source === src);
    const ok = here.filter((c) => c.enabled && !c.hidden);
    if (!here[0]!.enabled) why.push(`"${src}" is turned off`);
    else if (!ok.length) why.push(`it is hidden on "${src}"`);
    else why.push(`"${src}" has more than one channel named "${r.name}" and none numbered ${r.number ?? '(none)'}`);
  }
  return why.join('; ');
}

/** Every tuner (tuner_busy) or, IPTV, every connection the provider allows (source_busy) in use. */
const isSourceBusy = (e: unknown) => e instanceof HttpError && (e.code === 'tuner_busy' || e.code === 'source_busy');

/**
 * Worth trying the next source: its tuners (or, IPTV, its connections) were all in use, it had no signal on the channel,
 * or the stream would not start.
 */
export const isTunerFailure = (e: unknown) => e instanceof HttpError && (isSourceBusy(e) || e.code === 'no_signal' || e.code === 'stream_failed');

const effEpg = epg.effEpg;

function attachNowNext(channels: Channel[], rows: Row[]) {
  const ids = [...new Set(rows.map(effEpg).filter(Boolean))] as string[];
  if (!ids.length) return;
  const now = nowIso();
  const progs = db.all(
    `SELECT * FROM programs WHERE epg_channel_id IN (${ids.map(() => '?').join(',')}) AND end > ? AND start < ? ORDER BY start`,
    ...ids, now, new Date(Date.now() + 6 * 3600000).toISOString());
  const byEpg = new Map<string, Row[]>();
  for (const p of progs) {
    const a = byEpg.get(p.epg_channel_id) ?? [];
    a.push(p);
    byEpg.set(p.epg_channel_id, a);
  }
  channels.forEach((c, i) => {
    const list = byEpg.get(effEpg(rows[i]) ?? '') ?? [];
    const cur = list.find((p) => p.start <= now && p.end > now) ?? null;
    const nxt = list.find((p) => p.start >= (cur?.end ?? now)) ?? null;
    c.nowPlaying = cur ? toProgram(cur, c.id) : null;
    c.next = nxt ? toProgram(nxt, c.id) : null;
  });
}

export function assertLive(user: User) {
  if (!getBranding().features.liveTv) throw forbidden('Live TV is disabled');
  if (!user.allowLiveTv && !user.isAdmin) throw forbidden('Live TV is not enabled for your account');
}

/* ------------------------------ sources ----------------------------- */

export const listSources = () => db.all('SELECT * FROM live_sources ORDER BY name').map(toSource);
export function getSourceRow(id: string): Row {
  const r = db.get('SELECT * FROM live_sources WHERE id = ?', id);
  if (!r) throw notFound('Source not found');
  return r;
}

function validateSource(req: Partial<CreateLiveSourceRequest>) {
  for (const k of ['name', 'url', 'username', 'password', 'userAgent', 'epgUrl'] as const) if (req[k] != null && typeof req[k] !== 'string') throw badRequest(`${k} must be text`);
  if (req.type && !['xtream', 'm3u', 'hdhomerun', ...tuners.TUNER_TYPES].includes(req.type)) throw badRequest('Unknown source type');
  if (req.url !== undefined && !/^https?:\/\/|^[\w.-]+(:\d+)?/.test(req.url)) throw badRequest('Invalid URL');
  if (req.epgUrl) {
    const urls = splitEpgUrls(req.epgUrl);
    if (urls.length > 10) throw badRequest('At most 10 EPG URLs per source');
    for (const u of urls) if (!/^https?:\/\//i.test(u)) throw badRequest(`Invalid EPG URL: ${u.slice(0, 80)}`);
  }
}

/** A source's EPG field may hold several XMLTV URLs (comma- or newline-separated), in priority order. */
const splitEpgUrls = (v: string | null | undefined) => [...new Set((v ?? '').split(/[\n,]+/).map((x) => x.trim()).filter(Boolean))];
const normEpg = (v: string | null | undefined) => splitEpgUrls(v).join('\n') || null;

export function createSource(req: CreateLiveSourceRequest): LiveSource {
  validateSource(req);
  if (!req.name || !req.url) throw badRequest('Name and URL are required');
  if (req.type === 'xtream' && (!req.username || !req.password)) throw badRequest('Xtream sources need a username and password');
  const tuner = tuners.isTunerType(req.type);
  const options = tuner ? tunerOptions(req.type, req.options) : {};
  const id = newId();
  db.insert('live_sources', {
    id, name: req.name.trim(), type: req.type, url: req.type === 'xtream' ? xt.normalizeBase(req.url) : req.url.trim(), username: req.username || null, password: req.password || null,
    // Tuner streams carry device credentials / RTSP: always through the server.
    epg_url: normEpg(req.epgUrl), enabled: req.enabled ?? true, proxy_streams: tuner ? true : req.proxyStreams ?? true, import_vod: req.importVod ?? req.type === 'xtream',
    import_series: req.importSeries ?? req.type === 'xtream', user_agent: req.userAgent || null, refresh_hours: toInt(req.refreshIntervalHours, 12, 1, 168), created_at: nowIso(),
    options: JSON.stringify(options),
  });
  logActivity('livetv.source', `Live TV source "${req.name}" added`);
  epg.syncLegacyGuides(id);
  void refreshSource(id);
  return toSource(getSourceRow(id));
}

export function updateSource(id: string, req: UpdateLiveSourceRequest): LiveSource {
  validateSource(req);
  const cur = getSourceRow(id);
  const patch: Row = {};
  const tuner = tuners.isTunerType(cur.type);
  if (req.type !== undefined && req.type !== cur.type) throw badRequest('The source type cannot be changed; add a new source instead');
  if (tuner && req.options !== undefined) patch.options = JSON.stringify(tunerOptions(cur.type, req.options, parseJson(cur.options, {})));
  if (req.name !== undefined) patch.name = req.name.trim();
  if (req.url !== undefined) patch.url = req.url.trim();
  if (req.username !== undefined) patch.username = req.username;
  if (req.password !== undefined && req.password !== '••••••••') patch.password = req.password;
  // The stored password (masked or left out) goes only to the address it was saved for.
  else if (patch.url !== undefined) keptSecret(cur.password, patch.url, cur.url, 'password');
  if (req.epgUrl !== undefined) patch.epg_url = normEpg(req.epgUrl);
  if (req.enabled !== undefined) patch.enabled = req.enabled;
  if (req.proxyStreams !== undefined && !tuner) patch.proxy_streams = req.proxyStreams;
  if (req.importVod !== undefined) patch.import_vod = req.importVod;
  if (req.importSeries !== undefined) patch.import_series = req.importSeries;
  if (req.userAgent !== undefined) patch.user_agent = req.userAgent || null;
  if (req.refreshIntervalHours !== undefined) patch.refresh_hours = toInt(req.refreshIntervalHours, 12, 1, 168);
  db.update('live_sources', id, patch);
  if (patch.epg_url !== undefined || patch.name !== undefined) epg.syncLegacyGuides(id);
  if (patch.url || patch.username || patch.password || patch.options !== undefined || patch.import_vod !== undefined || patch.import_series !== undefined || patch.epg_url !== undefined) void refreshSource(id);
  return toSource(getSourceRow(id));
}

export function deleteSource(id: string) {
  getSourceRow(id);
  db.tx(() => {
    epg.beforeLiveSourceDelete(id);
    db.run('DELETE FROM programs WHERE source_id = ?', id);
    db.run('DELETE FROM libraries WHERE source_id = ?', id);
    db.run('DELETE FROM live_sources WHERE id = ?', id);
  });
}

function tunerOptions(type: string, o: tuners.TunerOptions | null | undefined, prev: tuners.TunerOptions = {}): tuners.TunerOptions {
  try {
    return tuners.cleanOptions(type, o, prev);
  } catch (e) {
    throw badRequest((e as Error).message);
  }
}

export async function testSource(req: CreateLiveSourceRequest): Promise<TestSourceResponse> {
  // Editing: a blank password means "the saved one".
  if (req.sourceId && (req.password == null || req.password === '' || req.password === '••••••••')) {
    const saved = db.get('SELECT url, password, username, options FROM live_sources WHERE id = ?', req.sourceId);
    if (saved) req = { ...req, password: keptSecret(saved.password, req.url, saved.url, 'password'), options: { ...parseJson<tuners.TunerOptions>(saved.options, {}), ...(req.options ?? {}) } };
  }
  if (tuners.isTunerType(req.type)) {
    let options: tuners.TunerOptions;
    try {
      options = tuners.cleanOptions(req.type, req.options);
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
    const r = await tuners.testTuner({ type: req.type, url: req.url, username: req.username, password: req.password, userAgent: req.userAgent, options });
    return { ok: r.ok, message: r.message, liveCount: r.liveCount, tunerCount: r.tunerCount, deviceInfo: r.device ?? null, bouquets: r.bouquets, profiles: r.profiles, warnings: r.warnings };
  }
  try {
    if (req.type === 'xtream') {
      const c = { url: req.url, username: req.username ?? '', password: req.password ?? '', userAgent: req.userAgent };
      const auth = await xt.authenticate(c);
      const [live, vod, series] = await Promise.all([xt.liveStreams(c).catch(() => []), xt.vodStreams(c).catch(() => []), xt.seriesList(c).catch(() => [])]);
      return { ok: true, message: `Connected. Account ${auth.account.status}${auth.account.expiresAt ? `, expires ${auth.account.expiresAt.slice(0, 10)}` : ''}.`, liveCount: live.length, vodCount: vod.length, seriesCount: series.length, accountInfo: auth.account };
    }
    if (req.type === 'hdhomerun') {
      const lineup = await hdhrLineup(req.url);
      return { ok: true, message: `Found ${lineup.length} channels on the tuner.`, liveCount: lineup.length };
    }
    const res = await fetch(req.url, { headers: { 'User-Agent': req.userAgent || USER_AGENT }, signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const pl = parseM3u(await textLimited(res, MAX_PLAYLIST_BYTES));
    if (!pl.entries.length) throw new Error('No channels found in playlist');
    return { ok: true, message: `Found ${pl.entries.length} channels.${pl.epgUrl ? ' Playlist includes an EPG URL.' : ''}`, liveCount: pl.entries.length };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

export interface HdhrLineupEntry { GuideNumber: string; GuideName: string; URL: string; HD?: number; VideoCodec?: string; AudioCodec?: string }

/** DVB HDHomeRuns list radio services too: they have an audio codec and no video codec. */
export const hdhrIsRadio = (l: HdhrLineupEntry) => !!l.AudioCodec && !l.VideoCodec;

/**
 * ffprobe's name for a video codec however a lineup or a player spells it ('MPEG2' → 'mpeg2video', 'AVC' / 'H.264' →
 * 'h264', 'H265' → 'hevc'; others lower-case), null when there is none.
 */
export function videoCodecName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const c = v.trim().toLowerCase().replace(/[\s._-]/g, '');
  if (!c) return null;
  if (c === 'mpeg2' || c === 'mpeg2video') return 'mpeg2video';
  if (c === 'h264' || c === 'avc' || c === 'avc1') return 'h264';
  if (c === 'hevc' || c === 'h265' || c === 'hvc1' || c === 'hev1') return 'hevc';
  return c;
}

async function hdhrLineup(url: string): Promise<HdhrLineupEntry[]> {
  const base = trimTrailingSlashes(url).replace(/\/lineup\.json$/, '');
  const res = await fetch(`${/^https?:/.test(base) ? base : 'http://' + base}/lineup.json`, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HDHomeRun returned HTTP ${res.status}`);
  return res.json() as any;
}

/* ------------------------------ refresh ----------------------------- */

const refreshing = new Map<string, Promise<void>>();
const sourceTimezones = new Map<string, string | null>();

export function refreshSource(id: string, opts: { epgOnly?: boolean } = {}): Promise<void> {
  const running = refreshing.get(id);
  if (running) return running;
  const p = doRefresh(id, opts).finally(() => refreshing.delete(id));
  refreshing.set(id, p);
  return p;
}

interface ChannelIn {
  remoteId: string;
  name: string;
  number: number | null;
  logo: string | null;
  category: string | null;
  streamUrl: string;
  archive: boolean;
  archiveDays: number;
  epgId: string | null;
  radio?: boolean;
  /** The channel's video codec as ffprobe names it, when the source says (HDHomeRun lineups); left as it is when undefined. */
  videoCodec?: string | null;
  custom?: Record<string, unknown>;
}

function syncChannels(sourceId: string, cats: { remoteId: string; name: string }[], allChans: ChannelIn[]) {
  const chans = allChans.filter((c) => isSafeRemoteUrl(c.streamUrl));
  if (chans.length < allChans.length) log.warn(`Ignored ${allChans.length - chans.length} channel(s) with unsupported stream URLs`);
  // An empty answer from a busy provider (a blank reply, an HTML error page read as a playlist) must not delete every
  // channel with its numbers, names, favourites and recordings rules: keep them and report the refresh as failed.
  if (!chans.length && db.get('SELECT 1 FROM channels WHERE source_id = ? LIMIT 1', sourceId)) throw new Error('The provider returned no channels; the current list was kept');
  db.tx(() => {
    const catIds = new Map<string, string>();
    const seenCats = new Set<string>();
    cats.forEach((c, i) => {
      const cid = stableId(sourceId, 'cat', c.remoteId);
      catIds.set(c.remoteId, cid);
      seenCats.add(cid);
      const ex = db.get('SELECT id FROM channel_categories WHERE id = ?', cid);
      if (ex) db.run('UPDATE channel_categories SET name = ? WHERE id = ?', c.name, cid);
      else db.insert('channel_categories', { id: cid, source_id: sourceId, remote_id: c.remoteId, kind: 'live', name: c.name, hidden: 0, sort_order: i });
    });
    for (const r of db.all<{ id: string }>("SELECT id FROM channel_categories WHERE source_id = ? AND kind = 'live'", sourceId)) {
      if (!seenCats.has(r.id)) db.run('DELETE FROM channel_categories WHERE id = ?', r.id);
    }
    const seen = new Set<string>();
    const logo = sourceImage(db.get('SELECT url FROM live_sources WHERE id = ?', sourceId));
    chans.forEach((c, i) => {
      const id = stableId(sourceId, 'ch', c.remoteId);
      seen.add(id);
      const row = {
        source_id: sourceId, remote_id: c.remoteId, number: c.number ?? i + 1, name: c.name, logo: logo(c.logo),
        category_id: c.category ? catIds.get(c.category) ?? null : null, stream_url: c.streamUrl, has_archive: c.archive, archive_days: c.archiveDays,
        epg_channel_id: c.epgId, sort_order: i, radio: c.radio ? 1 : 0,
        ...(c.videoCodec !== undefined ? { video_codec: c.videoCodec } : {}),
      };
      if (db.get('SELECT 1 FROM channels WHERE id = ?', id)) db.update('channels', id, row);
      else db.insert('channels', { id, ...row, hidden: 0, custom: JSON.stringify(c.custom ?? {}) });
    });
    for (const r of db.all<{ id: string }>('SELECT id FROM channels WHERE source_id = ?', sourceId)) if (!seen.has(r.id)) db.run('DELETE FROM channels WHERE id = ?', r.id);
  });
}

async function doRefresh(id: string, opts: { epgOnly?: boolean }) {
  const src = getSourceRow(id);
  if (!src.enabled) return;
  log.info(`Refreshing live source "${src.name}" (${src.type})`);
  let providerEpg: string[] = [];
  const driver = tuners.guideDriverFor(src.type);
  try {
    if (!opts.epgOnly) {
      if (src.type === 'xtream') {
        const c = creds(src);
        const auth = await xt.authenticate(c);
        sourceTimezones.set(id, auth.timezone);
        db.run('UPDATE live_sources SET account_info = ?, max_connections = ? WHERE id = ?', JSON.stringify(auth.account), auth.account.maxConnections || null, id);
        const ext = auth.formats.includes('ts') ? 'ts' : auth.formats.includes('m3u8') ? 'm3u8' : 'ts';
        const [cats, streams] = await Promise.all([xt.liveCategories(c), xt.liveStreams(c)]);
        syncChannels(id, (cats ?? []).map((x) => ({ remoteId: String(x.category_id), name: x.category_name })),
          (streams ?? []).map((s) => ({
            remoteId: String(s.stream_id), name: s.name?.trim() || `Channel ${s.stream_id}`, number: s.num ?? null, logo: s.stream_icon || null,
            category: s.category_id != null ? String(s.category_id) : null, streamUrl: xt.liveUrl(c, s.stream_id, ext),
            archive: Number(s.tv_archive) === 1, archiveDays: Number(s.tv_archive_duration) || 0, epgId: s.epg_channel_id || null,
          })));
        providerEpg = [xt.epgUrl(c)];
        if (src.import_vod) await importVod(src).catch((e) => log.warn(`VOD import failed for ${src.name}`, e.message));
        else db.run("DELETE FROM libraries WHERE source_id = ? AND type = 'iptv-movies'", id);
        if (src.import_series) await importSeries(src).catch((e) => log.warn(`Series import failed for ${src.name}`, e.message));
        else db.run("DELETE FROM libraries WHERE source_id = ? AND type = 'iptv-shows'", id);
      } else if (src.type === 'm3u') {
        const res = await fetch(src.url, { headers: { 'User-Agent': src.user_agent || USER_AGENT }, signal: AbortSignal.timeout(120000) });
        if (!res.ok) throw new Error(`Playlist download failed: HTTP ${res.status}`);
        const pl = parseM3u(await textLimited(res, MAX_PLAYLIST_BYTES));
        const groups = [...new Set(pl.entries.map((e) => e.group).filter(Boolean))] as string[];
        // A tvg-id identifies a channel only when it's unique in the playlist (counted once: playlists can be huge).
        const idCount = new Map<string, number>();
        for (const e of pl.entries) if (e.tvgId) idCount.set(e.tvgId, (idCount.get(e.tvgId) ?? 0) + 1);
        const remoteIdOf = (e: (typeof pl.entries)[number]) => (e.tvgId && idCount.get(e.tvgId) === 1 ? `id:${e.tvgId}` : `url:${e.url}`);
        syncChannels(id, groups.map((g) => ({ remoteId: g, name: g })), pl.entries.map((e, i) => ({
          remoteId: remoteIdOf(e),
          name: e.name, number: e.chno ?? i + 1, logo: e.logo, category: e.group, streamUrl: e.url,
          archive: !!(e.catchup || e.catchupSource), archiveDays: e.catchupDays || (e.catchup ? 7 : 0), epgId: e.tvgId || e.tvgName || null, radio: !!e.radio,
          custom: {}, // keep custom for admin overrides
        })));
        // Store catch-up templates for each channel.
        for (const e of pl.entries) {
          if (!e.catchup && !e.catchupSource && !e.userAgent) continue;
          const cid = stableId(id, 'ch', remoteIdOf(e));
          const row = db.get('SELECT custom FROM channels WHERE id = ?', cid);
          if (row) db.run('UPDATE channels SET custom = ? WHERE id = ?', JSON.stringify({ ...parseJson(row.custom, {}), catchup: e.catchup, catchupSource: e.catchupSource, userAgent: e.userAgent }), cid);
        }
        providerEpg = splitEpgUrls(pl.epgUrl);
      } else if (src.type === 'hdhomerun') {
        // Its tuner count is asked alongside the lineup, briefly: a device that doesn't say never holds the refresh up.
        const tunerCount = hdhrTunerCount(src.url);
        const lineup = await hdhrLineup(src.url);
        const cats = [{ remoteId: 'hd', name: 'HD' }, { remoteId: 'sd', name: 'SD' }];
        if (lineup.some(hdhrIsRadio)) cats.push({ remoteId: 'radio', name: 'Radio' });
        // The lineup's VideoCodec (MPEG2, H264, HEVC) tells players that say what they decode whether to copy a channel.
        syncChannels(id, cats, lineup.map((l) => ({
          remoteId: l.GuideNumber, name: l.GuideName, number: parseFloat(l.GuideNumber) || null, logo: null,
          category: hdhrIsRadio(l) ? 'radio' : l.HD ? 'hd' : 'sd', streamUrl: l.URL, archive: false, archiveDays: 0, epgId: l.GuideNumber, radio: hdhrIsRadio(l),
          videoCodec: videoCodecName(l.VideoCodec),
        })));
        applyTunerCount(src, await tunerCount);
      } else if (tuners.isTunerType(src.type)) {
        const r = await tuners.syncTuner(tuners.sourceIn(src));
        if (!r.channels.length) throw new Error('The device reported no channels');
        syncChannels(id, r.categories, r.channels.map((c) => ({ ...c, archive: false, archiveDays: 0 })));
        const limit = tuners.streamLimit(tuners.sourceIn(src), r.device.tunerCount);
        db.run('UPDATE live_sources SET account_info = ?, max_connections = ? WHERE id = ?', JSON.stringify(r.device), limit, id);
        for (const w of r.warnings) log.warn(`${src.name}: ${w}`);
      }
    }
    if (!opts.epgOnly) {
      epg.afterChannelSync(id);
      // The default guide (epgshare01): the first time there are channels, find the country files that carry them.
      void epg.autoGuides({ auto: true }).catch((e) => log.warn(`Automatic guide setup failed: ${(e as Error).message}`));
    }
    // The source's EPG-URL guides and the provider's own guide (lowest priority) are guide sources too; see epg/epg.ts.
    if (opts.epgOnly && !providerEpg.length) {
      if (src.type === 'xtream') providerEpg = [xt.epgUrl(creds(src))];
      else providerEpg = splitEpgUrls(parseJson<{ urls?: string[] }>(db.get("SELECT config FROM epg_sources WHERE owner_source_id = ? AND managed_by = 'provider'", id)?.config, {}).urls?.join('\n'));
    }
    await epg.refreshLiveSourceGuides(id, driver ? { driver } : [...new Set(providerEpg)], src.user_agent);
    db.run('UPDATE live_sources SET last_refresh_at = ?, last_error = NULL WHERE id = ?', nowIso(), id);
    bus.emit('epg.refreshed', id);
    log.info(`Live source "${src.name}" refreshed`);
  } catch (e) {
    const msg = (e as Error).message;
    db.run('UPDATE live_sources SET last_error = ?, last_refresh_at = ? WHERE id = ?', msg, nowIso(), id);
    logActivity('livetv.source', `Refresh of "${src.name}" failed: ${msg}`, { severity: 'error' });
    log.warn(`Refresh of "${src.name}" failed: ${msg}`);
  }
}

/* ---------------------------- VOD import ---------------------------- */

function ensureIptvLibrary(src: Row, type: 'iptv-movies' | 'iptv-shows'): string {
  const ex = db.get('SELECT id FROM libraries WHERE source_id = ? AND type = ?', src.id, type);
  if (ex) return ex.id;
  const id = stableId('iptvlib', src.id, type);
  const max = db.get<{ m: number | null }>('SELECT MAX(sort_order) m FROM libraries')?.m ?? 0;
  db.insert('libraries', { id, name: `${src.name} ${type === 'iptv-movies' ? 'Movies' : 'Series'}`, type, paths: '[]', source_id: src.id, fetch_metadata: 0, sort_order: (max ?? 0) + 1, created_at: nowIso() });
  return id;
}

function yearFrom(name: string, y?: string | null): number | null {
  const n = parseInt(y ?? '', 10);
  if (n > 1880 && n < 2100) return n;
  const m = name.match(/\((\d{4})\)|\b(19\d{2}|20\d{2})\b/);
  return m ? +(m[1] ?? m[2]) : null;
}

const cleanName = (n: string) => n.replace(/^\s*(?:[A-Z]{2,3}|4K|VOD)\s*[|:-]\s*/i, '').replace(/\s*\(\d{4}\)\s*$/, '').trim() || n;

async function importVod(src: Row) {
  const art = sourceImage(src);
  const c = creds(src);
  const libId = ensureIptvLibrary(src, 'iptv-movies');
  const [cats, vods] = await Promise.all([xt.vodCategories(c), xt.vodStreams(c)]);
  if (!(vods ?? []).length && db.get("SELECT 1 FROM items i JOIN libraries l ON l.id = i.library_id WHERE l.source_id = ? AND l.type = 'iptv-movies' LIMIT 1", src.id)) {
    throw new Error('The provider returned no films; the current library was kept');
  }
  const catName = new Map((cats ?? []).map((x) => [String(x.category_id), x.category_name]));
  const now = nowIso();
  const seen = new Set<string>();
  db.tx(() => {
    for (const v of vods ?? []) {
      const id = stableId(libId, 'xvod', v.stream_id);
      seen.add(id);
      const title = cleanName(v.name ?? `Movie ${v.stream_id}`);
      const added = v.added && Number(v.added) > 0 ? new Date(Number(v.added) * 1000).toISOString() : now;
      const genre = v.category_id ? catName.get(String(v.category_id)) : null;
      const ex = db.get('SELECT id, metadata_fetched_at FROM items WHERE id = ?', id);
      const rating = v.rating != null && v.rating !== '' ? Number(v.rating) || null : null;
      if (!ex) {
        db.insert('items', {
          id, library_id: libId, type: 'movie', title, sort_title: sortTitle(title), year: yearFrom(v.name ?? '', v.year), community_rating: rating,
          poster: art(v.stream_icon || null), added_at: added, updated_at: now, remote_ref: String(v.stream_id),
          genres: JSON.stringify(genre ? [genre] : []), external_ids: JSON.stringify({ xtream: String(v.stream_id), ...(v.tmdb ? { tmdb: String(v.tmdb) } : {}) }),
        });
      } else if (!ex.metadata_fetched_at) {
        db.run('UPDATE items SET title = ?, sort_title = ?, poster = COALESCE(?, poster), community_rating = ? WHERE id = ?', title, sortTitle(title), art(v.stream_icon || null), rating, id);
      }
      db.upsert('media', { id: stableId('xmedia', id), item_id: id, path: null, remote_url: xt.vodUrl(c, v.stream_id, v.container_extension || 'mp4'), container: (v.container_extension || 'mp4').toLowerCase(), probed_at: null });
    }
    for (const r of db.all<{ id: string }>('SELECT id FROM items WHERE library_id = ?', libId)) if (!seen.has(r.id)) db.run('DELETE FROM items WHERE id = ?', r.id);
  });
  db.run('UPDATE libraries SET last_scan_at = ? WHERE id = ?', nowIso(), libId);
  events.broadcast({ type: 'library.updated', libraryId: libId });
  log.info(`Imported ${vods?.length ?? 0} VOD titles from ${src.name}`);
}

async function importSeries(src: Row) {
  const art = sourceImage(src);
  const c = creds(src);
  const libId = ensureIptvLibrary(src, 'iptv-shows');
  const [cats, list] = await Promise.all([xt.seriesCategories(c), xt.seriesList(c)]);
  if (!(list ?? []).length && db.get("SELECT 1 FROM items i JOIN libraries l ON l.id = i.library_id WHERE l.source_id = ? AND l.type = 'iptv-shows' LIMIT 1", src.id)) {
    throw new Error('The provider returned no series; the current library was kept');
  }
  const catName = new Map((cats ?? []).map((x) => [String(x.category_id), x.category_name]));
  const now = nowIso();
  const seen = new Set<string>();
  db.tx(() => {
    for (const s of list ?? []) {
      const id = stableId(libId, 'xseries', s.series_id);
      seen.add(id);
      const title = cleanName(s.name ?? `Series ${s.series_id}`);
      const genres = [s.category_id ? catName.get(String(s.category_id)) : null, ...(s.genre ? s.genre.split(/[,/]/).map((g) => g.trim()) : [])].filter(Boolean);
      const modified = s.last_modified && Number(s.last_modified) > 0 ? new Date(Number(s.last_modified) * 1000).toISOString() : now;
      const backdrop = Array.isArray(s.backdrop_path) ? s.backdrop_path[0] : null;
      const ex = db.get('SELECT id, extra FROM items WHERE id = ?', id);
      const fields = {
        title, sort_title: sortTitle(title), year: yearFrom(s.name ?? '', s.year ?? s.releaseDate ?? s.release_date), overview: s.plot || null,
        community_rating: s.rating != null && s.rating !== '' ? Number(s.rating) || null : null, poster: art(s.cover || null), backdrop: art(backdrop || null),
        genres: JSON.stringify([...new Set(genres)]), trailer_url: s.youtube_trailer ? `https://www.youtube.com/watch?v=${s.youtube_trailer}` : null,
        people: JSON.stringify((s.cast ?? '').split(',').map((n) => n.trim()).filter(Boolean).slice(0, 15).map((name) => ({ name, role: null, kind: 'actor', imageUrl: null }))),
      };
      if (!ex) {
        db.insert('items', { id, library_id: libId, type: 'show', ...fields, added_at: modified, updated_at: now, remote_ref: String(s.series_id),
          external_ids: JSON.stringify({ xtream: String(s.series_id), ...(s.tmdb ? { tmdb: String(s.tmdb) } : {}) }), extra: JSON.stringify({ modified }) });
      } else {
        const prev = parseJson<{ modified?: string; stale?: boolean }>(ex.extra, {});
        db.update('items', id, { ...fields, updated_at: now, extra: JSON.stringify({ ...prev, modified, stale: !!prev.stale || prev.modified !== modified }) });
      }
    }
    for (const r of db.all<{ id: string }>("SELECT id FROM items WHERE library_id = ? AND type = 'show'", libId)) if (!seen.has(r.id)) db.run('DELETE FROM items WHERE id = ? OR grandparent_id = ? OR parent_id = ?', r.id, r.id, r.id);
  });
  db.run('UPDATE libraries SET last_scan_at = ? WHERE id = ?', nowIso(), libId);
  events.broadcast({ type: 'library.updated', libraryId: libId });
  log.info(`Imported ${list?.length ?? 0} series from ${src.name}`);
}

function sourceForItem(item: Row): Row | null {
  if (!item.library_id) return null;
  return db.get('SELECT s.* FROM live_sources s JOIN libraries l ON l.source_id = s.id WHERE l.id = ?', item.library_id) ?? null;
}

/** Lazily fetch full details for IPTV movies and episodes lists for IPTV series. */
export async function ensureIptvDetails(itemId: string): Promise<void> {
  const item = db.get('SELECT i.*, l.type ltype FROM items i JOIN libraries l ON l.id = i.library_id WHERE i.id = ?', itemId);
  if (!item || !String(item.ltype).startsWith('iptv-')) return;
  const target = item.type === 'season' || item.type === 'episode' ? db.get('SELECT * FROM items WHERE id = ?', item.type === 'season' ? item.parent_id : item.grandparent_id) : item;
  if (!target) return;
  const src = sourceForItem(target);
  if (!src) return;
  const art = sourceImage(src);
  const c = creds(src);
  try {
    if (target.type === 'movie' && !target.metadata_fetched_at) {
      const info = await xt.vodInfo(c, target.remote_ref);
      const i = info?.info ?? {};
      const bd = Array.isArray(i.backdrop_path) ? i.backdrop_path[0] : i.backdrop_path;
      const people = [
        ...String(i.cast ?? i.actors ?? '').split(',').map((n) => n.trim()).filter(Boolean).slice(0, 15).map((name) => ({ name, role: null, kind: 'actor', imageUrl: null })),
        ...String(i.director ?? '').split(',').map((n) => n.trim()).filter(Boolean).map((name) => ({ name, role: null, kind: 'director', imageUrl: null })),
      ];
      const genres = String(i.genre ?? '').split(/[,/]/).map((g) => g.trim()).filter(Boolean);
      const rel = i.releasedate ?? i.release_date ?? null;
      db.update('items', target.id, {
        overview: i.plot ?? i.description ?? target.overview, backdrop: bd ? art(bd) : target.backdrop,
        poster: target.poster ?? art(i.movie_image ?? i.cover_big ?? null), duration_ms: i.duration_secs ? i.duration_secs * 1000 : target.duration_ms,
        people: people.length ? JSON.stringify(people) : target.people, genres: genres.length ? JSON.stringify([...new Set([...parseJson<string[]>(target.genres, []), ...genres])]) : target.genres,
        release_date: rel, year: target.year ?? (rel ? parseInt(rel, 10) || null : null), content_rating: i.mpaa_rating || i.age || null,
        trailer_url: i.youtube_trailer ? `https://www.youtube.com/watch?v=${i.youtube_trailer}` : null, original_title: i.o_name && i.o_name !== target.title ? i.o_name : null,
        metadata_fetched_at: nowIso(),
      });
      if (i.duration_secs) db.run('UPDATE media SET duration_ms = ? WHERE item_id = ?', i.duration_secs * 1000, target.id);
    } else if (target.type === 'show') {
      const extra = parseJson<{ stale?: boolean }>(target.extra, {});
      const hasSeasons = db.get('SELECT 1 FROM items WHERE parent_id = ?', target.id);
      if (hasSeasons && !extra.stale && target.metadata_fetched_at) return;
      const info = await xt.seriesInfo(c, target.remote_ref);
      const eps = info?.episodes ? (Array.isArray(info.episodes) ? info.episodes.flat() : Object.values(info.episodes).flat()) : [];
      const now = nowIso();
      db.tx(() => {
        const seasonNums = [...new Set(eps.map((e) => Number(e.season) || 1))].sort((a, b) => a - b);
        for (const sn of seasonNums) {
          const sid = stableId(target.id, 'season', sn);
          const meta = info.seasons?.find((s) => Number(s.season_number) === sn);
          const fields = { library_id: target.library_id, type: 'season', title: meta?.name && !/^season \d+$/i.test(meta.name) ? meta.name : `Season ${sn}`, idx: sn, parent_id: target.id, poster: art(meta?.cover_big || meta?.cover || null), overview: meta?.overview || null };
          if (db.get('SELECT 1 FROM items WHERE id = ?', sid)) db.update('items', sid, { ...fields, updated_at: now });
          else db.insert('items', { id: sid, ...fields, sort_title: fields.title.toLowerCase(), added_at: now, updated_at: now });
        }
        for (const e of eps) {
          const sn = Number(e.season) || 1;
          const sid = stableId(target.id, 'season', sn);
          const eid = stableId(sid, 'xep', e.id);
          const en = Number(e.episode_num) || null;
          const title = (e.title ?? '').replace(new RegExp(`^${(target.title as string).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*-\\s*`, 'i'), '').replace(/^S\d+E\d+\s*-?\s*/i, '').trim() || `Episode ${en ?? ''}`;
          const fields = {
            library_id: target.library_id, type: 'episode', title, sort_title: sortTitle(title), idx: en, parent_idx: sn, parent_id: sid, grandparent_id: target.id,
            overview: e.info?.plot || null, thumb: art(e.info?.movie_image || null), duration_ms: e.info?.duration_secs ? e.info.duration_secs * 1000 : null,
            release_date: e.info?.releasedate || e.info?.air_date || null, community_rating: e.info?.rating ? Number(e.info.rating) || null : null, remote_ref: String(e.id),
          };
          if (db.get('SELECT 1 FROM items WHERE id = ?', eid)) db.update('items', eid, { ...fields, updated_at: now });
          else db.insert('items', { id: eid, ...fields, added_at: now, updated_at: now });
          db.upsert('media', { id: stableId('xmedia', eid), item_id: eid, path: null, remote_url: xt.episodeUrl(c, e.id, e.container_extension || 'mp4'), container: (e.container_extension || 'mp4').toLowerCase(), duration_ms: fields.duration_ms });
        }
        // Episodes and seasons the provider no longer lists are gone (an empty answer removes nothing).
        if (eps.length) {
          const listed = new Set(eps.map((e) => stableId(stableId(target.id, 'season', Number(e.season) || 1), 'xep', e.id)));
          for (const old of db.all<{ id: string }>("SELECT id FROM items WHERE grandparent_id = ? AND type = 'episode'", target.id)) if (!listed.has(old.id)) db.run('DELETE FROM items WHERE id = ?', old.id);
          db.run("DELETE FROM items WHERE parent_id = ? AND type = 'season' AND NOT EXISTS (SELECT 1 FROM items e WHERE e.parent_id = items.id)", target.id);
        }
        db.update('items', target.id, { metadata_fetched_at: now, extra: JSON.stringify({ ...extra, stale: false }) });
      });
    }
  } catch (e) {
    log.warn(`Could not load IPTV details for ${target.title}: ${(e as Error).message}`);
  }
}

/* ---------------------------- channels/EPG -------------------------- */

export function listCategories(user: User, sourceId?: string): ChannelCategory[] {
  assertLive(user);
  const rows = db.all(
    `SELECT cat.*, (SELECT COUNT(*) FROM channels c WHERE c.category_id = cat.id AND c.hidden = 0) n FROM channel_categories cat JOIN live_sources s ON s.id = cat.source_id
     WHERE s.enabled = 1 AND cat.kind = 'live' ${sourceId ? 'AND cat.source_id = ?' : ''} ${user.isAdmin ? '' : 'AND cat.hidden = 0'} ORDER BY s.name, cat.sort_order, cat.name`,
    ...(sourceId ? [sourceId] : []));
  const list = rows.map((r) => ({ id: r.id, sourceId: r.source_id, name: r.name, channelCount: r.n, hidden: !!r.hidden, sortOrder: r.sort_order }));
  if (sourceId || !failoverMode()) return list;
  // Fallback mode shows each channel once across sources, so categories with the same name ("HD" on both
  // HDHomeRuns) are one category too: the first source's entry stands for all of them (see channelWhere).
  const byName = new Map<string, ChannelCategory>();
  for (const c of list) {
    const k = c.name.trim().toLowerCase();
    const seen = byName.get(k);
    if (!seen) byName.set(k, { ...c });
    else seen.channelCount = Math.max(seen.channelCount, c.channelCount);
  }
  return [...byName.values()];
}

export function updateCategory(id: string, patch: { hidden?: boolean; sortOrder?: number; name?: string }): ChannelCategory {
  const r = db.get('SELECT * FROM channel_categories WHERE id = ?', id);
  if (!r) throw notFound('Category not found');
  const p: Row = {};
  if (patch.hidden !== undefined) p.hidden = patch.hidden;
  if (patch.sortOrder !== undefined) p.sort_order = patch.sortOrder;
  if (patch.name) p.name = patch.name;
  db.update('channel_categories', id, p);
  const n = db.get<{ n: number }>('SELECT COUNT(*) n FROM channels WHERE category_id = ?', id)!.n;
  const u = db.get('SELECT * FROM channel_categories WHERE id = ?', id)!;
  return { id, sourceId: u.source_id, name: u.name, channelCount: n, hidden: !!u.hidden, sortOrder: u.sort_order };
}

export function channelWhere(user: User, q: ChannelQuery & { favorite?: boolean | string; dedupe?: boolean }): { sql: string; params: any[] } {
  const where = ['s.enabled = 1'];
  const params: any[] = [];
  if (!user.isAdmin) where.push('c.hidden = 0', 'COALESCE((SELECT hidden FROM channel_categories x WHERE x.id = c.category_id), 0) = 0');
  if (q.sourceId) where.push('c.source_id = ?'), params.push(q.sourceId);
  if (q.categoryId && !q.sourceId && failoverMode()) {
    // A category merged by name across sources (listCategories): channels from any source's category of that name.
    where.push(`c.category_id IN (SELECT x.id FROM channel_categories x WHERE lower(trim(x.name)) = (SELECT lower(trim(y.name)) FROM channel_categories y WHERE y.id = ?))`);
    params.push(q.categoryId);
  } else if (q.categoryId) where.push('c.category_id = ?'), params.push(q.categoryId);
  if (q.search) where.push('c.name LIKE ?'), params.push(`%${q.search}%`);
  if (String(q.favorite) === 'true') where.push('EXISTS (SELECT 1 FROM channel_favorites f WHERE f.channel_id = c.id AND f.user_id = ?)'), params.push(user.id);
  if (q.kind === 'radio' || q.kind === 'tv') where.push(`${RADIO_SQL('c')} ${q.kind === 'radio' ? '<>' : '='} 0`);
  // Fallback mode: one entry per channel, from the oldest source that has it (the others are its backups).
  if (q.dedupe && !q.sourceId && failoverMode()) {
    where.push(`NOT EXISTS (SELECT 1 FROM channels d JOIN live_sources ds ON ds.id = d.source_id
      WHERE ds.enabled = 1 AND d.hidden = 0 AND d.source_id <> c.source_id AND ds.rowid < s.rowid AND ${DUP_KEY('d')} = ${DUP_KEY('c')})`);
  }
  return { sql: where.join(' AND '), params };
}

export function listChannels(user: User, q: ChannelQuery & { favorite?: boolean | string }): Paged<Channel> {
  assertLive(user);
  const limit = toInt(q.limit, 200, 1, 2000);
  const offset = toInt(q.offset, 0, 0);
  const w = channelWhere(user, { ...q, dedupe: true });
  const total = db.get<{ n: number }>(`SELECT COUNT(*) n FROM channels c JOIN live_sources s ON s.id = c.source_id WHERE ${w.sql}`, ...w.params)!.n;
  // The profile's own order first (setChannelOrder), then the server's channel numbers.
  const rows = db.all(
    `${CHANNEL_SELECT} WHERE ${w.sql} ORDER BY COALESCE((SELECT o.position FROM user_channel_order o WHERE o.user_id = ? AND o.channel_id = c.id), ${UNORDERED}),
       COALESCE(json_extract(c.custom,'$.number'), c.number), c.sort_order LIMIT ? OFFSET ?`,
    user.id, ...w.params, user.id, limit, offset,
  );
  const items = rows.map(toChannel);
  if (failoverMode() && !q.sourceId) attachBackups(items, rows);
  if (String(q.withEpg) !== 'false') attachNowNext(items, rows);
  if (user.isAdmin && String(q.guideStatus) === 'true') {
    const has = epg.channelsWithGuide(items.map((c) => c.id));
    for (const c of items) c.hasGuide = has.has(c.id);
  }
  return { items, total, limit, offset };
}

/** Fallback mode: how many other sources carry each listed channel. */
function attachBackups(channels: Channel[], rows: Row[]) {
  if (!channels.length || db.get<{ n: number }>('SELECT COUNT(*) n FROM live_sources WHERE enabled = 1')!.n < 2) return;
  const counts = new Map(db.all<{ k: string; n: number }>(
    `SELECT ${DUP_KEY('c')} k, COUNT(DISTINCT c.source_id) n FROM channels c JOIN live_sources s ON s.id = c.source_id
     WHERE s.enabled = 1 AND c.hidden = 0 GROUP BY k HAVING n > 1`).map((r) => [r.k, r.n]));
  if (!counts.size) return;
  const ids = rows.map((r) => r.id as string);
  const keys = new Map(db.all<{ id: string; k: string }>(`SELECT c.id, ${DUP_KEY('c')} k FROM channels c WHERE c.id IN (${ids.map(() => '?').join(',')})`, ...ids).map((r) => [r.id, r.k]));
  channels.forEach((c) => {
    const n = counts.get(keys.get(c.id) ?? '');
    if (n) c.backups = n - 1;
  });
}

/** A channel row the user may access (hidden channels/categories and disabled sources excluded for non-admins). */
export function accessibleChannelRow(user: User, id: string): Row {
  assertLive(user);
  const w = channelWhere(user, {});
  const r = db.get(`SELECT c.* FROM channels c JOIN live_sources s ON s.id = c.source_id WHERE c.id = ? AND ${w.sql}`, id, ...w.params);
  if (!r) throw notFound('Channel not found');
  return r;
}

/**
 * A running live session may go on: the user may still watch Live TV and the channel is still theirs to watch. A
 * channel that no longer exists at all was replaced by a source refresh (the provider renumbered it): the session was
 * allowed when it started, and stopping it would cut the picture mid-programme.
 */
export function liveChannelStillAllowed(user: User, id: string) {
  assertLive(user);
  if (!db.get('SELECT 1 FROM channels WHERE id = ?', id)) return;
  accessibleChannelRow(user, id);
}

/**
 * Channels a DVR series rule may record for its owner: the rule's channel, or (a rule for any channel) every channel
 * that is not hidden and not in a hidden category. Always limited to what the owner may watch (enabled source, Live TV
 * allowed, hidden channels/categories only for admins); throws when the owner may not watch Live TV at all.
 */
export function ruleChannelRows(user: User, channelId: string | null): Row[] {
  assertLive(user);
  const w = channelWhere(user, {});
  const own = channelId ? 'c.id = ?' : 'c.hidden = 0 AND COALESCE((SELECT hidden FROM channel_categories x WHERE x.id = c.category_id), 0) = 0';
  return db.all(`SELECT c.* FROM channels c JOIN live_sources s ON s.id = c.source_id WHERE ${own} AND ${w.sql}`, ...(channelId ? [channelId] : []), ...w.params);
}

export function getChannel(user: User, id: string): Channel {
  accessibleChannelRow(user, id);
  const r = db.get(`${CHANNEL_SELECT} WHERE c.id = ?`, user.id, id);
  if (!r) throw notFound('Channel not found');
  const c = toChannel(r);
  attachNowNext([c], [r]);
  return c;
}

export function updateChannel(id: string, patch: { number?: number; name?: string; hidden?: boolean; epgChannelId?: string; logoUrl?: string; radio?: boolean | null }): void {
  const r = db.get('SELECT * FROM channels WHERE id = ?', id);
  if (!r) throw notFound('Channel not found');
  const custom = parseJson<Record<string, unknown>>(r.custom, {});
  if (patch.number !== undefined) custom.number = patch.number;
  if (patch.name !== undefined) custom.name = patch.name || undefined;
  if (patch.epgChannelId !== undefined) custom.epgChannelId = patch.epgChannelId || undefined;
  if (patch.logoUrl !== undefined) custom.logo = patch.logoUrl || undefined;
  if (patch.radio !== undefined) custom.radio = typeof patch.radio === 'boolean' ? patch.radio : undefined;
  if (patch.epgChannelId !== undefined) {
    // A bare guide id (older API): resolved against the guides by priority. PUT /livetv/channels/:id/match picks a guide too.
    delete custom.epgSourceId;
    delete custom.epgNone;
  }
  db.run('UPDATE channels SET custom = ?, hidden = ? WHERE id = ?', JSON.stringify(custom), patch.hidden ?? r.hidden, id);
  if (patch.epgChannelId !== undefined) epg.resolveMatches([id]);
}

/** Position given to channels the profile hasn't arranged: after every arranged one. */
const UNORDERED = 1_000_000_000;
const MAX_ORDERED = 5000;

/** The profile's own channel order (ids, first to last); empty = the server's order. */
export function channelOrder(user: User): { channelIds: string[] } {
  assertLive(user);
  return { channelIds: db.all<{ channel_id: string }>('SELECT channel_id FROM user_channel_order WHERE user_id = ? ORDER BY position', user.id).map((r) => r.channel_id) };
}

/**
 * Arrange channels for this profile only: `channelIds` first, in that order; channels left out follow in the server's
 * order. An empty list goes back to the server's order. Unknown ids and repeats are skipped.
 */
export function setChannelOrder(user: User, channelIds: unknown): { channelIds: string[] } {
  assertLive(user);
  if (!Array.isArray(channelIds)) throw badRequest('channelIds must be a list');
  const ids = [...new Set(channelIds.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 200))].slice(0, MAX_ORDERED);
  const known = new Set<string>();
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    for (const r of db.all<{ id: string }>(`SELECT id FROM channels WHERE id IN (${part.map(() => '?').join(',')})`, ...part)) known.add(r.id);
  }
  const keep = ids.filter((id) => known.has(id));
  db.tx(() => {
    db.run('DELETE FROM user_channel_order WHERE user_id = ?', user.id);
    keep.forEach((id, i) => db.run('INSERT INTO user_channel_order (user_id, channel_id, position) VALUES (?, ?, ?)', user.id, id, i));
  });
  return { channelIds: keep };
}

export function setChannelFavorite(user: User, id: string, fav: boolean) {
  if (!db.get('SELECT 1 FROM channels WHERE id = ?', id)) throw notFound('Channel not found');
  if (fav) db.run('INSERT OR IGNORE INTO channel_favorites (user_id, channel_id) VALUES (?, ?)', user.id, id);
  else db.run('DELETE FROM channel_favorites WHERE user_id = ? AND channel_id = ?', user.id, id);
  return { favorite: fav };
}

function recordingMap(ids: string[]): Map<string, string> {
  if (!ids.length) return new Map();
  const rows = db.all<{ id: string; program_id: string }>(`SELECT id, program_id FROM recordings WHERE program_id IN (${ids.map(() => '?').join(',')}) AND status IN ('scheduled','recording','completed')`, ...ids);
  return new Map(rows.map((r) => [r.program_id, r.id]));
}

export function channelPrograms(user: User, id: string, start?: string, end?: string): Program[] {
  const r = accessibleChannelRow(user, id);
  const epg = effEpg(r);
  if (!epg) return [];
  const s = start ?? new Date(Date.now() - 3 * 3600000).toISOString();
  const e = end ?? new Date(Date.now() + 24 * 3600000).toISOString();
  const rows = db.all('SELECT * FROM programs WHERE epg_channel_id = ? AND end > ? AND start < ? ORDER BY start', epg, s, e);
  const recs = recordingMap(rows.map((x) => x.id));
  return rows.map((p) => ({ ...toProgram(p, id), recordingId: recs.get(p.id) ?? null }));
}

export function guide(user: User, q: { start?: string; end?: string; categoryId?: string; favorite?: string; offset?: number; limit?: number; sourceId?: string; kind?: 'tv' | 'radio' }): GuideResponse {
  assertLive(user);
  const start = q.start ? new Date(q.start) : new Date(Date.now() - 30 * 60000);
  const end = q.end ? new Date(q.end) : new Date(start.getTime() + 6.5 * 3600000);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw badRequest('Invalid time range');
  if (end.getTime() - start.getTime() > 3 * 86400000) throw badRequest('Guide window too large (max 3 days)');
  const ch = listChannels(user, { categoryId: q.categoryId, favorite: q.favorite as any, offset: q.offset, limit: q.limit ?? 300, withEpg: false, sourceId: q.sourceId, kind: q.kind });
  // Programme keys: the channel's matched guide (with time shift), not the display id.
  const epgByChannel = new Map<string, string>();
  const ids = ch.items.map((c) => c.id);
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    for (const r of db.all(`SELECT id, custom, epg_channel_id, guide_status, guide_key FROM channels WHERE id IN (${chunk.map(() => '?').join(',')})`, ...chunk)) {
      const k = effEpg(r);
      if (k) epgByChannel.set(r.id, k);
    }
  }
  const epgIds = [...new Set(epgByChannel.values())];
  const programs: Program[] = [];
  if (epgIds.length) {
    const rows = db.all(`SELECT * FROM programs WHERE epg_channel_id IN (${epgIds.map(() => '?').join(',')}) AND end > ? AND start < ? ORDER BY start`, ...epgIds, start.toISOString(), end.toISOString());
    const byEpg = new Map<string, Row[]>();
    for (const r of rows) (byEpg.get(r.epg_channel_id) ?? byEpg.set(r.epg_channel_id, []).get(r.epg_channel_id)!).push(r);
    const recs = recordingMap(rows.map((r) => r.id));
    for (const c of ch.items) {
      for (const r of byEpg.get(epgByChannel.get(c.id) ?? '') ?? []) programs.push({ ...toProgram(r, c.id), recordingId: recs.get(r.id) ?? null });
    }
  }
  return { start: start.toISOString(), end: end.toISOString(), channels: ch.items, programs };
}

export function searchLive(user: User, q: string, limit = 20): { channels: Channel[]; programs: Program[] } {
  if (!getBranding().features.liveTv || (!user.allowLiveTv && !user.isAdmin)) return { channels: [], programs: [] };
  const channels = listChannels(user, { search: q, limit }).items;
  const now = nowIso();
  const rows = db.all(
    `SELECT p.*, MIN(c.id) cid FROM programs p JOIN channels c ON (${epg.EFF_EPG_SQL}) = p.epg_channel_id JOIN live_sources s ON s.id = c.source_id
     WHERE s.enabled = 1 AND c.hidden = 0 AND COALESCE((SELECT hidden FROM channel_categories x WHERE x.id = c.category_id), 0) = 0 AND p.title LIKE ? AND p.end > ? GROUP BY p.id ORDER BY p.start, p.id LIMIT ?`, `%${q}%`, now, limit);
  return { channels, programs: rows.map((r) => toProgram(r, r.cid)) };
}

/* ------------------------------ playback ---------------------------- */

interface SharedLive {
  job: TranscodeJob;
  refs: number;
  sourceId: string;
  /** Resolves once the playlist is up; rejects (502) when the channel does not start. */
  ready: Promise<unknown>;
}
/** Tuner sharing: one upstream connection per channel, shared by every viewer. */
const sharedLive = new Map<string, SharedLive>();
const upstreamCounts = new Map<string, number>();

/**
 * The channel's shared job, dropping one that has ended (its upstream dropped and reconnecting gave up, or a catch-up
 * stream finished), so the next viewer gets a fresh one. A job that is reconnecting is still the channel's.
 */
function liveShared(key: string): SharedLive | undefined {
  const sh = sharedLive.get(key);
  if (sh && sh.job.ended) {
    sharedLive.delete(key);
    // Viewers still on it stop it when they leave (onStop); with none left it goes now.
    if (sh.refs <= 0) sh.job.stop();
    return undefined;
  }
  return sh;
}

/**
 * Live re-encodes are encoders like a film's transcode (a remux only copies): one per shared job, however many watch
 * it. Not counted: a job kept warm for channel flipping (nobody on it), or one only `except` sessions are on.
 */
countEncoders('live', (except) => [...sharedLive.values()].filter((sh) => {
  if (sh.job.opts.videoCopy || sh.job.ended) return false;
  const leaving = except ? [...except].filter((id) => liveJobBySession.get(id) === sh.job).length : 0;
  return sh.refs > leaving;
}).length);

export const activeUpstreams = (sourceId: string) => (upstreamCounts.get(sourceId) ?? 0) + [...sharedLive.keys()].filter((k) => liveShared(k)?.sourceId === sourceId).length;

/** Transcode job ids (directories) of live remuxes in use: shared channel jobs and the jobs viewers still hold. */
export const liveJobIds = (): string[] => [...new Set([...[...sharedLive.values()].map((s) => s.job.id), ...[...liveJobBySession.values()].map((j) => j.id)])];

/** Proxied MPEG-TS connections by the play session they serve; one is closed when its session stops (routes/livetv). */
export const proxiedStreams = new Map<string, { sourceId: string; close: () => void }[]>();
bus.on('playback.stop', (s: PlaySession) => {
  for (const c of proxiedStreams.get(s.id) ?? []) c.close();
  proxiedStreams.delete(s.id);
});

/**
 * Server shutdown (SIGINT / SIGTERM): stop every live channel job, those kept warm for channel-flipping too. Stopping
 * the sessions (stopAllSessions) only starts a channel's 15-second keep-warm, which the exit cut short, leaving its
 * ffmpeg to the operating system. Returns how many were stopped.
 */
export function stopAllLive(): number {
  const jobs = [...sharedLive.values()];
  sharedLive.clear();
  for (const sh of jobs) sh.job.stop();
  return jobs.length;
}

/**
 * Stop the channels of a source this server keeps warm for channel-flipping (nobody watches them): each holds a tuner
 * or a provider connection. Returns how many were stopped.
 */
function dropWarmJobs(sourceId: string): number {
  let n = 0;
  for (const [key, sh] of [...sharedLive]) {
    if (sh.sourceId !== sourceId || sh.refs > 0) continue;
    sharedLive.delete(key);
    sh.job.stop();
    n++;
  }
  return n;
}

/**
 * Refuse a new upstream connection when the source is at its limit. Before refusing, channels kept warm for
 * channel-flipping (no viewers) give their connection up, and with `ctx` the requesting device's own live
 * session, which the new one replaces, doesn't count: its shared channel (when nobody else watches it) stops
 * now, and its proxied stream closes when the session is replaced.
 */
export function checkConnectionLimit(src: Row, ctx?: AuthContext, multiview = false) {
  const refusal = connectionRefusal(src, ctx, multiview, true);
  if (refusal) throw refusal;
}

/**
 * The refusal checkConnectionLimit gives, or null. With `free`, it stops what it counts as freed (channels kept warm,
 * this device's own job); without, it only says whether the source is full even after those (stopping nothing).
 */
function connectionRefusal(src: Row, ctx: AuthContext | undefined, multiview: boolean, free: boolean): HttpError | null {
  const max = src.max_connections;
  let active = max ? activeUpstreams(src.id) : 0; // drops ended jobs from sharedLive, so the loops below see live ones
  if (!max || active < max) return null;
  const drop = (key: string, sh: SharedLive) => {
    active--;
    if (!free) return;
    sharedLive.delete(key);
    sh.job.stop();
  };
  for (const [key, sh] of [...sharedLive]) if (sh.sourceId === src.id && sh.refs <= 0) drop(key, sh);
  let own = 0;
  if (ctx) {
    const mine = replacedSessionIds(ctx.deviceRowId, { multiview });
    for (const [key, sh] of [...sharedLive]) {
      if (sh.sourceId !== src.id || sh.refs <= 0 || active < max) continue;
      const held = [...mine].filter((id) => liveJobBySession.get(id) === sh.job).length;
      if (held && held >= sh.refs) drop(key, sh);
    }
    for (const id of mine) own += (proxiedStreams.get(id) ?? []).filter((c) => c.sourceId === src.id).length;
  }
  if (active - own < max) return null;
  // tuner_busy only for tuners: players say "All the tuners are in use" for it. An IPTV provider's limit has its own
  // code, source_busy: players say the provider's connections are in use (this text is for logs and older apps).
  return new HttpError(503, `All ${max} connection(s) to "${src.name}" are in use. Stop another live stream and try again.`, isBroadcastSource(src.type) ? 'tuner_busy' : 'source_busy');
}

export function channelStreamUrl(r: Row, catchup?: { start: Date; durationMin: number }): string {
  if (!catchup) {
    const s = db.get('SELECT * FROM live_sources WHERE id = ?', r.source_id);
    return s && tuners.isTunerType(s.type) ? tuners.tunerStreamUrl(s, r.stream_url) : r.stream_url;
  }
  const src = getSourceRow(r.source_id);
  if (src.type === 'xtream') return xt.timeshiftUrl(creds(src), r.remote_id, catchup.start, catchup.durationMin, sourceTimezones.get(src.id) ?? parseJson<any>(src.account_info, null)?.timezone ?? null);
  const custom = parseJson<Record<string, any>>(r.custom, {});
  const url = m3uCatchupUrl({ url: r.stream_url, catchup: custom.catchup ?? null, catchupSource: custom.catchupSource ?? null }, catchup.start, catchup.durationMin);
  if (!url || !isSafeRemoteUrl(url)) throw badRequest('This channel does not support catch-up');
  return url;
}

/** FFmpeg input options for a channel's upstream (User-Agent; RTSP transport for SAT>IP). */
export function channelInputArgs(r: Row, url: string = r.stream_url): string[] {
  const s = db.get('SELECT * FROM live_sources WHERE id = ?', r.source_id);
  return [...(s ? tuners.tunerInputArgs(s, url) : []), '-user_agent', channelUserAgent(r)];
}

/**
 * Open a channel's upstream as an MPEG-TS byte stream for the restream endpoint: plain fetch for IPTV, the
 * authenticating client for tuner boxes, an FFmpeg remux for RTSP (SAT>IP).
 */
export async function openChannelStream(r: Row, url: string, signal: AbortSignal): Promise<Readable> {
  const src = getSourceRow(r.source_id);
  if (tuners.isTunerType(src.type)) {
    try {
      return await tuners.openTunerStream(src, url, channelUserAgent(r), signal);
    } catch (e) {
      if (signal.aborted) throw e;
      throw new HttpError(502, (e as Error).message, 'stream_failed');
    }
  }
  const res = await fetch(url, { headers: { 'User-Agent': channelUserAgent(r) }, signal, redirect: 'follow' });
  if (!res.ok) {
    void res.body?.cancel().catch(() => {});
    // An HDHomeRun says why in X-HDHomeRun-Error: a 503 is "no signal" (806, 807) as well as "all tuners in use" (805).
    const hd = src.type === 'hdhomerun' ? hdhrError(src, r.name, { status: res.status, ...parseHdhrError(res.headers.get('x-hdhomerun-error')) }) : null;
    if (hd) throw hd;
    if (res.status === 503) throw new HttpError(503, 'All the tuners on this source are in use', 'tuner_busy');
  }
  if (!res.ok || !res.body) throw notFound(`Provider returned ${res.status}`);
  return Readable.fromWeb(res.body as any);
}

function channelUserAgent(r: Row): string {
  const custom = parseJson<Record<string, any>>(r.custom, {});
  const src = db.get<{ user_agent: string | null }>('SELECT user_agent FROM live_sources WHERE id = ?', r.source_id);
  return custom.userAgent || src?.user_agent || USER_AGENT;
}

/**
 * A play request as playChannel takes it. `restreamOnly` (the Jellyfin apps; Vibe's own routes never set it): never
 * hand the provider's address to the player (deliveries 1 and the direct branch of 2), so the stream is always Vibe's.
 */
type LiveChannelRequest = LivePlayRequest & { deviceProfile?: { containers?: string[] }; restreamOnly?: boolean };

export async function playChannel(ctx: AuthContext, channelId: string, req: LiveChannelRequest, remoteAddr: string | null, hints?: ClientHints): Promise<PlaybackInfo> {
  const asked = accessibleChannelRow(ctx.user, channelId);
  assertCanStartSession(ctx, remoteAddr, !!req.multiview && !req.catchupStart);
  const channel = getChannel(ctx.user, channelId);
  let catchup: { start: Date; durationMin: number } | undefined;
  if (req.catchupStart) {
    if (!asked.has_archive) throw badRequest('This channel does not support catch-up');
    const st = new Date(req.catchupStart);
    if (Number.isNaN(st.getTime()) || st.getTime() > Date.now()) throw badRequest('Invalid catch-up start time');
    catchup = { start: st, durationMin: req.catchupDurationMin ?? Math.max(30, Math.ceil((Date.now() - st.getTime()) / 60000)) };
  }
  // Fallback mode: the same channel on another source when this one's tuners are all in use (or it won't start).
  const rows = await channelCandidates(asked, { catchup: !!catchup });
  const retried = new Set<number>();
  // A copy refused this viewer's quality for want of a tuner, a connection or an encoder.
  let full = false;
  for (let i = 0; ; i++) {
    let pi: Awaited<ReturnType<typeof playChannelOn>>;
    try {
      pi = await playChannelOn(ctx, channelId, channel, rows[i]!, req, catchup, remoteAddr, hints);
    } catch (e) {
      // A provider that refused one more stream while this channel runs on it at another quality: most likely its
      // connection limit, which Vibe knows only when it was entered (M3U) or read from the provider (Xtream, tuners).
      const refusedHere = e instanceof HttpError && e.code === 'stream_failed';
      const onCopy = refusedHere ? channelJobsOn(rows[i]!) : [];
      // A catch-up stream of the channel (any programme, any device) holds a connection too; it is never joined.
      const catchupOn = refusedHere ? channelJobsOn(rows[i]!, true) : [];
      // A job of it this viewer can join (joinOtherQuality): the copy only for a player that takes it, a re-encode
      // only one someone watches. Never for catch-up: a live job can't serve a device's catch-up.
      const takesCopy = !liveNeedsReencode({
        radio: isRadioRow(rows[i]!), broadcast: isBroadcastSource(getSourceRow(rows[i]!.source_id).type), videoCodec: rows[i]!.video_codec ?? null,
        reencode: req.reencode, capabilities: req.capabilities, platform: ctx.device.platform,
      });
      const joinable = !catchup && onCopy.some((sh) => (sh.job.opts.videoCopy ? takesCopy : sh.refs > 0));
      // Every tuner in use, some by channels this server keeps warm for flipping back (nobody watching), or the
      // provider refused while the channel runs there in nothing this viewer can join (kept warm, say): give the warm
      // ones up and ask the same device once more, after a moment for it to free them.
      const warm = !retried.has(i) && (isSourceBusy(e) || (onCopy.length + catchupOn.length > 0 && !joinable)) ? dropWarmJobs(rows[i]!.source_id) : 0;
      if (warm > 0) {
        retried.add(i);
        const name = getSourceRow(rows[i]!.source_id).name;
        log.info(`${channel.name}: ${isSourceBusy(e) ? `every tuner on "${name}" is in use` : `"${name}" refused one more stream`}; stopped ${warm} channel(s) kept warm there, trying again`);
        await sleep(liveRetryDelay.ms);
        i--;
        continue;
      }
      const encoderBusy = e instanceof HttpError && e.code === 'transcoder_busy';
      full ||= isSourceBusy(e) || encoderBusy || joinable;
      // No encoder free for this copy: the next copy may need none (a player that decodes it as sent).
      if (i >= rows.length - 1 || !(isTunerFailure(e) || encoderBusy)) {
        let failed = e;
        if (full) {
          try {
            const pi = await joinOtherQuality(ctx, channelId, channel, rows, req, catchup, remoteAddr, hints);
            if (pi) return pi;
          } catch (e2) {
            failed = e2;
          }
        }
        // Catch-up is never moved to another source (channelCandidates): nothing to explain there.
        if (rows.length === 1 && !catchup && isSourceBusy(failed)) {
          const why = noBackupReason(asked);
          if (why) log.info(`${channel.name}: not tried on another source: ${why}`);
        }
        // One line per failed start, naming the person and the device (a player retrying in a loop shows up here).
        log.warn(`Live${catchup ? ' catch-up' : ''} "${channel.name}" did not start for ${ctx.user.displayName} on ${clientLabel(ctx.device)}: ${(failed as Error).message}`);
        throw failed;
      }
      log.info(`${channel.name}: ${(e as Error).message.replace(/\.$/, '')}; trying "${getSourceRow(rows[i + 1]!.source_id).name}"`);
      continue;
    }
    logLiveStart(ctx, channel.name, pi.sessionId, !!catchup);
    return pi;
  }
}

/** The live jobs of this copy of the channel, at any quality; with `catchup`, its catch-up jobs instead (per device). */
const channelJobsOn = (r: Row, catchup = false) => [...sharedLive.keys()]
  .filter((k) => (catchup ? k.startsWith(`${r.id}@`) : k === r.id || k.startsWith(`${r.id}#`)))
  .map(liveShared).filter((sh): sh is SharedLive => !!sh);

/**
 * Each quality of a live channel is its own job, holding its own upstream (and encoder). When no copy of the channel
 * had room for this viewer's quality (playChannel, every copy tried), rather than an error as 1.0.32 gave (1.0.31
 * shared one job per channel): the channel's job at the nearest other quality running on any copy, and then, for a
 * player that decodes the channel itself but was to be lowered, the full-rate copy where a copy has a connection (the
 * encoders were what was missing). Neither needs an encoder more. The user's max bitrate and the remote limit can be
 * exceeded here: any picture beats an error. undefined: nothing to join or start.
 */
async function joinOtherQuality(
  ctx: AuthContext, channelId: string, channel: Channel, rows: Row[], req: LiveChannelRequest,
  catchup: { start: Date; durationMin: number } | undefined, remoteAddr: string | null, hints?: ClientHints,
): Promise<PlaybackInfo | undefined> {
  // Rank by rank across every copy: rank n is the same quality on each (playChannelOn's candidates), so the nearest
  // quality running anywhere wins over a farther one on the first copy.
  const attempts: LiveFallback[] = [...Array.from({ length: LIVE_QUALITIES.length + 2 }, (_, rank) => ({ rank })), { copy: true }];
  for (const how of attempts) {
    for (const r of rows) {
      let pi: PlaybackInfo;
      try {
        pi = await playChannelOn(ctx, channelId, channel, r, req, catchup, remoteAddr, hints, how);
      } catch (e) {
        // Nothing of the channel to join on this copy (or it would not start): the next. Anything else (the account's
        // stream limit, say) is the answer.
        if (isTunerFailure(e)) continue;
        throw e;
      }
      const job = liveJobBySession.get(pi.sessionId);
      log.info(`${channel.name}: no copy had room for ${ctx.user.displayName}'s quality on ${clientLabel(ctx.device)}; ${'copy' in how ? 'started the full-rate copy' : `joined the one running at ${job?.opts.videoCopy ? 'full rate (copy)' : `${job?.opts.bitrate} kbps`}`} on "${getSourceRow(r.source_id).name}"`);
      logLiveStart(ctx, channel.name, pi.sessionId, !!catchup);
      return pi;
    }
  }
  return undefined;
}

/** How playChannelOn serves a viewer once no copy had room for its quality: join the candidate of this rank, or the copy. */
type LiveFallback = { rank: number } | { copy: true };

/** The pause before asking a tuner again after giving up this server's warm channels on it (a test shortens it). */
export const liveRetryDelay = { ms: 500 };

/**
 * Whether a live channel is re-encoded for this player rather than copied for it to decode itself. Radio never (no
 * video); reencode 'always' always (a player's last try). A player that says what it decodes (`capabilities`) gets the
 * copy unless the channel's codec is known (HDHomeRun lineups) and not one it decodes, or the channel is broadcast
 * video (interlaced, as tuners send it) and it takes progressive video only. Players that don't say (older apps) keep
 * the earlier rule: 'broadcast', and the iPhone, iPad and Apple TV apps by default, re-encode tuner channels.
 */
export function liveNeedsReencode(o: {
  radio: boolean; broadcast: boolean; videoCodec: string | null; reencode?: LivePlayRequest['reencode'];
  capabilities?: LiveDecodeCapabilities | null; platform: string;
}): boolean {
  if (o.radio) return false;
  if (o.reencode === 'always') return true;
  const caps = o.capabilities;
  if (caps && Array.isArray(caps.videoCodecs)) {
    const codec = videoCodecName(o.videoCodec);
    if (codec && !caps.videoCodecs.some((c) => videoCodecName(c) === codec)) return true;
    return o.broadcast && caps.interlaced !== true;
  }
  const mode = o.reencode ?? (o.platform === 'ios' || o.platform === 'tvos' ? 'broadcast' : undefined);
  return mode === 'broadcast' && o.broadcast;
}

/** The most codec names a player may list in `capabilities.videoCodecs`. */
const MAX_CAPABILITY_CODECS = 16;

/**
 * A play request's `capabilities` (POST /livetv/channels/:id/play), checked: undefined when it has none, a 400 when it
 * is not `{ videoCodecs: [short names], interlaced: true | false }`.
 */
export function liveCapabilities(v: unknown): LiveDecodeCapabilities | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'object' || Array.isArray(v)) throw badRequest('capabilities must be an object');
  const { videoCodecs, interlaced } = v as Record<string, unknown>;
  if (!Array.isArray(videoCodecs) || videoCodecs.length > MAX_CAPABILITY_CODECS || !videoCodecs.every((c) => typeof c === 'string' && c.trim().length > 0 && c.length <= 32)) {
    throw badRequest(`capabilities.videoCodecs must be a list of at most ${MAX_CAPABILITY_CODECS} codec names`);
  }
  if (typeof interlaced !== 'boolean') throw badRequest('capabilities.interlaced must be true or false');
  return { videoCodecs: [...new Set(videoCodecs.map((c: string) => c.trim().toLowerCase()))], interlaced };
}

/** Live re-encode qualities (video kbps), the 1080p-and-below rungs of a film's ladder (abr.ts). The first is the default. */
const LIVE_QUALITIES = [
  { height: 1080, kbps: 8000 }, { height: 720, kbps: 4000 }, { height: 480, kbps: 1500 }, { height: 360, kbps: 720 },
] as const;

/**
 * What a live re-encode is sent at for this viewer: 1080p at 8 Mbps, lowered like a film's transcode (abr.ts
 * bitrateCaps) to the user's max bitrate, the remote limit (viewers outside the LAN) and 80 % of the bandwidth the
 * player measured. Before 1.0.32 every viewer got 8 Mbps, and a phone on mobile data ran dry and froze.
 */
export function liveQuality(i: { isLocal: boolean; userMax?: number | null; remoteMax?: number | null; measuredKbps?: number | null }): { height: number; kbps: number } {
  const { decisionKbps } = bitrateCaps(i);
  return LIVE_QUALITIES.find((q) => q.kbps <= decisionKbps) ?? LIVE_QUALITIES[LIVE_QUALITIES.length - 1];
}

/** A play request's `measuredBandwidth` (kbps), checked: undefined when it has none, a 400 when not a positive number. */
export function liveMeasuredBandwidth(v: unknown): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > 10_000_000) throw badRequest('measuredBandwidth must be a positive number of kbps');
  return v;
}

/** One line per channel started, like a film's: who, which channel, on what, and how it reaches the player. */
function logLiveStart(ctx: AuthContext, channelName: string, sessionId: string, catchup: boolean) {
  const how = getSession(sessionId)?.details?.stream.delivery ?? 'started';
  const enc = liveJobBySession.get(sessionId)?.info;
  const encoder = enc && enc.videoCodec !== 'copy' ? ` with ${enc.videoCodec} (${enc.hwAccel === 'none' ? 'software' : enc.hwAccel})${enc.bitrate ? `, ${enc.bitrate} kbps` : ''}` : '';
  log.info(`${ctx.user.displayName} → live${catchup ? ' catch-up' : ''} "${channelName}" on ${clientLabel(ctx.device)}: ${how}${encoder}`);
}

async function playChannelOn(
  ctx: AuthContext, channelId: string, channel: Channel, r: Row, req: LiveChannelRequest,
  catchup: { start: Date; durationMin: number } | undefined, remoteAddr: string | null, hints?: ClientHints,
  /** Once no copy had room for this viewer's quality (joinOtherQuality): a job to join, or the copy to start. */
  fallback?: LiveFallback,
): Promise<PlaybackInfo> {
  const src = getSourceRow(r.source_id);
  const radio = isRadioRow(r);
  const upstream = channelStreamUrl(r, catchup);
  const q = `?token=${encodeURIComponent(ctx.token)}`;
  const local = !!remoteAddr && isLocalAddress(remoteAddr);
  // Tuner boxes are always restreamed (device credentials, RTSP).
  if (tuners.isTunerType(src.type)) src.proxy_streams = 1;
  // A stream Vibe serves itself goes out at what this viewer's connection carries (liveQuality): a restreamed one, and
  // an MPEG-TS one it remuxes to HLS for this player even when the source isn't restreamed. One the player gets straight
  // from a provider (HLS, not restreamed) never crosses this server's link, so it is never re-encoded only to lower it,
  // unless the request is restream-only (Jellyfin apps): then that HLS goes through Vibe too and is lowered like the rest.
  const isUpstreamHls = /\.m3u8(\?|$)/i.test(upstream);
  const quality = liveQuality({ isLocal: local, userMax: ctx.user.preferences.maxBitrate, remoteMax: streamingSettings().remoteMaxBitrate, measuredKbps: req.measuredBandwidth });
  const lowered = !radio && (!!src.proxy_streams || !isUpstreamHls || !!req.restreamOnly) && quality.kbps < LIVE_QUALITIES[0].kbps;
  // Re-encode (deinterlaced, H.264) instead of copying the video when this player can't decode the channel itself
  // (liveNeedsReencode): by what it says it decodes, or (older apps) TV browsers and Apple's player for tuner channels;
  // for a player whose copied stream would not start; and when the viewer's connection needs less than the channel.
  // Radio has no video to re-encode.
  const needsReencode = liveNeedsReencode({
    radio, broadcast: isBroadcastSource(src.type), videoCodec: r.video_codec ?? null, reencode: req.reencode, capabilities: req.capabilities, platform: ctx.device.platform,
  });
  let reencode = needsReencode || lowered;
  // MPEG-TS players (VLC, ExoPlayer, mpegts.js) keep the plain restream: lowering is for the HLS path only.
  const wantsTs = !req.forceHls && !needsReencode && (req.deviceProfile?.containers ?? []).map((c) => c.toLowerCase()).includes('ts');
  const now = channel.nowPlaying;
  const base = {
    ctx, itemId: null, channelId, mediaId: null, title: channel.name, subtitle: catchup ? `Catch-up · ${catchup.start.toLocaleString()}` : now?.title ?? null,
    posterUrl: channel.logoUrl, durationMs: catchup ? catchup.durationMin * 60000 : null, remoteAddr, multiview: !!req.multiview && !catchup,
  };
  const srcContainer = isUpstreamHls ? 'HLS' : 'MPEG-TS';
  const det = (delivery: string, note?: string) => liveDetails(ctx.device.platform, ctx.device.appVersion, hints, local, { container: srcContainer, delivery, note });
  const info = (session: PlaySession, url: string, mimeType: string, isHls: boolean): PlaybackInfo => ({
    sessionId: session.id, itemId: null, channelId, method: 'live', url, mimeType, isHls, startMs: 0, streamStartMs: 0, durationMs: base.durationMs,
    audioStreams: [], subtitles: [], markers: [], nextItemId: null, title: channel.name, subtitle: base.subtitle, posterUrl: channel.logoUrl, backdropUrl: null,
  });

  // 1) Provider HLS, not proxied: hand the URL straight to the client.
  if (!src.proxy_streams && isUpstreamHls && !reencode && !req.restreamOnly) {
    const s = registerSession({ ...base, method: 'live', job: null, details: det('Direct from provider') });
    return info(s, upstream, 'application/x-mpegURL', true);
  }
  // 2) MPEG-TS for clients that can play it (VLC/ExoPlayer/mpegts.js): proxy or direct.
  if (wantsTs && !isUpstreamHls) {
    if (!src.proxy_streams && !req.restreamOnly) {
      const s = registerSession({ ...base, method: 'live', job: null, details: det('Direct from provider') });
      return info(s, upstream, 'video/mp2t', false);
    }
    if (fallback) throw new HttpError(503, 'An MPEG-TS restream has no job to join', 'source_busy');
    checkConnectionLimit(src, ctx, base.multiview);
    const s = registerSession({ ...base, method: 'live', job: null, details: det('MPEG-TS (proxied)', 'Restreamed through Vibe') });
    const extra = catchup ? `&catchupStart=${encodeURIComponent(catchup.start.toISOString())}&duration=${catchup.durationMin}` : '';
    return info(s, `/api/v1/livetv/stream/${channelId}${q}&session=${s.id}${extra}`, 'video/mp2t', false);
  }
  // 3) Remux (or re-encode) to HLS, shared between viewers of the same live channel who want the same kind.
  // Keyed by the source's own copy, so viewers who reached it through a fallback share it too, and by quality: a
  // viewer on mobile data doesn't join (or start) the 8 Mbps encode while a copy has room for its own (joinOtherQuality).
  const keyFor = (re: boolean, kbps: number) => (catchup ? `${r.id}@${catchup.start.getTime()}@${ctx.deviceRowId}` : r.id) + (re ? '#reencode' : '')
    + (re && kbps < LIVE_QUALITIES[0].kbps ? `@${kbps}k` : '');
  let key = keyFor(reencode, quality.kbps);
  let shared = liveShared(key);
  // One more encoder is refused like a film's transcode when the server runs as many as it may (this device's own
  // stream, which this one replaces, doesn't count). It can stand above that number: then a start still has room that
  // replaces a conversion, also one that the player has just ended, and so has a channel that is re-encoded for this
  // device already.
  const leaving = leftBehind(ctx.deviceRowId, { multiview: base.multiview });
  const own = leaving.sessions;
  const encoderFull = () => !roomHere(leaving) && !freesPlace(leaving) && !wasPlaying(ctx.deviceRowId, channelId);
  if (fallback && 'rank' in fallback) {
    // The viewer's own job first (it may have started meanwhile), then the nearest quality at or below its own, then
    // the ones above, and the copy last for a player that decodes the channel itself. Only a job that needs no encoder
    // more: a copy, or a re-encode someone is watching (one kept warm for channel flipping is not counted as one).
    // Not deduplicated: rank n must be the same quality on every copy, whether this player takes the copy there or not
    // (a key listed twice is only looked up twice).
    const rungs = [...LIVE_QUALITIES.filter((x) => x.kbps <= quality.kbps), ...LIVE_QUALITIES.filter((x) => x.kbps > quality.kbps).reverse()];
    const candidates = [key, ...rungs.map((x) => keyFor(true, x.kbps)), ...(needsReencode ? [] : [keyFor(false, 0)])];
    const k = candidates[fallback.rank];
    const sh = k ? liveShared(k) : undefined;
    if (!k || !sh || !(sh.job.opts.videoCopy || sh.refs > 0)) throw new HttpError(503, 'Nothing of this channel to join on this source', 'source_busy');
    key = k;
    shared = sh;
    reencode = k.includes('#reencode');
  } else if (fallback) {
    // Re-encoding only to lower the quality, and no encoder was free: the full-rate copy rather than a refusal.
    if (!lowered || needsReencode) throw new HttpError(503, 'This player cannot take the copy', 'source_busy');
    reencode = false;
    key = keyFor(false, 0);
    shared = liveShared(key);
  }
  // No encoder free or a full source (one tuner left, a one-connection provider) refuses: playChannel tries the
  // channel's other copies, then joinOtherQuality. The encoder first, stopping nothing: the connection check stops this
  // channel's warm job and this device's own one to make room, and a start refused anyway would have stopped the copy
  // it could join. With the source full as well, its refusal is the answer (the copy fallback needs a connection, not
  // an encoder). Prepared film transcodes give up their encoders only for a start that goes ahead.
  if (!shared && reencode && encoderFull()) {
    throw connectionRefusal(src, ctx, base.multiview, false) ?? new HttpError(503, 'The server is busy transcoding other streams. Try again shortly.', 'transcoder_busy');
  }
  if (!shared) checkConnectionLimit(src, ctx, base.multiview);
  if (!shared && reencode) reclaimWarmTranscodes(encoderLoad(own) + 1, ctx.deviceRowId);
  if (!shared) {
    const job = new TranscodeJob(newId(), {
      input: upstream, inputArgs: channelInputArgs(r, upstream), startSec: 0, durationSec: null, mode: 'live', liveResume: !catchup, label: channel.name,
      audioIndex: null, audioCopy: false, videoCopy: !reencode, bitrate: quality.kbps, maxHeight: reencode ? quality.height : null, sourceHeight: null, sourceCodec: null, hdr: false, hasVideo: !radio,
    });
    job.start(0);
    const created: SharedLive = { job, refs: 0, sourceId: src.id, ready: Promise.resolve() };
    // Every viewer who joins while it starts waits for the same startup: until two segments are made, so players start
    // with some media in hand rather than on the only segment there is (a stall at the next late one).
    created.ready = job.waitForPlaylist(30000, 2 * job.segmentSeconds).catch(async (e) => {
      if (sharedLive.get(key) === created) sharedLive.delete(key);
      job.stop();
      // The source refused or couldn't be reached (not the encoder): say why, so the player can show it and
      // playChannel can try the channel on another tuner.
      if (job.inputFailure) throw await upstreamStartError(src, r, channel.name, job.inputFailure, job.failed ?? (e as Error).message);
      throw new HttpError(502, `The channel did not start: ${(e as Error).message}`, 'stream_failed');
    });
    sharedLive.set(key, created);
    shared = created;
  }
  const sh = shared;
  // The first one on a re-encode takes a place. What the device had before stays until the picture is there, and no
  // other start gets its place meanwhile.
  const settled = !sh.job.opts.videoCopy && sh.refs <= 0 ? takesOver(own) : null;
  // Counted before waiting, so a channel still starting is never taken for a warm one and stopped.
  sh.refs++;
  const release = () => {
    sh.refs--;
    if (sh.refs <= 0 && sharedLive.get(key) !== sh) {
      // Dropped after its ffmpeg stopped (a fresh job serves the channel now): nothing to keep warm.
      sh.job.stop();
    } else if (sh.refs <= 0) {
      // Keep the tuner warm briefly so channel-flipping back is instant.
      setTimeout(() => {
        if (sh.refs <= 0 && sharedLive.get(key) === sh) {
          sharedLive.delete(key);
          sh.job.stop();
        }
      }, 15000);
    }
  };
  let s: PlaySession;
  try {
    await sh.ready;
    // (A device that was put on somebody else's quality, since nothing had room for its own, still needs a place for
    // its own: `reencoded` says no.)
    s = registerSession({
      ...base, method: 'live', job: null,
      details: reencode ? det('HLS (re-encoded)', `Video re-encoded to progressive H.264 (${sh.job.opts.maxHeight ?? 1080}p, ${sh.job.opts.bitrate} kbps) for this player, shared with other viewers who need it`) : det('HLS (remux)', 'Remuxed to HLS, shared with other viewers of this channel'),
      onStop: release, shared: { jobId: sh.job.id, viewers: () => sh.refs, reencoded: reencode && !fallback },
    });
  } catch (e) {
    // Startup failed or the session was refused: give the reference back (the job and upstream must not leak).
    release();
    throw e;
  } finally {
    settled?.();
  }
  liveJobBySession.set(s.id, sh.job);
  // A re-encode says its bitrate, so the phone and TV apps can ask for a lower one after repeated stalls. Not catch-up:
  // asking again starts it over at the programme's start (its answer has no position). Not at the lowest quality:
  // there is none lower to ask for.
  const steps = reencode && !catchup && sh.job.opts.bitrate > LIVE_QUALITIES[LIVE_QUALITIES.length - 1].kbps;
  return {
    ...info(s, `/api/v1/livetv/hls/${s.id}/index.m3u8${q}`, 'application/x-mpegURL', true),
    ...(reencode ? { maxBitrate: sh.job.opts.bitrate } : {}), ...(steps ? { adaptiveMode: 'restart' as const } : {}),
  };
}

export const liveJobBySession = new Map<string, TranscodeJob>();
bus.on('playback.stop', (s: PlaySession) => liveJobBySession.delete(s.id));

export function trackUpstream(sourceId: string, delta: number) {
  upstreamCounts.set(sourceId, Math.max(0, (upstreamCounts.get(sourceId) ?? 0) + delta));
}

/* ------------------------------ home hooks -------------------------- */

homeHooks.liveRow = (user, cfg): HomeRow | null => {
  if (!getBranding().features.liveTv || (!user.allowLiveTv && !user.isAdmin)) return null;
  if (!db.get('SELECT 1 FROM channels LIMIT 1')) return null;
  const favs = listChannels(user, { favorite: true as any, limit: cfg.limit ?? 20 }).items;
  let channels = favs;
  if (cfg.type === 'live-now' && channels.length < 4) {
    const more = listChannels(user, { limit: (cfg.limit ?? 20) * 3 }).items.filter((c) => c.nowPlaying && !favs.some((f) => f.id === c.id));
    channels = [...favs, ...more].slice(0, cfg.limit ?? 20);
  }
  if (!channels.length) return null;
  return { id: cfg.id, type: cfg.type, title: cfg.title ?? 'On Now', items: [], channels };
};

/* ------------------------------ scheduling -------------------------- */

export async function refreshDueSources() {
  const epgHours = getSettings().epgRefreshHours;
  for (const s of db.all('SELECT * FROM live_sources WHERE enabled = 1')) {
    const last = s.last_refresh_at ? Date.parse(s.last_refresh_at) : 0;
    const hours = Math.min(s.refresh_hours || 12, epgHours || 12);
    if (Date.now() - last > hours * 3600000) await refreshSource(s.id);
  }
  await epg.refreshDueGuides().catch((e) => log.warn(`Guide refresh failed: ${(e as Error).message}`));
}

bus.on('iptv.refreshLibrary', (sourceId: string) => {
  if (sourceId) void refreshSource(sourceId);
});

export function pruneOldPrograms() {
  db.run('DELETE FROM programs WHERE end < ?', new Date(Date.now() - 8 * 86400000).toISOString());
}

/** Tuner sources keep driver settings in live_sources.options (a migration adds it; this guards out-of-order schemas). */
function ensureOptionsColumn() {
  try {
    if (!db.all<{ name: string }>('PRAGMA table_info(live_sources)').some((c) => c.name === 'options')) db.exec("ALTER TABLE live_sources ADD COLUMN options TEXT NOT NULL DEFAULT '{}'");
  } catch (e) {
    log.warn(`live_sources.options: ${(e as Error).message}`);
  }
}
ensureOptionsColumn();
epg.initEpg();

/* ------------------------------ tuner extras ------------------------------ */

export const discoverTuners = () => tuners.discoverAll();

export async function tunerRecordings(sourceId: string) {
  const src = getSourceRow(sourceId);
  try {
    return await tuners.listRecordings(src);
  } catch (e) {
    throw new HttpError((e as { status?: number }).status === 404 ? 404 : 502, (e as Error).message, 'tuner_error');
  }
}

export async function openTunerRecording(sourceId: string, recId: string, signal: AbortSignal, range?: string) {
  const src = getSourceRow(sourceId);
  try {
    return await tuners.openRecording(src, recId, signal, range);
  } catch (e) {
    throw new HttpError((e as { status?: number }).status === 404 ? 404 : 502, (e as Error).message, 'tuner_error');
  }
}

