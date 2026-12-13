import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, View } from 'react-native';
import { KeyboardAwareScrollView } from '@/components/KeyboardAware';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Input } from '@/components/Input';
import { Screen, ScreenHeader } from '@/components/Screen';
import { T } from '@/components/Text';
import type { LinkPreview } from '@/api/types';
import { useApi, useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';
import { useStackBottomSpace } from '@/components/StackSpace';

/** Phone side of TV pairing: approve the code the TV shows. */
export default function LinkTvScreen() {
  const t = useTheme();
  const bottom = useStackBottomSpace(t.space.xl);
  const api = useApi();
  const { user } = useSession();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  // The device the code would sign in, confirmed before approving (as on the web): anyone can ask for a code and
  // talk someone into typing it, so the person sees which device it is and whether it asked from outside the home.
  const [preview, setPreview] = useState<LinkPreview | null>(null);

  const check = async () => {
    const c = code.trim().toUpperCase();
    if (c.length < 4) return;
    setBusy(true);
    setResult(null);
    try {
      setPreview(await api.linkPreview(c));
    } catch (e) {
      setResult({ ok: false, text: e instanceof Error ? e.message : tr('app.linktv.thatCodeDidNot') });
    } finally {
      setBusy(false);
    }
  };

  const approve = async () => {
    const c = code.trim().toUpperCase();
    if (c.length < 4) return;
    setBusy(true);
    setResult(null);
    try {
      const r = await api.linkApprove(c);
      setResult({ ok: true, text: tr('app.linktv.isNowSignedIn', { device: r.deviceName || tr('app.linktv.yourTv') }) });
      setCode('');
    } catch (e) {
      setResult({ ok: false, text: e instanceof Error ? e.message : tr('app.linktv.thatCodeDidNot') });
    } finally {
      setPreview(null);
      setBusy(false);
    }
  };
  const fromHome = !!preview && (preview.homeNetwork || preview.sameNetwork);

  return (
    <Screen>
      <ScreenHeader title={tr('app.settings.linkATv')} />
      {/* Scrolls on small phones: with the keyboard up the content is taller than what is left. */}
      <KeyboardAwareScrollView contentContainerStyle={{ flexGrow: 1, padding: t.space.gutter, paddingBottom: bottom, gap: t.space.lg, justifyContent: 'center', maxWidth: 480, alignSelf: 'center', width: '100%' }}>
        <View style={{ alignItems: 'center', gap: t.space.sm }}>
          <View style={{ width: 84, height: 84, borderRadius: 42, backgroundColor: t.alpha(t.colors.primary, 0.15), alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="tv-outline" size={40} color={t.colors.primary} />
          </View>
          <T variant="title" center>{tr('web.pair.enterTheCodeOn')}</T>
          <T tone="muted" center>{tr(Platform.OS === 'ios' ? 'app.linktv.openTheAppOnAppleTv' : Platform.OS === 'android' ? 'app.linktv.openTheAppOnAndroidTv' : 'app.linktv.openTheAppOn')}</T>
        </View>
        {preview ? (
          <View style={{ gap: t.space.md, padding: t.space.lg, borderRadius: t.radius, backgroundColor: t.colors.surface, borderWidth: 1, borderColor: fromHome ? t.colors.border : t.colors.danger }}>
            <T variant="heading" center>{tr('settings.linkDevice.confirmTitle', { device: preview.deviceName || tr('app.linktv.yourTv'), name: user?.displayName ?? '' })}</T>
            <T tone={fromHome ? 'muted' : 'danger'} weight={fromHome ? undefined : '700'} center>{tr(fromHome ? 'settings.linkDevice.fromHomeNetwork' : 'settings.linkDevice.fromOutside')}</T>
            <T tone="muted" center>{tr('settings.linkDevice.confirmWarning')}</T>
            <Button label={tr('settings.linkDevice.confirmLink')} icon="link" onPress={approve} loading={busy} block size="lg" />
            <Button label={tr('player.cancel')} variant="ghost" onPress={() => setPreview(null)} disabled={busy} block />
          </View>
        ) : (
          <>
            <Input
              value={code}
              onChangeText={(v) => setCode(v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8))}
              placeholder="ABCD"
              autoCapitalize="characters"
              autoCorrect={false}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={check}
              style={{ fontSize: 34, letterSpacing: 10, textAlign: 'center', fontWeight: '800' }}
            />
            <Button label={tr('app.linktv.linkTv')} icon="link" onPress={check} loading={busy} disabled={code.length < 4} block size="lg" />
          </>
        )}
        {result ? (
          <View style={{ flexDirection: 'row', gap: t.space.sm, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={result.ok ? 'checkmark-circle' : 'alert-circle'} color={result.ok ? t.colors.success : t.colors.danger} />
            <T tone={result.ok ? 'success' : 'danger'} weight="700" style={{ flexShrink: 1 }}>{result.text}</T>
          </View>
        ) : null}
        {result?.ok ? <Button label={tr('common.done')} variant="ghost" onPress={() => router.back()} style={{ alignSelf: 'center' }} /> : null}
        {/* QR pairing (web app in TV mode): this phone becomes a touch-pad remote and second screen. */}
        <Button label={tr('app.linktv.useThisPhoneAs')} icon="phone-portrait-outline" variant="secondary" onPress={() => router.push('/pair')} style={{ alignSelf: 'center' }} />
      </KeyboardAwareScrollView>
    </Screen>
  );
}
