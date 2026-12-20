import type { User } from '@mediamax/shared';

/**
 * App Store, Google Play and Amazon builds of the apps ("store apps") leave out what store review doesn't allow:
 * source plugins and external sources, IPTV provider accounts (Xtream / M3U) and the playlist import. The apps hide
 * those screens themselves; this is the server's half, so a store app never receives or plays that content, whatever
 * plugins or sources the server has.
 *
 * A store app sends `X-Kinora-Store: 1`, a sideloaded build `X-Kinora-Store: 0`. Apps from before the header (phone app
 * 1.0.46 and older) send neither: their iPhone, iPad and Apple TV builds were all store builds, so the device's platform
 * decides for them. The web app is never a store app.
 */
export function isStoreApp(storeHeader: string | undefined, platform: string | undefined): boolean {
  if (storeHeader === '1') return true;
  if (storeHeader === '0') return false;
  return platform === 'ios' || platform === 'tvos';
}

/** Users signed in through a store app, for this request only (authHook marks a per-request copy of the user). */
const storeUsers = new WeakSet<User>();

/** A copy of `user` that `isStoreClient` recognises: never mark the original, other requests may share it. */
export function asStoreClient(user: User): User {
  const copy = { ...user };
  storeUsers.add(copy);
  return copy;
}

/** True when the request this user came with is from a store app. */
export const isStoreClient = (user: User | null | undefined): boolean => !!user && storeUsers.has(user);

/** Server paths a store app may not use at all: plugins, external sources and the playlist import. */
const STORE_BLOCKED = [/^(?:\/api\/v1)?\/sources(?:\/|$)/, /^(?:\/api\/v1)?\/plugins\//, /^(?:\/api\/v1)?\/admin\/plugins(?:\/|$)/, /^(?:\/api\/v1)?\/playlist-import(?:\/|$)/];

export function storeBlockedPath(url: string): boolean {
  const p = url.split('?')[0];
  return STORE_BLOCKED.some((r) => r.test(p));
}

/** Live TV source types a store app neither lists nor plays: IPTV provider accounts. Tuners (HDHomeRun…) stay. */
export const STORE_HIDDEN_LIVE_SOURCES = ['xtream', 'm3u'] as const;
export const storeHidesLiveSource = (type: string): boolean => (STORE_HIDDEN_LIVE_SOURCES as readonly string[]).includes(type);
/** The SQL condition for `alias` (a live_sources row) a store app may see. */
export const storeLiveSourceSql = (alias = 's') => `${alias}.type NOT IN (${STORE_HIDDEN_LIVE_SOURCES.map((t) => `'${t}'`).join(',')})`;
