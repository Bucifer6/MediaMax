import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/endpoints';
import { useAsync } from '../hooks';
import { EmptyState, ErrorState, Img, ProgressBar, Skeleton } from '../components/ui';
import { Icon, type IconName } from '../components/Icon';
import { HBars, StackedBars, formatMinutes } from '../components/Charts';
import { AdminHeader } from './AdminRoutes';
import { formatLocale, t as tr } from '../i18n';
import type { StatsBreakdown, StatsKind, StatsTopGroupEntry } from '@mediamax/shared';
import { hashColor, initials } from '../utils/format';

const RANGES = [7, 30, 90, 365] as const;
type Range = (typeof RANGES)[number];

const METHODS: Record<string, { label: string; color: string }> = {
  direct: { get label() { return tr('player.method.direct'); }, color: 'var(--c-success)' },
  remux: { get label() { return tr('admin.stats.directStreamRemux'); }, color: 'var(--c-accent)' },
  transcode: { get label() { return tr('admin.stats.transcode'); }, color: 'var(--c-warning)' },
  live: { get label() { return tr('nav.liveTv'); }, color: 'var(--c-danger)' },
  file: { get label() { return tr('admin.stats.fromAFile'); }, color: 'var(--c-primary)' },
  subsonic: { label: 'Subsonic', color: 'var(--c-text-muted)' },
};

export const PLATFORM_LABELS: Record<string, string> = {
  get web() { return tr('admin.stats.web'); }, ios: 'iOS', android: 'Android', get androidtv() { return tr('admin.stats.androidTv'); }, tvos: 'Apple TV', roku: 'Roku', get tizen() { return tr('admin.stats.samsungTv'); }, get webos() { return tr('admin.stats.lgTv'); }, dlna: 'DLNA', subsonic: 'Subsonic', get desktop() { return tr('admin.stats.desktop'); },
};

function Tile({ icon, label, value }: { icon: IconName; label: string; value: string }) {
  return (
    <div className="stat">
      <span className="stat-icon"><Icon name={icon} size={20} /></span>
      <span className="stat-value">{value}</span>
      <span className="stat-label">{label}</span>
    </div>
  );
}

/** Kinds in the order the page lists them, with their colours. */
export const KINDS: { key: StatsKind; color: string; readonly label: string }[] = [
  { key: 'music', color: 'var(--c-accent)', get label() { return tr('admin.stats.kind.music'); } },
  { key: 'movies', color: 'var(--c-success)', get label() { return tr('admin.stats.kind.movies'); } },
  { key: 'tv', color: 'var(--c-primary)', get label() { return tr('admin.stats.kind.tv'); } },
  { key: 'live', color: 'var(--c-warning)', get label() { return tr('nav.liveTv'); } },
  { key: 'other', color: 'var(--c-text-muted)', get label() { return tr('admin.stats.kind.other'); } },
];

/** One person: avatar, plays and time, then minutes by kind. */
function PersonCard({ u, kinds }: { u: { userId: string; userName: string; plays: number; minutes: number }; kinds: Record<StatsKind, number> | undefined }) {
  return (
    <div className="stats-person">
      <div className="stats-person-head">
        <span className="stats-person-avatar" style={{ background: hashColor(u.userName) }} aria-hidden="true">{initials(u.userName)}</span>
        <div style={{ minWidth: 0 }}>
          <strong>{u.userName}</strong>
          <span className="muted">{tr('admin.stats.playsN', { count: u.plays, value: u.plays.toLocaleString() })} · {formatMinutes(u.minutes)}</span>
        </div>
      </div>
      <ul>
        {KINDS.filter((k) => k.key !== 'other' || (kinds?.other ?? 0) > 0).map((k) => {
          const m = kinds?.[k.key] ?? 0;
          return (
            <li key={k.key} className={m > 0 ? '' : 'zero'}>
              <i style={{ background: k.color }} />
              <span>{k.label}</span>
              <span>{formatMinutes(m)}</span>
            </li>
          );
        })}
      </ul>
      <div className="stats-person-foot">
        <Link to={`/admin/users/${u.userId}/wrapped`} className="btn btn-ghost btn-sm" aria-label={tr('admin.stats.usernameSYearIn', { userName: u.userName })}>
          <Icon name="sparkles" size={14} /> {tr('web.wrapped.wrapped')}
        </Link>
      </div>
    </div>
  );
}

/** A top list column: films, TV shows or artists, each with plays and how many people played it. */
function TopColumn({ title, rows, round, icon }: { title: string; rows: StatsTopGroupEntry[]; round?: boolean; icon: IconName }) {
  return (
    <div className="stats-top-col">
      <h3>{title}</h3>
      {!rows.length ? <p className="muted">{tr('admin.stats.nothingPlayed')}</p> : (
        <ol>
          {rows.map((e) => (
            <li key={e.itemId}>
              <Link to={`/item/${e.itemId}`}>
                <div className={`wr-top-thumb ${round ? 'round' : ''}`}><Img src={e.posterUrl} width={80} alt="" fallback={<Icon name={icon} size={16} />} /></div>
                <div style={{ minWidth: 0 }}>
                  <strong>{e.title}</strong>
                  <span className="muted">{tr('admin.stats.playsN', { count: e.plays, value: e.plays.toLocaleString() })} · {tr('admin.stats.peopleN', { count: e.users })}</span>
                </div>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** "Dec 14 – Dec 21" for a week, "Dec 14" for a day. */
function bucketLabel(b: StatsBreakdown['history'][number], days: number): string {
  const start = new Date(b.start);
  const end = new Date(Date.parse(b.end) - 1);
  const f = (d: Date) => d.toLocaleDateString(formatLocale(), { month: 'short', day: 'numeric' });
  return days <= 1 ? f(end) : `${f(start)} – ${f(end)}`;
}

function shortDate(iso: string, withYear = false) {
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  return d.toLocaleDateString(formatLocale(), withYear ? { month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' });
}

export function StatsAdmin() {
  const [days, setDays] = useState<Range>(30);
  const res = useAsync((signal) => api.stats.server(days, signal), [days]);
  const s = res.data;
  const [who, setWho] = useState('');
  const detail = useAsync((signal) => api.stats.breakdown(days, who || null, signal), [days, who]);
  const d = detail.data;

  const totalMethod = s ? s.byMethod.reduce((a, m) => a + m.plays, 0) : 0;
  const history = d?.history ?? [];
  const histTotals = KINDS.map((k) => ({ ...k, minutes: history.reduce((a, b) => a + (b.minutes[k.key] ?? 0), 0) })).filter((k) => k.minutes > 0);
  const axisEvery = history.length <= 14 ? 1 : 2;

  return (
    <div>
      <AdminHeader
        title={tr('admin.stats.statistics')}
        subtitle={tr('admin.stats.whatYourHouseholdHas')}
        actions={<button className="btn" onClick={() => { res.reload(); detail.reload(); }} disabled={res.loading}><Icon name="refresh" size={16} className={res.loading ? 'spin' : ''} /> {tr('admin.guideAdmin.refresh')}</button>}
      />
      <div className="stats-toolbar">
        <div className="segmented" role="radiogroup" aria-label={tr('admin.stats.timeRange')}>
          {RANGES.map((r) => (
            <button key={r} role="radio" aria-checked={days === r} className={days === r ? 'active' : ''} onClick={() => setDays(r)}>
              {r === 365 ? tr('admin.stats.1Year') : tr('admin.serverImport.valueDays', { value: r })}
            </button>
          ))}
        </div>
        <Link to="/wrapped" className="btn btn-ghost btn-sm"><Icon name="sparkles" size={14} /> {tr('settings.yourYear')}</Link>
      </div>

      {res.error ? <ErrorState message={res.error} onRetry={res.reload} /> : !s ? (
        <>
          <div className="stat-grid">{[0, 1, 2, 3].map((i) => <Skeleton key={i} h={104} />)}</div>
          <Skeleton h={260} style={{ marginTop: 16 }} />
        </>
      ) : (
        <div style={{ opacity: res.loading ? 0.6 : 1, transition: 'opacity 0.2s' }} aria-busy={res.loading}>
          <div className="stat-grid">
            <Tile icon="play" label={tr('admin.stats.plays')} value={s.totalPlays.toLocaleString()} />
            <Tile icon="clock" label={tr('admin.stats.timePlayed')} value={formatMinutes(s.totalMinutes)} />
            <Tile icon="users" label={tr('admin.stats.activeUsers')} value={s.byUser.filter((u) => u.plays > 0).length.toLocaleString()} />
            <Tile icon="activity" label={tr('admin.stats.playsPerDay')} value={(s.totalPlays / Math.max(1, s.days)).toFixed(1)} />
          </div>

          {s.totalPlays === 0 ? (
            <div className="stats-card" style={{ marginTop: 16 }}>
              <EmptyState icon="activity" title={tr('admin.stats.noPlaysInThis')} message={tr('admin.stats.statisticsAppearHereAs')} />
            </div>
          ) : (
            <div className="stats-grid">
              <section className="stats-card stats-card-wide">
                <h2><Icon name="users" size={18} /> {tr('admin.stats.people')}</h2>
                {s.byUser.length === 0 ? <p className="muted">{tr('admin.stats.noUsersPlayedAnything')}</p> : (
                  <div className="stats-people">
                    {s.byUser.map((u) => <PersonCard key={u.userId} u={u} kinds={d?.byUserKind[u.userId]} />)}
                  </div>
                )}
              </section>

              <section className="stats-card stats-card-wide">
                <div className="stats-card-head">
                  <h2><Icon name="calendar" size={18} /> {tr('admin.stats.playHistory')}</h2>
                  <div className="stats-history-tools">
                    <select className="input input-sm" value={who} onChange={(e) => setWho(e.target.value)} aria-label={tr('admin.stats.whose')}>
                      <option value="">{tr('admin.stats.everyone')}</option>
                      {s.byUser.map((u) => <option key={u.userId} value={u.userId}>{u.userName}</option>)}
                    </select>
                  </div>
                </div>
                {!d ? <Skeleton h={220} /> : (
                  <>
                    <StackedBars
                      title={tr('admin.stats.playHistory')}
                      height={200}
                      series={KINDS.map((k) => ({ key: k.key, label: k.label, color: k.color }))}
                      columns={history.map((b, i) => ({ label: bucketLabel(b, d.bucketDays), axis: i % axisEvery === 0 ? bucketLabel(b, d.bucketDays) : null, values: b.minutes }))}
                      format={formatMinutes}
                    />
                    <ul className="stats-legend">
                      {histTotals.map((k) => (
                        <li key={k.key}><i style={{ background: k.color }} /><span>{k.label}</span><strong>{formatMinutes(k.minutes)}</strong></li>
                      ))}
                    </ul>
                  </>
                )}
              </section>

              <section className="stats-card">
                <h2><Icon name="gauge" size={18} /> {tr('player.method')}</h2>
                {totalMethod === 0 ? <p className="muted">{tr('admin.stats.noData')}</p> : (
                  <>
                    <div className="stats-method-bar" role="img" aria-label={s.byMethod.map((m) => `${METHODS[m.method]?.label ?? m.method}: ${m.plays}`).join(', ')}>
                      {s.byMethod.filter((m) => m.plays > 0).map((m) => (
                        <span key={m.method} style={{ flexGrow: m.plays, background: METHODS[m.method]?.color ?? 'var(--c-text-muted)' }} title={`${METHODS[m.method]?.label ?? m.method}: ${m.plays}`} />
                      ))}
                    </div>
                    <ul className="stats-legend">
                      {s.byMethod.map((m) => (
                        <li key={m.method}>
                          <i style={{ background: METHODS[m.method]?.color ?? 'var(--c-text-muted)' }} />
                          <span>{METHODS[m.method]?.label ?? m.method}</span>
                          <strong>{Math.round((m.plays / totalMethod) * 100)}%</strong>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </section>

              <section className="stats-card">
                <h2><Icon name="device" size={18} /> {tr('admin.stats.platforms')}</h2>
                {s.byPlatform.length === 0 ? <p className="muted">{tr('admin.stats.noData')}</p> : (
                  <HBars
                    tone="accent"
                    rows={[...s.byPlatform].sort((a, b) => b.plays - a.plays).map((p) => ({ key: p.platform, label: PLATFORM_LABELS[p.platform] ?? p.platform, value: p.plays }))}
                    format={(v) => tr('web.cards.playsCount', { count: v })}
                  />
                )}
              </section>

              <section className="stats-card stats-card-wide">
                <h2><Icon name="flag" size={18} /> {tr('admin.stats.mostPlayed')}</h2>
                {!d ? <Skeleton h={200} /> : (
                  <div className="stats-top-cols">
                    <TopColumn title={tr('admin.stats.kind.movies')} rows={d.topMovies} icon="film" />
                    <TopColumn title={tr('admin.stats.kind.tv')} rows={d.topShows} icon="tv" />
                    <TopColumn title={tr('admin.stats.artists')} rows={d.topArtists} icon="music" round />
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
