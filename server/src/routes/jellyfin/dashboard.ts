/**
 * Jellyfin apps: the website's dashboard pages. Cheap read-only answers (admins only where Jellyfin limits them to
 * admins) and "Manage this in Vibe" for every write: no Jellyfin route changes users, libraries or server settings.
 */
import fs from 'node:fs';
import { config } from '../../config.js';
import { db } from '../../db.js';
import { getBranding } from '../../services/branding.js';
import { queryItems } from '../../services/items.js';
import { listSessions } from '../../services/playback.js';
import { toLibrary } from '../../services/scanner.js';
import { listJellyfinDevices } from '../../services/jellyfin/devices.js';
import { libraryDto, COLLECTION_TYPE } from '../../services/jellyfin/dto/item.js';
import { serverGuid, toGuid } from '../../services/jellyfin/ids.js';
import { jellyfinWebRoot } from '../../services/jellyfin/webArchive.js';
import { HttpError } from '../../util/errors.js';
import { visibleCollections } from '../../services/jellyfin/query.js';
import { manageInVibe, route, type JfCall } from './router.js';

export function adminOnly(c: JfCall): void {
  if (!c.auth!.user.isAdmin) throw new HttpError(403, 'Forbidden', 'forbidden');
}

const page = (items: unknown[]) => ({ Items: items, TotalRecordCount: items.length, StartIndex: 0 });
const emptyPage = () => page([]);

/* Everyone */
route('GET', '/Items/Counts', (c) => {
  const user = c.auth!.user;
  const n = (type: string) => queryItems(user, { type, limit: 1 }).total;
  const counts = {
    MovieCount: n('movie'), SeriesCount: n('show'), EpisodeCount: n('episode'), ArtistCount: n('artist'),
    SongCount: n('track'), AlbumCount: n('album'),
    // Music videos are `video` items in music-video libraries.
    MusicVideoCount: queryItems(user, { type: 'video', limit: 1 }, { where: "i.library_id IN (SELECT id FROM libraries WHERE type = 'musicvideos')", params: [] }).total,
    BoxSetCount: visibleCollections(user).length,
  };
  return {
    ...counts, ProgramCount: 0, TrailerCount: 0, BookCount: 0,
    ItemCount: Object.values(counts).reduce((a, b) => a + b, 0),
  };
});

route('GET', '/System/Configuration', () => ({
  ServerName: getBranding().serverName, UICulture: 'en-US', PreferredMetadataLanguage: 'en', MetadataCountryCode: 'US',
  IsStartupWizardCompleted: true, EnableMetrics: false, MinResumePct: 5, MaxResumePct: 90, MinResumeDurationSeconds: 300, LibraryMonitorDelay: 60,
}));
// The Live TV settings page reads `livetv`: no tuners or guide providers to show (they are Vibe's, Admin → Live TV).
route('GET', '/System/Configuration/{key}', (c) => (c.params.key.toLowerCase() === 'livetv' ? { TunerHosts: [], ListingProviders: [] } : {}));

route('GET', '/Sessions', (c) => {
  if (!c.auth!.user.isAdmin) return [];
  return listSessions().map((s) => {
    const at = s.startedAt;
    return {
      Id: s.id, UserId: toGuid('user', s.userId), UserName: s.userName, Client: s.platform, DeviceName: s.deviceName, DeviceId: s.id,
      LastActivityDate: at, LastPlaybackCheckIn: at, IsActive: true, SupportsMediaControl: false, SupportsRemoteControl: false,
      HasCustomDeviceName: false, SupportedCommands: [], PlayableMediaTypes: [], ServerId: serverGuid(),
      PlayState: { PositionTicks: Math.round(s.positionMs * 10_000), IsPaused: s.state === 'paused', CanSeek: false, IsMuted: false, RepeatMode: 'RepeatNone', PlaybackOrder: 'Default' },
      ...(s.itemId ? { NowPlayingItem: { Id: toGuid('item', s.itemId), Name: s.title, Type: 'Video' } } : {}),
    };
  });
});

/* Admins only */
const adminRead = (path: string, answer: (c: JfCall) => unknown) => route('GET', path, (c) => { adminOnly(c); return answer(c); });

function folder(p: string) {
  let free = 0;
  let used = 0;
  try {
    const s = fs.statfsSync(p);
    free = Number(s.bavail) * Number(s.bsize);
    used = Math.max(0, (Number(s.blocks) - Number(s.bfree)) * Number(s.bsize));
  } catch { /* a folder that doesn't exist yet reports zeros */ }
  return { Path: p, FreeSpace: free, UsedSpace: used, StorageType: null, DeviceId: null };
}

adminRead('/System/Info/Storage', () => ({
  ProgramDataFolder: folder(config.dataDir), CacheFolder: folder(config.cacheDir), ImageCacheFolder: folder(config.imageCacheDir),
  LogFolder: folder(config.logDir), InternalMetadataFolder: folder(config.dataDir), TranscodingTempFolder: folder(config.transcodeDir),
  WebFolder: folder(jellyfinWebRoot()), Libraries: [],
}));

const libraries = () => db.all('SELECT * FROM libraries ORDER BY sort_order, name').map(toLibrary);

adminRead('/Library/VirtualFolders', () => libraries().map((l) => ({
  Name: l.name, Locations: l.paths, CollectionType: COLLECTION_TYPE[l.type], ItemId: toGuid('library', l.id), LibraryOptions: {}, RefreshStatus: 'Idle',
})));
adminRead('/Library/MediaFolders', () => page(libraries().map(libraryDto)));

adminRead('/Devices', () => page(listJellyfinDevices().map((d) => ({
  Id: d.id, Name: d.deviceName, AppName: d.client, AppVersion: d.appVersion, LastUserName: d.userName, DateLastActivity: d.lastSeenAt,
  Capabilities: { PlayableMediaTypes: [], SupportedCommands: [], SupportsMediaControl: false, SupportsPersistentIdentifier: false },
}))));

for (const p of ['/ScheduledTasks', '/Plugins', '/Packages', '/Repositories', '/Backup', '/System/Logs']) adminRead(p, () => []);
for (const p of ['/System/ActivityLog/Entries', '/Auth/Keys']) adminRead(p, emptyPage);
for (const p of ['/Auth/Providers', '/Auth/PasswordResetProviders']) adminRead(p, () => [{ Name: 'Vibe', Id: 'Vibe' }]);

/* Writes: Vibe's own pages */
const writes: Array<[Parameters<typeof route>[0], string, string]> = [
  ['POST', '/System/Configuration', '/admin'], ['POST', '/System/Configuration/{key}', '/admin'],
  ['POST', '/Users/New', '/admin/users'], ['POST', '/Users/{userId}', '/admin/users'], ['POST', '/Users/{userId}/Policy', '/admin/users'], ['DELETE', '/Users/{userId}', '/admin/users'],
  ['POST', '/Library/Refresh', '/admin/libraries'], ['POST', '/Library/VirtualFolders', '/admin/libraries'], ['DELETE', '/Library/VirtualFolders', '/admin/libraries'],
  ['POST', '/System/Restart', '/admin'], ['POST', '/System/Shutdown', '/admin'],
  ['POST', '/Devices/Options', '/admin/devices'], ['DELETE', '/Devices', '/admin/devices'],
  ['POST', '/Branding/Splashscreen', '/admin/branding'], ['DELETE', '/Branding/Splashscreen', '/admin/branding'],
  ['POST', '/LiveTv/TunerHosts', '/admin/livetv'], ['DELETE', '/LiveTv/TunerHosts', '/admin/livetv'],
  ['POST', '/LiveTv/ListingProviders', '/admin/livetv'], ['DELETE', '/LiveTv/ListingProviders', '/admin/livetv'],
  ['POST', '/LiveTv/ChannelMappings', '/admin/livetv'],
];
for (const [method, pattern, where] of writes) route(method, pattern, () => { throw manageInVibe(where); });
