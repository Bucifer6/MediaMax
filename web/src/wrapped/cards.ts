import type { WrappedStory } from '@mediamax/shared';
import { formatLocale, t as tx } from '../i18n';
import { monthNames } from '../utils/format';

/** One story card. The DOM view and the 1080×1920 PNG export both draw from this model. */
export interface StoryCard {
  id: string;
  kind: 'intro' | 'total' | 'titles' | 'genres' | 'people' | 'binge' | 'personality' | 'heatmap' | 'music' | 'outro';
  eyebrow: string;
  /** Big kinetic number / word (optional). */
  big?: string;
  bigUnit?: string;
  headline: string;
  sub?: string;
  /** Ranked rows (titles, genres, people, artists). */
  list?: { title: string; meta: string; image: string | null; round?: boolean }[];
  /** Hero artwork (also tints the background). */
  image?: string | null;
  /** Month × day minutes (heatmap card). */
  heat?: number[][];
  traits?: string[];
  /** Fallback accent hue (0-360) when there is no artwork to sample. */
  hue: number;
}

/** Short month names in the interface language (heatmap rows). */
export const shortMonths = () => monthNames('short');

export function hoursLabel(min: number): { value: string; unit: string; minutes: boolean } {
  if (min < 60) { const n = Math.round(min); return { value: String(n), unit: tx('web.cards.minutesUnit', { count: n }), minutes: true }; }
  const h = min < 600 ? Math.round(min / 6) / 10 : Math.round(min / 60);
  return { value: h.toLocaleString(formatLocale(), { maximumFractionDigits: 1 }), unit: tx('web.cards.hoursUnit', { count: h }), minutes: false };
}
const fmtMin = (m: number) => {
  const h = hoursLabel(m);
  return `${h.value} ${h.minutes ? 'min' : 'h'}`;
};
function prettyDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y || 2000, (m || 1) - 1, d || 1)).toLocaleDateString(formatLocale(), { day: 'numeric', month: 'long', year: y ? 'numeric' : undefined, timeZone: 'UTC' });
}

/** The cards for a story, in order. Cards with nothing to show are left out. */
export function buildCards(s: WrappedStory, serverName: string): StoryCard[] {
  const cards: StoryCard[] = [];
  const first = s.topTitles[0];
  cards.push({
    id: 'intro', kind: 'intro', eyebrow: tx('web.cards.wrapped', { server: serverName }), big: s.year == null ? tx('web.cards.allTime') : String(s.year),
    headline: s.year == null ? tx('web.cards.heresYourStorySo', { displayName: s.displayName }) : tx('web.cards.thisWasYourYear', { displayName: s.displayName }), get sub() { return tx('web.cards.tapToContinue'); }, image: first?.posterUrl ?? null, hue: 280,
  });
  if (s.totalMinutes <= 0) {
    cards.push({ id: 'outro', kind: 'outro', eyebrow: tx('web.cards.nothingYet'), headline: tx('web.cards.yourStoryStartsWith'), hue: 200 });
    return cards;
  }
  const t = hoursLabel(s.totalMinutes);
  cards.push({
    id: 'total', kind: 'total', eyebrow: s.year == null ? tx('web.cards.timeSoFar') : tx('web.cards.timeInYear', { year: s.year }), big: t.value, bigUnit: t.unit,
    headline: tx('web.cards.spentWatchingAndListening'), sub: tx('web.cards.playsAcrossDays', { value: s.totalPlays.toLocaleString(formatLocale()), count: s.activeDays, value2: s.longestStreakDays > 1 ? ` ${tx('web.cards.dayStreak', { longestStreakDays: s.longestStreakDays })}` : '' }),
    hue: 330,
  });
  if (s.topTitles.length) {
    cards.push({
      id: 'titles', kind: 'titles', eyebrow: tx('web.cards.onYourScreen'), headline: first.title, sub: tx('web.cards.wasYourNumberOne', { value: fmtMin(first.minutes) }), image: first.posterUrl,
      list: s.topTitles.slice(0, 5).map((e) => ({ title: e.title, meta: `${e.subtitle ?? ''}${e.subtitle ? ' · ' : ''}${fmtMin(e.minutes)}`, image: e.posterUrl })), hue: 20,
    });
  }
  if (s.topGenres.length) {
    cards.push({
      id: 'genres', kind: 'genres', eyebrow: tx('web.cards.yourGenres'), big: s.topGenres[0].genre, headline: tx('web.cards.cameOutOnTop'), hue: 160,
      list: s.topGenres.slice(0, 5).map((g) => ({ title: g.genre, meta: fmtMin(g.minutes), image: null })),
    });
  }
  if (s.topPeople.length) {
    const p = s.topPeople[0];
    cards.push({
      id: 'people', kind: 'people', eyebrow: tx('web.cards.facesOfYear'), headline: p.name, sub: tx('web.cards.ofTheThingsYou', { value: p.kind === 'director' ? tx('web.cards.directed') : tx('web.cards.starredIn'), titles: p.titles }), image: p.imageUrl,
      list: s.topPeople.slice(0, 5).map((x) => ({ title: x.name, meta: tx('web.cards.titlesCount', { count: x.titles }), image: x.imageUrl, round: true })), hue: 45,
    });
  }
  if (s.binge) {
    cards.push({
      id: 'binge', kind: 'binge', eyebrow: tx('web.cards.bingeRecord'), big: String(s.binge.episodes), bigUnit: tx('web.cards.episodesUnit', { count: s.binge.episodes }), headline: tx('web.cards.ofInOneDay', { title: s.binge.title }),
      sub: tx('web.cards.straight', { value: prettyDate(s.binge.date), value2: fmtMin(s.binge.minutes) }), image: s.binge.posterUrl, hue: 0,
    });
  }
  cards.push({
    id: 'personality', kind: 'personality', eyebrow: tx('web.cards.filmPersonality'), headline: s.personality.title, sub: s.personality.description, traits: s.personality.traits, hue: 260,
  });
  if (s.heatmap.length === 12 && s.heatmap.some((m) => m.some((v) => v > 0))) {
    const peak = s.minutesByMonth.indexOf(Math.max(...s.minutesByMonth));
    cards.push({
      id: 'heatmap', kind: 'heatmap', eyebrow: tx('web.cards.yearDayByDay'), headline: tx('web.cards.wasYourBiggestMonth', { value: monthNames('long')[peak] }),
      sub: s.biggestDay ? tx('web.cards.biggestDay', { value: prettyDate(s.biggestDay.date), value2: fmtMin(s.biggestDay.minutes) }) : undefined, heat: s.heatmap, hue: 190,
    });
  }
  if (s.topArtists.length || s.topTracks.length) {
    const a = s.topArtists[0];
    const tr = s.topTracks[0];
    cards.push({
      id: 'music', kind: 'music', eyebrow: tx('web.cards.onRepeat'), headline: a?.title ?? tr.title, sub: a ? tx('web.cards.yourTopArtistOf', { value: fmtMin(s.musicMinutes) }) : tx('web.cards.yourTopTrackPlays', { plays: tr.plays }),
      image: a?.posterUrl ?? tr?.posterUrl ?? null,
      list: s.topTracks.slice(0, 5).map((x) => ({ title: x.title, meta: `${x.subtitle ? `${x.subtitle} · ` : ''}${tx('web.cards.playsCount', { count: x.plays })}`, image: x.posterUrl })), hue: 300,
    });
  }
  cards.push({
    id: 'outro', kind: 'outro', eyebrow: `${tx('web.cards.wrapped', { server: serverName })} ${s.year ?? ''}`.trim(), big: t.value, bigUnit: t.unit,
    headline: s.personality.title, sub: [first && `#1 ${first.title}`, s.topGenres[0] && tx('web.cards.topGenre', { genre: s.topGenres[0].genre }), s.topArtists[0] && `${tx('web.cards.onRepeat')} ${s.topArtists[0].title}`].filter(Boolean).join('  ·  '),
    image: first?.posterUrl ?? null, hue: 220,
  });
  return cards;
}

/** Background colours for a card from a sampled artwork colour (rgb) or the card's hue. */
export function tintColors(rgb: [number, number, number] | null, hue: number): { from: string; to: string; accent: string } {
  if (!rgb) return { from: `hsl(${hue} 70% 32%)`, to: `hsl(${(hue + 40) % 360} 75% 12%)`, accent: `hsl(${(hue + 180) % 360} 90% 70%)` };
  const [r, g, b] = rgb.map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  if (max !== min) {
    const d = max - min;
    h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = Math.round(h * 60 + 360) % 360;
  } else h = hue;
  const sat = max === min ? 20 : Math.max(45, Math.min(85, Math.round(((max - min) / (1 - Math.abs(max + min - 1) || 1)) * 100)));
  return { from: `hsl(${h} ${sat}% 34%)`, to: `hsl(${(h + 30) % 360} ${sat}% 10%)`, accent: `hsl(${(h + 160) % 360} 90% 72%)` };
}
