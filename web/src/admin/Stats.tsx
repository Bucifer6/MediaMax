import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/endpoints';
import { useAsync } from '../hooks';
import { EmptyState, ErrorState, Img, ProgressBar, Skeleton } from '../components/ui';
import { Icon, type IconName } from '../components/Icon';
import { BarChart, HBars, formatMinutes } from '../components/Charts';
import { AdminHeader } from './AdminRoutes';
import { formatLocale, t as tr } from '../i18n';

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

function shortDate(iso: string, withYear = false) {
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  return d.toLocaleDateString(formatLocale(), withYear ? { month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' });
}

export function StatsAdmin() {
  const [days, setDays] = useState<Range>(30);
  const res = useAsync((signal) => api.stats.server(days, signal), [days]);
  const s = res.data;

  const totalMethod = s ? s.byMethod.reduce((a, m) => a + m.plays, 0) : 0;
  const totalUserMinutes = s ? s.byUser.reduce((a, u) => a + u.minutes, 0) : 0;
  const perDay = s?.playsByDay ?? [];
  const axisEvery = perDay.length <= 7 ? 1 : perDay.length <= 31 ? 5 : perDay.length <= 90 ? 15 : 60;

  return (
    <div>
      <AdminHeader
        title={tr('admin.stats.statistics')}
        subtitle={tr('admin.stats.whatYourHouseholdHas')}
        actions={<button className="btn" onClick={res.reload} disabled={res.loading}><Icon name="refresh" size={16} className={res.loading ? 'spin' : ''} /> {tr('admin.guideAdmin.refresh')}</button>}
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
                <div className="stats-card-head">
                  <h2><Icon name="calendar" size={18} /> {tr('admin.stats.playsPerDay')}</h2>
                  {perDay.length > 0 && <span className="muted">{shortDate(perDay[0].date, true)} – {shortDate(perDay[perDay.length - 1].date, true)}</span>}
                </div>
                <BarChart
                  title={tr('admin.stats.playsPerDay')}
                  className={perDay.length > 45 ? 'dense' : ''}
                  height={200}
                  values={perDay.map((d) => d.plays)}
                  labels={perDay.map((d) => `${shortDate(d.date, true)} (${formatMinutes(d.minutes)})`)}
                  axisLabels={perDay.map((d, i) => (i % axisEvery === 0 ? shortDate(d.date) : null))}
                  format={(v) => tr('web.cards.playsCount', { count: v })}
                />
              </section>

              <section className="stats-card stats-card-wide">
                <h2><Icon name="users" size={18} /> {tr('admin.stats.byUser')}</h2>
                {s.byUser.length === 0 ? <p className="muted">{tr('admin.stats.noUsersPlayedAnything')}</p> : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead><tr><th>{tr('admin.users.user')}</th><th className="td-num">{tr('admin.stats.plays')}</th><th className="td-num">{tr('admin.aiSettings.time')}</th><th>{tr('admin.stats.shareOfTime')}</th><th /></tr></thead>
                      <tbody>
                        {s.byUser.map((u) => {
                          const share = totalUserMinutes ? (u.minutes / totalUserMinutes) * 100 : 0;
                          return (
                            <tr key={u.userId}>
                              <td><strong>{u.userName}</strong></td>
                              <td className="td-num">{u.plays.toLocaleString()}</td>
                              <td className="td-num">{formatMinutes(u.minutes)}</td>
                              <td><div className="stats-share"><ProgressBar value={share} /><span>{Math.round(share)}%</span></div></td>
                              <td className="td-actions">
                                <Link to={`/admin/users/${u.userId}/wrapped`} className="btn btn-ghost btn-sm" aria-label={tr('admin.stats.usernameSYearIn', { userName: u.userName })}>
                                  <Icon name="sparkles" size={14} /> {tr('web.wrapped.wrapped')}
                                </Link>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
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

              {s.topItems.length > 0 && (
                <section className="stats-card stats-card-wide">
                  <h2><Icon name="flag" size={18} /> {tr('admin.stats.mostPlayed')}</h2>
                  <ol className="stats-top">
                    {s.topItems.map((e, i) => {
                      const body = (
                        <>
                          <span className="wr-rank">{i + 1}</span>
                          <div className="wr-top-thumb"><Img src={e.posterUrl} width={80} alt="" fallback={<Icon name="film" size={16} />} /></div>
                          <div className="wr-top-text">
                            <strong>{e.title}</strong>
                            <span className="muted">{e.subtitle ? `${e.subtitle} · ` : ''}{tr('admin.stats.playsN', { count: e.plays, value: e.plays.toLocaleString() })} · {formatMinutes(e.minutes)}</span>
                          </div>
                        </>
                      );
                      return <li key={`${e.itemId ?? e.title}-${i}`}>{e.itemId ? <Link to={`/item/${e.itemId}`}>{body}</Link> : <div>{body}</div>}</li>;
                    })}
                  </ol>
                </section>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
