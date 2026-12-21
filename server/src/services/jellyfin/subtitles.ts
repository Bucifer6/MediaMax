/** Jellyfin apps: a text subtitle track as the website's JSON cue list (`stream.js`). */
import type { User } from '@mediamax/shared';
import { db } from '../../db.js';
import { notFound } from '../../util/errors.js';
import { parseSrt } from '../autosubs/srt.js';
import { assertCanSee } from '../items.js';
import { extractSubtitle, partialContent } from '../subtitles.js';
import { msToTicks } from './ticks.js';

export async function subtitleTrackEvents(user: User, mediaId: string, vibeIndex: number) {
  const owner = db.get<{ item_id: string }>('SELECT item_id FROM media WHERE id = ?', mediaId);
  if (!owner) throw notFound('Media not found');
  assertCanSee(user, owner.item_id);
  const ex = extractSubtitle(mediaId, vibeIndex, 'srt');
  await ex.done;
  const cues = parseSrt(partialContent(ex).toString('utf8'));
  return {
    TrackEvents: cues.map((c, i) => ({ Id: String(i + 1), Text: c.text, StartPositionTicks: msToTicks(c.startMs)!, EndPositionTicks: msToTicks(c.endMs)! })),
  };
}
