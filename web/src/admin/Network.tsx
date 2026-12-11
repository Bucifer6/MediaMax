import { proxySnippets } from './networkSnippets';
import { useEffect, useMemo, useState } from 'react';
import type { NetworkSettings, NetworkStatus } from '@mediamax/shared';
import { http } from '../api/client';
import { useToast } from '../state/toast';
import { Badge, ErrorState, Field, Skeleton, Spinner, useConfirm } from '../components/ui';
import { AdminHeader } from './AdminRoutes';
import { t as tr } from '../i18n';
import { copyText } from '../pages/SecuritySettings';

const api = {
  status: () => http.get<NetworkStatus>('/admin/network'),
  save: (s: Partial<NetworkSettings>) => http.put<NetworkSettings>('/admin/network', s),
};

type Mode = NetworkSettings['mode'];
const MODES: { id: Mode; title: string; text: string }[] = [
  { id: 'direct', get title() { return tr('admin.network.direct'); }, get text() { return tr('admin.network.clientsConnectStraightTo'); } },
  { id: 'proxy', get title() { return tr('admin.network.behindMyReverseProxy'); }, get text() { return tr('admin.network.youAlreadyRunNginx'); } },
  { id: 'builtin', get title() { return tr('admin.network.builtInHttps'); }, get text() { return tr('admin.network.vibeRunsCaddyItself'); } },
];


function ListEditor({ value, onChange, locked, placeholder, label, empty }: { value: string[]; onChange: (v: string[]) => void; locked?: boolean; placeholder: string; label: string; empty: string }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const parts = draft.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
    if (parts.length) onChange([...new Set([...value, ...parts])]);
    setDraft('');
  };
  return (
    <div>
      <div className="chip-row net-chips">
        {value.map((v) => (
          <span key={v} className="net-chip mono">
            {v}
            {!locked && <button type="button" aria-label={tr('web.playRules.removeValue', { value: v })} onClick={() => onChange(value.filter((x) => x !== v))}>×</button>}
          </span>
        ))}
        {!value.length && <span className="muted small">{empty}</span>}
      </div>
      {!locked && (
        <div className="form-row">
          <input className="input mono" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} placeholder={placeholder} aria-label={label} />
          <button type="button" className="btn" onClick={add} disabled={!draft.trim()}>{tr('admin.guideAdmin.add')}</button>
        </div>
      )}
    </div>
  );
}

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="btn btn-sm btn-ghost" onClick={() => void copyText(text).then((ok) => { if (ok) { setDone(true); setTimeout(() => setDone(false), 1500); } })}>
      {done ? tr('admin.serverSettings.copied') : tr('admin.serverSettings.copy')}
    </button>
  );
}

export function NetworkAdmin() {
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState<NetworkStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<NetworkSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [snip, setSnip] = useState('nginx');
  const [proxyTarget, setProxyTarget] = useState('');

  const load = async () => {
    try {
      const d = await api.status();
      setData(d); setError(null);
      setDraft((cur) => cur ?? d.settings);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  useEffect(() => { void load(); }, []);
  // While built-in HTTPS is starting, poll for the certificate.
  useEffect(() => {
    if (data?.settings.mode !== 'builtin' || data.builtin.certificate?.ok) return;
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [data?.settings.mode, data?.builtin.certificate?.ok]);

  const dirty = useMemo(() => !!draft && !!data && JSON.stringify(draft) !== JSON.stringify(data.settings), [draft, data]);

  if (error && !data) return <div><AdminHeader help="admin-network" title={tr('player.stat.network')} /><ErrorState message={error} onRetry={() => void load()} /></div>;
  if (!data || !draft) return <div><AdminHeader help="admin-network" title={tr('player.stat.network')} /><Skeleton h={180} /><Skeleton h={260} style={{ marginTop: 16 }} /></div>;

  const set = (p: Partial<NetworkSettings>) => setDraft({ ...draft, ...p });
  const setB = (p: Partial<NetworkSettings['builtinHttps']>) => setDraft({ ...draft, builtinHttps: { ...draft.builtinHttps, ...p } });
  const you = data.you;
  const b = data.builtin;
  const domain = draft.builtinHttps.domain || (data.publicUrl ? new URL(data.publicUrl).host : 'media.example.com');
  const upstream = proxyTarget.trim() || 'vibe:8484';
  const list = proxySnippets(domain, upstream);
  const shown = list.find((s) => s.id === snip) ?? list[0];

  const save = async () => {
    if (draft.mode === 'builtin' && data.settings.mode !== 'builtin') {
      const ok = await confirm({
        get title() { return tr('admin.network.turnOnBuiltIn'); },
        message: tr('admin.network.vibeWillListenOn', { httpPort: String(draft.builtinHttps.httpPort), httpsPort: String(draft.builtinHttps.httpsPort), domain: draft.builtinHttps.domain }),
        get confirmLabel() { return tr('settings.security.turnOn'); },
      });
      if (!ok) return;
    }
    setSaving(true);
    try {
      const s = await api.save(draft);
      setDraft(s);
      toast.success(s.mode === 'builtin' ? tr('admin.network.savedBuiltInHttps') : tr('admin.network.networkSettingsSaved'));
      await load();
    } catch (e) { toast.error(e); } finally { setSaving(false); }
  };

  const forwarded = !!you.forwardedFor;
  const check = forwarded && draft.mode !== 'proxy' && !you.proxyTrusted
    ? { tone: 'warn', text: tr('admin.network.yourRequestCameThrough', { socketAddress: you.socketAddress, ip: you.ip }) }
    : forwarded
    ? you.proxyTrusted
      ? { tone: 'good', text: tr('admin.network.trustedProxy', { proxy: you.socketAddress, ip: you.ip, protocol: you.protocol.toUpperCase() }) }
      : { tone: 'bad', text: tr('admin.network.yourRequestCameThrough2', { socketAddress: you.socketAddress, ip: you.ip }) }
    : { tone: draft.mode === 'proxy' ? 'warn' : 'good', text: draft.mode === 'proxy' ? tr('admin.network.thisRequestDidntCome', { ip: you.ip }) : tr('admin.network.youreConnectedDirectlyFrom', { ip: you.ip }) };

  return (
    <div className="net-page">
      <AdminHeader help="admin-network"
        title={tr('player.stat.network')}
        subtitle={tr('admin.network.howPeopleReachThis')}
        actions={<button className="btn btn-primary" onClick={() => void save()} disabled={!dirty || saving}>{saving ? <Spinner size={16} /> : tr('settings.audio.save')}</button>}
      />

      <section className="sec-card">
        <h2>{tr('admin.network.connectionMode')}</h2>
        <div className="net-modes" role="radiogroup" aria-label={tr('admin.network.connectionMode')}>
          {MODES.map((m) => (
            <label key={m.id} className={`net-mode ${draft.mode === m.id ? 'active' : ''}`}>
              <input type="radio" name="net-mode" checked={draft.mode === m.id} onChange={() => set({ mode: m.id })} />
              <strong>{m.title}</strong>
              <span className="muted small">{m.text}</span>
              {m.id === 'builtin' && !b.available && <span className="small warn">{tr('admin.network.caddyIsntInstalledHere')}</span>}
            </label>
          ))}
        </div>
      </section>

      <section className="sec-card">
        <h2>{tr('admin.network.connectionCheck')}</h2>
        <p className={`net-check net-${check.tone}`}>{check.text}</p>
        <dl className="net-facts small">
          <dt>{tr('admin.network.addressVibeUses')}</dt><dd className="mono">{you.ip}</dd>
          <dt>{tr('admin.network.connectedFrom')}</dt><dd className="mono">{you.socketAddress}</dd>
          <dt>{'X-Forwarded-For'}</dt><dd className="mono">{you.forwardedFor ?? '—'}</dd>
          <dt>{tr('admin.network.protocol')}</dt><dd className="mono">{you.protocol}{you.forwardedProto ? ` ${tr('admin.network.xForwardedProto', { forwardedProto: you.forwardedProto })}` : ''}</dd>
          <dt>{tr('player.host')}</dt><dd className="mono">{you.host}</dd>
          <dt>{tr('admin.serverSettings.publicUrl')}</dt><dd className="mono">{data.publicUrl ?? <span className="muted">{tr('admin.network.notSetServerSettings')}</span>}</dd>
        </dl>
      </section>

      {draft.mode === 'proxy' && <section className="sec-card">
        <h2>{tr('admin.network.trustedProxies')}</h2>
        <p className="muted small">
          {tr('admin.network.vibeBelievesTheX')} <span className="mono">loopback</span>, <span className="mono">linklocal</span> {tr('admin.network.and')} <span className="mono">uniquelocal</span> {tr('admin.network.coverThisMachineAnd')}
        </p>
        {data.envTrustedProxies && <p className="small warn">{tr('admin.network.setByVibeTrusted')}</p>}
        <ListEditor value={data.envTrustedProxies ?? draft.trustedProxies} onChange={(v) => set({ trustedProxies: v })} locked={!!data.envTrustedProxies} placeholder={'172.18.0.0/16, 10.0.0.5, loopback…'} label={tr('admin.network.addATrustedProxy')} empty={tr('admin.network.nobodyXForwardedFor')} />
        {!data.envTrustedProxies && (
          <div className="form-row">
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => set({ trustedProxies: ['loopback', 'linklocal', 'uniquelocal'] })}>{tr('admin.network.resetToPrivateNetworks')}</button>
            {forwarded && !you.proxyTrusted && <button type="button" className="btn btn-sm" onClick={() => set({ trustedProxies: [...new Set([...draft.trustedProxies, you.socketAddress])] })}>{tr('admin.network.trustSocketaddress', { socketAddress: you.socketAddress })}</button>}
          </div>
        )}
      </section>}

      <section className="sec-card">
        <h2>{tr('admin.network.otherWebsites')}</h2>
        <p className="muted small">{tr('admin.network.otherWebsitesHint')}</p>
        <ListEditor value={draft.allowedOrigins} onChange={(v) => set({ allowedOrigins: v })} placeholder={'https://app.example.com'} label={tr('admin.network.addAWebsite')} empty={tr('admin.network.noOtherWebsites')} />
      </section>

      {draft.mode === 'proxy' && (
        <section className="sec-card">
          <h2>{tr('admin.network.proxyConfiguration')}</h2>
          <p className="muted small">{tr('admin.network.pointYourProxyAt')} <span className="mono">{domain}</span>:</p>
          <Field label={tr('admin.network.vibeAddressSeenBy')} hint={tr('admin.network.useVibe8484For')}>
            <input className="input mono" value={proxyTarget} placeholder={'vibe:8484'} onChange={(e) => setProxyTarget(e.target.value)} spellCheck={false} />
          </Field>
          <div className="segmented" role="tablist">
            {list.map((s) => <button key={s.id} role="tab" aria-selected={s.id === shown.id} className={s.id === shown.id ? 'active' : ''} onClick={() => setSnip(s.id)} style={{ textTransform: 'none' }}>{s.label}</button>)}
          </div>
          <div className="net-code">
            <Copy text={shown.code} />
            <pre className="mono">{shown.code}</pre>
          </div>
          <p className="muted small">{tr('admin.network.thenSetThePublic')} <span className="mono">https://{domain}</span> {tr('admin.network.soInvitesShareLinks')}</p>
        </section>
      )}

      {draft.mode === 'builtin' && (
        <section className="sec-card">
          <h2>{tr('admin.network.builtInHttps')}</h2>
          <div className="form-grid">
            <Field label={tr('admin.network.domain')} hint={tr('admin.network.aDnsNameThat')}><input className="input mono" value={draft.builtinHttps.domain ?? ''} onChange={(e) => setB({ domain: e.target.value.trim() || null })} placeholder="media.example.com" /></Field>
            <Field label={tr('admin.network.emailOptional')} hint={tr('admin.network.letsEncryptWritesHere')}><input className="input" type="email" value={draft.builtinHttps.email ?? ''} onChange={(e) => setB({ email: e.target.value.trim() || null })} /></Field>
            <Field label={tr('admin.network.httpPort')} hint={tr('admin.network.80ForCertificatesInside')}><input className="input" type="number" min={1} max={65535} value={draft.builtinHttps.httpPort} onChange={(e) => setB({ httpPort: Number(e.target.value) })} /></Field>
            <Field label={tr('admin.network.httpsPort')}><input className="input" type="number" min={1} max={65535} value={draft.builtinHttps.httpsPort} onChange={(e) => setB({ httpsPort: Number(e.target.value) })} /></Field>
          </div>
          <label className="check-inline net-opt"><input type="checkbox" checked={draft.builtinHttps.hsts} onChange={(e) => setB({ hsts: e.target.checked })} /> {tr('admin.network.sendHstsBrowsersAlways')}</label>
          <label className="check-inline net-opt"><input type="checkbox" checked={draft.builtinHttps.staging} onChange={(e) => setB({ staging: e.target.checked })} /> {tr('admin.network.testModeLetsEncrypt')}</label>

          {data.settings.mode === 'builtin' && (
            <div className="net-status">
              <h3>{tr('admin.guideAdmin.status')}</h3>
              <p>
                {b.running ? <Badge tone="success">{tr('admin.network.running')}</Badge> : <Badge tone="danger">{tr('admin.network.stopped')}</Badge>}{' '}
                {b.version && <span className="muted small">{tr('admin.network.caddyVersion', { version: b.version })}</span>}
              </p>
              {b.error && <p className="form-error">{b.error}</p>}
              {b.certificate && (b.certificate.ok
                ? <p className="small">{tr('admin.network.certificateFromValidFor', { issuer: b.certificate.issuer ?? tr('admin.network.unknownIssuer'), count: b.certificate.daysLeft })}</p>
                : <p className="small warn">{tr('admin.network.noValidCertificateYet')}{b.certificate.error ? `: ${b.certificate.error}` : ''}. {tr('admin.network.canTakeAMinute')}</p>)}
              {!!b.log.length && <pre className="net-log mono small">{b.log.join('\n')}</pre>}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
