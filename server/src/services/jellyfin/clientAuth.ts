/**
 * Jellyfin apps: who is calling and with which token. Jellyfin apps send `Authorization: MediaBrowser Client="…",
 * Device="…", DeviceId="…", Version="…", Token="…"` (or `Emby …`, or the same in `X-Emby-Authorization`), sometimes
 * only `X-Emby-Token` / `X-MediaBrowser-Token`, and put the token in the address (`api_key`, `ApiKey`, `token`) for
 * streams and images.
 */
import type { FastifyRequest } from 'fastify';
import type { DeviceInfo } from '@mediamax/shared';
import { newId } from '../../util/ids.js';

export interface JfClient {
  client: string;
  device: string;
  deviceId: string;
  version: string;
  token: string | null;
  tokenFrom: 'header' | 'query' | null;
}

type Req = Pick<FastifyRequest, 'headers' | 'url'>;

/** A request under /jellyfin, in any case. The one rule `http.ts` and `util/rateLimit.ts` share. */
export const JELLYFIN_PATH = /^\/jellyfin(?:[/?]|$)/i;

const header = (req: Req, name: string): string | undefined => {
  const v = req.headers[name];
  const s = Array.isArray(v) ? v[0] : v;
  return typeof s === 'string' && s ? s : undefined;
};

function decode(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

/** `Client="a, b", Device=TV` → { client: 'a, b', device: 'TV' } (keys lower-cased); commas inside quotes are kept. */
function parseFields(text: string): Map<string, string> {
  const out = new Map<string, string>();
  const parts: string[] = [];
  let cur = '';
  let quoted = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    if (ch === ',' && !quoted) {
      parts.push(cur);
      cur = '';
    } else cur += ch;
  }
  parts.push(cur);
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim().toLowerCase();
    const value = decode(part.slice(eq + 1).trim().replace(/^"+|"+$/g, '').trim());
    if (key && !out.has(key)) out.set(key, value);
  }
  return out;
}

const SCHEME = /^\s*(?:MediaBrowser|Emby)\s+(.*)$/is;
const QUERY_NAMES = ['apikey', 'api_key', 'token'];

export function parseJellyfinAuth(req: Req): JfClient {
  const sources: Map<string, string>[] = [];
  const auth = header(req, 'authorization');
  const m = auth ? SCHEME.exec(auth) : null;
  if (m) sources.push(parseFields(m[1]));
  const xEmby = header(req, 'x-emby-authorization');
  if (xEmby) sources.push(parseFields(SCHEME.exec(xEmby)?.[1] ?? xEmby));
  const field = (name: string) => sources.map((s) => s.get(name)).find((v) => v) ?? '';

  let token: string | null = field('token') || header(req, 'x-emby-token') || header(req, 'x-mediabrowser-token') || null;
  let tokenFrom: JfClient['tokenFrom'] = token ? 'header' : null;
  if (!token) {
    const qs = req.url.indexOf('?');
    if (qs >= 0) {
      const params = [...new URLSearchParams(req.url.slice(qs + 1))];
      for (const name of QUERY_NAMES) {
        const hit = params.find(([k, v]) => k.toLowerCase() === name && v);
        if (hit) {
          token = hit[1];
          tokenFrom = 'query';
          break;
        }
      }
    }
  }
  return { client: field('client'), device: field('device'), deviceId: field('deviceid'), version: field('version'), token, tokenFrom };
}

/** The Vibe device a Jellyfin app signs in as: the closest Vibe platform, the app's name kept in the device name. */
export function jfDevice(c: JfClient): Partial<DeviceInfo> {
  const platform: DeviceInfo['platform'] = /android tv/i.test(c.client) ? 'androidtv'
    : /tvos/i.test(c.client) ? 'tvos'
    : /ios|swiftfin/i.test(c.client) ? 'ios'
    : /android/i.test(c.client) ? 'android'
    : 'other';
  return { deviceId: c.deviceId || newId(), deviceName: `${c.device} (${c.client})`, platform, appVersion: c.version };
}
