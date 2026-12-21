/** Jellyfin apps: password sign-in and the signed-in user. Profiles and two-step accounts use Quick Connect. */
import { login, logout, publicProfiles } from '../../services/auth.js';
import { authResult, userDto } from '../../services/jellyfin/dto/user.js';
import { jfDevice } from '../../services/jellyfin/clientAuth.js';
import { serverGuid, toGuid, vibeIdOf } from '../../services/jellyfin/ids.js';
import { HttpError, notFound } from '../../util/errors.js';
import { isLanTrustedRequest } from '../../util/crossSite.js';
import { remoteAddr } from '../../http.js';
import { signInLimited } from '../auth.js';
import { route } from './router.js';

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

route('GET', '/Users/{userId}', (c) => {
  if (vibeIdOf(c.params.userId, 'user') !== c.auth!.user.id) throw notFound('User not found');
  return userDto(c.auth!.user);
});

route('POST', '/Sessions/Logout', (c) => {
  logout(c.auth!);
  return undefined;
}, { headerTokenOnly: true });

route('POST', '/Sessions/Capabilities', () => undefined);
route('POST', '/Sessions/Capabilities/Full', () => undefined);
route('GET', '/UserImage', () => {
  throw notFound('No image');
});
