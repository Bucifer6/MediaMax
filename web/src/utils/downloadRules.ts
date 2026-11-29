import type { DownloadRule, Platform } from '@mediamax/shared';
import { t as tr } from '../i18n';

export interface DeviceRules {
  deviceId: string;
  deviceName: string;
  platform: Platform;
  rules: DownloadRule[];
}

/** Rules grouped per device (devices and shows sorted by name). */
export function groupRulesByDevice(rules: DownloadRule[]): DeviceRules[] {
  const map = new Map<string, DeviceRules>();
  for (const r of rules) {
    const g = map.get(r.deviceId) ?? { deviceId: r.deviceId, deviceName: r.deviceName, platform: r.platform, rules: [] };
    g.rules.push(r);
    map.set(r.deviceId, g);
  }
  return [...map.values()]
    .map((g) => ({ ...g, rules: [...g.rules].sort((a, b) => a.showTitle.localeCompare(b.showTitle)) }))
    .sort((a, b) => a.deviceName.localeCompare(b.deviceName));
}

export function deleteAfterText(h: number | null): string {
  if (h == null) return tr('web.downloadRules.keepsWatchedEpisodes');
  if (h === 0) return tr('web.downloadRules.deletesWatchedEpisodesRight');
  return h < 48 ? tr('web.downloadRules.deletesWatchedEpisodesAfter', { value: h }) : tr('web.downloadRules.deletesWatchedEpisodesAfter2', { value: Math.round(h / 24) });
}

/** "Next 3 unwatched · Wi-Fi only · 720p · deletes watched episodes after 24 h". */
export function ruleSummary(r: Pick<DownloadRule, 'keepCount' | 'wifiOnly' | 'quality' | 'deleteWatchedAfterHours'>): string {
  return [
    tr('web.downloadRules.nextUnwatched', { count: r.keepCount }),
    r.wifiOnly ? tr('web.downloadRules.wifiOnly') : null,
    r.quality !== 'original' ? r.quality : null,
    deleteAfterText(r.deleteWatchedAfterHours),
  ].filter(Boolean).join(' · ');
}
