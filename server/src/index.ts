import { WORKER_MODE } from './worker/mode.js'; // first: `vibe worker` gets its own data folder before config.ts loads
import './threadpool.js'; // before any async fs call: sizes libuv's thread pool (see the file)
import './bootstrap-restore.js'; // must stay first after the thread pool: applies staged restores before the DB opens
import { config } from './config.js';
import { buildApp } from './app.js';
import { logger } from './util/log.js';
import { startScheduler, stopScheduler } from './services/tasks.js';
import { initAutoCovers } from './services/music/autoCovers.js';
import { cleanupTranscodeDir, ffmpegAvailable } from './services/transcoder.js';
import { initWebhooks } from './services/webhooks.js';
import { initTrakt } from './services/trakt.js';
import { initSimkl } from './services/simkl.js';
import { initLastfm } from './services/lastfm.js';
import { initListenBrainz } from './services/listenbrainz.js';
import { getSettings, serverId } from './services/settings.js';
import { syncDlna, stopDlna } from './services/dlna.js';
import { syncJellyfinDiscovery, stopJellyfinDiscovery } from './services/jellyfin/discovery.js';
import { startWorkerSearch, stopWorkerSearch } from './services/workers/searchAnswer.js';
import { startRemoteAccess, stopRemoteAccess } from './services/remote.js';
import { deactivateAll as deactivatePlugins, loadAll as loadPlugins } from './services/plugins.js';
import { initHomeAssistant, stopHomeAssistant } from './services/smarthome/homeassistant.js';
import { initStorage } from './services/storage/storage.js';
import { startRenderers, stopRenderers } from './services/renderers/index.js';
import { helpArticleCount } from './services/help.js';
import { stopAllSessions } from './services/playback.js';
import { stopActiveRecordings } from './services/dvr.js';
import { stopAllLive } from './services/livetv/livetv.js';
import { stopNetwork } from './services/network.js';
import { atWorkHere } from './services/gpuSelect.js';
import { initHardwareDetection, measureSpeeds } from './services/hwdetect.js';
import { watchCardsAside } from './services/cardsAside.js';
import { writeFigures } from './services/deviceSpeed.js';
import { figuresMatter } from './services/placing.js';
import { initUpdates } from './services/updates.js';
import { rebuildMode, warmFeatureMap } from './services/music/featureMap.js';
import { startWatchdog } from './util/watchdog.js';
import { startBandwidthSampler, stopBandwidthSampler } from './services/bandwidth.js';
import { announceSetupCode } from './services/setupCode.js';
import { userCount } from './services/auth.js';

const log = logger('main');

async function main() {
  if (WORKER_MODE) {
    await (await import('./worker/main.js')).runWorker();
    return;
  }
  startWatchdog(config.logDir); // first: stalls and crashes during start-up are recorded too
  // The music feature map rebuilds in the background while the previous one serves (a whole-library build held the
  // server for seconds inside a Your DJ or radio request).
  rebuildMode.background = true;
  if (!ffmpegAvailable()) log.warn('ffmpeg was not found — transcoding, live TV remuxing and DVR will not work. Set KINORA_FFMPEG.');
  cleanupTranscodeDir();
  initWebhooks();
  initTrakt();
  initSimkl();
  initLastfm();
  initListenBrainz();
  initStorage();
  const app = await buildApp();
  let shuttingDown = false;
  let endSpeedTests = () => {};
  const shutdown = async (sig: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info(`${sig} received, shutting down`);
    // Don't hang on a stuck integration or a long-lived connection.
    setTimeout(() => process.exit(0), 10000).unref();
    endSpeedTests(); // (ended hard in the middle of one, and the computer started again before Vibe is: the server would take it for one at which that went down)
    stopScheduler();
    stopBandwidthSampler();
    // Child processes (transcodes, recordings) are not killed with the server on every platform.
    stopAllSessions();
    writeFigures(); // each film that was playing has just shown how fast its device is
    stopAllLive(); // channels kept warm after their last viewer left hold a tuner each
    stopActiveRecordings();
    stopDlna();
    stopJellyfinDiscovery();
    stopWorkerSearch();
    await stopHomeAssistant().catch(() => {});
    await deactivatePlugins().catch(() => {});
    await stopRenderers();
    await stopRemoteAccess();
    await stopNetwork();
    await app.close();
    cleanupTranscodeDir();
    process.exit(0);
  };
  // Before listening: the server takes requests (and plays) while plugins load, which can take a while.
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  await app.listen({ port: config.port, host: config.host });
  log.info(`Vibe ${config.version} (server ${serverId()}) listening on http://${config.host}:${config.port}`);
  log.info(`Data directory: ${config.dataDir}`);
  if (userCount() === 0) announceSetupCode(); // for setting it up from anywhere but its address on the home network
  log.info(`Help Centre: ${helpArticleCount()} articles from ${config.helpDir}`);
  if (process.env.MEDIAMAX_NO_SCHEDULER !== '1') {
    startScheduler();
    initAutoCovers(); // drawn covers for people's own playlists that have none (imports included)
  }
  startBandwidthSampler(); // Admin → Overview's 24-hour bandwidth chart
  void warmFeatureMap(); // whole-library features for radio and recommendations, built in the background
  syncDlna();
  syncJellyfinDiscovery();
  startWorkerSearch();
  startRemoteAccess();
  initHomeAssistant();
  startRenderers();
  initHardwareDetection(); // loads the cached GPU report, or re-detects in the background
  endSpeedTests = measureSpeeds({ idle: () => !atWorkHere(), wanted: () => figuresMatter(getSettings().transcoding), below: false });
  watchCardsAside(); // tests the graphics cards that have failed in a film, until they work again
  void initUpdates().catch((e) => log.warn(`Update set-up check failed: ${(e as Error).message}`)); // old downloads, the updater task
  await loadPlugins().catch((e) => log.error('Plugin loading failed', e));
}

// Never let one bad request/socket take the whole server down.
process.on('uncaughtException', (e) => log.error('Uncaught exception', e));
process.on('unhandledRejection', (e) => log.error('Unhandled rejection', e));

main().catch((e) => {
  log.error('Fatal startup error', e);
  process.exit(1);
});
