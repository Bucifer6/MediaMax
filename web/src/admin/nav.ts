import type { IconName } from '../components/Icon';
import { t as tr } from '../i18n';

export interface AdminNavEntry {
  to: string;
  label: string;
  icon: IconName;
  end?: boolean;
  /** Section heading in the admin side list. */
  group: string;
  /** Extra words for the admin filter and the command palette. */
  keywords?: string;
}

/** Admin pages, for the admin side menu and the command palette (kept out of the lazy admin chunk). */
export const ADMIN_NAV: AdminNavEntry[] = [
  { to: '/admin', get label() { return tr('admin.overview.overview'); }, icon: 'activity', end: true, group: 'Server', keywords: 'dashboard health status now playing streams sessions' },
  { to: '/admin/stats', get label() { return tr('admin.stats.statistics'); }, icon: 'gauge', group: 'Server', keywords: 'charts plays users popular' },
  { to: '/admin/activity', get label() { return tr('admin.activity.activityLogs'); }, icon: 'list', group: 'Server', keywords: 'log errors events audit' },
  { to: '/admin/tasks', get label() { return tr('admin.overview.scheduledTasks'); }, icon: 'clock', group: 'Server', keywords: 'scan jobs cron refresh' },

  { to: '/admin/libraries', get label() { return tr('nav.libraries'); }, icon: 'database', group: 'Media', keywords: 'folders scan movies shows music photos paths' },
  { to: '/admin/storage', get label() { return tr('admin.nav.storageDisks'); }, icon: 'folder', group: 'Media', keywords: 'disk sleep spin down space' },
  { to: '/admin/damaged', get label() { return tr('app.damaged.title'); }, icon: 'alert', group: 'Media', keywords: 'damaged broken corrupt stutter skip delete tracks report unreadable' },
  { to: '/admin/downloads', get label() { return tr('settings.downloads'); }, icon: 'download', group: 'Media', keywords: 'offline sync' },
  { to: '/admin/import', get label() { return tr('admin.nav.importEmbyJellyfinPlex'); }, icon: 'inbox', group: 'Media', keywords: 'migrate emby jellyfin plex watched history' },

  { to: '/admin/users', get label() { return tr('admin.serverSettings.users'); }, icon: 'users', group: 'People', keywords: 'accounts permissions parental rating profiles kids' },
  { to: '/admin/invites', get label() { return tr('admin.users.invites'); }, icon: 'link', group: 'People', keywords: 'invite link sign up' },
  { to: '/admin/devices', get label() { return tr('settings.devices'); }, icon: 'device', group: 'People', keywords: 'sessions clients sign out' },

  { to: '/admin/livetv', get label() { return tr('admin.liveSources.liveTvSources'); }, icon: 'antenna', group: 'Live TV', keywords: 'iptv m3u xtream hdhomerun tuner' },
  { to: '/admin/channels', get label() { return tr('admin.overview.channels'); }, icon: 'tv', group: 'Live TV', keywords: 'numbers logos' },
  { to: '/admin/guide', get label() { return tr('admin.guideAdmin.tvGuide'); }, icon: 'guide', group: 'Live TV', keywords: 'epg xmltv schedules' },

  { to: '/admin/settings?tab=transcoding', get label() { return tr('player.method.transcode'); }, icon: 'zap', group: 'Playback', keywords: 'hardware acceleration gpu nvenc vaapi qsv ffmpeg tone mapping hdr bitrate other computers remote worker pair pc' },
  { to: '/admin/renderers', get label() { return tr('admin.renderers.playToDevices'); }, icon: 'cast', group: 'Playback', keywords: 'dlna chromecast renderers' },
  { to: '/admin/ai', get label() { return tr('web.askResults.ai'); }, icon: 'sparkles', group: 'Playback', keywords: 'ask recaps subtitles translation llm ollama openai' },

  { to: '/admin/branding', get label() { return tr('admin.branding.brandingStudio'); }, icon: 'palette', group: 'Look & feel', keywords: 'theme colours logo fonts home rows features custom css login' },

  { to: '/admin/settings', get label() { return tr('admin.serverSettings.serverSettings'); }, icon: 'server', group: 'System', keywords: 'general metadata tmdb cinema dvr requests notifications arr sonarr radarr sso trickplay subtitles trakt lastfm playlist import spotify tidal youtube google dlna webhooks karaoke' },
  { to: '/admin/network', get label() { return tr('admin.nav.networkHttps'); }, icon: 'link', group: 'System', keywords: 'ports certificate tls proxy' },
  { to: '/admin/remote', get label() { return tr('admin.remoteAccess.remoteAccess'); }, icon: 'globe', group: 'System', keywords: 'upnp port forwarding outside' },
  { to: '/admin/jellyfin', get label() { return tr('admin.jellyfin.title'); }, icon: 'tv', group: 'Server', keywords: 'jellyfin swiftfin android tv apps' },
  { to: '/admin/security', get label() { return tr('settings.security'); }, icon: 'shield', group: 'System', keywords: 'ban ip failed logins fail2ban' },
  { to: '/admin/updates', get label() { return tr('admin.updates.updates'); }, icon: 'download', group: 'System', keywords: 'upgrade new version release github install' },
  { to: '/admin/backups', get label() { return tr('admin.backups.backups'); }, icon: 'layers', group: 'System', keywords: 'restore export' },
  { to: '/admin/plugins', get label() { return tr('admin.plugins.plugins'); }, icon: 'puzzle', group: 'System', keywords: 'extensions repositories' },
  { to: '/admin/smarthome', get label() { return tr('admin.smartHome.smartHome'); }, icon: 'zap', group: 'System', keywords: 'home assistant mqtt webhooks' },
];
