import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import type { RequestPermissions, RequestQuotas } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { invalidate, useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { SettingSection } from '@/components/SettingRow';
import { DEFAULT_QUOTAS, DEFAULT_REQUEST_PERMISSIONS, PermissionsEditor, QuotaFields } from '@/admin/RequestAccess';
import { AdminPage, Note, notify, showError, SwitchField } from '@/admin/ui';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

/** Apply the same request permissions (and optionally quota) to the selected users. */
export default function AdminUsersBulk() {
  const t = useTheme();
  const admin = useAdminApi();
  const { ids } = useLocalSearchParams<{ ids?: string }>();
  const idList = useMemo(() => (ids ?? '').split(',').filter(Boolean), [ids]);
  const users = useQuery('admin:users', () => admin.users());
  const settings = useQuery('admin:settings', () => admin.settings());
  const chosen = (users.data ?? []).filter((u) => idList.includes(u.id));
  const [perms, setPerms] = useState<RequestPermissions | null>(null);
  const [applyQuota, setApplyQuota] = useState(false);
  const [quotas, setQuotas] = useState<RequestQuotas | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!perms && users.data) setPerms(chosen[0]?.requestPermissions ?? { ...DEFAULT_REQUEST_PERMISSIONS, ...(settings.data?.requests?.defaultPermissions ?? {}) });
  }, [perms, users.data, chosen, settings.data]);
  const save = async () => {
    if (!perms) return;
    setBusy(true);
    try {
      const out = await admin.bulkUsers({ userIds: idList, requestPermissions: perms, ...(applyQuota ? { requestQuotas: quotas } : {}) });
      invalidate('admin:users');
      notify(tr('admin.users.updatedLengthUserLength2', { count: out.length }));
      router.back();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <AdminPage
      title={tr('admin.users.editLengthUserLength2', { count: idList.length })}
      loading={!perms && !users.error}
      error={!perms ? users.error : null}
      footer={
        <View style={{ paddingHorizontal: t.space.gutter, paddingVertical: t.space.sm, borderTopWidth: 0.5, borderTopColor: t.colors.border }}>
          <Button label={tr('admin.users.applyToAll')} onPress={() => void save()} loading={busy} disabled={!idList.length} block />
        </View>
      }
    >
      <Note>{chosen.map((u) => u.displayName || u.username).join(', ')}</Note>
      {perms ? <PermissionsEditor value={perms} onChange={setPerms} /> : null}
      <SettingSection title={tr('admin.users.requestQuota')}>
        <SwitchField label={tr('admin.users.changeQuotaToo')} value={applyQuota} onChange={setApplyQuota} />
        {applyQuota ? <SwitchField label={tr('admin.users.customQuota')} hint={tr('admin.users.offTheServerDefaults')} value={quotas !== null} onChange={(v) => setQuotas(v ? settings.data?.requests?.defaultQuotas ?? DEFAULT_QUOTAS : null)} /> : null}
        {applyQuota && quotas ? <QuotaFields value={quotas} onChange={setQuotas} /> : null}
      </SettingSection>
    </AdminPage>
  );
}
