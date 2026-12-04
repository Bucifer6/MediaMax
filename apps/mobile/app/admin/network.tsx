import { useEffect, useState } from 'react';
import { Platform, Share, View } from 'react-native';
import type { NetworkSettings } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { isDirty } from '@/admin/form';
import { addToList, connectionCheck, proxySnippets, urlHost } from '@/admin/system';
import { Actions, AdminPage, Badge, Badges, Card, confirmAction, Heading, KeyValue, Note, notify, NumberField, SaveBar, showError, SwitchField, TextField } from '@/admin/ui';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

type Mode = NetworkSettings['mode'];
const MODES = (): { id: Mode; title: string; text: string }[] => [
  { id: 'direct', title: tr('admin.network.direct'), text: tr('admin.network.clientsConnectStraightTo') },
  { id: 'proxy', title: tr('admin.network.behindMyReverseProxy'), text: tr('admin.network.youAlreadyRunNginx') },
  { id: 'builtin', title: tr('admin.network.builtInHttps'), text: tr('admin.network.vibeRunsCaddyItself') },
];
const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' });

/** Admin → Network: direct, behind a reverse proxy (trusted proxies + ready-made configs), or built-in HTTPS. */
export default function AdminNetwork() {
  const t = useTheme();
  const admin = useAdminApi();
  const q = useQuery('admin:network', () => admin.network(), { staleMs: 0 });
  const [draft, setDraft] = useState<NetworkSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [snip, setSnip] = useState('nginx');
  const [proxyTarget, setProxyTarget] = useState('');
  const [trustText, setTrustText] = useState('');
  const data = q.data;

  useEffect(() => {
    if (data && !draft) setDraft(data.settings);
  }, [data, draft]);
  // While built-in HTTPS is starting, poll for the certificate.
  useEffect(() => {
    if (data?.settings.mode !== 'builtin' || data.builtin.certificate?.ok) return;
    const id = setInterval(() => void q.refresh(), 5000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.settings.mode, data?.builtin.certificate?.ok]);

  const dirty = isDirty(data?.settings, draft);
  const set = (p: Partial<NetworkSettings>) => setDraft((d) => (d ? { ...d, ...p } : d));
  const setB = (p: Partial<NetworkSettings['builtinHttps']>) => setDraft((d) => (d ? { ...d, builtinHttps: { ...d.builtinHttps, ...p } } : d));

  const save = async () => {
    if (!draft || !data) return;
    if (draft.mode === 'builtin' && data.settings.mode !== 'builtin') {
      const ok = await confirmAction(
        tr('admin.network.turnOnBuiltIn'),
        tr('admin.network.vibeWillListenOn', { httpPort: draft.builtinHttps.httpPort, httpsPort: draft.builtinHttps.httpsPort, domain: draft.builtinHttps.domain ?? '' }),
        tr('settings.security.turnOn'),
        false,
      );
      if (!ok) return;
    }
    setSaving(true);
    try {
      const s = await admin.saveNetwork(draft);
      setDraft(s);
      notify(s.mode === 'builtin' ? tr('admin.network.savedBuiltInHttps') : tr('admin.network.networkSettingsSaved'));
      await q.refresh();
    } catch (e) {
      showError(e);
    } finally {
      setSaving(false);
    }
  };

  const body = () => {
    if (!data || !draft) return null;
    const you = data.you;
    const b = data.builtin;
    const domain = draft.builtinHttps.domain || urlHost(data.publicUrl) || 'media.example.com';
    const list = proxySnippets(domain, proxyTarget.trim() || 'vibe:8484');
    const shown = list.find((s) => s.id === snip) ?? list[0];
    const check = connectionCheck(you, draft.mode);
    const checkText = {
      untrustedDirectMode: () => tr('admin.network.yourRequestCameThrough', { socketAddress: you.socketAddress, ip: you.ip }),
      trusted: () => tr('admin.network.trustedProxy', { proxy: you.socketAddress, ip: you.ip, protocol: you.protocol.toUpperCase() }),
      untrusted: () => tr('admin.network.yourRequestCameThrough2', { socketAddress: you.socketAddress, ip: you.ip }),
      proxyButDirect: () => tr('admin.network.thisRequestDidntCome', { ip: you.ip }),
      direct: () => tr('admin.network.youreConnectedDirectlyFrom', { ip: you.ip }),
    }[check.kind]();
    const trusted = data.envTrustedProxies ?? draft.trustedProxies;
    const locked = !!data.envTrustedProxies;
    return (
      <>
        <Heading>{tr('admin.network.connectionMode')}</Heading>
        <View accessibilityRole="radiogroup" style={{ gap: t.space.sm }}>
          {MODES().map((m) => {
            const on = draft.mode === m.id;
            return (
              <Focusable
                key={m.id}
                onPress={() => set({ mode: m.id })}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                accessibilityLabel={m.title}
                style={{ flexDirection: 'row', gap: t.space.md, padding: t.space.md, borderRadius: t.radius, backgroundColor: t.colors.surface, borderWidth: on ? 2 : 0, borderColor: t.colors.primary }}
              >
                <Icon name={on ? 'radio-button-on' : 'radio-button-off'} color={on ? t.colors.primary : t.colors.textMuted} />
                <View style={{ flex: 1, gap: 2 }}>
                  <T weight="700">{m.title}</T>
                  <T variant="small" tone="muted">
                    {m.text}
                  </T>
                  {m.id === 'builtin' && !b.available ? (
                    <T variant="small" tone="warning">
                      {tr('admin.network.caddyIsntInstalledHere')}
                    </T>
                  ) : null}
                </View>
              </Focusable>
            );
          })}
        </View>

        <Heading>{tr('admin.network.connectionCheck')}</Heading>
        <Card>
          <Note tone={check.tone === 'success' ? 'success' : check.tone === 'warning' ? 'warning' : 'danger'} style={{ paddingHorizontal: 0 }}>
            {checkText}
          </Note>
          <KeyValue label={tr('admin.network.addressVibeUses')} value={you.ip} mono />
          <KeyValue label={tr('admin.network.connectedFrom')} value={you.socketAddress} mono />
          <KeyValue label="X-Forwarded-For" value={you.forwardedFor ?? '—'} mono />
          <KeyValue label={tr('admin.network.protocol')} value={`${you.protocol}${you.forwardedProto ? ` ${tr('admin.network.xForwardedProto', { forwardedProto: you.forwardedProto })}` : ''}`} mono />
          <KeyValue label={tr('player.host')} value={you.host} mono />
          <KeyValue label={tr('admin.serverSettings.publicUrl')} value={data.publicUrl ?? tr('admin.network.notSetServerSettings')} mono={!!data.publicUrl} />
        </Card>

        {draft.mode === 'proxy' ? (
          <>
            <Heading>{tr('admin.network.trustedProxies')}</Heading>
            <Card>
              <T variant="small" tone="muted">
                {tr('admin.network.vibeBelievesTheX')} loopback, linklocal {tr('admin.network.and')} uniquelocal {tr('admin.network.coverThisMachineAnd')}
              </T>
              {locked ? (
                <T variant="small" tone="warning">
                  {tr('admin.network.setByVibeTrusted')}
                </T>
              ) : null}
              <Badges>
                {trusted.length ? (
                  trusted.map((v) => (
                    <Focusable
                      key={v}
                      onPress={locked ? undefined : () => set({ trustedProxies: draft.trustedProxies.filter((x) => x !== v) })}
                      accessibilityRole="button"
                      accessibilityLabel={tr('web.playRules.removeValue', { value: v })}
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: t.alpha(t.colors.text, 0.08) }}
                    >
                      <T variant="small" style={{ fontFamily: MONO }}>
                        {v}
                      </T>
                      {!locked ? <Icon name="close" size={14} color={t.colors.textMuted} /> : null}
                    </Focusable>
                  ))
                ) : (
                  <T variant="small" tone="muted">
                    {tr('admin.network.nobodyXForwardedFor')}
                  </T>
                )}
              </Badges>
              {!locked ? (
                <>
                  <View style={{ marginHorizontal: -t.space.md }}>
                    <TextField label={tr('admin.network.addATrustedProxy')} value={trustText} onChange={setTrustText} placeholder="172.18.0.0/16, 10.0.0.5, loopback…" mono />
                  </View>
                  <Actions>
                    <Button
                      icon="add"
                      label={tr('admin.guideAdmin.add')}
                      size="sm"
                      disabled={!trustText.trim()}
                      onPress={() => {
                        set({ trustedProxies: addToList(draft.trustedProxies, trustText) });
                        setTrustText('');
                      }}
                    />
                    <Button label={tr('admin.network.resetToPrivateNetworks')} size="sm" variant="ghost" onPress={() => set({ trustedProxies: ['loopback', 'linklocal', 'uniquelocal'] })} />
                    {you.forwardedFor && !you.proxyTrusted ? (
                      <Button label={tr('admin.network.trustSocketaddress', { socketAddress: you.socketAddress })} size="sm" variant="secondary" onPress={() => set({ trustedProxies: addToList(draft.trustedProxies, you.socketAddress) })} />
                    ) : null}
                  </Actions>
                </>
              ) : null}
            </Card>

            <Heading>{tr('admin.network.proxyConfiguration')}</Heading>
            <Card>
              <T variant="small" tone="muted">
                {tr('admin.network.pointYourProxyAt')} {domain}:
              </T>
              <View style={{ marginHorizontal: -t.space.md }}>
                <TextField label={tr('admin.network.vibeAddressSeenBy')} hint={tr('admin.network.useVibe8484For')} value={proxyTarget} onChange={setProxyTarget} placeholder="vibe:8484" mono />
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {list.map((s) => (
                  <Chip key={s.id} label={s.label} selected={s.id === shown.id} onPress={() => setSnip(s.id)} />
                ))}
              </View>
              <View style={{ padding: t.space.sm, borderRadius: t.radius * 0.7, backgroundColor: t.alpha(t.colors.text, 0.06) }}>
                <T variant="caption" selectable style={{ fontFamily: MONO, fontWeight: '400' }}>
                  {shown.code}
                </T>
              </View>
              <Actions>
                <Button icon="share-outline" label={tr('app.admin.share')} size="sm" variant="secondary" onPress={() => void Share.share({ message: shown.code }).catch(() => undefined)} />
              </Actions>
              <T variant="small" tone="muted">
                {tr('admin.network.thenSetThePublic')} https://{domain} {tr('admin.network.soInvitesShareLinks')}
              </T>
            </Card>
          </>
        ) : null}

        {draft.mode === 'builtin' ? (
          <>
            <Heading>{tr('admin.network.builtInHttps')}</Heading>
            <SettingSection>
              <TextField label={tr('admin.network.domain')} hint={tr('admin.network.aDnsNameThat')} value={draft.builtinHttps.domain ?? ''} onChange={(v) => setB({ domain: v.trim() || null })} placeholder="media.example.com" mono keyboardType="url" />
              <TextField label={tr('admin.network.emailOptional')} hint={tr('admin.network.letsEncryptWritesHere')} value={draft.builtinHttps.email ?? ''} onChange={(v) => setB({ email: v.trim() || null })} keyboardType="email-address" />
              <NumberField label={tr('admin.network.httpPort')} hint={tr('admin.network.80ForCertificatesInside')} value={draft.builtinHttps.httpPort} rules={{ min: 1, max: 65535, integer: true }} onChange={(v) => v != null && setB({ httpPort: v })} />
              <NumberField label={tr('admin.network.httpsPort')} value={draft.builtinHttps.httpsPort} rules={{ min: 1, max: 65535, integer: true }} onChange={(v) => v != null && setB({ httpsPort: v })} />
              <SwitchField label={tr('admin.network.sendHstsBrowsersAlways')} value={draft.builtinHttps.hsts} onChange={(v) => setB({ hsts: v })} />
              <SwitchField label={tr('admin.network.testModeLetsEncrypt')} value={draft.builtinHttps.staging} onChange={(v) => setB({ staging: v })} />
            </SettingSection>
            {data.settings.mode === 'builtin' ? (
              <Card>
                <T weight="700">{tr('admin.guideAdmin.status')}</T>
                <Badges>
                  {b.running ? <Badge label={tr('admin.network.running')} tone="success" /> : <Badge label={tr('admin.network.stopped')} tone="danger" />}
                  {b.version ? <Badge label={tr('admin.network.caddyVersion', { version: b.version })} /> : null}
                </Badges>
                {b.error ? (
                  <T variant="small" tone="danger">
                    {b.error}
                  </T>
                ) : null}
                {b.certificate ? (
                  b.certificate.ok ? (
                    <T variant="small">{tr('admin.network.certificateFromValidFor', { issuer: b.certificate.issuer ?? tr('admin.network.unknownIssuer'), count: b.certificate.daysLeft ?? 0 })}</T>
                  ) : (
                    <T variant="small" tone="warning">
                      {tr('admin.network.noValidCertificateYet')}
                      {b.certificate.error ? `: ${b.certificate.error}` : ''}. {tr('admin.network.canTakeAMinute')}
                    </T>
                  )
                ) : null}
                {b.log.length ? (
                  <View style={{ padding: t.space.sm, borderRadius: t.radius * 0.7, backgroundColor: t.alpha(t.colors.text, 0.06) }}>
                    <T variant="caption" selectable style={{ fontFamily: MONO, fontWeight: '400' }}>
                      {b.log.join('\n')}
                    </T>
                  </View>
                ) : null}
              </Card>
            ) : null}
          </>
        ) : null}
      </>
    );
  };

  return (
    <AdminPage
      title={tr('player.stat.network')}
      subtitle={tr('admin.network.howPeopleReachThis')}
      loading={!data && !q.error}
      error={!data ? q.error : null}
      onRetry={() => void q.refresh()}
      refreshing={q.refreshing}
      onRefresh={() => void q.refresh()}
      footer={<SaveBar dirty={dirty} saving={saving} onSave={() => void save()} onDiscard={() => data && setDraft(data.settings)} />}
    >
      {body()}
    </AdminPage>
  );
}
