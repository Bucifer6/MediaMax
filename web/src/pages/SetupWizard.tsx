import { useState, type FormEvent } from 'react';
import type { AuthResponse } from '@mediamax/shared';
import { useApp } from '../state/app';
import { api } from '../api/endpoints';
import { ApiRequestError, errorMessage, setToken } from '../api/client';
import { Icon, type IconName } from '../components/Icon';
import { BrandLogo } from '../components/BrandLogo';
import { LightField } from '../components/LightField';
import { Field, Spinner } from '../components/ui';
import { LibraryForm } from '../components/LibraryForm';
import { SourceForm } from '../components/SourceForm';
import { t as tr } from '../i18n';

const STEPS: { label: string; icon: IconName }[] = [
  { get label() { return tr('web.setupWizard.welcome'); }, icon: 'sparkles' },
  { get label() { return tr('web.setupWizard.adminAccount'); }, icon: 'user' },
  { get label() { return tr('roulette.library'); }, icon: 'film' },
  { get label() { return tr('nav.liveTv'); }, icon: 'tv' },
  { get label() { return tr('common.done'); }, icon: 'check' },
];

export function SetupWizard() {
  const { system, login, refreshSystem, refreshBranding, refreshLibraries } = useApp();
  const [step, setStep] = useState(0);
  const [serverName, setServerName] = useState(system?.name && system.name !== 'Vibe' ? system.name : 'Vibe');
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  // Opened by a name other than the server's address on the home network: the code from the server's log.
  const [setupCode, setSetupCode] = useState('');
  const [needsCode, setNeedsCode] = useState(!!system?.setupCodeRequired);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [auth, setAuth] = useState<AuthResponse | null>(null);
  const [added, setAdded] = useState<string[]>([]);

  const createAdmin = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < 8) return setError(tr('web.setupWizard.useAtLeast8'));
    if (password !== confirm) return setError(tr('web.setupWizard.passwordsDontMatch'));
    setBusy(true);
    setError(null);
    try {
      const res = await api.system.setup({ serverName: serverName.trim() || 'Vibe', username: username.trim(), password, ...(setupCode.trim() ? { setupCode: setupCode.trim() } : {}) });
      // Keep the wizard on screen: store the token now, sign in for real at the end.
      setToken(res.token);
      setAuth(res);
      setStep(2);
    } catch (err) {
      if (err instanceof ApiRequestError && (err.code === 'setup_code_required' || err.code === 'setup_code_invalid')) setNeedsCode(true);
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    if (auth) await login(auth);
    await Promise.all([refreshSystem(), refreshBranding(), refreshLibraries()]);
  };

  return (
    <div className="setup vibe-auth">
      <LightField />
      <div className="setup-brand"><BrandLogo height={40} /></div>
      <div className="setup-card">
        <ol className="setup-steps" aria-label={tr('web.setupWizard.stepValueOfLength', { value: step + 1, length: STEPS.length })}>
          {STEPS.map((s, i) => (
            <li key={s.label} className={i === step ? 'active' : i < step ? 'done' : ''} aria-current={i === step ? 'step' : undefined}>
              <span className="step-dot">{i < step ? <Icon name="check" size={14} /> : <Icon name={s.icon} size={14} />}</span>
              <span className="step-label">{s.label}</span>
            </li>
          ))}
        </ol>

        {step === 0 && (
          <div className="setup-body fade-in">
            <h1>{tr('web.setupWizard.welcomeToVibe')}</h1>
            <p className="muted">{tr('web.setupWizard.moviesShowsMusicPhotos')}</p>
            <Field label={tr('admin.branding.serverName')} hint={tr('web.setupWizard.shownOnEveryDevice')}>
              <input className="input input-lg" value={serverName} onChange={(e) => setServerName(e.target.value)} autoFocus />
            </Field>
            <div className="form-actions">
              <button className="btn btn-primary btn-lg" onClick={() => setStep(1)} disabled={!serverName.trim()}>
                {tr('web.setupWizard.getStarted')} <Icon name="chevronRight" size={18} />
              </button>
            </div>
          </div>
        )}

        {step === 1 && (
          <form className="setup-body fade-in" onSubmit={createAdmin}>
            <h1>{tr('web.setupWizard.createYourAdminAccount')}</h1>
            <p className="muted">{tr('web.setupWizard.thisAccountManagesThe')}</p>
            {needsCode && (
              <Field label={tr('web.setupWizard.setupCode')} hint={tr('web.setupWizard.setupCodeHint')}>
                <input className="input" value={setupCode} onChange={(e) => setSetupCode(e.target.value)} autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} required autoFocus />
              </Field>
            )}
            <Field label={tr('settings.security.username')}>
              <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required autoFocus={!needsCode} />
            </Field>
            <div className="form-row">
              <Field label={tr('settings.password')}>
                <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required />
              </Field>
              <Field label={tr('web.setupWizard.confirmPassword')}>
                <input className="input" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
              </Field>
            </div>
            {error && <p className="form-error">{error}</p>}
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setStep(0)}>{tr('player.back')}</button>
              <button className="btn btn-primary btn-lg" disabled={busy}>{busy ? <Spinner size={18} /> : tr('web.invite.createAccount')}</button>
            </div>
          </form>
        )}

        {step === 2 && (
          <div className="setup-body fade-in">
            <h1>{tr('web.setupWizard.addYourFirstLibrary')}</h1>
            <p className="muted">{tr('web.setupWizard.pointVibeAtA')}</p>
            {added.length > 0 && (
              <div className="added-list">
                {added.map((a) => (
                  <span key={a} className="badge badge-success"><Icon name="check" size={12} /> {a}</span>
                ))}
              </div>
            )}
            <LibraryForm key={added.length} onSaved={(l) => setAdded((a) => [...a, l.name])} submitLabel={added.length ? tr('web.setupWizard.addAnother') : tr('home.addLibrary')} />
            <div className="form-actions setup-skip">
              <button className="btn btn-ghost" onClick={() => setStep(3)}>{added.length ? tr('item.continue') : tr('web.setupWizard.skipForNow')} <Icon name="chevronRight" size={16} /></button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="setup-body fade-in">
            <h1>{tr('web.setupWizard.liveTvIptv')}</h1>
            <p className="muted">{tr('web.setupWizard.connectAnXtreamCodes')}</p>
            <SourceForm compact onSaved={() => setStep(4)} />
            <div className="form-actions setup-skip">
              <button className="btn btn-ghost" onClick={() => setStep(4)}>{tr('web.setupWizard.skipForNow')} <Icon name="chevronRight" size={16} /></button>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="setup-body fade-in center">
            <div className="link-done-icon"><Icon name="checkCircle" size={64} /></div>
            <h1>{tr('web.setupWizard.youreAllSet')}</h1>
            <p className="muted">{tr('web.setupWizard.librariesAreScanningIn')} <strong>{tr('web.setupWizard.adminBranding')}</strong> {tr('web.setupWizard.toMakeServernameTruly', { serverName })}</p>
            <div className="form-actions" style={{ justifyContent: 'center' }}>
              <button className="btn btn-primary btn-lg" onClick={finish}>
                {tr('web.setupWizard.enter')} {serverName} <Icon name="chevronRight" size={18} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
