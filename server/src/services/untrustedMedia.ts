/**
 * Remote media whose URL comes from untrusted content: podcast episodes (feeds any user can subscribe to).
 *
 * Fetched directly, the server checks such a URL with the SSRF guard (util/net.ts safeFetch: public addresses only,
 * DNS pinned, every redirect re-checked). FFmpeg can't be guarded that way (it resolves names itself and follows
 * redirects, so a public URL redirecting to 127.0.0.1 or 169.254.169.254 would get through), so FFmpeg and ffprobe
 * get a loopback URL instead: /api/v1/internal/remote-media/:mediaId, signed with a per-process key, which streams
 * the media through safeFetch.
 */
import crypto from 'node:crypto';
import { db } from '../db.js';
import { config } from '../config.js';
import { httpReconnectArgs } from '../util/misc.js';
import { USER_AGENT } from '../util/userAgent.js';

const key = crypto.randomBytes(32);

export function isUntrustedMedia(itemId: string | null | undefined): boolean {
  if (!itemId) return false;
  return db.get<{ type: string }>('SELECT l.type FROM items i JOIN libraries l ON l.id = i.library_id WHERE i.id = ?', itemId)?.type === 'podcasts';
}

const sign = (mediaId: string) => crypto.createHmac('sha256', key).update(`remote-media:${mediaId}`).digest('base64url');

export function verifyRemoteMediaSig(mediaId: string, sig: unknown): boolean {
  if (typeof sig !== 'string') return false;
  const want = Buffer.from(sign(mediaId));
  const got = Buffer.from(sig);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

/** Where this server answers on its own machine (the address it listens on, or loopback when it listens on all). */
function selfHost(): string {
  const h = config.host;
  if (!h || h === '0.0.0.0' || h === '::' || h === '[::]') return '127.0.0.1';
  return h.includes(':') && !h.startsWith('[') ? `[${h}]` : h;
}

/**
 * The input to hand FFmpeg / ffprobe for a media row: its file, its remote URL, or, for untrusted remote media, the
 * signed loopback URL that streams it through the SSRF guard.
 */
export function ffmpegInput(m: { id?: unknown; item_id?: unknown; path?: unknown; remote_url?: unknown }): string | null {
  if (typeof m.path === 'string' && m.path) return m.path;
  if (typeof m.remote_url !== 'string' || !m.remote_url) return null;
  if (!isUntrustedMedia(typeof m.item_id === 'string' ? m.item_id : null)) return m.remote_url;
  const id = String(m.id);
  return `http://${selfHost()}:${config.port}/api/v1/internal/remote-media/${encodeURIComponent(id)}?sig=${sign(id)}`;
}

/** Input options for remote (IPTV) files: the source's user agent and reconnects. */
export function remoteInputArgs(mediaRow: { item_id?: unknown; remote_url?: unknown }): string[] {
  const url = typeof mediaRow.remote_url === 'string' ? mediaRow.remote_url : null;
  const ua = url ? db.get<{ user_agent: string | null }>(
    `SELECT s.user_agent FROM live_sources s JOIN libraries l ON l.source_id = s.id JOIN items i ON i.library_id = l.id WHERE i.id = ?`, String(mediaRow.item_id))?.user_agent : null;
  return ['-user_agent', ua || USER_AGENT, ...httpReconnectArgs(url, 5)];
}
