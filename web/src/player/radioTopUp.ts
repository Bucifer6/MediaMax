/**
 * A Radio, or a mix with Endless on: when it asks for more songs, what it asks with, and what of it is kept with the
 * queue (musicResume.ts), so one that is opened again asks exactly as the one that was started. Pure; the player
 * (music.tsx) sends the requests.
 */
import type { DjMixRequest, DjTransitionPreference } from '@mediamax/shared';
import { AUTOMIX_MAX_STRETCH } from './automix';
import { mixHistory } from './history';
import type { SavedRadio } from './musicResume';

/** Fetch more songs when fewer than this many are left after the current one. */
const LOW_WATER = 5;
const TOP_UP_COUNT = 10;
/** Endless with no anchor yet stays close to this many of the last songs. */
const ANCHOR_LAST = 10;

/** Ask for more songs now? Never for a queue restored from the last visit (`parked`) before Play. */
export function topUpWanted(s: { parked: boolean; queueLength: number; index: number }): boolean {
  return !s.parked && s.index >= 0 && s.queueLength - s.index - 1 < LOW_WATER;
}

/** More of a Radio: the request the server resolved at its start (its anchor keeps it close to the seed). */
export function radioTopUp(request: DjMixRequest, queueIds: string[]): DjMixRequest {
  return { ...request, seedItemId: undefined, history: mixHistory(queueIds), count: TOP_UP_COUNT };
}

/** Endless: songs like the mix's anchor (local scoring only: no prompt, so no AI). */
export function endlessTopUp(queueIds: string[], anchorIds: string[] | undefined, o: { transitions: DjTransitionPreference; presetId: string | undefined }): DjMixRequest {
  return {
    history: mixHistory(queueIds), count: TOP_UP_COUNT, mode: 'mix', anchorIds: anchorIds ?? queueIds.slice(-ANCHOR_LAST), harmonic: true, curve: 'steady',
    transitions: o.transitions, maxStretchPct: AUTOMIX_MAX_STRETCH * 100, presetId: o.presetId,
  };
}

/** What keeps the queue going. */
export interface RunningRadio {
  radio: { seedId: string; label: string } | null;
  /** What the radio's top-ups ask with. */
  request: DjMixRequest;
  /** A Play as mix or Your DJ session. */
  mix: { label: string } | null;
  endless: boolean;
  /** Endless's anchor in this mix, once the server has resolved it. */
  anchorIds: string[] | undefined;
}

/** What to keep of it; undefined when the queue just ends. A radio started during a mix is the one that goes on. */
export function radioToSave(r: RunningRadio): SavedRadio | undefined {
  if (r.radio) return { kind: 'radio', label: r.radio.label, seedId: r.radio.seedId, request: { ...r.request } };
  if (r.mix && r.endless) return { kind: 'mix', label: r.mix.label, request: r.anchorIds ? { anchorIds: r.anchorIds } : {} };
  return undefined;
}

/** A kept radio or mix, to go on with. Your DJ was kept as a mix: the server forgets its sessions after a few hours. */
export function restoredRadio(saved: SavedRadio | undefined): Omit<RunningRadio, 'endless'> {
  const none = { radio: null, request: {}, mix: null, anchorIds: undefined };
  if (saved?.kind === 'radio') return { ...none, radio: { seedId: saved.seedId ?? '', label: saved.label }, request: saved.request };
  if (saved?.kind !== 'mix') return none;
  const ids = saved.request.anchorIds;
  return { ...none, mix: { label: saved.label }, anchorIds: Array.isArray(ids) && ids.every((id) => typeof id === 'string') ? ids : undefined };
}
