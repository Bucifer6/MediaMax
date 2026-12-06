import { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { DiskPowerState, StorageSettings, StorageStatus } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { isClockTime } from '@/admin/extras';
import { isDirty } from '@/admin/form';
import { relativeTime } from '@/admin/format';
import { AdminPage, Badge, Badges, Card, Heading, KeyValue, Note, notify, NumberField, SaveBar, SelectField, showError, SwitchField, TextField, type Tone } from '@/admin/ui';
import { useTheme } from '@/theme';
import { getLocale, t as tr } from '@/i18n';

const DISK_TONE: Record<DiskPowerState, Tone> = { active: 'success', idle: 'primary', standby: 'muted', unknown: 'warning' };
const diskLabel = (s: DiskPowerState) =>
  s === 'active' ? tr('admin.invites.active') : s === 'idle' ? tr('admin.storage.idle') : s === 'standby' ? tr('admin.storage.standbyAsleep') : tr('admin.storage.unknown');

function fmtTime(iso: string | null) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString(getLocale(), { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  } catch {
    return new Date(iso).toLocaleString();
  }
}

function LibraryDisks({ st }: { st: StorageStatus }) {
  const t = useTheme();
  return (
    <>
      <Heading>{tr('admin.storage.librariesAmpDisks')}</Heading>
      {!st.tools.mountinfo ? <Note>{tr('admin.storage.diskDetectionNeedsLinux')}</Note> : null}
      {st.tools.mountinfo && !st.tools.hdparm && !st.tools.smartctl ? (
        <Note>{`${tr('admin.storage.neither')} hdparm ${tr('admin.storage.nor')} smartctl ${tr('admin.storage.isAvailableSoStandby')}`}</Note>
      ) : null}
      {!st.libraries.length ? <Note>{tr('admin.storage.noLibrariesYet')}</Note> : null}
      {st.libraries.map((l) => (
        <Card key={l.id}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
            <T weight="700" style={{ flex: 1 }} numberOfLines={1}>
              {l.name}
            </T>
            <T variant="caption" tone={l.watch.error ? 'danger' : 'muted'} style={{ fontWeight: '400' }}>
              {tr('admin.storage.watch')}: {l.watch.mode === 'native' ? tr('admin.storage.folders', { count: l.watch.directories }) : l.watch.mode === 'poll' ? tr('admin.storage.polling') : tr('player.off')}
            </T>
          </View>
          {l.watch.error ? (
            <T variant="caption" tone="danger">
              {l.watch.error}
            </T>
          ) : null}
          {!l.paths.length ? (
            <T variant="small" tone="muted">
              —
            </T>
          ) : null}
          {l.paths.map((p) => (
            <View key={p.path} style={{ gap: 4, paddingTop: 6, borderTopWidth: 0.5, borderTopColor: t.colors.border }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
                <T variant="small" selectable style={{ flex: 1, fontFamily: 'monospace' }} numberOfLines={2}>
                  {p.path}
                </T>
                <Badge label={diskLabel(p.state)} tone={DISK_TONE[p.state]} />
              </View>
              <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                {tr('admin.storage.mount')}: {p.mountPoint ? `${p.mountPoint} · ${p.fsType ?? ''}${p.network ? ` ${tr('admin.storage.network')}` : ''}` : '—'}
              </T>
              <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                {tr('admin.storage.disks')}:{' '}
                {p.disks.length
                  ? p.disks.map((d) => `${d.name}${d.rotational === false ? ` ${tr('admin.storage.ssd')}` : ''}${d.method ? ` (${tr('admin.storage.via', { method: d.method })})` : ''}`).join(', ')
                  : p.network
                    ? tr('admin.storage.networkShare')
                    : tr('admin.storage.unknown')}
              </T>
            </View>
          ))}
        </Card>
      ))}
    </>
  );
}

/** Disk-friendly mode (NAS spin-down): when background work may touch media disks, and what the disks are doing. */
export default function AdminStorage() {
  const t = useTheme();
  const admin = useAdminApi();
  const q = useQuery('admin:storage', () => admin.storage(), { staleMs: 0 });
  const [s, setS] = useState<StorageSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const st = q.data;
  useEffect(() => {
    if (q.data) setS(q.data.settings);
  }, [q.data]);
  const set = (p: Partial<StorageSettings>) => setS((x) => (x ? { ...x, ...p } : x));
  const dirty = isDirty(st?.settings, s);
  const badStart = !!s && !isClockTime(s.windowStart);
  const badEnd = !!s && !isClockTime(s.windowEnd);

  const save = async () => {
    if (!s) return;
    if (s.diskFriendly && (badStart || badEnd)) return showError(new Error(tr('app.admin.timeFormatHint')));
    setSaving(true);
    try {
      const next = await admin.saveStorage({ ...s, windowStart: s.windowStart.trim(), windowEnd: s.windowEnd.trim() });
      q.setData(() => next);
      notify(tr('admin.storage.storageSettingsSaved'));
    } catch (e) {
      showError(e);
    } finally {
      setSaving(false);
    }
  };
  const runDeferred = async () => {
    setRunning(true);
    try {
      await admin.runDeferred();
      notify(tr('admin.storage.runningPostponedWorkNow'));
      setTimeout(() => void q.refresh(), 1500);
    } catch (e) {
      showError(e);
    } finally {
      setRunning(false);
    }
  };

  return (
    <AdminPage
      title={tr('admin.storage.storageDiskSpinDown')}
      loading={!st && !q.error}
      error={!st ? q.error : null}
      onRetry={() => void q.refresh()}
      refreshing={q.refreshing}
      onRefresh={() => void q.refresh()}
      footer={<SaveBar dirty={dirty} saving={saving} onSave={() => void save()} onDiscard={() => st && setS(st.settings)} />}
    >
      {st && s ? (
        <>
          <Note>{tr('admin.storage.letNasHardDrives')}</Note>
          <SettingSection title={tr('admin.storage.diskFriendlyMode')}>
            <SwitchField label={tr('admin.storage.onlyTouchMediaDisks')} hint={tr('admin.storage.libraryScansThumbnailsScrub')} value={s.diskFriendly} onChange={(v) => set({ diskFriendly: v })} />
            <TextField
              label={tr('admin.storage.windowStarts')}
              hint={tr('admin.storage.serverTimeTimezone', { timeZone: st.timeZone })}
              placeholder="02:00"
              value={s.windowStart}
              onChange={(v) => set({ windowStart: v })}
              keyboardType="numbers-and-punctuation"
              editable={s.diskFriendly}
              maxLength={5}
              error={s.diskFriendly && badStart ? tr('app.admin.timeFormatHint') : undefined}
            />
            <TextField
              label={tr('admin.storage.windowEnds')}
              hint={tr('admin.storage.mayWrapPastMidnight')}
              placeholder="06:00"
              value={s.windowEnd}
              onChange={(v) => set({ windowEnd: v })}
              keyboardType="numbers-and-punctuation"
              editable={s.diskFriendly}
              maxLength={5}
              error={s.diskFriendly && badEnd ? tr('app.admin.timeFormatHint') : undefined}
            />
            <SwitchField label={tr('admin.storage.piggybackOnAwakeDisks')} hint={tr('admin.storage.whenSomeoneStartsA')} value={s.piggyback} onChange={(v) => set({ piggyback: v })} />
            <SwitchField label={tr('admin.storage.checkWhetherDisksAre')} hint={tr('admin.storage.usesHdparmCOr')} value={s.checkDiskState} onChange={(v) => set({ checkDiskState: v })} />
            <SelectField
              label={tr('admin.storage.detectNewFiles')}
              hint={tr('admin.storage.nativeUsesInotifyFsevents')}
              value={s.watchMode}
              options={[
                { value: 'auto', label: tr('admin.storage.automaticLocalDisksNative') },
                { value: 'native', label: tr('admin.storage.nativeFileChangeNotifications') },
                { value: 'poll', label: tr('admin.storage.pollFolderTimestampsNetwork') },
                { value: 'off', label: tr('admin.storage.offScheduledScansOnly') },
              ]}
              onChange={(v) => set({ watchMode: v })}
            />
            {s.watchMode === 'poll' || s.watchMode === 'auto' ? (
              <NumberField label={tr('admin.storage.pollEveryMinutes')} hint={tr('admin.storage.atLeast60Polling')} value={s.pollIntervalMinutes} rules={{ min: 60, integer: true }} onChange={(v) => set({ pollIntervalMinutes: v ?? 60 })} />
            ) : null}
          </SettingSection>

          <Card>
            <KeyValue
              label={tr('admin.storage.window')}
              value={
                !st.settings.diskFriendly ? (
                  tr('admin.storage.diskFriendlyModeIs')
                ) : st.inWindow ? (
                  <Badge label={tr('admin.storage.openNow')} tone="success" />
                ) : (
                  `${tr('admin.storage.closed')} · ${tr('admin.storage.opens', { value: fmtTime(st.nextWindowAt) })}`
                )
              }
            />
            <T variant="small" weight="600">
              {tr('admin.storage.postponed')}
            </T>
            {st.deferred.length || st.piggybackRunning ? (
              <Badges>
                {st.deferred.map((d) => (
                  <Badge
                    key={d.taskId}
                    tone="warning"
                    label={`${d.name} ${tr('admin.storage.since')} ${relativeTime(d.since)}${d.doneDisks.length ? ` ${tr('admin.storage.diskSDone', { doneDisks: d.doneDisks.length })}` : ''}`}
                  />
                ))}
                {st.piggybackRunning ? <Badge tone="primary" label={tr('admin.storage.runningForPiggybackrunning', { piggybackRunning: st.piggybackRunning })} /> : null}
              </Badges>
            ) : (
              <T variant="small" tone="muted">
                {tr('admin.storage.nothingWaiting')}
              </T>
            )}
            {st.deferred.length ? (
              <View style={{ flexDirection: 'row', gap: t.space.sm }}>
                <Button icon="play" label={tr('admin.serverSettings.runNow')} size="sm" variant="secondary" loading={running} onPress={() => void runDeferred()} />
              </View>
            ) : null}
          </Card>

          <LibraryDisks st={st} />

          <Heading>{tr('admin.storage.keepVibesOwnFiles')}</Heading>
          <Card>
            <T variant="small" tone="muted">
              {tr('admin.storage.artworkThumbnailsScrubPreviews')}
            </T>
            <KeyValue label={tr('admin.storage.dataFolder')} value={st.dataDir} mono />
            <KeyValue label={tr('admin.storage.transcodeFolder')} value={st.transcodeDir} mono />
            <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
              {`${tr('admin.storage.synologyPutTheseOn')}/mnt/cache/appdata${tr('admin.storage.not')} /mnt/user${tr('admin.storage.truenasAnSsdPool')}`}
            </T>
          </Card>
        </>
      ) : null}
    </AdminPage>
  );
}
