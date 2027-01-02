/**
 * The texts that go into the page of Vibe Worker (vite.worker.config.ts puts them in): its own, and those of the web app that it or the parts it shares with the
 * web app name. The whole catalogues have far more. A key that is missing here would show as it is. (Test: web/test/workerTexts.test.ts.)
 */
export const PICKED = new RegExp(`^(${[
  'worker\\..+', 'admin\\.hwText\\..+', 'admin\\.hardwareDetect\\.(hdrSdrToneMapping|lastRunFfmpegS|noneWorks|notAvailable|notTested|works)', 'admin\\.plugins\\.unknownError',
  'admin\\.serverImport\\.failed', 'admin\\.sessionText\\.software', 'admin\\.workers\\.(goOn|pairName|pause)', 'admin\\.workers\\.state\\.(ready|converting|paused|battery)',
  'app\\.connect\\.connect', 'common\\.(details|done)', 'item\\.continue', 'nav\\.settings', 'player\\.(cancel|close)', 'settings\\.confirm', 'web\\.setupWizard\\.(welcome|getStarted|stepValueOfLength)', 'web\\.ui\\.loading',
].join('|')})$`);
