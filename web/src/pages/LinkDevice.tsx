import { useState, type FormEvent } from 'react';
import type { JfQuickConnectPreview, LinkPreview } from '@mediamax/shared';
import { useApp } from '../state/app';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/endpoints';
import { errorMessage } from '../api/client';
import { Icon } from '../components/Icon';
import { Spinner } from '../components/ui';
import { t as tr } from '../i18n';
import '../styles/screens-account.css';

const cleanCode = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
/** A Jellyfin app's Quick Connect code: 6 digits (Vibe's link codes have 4 characters). */
const isJellyfinCode = (v: string) => /^\d{6}$/.test(v);

type Preview = ({ kind: 'link' } & LinkPreview) | ({ kind: 'jellyfin' } & JfQuickConnectPreview);

export function LinkDeviceForm() {
  // The TV's QR code opens /link?code=K7PQ: the code is filled in; approving still shows which device it signs in.
  const [params] = useSearchParams();
  const [code, setCode] = useState(() => cleanCode(params.get('code') ?? ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // The device the code would sign in, confirmed before approving: a code can come in a link someone else sent.
  const [preview, setPreview] = useState<Preview | null>(null);
  const { user } = useApp();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const c = code.trim().toUpperCase();
    try {
      // A Jellyfin code never goes to the link-code preview (it would count as a wrong link-code guess).
      setPreview(isJellyfinCode(c) ? { kind: 'jellyfin', ...(await api.auth.previewJellyfin(c)) } : { kind: 'link', ...(await api.auth.previewLink(c)) });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  // Only the confirm button approves: a code can arrive in a link someone else sent.
  const approve = async () => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      const c = code.trim().toUpperCase();
      const r = preview.kind === 'jellyfin' ? await api.auth.approveJellyfin(c) : await api.auth.approveLink(c);
      setDone(r.deviceName || tr('settings.linkDevice.yourDevice'));
      setCode('');
      setPreview(null);
    } catch (err) {
      setError(errorMessage(err));
      setPreview(null);
    } finally {
      setBusy(false);
    }
  };

  if (preview) {
    return (
      <div className="link-form link-confirm fade-in">
        <h2>{tr('settings.linkDevice.confirmTitle', { device: preview.deviceName || tr('settings.linkDevice.yourDevice'), name: user?.displayName ?? '' })}</h2>
        {preview.kind === 'jellyfin' && <p className="muted">{tr('settings.linkDevice.jellyfinApp', { app: preview.appName })}</p>}
        <p className={preview.homeNetwork || preview.sameNetwork ? 'muted' : 'form-error'}>
          {preview.homeNetwork || preview.sameNetwork ? tr('settings.linkDevice.fromHomeNetwork') : tr('settings.linkDevice.fromOutside')}
        </p>
        <p className="muted">{tr('settings.linkDevice.confirmWarning')}</p>
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={() => setPreview(null)} disabled={busy}>{tr('player.cancel')}</button>
          <button type="button" className="btn btn-primary" onClick={() => void approve()} disabled={busy}>
            {busy ? <Spinner size={18} /> : tr('settings.linkDevice.confirmLink')}
          </button>
        </div>
      </div>
    );
  }

  if (done) {
    return (
      <div className="link-done fade-in">
        <div className="link-done-icon">
          <Icon name="checkCircle" size={56} />
        </div>
        <h2>{tr('settings.linkDevice.isLinked', { name: done })}</h2>
        <p className="muted">{tr('settings.linkDevice.itWillSignIn')}</p>
        <button className="btn" onClick={() => setDone(null)}>{tr('settings.linkDevice.linkAnotherDevice')}</button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="link-form">
      <p className="muted">{tr('settings.linkDevice.openVibeOnYour')} <strong>{tr('settings.linkDevice.linkWithCode')}</strong>. {tr('settings.linkDevice.typeCodeBelow')}</p>
      <p className="muted">{tr('settings.linkDevice.jellyfinCode')}</p>
      <input
        className="input code-input"
        value={code}
        onChange={(e) => setCode(cleanCode(e.target.value))}
        placeholder="K7PQ"
        autoFocus
        autoComplete="off"
        spellCheck={false}
        aria-label={tr('settings.linkDevice.linkCode')}
      />
      {error && <p className="form-error">{error}</p>}
      <button className="btn btn-primary btn-lg" disabled={busy || code.length < 4}>
        {busy ? <Spinner size={18} /> : <><Icon name="link" size={18} /> {tr('settings.linkDevice.linkDevice')}</>}
      </button>
    </form>
  );
}

export function LinkDevicePage() {
  return (
    <div className="page page-narrow">
      <div className="link-page vibe-link">
        <div className="link-hero">
          <Icon name="monitor" size={40} />
          <Icon name="link" size={22} />
          <Icon name="device" size={34} />
        </div>
        <h1>{tr('settings.linkADevice')}</h1>
        <LinkDeviceForm />
      </div>
    </div>
  );
}
