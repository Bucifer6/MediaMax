import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { HeroStyle, Item } from '@mediamax/shared';
import { Icon } from './Icon';
import { Img } from './ui';
import { usePlayItem } from '../player/music';
import { formatDuration } from '../utils/format';
import { isResumable, itemLink } from '../utils/items';
import { TrailerPreview, usePreviewsEnabled } from './Preview';
import { WatchlistButton } from './Cards';
import { useAmbientFrom } from '../theme/ambient';
import { isCalm } from '../theme/fx';
import { t } from '../i18n';

const reducedMotion = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Time each slide stays up before a carousel advances (only for themes that choose the carousel hero). */
const SLIDE_MS = 9000;

/** Delay before a slide's trailer starts playing in the background (only when the viewer enabled previews). */
const PREVIEW_DELAY_MS = 3000;

const COLLAPSE_KEY = 'vibe.hero.collapsed';

function useCollapsed(enabled: boolean): [boolean, (v: boolean) => void] {
  const [collapsed, set] = useState(() => {
    if (!enabled) return false;
    try {
      return localStorage.getItem(COLLAPSE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const update = (v: boolean) => {
    set(v);
    try {
      localStorage.setItem(COLLAPSE_KEY, v ? '1' : '0');
    } catch {
      /* storage blocked */
    }
  };
  return [enabled && collapsed, update];
}

/**
 * The featured hero: quiet and static by default. Backdrop + logo (or title) + one meta line + overview + Play / More
 * info / My List. `style="carousel"` (a theme choice) adds dots and slow auto-advance, paused on hover / focus;
 * trailers play only when the viewer turned previews on. `collapsible` adds a hide button (remembered per device).
 * `slideshow` (the TV Home): the carousel advances in lite mode too (a cross-fade, no movement) but only while it is on
 * screen, and only the slide on show, the next one and the one fading out are in the page (not one 1920 px backdrop
 * per slide), so a TV chip decodes two or three images instead of six.
 */
export function Hero({ items, style = 'static', collapsible = false, eyebrow, slideshow = false }: { items: Item[]; style?: HeroStyle; collapsible?: boolean; eyebrow?: string; slideshow?: boolean }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const play = usePlayItem();
  const list = style === 'carousel' ? items.slice(0, 6) : items.slice(0, 1);
  const previews = usePreviewsEnabled();
  const [armed, setArmed] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [muted, setMuted] = useState(true);
  const [collapsed, setCollapsed] = useCollapsed(collapsible);
  const current = list[Math.min(index, list.length - 1)];
  const ref = useRef<HTMLElement>(null);
  // Slideshow: pause while the hero is scrolled out of view (the viewer is down in the rows).
  const [inView, setInView] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!slideshow || !el || typeof IntersectionObserver !== 'function') return;
    const io = new IntersectionObserver(([e]) => setInView(!!e?.isIntersecting), { threshold: 0.25 });
    io.observe(el);
    return () => io.disconnect();
  }, [slideshow, collapsed]);
  // Slideshow: the slide that is fading out stays in the page until its fade (700 ms) is over.
  const [fading, setFading] = useState(index);
  const [preloadNext, setPreloadNext] = useState(false);
  useEffect(() => {
    if (!slideshow) return;
    const t = window.setTimeout(() => setFading(index), 800);
    return () => window.clearTimeout(t);
  }, [index, slideshow]);
  useEffect(() => {
    if (!slideshow || list.length < 2) return;
    // Defer preloading the next slide so initial TV paint only decodes the active hero image.
    const t = window.setTimeout(() => setPreloadNext(true), 1500);
    return () => window.clearTimeout(t);
  }, [slideshow, list.length]);
  useAmbientFrom(current && !collapsed ? current.backdropUrl ?? current.thumbUrl ?? current.posterUrl : null);

  useEffect(() => {
    setArmed(false);
    setPreviewing(false);
    if (collapsed || !previews || isCalm() || !current || (current.type !== 'movie' && current.type !== 'show')) return;
    const t = window.setTimeout(() => setArmed(true), PREVIEW_DELAY_MS);
    return () => window.clearTimeout(t);
  }, [current?.id, previews, collapsed]);

  useEffect(() => {
    if (style !== 'carousel' || paused || previewing || collapsed || list.length < 2 || !inView) return;
    if (slideshow ? reducedMotion() : isCalm()) return;
    const t = window.setTimeout(() => setIndex((i) => (i + 1) % list.length), SLIDE_MS);
    return () => window.clearTimeout(t);
  }, [index, paused, previewing, list.length, style, collapsed, inView, slideshow]);

  if (!list.length || style === 'none') return null;
  const item = list[Math.min(index, list.length - 1)];

  if (collapsed) {
    return (
      <div className="hero-collapsed">
        <Icon name="sparkles" size={16} />
        <span>{t('hero.featured')}: <strong>{item.title}</strong></span>
        <span className="spacer" />
        <button className="btn btn-sm btn-ghost" onClick={() => setCollapsed(false)}>
          <Icon name="chevronDown" size={14} /> {t('hero.show')}
        </button>
      </div>
    );
  }

  const meta: ReactNode[] = [];
  if (item.year) meta.push(<span key="y">{item.year}</span>);
  if (item.communityRating != null) meta.push(<span key="r" className="hero-rating"><Icon name="starFill" size={13} /> {item.communityRating.toFixed(1)}</span>);
  if (item.durationMs && item.type !== 'show') meta.push(<span key="d">{formatDuration(item.durationMs)}</span>);
  if (item.type === 'show' && item.childCount) meta.push(<span key="s">{t('item.seasonCount', { count: item.childCount })}</span>);
  if (item.genres.length) meta.push(<span key="g">{item.genres.slice(0, 2).join(', ')}</span>);

  return (
    <section
      ref={ref}
      className={`hero ${previewing ? 'hero-previewing' : ''}`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setPaused(false)}
      aria-roledescription={list.length > 1 ? 'carousel' : undefined}
      aria-label={t('hero.featured')}
    >
      <div className="hero-stage">
        {list.map((it, i) => (slideshow && i !== index && i !== fading && (!preloadNext || i !== (index + 1) % list.length) ? null : (
          <div key={it.id} className={`hero-bg ${i === index ? 'active' : ''}`} aria-hidden={i !== index}>
            <Img src={it.backdropUrl ?? it.thumbUrl ?? it.posterUrl} width={slideshow ? 1280 : 1920} />
          </div>
        )))}
        {armed && current && (
          <TrailerPreview
            key={current.id}
            itemId={current.id}
            active={armed}
            muted={muted}
            maxBitrate={8000}
            className="hero-trailer"
            onPlaying={setPreviewing}
            onEnded={() => {
              setArmed(false);
              if (list.length > 1) setIndex((i) => (i + 1) % list.length);
            }}
          />
        )}
      </div>
      <div className="hero-shade" />
      {collapsible && (
        <button className="btn-icon btn-icon-sm hero-collapse" onClick={() => setCollapsed(true)} aria-label={t('hero.hideFeatured')} title={t('hero.hide')}>
          <Icon name="chevronUp" size={16} />
        </button>
      )}
      {previewing && (
        <button className="btn-round hero-mute" onClick={() => setMuted((m) => !m)} aria-label={muted ? t('hero.unmuteTrailer') : t('hero.muteTrailer')} title={muted ? t('player.unmute') : t('player.mute')}>
          <Icon name={muted ? 'mute' : 'volume'} size={20} />
        </button>
      )}
      <div className="hero-content" key={item.id} aria-live={list.length > 1 ? 'polite' : undefined}>
        {eyebrow && <div className="hero-eyebrow">{eyebrow}</div>}
        {item.logoUrl ? (
          <Img src={item.logoUrl} width={600} className="hero-logo" alt={item.title} fallback={<h2 className="hero-title">{item.title}</h2>} />
        ) : (
          <h2 className="hero-title">{item.title}</h2>
        )}
        <div className="hero-meta">
          {meta}
          {item.contentRating && <span className="badge badge-outline">{item.contentRating}</span>}
        </div>
        {item.overview && <p className="hero-overview">{item.overview}</p>}
        <div className="hero-actions">
          <button className="btn btn-play btn-lg hero-play" onClick={() => play(item)} data-nav data-play>
            <Icon name="play" size={20} /> {isResumable(item) ? t('common.resume') : t('common.play')}
          </button>
          <Link className="btn btn-glass btn-lg on-media hero-secondary" to={itemLink(item)} title={t('hero.moreInfo')} data-nav>
            <Icon name="info" size={20} /> <span className="hero-btn-label">{t('hero.moreInfo')}</span>
          </Link>
          {(item.type === 'movie' || item.type === 'show') && <WatchlistButton item={item} variant="hero" />}
        </div>
      </div>
      {list.length > 1 && (
        <div className="hero-dots" role="group" aria-label={t('hero.featuredTitles')}>
          {list.map((it, i) => (
            <button key={it.id} className={`hero-dot ${i === index ? 'active' : ''}`} onClick={() => setIndex(i)} aria-label={t('hero.showTitle', { title: it.title })} aria-current={i === index ? 'true' : undefined} tabIndex={-1} />
          ))}
        </div>
      )}
    </section>
  );
}

export function HeroSkeleton() {
  return (
    <section className="hero hero-skeleton" aria-hidden="true">
      <div className="hero-content">
        <div className="skeleton" style={{ width: 360, height: 56, maxWidth: '80%' }} />
        <div className="skeleton skeleton-line" style={{ width: 240, marginTop: 20 }} />
        <div className="skeleton skeleton-line" style={{ width: 480, maxWidth: '90%', marginTop: 16 }} />
        <div className="skeleton skeleton-line" style={{ width: 420, maxWidth: '85%' }} />
      </div>
    </section>
  );
}
