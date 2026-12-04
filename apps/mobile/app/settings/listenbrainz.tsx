/** Settings → Connected services → ListenBrainz (user token, self-hosted server, scrobbling, love / hate); web ListenBrainzCard. */
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, ScrollView, View } from 'react-native';
import type { ListenBrainzStatus, ListenBrainzUpdate } from '@/api/types';
import { account } from '@/api/account';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Input } from '@/components/Input';
import { Panel } from '@/components/Panel';
import { Screen, ScreenHeader } from '@/components/Screen';
import { SettingRow, SettingSection } from '@/components/SettingRow';
import { useStackBottomSpace } from '@/components/StackSpace';
import { ErrorState } from '@/components/States';
import { T } from '@/components/Text';
import { useApi } from '@/state/session';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

const msg = (e: unknown) => (e instanceof Error && e.message ? e.message : tr('common.couldNotSave'));

export default function ListenBrainzScreen() {
  const t = useTheme();
  const bottomSpace = useStackBottomSpace(t.space.xxl);
  const api = useApi();
  const [status, setStatus] = useState<ListenBrainzStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [token, setToken] = useState('');
  const [serverUrl, setServerUrl] = useState<string | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setStatus(await account(api).listenbrainz());
      setLoadError(null);
    } catch (e) {
      setLoadError(msg(e));
    }
  }, [api]);
  useEffect(() => {
    void load();
  }, [load]);

  const save = async (body: ListenBrainzUpdate, ok?: string) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      setStatus(await account(api).listenbrainzSave(body));
      setToken('');
      if (ok) setNote(ok);
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  };
  const connect = () => void save({ token: token.trim() || undefined, serverUrl: (serverUrl ?? status?.serverUrl ?? '').trim() || null }, tr('settings.connectedTo', { service: 'ListenBrainz' }));
  const disconnect = () => {
    const go = () =>
      void account(api)
        .listenbrainzDisconnect()
        .then((s) => {
          setStatus(s);
          setNote(tr('settings.listenbrainz.listenbrainzDisconnected'));
        })
        .catch((e) => setError(msg(e)));
    if (t.isTV) return go();
    Alert.alert(tr('settings.listenbrainz.disconnectListenbrainz'), tr('settings.listenbrainz.vibeForgetsYourToken'), [
      { text: tr('player.cancel'), style: 'cancel' },
      { text: tr('settings.disconnect'), style: 'destructive', onPress: go },
    ]);
  };

  const body = () => {
    if (loadError && !status) return <ErrorState error={loadError} onRetry={load} />;
    if (!status) return <ActivityIndicator color={t.colors.primary} style={{ marginTop: t.space.xxl }} />;
    if (status.connected)
      return (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, padding: t.space.md, borderRadius: t.radius, backgroundColor: t.colors.surface, marginBottom: t.space.lg }}>
            <Icon name="checkmark-circle" color={t.colors.success} size={t.isTV ? t.s(36) : 30} />
            <View style={{ flex: 1 }}>
              <T variant="heading">{tr('nav.connected')}</T>
              <T tone="muted">
                {tr('settings.listenbrainz.connectedAs')} {status.username ?? tr('settings.listenbrainz.yourAccount')}
                {status.serverUrl ? ` ${tr('settings.listenbrainz.on')} ${status.serverUrl}` : ''}
              </T>
            </View>
          </View>
          {status.lastError ? (
            <T tone="warning" weight="600" style={{ marginBottom: t.space.md, paddingHorizontal: t.space.sm }}>
              {status.lastError}
            </T>
          ) : null}
          <SettingSection title={tr('player.sync')}>
            <SettingRow icon="radio-outline" label={tr('settings.listenbrainz.submitListens')} toggle={status.scrobble} onToggle={(v) => void save({ scrobble: v })} hasTVPreferredFocus />
            <SettingRow icon="heart-outline" label={tr('settings.listenbrainz.sendLovesAndHates')} toggle={status.feedback} onToggle={(v) => void save({ feedback: v })} />
            {status.pending > 0 ? (
              <SettingRow
                icon="time-outline"
                label={`${tr('settings.listenbrainz.sendNow')} · ${tr('settings.listenbrainz.pending', { count: status.pending })}`}
                onPress={() => void account(api).listenbrainzFlush().then(setStatus).catch((e) => setError(msg(e)))}
              />
            ) : null}
          </SettingSection>
          <T variant="small" tone="muted" style={{ marginBottom: t.space.lg, paddingHorizontal: t.space.sm }}>
            {tr('settings.listenbrainz.playingNowWhenA')} {tr('settings.listenbrainz.favouritesAnd4Ratings')}
          </T>
          <Panel title={tr('settings.listenbrainz.newUserToken')}>
            <Input value={token} onChangeText={setToken} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder={tr('settings.listenbrainz.replaceToken')} />
            <Button label={tr('settings.listenbrainz.replaceToken2')} variant="secondary" onPress={connect} loading={busy} disabled={!token.trim()} />
          </Panel>
          <SettingSection>
            <SettingRow icon="unlink-outline" label={tr('settings.listenbrainz.disconnectListenbrainz')} destructive chevron={false} onPress={disconnect} />
          </SettingSection>
        </>
      );
    return (
      <View style={{ gap: t.space.md }}>
        <View style={{ alignItems: 'center', gap: t.space.sm, paddingTop: t.space.lg }}>
          <Icon name="headset-outline" size={t.isTV ? t.s(56) : 48} color={t.colors.primary} />
          <T variant="heading" center>
            ListenBrainz
          </T>
          <T tone="muted" center style={{ maxWidth: 420 }}>
            {tr('settings.listenbrainz.openSourceListenHistory')}
          </T>
        </View>
        <Input label={tr('settings.listenbrainz.userToken')} value={token} onChangeText={setToken} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder={tr('settings.listenbrainz.pasteYourToken')} />
        <T variant="small" tone="muted">
          {tr('settings.listenbrainz.findItOnListenbrainz')} {tr('settings.listenbrainz.userToken')}. {tr('settings.listenbrainz.storedNeverShown')}
        </T>
        {!t.isTV ? <Button label="listenbrainz.org/settings" icon="open-outline" variant="ghost" size="sm" onPress={() => void Linking.openURL('https://listenbrainz.org/settings/')} /> : null}
        <Button label={tr('settings.listenbrainz.selfHostedServer')} icon={advanced ? 'chevron-up' : 'chevron-down'} variant="ghost" size="sm" onPress={() => setAdvanced((v) => !v)} />
        {advanced ? (
          <>
            <Input label={tr('settings.listenbrainz.apiUrl')} value={serverUrl ?? status.serverUrl ?? ''} onChangeText={setServerUrl} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="https://api.listenbrainz.org" />
            <T variant="small" tone="muted">{tr('settings.listenbrainz.leaveEmptyForListenbrainz')}</T>
          </>
        ) : null}
        <Button label={tr('settings.listenbrainz.connectListenbrainz')} icon="link" onPress={connect} loading={busy} disabled={!token.trim()} block hasTVPreferredFocus />
      </View>
    );
  };

  return (
    <Screen>
      <ScreenHeader title="ListenBrainz" subtitle={tr('settings.connectedServices')} />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottomSpace, alignItems: t.isTV ? 'center' : undefined }}>
        <View style={{ width: '100%', maxWidth: t.isTV ? t.s(820) : 640, alignSelf: 'center' }}>
          {error ? (
            <T tone="danger" weight="600" center style={{ marginBottom: t.space.md }}>
              {error}
            </T>
          ) : null}
          {note ? (
            <T tone="success" weight="600" center style={{ marginBottom: t.space.md }}>
              {note}
            </T>
          ) : null}
          {body()}
        </View>
      </ScrollView>
    </Screen>
  );
}
