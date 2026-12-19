/**
 * Library radio (app/radio.tsx, src/state/music.tsx startRadio): the choices on the Radio screen and the POST /dj/mix
 * request they make. Pure, so it is unit-tested in Node (tests/radio-options.test.mjs).
 *
 * A radio starts from a song, album or artist (the seed), or from any mix of genres, a mood, a beat and a decade. Moods
 * are energy bands (percentiles of the library's analysed tracks, `energyMin` / `energyMax`), sometimes with a tempo
 * range, and an energy curve; beats are BPM ranges (half / double time counts, server side).
 */
import type { DjEnergyCurve, DjMixRequest } from '../api/types';
import { t as tx } from '@/i18n';

export interface RadioMood {
  key: string;
  label: string;
  icon: string;
  energyMin?: number;
  energyMax?: number;
  bpmMin?: number;
  bpmMax?: number;
  curve: DjEnergyCurve;
}

export const RADIO_MOODS: RadioMood[] = [
  { key: 'chill', get label() { return tx('app.radio.mood.chill'); }, icon: 'cafe-outline', energyMax: 0.35, curve: 'chill' },
  { key: 'feelgood', get label() { return tx('app.radio.mood.feelGood'); }, icon: 'sunny-outline', energyMin: 0.4, energyMax: 0.85, curve: 'steady' },
  { key: 'party', get label() { return tx('app.radio.mood.party'); }, icon: 'sparkles-outline', energyMin: 0.6, bpmMin: 100, bpmMax: 135, curve: 'peak' },
  { key: 'club', get label() { return tx('app.radio.mood.club'); }, icon: 'disc-outline', energyMin: 0.6, bpmMin: 115, bpmMax: 135, curve: 'steady' },
  { key: 'workout', get label() { return tx('app.radio.mood.workout'); }, icon: 'barbell-outline', energyMin: 0.65, bpmMin: 120, bpmMax: 160, curve: 'build' },
  { key: 'driving', get label() { return tx('app.radio.mood.driving'); }, icon: 'car-outline', energyMin: 0.4, energyMax: 0.9, bpmMin: 90, bpmMax: 128, curve: 'steady' },
  { key: 'focus', get label() { return tx('app.radio.mood.focus'); }, icon: 'bulb-outline', energyMin: 0.1, energyMax: 0.5, curve: 'steady' },
];

export interface RadioBeat {
  key: string;
  label: string;
  bpmMin?: number;
  bpmMax?: number;
}

export const RADIO_BEATS: RadioBeat[] = [
  { key: 'slow', get label() { return tx('app.radio.beat.slow'); }, bpmMax: 95 },
  { key: 'mid', get label() { return tx('app.radio.beat.mid'); }, bpmMin: 95, bpmMax: 115 },
  { key: 'dance', get label() { return tx('app.radio.beat.dance'); }, bpmMin: 115, bpmMax: 130 },
  { key: 'fast', get label() { return tx('app.radio.beat.fast'); }, bpmMin: 130 },
];

/** Decades offered (the start year); the 2020s run to the end of the decade. */
export const RADIO_DECADES = [1960, 1970, 1980, 1990, 2000, 2010, 2020];
export const decadeLabel = (d: number) => (d >= 2000 ? `${d}s` : `'${String(d).slice(2)}s`);

export interface RadioChoice {
  seed?: { id: string; title: string } | null;
  genres?: string[];
  /** Big genres (server families, sent exactly as listed). */
  families?: string[];
  mood?: string | null;
  beat?: string | null;
  decade?: number | null;
  libraryId?: string | null;
}

/** The POST /dj/mix request for a choice. A beat narrows a mood's tempo range (the overlap; the beat's own when none). */
export function radioRequest(c: RadioChoice): DjMixRequest {
  const req: DjMixRequest = { harmonic: true, curve: 'steady' };
  if (c.seed) req.seedItemId = c.seed.id;
  if (c.genres?.length) req.genres = [...c.genres];
  if (c.families?.length) req.families = [...c.families];
  if (c.libraryId) req.libraryId = c.libraryId;
  const mood = RADIO_MOODS.find((m) => m.key === c.mood);
  if (mood) {
    req.curve = mood.curve;
    if (mood.energyMin != null) req.energyMin = mood.energyMin;
    if (mood.energyMax != null) req.energyMax = mood.energyMax;
    if (mood.bpmMin != null) req.bpmMin = mood.bpmMin;
    if (mood.bpmMax != null) req.bpmMax = mood.bpmMax;
  }
  const beat = RADIO_BEATS.find((b) => b.key === c.beat);
  if (beat) {
    const lo = Math.max(req.bpmMin ?? 0, beat.bpmMin ?? 0);
    const hi = Math.min(req.bpmMax ?? Infinity, beat.bpmMax ?? Infinity);
    const overlap = lo < hi;
    const min = overlap ? lo : beat.bpmMin ?? 0;
    const max = overlap ? hi : beat.bpmMax ?? Infinity;
    if (min > 0) req.bpmMin = min;
    else delete req.bpmMin;
    if (Number.isFinite(max)) req.bpmMax = max;
    else delete req.bpmMax;
  }
  if (c.decade) {
    req.yearFrom = c.decade;
    req.yearTo = c.decade + 9;
  }
  return req;
}

/** The radio's name: "<seed> radio", else its genres / mood / beat / decade ("House · Party · 90s radio"). */
export function radioLabel(c: RadioChoice): string {
  if (c.seed) return tx('web.miniPlayer.radioBasedOnTitle', { title: c.seed.title });
  const parts = [
    ...[...(c.families ?? []), ...(c.genres ?? [])].slice(0, 2),
    RADIO_MOODS.find((m) => m.key === c.mood)?.label,
    RADIO_BEATS.find((b) => b.key === c.beat)?.label,
    c.decade ? decadeLabel(c.decade) : undefined,
  ].filter((x): x is string => !!x);
  return parts.length ? tx('app.radio.labelOf', { name: parts.join(' · ') }) : tx('app.radio.libraryRadio');
}

/** The POST /dj/mix request that starts a radio: always plain Radio (`mode: 'radio'`), never a preset or a Mix. */
export function radioStartRequest(req: DjMixRequest): DjMixRequest {
  const { presetId: _preset, ...rest } = req;
  return { harmonic: true, curve: 'steady', ...rest, mode: 'radio' };
}

/** How many of the played tracks a top-up sends as history (never repeated), and how many it asks for. */
const TOP_UP_HISTORY = 2000;
const TOP_UP_COUNT = 10;

/** A radio's top-up request: the server's resolved request (its anchor keeps it close to the start), without the seed. */
export function radioTopUpRequest(resolved: DjMixRequest, playedIds: string[]): DjMixRequest {
  return { ...radioStartRequest(resolved), seedItemId: undefined, history: playedIds.slice(-TOP_UP_HISTORY), count: TOP_UP_COUNT };
}
