export const nowIso = () => new Date().toISOString();

/** Remote media must use a network protocol — never file:, concat:, pipe: etc. (a hostile playlist could read local files). */
const SAFE_URL = /^(https?|rtmps?|rtsp|rtp|udp|srt):\/\//i;
export const isSafeRemoteUrl = (u: string | null | undefined) => !!u && SAFE_URL.test(u.trim());
/** FFmpeg input options that restrict remote inputs to network protocols. */
export const REMOTE_PROTOCOLS = ['-protocol_whitelist', 'http,https,tcp,tls,crypto,rtmp,rtmps,rtmpt,rtsp,rtp,udp,srt,httpproxy'];
/**
 * FFmpeg's auto-reconnect input options. They exist only for HTTP(S) inputs: for rtsp:// (SAT>IP), udp://, rtp:// or
 * files ffmpeg exits with "Option reconnect not found", so they're added for HTTP URLs only.
 */
export const httpReconnectArgs = (input: string | null | undefined, delayMaxSec: number): string[] =>
  input && /^https?:/i.test(input.trim()) ? ['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', String(delayMaxSec)] : [];

export const isObject = (v: unknown): v is object => !!v && typeof v === 'object' && !Array.isArray(v);
/** Of stored JSON: the object that it is, or an empty one instead of anything else. */
export const objectOr = (v: unknown): object => (isObject(v) ? v : {});

/** The middle one of some figures, or what lies between the two in the middle. */
export function median(figures: number[]): number {
  const sorted = [...figures].sort((a, b) => a - b);
  const middle = sorted.length / 2;
  return (sorted[Math.ceil(middle) - 1] + sorted[Math.floor(middle)]) / 2;
}

/** Whether this moment is less than `ms` ago. Not one that is still to come either: then a clock was wrong. (Nor one that isn't known.) */
export function withinLast(ms: number, at: string | number | null | undefined): boolean {
  const ago = Date.now() - (typeof at === 'number' ? at : Date.parse(at ?? ''));
  return ago >= 0 && ago < ms;
}

export function parseJson<T>(s: string | null | undefined, fallback: T): T {
  if (s == null || s === '') return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

/**
 * `s` without trailing slashes. A loop rather than /\/+$/, which backtracks quadratically on a long run of slashes
 * followed by something else.
 */
export function trimTrailingSlashes(s: string): string {
  return trimTrailing(s, '/');
}

/** `s` without any of `chars` at its end, in linear time (a /[…]+$/ regex is quadratic on a long run of them). */
export function trimTrailing(s: string, chars: string): string {
  let end = s.length;
  while (end > 0 && chars.includes(s[end - 1])) end--;
  return s.slice(0, end);
}

/** `s` without any of `chars` at its start. */
export function trimLeading(s: string, chars: string): string {
  let start = 0;
  while (start < s.length && chars.includes(s[start])) start++;
  return s.slice(start);
}

/** A plausible e-mail address (something@domain.tld, no spaces), checked without a backtracking regex. */
export function isPlausibleEmail(s: string): boolean {
  if (s.length > 254 || /\s/.test(s)) return false;
  const at = s.indexOf('@');
  if (at < 1 || at !== s.lastIndexOf('@')) return false;
  const domain = s.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  return dot > 0 && dot < domain.length - 1;
}

/** A whole number from a query value, clamped to [min, max] and to safe integers (SQLite refuses a bigger LIMIT/OFFSET). */
export function toInt(v: unknown, def: number, min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER): number {
  const n = typeof v === 'number' ? v : parseInt(String(v ?? ''), 10);
  if (!Number.isFinite(n)) return def;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

export function sortTitle(title: string): string {
  return title
    .replace(/^(the|a|an)\s+/i, '')
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .toLowerCase();
}

export function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Run async tasks with limited concurrency. */
/**
 * Give the event loop a turn when the caller has been running for a while. `await` on work that finishes
 * synchronously (e.g. a rescan of unchanged files) only queues microtasks, which starve HTTP requests until the whole
 * loop ends; a macrotask break every ~15 ms keeps the server responsive during scans and metadata jobs.
 */
let lastYield = Date.now();
export function yieldToEventLoop(budgetMs = 15): Promise<void> | void {
  if (Date.now() - lastYield < budgetMs) return;
  return new Promise((r) => setImmediate(() => {
    lastYield = Date.now();
    r();
  }));
}

export async function pool<T>(items: T[], concurrency: number, fn: (item: T, i: number) => Promise<void>) {
  let i = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      await fn(items[idx], idx);
      await yieldToEventLoop();
    }
  });
  await Promise.all(workers);
}

export function resolutionLabel(width: number | null, height: number | null): string | null {
  if (!width || !height) return null;
  if (width >= 3800 || height >= 2100) return '4K';
  if (width >= 2500 || height >= 1400) return '1440p';
  if (width >= 1900 || height >= 1000) return '1080p';
  if (width >= 1200 || height >= 700) return '720p';
  if (height >= 560) return '576p';
  if (height >= 470) return '480p';
  return 'SD';
}

/** Ordered content ratings → numeric level (US + UK + common TV ratings). */
const RATING_LEVELS: Record<string, number> = {
  // US film / TV
  'G': 0, 'TV-Y': 0, 'TV-G': 0, 'TV-Y7': 7, 'TV-Y7-FV': 7, 'PG': 10, 'TV-PG': 10, 'PG-13': 13, 'TV-14': 14, 'R': 17, 'TV-MA': 17, 'NC-17': 18,
  // UK (BBFC)
  'U': 0, 'UC': 0, '12A': 12, 'R18': 19,
  // Australia
  'E': 0, 'M': 15, 'MA15+': 15, 'MA 15+': 15, 'R18+': 18, 'R 18+': 18, 'X18+': 19, 'X 18+': 19, 'RC': 19, 'C': 0, 'P': 0,
  // Canada / misc
  '14A': 14, '18A': 18, 'A': 18,
  // Generic labels used by IPTV providers and streaming services
  'ALL': 0, 'ALL AGES': 0, 'KIDS': 0, 'FAMILY': 0, 'TEEN': 13, 'TEENS': 13, 'ADULT': 18, 'ADULTS': 18, 'XXX': 19, 'MATURE': 17,
};
/** Values that mean "no rating" (treated like NULL). */
const UNRATED = new Set(['NR', 'NOT RATED', 'UNRATED', 'N/A', 'NA', 'UR', '-', '']);

/**
 * Map a content rating from any common system to a minimum age. Returns null for unrated values and
 * -1 for ratings we don't recognise (callers treat those as "unrated", never as "allowed").
 */
export function ratingLevel(r: string | null | undefined): number | null {
  if (r == null) return null;
  const k = String(r).toUpperCase().trim().replace(/^(US|GB|UK|DE|AU|CA|FR|NL|IE|NZ|FSK|USK|PEGI)[\s:/-]+/, '').replace(/^AGE\s*/, '').replace(/\s+/g, ' ');
  if (UNRATED.has(k)) return null;
  if (k in RATING_LEVELS) return RATING_LEVELS[k];
  // Plain ages: "16", "16+", "Ab 16", "FSK 16", "PEGI 18", "-12".
  const age = k.match(/^(?:AB\s*)?-?(\d{1,2})\s*\+?$/);
  if (age) return Math.min(19, parseInt(age[1], 10));
  return -1;
}
