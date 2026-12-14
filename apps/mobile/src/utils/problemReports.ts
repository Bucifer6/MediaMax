/**
 * Problems the app reports to its server (POST /client-log; server/src/services/clientLog.ts): a film or song that
 * would not play, a download that failed. They land in the server log with the account, this device and this app's
 * version, so one log shows both sides of a fault. Fire and forget: never shown, never retried, and kept small (the
 * same problem once a minute, at most 10 reports a minute) so a failing 600-song download cannot flood the log.
 */
export interface ProblemReport {
  level: 'error' | 'warn';
  area: string;
  message: string;
  itemId?: string;
}

let send: ((r: ProblemReport) => Promise<unknown>) | null = null;
const lastSent = new Map<string, number>();
let recent: number[] = [];

/** Set by the session (src/state/session.tsx) while signed in to a server; null signed out. */
export function setProblemReporter(fn: ((r: ProblemReport) => Promise<unknown>) | null): void {
  send = fn;
}

export function reportProblem(area: string, message: string, itemId?: string | null, level: 'error' | 'warn' = 'error', now = Date.now()): boolean {
  if (!send || !message) return false;
  const key = `${area}|${message}`;
  if (now - (lastSent.get(key) ?? -Infinity) < 60_000) return false;
  recent = recent.filter((t) => now - t < 60_000);
  if (recent.length >= 10) return false;
  recent.push(now);
  lastSent.set(key, now);
  if (lastSent.size > 200) for (const [k, t] of lastSent) if (now - t >= 60_000) lastSent.delete(k);
  void send({ level, area, message: message.slice(0, 500), ...(itemId ? { itemId } : {}) }).catch(() => undefined);
  return true;
}
