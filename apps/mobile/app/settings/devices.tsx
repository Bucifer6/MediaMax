import { Alert, ScrollView, View } from 'react-native';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Screen, ScreenHeader } from '@/components/Screen';
import { ErrorState, Loading } from '@/components/States';
import { T } from '@/components/Text';
import { useApi } from '@/state/session';
import { showError } from '@/admin/ui';
import { useTheme } from '@/theme';
import { deviceNameLabel, formatDay, formatTime } from '@/utils/format';
import { t as tr } from '@/i18n';
import { useStackBottomSpace } from '@/components/StackSpace';

/** The platform as people know it (generic ones translated, product names as they are). */
const platformLabel = (p: string) =>
  ({ ios: 'iOS', android: 'Android', androidtv: tr('admin.stats.androidTv'), tvos: 'Apple TV', roku: 'Roku', web: tr('admin.stats.web'), other: tr('web.search.other') } as Record<string, string>)[p] ?? p;

const ICONS = { ios: 'phone-portrait-outline', android: 'phone-portrait-outline', tvos: 'tv-outline', androidtv: 'tv-outline', roku: 'tv-outline', web: 'desktop-outline', other: 'hardware-chip-outline' } as const;

export default function DevicesScreen() {
  const t = useTheme();
  const bottomSpace = useStackBottomSpace(t.space.xxl);
  const api = useApi();
  const q = useQuery('devices', (a) => a.devices(), { staleMs: 0 });
  const revoke = (id: string, name: string) => {
    const go = async () => {
      q.setData((prev) => prev?.filter((d) => d.id !== id));
      await api.revokeDevice(id).catch((e) => {
        showError(e, tr('app.devices.couldNotSignOut'));
        void q.refresh();
      });
    };
    if (t.isTV) return void go();
    Alert.alert(tr('app.devices.signOutDevice'), name, [{ text: tr('player.cancel'), style: 'cancel' }, { text: tr('settings.signOut'), style: 'destructive', onPress: go }]);
  };
  // TV focus starts on the first device that has a button (this device has none).
  const firstOther = q.data?.find((d) => !d.current)?.id;
  return (
    <Screen>
      <ScreenHeader title={tr('settings.signedInDevices')} />
      {q.loading && !q.data ? <Loading /> : q.error && !q.data ? <ErrorState error={q.error} onRetry={q.refresh} /> : (
        <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.gutter, gap: t.space.sm, paddingBottom: bottomSpace }}>
          {q.data?.map((d) => (
            <View key={d.id} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, padding: t.space.md, borderRadius: t.radius, backgroundColor: t.colors.surface }}>
              <Icon name={ICONS[d.platform] ?? 'hardware-chip-outline'} color={t.colors.primary} />
              <View style={{ flex: 1 }}>
                <T weight="700">{d.current ? tr('app.devices.nameThisDevice', { name: deviceNameLabel(d.deviceName) }) : deviceNameLabel(d.deviceName)}</T>
                <T variant="small" tone="muted">{[platformLabel(d.platform), d.appVersion, tr('app.devices.lastSeenWhen', { when: `${formatDay(d.lastSeenAt)} ${formatTime(d.lastSeenAt)}` })].filter(Boolean).join(' · ')}</T>
              </View>
              {!d.current ? <Button icon="log-out-outline" variant="secondary" size="sm" onPress={() => revoke(d.id, deviceNameLabel(d.deviceName))} accessibilityLabel={tr('settings.signOutDevice')} hasTVPreferredFocus={d.id === firstOther} /> : null}
            </View>
          ))}
        </ScrollView>
      )}
    </Screen>
  );
}
