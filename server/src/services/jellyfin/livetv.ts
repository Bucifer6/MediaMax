/** Jellyfin apps: Live TV through Vibe's own Live TV and DVR rules. */
import type { User } from '@mediamax/shared';
import { dvrAllowed } from '../dvr.js';
import { assertLive } from '../livetv/livetv.js';

/** May this user watch Live TV: the server switch and the account's permission (Vibe's assertLive), and not disabled. */
export function liveTvAllowed(user: User): boolean {
  try {
    assertLive(user);
    return !user.disabled;
  } catch {
    return false;
  }
}

/** May this user record: Live TV and the DVR both allowed. */
export function liveTvManagement(user: User): boolean {
  return liveTvAllowed(user) && dvrAllowed(user);
}
