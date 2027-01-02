/** What an approved computer is told of itself and of this server, for the page there (protocol.ts About). routes/workers.ts says it on its line. */
import { config } from '../../config.js';
import { getBranding } from '../branding.js';
import { deviceAside } from '../cardsAside.js';
import { speedReport } from '../deviceSpeed.js';
import { filmsAt, resolveTarget } from '../gpuSelect.js';
import { candidates } from '../placing.js';
import { getSettings } from '../settings.js';
import type { About } from './protocol.js';
import { workerName, workerOnline, workerReport } from './registry.js';
import { updateFor } from './updates.js';

/** All reports are read for it, and the answer hardly ever changes. */
const CARDS_AGAIN_MS = 60_000;
let known: { at: number; machines: (string | null)[] } | null = null;

/** The machines that are there and have a graphics card for films (null: this server). It has to work, and not to be set aside. */
function machinesWithCard(): (string | null)[] {
  const now = performance.now();
  if (known && now - known.at < CARDS_AGAIN_MS) return known.machines;
  const { transcoding } = getSettings();
  const cards = candidates(transcoding, workerReport).filter((x) => {
    if (x.hwAccel === 'none' || (x.workerId && !workerOnline(x.workerId))) return false;
    const report = speedReport(x.workerId ?? null);
    const card = resolveTarget(x, report, transcoding, report?.platform);
    return !!card.method?.works && !deviceAside(card);
  });
  known = { at: now, machines: cards.map((x) => x.workerId ?? null) };
  return known.machines;
}

export const aboutOf = (id: string): About => ({
  type: 'about', name: workerName(id), server: getBranding().serverName, version: config.version, films: filmsAt(id), othersHaveCard: machinesWithCard().some((machine) => machine !== id), update: updateFor(id),
});
