import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { Branding, BrandingAssetKind, FeatureFlags, HomeRowConfig, HomeRowType, Item, StarterLook, Theme, ThemeColors, ThemeSchedule } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useApp } from '../state/app';
import { useToast } from '../state/toast';
import { useAsync } from '../hooks';
import { Badge, Field, Img, Spinner, Switch, Tabs, useConfirm } from '../components/ui';
import { Icon, type IconName } from '../components/Icon';
import { BrandMark } from '../components/BrandLogo';
import { COLOR_KEYS, loadFont, themeStyle } from '../theme/applyTheme';
import { DEFAULT_THEME } from '../theme/defaults';
import { AdminHeader } from './AdminRoutes';
import { configuredRowTitle, t as tr } from '../i18n';
import { monthNames } from '../utils/format';

type Tab = 'looks' | 'theme' | 'assets' | 'text' | 'rows' | 'features' | 'css';

const COLOR_LABELS: Record<keyof ThemeColors, string> = {
  get primary() { return tr('admin.branding.primary'); }, get primaryText() { return tr('admin.branding.textOnPrimary'); }, get background() { return tr('substyle.field.background'); }, get surface() { return tr('admin.branding.surface'); }, get surfaceAlt() { return tr('admin.branding.surfaceAlt'); },
  get text() { return tr('admin.branding.text'); }, get textMuted() { return tr('admin.branding.mutedText'); }, get accent() { return tr('admin.branding.accent'); }, get border() { return tr('admin.branding.border'); }, get success() { return tr('admin.branding.success'); }, get warning() { return tr('admin.branding.warning'); }, get danger() { return tr('admin.branding.danger'); }, get overlay() { return tr('admin.branding.heroOverlay'); },
};

const FONTS: { label: string; family: string; url: string | null }[] = [
  { get label() { return tr('admin.branding.inter'); }, family: "'Inter', system-ui, sans-serif", url: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap' },
  { get label() { return tr('admin.branding.poppins'); }, family: "'Poppins', system-ui, sans-serif", url: 'https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700;800&display=swap' },
  { get label() { return tr('admin.branding.montserrat'); }, family: "'Montserrat', system-ui, sans-serif", url: 'https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;600;700;800&display=swap' },
  { get label() { return tr('admin.branding.outfit'); }, family: "'Outfit', system-ui, sans-serif", url: 'https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700;800&display=swap' },
  { get label() { return tr('admin.branding.dmSans'); }, family: "'DM Sans', system-ui, sans-serif", url: 'https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;700&display=swap' },
  { get label() { return tr('admin.branding.manrope'); }, family: "'Manrope', system-ui, sans-serif", url: 'https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap' },
  { get label() { return tr('admin.branding.plusJakartaSans'); }, family: "'Plus Jakarta Sans', system-ui, sans-serif", url: 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap' },
  { get label() { return tr('admin.branding.spaceGrotesk'); }, family: "'Space Grotesk', system-ui, sans-serif", url: 'https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&display=swap' },
  { get label() { return tr('admin.branding.nunito'); }, family: "'Nunito', system-ui, sans-serif", url: 'https://fonts.googleapis.com/css2?family=Nunito:wght@400;600;700;800&display=swap' },
  { get label() { return tr('admin.branding.roboto'); }, family: "'Roboto', system-ui, sans-serif", url: 'https://fonts.googleapis.com/css2?family=Roboto:wght@400;500;700;900&display=swap' },
  { get label() { return tr('admin.branding.lato'); }, family: "'Lato', system-ui, sans-serif", url: 'https://fonts.googleapis.com/css2?family=Lato:wght@400;700;900&display=swap' },
  { get label() { return tr('admin.branding.playfairDisplay'); }, family: "'Playfair Display', Georgia, serif", url: 'https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;600;700;800&display=swap' },
  { get label() { return tr('admin.branding.systemUi'); }, family: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif", url: null },
];

const ROW_TYPES: { value: HomeRowType; label: string; hint: string }[] = [
  { value: 'hero', get label() { return tr('admin.branding.heroSpotlight'); }, get hint() { return tr('admin.branding.bigFeaturedCarouselAt'); } },
  { value: 'continue', get label() { return tr('admin.branding.continueWatching'); }, get hint() { return tr('admin.branding.inProgressItems'); } },
  { value: 'madeforyou', get label() { return tr('home.row.madeForYou'); }, get hint() { return tr('admin.branding.likedSongsAndMixes'); } },
  { value: 'nextup', get label() { return tr('admin.branding.nextUp'); }, get hint() { return tr('admin.branding.nextEpisodeOfShows'); } },
  { value: 'recent', get label() { return tr('admin.branding.recentlyAdded'); }, get hint() { return tr('admin.branding.acrossAllLibraries'); } },
  { value: 'library-recent', get label() { return tr('admin.branding.recentlyAddedInLibrary'); }, get hint() { return tr('admin.branding.pickALibrary'); } },
  { value: 'musicvideos', get label() { return tr('home.row.musicVideos'); }, get hint() { return tr('musicVideos.homeRowHint'); } },
  { value: 'favorites', get label() { return tr('home.row.favorites'); }, get hint() { return tr('admin.branding.theViewersFavourites'); } },
  { value: 'genre', get label() { return tr('admin.branding.genre'); }, get hint() { return tr('admin.branding.pickAGenre'); } },
  { value: 'collection', get label() { return tr('admin.branding.collection'); }, get hint() { return tr('admin.branding.pickACollection'); } },
  { value: 'playlist', get label() { return tr('admin.branding.playlist'); }, get hint() { return tr('admin.branding.pickAPlaylist'); } },
  { value: 'live-now', get label() { return tr('admin.branding.liveNow'); }, get hint() { return tr('admin.branding.channelsWithCurrentProgramme'); } },
  { value: 'favorite-channels', get label() { return tr('admin.branding.favouriteChannels'); }, get hint() { return tr('admin.branding.viewerFavourites'); } },
  { value: 'recordings', get label() { return tr('nav.recordings'); }, get hint() { return tr('admin.branding.latestDvrRecordings'); } },
  { value: 'recommended', get label() { return tr('home.row.recommended'); }, get hint() { return tr('admin.branding.pickedFromTheViewers'); } },
  { value: 'because', get label() { return tr('admin.branding.becauseYouWatched'); }, get hint() { return tr('admin.branding.titlesLikeOneThe'); } },
  { value: 'top10', get label() { return tr('admin.branding.top10ThisWeek'); }, get hint() { return tr('admin.branding.mostPlayedTitlesOn'); } },
  { value: 'trending', get label() { return tr('home.row.trending'); }, get hint() { return tr('admin.branding.recentPlaysAcrossThe'); } },
  { value: 'watchlist', get label() { return tr('nav.myList'); }, get hint() { return tr('admin.branding.theViewersWatchlist'); } },
  { value: 'upcoming', get label() { return tr('home.row.upcoming'); }, get hint() { return tr('admin.branding.nextAiringEpisodesOf'); } },
  { value: 'spotlight', get label() { return tr('admin.branding.randomSpotlight'); }, get hint() { return tr('admin.branding.randomMoviesAndOr'); } },
  { value: 'mdblist', get label() { return tr('admin.branding.mdblistList'); }, get hint() { return tr('admin.branding.theTitlesOfA'); } },
];

const FEATURE_LABELS: { key: keyof FeatureFlags; label: string; hint: string; icon: IconName }[] = [
  { key: 'liveTv', get label() { return tr('nav.liveTv'); }, get hint() { return tr('admin.branding.channelsGuideAndLive'); }, icon: 'tv' },
  { key: 'dvr', get label() { return tr('admin.branding.dvr'); }, get hint() { return tr('admin.branding.recordingAndSeriesRules'); }, icon: 'recordOutline' },
  { key: 'iptvVod', get label() { return tr('admin.branding.iptvVodSeries'); }, get hint() { return tr('admin.branding.showXtreamMovieSeries'); }, icon: 'zap' },
  { key: 'music', get label() { return tr('settings.music'); }, get hint() { return tr('admin.branding.musicLibrariesAndThe'); }, icon: 'music' },
  { key: 'photos', get label() { return tr('admin.branding.photos'); }, get hint() { return tr('admin.branding.photoLibraries'); }, icon: 'image' },
  { key: 'downloads', get label() { return tr('settings.downloads'); }, get hint() { return tr('admin.branding.allowDownloadingOriginals'); }, icon: 'download' },
  { key: 'syncPlay', get label() { return tr('player.together'); }, get hint() { return tr('admin.branding.syncplayRoomsInThe'); }, icon: 'together' },
  { key: 'profilePicker', get label() { return tr('admin.branding.profilePicker'); }, get hint() { return tr('admin.branding.whosWatchingOnThe'); }, icon: 'users' },
  { key: 'linkCodes', get label() { return tr('admin.branding.linkCodes'); }, get hint() { return tr('admin.branding.signInTvsWith'); }, icon: 'link' },
  { key: 'requests', get label() { return tr('admin.branding.requests'); }, get hint() { return tr('admin.branding.discoverTabAskFor'); }, icon: 'compass' },
];

const ASSETS: { kind: BrandingAssetKind; label: string; field: keyof Branding | 'splashLogo'; hint: string; wide?: boolean }[] = [
  { kind: 'logo', get label() { return tr('admin.branding.logo'); }, field: 'logoUrl', get hint() { return tr('admin.branding.squareOrCompactMark'); } },
  { kind: 'logoWide', get label() { return tr('admin.branding.wideLogo'); }, field: 'logoWideUrl', get hint() { return tr('admin.branding.horizontalWordmarkForHeaders'); }, wide: true },
  { kind: 'favicon', get label() { return tr('admin.branding.favicon'); }, field: 'faviconUrl', get hint() { return tr('admin.branding.browserTabIcon64'); } },
  { kind: 'appIcon', get label() { return tr('admin.branding.appIcon'); }, field: 'appIconUrl', get hint() { return tr('admin.branding.homeScreenIconFor'); } },
  { kind: 'loginBackground', get label() { return tr('admin.branding.loginBackground'); }, field: 'loginBackgroundUrl', get hint() { return tr('admin.branding.fullBleedImageBehind'); }, wide: true },
  { kind: 'splashLogo', get label() { return tr('admin.branding.splashLogo'); }, field: 'splashLogo', get hint() { return tr('admin.branding.shownOnTheLoading'); } },
  { kind: 'tvBanner', get label() { return tr('admin.branding.androidTvBanner'); }, field: 'tvBannerUrl', get hint() { return tr('admin.branding.launcherBannerOnAndroid'); }, wide: true },
  { kind: 'topShelf', get label() { return tr('admin.branding.appleTvTopShelf'); }, field: 'topShelfUrl', get hint() { return tr('admin.branding.topShelfArtworkOn'); }, wide: true },
];

/* ---------------- colour helpers ---------------- */
function toHex(c: string): string | null {
  const s = c.trim();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(s)) return ('#' + s.slice(1).split('').map((x) => x + x).join('')).toLowerCase();
  if (/^#[0-9a-f]{8}$/i.test(s)) return s.slice(0, 7).toLowerCase();
  return null;
}
function luminance(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}
function contrast(a: string, b: string): number | null {
  const ha = toHex(a);
  const hb = toHex(b);
  if (!ha || !hb) return null;
  const la = luminance(ha);
  const lb = luminance(hb);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
function ContrastBadge({ fg, bg, label }: { fg: string; bg: string; label: string }) {
  const r = contrast(fg, bg);
  if (r == null) return null;
  const tone = r >= 4.5 ? 'success' : r >= 3 ? 'warning' : 'danger';
  return <Badge tone={tone}>{label} {r.toFixed(1)}:1 {r >= 4.5 ? 'AA' : r >= 3 ? tr('admin.branding.aaLarge') : tr('admin.branding.fail')}</Badge>;
}
const rid = () => Math.random().toString(36).slice(2, 10);

/* ---------------- preview ---------------- */
function BrandPreview({ draft, theme, sample }: { draft: Branding; theme: Theme; sample: Item[] }) {
  useEffect(() => loadFont(theme.fontUrl), [theme.fontUrl]);
  const logo = draft.logoWideUrl ?? draft.logoUrl;
  const hero = sample.find((s) => s.backdropUrl);
  const cards = sample.filter((s) => s.posterUrl).slice(0, 6);
  const rows = draft.homeRows.filter((r) => r.enabled && r.type !== 'hero').slice(0, 3);
  return (
    <div className="bp" style={themeStyle(theme)} data-mode={theme.mode} data-poster-shape={theme.posterShape}>
      <div className="bp-top">
        {logo ? <Img src={logo} className="bp-logo" /> : <span className="bp-brand"><BrandMark size={18} /> {draft.serverName}</span>}
        <span className="bp-nav"><i>{tr('nav.home')}</i><i>{tr('admin.branding.movies')}</i><i>{tr('nav.liveTv')}</i></span>
        <span className="bp-avatar" />
      </div>
      {theme.heroStyle !== 'none' && draft.homeRows.some((r) => r.enabled && r.type === 'hero') && (
        <div className="bp-hero">
          {hero && <Img src={hero.backdropUrl} width={800} className="bp-hero-img" />}
          <div className="bp-hero-shade" />
          <div className="bp-hero-text">
            <strong>{hero?.title ?? tr('admin.branding.featuredTitle')}</strong>
            <span>{hero?.year ?? '2026'} {tr('admin.branding.drama2h4m')}</span>
            <span className="bp-actions"><span className="bp-btn">{tr('admin.branding.play')}</span><span className="bp-btn bp-btn-glass">{tr('hero.moreInfo')}</span></span>
          </div>
          {theme.heroStyle === 'carousel' && <span className="bp-dots"><i className="on" /><i /><i /></span>}
        </div>
      )}
      {(rows.length ? rows : [{ id: 'x', type: 'recent', enabled: true } as HomeRowConfig]).map((r, ri) => (
        <div className="bp-row" key={r.id}>
          <span className="bp-row-title">{r.title ? configuredRowTitle(r.title) : ROW_TYPES.find((t) => t.value === r.type)?.label}</span>
          <div className={`bp-cards bp-${theme.cardSize} ${r.type === 'continue' || r.type === 'live-now' ? 'bp-wide' : ''}`}>
            {Array.from({ length: 6 }).map((_, i) => {
              const s = cards[(i + ri * 2) % Math.max(1, cards.length)];
              return (
                <span key={i} className="bp-card">
                  {s && r.type !== 'continue' && r.type !== 'live-now' ? <Img src={s.posterUrl} width={160} /> : <span className="bp-card-fill" style={{ ['--h' as string]: `${(i * 47 + ri * 90) % 360}` }} />}
                  {r.type === 'continue' && <span className="bp-prog"><i style={{ width: `${30 + i * 10}%` }} /></span>}
                </span>
              );
            })}
          </div>
        </div>
      ))}
      <div className="bp-foot">
        <span className="bp-chip">{tr('admin.branding.tag')}</span>
        <span className="bp-badge-s">{tr('admin.branding.success')}</span>
        <span className="bp-badge-w">{tr('admin.branding.warning')}</span>
        <span className="bp-badge-d">{tr('admin.branding.danger')}</span>
        <span className="bp-muted">{draft.footerText || tr('admin.branding.footerText')}</span>
      </div>
    </div>
  );
}

function LoginPreview({ draft, theme }: { draft: Branding; theme: Theme }) {
  return (
    <div className="bp bp-login" style={themeStyle(theme)} data-mode={theme.mode}>
      {draft.loginBackgroundUrl ? <Img src={draft.loginBackgroundUrl} width={800} className="bp-login-bg" /> : <div className="login-aurora" />}
      <div className="bp-login-card">
        {draft.logoUrl ? <Img src={draft.logoUrl} className="bp-login-logo" /> : <BrandMark size={34} />}
        <strong>{draft.serverName}</strong>
        <small>{draft.tagline}</small>
        {draft.loginMessage && <p>{draft.loginMessage}</p>}
        <span className="bp-input" />
        <span className="bp-input" />
        <span className="bp-btn bp-btn-block">{tr('admin.branding.signIn')}</span>
      </div>
    </div>
  );
}

/* ---------------- theme editor ---------------- */
function ColorField({ k, value, onChange }: { k: keyof ThemeColors; value: string; onChange: (v: string) => void }) {
  const hex = toHex(value);
  return (
    <label className="color-field">
      <span className="color-swatch" style={{ background: value }}>
        <input type="color" value={hex ?? '#000000'} onChange={(e) => onChange(e.target.value)} aria-label={COLOR_LABELS[k]} />
      </span>
      <span className="color-meta">
        <span className="color-name">{COLOR_LABELS[k]}</span>
        <input className="input input-sm mono" value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} aria-label={tr('admin.branding.valueCssColourValue', { value: COLOR_LABELS[k] })} />
      </span>
    </label>
  );
}

function ThemeEditor({ theme, onChange }: { theme: Theme; onChange: (t: Theme) => void }) {
  const set = <K extends keyof Theme>(k: K, v: Theme[K]) => onChange({ ...theme, [k]: v });
  const setColor = (k: keyof ThemeColors, v: string) => onChange({ ...theme, colors: { ...theme.colors, [k]: v } });
  const fontPreset = FONTS.find((f) => f.family === theme.fontFamily);
  const autoText = () => {
    const hex = toHex(theme.colors.primary);
    if (!hex) return;
    setColor('primaryText', luminance(hex) > 0.4 ? '#111111' : '#ffffff');
  };
  return (
    <div className="theme-editor">
      <div className="form-row">
        <Field label={tr('admin.branding.themeName')}><input className="input" value={theme.name} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label={tr('admin.branding.mode')}>
          <div className="segmented">
            <button className={theme.mode === 'dark' ? 'active' : ''} onClick={() => set('mode', 'dark')}>{tr('settings.dark')}</button>
            <button className={theme.mode === 'light' ? 'active' : ''} onClick={() => set('mode', 'light')}>{tr('settings.light')}</button>
          </div>
        </Field>
      </div>
      <div className="contrast-row">
        <ContrastBadge fg={theme.colors.text} bg={theme.colors.background} label={tr('admin.branding.text')} />
        <ContrastBadge fg={theme.colors.textMuted} bg={theme.colors.background} label={tr('player.muted')} />
        <ContrastBadge fg={theme.colors.primaryText} bg={theme.colors.primary} label={tr('admin.branding.button')} />
        <button className="btn btn-ghost btn-sm" onClick={autoText}><Icon name="sparkles" size={14} /> {tr('admin.branding.autoButtonText')}</button>
      </div>
      <div className="color-grid">
        {COLOR_KEYS.map((k) => <ColorField key={k} k={k} value={theme.colors[k] ?? DEFAULT_THEME.colors[k]} onChange={(v) => setColor(k, v)} />)}
      </div>
      <Field label={tr('admin.branding.cornerRadiusPx', { radius: theme.radius })}>
        <input type="range" className="range" min={0} max={28} value={theme.radius} onChange={(e) => set('radius', Number(e.target.value))} />
      </Field>
      <div className="form-row">
        <Field label={tr('substyle.field.font')}>
          <select className="select" value={fontPreset?.label ?? 'custom'} onChange={(e) => {
            const f = FONTS.find((x) => x.label === e.target.value);
            if (f) onChange({ ...theme, fontFamily: f.family, fontUrl: f.url });
          }}>
            {FONTS.map((f) => <option key={f.label} value={f.label}>{f.label}</option>)}
            <option value="custom">{tr('admin.branding.custom')}</option>
          </select>
        </Field>
        <Field label={tr('admin.branding.cssFontFamily')}><input className="input mono" value={theme.fontFamily} onChange={(e) => set('fontFamily', e.target.value)} /></Field>
      </div>
      <Field label={tr('admin.branding.fontStylesheetUrl')} hint={tr('admin.branding.anyGoogleFontsOr')}>
        <input className="input mono" value={theme.fontUrl ?? ''} onChange={(e) => set('fontUrl', e.target.value || null)} placeholder="https://fonts.googleapis.com/css2?family=…" />
      </Field>
      <div className="form-row form-row-3">
        <Field label={tr('admin.branding.posterShape')}>
          <div className="segmented">
            {(['rounded', 'square', 'pill'] as const).map((s) => <button key={s} className={theme.posterShape === s ? 'active' : ''} onClick={() => set('posterShape', s)}>{s}</button>)}
          </div>
        </Field>
        <Field label={tr('admin.branding.cardSize')}>
          <div className="segmented">
            {(['small', 'medium', 'large'] as const).map((s) => <button key={s} className={theme.cardSize === s ? 'active' : ''} onClick={() => set('cardSize', s)}>{s}</button>)}
          </div>
        </Field>
        <Field label={tr('admin.branding.heroStyle')}>
          <div className="segmented">
            {(['carousel', 'static', 'none'] as const).map((s) => <button key={s} className={theme.heroStyle === s ? 'active' : ''} onClick={() => set('heroStyle', s)}>{s}</button>)}
          </div>
        </Field>
      </div>
    </div>
  );
}

/* ---------------- seasonal themes ---------------- */
const pad2 = (n: number) => String(n).padStart(2, '0');

function MonthDay({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const [m, d] = value.split('-').map(Number) as [number, number];
  return (
    <span className="ts-date">
      <select className="select" value={d} onChange={(e) => onChange(`${pad2(m)}-${pad2(Number(e.target.value))}`)} aria-label={tr('admin.branding.labelDay', { label })}>
        {Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
      </select>
      <select className="select" value={m} onChange={(e) => onChange(`${pad2(Number(e.target.value))}-${pad2(d)}`)} aria-label={tr('admin.branding.labelMonth', { label })}>
        {monthNames('long').map((n, i) => <option key={i} value={i + 1}>{n}</option>)}
      </select>
    </span>
  );
}

/** Date windows that swap the default theme every year (Halloween, Christmas…). Resolved by the server for every client. */
function ThemeSchedules({ schedules, themes, activeId, onChange }: { schedules: ThemeSchedule[]; themes: Theme[]; activeId: string | null; onChange: (s: ThemeSchedule[]) => void }) {
  const update = (i: number, p: Partial<ThemeSchedule>) => onChange(schedules.map((s, j) => (j === i ? { ...s, ...p } : s)));
  const add = (preset?: Partial<ThemeSchedule>) => onChange([...schedules, { id: rid(), name: tr('admin.branding.seasonalTheme'), enabled: true, start: '12-01', end: '01-06', themeId: themes.find((t) => t.id === 'festive')?.id ?? themes[0]?.id ?? '', ...preset }]);
  return (
    <div className="theme-schedules">
      <h3>{tr('admin.branding.seasonalThemes')}</h3>
      <p className="muted small">{tr('admin.branding.replaceTheDefaultTheme')}</p>
      {schedules.map((s, i) => (
        <div key={s.id} className={`ts-row ${s.enabled ? '' : 'dim'}`}>
          <input className="input" value={s.name} onChange={(e) => update(i, { name: e.target.value })} aria-label={tr('settings.profiles.name')} placeholder={tr('settings.profiles.name')} />
          <MonthDay label={tr('admin.branding.from')} value={s.start} onChange={(start) => update(i, { start })} />
          <span className="muted">{tr('admin.branding.to2')}</span>
          <MonthDay label={tr('admin.branding.to')} value={s.end} onChange={(end) => update(i, { end })} />
          <select className="select" value={s.themeId} onChange={(e) => update(i, { themeId: e.target.value })} aria-label={tr('settings.theme')}>
            {themes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          {s.id === activeId && <Badge tone="accent">{tr('admin.branding.activeNow')}</Badge>}
          <input type="checkbox" className="switch" checked={s.enabled} onChange={(e) => update(i, { enabled: e.target.checked })} aria-label={tr('admin.branding.enabled')} />
          <button className="btn-icon" onClick={() => onChange(schedules.filter((_, j) => j !== i))} aria-label={tr('admin.branding.removeSeasonalTheme')}><Icon name="trash" size={16} /></button>
        </div>
      ))}
      <div className="toolbar">
        <button className="btn btn-sm" onClick={() => add()}><Icon name="plus" size={14} /> {tr('admin.branding.addSeasonalTheme')}</button>
        {!schedules.some((s) => s.name === 'Christmas') && themes.some((t) => t.id === 'festive') && (
          <button className="btn btn-sm btn-ghost" onClick={() => add({ name: tr('admin.branding.christmas'), start: '12-01', end: '01-06', themeId: 'festive' })}>{tr('admin.branding.christmasFestive')}</button>
        )}
        {!schedules.some((s) => s.name === 'Halloween') && (
          <button className="btn btn-sm btn-ghost" onClick={() => add({ name: tr('admin.branding.halloween2'), start: '10-20', end: '11-01' })}>{tr('admin.branding.halloween')}</button>
        )}
      </div>
    </div>
  );
}

/* ---------------- home row builder ---------------- */
/** Top 10 pins: titles that always lead the row, in this order (viewers who can't see one just skip it). */
function PinnedTitles({ ids, onChange }: { ids: string[]; onChange: (ids: string[]) => void }) {
  const [q, setQ] = useState('');
  const [titles, setTitles] = useState<Record<string, string>>({});
  const results = useAsync(() => (q.trim().length < 2 ? Promise.resolve([] as Item[]) : api.items.search(q.trim(), 10).then((r) => r.items.filter((i) => i.type === 'movie' || i.type === 'show')).catch(() => [] as Item[])), [q]);
  useEffect(() => {
    const missing = ids.filter((id) => !(id in titles));
    if (!missing.length) return;
    void Promise.all(missing.map((id) => api.items.get(id).then((it) => [id, it.title] as const).catch(() => [id, tr('admin.branding.unavailableTitle')] as const)))
      .then((pairs) => setTitles((t) => ({ ...t, ...Object.fromEntries(pairs) })));
  }, [ids, titles]);
  const move = (from: number, to: number) => {
    if (to < 0 || to >= ids.length) return;
    const next = [...ids];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x!);
    onChange(next);
  };
  return (
    <div className="rb-pins">
      <span className="field-label">{tr('admin.branding.pinnedTitles')} <small className="muted">{tr('admin.branding.alwaysFirstInThis')}</small></span>
      {ids.length > 0 && (
        <ol className="rb-pin-list">
          {ids.map((id, i) => (
            <li key={id}>
              <span className="grow">{titles[id] ?? '…'}</span>
              <button className="btn-icon" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={tr('admin.branding.movePinUp')}><Icon name="chevronUp" size={14} /></button>
              <button className="btn-icon" onClick={() => move(i, i + 1)} disabled={i === ids.length - 1} aria-label={tr('admin.branding.movePinDown')}><Icon name="chevronDown" size={14} /></button>
              <button className="btn-icon" onClick={() => onChange(ids.filter((x) => x !== id))} aria-label={tr('admin.branding.unpin')}><Icon name="x" size={14} /></button>
            </li>
          ))}
        </ol>
      )}
      {ids.length < 10 && (
        <div className="rb-pin-search">
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('admin.branding.searchAMovieOr')} aria-label={tr('admin.branding.searchTitlesToPin')} />
          {(results.data ?? []).filter((it) => !ids.includes(it.id)).length > 0 && (
            <ul className="rb-pin-results">
              {(results.data ?? []).filter((it) => !ids.includes(it.id)).map((it) => (
                <li key={it.id}>
                  <button className="btn btn-ghost btn-sm" onClick={() => { setTitles((t) => ({ ...t, [it.id]: it.title })); onChange([...ids, it.id]); setQ(''); }}>
                    <Icon name="plus" size={14} /> {it.title}{it.year ? ` (${it.year})` : ''} <small className="muted">{it.type === 'show' ? tr('hero.show') : tr('roulette.movie')}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function RowBuilder({ rows, onChange }: { rows: HomeRowConfig[]; onChange: (r: HomeRowConfig[]) => void }) {
  const { libraries } = useApp();
  const collections = useAsync(() => api.collections.list().catch(() => [] as Item[]), []);
  const playlists = useAsync(() => api.playlists.list().catch(() => [] as Item[]), []);
  const genres = useAsync(() => api.items.genres().catch(() => [] as string[]), []);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);

  const update = (i: number, patch: Partial<HomeRowConfig>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= rows.length) return;
    const next = [...rows];
    const [r] = next.splice(from, 1);
    next.splice(to, 0, r!);
    onChange(next);
  };

  return (
    <div className="row-builder">
      <p className="muted">{tr('admin.branding.dragToReorderEvery')}</p>
      <ul className="rb-list">
        {rows.map((r, i) => (
          <li
            key={r.id}
            className={`rb-item ${r.enabled ? '' : 'dim'} ${dragIdx === i ? 'dragging' : ''} ${overIdx === i && dragIdx !== i ? 'over' : ''}`}
            draggable
            onDragStart={(e) => { setDragIdx(i); e.dataTransfer.effectAllowed = 'move'; }}
            onDragOver={(e) => { e.preventDefault(); setOverIdx(i); }}
            onDrop={(e) => { e.preventDefault(); if (dragIdx != null) move(dragIdx, i); setDragIdx(null); setOverIdx(null); }}
            onDragEnd={() => { setDragIdx(null); setOverIdx(null); }}
          >
            <span className="rb-handle" title={tr('admin.branding.dragToReorder')}><Icon name="drag" size={18} /></span>
            <div className="rb-fields">
              <div className="rb-line">
                <select className="select" value={r.type} onChange={(e) => update(i, { type: e.target.value as HomeRowType })} aria-label={tr('admin.branding.rowType')}>
                  {ROW_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
                <input className="input" value={r.title ?? ''} onChange={(e) => update(i, { title: e.target.value })} placeholder={ROW_TYPES.find((t) => t.value === r.type)?.label} aria-label={tr('admin.branding.title')} />
                <input className="input input-num" type="number" min={1} max={100} value={r.limit ?? ''} onChange={(e) => update(i, { limit: e.target.value ? Number(e.target.value) : undefined })} placeholder={tr('admin.branding.limit')} aria-label={tr('admin.branding.limit')} />
              </div>
              {r.type === 'library-recent' && (
                <select className="select" value={r.libraryId ?? ''} onChange={(e) => update(i, { libraryId: e.target.value || undefined })}>
                  <option value="">{tr('admin.branding.chooseALibrary')}</option>
                  {libraries.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              )}
              {r.type === 'genre' && (
                <>
                  <input className="input" list={`genres-${r.id}`} value={r.genre ?? ''} onChange={(e) => update(i, { genre: e.target.value || undefined })} placeholder={tr('admin.branding.genreEGComedy')} />
                  <datalist id={`genres-${r.id}`}>{(genres.data ?? []).map((g) => <option key={g} value={g} />)}</datalist>
                  <select className="select" value={r.libraryId ?? ''} onChange={(e) => update(i, { libraryId: e.target.value || undefined })}>
                    <option value="">{tr('admin.branding.anyLibrary')}</option>
                    {libraries.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                  </select>
                </>
              )}
              {r.type === 'mdblist' && (
                <input className="input" value={r.mdblistList ?? ''} placeholder="https://mdblist.com/lists/user/list-name" aria-label={tr('admin.branding.mdblistListUrl')}
                  onChange={(e) => update(i, { mdblistList: e.target.value.trim() || undefined })} />
              )}
              {r.type === 'top10' && <PinnedTitles ids={r.pinnedItemIds ?? []} onChange={(pinnedItemIds) => update(i, { pinnedItemIds: pinnedItemIds.length ? pinnedItemIds : undefined })} />}
              {r.type === 'spotlight' && (
                <div className="rb-spotlight">
                  <div className="rb-chips" role="group" aria-label={tr('nav.libraries')}>
                    {libraries.filter((l) => ['movies', 'shows', 'iptv-movies', 'iptv-shows'].includes(l.type)).map((l) => (
                      <label key={l.id} className="check-inline">
                        <input type="checkbox" checked={!!r.libraryIds?.includes(l.id)}
                          onChange={(e) => update(i, { libraryIds: e.target.checked ? [...(r.libraryIds ?? []), l.id] : (r.libraryIds ?? []).filter((x) => x !== l.id) })} />
                        {l.name}
                      </label>
                    ))}
                    {!r.libraryIds?.length && <small className="muted">{tr('admin.branding.noLibraryTickedAll')}</small>}
                  </div>
                  <div className="rb-line">
                    <select className="select" value={r.itemTypes?.length === 1 ? r.itemTypes[0] : 'both'} aria-label={tr('admin.branding.itemTypes')}
                      onChange={(e) => update(i, { itemTypes: e.target.value === 'both' ? undefined : [e.target.value as 'movie' | 'show'] })}>
                      <option value="both">{tr('admin.branding.moviesAndShows')}</option>
                      <option value="movie">{tr('admin.branding.moviesOnly')}</option>
                      <option value="show">{tr('admin.branding.showsOnly')}</option>
                    </select>
                    <select className="select" value={r.rotation ?? 'load'} aria-label={tr('admin.branding.rotation')} onChange={(e) => update(i, { rotation: e.target.value as 'load' | 'daily' })}>
                      <option value="load">{tr('admin.branding.newPicksEveryVisit')}</option>
                      <option value="daily">{tr('admin.branding.samePicksAllDay')}</option>
                    </select>
                  </div>
                </div>
              )}
              {(r.type === 'collection' || r.type === 'playlist') && (
                <select className="select" value={r.itemId ?? ''} onChange={(e) => update(i, { itemId: e.target.value || undefined })}>
                  <option value="">{r.type === 'collection' ? tr('admin.branding.chooseACollection') : tr('admin.branding.chooseAPlaylist')}</option>
                  {((r.type === 'collection' ? collections.data : playlists.data) ?? []).map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                </select>
              )}
              <small className="muted">{ROW_TYPES.find((t) => t.value === r.type)?.hint}</small>
            </div>
            <div className="rb-actions">
              <input type="checkbox" className="switch" checked={r.enabled} onChange={(e) => update(i, { enabled: e.target.checked })} aria-label={tr('admin.branding.enabled')} />
              <button className="btn-icon" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={tr('admin.branding.moveUp')}><Icon name="chevronUp" size={16} /></button>
              <button className="btn-icon" onClick={() => move(i, i + 1)} disabled={i === rows.length - 1} aria-label={tr('admin.branding.moveDown')}><Icon name="chevronDown" size={16} /></button>
              <button className="btn-icon" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label={tr('admin.branding.removeRow')}><Icon name="trash" size={16} /></button>
            </div>
          </li>
        ))}
      </ul>
      <button className="btn" onClick={() => onChange([...rows, { id: rid(), type: 'recent', enabled: true }])}><Icon name="plus" size={16} /> {tr('admin.branding.addRow')}</button>
    </div>
  );
}

/* ---------------- CSS editor ---------------- */
function CssEditor({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const onKey = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Tab') return;
    e.preventDefault();
    const el = e.currentTarget;
    const s = el.selectionStart;
    const end = el.selectionEnd;
    const next = value.slice(0, s) + '  ' + value.slice(end);
    onChange(next);
    requestAnimationFrame(() => {
      el.selectionStart = el.selectionEnd = s + 2;
    });
  };
  const lines = value.split('\n').length;
  return (
    <div className="css-editor">
      <p className="muted">{tr('admin.branding.injectedIntoEveryWeb')} <code>{'var(--c-primary)'}</code>, <code>{'var(--radius)'}</code>{tr('admin.branding.soYourCssFollows')}</p>
      <div className="code-wrap">
        <div className="code-gutter" aria-hidden>{Array.from({ length: Math.max(lines, 12) }).map((_, i) => <span key={i}>{i + 1}</span>)}</div>
        <textarea ref={ref} className="code-area" value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={onKey} spellCheck={false} placeholder={'/* Example */\n.hero-title { letter-spacing: -0.04em; }\n.card:hover .card-art { transform: scale(1.06); }'} />
      </div>
      <details className="css-snippets">
        <summary>{tr('admin.branding.usefulSelectors')}</summary>
        <code>.rail .topbar .hero .hero-title .row-title .card .card-art .detail .player .login .login-card .miniplayer</code>
      </details>
    </div>
  );
}

/* ---------------- studio ---------------- */
export function BrandingStudio() {
  const app = useApp();
  const toast = useToast();
  const confirm = useConfirm();
  const [draft, setDraft] = useState<Branding>(app.branding);
  const [themeId, setThemeId] = useState(app.branding.defaultThemeId);
  const [tab, setTab] = useState<Tab>('theme');
  const [dirty, setDirty] = useState(false);
  const [dirtyThemes, setDirtyThemes] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [livePreview, setLivePreview] = useState(false);
  const [previewKind, setPreviewKind] = useState<'home' | 'login'>('home');
  const [uploading, setUploading] = useState<BrandingAssetKind | null>(null);
  const sample = useAsync(() => api.items.home().then((h) => h.rows.flatMap((r) => r.items)).catch(() => [] as Item[]), []);

  // Load the freshest branding on mount.
  useEffect(() => {
    api.branding.get().then((b) => { setDraft(b); app.setBranding(b); }).catch(() => {});
    return () => {
      app.setPreviewTheme(null);
      app.setPreviewCss(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Follow remote changes when we have nothing unsaved.
  useEffect(() => {
    if (!dirty && dirtyThemes.size === 0) setDraft(app.branding);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.branding.revision]);

  const theme = useMemo(() => draft.themes.find((t) => t.id === themeId) ?? draft.themes[0] ?? DEFAULT_THEME, [draft.themes, themeId]);

  useEffect(() => {
    if (livePreview) {
      app.setPreviewTheme(theme);
      app.setPreviewCss(draft.customCss);
    } else {
      app.setPreviewTheme(null);
      app.setPreviewCss(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [livePreview, theme, draft.customCss]);

  const patch = (p: Partial<Branding>) => {
    setDraft((d) => ({ ...d, ...p }));
    setDirty(true);
  };
  const editTheme = (t: Theme) => {
    setDraft((d) => ({ ...d, themes: d.themes.map((x) => (x.id === t.id ? t : x)) }));
    setDirtyThemes((s) => new Set(s).add(t.id));
  };
  /** Merge server branding while keeping unsaved edits. */
  const mergeServer = (b: Branding, keepDraft = true) => {
    app.setBranding(b);
    setDraft((d) => {
      if (!keepDraft) return b;
      const themes = b.themes.map((t) => (dirtyThemes.has(t.id) ? d.themes.find((x) => x.id === t.id) ?? t : t));
      return dirty ? { ...d, themes, logoUrl: b.logoUrl, logoWideUrl: b.logoWideUrl, faviconUrl: b.faviconUrl, appIconUrl: b.appIconUrl, loginBackgroundUrl: b.loginBackgroundUrl, tvBannerUrl: b.tvBannerUrl, topShelfUrl: b.topShelfUrl, splash: { ...d.splash, logoUrl: b.splash.logoUrl }, revision: b.revision } : { ...b, themes };
    });
  };

  const save = async () => {
    setSaving(true);
    try {
      let latest: Branding | null = null;
      for (const id of dirtyThemes) {
        const t = draft.themes.find((x) => x.id === id);
        if (t) latest = await api.branding.updateTheme(t);
      }
      if (dirty) {
        latest = await api.branding.update({
          serverName: draft.serverName,
          tagline: draft.tagline,
          loginMessage: draft.loginMessage,
          footerText: draft.footerText,
          supportUrl: draft.supportUrl || null,
          splash: draft.splash,
          baseThemeId: draft.baseThemeId,
          themeSchedules: draft.themeSchedules,
          allowUserThemes: draft.allowUserThemes,
          homeRows: draft.homeRows,
          features: draft.features,
          customCss: draft.customCss,
        });
      }
      if (latest) {
        app.setBranding(latest);
        setDraft(latest);
      }
      setDirty(false);
      setDirtyThemes(new Set());
      setLivePreview(false);
      toast.success(tr('admin.branding.brandingPublishedToEvery'));
    } catch (e) {
      toast.error(e);
    } finally {
      setSaving(false);
    }
  };
  const discard = () => {
    setDraft(app.branding);
    setDirty(false);
    setDirtyThemes(new Set());
  };

  const newTheme = async (base: Theme, name: string) => {
    try {
      const { id: _id, builtIn: _b, ...rest } = base;
      const before = new Set(draft.themes.map((t) => t.id));
      const b = await api.branding.createTheme({ ...rest, name });
      mergeServer(b);
      const created = b.themes.find((t) => !before.has(t.id));
      if (created) setThemeId(created.id);
      toast.success(tr('admin.branding.createdThemeName', { name }));
    } catch (e) {
      toast.error(e);
    }
  };
  const deleteTheme = async (t: Theme) => {
    if (!(await confirm({ title: tr('admin.branding.deleteThemeName', { name: t.name }), get message() { return tr('admin.branding.usersWhoPickedIt'); }, get confirmLabel() { return tr('item.delete'); }, danger: true }))) return;
    try {
      const b = await api.branding.deleteTheme(t.id);
      setDirtyThemes((s) => {
        const n = new Set(s);
        n.delete(t.id);
        return n;
      });
      mergeServer(b);
      setThemeId(b.defaultThemeId);
    } catch (e) {
      toast.error(e);
    }
  };

  const uploadAsset = async (kind: BrandingAssetKind, file: File) => {
    setUploading(kind);
    try {
      mergeServer(await api.branding.uploadAsset(kind, file));
      toast.success(tr('admin.branding.uploaded'));
    } catch (e) {
      toast.error(e);
    } finally {
      setUploading(null);
    }
  };
  const removeAsset = async (kind: BrandingAssetKind) => {
    try {
      mergeServer(await api.branding.deleteAsset(kind));
    } catch (e) {
      toast.error(e);
    }
  };
  const assetUrl = (a: (typeof ASSETS)[number]) => (a.field === 'splashLogo' ? draft.splash.logoUrl : (draft[a.field as keyof Branding] as string | null));

  const unsaved = dirty || dirtyThemes.size > 0;

  return (
    <div className="studio">
      <AdminHeader help="admin-branding"
        title={tr('admin.branding.brandingStudio')}
        subtitle={tr('admin.branding.everythingHereIsServed')}
        actions={
          <>
            <label className="check-inline"><input type="checkbox" checked={livePreview} onChange={(e) => setLivePreview(e.target.checked)} /> {tr('admin.branding.previewOnWholeApp')}</label>
            {unsaved && <button className="btn btn-ghost" onClick={discard}>{tr('admin.branding.discard')}</button>}
            <button className="btn btn-primary" onClick={save} disabled={!unsaved || saving}>{saving ? <Spinner size={18} /> : <><Icon name="upload" size={16} /> {tr('admin.branding.publish')}</>}</button>
          </>
        }
      />
      {unsaved && <div className="unsaved-bar"><Icon name="info" size={16} /> {tr('admin.branding.youHaveUnpublishedChanges')}</div>}
      <div className="studio-layout">
        <div className="studio-editor">
          <Tabs<Tab>
            value={tab}
            onChange={setTab}
            className="studio-tabs"
            tabs={[
              { value: 'looks', label: <><Icon name="sparkles" size={16} /> {tr('admin.branding.starterLooks')}</> },
              { value: 'theme', label: <><Icon name="palette" size={16} /> {tr('settings.theme')}</> },
              { value: 'assets', label: <><Icon name="image" size={16} /> {tr('admin.branding.assets')}</> },
              { value: 'text', label: <><Icon name="type" size={16} /> {tr('admin.branding.text')}</> },
              { value: 'rows', label: <><Icon name="rows" size={16} /> {tr('admin.branding.homeRows')}</> },
              { value: 'features', label: <><Icon name="flag" size={16} /> {tr('admin.branding.features')}</> },
              { value: 'css', label: <><Icon name="code" size={16} /> {tr('admin.branding.customCss')}</> },
            ]}
          />

          {tab === 'looks' && (
            <StarterLooks
              themes={draft.themes}
              current={draft.baseThemeId}
              onApply={async (look) => {
                if (!(await confirm({ title: tr('admin.branding.applyName', { name: look.name }), get message() { return tr('admin.branding.thisSetsTheDefault'); }, get confirmLabel() { return tr('admin.branding.applyLook'); } }))) return;
                try {
                  const b = await api.branding.applyLook(look.id);
                  setDraft(b);
                  app.setBranding(b);
                  setThemeId(look.themeId);
                  setDirty(false);
                  setDirtyThemes(new Set());
                  toast.success(tr('admin.branding.nameAppliedToEvery', { name: look.name }));
                } catch (e) {
                  toast.error(e);
                }
              }}
            />
          )}

          {tab === 'theme' && (
            <div className="studio-panel">
              <div className="preset-list">
                {draft.themes.map((t) => (
                  <div key={t.id} className={`preset ${t.id === themeId ? 'active' : ''}`}>
                    <button className="preset-main" onClick={() => setThemeId(t.id)} style={themeStyle(t)}>
                      <span className="preset-swatches">
                        <i style={{ background: t.colors.background }} />
                        <i style={{ background: t.colors.surface }} />
                        <i style={{ background: t.colors.primary }} />
                        <i style={{ background: t.colors.accent }} />
                      </span>
                      <span className="preset-name">{t.name}{dirtyThemes.has(t.id) ? ' •' : ''}</span>
                      <span className="preset-badges">
                        {t.id === draft.baseThemeId && <Badge tone="primary">{tr('item.default')}</Badge>}
                        {draft.activeThemeScheduleId && t.id === draft.defaultThemeId && t.id !== draft.baseThemeId && <Badge tone="accent">{tr('admin.branding.seasonalNow')}</Badge>}
                        {t.builtIn && <Badge tone="muted">{tr('admin.branding.builtIn')}</Badge>}
                      </span>
                    </button>
                  </div>
                ))}
                <button className="preset preset-add" onClick={() => newTheme(DEFAULT_THEME, tr('admin.branding.newTheme'))}><Icon name="plus" size={18} /> {tr('admin.branding.newTheme')}</button>
              </div>
              <div className="toolbar">
                <button className="btn btn-sm" onClick={() => newTheme(theme, tr('admin.branding.themeCopy', { name: theme.name }))}><Icon name="copy" size={14} /> {tr('admin.branding.duplicate')}</button>
                <button className="btn btn-sm" disabled={draft.baseThemeId === theme.id} onClick={() => patch({ baseThemeId: theme.id })}><Icon name="check" size={14} /> {tr('admin.branding.makeDefault')}</button>
                <button className="btn btn-sm btn-ghost" disabled={!!theme.builtIn} onClick={() => deleteTheme(theme)}><Icon name="trash" size={14} /> {tr('item.delete')}</button>
                <span className="spacer" />
                <Switch checked={draft.allowUserThemes} onChange={(v) => patch({ allowUserThemes: v })} label={tr('admin.branding.letUsersChooseA')} />
              </div>
              {theme.builtIn && <p className="muted small">{tr('admin.branding.builtInPresetsCan')}</p>}
              <ThemeEditor theme={theme} onChange={editTheme} />
              <ThemeSchedules schedules={draft.themeSchedules ?? []} themes={draft.themes} activeId={draft.activeThemeScheduleId ?? null} onChange={(themeSchedules) => patch({ themeSchedules })} />
            </div>
          )}

          {tab === 'assets' && (
            <div className="studio-panel asset-grid">
              {ASSETS.map((a) => {
                const url = assetUrl(a);
                return (
                  <div key={a.kind} className={`asset-card ${a.wide ? 'wide' : ''}`}>
                    <label className="asset-drop"
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) void uploadAsset(a.kind, f); }}
                    >
                      {uploading === a.kind ? <Spinner /> : url ? <Img src={url} /> : <span className="asset-empty"><Icon name="upload" size={24} /> {tr('admin.branding.dropOrClick')}</span>}
                      <input type="file" accept="image/*,.ico,.svg" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadAsset(a.kind, f); e.target.value = ''; }} />
                    </label>
                    <div className="asset-meta">
                      <strong>{a.label}</strong>
                      <small className="muted">{a.hint}</small>
                      {url && <button className="btn btn-ghost btn-sm" onClick={() => removeAsset(a.kind)}><Icon name="trash" size={14} /> {tr('item.remove')}</button>}
                    </div>
                  </div>
                );
              })}
              <div className="asset-card">
                <div className="asset-meta">
                  <strong>{tr('admin.branding.splashBackground')}</strong>
                  <small className="muted">{tr('admin.branding.behindTheSplashLogo')}</small>
                  <label className="color-field">
                    <span className="color-swatch" style={{ background: draft.splash.backgroundColor }}>
                      <input type="color" value={toHex(draft.splash.backgroundColor) ?? '#000000'} onChange={(e) => patch({ splash: { ...draft.splash, backgroundColor: e.target.value } })} />
                    </span>
                    <input className="input input-sm mono" value={draft.splash.backgroundColor} onChange={(e) => patch({ splash: { ...draft.splash, backgroundColor: e.target.value } })} />
                  </label>
                </div>
              </div>
            </div>
          )}

          {tab === 'text' && (
            <div className="studio-panel form-grid">
              <Field label={tr('admin.branding.serverName')}><input className="input" value={draft.serverName} onChange={(e) => patch({ serverName: e.target.value })} /></Field>
              <Field label={tr('admin.branding.tagline')}><input className="input" value={draft.tagline} onChange={(e) => patch({ tagline: e.target.value })} /></Field>
              <Field label={tr('admin.branding.loginMessage')} hint={tr('admin.branding.shownOnTheSign')}><textarea className="textarea" rows={3} value={draft.loginMessage} onChange={(e) => patch({ loginMessage: e.target.value })} /></Field>
              <Field label={tr('admin.branding.footerText')}><input className="input" value={draft.footerText} onChange={(e) => patch({ footerText: e.target.value })} /></Field>
              <Field label={tr('admin.branding.supportUrl')}><input className="input" value={draft.supportUrl ?? ''} onChange={(e) => patch({ supportUrl: e.target.value || null })} placeholder="https://…" /></Field>
            </div>
          )}

          {tab === 'rows' && <div className="studio-panel"><RowBuilder rows={draft.homeRows} onChange={(homeRows) => patch({ homeRows })} /></div>}

          {tab === 'features' && (
            <div className="studio-panel feature-grid">
              {FEATURE_LABELS.map((f) => (
                <label key={f.key} className={`feature-card ${draft.features[f.key] ? 'on' : ''}`}>
                  <span className="feature-icon"><Icon name={f.icon} size={22} /></span>
                  <span className="feature-text"><strong>{f.label}</strong><small>{f.hint}</small></span>
                  <input type="checkbox" className="switch" checked={draft.features[f.key]} onChange={(e) => patch({ features: { ...draft.features, [f.key]: e.target.checked } })} />
                </label>
              ))}
            </div>
          )}

          {tab === 'css' && <div className="studio-panel"><CssEditor value={draft.customCss} onChange={(customCss) => patch({ customCss })} /></div>}
        </div>

        <aside className="studio-preview">
          <div className="preview-head">
            <span className="muted">{tr('admin.branding.livePreview')} {theme.name}</span>
            <div className="segmented">
              <button className={previewKind === 'home' ? 'active' : ''} onClick={() => setPreviewKind('home')}>{tr('nav.home')}</button>
              <button className={previewKind === 'login' ? 'active' : ''} onClick={() => setPreviewKind('login')}>{tr('admin.branding.login')}</button>
            </div>
          </div>
          <div className="preview-frame">
            {previewKind === 'home' ? <BrandPreview draft={draft} theme={theme} sample={sample.data ?? []} /> : <LoginPreview draft={draft} theme={theme} />}
          </div>
        </aside>
      </div>
    </div>
  );
}

/** Starter looks: theme + home rows + features in one click, with a live mini preview. */
function StarterLooks({ themes, current, onApply }: { themes: Theme[]; current: string; onApply: (l: StarterLook) => void }) {
  const looks = useAsync(() => api.branding.looks(), []);
  if (looks.loading && !looks.data) return <div className="studio-panel"><Spinner /></div>;
  return (
    <div className="studio-panel">
      <p className="muted">{tr('admin.branding.pickAStartingPoint')}</p>
      <div className="look-grid">
        {(looks.data ?? []).map((l) => {
          const t = themes.find((x) => x.id === l.themeId);
          if (!t) return null;
          const c = t.colors;
          const posterR = t.posterShape === 'pill' ? 999 : t.posterShape === 'square' ? 2 : Math.min(t.radius, 12);
          const rows = l.homeRows.filter((r) => r.enabled && r.type !== 'hero');
          return (
            <div key={l.id} className={`look-card ${current === l.themeId ? 'current' : ''}`}>
              <div className="look-preview" style={{ background: c.background, color: c.text, fontFamily: t.fontFamily }} aria-hidden="true">
                {l.homeRows.some((r) => r.type === 'hero' && r.enabled) && t.heroStyle !== 'none' && (
                  <div className="look-hero" style={{ background: `linear-gradient(120deg, ${c.surfaceAlt}, ${c.primary}55)`, borderRadius: Math.min(t.radius, 14) }}>
                    <b style={{ background: c.primary, color: c.primaryText, borderRadius: Math.min(t.radius, 10) }}>{tr('common.play')}</b>
                  </div>
                )}
                {rows.slice(0, 2).map((r) => (
                  <div key={r.id} className="look-row">
                    <small style={{ color: c.textMuted }}>{r.title ? configuredRowTitle(r.title) : tr('admin.branding.recentlyAdded')}</small>
                    <div>{Array.from({ length: t.cardSize === 'large' ? 4 : t.cardSize === 'small' ? 7 : 5 }, (_, i) => <i key={i} style={{ background: i % 2 ? c.surfaceAlt : c.surface, borderRadius: posterR, borderColor: c.border }} />)}</div>
                  </div>
                ))}
              </div>
              <div className="look-info">
                <strong>{l.name}</strong>
                <span className="muted small">{l.description}</span>
                <span className="muted small">{tr('admin.branding.themeNameLengthHome', { name: t.name, length: rows.length })}</span>
              </div>
              <button className="btn btn-primary btn-sm" onClick={() => onApply(l)}>{tr('admin.branding.apply')}</button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
