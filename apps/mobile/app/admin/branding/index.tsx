import { router } from 'expo-router';
import { View } from 'react-native';
import { SettingSection } from '@/components/SettingRow';
import { Img } from '@/components/Img';
import { T } from '@/components/Text';
import { ActionRow, AdminPage, Badge, Badges, Body, Card } from '@/admin/ui';
import { ThemeSwatches, useBranding } from '@/admin/branding/studio';
import { ASSETS, assetUrl } from '@/admin/branding/options';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

/** Branding studio: the server's look for every app, split into the web studio's tabs. */
export default function AdminBranding() {
  const t = useTheme();
  const { q } = useBranding();
  const go = (p: string) => () => router.push(`/admin/branding/${p}` as never);
  return (
    <AdminPage title={tr('admin.branding.brandingStudio')} refreshing={q.refreshing} onRefresh={() => void q.refresh()}>
      <Body q={q}>
        {(b) => {
          const current = b.themes.find((x) => x.id === b.defaultThemeId) ?? b.themes[0];
          const logo = b.logoWideUrl ?? b.logoUrl;
          const assets = ASSETS().filter((a) => assetUrl(b, a.kind)).length;
          const rows = b.homeRows.filter((r) => r.enabled).length;
          const features = Object.values(b.features).filter(Boolean).length;
          return (
            <>
              <T variant="small" tone="muted" style={{ fontWeight: '400' }}>
                {tr('admin.branding.everythingHereIsServed')}
              </T>
              <Card>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md }}>
                  {logo ? <Img path={logo} width={120} contentFit="contain" style={{ width: 120, height: 40 }} /> : null}
                  <View style={{ flex: 1, gap: 2 }}>
                    <T weight="700" numberOfLines={1}>
                      {b.serverName}
                    </T>
                    {b.tagline ? (
                      <T variant="small" tone="muted" numberOfLines={2}>
                        {b.tagline}
                      </T>
                    ) : null}
                  </View>
                </View>
                {current ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
                    <ThemeSwatches theme={current} />
                    <T variant="small" style={{ flex: 1 }} numberOfLines={1}>
                      {current.name}
                    </T>
                  </View>
                ) : null}
                <Badges>
                  {b.activeThemeScheduleId ? <Badge tone="primary" label={tr('admin.branding.seasonalNow')} /> : null}
                  {b.allowUserThemes ? <Badge label={tr('admin.branding.letUsersChooseA')} /> : null}
                </Badges>
              </Card>
              <SettingSection>
                <ActionRow icon="sparkles-outline" label={tr('admin.branding.starterLooks')} detail={tr('admin.branding.pickAStartingPoint')} onPress={go('looks')} />
                <ActionRow icon="color-palette-outline" label={tr('settings.theme')} detail={current?.name} onPress={go('themes')} />
                <ActionRow icon="image-outline" label={tr('admin.branding.assets')} detail={`${assets} / ${ASSETS().length}`} onPress={go('assets')} />
                <ActionRow icon="text-outline" label={tr('admin.branding.text')} detail={b.serverName} onPress={go('text')} />
                <ActionRow icon="albums-outline" label={tr('admin.branding.homeRows')} detail={`${rows} / ${b.homeRows.length}`} onPress={go('rows')} />
                <ActionRow icon="flag-outline" label={tr('admin.branding.features')} detail={`${features} / ${Object.keys(b.features).length}`} onPress={go('features')} />
                <ActionRow icon="code-slash-outline" label={tr('admin.branding.customCss')} detail={b.customCss.trim() ? b.customCss.trim().split('\n')[0]!.slice(0, 80) : '—'} onPress={go('css')} />
              </SettingSection>
            </>
          );
        }}
      </Body>
    </AdminPage>
  );
}
