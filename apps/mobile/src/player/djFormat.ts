/**
 * Figures and names in DJ mode's booth, in the interface language rather than the device's: one-decimal BPM and
 * tempo changes ("124.5", "124,5"; "+1.2%", "+1,2 %") and the name a saved mix's playlist gets.
 */
import { getLocale, t as tr } from '@/i18n';
import { formatTime } from '@/utils/format';

const formats = new Map<string, Intl.NumberFormat>();

/** One decimal place; `percent` reads 0.012 as 1.2 %, `signed` puts a + before gains. */
export function djDecimal(n: number, { percent = false, signed = false } = {}): string {
  const locale = getLocale();
  const key = `${locale}:${percent}`;
  let f = formats.get(key);
  if (!f) formats.set(key, (f = new Intl.NumberFormat(locale, { style: percent ? 'percent' : 'decimal', minimumFractionDigits: 1, maximumFractionDigits: 1 })));
  return `${signed && n > 0 ? '+' : ''}${f.format(n)}`;
}

/** "124.5 BPM"; `signed` for a difference ("+2.0 BPM"). */
export function djBpm(bpm: number, signed = false): string {
  return tr('app.dj.bpmValue', { value: djDecimal(bpm, { signed }) });
}

/** "DJ mix · 13 Dec 2026 21:41": the date in the interface language, the clock as the device keeps it (12 or 24 hours). */
export function djMixPlaylistName(d: Date): string {
  const date = d.toLocaleDateString(getLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
  return tr('web.dj.djMixDate', { date: `${date} ${formatTime(d)}` });
}
