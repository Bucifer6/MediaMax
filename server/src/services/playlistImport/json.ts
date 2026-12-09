import { badRequest } from '../../util/errors.js';
import { pacer } from './pace.js';

/**
 * JSON for uploaded files, read with a turn of the event loop every SLICE_MS (pace.ts) instead of one JSON.parse.
 *
 * JSON.parse can't be paced, and its cost depends on the shape, not only the size: within 25 MB, 8 million `{}` take
 * ~3 s, and objects with many different keys ~1–5 s however few containers there are (each new set of keys is a new
 * hidden class). Here objects are null-prototype dictionaries (no hidden classes, no `__proto__` surprises), so the
 * work is linear in the text and split into slices.
 *
 * Limits (a file over one is refused as "too large or complex"): 600,000 objects and arrays, 3,000,000 values,
 * 10,000 keys in one object, 64 levels of nesting, one string or run of whitespace over 1 MB of the text (each is read
 * in one step). Real exports stay far under them: a 500-playlist × 100-track Spotify file has ~100,000 containers and
 * ~500,000 values; 25 MB of the densest real export ~250,000 and ~1,000,000.
 *
 * Strings and keys longer than 65,536 characters are deliberately cut to their first 65,536 (MAX_STRING).
 */

export const MAX_JSON_CONTAINERS = 600_000;
const MAX_JSON_VALUES = 3_000_000;
const MAX_DEPTH = 64;
const MAX_MEMBERS = 10_000;
/** Characters kept of one string (fields are cut far shorter later; a key longer than this is cut too). */
const MAX_STRING = 65_536;
/** Longest string (quotes and escapes included) or run of whitespace, in characters of the text: each is one step. */
const MAX_TOKEN = 1 << 20;

const tooComplex = () => badRequest("Couldn't read this file: it's too large or complex");
class Invalid extends Error {}

type Container = { kind: 'a'; v: unknown[] } | { kind: 'o'; v: Record<string, unknown>; key: string; members: number };

const NUM = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const isHex = (c: number) => (c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102);
const ESC: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };

/**
 * The value of `text` as JSON. Throws `Invalid` (a SyntaxError-like error) for text that isn't JSON, and a 400
 * ("too large or complex") over the limits.
 */
export async function parseJsonPaced(text: string): Promise<unknown> {
  const n = text.length;
  const p = pacer();
  let i = 0;
  /** Work since the pacer was last asked: one per value, plus one per escape and per 64 characters of strings. */
  let work = 0;
  let containers = 0;
  let values = 0;
  const stack: Container[] = [];

  const ws = () => {
    const start = i;
    for (;;) {
      const c = text.charCodeAt(i);
      if (c === 32 || c === 10 || c === 13 || c === 9) {
        if (++i - start > MAX_TOKEN) throw tooComplex();
      } else break;
    }
    work += (i - start) >> 6;
  };

  /**
   * The string at `i` (its opening quote). Plain runs are found by scanning, never by searching the rest of the text.
   * Synchronous (an await per string would cost more than the string), so a string may span at most MAX_TOKEN
   * characters of the text; only its first MAX_STRING characters are kept (past them escapes are only checked).
   */
  const readString = (): string => {
    let j = i + 1;
    let from = j;
    // With escapes, the kept text is gathered as pieces and joined once at the end: adding to one string per escape
    // would keep every step of it alive as a piece of the result (~30 bytes per escape).
    let pieces: string[] | null = null;
    let kept = 0;
    const end = Math.min(n, i + MAX_TOKEN);
    for (;;) {
      if (j >= end) {
        if (j >= n) throw new Invalid('unterminated string');
        throw tooComplex();
      }
      const c = text.charCodeAt(j);
      if (c === 34 /* " */) {
        work += (j - i) >> 6; // escapes included: at most MAX_TOKEN / 64 for one string
        i = j + 1;
        if (!pieces) return text.slice(from, Math.min(j, from + MAX_STRING));
        if (kept < MAX_STRING && j > from) pieces.push(text.slice(from, Math.min(j, from + MAX_STRING - kept)));
        return pieces.join('');
      }
      if (c !== 92 /* \ */) {
        if (c < 32) throw new Invalid('control character in a string'); // as JSON.parse
        j++;
        continue;
      }
      const keep = kept < MAX_STRING;
      if (keep && j > from) {
        const piece = text.slice(from, Math.min(j, from + MAX_STRING - kept));
        (pieces ??= []).push(piece);
        kept += piece.length;
      }
      const e = text[j + 1];
      let ch: string;
      if (e === 'u') {
        if (!(isHex(text.charCodeAt(j + 2)) && isHex(text.charCodeAt(j + 3)) && isHex(text.charCodeAt(j + 4)) && isHex(text.charCodeAt(j + 5)))) throw new Invalid('bad escape');
        ch = keep && kept < MAX_STRING ? String.fromCharCode(parseInt(text.slice(j + 2, j + 6), 16)) : '';
        j += 6;
      } else if (e !== undefined && ESC[e] !== undefined) {
        ch = ESC[e];
        j += 2;
      } else throw new Invalid('bad escape');
      if (keep && kept < MAX_STRING) {
        (pieces ??= []).push(ch);
        kept++;
      } else pieces ??= [];
      from = j;
    }
  };

  /** Adds a finished value to the open container (or returns it as the result at the top). */
  let result: unknown;
  let done = false;
  const put = (v: unknown) => {
    if (++values > MAX_JSON_VALUES) throw tooComplex();
    const top = stack[stack.length - 1];
    if (!top) {
      result = v;
      done = true;
    } else if (top.kind === 'a') top.v.push(v);
    else top.v[top.key] = v;
  };

  // Expecting: a value; after a value: `,` or the close of the open container.
  for (;;) {
    if (++work >= 1024) {
      work = 0;
      if (p.due()) await p.pause();
    }
    ws();
    const top = stack[stack.length - 1];
    // In an object, a key comes first (an empty object was closed where it opened, so one always follows).
    if (top?.kind === 'o') {
      if (text.charCodeAt(i) !== 34) throw new Invalid('expected a key');
      if (++top.members > MAX_MEMBERS) throw tooComplex(); // growing one huge dictionary rehashes it whole
      top.key = readString();
      ws();
      if (text.charCodeAt(i) !== 58 /* : */) throw new Invalid('expected :');
      i++;
      ws();
    }
    const c = text.charCodeAt(i);
    if (c === 123 /* { */ || c === 91 /* [ */) {
      if (++containers > MAX_JSON_CONTAINERS || stack.length >= MAX_DEPTH) throw tooComplex();
      i++;
      ws();
      const empty = text.charCodeAt(i) === (c === 123 ? 125 : 93);
      const box: Container = c === 123 ? { kind: 'o', v: Object.create(null) as Record<string, unknown>, key: '', members: 0 } : { kind: 'a', v: [] };
      if (empty) {
        i++;
        put(box.v);
      } else {
        stack.push(box);
        continue;
      }
    } else if (c === 34) put(readString());
    else if (c === 116 && text.startsWith('true', i)) { i += 4; put(true); }
    else if (c === 102 && text.startsWith('false', i)) { i += 5; put(false); }
    else if (c === 110 && text.startsWith('null', i)) { i += 4; put(null); }
    else {
      NUM.lastIndex = i;
      const m = NUM.exec(text);
      if (!m) throw new Invalid('unexpected character');
      i += m[0].length;
      put(Number(m[0]));
    }
    // After a value: commas and closes.
    for (;;) {
      if (done) {
        ws();
        if (i < n) throw new Invalid('text after the end');
        return result;
      }
      ws();
      const open = stack[stack.length - 1];
      const d = text.charCodeAt(i);
      if (d === 44 /* , */) {
        i++;
        break;
      }
      if ((open.kind === 'a' && d === 93) || (open.kind === 'o' && d === 125)) {
        i++;
        stack.pop();
        put(open.v);
        continue;
      }
      throw new Invalid('expected , or a close');
    }
  }
}

export { Invalid as JsonSyntaxError };
