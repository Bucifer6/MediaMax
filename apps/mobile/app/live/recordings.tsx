import { useEffect, useMemo, useState } from 'react';
import { Alert, RefreshControl, ScrollView, View } from 'react-native';
import type { Recording, RecordingRule, RecordingStatus } from '@/api/types';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { RuleEditSheet } from '@/components/RuleEditSheet';
import { dvr } from '@/api/dvr';
import type { RuleDraft } from '@/utils/dvrRule';
import { Chip } from '@/components/Chip';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Screen, ScreenHeader } from '@/components/Screen';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { T } from '@/components/Text';
import { useApi } from '@/state/session';
import { useTheme } from '@/theme';
import { formatBytes, formatDay, formatTime } from '@/utils/format';
import { on } from '@/utils/events';
import { playItem } from '@/utils/nav';
import { t as tr } from '@/i18n';
import { weekdayNames } from '@/utils/format';
import { useStackBottomSpace } from '@/components/StackSpace';


/** Rule filters (priority, weekdays, time window, repeats) in one line. */
function ruleFilters(rule: RecordingRule): string {
  const parts: string[] = [tr('web.dvr.priorityN', { value: rule.priority })];
  const days = rule.daysOfWeek;
  if (days && days.length && days.length < 7) {
    const sorted = [...days].sort((a, b) => a - b);
    const key = sorted.join(',');
    parts.push(key === '1,2,3,4,5' ? tr('app.recordings.weekdays') : key === '0,6' ? tr('app.recordings.weekends') : sorted.map((d) => weekdayNames('short')[d] ?? '?').join(', '));
  } else parts.push(tr('app.recordings.anyDay'));
  if (rule.timeFrom || rule.timeTo) parts.push(`${rule.timeFrom ?? '00:00'}–${rule.timeTo ?? '24:00'}`);
  else parts.push(tr('app.recordings.anyTime'));
  parts.push(rule.skipRepeats ? tr('app.recordings.skipsRepeats') : tr('app.recordings.recordsRepeats'));
  return parts.join(' · ');
}

/** A finished or failed recording is deleted (trash icon); a scheduled or running one is cancelled. */
const deletes = (r: Recording) => r.status === 'completed' || r.status === 'failed';

const GROUPS: { status: RecordingStatus; title: string }[] = [
  { status: 'recording', get title() { return tr('web.dvr.recordingNow'); } },
  { status: 'scheduled', get title() { return tr('admin.backups.scheduled'); } },
  { status: 'completed', get title() { return tr('web.dvr.recorded'); } },
  { status: 'failed', get title() { return tr('admin.serverImport.failed'); } },
];

export default function RecordingsScreen() {
  const t = useTheme();
  const bottomSpace2 = useStackBottomSpace(t.space.xxl);
  const bottomSpace = useStackBottomSpace(t.space.xxl * 2);
  const api = useApi();
  const recs = useQuery('dvr:recordings', (a) => a.recordings());
  const rules = useQuery('dvr:rules', (a) => a.rules());
  const [tab, setTab] = useState<'recordings' | 'rules'>('recordings');
  const [prioritizing, setPrioritizing] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [editing, setEditing] = useState<RuleDraft | null>(null);
  const defaults = useQuery('dvr:defaults', (a) => a.dvrDefaults(), { staleMs: 300000 });
  const pad = { before: defaults.data?.paddingBeforeMin ?? 1, after: defaults.data?.paddingAfterMin ?? 5 };
  const newRule = () => setEditing({ newOnly: true, paddingBeforeMin: pad.before, paddingAfterMin: pad.after, enabled: true, priority: 50, skipRepeats: true });
  const toggleRule = async (rule: RecordingRule) => {
    rules.setData((prev) => prev?.map((x) => (x.id === rule.id ? { ...x, enabled: !rule.enabled } : x)));
    try {
      const u = await dvr(api).updateRule(rule.id, { enabled: !rule.enabled });
      rules.setData((prev) => prev?.map((x) => (x.id === u.id ? u : x)));
    } catch (e) {
      rules.setData((prev) => prev?.map((x) => (x.id === rule.id ? rule : x)));
      setActionError(e instanceof Error ? e.message : String(e));
    }
  };

  /** PATCH priority 100: always wins a tuner conflict. The server re-plans, so reload the list. */
  const makeTopPriority = async (r: Recording) => {
    setPrioritizing(r.id);
    setActionError(null);
    try {
      await api.updateRecording(r.id, { priority: 100 });
      await recs.refresh();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : tr('app.recordings.couldNotChangePriority'));
    } finally {
      setPrioritizing(null);
    }
  };

  const setRecs = recs.setData;
  useEffect(
    () =>
      on('recording', (r) =>
        setRecs((prev) => {
          const list = prev ?? [];
          return list.some((x) => x.id === r.id) ? list.map((x) => (x.id === r.id ? r : x)) : [r, ...list];
        }),
      ),
    [setRecs],
  );

  const grouped = useMemo(() => {
    const list = (recs.data ?? []).filter((r) => r.status !== 'cancelled');
    return GROUPS.map((g) => ({ ...g, items: list.filter((r) => r.status === g.status).sort((a, b) => (g.status === 'completed' ? b.start.localeCompare(a.start) : a.start.localeCompare(b.start))) })).filter((g) => g.items.length);
  }, [recs.data]);

  const remove = (r: Recording) => {
    const doIt = async () => {
      recs.setData((prev) => prev?.filter((x) => x.id !== r.id));
      try {
        await api.deleteRecording(r.id);
      } catch {
        void recs.refresh();
      }
    };
    // TV: cancelling a scheduled recording is one press, but a finished one (a file) is deleted only after asking.
    if (t.isTV && r.status !== 'completed') return void doIt();
    Alert.alert(deletes(r) ? tr('app.recordings.deleteRecording') : tr('app.recordings.cancelRecording'), r.title, [
      { text: tr('app.recordings.keep'), style: 'cancel' },
      { text: deletes(r) ? tr('item.delete') : tr('web.dvr.cancelRecording'), style: 'destructive', onPress: doIt },
    ]);
  };

  // Like recordings, a series rule goes only after asking (it was deleted with one tap).
  const removeRule = (rule: RecordingRule) =>
    Alert.alert(tr('web.dvr.deleteSeriesRuleTitlematch', { titleMatch: rule.titleMatch }), undefined, [
      { text: tr('player.cancel'), style: 'cancel' },
      {
        text: tr('item.delete'),
        style: 'destructive',
        onPress: async () => {
          rules.setData((prev) => prev?.filter((x) => x.id !== rule.id));
          await api.deleteRule(rule.id).catch(() => rules.refresh());
        },
      },
    ]);

  const rowStyle = { flexDirection: 'row', alignItems: 'center', gap: t.space.md, padding: t.space.md, borderRadius: t.radius, backgroundColor: t.colors.surface } as const;

  return (
    <Screen>
      <ScreenHeader title={tr('nav.recordings')} />
      <View style={{ flexDirection: 'row', gap: t.space.sm, paddingHorizontal: t.space.gutter, paddingBottom: t.space.sm }}>
        <Chip label={tr('nav.recordings')} selected={tab === 'recordings'} onPress={() => setTab('recordings')} hasTVPreferredFocus />
        <Chip label={tr('web.dvr.seriesRules')} selected={tab === 'rules'} onPress={() => setTab('rules')} />
        {tab === 'rules' ? <Chip label={tr('web.dvr.newRule')} icon="add" onPress={newRule} /> : null}
      </View>
      {tab === 'recordings' ? (
        recs.loading && !recs.data ? (
          <Loading />
        ) : recs.error && !recs.data ? (
          <ErrorState error={recs.error} onRetry={recs.refresh} />
        ) : !grouped.length ? (
          <EmptyState icon="recording-outline" title={tr('app.recordings.noRecordings')} message={tr('app.recordings.openTheTvGuide')} />
        ) : (
          <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottomSpace, gap: t.space.lg }} refreshControl={t.isTV ? undefined : <RefreshControl refreshing={recs.refreshing} onRefresh={recs.refresh} tintColor={t.colors.primary} />}>
            {actionError ? <T tone="danger">{actionError}</T> : null}
            {grouped.map((g) => (
              <View key={g.status} style={{ gap: t.space.sm }}>
                <T variant="heading">{g.title}</T>
                {g.items.map((r) => (
                  <View key={r.id} style={{ gap: t.space.xs }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
                      {/* Only a recording with a file plays; the others are plain rows on touch screens (TV keeps them focusable for the D-pad). */}
                      {r.itemId || t.isTV ? (
                        <Focusable
                          onPress={r.itemId ? () => playItem(r.itemId!) : undefined}
                          containerStyle={{ flex: 1 }}
                          focusScale={t.isTV ? 1.02 : 1}
                          style={rowStyle}
                        >
                          <RecordingInfo r={r} />
                        </Focusable>
                      ) : (
                        <View accessible style={[rowStyle, { flex: 1 }]}>
                          <RecordingInfo r={r} />
                        </View>
                      )}
                      <Button
                        icon={deletes(r) ? 'trash-outline' : 'close'}
                        variant="secondary"
                        onPress={() => remove(r)}
                        accessibilityLabel={tr(deletes(r) ? 'app.recordings.deleteNamed' : 'app.recordings.cancelNamed', { title: r.title })}
                      />
                    </View>
                    {r.conflict && r.status === 'scheduled' ? (
                      <View style={{ gap: t.space.sm, padding: t.space.md, borderRadius: t.radius, backgroundColor: t.alpha(t.colors.danger, 0.1), borderWidth: 1, borderColor: t.alpha(t.colors.danger, 0.35) }}>
                        <T variant="small">
                          {tr('app.recordings.notEnoughTunersOr')}
                          {r.priority < 100 ? ` ${tr('app.recordings.orYouMakeIt')}` : `. ${tr('app.recordings.otherTopPriority')}`}
                        </T>
                        {r.priority < 100 ? <Button label={tr('web.dvr.makeTopPriority')} icon="arrow-up-circle-outline" size="sm" onPress={() => void makeTopPriority(r)} loading={prioritizing === r.id} /> : null}
                      </View>
                    ) : null}
                  </View>
                ))}
              </View>
            ))}
          </ScrollView>
        )
      ) : (
        <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottomSpace2, gap: t.space.sm }}>
          {rules.loading && !rules.data ? (
            <Loading />
          ) : rules.error && !rules.data ? (
            <ErrorState error={rules.error} onRetry={rules.refresh} />
          ) : !rules.data?.length ? <EmptyState icon="repeat" title={tr('web.dvr.noSeriesRules')} message={tr('app.recordings.chooseRecordSeriesOn')} /> : null}
          {actionError && tab === 'rules' ? <T tone="danger">{actionError}</T> : null}
          {rules.data?.map((rule) => (
            <View key={rule.id} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, padding: t.space.md, borderRadius: t.radius, backgroundColor: t.colors.surface, opacity: rule.enabled ? 1 : 0.7 }}>
              <Focusable onPress={() => setEditing(rule)} accessibilityRole="button" accessibilityLabel={tr('web.dvr.editRuleTitlematch', { titleMatch: rule.titleMatch })} containerStyle={{ flex: 1 }} focusScale={t.isTV ? 1.02 : 1} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
              <Icon name="repeat" color={t.colors.primary} />
              <View style={{ flex: 1 }}>
                <T weight="700">“{rule.titleMatch}”</T>
                <T variant="small" tone="muted">
                  {rule.channelId ? tr('app.recordings.thisChannel') : tr('web.dvr.anyChannel')} · {rule.newOnly ? tr('web.dvr.newEpisodesOnly') : tr('web.dvr.allAirings')}
                  {rule.keepLatest ? ` ${tr('app.recordings.keep2', { keepLatest: rule.keepLatest })}` : ''}
                  {!rule.enabled ? ` ${tr('app.recordings.paused')}` : ''}
                </T>
                <T variant="small" tone="muted">
                  {ruleFilters(rule)}
                </T>
              </View>
              </Focusable>
              <Button
                icon={rule.enabled ? 'pause-outline' : 'play-outline'}
                variant="secondary"
                // A switch, as on the web: "Rule “X” enabled, on / off" (the label alone said "enabled" for a paused rule too).
                checked={rule.enabled}
                accessibilityLabel={tr('web.dvr.ruleTitlematchEnabled', { titleMatch: rule.titleMatch })}
                onPress={() => void toggleRule(rule)}
              />
              <Button
                icon="trash-outline"
                variant="secondary"
                accessibilityLabel={tr('app.recordings.deleteRule')}
                onPress={() => removeRule(rule)}
              />
            </View>
          ))}
        </ScrollView>
      )}
      <RuleEditSheet
        rule={editing}
        pad={pad}
        onClose={() => setEditing(null)}
        onSaved={(r) => {
          setEditing(null);
          rules.setData((prev) => (prev?.some((x) => x.id === r.id) ? prev.map((x) => (x.id === r.id ? r : x)) : [...(prev ?? []), r]));
          void recs.refresh();
        }}
      />
    </Screen>
  );
}

/** A recording's status icon, title, badges, channel and time. */
function RecordingInfo({ r }: { r: Recording }) {
  const t = useTheme();
  return (
    <>
      <Icon name={r.status === 'recording' ? 'radio-button-on' : r.status === 'completed' ? 'play-circle' : r.status === 'failed' ? 'alert-circle' : 'time-outline'} color={r.status === 'recording' || r.status === 'failed' ? t.colors.danger : t.colors.primary} />
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
          <T weight="700" numberOfLines={1} style={{ flexShrink: 1 }}>
            {r.title}
          </T>
          {r.conflict ? <Badge label={tr('web.dvr.conflict')} color={t.colors.danger} /> : null}
          {r.priority >= 100 && r.status === 'scheduled' ? <Badge label={tr('app.recordings.topPriority')} color={t.colors.primary} /> : null}
        </View>
        <T variant="small" tone="muted" numberOfLines={1}>
          {r.channelName} · {formatDay(r.start)} {formatTime(r.start)}–{formatTime(r.end)}
          {r.sizeBytes ? ` · ${formatBytes(r.sizeBytes)}` : ''}
        </T>
        {r.error ? (
          <T variant="small" tone="danger" numberOfLines={2}>
            {r.error}
          </T>
        ) : null}
      </View>
    </>
  );
}

function Badge({ label, color }: { label: string; color: string }) {
  const t = useTheme();
  return (
    <View style={{ backgroundColor: t.alpha(color, 0.18), borderRadius: 999, paddingHorizontal: t.isTV ? t.s(10) : 8, paddingVertical: 2 }}>
      <T variant="caption" weight="800" color={color} style={{ letterSpacing: 0 }}>
        {label}
      </T>
    </View>
  );
}
