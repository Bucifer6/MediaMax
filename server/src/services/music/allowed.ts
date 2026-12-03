/**
 * Which tracks of the feature map a person may hear: library access + content-rating limit + admin-enforced DJ
 * restrictions, plus any extra play-rule sets (the listener's own preset, for radio and mixes). Computed with one
 * query over `items` (no LIMIT) and kept as one byte per map index, so callers filter the whole library cheaply.
 * Read live from the database, so a track deleted or forbidden since the map was built is never picked.
 */
import type { DjRules, User } from '@mediamax/shared';
import { db } from '../../db.js';
import { accessClause } from '../items.js';
import { getEnforced, rulesEmpty, ruleSetWhere } from '../dj/rules.js';
import { getFeatureMap, invalidate } from './featureMap.js';

const TTL_MS = 10 * 60_000;
const MAX_ENTRIES = 200;

interface Entry {
  userId: string;
  at: number;
  bits: Uint8Array;
}

const cache = new Map<string, Entry>();
let cacheVersion = -1;

/**
 * 1 per map index the person may hear. Cached per (user, map version, access, rules) for 10 minutes; do not modify.
 * May reload the feature map (see below): call getFeatureMap() after this, not before, when pairing bits with indexes.
 */
export function allowedTracks(user: User, opts: { rules?: DjRules[] } = {}): Uint8Array {
  return compute(user, opts, true);
}

function compute(user: User, opts: { rules?: DjRules[] }, heal: boolean): Uint8Array {
  const map = getFeatureMap();
  if (map.version !== cacheVersion) {
    cache.clear();
    cacheVersion = map.version;
  }
  const acc = accessClause(user, 'i');
  const sets = [getEnforced(user.id), ...(opts.rules ?? [])].filter((r) => !rulesEmpty(r));
  // The access clause carries the library list and rating cap, so a change to either is a different key even before
  // invalidateAllowed is called.
  const key = JSON.stringify([user.id, acc.sql, acc.params, sets]);
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < TTL_MS) return hit.bits;

  const where = [acc.sql, "i.type = 'track'", 'EXISTS (SELECT 1 FROM media m WHERE m.item_id = i.id)'];
  const params = [...acc.params];
  for (const s of sets) {
    const w = ruleSetWhere(user, s);
    where.push(...w.where);
    params.push(...w.params);
  }
  const bits = new Uint8Array(map.size);
  const missing: string[] = [];
  for (const r of db.iterate<{ id: string }>(`SELECT i.id FROM items i WHERE ${where.join(' AND ')}`, ...params)) {
    const t = map.byId(r.id);
    if (t) bits[t.idx] = 1;
    else missing.push(r.id);
  }
  // Playable tracks the map has not heard of (added by a path without an invalidate hook): load them and retry once.
  if (missing.length && heal) {
    invalidate(missing);
    return compute(user, opts, false);
  }
  if (cache.size >= MAX_ENTRIES) {
    for (const [k, e] of cache) if (now - e.at >= TTL_MS) cache.delete(k);
    if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value!);
  }
  cache.set(key, { userId: user.id, at: now, bits });
  return bits;
}

/** Drop cached allowed sets: one person's, or everyone's (library, user or restriction changes). */
export function invalidateAllowed(userId?: string): void {
  if (!userId) {
    cache.clear();
    return;
  }
  for (const [k, e] of cache) if (e.userId === userId) cache.delete(k);
}
