/**
 * Music tab (phones and tablets, in My List's old place: see src/utils/tabs.ts): the music library's Home, Artists,
 * Albums, Songs and Playlists, as the library screen shows them. With several music libraries, chips switch between
 * them (the last one picked is kept).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView } from 'react-native';
import { useQuery } from '@/api/useQuery';
import { Chip } from '@/components/Chip';
import { Screen, ScreenHeader } from '@/components/Screen';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { LibraryView } from '@/screens/Library';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

const PICK_KEY = 'mm.musicTab.library';

export default function MusicTab() {
  const t = useTheme();
  const libs = useQuery('libraries', (api) => api.libraries());
  const music = useMemo(() => (libs.data ?? []).filter((l) => l.type === 'music').sort((a, b) => a.sortOrder - b.sortOrder), [libs.data]);
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    AsyncStorage.getItem(PICK_KEY).then((v) => v && setPicked((cur) => cur ?? v)).catch(() => undefined);
  }, []);
  const pick = (id: string) => {
    setPicked(id);
    void AsyncStorage.setItem(PICK_KEY, id).catch(() => undefined);
  };

  if (libs.loading && !libs.data) return <Loading />;
  if (libs.error && !libs.data) return <ErrorState error={libs.error} onRetry={libs.refresh} />;
  const lib = music.find((l) => l.id === picked) ?? music[0];
  if (!lib)
    return (
      <Screen padTop={!t.isTV}>
        <ScreenHeader title={tr('nav.music')} back={false} />
        <EmptyState icon="musical-notes-outline" title={tr('admin.serverImport.noLibraries')} message={tr('app.libraries.yourAdministratorHasntShared')} />
      </Screen>
    );
  const above =
    music.length > 1 ? (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: t.space.sm, paddingHorizontal: t.space.gutter, paddingBottom: t.space.sm }}>
        {music.map((l) => <Chip key={l.id} label={l.name} icon="library-outline" selected={l.id === lib.id} onPress={() => pick(l.id)} />)}
      </ScrollView>
    ) : null;
  return <LibraryView key={lib.id} id={lib.id} asTab above={above} />;
}
