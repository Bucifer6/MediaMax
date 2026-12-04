import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { ScrollView, useColorScheme, View } from 'react-native';
import type { Theme } from '@/api/types';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Chip } from '@/components/Chip';
import { Screen, ScreenHeader } from '@/components/Screen';
import { EmptyState } from '@/components/States';
import { T } from '@/components/Text';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { setMatchSystem, useMatchSystem } from '@/theme/appearance';
import { appearanceMode, appearancePair, canMatchSystem, skinsOf, skinThemeId, themeFamily, type AppearanceMode } from '@/theme/systemTheme';
import { FocusGuide } from '@/tv';
import { t as tr } from '@/i18n';
import { useStackBottomSpace } from '@/components/StackSpace';

export default function ThemeScreen() {
  const t = useTheme();
  const bottomSpace = useStackBottomSpace(t.space.xxl);
  const { branding, user, updatePreferences } = useSession();
  const [error, setError] = useState<string | null>(null);
  const matchSystem = useMatchSystem();
  const scheme = useColorScheme();
  if (!branding?.allowUserThemes) return <Screen><ScreenHeader title={tr('settings.theme')} /><EmptyState icon="color-palette-outline" title={tr('app.theme.themeSetByYour')} message={tr('app.theme.yourAdministratorHasChosen')} /></Screen>;
  const current = user?.preferences.themeId ?? null;
  const cols = t.isTV ? 4 : t.wide ? 3 : 2;
  const w = Math.floor((t.width - t.space.gutter * 2 - t.card.gap * (cols - 1)) / cols);

  const save = async (themeId: string | null) => {
    setError(null);
    if (themeId === current) return;
    try {
      await updatePreferences({ themeId });
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('app.settings.couldNotSave'));
    }
  };

  // Look, as on the web (Settings › Look): Match system (this device) / Server default / Dark / Light within the
  // current colour scheme, and the skin (Vibe Rose, Aurora, Ember…). Every theme is in the grid below.
  const showSystem = canMatchSystem(branding);
  const pair = appearancePair(branding, current);
  const mode = appearanceMode(branding, current, matchSystem);
  const canPick = !!pair.dark && !!pair.light;
  const chooseMode = (m: AppearanceMode) => {
    if (m === 'system' || m === 'default') {
      setMatchSystem(m === 'system');
      void save(null);
    } else if (m === 'dark' || m === 'light') void save(pair[m]);
  };
  const skins = skinsOf(branding.themes);
  const skin = skins.find((x) => x.id === themeFamily(current ?? branding.defaultThemeId ?? ''))?.id ?? null;
  const scheme2 = scheme === 'light' || scheme === 'dark' ? scheme : null;
  const custom = mode === 'custom' ? branding.themes.find((x) => x.id === current) : undefined;
  const modes: { key: AppearanceMode; label: string }[] = [
    ...(showSystem ? [{ key: 'system' as const, label: tr('settings.matchSystem') }] : []),
    { key: 'default', label: tr('settings.serverDefault') },
    ...(canPick ? [{ key: 'dark' as const, label: tr('settings.dark') }, { key: 'light' as const, label: tr('settings.light') }] : []),
  ];
  const defaultTheme = branding.themes.find((x) => x.id === branding.defaultThemeId);
  return (
    <Screen>
      <ScreenHeader title={tr('settings.theme')} subtitle={tr('app.theme.changesApplyInstantly')} />
      {error ? <T tone="danger" style={{ paddingHorizontal: t.space.gutter }}>{error}</T> : null}
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottomSpace, gap: t.space.lg }}>
        <View style={{ gap: t.space.sm }}>
          <T variant="heading" accessibilityRole="header">{tr('settings.look')}</T>
          <T variant="small" tone="muted">
            {custom ? `${tr('settings.usingCustomTheme', { name: custom.name })} ` : ''}
            {mode === 'system' ? tr('settings.matchSystemDetail') : mode === 'default' && defaultTheme ? tr('app.theme.serverDefault', { name: defaultTheme.name }) : canPick ? `${tr('settings.darkOrLightMoreIn')} ${tr('settings.themes')}.` : ''}
          </T>
          <FocusGuide style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
            {modes.map((m, i) => (
              <Chip key={m.key} label={m.label} selected={mode === m.key} onPress={() => chooseMode(m.key)} hasTVPreferredFocus={mode === m.key || (mode === 'custom' && i === 0)} />
            ))}
          </FocusGuide>
        </View>
        {skins.length > 1 ? (
          <View style={{ gap: t.space.sm }}>
            <T variant="heading" accessibilityRole="header">{tr('settings.skin')}</T>
            <T variant="small" tone="muted">{tr('settings.theAccentColourAnd')}</T>
            <FocusGuide style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
              {skins.map((x) => (
                <SkinChip key={x.id} theme={x} selected={skin === x.id} onPress={() => {
                  if (mode === 'system') setMatchSystem(false);
                  void save(skinThemeId(branding, x.id, mode, scheme2));
                }} />
              ))}
            </FocusGuide>
          </View>
        ) : null}
        <View style={{ gap: t.space.sm }}>
          <T variant="heading" accessibilityRole="header">{tr('settings.themes')}</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.card.gap, rowGap: t.space.lg }}>
            {branding.themes.map((th) => (
              <ThemeCard key={th.id} theme={th} label={th.name} width={w} selected={current === th.id} onPress={() => void save(th.id)} />
            ))}
          </View>
        </View>
      </ScrollView>
    </Screen>
  );
}

/** A skin: its logo gradient as a dot, and its name without the "Vibe" prefix (as on the web). */
function SkinChip({ theme, selected, onPress }: { theme: Theme; selected: boolean; onPress: () => void }) {
  const t = useTheme();
  const g = theme.brandGradient ?? [theme.colors.primary, theme.colors.primary, theme.colors.accent];
  const dot = t.isTV ? t.s(16) : 14;
  return (
    <Focusable
      onPress={onPress}
      ringRadius={999}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={theme.name}
      style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, paddingVertical: t.isTV ? t.s(8) : 7, paddingHorizontal: t.isTV ? t.s(18) : 14, borderRadius: 999, backgroundColor: selected ? t.colors.primary : t.alpha(t.colors.text, t.dark ? 0.1 : 0.07) }}
    >
      <LinearGradient colors={[g[0], g[1], g[2]]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ width: dot, height: dot, borderRadius: dot / 2, borderWidth: 1, borderColor: t.ink.border }} />
      <T variant="small" weight="700" color={selected ? t.colors.primaryText : t.colors.text} numberOfLines={1}>{theme.name.replace(/^Vibe\s+/, '')}</T>
    </Focusable>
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
