/** Series-rule editor rules (web pages/Dvr.tsx saveRule), pure for tests. */
import type { CreateRecordingRuleRequest, RecordingRule } from '@/api/types';

export type RuleDraft = Partial<RecordingRule>;

/** "HH:MM" (24 h), or empty. */
export const validTime = (s: string | null | undefined) => !s || /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

/** "7:5" / "0730" / "7" → "07:05" / "07:30" / "07:00"; null when it can't be read. */
export function normalizeTime(s: string): string | null {
  const v = s.trim();
  if (!v) return null;
  const m = v.match(/^(\d{1,2})(?::?(\d{1,2}))?$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

const int = (v: unknown, lo: number, hi: number, fallback: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

/** The body PATCH / POST /dvr/rules gets; a time window needs both ends. */
export function ruleBody(d: RuleDraft, pad: { before: number; after: number }): CreateRecordingRuleRequest {
  const window = d.timeFrom && d.timeTo && validTime(d.timeFrom) && validTime(d.timeTo);
  return {
    titleMatch: (d.titleMatch ?? '').trim(),
    channelId: d.channelId || null,
    newOnly: d.newOnly ?? true,
    keepLatest: d.keepLatest != null && d.keepLatest > 0 ? Math.round(d.keepLatest) : null,
    paddingBeforeMin: int(d.paddingBeforeMin ?? pad.before, 0, 120, pad.before),
    paddingAfterMin: int(d.paddingAfterMin ?? pad.after, 0, 240, pad.after),
    enabled: d.enabled ?? true,
    priority: int(d.priority ?? 50, 0, 99, 50),
    daysOfWeek: d.daysOfWeek?.length ? [...d.daysOfWeek].sort((a, b) => a - b) : null,
    timeFrom: window ? d.timeFrom! : null,
    timeTo: window ? d.timeTo! : null,
    skipRepeats: d.skipRepeats ?? true,
  };
}
