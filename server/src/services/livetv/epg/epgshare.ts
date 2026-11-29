/**
 * epgshare01 (https://epgshare01.online/epgshare01/): free XMLTV guides, one or more files per country
 * (epg_ripper_<CC><n>.xml.gz), each with a plain channel list next to it (epg_ripper_<CC><n>.txt, ids such as
 * `Antena.1.HD.ro`). It is the default guide: after a live source's channels sync, the server compares the channel
 * names with those lists, adds the files that carry them as guide sources (once; an admin who deletes them isn't
 * overruled) and the usual matcher links each channel to its guide channel. Admins can run it again from the guide
 * page (POST /livetv/epg-sources/auto).
 */
import type { EpgPreset } from '@mediamax/shared';
import { db } from '../../../db.js';
import { logger } from '../../../util/log.js';
import { getKv, setKv } from '../../settings.js';

const log = logger('epgshare');
export const EPGSHARE_BASE = 'https://epgshare01.online/epgshare01/';

/** Country files (as listed on the site, Nov 2026). */
const FILES: [file: string, country: string, name: string][] = [
  ['AE1', 'AE', 'United Arab Emirates'], ['AL1', 'AL', 'Albania'], ['AR1', 'AR', 'Argentina'], ['AT1', 'AT', 'Austria'], ['AU1', 'AU', 'Australia'],
  ['BA1', 'BA', 'Bosnia and Herzegovina'], ['BB1', 'BB', 'Barbados'], ['BE2', 'BE', 'Belgium'], ['BG1', 'BG', 'Bulgaria'], ['BR1', 'BR', 'Brazil'],
  ['BR2', 'BR', 'Brazil'], ['CA2', 'CA', 'Canada'], ['CH1', 'CH', 'Switzerland'], ['CL1', 'CL', 'Chile'], ['CO1', 'CO', 'Colombia'],
  ['CR1', 'CR', 'Costa Rica'], ['CY1', 'CY', 'Cyprus'], ['CZ1', 'CZ', 'Czechia'], ['DE1', 'DE', 'Germany'], ['DK1', 'DK', 'Denmark'],
  ['DO1', 'DO', 'Dominican Republic'], ['EC1', 'EC', 'Ecuador'], ['ES1', 'ES', 'Spain'], ['FI1', 'FI', 'Finland'], ['FR1', 'FR', 'France'],
  ['GR1', 'GR', 'Greece'], ['HK1', 'HK', 'Hong Kong'], ['HR1', 'HR', 'Croatia'], ['HU1', 'HU', 'Hungary'], ['ID1', 'ID', 'Indonesia'],
  ['IE1', 'IE', 'Ireland'], ['IL1', 'IL', 'Israel'], ['IN1', 'IN', 'India'], ['IN2', 'IN', 'India'], ['IN4', 'IN', 'India'], ['IT1', 'IT', 'Italy'],
  ['JM1', 'JM', 'Jamaica'], ['JP1', 'JP', 'Japan'], ['JP2', 'JP', 'Japan'], ['KE1', 'KE', 'Kenya'], ['KR1', 'KR', 'South Korea'],
  ['KZ1', 'KZ', 'Kazakhstan'], ['LT1', 'LT', 'Lithuania'], ['LU1', 'LU', 'Luxembourg'], ['LV1', 'LV', 'Latvia'], ['MN1', 'MN', 'Mongolia'],
  ['MT1', 'MT', 'Malta'], ['MX1', 'MX', 'Mexico'], ['MY1', 'MY', 'Malaysia'], ['NG1', 'NG', 'Nigeria'], ['NL1', 'NL', 'Netherlands'],
  ['NO1', 'NO', 'Norway'], ['NZ1', 'NZ', 'New Zealand'], ['PA1', 'PA', 'Panama'], ['PE1', 'PE', 'Peru'], ['PH2', 'PH', 'Philippines'],
  ['PL1', 'PL', 'Poland'], ['PT1', 'PT', 'Portugal'], ['RO1', 'RO', 'Romania'], ['RO2', 'RO', 'Romania'], ['RS1', 'RS', 'Serbia'],
  ['SA2', 'SA', 'Saudi Arabia'], ['SE1', 'SE', 'Sweden'], ['SG1', 'SG', 'Singapore'], ['SK1', 'SK', 'Slovakia'], ['SV1', 'SV', 'El Salvador'],
  ['TH1', 'TH', 'Thailand'], ['TR1', 'TR', 'Turkey'], ['TR3', 'TR', 'Turkey'], ['UA1', 'UA', 'Ukraine'], ['UK1', 'GB', 'United Kingdom'],
  ['US2', 'US', 'United States'], ['US_LOCALS1', 'US', 'United States (locals)'], ['US_SPORTS1', 'US', 'United States (sports)'],
  ['UY1', 'UY', 'Uruguay'], ['VN1', 'VN', 'Vietnam'], ['ZA1', 'ZA', 'South Africa'],
];

export const presetId = (file: string) => `epgshare01-${file.toLowerCase()}`;
export const EPGSHARE_PRESETS: EpgPreset[] = FILES.map(([file, country, name]) => ({
  id: presetId(file), provider: 'epgshare01', country, countryName: name, name: `epgshare01 · ${name} (${file})`, url: `${EPGSHARE_BASE}epg_ripper_${file}.xml.gz`,
}));

/** "Antena 1 HD", "Antena.1.HD.ro" → "antena1hd" (accents, punctuation and the country suffix dropped). */
export function nameKey(s: string): string {
  return s
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/\.[a-z]{2}$/i, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '');
}
/** Both the name and the name without a trailing HD/SD/FHD: tuners and guides disagree about it. */
const keysOf = (s: string) => {
  const k = nameKey(s);
  const bare = k.replace(/(fhd|uhd|hd|sd|4k)$/, '');
  return bare && bare !== k ? [k, bare] : [k];
};

/** Channel names as IPTV lists write them: "RO: PRO TV HD", "RO | Antena 1", "[CZ] Prima" → without the country prefix. */
const PREFIX = /^\s*[[(|]?\s*([A-Za-z]{2,3})\s*[\])|:\-]\s*/;
const stripPrefix = (s: string) => s.replace(PREFIX, '');
const PREFIX_ALIASES: Record<string, string> = { UK: 'GB', EN: 'GB', USA: 'US' };
const COUNTRIES = new Set<string>(FILES.map((f) => f[1]));
/** The country a multi-country provider put in front of the name ("RO: PRO TV" → RO), when it is one epgshare01 has. */
export function prefixCountry(s: string): string | null {
  const m = s.match(PREFIX);
  if (!m) return null;
  const c = PREFIX_ALIASES[m[1].toUpperCase()] ?? m[1].toUpperCase();
  return COUNTRIES.has(c) ? c : null;
}
const countryOf = (file: string) => FILES.find((f) => f[0] === file)?.[1] ?? file;

/**
 * Which of `channelNames` a guide's channel list (the .txt) carries. With `country` (the file's), a channel whose
 * name says it belongs to another country ("CZ: Prima" against the Romanian list) is not counted.
 */
export function matchList(channelNames: string[], listText: string, country?: string): string[] {
  const ids = new Set<string>();
  for (const line of listText.split(/\r?\n/)) {
    const l = line.trim();
    if (!l || l.startsWith('--') || /^\d+$/.test(l)) continue;
    for (const k of keysOf(l)) ids.add(k);
  }
  return [...new Set(channelNames)].filter((name) => {
    const own = country ? prefixCountry(name) : null;
    if (own && own !== country) return false;
    return [...keysOf(name), ...keysOf(stripPrefix(name))].some((k) => ids.has(k));
  });
}
/** How many of `channelNames` a guide's channel list carries. */
export const scoreList = (channelNames: string[], listText: string, country?: string) => matchList(channelNames, listText, country).length;

/**
 * The files worth adding: enough matches and close to the best one (a country often has two files). Another
 * country's file must also bring enough channels the files already picked don't carry: Romanian "Prima TV" and
 * "Kanal D" share names with Czech Prima and Turkish Kanal D, and those overlaps alone must not pull in the
 * Czech or Turkish guide (it then competes for the same channels with the wrong programmes). A multi-country
 * list ("RO: …", "CZ: …") still gets each country's files: their channels don't overlap.
 */
export function pickFiles(scores: { file: string; score: number; matched?: string[] }[], channelCount: number): string[] {
  const best = Math.max(0, ...scores.map((s) => s.score));
  // 5% of the channels, but at most 15: a big IPTV list (thousands of channels) never reaches 5% in one country file.
  const min = Math.max(3, Math.min(15, Math.ceil(channelCount * 0.05)));
  if (best < min) return [];
  const picked: string[] = [];
  const countries = new Set<string>();
  const covered = new Set<string>();
  for (const s of scores.filter((x) => x.score >= min).sort((a, b) => b.score - a.score)) {
    if (picked.length >= 4) break;
    const country = countryOf(s.file);
    const fresh = s.matched ? s.matched.filter((n) => !covered.has(n)).length : s.score;
    if (picked.length && countries.has(country)) {
      // The same country's second file: kept when it is close to the best one.
      if (s.score < best * 0.25) continue;
    } else if (picked.length && (fresh < min || (!s.matched && s.score < best * 0.25))) continue;
    picked.push(s.file);
    countries.add(country);
    for (const n of s.matched ?? []) covered.add(n);
  }
  return picked;
}

type Fetcher = (url: string) => Promise<string>;
const defaultFetch: Fetcher = async (url) => {
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Vibe media server)' }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
};

/** Score every country file against the live channels (TV only; radio rarely has a guide). */
export async function detectFiles(fetcher: Fetcher = defaultFetch): Promise<{ file: string; score: number }[]> {
  return (await detect(fetcher)).scores;
}

/** detectFiles, plus how many live channels there were and how many country lists could not be fetched. */
async function detect(fetcher: Fetcher = defaultFetch): Promise<{ scores: { file: string; score: number }[]; channels: number; failed: number }> {
  const names = db.all<{ name: string }>(
    `SELECT COALESCE(json_extract(c.custom, '$.name'), c.name) name FROM channels c JOIN live_sources s ON s.id = c.source_id
     WHERE s.enabled = 1 AND c.hidden = 0 AND COALESCE(json_extract(c.custom, '$.radio'), c.radio, 0) = 0`).map((r) => r.name);
  if (!names.length) return { scores: [], channels: 0, failed: 0 };
  const scores: { file: string; score: number; matched: string[] }[] = [];
  let failed = 0;
  const queue = [...FILES];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      try {
        const matched = matchList(names, await fetcher(`${EPGSHARE_BASE}epg_ripper_${f[0]}.txt`), f[1]);
        scores.push({ file: f[0], score: matched.length, matched });
      } catch (e) {
        failed++;
        log.debug?.(`epgshare01 ${f[0]}: ${(e as Error).message}`);
      }
    }
  }));
  const picked = new Set(pickFiles(scores, new Set(names).size));
  return { scores: scores.filter((s) => picked.has(s.file)).sort((a, b) => b.score - a.score).map(({ file, score }) => ({ file, score })), channels: names.length, failed };
}

const KV = 'epgshare01.auto';
const hasEpgshareSource = () => db.all<{ config: string }>("SELECT config FROM epg_sources WHERE kind = 'xmltv'").some((r) => r.config.includes('epgshare01'));

/**
 * Add the epgshare01 files that carry the live channels as guide sources. `auto`: only once per server (after the
 * first live source sync with channels) and never while an epgshare01 guide exists; manual runs always look.
 */
type SetupResult = {
  added: string[];
  scores: { file: string; score: number }[];
  /** Why nothing was found: no live channels yet, the site could not be reached (most lists failed), or no list carries the channels. */
  reason?: 'no-channels' | 'unreachable' | 'no-match' | null;
};
/** One run at a time: two live sources refreshing together (or the admin's button during an automatic run) share it. */
let running: Promise<SetupResult> | null = null;
/** An automatic run that found nothing (or couldn't reach the site) waits this long before trying again. */
const RETRY_MS = 24 * 3600000;

export function setupEpgshare(create: (preset: EpgPreset) => Promise<unknown>, opts: { auto?: boolean; fetcher?: Fetcher } = {}): Promise<SetupResult> {
  if (running) return running;
  running = runSetup(create, opts).finally(() => {
    running = null;
  });
  return running;
}

async function runSetup(create: (preset: EpgPreset) => Promise<unknown>, opts: { auto?: boolean; fetcher?: Fetcher }): Promise<SetupResult> {
  const state = getKv<{ done?: boolean; triedAt?: number }>(KV, {});
  if (opts.auto && (state.done || hasEpgshareSource() || (state.triedAt && Date.now() - state.triedAt < RETRY_MS))) return { added: [], scores: [] };
  const { scores, channels, failed } = await detect(opts.fetcher);
  const reason: SetupResult['reason'] = !channels ? 'no-channels' : failed >= FILES.length / 2 ? 'unreachable' : !scores.length ? 'no-match' : null;
  // Nothing matched, or some lists could not be fetched (a file that carries the channels may be among them): an
  // automatic run looks again after a day (not on every refresh) instead of being marked done.
  if (opts.auto && channels && (!scores.length || failed)) setKv(KV, { ...state, triedAt: Date.now() });
  if (!scores.length) return { added: [], scores, reason };
  const existing = db.all<{ config: string }>("SELECT config FROM epg_sources WHERE kind = 'xmltv'").map((r) => r.config);
  const added: string[] = [];
  for (const { file } of scores) {
    const p = EPGSHARE_PRESETS.find((x) => x.id === presetId(file))!;
    if (existing.some((c) => c.includes(p.url) || c.includes(`"${p.id}"`))) continue;
    await create(p);
    added.push(file);
  }
  if (!failed) setKv(KV, { done: true, at: new Date().toISOString(), files: scores.map((s) => s.file) });
  if (added.length) log.info(`Added epgshare01 guides: ${added.join(', ')}`);
  return { added, scores, reason };
}
