import { Link } from 'react-router-dom';
import type { HomeRow, Item, MadeForYouLock, NewReleaseSummary } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useAsync } from '../hooks';
import { Row } from './Row';
import { PosterCard } from './Cards';
import { Icon } from './Icon';
import { Img } from './ui';
import { t } from '../i18n';
import { lockedLines, madeForYouVisible, NEW_RELEASES_PATH } from '../utils/madeForYou';
import '../styles/music.css';

/** New releases: how many new albums / singles by the listener's artists this week; opens the list (with Request). */
export function NewReleasesCard({ summary }: { summary: NewReleaseSummary }) {
  const label = t('music.made.newReleasesCount', { count: summary.count });
  return (
    <Link to={NEW_RELEASES_PATH} className="card card-square mfy-card mfy-new" aria-label={`${t('music.made.newReleasesToRequest')}: ${label}`} data-nav>
      {summary.artUrl ? (
        <div className="card-art">
          <Img src={summary.artUrl} width={260} alt="" fallback={<Icon name="sparkles" size={30} />} />
          <span className="mfy-new-badge tabular">{summary.count}</span>
        </div>
      ) : (
        <div className="card-art mfy-art">
          <Icon name="sparkles" size={30} />
          <span className="mfy-new-count tabular">{summary.count}</span>
        </div>
      )}
      <div className="card-meta">
        <div className="card-title">{t('music.made.newReleasesToRequest')}</div>
        <div className="card-sub" title={label}><span>{label}</span></div>
      </div>
    </Link>
  );
}

/** What unlocks the mixes a listener can't have yet ("Play more music to get Daily Mixes"). */
export function MadeForYouExplainer({ locked }: { locked: readonly MadeForYouLock[] | undefined }) {
  const lines = lockedLines(locked);
  if (!lines.length) return null;
  return (
    <div className="card mfy-card mfy-explainer" role="note">
      <div className="card-art mfy-art">
        <Icon name="music" size={22} />
        <strong className="mfy-explainer-title">{t('music.made.unlockTitle')}</strong>
        <ul>{lines.map((k) => <li key={k}>{t(k)}</li>)}</ul>
      </div>
    </div>
  );
}

/** The New releases card and the explainer, after the playlists (Home row, Music page, Playlists page). */
export function MadeForYouExtras({ newReleases, locked }: { newReleases?: NewReleaseSummary | null; locked?: readonly MadeForYouLock[] }) {
  return (
    <>
      {newReleases ? <NewReleasesCard summary={newReleases} /> : null}
      <MadeForYouExplainer locked={locked} />
    </>
  );
}

/** A Made for you row: Liked Songs and the listener's mixes, then the New releases card and the explainer. */
export function MadeForYouRow({ title, items, newReleases, locked, id }: { title: string; items: Item[]; newReleases?: HomeRow['newReleases']; locked?: readonly MadeForYouLock[]; id?: string }) {
  if (!madeForYouVisible({ items, newReleases, locked })) return null;
  return (
    <Row title={title} id={id} className="home-row-madeforyou">
      {items.map((it) => <PosterCard key={it.id} item={it} shape="square" />)}
      <MadeForYouExtras newReleases={newReleases} locked={locked} />
    </Row>
  );
}

/** The Music library page's Made for you row (nothing while loading, on errors or when there is nothing to show). */
export function MadeForYouSection() {
  const res = useAsync(() => api.music.madeForYou().catch(() => null), []);
  const d = res.data;
  if (!d) return null;
  return <MadeForYouRow title={t('home.row.madeForYou')} items={d.playlists} newReleases={d.newReleases} locked={d.locked} />;
}
