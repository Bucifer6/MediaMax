import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ComputersAsking, TranscodeWorkerInfo } from '@mediamax/shared';
import { requireAdmin, requireAdminDevice } from '../http.js';
import { logActivity } from '../services/activity.js';
import { approve, begin, computersAsking, decline, joinLimits, lookBefore, mayAsk, setMayAsk } from '../services/workers/asking.js';
import { throughSomebody, whoAsks, type Caller } from '../services/workers/fromHome.js';
import { enter, refusedLine } from '../services/workers/gate.js';
import { addressOf } from '../services/workers/proof.js';
import { badRequest } from '../util/errors.js';
import { logger } from '../util/log.js';
import { isObject } from '../util/misc.js';
import { withCards } from './workers.js';

const log = logger('workers');

/** Nothing that a computer says here is longer. */
const MOST_BYTES = 4096;
/** Looks at a line from one ping to the next. */
const LOOKS_PER_PING = 3;

function read(raw: Buffer): { type?: unknown; port?: unknown; nonce?: unknown; proof?: unknown } | null {
  if (raw.length > MOST_BYTES) return null;
  try {
    const m: unknown = JSON.parse(String(raw));
    return isObject(m) ? m : null;
  } catch {
    return null;
  }
}

/** Computers ask to join: another one on the home network, by itself, whose program is Vibe Worker. And administrators answer them. */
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
    letIn.set(req, { caller, free: enter(req, caller.address, 'asks') });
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
      // (What is too long isn't read. When it comes first it is taken for an `ask` that isn't understood, so it counts as one that has begun.)
      if (!pairing && (m?.type === 'ask' || raw.length > MOST_BYTES)) {
        pairing = begin(m, caller, address, { isOpen, say, end: (code, why) => socket.close(code, why) }, throughSomebody(req, m?.port));
      } else if (m?.type === 'open' && pairing) {
        pairing.open(m.nonce, m.proof);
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

  /* ---------------------------- admin side ---------------------------- */

  app.get('/admin/workers/asking', async (req): Promise<ComputersAsking> => {
    requireAdmin(req);
    return computersAsking();
  });

  /** Whether new computers may ask to join. What is chosen is stored also when it is so already: it goes on when a later version would do otherwise by itself. */
  app.put<{ Body: { mayAsk?: unknown } }>('/admin/workers/asking', async (req): Promise<ComputersAsking> => {
    const { user } = requireAdmin(req);
    const on = req.body?.mayAsk;
    if (typeof on !== 'boolean') throw badRequest('mayAsk must be true or false');
    const before = mayAsk();
    setMayAsk(on);
    if (on !== before) logActivity('worker.asking', `${user.displayName} ${on ? 'lets' : 'no longer lets'} new computers ask to join`, { userId: user.id, userName: user.displayName });
    return computersAsking();
  });

  /**
   * From now on the computer reads the films that it converts, so somebody has to have signed in for this: an API key isn't enough. Once it is stored it has
   * happened, and the answer says so, also when Activity can't.
   */
  app.post<{ Params: { id: string } }>('/admin/workers/asking/:id/approve', async (req): Promise<TranscodeWorkerInfo> => {
    const { user } = requireAdminDevice(req);
    const worker = approve(req.params.id, user);
    try {
      logActivity('worker.approve', `${user.displayName} approved the computer ${worker.name}`, { userId: user.id, userName: user.displayName, severity: 'warning' });
    } catch (e) {
      log.warn(`The computer ${worker.name} was approved, and Activity could not say so: ${(e as Error).message}`);
    }
    return withCards(worker);
  });

  app.post<{ Params: { id: string } }>('/admin/workers/asking/:id/decline', async (req) => {
    const { user } = requireAdmin(req);
    const name = decline(req.params.id);
    logActivity('worker.decline', `${user.displayName} declined the computer ${name}`, { userId: user.id, userName: user.displayName });
    return { ok: true };
  });
}
