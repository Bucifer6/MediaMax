import { useState } from 'react';
import type { Device } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useToast } from '../state/toast';
import { useAsync } from '../hooks';
import { Badge, EmptyState, ErrorState, Skeleton, useConfirm } from '../components/ui';
import { Icon } from '../components/Icon';
import { relativeTime } from '../utils/format';
import { AdminHeader } from './AdminRoutes';
import { t as tr } from '../i18n';
import { PLATFORM_LABELS } from './Stats';

/** Device names the server falls back to when a client sent none: generic words, shown translated. */
export function deviceNameLabel(name: string): string {
  return name === 'Browser' ? tr('web.device.browser') : name;
}

export function DevicesAdmin() {
  const toast = useToast();
  const confirm = useConfirm();
  const devices = useAsync(() => api.auth.devices(true), []);
  const [q, setQ] = useState('');
  const revoke = async (d: Device) => {
    if (!(await confirm({ title: tr('admin.devices.revokeDevicename', { deviceName: d.deviceName }), message: tr('admin.devices.usernameWillBeSigned', { userName: d.userName }), get confirmLabel() { return tr('admin.devices.revoke'); }, danger: true }))) return;
    try {
      await api.auth.revokeDevice(d.id);
      devices.setData((l) => (l ?? []).filter((x) => x.id !== d.id));
    } catch (e) {
      toast.error(e);
    }
  };
  const list = (devices.data ?? []).filter((d) => !q || `${d.deviceName} ${d.userName} ${d.platform}`.toLowerCase().includes(q.toLowerCase())).sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
  return (
    <div>
      <AdminHeader title={tr('settings.devices')} subtitle={tr('admin.devices.everySignedInApp')} />
      <div className="toolbar"><div className="search-mini"><Icon name="search" size={16} /><input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('admin.devices.filterDevices')} /></div></div>
      {devices.loading && !devices.data ? <Skeleton h={300} /> : devices.error ? <ErrorState message={devices.error} onRetry={devices.reload} /> : !list.length ? <EmptyState icon="device" title={tr('admin.devices.noDevices')} /> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>{tr('admin.devices.device')}</th><th>{tr('admin.users.user')}</th><th>{tr('admin.devices.platform')}</th><th>{tr('admin.users.lastSeen')}</th><th /></tr></thead>
            <tbody>
              {list.map((d) => (
                <tr key={d.id}>
                  <td><div className="user-cell"><Icon name={d.platform === 'web' ? 'monitor' : d.platform === 'ios' || d.platform === 'android' ? 'device' : 'tv'} size={20} /> <span>{deviceNameLabel(d.deviceName)} {d.current && <Badge tone="success">{tr('settings.thisDevice')}</Badge>}</span></div></td>
                  <td>{d.userName}</td>
                  <td className="muted">{PLATFORM_LABELS[d.platform] ?? d.platform}{d.appVersion ? ` · v${d.appVersion}` : ''}</td>
                  <td className="muted">{relativeTime(d.lastSeenAt)}</td>
                  <td className="td-actions">{!d.current && <button className="btn btn-ghost btn-sm" onClick={() => revoke(d)}>{tr('admin.devices.revoke')}</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
