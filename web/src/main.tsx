import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { refreshUrlToken } from './api/client';
import './styles/fonts.css';
import './styles/base.css';
import './styles/components.css';
import './styles/layout.css';
import './styles/pages.css';
import './styles/player.css';
import './styles/admin.css';
import './styles/stats.css';
import './styles/tv.css';
import './styles/discovery.css';
import './styles/audio.css';
import './styles/help.css';
import './styles/karaoke.css';
import './styles/ai.css';
import './styles/lumen.css';
import { detectTv, installTvMode } from './tv/spatial';
import { captureWrapperHome } from './tv/wrapperHome';
import { installFx } from './theme/fx';
import { initCapabilities } from './player/capabilities';
import { initAudioCaps } from './player/audioCaps';
import { installPrefetch } from './utils/prefetch';
import { registerServiceWorker } from './sw/register';
import { ensureLocale, getLocale, hasLocaleCatalog } from './i18n';

if (detectTv()) installTvMode();
captureWrapperHome();
// Lite visual effects on TVs and low-end devices (after TV detection; see theme/fx.ts).
installFx();
// Start HDR / codec capability detection early (async MediaCapabilities); the player awaits it briefly.
void initCapabilities();
void initAudioCaps();
installPrefetch();
// Offline page on reload/fresh open while the server is down (production builds, browsers only).
registerServiceWorker();

// A short-lived media token for ?token= URLs, ready before the first poster or stream asks for one.
void refreshUrlToken();

const mount = () => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </StrictMode>,
  );
};
// English is synchronous (bundled); non-English fetches only the active language chunk before first paint.
const initialLocale = getLocale();
if (hasLocaleCatalog(initialLocale)) mount();
else void ensureLocale(initialLocale).finally(mount);
