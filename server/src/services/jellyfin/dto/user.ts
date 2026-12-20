/** Jellyfin apps: UserDto and AuthenticationResult, with every field the apps' decoders require. */
import crypto from 'node:crypto';
import type { AuthResponse, User } from '@mediamax/shared';
import { qualifiedName } from '../../auth.js';
import { allowedLibraryIds } from '../../items.js';
import type { JfClient } from '../clientAuth.js';
import { serverGuid, toGuid } from '../ids.js';

export function userDto(u: User) {
  return {
    Name: qualifiedName(u),
    ServerId: serverGuid(),
    Id: toGuid('user', u.id),
    PrimaryImageTag: null as string | null,
    HasPassword: u.hasPassword,
    HasConfiguredPassword: u.hasPassword,
    HasConfiguredEasyPassword: false,
    EnableAutoLogin: false,
    Configuration: {
      PlayDefaultAudioTrack: true,
      DisplayMissingEpisodes: false,
      GroupedFolders: [] as string[],
      SubtitleMode: 'Default',
      DisplayCollectionsView: false,
      EnableLocalPassword: false,
      OrderedViews: [] as string[],
      LatestItemsExcludes: [] as string[],
      MyMediaExcludes: [] as string[],
      HidePlayedInLatest: true,
      RememberAudioSelections: true,
      RememberSubtitleSelections: true,
      EnableNextEpisodeAutoPlay: true,
    },
    Policy: {
      IsAdministrator: u.isAdmin,
      IsHidden: true,
      IsDisabled: u.disabled,
      EnableCollectionManagement: false,
      EnableSubtitleManagement: false,
      EnableLyricManagement: false,
      BlockedTags: [] as string[],
      AllowedTags: [] as string[],
      EnableUserPreferenceAccess: true,
      AccessSchedules: [] as unknown[],
      BlockUnratedItems: [] as string[],
      EnableRemoteControlOfOtherUsers: false,
      EnableSharedDeviceControl: false,
      EnableRemoteAccess: u.allowRemote || u.isAdmin,
      EnableLiveTvManagement: false,
      EnableLiveTvAccess: false,
      EnableMediaPlayback: true,
      EnableAudioPlaybackTranscoding: u.allowTranscode,
      EnableVideoPlaybackTranscoding: u.allowTranscode,
      EnablePlaybackRemuxing: true,
      ForceRemoteSourceTranscoding: false,
      EnableContentDeletion: false,
      EnableContentDeletionFromFolders: [] as string[],
      EnableContentDownloading: false,
      EnableSyncTranscoding: false,
      EnableMediaConversion: false,
      EnabledDevices: [] as string[],
      EnableAllDevices: true,
      EnabledChannels: [] as string[],
      EnableAllChannels: true,
      EnabledFolders: allowedLibraryIds(u).map((id) => toGuid('library', id)),
      EnableAllFolders: u.libraryIds == null,
      InvalidLoginAttemptCount: 0,
      LoginAttemptsBeforeLockout: 0,
      MaxActiveSessions: u.maxStreams ?? 0,
      EnablePublicSharing: false,
      BlockedMediaFolders: [] as string[],
      BlockedChannels: [] as string[],
      RemoteClientBitrateLimit: 0,
      AuthenticationProviderId: 'Vibe',
      PasswordResetProviderId: 'Vibe',
      SyncPlayAccess: 'None',
    },
  };
}

export type JfUserDto = ReturnType<typeof userDto>;

/** A non-secret session id: a salted hash of the token, so no part of the token itself is exposed. */
const sessionId = (token: string) => crypto.createHash('sha256').update('jf-session:' + token).digest('hex').slice(0, 32);

export function authResult(r: AuthResponse, c: JfClient) {
  const now = new Date().toISOString();
  const user = userDto(r.user);
  return {
    User: user,
    AccessToken: r.token,
    ServerId: serverGuid(),
    SessionInfo: {
      PlayState: { CanSeek: false, IsPaused: false, IsMuted: false, RepeatMode: 'RepeatNone', PlaybackOrder: 'Default' },
      AdditionalUsers: [] as unknown[],
      Capabilities: { PlayableMediaTypes: ['Video'], SupportedCommands: [] as string[], SupportsMediaControl: false, SupportsPersistentIdentifier: true },
      RemoteEndPoint: '',
      PlayableMediaTypes: ['Video'],
      Id: sessionId(r.token),
      UserId: user.Id,
      UserName: user.Name,
      Client: c.client,
      LastActivityDate: now,
      LastPlaybackCheckIn: now,
      DeviceName: c.device,
      DeviceId: c.deviceId,
      ApplicationVersion: c.version,
      IsActive: true,
      SupportsMediaControl: false,
      SupportsRemoteControl: false,
      NowPlayingQueue: [] as unknown[],
      NowPlayingQueueFullItems: [] as unknown[],
      HasCustomDeviceName: false,
      ServerId: serverGuid(),
      SupportedCommands: [] as string[],
    },
  };
}

export type JfAuthenticationResult = ReturnType<typeof authResult>;
