import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, View } from 'react-native';
import type { EpgSource, LiveSource } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { invalidate, useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Icon } from '@/components/Icon';
import { SettingSection } from '@/components/SettingRow';
import { Sheet } from '@/components/Sheet';
import { T } from '@/components/Text';
import { relativeTime } from '@/admin/format';
import { GuideMatching } from '@/admin/GuideMatching';
import { sortByPriority, upsertById } from '@/admin/liveTv';
import { EPG_KINDS } from '@/admin/liveTvLabels';
import { AdminPage, Badge, Badges, Body, Card, confirmAction, KeyValue, Note, notify, NumberField, showError, SwitchField } from '@/admin/ui';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

type Tab = 'sources' | 'matching';

/** Change one guide's priority (managed guides can only change priority and on/off). */
function PrioritySheet({ source, onClose, onSave }: { source: EpgSource | null; onClose: () => void; onSave: (s: EpgSource, priority: number) => void }) {
  const [v, setV] = useState<number | null>(null);
  useEffect(() => setV(source?.priority ?? null), [source]);
  return (
    <Sheet visible={!!source} onClose={onClose} title={source?.name}>
      <View style={{ marginHorizontal: -16 }}>
        <SettingSection>
          <NumberField label={tr('admin.guideAdmin.priority')} hint={tr('admin.guideAdmin.higherWins')} value={v} rules={{ integer: true }} onChange={setV} />
        </SettingSection>
      </View>
      <Button label={tr('settings.audio.save')} disabled={v == null} onPress={() => source && v != null && onSave(source, v)} block />
    </Sheet>
  );
}

function GuideSources({ liveSources }: { liveSources: LiveSource[] }) {
  const t = useTheme();
  const admin = useAdminApi();
  const q = useQuery('admin:livetv:epg', () => admin.epgSources(), { staleMs: 0 });
  const [finding, setFinding] = useState(false);
  const [prio, setPrio] = useState<EpgSource | null>(null);
  const anyRefreshing = q.data?.some((s) => s.refreshing);
  useEffect(() => {
    if (!anyRefreshing) return;
    const id = setInterval(() => void q.refresh(), 3000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anyRefreshing]);

  const upsert = (s: EpgSource) => q.setData((d) => sortByPriority(upsertById(d, s)));
  const patch = async (s: EpgSource, body: { enabled?: boolean; priority?: number }) => {
    upsert({ ...s, ...body });
    try {
      upsert(await admin.updateEpgSource(s.id, body));
    } catch (e) {
      showError(e);
      void q.refresh();
    }
  };
  const refresh = async (s: EpgSource) => {
    try {
      await admin.refreshEpgSource(s.id);
      upsert({ ...s, refreshing: true });
      notify(tr('admin.guideAdmin.refreshingName', { name: s.name }));
    } catch (e) {
      showError(e);
    }
  };
  const remove = async (s: EpgSource) => {
    if (!(await confirmAction(tr('admin.guideAdmin.removeName', { name: s.name }), tr('admin.guideAdmin.itsGuideDataGoes'), tr('admin.guideAdmin.removeGuide')))) return;
    try {
      await admin.deleteEpgSource(s.id);
      q.setData((d) => (d ?? []).filter((x) => x.id !== s.id));
    } catch (e) {
      showError(e);
    }
  };
  const findGuides = async () => {
    setFinding(true);
    try {
      const r = await admin.autoEpg();
      Alert.alert(
        tr('admin.guideAdmin.findGuidesAutomatically'),
        r.added.length
          ? tr('admin.guideAdmin.addedEpgshare01GuidesChannels', { value: r.added.join(', ') })
          : r.reason === 'no-channels'
            ? tr('admin.guideAdmin.epgshareNoChannels')
            : r.reason === 'unreachable'
              ? tr('admin.guideAdmin.epgshareUnreachable')
              : r.scores.length
                ? tr('admin.guideAdmin.theMatchingEpgshare01Guides')
                : tr('admin.guideAdmin.noEpgshare01GuideCarries'),
      );
      void q.refresh();
    } catch (e) {
      showError(e);
    } finally {
      setFinding(false);
    }
  };
  const liveName = (id: string) => liveSources.find((l) => l.id === id)?.name ?? tr('admin.guideAdmin.removedSource');
  const describe = (s: EpgSource) =>
    [
      EPG_KINDS[s.kind]?.label() ?? s.kind,
      s.managedBy === 'epgUrl' ? `${tr('admin.guideAdmin.fromTheEpgUrl')} ${liveName(s.ownerSourceId!)}` : null,
      s.managedBy === 'provider' ? liveName(s.ownerSourceId!) : null,
      !s.ownerSourceId ? (s.liveSourceIds ? tr('admin.guideAdmin.for', { value: s.liveSourceIds.map(liveName).join(', ') || tr('admin.guideAdmin.noSources') }) : tr('admin.guideAdmin.forAllLiveSources')) : null,
    ]
      .filter(Boolean)
      .join(' · ');

  return (
    <>
      <Note>{tr('admin.guideAdmin.eachChannelTakesIts')}</Note>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
        <Button icon="add" label={tr('admin.guideAdmin.addGuide')} size="sm" onPress={() => router.push('/admin/guide/new' as never)} />
        <Button
          icon="sparkles-outline"
          label={finding ? tr('admin.guideAdmin.looking') : tr('admin.guideAdmin.findGuidesAutomatically')}
          accessibilityHint={tr('admin.guideAdmin.compareYourChannelsWith')}
          size="sm"
          variant="secondary"
          loading={finding}
          onPress={() => void findGuides()}
        />
      </View>
      <Body q={q} empty={{ when: (d) => !d.length, title: tr('admin.guideAdmin.noGuideSourcesYet'), message: tr('admin.guideAdmin.addAnXmltvGuide'), icon: 'calendar-outline' }}>
        {(sources) =>
          sources.map((s) => (
            <Card key={s.id} style={{ opacity: s.enabled ? 1 : 0.65 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md }}>
                <Icon name={EPG_KINDS[s.kind]?.icon ?? 'calendar-outline'} size={24} color={t.colors.primary} />
                <View style={{ flex: 1, gap: 2 }}>
                  <T weight="700" numberOfLines={1}>
                    {s.name}
                  </T>
                  <T variant="caption" tone="muted" numberOfLines={3} style={{ fontWeight: '400' }}>
                    {describe(s)}
                  </T>
                  {(s.kind === 'xmltv' || (s.kind === 'provider' && / EPG API$/.test(s.config.url ?? ''))) && s.config.url ? (
                    <T variant="caption" tone="muted" numberOfLines={1} selectable>
                      {s.config.url}
                    </T>
                  ) : null}
                  {s.config.path ? (
                    <T variant="caption" tone="muted" numberOfLines={1} selectable>
                      {s.config.path}
                    </T>
                  ) : null}
                </View>
              </View>
              <View style={{ gap: 2 }}>
                <KeyValue label={tr('admin.guideAdmin.guideChannels')} value={s.report.channels.toLocaleString()} />
                <KeyValue label={tr('admin.guideAdmin.yourChannelsUsingIt')} value={s.report.matchedChannels.toLocaleString()} />
                <KeyValue label={tr('admin.guideAdmin.programmes')} value={s.report.programmes.toLocaleString()} />
                <KeyValue label={tr('admin.guideAdmin.daysAhead')} value={s.report.daysAhead ? s.report.daysAhead.toFixed(1) : '—'} />
                <KeyValue
                  label={tr('admin.guideAdmin.lastRefresh')}
                  value={`${s.refreshing ? tr('admin.guideAdmin.refreshing') : relativeTime(s.lastRefreshAt)} · ${
                    s.report.lastDurationMs != null
                      ? tr('admin.guideAdmin.tookSEveryH', { value: (s.report.lastDurationMs / 1000).toFixed(1), refreshIntervalHours: s.refreshIntervalHours })
                      : tr('admin.guideAdmin.everyH', { refreshIntervalHours: s.refreshIntervalHours })
                  }`}
                />
              </View>
              {s.report.programmes && s.report.daysAhead < 1 ? <Badges><Badge label={tr('app.admin.guideEndsSoon')} tone="warning" icon="warning-outline" /></Badges> : null}
              {s.lastError ? <Note tone="danger">{s.lastError}</Note> : null}
              {s.report.warnings.length ? <Note tone="warning">{s.report.warnings.join('\n')}</Note> : null}
              {s.kind === 'schedulesdirect' ? (
                <Badges>
                  <Badge icon="layers-outline" label={s.config.lineups?.length ? s.config.lineups.map((l) => l.name || l.lineup).join(', ') : tr('admin.guideAdmin.noLineupsYet')} />
                </Badges>
              ) : null}
              <View style={{ marginHorizontal: -t.space.md }}>
                <SwitchField label={tr('admin.branding.enabled')} value={s.enabled} onChange={(v) => void patch(s, { enabled: v })} />
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
                <Button icon="refresh" label={tr('admin.guideAdmin.refresh')} size="sm" variant="secondary" disabled={s.refreshing || !s.enabled} loading={s.refreshing} onPress={() => void refresh(s)} />
                <Button icon="swap-vertical" label={`${tr('admin.guideAdmin.priority')} ${s.priority}`} size="sm" variant="secondary" onPress={() => setPrio(s)} />
                {s.kind === 'schedulesdirect' ? <Button icon="layers-outline" label={tr('admin.guideAdmin.lineups')} size="sm" variant="secondary" onPress={() => router.push(`/admin/guide/lineups/${s.id}` as never)} /> : null}
                {!s.managedBy ? <Button icon="create-outline" label={tr('common.edit')} size="sm" variant="ghost" onPress={() => router.push(`/admin/guide/${s.id}` as never)} /> : null}
                {!s.managedBy ? <Button icon="trash-outline" label={tr('item.remove')} size="sm" variant="ghost" onPress={() => void remove(s)} /> : null}
              </View>
            </Card>
          ))
        }
      </Body>
      <PrioritySheet
        source={prio}
        onClose={() => setPrio(null)}
        onSave={(s, p) => {
          setPrio(null);
          if (p !== s.priority) void patch(s, { priority: p });
        }}
      />
    </>
  );
}

/** TV guide: guide (EPG) providers and channel ↔ guide matching. `?tab=matching` opens the matching list. */
export default function AdminGuide() {
  const t = useTheme();
  const admin = useAdminApi();
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(params.tab === 'matching' ? 'matching' : 'sources');
  const live = useQuery('admin:livetv:sources', () => admin.liveSources().catch(() => [] as LiveSource[]));
  return (
    <AdminPage title={tr('admin.guideAdmin.tvGuide')} subtitle={tr('admin.guideAdmin.guideEpgProvidersAnd')} refreshing={live.refreshing} onRefresh={() => invalidate('admin:livetv')}>
      <View style={{ flexDirection: 'row', gap: t.space.sm }}>
        <Chip label={tr('admin.guideAdmin.guideSources')} selected={tab === 'sources'} onPress={() => setTab('sources')} />
        <Chip label={tr('admin.guideAdmin.guideMatching')} selected={tab === 'matching'} onPress={() => setTab('matching')} />
      </View>
      {tab === 'sources' ? <GuideSources liveSources={live.data ?? []} /> : <GuideMatching liveSources={live.data ?? []} />}
    </AdminPage>
  );
}
