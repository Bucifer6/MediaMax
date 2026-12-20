import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';
import type { CreateUserRequest, DjRules, RequestPermissions, RequestQuotas, User } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { invalidate, useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Focusable } from '@/components/Focusable';
import { Img } from '@/components/Img';
import { SettingSection } from '@/components/SettingRow';
import { EmptyState } from '@/components/States';
import { T } from '@/components/Text';
import { DjRestrictionsEditor } from '@/admin/DjRestrictions';
import { ParentalControls, scheduleProblem } from '@/admin/ParentalControls';
import { isDirty } from '@/admin/form';
import { CONTENT_RATINGS, isIptvLibrary } from '@/admin/format';
import { DEFAULT_QUOTAS, DEFAULT_REQUEST_PERMISSIONS, PermissionsEditor, QuotaFields } from '@/admin/RequestAccess';
import { ActionRow, AdminPage, confirmAction, MultiSelectField, notify, NumberField, SelectField, showError, SwitchField, TextField, useDiscardGuard } from '@/admin/ui';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';
import { STORE_BUILD } from '@/storeBuild';

type Form = CreateUserRequest & { disabled?: boolean; requestPermissions: RequestPermissions; requestQuotas: RequestQuotas | null };

type ImagePickerModule = typeof import('expo-image-picker');
function imagePicker(): ImagePickerModule | null {
  if (Platform.isTV || Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-image-picker') as ImagePickerModule;
  } catch {
    return null;
  }
}

function initialForm(u: User | undefined, defaults: RequestPermissions): Form {
  return {
    username: u?.username ?? '',
    displayName: u?.displayName ?? '',
    password: '',
    pin: '',
    isAdmin: u?.isAdmin ?? false,
    maxContentRating: u?.maxContentRating ?? null,
    libraryIds: u?.libraryIds ?? null,
    allowLiveTv: u?.allowLiveTv ?? true,
    allowDownloads: u?.allowDownloads ?? true,
    allowTranscode: u?.allowTranscode ?? true,
    allowDvr: u?.allowDvr ?? false,
    allowExternalSources: u?.allowExternalSources ?? false,
    requestPermissions: u?.requestPermissions ?? defaults,
    requestQuotas: u?.requestQuotas ?? null,
    allowRemote: u?.allowRemote ?? true,
    maxStreams: u?.maxStreams ?? null,
    disabled: u?.disabled ?? false,
    showOnSignIn: u?.showOnSignIn ?? false,
    blockedTags: u?.blockedTags ?? [],
    allowedTags: u?.allowedTags ?? [],
    viewingSchedule: u?.viewingSchedule ?? [],
  };
}

/** Add a user (`new`) or edit one: account, access, permissions, DJ restrictions, requests. Profiles open their own editor. */
export default function AdminUserEdit() {
  const t = useTheme();
  const admin = useAdminApi();
  const { user: me, refreshUser } = useSession();
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === 'new';
  const users = useQuery('admin:users', () => admin.users(), { staleMs: 0 });
  const libs = useQuery('admin:libraries', () => admin.libraries());
  const settings = useQuery('admin:settings', () => admin.settings());
  const initial = users.data?.find((u) => u.id === id);
  const defaults = useMemo(() => {
    const s = settings.data;
    const weekly = s?.requests?.weeklyLimit ?? 0;
    return {
      permissions: { ...DEFAULT_REQUEST_PERMISSIONS, ...(s?.requests?.defaultPermissions ?? {}) },
      quotas: s?.requests?.defaultQuotas ?? { movie: { limit: weekly, days: 7 }, show: { limit: weekly, days: 7 }, music: { limit: weekly, days: 7 }, book: { limit: weekly, days: 7 } },
    };
  }, [settings.data]);
  const [f, setF] = useState<Form | null>(null);
  // The form as it opened, to tell whether anything was changed.
  const [base, setBase] = useState<Form | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [djr, setDjr] = useState<DjRules | null>(null);
  const [djrDirty, setDjrDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  // Deleted (by another admin, or a stale link), before the form opened or while it is open: say so rather than wait
  // for a user who will not come, or keep a form whose Save has no one to update. Only from a list fetched since the
  // screen opened: a cached one may predate a user made elsewhere a moment ago (the query always fetches again,
  // staleMs 0). Not after deleting them here, while the screen closes.
  const usersAtMount = useRef(users.data);
  const removed = useRef(false);
  const notFound = !isNew && !removed.current && !!users.data && users.data !== usersAtMount.current && !initial;

  // A profile (account member) has its own editor.
  useEffect(() => {
    if (initial?.parentUserId) router.replace(`/admin/users/profile/${initial.id}` as never);
  }, [initial]);
  useEffect(() => {
    if (f) return;
    const start = isNew && settings.data ? initialForm(undefined, defaults.permissions) : initial ? initialForm(initial, defaults.permissions) : null;
    if (!start) return;
    setF(start);
    setBase(start);
    if (initial) setAvatarUrl(initial.avatarUrl);
  }, [f, isNew, initial, settings.data, defaults.permissions]);
  useEffect(() => {
    if (!isNew && id) admin.djRestrictions(id).then(setDjr, () => setDjr({}));
  }, [admin, id, isNew]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => (x ? { ...x, [k]: v } : x));
  const pinInvalid = !!f?.pin && f.pin.length < 4;
  const isSelf = initial?.id === me?.id;
  // Not while saving: the save's own Back goes through.
  const leave = useDiscardGuard((isDirty(base, f) || djrDirty) && !busy && !notFound);

  const save = async () => {
    if (!f) return;
    if (pinInvalid) return showError(tr('admin.users.pinMustBe4'));
    const badSchedule = scheduleProblem(f.viewingSchedule ?? []);
    if (badSchedule) return showError(tr(badSchedule));
    setBusy(true);
    try {
      const body: Form = { ...f, displayName: f.displayName || f.username };
      if (!body.password) delete body.password;
      if (!body.pin) delete body.pin;
      // Create or update by the route, not by the list: a user deleted elsewhere meanwhile is not made again.
      const u = isNew ? await admin.createUser(body) : await admin.updateUser(id, body);
      if (!isNew && djr && djrDirty) await admin.setDjRestrictions(id, djr);
      users.setData((d) => ((d ?? []).some((x) => x.id === u.id) ? (d ?? []).map((x) => (x.id === u.id ? u : x)) : [...(d ?? []), u]));
      invalidate('admin:users');
      if (u.id === me?.id) void refreshUser();
      notify(isNew ? tr('admin.users.userCreated') : tr('admin.users.userUpdated'));
      router.back();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };

  const pickAvatar = async () => {
    const picker = imagePicker();
    if (!picker || !initial) return;
    const res = await picker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.85 });
    const asset = res.canceled ? null : res.assets?.[0];
    if (!asset) return;
    setAvatarBusy(true);
    try {
      const type = asset.mimeType ?? 'image/jpeg';
      const u = await admin.uploadUserAvatar(initial.id, { uri: asset.uri, name: asset.fileName ?? `avatar.${type.split('/')[1] ?? 'jpg'}`, type });
      setAvatarUrl(u.avatarUrl);
      invalidate('admin:users');
      if (u.id === me?.id) void refreshUser();
      notify(tr('admin.users.pictureUpdated'));
    } catch (e) {
      showError(e);
    } finally {
      setAvatarBusy(false);
    }
  };
  const removeAvatar = async () => {
    if (!initial) return;
    setAvatarBusy(true);
    try {
      const u = await admin.deleteUserAvatar(initial.id);
      setAvatarUrl(u.avatarUrl);
      invalidate('admin:users');
      notify(tr('admin.users.pictureRemoved'));
    } catch (e) {
      showError(e);
    } finally {
      setAvatarBusy(false);
    }
  };
  const resetTotp = async () => {
    if (!initial) return;
    if (!(await confirmAction(tr('admin.users.resetTwoFactorFor', { displayName: initial.displayName || initial.username }), tr('admin.users.twoFactorAuthenticationIs'), tr('admin.users.resetTwoFactor')))) return;
    try {
      const u = await admin.resetTotp(initial.id);
      users.setData((d) => (d ?? []).map((x) => (x.id === u.id ? u : x)));
      notify(tr('admin.users.twoFactorAuthenticationReset'));
    } catch (e) {
      showError(e);
    }
  };
  const remove = async () => {
    if (!initial) return;
    if (!(await confirmAction(tr('admin.users.deleteDisplayname', { displayName: initial.displayName || initial.username }), tr('admin.users.theirWatchHistoryAnd'), tr('admin.users.deleteUser')))) return;
    try {
      await admin.deleteUser(initial.id);
      removed.current = true;
      invalidate('admin:users');
      leave();
      router.back();
    } catch (e) {
      showError(e);
    }
  };

  const libOptions = (libs.data ?? []).map((l) => ({ value: l.id, label: isIptvLibrary(l.type) && !STORE_BUILD ? `${l.name} (IPTV)` : l.name }));
  const profiles = (users.data ?? []).filter((u) => u.parentUserId === id);
  const title = isNew ? tr('admin.users.addUser') : tr('admin.guideAdmin.edit', { value: initial ? initial.displayName || initial.username : '' });

  return (
    <AdminPage
      title={title}
      loading={!f && !notFound && !users.error && !settings.error}
      error={!f && !notFound ? users.error ?? settings.error : null}
      onRetry={() => void Promise.all([users.refresh(), settings.refresh()])}
      footer={
        notFound ? undefined : <View style={{ paddingHorizontal: t.space.gutter, paddingVertical: t.space.sm, borderTopWidth: 0.5, borderTopColor: t.colors.border }}>
          <Button label={isNew ? tr('admin.users.createUser') : tr('settings.audio.save')} onPress={() => void save()} loading={busy} disabled={!f?.username.trim() || pinInvalid} block />
        </View>
      }
    >
      {notFound ? (
        <EmptyState icon="person-outline" title={tr('app.admin.userNotFound')} action={tr('web.notFound.goBack')} onAction={() => router.back()} />
      ) : f ? (
        <>
          {initial ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, marginBottom: t.space.md }}>
              <Focusable onPress={() => void pickAvatar()} disabled={avatarBusy || !imagePicker()} accessibilityRole="button" accessibilityLabel={tr('app.settings.changeProfilePicture')} style={{ width: 64, height: 64, borderRadius: 32, overflow: 'hidden', backgroundColor: t.colors.primary, alignItems: 'center', justifyContent: 'center' }}>
                {avatarUrl ? <Img path={avatarUrl} width={128} style={{ width: '100%', height: '100%' }} /> : <T variant="title" color={t.colors.primaryText}>{(f.displayName || f.username).slice(0, 1).toUpperCase()}</T>}
                {avatarBusy ? (
                  <View style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.4)' }}>
                    <ActivityIndicator color="#fff" />
                  </View>
                ) : null}
              </Focusable>
              <View style={{ flex: 1, gap: 6 }}>
                <T variant="small" tone="muted">
                  {tr('admin.users.profilePicture')}
                </T>
                <View style={{ flexDirection: 'row', gap: t.space.sm }}>
                  <Button icon="camera-outline" label={tr('app.settings.choosePhoto')} size="sm" variant="secondary" disabled={avatarBusy || !imagePicker()} onPress={() => void pickAvatar()} />
                  {avatarUrl ? <Button icon="trash-outline" size="sm" variant="ghost" accessibilityLabel={tr('app.settings.removePhoto')} disabled={avatarBusy} onPress={() => void removeAvatar()} /> : null}
                </View>
              </View>
            </View>
          ) : null}
          <SettingSection title={tr('settings.account')}>
            <TextField label={tr('settings.security.username')} value={f.username} onChange={(v) => set('username', v)} />
            <TextField label={tr('settings.displayName')} value={f.displayName} onChange={(v) => set('displayName', v)} autoCapitalize="words" />
            <TextField label={initial ? tr('settings.newPassword') : tr('settings.password')} hint={initial ? tr('admin.users.leaveBlankToKeep') : tr('admin.users.optionalForPinOnly')} placeholder={tr('admin.users.atLeast8Characters')} secure value={f.password} onChange={(v) => set('password', v)} />
            <TextField
              label="PIN"
              hint={pinInvalid ? tr('admin.users.pinMustBe4') : initial?.hasPin ? tr('admin.users.pinSetDigitsEnter', { value: initial.pinLength ?? 4 }) : tr('admin.users.48DigitsOptional')}
              error={pinInvalid ? tr('admin.users.pinMustBe4') : undefined}
              keyboardType="number-pad"
              secure
              maxLength={8}
              value={f.pin}
              onChange={(v) => set('pin', v.replace(/\D/g, '').slice(0, 8))}
            />
          </SettingSection>
          <SettingSection title={tr('admin.users.access')}>
            <SelectField
              label={tr('admin.users.maximumContentRating')}
              value={f.maxContentRating ?? null}
              options={[{ value: null, label: tr('admin.users.unrestricted') }, ...CONTENT_RATINGS.map((r) => ({ value: r, label: r }))]}
              onChange={(v) => set('maxContentRating', v)}
            />
            <NumberField label={tr('admin.users.maxSimultaneousStreams')} hint={tr('admin.users.leaveEmptyForUnlimited')} placeholder={tr('admin.users.unlimited')} value={f.maxStreams ?? null} rules={{ min: 1, max: 100, nullable: true }} onChange={(v) => set('maxStreams', v)} />
            <MultiSelectField label={tr('admin.users.libraryAccess')} allLabel={tr('admin.users.allLibrariesIncludingFuture')} options={libOptions} selected={f.libraryIds ?? null} onChange={(v) => set('libraryIds', v)} />
          </SettingSection>
          <SettingSection title={tr('app.admin.permissions')}>
            <SwitchField label={tr('admin.users.administrator')} hint={tr('admin.users.fullAccessToServer')} value={!!f.isAdmin} disabled={isSelf} onChange={(v) => set('isAdmin', v)} />
            <SwitchField label={tr('nav.liveTv')} value={!!f.allowLiveTv} onChange={(v) => set('allowLiveTv', v)} />
            <SwitchField label={tr('admin.users.dvrRecording')} value={!!f.allowDvr} onChange={(v) => set('allowDvr', v)} />
            {!STORE_BUILD ? <SwitchField label={tr('admin.users.externalSources')} hint={tr('admin.users.streamsAndCatalogsFrom')} value={!!f.allowExternalSources} onChange={(v) => set('allowExternalSources', v)} /> : null}
            <SwitchField label={tr('admin.users.allowTranscoding')} hint={tr('admin.users.whenOffOnlyDirect')} value={!!f.allowTranscode} onChange={(v) => set('allowTranscode', v)} />
            <SwitchField label={tr('settings.downloads')} value={!!f.allowDownloads} onChange={(v) => set('allowDownloads', v)} />
            <SwitchField label={tr('admin.users.allowStreamingOutsideThe')} hint={tr('admin.users.whenOffPlaybackOnly')} value={!!f.allowRemote} onChange={(v) => set('allowRemote', v)} />
            <SwitchField label={tr('admin.users.showOnSignIn')} hint={tr('admin.users.listThisUserOn')} value={!!f.showOnSignIn} onChange={(v) => set('showOnSignIn', v)} />
            {initial ? <SwitchField label={tr('admin.users.disabled')} hint={tr('admin.users.blocksSignInAnd')} value={!!f.disabled} disabled={isSelf} onChange={(v) => set('disabled', v)} /> : null}
          </SettingSection>
          {!f.isAdmin ? (
            <ParentalControls
              value={{ blockedTags: f.blockedTags ?? [], allowedTags: f.allowedTags ?? [], viewingSchedule: f.viewingSchedule ?? [] }}
              onChange={(v) => setF((x) => (x ? { ...x, ...v } : x))}
            />
          ) : null}
          {initial && djr ? (
            <DjRestrictionsEditor
              value={djr}
              onChange={(r) => {
                setDjr(r);
                setDjrDirty(true);
              }}
            />
          ) : null}
          <PermissionsEditor value={f.requestPermissions} onChange={(p) => set('requestPermissions', p)} isAdmin={!!f.isAdmin} />
          {!f.isAdmin ? (
            <SettingSection title={tr('admin.users.requestQuota')}>
              <SwitchField
                label={tr('admin.users.customQuota')}
                hint={f.requestQuotas ? undefined : `${tr('admin.users.usesTheServerDefaults')} ${tr('admin.users.moviesDaysSeasonsDays', { value: defaults.quotas.movie.limit || '∞', days: defaults.quotas.movie.days, value2: defaults.quotas.show.limit || '∞', days2: defaults.quotas.show.days })}`}
                value={f.requestQuotas !== null}
                onChange={(v) => set('requestQuotas', v ? f.requestQuotas ?? defaults.quotas ?? DEFAULT_QUOTAS : null)}
              />
              {f.requestQuotas ? <QuotaFields value={f.requestQuotas} onChange={(q) => set('requestQuotas', q)} /> : null}
            </SettingSection>
          ) : null}
          {initial ? (
            <SettingSection title={tr('settings.profiles')}>
              {profiles.map((p) => (
                <ActionRow key={p.id} icon={p.isKids ? 'happy-outline' : 'person-outline'} label={p.displayName} detail={p.isKids ? tr('admin.users.kidsProfile') : tr('settings.profile')} onPress={() => router.push(`/admin/users/profile/${p.id}` as never)} />
              ))}
              <ActionRow icon="add" label={tr('settings.profiles.addProfile')} onPress={() => router.push({ pathname: '/admin/users/profile/new', params: { owner: initial.id } } as never)} />
            </SettingSection>
          ) : null}
          {initial && !isSelf ? (
            <SettingSection>
              {initial.totpEnabled ? <ActionRow icon="shield-outline" label={tr('admin.users.resetTwoFactor')} detail={tr('admin.users.twoFactorAuthenticationIs')} chevron={false} onPress={() => void resetTotp()} /> : null}
              <ActionRow icon="trash-outline" label={tr('admin.users.deleteUser')} destructive chevron={false} onPress={() => void remove()} />
            </SettingSection>
          ) : null}
        </>
      ) : null}
    </AdminPage>
  );
}
