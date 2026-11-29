/** Which local notifications to schedule for upcoming episodes (pure; see episodeAlerts.ts, tests/episode-alerts.test.mjs). */
import type { CalendarEntry } from '../api/types';
import { t as tr } from '@/i18n';

export interface EpisodeAlert {
  id: string;
  /** Local time to notify (ms). */
  at: number;
  title: string;
  body: string;
  itemId: string;
}

/** Air dates carry no time: notify at 18:00 local on the day (or skip it when that has passed). */
const ALERT_HOUR = 18;

export function episodeAlertPlan(entries: CalendarEntry[], now = Date.now(), max = 30): EpisodeAlert[] {
  const out: EpisodeAlert[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    if (e.kind !== 'upcoming' || !e.following) continue;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(e.date);
    if (!m) continue;
    const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), ALERT_HOUR, 0, 0).getTime();
    if (at <= now) continue;
    const code = e.seasonNumber != null && e.episodeNumber != null ? `S${e.seasonNumber}E${e.episodeNumber}` : 'A new episode';
    const id = `vibe-ep-${e.show.id}-${e.seasonNumber ?? 0}-${e.episodeNumber ?? 0}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, at, title: e.show.title, body: tr('app.episodeAlertPlan.airsToday', { code, value: e.title ? ` · ${e.title}` : '' }), itemId: e.show.id });
  }
  return out.sort((a, b) => a.at - b.at).slice(0, max);
}
