import { useEffect } from 'react';
import { View } from 'react-native';
import type { ScheduledTask } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { ProgressBar } from '@/components/ProgressBar';
import { T } from '@/components/Text';
import { intervalLabel, relativeTime } from '@/admin/format';
import { AdminPage, Badge, Badges, Body, Card, Note, notify, showError } from '@/admin/ui';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

/**
 * Scheduled tasks: when each runs, how the last run went, and Run now. The server has no way to stop a task once it
 * runs (no cancel endpoint), so there is no Cancel here either; progress follows the server's task events.
 */
export default function AdminTasks() {
  const t = useTheme();
  const admin = useAdminApi();
  const { socket } = useSession();
  const q = useQuery('admin:tasks', () => admin.tasks(), { staleMs: 0 });
  useEffect(
    () =>
      socket?.subscribe((ev) => {
        if (ev.type === 'task.updated') q.setData((l) => ((l ?? []).some((x) => x.id === ev.task.id) ? (l ?? []).map((x) => (x.id === ev.task.id ? ev.task : x)) : [...(l ?? []), ev.task]));
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [socket],
  );
  const run = async (task: ScheduledTask) => {
    try {
      await admin.runTask(task.id);
      q.setData((l) => (l ?? []).map((x) => (x.id === task.id ? { ...x, running: true, progress: 0 } : x)));
      notify(tr('admin.tasks.nameStarted', { name: task.name }));
    } catch (e) {
      showError(e);
    }
  };
  return (
    <AdminPage title={tr('admin.overview.scheduledTasks')} refreshing={q.refreshing} onRefresh={() => void q.refresh()}>
      <Note>{tr('admin.tasks.backgroundJobsThatKeep')}</Note>
      <Body q={q} empty={{ when: (d) => !d.length, title: tr('admin.tasks.noTasks'), icon: 'time-outline' }}>
        {(tasks) =>
          tasks.map((task) => (
            <Card key={task.id}>
              <View style={{ flexDirection: 'row', gap: t.space.sm, alignItems: 'flex-start' }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <T weight="700">{task.name}</T>
                  <T variant="small" tone="muted">
                    {task.description}
                  </T>
                </View>
                <Button icon={task.running ? 'sync' : 'play'} label={task.running ? tr('admin.network.running') : tr('admin.serverSettings.runNow')} size="sm" variant="secondary" disabled={task.running} onPress={() => void run(task)} />
              </View>
              <Badges>
                <Badge icon="time-outline" label={intervalLabel(task.intervalMinutes)} />
                <Badge label={`${tr('admin.tasks.lastRun')} ${relativeTime(task.lastRunAt)}${task.lastDurationMs != null ? ` ${tr('admin.tasks.tookS', { value: (task.lastDurationMs / 1000).toFixed(1) })}` : ''}`} />
                {task.lastResult ? <Badge label={task.lastResult} tone={task.lastResult === 'ok' ? 'success' : 'danger'} /> : null}
              </Badges>
              {task.lastError ? (
                <T variant="small" tone="danger">
                  <Icon name="alert-circle-outline" size={13} color={t.colors.danger} /> {task.lastError}
                </T>
              ) : null}
              {task.running ? <ProgressBar value={(task.progress ?? 0) / 100} indeterminate={task.progress == null} /> : null}
            </Card>
          ))
        }
      </Body>
    </AdminPage>
  );
}
