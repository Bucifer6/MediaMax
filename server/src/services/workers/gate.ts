/**
 * The lines on which computers that help, or want to, say who they are: only so many may be open at a time without having done so. The log says
 * who was refused, but not each time.
 */
import type { FastifyRequest } from 'fastify';
import { retryLater } from '../../util/errors.js';
import { limitAddress } from '../../util/lockout.js';
import { logger } from '../../util/log.js';
import { isHomeAddress } from '../../util/net.js';
import { isLoopback } from '../../util/rateLimit.js';

const log = logger('workers');

/**
 * So many that haven't said who they are. `lines`, `linesPerAddress`: of computers that ask to help or were approved. `commandLines`, `commandLinesPerAddress`: of workers
 * by command, of which many can be behind one address and come back at the same moment; once for those at home and once for those from elsewhere. `logMs`: a refused
 * address gets one line in the log in that time.
 */
export const gateLimits = { lines: 30, linesPerAddress: 5, commandLines: 100, commandLinesPerAddress: 50, logMs: 60_000 };

/**
 * Who has places of its own, so that none of them takes those of another: `asks`, computers that ask to help or were approved (all of them are at home, fromHome.ts), and
 * the workers by command, who come from anywhere.
 */
type Who = 'asks' | 'command';
const places = (who: Who, address: string) => (who === 'asks' ? 'asks' : isHomeAddress(address) || isLoopback(address) ? 'command at home' : 'command from elsewhere');
/** By whose places they take, and then by address (limitAddress), the lines that haven't said yet who they are. */
const unnamed = new Map<ReturnType<typeof places>, Map<string, number>>();

/**
 * A line from `address` wants to open: it gets a place among those that haven't said who they are, or is refused. Asked before the upgrade, so that this is an
 * ordinary answer. What it answers frees the place, and so does the end of the line, also of one whose upgrade fails.
 */
export function enter(req: FastifyRequest, address: string, who: Who): () => void {
  const { socket } = req;
  // (A request that asks for no line gets none, and its connection can stay open for others. One that is closed already doesn't say so again.)
  if (!req.ws || socket.destroyed) return () => {};
  const from = limitAddress(address);
  const its = places(who, address);
  const taken = unnamed.get(its) ?? new Map<string, number>();
  unnamed.set(its, taken);
  const inAll = [...taken.values()].reduce((sum, n) => sum + n, 0);
  const [most, mostOfOne] = who === 'asks' ? [gateLimits.lines, gateLimits.linesPerAddress] : [gateLimits.commandLines, gateLimits.commandLinesPerAddress];
  if ((taken.get(from) ?? 0) >= mostOfOne || inAll >= most) {
    refusedLine(address, 'too many lines are open that haven\'t said who they are');
    throw retryLater(429, 'Too many connections are waiting to say who they are. Try again in a few seconds.', 'too_many_lines', 10);
  }
  taken.set(from, (taken.get(from) ?? 0) + 1);
  let held = true;
  const free = () => {
    if (!held) return;
    held = false;
    socket.off('close', free);
    const left = taken.get(from)! - 1;
    if (left) taken.set(from, left);
    else taken.delete(from);
  };
  socket.once('close', free);
  return free;
}

/** By address (limitAddress), when the log last said that it was refused; the longest ago first. */
const logged = new Map<string, number>();

/** Says in the log that a line from there was refused, and why: once in a while for each address, whatever the reasons. */
export function refusedLine(address: string, why: string): void {
  const now = performance.now();
  for (const [from, at] of logged) {
    if (now - at < gateLimits.logMs) break;
    logged.delete(from);
  }
  const from = limitAddress(address);
  if (logged.has(from)) return;
  logged.set(from, now);
  log.warn(`A computer that wants to help was refused at ${address}: ${why}`);
}
