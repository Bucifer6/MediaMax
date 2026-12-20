/** Jellyfin apps: the admin's on/off switch (off by default) and the address to give people. */
import type { User } from '@mediamax/shared';
import { config } from '../../config.js';
import { logActivity } from '../activity.js';
import { lanAddress } from '../dlna.js';
import { getKv, setKv } from '../settings.js';
import { syncJellyfinDiscovery } from './discovery.js';

const KEY = 'jellyfin';

export function jellyfinEnabled(): boolean {
  return getKv<{ enabled?: unknown }>(KEY, {}).enabled === true;
}

export function setJellyfinEnabled(on: boolean, actor: User): void {
  setKv(KEY, { enabled: on });
  logActivity('settings', on ? 'Jellyfin apps turned on' : 'Jellyfin apps turned off', { userId: actor.id });
  syncJellyfinDiscovery();
}

export function jellyfinAddress(): string {
  return `http://${lanAddress()}:${config.port}/jellyfin`;
}
