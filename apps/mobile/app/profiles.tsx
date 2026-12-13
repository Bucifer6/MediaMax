/**
 * "Who's watching?" — shown after signing in to an account that has profiles, and from Settings → Switch profile.
 * Large focusable tiles for the TV remote; PIN-protected profiles ask for their PIN, and a kids profile leaving for a
 * grown-up profile with no PIN asks for the account owner's password. Same API as the web app.
 * The account owner can add profiles here and, with "Manage profiles", edit or delete them (app/profile-edit.tsx).
 */
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError, signInErrorText } from '@/api/client';
import type { AccountProfile } from '@/api/types';
import { Button } from '@/components/Button';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Img } from '@/components/Img';
import { Input } from '@/components/Input';
import { PinPad } from '@/components/PinPad';
import { T } from '@/components/Text';
import { useSession } from '@/state/session';
import { bestOn, useTheme } from '@/theme';
import { useBackHandler } from '@/tv';
import { t as tr } from '@/i18n';

/** "Add profile": a tile like the others with a plus. */
function AddTile({ size, onPress }: { size: number; onPress: () => void }) {
  const t = useTheme();
  return (
    <Focusable onPress={onPress} ring={false} focusScale={t.isTV ? 1.12 : 1} style={{ alignItems: 'center', gap: t.space.sm, width: size + 24 }} accessibilityLabel={tr('settings.profiles.addProfile')}>
      {({ focused }) => (
        <>
          <View style={{ borderRadius: size * 0.3, borderWidth: t.s(4), borderColor: focused ? t.colors.primary : 'transparent', padding: 2 }}>
            <View style={{ width: size, height: size, borderRadius: size * 0.24, borderWidth: 2, borderStyle: 'dashed', borderColor: t.colors.border, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="add" size={size * 0.4} color={t.colors.textMuted} />
            </View>
          </View>
          <T weight={focused ? '800' : '600'} tone={focused ? 'default' : 'muted'} center>{tr('settings.profiles.addProfile')}</T>
        </>
      )}
    </Focusable>
  );
}

function ProfileTile({ p, size, focusFirst, busy, editing, onPress }: { p: AccountProfile; size: number; focusFirst: boolean; busy: boolean; editing?: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Focusable onPress={onPress} hasTVPreferredFocus={focusFirst} ring={false} focusScale={t.isTV ? 1.12 : 1} style={{ alignItems: 'center', gap: t.space.sm, width: size + 24 }}
      accessibilityLabel={`${p.displayName}${p.isKids ? tr('app.profiles.kids') : ''}${p.hasPin ? tr('web.profilePicker.pinProtected2') : ''}`}>
      {({ focused }) => (
        <>
          <View style={{ borderRadius: size * 0.3, borderWidth: t.s(4), borderColor: focused ? t.colors.primary : 'transparent', padding: 2 }}>
            <View style={{ width: size, height: size, borderRadius: size * 0.24, overflow: 'hidden', backgroundColor: p.color ?? t.colors.surface, alignItems: 'center', justifyContent: 'center' }}>
              {p.avatarUrl ? (
                <Img path={p.avatarUrl} width={size} style={{ width: '100%', height: '100%' }} />
              ) : (
                <T variant="title" color="#fff" style={{ fontSize: size * 0.42, lineHeight: size * 0.5 }}>{p.displayName.slice(0, 1).toUpperCase()}</T>
              )}
            </View>
            {busy ? (
              <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>
                <ActivityIndicator color="#fff" />
              </View>
            ) : null}
            {editing ? (
              <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: size * 0.24 }}>
                <Icon name="pencil" size={size * 0.3} color="#fff" />
              </View>
            ) : null}
            {p.hasPin && !p.current ? (
              <View style={{ position: 'absolute', top: 4, right: 4, backgroundColor: t.colors.surface, borderRadius: 999, padding: 4 }}>
                <Icon name="lock-closed" size={t.isTV ? t.s(16) : 12} color={t.colors.textMuted} />
              </View>
            ) : null}
            {p.isKids ? (
              <View style={{ position: 'absolute', bottom: -6, alignSelf: 'center', backgroundColor: t.colors.warning, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 2 }}>
                <T variant="caption" color={bestOn(t.colors.warning)} weight="800">{tr('app.profiles.kidsBadge')}</T>
              </View>
            ) : null}
          </View>
          <T weight={focused || p.current ? '800' : '600'} tone={focused ? 'default' : 'muted'} numberOfLines={1} center>
            {p.displayName}
          </T>
        </>
      )}
    </Focusable>
  );
}

export default function ProfilesScreen() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { api, user, completeProfilePick, signOut } = useSession();
  const [list, setList] = useState<AccountProfile[] | null>(null);
  const [pinFor, setPinFor] = useState<AccountProfile | null>(null);
  const [pin, setPin] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pwFor, setPwFor] = useState<AccountProfile | null>(null);
  const [pw, setPw] = useState('');
  const back = () => { setPinFor(null); setPwFor(null); setPin(''); setPw(''); setError(null); };
  const [managing, setManaging] = useState(false);
  const [canAdd, setCanAdd] = useState(false);

  const [loadFailed, setLoadFailed] = useState(false);
  const loadProfiles = useCallback(() => {
    if (!api) return;
    setLoadFailed(false);
    setError(null);
    api.accountProfiles().then(setList).catch((e) => {
      setLoadFailed(true);
      setError(e instanceof Error ? e.message : tr('app.profiles.couldNotLoadProfiles'));
    });
  }, [api]);
  // Reloaded whenever the screen shows again (after adding or editing a profile).
  useFocusEffect(loadProfiles);
  // Only the account owner manages profiles, while the server allows them and there is room for another.
  const isOwner = !!list?.find((p) => p.current)?.isOwner;
  useEffect(() => {
    if (!api || !isOwner) return setCanAdd(false);
    api.profileSettings().then((s) => setCanAdd(s.enabled && (list?.length ?? 0) < s.maxPerAccount)).catch(() => setCanAdd(false));
  }, [api, isOwner, list?.length]);

  // Only while there is somewhere to go back to: otherwise tvOS Menu (and Android Back) keep their system behaviour
  // on the first screen, leaving the app.
  const inProfile = !!list?.some((p) => p.current);
  useBackHandler(() => {
    if (managing) {
      setManaging(false);
      return true;
    }
    if (pinFor || pwFor) {
      back();
      return true;
    }
    // Opened from Settings (already in a profile): Back returns to the app instead of closing it.
    if (inProfile) {
      void completeProfilePick();
      return true;
    }
    return false;
  }, managing || !!pinFor || !!pwFor || inProfile);

  const enter = async (p: AccountProfile, pinValue?: string, password?: string) => {
    if (!api) return;
    setError(null);
    if (p.current) return completeProfilePick();
    if (p.hasPin && !pinValue) {
      setPin('');
      return setPinFor(p);
    }
    setBusyId(p.id);
    try {
      const auth = await api.switchProfile(p.id, pinValue, password);
      setPinFor(null);
      setPwFor(null);
      await completeProfilePick(auth);
    } catch (e) {
      setPin('');
      setPw('');
      if (e instanceof ApiError && e.code === 'pin_required') setPinFor(p);
      else if (e instanceof ApiError && e.code === 'password_required') setPwFor(p);
      // Wrong PIN or password and lockouts by code, in the interface language; any other 401 still reads as a wrong PIN.
      else setError(signInErrorText(e) ?? (e instanceof ApiError ? (e.status === 401 ? tr('web.login.incorrectPin') : e.message) : tr('app.profiles.couldNotSwitchProfile')));
    } finally {
      setBusyId(null);
    }
  };

  const size = t.isTV ? t.s(170) : t.wide ? 128 : 104;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.colors.background }} contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: t.space.lg, paddingTop: insets.top + t.space.lg, paddingBottom: insets.bottom + t.space.lg, gap: t.space.lg }}>
      {!list && !error ? (
        <ActivityIndicator color={t.colors.primary} size="large" />
      ) : !list && loadFailed ? (
        <View style={{ alignItems: 'center', gap: t.space.md }}>
          <T variant="heading" center>{tr('app.profiles.couldNotLoadProfiles')}</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm, justifyContent: 'center' }}>
            <Button label={tr('settings.retry')} icon="refresh" onPress={loadProfiles} hasTVPreferredFocus />
            <Button label={tr('settings.signOut')} variant="ghost" icon="log-out-outline" onPress={() => void signOut()} />
          </View>
        </View>
      ) : pinFor ? (
        <View style={{ alignItems: 'center', gap: t.space.lg }}>
          <T variant="heading" center>{pinFor.isOwner && user?.isKids ? tr('app.profiles.enterSPinTo', { displayName: pinFor.displayName }) : tr('app.profiles.enterThePinFor', { displayName: pinFor.displayName })}</T>
          <PinPad value={pin} onChange={setPin} length={pinFor.pinLength ?? 4} onComplete={(v) => void enter(pinFor, v)} error={!!error} />
          {busyId ? <ActivityIndicator color={t.colors.primary} /> : null}
          <Button label={tr('player.back')} variant="ghost" icon="arrow-back" onPress={back} />
        </View>
      ) : pwFor ? (
        <View style={{ alignItems: 'center', gap: t.space.lg, width: '100%', maxWidth: t.isTV ? t.s(560) : 420 }}>
          <T variant="heading" center>{tr('web.profilePicker.enterTheOwnerPassword')}</T>
          <View style={{ width: '100%' }}>
            <Input label={tr('settings.password')} value={pw} onChangeText={setPw} secureTextEntry autoComplete="off" returnKeyType="go" onSubmitEditing={() => pw && void enter(pwFor, undefined, pw)} icon="lock-closed-outline" autoFocus />
          </View>
          <Button label={tr('item.continue')} onPress={() => void enter(pwFor, undefined, pw)} loading={!!busyId} disabled={!pw} block size="lg" />
          <Button label={tr('player.back')} variant="ghost" icon="arrow-back" onPress={back} />
        </View>
      ) : (
        <>
          <T variant="title" center>{managing ? tr('web.profilePicker.manageProfiles') : tr('web.login.whosWatching')}</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: t.isTV ? t.s(40) : 18, maxWidth: t.isTV ? t.s(1400) : 640 }}>
            {(list ?? []).map((p, i) => (
              <ProfileTile
                key={p.id}
                p={p}
                size={size}
                focusFirst={list!.some((x) => x.current) ? p.current : i === 0}
                busy={busyId === p.id}
                editing={managing && !p.isOwner}
                onPress={() => (managing ? (p.isOwner ? undefined : router.push(`/profile-edit?id=${encodeURIComponent(p.id)}` as never)) : void enter(p))}
              />
            ))}
            {canAdd && !managing ? <AddTile size={size} onPress={() => router.push('/profile-edit' as never)} /> : null}
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm, justifyContent: 'center' }}>
            {managing || (isOwner && (list?.length ?? 0) > 1) ? (
              <Button label={managing ? tr('common.done') : tr('web.profilePicker.manageProfiles')} variant="secondary" icon={managing ? 'checkmark' : 'pencil'} onPress={() => setManaging((m) => !m)} />
            ) : null}
            <Button label={tr('settings.signOut')} variant="ghost" icon="log-out-outline" onPress={() => void signOut()} />
          </View>
        </>
      )}
      {error ? <T tone="danger" center>{error}</T> : null}
    </ScrollView>
  );
}
