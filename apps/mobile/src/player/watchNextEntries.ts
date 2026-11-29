/** Play Next entries from a Home response (pure; see watchNext.ts). */
import type { HomeRow, Item } from '../api/types';
import type { WatchNextEntry } from '../../modules/mediamax-media';

export function watchNextEntries(rows: HomeRow[], baseUrl: string, linkScheme: string, now = Date.now()): WatchNextEntry[] {
  const out: WatchNextEntry[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.type !== 'continue' && row.type !== 'nextup') continue;
    for (const it of row.items as Item[]) {
      if (seen.has(it.id) || (it.type !== 'movie' && it.type !== 'episode')) continue;
      seen.add(it.id);
      const poster = it.type === 'episode' ? it.thumbUrl ?? it.backdropUrl ?? it.posterUrl : it.backdropUrl ?? it.posterUrl;
      out.push({
        itemId: it.id,
        title: it.type === 'episode' ? it.grandparentTitle ?? it.title : it.title,
        episodeTitle: it.type === 'episode' ? it.title : null,
        season: it.type === 'episode' ? it.parentIndex ?? null : null,
        episode: it.type === 'episode' ? it.index ?? null : null,
        posterUri: poster ? (/^https?:\/\//i.test(poster) ? poster : `${baseUrl}${poster}`) : null,
        positionMs: it.userData?.positionMs ?? 0,
        durationMs: it.durationMs ?? 0,
        lastWatched: it.userData?.lastPlayedAt ? Date.parse(it.userData.lastPlayedAt) || now : now,
        kind: row.type === 'continue' && (it.userData?.positionMs ?? 0) > 0 ? 'continue' : 'next',
        deepLink: `${linkScheme}://player/${encodeURIComponent(it.id)}`,
      });
    }
  }
  return out.slice(0, 30);
}

