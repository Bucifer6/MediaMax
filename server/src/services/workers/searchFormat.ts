/**
 * How a computer that is to help and its server find each other on the home network, for both programs: the computer asks everybody by broadcast on UDP 8484,
 * and each server says which one it is. Both datagrams are JSON; what they hold besides these fields is ignored.
 *
 * A question always has the same length, and no answer is longer, so that nobody gets more out of a server than he has sent. The question's length and `v: 1`
 * are fixed for good: programs of different versions have to understand each other.
 */
import { isObject } from '../../util/misc.js';
import { shownName } from '../../util/shownName.js';
import { JOIN_PROTOCOL } from './proof.js';

export const SEARCH_PORT = 8484;
/** Of a question exactly, of an answer at most. */
export const SEARCH_BYTES = 512;

/**
 * `v`: the version of the way in which the two find each other, join and prove themselves; 0 when it isn't said. `asker`: another one at each start of the
 * program, so that a computer with two network cards is one ('' when none is said that can be used). `name`: of a computer that no server has approved yet.
 * `id`: of the server that it has lost.
 */
export interface Question { v: number; asker: string; name?: string; id?: string }
/** `port`: at which the web app is. The address is the one that the answer comes from. */
export interface Answer { v: number; id: string; name: string; version: string; port: number }

const bytesOf = (vibe: 'find' | 'here', said: object) => Buffer.from(JSON.stringify({ vibe, v: JOIN_PROTOCOL, ...said }));

function said(b: Buffer, vibe: 'find' | 'here'): Record<string, unknown> | null {
  try {
    const m: unknown = JSON.parse(b.toString());
    return isObject(m) && (m as { vibe?: unknown }).vibe === vibe ? (m as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
const textOf = (v: unknown, most: number): string | null => (typeof v === 'string' && v.length <= most ? v : null);
const versionOf = (v: unknown): number => (typeof v === 'number' ? v : 0);

export function questionBytes({ asker, name, id }: Omit<Question, 'v'>): Buffer {
  const words = bytesOf('find', { asker, name: shownName(name) || undefined, id });
  if (words.length > SEARCH_BYTES) throw new Error(`A question can't be longer than ${SEARCH_BYTES} bytes`);
  return Buffer.concat([words, Buffer.alloc(SEARCH_BYTES - words.length, ' ')]);
}

export function readQuestion(b: Buffer): Question | null {
  const q = b.length === SEARCH_BYTES ? said(b, 'find') : null;
  if (!q || (q.id !== undefined && typeof q.id !== 'string')) return null;
  const name = shownName(q.name);
  return { v: versionOf(q.v), asker: textOf(q.asker, 64) ?? '', ...(name && { name }), ...(q.id !== undefined && { id: q.id }) };
}

/** null: it would be longer than a question. */
export function answerBytes({ id, name, version, port }: Omit<Answer, 'v'>): Buffer | null {
  const words = bytesOf('here', { id, name: shownName(name), version, port });
  return words.length <= SEARCH_BYTES ? words : null;
}

export function readAnswer(b: Buffer): Answer | null {
  const a = b.length <= SEARCH_BYTES ? said(b, 'here') : null;
  if (!a) return null;
  const [id, version, port] = [textOf(a.id, 64), textOf(a.version, 40), a.port];
  if (!id || version === null || typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { v: versionOf(a.v), id, name: shownName(a.name), version, port };
}
