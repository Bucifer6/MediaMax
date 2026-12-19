import { Link } from 'react-router-dom';
import type { NewReleasesResponse } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useApp } from '../state/app';
import { useAsync } from '../hooks';
import { EmptyState, ErrorState, PageHeader, Skeleton } from './ui';
import { Icon } from './Icon';
import { AlbumRequestButton, releaseTypeLabel } from './MusicBits';
import { formatLocale, t as tr } from '../i18n';
import { releaseDay, updatedWhen } from '../utils/madeForYou';
import '../styles/music.css';

type Release = NewReleasesResponse['releases'][number];

/**
 * New releases (/music/new-releases, from the Made for you card): this week's albums, EPs and singles by the artists
 * the listener plays that the server doesn't have, each with Request (album by release-group MBID, as on the
 * discography page) or its request's status. No Request button when the listener can't request music.
 */
export default function NewReleasesPage() {
  const { user } = useApp();
  const res = useAsync(() => api.music.newReleases(), []);
  const d = res.data;
  const when = updatedWhen(d?.updatedAt, new Date(), formatLocale());
  return (
    <div className="page new-releases-page">
      <PageHeader
        title={tr('music.made.newReleasesToRequest')}
        icon="sparkles"
        subtitle={<>{tr('music.newReleases.subtitle')}{when ? <> · {tr('music.newReleases.updated', { when })}</> : null}</>}
      />
      {res.loading && !d ? (
        <div className="grid grid-square" aria-busy="true">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} h={220} />)}</div>
      ) : !d ? (
        <ErrorState message={res.error ?? ''} onRetry={res.reload} />
      ) : !d.releases.length ? (
        <EmptyState icon="sparkles" title={tr('music.newReleases.emptyTitle')} message={tr('music.newReleases.emptyMessage')} />
      ) : (
        <>
          <div className="grid grid-square">
            {d.releases.map((r) => <ReleaseCard key={r.mbid} r={r} canRequest={d.canRequest} isAdmin={!!user?.isAdmin} />)}
          </div>
          {!d.canRequest && user?.isAdmin && <p className="muted small">{tr('web.artistMusic.addALidarrServer')}</p>}
        </>
      )}
    </div>
  );
}

function ReleaseCard({ r, canRequest, isAdmin }: { r: Release; canRequest: boolean; isAdmin: boolean }) {
  return (
    <div className="missing-card new-release-card">
      <a className="missing-art" href={`https://musicbrainz.org/release-group/${r.mbid}`} target="_blank" rel="noopener noreferrer" aria-label={tr('web.artistMusic.titleOnMusicbrainz', { title: r.title })}>
        <img src={r.coverUrl} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { (e.target as HTMLImageElement).style.visibility = 'hidden'; }} />
        <Icon name="music" size={28} className="missing-fallback" />
      </a>
      <div className="missing-text">
        <strong title={r.title}>{r.title}</strong>
        <Link to={`/item/${r.artistId}`} className="small new-release-artist" title={r.artist}>{r.artist}</Link>
        <span className="muted small">{releaseTypeLabel(r.type)} · {releaseDay(r.date, new Date(), formatLocale())}</span>
      </div>
      {canRequest && <AlbumRequestButton mbid={r.mbid} title={r.title} status={r.request?.status ?? null} isAdmin={isAdmin} />}
    </div>
  );
}
