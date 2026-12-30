import type { FastifyInstance, FastifyRequest } from 'fastify';
import { begin, joinLimits, lookBefore } from '../services/workers/asking.js';
import { throughSomebody, whoAsks, type Caller } from '../services/workers/fromHome.js';
import { enter, refusedLine } from '../services/workers/gate.js';
import { addressOf } from '../services/workers/proof.js';
import { isObject } from '../util/misc.js';

/** Nothing that a computer says here is longer. */
const MOST_BYTES = 4096;
/** Looks at a line from one ping to the next. */
const LOOKS_PER_PING = 3;

function read(raw: Buffer): { type?: unknown; port?: unknown; nonce?: unknown } | null {
  if (raw.length > MOST_BYTES) return null;
  try {
    const m: unknown = JSON.parse(String(raw));
    return isObject(m) ? m : null;
  } catch {
    return null;
  }
}

/** Computers ask to join: another one on the home network, by itself, whose program is Vibe Worker. */
export default async function workerJoiningRoutes(app: FastifyInstance) {
  /** By request, who asks, and what frees the place of its line. */
  const letIn = new WeakMap<FastifyRequest, { caller: Caller; free: () => void }>();
  const knocks = async (req: FastifyRequest) => {
    let caller: Caller;
    try {
      caller = lookBefore(() => whoAsks(req));
    } catch (e) {
      refusedLine(req.ip, (e as Error).message);
      throw e;
    }
    letIn.set(req, { caller, free: enter(req, caller.address) });
  };

  /**
   * The line on which a computer asks, and waits until an administrator has answered (services/workers/asking.ts). It is one of those that haven't said who they
   * are until it waits. Close codes: 1000 after a last word; 4000 not understood; 4011 it speaks another version. One that says nothing for 10 s is cut.
   */
  app.get('/workers/pair', { websocket: true, preValidation: knocks }, (socket, req) => {
    const { caller, free } = letIn.get(req)!;
    // (Asked at once: a line that is closed has no address any more.)
    const address = addressOf(req.socket.localAddress, req.socket.localPort);
    let pairing: ReturnType<typeof begin> | null = null;
    /** An administrator can see its request. From then on it is asked whether it is still there. */
    let waits = false;
    const isOpen = () => socket.readyState === 1;
    const say = (m: object) => {
      if (isOpen()) socket.send(JSON.stringify(m));
    };

    let silentMs = 0;
    let countedTo = performance.now();
    let looks = 0;
    const lookMs = joinLimits.pingMs / LOOKS_PER_PING;
    const watch = setInterval(() => {
      const now = performance.now();
      // When this server has stood still for a while, what the computer said meanwhile is here, but not read yet.
      silentMs += Math.min(now - countedTo, 2 * lookMs);
      countedTo = now;
      if (silentMs > joinLimits.silentMs) return socket.terminate();
      if (waits && ++looks % LOOKS_PER_PING === 0) say({ type: 'ping' });
    }, lookMs);
    socket.on('close', () => {
      clearInterval(watch);
      pairing?.gone();
    });

    socket.on('message', (raw: Buffer) => {
      // (It has been refused, and what it said after that still comes.)
      if (!isOpen()) return;
      silentMs = 0;
      countedTo = performance.now();
      const m = read(raw);
      if (m?.type === 'ask' && !pairing) {
        pairing = begin(m, caller, address, say, (code, why) => socket.close(code, why), throughSomebody(req, m.port));
      } else if (m?.type === 'open' && pairing) {
        pairing.open(m.nonce);
        if (!isOpen()) return;
        waits = true;
        free();
      } else if (m?.type !== 'pong' || !waits) {
        pairing?.gone();
        refusedLine(caller.address, 'it said something else than what is asked of a computer that wants to join');
        socket.close(4000, 'not understood');
      }
    });
  });
}
