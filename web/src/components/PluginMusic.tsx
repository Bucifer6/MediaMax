/**
 * Discover → Music from music plugins: their browse rows before a search, their songs for a search. Songs play like
 * library songs (music queue, Now Playing, remembered queue), with the rest of the row or results queued after.
 * Shown only when a plugin can find songs and this viewer may use plugin sources (never on Kids profiles).
 */
import { useEffect, useState } from 'react';
import type { Item } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useApp } from '../state/app';
import { useAsync } from '../hooks';
import { useMusicActions } from '../player/music';
import { externalItem } from '../player/external';
import { useSourcesAvailable } from './Sources';
import { CardSkeleton, ExternalCard } from './Cards';
import { EmptyState } from './ui';
import { t as tr } from '../i18n';

/** A plugin that finds songs is installed, and this viewer may use it. */
export function usePluginMusic(): boolean {
  const { system } = useApp();
  return useSourcesAvailable() && !!system?.sourceSearchKinds?.includes('track');
}

export function PluginMusic({ query }: { query: string }) {
  const music = useMusicActions();
  const playFrom = (list: Item[]) => (it: Item) => music.playQueue(list, Math.max(0, list.findIndex((x) => x.id === it.id)));
  const rows = useAsync(() => (query ? Promise.resolve([]) : api.sources.browse('track').then((r) => r.map((row) => ({ ...row, items: row.results.map(externalItem) })))), [query]);
  const [songs, setSongs] = useState<Item[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    setSongs(null);
    setFailed(null);
    if (query.length < 2) return;
    const ctrl = new AbortController();
    api.sources.search(query, ['track'], ctrl.signal)
      .then((r) => {
        setSongs(r.results.map(externalItem));
        if (!r.results.length && r.errors.length) setFailed(r.errors.map((e) => `${e.provider}: ${e.message}`).join(' · '));
      })
      .catch((e) => (e as Error).name !== 'AbortError' && setFailed((e as Error).message));
    return () => ctrl.abort();
  }, [query]);

  if (!query) {
    if (rows.loading && !rows.data) return <div className="disc-track">{Array.from({ length: 8 }).map((_, i) => <CardSkeleton key={i} />)}</div>;
    if (!rows.data?.length) return <EmptyState icon="music" title={tr('web.discover.pluginMusicTitle')} message={tr('web.discover.pluginMusicHint')} />;
    return (
      <>
        {rows.data.map((r) => (
          <section key={r.id} className="disc-slider">
            <header><h2>{r.title} <span className="muted plugin-music-source">{r.providerName}</span></h2></header>
            <div className="disc-track">{r.items.map((it) => <div key={it.id}><ExternalCard item={it} onPlay={playFrom(r.items)} /></div>)}</div>
          </section>
        ))}
      </>
    );
  }
  if (query.length < 2) return null;
  return (
    <section className="plugin-music-results" aria-label={tr('web.discover.playNow')}>
      <h2 className="section-title">{tr('web.discover.playNow')}</h2>
      {songs === null && !failed ? (
        <div className="grid grid-square">{Array.from({ length: 6 }).map((_, i) => <CardSkeleton key={i} />)}</div>
      ) : songs?.length ? (
        <div className="grid grid-square">{songs.map((it) => <ExternalCard key={it.id} item={it} width="100%" onPlay={playFrom(songs)} />)}</div>
      ) : (
        <p className="muted">{failed ?? tr('web.discover.noSongsFor', { query })}</p>
      )}
    </section>
  );
}
