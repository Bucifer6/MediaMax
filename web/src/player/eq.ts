/**
 * Music equaliser: 10 bands an octave apart (the classic graphic EQ), presets, and the gain plan the music output
 * (musicOutput.ts) applies. Pure, so it is unit-tested in Node (web/test/eq.test.ts).
 *
 * The first band is a low shelf and the last a high shelf (they lift or cut everything below / above them, like the
 * bass and treble knobs of a stereo); the bands between are peaking filters. A pre-amp cut as large as the biggest
 * boost keeps a boosted EQ from clipping.
 */
import type { MusicEq } from '@mediamax/shared';
import { t as tr } from '../i18n';

export const EQ_BANDS_HZ = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;
export const EQ_MAX_DB = 12;
/** Peaking band width: one octave (Q ≈ 1.41), so neighbouring bands overlap smoothly. */
export const EQ_Q = 1.41;

export type EqPresetId = 'flat' | 'bass' | 'bass-cut' | 'treble' | 'vocal' | 'rock' | 'pop' | 'electronic' | 'hiphop' | 'jazz' | 'classical' | 'acoustic' | 'loudness' | 'late-night';

/** Gains in dB per band, low to high. */
export const EQ_PRESETS: Record<EqPresetId, number[]> = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  bass: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
  'bass-cut': [-6, -5, -4, -2, 0, 0, 0, 0, 0, 0],
  treble: [0, 0, 0, 0, 0, 0, 2, 4, 5, 6],
  vocal: [-2, -2, -1, 0, 2, 4, 4, 3, 1, 0],
  rock: [4, 3, 2, 0, -1, -1, 1, 3, 4, 4],
  pop: [-1, 0, 2, 3, 4, 3, 1, 0, -1, -1],
  electronic: [5, 4, 2, 0, -2, 0, 1, 2, 4, 5],
  hiphop: [5, 5, 3, 1, -1, -1, 1, 0, 2, 3],
  jazz: [3, 2, 1, 2, -1, -1, 0, 1, 2, 3],
  classical: [4, 3, 2, 1, 0, 0, 0, 2, 3, 4],
  acoustic: [3, 3, 2, 1, 1, 1, 2, 3, 2, 1],
  loudness: [6, 4, 2, 0, -1, 0, 0, 2, 4, 5],
  'late-night': [-3, -2, -1, 0, 1, 2, 2, 1, -1, -2],
};

export const EQ_PRESET_IDS = Object.keys(EQ_PRESETS) as EqPresetId[];

export function presetLabel(id: string): string {
  switch (id) {
    case 'flat': return tr('eq.preset.flat');
    case 'bass': return tr('eq.preset.bass');
    case 'bass-cut': return tr('eq.preset.bassCut');
    case 'treble': return tr('eq.preset.treble');
    case 'vocal': return tr('eq.preset.vocal');
    case 'rock': return tr('eq.preset.rock');
    case 'pop': return tr('eq.preset.pop');
    case 'electronic': return tr('eq.preset.electronic');
    case 'hiphop': return tr('eq.preset.hiphop');
    case 'jazz': return tr('eq.preset.jazz');
    case 'classical': return tr('eq.preset.classical');
    case 'acoustic': return tr('eq.preset.acoustic');
    case 'loudness': return tr('eq.preset.loudness');
    case 'late-night': return tr('eq.preset.lateNight');
    default: return tr('eq.preset.custom');
  }
}

/** Band label: 31, 62 … 1k, 2k … 16k. */
export const bandLabel = (hz: number) => (hz >= 1000 ? `${hz / 1000}k` : String(hz));

const clampDb = (g: unknown) => {
  const n = Number(g);
  return Number.isFinite(n) ? Math.max(-EQ_MAX_DB, Math.min(EQ_MAX_DB, Math.round(n * 2) / 2)) : 0;
};

/** The stored preference, cleaned (10 bands, ±12 dB, 0.5 dB steps). Unset = off and flat. */
export function normalizeEq(eq: Partial<MusicEq> | null | undefined): MusicEq {
  const src = Array.isArray(eq?.gains) ? eq!.gains : [];
  return {
    enabled: eq?.enabled === true,
    preset: typeof eq?.preset === 'string' && eq.preset ? eq.preset : 'flat',
    gains: EQ_BANDS_HZ.map((_, i) => clampDb(src[i])),
  };
}

/** What the output applies: null = bypass (off, or every band at 0 dB). */
export function eqPlan(eq: Partial<MusicEq> | null | undefined): { gains: number[]; preampDb: number } | null {
  const n = normalizeEq(eq);
  if (!n.enabled || n.gains.every((g) => g === 0)) return null;
  const boost = Math.max(0, ...n.gains);
  return { gains: n.gains, preampDb: boost ? -boost : 0 };
}

/** Pick a preset (keeps on/off as it is). */
export function withPreset(eq: Partial<MusicEq> | null | undefined, id: EqPresetId): MusicEq {
  return { ...normalizeEq(eq), preset: id, gains: [...EQ_PRESETS[id]] };
}

/** Move one band: the EQ becomes `custom` unless the gains still match a preset. */
export function withBand(eq: Partial<MusicEq> | null | undefined, band: number, db: number): MusicEq {
  const n = normalizeEq(eq);
  const gains = n.gains.map((g, i) => (i === band ? clampDb(db) : g));
  const match = EQ_PRESET_IDS.find((id) => EQ_PRESETS[id].every((g, i) => g === gains[i]));
  return { ...n, gains, preset: match ?? 'custom' };
}
