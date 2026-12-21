/** Jellyfin apps: password sign-in and the signed-in user. Profiles and two-step accounts use Quick Connect. */
import { getUser, login, logout, publicProfiles } from '../../services/auth.js';
import { authResult, userDto } from '../../services/jellyfin/dto/user.js';
import { jfDevice } from '../../services/jellyfin/clientAuth.js';
import { serverGuid, toGuid, vibeIdOf } from '../../services/jellyfin/ids.js';
import { HttpError, notFound } from '../../util/errors.js';
import { isLanTrustedRequest } from '../../util/crossSite.js';
import { remoteAddr } from '../../http.js';
import { signInLimited } from '../auth.js';
import { db } from '../../db.js';
import { getDisplayPrefs, saveDisplayPrefs, saveUserConfiguration } from '../../services/jellyfin/prefs.js';
import { manageInVibe, route, type JfCall } from './router.js';

const TWO_STEP = 'This account uses a two-step code. Sign in with Quick Connect.';

route('POST', '/Users/AuthenticateByName', async (c) => {
  const ip = remoteAddr(c.req);
  const { Username, Pw } = (c.body ?? {}) as { Username?: unknown; Pw?: unknown };
  try {
    const r = await signInLimited(ip, () => login(Username as string, (Pw ?? '') as string, jfDevice(c.client), ip ?? undefined, undefined, false));
    return authResult(r, c.client);
  } catch (e) {
    if (e instanceof HttpError && (e.code === 'totp_required' || e.code === 'totp_invalid')) throw new HttpError(401, TWO_STEP, 'totp_required');
    throw e;
  }
}, { public: true });

// Passwords are reset in Vibe, not through the website.
route('POST', '/Users/ForgotPassword', () => ({ Action: 'ContactAdmin', PinFile: null, PinExpirationDate: null }), { public: true });
route('POST', '/Users/ForgotPassword/Pin', () => ({ Success: false, UsersReset: [] }), { public: true });

route('GET', '/Users/Public', (c) => {
  if (!isLanTrustedRequest(c.req)) return [];
  return publicProfiles(remoteAddr(c.req))
    .filter((p) => p.requiresPassword)
    .map((p) => ({
      Name: p.username,
      ServerId: serverGuid(),
      Id: toGuid('user', p.id),
      PrimaryImageTag: null,
      HasPassword: true,
      HasConfiguredPassword: true,
      HasConfiguredEasyPassword: false,
    }));
}, { public: true });

route('GET', '/Users/Me', (c) => userDto(c.auth!.user));

/** A `userId` the website adds to its own calls: only the caller's own. */
function ownOnly(raw: string | undefined, c: JfCall): void {
  if (raw && vibeIdOf(raw, 'user') !== c.auth!.user.id) throw manageInVibe('/admin/users');
}

route('GET', '/Users', (c) => {
  const me = c.auth!.user;
  if (!me.isAdmin) return [userDto(me)];
  return db.all<{ id: string }>('SELECT id FROM users WHERE parent_user_id IS NULL ORDER BY username COLLATE NOCASE').map((r) => userDto(getUser(r.id)));
});

route('GET', '/Users/{userId}', (c) => {
  const me = c.auth!.user;
  const id = vibeIdOf(c.params.userId, 'user');
  if (id === me.id) return userDto(me);
  if (me.isAdmin && id) {
    const row = db.get<{ id: string }>('SELECT id FROM users WHERE id = ? AND parent_user_id IS NULL', id);
    if (row) return userDto(getUser(row.id));
  }
  throw notFound('User not found');
});

route('GET', '/Users/{userId}/GroupingOptions', () => []);
route('GET', '/UserViews/GroupingOptions', () => []);

route('POST', '/Users/Configuration', (c) => {
  ownOnly(c.q.get('userId'), c);
  saveUserConfiguration(c.auth!.user.id, c.body);
  return undefined;
});
route('POST', '/Users/{userId}/Configuration', (c) => {
  ownOnly(c.params.userId, c);
  saveUserConfiguration(c.auth!.user.id, c.body);
  return undefined;
});

route('GET', '/DisplayPreferences/{id}', (c) => {
  ownOnly(c.q.get('userId'), c);
  return getDisplayPrefs(c.auth!.user.id, c.params.id, c.q.get('client') ?? 'emby');
});
route('POST', '/DisplayPreferences/{id}', (c) => {
  ownOnly(c.q.get('userId'), c);
  saveDisplayPrefs(c.auth!.user.id, c.params.id, c.q.get('client') ?? 'emby', c.body);
  return undefined;
});

for (const [method, path] of [['POST', '/Users/Password'], ['POST', '/Users/{userId}/Password'], ['POST', '/UserImage'], ['DELETE', '/UserImage'], ['POST', '/Users/{userId}/Images/{imageType}'], ['DELETE', '/Users/{userId}/Images/{imageType}']] as const) {
  route(method, path, () => {
    throw manageInVibe('/settings');
  });
}

route('POST', '/Sessions/Logout', (c) => {
  logout(c.auth!);
  return undefined;
}, { headerTokenOnly: true });

route('POST', '/Sessions/Capabilities', () => undefined);
route('POST', '/Sessions/Capabilities/Full', () => undefined);
route('GET', '/UserImage', () => {
  throw notFound('No image');
});
