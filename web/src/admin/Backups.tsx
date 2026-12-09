import { useEffect, useRef, useState } from 'react';
import type { BackupInfo, ServerSettings } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { API_BASE, ApiRequestError } from '../api/client';
import { useToast } from '../state/toast';
import { useAsync } from '../hooks';
import { Badge, EmptyState, ErrorState, Field, Modal, Skeleton, Spinner, useConfirm } from '../components/ui';
import { Icon } from '../components/Icon';
import { formatBytes, formatDateTime, relativeTime } from '../utils/format';
import { AdminHeader } from './AdminRoutes';
import { t as tr } from '../i18n';

const REASONS: Record<string, { label: string; tone: 'primary' | 'muted' | 'warning' }> = {
  manual: { get label() { return tr('admin.guideAdmin.manual'); }, tone: 'primary' },
  scheduled: { get label() { return tr('admin.backups.scheduled'); }, tone: 'muted' },
  'pre-restore': { get label() { return tr('admin.backups.beforeRestore'); }, tone: 'warning' },
};

/** "Restart now" → POST /admin/restart, then wait for the server to go away and come back, and reload. */
export function RestartPanel({ message }: { message: string }) {
  const toast = useToast();
  const [phase, setPhase] = useState<'idle' | 'restarting' | 'stuck'>('idle');
  useEffect(() => {
    if (phase !== 'restarting') return;
    let stopped = false;
    let sawDown = false;
    const started = Date.now();
    const tick = async () => {
      if (stopped) return;
      let up = false;
      try {
        up = (await fetch(`${API_BASE}/system/info`, { cache: 'no-store' })).ok;
      } catch {
        up = false;
      }
      if (stopped) return;
      if (!up) sawDown = true;
      const elapsed = Date.now() - started;
      // Back after going away, or never seemed to go away (a very quick restart).
      if (up && (sawDown || elapsed > 15000)) {
        location.reload();
        return;
      }
      if (elapsed > 120000) {
        setPhase('stuck');
        return;
      }
      window.setTimeout(tick, 1500);
    };
    const t = window.setTimeout(tick, 1500);
    return () => {
      stopped = true;
      window.clearTimeout(t);
    };
  }, [phase]);

  const restart = async () => {
    setPhase('restarting');
    try {
      await api.admin.restart();
    } catch (e) {
      // The server may drop the connection as it exits; only a real error response stops us.
      if (e instanceof ApiRequestError && e.status !== 0 && e.status < 500) {
        toast.error(e);
        setPhase('idle');
      }
    }
  };

  return (
    <div className="restart-banner" role="status" aria-live="polite">
      <Icon name={phase === 'stuck' ? 'alert' : 'refresh'} size={20} className={phase === 'restarting' ? 'spin' : ''} />
      <div className="restart-text">
        {phase === 'idle' && <><strong>{tr('admin.backups.restartRequired')}</strong> <span>{message}</span></>}
        {phase === 'restarting' && <><strong>{tr('admin.backups.restarting')}</strong> <span>{tr('admin.backups.thisPageReloadsOnce')}</span></>}
        {phase === 'stuck' && <><strong>{tr('admin.backups.theServerHasntCome')}</strong> <span>{tr('admin.backups.vibeRestartsItselfOnly')}</span></>}
      </div>
      {phase === 'idle' && <button className="btn btn-primary" onClick={restart}><Icon name="refresh" size={16} /> {tr('admin.backups.restartNow')}</button>}
      {phase === 'restarting' && <Spinner size={20} />}
      {phase === 'stuck' && <button className="btn" onClick={() => location.reload()}>{tr('admin.backups.reloadPage')}</button>}
    </div>
  );
}

/** Restoring replaces everything, so ask the admin to type a word to confirm. */
function RestoreConfirm({ open, what, onCancel, onConfirm }: { open: boolean; what: string; onCancel: () => void; onConfirm: () => void }) {
  const [text, setText] = useState('');
  useEffect(() => {
    if (open) setText('');
  }, [open]);
  const ok = text.trim().toLowerCase() === tr('admin.backups.restoreWord').toLowerCase();
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={tr('admin.backups.restoreThisBackup')}
      size="sm"
      footer={
        <>
          <button className="btn btn-ghost" onClick={onCancel}>{tr('player.cancel')}</button>
          <button className="btn btn-danger" disabled={!ok} onClick={onConfirm}>{tr('admin.backups.restore')}</button>
        </>
      }
    >
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); if (ok) onConfirm(); }}>
        <p>{tr('admin.backups.restoring')} <strong>{what}</strong> {tr('admin.backups.replaces')} <strong>{tr('admin.backups.all')}</strong> {tr('admin.backups.currentUsersSettingsWatch')}</p>
        <p className="muted">{tr('admin.backups.aBeforeRestoreBackup')}</p>
        <Field label={<>{tr('web.requests.type')} <code>{tr('admin.backups.restoreWord')}</code> {tr('admin.backups.toConfirm')}</>}>
          <input className="input" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" spellCheck={false} autoFocus />
        </Field>
      </form>
    </Modal>
  );
}

function ScheduleCard() {
  const toast = useToast();
  const settings = useAsync(() => api.admin.settings(), []);
  const [b, setB] = useState<ServerSettings['backups'] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (settings.data) setB(settings.data.backups ?? { intervalDays: 7, keep: 5 });
  }, [settings.data]);
  if (settings.error) return <div className="settings-card"><p className="form-error">{settings.error}</p></div>;
  if (!b || !settings.data) return <div className="settings-card"><Skeleton h={90} /></div>;
  const dirty = b.intervalDays !== settings.data.backups?.intervalDays || b.keep !== settings.data.backups?.keep;
  const save = async () => {
    setBusy(true);
    try {
      settings.setData(await api.admin.saveSettingsPatch({ backups: b }));
      toast.success(tr('admin.backups.backupScheduleSaved'));
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="settings-card">
      <h2>{tr('admin.backups.automaticBackups')}</h2>
      <p className="muted">{tr('admin.backups.backupsIncludeTheDatabase')}</p>
      <div className="form-row">
        <Field label={tr('admin.backups.backUpEveryDays')} hint={tr('admin.backups.0TurnsAutomaticBackups')}>
          <input className="input" type="number" min={0} max={365} value={b.intervalDays} onChange={(e) => setB({ ...b, intervalDays: Math.max(0, Math.floor(Number(e.target.value)) || 0) })} />
        </Field>
        <Field label={tr('admin.backups.keepTheNewest')} hint={tr('admin.backups.olderAutomaticBackupsAre')}>
          <input className="input" type="number" min={1} max={100} value={b.keep} onChange={(e) => setB({ ...b, keep: Math.max(1, Math.floor(Number(e.target.value)) || 1) })} />
        </Field>
      </div>
      <div className="form-actions">
        <button className="btn btn-primary" onClick={save} disabled={!dirty || busy}>{busy ? <Spinner size={16} /> : tr('admin.backups.saveSchedule')}</button>
      </div>
    </div>
  );
}

export function BackupsAdmin() {
  const toast = useToast();
  const confirm = useConfirm();
  const backups = useAsync(() => api.admin.backups(), []);
  const [creating, setCreating] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<{ kind: 'backup'; backup: BackupInfo } | { kind: 'file'; file: File } | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [restartNeeded, setRestartNeeded] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const create = async () => {
    setCreating(true);
    try {
      const b = await api.admin.createBackup();
      backups.setData((l) => [b, ...(l ?? []).filter((x) => x.id !== b.id)]);
      toast.success(tr('admin.backups.backupCreated'));
    } catch (e) {
      toast.error(e);
    } finally {
      setCreating(false);
    }
  };
  const remove = async (b: BackupInfo) => {
    if (!(await confirm({ get title() { return tr('admin.backups.deleteThisBackup'); }, message: tr('admin.backups.valueValue2ThisCant', { value: formatDateTime(b.createdAt), value2: formatBytes(b.sizeBytes) }), get confirmLabel() { return tr('admin.backups.deleteBackup'); }, danger: true }))) return;
    try {
      await api.admin.removeBackup(b.id);
      backups.setData((l) => (l ?? []).filter((x) => x.id !== b.id));
    } catch (e) {
      toast.error(e);
    }
  };
  const download = async (id: string) => {
    try {
      location.assign(await api.admin.backupDownloadUrl(id));
    } catch (e) {
      toast.error(e);
    }
  };
  const doRestore = async () => {
    const t = restoreTarget;
    if (!t) return;
    setRestoreTarget(null);
    setRestoring(true);
    try {
      const r = t.kind === 'backup' ? await api.admin.restoreBackup(t.backup.id) : await api.admin.restoreUpload(t.file);
      if (r.restartRequired) setRestartNeeded(true);
      toast.success(tr('admin.backups.restoreStagedRestartVibe'));
      backups.reload();
    } catch (e) {
      toast.error(e);
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div>
      <AdminHeader help="admin-backups"
        title={tr('admin.backups.backups')}
        subtitle={tr('admin.backups.snapshotsOfYourServers')}
        actions={
          <>
            <button className="btn" onClick={() => fileInput.current?.click()} disabled={restoring}><Icon name="upload" size={16} /> {tr('admin.backups.restoreFromFile')}</button>
            <button className="btn btn-primary" onClick={create} disabled={creating}>{creating ? <Spinner size={16} /> : <Icon name="database" size={16} />} {tr('admin.backups.backUpNow')}</button>
          </>
        }
      />
      <input
        ref={fileInput}
        type="file"
        accept=".gz,.tgz,.tar.gz,application/gzip"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) setRestoreTarget({ kind: 'file', file: f });
        }}
      />
      {restartNeeded && <RestartPanel message={tr('admin.backups.theRestoreIsApplied')} />}
      {restoring && <div className="restart-banner"><Spinner size={18} /> <span>{tr('admin.backups.uploadingAndCheckingThe')}</span></div>}
      {backups.loading && !backups.data ? <Skeleton h={200} /> : backups.error ? <ErrorState message={backups.error} onRetry={backups.reload} /> : !backups.data?.length ? (
        <EmptyState icon="database" title={tr('admin.backups.noBackupsYet')} message={tr('admin.backups.createOneNowOr')} />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>{tr('admin.backups.date')}</th><th>{tr('item.size')}</th><th>{tr('web.requests.type')}</th><th /></tr></thead>
            <tbody>
              {backups.data.map((b) => {
                const r = REASONS[b.reason] ?? { label: b.reason, tone: 'muted' as const };
                return (
                  <tr key={b.id}>
                    <td>
                      <strong>{formatDateTime(b.createdAt)}</strong>
                      <div className="muted">{relativeTime(b.createdAt)}</div>
                    </td>
                    <td>{formatBytes(b.sizeBytes)}</td>
                    <td><Badge tone={r.tone}>{r.label}</Badge></td>
                    <td className="td-actions">
                      <div className="row-gap row-end">
                        <button className="btn btn-sm" onClick={() => void download(b.id)} aria-label={tr('admin.backups.downloadBackupFromValue', { value: formatDateTime(b.createdAt) })}><Icon name="download" size={14} /> <span className="hide-sm">{tr('item.download')}</span></button>
                        <button className="btn btn-sm" onClick={() => setRestoreTarget({ kind: 'backup', backup: b })} disabled={restoring}><Icon name="refresh" size={14} /> <span className="hide-sm">{tr('admin.backups.restoreThisBackup2')}</span></button>
                        <button className="btn-icon" onClick={() => remove(b)} aria-label={tr('admin.backups.deleteBackup')} title={tr('item.delete')}><Icon name="trash" size={16} /></button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <ScheduleCard />
      <RestoreConfirm
        open={!!restoreTarget}
        what={restoreTarget?.kind === 'backup' ? tr('admin.backups.theBackupFrom', { value: formatDateTime(restoreTarget.backup.createdAt) }) : restoreTarget?.kind === 'file' ? restoreTarget.file.name : ''}
        onCancel={() => setRestoreTarget(null)}
        onConfirm={doRestore}
      />
    </div>
  );
}
