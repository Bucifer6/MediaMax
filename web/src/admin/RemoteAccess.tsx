import type React from 'react';
import { useEffect, useState } from 'react';
import type { RemoteAccessStatus, ServerSettings } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useApp } from '../state/app';
import { useToast } from '../state/toast';
import { useAsync } from '../hooks';
import { Badge, ErrorState, Field, Skeleton, Spinner, Switch } from '../components/ui';
import { Icon } from '../components/Icon';
import { relativeTime } from '../utils/format';
import { AdminHeader } from './AdminRoutes';
import { t as tr } from '../i18n';

function StatusRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (<><dt>{label}</dt><dd>{children}</dd></>);
}

function UpnpStatus({ st }: { st: RemoteAccessStatus }) {
  const u = st.upnp;
  const tone = !u.enabled ? 'muted' : u.mapped ? 'success' : u.error ? 'danger' : 'warning';
  const label = !u.enabled ? tr('player.off') : u.mapped ? tr('admin.remoteAccess.portForwarded') : u.error ? tr('admin.remoteAccess.notWorking') : tr('admin.remoteAccess.waiting');
  return (
    <dl className="kv-list">
      <StatusRow label="UPnP"><Badge tone={tone}>{label}</Badge></StatusRow>
      <StatusRow label={tr('admin.remoteAccess.router')}>{u.router ?? <span className="muted">{tr('admin.serverImport.notFound')}</span>}</StatusRow>
      <StatusRow label={tr('admin.remoteAccess.externalAddress')}>
        {u.externalIp ? <code>{u.externalIp}{u.externalPort ? `:${u.externalPort}` : ''}</code> : <span className="muted">{tr('admin.storage.unknown')}</span>}
      </StatusRow>
      {u.error && <StatusRow label={tr('admin.remoteAccess.error')}><span className="form-error">{u.error}</span></StatusRow>}
      <StatusRow label={tr('admin.updates.lastChecked')}>{u.lastCheckedAt ? relativeTime(u.lastCheckedAt) : <span className="muted">{tr('settings.never')}</span>}</StatusRow>
    </dl>
  );
}

export function RemoteAccessAdmin() {
  const toast = useToast();
  const { refreshSystem } = useApp();
  const status = useAsync(() => api.admin.remoteAccess(), []);
  const settings = useAsync(() => api.admin.settings(), []);
  const [publicUrl, setPublicUrl] = useState('');
  const [ra, setRa] = useState<ServerSettings['remoteAccess']>({ upnp: false, externalPort: null });
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!settings.data) return;
    setPublicUrl(settings.data.publicUrl ?? '');
    setRa(settings.data.remoteAccess ?? { upnp: false, externalPort: null });
  }, [settings.data]);

  const saved = settings.data;
  const dirty = !!saved && ((saved.publicUrl ?? '') !== publicUrl.trim() || !!saved.remoteAccess?.upnp !== ra.upnp || (saved.remoteAccess?.externalPort ?? null) !== ra.externalPort);

  const refresh = async () => {
    setRefreshing(true);
    try {
      status.setData(await api.admin.refreshRemoteAccess());
    } catch (e) {
      toast.error(e);
    } finally {
      setRefreshing(false);
    }
  };
  const save = async () => {
    setSaving(true);
    try {
      settings.setData(await api.admin.saveSettingsPatch({ publicUrl: publicUrl.trim().replace(/\/+$/, '') || null, remoteAccess: ra }));
      toast.success(tr('admin.remoteAccess.remoteAccessSettingsSaved'));
      void refreshSystem();
      // Give the server a moment to apply the UPnP change, then show the new status.
      window.setTimeout(() => void refresh(), 800);
    } catch (e) {
      toast.error(e);
    } finally {
      setSaving(false);
    }
  };

  const st = status.data;
  return (
    <div>
      <AdminHeader help="admin-network"
        title={tr('admin.remoteAccess.remoteAccess')}
        subtitle={tr('admin.remoteAccess.reachYourServerFrom')}
        actions={
          <>
            <button className="btn" onClick={refresh} disabled={refreshing}><Icon name="refresh" size={16} className={refreshing ? 'spin' : ''} /> {tr('admin.guideAdmin.refresh')}</button>
            <button className="btn btn-primary" onClick={save} disabled={!dirty || saving}>{saving ? <Spinner size={18} /> : tr('admin.remoteAccess.saveChanges')}</button>
          </>
        }
      />
      <div className="settings-card">
        <h2>{tr('admin.guideAdmin.status')}</h2>
        {status.loading && !st ? <Skeleton h={140} /> : status.error ? <ErrorState message={status.error} onRetry={status.reload} /> : st ? (
          <div className="remote-grid">
            <dl className="kv-list">
              <StatusRow label={tr('admin.remoteAccess.localAddress')}><code>{st.lanAddress}:{st.port}</code></StatusRow>
              <StatusRow label={tr('admin.serverSettings.publicUrl')}>{st.publicUrl ? <a href={st.publicUrl} target="_blank" rel="noreferrer" className="link-strong">{st.publicUrl} <Icon name="external" size={12} /></a> : <span className="muted">{tr('admin.remoteAccess.notSet')}</span>}</StatusRow>
            </dl>
            <UpnpStatus st={st} />
          </div>
        ) : null}
      </div>

      <div className="settings-card">
        <h2>{tr('nav.settings')}</h2>
        {!saved ? (settings.error ? <p className="form-error">{settings.error}</p> : <Skeleton h={160} />) : (
          <div className="form-grid">
            <Field label={tr('admin.serverSettings.publicUrl')} hint={tr('admin.remoteAccess.theAddressPeopleUse')}>
              <input className="input" value={publicUrl} onChange={(e) => setPublicUrl(e.target.value)} placeholder="https://media.example.com" spellCheck={false} autoCapitalize="none" />
            </Field>
            <Switch checked={ra.upnp} onChange={(v) => setRa({ ...ra, upnp: v })} label={tr('admin.remoteAccess.forwardAPortAutomatically')} hint={tr('admin.remoteAccess.asksYourRouterTo')} />
            <Field label={tr('admin.remoteAccess.externalPort')} hint={tr('admin.remoteAccess.leaveEmptyToUse', { value: st ? ` (${st.port})` : '' })}>
              <input className="input" type="number" min={1} max={65535} value={ra.externalPort ?? ''} placeholder={st ? String(st.port) : tr('admin.remoteAccess.sameAsServer')} disabled={!ra.upnp}
                onChange={(e) => setRa({ ...ra, externalPort: e.target.value === '' ? null : Math.min(65535, Math.max(1, Math.floor(Number(e.target.value)) || 1)) })} />
            </Field>
          </div>
        )}
      </div>

      <div className="settings-card guidance">
        <h2><Icon name="shield" size={18} /> {tr('admin.remoteAccess.useHttps')}</h2>
        <p>{tr('admin.remoteAccess.upnpExposesVibeOver')} <a href="https://caddyserver.com" target="_blank" rel="noreferrer" className="link-strong">Caddy <Icon name="external" size={12} /></a> {tr('admin.remoteAccess.thisIsATwo')}</p>
        <pre className="code-block"><code>{tr('admin.remoteAccess.mediaExampleCom', { value: String(st?.port ?? 8484) })}</code></pre>
        <p className="muted">{tr('admin.remoteAccess.pointADnsRecord')}</p>
        <h2><Icon name="server" size={18} /> {tr('admin.remoteAccess.runningInDocker')}</h2>
        <p className="muted">{tr('admin.remoteAccess.upnpDiscoveryNeedsTo')}<code>{'network_mode: host'}</code> {tr('admin.remoteAccess.inDockerComposeOr')} <code>{'--network host'}</code>{tr('admin.remoteAccess.withTheDefaultBridge')}</p>
      </div>
    </div>
  );
}
