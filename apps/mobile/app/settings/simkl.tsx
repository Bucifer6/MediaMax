/** Settings → Connected services → SIMKL (PIN sign-in, send / bring in watches, Sync now, disconnect); web SimklCard. */
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, ScrollView, View } from 'react-native';
import type { SimklPin, SimklStatus } from '@/api/types';
import { account } from '@/api/account';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Screen, ScreenHeader } from '@/components/Screen';
import { SettingRow, SettingSection } from '@/components/SettingRow';
import { useStackBottomSpace } from '@/components/StackSpace';
import { ErrorState } from '@/components/States';
import { T } from '@/components/Text';
import { useApi, useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { formatDate } from '@/utils/format';
import { t as tr } from '@/i18n';

const msg = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

export default function SimklScreen() {
  const t = useTheme();
  const bottomSpace = useStackBottomSpace(t.space.xxl);
  const api = useApi();
  const { user } = useSession();
  const [status, setStatus] = useState<SimklStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pin, setPin] = useState<SimklPin | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setStatus(await account(api).simkl());
      setLoadError(null);
    } catch (e) {
      setLoadError(msg(e, tr('common.couldNotSave')));
    }
  }, [api]);
  useEffect(() => {
    void load();
  }, [load]);

  // While the PIN is shown: poll at the interval SIMKL asks for until connected or the PIN expires.
  useEffect(() => {
    if (!pin) return;
    const expires = new Date(pin.expiresAt).getTime();
    const timer = setInterval(async () => {
      if (Date.now() > expires) {
        setPin(null);
        setError(tr('settings.thatCodeExpiredBefore'));
        return;
      }
      const s = await account(api).simkl().catch(() => null);
      if (s?.connected) {
        setPin(null);
        setStatus(s);
        setNote(tr('settings.connectedToSimkl'));
      }
    }, Math.max(5, pin.intervalSeconds) * 1000);
    return () => clearInterval(timer);
  }, [pin, api]);

  const run = async (fn: () => Promise<void>, fallback = tr('common.couldNotSave')) => {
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
  const update = (body: { push?: boolean; pull?: boolean }) => run(async () => setStatus(await account(api).simklUpdate(body)));
  const disconnect = () => {
    const go = () => void run(async () => setStatus(await account(api).simklDisconnect()), tr('common.couldNotDisconnect'));
    if (t.isTV) return go();
    Alert.alert(tr('settings.disconnectSimkl'), tr('settings.vibeWillStopSyncing'), [
      { text: tr('player.cancel'), style: 'cancel' },
      { text: tr('settings.disconnect'), style: 'destructive', onPress: go },
    ]);
  };
  const cancelPin = () => {
    setPin(null);
    void account(api).simklCancelConnect().catch(() => undefined);
  };

  const body = () => {
    if (loadError && !status) return <ErrorState error={loadError} onRetry={load} />;
    if (!status) return <ActivityIndicator color={t.colors.primary} style={{ marginTop: t.space.xxl }} />;
    if (!status.available)
      return (
        <View style={{ alignItems: 'center', gap: t.space.md, padding: t.space.xl }}>
          <Icon name="construct-outline" size={t.isTV ? t.s(48) : 40} color={t.colors.textMuted} />
          <T variant="heading" center>
            {tr('app.simkl.notSetUp')}
          </T>
          <T tone="muted" center style={{ maxWidth: t.isTV ? t.s(640) : 420 }}>
            {user?.isAdmin ? tr('app.simkl.adminHint') : tr('app.simkl.askAdmin')}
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
              <T tone="muted">{tr('settings.yourAccount', { service: 'SIMKL' })}</T>
            </View>
          </View>
          <SettingSection title={tr('player.sync')}>
            <SettingRow icon="cloud-upload-outline" label={tr('settings.sendWhatIWatch')} toggle={status.push} onToggle={(v) => void update({ push: v })} hasTVPreferredFocus />
            <SettingRow icon="download-outline" label={tr('settings.bringHistoryIn', { service: 'SIMKL' })} toggle={status.pull} onToggle={(v) => void update({ pull: v })} />
            <SettingRow
              icon="sync-outline"
              label={tr('settings.syncNow')}
              value={status.lastPullAt ? tr('settings.lastSync', { when: formatDate(status.lastPullAt) }) : undefined}
              onPress={() =>
                void run(async () => {
                  const r = await account(api).simklSync();
                  setStatus(await account(api).simkl());
                  setNote(tr('settings.syncedFrom', { service: 'SIMKL', watched: r.watched, resumed: r.resumed, watchlist: r.watchlist, rated: r.rated }));
                }, tr('app.trakt.syncFailed'))
              }
            />
          </SettingSection>
          {busy ? <ActivityIndicator color={t.colors.primary} style={{ marginBottom: t.space.sm }} /> : null}
          {note ? <T variant="small" tone="muted" style={{ paddingHorizontal: t.space.sm, marginBottom: t.space.sm }}>{note}</T> : null}
          <T variant="small" tone="muted" style={{ marginBottom: t.space.lg, paddingHorizontal: t.space.sm }}>
            {tr('settings.finishedTitlesGoTo')} {tr('settings.bringHistoryHint')}
          </T>
          <SettingSection>
            <SettingRow icon="unlink-outline" label={tr('settings.disconnectSimkl')} destructive chevron={false} onPress={disconnect} />
          </SettingSection>
        </>
      );
    if (pin)
      return (
        <View style={{ alignItems: 'center', gap: t.space.lg, paddingVertical: t.space.lg }}>
          <T tone="muted" center>
            {tr('settings.goTo')}
          </T>
          <T variant={t.isTV ? 'title' : 'heading'} tone="primary" center selectable onPress={t.isTV ? undefined : () => void Linking.openURL(pin.verificationUrl)}>
            {pin.verificationUrl.replace(/^https?:\/\//, '')}
          </T>
          <T tone="muted" center>
            {tr('settings.andEnter')}
          </T>
          <View style={{ paddingHorizontal: t.isTV ? t.s(48) : 24, paddingVertical: t.isTV ? t.s(20) : 14, borderRadius: t.radius * 1.5, backgroundColor: t.alpha(t.colors.primary, 0.14), borderWidth: 2, borderColor: t.colors.primary }}>
            <T weight="900" selectable style={{ fontSize: t.isTV ? t.s(96) : 52, lineHeight: t.isTV ? t.s(110) : 62, letterSpacing: t.isTV ? t.s(16) : 8, color: t.colors.text }} adjustsFontSizeToFit numberOfLines={1}>
              {pin.userCode}
            </T>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
            <ActivityIndicator color={t.colors.primary} />
            <T tone="muted">{tr('settings.waitingForYouTo2')}</T>
          </View>
          <View style={{ flexDirection: 'row', gap: t.space.sm }}>
            {!t.isTV ? <Button label="SIMKL" icon="open-outline" onPress={() => void Linking.openURL(pin.verificationUrl)} /> : null}
            <Button label={tr('player.cancel')} variant="secondary" onPress={cancelPin} hasTVPreferredFocus />
          </View>
        </View>
      );
    return (
      <View style={{ alignItems: 'center', gap: t.space.md, padding: t.space.xl }}>
        <Icon name="checkmark-done-circle-outline" size={t.isTV ? t.s(56) : 48} color={t.colors.primary} />
        <T variant="heading" center>
          SIMKL
        </T>
        <T tone="muted" center style={{ maxWidth: t.isTV ? t.s(640) : 420 }}>
          {tr('settings.trackMoviesShowsAnd')}
        </T>
        <Button label={tr('settings.connectSimkl')} icon="link" onPress={() => void run(async () => setPin(await account(api).simklConnect()), tr('app.trakt.couldNotStartSignIn'))} loading={busy} hasTVPreferredFocus style={{ alignSelf: 'center' }} />
      </View>
    );
  };

  return (
    <Screen>
      <ScreenHeader title="SIMKL" subtitle={tr('settings.connectedServices')} />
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
