/** What no name needs: control characters count as a space, what turns the writing round or can't be seen as nothing. (U+200C and U+200D join letters and pictures.) */
const CONTROL = /\p{Cc}/gu;
const UNSEEN = /(?![\u200c\u200d])[\p{Cf}\p{Cs}]/gu;
const ENDS = /^[\s\u200c\u200d]+|[\s\u200c\u200d]+$/g;

/**
 * A name that came from somewhere else, as it can be shown, stored and logged: one line of at most `most` characters (code points), with single spaces.
 * '' when it isn't text, or nothing of it is left.
 */
export function shownName(text: unknown, most = 60): string {
  if (typeof text !== 'string') return '';
  const name = text.replace(CONTROL, ' ').replace(UNSEEN, '').replace(/\s+/g, ' ').replace(ENDS, '');
  return [...name].slice(0, most).join('').replace(ENDS, ''); // (cut, it can end in a space or in the middle of a picture)
}
