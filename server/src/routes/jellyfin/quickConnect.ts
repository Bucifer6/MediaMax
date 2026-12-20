/** Jellyfin apps: Quick Connect (services/jellyfin/quickConnect.ts). It follows the admin's "Link codes" switch. */
import { getBranding } from '../../services/branding.js';
import { authResult } from '../../services/jellyfin/dto/user.js';
import { vibeIdOf } from '../../services/jellyfin/ids.js';
import { qcApprove, qcInitiate, qcRedeem, qcState } from '../../services/jellyfin/quickConnect.js';
import { forbidden } from '../../util/errors.js';
import { remoteAddr } from '../../http.js';
import { route } from './router.js';

route('GET', '/QuickConnect/Enabled', () => getBranding().features.linkCodes, { public: true });

route('POST', '/QuickConnect/Initiate', (c) => qcInitiate(c.client, remoteAddr(c.req)), { public: true });

route('GET', '/QuickConnect/Connect', (c) => qcState(c.q.get('secret') ?? ''), { public: true });

route('POST', '/Users/AuthenticateWithQuickConnect', (c) => {
  const { Secret } = (c.body ?? {}) as { Secret?: unknown };
  return authResult(qcRedeem(typeof Secret === 'string' ? Secret : '', remoteAddr(c.req)), c.client);
}, { public: true });

/** Another signed-in Jellyfin app approves a code, always as the caller. */
route('POST', '/QuickConnect/Authorize', (c) => {
  const userId = c.q.get('userId');
  if (userId && vibeIdOf(userId, 'user') !== c.auth!.user.id) throw forbidden('You can only approve Quick Connect for yourself');
  qcApprove(c.auth!, c.q.get('code') ?? '', remoteAddr(c.req));
  return true;
}, { headerTokenOnly: true });
