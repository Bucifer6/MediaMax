import { useEffect, useState } from 'react';
import type { ProfileSettings, RequestPermissions, RequestQuotas, ServerSettings } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { invalidate, useQuery } from '@/api/useQuery';
import { SettingSection } from '@/components/SettingRow';
import { isDirty } from '@/admin/form';
import { DEFAULT_QUOTAS, DEFAULT_REQUEST_PERMISSIONS, PermissionsEditor, QuotaFields } from '@/admin/RequestAccess';
import { AdminPage, Note, notify, NumberField, SaveBar, SelectField, showError, SwitchField } from '@/admin/ui';
import { t as tr } from '@/i18n';

const DEFAULT_PROFILE_SETTINGS: ProfileSettings = { enabled: true, maxPerAccount: 6, kidsLiveTv: false, kidsDefaultRating: 'PG', kidsHideUnrated: true, kidsHideExplicit: true };
export const KIDS_RATINGS = (): { value: string; label: string }[] => [
  { value: 'TV-Y', label: tr('web.profiles.tvYAllChildren') },
  { value: 'TV-Y7', label: tr('web.profiles.tvY77') },
  { value: 'G', label: tr('web.profiles.gGeneralAudiences') },
  { value: 'PG', label: tr('web.profiles.pgParentalGuidance') },
  { value: '12A', label: '12A / 12' },
  { value: 'PG-13', label: tr('web.profiles.pg1313') },
  { value: 'TV-14', label: tr('web.profiles.tv1414') },
  { value: '15', label: '15' },
  { value: 'R', label: 'R · 17+' },
  { value: 'TV-MA', label: tr('web.profiles.tvMaMature') },
];

interface Draft {
  permissions: RequestPermissions;
  quotas: RequestQuotas;
  profiles: ProfileSettings;
}

function fromSettings(s: ServerSettings): Draft {
  const weekly = s.requests?.weeklyLimit ?? 0;
  return {
    permissions: { ...DEFAULT_REQUEST_PERMISSIONS, ...(s.requests?.defaultPermissions ?? {}) },
    quotas: s.requests?.defaultQuotas ?? (weekly ? { movie: { limit: weekly, days: 7 }, show: { limit: weekly, days: 7 }, music: { limit: weekly, days: 7 }, book: { limit: weekly, days: 7 } } : DEFAULT_QUOTAS),
    profiles: { ...DEFAULT_PROFILE_SETTINGS, ...(s.profiles ?? {}) },
  };
}

/** Defaults for new users (admin-created, invites, SSO) and the server's account-profile rules. */
export default function AdminUserDefaults() {
  const admin = useAdminApi();
  const q = useQuery('admin:settings', () => admin.settings(), { staleMs: 0 });
  const [orig, setOrig] = useState<Draft | null>(null);
  const [d, setD] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (q.data && !d) {
      const x = fromSettings(q.data);
      setOrig(x);
      setD(x);
    }
  }, [q.data, d]);
  const save = async () => {
    if (!d || !q.data) return;
    setSaving(true);
    try {
      const cur = await admin.settings();
      const s = await admin.saveSettings({ requests: { ...cur.requests, defaultPermissions: d.permissions, defaultQuotas: d.quotas }, profiles: d.profiles });
      q.setData(() => s);
      invalidate('admin:settings');
      setOrig(d);
      notify(tr('admin.users.defaultPermissionsSaved'));
    } catch (e) {
      showError(e);
    } finally {
      setSaving(false);
    }
  };
  const setP = (p: Partial<ProfileSettings>) => setD((x) => (x ? { ...x, profiles: { ...x.profiles, ...p } } : x));
  return (
    <AdminPage
      title={tr('admin.users.defaultPermissionsForNew')}
      loading={!d && !q.error}
      error={!d ? q.error : null}
      onRetry={() => void q.refresh()}
      footer={<SaveBar dirty={isDirty(orig, d)} saving={saving} onSave={() => void save()} onDiscard={() => setD(orig)} />}
    >
      {d ? (
        <>
          <Note>{tr('admin.users.appliedToUsersCreated')}</Note>
          <PermissionsEditor value={d.permissions} onChange={(permissions) => setD({ ...d, permissions })} />
          <SettingSection title={tr('admin.users.defaultRequestQuota')}>
            <QuotaFields value={d.quotas} onChange={(quotas) => setD({ ...d, quotas })} />
          </SettingSection>
          <Note>{tr('admin.users.profilesLetEveryoneIn')}</Note>
          <SettingSection title={tr('admin.users.accountProfiles')}>
            <SwitchField label={tr('admin.users.allowProfiles')} hint={tr('admin.users.accountOwnersCanAdd')} value={d.profiles.enabled} onChange={(v) => setP({ enabled: v })} />
            <NumberField label={tr('admin.users.profilesPerAccount')} hint={tr('admin.users.includingTheOwnersOwn')} value={d.profiles.maxPerAccount} rules={{ min: 1, max: 20 }} onChange={(v) => setP({ maxPerAccount: v ?? 6 })} />
            <SelectField label={tr('admin.users.defaultRatingLimitFor')} value={d.profiles.kidsDefaultRating} options={KIDS_RATINGS()} onChange={(v) => setP({ kidsDefaultRating: v })} />
            <SwitchField label={tr('admin.users.newKidsProfilesHide')} value={d.profiles.kidsHideUnrated} onChange={(v) => setP({ kidsHideUnrated: v })} />
            <SwitchField label={tr('profiles.kidsSkipExplicit')} value={d.profiles.kidsHideExplicit !== false} onChange={(v) => setP({ kidsHideExplicit: v })} />
            <SwitchField label={tr('admin.users.kidsProfilesCanWatch')} hint={tr('admin.users.channelsHaveNoAge')} value={d.profiles.kidsLiveTv} onChange={(v) => setP({ kidsLiveTv: v })} />
          </SettingSection>
        </>
      ) : null}
    </AdminPage>
  );
}
