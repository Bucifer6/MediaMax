/** Settings → Connected services → Trakt (device-code sign-in, scrobble toggle, disconnect). */
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, ScrollView, View } from 'react-native';
import type { TraktDeviceCode, TraktStatus } from '@/api/types';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Screen, ScreenHeader } from '@/components/Screen';
import { SettingRow, SettingSection } from '@/components/SettingRow';
import { ErrorState } from '@/components/States';
import { T } from '@/components/Text';
import { useApi, useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { formatDate, formatTime } from '@/utils/format';
import { t as tr } from '@/i18n';
import { useStackBottomSpace } from '@/components/StackSpace';

const POLL_MS = 5000;
const msg = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

export default function TraktScreen() {
  const t = useTheme();
  const bottomSpace = useStackBottomSpace(t.space.xxl);
  const api = useApi();
  const { user } = useSession();
  const [status, setStatus] = useState<TraktStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [code, setCode] = useState<TraktDeviceCode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setStatus(await api.trakt());
      setLoadError(null);
    } catch (e) {
      setLoadError(msg(e, tr('app.trakt.couldNotLoad')));
    }
  }, [api]);
  useEffect(() => {
    void load();
  }, [load]);

  // While a code is shown: poll every 5 s until connected or the code expires.
  useEffect(() => {
    if (!code) return;
    const expires = new Date(code.expiresAt).getTime();
    const timer = setInterval(async () => {
      if (Date.now() > expires) {
        setCode(null);
        setError(tr('app.trakt.theCodeExpiredStart'));
        return;
      }
      try {
        const s = await api.trakt();
        setStatus(s);
        if (s.connected) setCode(null);
      } catch {
        /* keep polling */
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [code, api]);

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

  const connect = () => run(async () => setCode(await api.traktConnect()), tr('app.trakt.couldNotStartSignIn'));
  const setScrobble = (v: boolean) =>
    run(async () => {
      setStatus((s) => (s ? { ...s, scrobble: v } : s));
      try {
        setStatus(await api.traktSetScrobble(v));
      } catch (e) {
        // The switch must not keep showing a setting the server refused.
        setStatus((s) => (s ? { ...s, scrobble: !v } : s));
        throw e;
      }
    }, tr('common.couldNotSave'));
  // Reconnecting needs a new device code, so phones ask first (as ListenBrainz and SIMKL do).
  const disconnect = () => {
    const go = () => void run(async () => setStatus(await api.traktDisconnect()), tr('common.couldNotDisconnect'));
    if (t.isTV) return go();
    Alert.alert(tr('app.trakt.disconnectConfirm'), tr('app.trakt.disconnectMessage'), [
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
            {tr('app.trakt.traktIsntSetUp')}
          </T>
          <T tone="muted" center style={{ maxWidth: t.isTV ? t.s(640) : 420 }}>
            {user?.isAdmin
              ? tr('app.trakt.createAnAppAt')
              : tr('app.trakt.askYourServerAdmin')}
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
              <T tone="muted">{status.username ? tr('app.lastfm.signedInAs', { username: status.username }) : tr('app.trakt.yourTraktAccountIs')}</T>
            </View>
          </View>
          <SettingSection title={tr('player.sync')}>
            <SettingRow icon="radio-outline" label={tr('settings.scrobbleWhatIWatch')} toggle={status.scrobble} onToggle={(v) => void setScrobble(v)} hasTVPreferredFocus />
            <SettingRow icon="cloud-upload-outline" label={tr('app.trakt.sendMyListAnd')} toggle={!!status.push} onToggle={(v) => void run(async () => setStatus(await api.traktSetPush(v)), tr('common.couldNotSave'))} />
            <SettingRow icon="download-outline" label={tr('app.trakt.bringMyTraktHistory')} toggle={!!status.pull} onToggle={(v) => void run(async () => setStatus(await api.traktSetPull(v)), tr('common.couldNotSave'))} />
            <SettingRow icon="sync-outline" label={tr('settings.syncNow')} value={status.lastPullAt ? tr('app.trakt.last', { value: `${formatDate(status.lastPullAt)} ${formatTime(status.lastPullAt)}` }) : undefined} onPress={() => void run(async () => {
              const r = await api.traktSync();
              setStatus(await api.trakt());
              setNote(tr('app.trakt.syncSummary', { watched: r.watched, resumed: r.resumed, watchlist: r.watchlist, rated: r.rated }));
            }, tr('app.trakt.syncFailed'))} />
          </SettingSection>
          {note ? <T variant="small" tone="muted" style={{ paddingHorizontal: t.space.sm, marginBottom: t.space.sm }}>{note}</T> : null}
          <T variant="small" tone="muted" style={{ marginBottom: t.space.lg, paddingHorizontal: t.space.sm }}>
            {tr('app.trakt.scrobblingSendsPlaybackStart')}
          </T>
          <SettingSection>
            <SettingRow icon="unlink-outline" label={tr('app.trakt.disconnectTrakt')} destructive chevron={false} onPress={disconnect} />
          </SettingSection>
        </>
      );
    if (code)
      return (
        <View style={{ alignItems: 'center', gap: t.space.lg, paddingVertical: t.space.lg }}>
          <T tone="muted" center>
            {tr('app.trakt.onYourPhoneOr')}
          </T>
          <T variant={t.isTV ? 'title' : 'heading'} tone="primary" center selectable onPress={t.isTV ? undefined : () => Linking.openURL(code.verificationUrl)}>
            {code.verificationUrl.replace(/^https?:\/\//, '')}
          </T>
          <T tone="muted" center>
            {tr('app.trakt.andEnterThisCode')}
          </T>
          <View style={{ paddingHorizontal: t.isTV ? t.s(48) : 24, paddingVertical: t.isTV ? t.s(20) : 14, borderRadius: t.radius * 1.5, backgroundColor: t.alpha(t.colors.primary, 0.14), borderWidth: 2, borderColor: t.colors.primary }}>
            <T weight="900" selectable style={{ fontSize: t.isTV ? t.s(96) : 52, lineHeight: t.isTV ? t.s(110) : 62, letterSpacing: t.isTV ? t.s(16) : 8, color: t.colors.text }} adjustsFontSizeToFit numberOfLines={1}>
              {code.userCode}
            </T>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
            <ActivityIndicator color={t.colors.primary} />
            <T tone="muted">{tr('app.trakt.waitingForYouTo')}</T>
          </View>
          <View style={{ flexDirection: 'row', gap: t.space.sm }}>
            {!t.isTV ? <Button label={tr('app.trakt.openTrakt')} icon="open-outline" onPress={() => Linking.openURL(code.verificationUrl)} /> : null}
            <Button label={tr('player.cancel')} variant="secondary" onPress={() => setCode(null)} hasTVPreferredFocus />
          </View>
        </View>
      );
    return (
      <View style={{ alignItems: 'center', gap: t.space.md, padding: t.space.xl }}>
        <Icon name="sync-circle-outline" size={t.isTV ? t.s(56) : 48} color={t.colors.primary} />
        <T variant="heading" center>
          {tr('app.trakt.connectYourTraktAccount')}
        </T>
        <T tone="muted" center style={{ maxWidth: t.isTV ? t.s(640) : 420 }}>
          {tr('app.trakt.keepYourWatchHistory')}
        </T>
        <Button label={tr('settings.connectTrakt')} icon="link" onPress={connect} loading={busy} hasTVPreferredFocus style={{ alignSelf: 'center' }} />
      </View>
    );
  };

  return (
    <Screen>
      <ScreenHeader title="Trakt" subtitle={tr('settings.connectedServices')} />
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
