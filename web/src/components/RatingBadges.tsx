import type { ItemRatings } from '@mediamax/shared';
import { t as tr } from '../i18n';
import '../styles/metadata.css';

/** IMDb / Rotten Tomatoes / Metacritic / TMDB ratings (from OMDb and TMDB) as compact badges. */
export function RatingBadges({ ratings }: { ratings?: ItemRatings | null }) {
  if (!ratings) return null;
  const { imdb, rottenTomatoes: rt, metacritic: mc, tmdb, audience, trakt, letterboxd, mal } = ratings;
  if ([imdb, rt, mc, tmdb, audience, trakt, letterboxd, mal].every((v) => v == null)) return null;
  return (
    <span className="rating-badges">
      {imdb != null && <span className="rating-badge imdb" title={tr('web.ratingBadges.imdbRating')}><span className="rb-src">{tr('web.ratingBadges.imdb')}</span>{imdb.toFixed(1)}</span>}
      {rt != null && <span className={`rating-badge rt ${rt < 60 ? 'rotten' : ''}`} title={tr('web.ratingBadges.rottenTomatoesTomatometer')}><span className="rb-src">{tr('web.ratingBadges.rt')}</span>{rt}%</span>}
      {mc != null && <span className={`rating-badge mc ${mc < 40 ? 'bad' : mc < 61 ? 'mixed' : ''}`} title={tr('web.ratingBadges.metacriticMetascore')}><span className="rb-src">{tr('web.ratingBadges.mc')}</span>{mc}</span>}
      {audience != null && <span className={`rating-badge rt-aud ${audience < 60 ? 'rotten' : ''}`} title={tr('web.ratingBadges.rottenTomatoesAudienceScore')}><span className="rb-src">🍿</span>{audience}%</span>}
      {tmdb != null && imdb == null && <span className="rating-badge tmdb" title={tr('web.ratingBadges.tmdbUserScore')}><span className="rb-src">{tr('web.ratingBadges.tmdb')}</span>{tmdb.toFixed(1)}</span>}
      {trakt != null && <span className="rating-badge trakt" title={tr('web.ratingBadges.traktRating')}><span className="rb-src">Trakt</span>{trakt}%</span>}
      {letterboxd != null && <span className="rating-badge lb" title={tr('web.ratingBadges.letterboxdAverage')}><span className="rb-src">{tr('web.ratingBadges.lb')}</span>{letterboxd.toFixed(1)}</span>}
      {mal != null && <span className="rating-badge mal" title={tr('web.ratingBadges.myanimelistScore')}><span className="rb-src">{tr('web.ratingBadges.mal')}</span>{mal.toFixed(1)}</span>}
    </span>
  );
}
