import { useState } from 'react';
import { View } from 'react-native';
import type { Device } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Input } from '@/components/Input';
import { T } from '@/components/Text';
import { matchesQuery } from '@/admin/form';
import { platformLabel, relativeTime } from '@/admin/format';
import { AdminPage, Badge, Body, Card, confirmAction, Note, showError } from '@/admin/ui';
import { useTheme } from '@/theme';
import { deviceNameLabel } from '@/utils/format';
import { t as tr } from '@/i18n';

const ICONS = { ios: 'phone-portrait-outline', android: 'phone-portrait-outline', tvos: 'tv-outline', androidtv: 'tv-outline', roku: 'tv-outline', web: 'desktop-outline', other: 'hardware-chip-outline' } as const;

/** Every signed-in app of every user, with Revoke (signs that device out). */
export default function AdminDevices() {
  const t = useTheme();
  const admin = useAdminApi();
  const q = useQuery('admin:devices', () => admin.devices(), { staleMs: 0 });
  const [filter, setFilter] = useState('');
  const revoke = async (d: Device) => {
    if (!(await confirmAction(tr('admin.devices.revokeDevicename', { deviceName: deviceNameLabel(d.deviceName) }), tr('admin.devices.usernameWillBeSigned', { userName: d.userName }), tr('admin.devices.revoke')))) return;
    try {
      await admin.revokeDevice(d.id);
      q.setData((l) => (l ?? []).filter((x) => x.id !== d.id));
    } catch (e) {
      showError(e);
    }
  };
  return (
    <AdminPage title={tr('settings.devices')} refreshing={q.refreshing} onRefresh={() => void q.refresh()}>
      <Note>{tr('admin.devices.everySignedInApp')}</Note>
      <Input icon="search" value={filter} onChangeText={setFilter} placeholder={tr('admin.devices.filterDevices')} autoCapitalize="none" autoCorrect={false} />
      <Body q={q}>
        {(devices) => {
          const list = devices.filter((d) => matchesQuery([d.deviceName, d.userName, d.platform], filter)).sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
          if (!list.length) return <Note>{tr('admin.devices.noDevices')}</Note>;
          return list.map((d) => (
            <Card key={d.id} style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Icon name={ICONS[d.platform] ?? 'hardware-chip-outline'} color={t.colors.primary} />
              <View style={{ flex: 1, gap: 2 }}>
                <T weight="700" numberOfLines={1}>
                  {deviceNameLabel(d.deviceName)}
                </T>
                <T variant="small" tone="muted" numberOfLines={2}>
                  {d.userName} · {platformLabel(d.platform)}
                  {d.appVersion ? ` · v${d.appVersion}` : ''} · {relativeTime(d.lastSeenAt)}
                </T>
                {d.current ? <Badge label={tr('settings.thisDevice')} tone="success" /> : null}
              </View>
              {!d.current ? <Button label={tr('admin.devices.revoke')} variant="ghost" size="sm" onPress={() => void revoke(d)} /> : null}
            </Card>
          ));
        }}
      </Body>
    </AdminPage>
  );
}
