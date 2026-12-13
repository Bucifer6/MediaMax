import Constants from 'expo-constants';
import { AppUpdateRows } from '@/components/AppUpdate';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, Linking, Platform, ScrollView, View } from 'react-native';
import { account } from '@/api/account';
import { aiFeatures, setAiConsent } from '@/api/ai';
import { recipientsText } from '@/ai/consentGate';
import { appVersion } from '@/api/device';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Img } from '@/components/Img';
import { Input } from '@/components/Input';
import { OptionSheet } from '@/components/OptionSheet';
import { Screen, ScreenHeader } from '@/components/Screen';
import { SettingRow, SettingSection } from '@/components/SettingRow';
import { useTabBarSpace, useVisibleTabs } from '@/components/TabBar';
import { T } from '@/components/Text';
import { DOWNLOAD_QUALITIES, qualityLabel, useDownloads } from '@/state/downloads';
import { setKeepReady, useKeepReadySetting } from '@/state/songCache';
import { KEEP_READY_CHOICES, KEEP_READY_DEFAULT } from '@/player/keepReady';
import { useCapabilities, useSession } from '@/state/session';
import { backFromTab } from '@/state/tabsBridge';
import { useTheme } from '@/theme';
import { tabHref } from '@/utils/chrome';
import { formatBytes } from '@/utils/format';
import { webBrowser } from '@/utils/browser';
import { CREDITS_URL, openAppLink, PRIVACY_URL, SUPPORT_URL } from '@/appLinks';
import { deviceLocale, LOCALES, t as tr } from '@/i18n';
import { useTabScrollRef } from '@/components/useTabScrollRef';
import type { ScrollViewInstance } from 'react-native';

type ImagePickerModule = typeof import('expo-image-picker');

/** expo-image-picker is phone-only (no tvOS pod), so load it lazily. */
function imagePicker(): ImagePickerModule | null {
  if (Platform.isTV || Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-image-picker') as ImagePickerModule;
  } catch {
    return null;
  }
}

export default function SettingsScreen() {
  const scrollRef = useTabScrollRef<ScrollViewInstance>();
  const t = useTheme();
  const { user, server, info, branding, device, api, signOut, switchProfile, refreshUser, lockServer, updatePreferences } = useSession();
  const caps = useCapabilities();
  // Viewers see Trakt and SIMKL only once the admin has set them up (admins keep both rows, to set them up). If the
  // status can't be read, the row stays.
  const viewer = !!user && !user.isAdmin;
  const trakt = useQuery(viewer ? 'trakt:available' : null, (a) => a.trakt(), { staleMs: 300000 });
  const simkl = useQuery(viewer && !t.isTV ? 'simkl:available' : null, (a) => account(a).simkl(), { staleMs: 300000 });
  // Hosted AI services this server uses for Ask, the AI DJ and recaps, and whether this person allowed them.
  const ai = useQuery(user ? 'ai:features' : null, (a) => aiFeatures(a), { staleMs: 60000 });
  const hostedAi = ai.data?.hosted?.length ? ai.data : null;
  const showTrakt = !viewer || !!trakt.data?.available || (!!trakt.error && !trakt.data);
  const showSimkl = !viewer || !!simkl.data?.available || (!!simkl.error && !simkl.data);
  const downloads = useDownloads();
  const bottom = useTabBarSpace();
  const [editing, setEditing] = useState(false);
  const [qualitySheet, setQualitySheet] = useState(false);
  const [networkSheet, setNetworkSheet] = useState(false);
  const [keepReadySheet, setKeepReadySheet] = useState(false);
  const keepReady = useKeepReadySetting() ?? KEEP_READY_DEFAULT;
  const songsLabel = (n: number) => (n ? tr('app.musicDetail.songs', { count: n }) : tr('settings.off'));
  const [languageSheet, setLanguageSheet] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [name, setName] = useState(user?.displayName ?? '');
  const theme = branding?.themes.find((x) => x.id === (branding.allowUserThemes ? user?.preferences.themeId : null)) ?? branding?.themes.find((x) => x.id === branding.defaultThemeId);
  const prefs = user?.preferences;
  const langName = (code: string) => LOCALES.find((l) => l.code === code)?.name ?? code;
  const deviceLabel = tr('settings.languageDevice', { name: langName(deviceLocale()) });
  const languageValue = prefs?.uiLanguage ? langName(prefs.uiLanguage) : deviceLabel;

  // While online on phones Settings is not a tab: More and Home's account button open it, so it needs a way back
  // (iOS had none), as Downloads does. Back goes to where it was opened from, else to More.
  const visibleTabs = useVisibleTabs();
  const isTab = visibleTabs('settings');
  const goBack = useCallback(() => router.navigate(tabHref(backFromTab('settings') ?? 'more') as never), []);
  const showBack = !isTab && !t.isTV && visibleTabs('more');
  useFocusEffect(
    useCallback(() => {
      if (!showBack) return;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        goBack();
        return true;
      });
      return () => sub.remove();
    }, [showBack, goBack]),
  );

  const startEditing = () => {
    // Start from the current name (not one typed and abandoned earlier, or changed on another device).
    setName(user?.displayName ?? '');
    setEditing(true);
  };
  const nameValid = !!name.trim() && name.trim() !== (user?.displayName ?? '');
  const saveName = async () => {
    if (!api || !name.trim()) return;
    if (name.trim() === (user?.displayName ?? '')) {
      setEditing(false);
      return;
    }
    try {
      await api.updateMe({ displayName: name.trim() });
      await refreshUser();
      setEditing(false);
    } catch (e) {
      Alert.alert(tr('app.settings.couldNotSave'), e instanceof Error ? e.message : '');
    }
  };

  const pickAvatar = async () => {
    const picker = imagePicker();
    if (!api || !picker) return;
    const res = await picker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.85 });
    const asset = res.canceled ? null : res.assets?.[0];
    if (!asset) return;
    setAvatarBusy(true);
    try {
      const type = asset.mimeType ?? 'image/jpeg';
      await api.uploadAvatar({ uri: asset.uri, name: asset.fileName ?? `avatar.${type.split('/')[1] ?? 'jpg'}`, type });
      await refreshUser();
    } catch (e) {
      Alert.alert(tr('app.settings.couldNotUpdatePicture'), e instanceof Error ? e.message : '');
    } finally {
      setAvatarBusy(false);
    }
  };

  const removeAvatar = async () => {
    if (!api) return;
    setAvatarBusy(true);
    try {
      await api.removeAvatar();
      await refreshUser();
    } catch (e) {
      Alert.alert(tr('app.settings.couldNotRemovePicture'), e instanceof Error ? e.message : '');
    } finally {
      setAvatarBusy(false);
    }
  };

  const canEditAvatar = !t.isTV && !!imagePicker();
  const editAvatar = () =>
    Alert.alert(tr('admin.users.profilePicture'), undefined, [
      { text: tr('app.settings.choosePhoto'), onPress: () => void pickAvatar() },
      ...(user?.avatarUrl ? [{ text: tr('app.settings.removePhoto'), style: 'destructive' as const, onPress: () => void removeAvatar() }] : []),
      { text: tr('player.cancel'), style: 'cancel' as const },
    ]);

  const confirmSignOut = () => {
    if (t.isTV) return void signOut();
    Alert.alert(tr('app.settings.signOut'), tr('app.settings.signOutOf', { name: server?.name ?? tr('app.settings.thisServer') }), [
      { text: tr('player.cancel'), style: 'cancel' },
      { text: tr('settings.signOut'), style: 'destructive', onPress: () => void signOut() },
    ]);
  };

  // The server's Help Centre, read in the app (phones and TVs: TVs have no browser).
  const openHelp = () => router.push('/help' as never);

  // A readable column on TVs, tablets and unfolded foldables (rows 1000+ pt wide put labels and values far apart).
  const maxW = t.isTV ? t.s(820) : t.wide ? 720 : undefined;
  return (
    <Screen padTop={!t.isTV}>
      <ScrollView contentContainerStyle={{ paddingBottom: bottom, paddingHorizontal: t.space.gutter, alignItems: t.isTV || t.wide ? 'center' : undefined }} ref={scrollRef}>
        <View style={{ width: '100%', maxWidth: maxW }}>
          {/* The header has its own side padding: undo the list's, so the title lines up with the other tabs'. */}
          <View style={{ marginHorizontal: t.isTV ? 0 : -t.space.gutter }}>
            <ScreenHeader title={tr('nav.settings')} back={showBack} onBack={goBack} />
          </View>
          {/* Account */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, padding: t.space.md, borderRadius: t.radius, backgroundColor: t.colors.surface, marginBottom: t.space.lg }}>
            <Focusable onPress={canEditAvatar ? editAvatar : undefined} disabled={!canEditAvatar || avatarBusy} ring={false} accessibilityLabel={tr('app.settings.changeProfilePicture')} style={{ width: t.s(60), height: t.s(60), borderRadius: t.s(30), backgroundColor: t.colors.primary, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
              {user?.avatarUrl ? <Img path={user.avatarUrl} width={60} style={{ width: '100%', height: '100%' }} /> : <T variant="title" color={t.colors.primaryText}>{user?.displayName?.slice(0, 1).toUpperCase()}</T>}
              {avatarBusy ? (
                <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.4)' }}>
                  <ActivityIndicator color="#fff" />
                </View>
              ) : canEditAvatar ? (
                <View style={{ position: 'absolute', right: 0, bottom: 0, left: 0, alignItems: 'center', paddingVertical: 2, backgroundColor: 'rgba(0,0,0,0.45)' }}>
                  <Icon name="camera-outline" size={12} color="#fff" />
                </View>
              ) : null}
            </Focusable>
            <View style={{ flex: 1, gap: 2 }}>
              {editing ? (
                <Input value={name} onChangeText={setName} autoFocus returnKeyType="done" onSubmitEditing={saveName} accessibilityLabel={tr('app.settings.editName')} placeholder={user?.displayName ?? undefined} />
              ) : (
                <T variant="heading" numberOfLines={1}>
                  {user?.displayName}
                </T>
              )}
              <T variant="small" tone="muted" numberOfLines={1}>
                @{user?.username} · {server?.name}
                {user?.isAdmin ? ` ${tr('app.settings.admin')}` : ''}
              </T>
            </View>
            {editing ? (
              <View style={{ gap: t.space.xs }}>
                <Button label={tr('settings.audio.save')} size="sm" onPress={saveName} disabled={!nameValid} />
                <Button label={tr('player.cancel')} size="sm" variant="ghost" onPress={() => setEditing(false)} />
              </View>
            ) : (
              <Button icon="create-outline" variant="secondary" size="sm" onPress={startEditing} accessibilityLabel={tr('app.settings.editName')} />
            )}
          </View>
          {user?.isAdmin && !t.isTV ? <SettingSection><SettingRow icon="shield-checkmark-outline" label={tr('app.admin.serverAdmin')} value={tr('app.admin.serverAdminDetail')} onPress={() => router.push('/admin' as never)} /></SettingSection> : null}

          <SettingSection title={tr('app.settings.appearancePlayback')}>
            <SettingRow icon="color-palette-outline" label={tr('settings.theme')} value={branding?.allowUserThemes ? theme?.name : tr('app.settings.setByServer', { name: theme?.name ?? tr('admin.overview.server') })} onPress={branding?.allowUserThemes ? () => router.push('/settings/theme' as never) : undefined} hasTVPreferredFocus />
            <SettingRow icon="play-circle-outline" label={tr('player.stat.playback')} value={prefs?.maxBitrate ? tr('app.videoPlayerScreen.mbps', { value: String(Math.round(prefs.maxBitrate / 1000)) }) : prefs?.autoQuality !== false ? tr('player.auto') : tr('app.settings.originalQuality')} onPress={() => router.push('/settings/playback' as never)} />
            <SettingRow icon="language-outline" label={tr('settings.language')} value={languageValue} onPress={() => setLanguageSheet(true)} />
            <SettingRow icon="grid-outline" label={tr('home.customizeHome')} onPress={() => router.push('/settings/home' as never)} />
          </SettingSection>

          <SettingSection title={tr('app.settings.forYou')}>
            <SettingRow icon="sparkles-outline" label={tr('app.settings.yourYear')} value={tr('app.settings.yourStatsWrappedStyle')} onPress={() => router.push('/settings/wrapped' as never)} />
            <SettingRow icon="mic-outline" label={tr('nav.podcasts')} value={tr('app.settings.searchSubscriptions')} onPress={() => router.push('/podcasts' as never)} />
            {caps.requests ? <SettingRow icon="paper-plane-outline" label={user?.isAdmin ? tr('admin.branding.requests') : tr('web.requests.myRequests')} value={user?.isAdmin ? tr('app.settings.reviewAndApprove') : tr('app.settings.moviesShowsYouAsked')} onPress={() => router.push('/requests' as never)} /> : null}
            {caps.syncPlay ? <SettingRow icon="people-outline" label={tr('app.settings.joinWatchParty')} value={tr('app.settings.enterACode')} onPress={() => router.push('/watch-party' as never)} /> : null}
          </SettingSection>

          <SettingSection title={tr('settings.connectedServices')}>
            {showTrakt ? <SettingRow icon="sync-circle-outline" label="Trakt" value={tr('app.settings.scrobbleYourWatchHistory')} onPress={() => router.push('/settings/trakt' as never)} /> : null}
            {caps.music ? <SettingRow icon="musical-notes-outline" label="Last.fm" value={tr('app.settings.scrobbleYourMusic')} onPress={() => router.push('/settings/lastfm' as never)} /> : null}
            {!t.isTV && showSimkl ? <SettingRow icon="checkmark-done-circle-outline" label="SIMKL" value={tr('app.settings.simklValue')} onPress={() => router.push('/settings/simkl' as never)} /> : null}
            {!user?.isKids ? <SettingRow icon="download-outline" label={tr('web.historyImport.title')} value="Plex · Jellyfin · Emby" onPress={() => router.push('/settings/history-import' as never)} /> : null}
            {caps.music && !t.isTV ? <SettingRow icon="headset-outline" label="ListenBrainz" value={tr('app.settings.scrobbleYourMusic')} onPress={() => router.push('/settings/listenbrainz' as never)} /> : null}
          </SettingSection>

          {hostedAi && api ? (
            <SettingSection title={tr('app.aiConsent.section')}>
              <SettingRow
                icon="sparkles-outline"
                label={tr('app.aiConsent.setting')}
                toggle={hostedAi.consent === true}
                onToggle={(v) => void setAiConsent(api, v).then((f) => ai.setData(() => f)).catch(() => Alert.alert(tr('app.aiConsent.saveFailed')))}
              />
              <T variant="small" tone="muted" style={{ paddingHorizontal: t.space.md, paddingVertical: t.space.sm }}>
                {tr('app.aiConsent.settingHint', { services: recipientsText(hostedAi.hosted) })}
              </T>
            </SettingSection>
          ) : null}
          {user ? (
            <SettingSection title={tr('admin.serverSettings.notifications')}>
              <SettingRow icon="notifications-outline" label={tr('settings.notifications')} value={tr('settings.notifications.subtitle')} onPress={() => router.push('/settings/notifications' as never)} />
            </SettingSection>
          ) : null}
          <SettingSection title={tr('settings.devices')}>
            {t.isTV ? <SettingRow icon="phone-portrait-outline" label={tr('player.phoneRemote')} value={tr('app.settings.scanAQrCode')} onPress={() => router.push('/pair-phone' as never)} /> : null}
            {caps.linkCodes && !t.isTV ? <SettingRow icon="tv-outline" label={tr('app.settings.linkATv')} value={tr('app.settings.enterACode')} onPress={() => router.push('/link-tv' as never)} /> : null}
            <SettingRow icon="phone-portrait-outline" label={tr('settings.signedInDevices')} onPress={() => router.push('/settings/devices' as never)} />
            {downloads.supported && (caps.downloads || downloads.records.length) ? <SettingRow icon="download-outline" label={tr('settings.downloads')} value={formatBytes(downloads.totalBytes) || tr('settings.subtitles.off')} onPress={() => router.push('/(tabs)/downloads')} /> : null}
            {downloads.supported && caps.downloads ? <SettingRow icon="film-outline" label={tr('app.settings.downloadQuality')} value={qualityLabel(downloads.defaultQuality)} onPress={() => setQualitySheet(true)} /> : null}
            {downloads.supported && caps.downloads ? <SettingRow icon="wifi-outline" label={tr('app.settings.downloadOver')} value={downloads.smart.wifiOnly ? tr('app.settings.wifiOnly') : tr('app.settings.wifiAndMobileData')} onPress={() => setNetworkSheet(true)} /> : null}
            {downloads.supported && caps.downloads && caps.music ? <SettingRow icon="musical-notes-outline" label={tr('app.settings.songsKeptReady')} value={songsLabel(keepReady)} onPress={() => setKeepReadySheet(true)} /> : null}
          </SettingSection>

          <SettingSection title={tr('settings.account')}>
            {caps.profilePicker || user?.profileCount || user?.parentUserId ? (
              <SettingRow icon="people-outline" label={tr('settings.profiles.switchProfile')} onPress={() => void switchProfile()} />
            ) : (
              <SettingRow icon="people-outline" label={tr('settings.profiles')} value={tr('app.settings.addProfilesForEveryone')} onPress={() => void switchProfile({ manage: true })} />
            )}
            {!t.isTV ? <SettingRow icon="shield-checkmark-outline" label={tr('settings.accountSecurity')} onPress={() => router.push('/settings/security' as never)} /> : null}
            {!lockServer ? <SettingRow icon="server-outline" label={tr('app.settings.switchServer')} value={server?.name} onPress={() => router.push('/connect')} /> : null}
            <SettingRow icon="log-out-outline" label={tr('settings.signOut')} destructive onPress={confirmSignOut} chevron={false} />
          </SettingSection>

          <SettingSection title={tr('app.settings.about')}>
            <SettingRow label={tr('admin.overview.server')} value={`${info?.name ?? server?.name ?? ''} ${info?.version ? `v${info.version}` : ''}`} chevron={false} />
            <SettingRow label={tr('admin.security.address')} value={server?.url} chevron={false} />
            <SettingRow label={tr('admin.arrSettings.app')} value={`${Constants.expoConfig?.name ?? 'Vibe'} ${appVersion()} · ${device?.platform ?? Platform.OS}`} chevron={false} />
            <AppUpdateRows />
            {PRIVACY_URL && !t.isTV ? (
              <SettingRow icon="document-text-outline" label={tr('app.settings.privacyPolicy')} onPress={() => openAppLink(tr('app.settings.privacyPolicy'), PRIVACY_URL)} />
            ) : null}
            {SUPPORT_URL && !t.isTV ? (
              <SettingRow icon="chatbubble-ellipses-outline" label={tr('app.settings.appSupport')} onPress={() => openAppLink(tr('app.settings.appSupport'), SUPPORT_URL)} />
            ) : null}
            {CREDITS_URL && !t.isTV ? (
              <SettingRow icon="ribbon-outline" label={tr('app.settings.creditsAndLicences')} onPress={() => openAppLink(tr('app.settings.creditsAndLicences'), CREDITS_URL)} />
            ) : null}
            <SettingRow label={tr('admin.devices.device')} value={device?.deviceName} chevron={false} />
            <SettingRow icon="help-circle-outline" label={tr('nav.help')} value={tr('app.settings.guidesAndTroubleshooting')} onPress={openHelp} />
            {branding?.supportUrl && !t.isTV && /^(https?:\/\/|mailto:)/i.test(branding.supportUrl) ? (
              <SettingRow icon="help-buoy-outline" label={tr('nav.contactSupport')} onPress={() => void Linking.openURL(branding.supportUrl!).catch(() => undefined)} />
            ) : null}
          </SettingSection>
          {branding?.footerText ? (
            <T variant="small" tone="muted" center style={{ marginTop: t.space.sm }}>
              {branding.footerText}
            </T>
          ) : null}
          <T variant="caption" tone="muted" center style={{ marginTop: t.space.sm, opacity: 0.6 }}>
            {tr('app.settings.deviceId')} {device?.deviceId.slice(0, 8)}
          </T>
        </View>
      </ScrollView>
      <OptionSheet
        visible={languageSheet}
        title={tr('settings.language')}
        options={[
          { key: '', label: deviceLabel, selected: !prefs?.uiLanguage },
          ...LOCALES.map((l) => ({ key: l.code as string, label: l.name, selected: prefs?.uiLanguage === l.code })),
        ]}
        onSelect={(k) => {
          setLanguageSheet(false);
          void updatePreferences({ uiLanguage: k || null });
        }}
        onClose={() => setLanguageSheet(false)}
      />
      <OptionSheet
        visible={qualitySheet}
        title={tr('app.settings.defaultDownloadQuality')}
        options={DOWNLOAD_QUALITIES.map((q) => ({ key: q.key, label: q.label, description: q.description, selected: q.key === downloads.defaultQuality }))}
        onSelect={(k) => {
          downloads.setDefaultQuality(k);
          setQualitySheet(false);
        }}
        onClose={() => setQualitySheet(false)}
      />
      {/* Every download (music, video, smart downloads) waits for Wi-Fi unless mobile data is allowed here (canTransfer). */}
      <OptionSheet
        visible={networkSheet}
        title={tr('app.settings.downloadOver')}
        options={[
          { key: 'wifi', label: tr('app.settings.wifiOnly'), description: tr('app.settings.wifiOnlyHint'), selected: downloads.smart.wifiOnly },
          { key: 'any', label: tr('app.settings.wifiAndMobileData'), description: tr('app.settings.mobileDataHint'), selected: !downloads.smart.wifiOnly },
        ]}
        onSelect={(k) => {
          downloads.setSmart({ wifiOnly: k === 'wifi' });
          setNetworkSheet(false);
        }}
        onClose={() => setNetworkSheet(false)}
      />
      {/* The next songs of the queue are saved in the app's cache on any network (src/state/songCache.ts). */}
      <OptionSheet
        visible={keepReadySheet}
        title={tr('app.settings.songsKeptReady')}
        sections={[
          { options: [{ key: 0, label: songsLabel(0), description: tr('app.settings.songsKeptReadyOffHint'), selected: keepReady === 0 }] },
          {
            title: tr('app.settings.songsKeptReadySavedAhead'),
            options: KEEP_READY_CHOICES.filter((n) => n > 0).map((n) => ({ key: n, label: songsLabel(n), selected: keepReady === n })),
          },
        ]}
        onSelect={(n) => {
          setKeepReady(n);
          setKeepReadySheet(false);
        }}
        onClose={() => setKeepReadySheet(false)}
      />
    </Screen>
  );
}
