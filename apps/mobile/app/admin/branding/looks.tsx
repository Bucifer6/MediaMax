import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import type { StarterLook, Theme } from '@/api/types';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { T } from '@/components/Text';
import { AdminPage, Badge, Body, Card, confirmAction, notify, showError } from '@/admin/ui';
import { Hint, ThemeSwatches, useBranding } from '@/admin/branding/studio';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

/** A miniature of a look: its theme's colours, hero and two rows of cards. */
function LookPreview({ look, theme }: { look: StarterLook; theme: Theme }) {
  const c = theme.colors;
  const posterR = theme.posterShape === 'pill' ? 999 : theme.posterShape === 'square' ? 2 : Math.min(theme.radius, 8);
  const rows = look.homeRows.filter((r) => r.enabled && r.type !== 'hero').slice(0, 2);
  const cards = theme.cardSize === 'large' ? 4 : theme.cardSize === 'small' ? 7 : 5;
  const hero = theme.heroStyle !== 'none' && look.homeRows.some((r) => r.type === 'hero' && r.enabled);
  return (
    <View style={{ backgroundColor: c.background, borderRadius: 10, padding: 8, gap: 6 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {hero ? (
        <View style={{ height: 44, borderRadius: Math.min(theme.radius, 12), backgroundColor: c.surfaceAlt, justifyContent: 'flex-end', padding: 6 }}>
          <View style={{ alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 2, borderRadius: Math.min(theme.radius, 8), backgroundColor: c.primary }}>
            <T variant="caption" color={c.primaryText}>
              {tr('common.play')}
            </T>
          </View>
        </View>
      ) : null}
      {rows.map((r) => (
        <View key={r.id} style={{ gap: 3 }}>
          <T variant="caption" color={c.textMuted} numberOfLines={1}>
            {r.title || tr('admin.branding.recentlyAdded')}
          </T>
          <View style={{ flexDirection: 'row', gap: 4 }}>
            {Array.from({ length: cards }, (_, i) => (
              <View key={i} style={{ flex: 1, aspectRatio: 2 / 3, borderRadius: posterR, backgroundColor: i % 2 ? c.surfaceAlt : c.surface, borderWidth: 0.5, borderColor: c.border }} />
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

/** Starter looks: a theme, home rows and features in one go. */
export default function BrandingLooks() {
  const t = useTheme();
  const { q: branding, admin, publish } = useBranding();
  const looks = useQuery('admin:branding:looks', () => admin.looks());
  const [busy, setBusy] = useState<string | null>(null);
  const apply = async (l: StarterLook) => {
    if (!(await confirmAction(tr('admin.branding.applyName', { name: l.name }), tr('admin.branding.thisSetsTheDefault'), tr('admin.branding.applyLook'), false))) return;
    setBusy(l.id);
    try {
      publish(await admin.applyLook(l.id));
      notify(tr('admin.branding.nameAppliedToEvery', { name: l.name }));
      router.back();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(null);
    }
  };
  return (
    <AdminPage title={tr('admin.branding.starterLooks')} refreshing={looks.refreshing} onRefresh={() => void looks.refresh()}>
      <Hint>{tr('admin.branding.pickAStartingPoint')}</Hint>
      <Body q={looks} empty={{ when: (d) => !d.length, title: tr('admin.branding.starterLooks'), icon: 'sparkles-outline' }}>
        {(list) =>
          list.map((l) => {
            const theme = branding.data?.themes.find((x) => x.id === l.themeId);
            if (!theme) return null;
            const rows = l.homeRows.filter((r) => r.enabled && r.type !== 'hero').length;
            return (
              <Card key={l.id}>
                <LookPreview look={l} theme={theme} />
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
                  <T weight="700" style={{ flex: 1 }}>
                    {l.name}
                  </T>
                  {branding.data?.baseThemeId === l.themeId ? <Badge tone="primary" label={tr('item.default')} /> : null}
                </View>
                <Hint>{l.description}</Hint>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
                  <ThemeSwatches theme={theme} size={14} />
                  <T variant="caption" tone="muted" style={{ flex: 1, fontWeight: '400' }} numberOfLines={1}>
                    {tr('admin.branding.themeNameLengthHome', { name: theme.name, length: rows })}
                  </T>
                  <Button label={tr('admin.branding.apply')} size="sm" loading={busy === l.id} disabled={!!busy} onPress={() => void apply(l)} />
                </View>
              </Card>
            );
          })
        }
      </Body>
    </AdminPage>
  );
}
