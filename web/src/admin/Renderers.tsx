import { useEffect, useState } from 'react';
import type { ManualRendererRequest, RendererAdminView, RendererPlayState, RendererSettings } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useToast } from '../state/toast';
import { useAsync } from '../hooks';
import { Badge, ErrorState, Field, Skeleton, Spinner, Switch } from '../components/ui';
import { Icon } from '../components/Icon';
import { relativeTime } from '../utils/format';
import { RENDERER_KIND_LABEL } from '../player/renderers';
import { AdminHeader } from './AdminRoutes';
import { t as tr } from '../i18n';

const PLAY_STATE_LABEL: Record<RendererPlayState, string> = {
  get idle() { return tr('admin.storage.idle'); }, get buffering() { return tr('admin.overview.stateBuffering'); }, get playing() { return tr('admin.overview.statePlaying'); }, get paused() { return tr('player.paused'); }, get stopped() { return tr('admin.network.stopped'); },
};

/** Admin → Play to devices: DLNA / Sonos / Kodi renderers Vibe can send media to. */
export function RenderersAdmin() {
  const toast = useToast();
  const view = useAsync(() => api.renderers.admin(), []);
  const [s, setS] = useState<RendererSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [searching, setSearching] = useState(false);
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<'kodi' | 'dlna'>('kodi');
  const [form, setForm] = useState<ManualRendererRequest>({ kind: 'kodi', host: '', port: 8080, username: '', password: '', descriptionUrl: '', name: '' });

  useEffect(() => {
    if (view.data) setS(view.data.settings);
  }, [view.data]);

  const v = view.data;
  const dirty = !!v && !!s && JSON.stringify(v.settings) !== JSON.stringify(s);
  const apply = (next: RendererAdminView) => {
    view.setData(next);
    setS(next.settings);
  };

  const save = async () => {
    if (!s) return;
    setSaving(true);
    try {
      apply(await api.renderers.saveSettings({ ...s, streamBaseUrl: s.streamBaseUrl?.trim() || null }));
      toast.success(tr('admin.renderers.playToSettingsSaved'));
    } catch (e) {
      toast.error(e);
    } finally {
      setSaving(false);
    }
  };
  const search = async () => {
    setSearching(true);
    try {
      await api.renderers.discover();
      apply(await api.renderers.admin());
    } catch (e) {
      toast.error(e);
    } finally {
      setSearching(false);
    }
  };
  const add = async () => {
    setAdding(true);
    try {
      const body: ManualRendererRequest = kind === 'kodi'
        ? { kind, host: form.host?.trim(), port: Number(form.port) || 8080, username: form.username?.trim() || undefined, password: form.password || undefined, name: form.name?.trim() || undefined }
        : { kind, descriptionUrl: form.descriptionUrl?.trim(), name: form.name?.trim() || undefined };
      apply(await api.renderers.addManual(body));
      setForm({ ...form, host: '', password: '', descriptionUrl: '', name: '' });
      toast.success(tr('admin.renderers.deviceAdded'));
    } catch (e) {
      toast.error(e);
    } finally {
      setAdding(false);
    }
  };
  const remove = async (id: string) => {
    try {
      apply(await api.renderers.removeManual(id));
    } catch (e) {
      toast.error(e);
    }
  };

  return (
    <div>
      <AdminHeader help="play-to-devices"
        title={tr('admin.renderers.playToDevices')}
        subtitle={tr('admin.renderers.sendMoviesShowsAnd')}
        actions={
          <>
            <button className="btn" onClick={search} disabled={searching || !s?.enabled}><Icon name="refresh" size={16} className={searching ? 'spin' : ''} /> {tr('admin.renderers.searchNetwork')}</button>
            <button className="btn btn-primary" onClick={save} disabled={!dirty || saving}>{saving ? <Spinner size={18} /> : tr('admin.remoteAccess.saveChanges')}</button>
          </>
        }
      />
      {view.error ? <ErrorState message={view.error} onRetry={view.reload} /> : !v || !s ? <Skeleton h={220} /> : (
        <>
          <div className="settings-card">
            <h2>{tr('nav.settings')}</h2>
            <div className="form-grid">
              <Switch checked={s.enabled} onChange={(x) => setS({ ...s, enabled: x })} label={tr('admin.renderers.enablePlayToDevices')} hint={tr('admin.renderers.findDlnaUpnpTvs')} />
              <Switch checked={s.mdns} onChange={(x) => setS({ ...s, mdns: x })} disabled={!s.enabled} label={tr('admin.renderers.findKodiAutomaticallyMdns')} hint={tr('admin.renderers.kodiAnnouncesItsRemote')} />
              <Field label={tr('admin.renderers.streamAddressForDevices')} hint={tr('admin.renderers.devicesFetchStreamsFrom')}>
                <input className="input" value={s.streamBaseUrl ?? ''} onChange={(e) => setS({ ...s, streamBaseUrl: e.target.value })} placeholder="http://192.168.1.10:8484" spellCheck={false} autoCapitalize="none" disabled={!s.enabled} />
              </Field>
              <Switch checked={s.allowPublicHosts} onChange={(x) => setS({ ...s, allowPublicHosts: x })} disabled={!s.enabled} label={tr('admin.renderers.allowDevicesOutsidePrivate')} hint={tr('admin.renderers.offRecommendedManuallyAdded')} />
            </div>
          </div>

          <div className="settings-card">
            <h2>{tr('settings.devices')}</h2>
            <p className="muted">{v.lastDiscoveryAt ? tr('admin.renderers.lastSearched', { value: relativeTime(v.lastDiscoveryAt) }) : tr('admin.renderers.notSearchedYet')} {tr('admin.renderers.discoveryUsesSsdp')}{s.mdns ? ` ${tr('admin.renderers.andMdns')}` : ''} {tr('admin.renderers.andOnlyWorksWhen')}</p>
            {v.renderers.length ? (
              <ul className="renderer-admin-list">
                {v.renderers.map((r) => (
                  <li key={r.id}>
                    <Icon name={r.kind === 'sonos' ? 'volume' : r.kind === 'kodi' ? 'monitor' : 'tv'} size={20} />
                    <div className="renderer-admin-text">
                      <strong>{r.name}</strong>
                      <small className="muted">{[RENDERER_KIND_LABEL[r.kind], r.manufacturer === RENDERER_KIND_LABEL[r.kind] ? null : r.manufacturer, r.model, r.host].filter(Boolean).join(' · ')}</small>
                    </div>
                    {r.nowPlaying && <Badge tone="primary">{PLAY_STATE_LABEL[r.nowPlaying.state] ?? r.nowPlaying.state} · {r.nowPlaying.userName}</Badge>}
                    {!r.supportsVideo && <Badge tone="muted">{tr('admin.renderers.audioOnly')}</Badge>}
                    {r.manual ? <Badge tone="accent">{tr('admin.renderers.addedManually')}</Badge> : <Badge tone={r.online ? 'success' : 'muted'}>{r.online ? tr('admin.renderers.found') : tr('admin.renderers.notSeenRecently')}</Badge>}
                    {r.manual && v.manual.some((m) => m.id === r.id) && (
                      <button className="btn-icon" onClick={() => void remove(r.id)} aria-label={tr('admin.arrSettings.removeName', { name: r.name })}><Icon name="trash" size={18} /></button>
                    )}
                  </li>
                ))}
              </ul>
            ) : <p className="muted">{tr('admin.renderers.noDevicesFoundYet')}</p>}
          </div>

          <div className="settings-card">
            <h2>{tr('admin.renderers.addADeviceManually')}</h2>
            <div className="form-grid">
              <Field label={tr('web.requests.type')}>
                <select className="input" value={kind} onChange={(e) => setKind(e.target.value as 'kodi' | 'dlna')}>
                  <option value="kodi">{tr('admin.renderers.kodiJsonRpc')}</option>
                  <option value="dlna">{tr('admin.renderers.dlnaUpnpRendererOr')}</option>
                </select>
              </Field>
              <Field label={tr('admin.renderers.nameOptional')}><input className="input" value={form.name ?? ''} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={kind === 'kodi' ? tr('admin.renderers.livingRoomKodi') : tr('admin.renderers.bedroomTv')} /></Field>
              {kind === 'kodi' ? (
                <>
                  <Field label={tr('admin.renderers.hostOrIpAddress')} hint={tr('admin.renderers.inKodiSettingsServices')}>
                    <input className="input" value={form.host ?? ''} onChange={(e) => setForm({ ...form, host: e.target.value })} placeholder="192.168.1.30" spellCheck={false} autoCapitalize="none" />
                  </Field>
                  <Field label={tr('admin.renderers.port')}><input className="input" type="number" min={1} max={65535} value={form.port ?? 8080} onChange={(e) => setForm({ ...form, port: Number(e.target.value) })} /></Field>
                  <Field label={tr('settings.security.username')}><input className="input" value={form.username ?? ''} onChange={(e) => setForm({ ...form, username: e.target.value })} autoComplete="off" placeholder="kodi" /></Field>
                  <Field label={tr('settings.password')}><input className="input" type="password" value={form.password ?? ''} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" /></Field>
                </>
              ) : (
                <Field label={tr('web.sourceForm.deviceDescriptionUrl')} hint={tr('admin.renderers.theLocationTheDevice')}>
                  <input className="input" value={form.descriptionUrl ?? ''} onChange={(e) => setForm({ ...form, descriptionUrl: e.target.value })} placeholder="http://192.168.1.20:1400/xml/device_description.xml" spellCheck={false} autoCapitalize="none" />
                </Field>
              )}
            </div>
            <button className="btn btn-primary" onClick={add} disabled={adding || !s.enabled || (kind === 'kodi' ? !form.host?.trim() : !form.descriptionUrl?.trim())}>
              {adding ? <Spinner size={18} /> : <Icon name="plus" size={16} />} {tr('admin.renderers.addDevice')}
            </button>
          </div>

          <div className="settings-card guidance">
            <h2><Icon name="shield" size={18} /> {tr('admin.renderers.howStreamsReachDevices')}</h2>
            <p className="muted">{tr('admin.renderers.tvsAndSpeakersCant')}</p>
          </div>
        </>
      )}
    </div>
  );
}
