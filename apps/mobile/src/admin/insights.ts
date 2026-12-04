/** Pure helpers for the Statistics and Import admin screens (no React, no i18n: tested in tests/admin-insights.test.mjs). */

/** "0 min", "45 min", "2.5 h", "120 h" (the web admin's formatMinutes). */
export function formatMinutes(min: number): string {
  if (!min || min < 1) return '0 min';
  if (min < 60) return `${Math.round(min)} min`;
  const h = min / 60;
  return `${h < 10 ? h.toFixed(1).replace(/\.0$/, '') : Math.round(h).toLocaleString()} h`;
}

/** Label every n-th day under the plays-per-day chart so the labels never collide. */
export function axisEvery(days: number): number {
  return days <= 7 ? 1 : days <= 31 ? 5 : days <= 90 ? 15 : 60;
}

/** Share of a total in percent (0 when the total is 0). */
export function percentOf(part: number, total: number): number {
  return total > 0 ? (part / total) * 100 : 0;
}

/** Chart bar heights as fractions of the largest value (0..1); an all-zero series stays flat. */
export function barFractions(values: readonly number[]): number[] {
  const max = Math.max(0, ...values);
  return values.map((v) => (max > 0 ? Math.max(0, v) / max : 0));
}

/** "2026-03-04" (a day) or a full ISO time as a Date; a bare day is read at noon so no time zone moves it. */
export function dayDate(iso: string): Date {
  return new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
}

/** An import match count as shown in the preview: "—", "12" (quick preview) or "10 / 12". */
export function matchRatio(c: { total: number; matched: number }, quick: boolean): string {
  return !c.total ? '—' : quick ? String(c.total) : `${c.matched} / ${c.total}`;
}

/** Import CSV with a formula-injection guard (a cell starting with = + - @ is prefixed with '). */
export function importResultsCsv(
  rows: {
    username: string;
    displayName: string;
    status: string;
    setPasswordUrl: string | null;
    setPasswordExpiresAt: string | null;
    watched: number;
    resume: number;
    favorites: number;
    playlists: number;
    history: number;
    unmatched: number;
    message: string | null;
  }[],
): string {
  const cell = (v: unknown) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['username', 'display_name', 'status', 'set_password_link', 'link_expires', 'watched', 'resume', 'favourites', 'playlists', 'history', 'unmatched', 'note'];
  const lines = rows.map((r) =>
    [r.username, r.displayName, r.status, r.setPasswordUrl, r.setPasswordExpiresAt, r.watched, r.resume, r.favorites, r.playlists, r.history, r.unmatched, r.message].map(cell).join(','),
  );
  return [head.join(','), ...lines].join('\r\n');
}

/** Message key (under admin.importText.*) and its values for an import job's English phase text, or null. */
export type ImportPhaseKey =
  | 'finished'
  | 'failed'
  | 'connecting'
  | 'importingUsers'
  | 'importingUsersLast'
  | 'importingCollections'
  | 'importingMetadata'
  | 'readingMetadata'
  | 'readingMovieMetadata'
  | 'readingSeriesMetadata'
  | 'readingSeasonMetadata'
  | 'readingEpisodeMetadata'
  | 'readingPlexLibrary'
  | 'readingPlexMetadata'
  | 'applyingMetadata'
  | 'downloadingArtwork'
  | 'reading';

const IMPORT_RULES: [RegExp, ImportPhaseKey, (m: RegExpMatchArray) => Record<string, string>][] = [
  [/^Finished$/, 'finished', () => ({})],
  [/^Failed$/, 'failed', () => ({})],
  [/^Connecting to (.+)$/, 'connecting', (m) => ({ source: m[1] })],
  [/^Importing users \((\d+) of (\d+)\)$/, 'importingUsers', (m) => ({ n: m[1], total: m[2] })],
  [/^Importing users \((\d+) of (\d+), last: (.*)\)$/, 'importingUsersLast', (m) => ({ n: m[1], total: m[2], name: m[3] })],
  [/^Importing collections$/, 'importingCollections', () => ({})],
  [/^Importing metadata$/, 'importingMetadata', () => ({})],
  [/^Reading metadata$/, 'readingMetadata', () => ({})],
  [/^Reading movie metadata from (.+)$/, 'readingMovieMetadata', (m) => ({ server: m[1] })],
  [/^Reading series metadata from (.+)$/, 'readingSeriesMetadata', (m) => ({ server: m[1] })],
  [/^Reading season metadata from (.+)$/, 'readingSeasonMetadata', (m) => ({ server: m[1] })],
  [/^Reading episode metadata from (.+)$/, 'readingEpisodeMetadata', (m) => ({ server: m[1] })],
  [/^Reading Plex library (.*) \((\d+) of (\d+)\)$/, 'readingPlexLibrary', (m) => ({ name: m[1], n: m[2], total: m[3] })],
  [/^Reading Plex metadata: (.*) \((\d+) of (\d+)\)$/, 'readingPlexMetadata', (m) => ({ name: m[1], n: m[2], total: m[3] })],
  [/^Applying metadata \((\d+) of (\d+)\)$/, 'applyingMetadata', (m) => ({ n: m[1], total: m[2] })],
  [/^Downloading artwork \((\d+) of (\d+)\)$/, 'downloadingArtwork', (m) => ({ n: m[1], total: m[2] })],
  [/^Reading (.+)$/, 'reading', (m) => ({ source: m[1] })],
];

export function parseImportPhase(text: string): { key: ImportPhaseKey; vars: Record<string, string> } | null {
  const s = text.trim();
  for (const [re, key, vars] of IMPORT_RULES) {
    const m = s.match(re);
    if (m) return { key, vars: vars(m) };
  }
  return null;
}
