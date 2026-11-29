import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { CalendarEntry } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useApp } from '../state/app';
import { useAsync } from '../hooks';
import { Row } from '../components/Row';
import { dayLabel, epCode, UpcomingCard } from '../components/Cards';
import { Badge, EmptyState, ErrorState, Img, PageHeader, Skeleton } from '../components/ui';
import { Icon } from '../components/Icon';
import { itemLink, posterFor } from '../utils/items';
import { t as tr } from '../i18n';

const pad = (n: number) => String(n).padStart(2, '0');
/** Local YYYY-MM-DD. */
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
function startOfWeek(d: Date): Date {
  const day = (d.getDay() + 6) % 7; // Monday first
  return addDays(new Date(d.getFullYear(), d.getMonth(), d.getDate()), -day);
}
const weekdayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
const rangeFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

/** Added episodes collapse to one entry per show and day ("3 new episodes"). */
function collapseAdded(entries: CalendarEntry[]): (CalendarEntry & { count: number })[] {
  const map = new Map<string, CalendarEntry & { count: number }>();
  for (const e of entries) {
    const k = e.kind === 'added' ? `a:${e.show.id}:${e.date}` : `u:${e.show.id}:${e.date}:${e.episodeNumber}`;
    const cur = map.get(k);
    if (cur) {
      cur.count++;
      // Keep the earliest episode as the representative.
      if ((e.seasonNumber ?? 0) * 1000 + (e.episodeNumber ?? 0) < (cur.seasonNumber ?? 0) * 1000 + (cur.episodeNumber ?? 0)) Object.assign(cur, { ...e, count: cur.count });
    } else map.set(k, { ...e, count: 1 });
  }
  return [...map.values()];
}

function EntryLine({ e, compact }: { e: CalendarEntry & { count?: number }; compact?: boolean }) {
  const code = epCode(e.seasonNumber, e.episodeNumber);
  return (
    <Link to={itemLink(e.episode ?? e.show)} className={`cal-entry ${e.kind} ${e.following ? 'following' : ''} ${compact ? 'compact' : ''}`} data-nav>
      <span className="cal-poster">
        <Img src={posterFor(e.show)} width={120} alt="" fallback={<Icon name="shows" size={18} />} />
      </span>
      <span className="cal-text">
        <span className="cal-show">{e.show.title}</span>
        <span className="cal-ep">
          {e.kind === 'added' ? <Badge tone="primary">{e.count && e.count > 1 ? tr('web.calendar.new', { count2: e.count }) : tr('web.cards.new')}</Badge> : null}
          {code}
        </span>
        {!(e.count && e.count > 1) && e.title && <span className="cal-eptitle">{e.title}</span>}
        {!compact && e.overview && <span className="cal-overview">{e.overview}</span>}
      </span>
      {e.following && <span className="follow-dot" title={tr('web.calendar.youWatchThisShow')} />}
    </Link>
  );
}

function WeekView({ weekStart, entries, loading }: { weekStart: Date; entries: CalendarEntry[]; loading: boolean }) {
  const today = ymd(new Date());
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const byDay = useMemo(() => {
    const m = new Map<string, (CalendarEntry & { count: number })[]>();
    for (const e of collapseAdded(entries)) {
      if (!m.has(e.date)) m.set(e.date, []);
      m.get(e.date)!.push(e);
    }
    return m;
  }, [entries]);
  return (
    <div className="cal-week" role="list">
      {days.map((d) => {
        const key = ymd(d);
        const list = byDay.get(key) ?? [];
        return (
          <section key={key} className={`cal-day ${key === today ? 'today' : ''} ${list.length ? '' : 'empty'}`} role="listitem" aria-label={dayLabel(key)}>
            <header className="cal-day-head">
              <span className="cal-dow">{weekdayFmt.format(d)}</span>
              <span className="cal-date">{d.getDate()}</span>
              {key === today && <span className="cal-today">{tr('web.calendar.today')}</span>}
            </header>
            <div className="cal-day-body">
              {loading && !list.length ? <Skeleton h={48} /> : list.length ? list.map((e, i) => <EntryLine key={i} e={e} compact />) : <span className="cal-none">—</span>}
            </div>
          </section>
        );
      })}
    </div>
  );
}

export default function CalendarPage() {
  const { user } = useApp();
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()));
  const week = useAsync((signal) => api.discovery.calendar({ from: ymd(weekStart), to: ymd(addDays(weekStart, 6)) }, signal), [weekStart.getTime()]);
  const todayD = new Date();
  const agenda = useAsync((signal) => api.discovery.calendar({ from: ymd(addDays(todayD, -7)), to: ymd(addDays(todayD, 60)) }, signal), []);
  const thisWeek = startOfWeek(new Date()).getTime() === weekStart.getTime();
  const tmdb = (week.data ?? agenda.data)?.tmdbConfigured ?? true;
  const today = ymd(todayD);

  const newThisWeek = useMemo(() => {
    const added = (agenda.data?.entries ?? []).filter((e) => e.kind === 'added');
    const byShow = new Map<string, CalendarEntry & { count: number }>();
    for (const e of added) {
      const cur = byShow.get(e.show.id);
      if (cur) cur.count++;
      else byShow.set(e.show.id, { ...e, count: 1 });
    }
    return [...byShow.values()].sort((a, b) => Number(b.following) - Number(a.following) || b.date.localeCompare(a.date));
  }, [agenda.data]);

  const comingSoon = useMemo(() => {
    const up = (agenda.data?.entries ?? []).filter((e) => e.kind === 'upcoming' && e.date >= today);
    const groups = new Map<string, CalendarEntry[]>();
    for (const e of up) {
      if (!groups.has(e.date)) groups.set(e.date, []);
      groups.get(e.date)!.push(e);
    }
    return [...groups.entries()];
  }, [agenda.data, today]);

  const weekEnd = addDays(weekStart, 6);
  return (
    <div className="page calendar-page">
      <PageHeader
        title={tr('nav.calendar')}
        subtitle={<span className="tabular">{rangeFmt.format(weekStart)} – {rangeFmt.format(weekEnd)}</span>}
        actions={
        <div className="cal-nav" role="group" aria-label={tr('web.calendar.week')}>
          <button className="btn-icon" onClick={() => setWeekStart((w) => addDays(w, -7))} aria-label={tr('web.calendar.previousWeek')}><Icon name="chevronLeft" /></button>
          <button className={`btn btn-sm ${thisWeek ? 'cal-this-week is-current' : 'cal-this-week'}`} aria-pressed={thisWeek} onClick={() => setWeekStart(startOfWeek(new Date()))}>{tr('web.calendar.thisWeek')}</button>
          <button className="btn-icon" onClick={() => setWeekStart((w) => addDays(w, 7))} aria-label={tr('web.calendar.nextWeek')}><Icon name="chevronRight" /></button>
        </div>
        }
      />

      {!tmdb && (
        <div className="cal-notice">
          <Icon name="info" size={20} />
          <div>
            <strong>{tr('web.calendar.upcomingEpisodesNeedTv')}</strong>
            <p className="muted">
              {tr('web.calendar.theCalendarCanShow')}
              {user?.isAdmin ? <> {tr('web.calendar.addATmdbApi')} <Link to="/admin/settings">{tr('admin.serverSettings.serverSettings')}</Link>.</> : ` ${tr('web.calendar.askYourServerAdmin')}`}
            </p>
          </div>
        </div>
      )}

      {week.error && !week.data ? <ErrorState message={week.error} onRetry={week.reload} /> : <WeekView weekStart={weekStart} entries={week.data?.entries ?? []} loading={week.loading} />}

      {newThisWeek.length > 0 && (
        <Row title={tr('web.calendar.newEpisodesThisWeek')} className="row-wide cal-new">
          {newThisWeek.map((e) => (
            <UpcomingCard key={e.show.id} entry={{ ...e, title: e.count > 1 ? tr('web.calendar.newEpisodes', { count2: e.count }) : e.title }} />
          ))}
        </Row>
      )}

      <section className="cal-agenda">
        <h2 className="section-title">{tr('home.row.upcoming')}</h2>
        {agenda.loading && !agenda.data ? (
          <Skeleton h={120} />
        ) : comingSoon.length ? (
          comingSoon.map(([date, list]) => (
            <div key={date} className="cal-agenda-day">
              <h3 className="cal-agenda-date">
                {dayLabel(date)}
                <small className="muted">{new Intl.DateTimeFormat(undefined, { dateStyle: 'long' }).format(new Date(`${date}T12:00:00`))}</small>
              </h3>
              <div className="cal-agenda-list">{list.map((e, i) => <EntryLine key={i} e={e} />)}</div>
            </div>
          ))
        ) : (
          <EmptyState
            icon="calendar"
            title={tmdb ? tr('web.calendar.nothingScheduledYet') : tr('web.calendar.noScheduleData')}
            message={tmdb ? tr('web.calendar.whenShowsInYour') : tr('web.calendar.upcomingAirDatesAppear')}
          />
        )}
      </section>
    </div>
  );
}
