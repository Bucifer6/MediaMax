import { getKv, setKv } from '../settings.js';

/** What the music learner knows about its last run, kept in the settings table (key `musicLearner`). */
export interface LearnerState {
  version: number;
  soundVersion: number;
  /** Labelled songs it learned from. */
  examples: number;
  labelHash: number;
  /** When the last full pass finished (ms since epoch). */
  fullAt: number;
  /** isTrusted() of this run's measurements when it was saved (shown; the decision is always isTrusted(state)). */
  trusted: boolean;
  accuracy: number | null;
  highAccuracy: number | null;
  /** Held-out songs the accuracies are measured on. */
  samples: number;
  /** Held-out songs predicted at high confidence. Missing in states saved before learner version 2. */
  highSamples?: number;
  /**
   * Held-out songs whose confident prediction differs from the family their album and artist alone give, and the share
   * of those where the prediction matches the song's own or online tags. Missing in states saved before version 2.
   */
  overrideSamples?: number;
  overridePrecision?: number | null;
  predicted: number;
}

/** Trust: at least this share right at high confidence, over at least MIN_HIGH_SAMPLES held-out songs... */
export const TRUST_ACCURACY = 0.85;
export const MIN_HIGH_SAMPLES = 50;
/** ...and, where a confident prediction disagrees with the album or artist, right this often over at least this many songs. */
export const OVERRIDE_MIN_PRECISION = 0.85;
export const OVERRIDE_MIN_SAMPLES = 30;

/** The measurements trust is decided on: a learner state or a fresh evaluation. */
export interface TrustMeasures {
  highSamples?: number;
  highAccuracy?: number | null;
  overrideSamples?: number;
  overridePrecision?: number | null;
}

/**
 * Whether confident learned styles may outrank genres a song only inherits from its album or artist. A state saved
 * before the override check existed (no override measurements) is not trusted.
 */
export function isTrusted(m: TrustMeasures | null | undefined): boolean {
  if (!m) return false;
  return (m.highSamples ?? 0) >= MIN_HIGH_SAMPLES && (m.highAccuracy ?? 0) >= TRUST_ACCURACY
    && (m.overrideSamples ?? 0) >= OVERRIDE_MIN_SAMPLES && (m.overridePrecision ?? 0) >= OVERRIDE_MIN_PRECISION;
}

const KEY = 'musicLearner';

export function getLearnerState(): LearnerState | null {
  return getKv<LearnerState | null>(KEY, null);
}

export function setLearnerState(s: LearnerState): void {
  setKv(KEY, s);
}
