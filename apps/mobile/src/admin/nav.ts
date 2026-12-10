/**
 * The admin sections, grouped like the web admin's side list (web/src/admin/nav.ts): Server, Media, People, Live TV,
 * Playback, Look & feel, System.
 */
import type { IconName } from '@/components/Icon';
import { t as tr, type MessageKey } from '@/i18n';
import { STORE_BUILD } from '@/storeBuild';

export type AdminGroup = 'Server' | 'Media' | 'People' | 'Live TV' | 'Playback' | 'Look & feel' | 'System';

export interface AdminSection {
  /** Route under app/admin. */
  href: string;
  labelKey: MessageKey;
  icon: IconName;
  group: AdminGroup;
  /** Extra words for the filter. */
  keywords: string;
}

export const ADMIN_GROUP_KEYS: Record<AdminGroup, MessageKey> = {
  Server: 'group.server',
  Media: 'group.media',
  People: 'group.people',
  'Live TV': 'group.liveTv',
  Playback: 'group.playback',
  'Look & feel': 'group.lookFeel',
  System: 'group.system',
};

export const ADMIN_SECTIONS: AdminSection[] = [
  { href: '/admin/overview', labelKey: 'admin.overview.overview', icon: 'pulse-outline', group: 'Server', keywords: 'dashboard health status now playing streams sessions' },
  { href: '/admin/stats', labelKey: 'admin.stats.statistics', icon: 'speedometer-outline', group: 'Server', keywords: 'charts plays users popular' },
  { href: '/admin/activity', labelKey: 'admin.activity.activityLogs', icon: 'list-outline', group: 'Server', keywords: 'log errors events audit' },
  { href: '/admin/tasks', labelKey: 'admin.overview.scheduledTasks', icon: 'time-outline', group: 'Server', keywords: 'scan jobs cron refresh' },

  { href: '/admin/libraries', labelKey: 'nav.libraries', icon: 'library-outline', group: 'Media', keywords: 'folders scan movies shows music photos paths' },
  { href: '/admin/damaged', labelKey: 'app.damaged.title', icon: 'warning-outline', group: 'Media', keywords: 'damaged broken corrupt stutter skip delete tracks report' },
  { href: '/admin/storage', labelKey: 'admin.nav.storageDisks', icon: 'folder-outline', group: 'Media', keywords: 'disk sleep spin down space' },
  { href: '/admin/downloads', labelKey: 'settings.downloads', icon: 'download-outline', group: 'Media', keywords: 'radarr sonarr queue wanted calendar' },
  { href: '/admin/import', labelKey: 'admin.nav.importEmbyJellyfinPlex', icon: 'archive-outline', group: 'Media', keywords: 'migrate emby jellyfin plex watched history' },

  { href: '/admin/users', labelKey: 'admin.serverSettings.users', icon: 'people-outline', group: 'People', keywords: 'accounts permissions parental rating profiles kids' },
  { href: '/admin/invites', labelKey: 'admin.users.invites', icon: 'link-outline', group: 'People', keywords: 'invite link sign up' },
  { href: '/admin/devices', labelKey: 'settings.devices', icon: 'phone-portrait-outline', group: 'People', keywords: 'sessions clients sign out' },

  { href: '/admin/livetv', labelKey: 'admin.liveSources.liveTvSources', icon: 'radio-outline', group: 'Live TV', keywords: STORE_BUILD ? 'hdhomerun tuner' : 'iptv m3u xtream hdhomerun tuner' },
  { href: '/admin/channels', labelKey: 'admin.overview.channels', icon: 'tv-outline', group: 'Live TV', keywords: 'numbers logos' },
  { href: '/admin/guide', labelKey: 'admin.guideAdmin.tvGuide', icon: 'grid-outline', group: 'Live TV', keywords: 'epg xmltv schedules' },

  { href: '/admin/transcoding', labelKey: 'player.method.transcode', icon: 'flash-outline', group: 'Playback', keywords: 'hardware acceleration gpu nvenc vaapi qsv ffmpeg tone mapping hdr bitrate workers' },
  { href: '/admin/renderers', labelKey: 'admin.renderers.playToDevices', icon: 'easel-outline', group: 'Playback', keywords: 'dlna chromecast renderers' },
  { href: '/admin/ai', labelKey: 'web.askResults.ai', icon: 'sparkles-outline', group: 'Playback', keywords: 'ask recaps subtitles translation llm ollama openai' },

  { href: '/admin/branding', labelKey: 'admin.branding.brandingStudio', icon: 'color-palette-outline', group: 'Look & feel', keywords: 'theme colours logo fonts home rows features login' },

  { href: '/admin/settings', labelKey: 'admin.serverSettings.serverSettings', icon: 'server-outline', group: 'System', keywords: 'general metadata tmdb cinema dvr requests notifications arr sonarr radarr sso trickplay subtitles trakt lastfm dlna webhooks karaoke' },
  { href: '/admin/network', labelKey: 'admin.nav.networkHttps', icon: 'git-network-outline', group: 'System', keywords: 'ports certificate tls proxy' },
  { href: '/admin/remote', labelKey: 'admin.remoteAccess.remoteAccess', icon: 'globe-outline', group: 'System', keywords: 'upnp port forwarding outside' },
  { href: '/admin/security', labelKey: 'settings.security', icon: 'shield-outline', group: 'System', keywords: 'ban ip failed logins fail2ban' },
  { href: '/admin/updates', labelKey: 'admin.updates.updates', icon: 'cloud-download-outline', group: 'System', keywords: 'upgrade new version release github install' },
  { href: '/admin/backups', labelKey: 'admin.backups.backups', icon: 'layers-outline', group: 'System', keywords: 'restore export' },
  // Store builds leave plugins out (see src/storeBuild.ts).
  ...(STORE_BUILD ? [] : [{ href: '/admin/plugins', labelKey: 'admin.plugins.plugins', icon: 'extension-puzzle-outline', group: 'System', keywords: 'extensions repositories' } satisfies AdminSection]),
  { href: '/admin/smarthome', labelKey: 'admin.smartHome.smartHome', icon: 'home-outline', group: 'System', keywords: 'home assistant mqtt webhooks' },
];

/** The sections grouped in nav order, filtered by a query over labels and keywords. */
export function groupedSections(query = ''): { group: AdminGroup; title: string; items: (AdminSection & { label: string })[] }[] {
  const q = query.trim().toLowerCase();
  const out: { group: AdminGroup; title: string; items: (AdminSection & { label: string })[] }[] = [];
  for (const s of ADMIN_SECTIONS) {
    const label = tr(s.labelKey);
    if (q && !`${label} ${s.keywords}`.toLowerCase().includes(q)) continue;
    let g = out.find((x) => x.group === s.group);
    if (!g) out.push((g = { group: s.group, title: tr(ADMIN_GROUP_KEYS[s.group]), items: [] }));
    g.items.push({ ...s, label });
  }
  return out;
}
