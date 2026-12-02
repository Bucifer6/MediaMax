/**
 * Subtitle text filter: masks swear words (built-in English and Romanian lists) and applies the viewer's own word
 * replacements. Every Vibe player runs it on text subtitles next to the hearing-impaired clean-up (playerPrefs.ts).
 * Pure TypeScript, no imports, no DOM.
 *
 * Matching is by whole word, never inside a longer word, so "Scunthorpe", "class" or "Matsushita" stay as they are.
 * Words are compared in lower case without diacritics ("Pulă" = "pula"). User replacements are plain text: they are
 * escaped before they become a regular expression (see docs/decisions.md on plain-text keywords).
 *
 * The canonical copy lives in shared/src/profanity.ts; `node scripts/sync-types.mjs` copies it verbatim to
 * server/src/services/profanity.ts, web/src/player/profanity.ts and apps/mobile/src/player/profanity.ts. Synced files
 * can't import each other (the server needs `.js` specifiers, Metro and the mobile tests don't resolve them), so this
 * module stands alone and the players call it beside playerPrefs.ts.
 */

export interface TextFilterPrefs {
  /** Mask swear words. */
  profanity?: boolean;
  /** 'first' = f***, 'full' = ****. Default 'first'. */
  mask?: 'first' | 'full';
  /** Plain-text replacements, whole words, any letter case. */
  replacements?: { from: string; to: string }[];
}

/* --------------------------------- word lists -------------------------------- */

// Kept modest on purpose: strong swear words and slurs, not every rude word. Lower case, without diacritics. Both lists
// apply to every subtitle, so no word that is innocent in the other language ("arse" is "burnt" in Romanian, "curve"
// an English word).
const EN_WORDS = [
  'ass', 'asshole', 'assholes', 'arsehole', 'arseholes', 'dumbass', 'jackass', 'smartass',
  'bastard', 'bastards', 'bollocks', 'cocksucker', 'cocksuckers', 'dickhead', 'dickheads',
  'damn', 'damnit', 'dammit', 'goddamn', 'goddamned', 'goddammit', 'goddam',
  'piss', 'pissed', 'pisses', 'pissing', 'pussy', 'pussies', 'slut', 'sluts', 'slutty', 'whore', 'whores', 'twat', 'twats', 'tits',
  'wank', 'wanker', 'wankers', 'wanking', 'wanked',
  'bullshit', 'horseshit', 'dipshit', 'batshit', 'apeshit', 'chickenshit',
  'nigger', 'niggers', 'nigga', 'niggas', 'faggot', 'faggots',
];
const RO_WORDS = [
  'pula', 'pulii', 'pulei', 'pule', 'pulamea', 'pizda', 'pizdei', 'pizde', 'pizdo', 'pizdos', 'pizdoasa',
  'muie', 'muist', 'muisti', 'muista', 'muistule',
  'fut', 'futu', 'fute', 'futi', 'futem', 'futeti', 'futea', 'futeai', 'futut', 'fututi', 'futai', 'futui', 'futa', 'futacios',
  'cacat', 'cacatul', 'cacaturi', 'curva', 'curvei', 'curvele', 'curvo', 'tarfa', 'tarfe', 'tarfei', 'tarfo',
  'coaie', 'coaiele', 'bulangiu', 'bulangii', 'poponar', 'poponari', 'labagiu', 'labagii', 'sloboz',
];
/** Every word that starts with one of these is masked (no innocent English word does). */
const PREFIXES = ['fuck', 'shit', 'bitch', 'cunt'];
/** Masked anywhere inside a word ("motherfucker", "clusterfuck"). */
const INFIXES = ['fuck'];

const WORDS = new Set([...EN_WORDS, ...RO_WORDS]);

/* --------------------------------- matching ---------------------------------- */

/** Letters with diacritics → plain letters (explicit table: String.prototype.normalize isn't on every RN engine). */
const PLAIN: Record<string, string> = {
  ă: 'a', â: 'a', á: 'a', à: 'a', ä: 'a', ã: 'a', å: 'a', î: 'i', í: 'i', ì: 'i', ï: 'i', ș: 's', ş: 's', ț: 't', ţ: 't',
  é: 'e', è: 'e', ê: 'e', ë: 'e', ó: 'o', ò: 'o', ô: 'o', ö: 'o', õ: 'o', ú: 'u', ù: 'u', û: 'u', ü: 'u', ñ: 'n', ç: 'c',
};

/** A word as the lists store it: lower case, diacritics removed. */
export function plainWord(word: string): string {
  let out = '';
  for (const ch of word.toLowerCase()) out += PLAIN[ch] ?? ch;
  return out;
}

/** Whether one whole word (no spaces or punctuation) is a swear word. */
export function isProfane(word: string): boolean {
  const w = plainWord(word);
  if (!w) return false;
  if (WORDS.has(w)) return true;
  if (PREFIXES.some((p) => w.startsWith(p))) return true;
  return INFIXES.some((p) => w.includes(p));
}

const WORD = /[\p{L}\p{M}\p{N}]+/gu;
const WORD_CHAR = /[\p{L}\p{M}\p{N}]/u;

function maskWord(word: string, mask: 'first' | 'full'): string {
  const chars = Array.from(word);
  return mask === 'full' ? '*'.repeat(chars.length) : chars[0] + '*'.repeat(chars.length - 1);
}

/** Swear words in `text` masked ("f***" or "****"); everything else, line breaks included, is kept. */
export function maskProfanity(text: string, mask: 'first' | 'full' = 'first'): string {
  return text.replace(WORD, (w) => (isProfane(w) ? maskWord(w, mask) : w));
}

/* ------------------------------- replacements -------------------------------- */

const SYNTAX = /[\\^$.*+?()[\]{}|/]/g;
const escapeText = (s: string) => s.replace(SYNTAX, '\\$&');

/** The replacement in the letter case of what it replaces: "DAMN" → "DARN", "Damn" → "Darn". */
function matchCase(found: string, to: string): string {
  const letters = found.replace(/[^\p{L}]/gu, '');
  if (letters.length > 1 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) return to.toUpperCase();
  const first = letters.charAt(0);
  if (first && first === first.toUpperCase() && first !== first.toLowerCase()) return to.charAt(0).toUpperCase() + to.slice(1);
  return to;
}

interface Compiled { re: RegExp; to: string[] }
const compiledCache = new Map<string, Compiled | null>();

function compile(list: { from: string; to: string }[]): Compiled | null {
  const key = JSON.stringify(list);
  const hit = compiledCache.get(key);
  if (hit !== undefined) return hit;
  const rules = list
    .map((r) => ({ words: String(r.from ?? '').trim().split(/\s+/).filter(Boolean), to: String(r.to ?? '') }))
    .filter((r) => r.words.length > 0)
    // Longest first, so "son of a bitch" wins over "bitch".
    .sort((a, b) => b.words.join(' ').length - a.words.join(' ').length);
  // One pass over the text with every rule: a replacement's result is never replaced again.
  // A rule ending in a letter or digit must not end inside a word: checked in the pattern (lookahead works on every
  // engine), so a longer rule that half-matches ("hell no" in "hell nope") leaves room for a shorter one ("hell").
  const end = (r: { words: string[] }) => (WORD_CHAR.test(r.words[r.words.length - 1].slice(-1)) ? '(?![\\p{L}\\p{M}\\p{N}])' : '');
  const out = rules.length ? { re: new RegExp(rules.map((r) => `(${r.words.map(escapeText).join('\\s+')})${end(r)}`).join('|'), 'giu'), to: rules.map((r) => r.to) } : null;
  if (compiledCache.size > 50) compiledCache.clear();
  compiledCache.set(key, out);
  return out;
}

/** The viewer's replacements applied (whole words only, any letter case). */
export function replaceWords(text: string, list: { from: string; to: string }[] | null | undefined): string {
  if (!list?.length) return text;
  const c = compile(list);
  if (!c) return text;
  return text.replace(c.re, (...args: unknown[]) => {
    const found = args[0] as string;
    const offset = args[c.to.length + 1] as number;
    const whole = args[c.to.length + 2] as string;
    // Whole words only: a match glued to a letter or digit on either side is part of a longer word.
    if ((offset > 0 && WORD_CHAR.test(whole.charAt(offset - 1)) && WORD_CHAR.test(found.charAt(0)))
      || (WORD_CHAR.test(whole.charAt(offset + found.length)) && WORD_CHAR.test(found.charAt(found.length - 1)))) return found;
    const i = args.slice(1, c.to.length + 1).findIndex((g) => g !== undefined);
    return i < 0 ? found : matchCase(found, c.to[i]);
  });
}

/* --------------------------------- the filter -------------------------------- */

/** True when the filter changes nothing (so players can skip it). */
export function textFilterOff(prefs: TextFilterPrefs | null | undefined): boolean {
  return !prefs || (!prefs.profanity && !prefs.replacements?.length);
}

/** The viewer's filter as one function (replacements first, then masking), or null when it is off. */
export function textFilter(prefs: TextFilterPrefs | null | undefined): ((text: string) => string) | null {
  if (!prefs || textFilterOff(prefs)) return null;
  const mask = prefs.mask === 'full' ? 'full' : 'first';
  const list = prefs.replacements ?? [];
  return (text: string) => {
    let t = list.length ? replaceWords(text, list) : text;
    if (prefs.profanity) t = maskProfanity(t, mask);
    return t;
  };
}

/** A stable key for the filter's settings (for memoising filtered tracks). */
export const textFilterKey = (prefs: TextFilterPrefs | null | undefined): string =>
  textFilterOff(prefs) ? '' : JSON.stringify([!!prefs!.profanity, prefs!.mask ?? 'first', prefs!.replacements ?? []]);

/**
 * An ASS / SSA script with the filter applied to the spoken text of its Dialogue lines: override blocks ({\i1}),
 * line breaks (\N \n \h), styles and drawings are left as they are.
 */
export function filterAss(script: string, filter: (text: string) => string): string {
  return script.replace(/^(Dialogue:(?:[^,\n]*,){9})(.*)$/gm, (_m, head: string, body: string) =>
    head + body.split(/(\{[^}]*\}|\\[Nnh])/).map((part, i) => (i % 2 ? part : filter(part))).join(''));
}

/**
 * A WebVTT or SRT document with the filter applied to the text of its cues: the header, cue numbers and timings, NOTE /
 * STYLE / REGION blocks and tags (<i>, <c.yellow>) are left as they are.
 */
export function filterCueDocument(doc: string, filter: (text: string) => string): string {
  let skipBlock = false;
  return doc.split(/(\r?\n)/).map((line, i) => {
    if (i % 2) return line; // the line break itself
    if (!line.trim()) { skipBlock = false; return line; }
    if (skipBlock) return line;
    if (/^(WEBVTT|NOTE|STYLE|REGION)\b/.test(line)) { skipBlock = true; return line; }
    if (line.includes('-->') || /^\d+$/.test(line.trim())) return line;
    return line.split(/(<[^>]*>)/).map((part, j) => (j % 2 ? part : filter(part))).join('');
  }).join('');
}

/** A subtitle file URL of the server, asking for the viewer's filter to be applied (unchanged when the filter is off). */
export const withTextFilter = (url: string, prefs: TextFilterPrefs | null | undefined): string =>
  textFilterOff(prefs) ? url : `${url}${url.includes('?') ? '&' : '?'}filter=1`;
