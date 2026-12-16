import { useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useQuery } from '@/api/useQuery';
import { t as tr } from '@/i18n';
import { useTheme } from '@/theme';
import { openItem } from '@/utils/nav';
import { Button } from './Button';
import { MadeForYouSection } from './MadeForYou';
import { ItemRow } from './Row';
import { SmartPlaylistSheet } from './SmartPlaylistSheet';
import { EmptyState, ErrorState, Loading } from './States';

/** Playlists belong to the listener and may span multiple music libraries. */
export function MusicPlaylists({ bottom }: { bottom: number }) {
  const t = useTheme();
  const [creating, setCreating] = useState(false);
  const mine = useQuery('playlists:music:mine', (api) => api.playlists('mine', 'music'));
  const shared = useQuery('playlists:music:shared', (api) => api.playlists('shared', 'music'));
  const sections = [
    { title: tr('web.playlist.yourPlaylists'), query: mine },
    { title: tr('web.playlist.sharedByOthers'), query: shared },
  ];
  return (
    <ScrollView contentContainerStyle={{ paddingBottom: bottom }}
      refreshControl={t.isTV ? undefined : <RefreshControl refreshing={mine.refreshing || shared.refreshing} onRefresh={() => { void mine.refresh(); void shared.refresh(); }} tintColor={t.colors.primary} />}>
      <View style={{ paddingHorizontal: t.space.gutter, marginVertical: t.space.md, alignItems: 'flex-start' }}>
        <Button label={tr('app.libraries.newSmartPlaylist')} icon="sparkles-outline" size="sm" variant="secondary" onPress={() => setCreating(true)} />
      </View>
      {sections.map(({ title, query }) => {
        const items = (query.data ?? []).filter((p) => !p.playlistKind || p.playlistKind === 'music');
        if (items.length) return <ItemRow key={title} title={title} items={items} variant="square" />;
        if (query.loading) return <Loading key={title} />;
        if (query.error) return <ErrorState key={title} error={query.error} onRetry={query.refresh} />;
        return query === mine ? <EmptyState key={title} icon="list-outline" title={tr('home.nothingYet')} /> : null;
      })}
      <MadeForYouSection />
      <SmartPlaylistSheet music visible={creating} onClose={() => setCreating(false)} onSaved={(pl) => { void mine.refresh(); openItem(pl); }} />
    </ScrollView>
  );
}
