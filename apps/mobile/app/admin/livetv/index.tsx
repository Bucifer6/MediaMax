import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { ChannelCategory, LiveSource } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Input } from '@/components/Input';
import { Sheet } from '@/components/Sheet';
import { T } from '@/components/Text';
import { relativeTime } from '@/admin/format';
import { isTuner, moveCategory, sortCategories, upsertById } from '@/admin/liveTv';
import { accountExpiry, accountStatusLabel, sourceTypeInfo } from '@/admin/liveTvLabels';
import { AdminPage, Badge, Badges, Body, Card, confirmAction, Note, notify, showError, SwitchField, useActionMenu } from '@/admin/ui';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { formatBytes, formatDate } from '@/utils/format';
import { t as tr } from '@/i18n';
import { STORE_BUILD } from '@/storeBuild';

function AccountInfo({ info }: { info: NonNullable<LiveSource['accountInfo']> }) {
  const exp = accountExpiry(info);
  return (
    <Badges>
      <Badge label={accountStatusLabel(info.status)} tone={info.status.toLowerCase() === 'active' ? 'success' : 'warning'} />
      {info.isTrial ? <Badge label={tr('web.sourceForm.trial')} tone="primary" /> : null}
      <Badge icon="people-outline" label={tr('web.sourceForm.connections', { value: info.activeConnections, max: info.maxConnections })} />
      <Badge icon="calendar-outline" label={exp.text} tone={exp.soon ? 'warning' : 'muted'} />
    </Badges>
  );
}

/** Hide/show and reorder a source's channel categories. */
function CategoriesSheet({ source, onClose }: { source: LiveSource | null; onClose: () => void }) {
  const t = useTheme();
  const admin = useAdminApi();
  const q = useQuery(source ? `admin:livetv:categories:${source.id}` : null, () => admin.channelCategories(source!.id), { staleMs: 0 });
  const [filter, setFilter] = useState('');
  useEffect(() => setFilter(''), [source?.id]);
  const list = sortCategories(q.data ?? []);
  const f = filter.trim().toLowerCase();
  const shown = list.filter((c) => c.name.toLowerCase().includes(f));
  const fail = (e: unknown) => {
    showError(e);
    void q.refresh();
  };
  const patch = async (c: ChannelCategory, body: { hidden?: boolean }) => {
    q.setData((d) => (d ?? []).map((x) => (x.id === c.id ? { ...x, ...body } : x)));
    try {
      await admin.updateChannelCategory(c.id, body);
    } catch (e) {
      fail(e);
    }
  };
  const move = async (i: number, dir: -1 | 1) => {
    const r = moveCategory(list, i, dir);
    if (!r) return;
    q.setData(() => r.list);
    try {
      await Promise.all(r.changed.map((c) => admin.updateChannelCategory(c.id, { sortOrder: c.sortOrder })));
    } catch (e) {
      fail(e);
    }
  };
  const setAll = async (hidden: boolean) => {
    const targets = shown.filter((c) => c.hidden !== hidden);
    q.setData((d) => (d ?? []).map((x) => (targets.some((c) => c.id === x.id) ? { ...x, hidden } : x)));
    try {
      await Promise.all(targets.map((c) => admin.updateChannelCategory(c.id, { hidden })));
    } catch (e) {
      fail(e);
    }
  };
  return (
    <Sheet visible={!!source} onClose={onClose} title={tr('admin.liveSources.categoriesName', { name: source?.name ?? '' })} subtitle={q.data ? tr('admin.liveSources.visible', { value: list.filter((c) => !c.hidden).length, total: list.length }) : undefined}>
      <Body q={q} empty={{ when: (d) => !d.length, title: tr('admin.liveSources.noCategoriesYetRefresh'), icon: 'albums-outline' }}>
        {() => (
          <>
            <Input icon="search" value={filter} onChangeText={setFilter} placeholder={tr('admin.liveSources.filterCategories')} autoCapitalize="none" autoCorrect={false} />
            <View style={{ flexDirection: 'row', gap: t.space.sm }}>
              <Button icon="eye-outline" label={tr('admin.liveSources.showAll')} size="sm" variant="secondary" onPress={() => void setAll(false)} />
              <Button icon="eye-off-outline" label={tr('admin.liveSources.hideAll')} size="sm" variant="secondary" onPress={() => void setAll(true)} />
            </View>
            {shown.map((c) => {
              const i = list.indexOf(c);
              return (
                <View key={c.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, opacity: c.hidden ? 0.55 : 1, borderBottomWidth: 0.5, borderBottomColor: t.colors.border, paddingVertical: 2 }}>
                  <Button icon="chevron-up" variant="ghost" size="sm" accessibilityLabel={tr('admin.branding.moveUp')} disabled={i === 0 || !!f} onPress={() => void move(i, -1)} />
                  <Button icon="chevron-down" variant="ghost" size="sm" accessibilityLabel={tr('admin.branding.moveDown')} disabled={i === list.length - 1 || !!f} onPress={() => void move(i, 1)} />
                  <View style={{ flex: 1 }}>
                    <T weight="600" numberOfLines={2}>
                      {c.name}
                    </T>
                    <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                      {tr('admin.liveSources.ch', { value: c.channelCount })}
                    </T>
                  </View>
                  <Button
                    icon={c.hidden ? 'eye-off-outline' : 'eye-outline'}
                    variant="ghost"
                    size="sm"
                    accessibilityLabel={c.hidden ? tr('admin.liveSources.hiddenClickToShow') : tr('admin.liveSources.visibleClickToHide')}
                    onPress={() => void patch(c, { hidden: !c.hidden })}
                  />
                </View>
              );
            })}
          </>
        )}
      </Body>
    </Sheet>
  );
}

/** TVHeadend: finished recordings on the backend (read-only list; the phone can't save the files). */
function RecordingsSheet({ source, onClose }: { source: LiveSource | null; onClose: () => void }) {
  const admin = useAdminApi();
  const q = useQuery(source ? `admin:livetv:recordings:${source.id}` : null, () => admin.tunerRecordings(source!.id), { staleMs: 0 });
  return (
    <Sheet visible={!!source} onClose={onClose} title={tr('admin.liveSources.recordingsName', { name: source?.name ?? '' })} subtitle={tr('app.admin.recordingsPhoneNote')}>
      <Body q={q} empty={{ when: (d) => !d.length, title: tr('admin.liveSources.noFinishedRecordingsOnName', { name: source?.name ?? '' }), icon: 'recording-outline' }}>
        {(recs) =>
          recs.map((r) => (
            <View key={r.id} style={{ gap: 2 }}>
              <T weight="600">
                {r.title}
                {r.subtitle ? ` — ${r.subtitle}` : ''}
              </T>
              <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                {[r.channelName, r.start && formatDate(r.start), r.sizeBytes ? formatBytes(r.sizeBytes) : null, r.status].filter(Boolean).join(' · ')}
              </T>
            </View>
          ))
        }
      </Body>
    </Sheet>
  );
}

/** Live TV sources (IPTV providers, playlists, tuners): enable, refresh, categories, edit, remove. */
export default function AdminLiveSources() {
  const t = useTheme();
  const admin = useAdminApi();
  const { socket } = useSession();
  const q = useQuery('admin:livetv:sources', () => admin.liveSources(), { staleMs: 0 });
  const [cats, setCats] = useState<LiveSource | null>(null);
  const [recs, setRecs] = useState<LiveSource | null>(null);
  useEffect(
    () =>
      socket?.subscribe((ev) => {
        if (ev.type === 'task.updated' && /epg|guide|channel|iptv|source/i.test(ev.task.id + ev.task.name) && !ev.task.running) void q.refresh();
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [socket],
  );

  const refresh = async (s: LiveSource) => {
    try {
      await admin.refreshLiveSource(s.id);
      notify(tr('admin.liveSources.refreshingChannelsGuide', { name: s.name, value: s.importVod || s.importSeries ? tr('admin.liveSources.vodSeries') : '' }));
      setTimeout(() => void q.refresh(), 4000);
    } catch (e) {
      showError(e);
    }
  };
  const toggle = async (s: LiveSource, patch: Partial<Pick<LiveSource, 'enabled' | 'importVod' | 'importSeries'>>) => {
    q.setData((d) => upsertById(d, { ...s, ...patch }));
    try {
      const updated = await admin.updateLiveSource(s.id, patch);
      q.setData((d) => upsertById(d, updated));
    } catch (e) {
      showError(e);
      void q.refresh();
    }
  };
  const remove = async (s: LiveSource) => {
    if (!(await confirmAction(tr('admin.guideAdmin.removeName', { name: s.name }), tr('admin.liveSources.itsChannelsGuideData'), tr('admin.liveSources.removeSource')))) return;
    try {
      await admin.deleteLiveSource(s.id);
      q.setData((d) => (d ?? []).filter((x) => x.id !== s.id));
    } catch (e) {
      showError(e);
    }
  };
  const menu = useActionMenu();
  const more = (s: LiveSource) =>
    menu.open(s.name, [
      { label: tr('common.edit'), icon: 'create-outline', onPress: () => router.push(`/admin/livetv/${s.id}` as never) },
      { label: tr('admin.liveSources.categories'), icon: 'albums-outline', onPress: () => setCats(s) },
      { label: tr('admin.liveSources.refreshNow'), icon: 'refresh', onPress: () => void refresh(s) },
      ...(s.type === 'tvheadend' ? [{ label: tr('admin.liveSources.recordingsOnTvheadend'), icon: 'recording-outline' as const, onPress: () => setRecs(s) }] : []),
      { label: tr('item.remove'), icon: 'trash-outline', destructive: true, onPress: () => void remove(s) },
    ]);

  return (
    <AdminPage
      title={tr('admin.liveSources.liveTvSources')}
      right={<Button icon="add" size="sm" accessibilityLabel={tr('web.sourceForm.addSource')} onPress={() => router.push('/admin/livetv/new' as never)} />}
      refreshing={q.refreshing}
      onRefresh={() => void q.refresh()}
    >
      <Note>{tr(STORE_BUILD ? 'admin.liveSources.tunersAndReceivers' : 'admin.liveSources.xtreamCodesM3uPlaylists')}</Note>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
        <Button icon="tv-outline" label={tr('admin.overview.channels')} size="sm" variant="secondary" onPress={() => router.push('/admin/channels' as never)} />
        <Button icon="calendar-outline" label={tr('admin.guideAdmin.tvGuide')} size="sm" variant="secondary" onPress={() => router.push('/admin/guide' as never)} />
      </View>
      <Body q={q} empty={{ when: (d) => !d.length, title: tr('admin.liveSources.noLiveTvSources'), message: tr(STORE_BUILD ? 'admin.liveSources.connectATunerOrReceiver' : 'admin.liveSources.connectAnIptvProvider'), icon: 'radio-outline' }}>
        {(sources) =>
          sources.map((s) => {
            const info = sourceTypeInfo(s.type);
            return (
              <Card key={s.id} style={{ opacity: s.enabled ? 1 : 0.65 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md }}>
                  <Icon name={info.icon} size={24} color={t.colors.primary} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <T weight="700" numberOfLines={1}>
                      {s.name}
                    </T>
                    <T variant="small" tone="muted" numberOfLines={1}>
                      {info.label} · {s.url}
                    </T>
                  </View>
                  <Button icon="ellipsis-horizontal" variant="ghost" size="sm" accessibilityLabel={tr('nav.more')} onPress={() => more(s)} />
                </View>
                <Badges>
                  <Badge icon="tv-outline" label={tr('admin.liveSources.tolocalestringChannels', { toLocaleString: s.channelCount.toLocaleString() })} />
                  <Badge icon="time-outline" label={tr('admin.liveSources.refreshedEveryHours', { time: relativeTime(s.lastRefreshAt), hours: s.refreshIntervalHours })} />
                  {s.maxConnections != null ? <Badge icon="people-outline" label={tr('admin.liveSources.maxMaxconnectionsStreams', { maxConnections: s.maxConnections })} /> : null}
                  {isTuner(s.type) && s.deviceInfo ? <Badge icon="radio-outline" label={[s.deviceInfo.name, s.tunerCount != null ? tr('admin.liveSources.tunerCount', { count: s.tunerCount }) : null].filter(Boolean).join(' · ')} /> : null}
                  {s.proxyStreams ? <Badge label={tr('admin.liveSources.restreamed')} /> : null}
                </Badges>
                {s.accountInfo ? <AccountInfo info={s.accountInfo} /> : null}
                {s.lastError ? <Note tone="danger">{s.lastError}</Note> : null}
                <View style={{ marginHorizontal: -t.space.md }}>
                  <SwitchField label={tr('admin.branding.enabled')} value={s.enabled} onChange={(v) => void toggle(s, { enabled: v })} />
                  {s.type === 'xtream' ? (
                    <>
                      <SwitchField label={tr('web.sourceForm.importVodMovies')} value={s.importVod} onChange={(v) => void toggle(s, { importVod: v })} />
                      <SwitchField label={tr('web.sourceForm.importSeries')} value={s.importSeries} onChange={(v) => void toggle(s, { importSeries: v })} />
                    </>
                  ) : null}
                </View>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
                  <Button icon="refresh" label={tr('admin.guideAdmin.refresh')} size="sm" variant="secondary" onPress={() => void refresh(s)} />
                  <Button icon="albums-outline" label={tr('admin.liveSources.categories')} size="sm" variant="secondary" onPress={() => setCats(s)} />
                  <Button icon="create-outline" label={tr('common.edit')} size="sm" variant="ghost" onPress={() => router.push(`/admin/livetv/${s.id}` as never)} />
                </View>
              </Card>
            );
          })
        }
      </Body>
      <CategoriesSheet source={cats} onClose={() => setCats(null)} />
      <RecordingsSheet source={recs} onClose={() => setRecs(null)} />
      {menu.sheet}
    </AdminPage>
  );
}
