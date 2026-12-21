/** Jellyfin apps: Vibe's markers (intro, credits…) as Jellyfin media segments, for the skip buttons. */
import crypto from 'node:crypto';
import type { Marker } from '@mediamax/shared';
import { toGuid } from '../ids.js';
import { msToTicks } from '../ticks.js';

const SEGMENT_TYPE: Readonly<Record<Marker['type'], 'Intro' | 'Outro' | 'Recap' | 'Preview' | 'Commercial'>> = {
  intro: 'Intro',
  credits: 'Outro',
  recap: 'Recap',
  preview: 'Preview',
  commercial: 'Commercial',
};

interface SegmentDto { Id: string; ItemId: string; Type: string; StartTicks: number; EndTicks: number }

/** A marker worth a skip button: a known type and a real span. */
const usable = (m: Marker) =>
  Object.hasOwn(SEGMENT_TYPE, m?.type) && Number.isFinite(m.startMs) && Number.isFinite(m.endMs) && m.endMs > m.startMs;

/**
 * The item's segments, of the given Jellyfin types (compared without regard to case; none = all), by start then type.
 * Ids are stable (a hash of item, type and start), not stored.
 */
export function segmentDtos(itemId: string, markers: Marker[], types: string[]): SegmentDto[] {
  const want = new Set(types.map((t) => t.toLowerCase()));
  const ItemId = toGuid('item', itemId);
  return markers
    .filter(usable)
    .filter((m) => !want.size || want.has(SEGMENT_TYPE[m.type].toLowerCase()))
    .map((m) => ({ m, start: Math.max(0, m.startMs), Type: SEGMENT_TYPE[m.type] }))
    .sort((a, b) => a.start - b.start || (a.Type < b.Type ? -1 : a.Type > b.Type ? 1 : 0))
    .map(({ m, start, Type }) => ({
      Id: crypto.createHash('sha1').update(`${itemId}:${m.type}:${m.startMs}`).digest('hex').slice(0, 32),
      ItemId,
      Type,
      StartTicks: msToTicks(start)!,
      EndTicks: msToTicks(m.endMs)!,
    }));
}

/** Whether any marker would become a segment (the website only asks for segments when this is true). */
export function hasSegments(markers: Marker[]): boolean {
  return markers.some(usable);
}
