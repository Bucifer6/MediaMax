/**
 * Problems the apps report (POST /client-log): a video or song that would not play, a download that failed, an app
 * error. They land in the server log next to the server's own lines, with who, which device and which app version, so
 * one log shows both sides of a fault. Bounded: short single-line text, at most 20 reports a minute per device.
 */
import type { AuthContext } from './auth.js';
import { clientLabel } from '../util/clientLabel.js';
import { logger } from '../util/log.js';
import { badRequest, HttpError } from '../util/errors.js';

const log = logger('app');
const PER_MINUTE = 20;
const recent = new Map<string, number[]>();

export interface ClientReport {
  level?: unknown;
  area?: unknown;
  message?: unknown;
  itemId?: unknown;
}

/** One line of plain text: no control characters (a report cannot forge a log line), at most `max` characters. */
const oneLine = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim().slice(0, max) : '');

export function clientReport(ctx: AuthContext, body: ClientReport, now = Date.now()): void {
  const message = oneLine(body?.message, 500);
  if (!message) throw badRequest('message is required');
  const key = ctx.deviceRowId ?? `user:${ctx.user.id}`;
  const times = (recent.get(key) ?? []).filter((t) => now - t < 60_000);
  if (times.length >= PER_MINUTE) throw new HttpError(429, 'Too many reports from this device; try again in a minute', 'rate_limited');
  times.push(now);
  recent.set(key, times);
  if (recent.size > 5000) for (const [k, v] of recent) if (!v.some((t) => now - t < 60_000)) recent.delete(k);
  const area = oneLine(body?.area, 40).replace(/[^\w .-]/g, '');
  const itemId = oneLine(body?.itemId, 64).replace(/[^\w-]/g, '');
  const line = `${ctx.user.displayName} on ${clientLabel(ctx.device)}${area ? ` [${area}]` : ''}${itemId ? ` item ${itemId}` : ''}: ${message}`;
  if (body?.level === 'info') log.info(line);
  else if (body?.level === 'warn') log.warn(line);
  else log.error(line);
}
