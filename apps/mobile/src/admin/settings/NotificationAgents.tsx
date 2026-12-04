import { useState } from 'react';
import { View } from 'react-native';
import type { NotificationAgent, NotificationAgentKind, NotifyEvent } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { SettingSection } from '@/components/SettingRow';
import { Sheet } from '@/components/Sheet';
import { Loading } from '@/components/States';
import { ActionRow, Actions, MultiSelectField, Note, notify, showError, SwitchField, TextField } from '@/admin/ui';
import { t as tr } from '@/i18n';

const EVENTS = (): { value: NotifyEvent; label: string }[] => [
  { value: 'request.pending', label: tr('admin.notificationAgents.newRequest') },
  { value: 'request.auto_approved', label: tr('admin.notificationAgents.autoApproved') },
  { value: 'request.approved', label: tr('admin.notificationAgents.approved') },
  { value: 'request.declined', label: tr('web.requests.declined') },
  { value: 'request.available', label: tr('web.discoverCards.available') },
  { value: 'request.failed', label: tr('admin.serverImport.failed') },
  { value: 'request.comment', label: tr('admin.notificationAgents.requestComment') },
  { value: 'issue.created', label: tr('admin.notificationAgents.newIssue') },
  { value: 'issue.comment', label: tr('admin.notificationAgents.issueComment') },
  { value: 'issue.resolved', label: tr('admin.notificationAgents.issueResolved') },
  { value: 'issue.reopened', label: tr('admin.notificationAgents.issueReopened') },
];

/** Discord, Slack, Telegram, ntfy, Gotify, Pushover, email and JSON webhook agents, with per-event toggles and Test. */
export function NotificationAgentsEditor({ value, onChange }: { value: NotificationAgent[]; onChange: (v: NotificationAgent[]) => void }) {
  const admin = useAdminApi();
  const kinds = useQuery('admin:notify-kinds', () => admin.notificationAgentKinds());
  const [testing, setTesting] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const upd = (id: string, p: Partial<NotificationAgent>) => onChange(value.map((a) => (a.id === id ? { ...a, ...p } : a)));
  const add = (kind: NotificationAgentKind) => {
    const info = kinds.data?.find((k) => k.kind === kind);
    onChange([...value, { id: `new-${Date.now().toString(36)}`, kind, name: info?.label ?? kind, enabled: true, events: EVENTS().map((e) => e.value), config: {} }]);
    setPicking(false);
  };
  const test = async (a: NotificationAgent) => {
    setTesting(a.id);
    try {
      const r = await admin.testNotificationAgent(a);
      if (r.ok) notify(tr('admin.notificationAgents.nameTestSent', { name: a.name }));
      else showError(`${a.name}: ${r.message}`);
    } catch (e) {
      showError(e);
    } finally {
      setTesting(null);
    }
  };
  if (!kinds.data && kinds.loading) return <Loading style={{ paddingVertical: 40 }} />;
  return (
    <View>
      <Note style={{ marginBottom: 8 }}>{tr('admin.notificationAgents.sendRequestAndIssue')}</Note>
      {kinds.error && !kinds.data ? <Note tone="danger">{kinds.error.message}</Note> : null}
      {value.map((a) => {
        const info = kinds.data?.find((k) => k.kind === a.kind);
        return (
          <View key={a.id}>
            <SettingSection title={info?.label ?? a.kind}>
              <TextField label={tr('settings.profiles.name')} value={a.name} onChange={(name) => upd(a.id, { name })} autoCapitalize="sentences" />
              <SwitchField label={tr('admin.branding.enabled')} value={a.enabled} onChange={(enabled) => upd(a.id, { enabled })} />
              {(info?.fields ?? []).map((f) => (
                <TextField
                  key={f.key}
                  label={`${f.label}${f.required ? '' : ` ${tr('admin.notificationAgents.optional')}`}`}
                  hint={f.hint}
                  placeholder={f.placeholder}
                  secure={f.secret}
                  mono={f.secret}
                  value={a.config[f.key] ?? ''}
                  onChange={(v) => upd(a.id, { config: { ...a.config, [f.key]: v } })}
                />
              ))}
              <MultiSelectField label={tr('admin.plugins.events')} options={EVENTS()} selected={a.events} onChange={(events) => upd(a.id, { events: (events ?? []) as NotifyEvent[] })} />
            </SettingSection>
            <Actions style={{ marginTop: -8, marginBottom: 12 }}>
              <Button icon="flash-outline" label={tr('admin.serverSettings.test')} size="sm" variant="secondary" loading={testing === a.id} onPress={() => void test(a)} />
              <Button icon="trash-outline" label={tr('item.remove')} size="sm" variant="ghost" onPress={() => onChange(value.filter((x) => x.id !== a.id))} />
            </Actions>
          </View>
        );
      })}
      <Button icon="add" label={tr('admin.notificationAgents.addNotificationAgent')} variant="secondary" disabled={!kinds.data?.length} onPress={() => setPicking(true)} style={{ alignSelf: 'flex-start' }} />
      <Note style={{ marginTop: 8 }}>{tr('admin.notificationAgents.saveChangesToKeep')}</Note>
      <Sheet visible={picking} onClose={() => setPicking(false)} title={tr('admin.notificationAgents.addNotificationAgent')}>
        <View style={{ marginHorizontal: -16 }}>
          <SettingSection>
            {(kinds.data ?? []).map((k) => (
              <ActionRow key={k.kind} icon="notifications-outline" label={k.label} onPress={() => add(k.kind)} />
            ))}
          </SettingSection>
        </View>
      </Sheet>
    </View>
  );
}
