import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/endpoints';
import { errorMessage, mediaUrl } from '../api/client';
import { useApp } from '../state/app';
import { useAsync } from '../hooks';
import { Spinner } from '../components/ui';
import { Icon } from '../components/Icon';
import { BrandLogo } from '../components/BrandLogo';
import { LightField } from '../components/LightField';
import { brandingTagline, t as tr } from '../i18n';

/** Public sign-up page for an invite link: /invite/:code. Works while signed out. */
export default function InvitePage() {
  const { code = '' } = useParams();
  const { branding, login, user } = useApp();
  const navigate = useNavigate();
  const preview = useAsync(() => api.invites.preview(code), [code]);
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const tooShort = password.length > 0 && password.length < 8;
  const mismatch = confirm.length > 0 && confirm !== password;
  const canSubmit = !!username.trim() && password.length >= 8 && password === confirm && !busy;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      const auth = await api.invites.accept(code, { username: username.trim(), password, displayName: displayName.trim() || undefined });
      await login(auth);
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
            <h2>{tr('web.invite.cantOpenThisInvite')}</h2>
            <p className="muted">{preview.error ?? tr('web.invite.somethingWentWrong')}</p>
            <button className="btn btn-primary btn-block" onClick={preview.reload}><Icon name="refresh" size={16} /> {tr('web.discover.tryAgain')}</button>
          </div>
        ) : !p.valid ? (
          <div className="login-card glass fade-in">
            <span className="totp-icon"><Icon name="alert" size={30} /></span>
            <h2>{tr('web.invite.inviteUnavailable')}</h2>
            <p className="muted">{p.message ?? tr('web.invite.thisInviteLinkIs')}</p>
            <p className="muted">{tr('web.invite.askWhoeverSentIt')}</p>
            <Link className="btn btn-glass btn-block" to="/login">{tr('web.invite.goToSignIn')}</Link>
          </div>
        ) : (
          <form className="login-card glass fade-in" onSubmit={submit}>
            <span className="totp-icon"><Icon name="sparkles" size={30} /></span>
            <h2>{tr('web.invite.youreInvitedTo')} {serverName}</h2>
            <p className="muted">{tr('web.invite.createYourAccountTo')}</p>
            {user && <p className="login-message">{tr('web.invite.youreSignedInAs')} {user.displayName || user.username}. {tr('web.invite.signsInAsNew')}</p>}
            <label className="field">
              <span className="field-label">{tr('settings.displayName')}</span>
              <input className="input" maxLength={40} value={displayName} onChange={(e) => setDisplayName(e.target.value)} autoComplete="name" placeholder={tr('web.sourceForm.optional')} autoFocus />
            </label>
            <label className="field">
              <span className="field-label">{tr('settings.security.username')}</span>
              <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} required />
            </label>
            <label className="field">
              <span className="field-label">{tr('settings.password')}</span>
              <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={8} required aria-invalid={tooShort} />
              <small className={`field-hint ${tooShort ? 'error' : ''}`}>{tr('web.invite.atLeast8Characters')}</small>
            </label>
            <label className="field">
              <span className="field-label">{tr('web.setupWizard.confirmPassword')}</span>
              <input className="input" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required aria-invalid={mismatch} />
              {mismatch && <small className="field-hint error">{tr('web.setupWizard.passwordsDontMatch')}</small>}
            </label>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="btn btn-primary btn-lg btn-block" disabled={!canSubmit}>
              {busy ? <Spinner size={18} /> : tr('web.invite.createAccount')}
            </button>
            <p className="muted invite-signin">{tr('web.invite.alreadyHaveAnAccount')} <Link to="/login" className="link-strong">{tr('admin.branding.signIn')}</Link></p>
          </form>
        )}
      </div>
      {branding.footerText && <footer className="login-footer">{branding.footerText}</footer>}
    </div>
  );
}
