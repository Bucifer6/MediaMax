import * as DocumentPicker from 'expo-document-picker';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import type { BackupInfo, ServerSettings } from '@/api/types';
import type { PickedFile } from '@/api/admin';
import { useAdminApi } from '@/api/admin';
import { invalidate, useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { SettingSection } from '@/components/SettingRow';
import { Sheet } from '@/components/Sheet';
import { T } from '@/components/Text';
import { relativeTime } from '@/admin/format';
import { RestartBanner } from '@/admin/RestartBanner';
import { confirmWordMatches } from '@/admin/system';
import { Actions, AdminPage, Badge, Body, Card, confirmAction, Heading, Note, notify, NumberField, showError, TextField, type Tone } from '@/admin/ui';
import { useTheme } from '@/theme';
import { formatBytes, formatDate, formatTime } from '@/utils/format';
import { t as tr } from '@/i18n';

const REASONS = (r: string): { label: string; tone: Tone } =>
  ({
    manual: { label: tr('admin.guideAdmin.manual'), tone: 'primary' as Tone },
    scheduled: { label: tr('admin.backups.scheduled'), tone: 'muted' as Tone },
    'pre-restore': { label: tr('admin.backups.beforeRestore'), tone: 'warning' as Tone },
  })[r] ?? { label: r, tone: 'muted' };

const when = (iso: string) => `${formatDate(iso)} ${formatTime(iso)}`;

type Target = { kind: 'backup'; backup: BackupInfo } | { kind: 'file'; file: PickedFile };

/** Restoring replaces everything, so the admin types a word to confirm. */
function RestoreSheet({ target, onCancel, onConfirm }: { target: Target | null; onCancel: () => void; onConfirm: () => void }) {
  const [text, setText] = useState('');
  useEffect(() => {
    if (target) setText('');
  }, [target]);
  const word = tr('admin.backups.restoreWord');
  const ok = confirmWordMatches(text, word);
  const what = target?.kind === 'backup' ? tr('admin.backups.theBackupFrom', { value: when(target.backup.createdAt) }) : target?.kind === 'file' ? target.file.name : '';
  return (
    <Sheet visible={!!target} onClose={onCancel} title={tr('admin.backups.restoreThisBackup')}>
      <T>
        {tr('admin.backups.restoring')} <T weight="700">{what}</T> {tr('admin.backups.replaces')} <T weight="700">{tr('admin.backups.all')}</T> {tr('admin.backups.currentUsersSettingsWatch')}
      </T>
      <T variant="small" tone="muted">
        {tr('admin.backups.aBeforeRestoreBackup')}
      </T>
      <View style={{ marginHorizontal: -16 }}>
        <SettingSection>
          <TextField label={`${tr('web.requests.type')} “${word}” ${tr('admin.backups.toConfirm')}`} value={text} onChange={setText} />
        </SettingSection>
      </View>
      <Button label={tr('admin.backups.restore')} variant="danger" disabled={!ok} onPress={onConfirm} block />
    </Sheet>
  );
}

function ScheduleSection() {
  const admin = useAdminApi();
  const settings = useQuery('admin:settings', () => admin.settings(), { staleMs: 0 });
  const [b, setB] = useState<ServerSettings['backups'] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (settings.data) setB(settings.data.backups ?? { intervalDays: 7, keep: 5 });
  }, [settings.data]);
  const saved = settings.data?.backups;
  const dirty = !!b && (b.intervalDays !== saved?.intervalDays || b.keep !== saved?.keep);
  const save = async () => {
    if (!b) return;
    setBusy(true);
    try {
      const s = await admin.saveSettings({ backups: b });
      settings.setData(() => s);
      invalidate('admin:settings');
      notify(tr('admin.backups.backupScheduleSaved'));
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Heading>{tr('admin.backups.automaticBackups')}</Heading>
      <Note>{tr('admin.backups.backupsIncludeTheDatabase')}</Note>
      <Body q={settings}>
        {() =>
          b ? (
            <>
              <SettingSection>
                <NumberField label={tr('admin.backups.backUpEveryDays')} hint={tr('admin.backups.0TurnsAutomaticBackups')} value={b.intervalDays} rules={{ min: 0, max: 365, integer: true }} onChange={(v) => v != null && setB({ ...b, intervalDays: v })} />
                <NumberField label={tr('admin.backups.keepTheNewest')} hint={tr('admin.backups.olderAutomaticBackupsAre')} value={b.keep} rules={{ min: 1, max: 100, integer: true }} onChange={(v) => v != null && setB({ ...b, keep: v })} />
              </SettingSection>
              <Actions>
                <Button label={tr('admin.backups.saveSchedule')} size="sm" disabled={!dirty} loading={busy} onPress={() => void save()} />
              </Actions>
            </>
          ) : null
        }
      </Body>
    </>
  );
}

/** Admin → Backups: back up now, restore a backup (or a .tar.gz from the phone), delete, and the schedule. */
export default function AdminBackups() {
  const t = useTheme();
  const admin = useAdminApi();
  const q = useQuery('admin:backups', () => admin.backups(), { staleMs: 0 });
  const [creating, setCreating] = useState(false);
  const [target, setTarget] = useState<Target | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [restartNeeded, setRestartNeeded] = useState(false);

  const create = async () => {
    setCreating(true);
    try {
      const b = await admin.createBackup();
      q.setData((l) => [b, ...(l ?? []).filter((x) => x.id !== b.id)]);
      notify(tr('admin.backups.backupCreated'));
    } catch (e) {
      showError(e);
    } finally {
      setCreating(false);
    }
  };
  const remove = async (b: BackupInfo) => {
    if (!(await confirmAction(tr('admin.backups.deleteThisBackup'), tr('admin.backups.valueValue2ThisCant', { value: when(b.createdAt), value2: formatBytes(b.sizeBytes) }), tr('admin.backups.deleteBackup')))) return;
    try {
      await admin.deleteBackup(b.id);
      q.setData((l) => (l ?? []).filter((x) => x.id !== b.id));
    } catch (e) {
      showError(e);
    }
  };
  const pickFile = async () => {
    const pick = await DocumentPicker.getDocumentAsync({ type: ['application/gzip', 'application/x-gzip', 'application/x-tar', 'application/octet-stream', '*/*'], copyToCacheDirectory: true }).catch(() => null);
    const asset = pick && !pick.canceled ? pick.assets[0] : null;
    if (!asset) return;
    setTarget({ kind: 'file', file: { uri: asset.uri, name: asset.name, type: asset.mimeType ?? 'application/gzip' } });
  };
  const doRestore = async () => {
    const x = target;
    if (!x) return;
    setTarget(null);
    setRestoring(true);
    try {
      const r = x.kind === 'backup' ? await admin.restoreBackup(x.backup.id) : await admin.restoreUpload(x.file);
      if (r.restartRequired) setRestartNeeded(true);
      notify(tr('admin.backups.restoreStagedRestartVibe'));
      void q.refresh();
    } catch (e) {
      showError(e);
    } finally {
      setRestoring(false);
    }
  };

  return (
    <AdminPage
      title={tr('admin.backups.backups')}
      subtitle={tr('admin.backups.snapshotsOfYourServers')}
      refreshing={q.refreshing}
      onRefresh={() => void q.refresh()}
    >
      <Actions>
        <Button icon="server-outline" label={tr('admin.backups.backUpNow')} size="sm" loading={creating} onPress={() => void create()} />
        <Button icon="cloud-upload-outline" label={tr('admin.backups.restoreFromFile')} size="sm" variant="secondary" disabled={restoring} onPress={() => void pickFile()} />
      </Actions>
      {restartNeeded ? <RestartBanner message={tr('admin.backups.theRestoreIsApplied')} onBack={() => setRestartNeeded(false)} /> : null}
      {restoring ? (
        <View style={{ flexDirection: 'row', gap: t.space.sm, alignItems: 'center', padding: t.space.md }}>
          <ActivityIndicator color={t.colors.primary} />
          <T variant="small">{tr('admin.backups.uploadingAndCheckingThe')}</T>
        </View>
      ) : null}
      <Body q={q} empty={{ when: (d) => !d.length, title: tr('admin.backups.noBackupsYet'), message: tr('admin.backups.createOneNowOr'), icon: 'server-outline' }}>
        {(list) =>
          list.map((b) => {
            const r = REASONS(b.reason);
            return (
              <Card key={b.id}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <T weight="700">{when(b.createdAt)}</T>
                    <T variant="small" tone="muted">
                      {relativeTime(b.createdAt)} · {formatBytes(b.sizeBytes)}
                    </T>
                  </View>
                  <Badge label={r.label} tone={r.tone} />
                </View>
                <Actions>
                  <Button icon="refresh" label={tr('admin.backups.restoreThisBackup2')} size="sm" variant="secondary" disabled={restoring} onPress={() => setTarget({ kind: 'backup', backup: b })} />
                  <Button icon="trash-outline" label={tr('item.delete')} size="sm" variant="ghost" accessibilityLabel={tr('admin.backups.deleteBackup')} onPress={() => void remove(b)} />
                </Actions>
              </Card>
            );
          })
        }
      </Body>
      <Note>{tr('app.admin.backupDownloadOnWeb')}</Note>
      <ScheduleSection />
      <RestoreSheet target={target} onCancel={() => setTarget(null)} onConfirm={() => void doRestore()} />
    </AdminPage>
  );
}
