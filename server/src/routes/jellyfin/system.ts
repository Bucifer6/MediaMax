/** Jellyfin apps: the system routes an app calls before and right after signing in. */
import { config } from '../../config.js';
import { getBranding } from '../../services/branding.js';
import { serverGuid } from '../../services/jellyfin/ids.js';
import { jellyfinAddress } from '../../services/jellyfin/settings.js';
import { HttpError } from '../../util/errors.js';
import { route } from './router.js';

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
route('GET', '/Branding/Configuration', () => ({ LoginDisclaimer: null, CustomCss: null, SplashscreenEnabled: false }), { public: true });
route('GET', '/System/Info', () => ({
  ...publicInfo(),
  HasPendingRestart: false,
  IsShuttingDown: false,
  SupportsLibraryMonitor: true,
  WebSocketPortNumber: config.port,
  CanSelfRestart: false,
  CanLaunchWebBrowser: false,
}));

// The website asks for plugin configuration pages: there are none.
route('GET', '/web/ConfigurationPages', () => []);
route('GET', '/web/ConfigurationPage', () => {
  throw new HttpError(404, 'Not found', 'not_found');
});
