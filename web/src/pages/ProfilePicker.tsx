import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { AccountProfile } from '@mediamax/shared';
import { useApp } from '../state/app';
import { profilesApi } from '../api/profiles';
import { ApiRequestError, errorMessage, signInErrorMessage } from '../api/client';
import { realtime } from '../api/ws';
import { Spinner } from '../components/ui';
import { Icon } from '../components/Icon';
import { BrandLogo } from '../components/BrandLogo';
import { LightField } from '../components/LightField';
import { isCalm } from '../theme/fx';
import { ProfileAvatar } from '../components/ProfileEditor';
import { PinPad } from './Login';
import '../styles/profiles.css';
import { safeNext } from '../utils/safeNext';
import { t as tr } from '../i18n';

/**
 * "Who's watching?" — shown after signing in to an account that has profiles, and from "Switch profile".
 * Big focusable tiles (D-pad friendly in TV mode); PIN-protected profiles ask for their PIN, and a kids profile leaving
 * for a grown-up profile with no PIN asks for the account owner's password.
 */
export default function ProfilePicker() {
  const { user, branding, login, logout } = useApp();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const [list, setList] = useState<AccountProfile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pinFor, setPinFor] = useState<AccountProfile | null>(null);
  const [pwFor, setPwFor] = useState<AccountProfile | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const grid = useRef<HTMLDivElement>(null);

  useEffect(() => {
    profilesApi.account().then(setList).catch((e) => setError(errorMessage(e)));
  }, []);
  // Focus the current profile (or the first) so a TV remote can start straight away.
  useEffect(() => {
    if (!list || pinFor || pwFor) return;
    const el = grid.current?.querySelector<HTMLElement>('.pp-tile.current') ?? grid.current?.querySelector<HTMLElement>('.pp-tile');
    el?.focus();
  }, [list, pinFor, pwFor]);

  const [chosen, setChosen] = useState<string | null>(null);
  const enter = async (p: AccountProfile, pin?: string, pw?: string) => {
    setError(null);
    if (!pin && !pw) {
      if (chosen) return;
      // Selection animation: the chosen profile steps forward while the others fall away.
      setChosen(p.id);
      if (!isCalm()) await new Promise((r) => window.setTimeout(r, 360));
      setChosen(null);
    }
    if (p.current) return navigate(next, { replace: true });
    if (p.hasPin && !pin) return setPinFor(p);
    setBusy(true);
    try {
      const auth = await profilesApi.switchTo(p.id, pin, pw);
      realtime.disconnect();
      await login(auth);
      navigate(next, { replace: true });
    } catch (e) {
      setPassword('');
      if (e instanceof ApiRequestError && e.code === 'pin_required') setPinFor(p);
      else if (e instanceof ApiRequestError && e.code === 'password_required') setPwFor(p);
      // Lockouts, wrong PINs and passwords by code, in the interface language; any other 401 still reads as a wrong PIN.
      else if (e instanceof ApiRequestError && ['pin_locked', 'account_locked', 'too_many_attempts', 'pin_invalid', 'password_invalid', 'pin_needed'].includes(e.code)) setError(signInErrorMessage(e));
      else setError(e instanceof ApiRequestError && e.status === 401 ? tr('web.login.incorrectPin') : errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const back = () => { setPinFor(null); setPwFor(null); setPassword(''); setError(null); };
  const isProfileSession = !!user?.parentUserId;
  const bg = branding.loginBackgroundUrl;
  return (
    <div className="login vibe-auth profile-picker">
      <LightField image={bg} />
      <div className="login-inner">
        <div className="login-brand"><BrandLogo height={44} wide={!branding.logoUrl || !!branding.logoWideUrl} /></div>
        {!list && !error ? (
          <Spinner size={36} />
        ) : pinFor ? (
          <div className="login-card glass fade-in pp-pin">
            <button className="btn-icon login-back" onClick={back} aria-label={tr('web.login.backToProfiles')}>
              <Icon name="arrowLeft" />
            </button>
            <ProfileAvatar name={pinFor.displayName} url={pinFor.avatarUrl} color={pinFor.color} size={88} kids={pinFor.isKids} />
            <h2>{pinFor.displayName}</h2>
            <p className="muted">{pinFor.isOwner && user?.isKids ? tr('web.profilePicker.enterTheAccountPin') : tr('web.profilePicker.enterTheProfilePin')}</p>
            <PinPad length={pinFor.pinLength ?? 4} onComplete={(pin) => void enter(pinFor, pin)} error={error} busy={busy} />
          </div>
        ) : pwFor ? (
          <form className="login-card glass fade-in pp-pin" onSubmit={(e) => { e.preventDefault(); if (password) void enter(pwFor, undefined, password); }}>
            <button type="button" className="btn-icon login-back" onClick={back} aria-label={tr('web.login.backToProfiles')}>
              <Icon name="arrowLeft" />
            </button>
            <ProfileAvatar name={pwFor.displayName} url={pwFor.avatarUrl} color={pwFor.color} size={88} kids={pwFor.isKids} />
            <h2>{pwFor.displayName}</h2>
            <p className="muted">{tr('web.profilePicker.enterTheOwnerPassword')}</p>
            <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" aria-label={tr('settings.password')} autoFocus />
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="btn btn-primary btn-lg btn-block" disabled={busy || !password}>{tr('item.continue')}</button>
          </form>
        ) : (
          <div className="profiles pp fade-in">
            <h1>{tr('web.login.whosWatching')}</h1>
            <div className={`profile-grid pp-grid ${chosen ? 'choosing' : ''}`} ref={grid}>
              {(list ?? []).map((p, i) => (
                <button key={p.id} className={`profile pp-tile ${p.current ? 'current' : ''} ${chosen === p.id ? 'chosen' : ''}`} style={{ '--i': i } as React.CSSProperties} data-nav onClick={() => void enter(p)} disabled={busy} aria-disabled={!!chosen || undefined} aria-label={`${p.displayName}${p.isKids ? ` ${tr('web.profilePicker.kids')}` : ''}${p.hasPin ? tr('web.profilePicker.pinProtected2') : ''}${p.current ? tr('web.profilePicker.signedIn') : ''}`}>
                  <span className="pp-art">
                    <ProfileAvatar name={p.displayName} url={p.avatarUrl} color={p.color} size={132} kids={p.isKids} />
                    {p.current && <span className="profile-current" aria-hidden="true"><Icon name="check" size={14} /></span>}
                    {p.hasPin && !p.current && <span className="profile-lock" title={tr('web.profilePicker.pinProtected')}><Icon name="lock" size={14} /></span>}
                  </span>
                  <span className="profile-name">{p.displayName}</span>
                  <span className="profile-sub">{p.current ? tr('web.topBar.signedIn') : ''}</span>
                </button>
              ))}
            </div>
            {error && <p className="form-error" role="alert">{error}</p>}
            <div className="row-gap pp-actions">
              {!isProfileSession && (
                <button className="btn btn-glass" data-nav onClick={() => navigate('/settings/profiles')}>
                  <Icon name="edit" size={16} /> {tr('web.profilePicker.manageProfiles')}
                </button>
              )}
              <button className="btn btn-ghost" data-nav onClick={() => void logout().then(() => navigate('/login'))}>
                <Icon name="logout" size={16} /> {tr('settings.signOut')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
