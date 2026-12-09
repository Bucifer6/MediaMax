import type { Item, ItemQuality, PosterBadges as PosterBadgePrefs, PosterRatingSource } from '@mediamax/shared';
import { t as tr } from '../i18n';

/** One rating as a poster badge shows it. */
export interface RatingEntry {
  source: PosterRatingSource;
  /** What the badge prints: "7.4", "88%", "3.6". */
  text: string;
  /** Spoken / tooltip form: "IMDb 7.4/10". */
  label: string;
  /** Rotten Tomatoes fresh vs rotten, Metacritic green / yellow / red. */
  tone?: 'good' | 'mixed' | 'bad';
}

const NAMES: Record<PosterRatingSource, string> = {
  imdb: 'IMDb', tmdb: 'TMDB', rottenTomatoes: 'Rotten Tomatoes', audience: 'Rotten Tomatoes audience', metacritic: 'Metacritic',
  trakt: 'Trakt', letterboxd: 'Letterboxd', mal: 'MyAnimeList', community: '',
};

const one = (v: number) => (Math.round(v * 10) / 10).toFixed(1);
const pct = (v: number) => `${Math.round(v)}%`;

/** The ratings a poster shows, in the profile's order, leaving out sources the title has no rating from. Pure. */
export function ratingEntries(item: Pick<Item, 'ratings' | 'communityRating'>, sources: readonly PosterRatingSource[]): RatingEntry[] {
  const r = item.ratings ?? {};
  const out: RatingEntry[] = [];
  for (const source of sources.slice(0, 3)) {
    const v = source === 'community' ? item.communityRating : (r as Record<string, number | undefined>)[source];
    if (v == null || !Number.isFinite(v) || v <= 0) continue;
    const name = source === 'community' ? tr('web.posterBadges.rating') : NAMES[source];
    switch (source) {
      case 'imdb':
      case 'tmdb':
      case 'mal':
      case 'community':
        out.push({ source, text: one(v), label: `${name} ${one(v)}/10` });
        break;
      case 'letterboxd':
        out.push({ source, text: one(v), label: `${name} ${one(v)}/5` });
        break;
      case 'metacritic':
        out.push({ source, text: String(Math.round(v)), label: `${name} ${Math.round(v)}/100`, tone: v >= 61 ? 'good' : v >= 40 ? 'mixed' : 'bad' });
        break;
      default:
        out.push({ source, text: pct(v), label: `${name} ${pct(v)}`, tone: v >= 60 ? 'good' : 'bad' });
    }
  }
  return out;
}

/** The quality chips a poster shows ("4K", "DV", "ATMOS"). Pure. */
export function qualityChips(q: ItemQuality | null | undefined): { text: string; label: string }[] {
  if (!q) return [];
  const out: { text: string; label: string }[] = [];
  if (q.res) out.push({ text: q.res, label: q.res === '4K' ? tr('web.ui.ultraHd4k') : q.res });
  if (q.hdr === 'dv') out.push({ text: tr('web.ui.dv'), label: tr('settings.deviceCaps.dolbyVision') });
  else if (q.hdr === 'hdr') out.push({ text: 'HDR', label: tr('web.ui.highDynamicRange') });
  if (q.atmos) out.push({ text: tr('web.ui.atmos'), label: tr('web.ui.dolbyAtmos') });
  return out;
}

/** The source's mark: a small drawn logo-like glyph (not the brands' artwork). */
function Mark({ e }: { e: RatingEntry }) {
  switch (e.source) {
    case 'imdb':
      return <span className="rb-mark rb-imdb">IMDb</span>;
    case 'tmdb':
      return <span className="rb-mark rb-tmdb">TMDB</span>;
    case 'mal':
      return <span className="rb-mark rb-mal">MAL</span>;
    case 'metacritic':
      return <span className={`rb-mark rb-meta rb-${e.tone}`}>M</span>;
    case 'rottenTomatoes':
      return (
        <svg className="rb-glyph" viewBox="0 0 16 16" aria-hidden>
          {e.tone === 'good'
            ? <><circle cx="8" cy="9" r="6.2" fill="#FA320A" /><path d="M5.5 3.2c1 .2 1.8.7 2.5 1.4.6-.9 1.6-1.4 2.6-1.4-.4.8-1 1.4-1.8 1.8l-1.6.4z" fill="#00912D" /></>
            : <path d="M8 1.5l1.4 3 3.2-1.2-1 3.2 3 1.5-3 1.4 1 3.3-3.2-1.2L8 14.5l-1.4-3-3.2 1.2 1-3.3-3-1.4 3-1.5-1-3.2 3.2 1.2z" fill="#0AC855" />}
        </svg>
      );
    case 'audience':
      return (
        <svg className="rb-glyph" viewBox="0 0 16 16" aria-hidden>
          <path d="M3 6h10l-1.4 8.5H4.4z" fill={e.tone === 'good' ? '#FA320A' : '#0AC855'} />
          <path d="M5.2 6.2V14M8 6.2V14m2.8-7.8V14" stroke="#fff" strokeWidth="0.9" />
          <circle cx="5" cy="4.6" r="1.8" fill="#FFE8A3" /><circle cx="8" cy="3.8" r="2" fill="#FFF3C9" /><circle cx="11" cy="4.6" r="1.8" fill="#FFE8A3" />
        </svg>
      );
    case 'trakt':
      return (
        <svg className="rb-glyph" viewBox="0 0 16 16" aria-hidden>
          <circle cx="8" cy="8" r="7" fill="#ED1C24" /><circle cx="8" cy="8" r="4.2" fill="none" stroke="#fff" strokeWidth="1.4" />
        </svg>
      );
    case 'letterboxd':
      return (
        <svg className="rb-glyph rb-wide" viewBox="0 0 22 10" aria-hidden>
          <circle cx="4" cy="5" r="3.6" fill="#FF8000" /><circle cx="11" cy="5" r="3.6" fill="#00E054" /><circle cx="18" cy="5" r="3.6" fill="#40BCF4" />
        </svg>
      );
    default:
      return (
        <svg className="rb-glyph" viewBox="0 0 16 16" aria-hidden>
          <path d="M8 1.2l2 4.3 4.7.5-3.5 3.2 1 4.6L8 11.5l-4.2 2.3 1-4.6L1.3 6l4.7-.5z" fill="#F5C518" />
        </svg>
      );
  }
}

/**
 * The badges a profile chose for posters (Settings → Display → Poster badges): quality and NEW at the top, ratings
 * in a strip along the bottom. Renders nothing without the setting.
 */
export function PosterOverlay({ item, prefs, fresh }: { item: Item; prefs: PosterBadgePrefs | null | undefined; fresh: boolean }) {
  if (!prefs) return null;
  const ratings = prefs.ratings.length ? ratingEntries(item, prefs.ratings) : [];
  const chips = prefs.quality ? qualityChips(item.quality) : [];
  const showNew = prefs.newTag && fresh;
  if (!ratings.length && !chips.length && !showNew) return null;
  return (
    <>
      {(showNew || chips.length > 0) && (
        <div className="poster-badges-top">
          {showNew && <span className="pb-chip pb-new">{tr('web.cards.new')}</span>}
          {chips.map((c) => <span key={c.text} className="pb-chip" title={c.label}>{c.text}</span>)}
        </div>
      )}
      {ratings.length > 0 && (
        <div className="poster-ratings" aria-label={ratings.map((r) => r.label).join(', ')}>
          {ratings.map((r) => (
            <span key={r.source} className="rb" title={r.label}>
              <Mark e={r} />
              <span className="rb-val tabular">{r.text}</span>
            </span>
          ))}
        </div>
      )}
    </>
  );
}
