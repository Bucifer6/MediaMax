import { AsyncLocalStorage } from 'node:async_hooks';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import type { TLSSocket } from 'node:tls';
import zlib from 'node:zlib';
import { Readable, Transform } from 'node:stream';
import { HttpError } from './errors.js';

/**
 * Outbound fetch for URLs that come from untrusted content (podcast feeds, their artwork and
 * enclosures, a user's self-hosted ListenBrainz). Refuses private, loopback, link-local, CGNAT, ULA and
 * metadata addresses, re-checks every redirect hop, pins the checked address for the connection (no DNS
 * rebinding), and caps the number of redirects. Admin-configured URLs (IPTV providers, webhooks, HDHomeRun)
 * legitimately live on the LAN and use plain fetch instead (`keyedFetch` when they get a key in a header of its own).
 */
export function isPrivateAddress(ip: string): boolean {
  const v = ip.replace(/^::ffff:/i, '');
  if (net.isIPv4(v)) {
    const [a, b] = v.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (net.isIPv6(v)) {
    const s = v.toLowerCase();
    // "::…" covers the unspecified, loopback and IPv4-compatible (::127.0.0.1) forms; fc/fd ULA, fe8–feb link-local,
    // fec–fef site-local, ff multicast, 64:ff9b:: NAT64 (maps onto IPv4, including private ranges).
    return s.startsWith('::') || /^f[c-f]/.test(s) || s.startsWith('64:ff9b:');
  }
  return true;
}

/**
 * The address of a client by itself. A dual-stack socket says an IPv4 one in the form of an IPv6 one (::ffff:192.0.2.1), and some proxies write
 * the client's port behind it, another one for each connection. (isPrivateAddress and isLocalAddress take it as it comes: with this one more
 * addresses would count as public, or as at home, than do now.)
 */
export const plainAddress = (ip: string): string => /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)(?::\d+)?$/i.exec(ip)?.[1] ?? ip;

/** Home-network (LAN) client address: loopback, RFC 1918, link-local and IPv6 ULA / link-local. */
export function isLocalAddress(ip: string | null | undefined): boolean {
  if (!ip) return false;
  const v4 = ip.replace(/^::ffff:/, '');
  return v4 === '127.0.0.1' || ip === '::1' || /^10\./.test(v4) || /^192\.168\./.test(v4) || /^172\.(1[6-9]|2\d|3[01])\./.test(v4) || /^169\.254\./.test(v4) || /^f[cd]/i.test(ip) || /^fe80/i.test(ip);
}

/** Tailscale's own IPv6 addresses. They look like those of a home network, but reach computers anywhere. */
const TAILSCALE = /^fd7a:115c:a1e0:/i;

/**
 * Another computer on the home network: a real address (isLocalAddress goes by how the text begins), neither this computer itself nor one of Tailscale.
 */
export function isHomeAddress(ip: string | null | undefined): boolean {
  return !!ip && net.isIP(ip) !== 0 && isLocalAddress(ip) && plainAddress(ip) !== '127.0.0.1' && ip !== '::1' && !TAILSCALE.test(ip);
}

/** Whether a request that has failed did so because the certificate at the other end isn't accepted. (That is noted as soon as it has been looked at, whatever is wrong with it.) */
export const certificateRefused = (request: http.ClientRequest | undefined): boolean => !!(request?.socket as Partial<TLSSocket> | null | undefined)?.authorizationError;

/** DNS resolution used by the SSRF guard (replaceable in tests to simulate DNS rebinding). */
type Resolver = (host: string) => Promise<{ address: string; family: number }[]>;
const systemResolver: Resolver = (host) => dns.promises.lookup(host, { all: true, verbatim: true });
let resolver: Resolver = systemResolver;
/** Tests only. */
export const setResolverForTests = (r: Resolver | null) => {
  resolver = r ?? systemResolver;
};

const allowPrivateStore = new AsyncLocalStorage<boolean>();
const privateAllowed = () => process.env.MEDIAMAX_ALLOW_PRIVATE_URLS === '1' || !!allowPrivateStore.getStore();
const blocked = () => new HttpError(400, 'That address is not allowed (private or local network)', 'blocked_url');

export async function assertPublicUrl(raw: string): Promise<URL> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new HttpError(400, 'Invalid URL', 'bad_url');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new HttpError(400, 'Only http(s) URLs are allowed', 'bad_url');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [host] : (await resolver(host).catch(() => [])).map((a) => a.address);
  if (!addrs.length) throw new HttpError(400, `Cannot resolve ${host}`, 'bad_url');
  // Escape hatch for LAN-hosted feeds (e.g. self-hosted podcast servers): MEDIAMAX_ALLOW_PRIVATE_URLS=1.
  if (!privateAllowed() && addrs.some(isPrivateAddress)) throw blocked();
  return u;
}

/**
 * Socket lookup that checks the addresses it is about to connect to. The connection uses exactly the addresses
 * that were checked, so a hostname that resolves to a public address for the check and to a private one a moment
 * later (DNS rebinding) can't reach the LAN.
 */
function guardedLookup(hostname: string, options: dns.LookupOptions | number, cb: (err: Error | null, address?: unknown, family?: number) => void) {
  const opts: dns.LookupOptions = typeof options === 'number' ? { family: options } : options ?? {};
  resolver(hostname).then((all) => {
    const list = opts.family ? all.filter((a) => a.family === opts.family) : all;
    if (!list.length) return cb(Object.assign(new Error(`Cannot resolve ${hostname}`), { code: 'ENOTFOUND' }));
    if (!privateAllowed() && list.some((a) => isPrivateAddress(a.address))) return cb(blocked());
    if (opts.all) cb(null, list);
    else cb(null, list[0].address, list[0].family);
  }, (e: Error) => cb(e));
}

/** One HTTP(S) request (redirects are not followed) over a connection whose address passed the guard. */
function guardedRequest(url: URL, init: RequestInit): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    const headers: Record<string, string> = { 'accept-encoding': 'gzip, deflate, br' };
    new Headers(init.headers ?? {}).forEach((v, k) => (headers[k] = v));
    let body: Buffer | null = null;
    if (init.body != null) {
      if (typeof init.body === 'string') body = Buffer.from(init.body);
      else if (init.body instanceof URLSearchParams) {
        body = Buffer.from(init.body.toString());
        headers['content-type'] ??= 'application/x-www-form-urlencoded;charset=UTF-8';
      } else if (init.body instanceof Uint8Array) body = Buffer.from(init.body);
      else if (init.body instanceof ArrayBuffer) body = Buffer.from(new Uint8Array(init.body));
      else return reject(new Error('Unsupported request body'));
      headers['content-length'] = String(body.length);
    }
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.request(url, { method: init.method ?? 'GET', headers, lookup: guardedLookup as never, signal: init.signal ?? undefined }, (res) => {
      const h = new Headers();
      for (const [k, v] of Object.entries(res.headers)) {
        if (v == null) continue;
        for (const x of Array.isArray(v) ? v : [v]) h.append(k, x);
      }
      const status = res.statusCode ?? 502;
      if (init.method === 'HEAD' || status === 204 || status === 304 || status < 200) {
        res.resume();
        return resolve(new Response(null, { status: status < 200 ? 502 : status, statusText: res.statusMessage, headers: h }));
      }
      const enc = String(res.headers['content-encoding'] ?? '').toLowerCase().trim();
      let stream: Readable = res;
      if (enc === 'gzip' || enc === 'x-gzip') stream = res.pipe(zlib.createGunzip());
      else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
      else if (enc === 'br') stream = res.pipe(zlib.createBrotliDecompress());
      if (stream !== res) {
        res.on('error', (e) => stream.destroy(e));
        h.delete('content-encoding');
        h.delete('content-length');
      }
      resolve(new Response(Readable.toWeb(stream) as ReadableStream, { status, statusText: res.statusMessage, headers: h }));
    });
    req.setTimeout(120000, () => req.destroy(new Error('Request timed out')));
    req.on('error', reject);
    req.end(body ?? undefined);
  });
}

const FETCH_FAILURES: Record<string, string> = { ECONNREFUSED: 'connection refused', ENOTFOUND: 'host not found', EAI_AGAIN: 'host not found', ETIMEDOUT: 'timed out', EHOSTUNREACH: 'host unreachable', ECONNRESET: 'connection reset' };

/** Why a fetch failed, in a few words ("connection refused", "timed out"…). Hides any scheme://… address: it may carry a token or password. */
export function fetchFailure(e: unknown): string {
  if (e instanceof RedirectedElsewhereError) return e.message; // Its address is only a host.
  const err = (e ?? {}) as Error & { cause?: { code?: string; message?: string; errors?: { code?: string }[] } };
  const code = err.cause?.code ?? err.cause?.errors?.[0]?.code;
  if (err.name === 'TimeoutError') return 'timed out';
  if (code) return FETCH_FAILURES[code] ?? code;
  return String(err.cause?.message ?? err.message ?? 'unknown error').replace(/[a-z][\w+.-]*:\/\/\S+/gi, '(address)');
}

/** Headers that carry a key or a sign-in: auth, cookies, custom X- headers (X-Emby-Token …) and any "…-key" or "…token". */
const KEY_HEADER = /^(authorization|proxy-authorization|cookie|x-.*|(.*-)?(key|token))$/i;
function withoutKeys(headers: RequestInit['headers']): Headers {
  const hs = new Headers(headers ?? {});
  for (const k of [...hs.keys()]) if (KEY_HEADER.test(k)) hs.delete(k);
  return hs;
}

/** A service we send a key to answered with a redirect to another host. `host` is safe to show: never a path or query. */
export class RedirectedElsewhereError extends HttpError {
  constructor(readonly host: string) {
    super(502, `The address redirects elsewhere, to ${host}. The key was not sent there.`, 'redirected_elsewhere');
  }
}

/** The answers that send somebody elsewhere. */
export const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const KEYED_REDIRECTS = 5;

/** The same origin, or http → https of the same host name (a reverse proxy in front of the service does that). */
const sameService = (from: URL, to: URL) => to.origin === from.origin || (from.protocol === 'http:' && to.protocol === 'https:' && to.hostname === from.hostname);

/**
 * Fetch from a service that gets a key in a header of its own (X-Api-Key, X-Gotify-Key, token …). `fetch` follows
 * redirects by itself and drops only Authorization and cookies on the way to another host, so that host would get the
 * key. Here a redirect is followed only within the service (see sameService); one that leaves it is refused with
 * RedirectedElsewhereError, or, with 'dropKey' (files a service keeps on another host), followed without the key.
 *
 * The method and the body stay on every redirect but a 303, which becomes a GET. Unlike fetch, also on a 301/302: many
 * proxies answer those for http → https, and a POST that quietly became a GET would look like it had worked.
 */
export async function keyedFetch(url: string, init: RequestInit = {}, elsewhere: 'refuse' | 'dropKey' = 'refuse'): Promise<Response> {
  let current = url;
  let req = init;
  for (let i = 0; i <= KEYED_REDIRECTS; i++) {
    const res = await fetch(current, { ...req, redirect: 'manual' });
    const location = REDIRECTS.has(res.status) ? res.headers.get('location') : null;
    if (!location) return res;
    await res.body?.cancel().catch(() => undefined);
    const from = new URL(current);
    const next = new URL(location, from);
    if (!sameService(from, next)) {
      // The same host name on another port or scheme: only the whole origin tells what is different.
      if (elsewhere === 'refuse') throw new RedirectedElsewhereError(next.hostname === from.hostname ? next.origin : next.host || next.protocol);
      req = { ...req, headers: withoutKeys(req.headers) };
    }
    if (res.status === 303 && (req.method ?? 'GET').toUpperCase() !== 'HEAD') {
      const headers = new Headers(req.headers ?? {});
      headers.delete('content-type');
      req = { ...req, method: 'GET', body: undefined, headers };
    }
    current = next.toString();
  }
  throw new HttpError(502, 'Too many redirects', 'too_many_redirects');
}

export async function safeFetch(url: string, init: RequestInit = {}, maxRedirects = 5, opts: { allowPrivate?: boolean } = {}): Promise<Response> {
  if (opts.allowPrivate) return allowPrivateStore.run(true, () => safeFetch(url, init, maxRedirects));
  let current = url;
  let req: RequestInit = { ...init };
  for (let i = 0; i <= maxRedirects; i++) {
    const u = await assertPublicUrl(current);
    const res = await guardedRequest(u, req);
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      await res.body?.cancel().catch(() => undefined);
      const next = new URL(res.headers.get('location')!, current);
      // Credentials never follow a redirect to another origin: they stay with the host they were meant for.
      if (next.origin !== new URL(current).origin) req = { ...req, headers: withoutKeys(req.headers) };
      current = next.toString();
      // Like fetch: a 303 (or a 301/302 answering a POST) continues as a GET without the body.
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && (req.method ?? 'GET').toUpperCase() === 'POST')) {
        const hs = new Headers(req.headers ?? {});
        hs.delete('content-type');
        req = { ...req, method: 'GET', body: undefined, headers: hs };
      }
      continue;
    }
    return res;
  }
  throw new HttpError(502, 'Too many redirects', 'too_many_redirects');
}

/** Error for a response body larger than the caller allows. */
export class TooLargeError extends Error {
  constructor(max: number) {
    super(`Response is larger than ${Math.round(max / 1048576)} MB`);
  }
}

/**
 * Read a response body, but no more than `max` bytes (after decompression). Stops and cancels the download as
 * soon as the limit is passed, so neither a huge body nor a small compressed "bomb" can fill memory.
 */
export async function readLimited(res: Response, max: number): Promise<Buffer> {
  if (Number(res.headers.get('content-length') ?? 0) > max) {
    await res.body?.cancel().catch(() => undefined);
    throw new TooLargeError(max);
  }
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const parts: Buffer[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) {
      await reader.cancel().catch(() => undefined);
      throw new TooLargeError(max);
    }
    parts.push(Buffer.from(value));
  }
  return Buffer.concat(parts, n);
}

/** `readLimited`, as UTF-8 text. */
export async function textLimited(res: Response, max: number): Promise<string> {
  return (await readLimited(res, max)).toString('utf8');
}

/** A pass-through stream that fails once more than `max` bytes have gone through it (for downloads to disk). */
export function byteLimit(max: number): Transform {
  let n = 0;
  return new Transform({
    transform(chunk: Buffer, _enc, cb) {
      n += chunk.length;
      if (n > max) cb(new TooLargeError(max));
      else cb(null, chunk);
    },
  });
}
