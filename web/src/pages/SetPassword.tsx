import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { passwordLinkApi } from '../api/serverImport';
import { errorMessage, mediaUrl } from '../api/client';
import { useApp } from '../state/app';
import { useAsync } from '../hooks';
import { Spinner } from '../components/ui';
import { Icon } from '../components/Icon';
import { LightField } from '../components/LightField';
import { BrandLogo } from '../components/BrandLogo';
import { brandingTagline, t as tr } from '../i18n';

/** Public page for a one-time set-password link: /set-password/:token (accounts moved over from Emby, Jellyfin or Plex). Works while signed out. */
export default function SetPasswordPage() {
  const { token = '' } = useParams();
  const { branding, login } = useApp();
  const navigate = useNavigate();
  const preview = useAsync(() => passwordLinkApi.preview(token), [token]);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const tooShort = password.length > 0 && password.length < 8;
  const mismatch = confirm.length > 0 && confirm !== password;
  const canSubmit = password.length >= 8 && password === confirm && !busy;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      await login(await passwordLinkApi.use(token, password));
      navigate('/', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const bg = branding.loginBackgroundUrl;
  const p = preview.data;
  const serverName = p?.serverName || branding.serverName;
  return (
    <div className="login vibe-auth">
      <LightField image={bg ? mediaUrl(bg, 1920) : null} />
      <div className="login-inner">
        <div className="login-brand">
          <BrandLogo height={52} wide={!branding.logoUrl || !!branding.logoWideUrl} />
          {branding.tagline && <p className="login-tagline">{brandingTagline(branding.tagline)}</p>}
        </div>
        {preview.loading && !p ? (
          <Spinner size={36} />
        ) : preview.error || !p ? (
          <div className="login-card glass fade-in">
            <span className="totp-icon"><Icon name="alert" size={30} /></span>
            <h2>{tr('web.setPassword.cantOpenThisLink')}</h2>
            <p className="muted">{preview.error ?? tr('web.invite.somethingWentWrong')}</p>
            <button className="btn btn-primary btn-block" onClick={preview.reload}><Icon name="refresh" size={16} /> {tr('web.discover.tryAgain')}</button>
          </div>
        ) : !p.valid ? (
          <div className="login-card glass fade-in">
            <span className="totp-icon"><Icon name="alert" size={30} /></span>
            <h2>{tr('web.setPassword.linkUnavailable')}</h2>
            <p className="muted">{p.message ?? tr('web.setPassword.thisLinkIsNot')}</p>
            <p className="muted">{tr('web.setPassword.askYourServerAdministrator')}</p>
            <Link className="btn btn-glass btn-block" to="/login">{tr('web.invite.goToSignIn')}</Link>
          </div>
        ) : (
          <form className="login-card glass fade-in" onSubmit={submit}>
            <span className="totp-icon"><Icon name="key" size={30} /></span>
            <h2>{tr('web.setPassword.welcomeTo')} {serverName}</h2>
            <p className="muted">{tr('web.setPassword.yourAccount')} <strong>{p.username}</strong> {tr('web.setPassword.isReadyChooseA')}</p>
            <input type="text" name="username" value={p.username ?? ''} autoComplete="username" readOnly hidden />
            <label className="field">
              <span className="field-label">{tr('settings.newPassword')}</span>
              <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={8} required aria-invalid={tooShort} autoFocus />
              <small className={`field-hint ${tooShort ? 'error' : ''}`}>{tr('web.invite.atLeast8Characters')}</small>
            </label>
            <label className="field">
              <span className="field-label">{tr('web.setupWizard.confirmPassword')}</span>
              <input className="input" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required aria-invalid={mismatch} />
              {mismatch && <small className="field-hint error">{tr('web.setupWizard.passwordsDontMatch')}</small>}
            </label>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="btn btn-primary btn-lg btn-block" disabled={!canSubmit}>
              {busy ? <Spinner size={18} /> : tr('web.setPassword.setPasswordAndSign')}
            </button>
          </form>
        )}
      </div>
      {branding.footerText && <footer className="login-footer">{branding.footerText}</footer>}
    </div>
  );
}
