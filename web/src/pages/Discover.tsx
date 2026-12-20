import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { SourceCatalogs } from '../components/Sources';
import { PluginDiscover, pluginKindsFor, usePluginKinds } from '../components/PluginDiscover';
import { Link, useSearchParams } from 'react-router-dom';
import type { DiscoverResult, DiscoverSlider, MediaRequest } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { arrApi } from '../api/arr';
import { seerrApi } from '../api/seerr';
import { useApp } from '../state/app';
import { useAsync, useDebounced, useInfiniteSentinel } from '../hooks';
import { CardSkeleton } from '../components/Cards';
import { EmptyState, Img, PageHeader } from '../components/ui';
import { Icon } from '../components/Icon';
import { DiscoverCard, keyOf, RequestModal, requestErrorText, useCardActions } from '../components/DiscoverCards';
import { QuotaPills } from './Requests';
import { canManageRequests } from '../utils/requests';
import { t as tr } from '../i18n';
import '../styles/arr.css';
import '../styles/requests.css';
import '../styles/screens-browse.css';

type MediaFilter = 'all' | 'movie' | 'show' | 'music' | 'books' | 'people';
const TAB_LABEL: Record<MediaFilter, string> = { get all() { return tr('web.requests.all'); }, get movie() { return tr('admin.branding.movies'); }, get show() { return tr('web.requests.shows'); }, get music() { return tr('settings.music'); }, get books() { return tr('admin.serverSettings.books'); }, get people() { return tr('web.commandPalette.people'); } };
const PLACEHOLDER: Record<MediaFilter, string> = {
  get all() { return tr('web.discover.searchAll'); }, get movie() { return tr('web.discover.searchMovies'); }, get show() { return tr('web.discover.searchShows'); },
  get music() { return tr('web.discover.searchMusic'); }, get books() { return tr('web.discover.searchBooks'); }, get people() { return tr('web.discover.searchPeople'); },
};
const isArrTab = (t: MediaFilter): t is 'music' | 'books' => t === 'music' || t === 'books';
const HIDE_KEY = 'mm.discover.hideAvailable';
const readHide = () => {
  try {
    return localStorage.getItem(HIDE_KEY) === '1';
  } catch {
    return false;
  }
};

function Slider({ s, render }: { s: DiscoverSlider; render: (r: DiscoverResult) => ReactNode }) {
  const more = !['watchlist', 'recently-added', 'recently-requested'].includes(s.key);
  return (
    <section className="disc-slider">
      <header>
        <h2>{s.title}</h2>
        {more && <Link to={`/discover?list=${encodeURIComponent(s.key)}`} className="btn btn-sm btn-ghost">{tr('row.seeAll')} <Icon name="chevronRight" size={14} /></Link>}
      </header>
      <div className="disc-track">{s.results.map((r) => <div key={keyOf(r)}>{render(r)}</div>)}</div>
    </section>
  );
}

export default function DiscoverPage() {
  const { user, features } = useApp();
  const [params, setParams] = useSearchParams();
  const listKey = params.get('list');
  const [q, setQ] = useState(() => params.get('q') ?? '');
  const [type, setType] = useState<MediaFilter>('all');
  const [hideAvailable, setHideAvailable] = useState(readHide);
  const debounced = useDebounced(q.trim(), 350);
  const [results, setResults] = useState<DiscoverResult[]>([]);
  const [listTitle, setListTitle] = useState('');
  const [page, setPage] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<DiscoverResult | null>(null);
  const reqId = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const manager = canManageRequests(user);
  // Plugins that find songs, films or episodes (a music plugin, a debrid cloud) fill Discover's Music, Movies and TV
  // tabs with things to play straight away, even where requests are off.
  const pluginKinds = usePluginKinds();
  const pluginTabs: MediaFilter[] = [
    ...(pluginKinds.includes('movie') ? (['movie'] as const) : []),
    ...(pluginKinds.includes('episode') ? (['show'] as const) : []),
    ...(pluginKinds.includes('track') ? (['music'] as const) : []),
  ];

  // What this server can request (TMDB, Lidarr, Readarr, 4K) and what this user may request; admins also see whether requests are on.
  const setup = useAsync(async () => {
    const opts = await arrApi.requestOptions().catch(() => null);
    if (!user?.isAdmin) return { ok: true, reason: '', opts };
    const s = await api.admin.settings();
    if (!s.requests?.enabled) return { ok: false, reason: 'off', opts };
    if (!s.tmdbApiKey && !opts?.music && !opts?.books) return { ok: false, reason: 'tmdb', opts };
    return { ok: true, reason: '', opts };
  }, [user?.isAdmin]);
  const opts = setup.data?.opts ?? null;
  const tmdbOn = opts?.tmdb !== false;
  /** Requests can't be used here (off, not set up, not allowed): with plugins, Discover is just their tabs. */
  const requestsBlocked = !features.requests || setup.data?.reason === 'off' || setup.data?.reason === 'tmdb' || !!setup.error
    || (!!opts?.permissions && !opts.movies && !opts.shows && !opts.music && !opts.books);
  const pluginOnly = pluginTabs.length > 0 && requestsBlocked;
  /** Whether a tab has its request grid (TMDB, Lidarr, Readarr) under whatever plugins add. */
  const requestGrid = (t: MediaFilter) => !pluginOnly && (t === 'music' ? !!opts?.music : t === 'books' ? !!opts?.books : tmdbOn);
  const tabs: MediaFilter[] = pluginOnly ? pluginTabs : [
    ...(tmdbOn ? (['all', 'movie', 'show'] as const) : pluginTabs.filter((t) => t !== 'music')),
    ...(opts?.music || pluginTabs.includes('music') ? (['music'] as const) : []),
    ...(opts?.books ? (['books'] as const) : []),
    ...(tmdbOn ? (['people'] as const) : []),
  ];
  const ready = (pluginOnly || (features.requests && !!setup.data?.ok)) && tabs.includes(type);
  /** What plugins add to this tab ([] = nothing). */
  const tabKinds = ready && !listKey ? pluginKindsFor(type, pluginKinds) : [];
  const home = ready && type === 'all' && !debounced && !listKey && requestGrid('all');

  useEffect(() => {
    if ((setup.data || pluginOnly) && tabs.length && !tabs.includes(type)) setType(tabs[0]);
  }, [setup.data, pluginOnly, tabs, type]);
  useEffect(() => {
    try {
      localStorage.setItem(HIDE_KEY, hideAvailable ? '1' : '0');
    } catch {
      /* ignore */
    }
  }, [hideAvailable]);

  const sliders = useAsync(() => (home && tmdbOn ? seerrApi.sliders(hideAvailable) : Promise.resolve([] as DiscoverSlider[])), [home, tmdbOn, hideAvailable]);
  const genres = useAsync(() => (home && tmdbOn ? seerrApi.genres().catch(() => null) : Promise.resolve(null)), [home, tmdbOn]);
  const people = useAsync(() => (ready && type === 'people' && debounced ? seerrApi.people(debounced) : Promise.resolve([])), [ready, type, debounced]);

  const load = useCallback(async (p: number, query: string, t: MediaFilter, list: string | null, hide: boolean) => {
    const id = ++reqId.current;
    setLoading(true);
    if (p === 1) setError(null);
    try {
      const r = list
        ? await seerrApi.list(list, p, hide)
        : isArrTab(t)
          ? query ? await arrApi.discover(t, query) : { results: [], page: 1, totalPages: 1 }
          : await api.discover.search({ q: query || undefined, type: t as 'all' | 'movie' | 'show', page: p, ...(hide ? { hideAvailable: true } : {}) });
      if (id !== reqId.current) return;
      if (list && 'title' in r) setListTitle((r as { title: string }).title);
      setResults((prev) => {
        const base = p === 1 ? [] : prev;
        const seen = new Set(base.map(keyOf));
        return [...base, ...r.results.filter((x) => !seen.has(keyOf(x)))];
      });
      setPage(r.page || p);
      setTotalPages(r.totalPages || 1);
    } catch (e) {
      if (id === reqId.current) setError(requestErrorText(e));
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, []);

  // The request grid: not for People, nor for Music without Lidarr (plugin songs are their own section).
  const gridMode = ready && !home && type !== 'people' && requestGrid(type);
  useEffect(() => {
    if (!gridMode) return;
    setResults([]);
    setPage(0);
    setTotalPages(1);
    void load(1, debounced, type, listKey, hideAvailable);
  }, [debounced, type, gridMode, load, listKey, hideAvailable]);

  const hasMore = gridMode && !error && page > 0 && page < totalPages && page < 50;
  const sentinel = useInfiniteSentinel(() => {
    if (!loading && hasMore) void load(page + 1, debounced, type, listKey, hideAvailable);
  }, hasMore && !loading);

  const update = (r: DiscoverResult, patch: Partial<DiscoverResult>) => {
    setResults((list) => list.map((x) => (keyOf(x) === keyOf(r) ? { ...x, ...patch } : x)));
    sliders.setData((ss) => (ss ?? []).map((s) => ({ ...s, results: s.results.map((x) => (keyOf(x) === keyOf(r) ? { ...x, ...patch } : x)) })));
  };
  const actions = useCardActions(update, setTarget);
  const onDone = (r: DiscoverResult, req: MediaRequest) => {
    update(r, { requestId: req.id, requestStatus: req.status });
    setTarget(null);
  };
  const card = (r: DiscoverResult) => <DiscoverCard r={r} opts={opts} actions={actions} />;

  let blocked: ReactNode = null;
  if (pluginOnly) blocked = null;
  else if (!features.requests || setup.data?.reason === 'off') {
    blocked = <EmptyState icon="compass" title={tr('web.discover.requestsAreTurnedOff')} message={user?.isAdmin ? <>{tr('web.discover.turnThemOnIn')} <Link className="link-strong" to="/admin/settings?tab=requests">{tr('web.discover.adminServerSettingsRequests')}</Link>.</> : tr('web.discover.askYourServerAdmin2')} />;
  } else if (setup.data?.reason === 'tmdb') {
    blocked = <EmptyState icon="alert" title={tr('web.discover.tmdbIsntConfigured')} message={<>{tr('web.discover.discoverUsesTmdbTo')} <Link className="link-strong" to="/admin/settings">{tr('web.discover.adminServerSettingsGeneral')}</Link>{tr('web.discover.orConnectLidarrReadarr')}</>} />;
  } else if (setup.error) {
    blocked = <EmptyState icon="alert" title={tr('web.discover.couldntCheckRequestSettings')} message={setup.error} />;
  } else if (opts?.permissions && !opts.movies && !opts.shows && !opts.music && !opts.books) {
    blocked = <EmptyState icon="lock" title={tr('web.discover.youCantRequestTitles')} message={tr('web.discover.askYourServerAdmin')} />;
  }

  const heading = listKey ? listTitle || tr('nav.discover') : tabKinds.length && (debounced || isArrTab(type)) ? (debounced && requestGrid(type) ? tr('web.discover.toRequest') : null)
    : debounced ? <>{tr('web.discover.resultsForDebounced', { debounced })}</> : isArrTab(type) || type === 'people' ? null : tr('web.discover.trendingThisWeek');
  const setTypeTab = (t: MediaFilter) => {
    setType(t);
    if (listKey) setParams({}, { replace: true });
  };

  return (
    <div className="page discover-page">
      <PageHeader
        title={tr('nav.discover')}
        subtitle={tr('web.discover.findSomethingNewAnd')}
        actions={<Link to="/requests" className="btn"><Icon name="inbox" size={16} /> {manager ? tr('admin.branding.requests') : tr('web.requests.myRequests')}</Link>}
      />
      <SourceCatalogs />

      {blocked ?? (
        <>
          {!manager && !pluginOnly && <QuotaPills quotas={opts?.quotas} />}
          <div className="discover-controls">
            <div className="search-field discover-search" role="search">
              <Icon name="search" size={20} />
              <input
                ref={input}
                type="search"
                className="search-field-input"
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  if (listKey) setParams({}, { replace: true });
                }}
                placeholder={tabKinds.length && !requestGrid(type) ? tr(type === 'music' ? 'web.discover.searchSongs' : 'web.discover.searchToPlay') : PLACEHOLDER[type]}
                aria-label={tr('web.discover.searchTitlesToRequest')}
                onKeyDown={(e) => e.key === 'Escape' && setQ('')}
              />
              {q && (
                <button className="btn-icon btn-icon-sm" onClick={() => { setQ(''); input.current?.focus(); }} aria-label={tr('web.discover.clearSearch')}>
                  <Icon name="x" size={16} />
                </button>
              )}
            </div>
            {tabs.length > 1 && (
              <div className="segmented" role="radiogroup" aria-label={tr('web.discover.mediaType')}>
                {tabs.map((t) => (
                  <button key={t} role="radio" aria-checked={type === t && !listKey} className={type === t && !listKey ? 'active' : ''} onClick={() => setTypeTab(t)}>{TAB_LABEL[t]}</button>
                ))}
              </div>
            )}
            {!isArrTab(type) && type !== 'people' && requestGrid(type) && (
              <label className="check-inline"><input type="checkbox" checked={hideAvailable} onChange={(e) => setHideAvailable(e.target.checked)} /> {tr('web.discover.hideWhatsInThe')}</label>
            )}
          </div>

          {tabKinds.length > 0 && <PluginDiscover key={type} kinds={tabKinds} query={debounced} standalone={!requestGrid(type)} />}
          {listKey && <p style={{ marginTop: -12 }}><button className="btn btn-sm btn-ghost" onClick={() => setParams({})}><Icon name="arrowLeft" size={14} /> {tr('web.discover.backToDiscover')}</button></p>}
          {heading && !home && <h2 className="section-title">{heading}</h2>}

          {setup.loading && !setup.data && !pluginOnly ? (
            <div className="grid grid-poster">{Array.from({ length: 12 }).map((_, i) => <CardSkeleton key={i} />)}</div>
          ) : home ? (
            <>
              {sliders.loading && !sliders.data ? (
                <div className="disc-track">{Array.from({ length: 8 }).map((_, i) => <CardSkeleton key={i} />)}</div>
              ) : sliders.error ? (
                <EmptyState icon="alert" title={tr('web.discover.discoverIsntAvailable')} message={sliders.error} action={<button className="btn" onClick={sliders.reload}><Icon name="refresh" size={16} /> {tr('web.discover.tryAgain')}</button>} />
              ) : (
                (sliders.data ?? []).map((s) => <Slider key={s.key} s={s} render={card} />)
              )}
              {genres.data && (
                <>
                  <h2 className="section-title">{tr('web.discover.movieGenres')}</h2>
                  <div className="disc-genres">{genres.data.movie.map((g) => <Link key={g.id} className="chip" to={`/discover?list=movie-genre-${g.id}`}>{g.name}</Link>)}</div>
                  <h2 className="section-title">{tr('web.discover.showGenres')}</h2>
                  <div className="disc-genres">{genres.data.show.map((g) => <Link key={g.id} className="chip" to={`/discover?list=show-genre-${g.id}`}>{g.name}</Link>)}</div>
                </>
              )}
            </>
          ) : type === 'people' ? (
            !debounced ? <EmptyState icon="users" title={tr('web.discover.findPeople')} message={tr('web.discover.searchForAnActor')} />
              : people.loading && !people.data ? <div className="grid grid-poster">{Array.from({ length: 6 }).map((_, i) => <CardSkeleton key={i} />)}</div>
                : !(people.data ?? []).length ? <EmptyState icon="search" title={tr('web.discover.nobodyFoundForDebounced', { debounced })} />
                  : (
                    <div className="grid grid-poster">
                      {(people.data ?? []).map((p) => (
                        <Link key={p.id} to={`/discover/person/${p.id}`} className="card card-poster" style={{ width: '100%' }}>
                          <div className="card-art"><Img src={p.profileUrl} width={260} alt={p.name} fallback={<div className="card-fallback"><Icon name="user" size={28} /><span>{p.name}</span></div>} /></div>
                          <div className="card-meta"><div className="card-title">{p.name}</div><div className="card-sub">{p.knownFor ?? ' '}</div></div>
                        </Link>
                      ))}
                    </div>
                  )
          ) : !requestGrid(type) || (tabKinds.length && isArrTab(type) && !debounced) ? null : isArrTab(type) && !debounced ? (
            <EmptyState icon={type === 'music' ? 'music' : 'book'} title={type === 'music' ? tr('web.discover.findMusicToRequest') : tr('web.discover.findBooksToRequest')} message={type === 'music' ? tr('web.discover.searchForAnArtist') : tr('web.discover.searchForABook')} />
          ) : error && !results.length ? (
            <EmptyState icon="alert" title={tr('web.discover.discoverIsntAvailable')} message={error} action={<button className="btn" onClick={() => void load(1, debounced, type, listKey, hideAvailable)}><Icon name="refresh" size={16} /> {tr('web.discover.tryAgain')}</button>} />
          ) : !loading && page > 0 && !results.length ? (
            <EmptyState icon="search" title={debounced ? tr('web.discover.nothingFoundFor', { debounced }) : tr('web.discover.nothingHereRightNow')} message={isArrTab(type) ? tr('web.discover.tryADifferentSpelling') : tr('web.discover.tryADifferentTitle')} />
          ) : (
            <>
              <div className="grid grid-poster discover-grid">
                {results.map((r) => <div key={keyOf(r)} style={{ minWidth: 0 }}>{card(r)}</div>)}
                {loading && Array.from({ length: results.length ? 6 : 12 }).map((_, i) => <CardSkeleton key={`s${i}`} />)}
              </div>
              {error && results.length > 0 && <p className="form-error" style={{ marginTop: 16 }}>{error}</p>}
              <div ref={sentinel} className="sentinel" />
            </>
          )}
        </>
      )}
      <RequestModal target={target} opts={opts} onClose={() => setTarget(null)} onDone={onDone} />
    </div>
  );
}
