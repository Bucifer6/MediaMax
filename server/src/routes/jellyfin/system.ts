/** Jellyfin apps: the system routes an app calls before and right after signing in. */
import { config } from '../../config.js';
import { getBranding } from '../../services/branding.js';
import { serverGuid } from '../../services/jellyfin/ids.js';
import { jellyfinAddress } from '../../services/jellyfin/settings.js';
import { HttpError } from '../../util/errors.js';
import { remoteAddr } from '../../http.js';
import { assetPath, brandingConfiguration, jellyfinCss } from '../../services/jellyfin/branding.js';
import { countries, cultures } from '../../services/jellyfin/localization.js';
import { isLocalAddress } from '../../util/net.js';
import { isLoopback } from '../../util/rateLimit.js';
import { route, type JfCall } from './router.js';

// Android TV refuses a server unless Version has exactly three parts and ProductName is exactly this.
const publicInfo = () => ({
  LocalAddress: jellyfinAddress(),
  ServerName: getBranding().serverName,
  Version: '12.4.0',
  ProductName: 'Jellyfin Server',
  OperatingSystem: '',
  Id: serverGuid(),
  StartupWizardCompleted: true,
});

route('GET', '/System/Info/Public', publicInfo, { public: true });
route('GET', '/System/Ping', () => 'Jellyfin Server', { public: true });
route('POST', '/System/Ping', () => 'Jellyfin Server', { public: true });
route('GET', '/System/Endpoint', (c) => {
  const ip = remoteAddr(c.req);
  return { IsLocal: isLoopback(ip), IsInNetwork: isLocalAddress(ip) };
});

route('GET', '/Branding/Configuration', () => brandingConfiguration(getBranding()), { public: true });
const css = (c: JfCall) => c.reply.type('text/css; charset=utf-8').header('Cache-Control', 'no-cache').send(jellyfinCss(getBranding()));
route('GET', '/Branding/Css', css, { public: true });
route('GET', '/Branding/Css.css', css, { public: true });
route('GET', '/Branding/Splashscreen', (c) => {
  const url = assetPath(getBranding().loginBackgroundUrl);
  if (!url) throw new HttpError(404, 'Not found', 'not_found');
  return c.reply.redirect(url, 302);
}, { public: true, media: true });

route('GET', '/Localization/Cultures', () => cultures());
route('GET', '/Localization/Countries', () => countries());
route('GET', '/Localization/Options', () => [{ Name: 'English', Value: 'en-US' }]);
route('GET', '/Localization/ParentalRatings', () => []);
route('GET', '/SyncPlay/List', () => []);
route('GET', '/System/Info', () => ({
  ...publicInfo(),
  HasPendingRestart: false,
  IsShuttingDown: false,
  SupportsLibraryMonitor: true,
  WebSocketPortNumber: config.port,
  CanSelfRestart: false,
  CanLaunchWebBrowser: false,
  // The website's playback settings page loops over this list; Chromecast is switched off, so it is empty.
  CastReceiverApplications: [],
}));

// The website asks for plugin configuration pages: there are none.
route('GET', '/web/ConfigurationPages', () => []);
route('GET', '/web/ConfigurationPage', () => {
  throw new HttpError(404, 'Not found', 'not_found');
});
