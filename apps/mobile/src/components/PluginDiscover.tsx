/**
 * Discover tabs filled by plugins (web components/PluginDiscover.tsx): a music plugin's songs in Music, a films /
 * episodes plugin's (e.g. a debrid cloud) titles in Movies and TV. Browse rows before a search, results for a search.
 * Songs play like library songs (music queue, Now Playing, lock screen) with the rest queued after; films and episodes
 * open the video player. Discover shows it only for useCapabilities().pluginKinds.
 */
import { useEffect, useState } from 'react';
import { router } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import type { Item } from '@/api/types';
import { isPluginItem, pluginItem } from '@/player/pluginItem';
import { useApi } from '@/state/session';
import { useMusicRef } from '@/state/music';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';
import { ItemRow } from './Row';
import { EmptyState } from './States';
import { STORE_BUILD } from '@/storeBuild';
import { T } from './Text';

type Row = { id: string; title: string; providerName: string; items: Item[] };

/** `standalone`: nothing else is in the tab (no requests), so an empty start page says how to fill it. */
export function PluginDiscoverSection(props: { term: string; kinds: ('track' | 'movie' | 'episode')[]; standalone?: boolean }) {
  // Store builds leave out plugins (src/storeBuild.ts): their callers don't show this, and it doesn't show itself either.
  return STORE_BUILD ? null : <PluginDiscoverContent {...props} />;
}

function PluginDiscoverContent({ term, kinds, standalone = true }: { term: string; kinds: ('track' | 'movie' | 'episode')[]; standalone?: boolean }) {
  const t = useTheme();
  const api = useApi();
  const musicRef = useMusicRef();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [found, setFound] = useState<Item[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const key = kinds.join(',');
  const songs = key === 'track';
  const playFrom = (list: Item[]) => (it: Item) => {
    // A film or episode has no title page: the source player, as from Search.
    if (it.type !== 'track') {
      if (!isPluginItem(it)) return;
      return router.push(`/source-player?ref=${encodeURIComponent(it.external.ref)}&tk=${encodeURIComponent(it.external.token)}&t=${encodeURIComponent(it.title)}` as never);
    }
    const tracks = list.filter((x) => x.type === 'track');
    musicRef.current.playQueue(tracks, Math.max(0, tracks.findIndex((x) => x.id === it.id)));
  };

  useEffect(() => {
    if (term) return;
    const ctrl = new AbortController();
    setRows(null);
    Promise.all(kinds.map((k) => api.sourceBrowse(k, ctrl.signal).catch(() => [])))
      .then((per) => !ctrl.signal.aborted && setRows(per.flat().map((row) => ({ id: row.id, title: row.title, providerName: row.providerName, items: row.results.map(pluginItem) }))));
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, term, key]);

  useEffect(() => {
    setFound(null);
    setFailed(null);
    if (term.length < 2) return;
    const ctrl = new AbortController();
    api.sourceSearch(term, ctrl.signal, kinds, 'discover')
      .then((r) => {
        if (ctrl.signal.aborted) return;
        setFound(r.results.map(pluginItem));
        if (!r.results.length && r.errors.length) setFailed(r.errors.map((e) => `${e.provider}: ${e.message}`).join(' · '));
      })
      .catch((e) => !ctrl.signal.aborted && setFailed((e as Error).message));
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, term, key]);

  if (!kinds.length) return null;
  const variant = (list: Item[]) => (list.every((x) => x.type === 'track') ? 'square' : list.every((x) => x.type === 'episode') ? 'landscape' : 'poster');
  if (!term) {
    if (!rows) return standalone ? <ActivityIndicator color={t.colors.primary} style={{ marginTop: t.space.xl }} /> : null;
    if (!rows.length) return standalone ? <EmptyState icon={songs ? 'musical-notes-outline' : 'film-outline'} title={tr(songs ? 'web.discover.pluginMusicTitle' : 'web.discover.pluginVideoTitle')} message={tr(songs ? 'web.discover.pluginMusicHint' : 'web.discover.pluginVideoHint')} /> : null;
    return <>{rows.map((r) => <ItemRow key={r.id} title={`${r.title} · ${r.providerName}`} items={r.items} variant={variant(r.items)} onItemPress={playFrom(r.items)} />)}</>;
  }
  if (term.length < 2) return null;
  if (!found && !failed) return <ActivityIndicator color={t.colors.primary} style={{ marginTop: t.space.xl }} />;
  if (found?.length) return <ItemRow title={tr('web.discover.playNow')} items={found} variant={variant(found)} onItemPress={playFrom(found)} />;
  if (!standalone) return null;
  return (
    <View style={{ paddingHorizontal: t.space.gutter, marginBottom: t.space.lg }}>
      <T tone="muted">{failed ?? tr(songs ? 'web.discover.noSongsFor' : 'web.discover.noTitlesFor', { query: term })}</T>
    </View>
  );
}
