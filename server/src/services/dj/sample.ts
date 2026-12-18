// Picking among the best few: a radio that always took the single best song would play the same thing every time.

/** Radio: how many of the best-scoring songs can be drawn, and how sharply the best is preferred (smaller = sharper). */
export const RADIO_TOP_K = 12;
export const RADIO_TEMPERATURE = 0.05;
/** Mix: the same, over the clean beat-match finalists. */
export const MIX_TOP_K_SAMPLE = 6;
export const MIX_TEMPERATURE = 0.03;

/**
 * Keeps the `k` highest `s` and draws one with weight exp((s - best) / temperature), so a better score is likelier and a
 * far worse one almost never. A temperature of 0 or less returns the best. Empty list or `k <= 0` gives null.
 */
export function sampleTop<T>(scored: { x: T; s: number }[], k: number, temperature: number, random: () => number): T | null {
  if (!scored.length || !(k > 0)) return null;
  const top = [...scored].sort((a, b) => b.s - a.s).slice(0, Math.floor(k));
  if (!(temperature > 0)) return top[0].x;
  const best = top[0].s;
  const weights = top.map((t) => Math.exp((t.s - best) / temperature));
  let r = random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < top.length; i++) {
    r -= weights[i];
    if (r < 0) return top[i].x;
  }
  return top[top.length - 1].x;
}
