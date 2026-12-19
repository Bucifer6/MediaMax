import type { ChartMissingResponse, HomeRow, MadeForYouLock, RequestStatus } from '@mediamax/shared';
import type { MessageKey } from '../i18n';

/** The New releases page (opened from the Made for you card). */
export const NEW_RELEASES_PATH = '/music/new-releases';

/** Explainer lines for mixes the listener can't have yet, in the order Made for you shows the mixes. */
const LOCK_LINES: [MadeForYouLock, MessageKey][] = [
  ['dailyMix', 'music.made.locked.dailyMix'],
  ['discoverWeekly', 'music.made.locked.discoverWeekly'],
  ['onRepeat', 'music.made.locked.onRepeat'],
];

export function lockedLines(locked: readonly MadeForYouLock[] | undefined): MessageKey[] {
  return LOCK_LINES.filter(([k]) => locked?.includes(k)).map(([, line]) => line);
}

/** Whether a Made for you row / section has anything to show: playlists, the New releases card or the explainer. */
export function madeForYouVisible(r: { items: readonly unknown[]; newReleases?: HomeRow['newReleases']; locked?: readonly MadeForYouLock[] }): boolean {
  return r.items.length > 0 || !!r.newReleases || lockedLines(r.locked).length > 0;
}

/**
 * What a New releases card offers, from its album request (the discography page's rules): Request (none yet, or the
 * last one was declined / failed), Requested (waiting for approval), In Lidarr (approved, downloading) or Available.
 */
export type ReleaseAction = 'request' | 'requested' | 'inLidarr' | 'available';
export function releaseAction(status: RequestStatus | null | undefined): ReleaseAction {
  if (status === 'pending') return 'requested';
  if (status === 'approved' || status === 'processing') return 'inLidarr';
  if (status === 'available') return 'available';
  return 'request';
}

const DAY = 86400000;

/** When the list was refreshed, for "Updated {when}": the weekday within the last week, else the date. */
export function updatedWhen(iso: string | null | undefined, now: Date, locale: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const age = now.getTime() - d.getTime();
  if (age >= 0 && age < 6 * DAY) return d.toLocaleDateString(locale, { weekday: 'long' });
  return d.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

/** A release's YYYY-MM-DD date in the interface language (year only when not this year); anything else as is. */
export function releaseDay(date: string, now: Date, locale: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.toLocaleDateString(locale, { timeZone: 'UTC', day: 'numeric', month: 'short', year: +m[1] === now.getFullYear() ? undefined : 'numeric' });
}

/** A weekly chart playlist (`chart-us`, `chart-world` …), which shows "Missing from this chart" under its songs. */
export function isChartPlaylist(item: { type: string; generated?: string | null }): boolean {
  return item.type === 'playlist' && !!item.generated?.startsWith('chart-');
}

type ChartMissingEntry = ChartMissingResponse['entries'][number];
/** Album request status per release group, as requested from the missing list on this screen ('busy' while sending). */
export type ChartLocalStatus = Record<string, RequestStatus | 'busy' | null | undefined>;
/** One album request: the release group, titled by the song's album, or by the song when the chart has no album (Apple). */
export interface ChartRequest { releaseGroup: string; title: string }

/** The status a missing song's row shows: what was requested here first, else the server's (`requested` → pending). */
export function chartRowStatus(e: ChartMissingEntry, local: ChartLocalStatus): RequestStatus | 'busy' | null {
  if (!e.releaseGroup) return null;
  const mine = local[e.releaseGroup];
  if (mine) return mine;
  return e.request.status === 'requested' ? 'pending' : e.request.status === 'available' ? 'available' : null;
}

/**
 * What Request all asks for: each release group once, in chart order, from the songs the server says can be requested,
 * leaving out albums already requested (or being requested) here; one declined or failed earlier can be asked again.
 */
export function chartRequests(entries: readonly ChartMissingEntry[], local: ChartLocalStatus = {}): ChartRequest[] {
  const out: ChartRequest[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    const rg = e.releaseGroup;
    if (!rg || !e.request.canRequest || seen.has(rg)) continue;
    seen.add(rg);
    const mine = local[rg];
    if (mine === 'busy' || releaseAction(mine) !== 'request') continue;
    out.push({ releaseGroup: rg, title: e.album || e.title });
  }
  return out;
}

/**
 * The status a failed album request leaves when the server refused it as a duplicate (409): "That title is already in
 * the library" → available, "Someone has already requested this" → pending (shown as Requested). Null for any other
 * failure, which is reported as one.
 */
export function conflictStatus(e: unknown): RequestStatus | null {
  if (!e || typeof e !== 'object' || (e as { status?: unknown }).status !== 409) return null;
  return /library/i.test(String((e as { message?: unknown }).message ?? '')) ? 'available' : 'pending';
}

/**
 * Send album requests one at a time, reporting each album's status as it goes ('busy', then the request's status, or
 * null when it failed); a failure is reported and the rest still go. A duplicate (409, conflictStatus) is not a
 * failure: the album is shown as requested, or available.
 */
export async function requestEach(
  list: readonly ChartRequest[],
  send: (r: ChartRequest) => Promise<RequestStatus>,
  onStatus: (releaseGroup: string, status: RequestStatus | 'busy' | null) => void,
  onError: (e: unknown) => void,
): Promise<void> {
  for (const r of list) {
    onStatus(r.releaseGroup, 'busy');
    try {
      onStatus(r.releaseGroup, await send(r));
    } catch (e) {
      const settled = conflictStatus(e);
      onStatus(r.releaseGroup, settled);
      if (!settled) onError(e);
    }
  }
}

/** Most chart countries the server keeps (Top Worldwide comes on top of these). */
export const MAX_CHART_COUNTRIES = 6;

/**
 * The admin's chart countries field ("us, gb ro"): two-letter codes, lower case, each once. `invalid` lists what isn't
 * a two-letter code and `tooMany` is set past six; the server checks the same and has the last word.
 */
export function chartCountriesInput(text: string): { countries: string[]; invalid: string[]; tooMany: boolean } {
  const countries: string[] = [];
  const invalid: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    const code = raw.toLowerCase();
    if (!code) continue;
    if (!/^[a-z]{2}$/.test(code)) invalid.push(raw);
    else if (!countries.includes(code)) countries.push(code);
  }
  return { countries, invalid, tooMany: countries.length > MAX_CHART_COUNTRIES };
}
