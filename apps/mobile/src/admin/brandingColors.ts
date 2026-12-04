/**
 * Pure helpers of the branding studio: colour parsing and contrast grades (same rules as the web studio), the
 * seasonal-theme "MM-DD" dates and list editing of home rows / pins.
 */

/** "#abc", "#aabbcc" or "#aabbccdd" as a lowercase "#rrggbb"; null for anything else (named colours, rgb()…). */
export function toHex(c: string | null | undefined): string | null {
  const s = (c ?? '').trim();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(s)) return ('#' + s.slice(1).split('').map((x) => x + x).join('')).toLowerCase();
  if (/^#[0-9a-f]{8}$/i.test(s)) return s.slice(0, 7).toLowerCase();
  return null;
}

/** A colour the phone can draw as a swatch (hex, rgb()/rgba(), hsl()/hsla() or a CSS colour word). */
export function isDrawableColor(c: string | null | undefined): boolean {
  const s = (c ?? '').trim();
  if (!s) return false;
  if (toHex(s)) return true;
  if (/^(rgb|rgba|hsl|hsla)\(\s*[-\d.%\s,/]+\)$/i.test(s)) return true;
  return /^[a-z]{3,20}$/i.test(s);
}

/** WCAG relative luminance of a "#rrggbb" colour. */
export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}

/** Contrast ratio of two hex colours (1–21); null when either is not hex. */
export function contrast(a: string, b: string): number | null {
  const ha = toHex(a);
  const hb = toHex(b);
  if (!ha || !hb) return null;
  const la = luminance(ha);
  const lb = luminance(hb);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** AA (≥ 4.5), AA for large text (≥ 3) or a failure. */
export function contrastGrade(ratio: number): 'aa' | 'aaLarge' | 'fail' {
  return ratio >= 4.5 ? 'aa' : ratio >= 3 ? 'aaLarge' : 'fail';
}

/** Readable button text for a primary colour (dark on light fills, white otherwise); null when not hex. */
export function autoTextOn(primary: string): string | null {
  const hex = toHex(primary);
  if (!hex) return null;
  return luminance(hex) > 0.4 ? '#111111' : '#ffffff';
}

/* ---------------- seasonal theme dates ---------------- */

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** "MM-DD" → { month 1–12, day 1–31 } (out-of-range parts are clamped; garbage gives 1 January). */
export function parseMonthDay(value: string): { month: number; day: number } {
  const [m, d] = value.split('-').map((x) => Number.parseInt(x, 10));
  const month = Number.isFinite(m) ? Math.min(12, Math.max(1, m!)) : 1;
  const day = Number.isFinite(d) ? Math.min(DAYS_IN_MONTH[month - 1]!, Math.max(1, d!)) : 1;
  return { month, day };
}

/** { month, day } → "MM-DD", the day clamped to the month (29 February allowed). */
export function formatMonthDay(month: number, day: number): string {
  const m = Math.min(12, Math.max(1, Math.round(month)));
  const d = Math.min(DAYS_IN_MONTH[m - 1]!, Math.max(1, Math.round(day)));
  return `${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Days of a month (for the day picker); February has 29 since the window repeats every year. */
export function daysInMonth(month: number): number {
  return DAYS_IN_MONTH[Math.min(12, Math.max(1, month)) - 1]!;
}

/** A short random id for new rows / schedules (the server fills a missing one too). */
export function rid(): string {
  return Math.random().toString(36).slice(2, 10);
}

/** Parse a home-row limit field: empty → undefined, else a whole number clamped to 1–100. */
export function parseRowLimit(text: string): number | undefined {
  const s = text.trim();
  if (!s) return undefined;
  const n = Number.parseInt(s, 10);
  if (!Number.isFinite(n)) return undefined;
  return Math.min(100, Math.max(1, n));
}
