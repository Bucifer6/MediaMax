/**
 * Jellyfin apps: Jellyfin's own website (downloaded by Admin → Jellyfin apps, never shipped) served at `/jellyfin/web/`,
 * with Vibe's generated `config.json`, cache rules and a strict Content-Security-Policy. The API router answers the
 * website's ConfigurationPages calls; everything else here is plain files.
 */
import fs from 'node:fs';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { jellyfinEnabled } from '../../services/jellyfin/settings.js';
import { jellyfinWeb, jellyfinWebRoot } from '../../services/jellyfin/webArchive.js';
import { dispatch } from './router.js';

export function jellyfinWebCsp(host?: string): string {
  const h = host && /^[\w.:[\]-]+$/.test(host) ? host : null;
  return [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "worker-src 'self' blob:",
    "child-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    `connect-src 'self'${h ? ` ws://${h} wss://${h}` : ''}`,
    "manifest-src 'self'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join('; ');
}

/** The website's config.json for this server: only this server, no sign-in to others, only the plugins Vibe supports. */
export function jellyfinWebConfig(shipped: unknown): Record<string, unknown> {
  const themes = shipped && typeof shipped === 'object' && Array.isArray((shipped as { themes?: unknown }).themes) ? (shipped as { themes: unknown[] }).themes : [];
  return {
    includeCorsCredentials: false,
    multiserver: false,
    servers: [],
    themes,
    menuLinks: [{ name: 'Open Vibe', icon: 'open_in_new', url: '../../' }],
    plugins: [
      'playAccessValidation/plugin', 'experimentalWarnings/plugin', 'htmlAudioPlayer/plugin', 'htmlVideoPlayer/plugin',
      'photoPlayer/plugin', 'backdropScreensaver/plugin', 'logoScreensaver/plugin', 'stillWatching/plugin',
    ],
  };
}

const NO_CACHE_NAMES = new Set(['index.html', 'config.json', 'serviceworker.js', 'manifest.json']);
function cacheControlFor(rel: string): string {
  const name = rel.slice(rel.lastIndexOf('/') + 1);
  if (NO_CACHE_NAMES.has(name.toLowerCase()) || /\.bundle\.js$/i.test(name)) return 'no-cache';
  if (/\.[0-9a-f]{20}\.[a-z0-9.]+$/i.test(name)) return 'public, max-age=31536000, immutable';
  return 'public, max-age=3600';
}

// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\\:\u0000-\u001f]/;
function safeRel(rel: string): boolean {
  if (UNSAFE_CHARS.test(rel)) return false;
  return rel.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..');
}

const SETUP_PAGE = (failed: boolean) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta http-equiv="refresh" content="15"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Jellyfin</title>
<style>body{font-family:system-ui,sans-serif;background:#101010;color:#eee;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:1rem;text-align:center}</style></head>
<body><main><p>Jellyfin's website is still being set up on this server. This page reloads by itself.</p>${failed ? "<p>Ask the server's admin to check Admin → Jellyfin apps.</p>" : ''}</main></body></html>`;

let configCache: { file: string; mtime: number; value: Record<string, unknown> } | null = null;
function webConfig(dir: string): Record<string, unknown> {
  const file = path.join(dir, 'config.json');
  let mtime = 0;
  try {
    mtime = fs.statSync(file).mtimeMs;
  } catch {
    /* no shipped config */
  }
  if (configCache && configCache.file === file && configCache.mtime === mtime) return configCache.value;
  let shipped: unknown = null;
  try {
    shipped = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    /* missing or damaged: defaults */
  }
  configCache = { file, mtime, value: jellyfinWebConfig(shipped) };
  return configCache.value;
}

const notFound = (reply: FastifyReply) => reply.code(404).type('application/json; charset=utf-8').send({ Message: 'Not found' });

export async function registerJellyfinWeb(app: FastifyInstance): Promise<void> {
  await app.register(fastifyStatic, { root: jellyfinWebRoot(), serve: false, wildcard: false, cacheControl: false, preCompressed: false });

  const redirect = (to: string) => async (_req: FastifyRequest, reply: FastifyReply) => (jellyfinEnabled() ? reply.redirect(to, 302) : notFound(reply));
  app.get('/jellyfin', redirect('jellyfin/web/'));
  app.get('/jellyfin/', redirect('web/'));
  app.get('/jellyfin/web', redirect('web/'));

  app.get('/jellyfin/web/*', async (req, reply) => {
    if (!jellyfinEnabled()) return notFound(reply);
    reply.header('Content-Security-Policy', jellyfinWebCsp(req.host));
    const rel = String((req.params as { '*'?: string })['*'] ?? '');
    if (/^configurationpages?$/i.test(rel)) return dispatch(req, reply);
    if (rel !== '' && !safeRel(rel)) return notFound(reply);

    const web = jellyfinWeb();
    const dir = web.readyDir();
    const isIndex = rel === '' || rel === 'index.html';
    if (!dir) {
      if (isIndex) return reply.code(200).type('text/html; charset=utf-8').header('Cache-Control', 'no-store').send(SETUP_PAGE(web.status().state === 'error'));
      return reply.code(503).header('Retry-After', '30').type('application/json; charset=utf-8').send({ Message: 'Jellyfin\'s website is still being set up' });
    }
    const name = isIndex ? 'index.html' : rel;
    if (name === 'config.json') return reply.type('application/json; charset=utf-8').header('Cache-Control', 'no-cache').send(webConfig(dir));
    const file = path.resolve(dir, name);
    let isFile = false;
    if (file.startsWith(dir + path.sep)) {
      try {
        isFile = fs.statSync(file).isFile();
      } catch {
        /* missing */
      }
    }
    if (!isFile) return notFound(reply);
    reply.header('Cache-Control', cacheControlFor(name));
    return reply.sendFile(name, dir);
  });
}
