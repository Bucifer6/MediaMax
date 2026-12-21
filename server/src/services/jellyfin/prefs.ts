/** Jellyfin apps: display preferences and user configuration the website saves. Only known, bounded fields are stored. */
import { db } from '../../db.js';
import { badRequest } from '../../util/errors.js';

const CONFIG_ID = '#configuration';
const MAX_ROWS = 300;
const MAX_BYTES = 65_536;
const ID_RE = /^[\w.@-]{1,128}$/i;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const oneOf = (v: unknown, list: string[]): v is string => typeof v === 'string' && list.includes(v);

function stored(userId: string, id: string, client: string): Record<string, unknown> {
  const row = db.get<{ data: string }>('SELECT data FROM jellyfin_prefs WHERE user_id = ? AND pref_id = ? AND client = ?', userId, id, client);
  if (!row) return {};
  try {
    const v = JSON.parse(row.data);
    return isObject(v) ? v : {};
  } catch {
    return {};
  }
}

function put(userId: string, id: string, client: string, data: Record<string, unknown>): void {
  db.tx(() => {
    const exists = db.get('SELECT 1 FROM jellyfin_prefs WHERE user_id = ? AND pref_id = ? AND client = ?', userId, id, client);
    if (!exists && id !== CONFIG_ID) {
      const n = db.get<{ n: number }>("SELECT COUNT(*) n FROM jellyfin_prefs WHERE user_id = ? AND pref_id <> '#configuration'", userId)!.n;
      if (n >= MAX_ROWS) {
        db.run(
          `DELETE FROM jellyfin_prefs WHERE rowid IN (SELECT rowid FROM jellyfin_prefs WHERE user_id = ? AND pref_id <> '#configuration'
           ORDER BY updated_at, rowid LIMIT ?)`,
          userId, n - MAX_ROWS + 1,
        );
      }
    }
    db.run(
      `INSERT INTO jellyfin_prefs (user_id, pref_id, client, data, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (user_id, pref_id, client) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
      userId, id, client, JSON.stringify(data), new Date().toISOString(),
    );
  });
}

export function getDisplayPrefs(userId: string, id: string, client: string): Record<string, unknown> {
  const saved = ID_RE.test(id) && ID_RE.test(client) ? stored(userId, id, client) : {};
  return {
    SortBy: 'SortName', RememberIndexing: false, PrimaryImageHeight: 250, PrimaryImageWidth: 250, CustomPrefs: {},
    ScrollDirection: 'Horizontal', ShowBackdrop: true, RememberSorting: false, SortOrder: 'Ascending', ShowSidebar: false,
    IndexBy: null, ViewType: null,
    ...saved, Id: id, Client: client,
  };
}

export function saveDisplayPrefs(userId: string, id: string, client: string, body: unknown): void {
  if (!ID_RE.test(id) || !ID_RE.test(client)) throw badRequest('Invalid display preferences id or client');
  if (!isObject(body) || Buffer.byteLength(JSON.stringify(body)) > MAX_BYTES) throw badRequest('Display preferences are too large or not an object');
  const out: Record<string, unknown> = {};
  if (str(body.SortBy, 64)) out.SortBy = body.SortBy;
  if (oneOf(body.SortOrder, ['Ascending', 'Descending'])) out.SortOrder = body.SortOrder;
  if (body.IndexBy === null || str(body.IndexBy, 64)) if (body.IndexBy !== undefined) out.IndexBy = body.IndexBy;
  if (str(body.ViewType, 64)) out.ViewType = body.ViewType;
  if (oneOf(body.ScrollDirection, ['Horizontal', 'Vertical'])) out.ScrollDirection = body.ScrollDirection;
  for (const k of ['RememberIndexing', 'RememberSorting', 'ShowBackdrop', 'ShowSidebar']) if (typeof body[k] === 'boolean') out[k] = body[k];
  for (const k of ['PrimaryImageHeight', 'PrimaryImageWidth']) {
    const v = body[k];
    if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10_000) out[k] = v;
  }
  if (isObject(body.CustomPrefs)) {
    const prefs: Record<string, string | null> = {};
    let n = 0;
    for (const [k, v] of Object.entries(body.CustomPrefs)) {
      if (k.length > 128 || (v !== null && !str(v, 4096))) continue;
      if (++n > 500) break;
      prefs[k] = v as string | null;
    }
    out.CustomPrefs = prefs;
  }
  put(userId, id, client, out);
}

const CONFIG_DEFAULTS = {
  PlayDefaultAudioTrack: true,
  DisplayMissingEpisodes: false,
  GroupedFolders: [] as string[],
  SubtitleMode: 'Default',
  DisplayCollectionsView: false,
  EnableLocalPassword: false,
  OrderedViews: [] as string[],
  LatestItemsExcludes: [] as string[],
  MyMediaExcludes: [] as string[],
  HidePlayedInLatest: true,
  RememberAudioSelections: true,
  RememberSubtitleSelections: true,
  EnableNextEpisodeAutoPlay: true,
};

export function getUserConfiguration(userId: string): Record<string, unknown> {
  return { ...CONFIG_DEFAULTS, ...stored(userId, CONFIG_ID, '') };
}

export function saveUserConfiguration(userId: string, body: unknown): void {
  if (!isObject(body)) throw badRequest('User configuration must be an object');
  const out: Record<string, unknown> = { ...stored(userId, CONFIG_ID, '') };
  for (const k of ['AudioLanguagePreference', 'SubtitleLanguagePreference', 'CastReceiverId']) if (str(body[k], 64)) out[k] = body[k];
  if (oneOf(body.SubtitleMode, ['Default', 'Always', 'OnlyForced', 'None', 'Smart'])) out.SubtitleMode = body.SubtitleMode;
  for (const k of ['PlayDefaultAudioTrack', 'DisplayMissingEpisodes', 'DisplayCollectionsView', 'EnableLocalPassword', 'HidePlayedInLatest',
    'RememberAudioSelections', 'RememberSubtitleSelections', 'EnableNextEpisodeAutoPlay']) {
    if (typeof body[k] === 'boolean') out[k] = body[k];
  }
  for (const k of ['GroupedFolders', 'OrderedViews', 'LatestItemsExcludes', 'MyMediaExcludes']) {
    if (Array.isArray(body[k])) out[k] = body[k].filter((v): v is string => str(v, 64)).slice(0, 200);
  }
  put(userId, CONFIG_ID, '', out);
}
