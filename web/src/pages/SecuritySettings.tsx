import { useState, type FormEvent } from 'react';
import type { ApiKey, CreatedApiKey, TotpSetup } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { ApiRequestError, errorMessage } from '../api/client';
import { useApp } from '../state/app';
import { useToast } from '../state/toast';
import { useAsync } from '../hooks';
import { Badge, Field, Skeleton, Spinner, useConfirm } from '../components/ui';
import { Icon } from '../components/Icon';
import { QrCode } from '../components/QrCode';
import { relativeTime } from '../utils/format';
import { t as tr } from '../i18n';

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for non-secure origins (plain http on the LAN).
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

function downloadText(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function CopyButton({ text, label = tr('admin.serverSettings.copy'), what = tr('admin.serverSettings.copied'), className = 'btn btn-sm' }: { text: string; label?: string; what?: string; className?: string }) {
  const toast = useToast();
  return (
    <button type="button" className={className} onClick={async () => (await copyText(text)) ? toast.success(what) : toast.show(tr('settings.security.copyFailedSelectThe'), 'error')}>
      <Icon name="copy" size={14} /> {label}
    </button>
  );
}

/** Groups a base32 secret in fours for easier typing. */
const groupSecret = (s: string) => s.replace(/(.{4})/g, '$1 ').trim();

/* ---------------- Two-factor ---------------- */
export function TwoFactorCard() {
  const { user, setUser, branding } = useApp();
  const toast = useToast();
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [code, setCode] = useState('');
  // Turning it on asks for the current password: a session left signed in somewhere can't lock the owner out.
  const [password, setPassword] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [disabling, setDisabling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!user) return null;
  const needsPassword = user.hasPassword && !password;

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      setSetup(await api.auth.totpSetup());
      setCode('');
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  const enable = async (e: FormEvent) => {
    e.preventDefault();
    if (code.length !== 6 || needsPassword) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.auth.totpEnable(code, user.hasPassword ? password : undefined);
      setCodes(r.recoveryCodes);
      setSetup(null);
      setCode('');
      setPassword('');
      setUser({ ...user, totpEnabled: true });
    } catch (err) {
      setError(errorMessage(err));
      setCode('');
    } finally {
      setBusy(false);
    }
  };
  const disable = async (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    setBusy(true);
    setError(null);
    try {
      setUser(await api.auth.totpDisable(code.trim()));
      setDisabling(false);
      setCode('');
      toast.success(tr('settings.security.twoFactorAuthenticationTurned'));
    } catch (err) {
      setError(err instanceof ApiRequestError && /totp_invalid|bad_request/.test(err.code) ? err.message || tr('settings.security.codeNotValid') : errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const codesText = codes ? `${tr('settings.security.codesFileTitle', { server: branding.serverName || 'Vibe', user: user.username })}\n${tr('settings.security.codesFileOnce')}\n\n${codes.join('\n')}\n` : '';

  return (
    <div className="settings-card">
      <div className="card-head-row">
        <h2>{tr('settings.security.twoFactorAuthentication')}</h2>
        {user.totpEnabled ? <Badge tone="success"><Icon name="check" size={12} /> {tr('settings.security.on')}</Badge> : <Badge tone="muted">{tr('player.off')}</Badge>}
      </div>
      <p className="muted">{tr('settings.security.askForACode')}</p>

      {codes ? (
        <div className="recovery-box" role="region" aria-label={tr('settings.security.recoveryCodes')}>
          <p><strong>{tr('settings.security.saveYourRecoveryCodes')}</strong> {tr('settings.security.ifYouLoseYour')}</p>
          <ol className="recovery-codes">
            {codes.map((c) => <li key={c}><code>{c}</code></li>)}
          </ol>
          <div className="form-actions">
            <CopyButton text={codes.join('\n')} what={tr('settings.security.codesCopied')} />
            <button type="button" className="btn btn-sm" onClick={() => downloadText('vibe-recovery-codes.txt', codesText)}><Icon name="download" size={14} /> {tr('settings.security.downloadTxt')}</button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setCodes(null)}>{tr('settings.security.iveSavedThem')}</button>
          </div>
        </div>
      ) : setup ? (
        <form className="totp-setup" onSubmit={enable}>
          <div className="totp-qr">
            <QrCode value={setup.otpauthUrl} size={188} label={tr('settings.security.scanWithYourAuthenticator')} />
          </div>
          <div className="totp-steps">
            <ol>
              <li>{tr('settings.security.scanTheQrCode')}</li>
              <li>
                {tr('web.securitySettings.cantScanItEnter')}
                <div className="secret-row">
                  <code className="secret-code">{groupSecret(setup.secret)}</code>
                  <CopyButton text={setup.secret} what={tr('settings.security.keyCopied')} className="btn-icon" label="" />
                </div>
              </li>
              <li>{tr('settings.security.enterThe6Digit')}</li>
            </ol>
            <Field label={tr('settings.security.codeFromTheApp')}>
              <input
                className="input code-input small"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="123456"
                aria-invalid={!!error}
                autoFocus
              />
            </Field>
            {user.hasPassword && <Field label={tr('settings.currentPassword')}><input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></Field>}
            {error && <p className="form-error" role="alert">{error}</p>}
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => { setSetup(null); setError(null); setPassword(''); }}>{tr('player.cancel')}</button>
              <button className="btn btn-primary" disabled={busy || code.length !== 6 || needsPassword}>{busy ? <Spinner size={16} /> : tr('settings.security.turnOn')}</button>
            </div>
          </div>
        </form>
      ) : user.totpEnabled ? (
        disabling ? (
          <form onSubmit={disable} className="form-grid">
            <Field label={tr('settings.security.authenticatorOrRecoveryCode')} hint={tr('settings.security.confirmItsYouBefore')}>
              <input className="input code-input small" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" spellCheck={false} placeholder="123456" aria-invalid={!!error} autoFocus />
            </Field>
            {error && <p className="form-error" role="alert">{error}</p>}
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => { setDisabling(false); setError(null); setCode(''); }}>{tr('player.cancel')}</button>
              <button className="btn btn-danger" disabled={busy || !code.trim()}>{busy ? <Spinner size={16} /> : tr('settings.security.turnOffTwoFactor')}</button>
            </div>
          </form>
        ) : (
          <div className="form-actions">
            <button className="btn btn-ghost" onClick={() => { setDisabling(true); setCode(''); setError(null); }}>{tr('settings.security.turnOff')}</button>
          </div>
        )
      ) : (
        <div className="form-actions">
          <button className="btn btn-primary" onClick={start} disabled={busy}>{busy ? <Spinner size={16} /> : <Icon name="shield" size={16} />} {tr('settings.security.setUpTwoFactor')}</button>
        </div>
      )}
    </div>
  );
}

/* ---------------- API keys ---------------- */
export function ApiKeysCard() {
  const toast = useToast();
  const confirm = useConfirm();
  const keys = useAsync(() => api.auth.apiKeys(), []);
  const [name, setName] = useState('');
  const [created, setCreated] = useState<CreatedApiKey | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      const k = await api.auth.createApiKey(name.trim());
      setCreated(k);
      setName('');
      const { key: _secret, ...meta } = k;
      void _secret;
      keys.setData((l) => [meta as ApiKey, ...(l ?? [])]);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };
  const remove = async (k: ApiKey) => {
    if (!(await confirm({ title: tr('settings.security.deleteNamed', { name: k.name }), get message() { return tr('settings.security.anythingUsingThisKey'); }, get confirmLabel() { return tr('settings.security.deleteKey'); }, danger: true }))) return;
    try {
      await api.auth.deleteApiKey(k.id);
      keys.setData((l) => (l ?? []).filter((x) => x.id !== k.id));
      if (created?.id === k.id) setCreated(null);
    } catch (err) {
      toast.error(err);
    }
  };

  return (
    <div className="settings-card">
      <h2>{tr('settings.security.apiKeys')}</h2>
      <p className="muted">{tr('settings.security.forHomeAssistantScripts')} <code>{'X-Api-Key'}</code> ({tr('settings.security.or')} <code>{'?api_key='}</code>).</p>
      {created && (
        <div className="key-reveal" role="status">
          <p><Icon name="alert" size={16} /> <strong>{tr('settings.security.copyThisKeyNow')}</strong> {tr('settings.security.forYourSecurityIt')}</p>
          <div className="secret-row">
            <code className="secret-code mono">{created.key}</code>
            <CopyButton text={created.key} what={tr('web.securitySettings.apiKeyCopied')} />
          </div>
          <button className="btn btn-ghost btn-sm" onClick={() => setCreated(null)}>{tr('common.done')}</button>
        </div>
      )}
      <form className="inline-form" onSubmit={create}>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={tr('settings.security.keyNameEG')} aria-label={tr('settings.security.keyName')} maxLength={80} />
        <button className="btn btn-primary" disabled={busy || !name.trim()}>{busy ? <Spinner size={16} /> : <Icon name="plus" size={16} />} {tr('settings.security.createKey')}</button>
      </form>
      {keys.loading && !keys.data ? <Skeleton h={80} /> : keys.error ? (
        <p className="form-error">{keys.error} <button className="btn btn-ghost btn-sm" onClick={keys.reload}>{tr('settings.retry')}</button></p>
      ) : !keys.data?.length ? <p className="muted">{tr('settings.security.noApiKeysYet')}</p> : (
        <ul className="device-list">
          {keys.data.map((k) => (
            <li key={k.id}>
              <Icon name="key" size={22} />
              <div>
                <strong>{k.name}</strong> <code className="muted">{k.prefix}…</code>
                <div className="muted">{tr('settings.security.created', { when: relativeTime(k.createdAt) })} · {k.lastUsedAt ? tr('settings.security.lastUsed', { when: relativeTime(k.lastUsedAt) }) : tr('settings.security.neverUsed')}</div>
              </div>
              <button className="btn btn-ghost btn-sm" onClick={() => remove(k)} aria-label={tr('settings.security.deleteKeyNamed', { name: k.name })}><Icon name="trash" size={14} /> {tr('item.delete')}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ---------------- Subsonic ---------------- */
export function SubsonicCard() {
  const { user, system } = useApp();
  if (!user) return null;
  const base = (system?.publicUrl || window.location.origin).replace(/\/+$/, '');
  return (
    <div className="settings-card">
      <h2>{tr('settings.security.useVibeWithSubsonic')}</h2>
      <p className="muted">{tr('settings.security.appsSuchAsSymfonium')}</p>
      <dl className="kv-list">
        <dt>{tr('settings.security.serverAddress')}</dt>
        <dd><code>{base}</code> <CopyButton text={base} label="" className="btn-icon" what={tr('settings.security.addressCopied')} /></dd>
        <dt>{tr('settings.security.apiPath')}</dt>
        <dd><code>{base}/rest</code> <span className="muted">({tr('settings.security.mostAppsAddRest')})</span></dd>
        <dt>{tr('settings.security.username')}</dt>
        <dd><code>{user.username}</code></dd>
        <dt>{tr('settings.password')}</dt>
        <dd>{user.totpEnabled ? <span>{tr('settings.security.usesTwoFactorCreate')} <strong>{tr('settings.security.apiKey')}</strong> {tr('settings.security.aboveAndUseIt')}</span> : <span>{tr('settings.security.yourVibePasswordOr')}</span>}</dd>
      </dl>
      <p className="muted small">{tr('settings.security.ifTheAppOffers')}</p>
    </div>
  );
}

/* ---------------- Delete my account ---------------- */
// Required by the App Store and Google Play for apps that let people sign up; the web page is the deletion link
// the store listings point to as well. Profiles are removed by their account owner, so they don't see this.
export function DeleteAccountCard() {
  const { user, branding, logout } = useApp();
  const toast = useToast();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!user || user.parentUserId) return null;
  const byPassword = !!user.hasPassword;
  const intro = tr('settings.deleteAccountIntro', { server: branding.serverName || 'Vibe' });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!secret.trim()) return;
    if (!(await confirm({ title: tr('settings.deleteAccountSure'), message: intro, confirmLabel: tr('settings.deleteAccountButton'), danger: true }))) return;
    setBusy(true);
    setError(null);
    try {
      await api.auth.deleteMe(byPassword ? { password: secret } : { username: secret.trim() });
      toast.success(tr('settings.deleteAccountDone'));
      await logout();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="settings-card" onSubmit={submit}>
      <h2>{tr('settings.deleteAccount')}</h2>
      <p className="muted">{intro}</p>
      {open ? (
        <>
          <Field label={byPassword ? tr('settings.deleteAccountPassword') : tr('settings.deleteAccountUsername')}>
            {byPassword
              ? <input className="input" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="current-password" autoFocus />
              : <input className="input" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={user.username} autoCapitalize="none" autoComplete="off" autoFocus />}
          </Field>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="form-actions">
            <button type="button" className="btn btn-ghost" onClick={() => { setOpen(false); setSecret(''); setError(null); }}>{tr('player.cancel')}</button>
            <button className="btn btn-danger" disabled={busy || !secret.trim()}>{busy ? <Spinner /> : <Icon name="trash" size={14} />} {tr('settings.deleteAccountButton')}</button>
          </div>
        </>
      ) : (
        <div className="form-actions"><button type="button" className="btn" onClick={() => setOpen(true)}><Icon name="trash" size={14} /> {tr('settings.deleteAccount')}</button></div>
      )}
    </form>
  );
}
