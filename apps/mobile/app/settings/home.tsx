/**
 * Customize Home (web components/CustomizeHome.tsx), per profile: show / hide and reorder the Home rows, or go back
 * to the server's default. Saved as `preferences.homeLayout` (PATCH /auth/me); the server applies it when it builds
 * Home, so the web portal, TVs and this phone all follow it.
 */
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, Switch, View } from 'react-native';
import type { HomeRowConfig } from '@/api/types';
import { invalidate, useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Screen, ScreenHeader } from '@/components/Screen';
import { useStackBottomSpace } from '@/components/StackSpace';
import { EmptyState, Loading } from '@/components/States';
import { T } from '@/components/Text';
import { rowTitle, t as tr } from '@/i18n';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { type LayoutEntry, layoutEntries, layoutOf, moveEntry } from '@/utils/homeLayout';

/** Row titles when a config has none (web CustomizeHome TYPE_TITLES). */
const TYPE_TITLES: Record<string, () => string> = {
  hero: () => tr('home.row.hero'),
  continue: () => tr('home.row.continue'),
  nextup: () => tr('home.row.nextup'),
  recent: () => tr('home.row.recent'),
  favorites: () => tr('home.row.favorites'),
  'live-now': () => tr('home.row.liveNow'),
  'favorite-channels': () => tr('home.row.favoriteChannels'),
  recordings: () => tr('nav.recordings'),
  collection: () => tr('admin.branding.collection'),
  genre: () => tr('admin.branding.genre'),
  playlist: () => tr('admin.branding.playlist'),
  'library-recent': () => tr('home.row.recent'),
  recommended: () => tr('home.row.recommended'),
  because: () => tr('admin.branding.becauseYouWatched'),
  top10: () => tr('web.customizeHome.top10'),
  trending: () => tr('home.row.trending'),
  watchlist: () => tr('nav.myList'),
  upcoming: () => tr('home.row.upcoming'),
  spotlight: () => tr('home.row.spotlight'),
  madeforyou: () => tr('home.row.madeForYou'),
  musicvideos: () => tr('home.row.musicVideos'),
};

function titleFor(id: string, configs: HomeRowConfig[], libName: (id: string) => string | undefined): string {
  // The web app's Your DJ row, kept in the shared home layout (this screen edits the same preferences.homeLayout).
  if (id === 'your-dj') return tr('home.yourDj');
  const [base, lib] = id.split(':');
  if (lib) return tr('web.customizeHome.recentlyAddedIn', { value: libName(lib) ?? tr('web.customizeHome.aLibrary') });
  const cfg = configs.find((c) => c.id === base);
  if (!cfg) return id;
  return cfg.title || cfg.genre || TYPE_TITLES[cfg.type]?.() || id;
}

export default function CustomizeHomeScreen() {
  const t = useTheme();
  const bottom = useStackBottomSpace(t.space.xxl * 2);
  const { user, branding, updatePreferences } = useSession();
  const home = useQuery('home', (a) => a.home(), { staleMs: 15000 });
  const libs = useQuery('libraries', (a) => a.libraries());
  const [list, setList] = useState<LayoutEntry[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Built once, when Home's rows are known; later Home refreshes don't reset what is being arranged.
  useEffect(() => {
    if (list || !home.data) return;
    const configs = branding?.homeRows ?? [];
    const lib = (id: string) => libs.data?.find((l) => l.id === id)?.name;
    const shown = home.data.rows.map((r) => ({ id: r.id, title: rowTitle(r) || TYPE_TITLES[r.type]?.() || '' }));
    setList(layoutEntries(shown, user?.preferences.homeLayout, (id) => titleFor(id, configs, lib)));
  }, [home.data, libs.data, branding, user, list]);

  const persist = async (layout: { hidden: string[]; order: string[] }) => {
    setBusy(true);
    setError(null);
    try {
      await updatePreferences({ homeLayout: layout });
      invalidate('home');
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const iconBtn = { padding: t.isTV ? t.s(10) : 8, borderRadius: 999 } as const;
  return (
    <Screen>
      <ScreenHeader title={tr('home.customizeHome')} />
      {!list ? (
        <Loading />
      ) : (
        <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottom, gap: t.space.md }}>
          <T tone="muted">{tr('web.customizeHome.chooseWhichRowsAppear')}</T>
          {!list.length ? (
            <EmptyState icon="home-outline" title={tr('web.customizeHome.thereAreNoRows')} />
          ) : (
            <View style={{ borderRadius: t.radius, backgroundColor: t.colors.surface, overflow: t.isTV ? 'visible' : 'hidden' }}>
              {list.map((e, i) => (
                <View key={e.id} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.xs, paddingLeft: t.space.md, paddingRight: t.space.xs, borderBottomWidth: 0.5, borderBottomColor: t.colors.border }}>
                  <Focusable
                    onPress={() => setList((l) => l!.map((x, k) => (k === i ? { ...x, hidden: !x.hidden } : x)))}
                    accessibilityRole="switch"
                    accessibilityState={{ checked: !e.hidden }}
                    accessibilityLabel={tr('hero.showTitle', { title: e.title })}
                    focusScale={t.isTV ? 1.02 : 1}
                    hasTVPreferredFocus={i === 0}
                    style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: t.space.md, paddingVertical: t.isTV ? t.s(12) : 10 }}
                  >
                    {t.isTV ? (
                      <Icon name={e.hidden ? 'ellipse-outline' : 'checkmark-circle'} color={e.hidden ? t.colors.textMuted : t.colors.primary} />
                    ) : (
                      <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
                        <Switch
                          value={!e.hidden}
                          onValueChange={() => setList((l) => l!.map((x, k) => (k === i ? { ...x, hidden: !x.hidden } : x)))}
                          trackColor={{ true: t.colors.primary, false: t.ink.border }}
                          ios_backgroundColor={t.ink.border}
                          thumbColor="#fff"
                        />
                      </View>
                    )}
                    <T weight="600" tone={e.hidden ? 'muted' : 'default'} numberOfLines={2} style={{ flex: 1 }}>
                      {e.title}
                    </T>
                  </Focusable>
                  <Focusable onPress={() => setList((l) => moveEntry(l!, i, -1))} disabled={i === 0} accessibilityRole="button" accessibilityLabel={tr('web.customizeHome.moveTitleUp', { title: e.title })} style={[iconBtn, { opacity: i === 0 ? 0.3 : 1 }]}>
                    <Icon name="chevron-up" size={t.isTV ? t.s(22) : 20} />
                  </Focusable>
                  <Focusable
                    onPress={() => setList((l) => moveEntry(l!, i, 1))}
                    disabled={i === list.length - 1}
                    accessibilityRole="button"
                    accessibilityLabel={tr('web.customizeHome.moveTitleDown', { title: e.title })}
                    style={[iconBtn, { opacity: i === list.length - 1 ? 0.3 : 1 }]}
                  >
                    <Icon name="chevron-down" size={t.isTV ? t.s(22) : 20} />
                  </Focusable>
                </View>
              ))}
            </View>
          )}
          {error ? (
            <T tone="danger" weight="600">
              {error}
            </T>
          ) : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
            <Button label={tr('settings.audio.save')} icon="checkmark" loading={busy} onPress={() => void persist(layoutOf(list))} />
            <Button label={tr('settings.resetToDefault')} icon="refresh" variant="secondary" disabled={busy} onPress={() => void persist({ hidden: [], order: [] })} />
          </View>
        </ScrollView>
      )}
    </Screen>
  );
}
