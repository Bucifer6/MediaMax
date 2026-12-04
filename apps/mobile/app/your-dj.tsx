/**
 * Your DJ (opened from its tile in Library): the one-tap personal set, its play rules and, with Advanced DJ on,
 * the DJ booth. It used to sit on Home; it lives with the music now.
 */
import { ScrollView } from 'react-native';
import { Screen, ScreenHeader } from '@/components/Screen';
import { YourDjCard } from '@/components/YourDjCard';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';
import { useStackBottomSpace } from '@/components/StackSpace';

export default function YourDjScreen() {
  const t = useTheme();
  const bottomSpace = useStackBottomSpace(t.space.xxl);
  return (
    <Screen>
      <ScreenHeader title={tr('home.yourDj')} subtitle={tr('app.yourdj.aSetPickedFrom')} />
      <ScrollView contentContainerStyle={{ paddingBottom: bottomSpace }}>
        <YourDjCard preferFocus />
      </ScrollView>
    </Screen>
  );
}
