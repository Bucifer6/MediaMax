import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import type { RequestPermissions, RequestQuotas } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { invalidate, useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { SettingSection } from '@/components/SettingRow';
import { permissionsPatch, sharedPermissions } from '@/admin/bulkPermissions';
import { DEFAULT_QUOTAS, DEFAULT_REQUEST_PERMISSIONS, PermissionsEditor, QuotaFields } from '@/admin/RequestAccess';
import { AdminPage, confirmAction, Note, notify, showError, SwitchField, useDiscardGuard } from '@/admin/ui';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

/** Change request permissions (and optionally the quota) of the selected users: only what is changed here is applied. */
export default function AdminUsersBulk() {
  const t = useTheme();
  const admin = useAdminApi();
  const { ids } = useLocalSearchParams<{ ids?: string }>();
  const idList = useMemo(() => (ids ?? '').split(',').filter(Boolean), [ids]);
  const users = useQuery('admin:users', () => admin.users());
  const settings = useQuery('admin:settings', () => admin.settings());
  const chosen = (users.data ?? []).filter((u) => idList.includes(u.id));
  // Where the editor started (what the users share) and where it is now; keys they differ on are unset in both.
  const [start, setStart] = useState<Partial<RequestPermissions> | null>(null);
  const [perms, setPerms] = useState<Partial<RequestPermissions> | null>(null);
  const [applyQuota, setApplyQuota] = useState(false);
  const [quotas, setQuotas] = useState<RequestQuotas | null>(null);
  const [busy, setBusy] = useState(false);
  // A user without permissions of their own has the server defaults, so those are needed too (unless they fail to load).
  const settingsReady = !!settings.data || !!settings.error;
  useEffect(() => {
    if (start || !users.data || !settingsReady) return;
    const defaults = { ...DEFAULT_REQUEST_PERMISSIONS, ...(settings.data?.requests?.defaultPermissions ?? {}) };
    const shared = sharedPermissions(chosen.map((u) => u.requestPermissions ?? defaults));
    setStart(shared);
    setPerms(shared);
  }, [start, users.data, settingsReady, chosen, settings.data]);
  const patch = start && perms ? permissionsPatch(start, perms) : {};
  const changed = Object.keys(patch).length > 0 || applyQuota;
  // Not while applying: its own Back goes through.
  useDiscardGuard(changed && !busy);
  const mixed = !!start && chosen.length > 1 && Object.keys(DEFAULT_REQUEST_PERMISSIONS).some((k) => !(k in start));
  const save = async () => {
    if (!changed) return;
    if (!(await confirmAction(tr('app.admin.bulkApplyTitle', { count: idList.length }), tr('app.admin.bulkApplyMessage'), tr('admin.users.applyToAll'), false))) return;
    setBusy(true);
    try {
      const out = await admin.bulkUsers({ userIds: idList, ...(Object.keys(patch).length ? { requestPermissions: patch } : {}), ...(applyQuota ? { requestQuotas: quotas } : {}) });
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
          <Button label={tr('admin.users.applyToAll')} onPress={() => void save()} loading={busy} disabled={!idList.length || !changed} block />
        </View>
      }
    >
      <Note>{chosen.map((u) => u.displayName || u.username).join(', ')}</Note>
      {mixed ? <Note>{tr('app.admin.bulkMixed')}</Note> : null}
      {/* Keys the users differ on are unset: no level is chosen and the switch shows off until the admin sets it. */}
      {perms ? <PermissionsEditor value={perms as RequestPermissions} onChange={setPerms} /> : null}
      <SettingSection title={tr('admin.users.requestQuota')}>
        <SwitchField label={tr('admin.users.changeQuotaToo')} value={applyQuota} onChange={setApplyQuota} />
        {applyQuota ? <SwitchField label={tr('admin.users.customQuota')} hint={tr('admin.users.offTheServerDefaults')} value={quotas !== null} onChange={(v) => setQuotas(v ? settings.data?.requests?.defaultQuotas ?? DEFAULT_QUOTAS : null)} /> : null}
        {applyQuota && quotas ? <QuotaFields value={quotas} onChange={setQuotas} /> : null}
      </SettingSection>
    </AdminPage>
  );
}
