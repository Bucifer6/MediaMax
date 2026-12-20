import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { HelpArticle, HelpIndex, HelpSearchResponse, HelpWhatsNew } from '@mediamax/shared';
import { config } from '../config.js';
import { isStoreRequest, requireAdmin } from '../http.js';
import { getBranding } from '../services/branding.js';
import { helpArticle, helpIndex, helpSearch, helpWhatsNew } from '../services/help.js';
import { diagnosticsZip } from '../services/diagnostics.js';
import { logActivity } from '../services/activity.js';
import { HttpError, notFound } from '../util/errors.js';
import { requestLocale } from '../services/translate.js';
import { LOCALES } from '../services/i18n/core.js';

/**
 * Help Centre (articles in server/help, see docs/HELP.md) and the admin diagnostics bundle.
 *
 * Help is readable without signing in (the login screen and the phone/TV apps link to it), but admin-only
 * articles exist only for administrators: anyone else gets 404 for them and never sees them in the index or search.
 * Articles come in the reader's language (their profile's choice, else the app's Accept-Language), English otherwise.
 */
export default async function helpRoutes(app: FastifyInstance) {
  const ctx = (req: FastifyRequest) => ({ isAdmin: !!req.auth?.user.isAdmin, product: getBranding().serverName || 'Vibe', locale: requestLocale(req), storeApp: isStoreRequest(req) });

  /** Articles only change with the server version and the product name: cache per audience with an ETag. */
  function cached<T>(req: FastifyRequest, reply: FastifyReply, key: string, body: () => T): T | FastifyReply {
    const { isAdmin, product, locale, storeApp } = ctx(req);
    // The language goes next to the hash, not into it: only fixed values (version, branding, the article key) are hashed.
    const lang = LOCALES.findIndex((l) => l.code === locale);
    const etag = `"${crypto.createHash('sha256').update(`${config.version}|${product}|${key}`).digest('base64url').slice(0, 20)}-${isAdmin ? 'a' : 'u'}${storeApp ? 's' : ''}${lang}"`;
    reply.header('ETag', etag).header('Cache-Control', 'private, max-age=300').header('Vary', 'Authorization, Accept-Language, X-Kinora-Store, X-Kinora-Platform');
    if (req.headers['if-none-match'] === etag) return reply.status(304).send();
    return body();
  }

  app.get('/help', async (req, reply) => {
    const { isAdmin, product, locale, storeApp } = ctx(req);
    return cached<HelpIndex>(req, reply, 'index', () => helpIndex(isAdmin, product, config.version, locale, storeApp));
  });

  app.get<{ Querystring: { q?: string } }>('/help/search', async (req): Promise<HelpSearchResponse> => {
    const { isAdmin, product, locale, storeApp } = ctx(req);
    return helpSearch(String(req.query.q ?? ''), isAdmin, product, config.version, locale, storeApp);
  });

  app.get('/help/whats-new', async (req, reply) => {
    const { product, locale } = ctx(req);
    const w = helpWhatsNew(product, locale);
    if (!w) throw notFound('No release notes');
    return cached<HelpWhatsNew>(req, reply, 'whats-new', () => w);
  });

  app.get<{ Params: { slug: string } }>('/help/:slug', async (req, reply) => {
    const { isAdmin, product, locale, storeApp } = ctx(req);
    const a = helpArticle(req.params.slug, isAdmin, product, config.version, locale, storeApp);
    if (!a) throw notFound('Article not found');
    return cached<HelpArticle>(req, reply, `a:${a.slug}`, () => a);
  });

  /* Admin → Activity & logs → Download diagnostics. One bundle per admin every 30 seconds. */
  const lastRun = new Map<string, number>();
  app.get('/admin/diagnostics.zip', async (req, reply) => {
    const a = requireAdmin(req);
    const now = Date.now();
    const prev = lastRun.get(a.user.id) ?? 0;
    if (now - prev < 30_000) {
      reply.header('Retry-After', String(Math.ceil((30_000 - (now - prev)) / 1000)));
      throw new HttpError(429, 'A diagnostics bundle was just created. Try again in a few seconds.', 'rate_limited');
    }
    lastRun.set(a.user.id, now);
    const zip = diagnosticsZip();
    logActivity('server', 'Diagnostics bundle downloaded', { userId: a.user.id, userName: a.user.displayName });
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
    reply.header('Content-Type', 'application/zip').header('Content-Disposition', `attachment; filename="diagnostics-${stamp}.zip"`).header('Cache-Control', 'no-store');
    return reply.send(zip);
  });
}
