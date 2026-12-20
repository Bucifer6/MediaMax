import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { CreateProfileRequest, Profile } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { invalidate, useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { SettingSection } from '@/components/SettingRow';
import { isDirty } from '@/admin/form';
import { DEFAULT_QUOTAS, DEFAULT_REQUEST_PERMISSIONS, PermissionsEditor, QuotaFields } from '@/admin/RequestAccess';
import { ActionRow, AdminPage, confirmAction, MultiSelectField, Note, notify, SelectField, showError, SwitchField, TextField, useDiscardGuard } from '@/admin/ui';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';
import { KIDS_RATINGS } from '../defaults';
import { ParentalControls, scheduleProblem } from '@/admin/ParentalControls';

type Form = Required<Pick<CreateProfileRequest, 'displayName' | 'isKids' | 'hideUnrated' | 'hideExplicit' | 'allowLiveTv' | 'allowDownloads' | 'blockedTags' | 'allowedTags' | 'viewingSchedule'>> & Pick<CreateProfileRequest, 'pin' | 'maxContentRating' | 'libraryIds' | 'requestPermissions' | 'requestQuotas'>;

const fromProfile = (p?: Profile): Form => ({
  displayName: p?.displayName ?? '',
  isKids: p?.isKids ?? false,
  pin: '',
  maxContentRating: p?.maxContentRating ?? null,
  hideUnrated: p?.hideUnrated ?? false,
  hideExplicit: p?.hideExplicit ?? false,
  libraryIds: p?.libraryIds ?? null,
  allowLiveTv: p?.allowLiveTv ?? true,
  allowDownloads: p?.allowDownloads ?? true,
  requestPermissions: p?.requestPermissions ?? null,
  requestQuotas: p?.requestQuotas ?? null,
  blockedTags: p?.blockedTags ?? [],
  allowedTags: p?.allowedTags ?? [],
  viewingSchedule: p?.viewingSchedule ?? [],
});

/** An account profile, edited by an administrator (or added to an account: `new?owner=`). */
export default function AdminProfileEdit() {
  const t = useTheme();
  const admin = useAdminApi();
  const { id, owner } = useLocalSearchParams<{ id: string; owner?: string }>();
  const isNew = id === 'new';
  const q = useQuery(isNew ? null : `admin:profile:${id}`, () => admin.profile(id!), { staleMs: 0 });
  const libs = useQuery('admin:libraries', () => admin.libraries());
  // The form as it opened, to tell whether anything was changed.
  const [base, setBase] = useState<Form | null>(() => (isNew ? fromProfile() : null));
  const [f, setF] = useState<Form | null>(base);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (f || !q.data) return;
    const start = fromProfile(q.data);
    setF(start);
    setBase(start);
  }, [f, q.data]);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => (x ? { ...x, [k]: v } : x));
  const pinInvalid = !!f?.pin && f.pin.length < 4;
  // Not while saving: the save's own Back goes through.
  const leave = useDiscardGuard(isDirty(base, f) && !busy);

  const save = async () => {
    if (!f) return;
    const badSchedule = scheduleProblem(f.viewingSchedule);
    if (badSchedule) return showError(tr(badSchedule));
    setBusy(true);
    try {
      const body: CreateProfileRequest = { ...f, displayName: f.displayName.trim() };
      if (!body.pin) delete body.pin;
      if (isNew) await admin.createProfile(owner!, body);
      else await admin.updateProfile(id!, body);
      invalidate('admin:users');
      invalidate('admin:profile');
      router.back();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!q.data) return;
    if (!(await confirmAction(tr('app.admin.deleteProfileName', { name: q.data.displayName }), undefined, tr('item.delete')))) return;
    try {
      await admin.deleteProfile(q.data.id);
      invalidate('admin:users');
      notify(tr('app.admin.profileDeleted'));
      leave();
      router.back();
    } catch (e) {
      showError(e);
    }
  };
  return (
    <AdminPage
      title={isNew ? tr('settings.profiles.addProfile') : tr('admin.guideAdmin.edit', { value: q.data?.displayName ?? '' })}
      subtitle={q.data ? q.data.ownerName : undefined}
      loading={!f && !q.error}
      error={!f ? q.error : null}
      onRetry={() => void q.refresh()}
      footer={
        <View style={{ paddingHorizontal: t.space.gutter, paddingVertical: t.space.sm, borderTopWidth: 0.5, borderTopColor: t.colors.border }}>
          <Button label={isNew ? tr('settings.profiles.addProfile') : tr('settings.audio.save')} onPress={() => void save()} loading={busy} disabled={!f?.displayName.trim() || pinInvalid || (isNew && !owner)} block />
        </View>
      }
    >
      {f ? (
        <>
          <SettingSection>
            <TextField label={tr('settings.profiles.name')} value={f.displayName} onChange={(v) => set('displayName', v)} autoCapitalize="words" />
            <SwitchField label={tr('admin.users.kidsProfile')} value={f.isKids} onChange={(v) => setF((x) => (x ? { ...x, isKids: v, hideExplicit: v ? true : x.hideExplicit } : x))} />
            <TextField label="PIN" hint={pinInvalid ? undefined : q.data?.hasPin ? tr('admin.users.pinSetDigitsEnter', { value: q.data.pinLength ?? 4 }) : tr('admin.users.48DigitsOptional')} error={pinInvalid ? tr('admin.users.pinMustBe4') : undefined} keyboardType="number-pad" secure maxLength={8} value={f.pin ?? ''} onChange={(v) => set('pin', v.replace(/\D/g, '').slice(0, 8))} />
          </SettingSection>
          <SettingSection title={tr('admin.users.access')}>
            <SelectField label={tr('admin.users.maximumContentRating')} value={f.maxContentRating ?? null} options={[{ value: null, label: tr('admin.users.unrestricted') }, ...KIDS_RATINGS()]} onChange={(v) => set('maxContentRating', v)} />
            <SwitchField label={tr('admin.users.newKidsProfilesHide')} value={f.hideUnrated} onChange={(v) => set('hideUnrated', v)} />
            <SwitchField label={tr('profiles.skipExplicit')} hint={tr('profiles.skipExplicitHint')} value={f.hideExplicit} onChange={(v) => set('hideExplicit', v)} />
            <MultiSelectField label={tr('admin.users.libraryAccess')} allLabel={tr('admin.serverImport.allLibraries')} options={(libs.data ?? []).map((l) => ({ value: l.id, label: l.name }))} selected={f.libraryIds ?? null} onChange={(v) => set('libraryIds', v)} />
            <SwitchField label={tr('nav.liveTv')} value={f.allowLiveTv} onChange={(v) => set('allowLiveTv', v)} />
            <SwitchField label={tr('settings.downloads')} value={f.allowDownloads} onChange={(v) => set('allowDownloads', v)} />
          </SettingSection>
          <ParentalControls value={f} onChange={(v) => setF((x) => (x ? { ...x, ...v } : x))} />
          <SettingSection title={tr('admin.branding.requests')}>
            <SwitchField label={tr('app.admin.ownRequestPermissions')} hint={f.requestPermissions ? undefined : tr('app.admin.inheritsOwnerPermissions')} value={f.requestPermissions !== null} onChange={(v) => set('requestPermissions', v ? DEFAULT_REQUEST_PERMISSIONS : null)} />
            <SwitchField label={tr('admin.users.ownQuota')} value={f.requestQuotas !== null} onChange={(v) => set('requestQuotas', v ? DEFAULT_QUOTAS : null)} />
            {f.requestQuotas ? <QuotaFields value={f.requestQuotas} onChange={(v) => set('requestQuotas', v)} /> : null}
          </SettingSection>
          {f.requestPermissions ? <PermissionsEditor value={{ ...DEFAULT_REQUEST_PERMISSIONS, ...f.requestPermissions }} onChange={(p) => set('requestPermissions', p)} /> : null}
          {!isNew ? (
            <SettingSection>
              <ActionRow icon="trash-outline" label={tr('item.delete')} destructive chevron={false} onPress={() => void remove()} />
            </SettingSection>
          ) : null}
          {isNew && !owner ? <Note tone="danger">{tr('web.subtitleSearch.somethingWentWrong')}</Note> : null}
        </>
      ) : null}
    </AdminPage>
  );
}
