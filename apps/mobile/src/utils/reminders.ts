/** Programme reminder timing and ids (pure; player/programReminders.ts schedules them). */
const LEAD_MS = 60000;

/** Notification id for a programme (ids may hold characters the OS won't take). */
export const reminderId = (programId: string) => `vibe-rem-${programId.replace(/[^\w.-]/g, '_').slice(0, 120)}`;

/** When to fire: a minute before the start, or null when that has passed. */
export function reminderAt(start: string, now = Date.now()): number | null {
  const at = Date.parse(start) - LEAD_MS;
  return Number.isFinite(at) && at > now ? at : null;
}
