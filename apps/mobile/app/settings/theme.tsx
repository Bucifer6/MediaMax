import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import type { Theme } from '@/api/types';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Screen, ScreenHeader } from '@/components/Screen';
import { EmptyState } from '@/components/States';
import { T } from '@/components/Text';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { setMatchSystem, useMatchSystem } from '@/theme/appearance';
import { canMatchSystem } from '@/theme/systemTheme';
import { t as tr } from '@/i18n';
import { useStackBottomSpace } from '@/components/StackSpace';

export default function ThemeScreen() {
  const t = useTheme();
  const bottomSpace = useStackBottomSpace(t.space.xxl);
  const { branding, user, updatePreferences } = useSession();
  const [error, setError] = useState<string | null>(null);
  const matchSystem = useMatchSystem();
  if (!branding?.allowUserThemes) return <Screen><ScreenHeader title={tr('settings.theme')} /><EmptyState icon="color-palette-outline" title={tr('app.theme.themeSetByYour')} message={tr('app.theme.yourAdministratorHasChosen')} /></Screen>;
  const current = user?.preferences.themeId ?? null;
  const cols = t.isTV ? 4 : t.wide ? 3 : 2;
  const w = Math.floor((t.width - t.space.gutter * 2 - t.card.gap * (cols - 1)) / cols);

  // `system`: no theme of its own, follow the device's light/dark setting; `null`: the server default as it is.
  const choose = async (id: string | null | 'system') => {
    setError(null);
    if (id === 'system' || id === null) setMatchSystem(id === 'system');
    const themeId = id === 'system' ? null : id;
    if (themeId === current) return;
    try {
      await updatePreferences({ themeId });
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('app.settings.couldNotSave'));
    }
  };

  const defaultTheme = branding.themes.find((x) => x.id === branding.defaultThemeId);
  const showSystem = canMatchSystem(branding);
  const lightTheme = branding.themes.find((x) => x.mode === 'light');
  const darkTheme = branding.themes.find((x) => x.mode !== 'light');
  return (
    <Screen>
      <ScreenHeader title={tr('settings.theme')} subtitle={tr('app.theme.changesApplyInstantly')} />
      {error ? <T tone="danger" style={{ paddingHorizontal: t.space.gutter }}>{error}</T> : null}
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottomSpace, flexDirection: 'row', flexWrap: 'wrap', gap: t.card.gap, rowGap: t.space.lg }}>
        {showSystem && lightTheme && darkTheme ? (
          <ThemeCard theme={darkTheme} split={lightTheme} label={tr('settings.matchSystem')} detail={tr('settings.matchSystemDetail')} width={w} selected={current === null && matchSystem} onPress={() => choose('system')} preferred />
        ) : null}
        {defaultTheme ? <ThemeCard theme={defaultTheme} label={tr('app.theme.serverDefault', { name: defaultTheme.name })} width={w} selected={current === null && !(showSystem && matchSystem)} onPress={() => choose(null)} preferred={!showSystem} /> : null}
        {branding.themes.map((th) => (
          <ThemeCard key={th.id} theme={th} label={th.name} width={w} selected={current === th.id} onPress={() => choose(th.id)} />
        ))}
      </ScrollView>
    </Screen>
  );
}

function ThemeCard({ theme, split, label, detail, width, selected, onPress, preferred }: { theme: Theme; split?: Theme; label: string; detail?: string; width: number; selected: boolean; onPress: () => void; preferred?: boolean }) {
  const t = useTheme();
  const c = theme.colors;
  const h = Math.round(width * 0.66);
  const r = theme.posterShape === 'square' ? 2 : theme.posterShape === 'pill' ? 999 : Math.min(theme.radius, 14);
  return (
    <View style={{ width, gap: t.space.xs }}>
      <Focusable
        onPress={onPress}
        hasTVPreferredFocus={preferred}
        ringRadius={t.radius}
        accessibilityRole="radio"
        accessibilityState={{ checked: selected }}
        accessibilityLabel={detail ? `${label}, ${detail}` : label}
        style={{ width, height: h, borderRadius: t.radius, overflow: 'hidden', backgroundColor: c.background, borderWidth: selected ? 3 : 1, borderColor: selected ? t.colors.primary : t.colors.border, padding: 10, gap: 8 }}>
        {/* "Match system": the light theme's background on the right half. */}
        {split ? <View style={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: '50%', backgroundColor: split.colors.background }} /> : null}
        <View style={{ height: 10, width: '40%', borderRadius: 5, backgroundColor: c.text, opacity: 0.85 }} />
        <View style={{ flexDirection: 'row', gap: 6, flex: 1 }}>
          {[0, 1, 2].map((i) => (
            <View key={i} style={{ flex: 1, borderRadius: r === 999 ? 20 : r, backgroundColor: i === 0 ? c.primary : i === 1 ? c.surfaceAlt : c.surface }} />
          ))}
        </View>
        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
          <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: r === 999 ? 999 : Math.min(theme.radius, 10), backgroundColor: c.primary }}>
            <T variant="caption" color={c.primaryText}>{tr('common.play')}</T>
          </View>
          <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: c.accent }} />
        </View>
        {selected ? (
          <View style={{ position: 'absolute', top: 8, right: 8, backgroundColor: t.colors.primary, borderRadius: 999, padding: 2 }}>
            <Icon name="checkmark" size={14} color={t.colors.primaryText} />
          </View>
        ) : null}
      </Focusable>
      <T variant="small" weight="700" numberOfLines={1}>{label}</T>
      <T variant="caption" tone="muted" numberOfLines={2}>
        {detail ?? `${theme.mode === 'light' ? tr('settings.light') : tr('settings.dark')} · ${{ small: tr('app.theme.cardsSmall'), medium: tr('app.theme.cardsMedium'), large: tr('app.theme.cardsLarge') }[theme.cardSize] ?? theme.cardSize} · ${{ carousel: tr('app.theme.heroCarousel'), static: tr('app.theme.heroStatic'), none: tr('app.theme.heroNone') }[theme.heroStyle] ?? theme.heroStyle}`}
      </T>
    </View>
  );
}
