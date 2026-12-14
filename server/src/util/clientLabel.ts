import type { DeviceInfo } from '@mediamax/shared';

/**
 * A device as the server log names it: its name, then which app and version, e.g. `Living room TV (androidtv 1.0.35)`.
 * The app and version tell an app-side bug from a server one when reading a log.
 */
export function clientLabel(d: Pick<DeviceInfo, 'deviceName' | 'platform' | 'appVersion'>): string {
  const app = [d.platform, d.appVersion].filter(Boolean).join(' ');
  return d.deviceName ? `${d.deviceName}${app ? ` (${app})` : ''}` : app || 'unknown device';
}
