import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { JellyfinWebState } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { copyText } from '../pages/SecuritySettings';
import { useToast } from '../state/toast';
import { useApp } from '../state/app';
import { useAsync } from '../hooks';
import { ErrorState, ProgressBar, Skeleton, Spinner, Switch } from '../components/ui';
import { Icon } from '../components/Icon';
import { AdminHeader } from './AdminRoutes';
import { mb, webLine, webPercent } from './jellyfinWeb';
import { t as tr } from '../i18n';

function WebStatus({ web, onDownload }: { web: JellyfinWebState; onDownload: () => void }) {
  const line = webLine(web);
  const pct = webPercent(web);
  return (
    <div>
      {line === 'idle' && <p>{tr('admin.jellyfin.web.idle')}</p>}
      {line === 'update' && <p>{tr('admin.jellyfin.web.update', { installedVersion: web.installedVersion ?? '', version: web.version })}</p>}
      {line === 'checking' && <p><Spinner size={16} /> {tr('admin.jellyfin.web.checking')}</p>}
      {line === 'downloading' && (
        <>
          <p>{web.total > 0
            ? tr('admin.jellyfin.web.downloading', { received: mb(web.received), total: mb(web.total) })
            : tr('admin.jellyfin.web.downloadingNoTotal', { received: mb(web.received) })}</p>
          {pct !== null && <ProgressBar value={pct} />}
        </>
      )}
      {line === 'ready' && <p>{tr('admin.jellyfin.web.ready', { version: web.version })}</p>}
      {line === 'error' && <p role="alert">{tr('admin.jellyfin.web.error', { error: web.error ?? '' })}</p>}
      {line === 'update' && web.error && <p role="alert">{tr('admin.jellyfin.web.error', { error: web.error })}</p>}
      {(line === 'idle' || line === 'update') && <button className="btn" onClick={onDownload}>{tr('admin.jellyfin.web.download')}</button>}
      {line === 'error' && <button className="btn" onClick={onDownload}>{tr('admin.jellyfin.web.retry')}</button>}
    </div>
  );
}

export function JellyfinApps() {
  const toast = useToast();
  const { features } = useApp();
  const state = useAsync(() => api.admin.jellyfin(), []);
  const devices = useAsync(() => api.admin.jellyfinDevices(), []);
  const st = state.data;
  const [uploading, setUploading] = useState(false);
  const [path, setPath] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const setWeb = (web: JellyfinWebState) => state.setData(st ? { ...st, web } : st);

  // While the website downloads (or an offline copy is checked), ask again every 2 s.
  const downloading = st?.enabled && st.web.state === 'downloading';
  useEffect(() => {
    if (!downloading) return;
    const id = setInterval(() => {
      api.admin.jellyfin().then(state.setData, () => {});
    }, 2000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [downloading]);

  const toggle = async (enabled: boolean) => {
    try {
      state.setData(await api.admin.setJellyfin(enabled));
    } catch (e) {
      toast.error(e);
    }
  };
  const download = async () => {
    try {
      setWeb(await api.admin.jellyfinWebDownload());
    } catch (e) {
      toast.error(e);
    }
  };
  const upload = async () => {
    const file = fileRef.current?.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      setWeb(await api.admin.jellyfinWebUpload(file));
      if (fileRef.current) fileRef.current.value = '';
    } catch (e) {
      toast.error(e);
    } finally {
      setUploading(false);
    }
  };
  const usePath = async () => {
    try {
      setWeb(await api.admin.jellyfinWebFromFile(path.trim()));
    } catch (e) {
      toast.error(e);
    }
  };
  // copyText falls back to a hidden textarea where the clipboard API is missing (plain http on the LAN).
  const copy = () => {
    if (!st) return;
    void copyText(st.address).then((ok) => (ok ? toast.success(tr('admin.jellyfin.addressCopied')) : toast.show(tr('settings.security.copyFailedSelectThe'), 'error')));
  };

  return (
    <div>
      <AdminHeader title={tr('admin.jellyfin.title')} subtitle={tr('admin.jellyfin.subtitle')} />
      <div className="settings-card">
        {state.loading && !st ? <Skeleton h={80} /> : state.error ? <ErrorState message={state.error} onRetry={state.reload} /> : st ? (
          <>
            <Switch checked={st.enabled} onChange={(v) => void toggle(v)} label={tr('admin.jellyfin.enable')} hint={tr('admin.jellyfin.enableHint')} />
            {st.enabled && (
              <>
                <dl className="kv-list">
                  <dt>{tr('admin.jellyfin.address')}</dt>
                  <dd>
                    <code>{st.address}</code>{' '}
                    <button className="btn-icon" onClick={copy} aria-label={tr('admin.jellyfin.copyAddress')}><Icon name="copy" size={16} /></button>
                    {st.web.installedVersion && <> <a href="/jellyfin/web/" target="_blank" rel="noreferrer" className="link-strong">{tr('admin.jellyfin.web.open')}</a></>}
                  </dd>
                </dl>

                <h3>{tr('admin.jellyfin.web.title')}</h3>
                <p className="muted">{tr('admin.jellyfin.web.why')}</p>
                <WebStatus web={st.web} onDownload={() => void download()} />
                <details>
                  <summary>{tr('admin.jellyfin.web.offline')}</summary>
                  <div>
                    <input ref={fileRef} type="file" accept=".gz,.tgz,application/gzip" disabled={uploading} aria-label={tr('admin.jellyfin.web.file')} />{' '}
                    <button className="btn" onClick={() => void upload()} disabled={uploading}>{uploading ? tr('admin.jellyfin.web.uploading') : tr('admin.jellyfin.web.upload')}</button>
                  </div>
                  <div>
                    <label>
                      {tr('admin.jellyfin.web.path')}
                      <input className="input" value={path} onChange={(e) => setPath(e.target.value)} autoComplete="off" spellCheck={false} />
                    </label>{' '}
                    <button className="btn" onClick={() => void usePath()} disabled={!path.trim()}>{tr('admin.jellyfin.web.usePath')}</button>
                  </div>
                </details>

                <h3>{tr('admin.jellyfin.perApp.title')}</h3>
                <ul>
                  <li>{tr('admin.jellyfin.perApp.androidTv')}</li>
                  <li>{tr('admin.jellyfin.perApp.swiftfin')}</li>
                  <li>{tr('admin.jellyfin.perApp.phone')}</li>
                  <li>{tr('admin.jellyfin.perApp.browser')}</li>
                </ul>

                <ol>
                  <li>{tr('admin.jellyfin.step1')}</li>
                  <li>{tr('admin.jellyfin.step2')}</li>
                  {features.linkCodes
                    ? <li>{tr('admin.jellyfin.step3')} <Link to="/link" className="link-strong">/link</Link></li>
                    : <li>{tr('admin.jellyfin.step3Off')} <Link to="/admin/branding" className="link-strong">{tr('admin.branding.brandingStudio')}</Link></li>}
                </ol>

                <h3>{tr('admin.jellyfin.devices.title')}</h3>
                {devices.data && devices.data.length > 0 ? (
                  <table className="table">
                    <thead>
                      <tr>
                        <th>{tr('admin.jellyfin.devices.device')}</th>
                        <th>{tr('admin.jellyfin.devices.app')}</th>
                        <th>{tr('admin.jellyfin.devices.user')}</th>
                        <th>{tr('admin.jellyfin.devices.lastSeen')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {devices.data.map((d) => (
                        <tr key={d.id}>
                          <td>{d.deviceName}</td>
                          <td>{d.client}{d.appVersion ? ` ${d.appVersion}` : ''}</td>
                          <td>{d.userName}</td>
                          <td>{new Date(d.lastSeenAt).toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : devices.data ? <p className="muted">{tr('admin.jellyfin.devices.none')}</p> : null}
                <p><Link to="/admin/devices" className="link-strong">{tr('admin.jellyfin.devices.manage')}</Link></p>
              </>
            )}
          </>
        ) : null}
        <p className="muted">{tr('admin.jellyfin.apps')}</p>
      </div>
    </div>
  );
}
