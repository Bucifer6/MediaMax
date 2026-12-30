import type { FastifyInstance } from 'fastify';
import type { CardAsideInfo, HwDetectReport, TranscodeBalancing } from '@mediamax/shared';
import { requireAdmin } from '../http.js';
import { cardsAsideInfo } from '../services/cardsAside.js';
import { cachedReport, detectHardware } from '../services/hwdetect.js';
import { jobLoad } from '../services/gpuSelect.js';
import { BALANCINGS } from '../services/settings.js';
import { anotherCardFor } from '../services/transcoder.js';

/** Hardware transcoding detection (Server settings → Transcoding → Detect hardware). */
export default async function transcodingRoutes(app: FastifyInstance) {
  /** This server's own cards that are set aside go with its report. */
  const withCards = <R extends HwDetectReport | null>(report: R): { report: R; cardsAside: CardAsideInfo[] } => ({ report, cardsAside: cardsAsideInfo(null, report, true, anotherCardFor) });

  /** The last detection report from this server session, or null when it has not run yet. */
  app.get('/admin/transcoding/detect', async (req) => {
    requireAdmin(req);
    return withCards(cachedReport());
  });

  /** Run detection now: list devices and encoders, then run short test transcodes for every method. */
  app.post('/admin/transcoding/detect', async (req) => {
    requireAdmin(req);
    return withCards(await detectHardware());
  });

  /**
   * Transcodes running on each transcoding entry right now (Advanced mode list; 'software' = the CPU), and the ways of balancing that this server
   * knows: the app is updated by itself, and one that a server doesn't know would be stored as the order of the list.
   */
  app.get('/admin/transcoding/load', async (req): Promise<{ counts: Record<string, number>; balancings: readonly TranscodeBalancing[] }> => {
    requireAdmin(req);
    return { counts: jobLoad.counts(), balancings: BALANCINGS };
  });
}
