import { useState } from 'react';
import { View } from 'react-native';
import type { Webhook, WebhookFormat } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { Button } from '@/components/Button';
import { SettingSection } from '@/components/SettingRow';
import { Actions, MultiSelectField, Note, notify, SelectField, showError, SwitchField, TextField } from '@/admin/ui';
import { t as tr } from '@/i18n';
import { newWebhook, WEBHOOK_EVENTS } from './defaults';

const newId = () => Math.random().toString(36).slice(2, 10);

/** Server settings → Webhooks: URL, on/off, payload format, events, Test, remove; saved with the settings. */
export function WebhooksEditor({ value, onChange }: { value: Webhook[]; onChange: (v: Webhook[]) => void }) {
  const admin = useAdminApi();
  const [testing, setTesting] = useState<string | null>(null);
  const setHook = (id: string, p: Partial<Webhook>) => onChange(value.map((w) => (w.id === id ? { ...w, ...p } : w)));
  const test = async (w: Webhook) => {
    setTesting(w.id);
    try {
      const r = await admin.testWebhook(w.url);
      if (r.ok) notify(tr('admin.serverSettings.webhookResponded', { value: r.status ? ` (${r.status})` : '' }));
      else showError(tr('admin.serverSettings.webhookTestFailed', { value: r.error ?? r.message ?? (r.status ? `HTTP ${r.status}` : tr('admin.serverSettings.noResponse')) }));
    } catch (e) {
      showError(e);
    } finally {
      setTesting(null);
    }
  };
  return (
    <View>
      <Note style={{ marginBottom: 8 }}>{tr('admin.serverSettings.vibePostsAJson')}</Note>
      {value.map((w, i) => (
        <View key={w.id} style={{ marginBottom: 4 }}>
          <SettingSection title={`${tr('admin.serverSettings.webhooks')} ${i + 1}`}>
            <TextField label="URL" value={w.url} onChange={(url) => setHook(w.id, { url })} placeholder="https://example.com/hook" mono keyboardType="url" />
            <SwitchField label={tr('admin.branding.enabled')} value={w.enabled} onChange={(enabled) => setHook(w.id, { enabled })} />
            <SelectField<WebhookFormat>
              label={tr('admin.serverSettings.payloadFormat')}
              hint={w.format === 'home-assistant' ? tr('admin.serverSettings.flatPayloadForHas') : undefined}
              value={w.format ?? 'mediamax'}
              options={[
                { value: 'mediamax', label: tr('admin.serverSettings.vibeJson') },
                { value: 'home-assistant', label: tr('admin.serverSettings.homeAssistantFlatJson') },
              ]}
              onChange={(format) => setHook(w.id, { format })}
            />
            <MultiSelectField label={tr('admin.plugins.events')} options={WEBHOOK_EVENTS.map((ev) => ({ value: ev, label: ev }))} selected={w.events} onChange={(events) => setHook(w.id, { events: (events ?? []) as Webhook['events'] })} />
          </SettingSection>
          <Actions style={{ marginTop: -8, marginBottom: 12 }}>
            <Button icon="flash-outline" label={tr('admin.serverSettings.test')} size="sm" variant="secondary" loading={testing === w.id} disabled={!w.url.trim()} onPress={() => void test(w)} />
            <Button icon="trash-outline" label={tr('item.remove')} size="sm" variant="ghost" onPress={() => onChange(value.filter((x) => x.id !== w.id))} />
          </Actions>
        </View>
      ))}
      <Button icon="add" label={tr('admin.serverSettings.addWebhook')} variant="secondary" onPress={() => onChange([...value, newWebhook(newId())])} style={{ alignSelf: 'flex-start' }} />
    </View>
  );
}
