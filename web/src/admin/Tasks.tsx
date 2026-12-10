import type { ScheduledTask } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useToast } from '../state/toast';
import { useAsync, useServerEvent } from '../hooks';
import { Badge, EmptyState, ErrorState, ProgressBar, Skeleton } from '../components/ui';
import { Icon } from '../components/Icon';
import { relativeTime } from '../utils/format';
import { AdminHeader } from './AdminRoutes';
import { t as tr } from '../i18n';

function interval(min: number | null) {
  if (!min) return tr('admin.tasks.manual');
  if (min % 1440 === 0) return tr('admin.tasks.everyDays', { count: min / 1440 });
  if (min % 60 === 0) return tr('admin.tasks.everyHours', { count: min / 60 });
  return tr('admin.tasks.everyMinutes', { count: min });
}

export function TasksAdmin() {
  const toast = useToast();
  const tasks = useAsync(() => api.admin.tasks(), []);
  useServerEvent((ev) => {
    if (ev.type === 'task.updated') tasks.setData((l) => (l ?? []).some((t) => t.id === ev.task.id) ? (l ?? []).map((t) => (t.id === ev.task.id ? ev.task : t)) : [...(l ?? []), ev.task]);
  });
  const run = async (t: ScheduledTask) => {
    // Marked before the request: a quick task's "finished" event can arrive before the reply.
    const mark = (running: boolean) => tasks.setData((l) => (l ?? []).map((x) => (x.id === t.id ? { ...x, running, progress: running ? 0 : x.progress } : x)));
    mark(true);
    try {
      await api.admin.runTask(t.id);
      toast.success(tr('admin.tasks.nameStarted', { name: t.name }));
    } catch (e) {
      mark(false);
      toast.error(e);
    }
  };
  return (
    <div>
      <AdminHeader title={tr('admin.overview.scheduledTasks')} subtitle={tr('admin.tasks.backgroundJobsThatKeep')} actions={<button className="btn" onClick={tasks.reload}><Icon name="refresh" size={16} /> {tr('admin.guideAdmin.refresh')}</button>} />
      {tasks.loading && !tasks.data ? <Skeleton h={300} /> : tasks.error ? <ErrorState message={tasks.error} onRetry={tasks.reload} /> : !tasks.data?.length ? <EmptyState icon="clock" title={tr('admin.tasks.noTasks')} /> : (
        <div className="task-list">
          {tasks.data.map((t) => (
            <div key={t.id} className="task-card">
              <div className="task-info">
                <strong>{t.name}</strong>
                <p className="muted">{t.description}</p>
                <div className="task-meta">
                  <span><Icon name="clock" size={13} /> {interval(t.intervalMinutes)}</span>
                  <span>{tr('admin.tasks.lastRun')} {relativeTime(t.lastRunAt)}{t.lastDurationMs != null ? ` ${tr('admin.tasks.tookS', { value: (t.lastDurationMs / 1000).toFixed(1) })}` : ''}</span>
                  {t.lastResult && <Badge tone={t.lastResult === 'ok' ? 'success' : 'danger'}>{t.lastResult}</Badge>}
                </div>
                {t.lastError && <p className="form-error">{t.lastError}</p>}
                {t.running && <ProgressBar value={t.progress ?? 0} className={t.progress == null ? 'indeterminate' : ''} />}
              </div>
              <button className="btn btn-sm" onClick={() => run(t)} disabled={t.running}>
                <Icon name={t.running ? 'refresh' : 'play'} size={14} className={t.running ? 'spin' : ''} /> {t.running ? tr('admin.network.running') : tr('admin.serverSettings.runNow')}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
