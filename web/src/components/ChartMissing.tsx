import { useState } from 'react';
import type { RequestStatus } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useApp } from '../state/app';
import { useToast } from '../state/toast';
import { useAsync } from '../hooks';
import { Spinner } from './ui';
import { Icon } from './Icon';
import { AlbumRequestButton } from './MusicBits';
import { t as tr } from '../i18n';
import { chartRequests, chartRowStatus, requestEach, type ChartLocalStatus } from '../utils/madeForYou';
import '../styles/music.css';

/**
 * "Missing from this chart", under a weekly chart playlist's songs (GET /music/charts/:id/missing): the chart's songs
 * the listener can't play, in chart order, each with Request for its album (release group, as on New releases) or the
 * album request's status; Request all asks for every requestable album once, one after another, with the row buttons
 * disabled meanwhile. An album someone already requested (or the library already has) shows as Requested (or
 * Available), not as an error. Best effort: nothing shows while it loads, when nothing is missing, or when the server
 * refuses (404 on someone else's playlist, older servers) or fails.
 */
export function ChartMissing({ playlistId }: { playlistId: string }) {
  const { user } = useApp();
  const toast = useToast();
  const res = useAsync(() => api.music.chartMissing(playlistId), [playlistId]);
  // Requests made here, by release group: rows follow them at once without reloading the list.
  const [local, setLocal] = useState<ChartLocalStatus>({});
  const [requestingAll, setRequestingAll] = useState(false);
  const entries = res.data?.entries ?? [];
  if (!entries.length) return null;
  const isAdmin = !!user?.isAdmin;
  const setStatus = (releaseGroup: string, status: RequestStatus | 'busy' | null) => setLocal((m) => ({ ...m, [releaseGroup]: status }));
  const toRequest = chartRequests(entries, local);
  const requestAll = async () => {
    setRequestingAll(true);
    try {
      await requestEach(
        toRequest,
        async (r) => (await api.requests.create({ mediaType: 'album', externalId: r.releaseGroup, title: r.title })).status,
        setStatus,
        (e) => toast.error(e),
      );
    } finally {
      setRequestingAll(false);
    }
  };
  return (
    <section className="chart-missing" aria-labelledby="chart-missing-h">
      <div className="tp-section-head">
        <h2 className="tp-h2" id="chart-missing-h">{tr('music.made.chartMissing')}</h2>
        {(toRequest.length > 0 || requestingAll) && (
          <button className="btn btn-sm" onClick={() => void requestAll()} disabled={requestingAll} data-nav>
            {requestingAll ? <Spinner size={14} /> : <Icon name={isAdmin ? 'download' : 'plus'} size={14} />} {tr('music.made.requestAll')}
          </button>
        )}
      </div>
      <ol className="tracklist">
        {entries.map((e) => {
          const status = chartRowStatus(e, local);
          const rg = e.releaseGroup;
          return (
            <li key={e.rank} className="track">
              <div className="track-main">
                <span className="track-num">{e.rank}</span>
                <span className="track-art">
                  <Icon name="music" size={14} />
                  {e.coverUrl && <img src={e.coverUrl} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(ev) => { (ev.target as HTMLImageElement).style.visibility = 'hidden'; }} />}
                </span>
                <span className="track-title">
                  <span>{e.title}</span>
                  <small>{e.album ? `${e.artist} · ${e.album}` : e.artist}</small>
                </span>
              </div>
              {rg && (status || e.request.canRequest) ? (
                <AlbumRequestButton mbid={rg} title={e.album || e.title} status={status} isAdmin={isAdmin} onStatus={(s) => setStatus(rg, s)} disabled={requestingAll} />
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
