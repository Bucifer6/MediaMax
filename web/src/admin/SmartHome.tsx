import { useEffect, useState } from 'react';
import type { HomeAssistantSettings, HomeAssistantStatus } from '@mediamax/shared';
import { smartHomeApi } from '../api/smarthome';
import { api } from '../api/endpoints';
import { useToast } from '../state/toast';
import { useAsync } from '../hooks';
import { Badge, ErrorState, Field, Skeleton, Spinner, Switch } from '../components/ui';
import { Icon } from '../components/Icon';
import { relativeTime } from '../utils/format';
import { AdminHeader } from './AdminRoutes';
import { t as tr } from '../i18n';

const STATE_TONE: Record<HomeAssistantStatus['mqtt']['state'], 'success' | 'warning' | 'danger' | 'muted'> = {
  connected: 'success', connecting: 'warning', disconnected: 'warning', error: 'danger', disabled: 'muted',
};
const STATE_LABEL: Record<HomeAssistantStatus['mqtt']['state'], string> = {
  get connected() { return tr('nav.connected'); }, get connecting() { return tr('admin.smartHome.connecting'); }, get disconnected() { return tr('admin.smartHome.reconnecting'); }, get error() { return tr('admin.smartHome.notConnected'); }, get disabled() { return tr('player.off'); },
};

const exampleAutomation = (hookId: string) => `automation:
  - alias: "Movie night lights"
    trigger:
      - platform: webhook
        webhook_id: ${hookId}
        allowed_methods: [POST]
        local_only: true
    condition:
      - "{{ trigger.json.device == 'Living Room TV' and trigger.json.is_video }}"
    action:
      - choose:
          - conditions: "{{ trigger.json.action in ['started', 'resumed'] }}"
            sequence:
              - service: light.turn_on
                target: { entity_id: light.living_room }
                data: { brightness_pct: 10, transition: 3 }
          - conditions: "{{ trigger.json.action in ['paused', 'stopped', 'ended'] }}"
            sequence:
              - service: light.turn_on
                target: { entity_id: light.living_room }
                data: { brightness_pct: 80, transition: 2 }`;

export function SmartHomeAdmin() {
  const toast = useToast();
  const data = useAsync(() => smartHomeApi.homeAssistant(), []);
  const [s, setS] = useState<HomeAssistantSettings | null>(null);
  const [busy, setBusy] = useState<'' | 'save' | 'test' | 'discovery' | 'hook'>('');
  const [haUrl, setHaUrl] = useState('http://homeassistant.local:8123');
  const [hookId, setHookId] = useState(() => `vibe_${Math.random().toString(36).slice(2, 10)}`);

  // Only new saved settings (load, save) reset the form: the status poll below keeps the same settings object, so
  // it doesn't wipe what is being typed.
  const saved = data.data?.settings;
  useEffect(() => {
    if (saved) setS(saved);
  }, [saved]);

  // Keep the connection badge fresh while the page is open.
  useEffect(() => {
    const t = window.setInterval(() => {
      void smartHomeApi.homeAssistant().then((r) => data.setData((d) => (d ? { ...d, status: r.status } : r))).catch(() => {});
    }, 5000);
    return () => window.clearInterval(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const m = s?.mqtt;
  const setM = (p: Partial<HomeAssistantSettings['mqtt']>) => setS((x) => (x ? { mqtt: { ...x.mqtt, ...p } } : x));
  const dirty = !!s && !!data.data && JSON.stringify(s) !== JSON.stringify(data.data.settings);
  const st = data.data?.status;

  const save = async () => {
    if (!s) return;
    setBusy('save');
    try {
      data.setData(await smartHomeApi.saveHomeAssistant(s));
      toast.success(s.mqtt.enabled ? tr('admin.smartHome.savedConnectingToThe') : tr('settings.profiles.saved'));
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy('');
    }
  };
  const test = async () => {
    if (!s) return;
    setBusy('test');
    try {
      const r = await smartHomeApi.testMqtt(s);
      toast.show(r.ok ? r.message : tr('admin.smartHome.mqttTestFailed', { message: r.message }), r.ok ? 'success' : 'error');
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy('');
    }
  };
  const discovery = async () => {
    setBusy('discovery');
    try {
      const r = await smartHomeApi.publishDiscovery();
      data.setData((d) => (d ? { ...d, status: r.status } : d));
      toast.success(tr('admin.smartHome.publishedEntitiesEntitiesTo', { entities: r.entities }));
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy('');
    }
  };
  const addHook = async () => {
    setBusy('hook');
    try {
      const r = await smartHomeApi.addHaWebhook(haUrl, hookId);
      const t = await smartHomeApi.testHaWebhook(r.webhook.url);
      toast.show(t.ok ? tr('admin.smartHome.webhookAddedAndHome') : tr('admin.smartHome.webhookTestFailed', { error: t.error ?? `HTTP ${t.status}` }), t.ok ? 'success' : 'error');
      void api.admin.settings().catch(() => {});
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy('');
    }
  };

  return (
    <div>
      <AdminHeader help="admin-home-assistant"
        title={tr('admin.smartHome.smartHome')}
        subtitle={tr('admin.smartHome.connectVibeToHome')}
        actions={<button className="btn btn-primary" onClick={save} disabled={!dirty || busy === 'save'}>{busy === 'save' ? <Spinner size={18} /> : tr('admin.remoteAccess.saveChanges')}</button>}
      />

      <div className="settings-card">
        <h2><Icon name="zap" size={18} /> {tr('admin.smartHome.homeAssistantMqtt')}</h2>
        {data.loading && !s ? <Skeleton h={260} /> : data.error ? <ErrorState message={data.error} onRetry={data.reload} /> : m && st ? (
          <>
            <dl className="kv-list">
              <dt>{tr('admin.smartHome.connection')}</dt>
              <dd>
                <Badge tone={STATE_TONE[st.mqtt.state]}>{STATE_LABEL[st.mqtt.state]}</Badge>
                {st.mqtt.error && st.mqtt.state !== 'connected' && <span className="form-error">{st.mqtt.error}</span>}
                {st.mqtt.connectedAt && st.mqtt.state === 'connected' && <span className="muted">{tr('admin.smartHome.since', { value: relativeTime(st.mqtt.connectedAt) })}</span>}
              </dd>
              <dt>{tr('admin.smartHome.entities')}</dt>
              <dd>{st.mqtt.entities ? tr('admin.smartHome.announced', { entities: st.mqtt.entities, value: st.mqtt.lastDiscoveryAt ? ` · ${relativeTime(st.mqtt.lastDiscoveryAt)}` : '' }) : <span className="muted">{tr('admin.smartHome.noneYet')}</span>}</dd>
              {st.mqtt.availabilityTopic && (<><dt>{tr('admin.smartHome.availabilityTopic')}</dt><dd><code>{st.mqtt.availabilityTopic}</code></dd></>)}
            </dl>
            <div className="form-grid">
              <Switch checked={m.enabled} onChange={(v) => setM({ enabled: v })} label={tr('admin.smartHome.publishToHomeAssistant')}
                hint={tr('admin.smartHome.usesMqttDiscoverySo')} />
              <div className="form-row form-row-3">
                <Field label={tr('admin.smartHome.brokerUrl')} hint={tr('admin.smartHome.brokerUrlHint')}>
                  <input className="input mono" value={m.brokerUrl} onChange={(e) => setM({ brokerUrl: e.target.value })} placeholder="mqtt://192.168.1.10:1883" spellCheck={false} autoCapitalize="none" />
                </Field>
                <Field label={tr('settings.security.username')}>
                  <input className="input" value={m.username ?? ''} onChange={(e) => setM({ username: e.target.value || null })} autoComplete="off" autoCapitalize="none" />
                </Field>
                <Field label={tr('settings.password')} hint={m.password === '••••' ? tr('admin.smartHome.savedTypeToReplace') : undefined}>
                  <input className="input" type="password" value={m.password ?? ''} onFocus={(e) => m.password === '••••' && e.target.select()} onChange={(e) => setM({ password: e.target.value || null })} autoComplete="new-password" />
                </Field>
              </div>
              <div className="form-row">
                <Field label={tr('admin.smartHome.baseTopic')} hint={tr('admin.smartHome.vibePublishesItsStates')}>
                  <input className="input mono" value={m.baseTopic} onChange={(e) => setM({ baseTopic: e.target.value })} placeholder="mediamax" />
                </Field>
                <Field label={tr('admin.smartHome.discoveryPrefix')} hint={tr('admin.smartHome.homeAssistantsDefaultIs')}>
                  <input className="input mono" value={m.discoveryPrefix} onChange={(e) => setM({ discoveryPrefix: e.target.value })} placeholder="homeassistant" />
                </Field>
              </div>
              <Switch checked={m.tls} onChange={(v) => setM({ tls: v })} label={tr('admin.smartHome.useTls')} hint={tr('admin.smartHome.alwaysOnForMqtts')} />
              {(m.tls || /^mqtts:/i.test(m.brokerUrl)) && <Switch checked={m.tlsInsecure} onChange={(v) => setM({ tlsInsecure: v })} label={tr('admin.smartHome.allowSelfSignedBroker')} />}
              <Switch checked={m.perDeviceSensors} onChange={(v) => setM({ perDeviceSensors: v })} label={tr('admin.smartHome.oneNowPlayingSensor')}
                hint={tr('admin.smartHome.eachTvPhoneOr')} />
              <div className="row-gap">
                <button className="btn" onClick={test} disabled={busy === 'test' || !m.brokerUrl}>{busy === 'test' ? <Spinner size={16} /> : <Icon name="zap" size={16} />} {tr('admin.serverImport.testConnection')}</button>
                <button className="btn" onClick={discovery} disabled={busy === 'discovery' || st.mqtt.state !== 'connected' || dirty}>{busy === 'discovery' ? <Spinner size={16} /> : <Icon name="refresh" size={16} />} {tr('admin.smartHome.publishDiscoveryNow')}</button>
              </div>
            </div>
            <details>
              <summary>{tr('admin.smartHome.whatHomeAssistantGets')}</summary>
              <ul className="muted">
                <li><strong>{tr('admin.smartHome.sensors')}</strong> {tr('admin.smartHome.activeStreamsTranscodesStreaming')}</li>
                <li><strong>{tr('admin.smartHome.binarySensor')}</strong> {tr('admin.smartHome.someoneIsWatchingOn')}</li>
                <li><strong>{tr('admin.smartHome.perDevice')}</strong> {tr('admin.smartHome.aNowPlayingSensor')} <code>{'sensor.living_room_tv_alice_now_playing'}</code>.</li>
                <li><strong>{tr('admin.smartHome.button')}</strong> {tr('admin.smartHome.scanLibraries')} <strong>{tr('admin.smartHome.event')}</strong> {tr('admin.smartHome.playbackStartedPausedResumed')}</li>
                <li>{tr('admin.smartHome.everythingGoesUnavailableWhen')}</li>
              </ul>
            </details>
          </>
        ) : null}
      </div>

      <div className="settings-card">
        <h2><Icon name="link" size={18} /> {tr('admin.smartHome.homeAssistantWebhookNo')}</h2>
        <p className="muted">{tr('admin.smartHome.addsAWebhookIn')} <em>{tr('admin.arrSettings.webhook')}</em> {tr('admin.smartHome.triggerUsingTheId')}</p>
        <div className="form-row">
          <Field label={tr('admin.smartHome.homeAssistantUrl')}>
            <input className="input mono" value={haUrl} onChange={(e) => setHaUrl(e.target.value)} placeholder="http://homeassistant.local:8123" spellCheck={false} autoCapitalize="none" />
          </Field>
          <Field label={tr('admin.smartHome.webhookId')}>
            <input className="input mono" value={hookId} onChange={(e) => setHookId(e.target.value.replace(/[^A-Za-z0-9_-]/g, ''))} />
          </Field>
        </div>
        <div className="row-gap">
          <button className="btn btn-primary" onClick={addHook} disabled={busy === 'hook' || !haUrl || !hookId}>{busy === 'hook' ? <Spinner size={16} /> : <Icon name="plus" size={16} />} {tr('admin.smartHome.addHomeAssistantWebhook')}</button>
          <span className="muted">{tr('admin.smartHome.manageItLaterUnder')}</span>
        </div>
        <details>
          <summary>{tr('admin.smartHome.exampleAutomationDimThe')}</summary>
          <pre className="code-block"><code>{exampleAutomation(hookId)}</code></pre>
        </details>
      </div>

      <div className="settings-card guidance">
        <h2><Icon name="code" size={18} /> {tr('admin.smartHome.restSensorAmpDashboards')}</h2>
        <p className="muted">{tr('admin.smartHome.forHomeAssistantsRest')} <code>GET {st?.restPath ?? '/api/v1/status/now-playing'}</code> {tr('admin.smartHome.withAnApiKey')} <code>{'X-Api-Key'}</code>{tr('admin.smartHome.createAKeyUnder')}</p>
        <pre className="code-block"><code>{`sensor:
  - platform: rest
    name: Vibe streams
    resource: ${location.origin}${st?.restPath ?? '/api/v1/status/now-playing'}
    headers: { X-Api-Key: !secret vibe_api_key }
    value_template: "{{ value_json.activeStreams }}"
    json_attributes: [watching, transcodes, bandwidthKbps, sessions]
    scan_interval: 30`}</code></pre>
      </div>
    </div>
  );
}
