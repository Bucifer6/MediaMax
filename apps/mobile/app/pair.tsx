import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import type { PairClaimResponse, PairStatus } from '@/api/types';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Input } from '@/components/Input';
import { Screen, ScreenHeader } from '@/components/Screen';
import { T } from '@/components/Text';
import { useApi, useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

/**
 * Phone side of QR pairing. Opened by the deep link `kinora://pair?c=CODE&t=SECRET&s=SERVER` (or the legacy `mediamax://pair?…`) (the "Open in the app"
 * button on the web pairing page) or from Link a TV → "Use this phone as a remote", where the code is typed.
 * Pairing waits for one tap; a TV signed in with another account must accept on screen.
 */
export default function PairScreen() {
  const t = useTheme();
  const api = useApi();
  const { socket, server } = useSession();
  const params = useLocalSearchParams<{ c?: string; t?: string; s?: string }>();
  const token = typeof params.t === 'string' ? params.t : '';
  const fromServer = typeof params.s === 'string' ? params.s.replace(/\/+$/, '') : '';
  const wrongServer = !!fromServer && !!server?.url && server.url.replace(/\/+$/, '').toLowerCase() !== fromServer.toLowerCase();
  const [code, setCode] = useState(typeof params.c === 'string' ? params.c.toUpperCase() : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [claim, setClaim] = useState<PairClaimResponse | null>(null);
  const [status, setStatus] = useState<PairStatus | null>(null);
  const claimed = useRef(false);

  /** The socket event and the poll can both see 'paired' before the effect is cleaned up: navigate once. */
  const navigated = useRef(false);
  const done = (deviceId: string) => {
    if (navigated.current) return;
    navigated.current = true;
    router.replace({ pathname: '/tv-remote', params: { device: deviceId } });
  };

  const submit = async () => {
    if (claimed.current) return;
    claimed.current = true;
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<PairClaimResponse>('/pair/claim', token ? { token } : { code });
      setClaim(r);
      setStatus(r.status);
      if (r.status === 'paired') done(r.targetDeviceId);
    } catch (e) {
      claimed.current = false;
      setError(e instanceof Error ? e.message : tr('web.pair.pairingFailed'));
    } finally {
      setBusy(false);
    }
  };

  // Waiting for the TV's owner: socket event, polling as a fallback.
  useEffect(() => {
    if (status !== 'pending' || !claim?.requestId) return;
    const off = socket?.subscribe((ev) => {
      if (ev.type === 'pair.updated' && ev.requestId === claim.requestId) {
        setStatus(ev.status);
        if (ev.status === 'paired') done(claim.targetDeviceId);
      }
    });
    const timer = setInterval(() => {
      api.get<{ status: PairStatus }>(`/pair/requests/${encodeURIComponent(claim.requestId!)}`).then((r) => {
        setStatus(r.status);
        if (r.status === 'paired') done(claim.targetDeviceId);
      }, () => undefined);
    }, 3000);
    return () => {
      off?.();
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, claim?.requestId, socket]);

  return (
    <Screen>
      <ScreenHeader title={tr('web.pair.phoneRemote')} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {/* Scrolls on small phones: with the keyboard up the content is taller than what is left. */}
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, padding: t.space.gutter, gap: t.space.lg, justifyContent: 'center', maxWidth: 480, alignSelf: 'center', width: '100%' }}>
          <View style={{ alignItems: 'center', gap: t.space.sm }}>
            <View style={{ width: 84, height: 84, borderRadius: 42, backgroundColor: t.alpha(t.colors.primary, 0.15), alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="tv-outline" size={40} color={t.colors.primary} />
            </View>
            {status === 'pending' && claim ? (
              <>
                <T variant="title" center>{tr('app.pair.waitingForName', { name: claim.ownerName })}</T>
                <T tone="muted" center>{tr('app.pair.acceptTheRequestOnName', { name: claim.targetName })} {tr('web.pair.otherAccount')}</T>
                <ActivityIndicator color={t.colors.primary} />
              </>
            ) : status === 'declined' || status === 'expired' ? (
              <>
                <T variant="title" center>{status === 'declined' ? tr('web.pair.requestDeclined') : tr('web.pair.requestExpired')}</T>
                <T tone="muted" center>{tr('app.pair.showANewCode')}</T>
              </>
            ) : wrongServer ? (
              <>
                <T variant="title" center>{tr('app.pair.differentServer')}</T>
                <T tone="muted" center>{tr('app.pair.codeIsForOtherServer', { codeServer: fromServer, appServer: server?.url })} {tr('app.pair.switchServersFirst')}</T>
              </>
            ) : (
              <>
                <T variant="title" center>{token ? tr('web.pair.pairWithThisTv') : tr('web.pair.enterTheCodeOn')}</T>
                <T tone="muted" center>{token ? tr('app.pair.thisPhoneBecomesA') : tr('app.pair.onTheTvChoose')}</T>
              </>
            )}
          </View>
          {!token && !claim && (
            <Input
              value={code}
              onChangeText={(v) => setCode(v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
              placeholder="ABC123"
              autoCapitalize="characters"
              autoCorrect={false}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={submit}
              style={{ fontSize: 30, letterSpacing: 8, textAlign: 'center', fontWeight: '800' }}
            />
          )}
          {!claim && !wrongServer && (
            <Button label={tr('web.pair.pair')} icon="link" onPress={submit} loading={busy} disabled={!token && code.length !== 6} block size="lg" />
          )}
          {(status === 'declined' || status === 'expired') && (
            <Button label={tr('app.pair.tryAnotherCode')} variant="secondary" onPress={() => { claimed.current = false; setClaim(null); setStatus(null); setCode(''); router.setParams({ c: '', t: '', s: '' }); }} />
          )}
          {error ? (
            <View style={{ flexDirection: 'row', gap: t.space.sm, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="alert-circle" color={t.colors.danger} />
              <T tone="danger" weight="700" style={{ flexShrink: 1 }}>{error}</T>
            </View>
          ) : null}
          <Button label={tr('app.pair.openTheRemote')} variant="ghost" onPress={() => router.replace('/tv-remote')} style={{ alignSelf: 'center' }} />
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
