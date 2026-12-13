import { useCallback, useEffect, useState } from 'react';
import { FlatList, Platform, RefreshControl, View } from 'react-native';
import type { ActivityEntry } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Icon, type IconName } from '@/components/Icon';
import { Input } from '@/components/Input';
import { Screen, ScreenHeader } from '@/components/Screen';
import { useStackBottomSpace } from '@/components/StackSpace';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { T } from '@/components/Text';
import { errorText } from '@/admin/ui';
import { useTheme } from '@/theme';
import { formatDay, formatTime } from '@/utils/format';
import { logLineLevel, type LogLineLevel } from '@/utils/logLevel';
import { t as tr } from '@/i18n';
import { appendNew } from '@/utils/paging';

const PAGE = 50;
/** With a severity filter on, further pages are fetched until this many entries show (the server can't filter). */
const FILTER_FILL = 20;
/** …but no further back than this on its own: "Load more" goes on from there. */
const FILTER_SCAN = 500;

type Severity = ActivityEntry['severity'];
const SEVERITY: Record<Severity, { icon: IconName; label: () => string }> = {
  info: { icon: 'information-circle', label: () => tr('app.admin.sevInfo') },
  warning: { icon: 'warning', label: () => tr('app.admin.sevWarning') },
  error: { icon: 'alert-circle', label: () => tr('app.admin.sevError') },
};

/** Server log lines are coloured by their [LEVEL] tag, not by words in the message. */
const LINE_TONE: Record<LogLineLevel, 'default' | 'warning' | 'danger'> = { debug: 'default', info: 'default', warn: 'warning', error: 'danger' };

function ActivityList() {
  const t = useTheme();
  const admin = useAdminApi();
  const bottom = useStackBottomSpace(t.space.xxl);
  const [items, setItems] = useState<ActivityEntry[]>([]);
  /** Where the next page starts on the server: pages can overlap (see load), so not items.length. */
  const [next, setNext] = useState(0);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sev, setSev] = useState<'' | Severity>('');
  const load = useCallback(
    async (offset: number) => {
      setLoading(true);
      setError(null);
      try {
        const r = await admin.activity(PAGE, offset);
        // Newest first: entries logged since the last page push the older ones down, so a page can repeat some.
        setItems((l) => (offset ? appendNew(l, r.items) : r.items));
        setNext(offset + r.items.length);
        setTotal(r.total);
      } catch (e) {
        setError(errorText(e));
      } finally {
        setLoading(false);
      }
    },
    [admin],
  );
  useEffect(() => {
    void load(0);
  }, [load]);
  const shown = sev ? items.filter((i) => i.severity === sev) : items;
  const more = next < total;
  useEffect(() => {
    if (sev && !loading && !error && more && shown.length < FILTER_FILL && next < FILTER_SCAN) void load(next);
  }, [sev, loading, error, more, shown.length, next, load]);
  if (loading && !items.length) return <Loading />;
  if (error && !items.length) return <ErrorState error={error} onRetry={() => void load(0)} />;
  return (
    <FlatList
      data={shown}
      keyExtractor={(a) => a.id}
      refreshControl={<RefreshControl refreshing={loading && items.length > 0} onRefresh={() => void load(0)} tintColor={t.colors.primary} />}
      contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottom, gap: 6 }}
      ListHeaderComponent={
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: t.space.sm }}>
          {(['', 'info', 'warning', 'error'] as const).map((s) => (
            <Chip key={s} label={s === '' ? tr('web.requests.all') : s === 'info' ? tr('app.admin.sevInfo') : s === 'warning' ? tr('app.admin.sevWarning') : tr('app.admin.sevError')} selected={sev === s} onPress={() => setSev(s)} />
          ))}
        </View>
      }
      ListEmptyComponent={
        // Filtered on this phone: say how far back it looked, as older entries may still match ("Load more" goes on).
        loading ? undefined : <EmptyState icon="list-outline" title={tr('admin.activity.noActivity')} message={sev && more ? tr('app.admin.activityNoneInLatest', { count: items.length }) : undefined} />
      }
      renderItem={({ item: a }) => (
        // The severity is a shape as well as a colour, and is read out first.
        <View accessible accessibilityLabel={`${SEVERITY[a.severity]?.label() ?? a.severity}: ${a.message}, ${a.type}${a.userName ? `, ${a.userName}` : ''}, ${formatDay(a.at)} ${formatTime(a.at)}`} style={{ flexDirection: 'row', gap: t.space.sm, padding: t.space.sm, borderRadius: t.radius, backgroundColor: t.colors.surface }}>
          <Icon name={SEVERITY[a.severity]?.icon ?? 'ellipse'} size={16} color={a.severity === 'error' ? t.colors.danger : a.severity === 'warning' ? t.colors.warning : t.colors.success} style={{ marginTop: 1 }} />
          <View style={{ flex: 1, gap: 2 }}>
            <T variant="small">{a.message}</T>
            <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
              {a.type}
              {a.userName ? ` · ${a.userName}` : ''} · {formatDay(a.at)} {formatTime(a.at)}
            </T>
          </View>
        </View>
      )}
      ListFooterComponent={more ? <Button label={tr('admin.activity.loadMore')} variant="secondary" loading={loading} onPress={() => void load(next)} style={{ alignSelf: 'center', marginTop: t.space.md }} /> : undefined}
    />
  );
}

function Logs() {
  const t = useTheme();
  const admin = useAdminApi();
  const bottom = useStackBottomSpace(t.space.xxl);
  const [lines, setLines] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    setError(null);
    setBusy(true);
    admin
      .logs(1000)
      .then((r) => setLines(r.lines))
      .catch((e) => setError(errorText(e)))
      .finally(() => setBusy(false));
  }, [admin]);
  useEffect(load, [load]);
  if (error && !lines) return <ErrorState error={error} onRetry={load} />;
  if (!lines) return <Loading />;
  const f = filter.toLowerCase();
  // Newest first on a phone: the end of the log is what people look for.
  const shown = (f ? lines.filter((l) => l.toLowerCase().includes(f)) : lines).slice().reverse();
  const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });
  return (
    <FlatList
      data={shown}
      keyExtractor={(_, i) => String(i)}
      initialNumToRender={60}
      refreshControl={<RefreshControl refreshing={busy} onRefresh={load} tintColor={t.colors.primary} />}
      contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottom }}
      ListHeaderComponent={
        <View style={{ marginBottom: t.space.sm }}>
          <Input icon="search" value={filter} onChangeText={setFilter} placeholder={tr('admin.activity.filterLogLines')} autoCapitalize="none" autoCorrect={false} />
        </View>
      }
      renderItem={({ item }) => (
        <T selectable variant="caption" style={{ fontFamily: mono, fontWeight: '400', paddingVertical: 2 }} tone={LINE_TONE[logLineLevel(item) ?? 'info']}>
          {item}
        </T>
      )}
    />
  );
}

export default function AdminActivity() {
  const t = useTheme();
  const [tab, setTab] = useState<'activity' | 'logs'>('activity');
  return (
    <Screen>
      <ScreenHeader title={tr('admin.activity.activityLogs')} />
      <View style={{ flexDirection: 'row', gap: 6, paddingHorizontal: t.space.gutter, marginBottom: t.space.sm }}>
        <Chip label={tr('admin.activity.activity')} selected={tab === 'activity'} onPress={() => setTab('activity')} />
        <Chip label={tr('admin.activity.serverLog')} selected={tab === 'logs'} onPress={() => setTab('logs')} />
      </View>
      {tab === 'activity' ? <ActivityList /> : <Logs />}
    </Screen>
  );
}
