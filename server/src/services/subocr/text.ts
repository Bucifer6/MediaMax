/**
 * Subtitle OCR, the text side (pure, unit-tested): which Tesseract language data to use for a track, clean-up of
 * what Tesseract read (the usual confusions), turning recognised pictures into timed cues and writing the SRT.
 */
import { lang2 } from '../playerPrefs.js';
import { srtTime } from '../autosubs/srt.js';

/* --------------------------------- languages --------------------------------- */

/** ISO 639-1 → Tesseract language data names (first installed one wins). */
const TESSERACT: Record<string, string[]> = {
  en: ['eng'], ro: ['ron'], fr: ['fra'], de: ['deu'], es: ['spa'], it: ['ita'], pt: ['por'], nl: ['nld'], sv: ['swe'], no: ['nor'],
  da: ['dan'], fi: ['fin'], pl: ['pol'], tr: ['tur'], ar: ['ara'], he: ['heb'], el: ['ell'], cs: ['ces'], hu: ['hun'], bg: ['bul'],
  hr: ['hrv'], sr: ['srp_latn', 'srp'], sk: ['slk'], sl: ['slv'], uk: ['ukr'], ru: ['rus'], vi: ['vie'], th: ['tha'], id: ['ind'],
  ms: ['msa'], fa: ['fas'], sq: ['sqi'], is: ['isl'], et: ['est'], lv: ['lav'], lt: ['lit'], ca: ['cat'], eu: ['eus'], gl: ['glg'],
  ja: ['jpn'], ko: ['kor'], zh: ['chi_sim', 'chi_tra'], hi: ['hin'], bn: ['ben'], ta: ['tam'], te: ['tel'], ur: ['urd'], tl: ['tgl'],
  mk: ['mkd'], bs: ['bos'], be: ['bel'], ka: ['kat'], hy: ['hye'], az: ['aze'], kk: ['kaz'], uz: ['uzb'], af: ['afr'], sw: ['swa'],
  cy: ['cym'], ga: ['gle'], mt: ['mlt'], ml: ['mal'], mr: ['mar'], kn: ['kan'], gu: ['guj'], pa: ['pan'], ne: ['nep'], si: ['sin'],
  km: ['khm'], lo: ['lao'], my: ['mya'], mn: ['mon'], eo: ['epo'], la: ['lat'], lb: ['ltz'],
};

/** Tesseract language data names a track's language would use (empty when unknown). */
export function tesseractCodes(language: string | null | undefined): string[] {
  const l = lang2(language);
  if (!l) return [];
  return TESSERACT[l] ?? (/^[a-z]{3}$/.test(l) ? [l] : []);
}

/**
 * The language data to read a track with: the track's own when installed, else English (or whatever is installed)
 * with `missing` naming the data that would have been right. Unknown languages read as English.
 */
export function pickTesseractLanguage(language: string | null | undefined, installed: string[]): { code: string | null; missing: string | null } {
  const wanted = tesseractCodes(language);
  const hit = wanted.find((c) => installed.includes(c));
  if (hit) return { code: hit, missing: null };
  const fallback = installed.includes('eng') ? 'eng' : installed.find((c) => c !== 'osd' && c !== 'equ') ?? null;
  return { code: fallback, missing: wanted[0] ?? null };
}

/* --------------------------------- clean-up ---------------------------------- */

const LETTER = /\p{L}/u;
const LOWER = /\p{Ll}/u;
/** Before a "sentence start": nothing, end punctuation, a dialogue dash or an opening quote. */
const SENTENCE_START = /(?:^|[.!?…]\s+|^[-–—]\s*|["“'‘(¿¡]\s*)$/;

/** "|" is never in subtitles: it's an I at a word or sentence start, an l inside or after letters. */
function fixPipes(line: string): string {
  return line.replace(/\|/g, (_m, i: number, s: string) => {
    // "wi||": a run of pipes after letters is all l's.
    let j = i - 1;
    while (s.charAt(j) === '|') j--;
    const prev = s.charAt(j);
    const next = s.charAt(i + 1);
    if (LETTER.test(prev)) return 'l';
    if (LOWER.test(next) && !SENTENCE_START.test(s.slice(0, i))) return 'l';
    return 'I';
  });
}

/** English only: a lone or contracted lower-case l that can only be "I" ("l think", "l'm", "lt's"). */
function fixEnglishI(line: string): string {
  return line
    .replace(/(^|[\s"“(\-])l(?=['’](?:m|ve|ll|d)\b|[\s,.!?]|$)/g, '$1I')
    .replace(/(^|[\s"“(\-])l([tfns])(?=['’]|\b)/g, '$1I$2');
}

/** Tidy one line Tesseract read: spaces, dialogue dashes, I/l confusions, stray marks at the ends. */
function fixLine(line: string, english: boolean): string {
  let s = line.replace(/[ \t ]+/g, ' ').trim();
  s = s.replace(/^[–—]\s*/, '- ').replace(/''/g, '"');
  s = fixPipes(s);
  if (english) s = fixEnglishI(s);
  // Edge marks from outlines and boxes ("_", "~", "=", "\", "»") that never start or end a subtitle line.
  s = s.replace(/^[_~=\\/«»•·]+\s*/, '').replace(/\s*[_~=\\/«»•·]+$/, '');
  return s.trim();
}

/**
 * What Tesseract read, cleaned for display: whitespace collapsed, empty and junk-only lines dropped, the usual
 * confusions fixed ("| think" → "I think", "wi||" → "will"; English "l'm" → "I'm"). Line breaks are kept.
 */
export function cleanOcrText(raw: string, language?: string | null): string {
  const l = lang2(language);
  const english = !l || l === 'en';
  return raw
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => fixLine(line, english))
    .filter((line) => /[\p{L}\p{N}♪♫?!]/u.test(line))
    .join('\n');
}

/**
 * Tesseract's text output for a list of images: each page ends with a form feed. Null when the count doesn't match
 * (the caller then reads the images one by one).
 */
export function splitPages(stdout: string, count: number): string[] | null {
  const parts = stdout.split('\f');
  if (parts.length !== count + 1 || parts[count].trim()) return null;
  return parts.slice(0, count);
}

/* ----------------------------------- cues ------------------------------------ */

/** One change on screen: every text block shown from `startMs` to `endMs`, already recognised. */
export interface OcrEvent {
  startMs: number;
  endMs: number;
  regions: { text: string; top: boolean }[];
}

export interface OcrCue {
  startMs: number;
  endMs: number;
  text: string;
  /** Shown at the top of the picture (signs, forced subtitles). */
  top: boolean;
}

/**
 * Screen changes → cues. A block that stays the same across changes (a sign while the dialogue below it changes, a
 * fade's steps) is one cue; blips shorter than `minMs` are dropped and cues that never end are cut at `maxMs`.
 */
export function buildCues(events: OcrEvent[], opts: { minMs?: number; maxMs?: number; mergeGapMs?: number } = {}): OcrCue[] {
  const minMs = opts.minMs ?? 100;
  const maxMs = opts.maxMs ?? 20_000;
  const gap = opts.mergeGapMs ?? 250;
  const cues: OcrCue[] = [];
  let open: OcrCue[] = [];
  for (const ev of [...events].sort((a, b) => a.startMs - b.startMs)) {
    const next: OcrCue[] = [];
    for (const r of ev.regions) {
      const text = r.text.trim();
      if (!text) continue;
      const same = open.find((c) => c.text === text && c.top === r.top && c.endMs >= ev.startMs - gap && !next.includes(c));
      if (same) {
        same.endMs = Math.max(same.endMs, ev.endMs);
        next.push(same);
      } else {
        const c = { startMs: ev.startMs, endMs: ev.endMs, text, top: r.top };
        cues.push(c);
        next.push(c);
      }
    }
    open = next;
  }
  return cues
    .filter((c) => c.endMs - c.startMs >= minMs)
    .map((c) => (c.endMs - c.startMs > maxMs ? { ...c, endMs: c.startMs + maxMs } : c))
    .sort((a, b) => a.startMs - b.startMs || Number(b.top) - Number(a.top));
}

/** Cues → SRT. Top cues carry the `{\an8}` tag players use for top-positioned lines. */
export function ocrSrt(cues: OcrCue[]): string {
  return cues.map((c, i) => `${i + 1}\n${srtTime(c.startMs)} --> ${srtTime(c.endMs)}\n${c.top ? '{\\an8}' : ''}${c.text}\n`).join('\n');
}
