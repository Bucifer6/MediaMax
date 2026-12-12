import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Platform, View } from 'react-native';
import { ApiError } from '@/api/client';
import { KeyboardAwareScrollView } from '@/components/KeyboardAware';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/components/Button';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Input } from '@/components/Input';
import { BrandMarkImage } from '@/components/BrandWordmark';
import { BackButton, FullBleed } from '@/components/Screen';
import { T } from '@/components/Text';
import { useDownloads } from '@/state/downloads';
import { useSession, type SavedServer } from '@/state/session';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';
import { openAppLink, PRIVACY_URL } from '@/appLinks';
import { confirmAction } from '@/admin/ui';
import { formatBytes } from '@/utils/format';

/** "This server has no secure connection: connect over plain HTTP on your local network?" */
function confirmPlainHttp(message: string): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(tr('app.connect.plainHttpTitle'), `${message}\n\n${tr('app.connect.plainHttpWarning')}`, [
      { text: tr('player.cancel'), style: 'cancel', onPress: () => resolve(false) },
      { text: tr('app.connect.connectAnyway'), onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) });
  });
}

export default function ConnectScreen() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { servers, server, addServer, selectServer, removeServer, status, lockServer } = useSession();
  const downloads = useDownloads();
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const connect = async () => {
    if (!url.trim()) return;
    setBusy(true);
    setError(null);
    try {
      try {
        await addServer(url);
      } catch (e) {
        // A server on the local network without HTTPS: connecting over plain HTTP is the person's choice.
        if (!(e instanceof ApiError && e.code === 'needs_http') || !(await confirmPlainHttp(e.message))) throw e;
        await addServer(url, { allowHttp: true });
      }
      setUrl('');
      router.replace('/login');
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'needs_http' ? null : e instanceof Error ? e.message : tr('app.connect.couldNotConnect'));
    } finally {
      setBusy(false);
    }
  };

  const pick = async (s: SavedServer) => {
    setBusy(true);
    await selectServer(s.id);
    setBusy(false);
    router.replace('/');
  };

  // Removing a server signs this device out of it and deletes its downloads (every user's) and unsent offline
  // changes: a single tap (or D-pad right then OK on a TV) must not do that, so say what goes and ask first.
  const remove = async (s: SavedServer) => {
    const usage = downloads.serverUsage(s.id);
    const lines = [tr('app.connect.removeServerSignsOut')];
    if (usage.count) lines.push(tr('app.connect.removeServerDownloads', { count: usage.count, size: formatBytes(usage.bytes) || '0 B' }));
    if (usage.unsent) lines.push(tr('app.connect.removeServerUnsent'));
    if (await confirmAction(tr('app.connect.removeServerTitle', { name: s.name }), lines.join('\n\n'), tr('item.remove'))) await removeServer(s.id);
  };

  const canGoBack = status === 'signed-in' && router.canGoBack();
  const contentWidth = t.isTV ? t.s(620) : Math.min(t.width - 32, 460);

  return (
    <View style={{ flex: 1, backgroundColor: t.colors.background }}>
      {/* The glow extends under the side safe areas; the form stays inside them. */}
      <FullBleed>
        <LinearGradient colors={[t.alpha(t.colors.primary, 0.35), 'transparent']} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: t.height * 0.55 }} />
      </FullBleed>
      <KeyboardAwareScrollView contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }}>
        {canGoBack ? (
          <View style={{ position: 'absolute', top: insets.top + 8, left: 8 }}>
            <BackButton />
          </View>
        ) : null}
        <View style={{ width: contentWidth, gap: t.space.lg }}>
          <View style={{ alignItems: 'center', gap: t.space.sm, marginBottom: t.space.md }}>
            <BrandMarkImage size={t.s(72)} />
            <T variant="hero" center>
              {servers.length ? tr('app.connect.yourServers') : tr('app.connect.connectToYourServer')}
            </T>
            <T tone="muted" center>
              {tr('app.connect.enterTheAddressOf')}{' '}
              <T tone="default" weight="700">
                192.168.1.20:8484
              </T>{' '}
              {tr('app.common.or')}{' '}
              <T tone="default" weight="700">
                media.example.com
              </T>
            </T>
          </View>

          {servers.length ? (
            <View style={{ gap: t.space.sm }}>
              {servers.map((s, i) => (
                <View key={s.id} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
                  <Focusable
                    onPress={() => pick(s)}
                    hasTVPreferredFocus={i === 0}
                    containerStyle={{ flex: 1 }}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, padding: t.space.md, borderRadius: t.radius, backgroundColor: t.colors.surface, borderWidth: 1, borderColor: s.id === server?.id ? t.colors.primary : t.colors.border }}
                  >
                    <View style={{ width: t.s(44), height: t.s(44), borderRadius: t.s(22), backgroundColor: t.alpha(t.colors.primary, 0.18), alignItems: 'center', justifyContent: 'center' }}>
                      <Icon name="server-outline" color={t.colors.primary} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <T weight="700" numberOfLines={1}>
                        {s.name}
                      </T>
                      <T variant="small" tone="muted" numberOfLines={1}>
                        {s.url}
                        {s.userName ? ` · ${s.userName}` : ''}
                      </T>
                    </View>
                    <Icon name="chevron-forward" color={t.colors.textMuted} />
                  </Focusable>
                  {!lockServer ? <Button icon="trash-outline" variant="secondary" accessibilityLabel={tr('admin.arrSettings.removeName', { name: s.name })} onPress={() => void remove(s)} /> : null}
                </View>
              ))}
            </View>
          ) : null}

          {!lockServer || !servers.length ? (
            <View style={{ gap: t.space.md, padding: t.space.lg, borderRadius: t.radius * 1.4, backgroundColor: t.alpha(t.colors.surface, 0.85), borderWidth: 1, borderColor: t.colors.border }}>
              <T variant="heading">{servers.length ? tr('app.connect.addAnotherServer') : tr('settings.security.serverAddress')}</T>
              <Input
                value={url}
                onChangeText={setUrl}
                placeholder="https://media.example.com"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType={Platform.OS === 'ios' ? 'url' : 'default'}
                returnKeyType="go"
                onSubmitEditing={connect}
                icon="globe-outline"
                autoFocus={!servers.length && !t.isTV}
              />
              {error ? (
                <T tone="danger" variant="small">
                  {error}
                </T>
              ) : null}
              <Button label={tr('app.connect.connect')} icon="arrow-forward" onPress={connect} loading={busy} block size="lg" hasTVPreferredFocus={!servers.length} />
            </View>
          ) : null}
          {PRIVACY_URL && !t.isTV ? (
            <Button label={tr('app.settings.privacyPolicy')} variant="ghost" size="sm" onPress={() => openAppLink(tr('app.settings.privacyPolicy'), PRIVACY_URL)} />
          ) : null}
        </View>
      </KeyboardAwareScrollView>
    </View>
  );
}
