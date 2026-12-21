/** Jellyfin apps: which signed-in devices came in through a Jellyfin app (for the admin page). */
import type { JellyfinDevice } from '@mediamax/shared';
import { db } from '../../db.js';

const noted = new Set<string>();

/** Remember the app's own name for a device row; one write per row per process. */
export function noteJellyfinDevice(deviceRowId: string, client: string): void {
  if (noted.has(deviceRowId)) return;
  db.run('INSERT OR IGNORE INTO jellyfin_devices (device_row_id, client) VALUES (?, ?)', deviceRowId, client.slice(0, 64));
  noted.add(deviceRowId);
}

export function listJellyfinDevices(): JellyfinDevice[] {
  const rows = db.all(
    `SELECT d.id, d.device_name, d.platform, d.app_version, d.last_seen_at, j.client, u.display_name uname, o.display_name oname
     FROM jellyfin_devices j JOIN devices d ON d.id = j.device_row_id JOIN users u ON u.id = d.user_id LEFT JOIN users o ON o.id = u.parent_user_id
     ORDER BY d.last_seen_at DESC`,
  );
  return rows.map((r) => ({
    id: r.id, deviceName: r.device_name, client: r.client, platform: r.platform, appVersion: r.app_version,
    userName: r.oname ? `${r.oname} › ${r.uname}` : r.uname, lastSeenAt: r.last_seen_at,
  }));
}
