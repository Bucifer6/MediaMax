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
  predicted: number;
}

/** A prediction whose top family has at least this share of the neighbours' votes is "high confidence". */
export const HIGH_CONFIDENCE = 0.8;
/** Trust: at least this share right at high confidence, over at least MIN_HIGH_SAMPLES held-out songs. */
export const TRUST_ACCURACY = 0.85;
export const MIN_HIGH_SAMPLES = 50;

/** The measurements trust is decided on: a learner state or a fresh evaluation. */
export interface TrustMeasures {
  highSamples?: number;
  highAccuracy?: number | null;
}

/**
 * Whether the learner has proved accurate on the library's own tagged songs. Only a trusted learner's Christmas
 * predictions count; its styles fill songs with no genre family either way and never change a family tags give. A state
 * saved before learner version 2 (no high-confidence count) is not trusted.
 */
export function isTrusted(m: TrustMeasures | null | undefined): boolean {
  if (!m) return false;
  return (m.highSamples ?? 0) >= MIN_HIGH_SAMPLES && (m.highAccuracy ?? 0) >= TRUST_ACCURACY;
}

const KEY = 'musicLearner';

export function getLearnerState(): LearnerState | null {
  return getKv<LearnerState | null>(KEY, null);
}

export function setLearnerState(s: LearnerState): void {
  setKv(KEY, s);
}
