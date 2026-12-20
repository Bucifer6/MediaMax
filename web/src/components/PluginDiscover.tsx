/**
 * Discover tabs filled by plugins: a music plugin's songs in Music, a films/episodes plugin's (e.g. a debrid cloud)
 * titles in Movies and TV. Before a search, the plugins' browse rows; for a search, their results. Everything plays
 * straight away, like library items (songs queue up with the rest of the row or results after them). Shown only when
 * a plugin finds that kind and this viewer may use plugin sources (never on Kids profiles).
 */
import { useEffect, useState } from 'react';
import type { Item, SourceSearchKind } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useApp } from '../state/app';
import { useAsync } from '../hooks';
import { useMusicActions } from '../player/music';
import { externalItem } from '../player/external';
import { useSourcesAvailable } from './Sources';
import { CardSkeleton, ExternalCard } from './Cards';
import { EmptyState } from './ui';
import { t as tr } from '../i18n';

/** The kinds installed plugins can find, when this viewer may use them; empty otherwise. */
export function usePluginKinds(): SourceSearchKind[] {
  const { system } = useApp();
  const on = useSourcesAvailable();
  return on ? (system?.sourceSearchKinds ?? []) : [];
}

/** A plugin that finds songs is installed, and this viewer may use it. */
export function usePluginMusic(): boolean {
  return usePluginKinds().includes('track');
}

/** What plugins add to a Discover tab: Music → songs, Movies → films, TV → episodes, All → films and episodes. */
export function pluginKindsFor(tab: string, available: SourceSearchKind[]): SourceSearchKind[] {
  const want: SourceSearchKind[] = tab === 'music' ? ['track'] : tab === 'movie' ? ['movie'] : tab === 'show' ? ['episode'] : tab === 'all' ? ['movie', 'episode'] : [];
  return want.filter((k) => available.includes(k));
}

/**
 * `standalone`: the tab holds nothing else (no requests), so an empty start page says how to fill it. Otherwise
 * nothing shows until there is something to show, above the tab's usual request grid.
 */
export function PluginDiscover({ kinds, query, standalone }: { kinds: SourceSearchKind[]; query: string; standalone: boolean }) {
  const music = useMusicActions();
  const key = kinds.join(',');
  const songs = key === 'track';
  const playFrom = (list: Item[]) => (it: Item) => (it.type === 'track' ? music.playQueue(list.filter((x) => x.type === 'track'), Math.max(0, list.filter((x) => x.type === 'track').findIndex((x) => x.id === it.id))) : undefined);
  const rows = useAsync(async () => {
    if (query || !kinds.length) return [];
    const per = await Promise.all(kinds.map((k) => api.sources.browse(k).catch(() => [])));
    return per.flat().map((row) => ({ ...row, items: row.results.map(externalItem) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, key]);
  const [found, setFound] = useState<Item[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    setFound(null);
    setFailed(null);
    if (query.length < 2 || !kinds.length) return;
    const ctrl = new AbortController();
    api.sources.search(query, kinds, ctrl.signal, 'discover')
      .then((r) => {
        setFound(r.results.map(externalItem));
        if (!r.results.length && r.errors.length) setFailed(r.errors.map((e) => `${e.provider}: ${e.message}`).join(' · '));
      })
      .catch((e) => (e as Error).name !== 'AbortError' && setFailed((e as Error).message));
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, key]);

  if (!kinds.length) return null;
  const shapeOf = (it: Item) => (it.type === 'track' ? 'square' : it.type === 'episode' ? 'landscape' : 'poster');
  if (!query) {
    if (rows.loading && !rows.data) return standalone ? <div className="disc-track">{Array.from({ length: 8 }).map((_, i) => <CardSkeleton key={i} />)}</div> : null;
    if (!rows.data?.length) return standalone ? <EmptyState icon={songs ? 'music' : 'film'} title={tr(songs ? 'web.discover.pluginMusicTitle' : 'web.discover.pluginVideoTitle')} message={tr(songs ? 'web.discover.pluginMusicHint' : 'web.discover.pluginVideoHint')} /> : null;
    return (
      <>
        {rows.data.map((r) => (
          <section key={r.id} className="disc-slider">
            <header><h2>{r.title} <span className="muted plugin-music-source">{r.providerName}</span></h2></header>
            <div className="disc-track">{r.items.map((it) => <div key={it.id}><ExternalCard item={it} shape={shapeOf(it)} onPlay={it.type === 'track' ? playFrom(r.items) : undefined} /></div>)}</div>
          </section>
        ))}
      </>
    );
  }
  if (query.length < 2) return null;
  // Beside the request grid, an empty plugin search says nothing; on its own the tab says it found nothing.
  if (!standalone && found !== null && !found.length) return null;
  const grid = songs ? 'grid-square' : kinds.length === 1 && kinds[0] === 'episode' ? 'grid-landscape' : 'grid-poster';
  return (
    <section className="plugin-music-results" aria-label={tr('web.discover.playNow')}>
      <h2 className="section-title">{tr('web.discover.playNow')}</h2>
      {found === null && !failed ? (
        <div className={`grid ${grid}`}>{Array.from({ length: 6 }).map((_, i) => <CardSkeleton key={i} />)}</div>
      ) : found?.length ? (
        <div className={`grid ${grid}`}>{found.map((it) => <ExternalCard key={it.id} item={it} width="100%" onPlay={it.type === 'track' ? playFrom(found) : undefined} />)}</div>
      ) : (
        <p className="muted">{failed ?? tr(songs ? 'web.discover.noSongsFor' : 'web.discover.noTitlesFor', { query })}</p>
      )}
    </section>
  );
}
