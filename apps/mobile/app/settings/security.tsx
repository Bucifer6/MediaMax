/**
 * Settings → Account security (web Settings → Security): password, profile PIN, two-step sign-in (authenticator
 * app), API keys, how to use Vibe with Subsonic music apps, and Delete my account (the App Store and Google Play
 * require it for apps that let people sign up). Phones have no clipboard module, so secrets are selectable text with
 * a Share button (the system share sheet has Copy).
 */
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Share, View } from 'react-native';
import type { ApiKey, CreatedApiKey, TotpSetup } from '@/api/types';
import { account, groupSecret } from '@/api/account';
import { ApiError } from '@/api/client';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Input } from '@/components/Input';
import { KeyboardAwareScrollView } from '@/components/KeyboardAware';
import { Badge, Panel } from '@/components/Panel';
import { QrCode } from '@/components/QrCode';
import { Screen, ScreenHeader } from '@/components/Screen';
import { useStackBottomSpace } from '@/components/StackSpace';
import { T } from '@/components/Text';
import { useApi, useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { MONO } from '@/theme/mono';
import { formatDate } from '@/utils/format';
import { t as tr } from '@/i18n';

const msg = (e: unknown) => (e instanceof Error && e.message ? e.message : tr('common.couldNotSave'));
const share = (message: string) => void Share.share({ message }).catch(() => undefined);

function ErrorLine({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <T tone="danger" weight="600" accessibilityRole="alert">
      {text}
    </T>
  );
}

function PasswordCard() {
  const t = useTheme();
  const api = useApi();
  const { user, refreshUser } = useSession();
  const [cur, setCur] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  if (!user) return null;
  const save = async () => {
    setError(null);
    setDone(false);
    if (pw !== pw2) return setError(tr('settings.passwordsDontMatch'));
    if (pw.length < 8) return setError(tr('web.invite.atLeast8Characters'));
    setBusy(true);
    try {
      await api.updateMe({ currentPassword: cur || undefined, password: pw });
      setCur('');
      setPw('');
      setPw2('');
      setDone(true);
      await refreshUser();
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title={tr('settings.password')}>
      {user.hasPassword ? <Input label={tr('settings.currentPassword')} value={cur} onChangeText={setCur} secureTextEntry autoComplete="current-password" textContentType="password" /> : null}
      <Input label={tr('settings.newPassword')} value={pw} onChangeText={setPw} secureTextEntry autoComplete="new-password" textContentType="newPassword" />
      <Input label={tr('settings.confirm')} value={pw2} onChangeText={setPw2} secureTextEntry autoComplete="new-password" textContentType="newPassword" onSubmitEditing={save} />
      <ErrorLine text={error} />
      {done ? <T tone="success" weight="600">{tr('settings.passwordChanged')}</T> : null}
      <Button label={tr('settings.changePassword')} onPress={save} loading={busy} disabled={!pw} style={{ marginTop: t.space.xs }} />
    </Panel>
  );
}

function PinCard() {
  const t = useTheme();
  const api = useApi();
  const { user, refreshUser } = useSession();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  if (!user) return null;
  const save = async (value: string) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await api.updateMe({ pin: value });
      setPin('');
      setNote(value ? tr('settings.pinSaved') : tr('settings.pinRemoved'));
      await refreshUser();
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title={tr('settings.profilePin')} badge={<Badge label={user.hasPin ? tr('settings.pinSet') : tr('settings.noPin')} tone={user.hasPin ? 'success' : 'muted'} />} subtitle={tr('settings.a48Digit')}>
      <Input label={tr('settings.newPin')} value={pin} onChangeText={(v) => setPin(v.replace(/\D/g, '').slice(0, 8))} keyboardType="number-pad" secureTextEntry maxLength={8} placeholder="••••" />
      <ErrorLine text={error} />
      {note ? <T tone="success" weight="600">{note}</T> : null}
      <View style={{ flexDirection: 'row', gap: t.space.sm, flexWrap: 'wrap' }}>
        <Button label={tr('settings.savePin')} onPress={() => void save(pin)} loading={busy} disabled={pin.length < 4} />
        {user.hasPin ? <Button label={tr('settings.removePin')} variant="secondary" onPress={() => void save('')} disabled={busy} /> : null}
      </View>
    </Panel>
  );
}

function TwoFactorCard() {
  const t = useTheme();
  const api = useApi();
  const { user, branding, refreshUser } = useSession();
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [code, setCode] = useState('');
  // Turning it on asks for the current password: a session left signed in somewhere can't lock the owner out.
  const [password, setPassword] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [disabling, setDisabling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  if (!user) return null;
  const needsPassword = user.hasPassword && !password;

  const run = async (fn: () => Promise<void>, codeError = false) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(codeError && e instanceof ApiError && /totp_invalid|bad_request/.test(e.code) ? e.message || tr('settings.security.codeNotValid') : msg(e));
      if (codeError) setCode('');
    } finally {
      setBusy(false);
    }
  };
  const start = () =>
    run(async () => {
      setNote(null);
      setSetup(await account(api).totpSetup());
      setCode('');
    });
  const enable = () =>
    run(async () => {
      const r = await account(api).totpEnable(code, user.hasPassword ? password : undefined);
      setCodes(r.recoveryCodes);
      setSetup(null);
      setCode('');
      setPassword('');
      await refreshUser();
    }, true);
  const disable = () =>
    run(async () => {
      await account(api).totpDisable(code.trim());
      setDisabling(false);
      setCode('');
      setNote(tr('settings.security.twoFactorAuthenticationTurned'));
      await refreshUser();
    }, true);

  const codesText = codes ? `${tr('settings.security.codesFileTitle', { server: branding?.serverName || 'Vibe', user: user.username })}\n${tr('settings.security.codesFileOnce')}\n\n${codes.join('\n')}\n` : '';
  const qr = t.isTV ? t.s(240) : 200;

  return (
    <Panel
      title={tr('settings.security.twoFactorAuthentication')}
      badge={<Badge label={user.totpEnabled ? tr('settings.security.on') : tr('player.off')} tone={user.totpEnabled ? 'success' : 'muted'} />}
      subtitle={tr('settings.security.askForACode')}
    >
      {codes ? (
        <View style={{ gap: t.space.sm }}>
          <T weight="700">{tr('settings.security.saveYourRecoveryCodes')}</T>
          <T tone="muted">{tr('settings.security.ifYouLoseYour')}</T>
          <View style={{ padding: t.space.md, borderRadius: t.radius, backgroundColor: t.colors.background, gap: 4 }} accessibilityLabel={tr('settings.security.recoveryCodes')}>
            {codes.map((c) => (
              <T key={c} selectable style={{ fontFamily: MONO }}>
                {c}
              </T>
            ))}
          </View>
          <View style={{ flexDirection: 'row', gap: t.space.sm, flexWrap: 'wrap' }}>
            <Button label={tr('app.security.share')} icon="share-outline" variant="secondary" onPress={() => share(codesText)} />
            <Button label={tr('settings.security.iveSavedThem')} onPress={() => setCodes(null)} />
          </View>
        </View>
      ) : setup ? (
        <View style={{ gap: t.space.sm }}>
          <T>1. {tr('settings.security.scanTheQrCode')}</T>
          <View style={{ alignSelf: 'center', padding: 10, backgroundColor: '#fff', borderRadius: 8 }}>
            <QrCode value={setup.otpauthUrl} size={qr} />
          </View>
          {/* On the phone that holds the authenticator, scanning its own screen is impossible: open the otpauth link. */}
          {!t.isTV ? <Button label={tr('app.security.openInAuthenticator')} icon="open-outline" variant="secondary" onPress={() => void Linking.openURL(setup.otpauthUrl).catch(() => setError(tr('app.security.noAuthenticatorApp')))} /> : null}
          <T>2. {tr('web.securitySettings.cantScanItEnter')}</T>
          <T selectable weight="700" style={{ fontFamily: MONO }}>
            {groupSecret(setup.secret)}
          </T>
          {!t.isTV ? <Button label={tr('app.security.share')} icon="share-outline" variant="ghost" size="sm" onPress={() => share(setup.secret)} /> : null}
          <T>3. {tr('settings.security.enterThe6Digit')}</T>
          <Input label={tr('settings.security.codeFromTheApp')} value={code} onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={6} placeholder="123456" onSubmitEditing={() => code.length === 6 && !needsPassword && void enable()} />
          {user.hasPassword ? <Input label={tr('settings.currentPassword')} value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" textContentType="password" onSubmitEditing={() => code.length === 6 && !needsPassword && void enable()} /> : null}
          <ErrorLine text={error} />
          <View style={{ flexDirection: 'row', gap: t.space.sm, flexWrap: 'wrap' }}>
            <Button label={tr('settings.security.turnOn')} onPress={() => void enable()} loading={busy} disabled={code.length !== 6 || needsPassword} />
            <Button label={tr('player.cancel')} variant="ghost" onPress={() => { setSetup(null); setError(null); setPassword(''); }} />
          </View>
        </View>
      ) : user.totpEnabled ? (
        disabling ? (
          <View style={{ gap: t.space.sm }}>
            <Input label={tr('settings.security.authenticatorOrRecoveryCode')} value={code} onChangeText={setCode} autoComplete="one-time-code" textContentType="oneTimeCode" autoCapitalize="none" autoCorrect={false} placeholder="123456" />
            <T variant="small" tone="muted">{tr('settings.security.confirmItsYouBefore')}</T>
            <ErrorLine text={error} />
            <View style={{ flexDirection: 'row', gap: t.space.sm, flexWrap: 'wrap' }}>
              <Button label={tr('settings.security.turnOffTwoFactor')} variant="danger" onPress={() => void disable()} loading={busy} disabled={!code.trim()} />
              <Button label={tr('player.cancel')} variant="ghost" onPress={() => { setDisabling(false); setError(null); setCode(''); }} />
            </View>
          </View>
        ) : (
          <Button label={tr('settings.security.turnOff')} variant="secondary" onPress={() => { setDisabling(true); setCode(''); setError(null); }} />
        )
      ) : (
        <>
          <ErrorLine text={error} />
          {note ? <T tone="success" weight="600">{note}</T> : null}
          <Button label={tr('settings.security.setUpTwoFactor')} icon="shield-checkmark-outline" onPress={() => void start()} loading={busy} />
        </>
      )}
    </Panel>
  );
}

function ApiKeysCard() {
  const t = useTheme();
  const api = useApi();
  const [keys, setKeys] = useState<ApiKey[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [created, setCreated] = useState<CreatedApiKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setLoadError(null);
    account(api)
      .apiKeys()
      .then(setKeys)
      .catch((e) => setLoadError(msg(e)));
  }, [api]);
  useEffect(load, [load]);

  const create = async () => {
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const k = await account(api).createApiKey(name.trim());
      setCreated(k);
      setName('');
      const { key: _secret, ...meta } = k;
      void _secret;
      setKeys((l) => [meta, ...(l ?? [])]);
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = (k: ApiKey) =>
    Alert.alert(tr('settings.security.deleteNamed', { name: k.name }), tr('settings.security.anythingUsingThisKey'), [
      { text: tr('player.cancel'), style: 'cancel' },
      {
        text: tr('settings.security.deleteKey'),
        style: 'destructive',
        onPress: () =>
          void account(api)
            .deleteApiKey(k.id)
            .then(() => {
              setKeys((l) => (l ?? []).filter((x) => x.id !== k.id));
              if (created?.id === k.id) setCreated(null);
            })
            .catch((e) => setError(msg(e))),
      },
    ]);

  return (
    <Panel title={tr('settings.security.apiKeys')} subtitle={tr('app.security.apiKeysIntro', { header: 'X-Api-Key', param: '?api_key=' })}>
      {created ? (
        <View style={{ gap: t.space.sm, padding: t.space.md, borderRadius: t.radius, backgroundColor: t.alpha(t.colors.warning, 0.12) }} accessibilityLiveRegion="polite">
          <T weight="700">
            {tr('settings.security.copyThisKeyNow')} <T tone="muted">{tr('settings.security.forYourSecurityIt')}</T>
          </T>
          <T selectable style={{ fontFamily: MONO }}>
            {created.key}
          </T>
          <View style={{ flexDirection: 'row', gap: t.space.sm, flexWrap: 'wrap' }}>
            <Button label={tr('app.security.share')} icon="share-outline" variant="secondary" size="sm" onPress={() => share(created.key)} />
            <Button label={tr('common.done')} variant="ghost" size="sm" onPress={() => setCreated(null)} />
          </View>
        </View>
      ) : null}
      <Input label={tr('settings.security.keyName')} value={name} onChangeText={setName} placeholder={tr('settings.security.keyNameEG')} maxLength={80} onSubmitEditing={create} />
      <ErrorLine text={error} />
      <Button label={tr('settings.security.createKey')} icon="add" onPress={() => void create()} loading={busy} disabled={!name.trim()} />
      {loadError && !keys ? (
        <View style={{ gap: t.space.xs }}>
          <ErrorLine text={loadError} />
          <Button label={tr('settings.retry')} variant="ghost" size="sm" onPress={load} />
        </View>
      ) : !keys ? (
        <ActivityIndicator color={t.colors.primary} />
      ) : !keys.length ? (
        <T tone="muted">{tr('settings.security.noApiKeysYet')}</T>
      ) : (
        keys.map((k) => (
          <View key={k.id} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, paddingVertical: t.space.xs, borderTopWidth: 0.5, borderTopColor: t.colors.border }}>
            <Icon name="key-outline" color={t.colors.textMuted} />
            <View style={{ flex: 1 }}>
              <T weight="700" numberOfLines={1}>
                {k.name} <T tone="muted" style={{ fontFamily: MONO }}>{k.prefix}…</T>
              </T>
              <T variant="small" tone="muted" numberOfLines={2}>
                {tr('settings.security.created', { when: formatDate(k.createdAt) })} · {k.lastUsedAt ? tr('settings.security.lastUsed', { when: formatDate(k.lastUsedAt) }) : tr('settings.security.neverUsed')}
              </T>
            </View>
            <Button icon="trash-outline" variant="ghost" size="sm" onPress={() => remove(k)} accessibilityLabel={tr('settings.security.deleteKeyNamed', { name: k.name })} />
          </View>
        ))
      )}
    </Panel>
  );
}

function SubsonicCard() {
  const t = useTheme();
  const { user, server, info } = useSession();
  if (!user) return null;
  const base = (info?.publicUrl || server?.url || '').replace(/\/+$/, '');
  const row = (label: string, value: React.ReactNode) => (
    <View style={{ gap: 2 }}>
      <T variant="caption" tone="muted" style={{ textTransform: 'uppercase' }}>
        {label}
      </T>
      {typeof value === 'string' ? <T selectable>{value}</T> : value}
    </View>
  );
  return (
    <Panel title={tr('settings.security.useVibeWithSubsonic')} subtitle={tr('settings.security.appsSuchAsSymfonium')}>
      {row(tr('settings.security.serverAddress'), base)}
      {row(tr('settings.security.apiPath'), `${base}/rest (${tr('settings.security.mostAppsAddRest')})`)}
      {row(tr('settings.security.username'), user.username)}
      {row(
        tr('settings.password'),
        user.totpEnabled ? tr('app.security.subsonicUseApiKey') : tr('settings.security.yourVibePasswordOr'),
      )}
      <T variant="small" tone="muted" style={{ marginTop: t.space.xs }}>
        {tr('settings.security.ifTheAppOffers')}
      </T>
    </Panel>
  );
}

function DeleteAccountCard() {
  const t = useTheme();
  const api = useApi();
  const { user, branding, signOut } = useSession();
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!user) return null;
  // Accounts signed in through single sign-on have no password: they confirm by typing their username.
  const byPassword = !!user.hasPassword;
  const confirmDelete = () =>
    Alert.alert(tr('settings.deleteAccountSure'), tr('settings.deleteAccountIntro', { server: branding?.serverName || 'Vibe' }), [
      { text: tr('player.cancel'), style: 'cancel' },
      {
        text: tr('settings.deleteAccountButton'),
        style: 'destructive',
        onPress: () => {
          setBusy(true);
          setError(null);
          api
            .deleteMe(byPassword ? { password: secret } : { username: secret.trim() })
            .then(async () => {
              Alert.alert(tr('settings.deleteAccountDone'));
              await signOut();
            })
            .catch((e) => setError(msg(e)))
            .finally(() => setBusy(false));
        },
      },
    ]);
  return (
    <Panel title={tr('settings.deleteAccount')} subtitle={tr('settings.deleteAccountIntro', { server: branding?.serverName || 'Vibe' })}>
      {open ? (
        <View style={{ gap: t.space.sm }}>
          {byPassword ? (
            <Input label={tr('settings.deleteAccountPassword')} value={secret} onChangeText={setSecret} secureTextEntry autoComplete="current-password" textContentType="password" />
          ) : (
            <Input label={tr('settings.deleteAccountUsername')} value={secret} onChangeText={setSecret} autoCapitalize="none" autoCorrect={false} placeholder={user.username} />
          )}
          <ErrorLine text={error} />
          <View style={{ flexDirection: 'row', gap: t.space.sm, flexWrap: 'wrap' }}>
            <Button label={tr('settings.deleteAccountButton')} variant="danger" icon="trash-outline" onPress={confirmDelete} loading={busy} disabled={!secret.trim()} />
            <Button label={tr('player.cancel')} variant="ghost" onPress={() => { setOpen(false); setSecret(''); setError(null); }} />
          </View>
        </View>
      ) : (
        <Button label={tr('settings.deleteAccount')} variant="secondary" icon="trash-outline" onPress={() => setOpen(true)} />
      )}
    </Panel>
  );
}

export default function SecurityScreen() {
  const t = useTheme();
  const bottom = useStackBottomSpace(t.space.xxl);
  const { user, info } = useSession();
  // Profiles of an account sign in through the owner: they have a PIN, not a password, two-factor or keys.
  const profile = !!user?.parentUserId;
  return (
    <Screen>
      <ScreenHeader title={tr('settings.accountSecurity')} subtitle={user ? `@${user.username}` : undefined} />
      {/* Room for the buttons under each field, so they stay above the keyboard too. */}
      <KeyboardAwareScrollView bottomOffset={t.space.xxl * 2} contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottom, alignItems: t.isTV ? 'center' : undefined }}>
        <View style={{ width: '100%', maxWidth: t.isTV ? t.s(820) : 640, alignSelf: 'center' }}>
          {!profile ? <PasswordCard /> : null}
          <PinCard />
          {!profile ? <TwoFactorCard /> : null}
          {!profile ? <ApiKeysCard /> : null}
          {!profile && info?.features.music !== false ? <SubsonicCard /> : null}
          {!profile ? <DeleteAccountCard /> : null}
        </View>
      </KeyboardAwareScrollView>
    </Screen>
  );
}
