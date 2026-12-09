import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PlaylistImportOpened, User } from '@mediamax/shared';
import { noCache, requireUser } from '../http.js';
import { badRequest, HttpError } from '../util/errors.js';
import { logger } from '../util/log.js';
import { getSettings } from '../services/settings.js';
import { parsePlaylistFile } from '../services/playlistImport/files.js';
import { parsePlaylistLink } from '../services/playlistImport/links.js';
import { readDeezerPlaylist } from '../services/playlistImport/deezer.js';
import { readYouTubePlaylist } from '../services/playlistImport/youtube.js';
import {
  assertAllowed, finishRedirect, listSourcePlaylists, openStaticSession, type SignInSource, signInState, startSignIn,
} from '../services/playlistImport/signin.js';
import { dismissJob, jobCsv, playlistImportInfo, startPlaylistImport } from '../services/playlistImport/index.js';

const log = logger('playlist-import');
const SIGN_IN: SignInSource[] = ['spotify', 'tidal', 'youtube', 'plex'];
const COOKIE_PATH = '/api/v1/playlist-import';
const PAGE = '/playlists/import';

/** The browser that started a redirect sign-in, per service (parallel Spotify and Tidal sign-ins don't collide). */
const cookieName = (source: 'spotify' | 'tidal') => `mm_pi_${source}`;
const readCookie = (req: FastifyRequest, name: string): string | null => {
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim() || null;
  }
  return null;
};
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/**
 * Playlists → Import playlists: each signed-in person imports their OWN playlists from Spotify, Tidal, YouTube, Deezer,
 * Plex or an export file. Not for kids profiles, and only while the admin's "Playlist import" switch is on. A media-URL
 * token (`?token=`) only reaches the CSV download, which the browser opens by URL.
 */
export default async function playlistImportRoutes(app: FastifyInstance) {
  const origin = (req: FastifyRequest) => `${req.protocol}://${req.host}`;
  const me = (req: FastifyRequest, opts: { urlToken?: boolean } = {}): User => {
    const a = requireUser(req);
    if (a.viaUrlToken && !opts.urlToken) throw new HttpError(403, 'Sign in on a device to do this', 'api_key_not_allowed');
    return a.user;
  };
  const allowed = (req: FastifyRequest, opts: { urlToken?: boolean } = {}): User => {
    const user = me(req, opts);
    assertAllowed(user);
    return user;
  };
  /**
   * One link or file being read per user at a time: a second one while the first is still going (a retry after a
   * proxy cut the first off, a double click) is a 409, so retries don't pile up work on the server.
   */
  const reading = new Set<string>();
  const oneAtATime = async <T>(user: User, fn: () => Promise<T>): Promise<T> => {
    if (reading.has(user.id)) throw new HttpError(409, 'Your last playlist link or file is still being read: wait for it to finish', 'still_reading');
    reading.add(user.id);
    try {
      return await fn();
    } finally {
      reading.delete(user.id);
    }
  };

  app.get('/playlist-import', async (req, reply) => {
    noCache(reply);
    return playlistImportInfo(me(req));
  });

  app.post<{ Params: { source: string } }>('/playlist-import/signin/:source', async (req, reply) => {
    const user = allowed(req);
    const source = SIGN_IN.find((s) => s === req.params.source);
    if (!source) throw badRequest('Choose Spotify, Tidal, YouTube or Plex');
    const r = await startSignIn(user, source, origin(req));
    if (r.kind === 'redirect' && (source === 'spotify' || source === 'tidal')) {
      const secure = req.protocol === 'https' ? '; Secure' : '';
      reply.header('Set-Cookie', `${cookieName(source)}=${r.sessionId}; Path=${COOKIE_PATH}; HttpOnly; SameSite=Lax; Max-Age=1800${secure}`);
    }
    return r;
  });

  app.get<{ Params: { sessionId: string } }>('/playlist-import/signin/:sessionId', async (req, reply) => {
    noCache(reply);
    return signInState(allowed(req), req.params.sessionId);
  });

  /*
   * Spotify / Tidal send the browser back here (no MediaMax sign-in on this request: `state` finds the session, and
   * the cookie set when it started proves it is the same browser). The page gets the session id or a short error code,
   * never a token or the service's own error text.
   */
  app.get<{ Params: { source: string }; Querystring: Record<string, unknown> }>('/playlist-import/callback/:source', async (req, reply) => {
    noCache(reply);
    const back = (q: string) => reply.redirect(`${PAGE}?${q}`);
    const source = req.params.source === 'spotify' || req.params.source === 'tidal' ? req.params.source : null;
    if (!source) return back('error=expired');
    const browser = readCookie(req, cookieName(source));
    if (getSettings().playlistImport?.enabled === false) return back('error=disabled');
    try {
      const r = await finishRedirect(source, str(req.query.state) ?? '', str(req.query.code), str(req.query.error), browser);
      // The state was this browser's own sign-in: its cookie has done its job. (A stray or forged callback, whose state
      // doesn't match or belongs to another browser's sign-in, leaves the cookie alone, so it can't spoil a sign-in.)
      reply.header('Set-Cookie', `${cookieName(source)}=; Path=${COOKIE_PATH}; HttpOnly; SameSite=Lax; Max-Age=0`);
      if (r.error) return back(`error=${r.error === 'denied' ? 'denied' : 'signin_failed'}`);
      return back(`session=${encodeURIComponent(r.sessionId)}`);
    } catch (e) {
      if (e instanceof HttpError && e.code === 'other_browser') return back('error=other_browser');
      if (e instanceof HttpError && e.statusCode === 400) return back('error=expired');
      log.warn(`${source} sign-in callback failed: ${(e as Error)?.message}`);
      return back('error=signin_failed');
    }
  });

  app.get<{ Params: { sessionId: string } }>('/playlist-import/sessions/:sessionId/playlists', async (req, reply) => {
    noCache(reply);
    return listSourcePlaylists(allowed(req), req.params.sessionId);
  });

  /** A public Deezer / YouTube playlist link: read now, then waiting in a session like a signed-in source. */
  app.post<{ Body: { url?: unknown } }>('/playlist-import/link', async (req): Promise<PlaylistImportOpened> => {
    const user = allowed(req);
    const raw = req.body?.url;
    if (typeof raw !== 'string' || !raw.trim() || raw.length > 2048) throw badRequest('Paste a Deezer or YouTube playlist link');
    return oneAtATime(user, async () => {
      const link = await parsePlaylistLink(raw);
      if (!link) throw badRequest('Paste a Deezer or YouTube playlist link');
      const data = link.source === 'deezer'
        ? await readDeezerPlaylist(link.id)
        : await readYouTubePlaylist(link.id, { apiKey: getSettings().playlistImport?.google?.apiKey ?? null });
      const sessionId = openStaticSession(user, link.source, [data]);
      return { sessionId, playlists: await listSourcePlaylists(user, sessionId) };
    });
  });

  /**
   * An export file (multipart field `file`), read a few thousand rows at a time. A Google Takeout file's YouTube video
   * ids are not looked up here: the import job does that when it reads the playlist (so this request stays short).
   */
  app.post('/playlist-import/file', async (req): Promise<PlaylistImportOpened> => {
    const user = allowed(req);
    return oneAtATime(user, async () => {
      const file = await req.file();
      if (!file) throw badRequest('No file uploaded (field "file")');
      const bytes = await file.toBuffer();
      const parsed = await parsePlaylistFile(String(file.filename ?? '').slice(0, 300), bytes);
      const sessionId = openStaticSession(user, 'file', parsed.playlists, parsed.videoIds);
      const opened: PlaylistImportOpened = { sessionId, playlists: await listSourcePlaylists(user, sessionId) };
      if (parsed.playlistsCut) opened.playlistsCut = parsed.playlistsCut;
      return opened;
    });
  });

  app.post<{ Body: { sessionId?: unknown; playlistIds?: unknown } }>('/playlist-import/run', async (req) => {
    const user = allowed(req);
    return startPlaylistImport(user, req.body?.sessionId as string, req.body?.playlistIds as string[]);
  });

  app.delete('/playlist-import/job', async (req) => {
    dismissJob(allowed(req));
    return { ok: true };
  });

  app.get('/playlist-import/job.csv', async (req, reply: FastifyReply) => {
    noCache(reply);
    const csv = await jobCsv(allowed(req, { urlToken: true }));
    return reply.type('text/csv; charset=utf-8').header('Content-Disposition', 'attachment; filename="playlist-import.csv"').send(csv);
  });
}
