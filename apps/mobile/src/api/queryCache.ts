/**
 * The useQuery cache and its invalidation fan-out, kept free of React / Expo imports so it can be tested in plain Node.
 *
 * invalidate(prefix) drops every cached entry whose key contains `prefix` (as before) and also tells the mounted
 * useQuery hooks with a matching key to refetch, so a list that is already on screen (the Libraries tab behind a
 * playlist you just deleted, say) picks up the change. Notifications are batched: several invalidate() calls in the
 * same tick wake each hook once, and hooks that share a key share one request.
 */

export interface Entry {
  data: unknown;
  at: number;
}

export const cache = new Map<string, Entry>();

type Listener = () => void;
const listeners = new Map<string, Set<Listener>>();
let pending: Set<Listener> | null = null;
const inflight = new Map<string, Promise<unknown>>();

/** Called with `fn` once per batch of invalidations that match `key`. Returns the unsubscribe function. */
export function subscribe(key: string, fn: Listener): () => void {
  let set = listeners.get(key);
  if (!set) listeners.set(key, (set = new Set()));
  set.add(fn);
  return () => {
    const s = listeners.get(key);
    if (!s) return;
    s.delete(fn);
    if (!s.size) listeners.delete(key);
    pending?.delete(fn);
  };
}

export function invalidate(prefix: string): void {
  for (const k of cache.keys()) if (k.includes(prefix)) cache.delete(k);
  // A request that started before this invalidation may carry the old data: the next refetch starts a fresh one.
  for (const k of inflight.keys()) if (k.includes(prefix)) inflight.delete(k);
  for (const [k, set] of listeners) {
    if (!k.includes(prefix)) continue;
    if (!pending) {
      pending = new Set();
      setTimeout(flush, 0);
    }
    for (const fn of set) pending.add(fn);
  }
}

function flush() {
  const batch = pending;
  pending = null;
  if (!batch) return;
  for (const fn of batch) {
    try {
      fn();
    } catch {
      /* one broken listener must not stop the others */
    }
  }
}

/** One request per key at a time: hooks that refetch the same key after an invalidation share the same promise. */
export function sharedFetch<T>(key: string, start: () => Promise<T>): Promise<T> {
  const existing = inflight.get(key);
  if (existing) return existing as Promise<T>;
  const p = start().finally(() => {
    if (inflight.get(key) === p) inflight.delete(key);
  });
  inflight.set(key, p);
  return p;
}
