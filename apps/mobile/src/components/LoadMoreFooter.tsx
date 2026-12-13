import { ActivityIndicator, View } from 'react-native';
import { t as tr } from '@/i18n';
import { useTheme } from '@/theme';
import { Button } from './Button';
import { T } from './Text';

/**
 * The footer of a paged grid: a spinner while there is more to come, or, when the last page failed, a short note
 * with Retry (lists only ask for the next page again once scrolled away and back, so a spinner would spin forever).
 */
export function LoadMoreFooter({ more, failed, onRetry }: { more: boolean; failed: boolean; onRetry: () => void }) {
  const t = useTheme();
  if (failed)
    return (
      <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ alignItems: 'center', gap: t.space.sm, margin: t.space.lg }}>
        <T variant="small" tone="muted" center>
          {tr('app.libraryItem.couldNotLoadMore')}
        </T>
        <Button label={tr('settings.retry')} icon="refresh" size="sm" variant="secondary" onPress={onRetry} />
      </View>
    );
  return more ? <ActivityIndicator style={{ margin: t.space.lg }} color={t.colors.primary} /> : null;
}
