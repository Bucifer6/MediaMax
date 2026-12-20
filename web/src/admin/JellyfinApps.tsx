import { Link } from 'react-router-dom';
import { api } from '../api/endpoints';
import { copyText } from '../pages/SecuritySettings';
import { useToast } from '../state/toast';
import { useAsync } from '../hooks';
import { ErrorState, Skeleton, Switch } from '../components/ui';
import { Icon } from '../components/Icon';
import { AdminHeader } from './AdminRoutes';
import { t as tr } from '../i18n';

export function JellyfinApps() {
  const toast = useToast();
  const state = useAsync(() => api.admin.jellyfin(), []);
  const st = state.data;

  const toggle = async (enabled: boolean) => {
    try {
      state.setData(await api.admin.setJellyfin(enabled));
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
                  </dd>
                </dl>
                <ol>
                  <li>{tr('admin.jellyfin.step1')}</li>
                  <li>{tr('admin.jellyfin.step2')}</li>
                  <li>{tr('admin.jellyfin.step3')} <Link to="/link" className="link-strong">/link</Link></li>
                </ol>
              </>
            )}
          </>
        ) : null}
        <p className="muted">{tr('admin.jellyfin.apps')}</p>
      </div>
    </div>
  );
}
