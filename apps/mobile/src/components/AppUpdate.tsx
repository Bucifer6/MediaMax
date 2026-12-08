/**
 * Android (phones, Android TV, Fire TV): "Update available" for sideloaded builds. Asks the Vibe server for the
 * newest app build on the chosen channel (stable or beta, a per-device choice) and hands the APK to Android's own
 * installer through the download, so the app needs no install permission. Store builds never show this.
 */
import { useEffect, useState } from 'react';
import { Alert, Linking, Platform } from 'react-native';
import * as Application from 'expo-application';
import type { AppUpdateInfo } from '@/api/types';
import { SettingRow } from '@/components/SettingRow';
import { useApi } from '@/state/session';
import { getJSON, setJSON } from '@/api/storage';
import { compareVersions, versionCodeOf } from '@/utils/versions';
import { t as tr } from '@/i18n';
import { STORE_BUILD } from '@/storeBuild';

const CHANNEL_KEY = 'mm.app.updateChannel';
/**
 * Store builds (Google Play / Amazon; every build without EXPO_PUBLIC_VIBE_SIDELOAD=1, see src/storeBuild.ts) update
 * through the store, and a store-signed app could never install the GitHub release APKs (another signing key).
 */
const fromStore = () => STORE_BUILD;
/** The GitHub repository whose releases carry the APKs (a fork's release workflow sets its own). */
const UPDATE_REPO = process.env.EXPO_PUBLIC_VIBE_UPDATE_REPO || 'Bucifer6/MediaMax';

/**
 * Only the APK the release workflow publishes for this flavour and version, from the repository's own releases:
 * the URL comes from the connected server, and a rogue or compromised server must not hand out any other APK.
 * (Not hash-checked: Android's installer gets the file through the browser download, so the app never holds it;
 * the installer still refuses an APK signed with another key.)
 */
export function isExpectedApkUrl(url: string, version: string, flavor: 'tv' | 'phone'): boolean {
  const v = version.replace(/^v/i, '');
  // No "/" or other URL syntax in the version: it must not walk out of the release's folder.
  if (!/^[0-9A-Za-z.+-]+$/.test(v) || v.includes('..')) return false;
  const want = `https://github.com/${UPDATE_REPO}/releases/download/v${v}/vibe-android-${flavor}-${v}.apk`;
  return url.toLowerCase() === want.toLowerCase();
}

export function AppUpdateRows() {
  const api = useApi();
  const [channel, setChannel] = useState<'stable' | 'beta'>('stable');
  const [build, setBuild] = useState<AppUpdateInfo | null>(null);
  const [checked, setChecked] = useState(false);
  const current = Application.nativeApplicationVersion ?? '0.0.0';
  /** Release builds carry the release's build code (betas included); others fall back to the version name. */
  const currentCode = Number(Application.nativeBuildVersion) || 0;
  useEffect(() => {
    void getJSON<string>(CHANNEL_KEY, 'stable').then((c) => setChannel(c === 'beta' ? 'beta' : 'stable'));
  }, []);
  useEffect(() => {
    if (Platform.OS !== 'android' || fromStore()) return;
    let alive = true;
    api.get<{ build: AppUpdateInfo | null }>('/apps/latest', { flavor: Platform.isTV ? 'tv' : 'phone', channel })
      .then((r) => alive && setBuild(r.build))
      .catch(() => alive && setBuild(null))
      .finally(() => alive && setChecked(true));
    return () => {
      alive = false;
    };
  }, [api, channel]);
  if (Platform.OS !== 'android' || fromStore()) return null;
  const code = build ? versionCodeOf(build.version) : undefined;
  const newer = !!build && isExpectedApkUrl(build.url, build.version, Platform.isTV ? 'tv' : 'phone') && (code && currentCode ? code > currentCode : compareVersions(build.version, current) > 0);
  const download = async () => {
    try {
      await Linking.openURL(build!.url);
    } catch {
      // Android TV / Fire TV often have no browser: say where to get it (e.g. with the Downloader app).
      Alert.alert(tr('admin.plugins.updateTo', { version: build!.version }), tr('app.appUpdate.openAddress', { url: build!.url }));
    }
  };
  return (
    <>
      <SettingRow
        icon={newer ? 'cloud-download' : 'cloud-done-outline'}
        label={newer ? tr('admin.plugins.updateTo', { version: build!.version }) : tr('app.appUpdate.appUpdates')}
        value={!checked ? tr('app.appUpdate.checking') : newer ? `${build!.prerelease ? `${tr('app.appUpdate.beta')} ` : ''}${build!.sizeBytes ? `${Math.round(build!.sizeBytes / 1048576)} MB` : tr('item.download')}` : tr('app.appUpdate.upToDate', { current })}
        onPress={newer ? () => void download() : undefined}
        chevron={!!newer}
      />
      <SettingRow
        icon="flask-outline"
        label={tr('app.appUpdate.updateChannel')}
        value={channel === 'beta' ? tr('app.appUpdate.betaPreReleases') : tr('app.appUpdate.stable')}
        onPress={() => {
          const next = channel === 'beta' ? 'stable' : 'beta';
          setChannel(next);
          setChecked(false);
          void setJSON(CHANNEL_KEY, next);
        }}
      />
    </>
  );
}
