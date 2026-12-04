import { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { HomeAssistantSettings, HomeAssistantStatus } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { useQuery, invalidate } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { cleanWebhookId } from '@/admin/extras';
import { isDirty } from '@/admin/form';
import { relativeTime } from '@/admin/format';
import { Actions, AdminPage, Badge, Card, Heading, KeyValue, Note, notify, SaveBar, showError, SwitchField, TextField, type Tone } from '@/admin/ui';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

type MqttState = HomeAssistantStatus['mqtt']['state'];
const STATE_TONE: Record<MqttState, Tone> = { connected: 'success', connecting: 'warning', disconnected: 'warning', error: 'danger', disabled: 'muted' };
const stateLabel = (s: MqttState) =>
  s === 'connected' ? tr('nav.connected') : s === 'connecting' ? tr('admin.smartHome.connecting') : s === 'disconnected' ? tr('admin.smartHome.reconnecting') : s === 'error' ? tr('admin.smartHome.notConnected') : tr('player.off');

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

function Code({ children }: { children: string }) {
  const t = useTheme();
  return (
    <View style={{ backgroundColor: t.alpha('#000000', 0.25), borderRadius: 8, padding: t.space.sm }}>
      <T variant="caption" selectable style={{ fontFamily: 'monospace', fontWeight: '400' }}>
        {children}
      </T>
    </View>
  );
}

/** Home Assistant over MQTT discovery, a one-tap Home Assistant webhook, and the REST sensor recipe. */
export default function AdminSmartHome() {
  const admin = useAdminApi();
  const q = useQuery('admin:homeAssistant', () => admin.homeAssistant(), { staleMs: 0 });
  const [s, setS] = useState<HomeAssistantSettings | null>(null);
  const [busy, setBusy] = useState<'' | 'save' | 'test' | 'discovery' | 'hook'>('');
  const [haUrl, setHaUrl] = useState('http://homeassistant.local:8123');
  const [hookId, setHookId] = useState(() => `vibe_${Math.random().toString(36).slice(2, 10)}`);
  const [showExample, setShowExample] = useState(false);
  const { setData } = q;

  useEffect(() => {
    if (q.data) setS((cur) => cur ?? q.data!.settings);
  }, [q.data]);

  // Keep the connection badge fresh while the page is open.
  useEffect(() => {
    const id = setInterval(() => {
      admin
        .homeAssistant()
        .then((r) => setData((d) => (d ? { ...d, status: r.status } : r)))
        .catch(() => undefined);
    }, 5000);
    return () => clearInterval(id);
  }, [admin, setData]);

  const m = s?.mqtt;
  const st = q.data?.status;
  const dirty = isDirty(q.data?.settings, s);
  const setM = (p: Partial<HomeAssistantSettings['mqtt']>) => setS((x) => (x ? { mqtt: { ...x.mqtt, ...p } } : x));

  const run = async (kind: typeof busy, fn: () => Promise<void>) => {
    setBusy(kind);
    try {
      await fn();
    } catch (e) {
      showError(e);
    } finally {
      setBusy('');
    }
  };
  const save = () =>
    run('save', async () => {
      if (!s) return;
      const r = await admin.saveHomeAssistant(s);
      setData(() => r);
      setS(r.settings);
      notify(s.mqtt.enabled ? tr('admin.smartHome.savedConnectingToThe') : tr('settings.profiles.saved'));
    });
  const test = () =>
    run('test', async () => {
      if (!s) return;
      const r = await admin.testMqtt(s);
      if (r.ok) notify(r.message);
      else showError(new Error(tr('admin.smartHome.mqttTestFailed', { message: r.message })));
    });
  const discovery = () =>
    run('discovery', async () => {
      const r = await admin.publishDiscovery();
      setData((d) => (d ? { ...d, status: r.status } : d));
      notify(tr('admin.smartHome.publishedEntitiesEntitiesTo', { entities: r.entities }));
    });
  const addHook = () =>
    run('hook', async () => {
      const r = await admin.addHaWebhook(haUrl.trim(), hookId);
      // The hook is stored in the server settings' webhooks: refresh the Webhooks tab's copy.
      invalidate('admin:settings');
      const res = await admin.testHaWebhook(r.webhook.url);
      if (res.ok) notify(tr('admin.smartHome.webhookAddedAndHome'));
      else showError(new Error(tr('admin.smartHome.webhookTestFailed', { error: res.error ?? `HTTP ${res.status}` })));
    });

  const restPath = st?.restPath ?? '/api/v1/status/now-playing';
  const restExample = `sensor:
  - platform: rest
    name: Vibe streams
    resource: ${admin.client.baseUrl}${restPath}
    headers: { X-Api-Key: !secret vibe_api_key }
    value_template: "{{ value_json.activeStreams }}"
    json_attributes: [watching, transcodes, bandwidthKbps, sessions]
    scan_interval: 30`;

  return (
    <AdminPage
      title={tr('admin.smartHome.smartHome')}
      loading={!s && !q.error}
      error={!s ? q.error : null}
      onRetry={() => void q.refresh()}
      refreshing={q.refreshing}
      onRefresh={() => void q.refresh()}
      footer={<SaveBar dirty={dirty} saving={busy === 'save'} onSave={() => void save()} onDiscard={() => q.data && setS(q.data.settings)} />}
    >
      {m && st ? (
        <>
          <Note>{tr('admin.smartHome.connectVibeToHome')}</Note>
          <Heading>{tr('admin.smartHome.homeAssistantMqtt')}</Heading>
          <Card>
            <KeyValue
              label={tr('admin.smartHome.connection')}
              value={<Badge label={stateLabel(st.mqtt.state)} tone={STATE_TONE[st.mqtt.state]} />}
            />
            {st.mqtt.error && st.mqtt.state !== 'connected' ? (
              <T variant="caption" tone="danger">
                {st.mqtt.error}
              </T>
            ) : null}
            {st.mqtt.connectedAt && st.mqtt.state === 'connected' ? (
              <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                {tr('admin.smartHome.since', { value: relativeTime(st.mqtt.connectedAt) })}
              </T>
            ) : null}
            <KeyValue
              label={tr('admin.smartHome.entities')}
              value={st.mqtt.entities ? tr('admin.smartHome.announced', { entities: st.mqtt.entities, value: st.mqtt.lastDiscoveryAt ? ` · ${relativeTime(st.mqtt.lastDiscoveryAt)}` : '' }) : tr('admin.smartHome.noneYet')}
            />
            {st.mqtt.availabilityTopic ? <KeyValue label={tr('admin.smartHome.availabilityTopic')} value={st.mqtt.availabilityTopic} mono /> : null}
          </Card>
          <SettingSection>
            <SwitchField label={tr('admin.smartHome.publishToHomeAssistant')} hint={tr('admin.smartHome.usesMqttDiscoverySo')} value={m.enabled} onChange={(v) => setM({ enabled: v })} />
            <TextField label={tr('admin.smartHome.brokerUrl')} hint={tr('admin.smartHome.brokerUrlHint')} placeholder="mqtt://192.168.1.10:1883" mono keyboardType="url" value={m.brokerUrl} onChange={(v) => setM({ brokerUrl: v })} />
            <TextField label={tr('settings.security.username')} value={m.username ?? ''} onChange={(v) => setM({ username: v || null })} />
            <TextField
              label={tr('settings.password')}
              hint={m.password === '••••' ? tr('admin.smartHome.savedTypeToReplace') : undefined}
              secure
              value={m.password ?? ''}
              onChange={(v) => setM({ password: v || null })}
            />
            <TextField label={tr('admin.smartHome.baseTopic')} hint={tr('admin.smartHome.vibePublishesItsStates')} placeholder="mediamax" mono value={m.baseTopic} onChange={(v) => setM({ baseTopic: v })} />
            <TextField label={tr('admin.smartHome.discoveryPrefix')} hint={tr('admin.smartHome.homeAssistantsDefaultIs')} placeholder="homeassistant" mono value={m.discoveryPrefix} onChange={(v) => setM({ discoveryPrefix: v })} />
            <SwitchField label={tr('admin.smartHome.useTls')} hint={tr('admin.smartHome.alwaysOnForMqtts')} value={m.tls} onChange={(v) => setM({ tls: v })} />
            {m.tls || /^mqtts:/i.test(m.brokerUrl) ? <SwitchField label={tr('admin.smartHome.allowSelfSignedBroker')} value={m.tlsInsecure} onChange={(v) => setM({ tlsInsecure: v })} /> : null}
            <SwitchField label={tr('admin.smartHome.oneNowPlayingSensor')} hint={tr('admin.smartHome.eachTvPhoneOr')} value={m.perDeviceSensors} onChange={(v) => setM({ perDeviceSensors: v })} />
          </SettingSection>
          <Actions>
            <Button icon="flash-outline" label={tr('admin.serverImport.testConnection')} size="sm" variant="secondary" loading={busy === 'test'} disabled={!m.brokerUrl} onPress={() => void test()} />
            <Button
              icon="refresh"
              label={tr('admin.smartHome.publishDiscoveryNow')}
              size="sm"
              variant="secondary"
              loading={busy === 'discovery'}
              disabled={st.mqtt.state !== 'connected' || dirty}
              onPress={() => void discovery()}
            />
          </Actions>
          <Card>
            <T variant="small" weight="600">
              {tr('admin.smartHome.whatHomeAssistantGets')}
            </T>
            {[
              `${tr('admin.smartHome.sensors')} ${tr('admin.smartHome.activeStreamsTranscodesStreaming')}`,
              `${tr('admin.smartHome.binarySensor')} ${tr('admin.smartHome.someoneIsWatchingOn')}`,
              `${tr('admin.smartHome.perDevice')} ${tr('admin.smartHome.aNowPlayingSensor')} sensor.living_room_tv_alice_now_playing.`,
              `${tr('admin.smartHome.button')} ${tr('admin.smartHome.scanLibraries')} ${tr('admin.smartHome.event')} ${tr('admin.smartHome.playbackStartedPausedResumed')}`,
              tr('admin.smartHome.everythingGoesUnavailableWhen'),
            ].map((line) => (
              <T key={line} variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                • {line}
              </T>
            ))}
          </Card>

          <Heading>{tr('admin.smartHome.homeAssistantWebhookNo')}</Heading>
          <Note>{`${tr('admin.smartHome.addsAWebhookIn')} ${tr('admin.arrSettings.webhook')} ${tr('admin.smartHome.triggerUsingTheId')}`}</Note>
          <SettingSection>
            <TextField label={tr('admin.smartHome.homeAssistantUrl')} placeholder="http://homeassistant.local:8123" mono keyboardType="url" value={haUrl} onChange={setHaUrl} />
            <TextField label={tr('admin.smartHome.webhookId')} mono value={hookId} onChange={(v) => setHookId(cleanWebhookId(v))} />
          </SettingSection>
          <Actions>
            <Button icon="add" label={tr('admin.smartHome.addHomeAssistantWebhook')} size="sm" loading={busy === 'hook'} disabled={!haUrl.trim() || !hookId} onPress={() => void addHook()} />
            <Button icon={showExample ? 'chevron-up' : 'code-slash-outline'} label={tr('admin.smartHome.exampleAutomationDimThe')} size="sm" variant="ghost" onPress={() => setShowExample((x) => !x)} />
          </Actions>
          <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
            {tr('admin.smartHome.manageItLaterUnder')}
          </T>
          {showExample ? <Code>{exampleAutomation(hookId)}</Code> : null}

          <Heading>{tr('admin.smartHome.restSensorAmpDashboards')}</Heading>
          <Note>{`${tr('admin.smartHome.forHomeAssistantsRest')} GET ${restPath} ${tr('admin.smartHome.withAnApiKey')} X-Api-Key${tr('admin.smartHome.createAKeyUnder')}`}</Note>
          <Code>{restExample}</Code>
        </>
      ) : null}
    </AdminPage>
  );
}
