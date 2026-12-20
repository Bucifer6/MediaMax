/**
 * Jellyfin apps (Jellyfin for Android TV, Swiftfin…): Jellyfin's API under `/jellyfin`, off unless the admin turns it
 * on (Admin → Jellyfin apps). Authentication is per route, in the router (Vibe's authHook leaves these paths alone).
 */
import type { FastifyInstance } from 'fastify';
import { dispatch } from './router.js';
import './system.js';
import './users.js';
import './quickConnect.js';
import './items.js';
import './browse.js';
import './images.js';
import './playback.js';
import './userData.js';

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
  app.route({ method: ['GET', 'POST', 'DELETE'], url: '/jellyfin/*', handler: dispatch });
  // Jellyfin's website lives here from a later stage; until then nothing is served at the bare path.
  app.get('/jellyfin', async (_req, reply) => reply.code(404).type('application/json; charset=utf-8').send({ Message: 'Not found' }));
}
