import { useEffect, useState } from 'react';
import type { DiskPowerState, StorageSettings, StorageStatus } from '@mediamax/shared';
import { smartHomeApi } from '../api/smarthome';
import { useToast } from '../state/toast';
import { useAsync } from '../hooks';
import { Badge, ErrorState, Field, Skeleton, Spinner, Switch } from '../components/ui';
import { Icon } from '../components/Icon';
import { relativeTime } from '../utils/format';
import { AdminHeader } from './AdminRoutes';
import { formatLocale, t as tr } from '../i18n';

const DISK_TONE: Record<DiskPowerState, 'success' | 'muted' | 'primary' | 'warning'> = { active: 'success', idle: 'primary', standby: 'muted', unknown: 'warning' };
const DISK_LABEL: Record<DiskPowerState, string> = { get active() { return tr('admin.invites.active'); }, get idle() { return tr('admin.storage.idle'); }, get standby() { return tr('admin.storage.standbyAsleep'); }, get unknown() { return tr('admin.storage.unknown'); } };

function fmtTime(iso: string | null) {
  if (!iso) return '';
  return new Date(iso).toLocaleString(formatLocale(), { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}

export function StorageAdmin() {
  const toast = useToast();
  const status = useAsync(() => smartHomeApi.storage(), []);
  const [s, setS] = useState<StorageSettings | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (status.data) setS(status.data.settings);
  }, [status.data]);
  const set = (p: Partial<StorageSettings>) => setS((x) => (x ? { ...x, ...p } : x));
  const dirty = !!s && !!status.data && JSON.stringify(s) !== JSON.stringify(status.data.settings);
  const st: StorageStatus | undefined = status.data;

  const save = async () => {
    if (!s) return;
    setSaving(true);
    try {
      status.setData(await smartHomeApi.saveStorage(s));
      toast.success(tr('admin.storage.storageSettingsSaved'));
    } catch (e) {
      toast.error(e);
    } finally {
      setSaving(false);
    }
  };
  const runDeferred = async () => {
    try {
      await smartHomeApi.runDeferred();
      toast.success(tr('admin.storage.runningPostponedWorkNow'));
      window.setTimeout(() => status.reload(), 1500);
    } catch (e) {
      toast.error(e);
    }
  };

  return (
    <div>
      <AdminHeader help="admin-storage"
        title={tr('admin.storage.storageDiskSpinDown')}
        subtitle={tr('admin.storage.letNasHardDrives')}
        actions={
          <>
            <button className="btn" onClick={status.reload}><Icon name="refresh" size={16} /> {tr('admin.guideAdmin.refresh')}</button>
            <button className="btn btn-primary" onClick={save} disabled={!dirty || saving}>{saving ? <Spinner size={18} /> : tr('admin.remoteAccess.saveChanges')}</button>
          </>
        }
      />
      {status.loading && !st ? <Skeleton h={320} /> : status.error ? <ErrorState message={status.error} onRetry={status.reload} /> : st && s ? (
        <>
          <div className="settings-card">
            <h2><Icon name="clock" size={18} /> {tr('admin.storage.diskFriendlyMode')}</h2>
            <div className="form-grid">
              <Switch checked={s.diskFriendly} onChange={(v) => set({ diskFriendly: v })} label={tr('admin.storage.onlyTouchMediaDisks')}
                hint={tr('admin.storage.libraryScansThumbnailsScrub')} />
              <div className="form-row">
                <Field label={tr('admin.storage.windowStarts')} hint={tr('admin.storage.serverTimeTimezone', { timeZone: st.timeZone })}>
                  <input className="input" type="time" value={s.windowStart} onChange={(e) => set({ windowStart: e.target.value })} disabled={!s.diskFriendly} />
                </Field>
                <Field label={tr('admin.storage.windowEnds')} hint={tr('admin.storage.mayWrapPastMidnight')}>
                  <input className="input" type="time" value={s.windowEnd} onChange={(e) => set({ windowEnd: e.target.value })} disabled={!s.diskFriendly} />
                </Field>
              </div>
              <Switch checked={s.piggyback} onChange={(v) => set({ piggyback: v })} label={tr('admin.storage.piggybackOnAwakeDisks')}
                hint={tr('admin.storage.whenSomeoneStartsA')} />
              <Switch checked={s.checkDiskState} onChange={(v) => set({ checkDiskState: v })} label={tr('admin.storage.checkWhetherDisksAre')}
                hint={tr('admin.storage.usesHdparmCOr')} />
              <div className="form-row">
                <Field label={tr('admin.storage.detectNewFiles')} hint={tr('admin.storage.nativeUsesInotifyFsevents')}>
                  <select className="select" value={s.watchMode} onChange={(e) => set({ watchMode: e.target.value as StorageSettings['watchMode'] })}>
                    <option value="auto">{tr('admin.storage.automaticLocalDisksNative')}</option>
                    <option value="native">{tr('admin.storage.nativeFileChangeNotifications')}</option>
                    <option value="poll">{tr('admin.storage.pollFolderTimestampsNetwork')}</option>
                    <option value="off">{tr('admin.storage.offScheduledScansOnly')}</option>
                  </select>
                </Field>
                <Field label={tr('admin.storage.pollEveryMinutes')} hint={tr('admin.storage.atLeast5Polling')}>
                  <input className="input" type="number" min={5} step={5} value={s.pollIntervalMinutes} disabled={s.watchMode !== 'poll' && s.watchMode !== 'auto'} onChange={(e) => set({ pollIntervalMinutes: Number(e.target.value) || 5 })} />
                </Field>
              </div>
            </div>
            <dl className="kv-list">
              <dt>{tr('admin.storage.window')}</dt>
              <dd>{!st.settings.diskFriendly ? <span className="muted">{tr('admin.storage.diskFriendlyModeIs')}</span> : st.inWindow ? <Badge tone="success">{tr('admin.storage.openNow')}</Badge> : <><Badge tone="muted">{tr('admin.storage.closed')}</Badge><span className="muted">{tr('admin.storage.opens', { value: fmtTime(st.nextWindowAt) })}</span></>}</dd>
              <dt>{tr('admin.storage.postponed')}</dt>
              <dd>
                {st.deferred.length ? st.deferred.map((d) => <Badge key={d.taskId} tone="warning">{d.name} {tr('admin.storage.since')} {relativeTime(d.since)}{d.doneDisks.length ? ` ${tr('admin.storage.diskSDone', { doneDisks: d.doneDisks.length })}` : ''}</Badge>) : <span className="muted">{tr('admin.storage.nothingWaiting')}</span>}
                {st.piggybackRunning && <Badge tone="primary">{tr('admin.storage.runningForPiggybackrunning', { piggybackRunning: st.piggybackRunning })}</Badge>}
                {st.deferred.length > 0 && <button className="btn btn-sm" onClick={runDeferred}><Icon name="play" size={14} /> {tr('admin.serverSettings.runNow')}</button>}
              </dd>
            </dl>
          </div>

          <div className="settings-card">
            <h2><Icon name="database" size={18} /> {tr('admin.storage.librariesAmpDisks')}</h2>
            {!st.tools.mountinfo && <p className="muted">{tr('admin.storage.diskDetectionNeedsLinux')}</p>}
            {st.tools.mountinfo && !st.tools.hdparm && !st.tools.smartctl && <p className="muted">{tr('admin.storage.neither')} <code>hdparm</code> {tr('admin.storage.nor')} <code>smartctl</code> {tr('admin.storage.isAvailableSoStandby')}</p>}
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>{tr('roulette.library')}</th><th>{tr('admin.storage.folder')}</th><th>{tr('admin.storage.mount')}</th><th>{tr('admin.storage.disks')}</th><th>{tr('admin.storage.state')}</th><th>{tr('admin.storage.watch')}</th></tr></thead>
                <tbody>
                  {st.libraries.flatMap((l) => (l.paths.length ? l.paths : [null]).map((p, i) => (
                    <tr key={`${l.id}-${i}`}>
                      <td>{i === 0 ? <strong>{l.name}</strong> : null}</td>
                      <td><code>{p?.path ?? '—'}</code></td>
                      <td>{p?.mountPoint ? <><code>{p.mountPoint}</code> <span className="muted">{p.fsType}{p.network ? ` ${tr('admin.storage.network')}` : ''}</span></> : <span className="muted">—</span>}</td>
                      <td>{p?.disks.length ? p.disks.map((d) => <span key={d.name} title={d.method ? tr('admin.storage.via', { method: d.method }) : undefined}><code>{d.name}</code>{d.rotational === false ? ` ${tr('admin.storage.ssd')}` : ''} </span>) : <span className="muted">{p?.network ? tr('admin.storage.networkShare') : tr('admin.storage.unknown')}</span>}</td>
                      <td>{p ? <Badge tone={DISK_TONE[p.state]}>{DISK_LABEL[p.state]}</Badge> : null}</td>
                      <td>{i === 0 ? (l.watch.mode === 'native' ? <span title={l.watch.error ?? undefined}>{tr('admin.storage.folders', { count: l.watch.directories })}{l.watch.error ? <> · <span className="form-error">{l.watch.error}</span></> : null}</span> : <span className="muted">{l.watch.mode === 'poll' ? tr('admin.storage.polling') : tr('player.off')}</span>) : null}</td>
                    </tr>
                  )))}
                  {!st.libraries.length && <tr><td colSpan={6} className="muted">{tr('admin.storage.noLibrariesYet')}</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          <div className="settings-card guidance">
            <h2><Icon name="server" size={18} /> {tr('admin.storage.keepVibesOwnFiles')}</h2>
            <p className="muted">{tr('admin.storage.artworkThumbnailsScrubPreviews')}</p>
            <dl className="kv-list">
              <dt>{tr('admin.storage.dataFolder')}</dt><dd><code>{st.dataDir}</code></dd>
              <dt>{tr('admin.storage.transcodeFolder')}</dt><dd><code>{st.transcodeDir}</code></dd>
            </dl>
            <p className="muted">{tr('admin.storage.synologyPutTheseOn')}<code>/mnt/cache/appdata</code>{tr('admin.storage.not')} <code>/mnt/user</code>{tr('admin.storage.truenasAnSsdPool')}</p>
          </div>
        </>
      ) : null}
    </div>
  );
}
