import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import '../styles/stats.css';
import type { StatsTopEntry, UserStats } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useApp } from '../state/app';
import { useAsync } from '../hooks';
import { Icon, type IconName } from '../components/Icon';
import { ErrorState, Img, Skeleton } from '../components/ui';
import { BarChart, CountUp, HBars, formatMinutes } from '../components/Charts';
import { pairApi } from '../remote/api';
import { useToast } from '../state/toast';
import { formatLocale, t as tr } from '../i18n';
import { monthNames, weekdayNames } from '../utils/format';

const WrappedStory = lazy(() => import('../wrapped/WrappedStory').then((m) => ({ default: m.WrappedStory })));


function hourLabel(h: number, short = false) {
  const d = new Date(2000, 0, 1, h);
  return d.toLocaleTimeString(formatLocale(), short ? { hour: 'numeric' } : { hour: 'numeric', minute: '2-digit' });
}

function TopList({ title, icon, entries, unit }: { title: string; icon: IconName; entries: StatsTopEntry[]; unit: 'time' | 'plays' }) {
  if (!entries.length) return null;
  const [first, ...rest] = entries;
  const metric = (e: StatsTopEntry) => (unit === 'plays' ? tr('web.cards.playsCount', { count: e.plays }) : formatMinutes(e.minutes));
  const wrap = (e: StatsTopEntry, body: ReactNode, cls: string) =>
    e.itemId ? <Link to={`/item/${e.itemId}`} className={cls}>{body}</Link> : <div className={cls}>{body}</div>;
  return (
    <section className="wr-card wr-top">
      <h2 className="wr-card-title"><Icon name={icon} size={18} /> {title}</h2>
      {wrap(first, (
        <>
          <div className="wr-top-poster">
            <Img src={first.posterUrl} width={240} alt="" fallback={<Icon name={icon} size={32} />} />
            <span className="wr-rank wr-rank-1">1</span>
          </div>
          <div className="wr-top-hero-text">
            <strong>{first.title}</strong>
            {first.subtitle && <span className="muted">{first.subtitle}</span>}
            <span className="wr-top-metric">{metric(first)}</span>
          </div>
        </>
      ), 'wr-top-hero')}
      {rest.length > 0 && (
        <ol className="wr-top-list" start={2}>
          {rest.slice(0, 4).map((e, i) => (
            <li key={`${e.itemId ?? e.title}-${i}`}>
              {wrap(e, (
                <>
                  <span className="wr-rank">{i + 2}</span>
                  <div className="wr-top-thumb"><Img src={e.posterUrl} width={80} alt="" fallback={<Icon name={icon} size={16} />} /></div>
                  <div className="wr-top-text">
                    <strong>{e.title}</strong>
                    {e.subtitle && <span className="muted">{e.subtitle}</span>}
                  </div>
                  <span className="wr-top-metric">{metric(e)}</span>
                </>
              ), 'wr-top-row')}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function BigStat({ value, decimals, unit, label, icon }: { value: number; decimals?: number; unit: string; label: string; icon: IconName }) {
  return (
    <div className="wr-big">
      <span className="wr-big-icon"><Icon name={icon} size={20} /></span>
      <span className="wr-big-value"><CountUp value={value} decimals={decimals} /><small>{unit}</small></span>
      <span className="wr-big-label">{label}</span>
    </div>
  );
}

function peakIndex(values: number[]) {
  const max = Math.max(0, ...values);
  return max > 0 ? values.indexOf(max) : -1;
}

function WrappedBody({ s, name, self }: { s: UserStats; name: string; self: boolean }) {
  const hours = s.totalMinutes / 60;
  const peakMonth = peakIndex(s.minutesByMonth);
  const peakDay = peakIndex(s.minutesByWeekday);
  const peakHour = peakIndex(s.minutesByHour);
  const minorStats: { icon: IconName; label: string; value: string }[] = [
    { icon: 'film', get label() { return tr('admin.branding.movies'); }, value: s.moviesWatched.toLocaleString() },
    { icon: 'shows', get label() { return tr('item.episodes'); }, value: s.episodesWatched.toLocaleString() },
    { icon: 'music', get label() { return tr('admin.overview.tracks'); }, value: s.tracksPlayed.toLocaleString() },
    { icon: 'tv', get label() { return tr('nav.liveTv'); }, value: formatMinutes(s.liveTvMinutes) },
  ];
  const who = self ? tr('admin.users.you') : name;
  return (
    <>
      <div className="wr-bigs">
        <BigStat icon="clock" value={hours} decimals={hours < 10 ? 1 : 0} unit={tr('web.wrapped.hrs')} label={tr('web.wrapped.whoSpentWatchingListening', { who })} />
        <BigStat icon="play" value={s.totalPlays} unit={tr('web.wrapped.playsUnit', { count: s.totalPlays })} label={tr('web.wrapped.thingsPressedPlayOn')} />
        <BigStat icon="zap" value={s.longestStreakDays} unit={tr('web.wrapped.daysUnit', { count: s.longestStreakDays })} label={tr('web.wrapped.longestStreakInA')} />
      </div>

      <div className="wr-minor">
        {minorStats.map((m) => (
          <div key={m.label} className="wr-minor-stat">
            <Icon name={m.icon} size={18} />
            <strong>{m.value}</strong>
            <span>{m.label}</span>
          </div>
        ))}
      </div>

      {s.highlights.length > 0 && (
        <section className="wr-highlights" aria-label={tr('web.wrapped.highlights')}>
          {s.highlights.map((h, i) => (
            <p key={i} className="wr-highlight" style={{ animationDelay: `${i * 90}ms` }}>
              <Icon name="sparkles" size={18} />
              <span>{h}</span>
            </p>
          ))}
        </section>
      )}

      <div className="wr-grid">
        <TopList title={tr('web.wrapped.topShows')} icon="shows" entries={s.topShows} unit="time" />
        <TopList title={tr('web.wrapped.topMovies')} icon="film" entries={s.topMovies} unit="time" />
        <TopList title={tr('web.wrapped.topArtists')} icon="music" entries={s.topArtists} unit="plays" />
        <TopList title={tr('web.wrapped.topChannels')} icon="tv" entries={s.topChannels} unit="time" />
      </div>

      <div className="wr-grid">
        {s.topGenres.length > 0 && (
          <section className="wr-card">
            <h2 className="wr-card-title"><Icon name="layers" size={18} /> {tr('web.wrapped.topGenres')}</h2>
            <HBars rows={s.topGenres.slice(0, 8).map((g) => ({ label: g.genre, value: g.minutes, key: g.genre }))} format={formatMinutes} />
          </section>
        )}
        {s.year != null && s.minutesByMonth.length === 12 && (
          <section className="wr-card">
            <h2 className="wr-card-title"><Icon name="calendar" size={18} /> {tr('web.wrapped.monthByMonth')}</h2>
            {peakMonth >= 0 && <p className="wr-chart-note">{tr(self ? 'web.wrapped.peakMonthSelf' : 'web.wrapped.peakMonthOther', { month: monthNames('long')[peakMonth] })}</p>}
            <BarChart title={tr('web.wrapped.minutesByMonth')} values={s.minutesByMonth} labels={monthNames('long')} axisLabels={monthNames('narrow').map((m) => m.toUpperCase())} format={formatMinutes} />
          </section>
        )}
        {s.minutesByWeekday.length === 7 && (
          <section className="wr-card">
            <h2 className="wr-card-title"><Icon name="calendar" size={18} /> {tr('web.wrapped.favouriteDay')}</h2>
            {peakDay >= 0 && <p className="wr-chart-note">{tr('web.wrapped.peakDay', { day: weekdayNames('long')[peakDay] })}</p>}
            <BarChart title={tr('web.wrapped.minutesByWeekday')} values={s.minutesByWeekday} labels={weekdayNames('long')} axisLabels={weekdayNames('short')} format={formatMinutes} />
          </section>
        )}
        {s.minutesByHour.length === 24 && (
          <section className="wr-card">
            <h2 className="wr-card-title"><Icon name="clock" size={18} /> {tr('web.wrapped.timeOfDay')}</h2>
            {peakHour >= 0 && <p className="wr-chart-note">{tr('web.wrapped.peakTime')} {hourLabel(peakHour)}{peakHour >= 22 || peakHour < 4 ? ` ${tr('web.wrapped.aTrueNightOwl')}` : peakHour < 9 ? ` ${tr('web.wrapped.anEarlyBird')}` : '.'}</p>}
            <BarChart
              title={tr('web.wrapped.minutesByHour')}
              values={s.minutesByHour}
              labels={s.minutesByHour.map((_, h) => hourLabel(h))}
              axisLabels={s.minutesByHour.map((_, h) => (h % 6 === 0 ? hourLabel(h, true) : null))}
              format={formatMinutes}
            />
          </section>
        )}
      </div>
    </>
  );
}

/** "Your Year" page. With `userId` (admin route) it shows that user's stats. */
export default function WrappedPage() {
  const { userId } = useParams();
  const { user, branding } = useApp();
  const [sp, setSp] = useSearchParams();
  const now = new Date().getFullYear();
  const rawYear = sp.get('year');
  const year = rawYear === 'all' ? null : rawYear && /^\d{4}$/.test(rawYear) ? Number(rawYear) : now;
  const setYear = (y: number | null) => setSp({ year: y == null ? 'all' : String(y) }, { replace: true });
  const res = useAsync(
    (signal) => (userId ? api.stats.user(userId, year, signal) : api.stats.me(year, signal)),
    [userId, year],
  );
  const other = useAsync(async () => (userId ? (await api.users.list()).find((u) => u.id === userId) ?? null : null), [userId]);
  const self = !userId || userId === user?.id;
  const name = self ? user?.displayName || user?.username || tr('web.wrapped.you') : other.data?.displayName || other.data?.username || tr('web.wrapped.thisUser');

  const years = Array.from({ length: 6 }, (_, i) => now - i);
  const s = res.data;
  const empty = !!s && s.totalPlays === 0 && s.totalMinutes === 0;
  const period = year == null ? tr('web.wrapped.allTimeLower') : String(year);
  // The animated story (your own Wrapped only): opened from the hero, or straight away with ?story=1.
  const toast = useToast();
  const [story, setStory] = useState<import('@mediamax/shared').WrappedStory | null>(null);
  const [storyBusy, setStoryBusy] = useState(false);
  const openStory = async () => {
    setStoryBusy(true);
    try {
      setStory(await pairApi.wrapped(year));
    } catch (e) {
      toast.error(e);
    } finally {
      setStoryBusy(false);
    }
  };
  const autoStory = sp.get('story') === '1';
  const autoDone = useRef(false);
  const canStory = self && !userId && !!s && !empty;
  useEffect(() => {
    if (autoStory && canStory && !autoDone.current) {
      autoDone.current = true;
      void openStory();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStory, canStory]);

  return (
    <div className={`${userId ? '' : 'page '}wrapped`}>
      <header className="wr-hero">
        <div className="wr-hero-glow" aria-hidden="true" />
        <div className="wr-hero-inner">
          <span className="wr-eyebrow"><Icon name="sparkles" size={14} /> {branding.serverName} {tr('web.wrapped.wrapped')}</span>
          <h1>
            {year == null
              ? <>{self ? tr('web.wrapped.storyYour') : tr('web.wrapped.storyOf', { name })} <em>{tr('web.wrapped.soFar')}</em></>
              : <>{self ? tr('web.wrapped.yearYour') : tr('web.wrapped.yearOf', { name })} <em>{year}</em> {tr('web.wrapped.inReview')}</>}
          </h1>
          {self && !userId && s && !empty && (
            <button className="btn btn-primary btn-lg wr-story-cta" onClick={() => void openStory()} disabled={storyBusy} autoFocus={document.documentElement.classList.contains('tv')}>
              <Icon name="play" size={18} /> {storyBusy ? tr('web.wrapped.loadingYourStory') : tr('web.wrapped.playYourStory')}
            </button>
          )}
          {!self && userId && <p className="wr-sub">{tr('web.wrapped.viewingAsAnAdministrator')} <Link to="/admin/stats">{tr('web.wrapped.backToStatistics')}</Link></p>}
          <div className="wr-years" role="radiogroup" aria-label={tr('web.wrapped.period')}>
            {years.map((y) => (
              <button key={y} role="radio" aria-checked={year === y} className={`wr-year ${year === y ? 'active' : ''}`} onClick={() => setYear(y)}>{y}</button>
            ))}
            <button role="radio" aria-checked={year == null} className={`wr-year ${year == null ? 'active' : ''}`} onClick={() => setYear(null)}>{tr('web.wrapped.allTime')}</button>
          </div>
        </div>
      </header>

      {res.error ? (
        <ErrorState message={res.error} onRetry={res.reload} />
      ) : !s ? (
        <div className="wr-bigs">
          {[0, 1, 2].map((i) => <Skeleton key={i} h={170} r={24} />)}
        </div>
      ) : empty ? (
        <div className="wr-empty">
          <div className="wr-empty-icon"><Icon name="play" size={36} /></div>
          <h2>{tr('web.wrapped.nothingPlayed')} {year == null ? tr('web.wrapped.yet') : tr('web.wrapped.in', { year })}</h2>
          <p className="muted">
            {self
              ? year === now
                ? tr('web.wrapped.yourStoryStartsWith')
                : tr('web.wrapped.theresNoWatchHistory', { period })
              : tr('web.wrapped.hasntPlayedAnythingIn', { name, period })}
          </p>
          {self && <Link to="/" className="btn btn-primary"><Icon name="home" size={16} /> {tr('web.wrapped.findSomethingToWatch')}</Link>}
        </div>
      ) : (
        <div className={`wr-body ${res.loading ? 'is-loading' : ''}`} aria-busy={res.loading}>
          <WrappedBody s={s} name={name} self={self} />
        </div>
      )}
      {story && (
        <Suspense fallback={null}>
          <WrappedStory story={story} brand={branding.serverName} onClose={() => setStory(null)} />
        </Suspense>
      )}
    </div>
  );
}
