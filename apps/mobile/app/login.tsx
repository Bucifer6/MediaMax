import * as Crypto from 'expo-crypto';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { KeyboardAwareScrollView } from '@/components/KeyboardAware';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError, signInErrorText } from '@/api/client';
import type { AuthResponse, LinkCodeResponse, PublicProfile } from '@/api/types';
import { Button } from '@/components/Button';
import { BrandWordmark } from '@/components/BrandWordmark';
import { Chip } from '@/components/Chip';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Img } from '@/components/Img';
import { Input, type TextInputRef } from '@/components/Input';
import { PinPad } from '@/components/PinPad';
import { T } from '@/components/Text';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { FullBleed } from '@/components/Screen';
import { useBackHandler } from '@/tv';
import { webBrowser } from '@/utils/browser';
import { mark, markedParts } from '@/utils/richText';
import { base64Url, parseRedirectFragment, pkceVerifier } from '@/api/pkce';
import { t as tr } from '@/i18n';

// kinora:// is the app's primary scheme (mediamax:// stays registered for links from older servers).
const OIDC_REDIRECT = 'kinora://oidc';

/** PKCE pair for an app sign-in (see src/api/pkce.ts): 64-character verifier, its SHA-256 in base64url. */
async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = pkceVerifier(Crypto.getRandomBytes(64));
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, { encoding: Crypto.CryptoEncoding.BASE64 });
  return { verifier, challenge: base64Url(digest) };
}

type Mode = 'profiles' | 'pin' | 'password' | 'link';

const isTotpRequired = (e: unknown) => e instanceof ApiError && e.status === 401 && e.code === 'totp_required';

/**
 * Into the app. dismissTo, not replace: when this screen shows over the app (the auth guard put it in place of the
 * screen on top when the session ended, or Switch server opened it), this goes back to the tabs still under it instead
 * of stacking a second tabs navigator over them. With none under it, this screen is replaced.
 */
const enterApp = () => router.dismissTo('/(tabs)');

export default function LoginScreen() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { api, branding, info, server, features, completeLogin, lockServer, error: sessionError, retry } = useSession();
  const [profiles, setProfiles] = useState<PublicProfile[] | null>(null);
  const [mode, setMode] = useState<Mode | null>(null);
  const [selected, setSelected] = useState<PublicProfile | null>(null);
  const [pin, setPin] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const passwordRef = useRef<TextInputRef>(null);
  /** Set when the server asks for a second factor: resends the same sign-in with the code. */
  const [totp, setTotp] = useState<{ retry: (code: string) => Promise<AuthResponse> } | null>(null);

  // Load profiles and choose the default mode (link code on TV).
  useEffect(() => {
    if (!api) return;
    let alive = true;
    (async () => {
      let list: PublicProfile[] = [];
      if (features.profilePicker) {
        try {
          list = await api.profiles();
        } catch {
          list = [];
        }
      }
      if (!alive) return;
      setProfiles(list);
      setMode((m) => m ?? (t.isTV && features.linkCodes ? 'link' : list.length ? 'profiles' : 'password'));
    })();
    return () => {
      alive = false;
    };
  }, [api, features.profilePicker, features.linkCodes, t.isTV]);

  // Wrong password / PIN and lockouts by code, in the interface language (server messages stay English).
  const fail = (e: unknown) =>
    setError(signInErrorText(e) ?? (e instanceof ApiError ? (e.status === 401 ? tr('app.login.incorrectDetailsTryAgain') : e.message) : tr('app.login.couldNotSignIn')));

  const enterProfile = async (p: PublicProfile, pinValue?: string) => {
    if (!api) return;
    setBusy(true);
    setError(null);
    try {
      const auth = await api.profileLogin(p.id, pinValue);
      await completeLogin(auth);
      enterApp();
    } catch (e) {
      if (isTotpRequired(e)) setTotp({ retry: (code) => api.profileLogin(p.id, pinValue, code) });
      else fail(e);
      setPin('');
    } finally {
      setBusy(false);
    }
  };

  const chooseProfile = (p: PublicProfile) => {
    setSelected(p);
    setError(null);
    setPin('');
    if (p.requiresPassword) {
      setUsername(p.username ?? p.displayName);
      setMode('password');
    } else if (p.hasPin) setMode('pin');
    else void enterProfile(p);
  };

  const signIn = async () => {
    if (!api || !username || !password) return;
    setBusy(true);
    setError(null);
    try {
      const auth = await api.login(username.trim(), password);
      await completeLogin(auth);
      enterApp();
    } catch (e) {
      const u = username.trim();
      const pw = password;
      if (isTotpRequired(e)) setTotp({ retry: (code) => api.login(u, pw, code) });
      else fail(e);
    } finally {
      setBusy(false);
    }
  };

  // Single sign-on (phones only: TV has no browser, it keeps link codes).
  const oidc = !t.isTV && info?.oidc?.enabled && webBrowser() ? info.oidc : null;
  const signInSso = async () => {
    const wb = webBrowser();
    if (!api || !wb) return;
    setBusy(true);
    setError(null);
    try {
      const { verifier, challenge } = await pkcePair();
      const res = await wb.openAuthSessionAsync(api.oidcStartUrl(OIDC_REDIRECT, challenge), OIDC_REDIRECT);
      if (res.type !== 'success') return; // cancelled / dismissed
      const frag = parseRedirectFragment(res.url);
      if (frag.error) throw new Error(frag.error);
      if (!frag.code) throw new Error(tr('app.login.noSessionReturned'));
      await completeLogin(await api.oidcExchange(frag.code, verifier));
      enterApp();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : tr('app.login.singleSignOnFailed'));
    } finally {
      setBusy(false);
    }
  };

  const cancelTotp = () => {
    setTotp(null);
    setPassword('');
    setPin('');
    setError(null);
  };

  // Back on the remote steps back through the modes.
  useBackHandler(() => {
    if (totp) {
      cancelTotp();
      return true;
    }
    if (mode === 'pin' || (mode === 'password' && selected)) {
      setMode('profiles');
      setSelected(null);
      return true;
    }
    return false;
  }, !!totp || mode === 'pin' || (mode === 'password' && !!selected));

  const logo = branding?.logoWideUrl ?? branding?.logoUrl;
  const panelWidth = t.isTV ? t.s(760) : Math.min(t.width - 32, 480);
  const serverName = branding?.serverName ?? info?.name ?? server?.name ?? 'Vibe';

  const modes: { key: Mode; label: string; icon: React.ComponentProps<typeof Chip>['icon'] }[] = [];
  if (profiles?.length) modes.push({ key: 'profiles', label: tr('settings.profiles'), icon: 'people-outline' });
  modes.push({ key: 'password', label: tr('settings.password'), icon: 'key-outline' });
  if (features.linkCodes) modes.push({ key: 'link', label: t.isTV ? tr('app.login.useYourPhone') : tr('settings.linkDevice.linkCode'), icon: 'phone-portrait-outline' });

  return (
    <View style={{ flex: 1, backgroundColor: t.colors.background }}>
      {/* Background artwork and gradients extend under the side safe areas; the form stays inside them. */}
      <FullBleed>
        {branding?.loginBackgroundUrl ? <Img path={branding.loginBackgroundUrl} width={t.width} style={{ position: 'absolute', width: '100%', height: '100%' }} priority="high" /> : null}
        <LinearGradient
          colors={[t.alpha(t.colors.overlay, 0.35), t.alpha(t.colors.background, 0.85), t.colors.background]}
          locations={[0, 0.55, 1]}
          style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
        />
        {!branding?.loginBackgroundUrl ? <LinearGradient colors={[t.alpha(t.colors.primary, 0.4), 'transparent']} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: t.height * 0.6 }} /> : null}
      </FullBleed>
      <KeyboardAwareScrollView contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingTop: insets.top + t.space.xl, paddingBottom: insets.bottom + t.space.xl, paddingHorizontal: t.space.md }}>
        <View style={{ alignItems: 'center', gap: t.space.sm, marginBottom: t.space.xl, maxWidth: panelWidth }}>
          {logo ? (
            <Img path={logo} width={t.s(320)} contentFit="contain" style={{ width: t.isTV ? t.s(360) : 240, height: t.isTV ? t.s(110) : 72 }} />
          ) : (
            <BrandWordmark name={serverName} width={t.isTV ? t.s(380) : 260} />
          )}
          {branding?.loginMessage ? (
            <T tone="muted" center>
              {branding.loginMessage}
            </T>
          ) : branding?.tagline ? (
            <T tone="muted" center>
              {branding.tagline}
            </T>
          ) : null}
        </View>

        {!mode ? (
          <ActivityIndicator color={t.colors.primary} size="large" />
        ) : totp ? (
          <View style={{ width: panelWidth }}>
            <TotpStep
              onSubmit={async (code) => {
                const auth = await totp.retry(code);
                await completeLogin(auth);
                enterApp();
              }}
              onBack={cancelTotp}
            />
          </View>
        ) : (
          <View style={{ width: mode === 'profiles' ? Math.min(t.width - 32, t.isTV ? t.s(1100) : 640) : panelWidth, alignItems: 'center', gap: t.space.lg }}>
            {mode === 'profiles' && profiles ? <ProfileGrid profiles={profiles} onPick={chooseProfile} busyId={busy ? selected?.id : undefined} /> : null}

            {mode === 'pin' && selected ? (
              <View style={{ alignItems: 'center', gap: t.space.lg }}>
                <Avatar profile={selected} size={t.isTV ? t.s(96) : 80} />
                <T variant="heading">{tr('app.login.enterPinForName', { name: selected.displayName })}</T>
                <PinPad value={pin} onChange={setPin} length={selected.pinLength ?? 4} onComplete={(p) => enterProfile(selected, p)} error={!!error} />
                {busy ? <ActivityIndicator color={t.colors.primary} /> : null}
              </View>
            ) : null}

            {mode === 'password' ? (
              <View style={{ width: '100%', gap: t.space.md, padding: t.space.lg, borderRadius: t.radius * 1.4, backgroundColor: t.alpha(t.colors.surface, 0.9), borderWidth: 1, borderColor: t.colors.border }}>
                <T variant="heading">{selected ? tr('app.login.signInAs', { displayName: selected.displayName }) : tr('app.login.signInTo', { serverName })}</T>
                <Input label={tr('settings.security.username')} value={username} onChangeText={setUsername} autoCapitalize="none" autoCorrect={false} textContentType="username" returnKeyType="next" onSubmitEditing={() => passwordRef.current?.focus()} icon="person-outline" />
                <Input ref={passwordRef} label={tr('settings.password')} value={password} onChangeText={setPassword} secureTextEntry textContentType="password" returnKeyType="go" onSubmitEditing={signIn} icon="lock-closed-outline" />
                <Button label={tr('admin.branding.signIn')} onPress={signIn} loading={busy} block size="lg" disabled={!username || !password} />
              </View>
            ) : null}

            {oidc && mode !== 'link' ? (
              <View style={{ width: '100%', gap: t.space.sm }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
                  <View style={{ flex: 1, height: 1, backgroundColor: t.colors.border }} />
                  <T variant="small" tone="muted">{tr('app.common.or')}</T>
                  <View style={{ flex: 1, height: 1, backgroundColor: t.colors.border }} />
                </View>
                <Button label={!oidc.buttonLabel || oidc.buttonLabel === 'Sign in with SSO' ? tr('admin.serverSettings.signInWithSso') : oidc.buttonLabel} icon="shield-checkmark-outline" variant="secondary" size="lg" block onPress={() => void signInSso()} disabled={busy} />
              </View>
            ) : null}

            {mode === 'link' ? <LinkCodePanel width={panelWidth} onLinked={async (auth) => { await completeLogin(auth); enterApp(); }} /> : null}

            {error ? (
              <T tone="danger" center>
                {error}
              </T>
            ) : null}

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: t.space.sm, marginTop: t.space.md }}>
              {modes.map((m) => (
                <Chip key={m.key} label={m.label} icon={m.icon} selected={mode === m.key || (mode === 'pin' && m.key === 'profiles')} onPress={() => { setMode(m.key); setSelected(null); setError(null); }} />
              ))}
            </View>
            {!lockServer ? (
              <Focusable onPress={() => router.push('/connect')} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.xs, padding: t.space.sm }}>
                <Icon name="swap-horizontal" size={t.isTV ? t.s(20) : 16} color={t.colors.textMuted} />
                <T variant="small" tone="muted">
                  {server?.url ? tr('app.login.serverSwitch', { url: server.url }) : tr('app.login.changeServer')}
                </T>
              </Focusable>
            ) : null}
            {sessionError ? (
              <Button label={tr('app.login.serverUnreachableRetry')} icon="refresh" variant="ghost" size="sm" onPress={retry} />
            ) : null}
          </View>
        )}
      </KeyboardAwareScrollView>
    </View>
  );
}

/** Second sign-in step for accounts with two-factor authentication (6-digit code or a recovery code). */
function TotpStep({ onSubmit, onBack }: { onSubmit: (code: string) => Promise<void>; onBack: () => void }) {
  const t = useTheme();
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<TextInputRef>(null);
  const ready = recovery ? code.trim().length >= 6 : code.length === 6;

  const submit = async (value = code) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(value.trim());
    } catch (e) {
      setError(
        e instanceof ApiError && e.code === 'totp_invalid'
          ? recovery
            ? tr('web.login.thatRecoveryCodeIs')
            : tr('web.login.thatCodeIsNot')
          : (signInErrorText(e) ?? (e instanceof Error && e.message ? e.message : tr('app.login.couldNotSignIn'))),
      );
      setCode('');
      setTimeout(() => inputRef.current?.focus(), 0);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ width: '100%', gap: t.space.md, padding: t.space.lg, borderRadius: t.radius * 1.4, backgroundColor: t.alpha(t.colors.surface, 0.9), borderWidth: 1, borderColor: t.colors.border }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
        <Icon name="shield-checkmark-outline" size={t.isTV ? t.s(30) : 24} color={t.colors.primary} />
        <T variant="heading">{tr('settings.security.twoFactorAuthentication')}</T>
      </View>
      <T tone="muted">{recovery ? tr('web.login.enterOneOfThe') : tr('web.login.enterThe6Digit')}</T>
      {recovery ? (
        <Input
          key="rec"
          ref={inputRef}
          label={tr('web.login.recoveryCode')}
          value={code}
          onChangeText={setCode}
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus
          placeholder="xxxxx-xxxxx"
          returnKeyType="go"
          onSubmitEditing={() => ready && void submit()}
          icon="key-outline"
        />
      ) : (
        <Input
          key="otp"
          ref={inputRef}
          label={tr('web.login.authenticationCode')}
          value={code}
          onChangeText={(text) => {
            const v = text.replace(/\D/g, '').slice(0, 6);
            setCode(v);
            if (v.length === 6) void submit(v);
          }}
          keyboardType="number-pad"
          textContentType="oneTimeCode"
          autoComplete="one-time-code"
          maxLength={6}
          autoFocus
          placeholder="123456"
          icon="keypad-outline"
          style={{ letterSpacing: 6, fontVariant: ['tabular-nums'] }}
        />
      )}
      {error ? <T tone="danger">{error}</T> : null}
      <Button label={tr('web.login.verify')} onPress={() => void submit()} loading={busy} block size="lg" disabled={!ready} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: t.space.sm }}>
        <Button label={tr('player.back')} icon="arrow-back" variant="ghost" size="sm" onPress={onBack} />
        <Button
          label={recovery ? tr('web.login.useAnAuthenticatorCode') : tr('web.login.useARecoveryCode')}
          variant="ghost"
          size="sm"
          onPress={() => {
            setRecovery((r) => !r);
            setCode('');
            setError(null);
          }}
        />
      </View>
    </View>
  );
}

function Avatar({ profile, size }: { profile: PublicProfile; size: number }) {
  const t = useTheme();
  const hue = [...profile.id].reduce((n, c) => n + c.charCodeAt(0), 0) % 360;
  return (
    <View style={{ width: size, height: size, borderRadius: t.shapeRadius(size, size) === t.radius ? size * 0.28 : size / 2, overflow: 'hidden', backgroundColor: `hsl(${hue}, 55%, 45%)`, alignItems: 'center', justifyContent: 'center' }}>
      {profile.avatarUrl ? (
        <Img path={profile.avatarUrl} width={size} style={{ width: '100%', height: '100%' }} />
      ) : (
        <T variant="title" color="#fff" style={{ fontSize: size * 0.42, lineHeight: size * 0.5 }}>
          {profile.displayName.slice(0, 1).toUpperCase()}
        </T>
      )}
    </View>
  );
}

function ProfileGrid({ profiles, onPick, busyId }: { profiles: PublicProfile[]; onPick: (p: PublicProfile) => void; busyId?: string }) {
  const t = useTheme();
  const size = t.isTV ? t.s(150) : t.wide ? 120 : 96;
  return (
    <View style={{ alignItems: 'center', gap: t.space.lg }}>
      <T variant="title" center>
        {tr('web.login.whosWatching')}
      </T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: t.isTV ? t.s(36) : 20 }}>
        {profiles.map((p, i) => (
          <Focusable key={p.id} onPress={() => onPick(p)} hasTVPreferredFocus={i === 0} ring={false} focusScale={t.isTV ? 1.12 : 1} style={{ alignItems: 'center', gap: t.space.sm, width: size + 16 }}>
            {({ focused }) => (
              <>
                <View style={{ borderRadius: size, borderWidth: t.s(4), borderColor: focused ? t.colors.primary : 'transparent', padding: 2 }}>
                  <Avatar profile={p} size={size} />
                  {busyId === p.id ? (
                    <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>
                      <ActivityIndicator color="#fff" />
                    </View>
                  ) : null}
                  {p.hasPin ? (
                    <View style={{ position: 'absolute', bottom: 2, right: 2, backgroundColor: t.colors.surface, borderRadius: 999, padding: 4 }}>
                      <Icon name="lock-closed" size={t.isTV ? t.s(16) : 12} color={t.colors.textMuted} />
                    </View>
                  ) : null}
                </View>
                <T weight={focused ? '800' : '600'} tone={focused ? 'default' : 'muted'} numberOfLines={1} center>
                  {p.displayName}
                </T>
              </>
            )}
          </Focusable>
        ))}
      </View>
    </View>
  );
}

/** TV link-code sign-in: show a code, poll every 3 s until a signed-in phone/browser approves it. */
function LinkCodePanel({ width, onLinked }: { width: number; onLinked: (auth: { token: string; user: NonNullable<import('@/api/types').LinkPollResponse['user']> }) => Promise<void> }) {
  const t = useTheme();
  const { api, info, server } = useSession();
  const [code, setCode] = useState<LinkCodeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  const request = useCallback(async () => {
    if (!api) return null;
    setError(null);
    try {
      const c = await api.linkRequest();
      setCode(c);
      return c;
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('app.login.couldNotGetA'));
      return null;
    }
  }, [api]);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    (async () => {
      const c = await request();
      if (!c || !api) return;
      const poll = async () => {
        if (!alive) return;
        try {
          const r = await api.linkPoll(c.pollToken);
          if (!alive) return;
          if (r.status === 'linked' && r.token && r.user) {
            await onLinked({ token: r.token, user: r.user });
            return;
          }
          // The server says when the code ran out: a TV clock minutes ahead read every new code as expired and
          // replaced it every 3 s, before anyone could type it.
          if (r.status === 'expired') {
            setNonce((n) => n + 1);
            return;
          }
        } catch {
          /* transient — keep polling */
        }
        timer = setTimeout(poll, 3000);
      };
      timer = setTimeout(poll, 3000);
    })();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, nonce]);

  const base = (info?.publicUrl ?? server?.url ?? '').replace(/\/+$/, '');
  const steps = markedParts(tr('app.login.linkSteps', { url: mark(0), menu: mark(1) }));
  // Phones: the code boxes share what is left of the panel after its padding, so four still fit a 320 pt screen.
  const gap = t.space.sm;
  const chars = code?.code.length || 4;
  const box = t.isTV ? null : Math.min(52, Math.floor((width - 2 * t.space.xl - (chars - 1) * gap) / chars));
  return (
    <View style={{ width: '100%', alignItems: 'center', gap: t.space.lg, padding: t.space.xl, borderRadius: t.radius * 1.4, backgroundColor: t.alpha(t.colors.surface, 0.9), borderWidth: 1, borderColor: t.colors.border }}>
      <T variant="heading" center>
        {tr('app.login.signInWithYour')}
      </T>
      <T tone="muted" center>
        {steps.map((p, i) =>
          p === 0 ? (
            <T key={i} weight="800" tone="primary">
              {base}/link
            </T>
          ) : p === 1 ? (
            <T key={i} weight="800">
              {tr('app.login.settingsLinkATv')}
            </T>
          ) : (
            p
          ),
        )}
      </T>
      {code ? (
        <View style={{ flexDirection: 'row', gap }}>
          {code.code.split('').map((ch, i) => (
            <View key={i} style={{ ...(box ? { width: box } : { minWidth: t.s(84) }), paddingVertical: t.space.md, paddingHorizontal: box ? 0 : t.space.sm, borderRadius: t.radius, backgroundColor: t.colors.background, borderWidth: 2, borderColor: t.alpha(t.colors.primary, 0.6), alignItems: 'center' }}>
              <T variant="hero" numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.3} style={{ fontSize: t.isTV ? t.s(64) : 40, lineHeight: t.isTV ? t.s(76) : 48, fontVariant: ['tabular-nums'] }}>
                {ch}
              </T>
            </View>
          ))}
        </View>
      ) : (
        <ActivityIndicator color={t.colors.primary} size="large" />
      )}
      {error ? <T tone="danger">{error}</T> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
        <ActivityIndicator color={t.colors.textMuted} size="small" />
        <T variant="small" tone="muted">
          {tr('app.login.waitingForApproval')}
        </T>
      </View>
      <Button label={tr('app.login.newCode')} icon="refresh" variant="secondary" size="sm" onPress={() => setNonce((n) => n + 1)} hasTVPreferredFocus />
    </View>
  );
}
