/** The Server settings tabs (same set and order as the web admin's tab strip), for the settings list and titles. */
import type { IconName } from '@/components/Icon';
import { t as tr } from '@/i18n';

export type SettingsTabId =
  | 'general'
  | 'metadata'
  | 'transcoding'
  | 'cinema'
  | 'segments'
  | 'ratings'
  | 'aidj'
  | 'karaoke'
  | 'dvr'
  | 'requests'
  | 'notifications'
  | 'arr'
  | 'sso'
  | 'trickplay'
  | 'subtitles'
  | 'trakt'
  | 'lastfm'
  | 'dlna'
  | 'webhooks';

export interface SettingsTab {
  id: SettingsTabId;
  label: () => string;
  icon: IconName;
  /** Route of the screen (transcoding has its own admin page). */
  href: string;
}

const tab = (id: SettingsTabId, label: () => string, icon: IconName, href = `/admin/settings/${id}`): SettingsTab => ({ id, label, icon, href });

export const SETTINGS_TABS: SettingsTab[] = [
  tab('general', () => tr('admin.serverSettings.general'), 'options-outline'),
  tab('metadata', () => tr('admin.serverSettings.metadata'), 'information-circle-outline'),
  tab('transcoding', () => tr('player.method.transcode'), 'flash-outline', '/admin/transcoding'),
  tab('cinema', () => tr('admin.serverSettings.cinemaMode'), 'film-outline'),
  tab('segments', () => tr('admin.serverSettings.skipSegments'), 'play-skip-forward-outline'),
  tab('ratings', () => tr('admin.serverSettings.ratingsPosters'), 'star-outline'),
  tab('aidj', () => tr('admin.serverSettings.aiDj'), 'disc-outline'),
  tab('karaoke', () => tr('admin.serverSettings.karaokeLyrics'), 'mic-outline'),
  tab('dvr', () => tr('admin.branding.dvr'), 'recording-outline'),
  tab('requests', () => tr('admin.branding.requests'), 'add-circle-outline'),
  tab('notifications', () => tr('admin.serverSettings.notifications'), 'notifications-outline'),
  tab('arr', () => tr('admin.serverSettings.mediaAutomationArr'), 'download-outline'),
  tab('sso', () => tr('admin.serverSettings.sso'), 'key-outline'),
  tab('trickplay', () => tr('admin.serverSettings.trickplay'), 'images-outline'),
  tab('subtitles', () => tr('settings.subtitles'), 'chatbox-ellipses-outline'),
  tab('trakt', () => 'Trakt', 'checkmark-done-outline'),
  tab('lastfm', () => 'Last.fm', 'musical-notes-outline'),
  tab('dlna', () => tr('admin.serverSettings.dlna'), 'tv-outline'),
  tab('webhooks', () => tr('admin.serverSettings.webhooks'), 'git-network-outline'),
];

export const settingsTab = (id: string | undefined): SettingsTab | undefined => SETTINGS_TABS.find((x) => x.id === id);
