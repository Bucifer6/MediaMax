/**
 * Discover → Music from music plugins (web components/PluginMusic.tsx): their browse rows before a search, their songs
 * for a search. Songs play like library songs (music queue, Now Playing, lock screen), with the rest of the row or
 * results queued after. Discover shows it only when useCapabilities().pluginMusic.
 */
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import type { Item } from '@/api/types';
import { pluginItem } from '@/player/pluginItem';
import { useApi } from '@/state/session';
import { useMusicRef } from '@/state/music';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';
import { ItemRow } from './Row';
import { EmptyState } from './States';
import { T } from './Text';

type Row = { id: string; title: string; providerName: string; items: Item[] };

export function PluginMusicSection({ term }: { term: string }) {
  const t = useTheme();
  const api = useApi();
  const musicRef = useMusicRef();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [songs, setSongs] = useState<Item[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const playFrom = (list: Item[]) => (it: Item) => musicRef.current.playQueue(list, Math.max(0, list.findIndex((x) => x.id === it.id)));

  useEffect(() => {
    if (term) return;
    const ctrl = new AbortController();
    setRows(null);
    api.sourceBrowse('track', ctrl.signal)
      .then((r) => !ctrl.signal.aborted && setRows(r.map((row) => ({ id: row.id, title: row.title, providerName: row.providerName, items: row.results.map(pluginItem) }))))
      .catch(() => !ctrl.signal.aborted && setRows([]));
    return () => ctrl.abort();
  }, [api, term]);

  useEffect(() => {
    setSongs(null);
    setFailed(null);
    if (term.length < 2) return;
    const ctrl = new AbortController();
    api.sourceSearch(term, ctrl.signal, ['track'])
      .then((r) => {
        if (ctrl.signal.aborted) return;
        setSongs(r.results.map(pluginItem));
        if (!r.results.length && r.errors.length) setFailed(r.errors.map((e) => `${e.provider}: ${e.message}`).join(' · '));
      })
      .catch((e) => !ctrl.signal.aborted && setFailed((e as Error).message));
    return () => ctrl.abort();
  }, [api, term]);

  if (!term) {
    if (!rows) return <ActivityIndicator color={t.colors.primary} style={{ marginTop: t.space.xl }} />;
    if (!rows.length) return <EmptyState icon="musical-notes-outline" title={tr('web.discover.pluginMusicTitle')} message={tr('web.discover.pluginMusicHint')} />;
    return <>{rows.map((r) => <ItemRow key={r.id} title={`${r.title} · ${r.providerName}`} items={r.items} variant="square" onItemPress={playFrom(r.items)} />)}</>;
  }
  if (term.length < 2) return null;
  if (!songs && !failed) return <ActivityIndicator color={t.colors.primary} style={{ marginTop: t.space.xl }} />;
  if (songs?.length) return <ItemRow title={tr('web.discover.playNow')} items={songs} variant="square" onItemPress={playFrom(songs)} />;
  return (
    <View style={{ paddingHorizontal: t.space.gutter, marginBottom: t.space.lg }}>
      <T tone="muted">{failed ?? tr('web.discover.noSongsFor', { query: term })}</T>
    </View>
  );
}
