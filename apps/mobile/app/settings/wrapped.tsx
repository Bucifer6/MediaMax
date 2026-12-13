/**
 * "Your Year" (Wrapped): a swipeable, story-style sequence of full-screen
 * cards built from GET /stats/me?year=. Phones swipe or tap the left/right
 * edge; on TV the remote's left/right moves between cards.
 */
import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { StatsTopEntry, UserStats, WrappedStory } from '@/api/types';
import { account } from '@/api/account';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Focusable } from '@/components/Focusable';
import { Icon, type IconName } from '@/components/Icon';
import { Img } from '@/components/Img';
import { OptionSheet } from '@/components/OptionSheet';
import { ErrorState, Loading } from '@/components/States';
import { T } from '@/components/Text';
import { useSession } from '@/state/session';
import { useTheme, type AppTheme } from '@/theme';
import { useTVRemote } from '@/tv';
import { getLocale, t as tr } from '@/i18n';
import { weekdayNames } from '@/utils/format';
import { leave } from '@/utils/leave';

/** A crash here shows Close (iOS full-screen modals can't be swiped away), not only Try again. */
export { ScreenErrorBoundary as ErrorBoundary } from '@/components/ScreenErrorBoundary';

/** One-letter month labels for the bar chart, in the interface language. */
const monthLetters = () => Array.from({ length: 12 }, (_, i) => new Intl.DateTimeFormat(getLocale(), { month: 'narrow', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, i, 1))).toUpperCase());
const fmt = (n: number) => Math.round(n).toLocaleString(getLocale());
const hours = (min: number) => (min >= 600 ? fmt(min / 60) : (Math.round((min / 60) * 10) / 10).toLocaleString(getLocale()));
const hourLabel = (h: number) => (h === 0 ? tr('app.wrapped.midnight') : h === 12 ? tr('app.wrapped.noon') : h < 12 ? tr('app.wrapped.am', { value: h }) : tr('app.wrapped.pm', { value: h - 12 }));
const argmax = (a: number[]) => a.reduce((best, v, i) => (v > a[best] ? i : best), 0);

/** Display-size numbers and titles are already huge: they grow only a little with the system text size. */
const DISPLAY_MAX_SCALE = 1.2;

type CardDef = { key: string; colors: [string, string, ...string[]]; render: () => React.ReactNode };

export default function WrappedScreen() {
  const now = new Date();
  // Early in the year the previous year is the interesting one.
  const [year, setYear] = useState<number | null>(now.getMonth() < 1 ? now.getFullYear() - 1 : now.getFullYear());
  const [picker, setPicker] = useState(false);
  const q = useQuery(`stats:me:${year ?? 'all'}`, (api) => api.myStats(year), { staleMs: 120000 });
  // The story extras (people, binge record, personality, heatmap, top tracks); older servers don't have it.
  const w = useQuery(`stats:wrapped:${year ?? 'all'}`, (api) => account(api).wrapped(year), { staleMs: 120000 });
  const waiting = (q.loading && !q.data) || (w.loading && !w.data && !w.error);

  const years = useMemo(() => Array.from({ length: 7 }, (_, i) => now.getFullYear() - i), [now.getFullYear()]); // eslint-disable-line react-hooks/exhaustive-deps
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const stories = !waiting && !!q.data;

  return (
    // The stories draw their own colours; loading and errors use the theme's background (their text follows the theme).
    <View style={{ flex: 1, backgroundColor: stories ? '#000' : t.colors.background }}>
      {waiting ? <Loading label={tr('app.wrapped.crunchingYourNumbers')} /> : q.error && !q.data ? <ErrorState error={q.error} onRetry={q.refresh} /> : q.data ? <Stories key={year ?? 'all'} stats={q.data} story={w.data ?? null} year={year} onPickYear={() => setPicker(true)} /> : null}
      {/* A full-screen modal (no swipe to close on iOS): Close while loading and on an error too (the stories have their own). */}
      {!stories && !t.isTV ? (
        <Focusable onPress={() => leave('/(tabs)/settings')} accessibilityRole="button" accessibilityLabel={tr('player.close')} style={{ position: 'absolute', top: insets.top + 8, left: 12 + insets.left, padding: 6 }}>
          <Icon name="close" color={t.colors.text} size={26} />
        </Focusable>
      ) : null}
      <OptionSheet
        visible={picker}
        title={tr('app.wrapped.chooseAYear')}
        options={[...years.map((y) => ({ key: String(y), label: String(y), selected: y === year })), { key: 'all', label: tr('web.wrapped.allTime'), selected: year == null }]}
        onSelect={(k) => {
          setPicker(false);
          setYear(k === 'all' ? null : Number(k));
        }}
        onClose={() => setPicker(false)}
      />
    </View>
  );
}

function Stories({ stats, story, year, onPickYear }: { stats: UserStats; story: WrappedStory | null; year: number | null; onPickYear: () => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { user, branding } = useSession();
  const scroller = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [index, setIndex] = useState(0);
  const period = year == null ? 'all time' : String(year);
  const cards = useMemo(() => buildCards(t, stats, story, period, user?.displayName ?? '', branding?.serverName ?? 'Vibe'), [t, stats, story, period, user?.displayName, branding?.serverName]);
  const W = t.width;

  const go = (i: number) => {
    const next = Math.max(0, Math.min(cards.length - 1, i));
    setIndex(next);
    scroller.current?.scrollTo({ x: next * W, animated: true });
  };

  // Keep the current card in view across rotation / window resizes.
  useEffect(() => {
    scroller.current?.scrollTo({ x: index * W, animated: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [W]);

  useTVRemote((evt) => {
    const e = evt.eventType;
    if (e === 'right' || e === 'swipeRight' || e === 'fastForward') go(index + 1);
    else if (e === 'left' || e === 'swipeLeft' || e === 'rewind') go(index - 1);
  });

  const onMomentum = (e: NativeSyntheticEvent<NativeScrollEvent>) => setIndex(Math.round(e.nativeEvent.contentOffset.x / W));

  return (
    <View style={{ flex: 1 }}>
      <ScrollView ref={scroller} horizontal pagingEnabled showsHorizontalScrollIndicator={false} onMomentumScrollEnd={onMomentum} scrollEnabled={!t.isTV} style={{ flex: 1 }}>
        {cards.map((c, i) => (
          <View key={c.key} style={{ width: W, height: '100%' }}>
            <LinearGradient colors={c.colors} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />
            <Decor seed={i} />
            {t.isTV ? (
              <View style={{ flex: 1, paddingTop: t.s(70), paddingBottom: t.s(60), paddingHorizontal: t.s(120), justifyContent: 'center' }}>
                <View style={{ width: '100%', maxWidth: t.s(980), alignSelf: 'center' }}>{c.render()}</View>
              </View>
            ) : (
              // In landscape or with large text a card can be taller than the screen: it scrolls instead of being cut off.
              <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1, paddingTop: insets.top + 70, paddingBottom: insets.bottom + 40, paddingLeft: 28 + insets.left, paddingRight: 28 + insets.right, justifyContent: 'center' }}>
                <View style={{ width: '100%', maxWidth: 560, alignSelf: 'center' }}>{c.render()}</View>
              </ScrollView>
            )}
            {/* Tap the left / right edge to step through, like stories. */}
            {!t.isTV ? (
              <>
                <Pressable accessibilityLabel={tr('app.wrapped.previousCard')} onPress={() => go(i - 1)} style={{ position: 'absolute', left: 0, top: insets.top + 60, bottom: 0, width: '22%' }} />
                <Pressable accessibilityLabel={tr('app.wrapped.nextCard')} onPress={() => go(i + 1)} style={{ position: 'absolute', right: 0, top: insets.top + 60, bottom: 0, width: '22%' }} />
              </>
            ) : null}
          </View>
        ))}
      </ScrollView>

      {/* Story progress + header */}
      <View pointerEvents="box-none" style={{ position: 'absolute', top: 0, left: 0, right: 0, paddingTop: t.isTV ? t.s(24) : insets.top + 8, paddingLeft: t.isTV ? t.s(60) : 12 + insets.left, paddingRight: t.isTV ? t.s(60) : 12 + insets.right, gap: 10 }}>
        <View style={{ flexDirection: 'row', gap: 4 }} pointerEvents="none">
          {cards.map((c, i) => (
            <View key={c.key} style={{ flex: 1, height: t.isTV ? t.s(4) : 3, borderRadius: 2, backgroundColor: i <= index ? '#fff' : 'rgba(255,255,255,0.3)' }} />
          ))}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }} pointerEvents="box-none">
          {!t.isTV ? (
            <Focusable onPress={() => leave('/(tabs)/settings')} accessibilityRole="button" accessibilityLabel={tr('player.close')} style={{ padding: 6 }}>
              <Icon name="close" color="#fff" size={26} />
            </Focusable>
          ) : null}
          <View style={{ flex: 1 }} />
          <Focusable onPress={onPickYear} hasTVPreferredFocus ringRadius={999} accessibilityLabel={tr('app.wrapped.chooseYear')} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: t.isTV ? t.s(16) : 12, paddingVertical: t.isTV ? t.s(8) : 6, borderRadius: 999, backgroundColor: 'rgba(0,0,0,0.3)' }}>
            <Icon name="calendar-outline" color="#fff" size={t.isTV ? t.s(20) : 16} />
            <T weight="800" color="#fff">
              {year ?? tr('web.wrapped.allTime')}
            </T>
            <Icon name="chevron-down" color="#fff" size={t.isTV ? t.s(18) : 14} />
          </Focusable>
        </View>
      </View>
      {t.isTV ? (
        <View pointerEvents="none" style={{ position: 'absolute', bottom: t.s(24), left: 0, right: 0, alignItems: 'center' }}>
          <T variant="small" color="rgba(255,255,255,0.7)">
            {tr('app.wrapped.toMoveBetweenCards')} {index + 1}/{cards.length}
          </T>
        </View>
      ) : null}
      {index === cards.length - 1 && !t.isTV ? (
        <View style={{ position: 'absolute', bottom: insets.bottom + 16, left: 0, right: 0, alignItems: 'center' }}>
          <Button label={tr('player.watchAgain')} icon="refresh" variant="secondary" onPress={() => go(0)} />
        </View>
      ) : null}
    </View>
  );
}

/** Soft translucent circles so the gradient cards feel less flat. */
function Decor({ seed }: { seed: number }) {
  const t = useTheme();
  const big = Math.max(t.width, t.height);
  const spots = [
    { x: 0.8, y: 0.15, r: 0.35 },
    { x: 0.1, y: 0.85, r: 0.45 },
    { x: 0.95, y: 0.9, r: 0.2 },
  ];
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, overflow: 'hidden' }}>
      {spots.map((s, i) => {
        const r = big * s.r * (1 + ((seed + i) % 3) * 0.15);
        return <View key={i} style={{ position: 'absolute', left: t.width * ((s.x + seed * 0.13) % 1) - r / 2, top: t.height * ((s.y + seed * 0.07) % 1) - r / 2, width: r, height: r, borderRadius: r / 2, backgroundColor: 'rgba(255,255,255,0.07)' }} />;
      })}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Card building blocks                                                */
/* ------------------------------------------------------------------ */

function Kicker({ children, icon }: { children: React.ReactNode; icon?: IconName }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: t.space.md }}>
      {icon ? <Icon name={icon} color="rgba(255,255,255,0.9)" size={t.isTV ? t.s(24) : 20} /> : null}
      <T variant="caption" color="rgba(255,255,255,0.85)" style={{ textTransform: 'uppercase', letterSpacing: 2 }}>
        {children}
      </T>
    </View>
  );
}

function Huge({ children, sub }: { children: React.ReactNode; sub?: string }) {
  const t = useTheme();
  const size = t.isTV ? t.s(130) : t.wide ? 110 : 84;
  return (
    <View>
      <T weight="900" color="#fff" style={{ fontSize: size, lineHeight: size * 1.05, letterSpacing: -2 }} adjustsFontSizeToFit numberOfLines={1} maxFontSizeMultiplier={DISPLAY_MAX_SCALE}>
        {children}
      </T>
      {sub ? (
        <T variant="heading" color="rgba(255,255,255,0.9)">
          {sub}
        </T>
      ) : null}
    </View>
  );
}

function Line({ children }: { children: React.ReactNode }) {
  const t = useTheme();
  return (
    <T color="rgba(255,255,255,0.88)" style={{ fontSize: t.isTV ? t.s(24) : 18, lineHeight: t.isTV ? t.s(34) : 26, marginTop: t.space.md }}>
      {children}
    </T>
  );
}

function TopEntryCard({ entry, others, unit }: { entry: StatsTopEntry; others: StatsTopEntry[]; unit: 'plays' | 'minutes' }) {
  const t = useTheme();
  // Smaller artwork on short (landscape) screens, so more of the card fits without scrolling.
  const pw = t.isTV ? t.s(220) : Math.min(t.wide ? 180 : 140, Math.round(t.height * 0.25));
  return (
    <View style={{ gap: t.space.lg }}>
      <View style={{ flexDirection: 'row', gap: t.space.lg, alignItems: 'flex-end' }}>
        <View style={{ width: pw, height: pw * 1.5, borderRadius: t.radius, overflow: 'hidden', backgroundColor: 'rgba(0,0,0,0.25)', shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 20, elevation: 10, alignItems: 'center', justifyContent: 'center' }}>
          {entry.posterUrl ? <Img path={entry.posterUrl} width={pw} style={{ width: '100%', height: '100%' }} /> : <Icon name="film-outline" size={pw / 3} color="rgba(255,255,255,0.6)" />}
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <T weight="900" color="#fff" style={{ fontSize: t.isTV ? t.s(44) : 30, lineHeight: t.isTV ? t.s(50) : 35 }} numberOfLines={3}>
            {entry.title}
          </T>
          {entry.subtitle ? (
            <T color="rgba(255,255,255,0.8)" numberOfLines={1}>
              {entry.subtitle}
            </T>
          ) : null}
          <T variant="heading" color="#fff" style={{ marginTop: 6 }}>
            {unit === 'plays' ? tr('web.cards.playsCount', { count: Math.round(entry.plays) }) : tr('app.wrapped.hours', { value: hours(entry.minutes) })}
          </T>
        </View>
      </View>
      {others.length ? (
        <View style={{ gap: 6 }}>
          {others.map((o, i) => (
            <View key={`${o.itemId}-${i}`} style={{ flexDirection: 'row', gap: t.space.md, alignItems: 'center' }}>
              <T weight="900" color="rgba(255,255,255,0.6)" style={{ width: t.isTV ? t.s(30) : 22 }}>
                {i + 2}
              </T>
              <T weight="700" color="#fff" style={{ flex: 1 }} numberOfLines={1}>
                {o.title}
              </T>
              <T variant="small" color="rgba(255,255,255,0.75)">
                {unit === 'plays' ? tr('web.cards.playsCount', { count: Math.round(o.plays) }) : tr('app.wrapped.hours', { value: hours(o.minutes) })}
              </T>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function Bars({ values, labels, highlight }: { values: number[]; labels: string[]; highlight?: number }) {
  const t = useTheme();
  const max = Math.max(1, ...values);
  const h = t.isTV ? t.s(120) : 90;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: t.isTV ? t.s(8) : 5, height: h + 22, marginTop: t.space.lg }} accessibilityLabel={tr('app.wrapped.minutesPerMonth')}>
      {values.map((v, i) => (
        <View key={i} style={{ flex: 1, alignItems: 'center', gap: 4 }}>
          <View style={{ width: '100%', height: Math.max(3, (v / max) * h), borderRadius: 4, backgroundColor: i === highlight ? '#fff' : 'rgba(255,255,255,0.45)' }} />
          <T variant="caption" color="rgba(255,255,255,0.75)" style={{ letterSpacing: 0 }}>
            {labels[i]}
          </T>
        </View>
      ))}
    </View>
  );
}

/** "12 min" / "3.5 h" (web wrapped/cards.ts fmtMin). */
const minLabel = (m: number) => (m < 60 ? tr('settings.minutes', { n: Math.round(m) }) : tr('app.wrapped.hoursShort', { value: (m < 600 ? Math.round(m / 6) / 10 : Math.round(m / 60)).toLocaleString(getLocale()) }));
const monthLong = (i: number) => new Intl.DateTimeFormat(getLocale(), { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, Math.max(0, i), 1)));
function prettyDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(y || 2000, (m || 1) - 1, d || 1)));
}

/** A leading entry with artwork, then up to four more ranked rows. */
function RankList({ lead, rows }: { lead: { title: string; meta: string; image: string | null; round?: boolean }; rows: { title: string; meta: string }[] }) {
  const t = useTheme();
  const pw = t.isTV ? t.s(200) : Math.min(t.wide ? 160 : 124, Math.round(t.height * 0.22));
  return (
    <View style={{ gap: t.space.lg }}>
      <View style={{ flexDirection: 'row', gap: t.space.lg, alignItems: 'flex-end' }}>
        <View style={{ width: pw, height: lead.round ? pw : pw * 1.5, borderRadius: lead.round ? pw / 2 : t.radius, overflow: 'hidden', backgroundColor: 'rgba(0,0,0,0.25)', alignItems: 'center', justifyContent: 'center' }}>
          {lead.image ? <Img path={lead.image} width={pw} style={{ width: '100%', height: '100%' }} /> : <Icon name={lead.round ? 'person-outline' : 'musical-note-outline'} size={pw / 3} color="rgba(255,255,255,0.6)" />}
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <T weight="900" color="#fff" style={{ fontSize: t.isTV ? t.s(44) : 30, lineHeight: t.isTV ? t.s(50) : 35 }} numberOfLines={3}>
            {lead.title}
          </T>
          <T color="rgba(255,255,255,0.85)">{lead.meta}</T>
        </View>
      </View>
      {rows.length ? (
        <View style={{ gap: 6 }}>
          {rows.map((o, i) => (
            <View key={`${o.title}-${i}`} style={{ flexDirection: 'row', gap: t.space.md, alignItems: 'center' }}>
              <T weight="900" color="rgba(255,255,255,0.6)" style={{ width: t.isTV ? t.s(30) : 22 }}>
                {i + 2}
              </T>
              <T weight="700" color="#fff" style={{ flex: 1 }} numberOfLines={1}>
                {o.title}
              </T>
              <T variant="small" color="rgba(255,255,255,0.75)">
                {o.meta}
              </T>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** Minutes per day, a row per month (web WrappedStory heatmap). */
function Heatmap({ heat }: { heat: number[][] }) {
  const t = useTheme();
  const max = Math.max(1, ...heat.flat());
  const cell = t.isTV ? t.s(14) : Math.max(5, Math.floor((Math.min(t.width, 560) - 56 - 30) / 31) - 2);
  const letters = monthLetters();
  return (
    <View style={{ gap: 2, marginTop: t.space.lg }} accessible accessibilityLabel={tr('web.wrappedStory.minutesWatchedPerDay')}>
      {heat.map((days, m) => (
        <View key={m} style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
          <T variant="caption" color="rgba(255,255,255,0.7)" style={{ width: 16, letterSpacing: 0 }}>
            {letters[m]}
          </T>
          {days.map((v, d) => (
            <View key={d} style={{ width: cell, height: cell, borderRadius: 2, backgroundColor: v > 0 ? `rgba(255,255,255,${0.25 + 0.75 * Math.sqrt(v / max)})` : 'rgba(255,255,255,0.08)' }} />
          ))}
        </View>
      ))}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* The deck                                                            */
/* ------------------------------------------------------------------ */

function buildCards(t: AppTheme, s: UserStats, w: WrappedStory | null, period: string, name: string, serverName: string): CardDef[] {
  const c = t.colors;
  // Theme-driven palettes, darkened enough for white text.
  const pal = (a: string, b: string): [string, string, string] => [a, b, '#0b0b12'];
  const palettes: [string, string, string][] = [pal(c.primary, c.accent), pal(c.accent, c.primary), pal('#7b2ff7', c.primary), pal(c.primary, '#0f9b8e'), pal('#f7971e', c.accent), pal(c.accent, '#1d2b64'), pal('#e94057', c.primary), pal(c.primary, '#2c3e50')];
  const cards: CardDef[] = [];
  const add = (key: string, render: () => React.ReactNode) => cards.push({ key, colors: palettes[cards.length % palettes.length], render });
  const empty = s.totalPlays === 0;

  add('intro', () => (
    <View>
      <Kicker icon="sparkles">{serverName} {tr('web.wrapped.wrapped')}</Kicker>
      <T weight="900" color="#fff" style={{ fontSize: t.isTV ? t.s(80) : 52, lineHeight: t.isTV ? t.s(88) : 58 }} maxFontSizeMultiplier={DISPLAY_MAX_SCALE}>
        {period === 'all time' ? tr('app.wrapped.yourStorySoFar') : tr('app.wrapped.your', { period })}
      </T>
      <Line>{empty ? (period === 'all time' ? tr('app.wrapped.nothingPlayedYet', { name }) : tr('app.wrapped.nothingPlayedIn', { name, period })) : `${tr('app.wrapped.heresWhatYouWatched', { name })} ${t.isTV ? tr('app.wrapped.pressToBegin') : tr('app.wrapped.swipeToBegin')}`}</Line>
    </View>
  ));
  if (empty) return cards;

  const watchedLine = [s.moviesWatched ? tr('app.wrapped.moviesN', { count: s.moviesWatched, value: fmt(s.moviesWatched) }) : null, s.episodesWatched ? tr('app.wrapped.episodesN', { count: s.episodesWatched, value: fmt(s.episodesWatched) }) : null, s.tracksPlayed ? tr('app.wrapped.songsN', { count: s.tracksPlayed, value: fmt(s.tracksPlayed) }) : null].filter(Boolean).join(', ');
  const peakMonth = s.minutesByMonth?.length === 12 ? argmax(s.minutesByMonth) : -1;
  add('hours', () => (
    <View>
      <Kicker icon="time-outline">{tr('app.wrapped.timeWellSpent')}</Kicker>
      <Huge sub={tr('app.wrapped.hoursOfWatchingListening')}>{hours(s.totalMinutes)}</Huge>
      <Line>
        {tr('app.wrapped.thats')} {tr('app.wrapped.playsN', { count: s.totalPlays, value: fmt(s.totalPlays) })}{watchedLine ? ` — ${watchedLine}` : ''}.{s.liveTvMinutes > 0 ? ` ${tr('app.wrapped.plusHoursOfLive', { value: hours(s.liveTvMinutes) })}` : ''}
      </Line>
      {peakMonth >= 0 && s.minutesByMonth[peakMonth] > 0 ? <Bars values={s.minutesByMonth} labels={monthLetters()} highlight={peakMonth} /> : null}
    </View>
  ));

  const show = s.topShows[0];
  if (show)
    add('show', () => (
      <View>
        <Kicker icon="tv-outline">{tr('app.wrapped.yourTopShow')}</Kicker>
        <TopEntryCard entry={show} others={s.topShows.slice(1, 5)} unit="minutes" />
      </View>
    ));

  const movie = s.topMovies[0];
  if (movie)
    add('movie', () => (
      <View>
        <Kicker icon="film-outline">{tr('app.wrapped.yourTopMovie')}</Kicker>
        <TopEntryCard entry={movie} others={s.topMovies.slice(1, 5)} unit="plays" />
      </View>
    ));

  if (s.topGenres.length) {
    const g = s.topGenres.slice(0, 5);
    const max = Math.max(1, g[0].minutes);
    add('genres', () => (
      <View>
        <Kicker icon="pricetags-outline">{tr('app.wrapped.yourTopGenres')}</Kicker>
        <T weight="900" color="#fff" style={{ fontSize: t.isTV ? t.s(64) : 44, lineHeight: t.isTV ? t.s(72) : 50 }} numberOfLines={2}>
          {g[0].genre}
        </T>
        <View style={{ gap: t.space.sm, marginTop: t.space.lg }}>
          {g.map((x, i) => (
            <View key={x.genre} style={{ gap: 4 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <T weight="800" color="#fff">
                  {i + 1}. {x.genre}
                </T>
                <T variant="small" color="rgba(255,255,255,0.8)">
                  {tr('app.wrapped.hoursShort', { value: hours(x.minutes) })}
                </T>
              </View>
              <View style={{ height: t.isTV ? t.s(10) : 8, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.2)', overflow: 'hidden' }}>
                <View style={{ width: `${(x.minutes / max) * 100}%`, height: '100%', borderRadius: 999, backgroundColor: i === 0 ? '#fff' : 'rgba(255,255,255,0.6)' }} />
              </View>
            </View>
          ))}
        </View>
      </View>
    ));
  }

  const person = w?.topPeople[0];
  if (person && w)
    add('people', () => (
      <View>
        <Kicker icon="people-outline">{tr('web.cards.facesOfYear')}</Kicker>
        <RankList
          lead={{ title: person.name, image: person.imageUrl, round: true, meta: tr('web.cards.ofTheThingsYou', { value: person.kind === 'director' ? tr('web.cards.directed') : tr('web.cards.starredIn'), titles: person.titles }) }}
          rows={w.topPeople.slice(1, 5).map((x) => ({ title: x.name, meta: tr('web.cards.titlesCount', { count: x.titles }) }))}
        />
      </View>
    ));

  const day = s.minutesByWeekday?.length === 7 && Math.max(...s.minutesByWeekday) > 0 ? weekdayNames('long')[argmax(s.minutesByWeekday)] : null;
  const hour = s.minutesByHour?.length === 24 && Math.max(...s.minutesByHour) > 0 ? argmax(s.minutesByHour) : null;
  if (s.longestStreakDays > 0 || day)
    add('streak', () => (
      <View>
        <Kicker icon="flame-outline">{tr('app.wrapped.onARoll')}</Kicker>
        <Huge sub={tr('app.wrapped.daysInARowCount', { count: s.longestStreakDays })}>{fmt(s.longestStreakDays)}</Huge>
        <Line>
          {tr('app.wrapped.yourLongestStreak')}{day ? `. ${tr('app.wrapped.favouriteDay', { day })}` : ''}
          {hour != null ? tr('app.wrapped.andYouWereMost', { value: hourLabel(hour) }) : ''}.
        </Line>
      </View>
    ));

  if (w?.binge) {
    const b = w.binge;
    add('binge', () => (
      <View>
        <Kicker icon="flash-outline">{tr('web.cards.bingeRecord')}</Kicker>
        <Huge sub={tr('web.cards.episodesUnit', { count: b.episodes })}>{fmt(b.episodes)}</Huge>
        <Line>
          {tr('web.cards.ofInOneDay', { title: b.title })} {tr('web.cards.straight', { value: prettyDate(b.date), value2: minLabel(b.minutes) })}
        </Line>
      </View>
    ));
  }

  if (w && w.heatmap.length === 12 && w.heatmap.some((m) => m.some((v) => v > 0))) {
    const peak = w.minutesByMonth.indexOf(Math.max(...w.minutesByMonth));
    add('heatmap', () => (
      <View>
        <Kicker icon="calendar-outline">{tr('web.cards.yearDayByDay')}</Kicker>
        <T weight="900" color="#fff" style={{ fontSize: t.isTV ? t.s(48) : 32, lineHeight: t.isTV ? t.s(56) : 38 }}>
          {tr('web.cards.wasYourBiggestMonth', { value: monthLong(peak) })}
        </T>
        {w.biggestDay ? <Line>{tr('web.cards.biggestDay', { value: prettyDate(w.biggestDay.date), value2: minLabel(w.biggestDay.minutes) })}</Line> : null}
        <Heatmap heat={w.heatmap} />
      </View>
    ));
  }

  const artist = s.topArtists[0];
  if (artist)
    add('artist', () => (
      <View>
        <Kicker icon="musical-notes-outline">{tr('app.wrapped.yourTopArtist')}</Kicker>
        <TopEntryCard entry={artist} others={s.topArtists.slice(1, 5)} unit="plays" />
      </View>
    ));

  const track = w?.topTracks[0];
  if (track && w)
    add('tracks', () => (
      <View>
        <Kicker icon="repeat-outline">{tr('web.cards.onRepeat')}</Kicker>
        <RankList
          lead={{ title: track.title, image: track.posterUrl, meta: [track.subtitle, tr('web.cards.playsCount', { count: track.plays })].filter(Boolean).join(' · ') }}
          rows={w.topTracks.slice(1, 5).map((x) => ({ title: x.title, meta: tr('web.cards.playsCount', { count: x.plays }) }))}
        />
      </View>
    ));

  if (w?.personality)
    add('personality', () => (
      <View>
        <Kicker icon="happy-outline">{tr('web.cards.filmPersonality')}</Kicker>
        <T weight="900" color="#fff" style={{ fontSize: t.isTV ? t.s(72) : 46, lineHeight: t.isTV ? t.s(80) : 52 }}>
          {w.personality.title}
        </T>
        <Line>{w.personality.description}</Line>
        {w.personality.traits.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: t.space.lg }}>
            {w.personality.traits.map((x) => (
              <View key={x} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.18)' }}>
                <T weight="700" color="#fff">
                  {x}
                </T>
              </View>
            ))}
          </View>
        ) : null}
      </View>
    ));

  if (s.highlights.length)
    add('highlights', () => (
      <View>
        <Kicker icon="star-outline">{tr('web.wrapped.highlights')}</Kicker>
        <View style={{ gap: t.space.md }}>
          {s.highlights.slice(0, 6).map((h, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: t.space.md, alignItems: 'flex-start' }}>
              <Icon name="sparkles" color="#fff" size={t.isTV ? t.s(26) : 20} style={{ marginTop: 3 }} />
              <T weight="700" color="#fff" style={{ flex: 1, fontSize: t.isTV ? t.s(28) : 20, lineHeight: t.isTV ? t.s(38) : 28 }}>
                {h}
              </T>
            </View>
          ))}
        </View>
      </View>
    ));

  add('summary', () => {
    const tiles: { label: string; value: string }[] = [
      { label: tr('app.wrapped.hours2'), value: hours(s.totalMinutes) },
      { label: tr('admin.stats.plays'), value: fmt(s.totalPlays) },
      { label: tr('admin.branding.movies'), value: fmt(s.moviesWatched) },
      { label: tr('item.episodes'), value: fmt(s.episodesWatched) },
      { label: tr('web.search.songs'), value: fmt(s.tracksPlayed) },
      { label: tr('app.wrapped.bestStreak'), value: tr('web.sourceForm.daysShort', { value: fmt(s.longestStreakDays) }) },
    ];
    const tops = [
      show ? { k: tr('app.wrapped.topShow'), v: show.title } : null,
      movie ? { k: tr('app.wrapped.topMovie'), v: movie.title } : null,
      artist ? { k: tr('app.wrapped.topArtist'), v: artist.title } : null,
      s.topGenres[0] ? { k: tr('app.wrapped.topGenre'), v: s.topGenres[0].genre } : null,
    ].filter(Boolean) as { k: string; v: string }[];
    return (
      <View style={{ padding: t.isTV ? t.s(36) : 22, borderRadius: t.radius * 1.5, backgroundColor: 'rgba(0,0,0,0.3)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)' }}>
        <Kicker icon="ribbon-outline">{period === 'all time' ? tr('web.wrapped.allTime') : period} · {name}</Kicker>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: t.space.md }}>
          {tiles.map((x) => (
            <View key={x.label} style={{ width: t.isTV || t.wide ? '33.33%' : '50%' }}>
              <T weight="900" color="#fff" style={{ fontSize: t.isTV ? t.s(44) : 30, lineHeight: t.isTV ? t.s(50) : 36 }}>
                {x.value}
              </T>
              <T variant="caption" color="rgba(255,255,255,0.75)" style={{ textTransform: 'uppercase' }}>
                {x.label}
              </T>
            </View>
          ))}
        </View>
        {tops.length ? (
          <View style={{ gap: 6, marginTop: t.space.lg, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.2)', paddingTop: t.space.md }}>
            {tops.map((x) => (
              <View key={x.k} style={{ flexDirection: 'row', gap: t.space.md }}>
                <T variant="small" color="rgba(255,255,255,0.7)" style={{ width: t.isTV ? t.s(140) : 96 }}>
                  {x.k}
                </T>
                <T weight="800" color="#fff" style={{ flex: 1 }} numberOfLines={1}>
                  {x.v}
                </T>
              </View>
            ))}
          </View>
        ) : null}
        <T variant="small" color="rgba(255,255,255,0.6)" style={{ marginTop: t.space.md }}>
          {serverName}
        </T>
      </View>
    );
  });

  return cards;
}
