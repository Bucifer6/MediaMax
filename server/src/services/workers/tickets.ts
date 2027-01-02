/**
 * Tickets: what a worker shows with one request that is no run's. It asks for one on its line (protocol.ts), so that its key, which is good
 * for ever, needn't go with that request.
 *
 * registry.ts, which knows the workers and their lines, needs this file as well. So nothing of it is called while the modules load.
 */
import crypto from 'node:crypto';
import type { TicketFor } from './protocol.js';
import { fromItsLine } from './registry.js';

/** How long a ticket is good, and how many can be open for one computer. */
const TICKET_MS = 30_000;
const MOST_OPEN = 4;

interface Ticket { workerId: string; purpose: TicketFor; until: number }
/** Those that are open, by their hash, the oldest first. `until`: by performance.now(). */
const tickets = new Map<string, Ticket>();
const hashOf = (ticket: string) => crypto.createHash('sha256').update(ticket).digest('hex');

/** A ticket for this computer, which has a line. When it has too many, its oldest one is no longer good. */
export function giveTicket(workerId: string, purpose: TicketFor): string {
  const open = [...tickets].filter(([, t]) => t.workerId === workerId);
  if (open.length >= MOST_OPEN) tickets.delete(open[0][0]);
  const ticket = crypto.randomBytes(32).toString('base64url');
  tickets.set(hashOf(ticket), { workerId, purpose, until: performance.now() + TICKET_MS });
  return ticket;
}

/**
 * Whose ticket comes with a request for this purpose from this address (`through`: as for fromItsLine); it is used up then. null: it isn't good, or not here.
 * (That leaves it to the computer that it was given to.)
 */
export function takeTicket(ticket: unknown, purpose: TicketFor, address: string, through?: string): string | null {
  if (typeof ticket !== 'string') return null;
  const hash = hashOf(ticket);
  const t = tickets.get(hash);
  if (!t || t.purpose !== purpose || performance.now() > t.until || !fromItsLine(t.workerId, address, through)) return null;
  tickets.delete(hash);
  return t.workerId;
}

/** The line is gone on which a computer was given its tickets. */
export function endTickets(workerId: string): void {
  for (const [hash, t] of tickets) if (t.workerId === workerId) tickets.delete(hash);
}
