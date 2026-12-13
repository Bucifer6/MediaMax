/** Settings → Connected services → Last.fm (browser approval, scrobble toggle, disconnect). */
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, ScrollView, View } from 'react-native';
import type { LastfmStatus } from '@/api/types';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Screen, ScreenHeader } from '@/components/Screen';
import { SettingRow, SettingSection } from '@/components/SettingRow';
import { ErrorState } from '@/components/States';
import { T } from '@/components/Text';
import { useApi, useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { webBrowser } from '@/utils/browser';
import { t as tr } from '@/i18n';
import { useStackBottomSpace } from '@/components/StackSpace';

const POLL_MS = 3000;
/** Give up polling after this long without a connection. */
const POLL_LIMIT_MS = 10 * 60 * 1000;
const msg = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

export default function LastfmScreen() {
  const t = useTheme();
  const bottomSpace = useStackBottomSpace(t.space.xxl);
  const api = useApi();
  const { user } = useSession();
  const [status, setStatus] = useState<LastfmStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** Set while waiting for the user to approve in the browser (TV: the URL to show). */
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setStatus(await api.lastfm());
      setLoadError(null);
    } catch (e) {
      setLoadError(msg(e, tr('app.lastfm.couldNotLoad')));
    }
  }, [api]);
  useEffect(() => {
    void load();
  }, [load]);

  // Poll GET /lastfm every 3 s (it completes the connection server-side) until connected.
  useEffect(() => {
    if (!authUrl) return;
    const started = Date.now();
    const timer = setInterval(async () => {
      if (Date.now() - started > POLL_LIMIT_MS) {
        setAuthUrl(null);
        setError(tr('app.lastfm.timedOutWaitingFor'));
        return;
      }
      try {
        const s = await api.lastfm();
        setStatus(s);
        if (s.connected) setAuthUrl(null);
      } catch {
        /* keep polling */
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [authUrl, api]);

  const run = async (fn: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(msg(e, fallback));
    } finally {
      setBusy(false);
    }
  };

  const connect = () =>
    run(async () => {
      const { authUrl: url } = await api.lastfmConnect();
      setAuthUrl(url);
      const wb = webBrowser();
      if (wb) {
        await wb.openBrowserAsync(url).catch(() => Linking.openURL(url));
        // Back from the browser: check straight away instead of waiting for the next poll.
        const s = await api.lastfm().catch(() => null);
        if (s) {
          setStatus(s);
          if (s.connected) setAuthUrl(null);
        }
      }
    }, tr('app.lastfm.couldNotStartSignIn'));
  const setScrobble = (v: boolean) =>
    run(async () => {
      setStatus((s) => (s ? { ...s, scrobble: v } : s));
      try {
        setStatus(await api.lastfmSetScrobble(v));
      } catch (e) {
        // The switch must not keep showing a setting the server refused.
        setStatus((s) => (s ? { ...s, scrobble: !v } : s));
        throw e;
      }
    }, tr('common.couldNotSave'));
  // Reconnecting means approving Vibe in the browser again, so phones ask first (as ListenBrainz and SIMKL do).
  const disconnect = () => {
    const go = () => void run(async () => setStatus(await api.lastfmDisconnect()), tr('common.couldNotDisconnect'));
    if (t.isTV) return go();
    Alert.alert(tr('app.lastfm.disconnectConfirm'), tr('app.lastfm.disconnectMessage'), [
      { text: tr('player.cancel'), style: 'cancel' },
      { text: tr('settings.disconnect'), style: 'destructive', onPress: go },
    ]);
  };

  const body = () => {
    if (loadError && !status) return <ErrorState error={loadError} onRetry={load} />;
    if (!status) return <ActivityIndicator color={t.colors.primary} style={{ marginTop: t.space.xxl }} />;
    if (!status.available)
      return (
        <View style={{ alignItems: 'center', gap: t.space.md, padding: t.space.xl }}>
          <Icon name="construct-outline" size={t.isTV ? t.s(48) : 40} color={t.colors.textMuted} />
          <T variant="heading" center>
            {tr('app.lastfm.lastFmIsntSet')}
          </T>
          <T tone="muted" center style={{ maxWidth: t.isTV ? t.s(640) : 420 }}>
            {user?.isAdmin
              ? tr('app.lastfm.createAnApiAccount')
              : tr('app.lastfm.askYourServerAdmin')}
          </T>
          <Button label={tr('admin.subtitleSettings.checkAgain')} icon="refresh" variant="secondary" onPress={load} hasTVPreferredFocus style={{ alignSelf: 'center' }} />
        </View>
      );
    if (status.connected)
      return (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, padding: t.space.md, borderRadius: t.radius, backgroundColor: t.colors.surface, marginBottom: t.space.lg }}>
            <Icon name="checkmark-circle" color={t.colors.success} size={t.isTV ? t.s(36) : 30} />
            <View style={{ flex: 1 }}>
              <T variant="heading">{tr('nav.connected')}</T>
              <T tone="muted">{status.username ? tr('app.lastfm.signedInAs', { username: status.username }) : tr('app.lastfm.yourLastFmAccount')}</T>
            </View>
          </View>
          <SettingSection title={tr('player.sync')}>
            <SettingRow icon="radio-outline" label={tr('app.lastfm.scrobbleWhatIListen')} toggle={status.scrobble} onToggle={(v) => void setScrobble(v)} hasTVPreferredFocus />
          </SettingSection>
          <T variant="small" tone="muted" style={{ marginBottom: t.space.lg, paddingHorizontal: t.space.sm }}>
            {tr('app.lastfm.nowPlayingIsSent')}
          </T>
          <SettingSection>
            <SettingRow icon="unlink-outline" label={tr('app.lastfm.disconnectLastFm')} destructive chevron={false} onPress={disconnect} />
          </SettingSection>
        </>
      );
    if (authUrl)
      return (
        <View style={{ alignItems: 'center', gap: t.space.lg, paddingVertical: t.space.lg }}>
          {t.isTV ? (
            <>
              <T tone="muted" center>
                {tr('app.lastfm.onYourPhoneOr')}
              </T>
              <T variant="heading" tone="primary" center selectable style={{ maxWidth: t.s(900) }}>
                {authUrl}
              </T>
            </>
          ) : (
            <T tone="muted" center>
              {tr('app.lastfm.approveVibeOnLast')}
            </T>
          )}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
            <ActivityIndicator color={t.colors.primary} />
            <T tone="muted">{tr('settings.waitingForLastFm')}</T>
          </View>
          <View style={{ flexDirection: 'row', gap: t.space.sm }}>
            {!t.isTV ? <Button label={tr('settings.openLastFmAgain')} icon="open-outline" onPress={() => void (webBrowser()?.openBrowserAsync(authUrl) ?? Linking.openURL(authUrl))} /> : null}
            <Button label={tr('player.cancel')} variant="secondary" onPress={() => setAuthUrl(null)} hasTVPreferredFocus />
          </View>
        </View>
      );
    return (
      <View style={{ alignItems: 'center', gap: t.space.md, padding: t.space.xl }}>
        <Icon name="musical-notes-outline" size={t.isTV ? t.s(56) : 48} color={t.colors.primary} />
        <T variant="heading" center>
          {tr('app.lastfm.connectYourLastFm')}
        </T>
        <T tone="muted" center style={{ maxWidth: t.isTV ? t.s(640) : 420 }}>
          {tr('app.lastfm.scrobbleTheMusicYou')}{t.isTV ? ` ${tr('app.lastfm.youllApproveItFrom')}` : ''}
        </T>
        <Button label={tr('settings.connectLastFm')} icon="link" onPress={connect} loading={busy} hasTVPreferredFocus style={{ alignSelf: 'center' }} />
      </View>
    );
  };

  return (
    <Screen>
      <ScreenHeader title="Last.fm" subtitle={tr('settings.connectedServices')} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottomSpace, alignItems: t.isTV ? 'center' : undefined }}>
        <View style={{ width: '100%', maxWidth: t.isTV ? t.s(820) : undefined }}>
          {error ? (
            <T tone="danger" weight="600" center style={{ marginBottom: t.space.md }}>
              {error}
            </T>
          ) : null}
          {body()}
        </View>
      </ScrollView>
    </Screen>
  );
}
