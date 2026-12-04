import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';
import type { BrandingAssetKind } from '@/api/types';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Img } from '@/components/Img';
import { SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { AdminPage, Body, Card, confirmAction, Note, notify, SaveBar, showError } from '@/admin/ui';
import { ASSETS, assetUrl } from '@/admin/branding/options';
import { ColorField, Hint, useBranding } from '@/admin/branding/studio';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

type ImagePickerModule = typeof import('expo-image-picker');
function imagePicker(): ImagePickerModule | null {
  if (Platform.isTV || Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-image-picker') as ImagePickerModule;
  } catch {
    return null;
  }
}

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/avif': 'avif' };

/** Logos, icons and backgrounds, uploaded from the photo library; the splash background colour. */
export default function BrandingAssets() {
  const t = useTheme();
  const { q, admin, publish } = useBranding();
  const [busy, setBusy] = useState<BrandingAssetKind | null>(null);
  const [splashBg, setSplashBg] = useState<string | null>(null);
  const [savingBg, setSavingBg] = useState(false);
  const storedBg = q.data?.splash.backgroundColor ?? '';
  useEffect(() => {
    if (q.data && splashBg === null) setSplashBg(q.data.splash.backgroundColor);
  }, [q.data, splashBg]);
  const picker = imagePicker();

  const upload = async (kind: BrandingAssetKind) => {
    if (!picker) return;
    const res = await picker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, preferredAssetRepresentationMode: picker.UIImagePickerPreferredAssetRepresentationMode.Compatible });
    const asset = res.canceled ? null : res.assets?.[0];
    if (!asset) return;
    setBusy(kind);
    try {
      const type = asset.mimeType ?? 'image/jpeg';
      const ext = EXT[type] ?? 'jpg';
      const name = asset.fileName && /\.[a-z0-9]{2,5}$/i.test(asset.fileName) ? asset.fileName : `${kind}.${ext}`;
      publish(await admin.uploadBrandingAsset(kind, { uri: asset.uri, name, type }));
      notify(tr('admin.branding.uploaded'));
    } catch (e) {
      showError(e);
    } finally {
      setBusy(null);
    }
  };
  const remove = async (kind: BrandingAssetKind, label: string) => {
    if (!(await confirmAction(tr('app.admin.removeAssetName', { name: label }), undefined, tr('item.remove')))) return;
    setBusy(kind);
    try {
      publish(await admin.deleteBrandingAsset(kind));
    } catch (e) {
      showError(e);
    } finally {
      setBusy(null);
    }
  };
  const saveBg = async () => {
    if (splashBg == null) return;
    setSavingBg(true);
    try {
      const b = await admin.updateBranding({ splash: { backgroundColor: splashBg.trim(), logoUrl: q.data?.splash.logoUrl ?? null } });
      publish(b);
      setSplashBg(b.splash.backgroundColor);
      notify(tr('admin.branding.brandingPublishedToEvery'));
    } catch (e) {
      showError(e);
    } finally {
      setSavingBg(false);
    }
  };
  const bgDirty = splashBg != null && splashBg !== storedBg;

  return (
    <AdminPage
      title={tr('admin.branding.assets')}
      refreshing={q.refreshing}
      onRefresh={() => void q.refresh()}
      footer={bgDirty ? <SaveBar dirty saving={savingBg} onSave={() => void saveBg()} onDiscard={() => setSplashBg(storedBg)} label={tr('admin.branding.publish')} /> : undefined}
    >
      {!picker ? <Note tone="warning">{tr('app.admin.noImagePicker')}</Note> : null}
      <Body q={q}>
        {(b) => (
          <>
            {ASSETS().map((a) => {
              const url = assetUrl(b, a.kind);
              return (
                <Card key={a.kind}>
                  <View style={{ flexDirection: 'row', gap: t.space.md, alignItems: 'center' }}>
                    <View style={{ width: a.wide ? 128 : 72, height: 72, borderRadius: 8, backgroundColor: t.colors.surfaceAlt, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
                      {busy === a.kind ? <ActivityIndicator color={t.colors.primary} /> : url ? <Img path={url} width={a.wide ? 128 : 72} contentFit="contain" style={{ width: '100%', height: '100%' }} /> : <Icon name="image-outline" size={26} color={t.colors.textMuted} />}
                    </View>
                    <View style={{ flex: 1, gap: 2 }}>
                      <T weight="700">{a.label}</T>
                      <Hint>{a.hint}</Hint>
                    </View>
                  </View>
                  <View style={{ flexDirection: 'row', gap: t.space.sm }}>
                    <Button icon="cloud-upload-outline" label={url ? tr('app.admin.replace') : tr('app.admin.upload')} size="sm" variant="secondary" disabled={!picker || !!busy} onPress={() => void upload(a.kind)} />
                    {url ? <Button icon="trash-outline" label={tr('item.remove')} size="sm" variant="ghost" disabled={!!busy} onPress={() => void remove(a.kind, a.label)} /> : null}
                  </View>
                </Card>
              );
            })}
            <SettingSection title={tr('admin.branding.splashBackground')}>
              <ColorField label={tr('admin.branding.behindTheSplashLogo')} value={splashBg ?? b.splash.backgroundColor} onChange={setSplashBg} />
            </SettingSection>
          </>
        )}
      </Body>
    </AdminPage>
  );
}
