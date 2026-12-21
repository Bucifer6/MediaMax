/** Jellyfin apps: stable GUIDs for Vibe ids (32-character lowercase hex), kept in the jellyfin_ids table. */
import crypto from 'node:crypto';
import { db } from '../../db.js';
import { getKv, setKv } from '../settings.js';

export type JfKind =
  | 'item' | 'library' | 'user' | 'media' | 'person' | 'genre' | 'studio' | 'view'
  | 'channel' | 'program' | 'timer' | 'seriestimer';
type Mapping = { kind: JfKind; vibeId: string };

const MAX_CACHE = 50_000;
const byGuid = new Map<string, Mapping>();
const byVibe = new Map<string, string>();
const cacheKey = (kind: JfKind, vibeId: string) => `${kind}\u0000${vibeId}`;

function remember(guid: string, kind: JfKind, vibeId: string) {
  if (byGuid.size >= MAX_CACHE || byVibe.size >= MAX_CACHE) {
    byGuid.clear();
    byVibe.clear();
  }
  byGuid.set(guid, { kind, vibeId });
  byVibe.set(cacheKey(kind, vibeId), guid);
}

/** The GUID for a Vibe object; created on first use and the same ever after. */
export function toGuid(kind: JfKind, vibeId: string): string {
  const key = cacheKey(kind, vibeId);
  const cached = byVibe.get(key);
  if (cached) return cached;
  const row = db.get<{ guid: string }>('SELECT guid FROM jellyfin_ids WHERE kind = ? AND vibe_id = ?', kind, vibeId);
  if (row) {
    remember(row.guid, kind, vibeId);
    return row.guid;
  }
  const guid = crypto.randomUUID().replace(/-/g, '');
  db.run('INSERT INTO jellyfin_ids (guid, kind, vibe_id) VALUES (?, ?, ?)', guid, kind, vibeId);
  remember(guid, kind, vibeId);
  return guid;
}

/** toGuid for many ids at once (vibe id → GUID): one look-up per 500 ids and one transaction for the new rows. */
export function toGuids(kind: JfKind, vibeIds: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  const missing: string[] = [];
  for (const id of new Set(vibeIds)) {
    const cached = byVibe.get(cacheKey(kind, id));
    if (cached) out.set(id, cached);
    else missing.push(id);
  }
  for (let i = 0; i < missing.length; i += 500) {
    const chunk = missing.slice(i, i + 500);
    const rows = db.all<{ guid: string; vibe_id: string }>(
      `SELECT guid, vibe_id FROM jellyfin_ids WHERE kind = ? AND vibe_id IN (${chunk.map(() => '?').join(',')})`,
      kind, ...chunk,
    );
    for (const r of rows) {
      remember(r.guid, kind, r.vibe_id);
      out.set(r.vibe_id, r.guid);
    }
  }
  const fresh = missing.filter((id) => !out.has(id));
  if (fresh.length) {
    db.tx(() => {
      for (const id of fresh) {
        const guid = crypto.randomUUID().replace(/-/g, '');
        db.run('INSERT INTO jellyfin_ids (guid, kind, vibe_id) VALUES (?, ?, ?)', guid, kind, id);
        out.set(id, guid);
      }
    });
    for (const id of fresh) remember(out.get(id)!, kind, id);
  }
  return out;
}

/** Dashed or undashed, any case, to 32-character lowercase hex; null when malformed. */
function normalise(guid: string | null | undefined): string | null {
  if (typeof guid !== 'string') return null;
  const hex = guid.trim().replace(/^\{|\}$/g, '').replace(/-/g, '').toLowerCase();
  return /^[0-9a-f]{32}$/.test(hex) ? hex : null;
}

export function fromGuid(guid: string | null | undefined): Mapping | null {
  const hex = normalise(guid);
  if (!hex) return null;
  const cached = byGuid.get(hex);
  if (cached) return cached;
  const row = db.get<{ kind: JfKind; vibe_id: string }>('SELECT kind, vibe_id FROM jellyfin_ids WHERE guid = ?', hex);
  if (!row) return null;
  remember(hex, row.kind, row.vibe_id);
  return { kind: row.kind, vibeId: row.vibe_id };
}

/** Like fromGuid, but null when the GUID belongs to another kind. */
export function vibeIdOf(guid: string | null | undefined, kind: JfKind): string | null {
  const m = fromGuid(guid);
  return m && m.kind === kind ? m.vibeId : null;
}

/** The server's own GUID, created once. */
export function serverGuid(): string {
  const stored = getKv<string | null>('jellyfinServerId', null);
  if (typeof stored === 'string' && /^[0-9a-f]{32}$/.test(stored)) return stored;
  const guid = crypto.randomUUID().replace(/-/g, '');
  setKv('jellyfinServerId', guid);
  return guid;
}

const TABLE_OF: Partial<Record<JfKind, string>> = {
  item: 'items', media: 'media', library: 'libraries', user: 'users',
  channel: 'channels', program: 'programs', timer: 'recordings', seriestimer: 'recording_rules',
};

/** Delete mappings whose Vibe row is gone (items, media, libraries, users, Live TV rows); returns how many. */
export function pruneJellyfinIds(): number {
  return db.tx(() => {
    let removed = 0;
    for (const [kind, table] of Object.entries(TABLE_OF) as [JfKind, string][]) {
      const gone = db.all<{ guid: string; vibe_id: string }>(
        `SELECT guid, vibe_id FROM jellyfin_ids WHERE kind = ? AND NOT EXISTS (SELECT 1 FROM ${table} t WHERE t.id = jellyfin_ids.vibe_id)`,
        kind,
      );
      for (const g of gone) {
        db.run('DELETE FROM jellyfin_ids WHERE guid = ?', g.guid);
        byGuid.delete(g.guid);
        byVibe.delete(cacheKey(kind, g.vibe_id));
        removed++;
      }
    }
    return removed;
  });
}
