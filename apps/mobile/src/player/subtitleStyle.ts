/**
 * Subtitle appearance (UserPreferences.subtitleStyle) for the app's own subtitle overlay and the settings editor:
 * the web's presets and fine-tuning (web/src/player/subtitleStyle.ts, Settings › Subtitles), drawn with React Native
 * text styles. Pure (no React Native import) for the plain-Node tests; `os` picks the platform font names.
 *
 * The app draws server (sidecar) subtitles itself, so every field applies except `assStyles` (no libass here).
 */
import type { SubtitleStyle } from '@/api/types';

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = { size: 'medium', color: 'white', background: 'shadow', font: 'default', position: 'bottom', verticalOffset: 0, edge: 'outline', assStyles: 'auto' };

/** The free-form style fields (unset = the preset look). */
export const SUBTITLE_FREE_FIELDS = [
  'fontScale', 'textColor', 'backgroundColor', 'backgroundOpacity', 'outlineColor', 'outlineWidth', 'shadowOpacity', 'shadowBlur', 'cornerRadius', 'bold',
] as const;

/** "Reset to default": the preset defaults with every free-form field cleared (the server clears a field sent as null). */
export const RESET_SUBTITLE_STYLE = {
  ...DEFAULT_SUBTITLE_STYLE, ...Object.fromEntries(SUBTITLE_FREE_FIELDS.map((k) => [k, null])),
} as unknown as SubtitleStyle;

export function subtitleStyleOf(s: Partial<SubtitleStyle> | null | undefined): SubtitleStyle {
  return { ...DEFAULT_SUBTITLE_STYLE, ...(s ?? {}) };
}

/** True when the style is the default look (no preset changed, no fine-tuning). */
export function isDefaultSubtitleStyle(s: Partial<SubtitleStyle> | null | undefined): boolean {
  const style = subtitleStyleOf(s);
  return (Object.keys(DEFAULT_SUBTITLE_STYLE) as (keyof SubtitleStyle)[]).every((k) => style[k] === DEFAULT_SUBTITLE_STYLE[k])
    && SUBTITLE_FREE_FIELDS.every((k) => style[k] == null);
}

/** Preset fields offered as lists (as on the web, without the ASS styling choice: the app has no libass). */
export type SubtitlePresetField = 'size' | 'color' | 'background' | 'font' | 'position' | 'verticalOffset' | 'edge';

export const SUBTITLE_PRESETS: { [K in SubtitlePresetField]-?: { value: NonNullable<SubtitleStyle[K]>; key: string }[] } = {
  size: [{ value: 'small', key: 'substyle.small' }, { value: 'medium', key: 'substyle.medium' }, { value: 'large', key: 'substyle.large' }, { value: 'xlarge', key: 'substyle.extraLarge' }],
  color: [{ value: 'white', key: 'substyle.white' }, { value: 'yellow', key: 'substyle.yellow' }, { value: 'cyan', key: 'substyle.cyan' }, { value: 'green', key: 'substyle.green' }],
  background: [{ value: 'none', key: 'settings.subtitles.off' }, { value: 'shadow', key: 'substyle.dropShadow' }, { value: 'box', key: 'substyle.translucentBox' }, { value: 'boxSolid', key: 'substyle.solidBox' }],
  font: [{ value: 'default', key: 'item.default' }, { value: 'serif', key: 'substyle.serif' }, { value: 'mono', key: 'substyle.monospace' }, { value: 'rounded', key: 'substyle.rounded' }],
  position: [{ value: 'bottom', key: 'substyle.bottom' }, { value: 'raised', key: 'substyle.raised' }],
  verticalOffset: [{ value: 0, key: 'player.auto' }, { value: 5, key: '5%' }, { value: 10, key: '10%' }, { value: 15, key: '15%' }, { value: 20, key: '20%' }],
  edge: [{ value: 'outline', key: 'substyle.outline' }, { value: 'shadow', key: 'substyle.dropShadow' }, { value: 'none', key: 'settings.subtitles.off' }],
};

export const SUBTITLE_FIELD_KEYS: Record<SubtitlePresetField, string> = {
  size: 'substyle.field.size',
  color: 'substyle.field.color',
  background: 'substyle.field.background',
  font: 'substyle.field.font',
  position: 'substyle.field.position',
  verticalOffset: 'substyle.field.verticalOffset',
  edge: 'substyle.field.edge',
};

/** Fine-tune ranges (web Settings › Subtitles › Fine-tune): min, max, step, the value shown when unset, unit. */
export type RangeField = 'fontScale' | 'backgroundOpacity' | 'outlineWidth' | 'shadowOpacity' | 'shadowBlur' | 'cornerRadius' | 'hdrBrightness';
export const SUBTITLE_RANGES: Record<RangeField, { min: number; max: number; step: number; unit: string }> = {
  fontScale: { min: 50, max: 200, step: 10, unit: ' %' },
  backgroundOpacity: { min: 0, max: 100, step: 10, unit: ' %' },
  outlineWidth: { min: 1, max: 5, step: 1, unit: '' },
  shadowOpacity: { min: 0, max: 100, step: 10, unit: ' %' },
  shadowBlur: { min: 0, max: 10, step: 1, unit: '' },
  cornerRadius: { min: 0, max: 16, step: 2, unit: ' px' },
  hdrBrightness: { min: 0, max: 100, step: 10, unit: ' %' },
};

/** The value a range shows when the style doesn't set it. */
export function rangeDefault(field: RangeField, style: SubtitleStyle): number {
  switch (field) {
    case 'fontScale': return 100;
    case 'backgroundOpacity': return style.background === 'boxSolid' ? 100 : 62;
    case 'outlineWidth': return 2;
    case 'shadowOpacity': return 90;
    case 'shadowBlur': return 5;
    case 'cornerRadius': return 0;
    case 'hdrBrightness': return 70;
  }
}

/** The choices a range offers (min…max by step, plus its current value if it sits between steps). */
export function rangeChoices(field: RangeField, current?: number | null): number[] {
  const r = SUBTITLE_RANGES[field];
  const out: number[] = [];
  for (let v = r.min; v <= r.max; v += r.step) out.push(v);
  if (current != null && Number.isFinite(current) && !out.includes(current) && current >= r.min && current <= r.max) out.push(current);
  return out.sort((a, b) => a - b);
}

/** Colour swatches for the colour fields (the presets' colours first). */
export const SUBTITLE_SWATCHES = ['#FFFFFF', '#FFE94D', '#5FF2FF', '#6DFF7A', '#FFB74D', '#FF8A80', '#F48FB1', '#CE93D8', '#9E9E9E', '#000000'] as const;

const SCALE: Record<SubtitleStyle['size'], number> = { small: 0.75, medium: 1, large: 1.3, xlarge: 1.65 };
const COLORS: Record<SubtitleStyle['color'], string> = { white: '#FFFFFF', yellow: '#FFE94D', cyan: '#5FF2FF', green: '#6DFF7A' };

function rgba(hex: string, opacity: number): string {
  const n = parseInt(hex.slice(1, 7), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(100, opacity)) / 100})`;
}

/** Platform font for the `font` choice; undefined = the app's body face. */
export function subtitleFontFamily(font: SubtitleStyle['font'], os: string): string | undefined {
  const ios = os === 'ios';
  switch (font) {
    case 'serif': return ios ? 'Georgia' : 'serif';
    case 'mono': return ios ? 'Menlo' : 'monospace';
    case 'rounded': return ios ? 'Arial Rounded MT Bold' : 'sans-serif-medium';
    default: return undefined;
  }
}

/** The React Native look of the subtitle text (sizes relative to the medium size the player picks). */
export interface SubtitleLook {
  /** Multiplier on the medium font size. */
  scale: number;
  color: string;
  weight: '400' | '500' | '600';
  fontFamily?: string;
  backgroundColor: string;
  borderRadius: number;
  textShadowColor?: string;
  textShadowRadius?: number;
  textShadowOffset?: { width: number; height: number };
}

/**
 * The look of `style` (already merged with the defaults or not). `hdrColor`: the HDR comfort colour while HDR plays
 * (playerPrefs.hdrSubtitleColor), which replaces the text colour.
 */
export function subtitleLook(s: Partial<SubtitleStyle> | null | undefined, os: string, hdrColor?: string | null): SubtitleLook {
  const style = subtitleStyleOf(s);
  const boxed = style.background === 'box' || style.background === 'boxSolid';
  const backgroundColor = boxed ? rgba(style.backgroundColor ?? '#000000', style.backgroundOpacity ?? (style.background === 'box' ? 62 : 100)) : 'transparent';
  const look: SubtitleLook = {
    scale: style.fontScale ? style.fontScale / 100 : SCALE[style.size] ?? 1,
    color: hdrColor ?? style.textColor ?? COLORS[style.color] ?? '#FFFFFF',
    weight: style.bold === false ? '400' : style.font === 'mono' ? '500' : '600',
    fontFamily: subtitleFontFamily(style.font, os),
    backgroundColor,
    borderRadius: boxed ? style.cornerRadius ?? 4 : 0,
  };
  if (boxed) {
    // A soft lift off the box, as on the web.
    return { ...look, textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 2, textShadowOffset: { width: 0, height: 1 } };
  }
  const edge = style.edge ?? 'outline';
  if (style.background === 'none' || edge === 'none') return look;
  if (edge === 'shadow') {
    return { ...look, textShadowColor: rgba('#000000', style.shadowOpacity ?? 90), textShadowRadius: style.shadowBlur ?? 3, textShadowOffset: { width: 2, height: 2 } };
  }
  // Outline: React Native has one text shadow, so the outline is a tight dark glow (wider with outlineWidth).
  return { ...look, textShadowColor: rgba(style.outlineColor ?? '#000000', 95), textShadowRadius: 2 + (style.outlineWidth ?? 2) * 2, textShadowOffset: { width: 0, height: 1 } };
}

/** Lift above the bottom edge in points: the vertical offset (% of the video height), else "raised". */
export function subtitleLift(s: Partial<SubtitleStyle> | null | undefined, videoHeight: number, raised: number): number {
  const style = subtitleStyleOf(s);
  if (style.verticalOffset) return Math.round(videoHeight * (style.verticalOffset / 100));
  return style.position === 'raised' ? raised : 0;
}

/* ------------------------------ delay and word replacements ------------------------------ */

/** In-player subtitle delay (ms; positive = later), as on the web: ±10 s in 0.1 s steps. */
export const SUB_DELAY_MAX = 10000;
export const SUB_DELAY_STEP = 100;

/** The delay after nudging by `delta` (null = reset), clamped and snapped to the step. */
export function nudgeSubDelay(current: number, delta: number | null): number {
  if (delta == null) return 0;
  const next = Math.round((current + delta) / SUB_DELAY_STEP) * SUB_DELAY_STEP;
  return Math.max(-SUB_DELAY_MAX, Math.min(SUB_DELAY_MAX, next)) || 0;
}

/** "+0.3s" / "−1.25s" / "0.0s", as the web player shows it. */
export function formatSubDelay(ms: number): string {
  const r = Math.round(ms / 10) * 10;
  const abs = Math.abs(r / 1000).toFixed(r % 100 ? 2 : 1);
  return `${r > 0 ? '+' : r < 0 ? '−' : ''}${abs}s`;
}

/** The AutoSync line after a sync (web: offset in seconds, "frame rate fixed" or "in parts"). */
export function syncMovedKind(map: { ratio: number; offsetMs: number; groups: unknown[] }): 'parts' | 'rate' | 'offset' {
  return map.groups.length ? 'parts' : map.ratio !== 1 ? 'rate' : 'offset';
}

export type WordReplacement = { from: string; to: string };
export const MAX_REPLACEMENTS = 50;
export const MAX_REPLACEMENT_LENGTH = 60;

/** Rows as saved: trimmed, at most 60 characters, rows without a word dropped, at most 50. */
export function cleanReplacements(rows: readonly WordReplacement[]): WordReplacement[] {
  return rows
    .map((r) => ({ from: r.from.trim().slice(0, MAX_REPLACEMENT_LENGTH), to: r.to.trim().slice(0, MAX_REPLACEMENT_LENGTH) }))
    .filter((r) => r.from)
    .slice(0, MAX_REPLACEMENTS);
}

/** True when the cleaned rows differ from what is saved. */
export function replacementsChanged(rows: readonly WordReplacement[], saved: readonly WordReplacement[] | null | undefined): boolean {
  return JSON.stringify(cleanReplacements(rows)) !== JSON.stringify(saved ?? []);
}
