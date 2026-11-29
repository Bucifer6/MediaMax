/**
 * Entry points for the "help us decide" features: a slim bar on Home and in Search ("Can't decide? Spin" and
 * "Movie Match"), and the Roulette / Shuffle play buttons for movie and TV library pages.
 */
import { Link, useNavigate } from 'react-router-dom';
import type { Library } from '@mediamax/shared';
import { decideApi } from '../../api/decide';
import { useToast } from '../../state/toast';
import { Icon } from '../Icon';
import { filtersToParams, marathonPlayLink } from '../../utils/decide';
import '../../styles/decide.css';
import { t } from '../../i18n';

export function DecideBar({ className = '' }: { className?: string }) {
  return (
    <div className={`decide-bar ${className}`} role="group" aria-label={t('roulette.eyebrow')}>
      <Link to="/roulette" className="chip decide-chip" data-nav><Icon name="shuffle" size={15} /> {t('roulette.title')}</Link>
      <Link to="/match" className="chip decide-chip" data-nav><Icon name="together" size={15} /> {t('nav.movieMatch')}</Link>
    </div>
  );
}

/**
 * The same two entries as quiet ghost buttons for a page header (Home's tools): icon + short label, icon-only on
 * phones (the label stays as the accessible name).
 */
export function DecideLinks() {
  return (
    <>
      <Link to="/roulette" className="btn btn-ghost btn-sm decide-link" title={t('roulette.title')} aria-label={t('roulette.title')} data-nav>
        <Icon name="shuffle" size={14} /> <span className="decide-link-label">{t('decide.short')}</span>
      </Link>
      <Link to="/match" className="btn btn-ghost btn-sm decide-link" title={t('nav.movieMatch')} aria-label={t('nav.movieMatch')} data-nav>
        <Icon name="together" size={14} /> <span className="decide-link-label">{t('nav.movieMatch')}</span>
      </Link>
    </>
  );
}

/** Roulette + Shuffle play (Random marathon) for a movie or TV library, keeping the page's genre filter. */
export function LibraryDecideButtons({ library, genre }: { library: Library | undefined; genre?: string }) {
  const navigate = useNavigate();
  const toast = useToast();
  if (!library || (library.type !== 'movies' && library.type !== 'shows')) return null;
  const kind = library.type === 'shows' ? 'series' : 'movie';
  const filters = { kind, libraryIds: [library.id], genres: genre ? [genre] : [] } as const;
  const shuffle = async () => {
    try {
      const r = await decideApi.startMarathon({ ...filters, genres: [...filters.genres], libraryIds: [...filters.libraryIds], randomEpisode: kind === 'series' });
      if (!r.item) return toast.error(t('decide.nothingToPlay'));
      navigate(marathonPlayLink(r.item.id, r.marathon.id));
    } catch (e) {
      toast.error(e);
    }
  };
  return (
    <div className="row-gap library-decide">
      <Link to={`/roulette?${filtersToParams({ ...filters, libraryIds: [...filters.libraryIds], genres: [...filters.genres] }).toString()}`} className="btn btn-ghost" title={t('roulette.title')}><Icon name="shuffle" size={16} /> {t('nav.roulette')}</Link>
      <button className="btn btn-ghost" onClick={shuffle} title={t('roulette.shufflePlayHint')}><Icon name="play" size={16} /> {t('roulette.shufflePlay')}</button>
    </div>
  );
}
