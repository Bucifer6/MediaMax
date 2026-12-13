/**
 * A sentence with a styled part (a bold username, a highlighted address) stays one translation, so translators keep
 * the word order: translate with mark(i) in place of each styled value, then split the result around the marks.
 *
 *   markedParts(tr('app.setPassword.accountReady', { username: mark(0) }))
 *     .map((p, i) => (typeof p === 'number' ? <T key={i} weight="700">{username}</T> : p))
 */
const BASE = 0xe000; // Unicode private use area: never part of a translation.
const MAX = 16;

export const mark = (i: number) => String.fromCharCode(BASE + i);

/** The plain text runs of `text` as strings and each mark as its index, in the translation's order. */
export function markedParts(text: string): (string | number)[] {
  const out: (string | number)[] = [];
  let plain = '';
  for (const ch of text) {
    const i = ch.charCodeAt(0) - BASE;
    if (i >= 0 && i < MAX) {
      if (plain) out.push(plain);
      plain = '';
      out.push(i);
    } else plain += ch;
  }
  if (plain) out.push(plain);
  return out;
}
