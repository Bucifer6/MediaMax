/**
 * Downloads belong to one user (or profile) on one server — the pure rules behind state/downloads.tsx (no React
 * Native imports; unit-tested in tests/download-scope.test.mjs).
 *
 * Several people can share a phone or tablet: a parent and a Kids profile, a family member signing in. Each sees,
 * plays, plans and deletes only their own downloads; their offline progress is only ever sent with their own token.
 * Records and queued sync entries carry `serverId` + `userId`. Records and entries written before downloads were per
 * user have no `userId`: they are claimed for the account owner of the first unrestricted user or profile seen signed in
 * on their server (claimerFor, claimUnowned / claimUnownedSync) — never by a Kids or rating-limited profile, which would
 * otherwise see the parent's downloads and, through its plan ("gone" for what it may not see), delete them. Claimed
 * records are marked `legacy`: a plan that says "gone" hides them instead of deleting the files (legacyGone).
 */
import type { OfflineSyncEntry, OfflineSyncResult } from '@/api/types';

/** Who is using the downloads now: the signed-in (or offline, cached) user or profile on the active server. */
export interface Owner {
  serverId: string;
  userId: string;
}

export interface Owned {
  serverId: string;
  /** Missing on records made before downloads were per user (claimed on first run). */
  userId?: string | null;
}

/** What claimerFor needs from the signed-in user. */
export interface ClaimingUser {
  id: string;
  parentUserId?: string | null;
  isKids?: boolean;
  maxContentRating?: string | null;
}

/**
 * Who may claim downloads made before they were per user: the account owner (a profile claims for its owner), and only
 * when the signed-in user or profile is unrestricted. A Kids / rating-limited profile seen first leaves them unclaimed
 * until an unrestricted profile of that account signs in. null = don't claim now.
 */
export function claimerFor(user: ClaimingUser | null | undefined, serverId: string | null | undefined): Owner | null {
  if (!user || !serverId) return null;
  if (user.isKids || user.maxContentRating) return null;
  return { serverId, userId: user.parentUserId || user.id };
}

/**
 * Plan removals for "gone" items (deleted on the server, or no longer visible to this user) of records claimed by the
 * migration are only hidden: whose they really were is a guess, so their files are kept. Other removals go ahead.
 */
export function legacyGone<T extends { id: string; legacy?: boolean }>(records: T[], remove: { id: string; reason: string }[]): { remove: string[]; hide: string[] } {
  const legacy = new Set(records.filter((r) => r.legacy).map((r) => r.id));
  const out = { remove: [] as string[], hide: [] as string[] };
  for (const x of remove) (x.reason === 'gone' && legacy.has(x.id) ? out.hide : out.remove).push(x.id);
  return out;
}

/** An offline change waiting to be sent, with the server + user it belongs to (missing on old entries). */
export type QueuedSync = OfflineSyncEntry & { serverId?: string; userId?: string };

export const ownerOf = (serverId: string | null | undefined, userId: string | null | undefined): Owner | null => (serverId && userId ? { serverId, userId } : null);

export const sameOwner = (a: Owner | null | undefined, b: Owner | null | undefined) => !!a && !!b && a.serverId === b.serverId && a.userId === b.userId;

export const belongsTo = (r: Owned, owner: Owner | null | undefined): boolean => !!owner && !!r.userId && r.serverId === owner.serverId && r.userId === owner.userId;

/**
 * `records` with looked-up libraries (item id → library id) stored on the owner's downloads that had none (older
 * downloads); an existing libraryId is never replaced and other users' records are never touched. null: no change.
 */
export function withLibraryIds<T extends Owned & { id: string; item: { libraryId?: string | null } }>(records: T[], found: Record<string, string>, owner: Owner | null | undefined): T[] | null {
  if (!owner) return null;
  let changed = false;
  const next = records.map((r) => {
    const libraryId = found[r.id];
    if (!libraryId || r.item.libraryId || !belongsTo(r, owner)) return r;
    changed = true;
    return { ...r, item: { ...r.item, libraryId } };
  });
  return changed ? next : null;
}

/** Identity of a record across users: the same item may be downloaded by two profiles. */
export const recordKey = (r: Owned & { id: string }) => `${r.serverId}|${r.userId ?? ''}|${r.id}`;

/** The active user's records. */
export const ownedBy = <T extends Owned>(records: T[], owner: Owner | null | undefined): T[] => (owner ? records.filter((r) => belongsTo(r, owner)) : []);

/**
 * First run: records of the claimer's server made before downloads were per user become theirs (marked legacy).
 * `owner` comes from claimerFor (the account owner). null = no change.
 */
export function claimUnowned<T extends Owned>(records: T[], owner: Owner): (T & { legacy?: boolean })[] | null {
  if (!records.some((r) => !r.userId && r.serverId === owner.serverId)) return null;
  return records.map((r) => (!r.userId && r.serverId === owner.serverId ? { ...r, userId: owner.userId, legacy: true } : r));
}

/**
 * Old sync entries (no owner): an entry for an item downloaded on another server waits for that server; anything else
 * (an item of this server, or one whose download is already gone) belongs to the user signed in now. null = no change.
 */
export function claimUnownedSync(queue: QueuedSync[], records: (Owned & { id: string })[], owner: Owner): QueuedSync[] | null {
  if (!queue.some((q) => !q.userId)) return null;
  let changed = false;
  const next = queue.map((q) => {
    if (q.userId) return q;
    const recs = records.filter((r) => r.id === q.itemId);
    const elsewhere = recs.length > 0 && !recs.some((r) => r.serverId === owner.serverId);
    if (elsewhere) {
      if (q.serverId) return q;
      changed = true;
      return { ...q, serverId: recs[0].serverId };
    }
    if (q.serverId && q.serverId !== owner.serverId) return q;
    changed = true;
    return { ...q, serverId: owner.serverId, userId: owner.userId };
  });
  return changed ? next : null;
}

const sameSlot = (a: QueuedSync, b: QueuedSync) => a.itemId === b.itemId && a.serverId === b.serverId && a.userId === b.userId;

/** Add an offline change to the sync queue (one entry per item and user, the newest wins; watched state is kept). */
export function queueSync(queue: QueuedSync[], e: QueuedSync): QueuedSync[] {
  const prev = queue.find((q) => sameSlot(q, e));
  const merged: QueuedSync = prev ? { ...prev, ...e, played: e.played ?? (e.positionMs != null && e.positionMs > 0 ? undefined : prev.played) } : e;
  return [...queue.filter((q) => !sameSlot(q, e)), merged].slice(-500);
}

/**
 * What to send now: every queued change of the active user — also for items whose download was deleted meanwhile
 * (watched offline, then cleaned up), or the server would never learn they were watched. Other users' entries wait
 * until that user is active again.
 */
export const syncBatch = (queue: QueuedSync[], owner: Owner | null | undefined): QueuedSync[] => (owner ? queue.filter((q) => q.serverId === owner.serverId && q.userId === owner.userId) : []);

/** The entry as the server expects it (no device-side owner fields). */
export const toWire = ({ serverId: _s, userId: _u, ...e }: QueuedSync): OfflineSyncEntry => e;

/**
 * What removing a saved server deletes from this device (downloads.tsx 'serverRemoved'): its downloads of every user,
 * the space the finished ones take, and whether offline changes for it were never sent. Shown before removing it.
 */
export function serverUsage(records: (Owned & { state: string; bytes: number; pendingSync?: boolean })[], queue: QueuedSync[], serverId: string): { count: number; bytes: number; unsent: boolean } {
  const own = records.filter((r) => r.serverId === serverId);
  return {
    count: own.length,
    bytes: own.reduce((n, r) => n + (r.state === 'done' ? r.bytes : 0), 0),
    unsent: queue.some((q) => q.serverId === serverId) || own.some((r) => r.pendingSync),
  };
}

/** Drop the entries the server applied or skipped; entries changed while the request was in flight stay queued. */
export function afterSync(queue: QueuedSync[], batch: QueuedSync[], res: Pick<OfflineSyncResult, 'applied' | 'skipped'>): QueuedSync[] {
  const done = new Set([...res.applied, ...res.skipped]);
  return queue.filter((q) => !(batch.includes(q) && done.has(q.itemId)));
}
