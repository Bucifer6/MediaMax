import { useEffect, useState } from 'react';
import type { AuthResponse, LinkCodeResponse } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { errorMessage } from '../api/client';
import { useApp } from '../state/app';
import { Icon } from '../components/Icon';
import { QrCode } from '../components/QrCode';
import { Spinner } from '../components/ui';
import { t as tr } from '../i18n';

/**
 * Sign in with a link code (the TV wrappers' default): show a short code and a QR code, and poll every 3 s until a
 * signed-in phone or browser approves it at /link (or in the app under Settings › Link a TV). A code lasts 10 minutes;
 * an expired one is replaced on its own.
 */
export function LinkCodeSignIn({ onLinked }: { onLinked: (auth: AuthResponse) => void }) {
  const { system } = useApp();
  const [code, setCode] = useState<LinkCodeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);

  useEffect(() => {
    let alive = true;
    let timer = 0;
    setCode(null);
    setError(null);
    api.auth.linkRequest().then(
      (c) => {
        if (!alive) return;
        setCode(c);
        const poll = async () => {
          if (!alive) return;
          try {
            const r = await api.auth.linkPoll(c.pollToken);
            if (!alive) return;
            if (r.status === 'linked' && r.token && r.user) {
              onLinked({ token: r.token, user: r.user });
              return;
            }
            if (r.status === 'expired' || Date.parse(c.expiresAt) < Date.now()) {
              setRound((n) => n + 1);
              return;
            }
          } catch {
            /* a dropped request: keep polling */
          }
          timer = window.setTimeout(poll, 3000);
        };
        timer = window.setTimeout(poll, 3000);
      },
      (e) => alive && setError(errorMessage(e) || tr('app.login.couldNotGetA')),
    );
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
    // onLinked is a fresh function each render; a new code is only wanted when round changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round]);

  const base = (system?.publicUrl || window.location.origin).replace(/\/+$/, '');
  return (
    <div className="login-card glass fade-in link-signin">
      <h2>{tr('app.login.signInWithYour')}</h2>
      <p className="muted">
        {tr('settings.goTo')} <strong className="link-signin-url">{base}/link</strong> {tr('app.login.orOpenTheApp')}{' '}
        <strong>{tr('app.login.settingsLinkATv')}</strong> {tr('app.login.thenEnter')}
      </p>
      {code ? (
        <div className="link-signin-code-row">
          <div className="link-signin-code" aria-label={tr('settings.linkDevice.linkCode')}>
            {code.code.split('').map((ch, i) => <span key={i}>{ch}</span>)}
          </div>
          <QrCode value={`${base}/link?code=${encodeURIComponent(code.code)}`} size={150} label={tr('app.settings.scanAQrCode')} />
        </div>
      ) : error ? null : (
        <Spinner size={36} />
      )}
      {error ? <p className="form-error">{error}</p> : (
        <p className="muted link-signin-wait"><Spinner size={16} /> {tr('app.login.waitingForApproval')}</p>
      )}
      <button type="button" className="btn btn-glass" onClick={() => setRound((n) => n + 1)}>
        <Icon name="refresh" size={16} /> {tr('app.login.newCode')}
      </button>
    </div>
  );
}
