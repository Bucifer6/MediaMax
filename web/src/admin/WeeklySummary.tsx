// Admin → Overview and Activity: who watched and listened to what over the last week (GET /activity/summary).
import type { ActivitySummary } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useAsync } from '../hooks';
import { Skeleton } from '../components/ui';
import { t as tr } from '../i18n';

/** "45 min", "3 h 10 min" ("—" for nothing). */
export function minutesLabel(min: number): string {
  const m = Math.round(min);
  if (m <= 0) return '—';
  if (m < 60) return tr('admin.weekly.minutes', { m });
  return m % 60 ? tr('admin.weekly.hoursMinutes', { h: Math.floor(m / 60), m: m % 60 }) : tr('admin.weekly.hours', { h: m / 60 });
}

export function WeeklySummaryTable({ data, limit }: { data: ActivitySummary; limit?: number }) {
  const users = limit ? data.users.slice(0, limit) : data.users;
  if (!users.length) return <p className="muted">{tr('admin.weekly.empty')}</p>;
  return (
    <div className="table-wrap">
      <table className="table weekly-summary">
        <thead>
          <tr>
            <th>{tr('admin.weekly.person')}</th>
            <th>{tr('admin.weekly.watched')}</th>
            <th>{tr('admin.weekly.listened')}</th>
            <th>{tr('admin.weekly.plays')}</th>
            <th>{tr('admin.weekly.most')}</th>
          </tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.userId}>
              <td>{u.userName}</td>
              <td>{minutesLabel(u.watchMinutes)}</td>
              <td>{minutesLabel(u.listenMinutes)}</td>
              <td>{u.plays}</td>
              <td>{u.top ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The table, loaded (Activity → This week). */
export function WeeklySummary({ limit }: { limit?: number }) {
  const s = useAsync(() => api.admin.activitySummary(7), []);
  if (!s.data) return s.error ? <p className="muted">{s.error}</p> : <Skeleton h={160} />;
  return <WeeklySummaryTable data={s.data} limit={limit} />;
}
