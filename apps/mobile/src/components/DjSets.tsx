/** Shared set catalogue, cards and transition controls for Your DJ and the booth. */
import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import type { DjTransitionPreference } from '@/api/types';
import { useQuery } from '@/api/useQuery';
import { t as tx } from '@/i18n';
import { availableSets, quickSetRequest, type DjSet } from '@/player/djPresets';
import { useDj } from '@/state/dj';
import { useMusic } from '@/state/music';
import { useTheme, type AppTheme } from '@/theme';
import { openDj } from '@/utils/nav';
import { Button } from './Button';
import { TransitionPicker, transitionLabel } from './TransitionPicker';
import { Focusable } from './Focusable';
import { Icon, type IconName } from './Icon';
import { T } from './Text';

const NO_GENRES: string[] = [];

export function useDjCatalogue() {
  // Genres of the music libraries (GET /genres?libraryId=…); free text when there are none.
  const genreList = useQuery(
    'dj:genres',
    async (a) => {
      const libs = await a.libraries();
      const music = libs.filter((l) => l.type === 'music');
      const lists = await Promise.all(music.map((l) => a.genres(l.id).catch(() => [] as string[])));
      return [...new Set(lists.flat())].sort((x, y) => x.localeCompare(y));
    },
    { staleMs: 300000 },
  );
  const libraryGenres = genreList.data ?? NO_GENRES;
  const sets = useMemo(() => availableSets(libraryGenres, new Date()), [libraryGenres]);
  return { libraryGenres, sets };
}

/** Forms stay readable on wide windows (tablets, the iPhone Duo's inner display): about 75 characters a line. */
const FORM_MAX_WIDTH = 760;
export const formMaxWidth = (t: AppTheme) => (t.isTV ? t.s(980) : FORM_MAX_WIDTH);

/** These mixes use the ordinary library mixer even if the personal AI host is disabled. */
export function QuickSets() {
  const t = useTheme();
  const dj = useDj();
  const music = useMusic();
  const { libraryGenres, sets } = useDjCatalogue();
  const { data } = useQuery('dj:status', (a) => a.djStatus(), { staleMs: 30000 });
  const [key, setKey] = useState<string | null>(null);
  const [override, setOverride] = useState<DjTransitionPreference | null>(null);
  const active = sets.find((s) => s.key === key);
  const activeStyle = override ?? active?.choice.transitions ?? music.mixStyle;
  const busy = dj.phase === 'loading' || music.yourDjStarting;
  const pick = (s: DjSet) => {
    setKey(s.key);
    setOverride(null);
  };
  const play = (s: DjSet) => {
    if (busy) return;
    if (s !== active) pick(s);
    const { req, continuous, fallback } = quickSetRequest(s, libraryGenres, music.mixStyle, s === active ? override : null, {
      year: new Date().getFullYear(), analysedShare: data?.total ? data.analyzed / data.total : undefined,
    });
    // start publishes loading synchronously. The booth handles cancellation, errors and retries.
    void dj.start(req, { continuous, fallback });
    openDj();
  };
  return (
    <View style={{ width: '100%', maxWidth: formMaxWidth(t), alignSelf: 'center', gap: t.space.md, padding: t.space.gutter }}>
      <T variant="heading" accessibilityRole="header">{tx('app.djSets.sets')}</T>
      <SetGrid sets={sets} active={active?.key ?? null} activeStyle={activeStyle} busy={busy} onPick={pick} onPlay={play} preferFocus={false} />
      {active ? (
        <>
          <TransitionPicker value={activeStyle} onChange={setOverride} />
          <Button label={tx('app.djSets.startSet', { name: active.label })} icon="play" block disabled={busy} onPress={() => play(active)} />
        </>
      ) : null}
    </View>
  );
}

/**
 * Prebuilt sets: a row of cards that scrolls sideways on narrow windows and wraps into a grid on wide ones (tablets,
 * the iPhone Duo's inner display). Tapping a card fills in the setup below (so it can be changed before starting);
 * its play button starts it straight away.
 */
export function SetGrid({ sets, active, activeStyle, ...actions }: SetActions & {
  sets: DjSet[];
  active: string | null;
  activeStyle: DjTransitionPreference;
}) {
  const t = useTheme();
  const gap = t.space.sm;
  // The setup form's own width (wider on TV), less its padding.
  const avail = Math.min(t.width, formMaxWidth(t)) - t.space.gutter * 2;
  const cols = t.isTV ? 4 : t.wide ? Math.max(3, Math.floor((avail + gap) / (190 + gap))) : 0;
  const width = cols ? (avail - gap * (cols - 1)) / cols : Math.min(216, Math.round(t.width * 0.6));
  const cards = sets.map((s, i) => (
    <SetCard key={s.key} set={s} width={width} active={active === s.key}
      transition={active === s.key ? activeStyle : s.choice.transitions}
      {...actions} preferFocus={actions.preferFocus && i === 0} />
  ));
  if (cols) return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>{cards}</View>;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -t.space.gutter }} contentContainerStyle={{ gap, paddingHorizontal: t.space.gutter }}>
      {cards}
    </ScrollView>
  );
}

interface SetActions {
  busy: boolean;
  onPick: (s: DjSet) => void;
  onPlay: (s: DjSet) => void;
  preferFocus: boolean;
}

function SetCard({ set, width, active, transition, busy, onPick, onPlay, preferFocus }: SetActions & {
  set: DjSet;
  width: number;
  active: boolean;
  transition?: DjTransitionPreference;
}) {
  const t = useTheme();
  const tint = active ? t.colors.primary : t.colors.accent;
  const play = t.isTV ? t.s(40) : 44;
  const duration = set.choice.length === 'continuous' ? tx('app.dj.continuous')
    : tx(set.choice.length === 30 ? 'web.dj.30Min' : set.choice.length === 90 ? 'web.dj.90Min' : 'app.dj.60Min');
  const detail = [duration, transitionLabel(transition)].filter(Boolean).join(' · ');
  return (
    <View style={{ width }}>
      <Focusable
        onPress={() => onPick(set)}
        hasTVPreferredFocus={preferFocus}
        ringRadius={t.radius}
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        accessibilityLabel={`${set.label}. ${detail}. ${set.description}`}
        accessibilityHint={tx('app.djSets.pickHint')}
        style={{
          minHeight: t.isTV ? t.s(150) : 124,
          padding: t.space.md,
          gap: t.space.xs,
          borderRadius: t.radius,
          backgroundColor: active ? t.alpha(t.colors.primary, 0.16) : t.colors.surface,
          borderWidth: active ? 2 : 1,
          borderColor: active ? t.colors.primary : t.colors.border,
        }}
      >
        <View style={{ width: t.isTV ? t.s(40) : 34, height: t.isTV ? t.s(40) : 34, borderRadius: 999, alignItems: 'center', justifyContent: 'center', backgroundColor: t.alpha(tint, 0.18) }}>
          <Icon name={(active ? 'checkmark' : set.icon) as IconName} size={t.isTV ? t.s(22) : 18} color={tint} />
        </View>
        <T weight="700" numberOfLines={2}>
          {set.label}
        </T>
        <T variant="caption" tone="primary" weight="700">
          {detail}
        </T>
        <T variant="small" tone="muted" numberOfLines={3}>
          {set.description}
        </T>
      </Focusable>
      {/* Its own target (the card's corner), not nested inside the card's. */}
      <Focusable
        onPress={busy ? undefined : () => onPlay(set)}
        ringRadius={999}
        accessibilityRole="button"
        accessibilityState={{ disabled: busy }}
        accessibilityLabel={tx('app.djSets.playSet', { name: set.label })}
        containerStyle={{ position: 'absolute', top: t.space.sm, right: t.space.sm }}
        style={{ width: play, height: play, borderRadius: 999, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.primary, opacity: busy ? 0.5 : 1 }}
      >
        <Icon name="play" size={t.isTV ? t.s(20) : 17} color={t.colors.primaryText} />
      </Focusable>
    </View>
  );
}
