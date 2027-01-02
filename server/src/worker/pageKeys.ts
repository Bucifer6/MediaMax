/**
 * What opens the page of Vibe Worker (page.ts) for changes. The key lies on that computer, readable for the worker, the person who was there at setup and
 * administrators. Whoever can read it can make a ticket with it, as the icon next to the clock has to (VibeWorkerTray.cs). The page gives the ticket back for a
 * secret that its tab keeps. The key itself never travels.
 *
 * Both programs work out the same bytes: HMAC-SHA256 as base64url without "=". The first line of what is signed says what it is for, so that none can be taken for
 * another one.
 */
import crypto from 'node:crypto';

/** ticketMs: how long a ticket is good, which is made and used in one go. tabMs: how long a tab can change things. */
export const pageTiming = { ticketMs: 60_000, tabMs: 2 * 3_600_000 };

const newNonce = () => crypto.randomBytes(16);
const sign = (key: Buffer, ...lines: (string | number)[]) => crypto.createHmac('sha256', key).update(lines.join('\n')).digest('base64url');
const same = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Its time, its nonce and its signature, of something that is written as a ticket or a secret is. */
function partsOf(kind: 't1' | 's1', text: unknown): { ms: number; nonce: string; signature: string } | null {
  const [, was, ms, nonce, signature] = (typeof text === 'string' && /^([ts]1)\.(\d{1,15})\.([\w-]{22})\.([\w-]{43})$/.exec(text)) || [];
  return was === kind ? { ms: Number(ms), nonce: nonce!, signature: signature! } : null;
}

/** Which page a ticket is for. `startId`: another one at each start of the program. */
interface TicketFor { startId: string; port: number }
const signTicket = (key: Buffer, o: TicketFor, ms: number, nonce: string) => sign(key, 'ticket', o.startId, o.port, ms, nonce);

export function makeTicket(key: Buffer, o: TicketFor & { at?: number; nonce?: Buffer }): string {
  const ms = o.at ?? Date.now();
  const nonce = (o.nonce ?? newNonce()).toString('base64url');
  return `t1.${ms}.${nonce}.${signTicket(key, o, ms, nonce)}`;
}

/**
 * The nonce of a ticket that is good here and now, else null. Whoever asks sees to it that each is taken once. (A ticket can also be a little ahead: the clock may
 * have been set back since, and two programs don't read it alike.)
 */
export function ticketNonce(key: Buffer, o: TicketFor, ticket: unknown): string | null {
  const t = partsOf('t1', ticket);
  return t && Math.abs(Date.now() - t.ms) <= pageTiming.ticketMs && same(t.signature, signTicket(key, o, t.ms, t.nonce)) ? t.nonce : null;
}

const signSecret = (key: Buffer, port: number, untilMs: number, nonce: string) => sign(key, 'tab', port, untilMs, nonce);

/** For a tab. Nothing of it is stored here, so it is still good after a restart: setup and an update start the worker anew while its page is open. */
export function makeSecret(key: Buffer, port: number): string {
  const untilMs = Date.now() + pageTiming.tabMs;
  const nonce = newNonce().toString('base64url');
  return `s1.${untilMs}.${nonce}.${signSecret(key, port, untilMs, nonce)}`;
}

export function isSecret(key: Buffer, port: number, secret: unknown): boolean {
  const s = partsOf('s1', secret);
  return !!s && Date.now() < s.ms && same(s.signature, signSecret(key, port, s.ms, s.nonce));
}

/** Shows whoever has the key as well that the program at this port has it: another one can have taken the port, and must not get a ticket. */
export const helloProof = (key: Buffer, port: number, challenge: string): string => sign(key, 'hello', port, challenge);
