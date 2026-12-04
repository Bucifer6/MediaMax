import { useEffect, useState } from 'react';
import { Linking, Platform, View } from 'react-native';
import type { RemoteAccessStatus, ServerSettings } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { invalidate, useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { relativeTime } from '@/admin/format';
import { AdminPage, Badge, Body, Card, Heading, KeyValue, notify, NumberField, SaveBar, showError, SwitchField, TextField, type Tone } from '@/admin/ui';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

type Ra = ServerSettings['remoteAccess'];
const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' });

function upnpBadge(u: RemoteAccessStatus['upnp']): { tone: Tone; label: string } {
  if (!u.enabled) return { tone: 'muted', label: tr('player.off') };
  if (u.mapped) return { tone: 'success', label: tr('admin.remoteAccess.portForwarded') };
  if (u.error) return { tone: 'danger', label: tr('admin.remoteAccess.notWorking') };
  return { tone: 'warning', label: tr('admin.remoteAccess.waiting') };
}

/** Admin → Remote access: public URL, UPnP port forwarding and its status. */
export default function AdminRemoteAccess() {
  const t = useTheme();
  const admin = useAdminApi();
  const status = useQuery('admin:remote-access', () => admin.remoteAccess(), { staleMs: 0 });
  const settings = useQuery('admin:settings', () => admin.settings(), { staleMs: 0 });
  const [publicUrl, setPublicUrl] = useState('');
  const [ra, setRa] = useState<Ra>({ upnp: false, externalPort: null });
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const saved = settings.data;

  useEffect(() => {
    if (!saved) return;
    setPublicUrl(saved.publicUrl ?? '');
    setRa(saved.remoteAccess ?? { upnp: false, externalPort: null });
  }, [saved]);

  const dirty = !!saved && ((saved.publicUrl ?? '') !== publicUrl.trim() || !!saved.remoteAccess?.upnp !== ra.upnp || (saved.remoteAccess?.externalPort ?? null) !== ra.externalPort);

  const recheck = async () => {
    setChecking(true);
    try {
      const s = await admin.refreshRemoteAccess();
      status.setData(() => s);
    } catch (e) {
      showError(e);
    } finally {
      setChecking(false);
    }
  };
  const save = async () => {
    setSaving(true);
    try {
      const s = await admin.saveSettings({ publicUrl: publicUrl.trim().replace(/\/+$/, '') || null, remoteAccess: ra });
      settings.setData(() => s);
      invalidate('admin:settings');
      notify(tr('admin.remoteAccess.remoteAccessSettingsSaved'));
      // Give the server a moment to apply the UPnP change, then show the new status.
      setTimeout(() => void recheck(), 800);
    } catch (e) {
      showError(e);
    } finally {
      setSaving(false);
    }
  };
  const discard = () => {
    if (!saved) return;
    setPublicUrl(saved.publicUrl ?? '');
    setRa(saved.remoteAccess ?? { upnp: false, externalPort: null });
  };

  const st = status.data;
  return (
    <AdminPage
      title={tr('admin.remoteAccess.remoteAccess')}
      subtitle={tr('admin.remoteAccess.reachYourServerFrom')}
      right={<Button icon="refresh" size="sm" variant="ghost" loading={checking} accessibilityLabel={tr('admin.guideAdmin.refresh')} onPress={() => void recheck()} />}
      refreshing={status.refreshing}
      onRefresh={() => void Promise.all([status.refresh(), settings.refresh()])}
      footer={saved ? <SaveBar dirty={dirty} saving={saving} onSave={() => void save()} onDiscard={discard} /> : undefined}
    >
      <Heading>{tr('admin.guideAdmin.status')}</Heading>
      <Body q={status}>
        {(s) => {
          const u = s.upnp;
          const badge = upnpBadge(u);
          return (
            <Card>
              <KeyValue label={tr('admin.remoteAccess.localAddress')} value={`${s.lanAddress}:${s.port}`} mono />
              <KeyValue label={tr('admin.serverSettings.publicUrl')} value={s.publicUrl ?? tr('admin.remoteAccess.notSet')} mono={!!s.publicUrl} />
              <View style={{ flexDirection: 'row', gap: t.space.sm, alignItems: 'center' }}>
                <T variant="small" tone="muted" style={{ width: '38%' }}>
                  UPnP
                </T>
                <Badge label={badge.label} tone={badge.tone} />
              </View>
              <KeyValue label={tr('admin.remoteAccess.router')} value={u.router ?? tr('admin.serverImport.notFound')} />
              <KeyValue label={tr('admin.remoteAccess.externalAddress')} value={u.externalIp ? `${u.externalIp}${u.externalPort ? `:${u.externalPort}` : ''}` : tr('admin.storage.unknown')} mono={!!u.externalIp} />
              {u.error ? <KeyValue label={tr('admin.remoteAccess.error')} value={u.error} /> : null}
              <KeyValue label={tr('admin.updates.lastChecked')} value={u.lastCheckedAt ? relativeTime(u.lastCheckedAt) : tr('settings.never')} />
              {s.publicUrl ? <Button icon="open-outline" label={s.publicUrl} size="sm" variant="ghost" onPress={() => void Linking.openURL(s.publicUrl!).catch(() => undefined)} /> : null}
            </Card>
          );
        }}
      </Body>

      <Heading>{tr('nav.settings')}</Heading>
      <Body q={settings}>
        {() => (
          <SettingSection>
            <TextField label={tr('admin.serverSettings.publicUrl')} hint={tr('admin.remoteAccess.theAddressPeopleUse')} value={publicUrl} onChange={setPublicUrl} placeholder="https://media.example.com" keyboardType="url" mono />
            <SwitchField label={tr('admin.remoteAccess.forwardAPortAutomatically')} hint={tr('admin.remoteAccess.asksYourRouterTo')} value={ra.upnp} onChange={(v) => setRa({ ...ra, upnp: v })} />
            {ra.upnp ? (
              <NumberField
                label={tr('admin.remoteAccess.externalPort')}
                hint={tr('admin.remoteAccess.leaveEmptyToUse', { value: st ? ` (${st.port})` : '' })}
                placeholder={st ? String(st.port) : tr('admin.remoteAccess.sameAsServer')}
                value={ra.externalPort}
                rules={{ min: 1, max: 65535, integer: true, nullable: true }}
                onChange={(v) => setRa({ ...ra, externalPort: v })}
              />
            ) : null}
          </SettingSection>
        )}
      </Body>

      <Heading>{tr('admin.remoteAccess.useHttps')}</Heading>
      <Card>
        <T variant="small">
          {tr('admin.remoteAccess.upnpExposesVibeOver')} Caddy {tr('admin.remoteAccess.thisIsATwo')}
        </T>
        <View style={{ padding: t.space.sm, borderRadius: t.radius * 0.7, backgroundColor: t.alpha(t.colors.text, 0.06) }}>
          <T variant="caption" selectable style={{ fontFamily: MONO, fontWeight: '400' }}>
            {tr('admin.remoteAccess.mediaExampleCom', { value: st?.port ?? 8484 })}
          </T>
        </View>
        <T variant="small" tone="muted">
          {tr('admin.remoteAccess.pointADnsRecord')}
        </T>
        <T weight="700">{tr('admin.remoteAccess.runningInDocker')}</T>
        <T variant="small" tone="muted">
          {tr('admin.remoteAccess.upnpDiscoveryNeedsTo')}network_mode: host {tr('admin.remoteAccess.inDockerComposeOr')} --network host{tr('admin.remoteAccess.withTheDefaultBridge')}
        </T>
      </Card>
    </AdminPage>
  );
}
