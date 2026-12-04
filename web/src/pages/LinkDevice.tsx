import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/endpoints';
import { errorMessage } from '../api/client';
import { Icon } from '../components/Icon';
import { Spinner } from '../components/ui';
import { t as tr } from '../i18n';
import '../styles/screens-account.css';

const cleanCode = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);

export function LinkDeviceForm() {
  // The TV's QR code opens /link?code=K7PQ: the code is filled in, one tap approves it.
  const [params] = useSearchParams();
  const [code, setCode] = useState(() => cleanCode(params.get('code') ?? ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.auth.approveLink(code.trim().toUpperCase());
      setDone(r.deviceName || tr('settings.linkDevice.yourDevice'));
      setCode('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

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
