import type { Item, ItemQuality, PosterBadgeKind, PosterBadges as PosterBadgePrefs, PosterRatingSource } from '@mediamax/shared';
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

/** The order "fill gaps" takes stand-ins from when a chosen rating is missing. */
export const FILL_ORDER: readonly PosterRatingSource[] = ['imdb', 'tmdb', 'trakt', 'letterboxd', 'rottenTomatoes', 'metacritic', 'audience', 'mal', 'community'];

const valueOf = (item: Pick<Item, 'ratings' | 'communityRating'>, source: PosterRatingSource) => {
  const v = source === 'community' ? item.communityRating : (item.ratings as Record<string, number | undefined> | null | undefined)?.[source];
  return v != null && Number.isFinite(v) && v > 0 ? v : null;
};

/**
 * The ratings a poster shows, in the profile's order (at most 4), leaving out sources the title has no rating from —
 * or, with `fillGaps`, standing in the next rating it does have (FILL_ORDER) that isn't shown already. Pure.
 */
export function ratingEntries(item: Pick<Item, 'ratings' | 'communityRating'>, sources: readonly PosterRatingSource[], fillGaps = false): RatingEntry[] {
  const chosen = sources.slice(0, 4);
  const used = new Set<PosterRatingSource>();
  const out: RatingEntry[] = [];
  for (const want of chosen) {
    let source: PosterRatingSource | undefined = valueOf(item, want) != null && !used.has(want) ? want : undefined;
    if (!source && fillGaps) source = FILL_ORDER.find((s) => !used.has(s) && !chosen.includes(s) && valueOf(item, s) != null);
    if (!source) continue;
    used.add(source);
    const v = valueOf(item, source)!;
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

/** One badge as a poster shows it. */
export interface BadgeEntry {
  kind: PosterBadgeKind;
  text: string;
  label: string;
}

/**
 * The badges a poster shows, in the profile's order, at most `max`: only those the title has (NEW only when `fresh`).
 * With both HDR and Dolby Vision chosen, a Dolby Vision title shows DV alone. Pure.
 */
export function badgeEntries(
  item: Pick<Item, 'quality' | 'contentRating'>, kinds: readonly PosterBadgeKind[], fresh: boolean, max = 8,
): BadgeEntry[] {
  const q: ItemQuality | null | undefined = item.quality;
  const out: BadgeEntry[] = [];
  for (const kind of kinds) {
    let e: BadgeEntry | null = null;
    switch (kind) {
      case 'new':
        if (fresh) e = { kind, text: tr('web.cards.new'), label: tr('web.cards.new') };
        break;
      case 'resolution':
        if (q?.res) e = { kind, text: q.res, label: q.res === '4K' ? tr('web.ui.ultraHd4k') : q.res };
        break;
      case 'dolbyVision':
        if (q?.hdr === 'dv') e = { kind, text: tr('web.ui.dv'), label: tr('settings.deviceCaps.dolbyVision') };
        break;
      case 'hdr':
        if (q?.hdr === 'hdr' || (q?.hdr === 'dv' && !kinds.includes('dolbyVision'))) e = { kind, text: 'HDR', label: tr('web.ui.highDynamicRange') };
        break;
      case 'atmos':
        if (q?.atmos) e = { kind, text: tr('web.ui.atmos'), label: tr('web.ui.dolbyAtmos') };
        break;
      case 'videoCodec':
        if (q?.videoCodec) e = { kind, text: q.videoCodec, label: q.videoCodec };
        break;
      case 'audioCodec':
        if (q?.audioCodec) e = { kind, text: q.audioCodec, label: q.audioCodec };
        break;
      case 'channels':
        if (q?.channels) e = { kind, text: q.channels, label: q.channels };
        break;
      case 'certification':
        if (item.contentRating) e = { kind, text: item.contentRating, label: item.contentRating };
        break;
      case 'edition':
        if (q?.edition) e = { kind, text: q.edition, label: q.edition };
        break;
    }
    if (e) out.push(e);
    if (out.length >= max) break;
  }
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

/** The ratings overlay: a bar, a pill per rating, or bare logos and numbers. */
function Ratings({ entries, style }: { entries: RatingEntry[]; style: PosterBadgePrefs['ratingsStyle'] }) {
  return (
    <div className={`poster-ratings pr-${style}`} aria-label={entries.map((r) => r.label).join(', ')}>
      {entries.map((r) => (
        <span key={r.source} className="rb" title={r.label}>
          <Mark e={r} />
          <span className="rb-val tabular">{r.text}</span>
        </span>
      ))}
    </div>
  );
}

function Badges({ entries, right }: { entries: BadgeEntry[]; right: boolean }) {
  return (
    <div className={`pb-row ${right ? 'pb-right' : 'pb-left'}`}>
      {entries.map((b) => <span key={b.kind} className={`pb-chip ${b.kind === 'new' ? 'pb-new' : ''}`} title={b.label}>{b.text}</span>)}
    </div>
  );
}

/**
 * The overlays a profile chose for posters (Settings → Display → Poster overlays): ratings at the top or bottom,
 * badges in a corner, each on its own. Renders nothing without the setting or when the title has none of them.
 */
export function PosterOverlay({ item, prefs, fresh, wide = false }: { item: Item; prefs: PosterBadgePrefs | null | undefined; fresh: boolean; wide?: boolean }) {
  if (!prefs || (wide && !prefs.landscape)) return null;
  const ratings = prefs.ratingsOn ? ratingEntries(item, prefs.ratings, prefs.fillGaps) : [];
  const badges = prefs.badgesOn ? badgeEntries(item, prefs.badges ?? [], fresh, prefs.maxBadges ?? 4) : [];
  if (!ratings.length && !badges.length) return null;
  const pos = prefs.badgePosition ?? 'topLeft';
  const badgesTop = pos.startsWith('top');
  const right = pos.endsWith('Right');
  const ratingsTop = prefs.ratingsPosition === 'top';
  const r = ratings.length > 0 && <Ratings entries={ratings} style={prefs.ratingsStyle ?? 'bar'} />;
  const b = badges.length > 0 && <Badges entries={badges} right={right} />;
  return (
    <div className={`poster-overlay pb-${prefs.badgeSize ?? 'normal'}`}>
      <div className="po-zone po-top">{ratingsTop && r}{badgesTop && b}</div>
      <div className="po-zone po-bottom">{!badgesTop && b}{!ratingsTop && r}</div>
    </div>
  );
}
