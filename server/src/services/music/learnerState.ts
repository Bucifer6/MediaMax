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
  /** Its held-out accuracy is good enough for confident predictions to outrank inherited genres. */
  trusted: boolean;
  accuracy: number | null;
  highAccuracy: number | null;
  /** Held-out songs the accuracies are measured on. */
  samples: number;
  predicted: number;
}

const KEY = 'musicLearner';

export function getLearnerState(): LearnerState | null {
  return getKv<LearnerState | null>(KEY, null);
}

export function setLearnerState(s: LearnerState): void {
  setKv(KEY, s);
}
