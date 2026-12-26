/**
 * Jellyfin apps (Jellyfin for Android TV, Swiftfin…): Jellyfin's API under `/jellyfin`, off unless the admin turns it
 * on (Admin → Jellyfin apps). Authentication is per route, in the router (Vibe's authHook leaves these paths alone).
 */
import { Transform } from 'node:stream';
import type { FastifyInstance, preParsingHookHandler } from 'fastify';
import { HttpError } from '../../util/errors.js';
import { SIGN_IN_BODY_LIMIT } from '../auth.js';
import { dispatch } from './router.js';
import { registerJellyfinWeb } from './web.js';
import { registerJellyfinSocket } from './socket.js';
import './system.js';
import './users.js';
import './quickConnect.js';
import './items.js';
import './browse.js';
import './images.js';
import './music.js';
import './playlists.js';
import './playback.js';
import './segments.js';
import './trickplay.js';
import './livetv.js';
import './livetvPlayback.js';
import './userData.js';
import './dashboard.js';

const SIGN_IN = /^\/jellyfin\/Users\/AuthenticateByName\/*(?:\?|$)/i;

/** The password sign-in takes a small body, as Vibe's own does (one Fastify route, with one limit, serves every Jellyfin path). */
const smallSignIn: preParsingHookHandler = (req, _reply, payload, done) => {
  if (!SIGN_IN.test(req.url)) return done(null, payload);
  let n = 0;
  const limited = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      n += chunk.length;
      if (n > SIGN_IN_BODY_LIMIT) cb(new HttpError(413, 'Request body is too large', 'too_large'));
      else cb(null, chunk);
    },
  });
  payload.on('error', (e: Error) => limited.destroy(e));
  done(null, payload.pipe(limited));
};

export default async function jellyfinRoutes(app: FastifyInstance) {
  // Apps send empty POSTs and bodies with odd content types: JSON when it parses, otherwise nothing.
  app.removeContentTypeParser(['application/json', 'text/plain']);
  app.addContentTypeParser('*', { parseAs: 'string' }, (_req, body, done) => {
    const text = String(body ?? '').trim();
    if (!text) return done(null, {});
    try {
      done(null, JSON.parse(text));
    } catch {
      done(null, {});
    }
  });
  // The website's keep-alive WebSocket; registered before the wildcard (Fastify prefers the exact path anyway).
  registerJellyfinSocket(app);
  app.route({ method: ['GET', 'POST', 'DELETE'], url: '/jellyfin/*', preParsing: smallSignIn, handler: dispatch });
  // Jellyfin's website (downloaded by the admin page) at /jellyfin/web/, and the redirects to it.
  await registerJellyfinWeb(app);
}
