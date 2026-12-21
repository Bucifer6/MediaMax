/**
 * `/jellyfin/socket`: the keep-alive WebSocket Jellyfin's website opens after sign-in. Nothing is pushed: it answers
 * KeepAlive, tells the client how often to send one, and drops the socket when the session or the switch ends.
 * The token may sit in the address (a browser WebSocket cannot send headers); only a user's session token is accepted.
 */
import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { authenticate, currentDeviceSession } from '../../services/auth.js';
import { parseJellyfinAuth } from '../../services/jellyfin/clientAuth.js';
import { jellyfinEnabled } from '../../services/jellyfin/settings.js';
import { rememberValidToken } from '../../util/rateLimit.js';
import { wsRecheckMs } from '../ws.js';

const json = (reply: FastifyReply, code: number, Message: string) => reply.code(code).type('application/json; charset=utf-8').send({ Message });
const guid = () => crypto.randomUUID().replace(/-/g, '');
const message = (MessageType: string, Data?: unknown) => JSON.stringify({ MessageType, MessageId: guid(), ...(Data !== undefined ? { Data } : {}) });

export function registerJellyfinSocket(app: FastifyInstance): void {
  app.get('/jellyfin/socket', {
    websocket: true,
    preValidation: async (req: FastifyRequest, reply: FastifyReply) => {
      if (!jellyfinEnabled()) return json(reply, 404, 'Not found');
      const token = parseJellyfinAuth(req).token;
      // Media tokens and API keys never open this socket; only a signed-in device's session token does.
      const auth = token && !/^mm[kdu]_/.test(token) ? authenticate(token) : null;
      if (!auth || auth.viaUrlToken) return json(reply, 401, 'Authentication required');
      rememberValidToken(token);
      (req as FastifyRequest & { jfSocketAuth?: typeof auth }).jfSocketAuth = auth;
    },
  }, (socket, req) => {
    const auth = (req as FastifyRequest & { jfSocketAuth?: NonNullable<ReturnType<typeof authenticate>> }).jfSocketAuth!;
    socket.send(message('ForceKeepAlive', 60));
    const timer = setInterval(() => {
      const now = currentDeviceSession(auth.deviceRowId);
      if (!jellyfinEnabled() || !now || now.user.id !== auth.user.id) {
        socket.close(4001, 'unauthorized');
        return;
      }
      try {
        socket.ping();
      } catch {
        /* ignore */
      }
    }, wsRecheckMs());
    socket.on('message', (raw: Buffer) => {
      let msg: unknown;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg && typeof msg === 'object' && (msg as { MessageType?: unknown }).MessageType === 'KeepAlive' && socket.readyState === 1) socket.send(message('KeepAlive'));
    });
    socket.on('close', () => clearInterval(timer));
    socket.on('error', () => clearInterval(timer));
  });
}
