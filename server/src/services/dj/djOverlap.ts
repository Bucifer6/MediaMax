/** Shared by the server planner and players, including offline re-planning.
 * Two-second windows in source time. Band densities and vocal likelihood are
 * percentages, swing is 0 (straight) to 100 (triplet), or -1 without evidence,
 * and optional rms is 0-100 relative window loudness. */
export type MixWindow = [low: number, mid: number, high: number, vocal: number, swing: number, rms?: number];
export interface MixProfile {
  windows: MixWindow[];
  lufs: number | null;
}
export const WINDOW_MS = 2000;
export const SHORT_CUT_MS = 400;

type Source = { mixProfile?: MixProfile | null };
type Join = { mixOutMs: number; mixInMs: number; crossfadeMs: number; tempoRatio: number };

/** Walk both timelines at their own rates. Inspect every intersection, including
 * a vocal that enters halfway through a blend or crosses a window boundary. */
export function overlap(a: Source | null, b: Source | null, outMs: number, inMs: number, ms: number, rate: number) {
  const x = a?.mixProfile?.windows, y = b?.mixProfile?.windows;
  if (!x?.length || !y?.length || !(rate > 0)) return null;
  let i = Math.floor(outMs / WINDOW_MS), j = Math.floor(inMs / WINDOW_MS);
  let t = 0, vocal = 0, density = 0, swing = 0, swingTime = 0;
  while (t < ms && x[i] && y[j]) {
    const endA = (i + 1) * WINDOW_MS - outMs;
    const endB = ((j + 1) * WINDOW_MS - inMs) / rate;
    const end = Math.min(ms, endA, endB);
    const dt = end - t;
    const u = x[i], v = y[j];
    if (u[3] >= 65 && v[3] >= 65) vocal += dt;
    density += dt * (0.4 * u[0] * v[0] + 0.4 * u[1] * v[1] + 0.2 * u[2] * v[2]) / 10000;
    if (u[4] >= 0 && v[4] >= 0) {
      swing += dt * Math.abs(u[4] - v[4]) / 100;
      swingTime += dt;
    }
    if (endA <= endB) i++;
    if (endB <= endA) j++;
    t = end;
  }
  if (!t) return null;
  const groove = swingTime >= Math.min(4000, ms) ? swing / swingTime : 0;
  return { vocals: vocal >= 150, groove, density: density / t };
}

/** A client can move cues or change length after the server picks a clean join. */
export function protectJoin<T extends Join>(tr: T, a: Source | null, b: Source | null): T {
  if (tr.crossfadeMs <= SHORT_CUT_MS) return tr;
  const risk = overlap(a, b, tr.mixOutMs, tr.mixInMs, tr.crossfadeMs, tr.tempoRatio);
  if (!risk || (!risk.vocals && risk.groove < 0.7)) return tr;
  return { ...tr, style: 'cut', fx: 'none', tempoRatio: 1, pitchShiftSemitones: undefined, crossfadeMs: SHORT_CUT_MS, swapAtMs: undefined,
    reason: risk.vocals ? 'Quick cut to avoid overlapping vocals' : 'Quick cut between different grooves' };
}
