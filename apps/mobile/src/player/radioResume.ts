/**
 * What of a Radio or Shuffle All is kept with the queue (musicResume.ts), so one that is opened again goes on exactly
 * as the one that was started. Pure (no React Native imports); unit-tested in Node (tests/radio-resume.test.mjs).
 */
import type { DjMixRequest } from '../api/types';
import type { SavedRadio } from './musicResume';

/** Shuffle All: the shuffle's seed and the next page (sort=random pages never repeat or skip). */
export interface RandomPages {
  query: { libraryId?: string; genre?: string };
  seed: number;
  offset: number;
  done: boolean;
}

/** What keeps the queue going. */
export interface RunningRadio {
  radio: { label: string; random: boolean } | null;
  /** What a Radio's top-ups ask with (the server's resolved request). */
  request: DjMixRequest;
  random: RandomPages | null;
}

/** What to keep of it; undefined when the queue just ends. */
export function radioToSave(r: RunningRadio): SavedRadio | undefined {
  if (!r.radio) return undefined;
  const { label } = r.radio;
  if (!r.radio.random) return { kind: 'radio', label, request: { ...r.request } };
  return r.random ? { kind: 'random', label, request: { ...r.random } } : undefined;
}

/** A kept radio, to go on with. A mix from the web player has no counterpart here: its queue just plays out. */
export function restoredRadio(saved: SavedRadio | undefined): RunningRadio {
  const none: RunningRadio = { radio: null, request: {}, random: null };
  if (saved?.kind === 'radio') return { ...none, radio: { label: saved.label, random: false }, request: saved.request };
  const random = saved?.kind === 'random' ? randomPages(saved.request) : null;
  return saved && random ? { ...none, radio: { label: saved.label, random: true }, random } : none;
}

/** Stored pages, checked: null when damaged. */
function randomPages(r: Record<string, unknown>): RandomPages | null {
  const { query, seed, offset, done } = r;
  if (!query || typeof query !== 'object' || Array.isArray(query)) return null;
  const { libraryId, genre } = query as Record<string, unknown>;
  const text = (v: unknown): v is string | undefined => v === undefined || typeof v === 'string';
  if (!text(libraryId) || !text(genre) || typeof seed !== 'number' || !Number.isFinite(seed)) return null;
  if (typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0 || typeof done !== 'boolean') return null;
  return { query: { libraryId, genre }, seed, offset, done };
}
