/**
 * Your DJ (opened from its tile in Library): the one-tap personal set, its play rules and, with Advanced DJ on,
 * the DJ booth. It used to sit on Home; it lives with the music now.
 */
import { ScrollView } from 'react-native';
import { useQuery } from '@/api/useQuery';
import { Screen, ScreenHeader } from '@/components/Screen';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { YourDjCard } from '@/components/YourDjCard';
import { useMusic } from '@/state/music';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';
import { useStackBottomSpace } from '@/components/StackSpace';

export default function YourDjScreen() {
  const t = useTheme();
  const bottomSpace = useStackBottomSpace(t.space.xxl);
  const m = useMusic();
  const { status, features } = useSession();
  const libs = useQuery(status === 'signed-in' ? 'libraries' : null, (a) => a.libraries());
  const hasMusic = features.music !== false && (libs.data ?? []).some((l) => l.type === 'music');
  // The card hides itself when there is no music or the server has the AI DJ (or Your DJ) switched off; the screen
  // was left blank, so it says why instead.
  const body = status === 'offline' ? (
    <EmptyState icon="cloud-offline-outline" title={tr('nav.offline')} message={tr('app.yourDj.needsAConnectionTo')} />
  ) : !libs.data && libs.loading ? (
    <Loading />
  ) : !libs.data && libs.error ? (
    <ErrorState error={libs.error} onRetry={() => void libs.refresh()} />
  ) : !hasMusic ? (
    <EmptyState icon="musical-notes-outline" title={tr('app.yourdj.noMusicTitle')} message={tr('app.yourdj.noMusicMessage')} />
  ) : m.yourDjAvailability.hidden ? (
    <EmptyState icon="disc-outline" title={tr('app.yourdj.offTitle')} message={tr('app.yourdj.offMessage')} />
  ) : null;
  return (
    <Screen>
      <ScreenHeader title={tr('home.yourDj')} subtitle={tr('app.yourdj.aSetPickedFrom')} />
      {body ?? (
        <ScrollView contentContainerStyle={{ paddingBottom: bottomSpace }}>
          <YourDjCard hasMusic preferFocus />
        </ScrollView>
      )}
    </Screen>
  );
}
