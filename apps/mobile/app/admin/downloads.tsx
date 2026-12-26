import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Linking, View } from 'react-native';
import type { ArrCalendarEntry, ArrHealthSection, ArrInstanceRef, ArrKind, ArrListResponse, ArrQueueItem, ArrSection, ArrWantedEntry } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Icon, type IconName } from '@/components/Icon';
import { ProgressBar } from '@/components/ProgressBar';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { T } from '@/components/Text';
import { formatTimeLeft } from '@/admin/extras';
import { relativeTime } from '@/admin/format';
import { Actions, AdminPage, Badge, Badges, Card, Heading, notify, showError, type Tone } from '@/admin/ui';
import { isWebLink } from '@/utils/links';
import { useTheme } from '@/theme';
import { formatBytes, formatDate, formatDay, formatTime } from '@/utils/format';
import { t as tr } from '@/i18n';
import { STORE_BUILD } from '@/storeBuild';

type Tab = 'queue' | 'calendar' | 'wanted';

const ARR_ICON: Record<ArrKind, IconName> = { radarr: 'film-outline', sonarr: 'tv-outline', lidarr: 'musical-notes-outline', readarr: 'book-outline', bazarr: 'chatbox-ellipses-outline' };
const ARR_NAME: Record<ArrKind, string> = { radarr: 'Radarr', sonarr: 'Sonarr', lidarr: 'Lidarr', readarr: 'Readarr', bazarr: 'Bazarr' };

const open = (url: string) => {
  if (isWebLink(url)) void Linking.openURL(url).catch(() => undefined);
};

function queueStatusLabel(status: string): string {
  switch (status.toLowerCase()) {
    case 'queued':
      return tr('status.job.queued');
    case 'paused':
      return tr('player.paused');
    case 'downloading':
      return tr('admin.updates.downloading');
    case 'completed':
      return tr('admin.downloads.statusCompleted');
    case 'failed':
      return tr('admin.serverImport.failed');
    case 'warning':
      return tr('admin.downloads.statusWarning');
    case 'delay':
      return tr('admin.downloads.statusDelayed');
    default:
      return status;
  }
}

function InstanceTag({ i }: { i: ArrInstanceRef }) {
  return <Badge icon={ARR_ICON[i.kind]} label={`${i.name}${i.is4k ? ' 4K' : ''}`} />;
}

/** Instances that couldn't be reached; the rest of the list still shows. */
function SectionErrors<X>({ data }: { data?: ArrListResponse<X> }) {
  const bad = (data?.sections ?? []).filter((s) => !s.ok);
  return (
    <>
      {bad.map((s) => (
        <Card key={s.instance.id}>
          <T weight="700" tone="danger">
            {s.instance.name} ({ARR_NAME[s.instance.kind]})
          </T>
          <T variant="small" tone="muted">
            {s.error}
          </T>
        </Card>
      ))}
    </>
  );
}

function HealthCard({ s }: { s: ArrHealthSection }) {
  const t = useTheme();
  const problems = s.checks.filter((c) => c.type !== 'ok');
  const tone: Tone = !s.ok || problems.some((c) => c.type === 'error') ? 'danger' : problems.length ? 'warning' : 'success';
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
        <Icon name={ARR_ICON[s.instance.kind]} size={20} color={t.colors.primary} />
        <T weight="700" style={{ flex: 1 }} numberOfLines={1}>
          {s.instance.name}
          {s.instance.is4k ? ' · 4K' : ''}
        </T>
        <Badge tone={tone} label={!s.ok ? tr('admin.downloads.unreachable') : problems.length ? tr('admin.downloads.issue', { count: problems.length }) : tr('admin.downloads.healthy')} />
      </View>
      <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
        {ARR_NAME[s.instance.kind]}
        {s.version ? ` ${s.version}` : ''}
      </T>
      {!s.ok && s.error ? (
        <T variant="small" tone="danger">
          {s.error}
        </T>
      ) : null}
      {problems.slice(0, 4).map((c, n) => (
        <T key={n} variant="caption" tone={c.type === 'error' ? 'danger' : 'muted'} style={{ fontWeight: '400' }} onPress={c.wikiUrl ? () => open(c.wikiUrl!) : undefined}>
          ⚠ {c.message}
        </T>
      ))}
      {problems.length > 4 ? (
        <T variant="caption" tone="muted">
          {tr('admin.downloads.more', { count: problems.length - 4 })}
        </T>
      ) : null}
      {s.disks.slice(0, 3).map((d) => {
        const used = d.totalSpace ? (d.totalSpace - d.freeSpace) / d.totalSpace : 0;
        return (
          <View key={d.path} style={{ gap: 3 }}>
            <View style={{ flexDirection: 'row', gap: t.space.sm }}>
              <T variant="caption" style={{ flex: 1, fontFamily: 'monospace', fontWeight: '400' }} numberOfLines={1}>
                {d.label || d.path}
              </T>
              <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                {tr('admin.downloads.free', { value: formatBytes(d.freeSpace) })}
              </T>
            </View>
            <ProgressBar value={used} height={4} color={used > 0.9 ? t.colors.danger : undefined} track={t.colors.border} />
          </View>
        );
      })}
      <Actions>
        <Button icon="open-outline" label={tr('admin.plugins.open')} size="sm" variant="ghost" onPress={() => open(s.instance.url)} />
      </Actions>
    </Card>
  );
}

function QueueList({ data }: { data: ArrListResponse<ArrQueueItem> }) {
  const t = useTheme();
  const rows = data.sections.flatMap((s) => s.items.map((q) => ({ q, i: s.instance })));
  if (!rows.length) return <EmptyState icon="download-outline" title={tr('admin.downloads.nothingDownloading')} message={tr('admin.downloads.grabbedReleasesShowUp')} />;
  return (
    <>
      {rows.map(({ q, i }) => {
        const tone: Tone = q.warnings.length ? 'warning' : q.status === 'downloading' ? 'primary' : q.status === 'completed' ? 'success' : 'muted';
        const extra = [q.trackedState && q.trackedState !== q.status ? q.trackedState.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase() : null, STORE_BUILD ? null : q.downloadClient].filter(Boolean).join(' · ');
        return (
          <Card key={`${i.id}:${q.id}`}>
            <T weight="700" numberOfLines={2}>
              {q.title}
            </T>
            {q.subtitle ? (
              <T variant="small" tone="muted" numberOfLines={1}>
                {q.subtitle}
              </T>
            ) : null}
            <Badges>
              <Badge tone={tone} label={queueStatusLabel(q.status)} />
              <InstanceTag i={i} />
              {q.quality ? <Badge label={q.quality} /> : null}
            </Badges>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
              <ProgressBar value={q.progress / 100} height={5} track={t.colors.border} style={{ flex: 1 }} />
              <T variant="caption">{Math.round(q.progress)}%</T>
            </View>
            <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
              {formatBytes(q.size)}
              {q.timeLeft ? ` ${tr('admin.downloads.left', { value: formatTimeLeft(q.timeLeft) })}` : ''}
              {extra ? ` · ${extra}` : ''}
            </T>
            {q.warnings.slice(0, 3).map((w, n) => (
              <T key={n} variant="caption" tone="danger" style={{ fontWeight: '400' }}>
                ⚠ {w}
              </T>
            ))}
          </Card>
        );
      })}
    </>
  );
}

function CalendarList({ data }: { data: ArrListResponse<ArrCalendarEntry> }) {
  const t = useTheme();
  const days = useMemo(() => {
    const all = data.sections.flatMap((s) => s.items.map((e) => ({ e, i: s.instance })));
    all.sort((a, b) => a.e.date.localeCompare(b.e.date));
    const out = new Map<string, typeof all>();
    for (const x of all) {
      const k = new Date(x.e.date).toDateString();
      out.set(k, [...(out.get(k) ?? []), x]);
    }
    return [...out.entries()];
  }, [data]);
  if (!days.length) return <EmptyState icon="calendar-outline" title={tr('admin.downloads.nothingComingUp')} message={tr('admin.downloads.monitoredReleasesForThe')} />;
  return (
    <>
      {days.map(([k, list]) => (
        <View key={k} style={{ gap: t.space.sm }}>
          <Heading>{formatDay(list[0].e.date)}</Heading>
          {list.map(({ e, i }) => (
            <Card key={`${i.id}:${e.id}:${e.date}`}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
                <Icon name={ARR_ICON[i.kind]} size={18} color={t.colors.primary} />
                <T weight="700" style={{ flex: 1 }} numberOfLines={2}>
                  {e.title}
                </T>
              </View>
              <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                {[e.subtitle, e.releaseType, i.kind === 'sonarr' ? formatTime(e.date) : null].filter(Boolean).join(' · ')}
              </T>
              <Badges>
                <InstanceTag i={i} />
                {e.hasFile ? <Badge tone="success" icon="checkmark" label={tr('admin.downloads.downloaded')} /> : !e.monitored ? <Badge label={tr('admin.downloads.unmonitored')} /> : null}
              </Badges>
            </Card>
          ))}
        </View>
      ))}
    </>
  );
}

function WantedList({ data, onSearch, busy }: { data: ArrListResponse<ArrWantedEntry>; onSearch: (s: ArrSection<ArrWantedEntry>, ids: number[], label: string) => void; busy: string | null }) {
  const t = useTheme();
  const sections = data.sections.filter((s) => s.ok && s.items.length);
  if (!sections.length) return <EmptyState icon="checkmark-circle-outline" title={tr('admin.downloads.nothingMissing')} message={tr('admin.downloads.monitoredTitlesWithoutA')} />;
  return (
    <>
      {sections.map((s) => (
        <View key={s.instance.id} style={{ gap: t.space.sm }}>
          <Heading
            right={
              // Store builds list what's missing without the search actions (see src/storeBuild.ts).
              STORE_BUILD ? undefined : (
                <Button
                  icon="search"
                  label={tr('admin.downloads.searchAll')}
                  size="sm"
                  variant="secondary"
                  loading={busy === `${s.instance.id}:all`}
                  onPress={() => onSearch(s, s.items.map((x) => x.id), tr('web.itemDetail.items', { count: s.items.length }))}
                />
              )
            }
          >
            {`${s.instance.name} · ${tr('admin.downloads.lengthMissing', { length: s.items.length })}`}
          </Heading>
          {s.items.map((w) => (
            <Card key={w.id}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <T weight="600" numberOfLines={2}>
                    {w.title}
                  </T>
                  <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                    {[w.subtitle, w.date ? formatDate(w.date) : null].filter(Boolean).join(' · ')}
                  </T>
                </View>
                {STORE_BUILD ? null : (
                  <Button
                    icon="search"
                    size="sm"
                    variant="ghost"
                    accessibilityLabel={tr('admin.downloads.searchForTitle', { title: w.title })}
                    loading={busy === `${s.instance.id}:${w.id}`}
                    onPress={() => onSearch(s, [w.id], w.title)}
                  />
                )}
              </View>
            </Card>
          ))}
        </View>
      ))}
    </>
  );
}

/** The connected *arr apps: health, download queue (refreshed every 10 s), upcoming releases and missing titles. */
export default function AdminDownloads() {
  const t = useTheme();
  const admin = useAdminApi();
  const [tab, setTab] = useState<Tab>('queue');
  const [busy, setBusy] = useState<string | null>(null);
  const health = useQuery('admin:arr:health', () => admin.arrHealth(), { staleMs: 0 });
  const queue = useQuery('admin:arr:queue', () => admin.arrQueue(), { staleMs: 0 });
  const calendar = useQuery(tab === 'calendar' ? 'admin:arr:calendar' : null, () => admin.arrCalendar(14), { staleMs: 0 });
  const wanted = useQuery(tab === 'wanted' ? 'admin:arr:wanted' : null, () => admin.arrWanted(), { staleMs: 0 });
  const { setData: setQueue } = queue;

  useEffect(() => {
    const id = setInterval(() => {
      admin
        .arrQueue()
        .then((q) => setQueue(() => q))
        .catch(() => undefined);
    }, 10000);
    return () => clearInterval(id);
  }, [admin, setQueue]);

  const search = async (s: ArrSection<ArrWantedEntry>, ids: number[], label: string) => {
    setBusy(`${s.instance.id}:${ids.length > 1 ? 'all' : ids[0]}`);
    try {
      await admin.arrSearch(s.instance.id, { ids });
      notify(tr('admin.downloads.nameIsSearchingFor', { name: s.instance.name, label }));
    } catch (e) {
      showError(e);
    } finally {
      setBusy(null);
    }
  };
  const refresh = () => {
    void health.refresh();
    void queue.refresh();
    if (tab === 'calendar') void calendar.refresh();
    if (tab === 'wanted') void wanted.refresh();
  };

  const none = health.data && health.data.sections.length === 0;
  const downloading = queue.data?.sections.reduce((n, s) => n + s.items.length, 0) ?? 0;
  const current = tab === 'queue' ? queue : tab === 'calendar' ? calendar : wanted;

  return (
    <AdminPage
      title={tr('settings.downloads')}
      right={<Button icon="settings-outline" size="sm" variant="ghost" accessibilityLabel={tr('admin.downloads.instances')} onPress={() => router.push('/admin/settings/arr' as never)} />}
      refreshing={health.refreshing || queue.refreshing}
      onRefresh={refresh}
      loading={!health.data && !health.error}
      error={!health.data ? health.error : null}
      onRetry={() => void health.refresh()}
    >
      <T variant="small" tone="muted">
        {tr('admin.downloads.queueUpcomingReleasesAnd')}
      </T>
      {none ? (
        <>
          <EmptyState icon="download-outline" title={tr('admin.downloads.noArrAppsConnected')} message={tr('admin.downloads.addRadarrSonarrLidarr')} />
          <Button icon="settings-outline" label={tr('admin.downloads.serverSettingsMediaAutomation')} variant="secondary" onPress={() => router.push('/admin/settings/arr' as never)} />
        </>
      ) : (
        <>
          {(health.data?.sections ?? []).map((s) => (
            <HealthCard key={s.instance.id} s={s} />
          ))}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: t.space.sm }}>
            <Chip label={downloading ? `${tr('admin.aiSettings.queue')} (${downloading})` : tr('admin.aiSettings.queue')} selected={tab === 'queue'} onPress={() => setTab('queue')} />
            <Chip label={tr('nav.calendar')} selected={tab === 'calendar'} onPress={() => setTab('calendar')} />
            <Chip label={tr('admin.downloads.wanted')} selected={tab === 'wanted'} onPress={() => setTab('wanted')} />
          </View>
          <SectionErrors data={current.data as ArrListResponse<unknown> | undefined} />
          {current.error && !current.data ? (
            <ErrorState error={current.error} onRetry={() => void current.refresh()} />
          ) : !current.data ? (
            <Loading style={{ paddingVertical: 60 }} />
          ) : tab === 'queue' && queue.data ? (
            <>
              <QueueList data={queue.data} />
              <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                {tr('admin.downloads.updatedRefreshesEvery10Seconds', { time: relativeTime(queue.data.fetchedAt) })}
              </T>
            </>
          ) : tab === 'calendar' && calendar.data ? (
            <CalendarList data={calendar.data} />
          ) : tab === 'wanted' && wanted.data ? (
            <WantedList data={wanted.data} onSearch={(s, ids, l) => void search(s, ids, l)} busy={busy} />
          ) : null}
        </>
      )}
    </AdminPage>
  );
}
