import type { FastifyInstance } from 'fastify';
import type {
  AcoustIdCandidate, ChartMissingResponse, DiscographyResponse, IdentifyResponse, LbRecommendations, ListenBrainzStatus, ListenBrainzUpdate, MadeForYouResponse, MusicSettings,
  GenreFamily, MusicSettingsResponse, NewReleasesResponse, PlaylistTrackIds, RelatedArtistsResponse,
} from '@mediamax/shared';
import { requireAdmin, requireUser } from '../http.js';
import { db } from '../db.js';
import { assertCanSee, getItem, playlistTrackIds } from '../services/items.js';
import { discography, relatedArtists } from '../services/music/musicbrainz.js';
import { applyIdentification, identifyTrack, musicSettingsState, unavailableReason } from '../services/music/acoustid.js';
import { updateMusicSettings } from '../services/music/settings.js';
import { madeForYou } from '../services/music/madeForYouView.js';
import { newReleasesFor } from '../services/music/newReleases.js';
import { chartMissing } from '../services/music/charts.js';
import { allowedTracks } from '../services/music/allowed.js';
import { getFeatureMap } from '../services/music/featureMap.js';
import { flushQueue, lbConnect, lbDisconnect, lbRecommendations, lbSaveAsPlaylist, lbStatus } from '../services/listenbrainz.js';
import { runTask, isTaskRunning } from '../services/tasks.js';
import { logActivity } from '../services/activity.js';
import { badRequest } from '../util/errors.js';
import { parseJson } from '../util/misc.js';

/** MusicBrainz discography / related artists, AcoustID identification, ListenBrainz, music identification settings. */
/** A big genre needs this many songs the person may hear to be offered. */
const MIN_FAMILY_SONGS = 20;

export default async function musicRoutes(app: FastifyInstance) {
  const artistOf = (req: any, id: string) => {
    const { user } = requireUser(req);
    const row = assertCanSee(user, id);
    if (row.type !== 'artist') throw badRequest('Not an artist');
    return user;
  };

  app.get<{ Params: { id: string } }>('/music/artists/:id/discography', async (req): Promise<DiscographyResponse> => discography(artistOf(req, req.params.id), req.params.id));
  app.get<{ Params: { id: string } }>('/music/artists/:id/related', async (req): Promise<RelatedArtistsResponse> => relatedArtists(artistOf(req, req.params.id), req.params.id));

  // Liked Songs + the listener's own generated playlists (spec order), the New releases card, mixes still locked.
  app.get('/music/made-for-you', async (req): Promise<MadeForYouResponse> => madeForYou(requireUser(req).user));
  // Only ever the requesting person's own list.
  app.get('/music/new-releases', async (req): Promise<NewReleasesResponse> => newReleasesFor(requireUser(req).user));
  // What a chart has that the person's own chart playlist lacks, with what can be requested (404 for any other playlist).
  app.get<{ Params: { playlistId: string } }>('/music/charts/:playlistId/missing', async (req): Promise<ChartMissingResponse> =>
    chartMissing(requireUser(req).user, req.params.playlistId));

  // The person's own music playlists (Liked Songs and Made for you included) with the songs they may hear, for Downloads.
  app.get('/music/playlists/track-ids', async (req): Promise<PlaylistTrackIds[]> => playlistTrackIds(requireUser(req).user));

  // The big genres of the music this person may hear (optionally one library), most songs first; small ones left out.
  app.get<{ Querystring: { libraryId?: string } }>('/music/genre-families', async (req): Promise<GenreFamily[]> => {
    const { user } = requireUser(req);
    const libraryId = typeof req.query.libraryId === 'string' && req.query.libraryId ? req.query.libraryId : null;
    const allowed = allowedTracks(user);
    const map = getFeatureMap(); // after allowedTracks, which may reload it
    const counts = new Map<string, number>();
    for (let i = 0; i < map.size; i++) {
      if (!allowed[i]) continue;
      const t = map.at(i);
      if (libraryId && t.libraryId !== libraryId) continue;
      for (const f of t.families) counts.set(f, (counts.get(f) ?? 0) + 1);
    }
    return [...counts].filter(([, songs]) => songs >= MIN_FAMILY_SONGS).map(([family, songs]) => ({ family, songs }))
      .sort((a, b) => b.songs - a.songs || a.family.localeCompare(b.family));
  });

  /* ----------------------------- AcoustID ----------------------------- */
  // Last stored lookup for a track (Fix match → Identify by sound), without a new request.
  app.get<{ Params: { id: string } }>('/items/:id/identify', async (req): Promise<IdentifyResponse> => {
    requireAdmin(req);
    const reason = await unavailableReason();
    const r = db.get<{ candidates: string }>('SELECT candidates FROM acoustid_results WHERE item_id = ?', req.params.id);
    return { available: !reason, reason, candidates: parseJson<AcoustIdCandidate[]>(r?.candidates, []) };
  });
  app.post<{ Params: { id: string } }>('/items/:id/identify', async (req): Promise<IdentifyResponse> => {
    requireAdmin(req);
    return identifyTrack(req.params.id);
  });
  app.post<{ Params: { id: string }; Body: { candidate: AcoustIdCandidate } }>('/items/:id/identify/apply', async (req) => {
    const a = requireAdmin(req);
    const c = req.body?.candidate;
    if (!c || (!c.recordingMbid && !c.title)) throw badRequest('candidate is required');
    applyIdentification(req.params.id, c);
    logActivity('metadata', `Identified a track by sound as "${c.title ?? c.recordingMbid}"`, { userId: a.user.id, userName: a.user.displayName });
    return getItem(a.user, req.params.id);
  });

  /* -------------------------- admin settings -------------------------- */
  app.get('/admin/music', async (req): Promise<MusicSettingsResponse> => {
    requireAdmin(req);
    return musicSettingsState();
  });
  app.put<{ Body: Partial<MusicSettings> }>('/admin/music', async (req): Promise<MusicSettingsResponse> => {
    const a = requireAdmin(req);
    updateMusicSettings(req.body ?? {});
    logActivity('settings', 'Music identification settings updated', { userId: a.user.id, userName: a.user.displayName });
    return musicSettingsState();
  });
  app.post('/admin/music/identify-untagged', async (req) => {
    requireAdmin(req);
    if (!isTaskRunning('identify-untagged')) void runTask('identify-untagged').catch(() => undefined);
    return { ok: true };
  });

  /* ---------------------------- ListenBrainz ---------------------------- */
  app.get('/listenbrainz', async (req): Promise<ListenBrainzStatus> => lbStatus(requireUser(req).user.id));
  app.put<{ Body: ListenBrainzUpdate }>('/listenbrainz', async (req): Promise<ListenBrainzStatus> => lbConnect(requireUser(req).user, req.body ?? {}));
  app.delete('/listenbrainz', async (req): Promise<ListenBrainzStatus> => lbDisconnect(requireUser(req).user.id));
  app.post('/listenbrainz/flush', async (req): Promise<ListenBrainzStatus> => {
    const { user } = requireUser(req);
    await flushQueue(user.id);
    return lbStatus(user.id);
  });
  app.get<{ Querystring: { refresh?: string } }>('/listenbrainz/recommendations', async (req): Promise<LbRecommendations> =>
    lbRecommendations(requireUser(req).user, req.query.refresh === '1'));
  app.post<{ Params: { listId: string } }>('/listenbrainz/recommendations/:listId/playlist', async (req) => lbSaveAsPlaylist(requireUser(req).user, req.params.listId));
}
