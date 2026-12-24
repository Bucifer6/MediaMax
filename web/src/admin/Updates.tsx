import { useEffect, useRef, useState } from 'react';
import type { UpdateStatus } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { helpApi } from '../api/help';
import { API_BASE, ApiRequestError } from '../api/client';
import { useToast } from '../state/toast';
import { useAsync, useServerEvent } from '../hooks';
import { Badge, ErrorState, ProgressBar, Skeleton, Spinner, Switch, useConfirm } from '../components/ui';
import { Icon } from '../components/Icon';
import { Markdown } from '../components/Markdown';
import { formatDateTime, relativeTime } from '../utils/format';
import { AdminHeader } from './AdminRoutes';
import { t as tr } from '../i18n';

/** After Update now: wait for the server to go away and come back on the new version, then reload. */
function useWaitForVersion(target: string | null) {
  const [phase, setPhase] = useState<'idle' | 'waiting' | 'stuck'>('idle');
  useEffect(() => {
    if (!target) return;
    setPhase('waiting');
    let stopped = false;
    const started = Date.now();
    const tick = async () => {
      if (stopped) return;
      try {
        const r = await fetch(`${API_BASE}/system/info`, { cache: 'no-store' });
        if (r.ok && (await r.json()).version === target) {
          location.reload();
          return;
        }
      } catch {
        /* down while setup runs */
      }
      if (Date.now() - started > 10 * 60000) {
        setPhase('stuck');
        return;
      }
      window.setTimeout(tick, 3000);
    };
    const t = window.setTimeout(tick, 3000);
    return () => {
      stopped = true;
      window.clearTimeout(t);
    };
  }, [target]);
  return phase;
}

const INSTALL_LABEL: Record<UpdateStatus['install'], string> = {
  get 'windows-setup'() { return tr('admin.updates.windowsSetupProgram'); },
  get 'windows-portable'() { return tr('admin.updates.windowsPortableZip'); },
  get linux() { return tr('admin.updates.linuxBinary'); },
  get macos() { return tr('admin.updates.macosApp'); },
  get docker() { return tr('admin.updates.dockerContainer'); },
  get source() { return tr('admin.updates.sourceCheckout'); },
};

export function UpdatesAdmin() {
  const toast = useToast();
  const confirm = useConfirm();
  const status = useAsync(() => api.admin.updates(), []);
  const settings = useAsync(() => api.admin.settings(), []);
  // Release notes of the running version (server/help/whats-new.md); none for a build without them.
  const notes = useAsync(() => helpApi.whatsNew().catch(() => null), []);
  const [busy, setBusy] = useState<'check' | 'install' | null>(null);
  const [waitFor, setWaitFor] = useState<string | null>(null);
  const phase = useWaitForVersion(waitFor);
  const checkedOnce = useRef(false);
  useServerEvent((ev) => {
    if (ev.type === 'update.status') status.setData(ev.status);
  });

  // An automatic update (or one started from another browser) began: wait for the new version too.
  useEffect(() => {
    if (status.data?.state === 'installing' && status.data.latest && status.data.latest.version !== waitFor) setWaitFor(status.data.latest.version);
  }, [status.data, waitFor]);

  // Opening the page with no check yet (new install, or automatic checks off): look once.
  useEffect(() => {
    if (status.data && !status.data.checkedAt && !checkedOnce.current) {
      checkedOnce.current = true;
      void api.admin.checkUpdates().then(status.setData).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status.data]);

  const check = async () => {
    setBusy('check');
    try {
      const s = await api.admin.checkUpdates();
      status.setData(s);
      if (s.lastError) toast.error(s.lastError);
      else toast.success(s.updateAvailable ? tr('admin.updates.vibeIsAvailable', { version: s.latest?.version }) : tr('admin.updates.vibeIsUpTo'));
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  };

  const install = async () => {
    const s = status.data;
    if (!s?.latest) return;
    const known = s.latest.version;
    const ok = await confirm({
      title: tr('admin.updates.updateToVibeVersion', { version: s.latest.version }),
      message: tr('admin.updates.vibeDownloadsTheNew') +
        (s.canAutoInstall ? '' : ` ${tr('admin.updates.trayAppNote')}`),
      get confirmLabel() { return tr('admin.updates.updateNow'); },
    });
    if (!ok) return;
    setBusy('install');
    try {
      const r = await api.admin.installUpdate();
      status.setData(r);
      setWaitFor((r.latest ?? s.latest).version); // a newer one when the last check was old
    } catch (e) {
      // Setup may stop the server before the answer arrives.
      if (e instanceof ApiRequestError && e.status === 0) setWaitFor((v) => v ?? known);
      else toast.error(e);
    } finally {
      setBusy(null);
    }
  };

  const setAutoCheck = async (on: boolean) => {
    if (!settings.data) return;
    try {
      settings.setData(await api.admin.saveSettingsPatch({ updates: { ...settings.data.updates, autoCheck: on } }));
      status.setData((s) => (s ? { ...s, autoCheck: on } : s));
    } catch (e) {
      toast.error(e);
    }
  };
  const setAutoInstall = async (on: boolean) => {
    if (!settings.data) return;
    try {
      settings.setData(await api.admin.saveSettingsPatch({ updates: { ...settings.data.updates, autoInstall: on } }));
      status.setData((s) => (s ? { ...s, autoInstall: on } : s));
    } catch (e) {
      toast.error(e);
    }
  };
  const setPrereleases = async (on: boolean) => {
    if (!settings.data) return;
    try {
      settings.setData(await api.admin.saveSettingsPatch({ updates: { ...settings.data.updates, includePrereleases: on } }));
    } catch (e) {
      toast.error(e);
    }
  };

  const s = status.data;
  return (
    <div>
      <AdminHeader
        title={tr('admin.updates.updates')}
        subtitle={tr('admin.updates.newVersionsOfVibe')}
        help="admin-updates"
        actions={<button className="btn" onClick={check} disabled={!!busy || s?.state !== 'idle'}>{busy === 'check' || s?.state === 'checking' ? <Spinner size={16} /> : <Icon name="refresh" size={16} />} {tr('admin.updates.checkNow')}</button>}
      />
      {status.loading && !s ? <Skeleton h={220} /> : status.error ? <ErrorState message={status.error} onRetry={status.reload} /> : s && (
        <>
          {(waitFor || s.state === 'installing') && (
            <div className="restart-banner" role="status" aria-live="polite">
              <Icon name={phase === 'stuck' ? 'alert' : 'refresh'} size={20} className={phase === 'stuck' ? '' : 'spin'} />
              <div className="restart-text">
                {phase === 'stuck'
                  ? <><strong>{tr('admin.updates.vibeHasntComeBack')}</strong> <span>{tr('admin.updates.checkTheWindowsSetup')}</span></>
                  : <><strong>{tr('admin.updates.installingVibeVersion', { version: s.latest?.version })}</strong> <span>{tr('admin.updates.vibeStopsUpdatesAnd')}</span></>}
              </div>
              {phase === 'stuck' ? <button className="btn" onClick={() => location.reload()}>{tr('admin.backups.reloadPage')}</button> : <Spinner size={20} />}
            </div>
          )}

          <div className="settings-card">
            <h2>{tr('admin.updates.version')}</h2>
            <dl className="kv-list">
              <dt>{tr('admin.updates.thisServer')}</dt><dd><strong>{s.currentVersion}</strong> <span className="muted">· {INSTALL_LABEL[s.install]}</span></dd>
              <dt>{tr('admin.updates.latestRelease')}</dt>
              <dd>
                {s.latest ? <><strong>{s.latest.version}</strong>{s.latest.prerelease && <> <Badge tone="warning">{tr('admin.updates.preRelease')}</Badge></>} {s.updateAvailable ? <Badge tone="new">{tr('admin.plugins.updateAvailable')}</Badge> : <Badge tone="success">{tr('admin.plugins.upToDate')}</Badge>}</> : <span className="muted">{tr('admin.updates.notCheckedYet')}</span>}
              </dd>
              <dt>{tr('admin.updates.lastChecked')}</dt><dd>{s.checkedAt ? <span title={formatDateTime(s.checkedAt)}>{relativeTime(s.checkedAt)}</span> : <span className="muted">{tr('settings.never')}</span>}</dd>
            </dl>
            {s.lastError && <p className="form-error"><Icon name="alert" size={14} /> {s.lastError}</p>}

            {s.updateAvailable && s.latest && (
              <div className="form-actions">
                {s.canSelfUpdate ? (
                  <button className="btn btn-primary" onClick={install} disabled={!!busy || s.state !== 'idle' || !!waitFor}>
                    {s.state === 'downloading' || busy === 'install' ? <Spinner size={16} /> : <Icon name="download" size={16} />} {tr('admin.updates.updateNowTo')} {s.latest.version}
                  </button>
                ) : null}
                <a className="btn" href={s.latest.url} target="_blank" rel="noreferrer"><Icon name="external" size={16} /> {tr('admin.updates.releasePage')}</a>
              </div>
            )}
            {s.state === 'downloading' && (
              <div className="update-progress">
                <ProgressBar value={(s.progress ?? 0) * 100} label={tr('admin.updates.downloadProgress')} />
                <span className="muted">{tr('admin.updates.downloading')} {Math.round((s.progress ?? 0) * 100)}%</span>
              </div>
            )}
            {s.updateAvailable && !s.canSelfUpdate && s.manualSteps && (
              <div className="update-manual">
                <h3>{tr('admin.updates.howToUpdateThis')}</h3>
                <Markdown source={s.install !== 'windows-setup' ? tr(`admin.updates.steps.${s.install}`) : s.manualSteps} />
              </div>
            )}
          </div>

          {s.updateAvailable && s.latest?.notes && (
            <div className="settings-card">
              <h2>{tr('admin.updates.whatsNewInName', { name: s.latest.name })}</h2>
              {s.latest.publishedAt && <p className="muted">{tr('item.released')} {formatDateTime(s.latest.publishedAt)}</p>}
              <Markdown source={s.latest.notes} />
            </div>
          )}

          {notes.data && (
            <div className="settings-card release-notes">
              <h2>{notes.data.title}</h2>
              <p className="muted">{tr('admin.updates.installedNotes', { version: s.currentVersion })}</p>
              <Markdown source={notes.data.markdown} />
            </div>
          )}

          <div className="settings-card">
            <h2>{tr('admin.updates.checkingForUpdates')}</h2>
            <Switch checked={s.autoCheck} onChange={setAutoCheck} disabled={!settings.data} label={tr('admin.updates.checkForNewVersions')} hint={tr('admin.updates.every12Hours')} />
            {s.install === 'windows-setup' && (
              <Switch
                checked={s.autoInstall}
                onChange={setAutoInstall}
                disabled={!settings.data || !s.autoCheck}
                label={tr('admin.updates.installUpdatesAutomatically')}
                hint={s.canAutoInstall
                  ? tr('admin.updates.whenANewVersion')
                  : tr('admin.updates.availableAfterTheNext')}
              />
            )}
            <Switch checked={!!settings.data?.updates.includePrereleases} onChange={setPrereleases} disabled={!settings.data} label={tr('admin.updates.includePreReleases')} hint={tr('admin.updates.offerTestVersionsFor')} />
          </div>
        </>
      )}
    </div>
  );
}
