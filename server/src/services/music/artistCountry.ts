import { db } from '../../db.js';
import { parseJson } from '../../util/misc.js';
import { logger } from '../../util/log.js';
import { mbGet } from './musicbrainz.js';

/**
 * Artists' country from MusicBrainz, kept in `items.external_ids.country` (ISO 3166-1 alpha-2, upper case; '' when
 * MusicBrainz has none, so the artist is not asked again). Filled a little each week (publish.ts); region mixes read it.
 */

const log = logger('artist-country');

/** The stored country of an artist (upper-case ISO code), or null when unknown or none. */
export function artistCountry(artistId: string): string | null {
  const row = db.get<{ c: string | null }>("SELECT json_extract(external_ids, '$.country') AS c FROM items WHERE id = ? AND type = 'artist'", artistId);
  return row?.c ? String(row.c).toUpperCase() : null;
}

/**
 * Ask MusicBrainz for the country of up to `limit` artists that have a MusicBrainz id and no stored country yet,
 * the ones with most tracks first. Stops at the first MusicBrainz failure (nothing is stored for it, so it is asked
 * again next time). Returns how many were stored.
 */
export async function fillArtistCountries(limit: number): Promise<number> {
  const artists = db.all<{ id: string; external_ids: string }>(
    `SELECT a.id, a.external_ids FROM items a
     WHERE a.type = 'artist' AND json_extract(a.external_ids, '$.musicbrainzArtist') IS NOT NULL
       AND json_extract(a.external_ids, '$.country') IS NULL
     ORDER BY (SELECT COUNT(*) FROM items t WHERE t.grandparent_id = a.id AND t.type = 'track') DESC, a.id
     LIMIT ?`, Math.max(0, Math.floor(limit)));
  let stored = 0;
  for (const a of artists) {
    const ids = parseJson<Record<string, string>>(a.external_ids, {});
    let record: any;
    try {
      record = await mbGet(`/artist/${encodeURIComponent(ids.musicbrainzArtist)}`, {});
    } catch (e) {
      log.warn(`MusicBrainz did not answer; ${stored} artist country(ies) stored this run: ${(e as Error).message}`);
      break;
    }
    const code = String(record?.country || record?.area?.['iso-3166-1-codes']?.[0] || '').toUpperCase();
    // Re-read: the row may have changed (a rescan) while the request was waiting its turn.
    const now = parseJson<Record<string, string>>(db.get<{ external_ids: string }>('SELECT external_ids FROM items WHERE id = ?', a.id)?.external_ids, null as any);
    if (!now) continue;
    db.run('UPDATE items SET external_ids = ? WHERE id = ?', JSON.stringify({ ...now, country: code }), a.id);
    stored++;
  }
  return stored;
}
