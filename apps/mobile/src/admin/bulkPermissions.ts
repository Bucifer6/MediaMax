/**
 * Editing several users' request permissions at once. The editor starts from what the users have in common, so it
 * doesn't show one arbitrary user's settings as everyone's; a key they differ on starts unset (no level chosen, the
 * switch off). Only what the admin changes is sent (the server merges it into each user's own permissions), so
 * everything else stays as each user has it. Pure: the plain-Node tests load it.
 */
import type { RequestPermissions } from '@/api/types';

/** The values every one of `list` shares; a key they differ on is left out. */
export function sharedPermissions(list: RequestPermissions[]): Partial<RequestPermissions> {
  if (!list.length) return {};
  const out: Partial<Record<keyof RequestPermissions, unknown>> = {};
  for (const k of Object.keys(list[0]) as (keyof RequestPermissions)[]) {
    if (list.every((p) => p[k] === list[0][k])) out[k] = list[0][k];
  }
  return out as Partial<RequestPermissions>;
}

/** The keys set in the editor that differ from where it started: all that a bulk edit sends. */
export function permissionsPatch(start: Partial<RequestPermissions>, now: Partial<RequestPermissions>): Partial<RequestPermissions> {
  const out: Partial<Record<keyof RequestPermissions, unknown>> = {};
  for (const k of Object.keys(now) as (keyof RequestPermissions)[]) {
    if (now[k] !== undefined && now[k] !== start[k]) out[k] = now[k];
  }
  return out as Partial<RequestPermissions>;
}
