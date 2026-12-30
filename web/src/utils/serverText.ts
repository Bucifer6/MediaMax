/**
 * Texts the server writes in English (and keeps writing in English: logs, tests and other code rely on them), shown
 * in the viewer's language where the web app displays them. Same approach as `reasonLabel` (helpLinks.ts): a rule
 * table of regex on the English text → message key + values. Anything not matched is shown unchanged, and raw tool
 * output inside a text (ffmpeg errors, device / encoder / codec / product names, titles) stays as it is.
 *
 * 1. `sessionText` — Admin → Overview, the per-session breakdown. Forms (server/src/services/sessionDetails.ts,
 *    livetv/livetv.ts, transcoder.ts):
 *    - delivery: "Direct Play", "HLS (remux)", "HLS (adaptive)", "HLS" (kept), "Direct from provider", "MPEG-TS (proxied)"
 *    - live notes (stream reasons): "Restreamed through Vibe", "Remuxed to HLS, shared with other viewers of this channel"
 *    - another file of the title (stream reasons): "1080p copy not used: why" (COPY_RULES below)
 *    - video notes: "Dolby Vision layers removed (HDR10 base layer)", "Hardware: X", "Software (CPU)",
 *      "Transcoding entry: X", "Subtitles burned in on the GPU", "Subtitles burned in on the CPU",
 *      "HDR → SDR tone-mapping (path)", "HDR → SDR tone-mapping (path, curve)",
 *      a film's own notes (translateFilmNote; among the stream reasons when there is no picture): "The segment disk is full",
 *      "Faster setting used: this server could not keep up", "Picture lowered to 720p: this server could not convert 1080p as
 *      fast as it plays", "Reading the file is slower than playback: check the disk or network share",
 *      "4K HDR is too much for this server's processor: turn on hardware conversion"; with X, a computer's name: "Faster setting
 *      used: X could not keep up", "Picture lowered to 720p: X could not convert 1080p as fast as it plays", "Moved from X: it was too
 *      slow for this film" (or "from this server"), "Moved from X: it takes no films just now", "Converted by X",
 *      "H264 1080p · 8.0 Mbps" (codec / resolution / bitrate: kept)
 *    - transcoder fallback notes (`fallbackReason`; the embedded ffmpeg message stays raw):
 *      "hw: enc failed the hardware test, used software", "hw: enc is not in this ffmpeg build, used software",
 *      "path tone-mapping curve X failed, used the default curve: msg", "hw subtitle overlay failed, burned in on the CPU: msg",
 *      "hw path tone-mapping failed, used CPU tone-mapping: msg", "hw CODEC encoding failed, used hw H.264: msg",
 *      "hw hardware decoding failed, decoded on the CPU and encoded with hw: msg",
 *      "label: msg; continued on label2", "label: msg; continued on this server's CPU",
 *      "hw failed, used software: msg", "label (hw) failed, used label2 (hw2): msg"
 *    - audio output: "E-AC-3 5.1 (TrueHD Atmos 7.1 → E-AC-3 5.1: device can't play TrueHD)" (reason via translateReason)
 *    - audio label: "English E-AC-3 5.1", "English AAC stereo (Default)"
 *    - subtitle label: "English SRT (Embedded)", "Romanian SRT (Forced, External)", "Unknown PGS (Embedded)"
 *    - client app: "Vibe Web", "Vibe" (kept), "Vibe for iOS|Android|Apple TV|Android TV|Roku"
 *    Language names are the English names from Intl; they are shown in the viewer's language.
 *
 * 2. `importPhaseText` — Admin → Import, `job.phase` (server/src/services/import/{index,metadata,emby,plex}.ts):
 *    "Connecting to X", "Reading X", "Reading Plex library T (n of m)", "Importing users (n of m)",
 *    "Importing users (n of m, last: name)", "Importing collections", "Importing metadata", "Reading metadata",
 *    "Reading movie|series|season|episode metadata from X", "Reading Plex metadata: T (n of m)",
 *    "Applying metadata (n of m)", "Downloading artwork (n of m)", "Finished", "Failed".
 *
 * 3. `downloadStatusText` — Requests, the download tooltip (`r.download.status`, server/src/services/requests.ts and
 *    arr/dashboard.ts): the *arr queue status (queued, paused, downloading, completed, failed, warning, delay,
 *    downloadClientUnavailable, fallback, unknown) or "N downloads".
 *
 * 4. `arrErrorText` — wherever an *arr error is shown (Admin → Media automation and Downloads, Requests, toasts through
 *    `errorMessage`; server/src/services/arr/client.ts), also in the middle of other errors ("Films: …; Films 4K: …"):
 *    "The Radarr address redirects elsewhere, to host. The API key was not sent there. Enter the address Radarr itself
 *    answers on." Every other *arr error is kept (much of them is the app's own words).
 */
import { formatLocale, t as tr, type MessageKey } from '../i18n';
import { translateFilmNote, translateReason } from '../i18n/core';

type Vars = Record<string, string | number>;
type Rule = [RegExp, MessageKey, (m: RegExpMatchArray) => Vars];

function applyRules(rules: Rule[], text: string): string | null {
  for (const [re, key, vars] of rules) {
    const m = text.match(re);
    if (m) return tr(key, vars(m));
  }
  return null;
}

/* ------------------------------- language names ------------------------------- */

const ISO_639_1 = (
  'aa ab af ak am an ar as av ay az ba be bg bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu ' +
  'fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl ' +
  'km kn ko kr ks ku kv kw ky la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc ' +
  'oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl ' +
  'tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu fil'
).split(' ');

let englishNames: [string, string][] | null = null;
/** English language name → code, longest names first (so "Norwegian Bokmål" wins over "Norwegian"). */
function languageNames(): [string, string][] {
  if (englishNames) return englishNames;
  const map = new Map<string, string>();
  try {
    const dn = new Intl.DisplayNames(['en'], { type: 'language' });
    for (const code of ISO_639_1) {
      const name = dn.of(code);
      if (name && name.toLowerCase() !== code && !map.has(name)) map.set(name, code);
    }
  } catch { /* no Intl.DisplayNames: names stay in English */ }
  englishNames = [...map].sort((a, b) => b[0].length - a[0].length);
  return englishNames;
}

/** A label that starts with an English language name ("Romanian SRT"), with the name in the viewer's language. */
function localizeLanguagePrefix(label: string): string {
  for (const [name, code] of languageNames()) {
    if (label === name || label.startsWith(`${name} `)) {
      try {
        const local = new Intl.DisplayNames([formatLocale()], { type: 'language' }).of(code);
        if (!local || local === code) return label;
        return local.charAt(0).toLocaleUpperCase(formatLocale()) + local.slice(1) + label.slice(name.length);
      } catch {
        return label;
      }
    }
  }
  return label;
}

/** An audio / subtitle label's name part: language name in the viewer's language, "Unknown" translated. */
function streamName(label: string): string {
  if (label === 'Unknown' || label.startsWith('Unknown ')) return tr('admin.sessionText.unknown') + label.slice('Unknown'.length);
  return localizeLanguagePrefix(label);
}

/* ----------------------------------- sessions ---------------------------------- */

/** Why another file of the title wasn't played instead of converting (sessionDetails.ts `copyNotUsed`). */
const COPY_RULES: Rule[] = [
  [/^(\d+) s shorter$/, 'admin.sessionText.copyNotUsed.shorter', (m) => ({ seconds: m[1] })],
  [/^(\d+) s longer$/, 'admin.sessionText.copyNotUsed.longer', (m) => ({ seconds: m[1] })],
  [/^another edition$/, 'admin.sessionText.copyNotUsed.edition', () => ({})],
  [/^another version by its name$/, 'admin.sessionText.copyNotUsed.marks', () => ({})],
  [/^no matching sound track$/, 'admin.sessionText.copyNotUsed.audio', () => ({})],
  [/^no matching subtitle$/, 'admin.sessionText.copyNotUsed.subtitle', () => ({})],
  [/^fewer sound channels$/, 'admin.sessionText.copyNotUsed.sound', () => ({})],
  [/^smaller picture$/, 'admin.sessionText.copyNotUsed.size', () => ({})],
  [/^it would need converting too$/, 'admin.sessionText.copyNotUsed.converts', () => ({})],
  [/^not enough space in the segment folder$/, 'admin.sessionText.copyNotUsed.space', () => ({})],
  [/^could not be read$/, 'admin.sessionText.copyNotUsed.unread', () => ({})],
  [/^its length is not known$/, 'admin.sessionText.copyNotUsed.noLength', () => ({})],
  [/^its file is missing$/, 'admin.sessionText.copyNotUsed.missing', () => ({})],
  [/^it is not on this server$/, 'admin.sessionText.copyNotUsed.remote', () => ({})],
];

const ERR = '([\\s\\S]*)';
const SESSION_RULES: Rule[] = [
  [/^Direct Play$/, 'admin.sessionText.directPlay', () => ({})],
  [/^HLS \(remux\)$/, 'admin.sessionText.hlsRemux', () => ({})],
  [/^HLS \(adaptive\)$/, 'admin.sessionText.hlsAdaptive', () => ({})],
  [/^Direct from provider$/, 'admin.sessionText.directFromProvider', () => ({})],
  [/^MPEG-TS \(proxied\)$/, 'admin.sessionText.mpegTsProxied', () => ({})],
  [/^Restreamed through Vibe$/, 'admin.sessionText.restreamed', () => ({})],
  [/^Remuxed to HLS, shared with other viewers of this channel$/, 'admin.sessionText.remuxedShared', () => ({})],
  [/^Dolby Vision layers removed \(HDR10 base layer\)$/, 'admin.sessionText.doviRemoved', () => ({})],
  [/^(.+?) copy not used: (.+)$/, 'admin.sessionText.copyNotUsed', (m) => ({ copy: m[1], why: applyRules(COPY_RULES, m[2]) ?? m[2] })],
  [/^Hardware: (.+)$/, 'admin.sessionText.hardware', (m) => ({ name: m[1] })],
  [/^Software \(CPU\)$/, 'admin.sessionText.software', () => ({})],
  [/^Transcoding entry: (.+)$/, 'admin.sessionText.transcodingEntry', (m) => ({ name: m[1] })],
  [/^Subtitles burned in on the GPU$/, 'admin.sessionText.subtitlesGpu', () => ({})],
  [/^Subtitles burned in on the CPU$/, 'admin.sessionText.subtitlesCpu', () => ({})],
  [/^HDR → SDR tone-mapping \((.+)\)$/, 'admin.sessionText.toneMapping', (m) => ({ detail: m[1] })],
  // Transcoder fallbacks (transcoder.ts `fallbackReason`); the ffmpeg message after the colon stays raw.
  [/^(.+?): (.*) failed the hardware test, used software$/, 'admin.sessionText.fallbackHwTest', (m) => ({ hw: m[1], encoder: m[2] })],
  [/^(.+?): (.*) is not in this ffmpeg build, used software$/, 'admin.sessionText.fallbackNotInBuild', (m) => ({ hw: m[1], encoder: m[2] })],
  [/^(\S+) is set aside until it passes its test again, used software$/, 'admin.sessionText.fallbackAside', (m) => ({ hw: m[1] })],
  [new RegExp(`^(.+?) tone-mapping curve (.*?) failed, used the default curve: ${ERR}$`), 'admin.sessionText.fallbackCurve', (m) => ({ path: m[1], curve: m[2], error: m[3] })],
  [new RegExp(`^(\\S+) subtitle overlay failed, burned in on the CPU: ${ERR}$`), 'admin.sessionText.fallbackOverlay', (m) => ({ hw: m[1], error: m[2] })],
  [new RegExp(`^(\\S+) (\\S+) tone-mapping failed, used CPU tone-mapping: ${ERR}$`), 'admin.sessionText.fallbackToneMap', (m) => ({ hw: m[1], path: m[2], error: m[3] })],
  [new RegExp(`^(\\S+) (\\S+) encoding failed, used \\1 H\\.264: ${ERR}$`), 'admin.sessionText.fallbackEncoding', (m) => ({ hw: m[1], codec: m[2], error: m[3] })],
  [new RegExp(`^(\\S+) hardware decoding failed, decoded on the CPU and encoded with \\1: ${ERR}$`), 'admin.sessionText.fallbackDecoding', (m) => ({ hw: m[1], error: m[2] })],
  [new RegExp(`^(\\S+) failed, used software: ${ERR}$`), 'admin.sessionText.fallbackSoftware', (m) => ({ hw: m[1], error: m[2] })],
  [new RegExp(`^(.+?) \\((\\S+)\\) failed, used (.+?) \\((\\S+)\\): ${ERR}$`), 'admin.sessionText.fallbackNext', (m) => ({ from: m[1], hw: m[2], next: m[3], nextHw: m[4], error: m[5] })],
  [/^(.+?): ([\s\S]*); continued on this server's CPU$/, 'admin.sessionText.fallbackWorkerCpu', (m) => ({ from: m[1], error: m[2] })],
  [/^(.+?): ([\s\S]*); continued on (.+)$/, 'admin.sessionText.fallbackWorker', (m) => ({ from: m[1], error: m[2], next: m[3] })],
  // Client app.
  [/^Vibe Web$/, 'admin.sessionText.appWeb', () => ({})],
  [/^Vibe for (.+)$/, 'admin.sessionText.appFor', (m) => ({ platform: m[1] })],
];

/** A session breakdown text (delivery, note, reason, label, client app) in the viewer's language. */
export function sessionText(text: string): string {
  const s = text.trim();
  const known = applyRules(SESSION_RULES, s);
  if (known) return known;
  const note = translateFilmNote(s, (key, vars) => tr(key as MessageKey, vars));
  if (note !== s) return note;
  // Audio output with its reason: "E-AC-3 5.1 (TrueHD Atmos 7.1 → E-AC-3 5.1: device can't play TrueHD)".
  const out = s.match(/^(.+?) \((.+ → .+: .+)\)$/);
  if (out) return `${out[1]} (${translateReason(out[2], (key, vars) => tr(key as MessageKey, vars))})`;
  // Subtitle label: "Romanian SRT (Forced, External)".
  const sub = s.match(/^(.+) \((Forced, )?(External|Embedded)\)$/);
  if (sub) {
    const flags = [sub[2] && tr('admin.sessionText.forced'), tr(sub[3] === 'External' ? 'admin.sessionText.external' : 'admin.sessionText.embedded')].filter(Boolean).join(', ');
    return `${streamName(sub[1])} (${flags})`;
  }
  // Audio label: "English E-AC-3 5.1 (Default)".
  const def = s.match(/^(.+) \(Default\)$/);
  if (def) return tr('admin.sessionText.defaultTrack', { label: streamName(def[1]) });
  const named = streamName(s);
  return named === s ? text : named;
}

/* ------------------------------------ import ----------------------------------- */

const IMPORT_RULES: Rule[] = [
  [/^Finished$/, 'admin.importText.finished', () => ({})],
  [/^Failed$/, 'admin.importText.failed', () => ({})],
  [/^Connecting to (.+)$/, 'admin.importText.connecting', (m) => ({ source: m[1] })],
  [/^Importing users \((\d+) of (\d+)\)$/, 'admin.importText.importingUsers', (m) => ({ n: m[1], total: m[2] })],
  [/^Importing users \((\d+) of (\d+), last: (.*)\)$/, 'admin.importText.importingUsersLast', (m) => ({ n: m[1], total: m[2], name: m[3] })],
  [/^Importing collections$/, 'admin.importText.importingCollections', () => ({})],
  [/^Importing metadata$/, 'admin.importText.importingMetadata', () => ({})],
  [/^Reading metadata$/, 'admin.importText.readingMetadata', () => ({})],
  [/^Reading movie metadata from (.+)$/, 'admin.importText.readingMovieMetadata', (m) => ({ server: m[1] })],
  [/^Reading series metadata from (.+)$/, 'admin.importText.readingSeriesMetadata', (m) => ({ server: m[1] })],
  [/^Reading season metadata from (.+)$/, 'admin.importText.readingSeasonMetadata', (m) => ({ server: m[1] })],
  [/^Reading episode metadata from (.+)$/, 'admin.importText.readingEpisodeMetadata', (m) => ({ server: m[1] })],
  [/^Reading Plex library (.*) \((\d+) of (\d+)\)$/, 'admin.importText.readingPlexLibrary', (m) => ({ name: m[1], n: m[2], total: m[3] })],
  [/^Reading Plex metadata: (.*) \((\d+) of (\d+)\)$/, 'admin.importText.readingPlexMetadata', (m) => ({ name: m[1], n: m[2], total: m[3] })],
  [/^Applying metadata \((\d+) of (\d+)\)$/, 'admin.importText.applyingMetadata', (m) => ({ n: m[1], total: m[2] })],
  [/^Downloading artwork \((\d+) of (\d+)\)$/, 'admin.importText.downloadingArtwork', (m) => ({ n: m[1], total: m[2] })],
  [/^Reading (.+)$/, 'admin.importText.reading', (m) => ({ source: m[1] })],
];

/** An import job's phase (Admin → Import) in the viewer's language. */
export function importPhaseText(text: string): string {
  return applyRules(IMPORT_RULES, text.trim()) ?? text;
}

/* ----------------------------------- downloads --------------------------------- */

const DOWNLOAD_RULES: Rule[] = [
  [/^queued$/i, 'web.downloadStatus.queued', () => ({})],
  [/^paused$/i, 'web.downloadStatus.paused', () => ({})],
  [/^downloading$/i, 'web.downloadStatus.downloading', () => ({})],
  [/^completed$/i, 'web.downloadStatus.completed', () => ({})],
  [/^failed$/i, 'web.downloadStatus.failed', () => ({})],
  [/^warning$/i, 'web.downloadStatus.warning', () => ({})],
  [/^delay$/i, 'web.downloadStatus.delay', () => ({})],
  [/^downloadClientUnavailable$/i, 'web.downloadStatus.clientUnavailable', () => ({})],
  [/^fallback$/i, 'web.downloadStatus.fallback', () => ({})],
  [/^unknown$/i, 'web.downloadStatus.unknown', () => ({})],
  [/^(\d+) downloads$/, 'web.downloadStatus.downloads', (m) => ({ count: m[1] })],
];

/** A download's *arr queue status (Requests tooltip) in the viewer's language. */
export function downloadStatusText(text: string): string {
  return applyRules(DOWNLOAD_RULES, text.trim()) ?? text;
}

/* -------------------------------- *arr errors -------------------------------- */

const ARR_REDIRECTED = /The (\S+) address redirects elsewhere, to (\S+)\. The API key was not sent there\. Enter the address \1 itself answers on\./g;

/** An *arr error in the viewer's language, where it is one of ours. */
export function arrErrorText(text: string): string {
  return text.replace(ARR_REDIRECTED, (_all, app: string, host: string) => tr('admin.arrText.redirected', { app, host }));
}
