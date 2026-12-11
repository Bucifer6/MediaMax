import { useEffect, useState, type FormEvent } from 'react';
import '../styles/audio.css';
import { switchTvWrapperServer, wrapperStepsBack } from '../tv/wrapperHome';
import { DeviceCapabilitiesCard } from '../components/DeviceCapabilities';
import { AudioSettingsCard } from '../components/AudioSettings';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import type { SimklPin, TrackingSyncResult } from '@mediamax/shared';
import type { Device, Item, PosterBadgeKind, PosterBadges, PosterCorner, PosterRatingSource, SubtitleStyle, SubtitleTextFilter, Theme, TraktDeviceCode, UserPreferences } from '@mediamax/shared';
import { DEFAULT_NOTIFICATION_PREFS, NOTIFICATION_TOPICS, POSTER_BADGE_KINDS, POSTER_RATING_SOURCES, type NotificationTopic } from '@mediamax/shared';
import { Fallback } from '../components/Cards';
import { PosterOverlay } from '../components/PosterBadges';
import { api } from '../api/endpoints';
import { safeExternalUrl } from '../api/client';
import { useApp } from '../state/app';
import { useToast } from '../state/toast';
import { useAsync } from '../hooks';
import { AvatarEditor, Badge, EmptyState, Field, Segmented, Skeleton, Spinner, Switch, useConfirm } from '../components/ui';
import { Icon, type IconName } from '../components/Icon';
import { getDensity, setDensity, themeStyle, type Density } from '../theme/applyTheme';
import { DEFAULT_PREFERENCES } from '../theme/defaults';
import { autoLiteReason, getFxPref, isLite, onFxChange, setFxPref, type FxPref } from '../theme/fx';
import { QUALITY_OPTIONS } from '../player/deviceProfile';
import { AUTOMIX_DEFAULT } from '../player/automix';
import { advancedDjEnabled } from '../player/djAccess';
import { shouldAutoSkip, type SkipType } from '../player/playerPrefs';
import { DEFAULT_SUBTITLE_STYLE, RESET_SUBTITLE_STYLE, SUBTITLE_FIELD_LABELS, SUBTITLE_FREE_FIELDS, SUBTITLE_OPTIONS, subtitlePreviewStyle, subtitleStyleOf, type SubtitlePresetField } from '../player/subtitleStyle';
import { deviceNameLabel, platformLabel, relativeTime } from '../utils/format';
import { LinkDeviceForm } from './LinkDevice';
import { HistoryImportCard } from './HistoryImport';
import { ApiKeysCard, DeleteAccountCard, SubsonicCard, TwoFactorCard } from './SecuritySettings';
import { DownloadRulesSettings } from './DownloadRules';
import { PreviewSetting, ThemeMediaSettings } from './BrowsingSettings';
import { SectionNav, type SectionNavGroup } from '../components/SectionNav';
import ProfilesSettings from './ProfilesSettings';
import { HelpLink } from '../components/HelpLink';
import { ListenBrainzCard } from '../components/ListenBrainz';
import { EqPanel } from '../player/EqPanel';
import { RadioHostSettings, YourDjSettings } from './RadioHostSettings';
import { deviceLocale, formatLocale, LOCALES, t as tr, type MessageKey } from '../i18n';

const LANG_CODES = ['en', 'es', 'fr', 'de', 'it', 'pt', 'nl', 'sv', 'no', 'da', 'fi', 'pl', 'ro', 'ru', 'tr', 'ar', 'hi', 'ja', 'ko', 'zh'] as const;
/** A language's name in the interface language ("Spanish", "Spaniolă"), first letter capitalised. */
function langName(code: string): string {
  if (code === 'original') return tr('settings.originalLanguage');
  if (!code) return tr('settings.langDefault');
  try {
    const n = new Intl.DisplayNames([formatLocale()], { type: 'language' }).of(code) ?? code;
    return n.charAt(0).toLocaleUpperCase(formatLocale()) + n.slice(1);
  } catch { return code; }
}
const LANGS = ['', ...LANG_CODES] as const;
/** Audio adds "Original": the title's own language (from TMDB), e.g. Japanese for anime. */
const AUDIO_LANGS = ['', 'original', ...LANG_CODES] as const;

function usePrefs() {
  const { user, setUser } = useApp();
  const toast = useToast();
  const prefs: UserPreferences = { ...DEFAULT_PREFERENCES, ...(user?.preferences ?? {}) };
  const save = async (patch: Partial<UserPreferences>) => {
    if (!user) return;
    const optimistic = { ...user, preferences: { ...prefs, ...patch } };
    setUser(optimistic);
    try {
      setUser(await api.auth.updateMe({ preferences: patch }));
    } catch (e) {
      setUser(user);
      toast.error(e);
    }
  };
  return { prefs, save };
}

function Profile() {
  const { user, setUser } = useApp();
  const toast = useToast();
  const [name, setName] = useState(user?.displayName ?? '');
  const [busy, setBusy] = useState(false);
  if (!user) return null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      setUser(await api.auth.updateMe({ displayName: name.trim() }));
      toast.success(tr('settings.profileUpdated'));
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="settings-card" onSubmit={submit}>
      <div className="profile-head">
        <AvatarEditor
          name={user.displayName || user.username}
          url={user.avatarUrl}
          size={80}
          onUpload={async (file) => {
            try {
              setUser(await api.auth.uploadAvatar(file));
              toast.success(tr('settings.profilePictureUpdated'));
            } catch (err) {
              toast.error(err);
            }
          }}
          onRemove={async () => {
            try {
              setUser(await api.auth.deleteAvatar());
              toast.success(tr('settings.profilePictureRemoved'));
            } catch (err) {
              toast.error(err);
            }
          }}
        />
        <div>
          <h2>{user.displayName || user.username}</h2>
          <p className="muted">{user.parentUserId ? (user.ownerName ? tr('settings.profileOnAccount', { name: user.ownerName }) : tr('settings.profileOnAnAccount')) : `@${user.username}`} {user.isAdmin && <Badge tone="primary">{tr('nav.admin')}</Badge>}</p>
        </div>
      </div>
      <Field label={tr('settings.displayName')} hint={user.parentUserId ? tr('settings.theAccountOwnerCan') : undefined}><input className="input" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} disabled={!!user.parentUserId} /></Field>
      <div className="form-actions"><button className="btn btn-primary" disabled={busy || !name.trim()}>{busy ? <Spinner size={18} /> : tr('settings.audio.save')}</button></div>
    </form>
  );
}

function Security() {
  const { user, setUser } = useApp();
  const toast = useToast();
  const [cur, setCur] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [pin, setPin] = useState('');
  const [pinCur, setPinCur] = useState('');
  const [busy, setBusy] = useState(false);
  if (!user) return null;
  const savePw = async (e: FormEvent) => {
    e.preventDefault();
    if (pw !== pw2) return toast.show(tr('settings.passwordsDontMatch'), 'error');
    setBusy(true);
    try {
      setUser(await api.auth.updateMe({ currentPassword: cur || undefined, password: pw }));
      setCur(''); setPw(''); setPw2('');
      toast.success(tr('settings.passwordChanged'));
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };
  const savePin = async (value: string) => {
    setBusy(true);
    try {
      setUser(await api.auth.updateMe({ pin: value, ...(user.hasPassword ? { currentPassword: pinCur } : {}) }));
      setPin(''); setPinCur('');
      toast.success(value ? tr('settings.pinSaved') : tr('settings.pinRemoved'));
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <form className="settings-card" onSubmit={savePw}>
        <h2>{tr('settings.password')} <HelpLink slug="account-security" label={tr('settings.accountSecurity')} /></h2>
        {user.hasPassword && <Field label={tr('settings.currentPassword')}><input className="input" type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" /></Field>}
        <div className="form-row">
          <Field label={tr('settings.newPassword')}><input className="input" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" minLength={8} /></Field>
          <Field label={tr('settings.confirm')}><input className="input" type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" /></Field>
        </div>
        <div className="form-actions"><button className="btn btn-primary" disabled={busy || !pw}>{tr('settings.changePassword')}</button></div>
      </form>
      <form className="settings-card" onSubmit={(e) => { e.preventDefault(); void savePin(pin); }}>
        <h2>{tr('settings.profilePin')}</h2>
        <p className="muted">{tr('settings.a48Digit')} {user.hasPin ? <Badge tone="success">{tr('settings.pinSet')}</Badge> : <Badge tone="muted">{tr('settings.noPin')}</Badge>}</p>
        {user.hasPassword && <Field label={tr('settings.currentPassword')}><input className="input" type="password" value={pinCur} onChange={(e) => setPinCur(e.target.value)} autoComplete="current-password" /></Field>}
        <Field label={tr('settings.newPin')}><input className="input code-input small" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))} placeholder="••••" maxLength={8} /></Field>
        <div className="form-actions">
          {user.hasPin && <button type="button" className="btn btn-ghost" onClick={() => savePin('')} disabled={busy || (user.hasPassword && !pinCur)}>{tr('settings.removePin')}</button>}
          <button className="btn btn-primary" disabled={busy || pin.length < 4 || (user.hasPassword && !pinCur)}>{tr('settings.savePin')}</button>
        </div>
      </form>
      <TwoFactorCard />
      <ApiKeysCard />
      <SubsonicCard />
      <DeleteAccountCard />
    </>
  );
}

export function ThemeSwatch({ theme, active, onClick }: { theme: Theme; active?: boolean; onClick?: () => void }) {
  return (
    <button type="button" className={`theme-swatch ${active ? 'active' : ''}`} onClick={onClick} style={themeStyle(theme)} aria-pressed={onClick ? !!active : undefined}>
      <span className="ts-preview">
        <span className="ts-bar" />
        <span className="ts-cards"><i /><i /><i /></span>
        <span className="ts-btn" />
      </span>
      <span className="ts-name">{theme.name} {active && <Icon name="checkCircle" size={16} />}</span>
    </button>
  );
}

/** Lite / full visual effects for this device (theme/fx.ts). */
function VisualEffects() {
  const [pref, setPref] = useState<FxPref>(getFxPref);
  const [, bump] = useState(0);
  useEffect(() => onFxChange(() => bump((n) => n + 1)), []);
  const reason = autoLiteReason();
  const lite = isLite();
  return (
    <div className="disp-row">
      <div className="disp-row-text">
        <strong>{tr('settings.visualEffects')}</strong>
        <span>{tr('settings.fullAddsFrostedGlass')}</span>
        <span className="disp-note" aria-live="polite">
          {pref === 'auto' ? (lite ? tr('settings.usingLiteEffects', { reason: reason ?? tr('settings.reasonPerformance') }) : tr('settings.usingFullEffects')) : pref === 'lite' ? tr('settings.liteEffectsAreOn') : tr('settings.fullEffectsAreOn')}
        </span>
      </div>
      <Segmented<FxPref>
        label={tr('settings.visualEffects')}
        value={pref}
        onChange={(v) => { setPref(v); setFxPref(v); }}
        options={[{ value: 'auto', get label() { return tr('settings.automatic'); } }, { value: 'full', get label() { return tr('settings.full'); } }, { value: 'lite', get label() { return tr('settings.lite'); } }]}
      />
    </div>
  );
}

type Mode = 'default' | 'dark' | 'light' | 'custom';

/** Interface language for this profile (on every device it signs in to); "Same as this device" follows the device. */
function LanguageCard() {
  const { prefs, save } = usePrefs();
  const device = LOCALES.find((l) => l.code === deviceLocale())!;
  return (
    <div className="settings-card">
      <h2>{tr('settings.language')}</h2>
      <Field label={tr('settings.language')} hint={tr('settings.languageHint')}>
        <select className="select" value={prefs.uiLanguage ?? ''} onChange={(e) => void save({ uiLanguage: e.target.value || null })}>
          <option value="">{tr('settings.languageDevice', { name: device.name })}</option>
          {LOCALES.map((l) => <option key={l.code} value={l.code} lang={l.code}>{l.name}</option>)}
        </select>
      </Field>
    </div>
  );
}

/** Settings → Display: theme mode, density, trailer previews and visual effects. */
function Display() {
  const { branding } = useApp();
  const { prefs, save } = usePrefs();
  const [density, setD] = useState<Density>(getDensity);
  const themes = branding.themes ?? [];
  // Dark / Light switch within the current colour scheme: a theme with a "-light" sibling (Vibe, Vibe Aurora, Vibe
  // Ember…) pairs with it; anything else falls back to the Vibe pair.
  const family = (prefs.themeId ?? branding.defaultThemeId ?? '').replace(/-light$/, '');
  const pairDark = themes.find((t) => t.id === family && t.mode === 'dark');
  const pairLight = themes.find((t) => t.id === `${family}-light` && t.mode === 'light');
  const paired = !!pairDark && !!pairLight;
  const dark = (paired ? pairDark : undefined) ?? themes.find((t) => t.id === 'mediamax') ?? themes.find((t) => t.mode === 'dark');
  const light = (paired ? pairLight : undefined) ?? themes.find((t) => t.id === 'mediamax-light') ?? themes.find((t) => t.mode === 'light');
  const mode: Mode = !prefs.themeId ? 'default' : prefs.themeId === dark?.id ? 'dark' : prefs.themeId === light?.id ? 'light' : 'custom';
  const custom = mode === 'custom' ? themes.find((t) => t.id === prefs.themeId) : undefined;
  const canPick = branding.allowUserThemes && !!dark && !!light;
  // Skins: built-in looks with a dark and a light version and their own logo colours (Vibe Rose, Aurora, Ember).
  const skins = themes.filter((t) => t.builtIn && t.mode === 'dark' && t.brandGradient && themes.some((l) => l.id === `${t.id}-light`));
  const skin = skins.find((s) => s.id === family)?.id ?? (mode === 'custom' ? '' : 'mediamax');
  const pickSkin = (id: string) => {
    const serverLight = themes.find((t) => t.id === branding.defaultThemeId)?.mode === 'light';
    const wantLight = mode === 'light' || (mode === 'default' && serverLight);
    void save({ themeId: wantLight ? `${id}-light` : id });
  };
  const skinLabel = (t: Theme) => (
    <span className="skin-opt">
      <span className="skin-dot" aria-hidden style={{ background: `linear-gradient(135deg, ${(t.brandGradient ?? []).join(', ')})` }} />
      {t.name.replace(/^Vibe\s+/, '')}
    </span>
  );
  return (
    <>
      <LanguageCard />
      <div className="settings-card">
        <h2>{tr('settings.look')}</h2>
        <div className="disp-row">
          <div className="disp-row-text">
            <strong>{tr('settings.theme')}</strong>
            {canPick ? (
              <span>
                {mode === 'custom' ? <>{tr('settings.usingCustomTheme', { name: custom?.name ?? tr('settings.custom') })} </> : null}
                {tr('settings.darkOrLightMoreIn')} <Link className="link-strong" to="/settings/appearance">{tr('settings.themes')}</Link>.
              </span>
            ) : (
              <span>{tr('settings.thisServerUsesOne')}</span>
            )}
          </div>
          {canPick && (
            <Segmented<Mode>
              label={tr('settings.theme')}
              value={mode}
              onChange={(v) => void save({ themeId: v === 'dark' ? dark!.id : v === 'light' ? light!.id : null })}
              options={[{ value: 'default', get label() { return tr('settings.serverDefault'); } }, { value: 'dark', get label() { return tr('settings.dark'); } }, { value: 'light', get label() { return tr('settings.light'); } }]}
            />
          )}
        </div>
        {canPick && skins.length > 1 && (
          <div className="disp-row">
            <div className="disp-row-text">
              <strong>{tr('settings.skin')}</strong>
              <span>{tr('settings.theAccentColourAnd')}</span>
            </div>
            <Segmented<string> label={tr('settings.skin')} value={skin} onChange={pickSkin} options={skins.map((t) => ({ value: t.id, label: skinLabel(t) }))} />
          </div>
        )}
        <div className="disp-row">
          <div className="disp-row-text">
            <strong>{tr('settings.density')}</strong>
            <span>{tr('settings.compactFitsAbout15')}</span>
          </div>
          <Segmented<Density>
            label={tr('settings.density')}
            value={density}
            onChange={(v) => { setD(v); setDensity(v); }}
            options={[{ value: 'comfortable', get label() { return tr('settings.comfortable'); } }, { value: 'compact', get label() { return tr('settings.compact'); } }]}
          />
        </div>
        <VisualEffects />
      </div>
      <div className="settings-card">
        <h2>{tr('settings.motion')}</h2>
        <div className="switch-group">
          <PreviewSetting />
          <ThemeMediaSettings />
        </div>
      </div>
      <PosterBadgeSettings prefs={prefs} save={save} />
    </>
  );
}

function Appearance() {
  const { branding } = useApp();
  const { prefs, save } = usePrefs();
  if (!branding.allowUserThemes) {
    return <div className="settings-card"><EmptyState icon="palette" title={tr('settings.themesAreManagedBy')} message={tr('settings.thisServerUsesOne')} /></div>;
  }
  return (
    <div className="settings-card">
      <h2>{tr('settings.theme')}</h2>
      <p className="muted">{tr('settings.pickHowLooksEverywhere', { server: branding.serverName })}</p>
      <div className="theme-grid">
        <button type="button" className={`theme-swatch theme-default ${!prefs.themeId ? 'active' : ''}`} onClick={() => save({ themeId: null })} aria-pressed={!prefs.themeId}>
          <span className="ts-preview ts-auto"><Icon name="sparkles" size={28} /></span>
          <span className="ts-name">{tr('settings.serverDefault')} {!prefs.themeId && <Icon name="checkCircle" size={16} />}</span>
        </button>
        {branding.themes.map((t) => <ThemeSwatch key={t.id} theme={t} active={prefs.themeId === t.id} onClick={() => save({ themeId: t.id })} />)}
      </div>
    </div>
  );
}

function Playback() {
  const { prefs, save } = usePrefs();
  const { system, user } = useApp();
  return (
    <div className="settings-card">
      <h2>{tr('player.stat.playback')} <HelpLink slug="streaming-quality" label={tr('player.stat.playback')} /></h2>
      <div className="form-row">
        <Field label={tr('settings.preferredAudioLanguage')}>
          <select className="select" value={prefs.audioLanguage ?? ''} onChange={(e) => save({ audioLanguage: e.target.value || null })}>
            {AUDIO_LANGS.map((v) => <option key={v} value={v}>{langName(v)}</option>)}
          </select>
        </Field>
        <Field label={tr('settings.preferredSubtitleLanguage')}>
          <select className="select" value={prefs.subtitleLanguage ?? ''} onChange={(e) => save({ subtitleLanguage: e.target.value || null })}>
            {LANGS.map((v) => <option key={v} value={v}>{langName(v)}</option>)}
          </select>
        </Field>
      </div>
      <div className="form-row">
        <Field label={tr('settings.secondAudioLanguage')} hint={tr('settings.usedWhenTheFirst')}>
          <select className="select" value={prefs.secondaryAudioLanguage ?? ''} onChange={(e) => save({ secondaryAudioLanguage: e.target.value || null })}>
            {AUDIO_LANGS.map((v) => <option key={v} value={v}>{v ? langName(v) : tr('settings.none')}</option>)}
          </select>
        </Field>
        <Field label={tr('settings.secondSubtitleLanguage')} hint={tr('settings.usedWhenTheFirst2')}>
          <select className="select" value={prefs.secondarySubtitleLanguage ?? ''} onChange={(e) => save({ secondarySubtitleLanguage: e.target.value || null })}>
            {LANGS.map((v) => <option key={v} value={v}>{v ? langName(v) : tr('settings.none')}</option>)}
          </select>
        </Field>
      </div>
      <div className="form-row">
        <Field label={tr('settings.subtitles')}>
          <select className="select" value={prefs.subtitleMode} onChange={(e) => save({ subtitleMode: e.target.value as UserPreferences['subtitleMode'] })}>
            {(['auto', 'default', 'always', 'forced', 'off'] as const).map((m) => <option key={m} value={m}>{tr(`settings.subtitles.${m}`)}</option>)}
          </select>
        </Field>
        <Field label={tr('settings.streamingQuality')}>
          <select
            className="select"
            value={prefs.maxBitrate != null ? String(prefs.maxBitrate) : prefs.autoQuality === false ? '' : 'auto'}
            onChange={(e) => save(e.target.value === 'auto' ? { maxBitrate: null, autoQuality: true } : { maxBitrate: e.target.value ? Number(e.target.value) : null, autoQuality: false })}
          >
            <option value="auto">{tr('settings.autoAdaptsToYour')}</option>
            {QUALITY_OPTIONS.map((q) => <option key={q.label} value={q.kbps ?? ''}>{q.label}</option>)}
          </select>
        </Field>
      </div>
      <div className="switch-group">
        <Switch checked={prefs.autoplayNext} onChange={(v) => save({ autoplayNext: v })} label={tr('settings.autoplayNextEpisode')} hint={tr('settings.showsAnUpNext')} />
        <Switch checked={!!prefs.showOnlyPreferredSubtitles} onChange={(v) => save({ showOnlyPreferredSubtitles: v })} label={tr('settings.onlyListSubtitlesIn')} hint={tr('settings.theSubtitleMenuHides')} />
        <Switch checked={!!prefs.parentalGuideOverlay} onChange={(v) => save({ parentalGuideOverlay: v })} label={tr('settings.showTheParentalGuide')} hint={tr('settings.ratingAndContentAdvice')} />
      </div>
      <h3>{tr('settings.skipAutomatically')}</h3>
      <p className="muted small">{tr('settings.usesTheFilesMarkers')}</p>
      <div className="switch-group">
        {SKIP_SEGMENTS.map((type) => (
          <Switch key={type} checked={shouldAutoSkip(prefs, type)} onChange={(v) => save({ autoSkip: { [type]: v } })} label={tr(`settings.skip.${type}` as MessageKey)} hint={tr(`settings.skip.${type}.hint` as MessageKey)} />
        ))}
      </div>
      <div className="form-row">
        <Field label={tr('settings.suggestionsNearTheEnd')} hint={tr('settings.youMightAlsoLike')}>
          <select className="select" value={String(prefs.postPlayThreshold ?? 96)} onChange={(e) => save({ postPlayThreshold: Number(e.target.value) })}>
            {[90, 94, 96, 98, 100].map((v) => <option key={v} value={v}>{v === 100 ? tr('settings.never') : tr('settings.atPercent', { n: v })}</option>)}
          </select>
        </Field>
      </div>
      {system?.externalSources && (user?.allowExternalSources || user?.isAdmin) && !user?.isKids && (
        <>
          <h3>{tr('settings.otherSources')}</h3>
          <div className="form-row">
            <Field label={tr('settings.whenIPressMore')} hint={tr('settings.streamsFromSourcePlugins')}>
              <select className="select" value={prefs.sourceAutoplay ?? 'manual'} onChange={(e) => save({ sourceAutoplay: e.target.value as 'manual' | 'first' | 'regex' })}>
                <option value="manual">{tr('settings.letMeChoose')}</option>
                <option value="first">{tr('settings.playTheBestStream')}</option>
                <option value="regex">{tr('settings.playTheFirstMatching')}</option>
              </select>
            </Field>
            {prefs.sourceAutoplay === 'regex' && (
              <Field label={tr('settings.words')} hint={tr('settings.separatedByEG')}>
                <input className="input" defaultValue={prefs.sourceAutoplayRegex ?? ''} onBlur={(e) => save({ sourceAutoplayRegex: e.target.value.trim() || null })} />
              </Field>
            )}
          </div>
        </>
      )}
      <h3>{tr('settings.tv')}</h3>
      <div className="form-row">
        <Field label={tr('settings.ambientMode')} hint={tr('settings.onTvsASlideshow')}>
          <select className="select" value={String(prefs.ambientMinutes ?? 0)} onChange={(e) => save({ ambientMinutes: Number(e.target.value) })}>
            {[0, 2, 5, 10, 20, 30].map((v) => <option key={v} value={v}>{v ? tr('settings.afterMinutes', { n: v }) : tr('settings.off')}</option>)}
          </select>
        </Field>
      </div>
      <div className="switch-group">
        <Switch checked={!!prefs.focusTrailers} onChange={(v) => save({ focusTrailers: v })} label={tr('settings.playTrailersOnThe')} hint={tr('settings.afterAMomentOn')} />
        {prefs.focusTrailers && <Switch checked={!!prefs.trailerSound} onChange={(v) => save({ trailerSound: v })} label={tr('settings.withSound')} />}
      </div>
      {wrapperStepsBack() != null && (
        <div className="form-row">
          <button type="button" className="btn" onClick={() => switchTvWrapperServer()}>{tr('app.settings.switchServer')}</button>
        </div>
      )}
      <h3>{tr('settings.spoilers')}</h3>
      <div className="switch-group">
        <Switch checked={!!prefs.blurUnwatchedEpisodes} onChange={(v) => save({ blurUnwatchedEpisodes: v })} label={tr('settings.blurUnwatchedEpisodes')} hint={tr('settings.episodeStillsAndDescriptions')} />
        <Switch checked={!!prefs.blurNextUp} onChange={(v) => save({ blurNextUp: v })} label={tr('settings.blurContinueWatchingAnd')} hint={tr('settings.blursTheEpisodeStills')} />
      </div>
    </div>
  );
}

const SKIP_SEGMENTS: SkipType[] = ['intro', 'recap', 'commercial', 'preview', 'credits'];

/** Rating source names for the poster badge chooser (brands stay untranslated; `community` is the title's own rating). */
const RATING_SOURCE_NAMES: Record<PosterRatingSource, string> = {
  imdb: 'IMDb', tmdb: 'TMDB', rottenTomatoes: 'Rotten Tomatoes', audience: '', metacritic: 'Metacritic', trakt: 'Trakt', letterboxd: 'Letterboxd', mal: 'MyAnimeList', community: '',
};
const sourceName = (s: PosterRatingSource) => (s === 'audience' ? tr('web.posterBadges.audience') : s === 'community' ? tr('web.posterBadges.rating') : RATING_SOURCE_NAMES[s]);

const RATING_PRESETS: PosterRatingSource[][] = [
  ['imdb', 'rottenTomatoes', 'metacritic'],
  ['imdb', 'rottenTomatoes', 'audience'],
  ['imdb', 'metacritic', 'letterboxd'],
  ['imdb', 'tmdb'],
];
const DEFAULT_BADGES: PosterBadgeKind[] = ['new', 'resolution', 'hdr', 'dolbyVision', 'atmos'];
const DEFAULT_OVERLAYS: PosterBadges = {
  ratingsOn: false, ratings: [], fillGaps: true, ratingsPosition: 'bottom', ratingsStyle: 'bar',
  badgesOn: false, badges: [], badgePosition: 'topLeft', badgeSize: 'normal', maxBadges: 4, landscape: false,
};
/** Sample titles for the live preview: one with everything, one with little (no audience score, plain HD). */
const PREVIEW_ITEMS = [
  { id: 'pv1', type: 'movie', title: 'Night Harbor', contentRating: 'PG-13', communityRating: 7.6,
    ratings: { imdb: 7.4, tmdb: 7.6, rottenTomatoes: 88, audience: 91, metacritic: 71, trakt: 7.5, letterboxd: 3.6, mal: 7.9 },
    quality: { res: '4K', hdr: 'dv', atmos: true, videoCodec: 'HEVC', audioCodec: 'TrueHD', channels: '7.1', edition: 'IMAX' } },
  { id: 'pv2', type: 'movie', title: 'Paper Moons', contentRating: 'R', communityRating: 6.3,
    ratings: { imdb: 6.1, metacritic: 38, tmdb: 6.3 },
    quality: { res: '1080p', hdr: null, atmos: false, videoCodec: 'H.264', audioCodec: 'DD', channels: '5.1', edition: null } },
] as unknown as Item[];

/** An ordered multi-pick: each chip shows its place in the order; at most `max`. */
function OrderedChips<T extends string>({ all, value, max, name, onChange, label }: { all: readonly T[]; value: T[]; max: number; name: (v: T) => string; onChange: (v: T[]) => void; label: string }) {
  return (
    <div className="chip-row" role="group" aria-label={label}>
      {all.map((v) => {
        const on = value.includes(v);
        return (
          <button key={v} type="button" className="chip chip-sm" aria-pressed={on} disabled={!on && value.length >= max} onClick={() => onChange(on ? value.filter((x) => x !== v) : [...value, v])}>
            {on ? `${value.indexOf(v) + 1}. ` : ''}{name(v)}
          </button>
        );
      })}
    </div>
  );
}

/** Settings → Display → Poster overlays: a ratings overlay and a badges overlay, each on its own, with a live preview. */
function PosterBadgeSettings({ prefs, save }: { prefs: UserPreferences; save: (p: Partial<UserPreferences>) => unknown }) {
  const cur: PosterBadges = { ...DEFAULT_OVERLAYS, ...prefs.posterBadges };
  const set = (patch: Partial<PosterBadges>) => save({ posterBadges: { ...cur, ...patch } });
  const presetName = (p: PosterRatingSource[]) => p.map(sourceName).join(' · ');
  const corner = (c: PosterCorner) => tr(`web.posterBadges.${c}`);
  return (
    <div className="settings-card" id="poster-badges">
      <h2>{tr('web.posterBadges.title')}</h2>
      <p className="muted">{tr('web.posterBadges.intro')}</p>
      <div className="po-preview" aria-label={tr('web.posterBadges.preview')} role="img">
        {PREVIEW_ITEMS.map((it, i) => (
          <div key={it.id} className="card card-poster po-preview-card">
            <div className="card-art">
              <Fallback title={it.title} icon="film" />
              <PosterOverlay item={it} prefs={cur} fresh={i === 0} />
            </div>
          </div>
        ))}
      </div>

      <div className="switch-group">
        <Switch
          checked={cur.ratingsOn}
          onChange={(v) => set({ ratingsOn: v, ...(v && !cur.ratings.length ? { ratings: RATING_PRESETS[0] } : {}) })}
          label={tr('web.posterBadges.ratingsOn')}
          hint={tr('web.posterBadges.ratingsOnHint')}
        />
      </div>
      {cur.ratingsOn && (
        <div className="po-section">
          <Field label={tr('web.posterBadges.presets')}>
            <div className="chip-row">
              {RATING_PRESETS.map((p) => (
                <button key={p.join()} type="button" className="chip chip-sm" aria-pressed={p.join() === cur.ratings.join()} onClick={() => set({ ratings: p })}>{presetName(p)}</button>
              ))}
            </div>
          </Field>
          <Field label={tr('web.posterBadges.ratings')} hint={tr('web.posterBadges.ratingsHint')}>
            <OrderedChips all={POSTER_RATING_SOURCES} value={cur.ratings} max={4} name={sourceName} onChange={(ratings) => set({ ratings })} label={tr('web.posterBadges.ratings')} />
          </Field>
          <div className="po-options">
            <Field label={tr('web.posterBadges.position')}>
              <Segmented<PosterBadges['ratingsPosition']> label={tr('web.posterBadges.position')} value={cur.ratingsPosition} onChange={(ratingsPosition) => set({ ratingsPosition })}
                options={[{ value: 'bottom', label: tr('web.posterBadges.bottom') }, { value: 'top', label: tr('web.posterBadges.top') }]} />
            </Field>
            <Field label={tr('web.posterBadges.style')}>
              <Segmented<PosterBadges['ratingsStyle']> label={tr('web.posterBadges.style')} value={cur.ratingsStyle} onChange={(ratingsStyle) => set({ ratingsStyle })}
                options={[{ value: 'bar', label: tr('web.posterBadges.styleBar') }, { value: 'blocks', label: tr('web.posterBadges.styleBlocks') }, { value: 'minimal', label: tr('web.posterBadges.styleMinimal') }]} />
            </Field>
          </div>
          <div className="switch-group">
            <Switch checked={cur.fillGaps} onChange={(fillGaps) => set({ fillGaps })} label={tr('web.posterBadges.fillGaps')} hint={tr('web.posterBadges.fillGapsHint')} />
          </div>
        </div>
      )}

      <div className="switch-group">
        <Switch
          checked={cur.badgesOn}
          onChange={(v) => set({ badgesOn: v, ...(v && !cur.badges.length ? { badges: DEFAULT_BADGES } : {}) })}
          label={tr('web.posterBadges.badgesOn')}
          hint={tr('web.posterBadges.badgesOnHint')}
        />
      </div>
      {cur.badgesOn && (
        <div className="po-section">
          <Field label={tr('web.posterBadges.badges')} hint={tr('web.posterBadges.badgesHint')}>
            <OrderedChips all={POSTER_BADGE_KINDS} value={cur.badges} max={POSTER_BADGE_KINDS.length} name={(k) => tr(`web.posterBadges.badge.${k}`)} onChange={(badges) => set({ badges })} label={tr('web.posterBadges.badges')} />
          </Field>
          <div className="po-options">
            <Field label={tr('web.posterBadges.position')}>
              <select className="select" value={cur.badgePosition} onChange={(e) => set({ badgePosition: e.target.value as PosterCorner })}>
                {(['topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as PosterCorner[]).map((c) => <option key={c} value={c}>{corner(c)}</option>)}
              </select>
            </Field>
            <Field label={tr('web.posterBadges.size')}>
              <Segmented<PosterBadges['badgeSize']> label={tr('web.posterBadges.size')} value={cur.badgeSize} onChange={(badgeSize) => set({ badgeSize })}
                options={[{ value: 'small', label: tr('web.posterBadges.sizeSmall') }, { value: 'normal', label: tr('web.posterBadges.sizeNormal') }, { value: 'large', label: tr('web.posterBadges.sizeLarge') }]} />
            </Field>
            <Field label={tr('web.posterBadges.maxBadges')}>
              <select className="select" value={cur.maxBadges} onChange={(e) => set({ maxBadges: Number(e.target.value) })}>
                {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </Field>
          </div>
        </div>
      )}

      {(cur.ratingsOn || cur.badgesOn) && (
        <div className="switch-group">
          <Switch checked={cur.landscape} onChange={(landscape) => set({ landscape })} label={tr('web.posterBadges.landscape')} hint={tr('web.posterBadges.landscapeHint')} />
        </div>
      )}
    </div>
  );
}

/** Subtitle appearance with a live preview (applies to the video and live TV players). */
function SubtitleSettings() {
  const { prefs, save } = usePrefs();
  const style = subtitleStyleOf(prefs.subtitleStyle);
  const set = (patch: Partial<SubtitleStyle>) => save({ subtitleStyle: { ...style, ...patch } });
  const isDefault = (Object.keys(DEFAULT_SUBTITLE_STYLE) as (keyof SubtitleStyle)[]).every((k) => style[k] === DEFAULT_SUBTITLE_STYLE[k])
    && SUBTITLE_FREE_FIELDS.every((k) => style[k] === undefined);
  return (
    <div className="settings-card" id="subtitles">
      <h2>{tr('settings.subtitles')} <HelpLink slug="subtitles" label={tr('settings.subtitles')} /></h2>
      <div className={`subtitle-preview ${style.position === 'raised' ? 'raised' : ''}`} aria-label={tr('settings.subtitlePreview')} role="img">
        <span className="subtitle-preview-label">{tr('player.preview')}</span>
        <span className="subtitle-preview-text" style={subtitlePreviewStyle(style, 22)}>{tr('web.settings.iNeverSaidShe')}</span>
      </div>
      <div className="subtitle-fields">
        {(Object.keys(SUBTITLE_OPTIONS) as SubtitlePresetField[]).map((field) => (
          <Field key={field} label={SUBTITLE_FIELD_LABELS[field]}>
            <select
              className="select"
              value={String(style[field] ?? '')}
              onChange={(e) => set({ [field]: (SUBTITLE_OPTIONS[field] as { value: unknown }[]).find((o) => String(o.value ?? '') === e.target.value)?.value } as Partial<SubtitleStyle>)}
            >
              {(SUBTITLE_OPTIONS[field] as { value: unknown; label: string }[]).map((o) => <option key={String(o.value ?? '')} value={String(o.value ?? '')}>{o.label}</option>)}
            </select>
          </Field>
        ))}
      </div>
      <SubtitleFineTuning style={style} set={set} filter={prefs.subtitleFilter ?? {}} setFilter={(f) => save({ subtitleFilter: { ...(prefs.subtitleFilter ?? {}), ...f } })} />
      <p className="muted small">
        {tr('settings.subtitleNote')} <kbd>G</kbd> / <kbd>H</kbd> {tr('settings.subtitleNoteKeys')}
        {!isDefault && <> <button type="button" className="btn btn-ghost btn-sm" onClick={() => save({ subtitleStyle: RESET_SUBTITLE_STYLE })}>{tr('settings.resetToDefault')}</button></>}
      </p>
    </div>
  );
}

type RangeField = 'fontScale' | 'backgroundOpacity' | 'outlineWidth' | 'shadowOpacity' | 'shadowBlur' | 'cornerRadius' | 'hdrBrightness';
type ColourField = 'textColor' | 'backgroundColor' | 'outlineColor' | 'hdrTextColor';

/** Free-form subtitle look, hearing-impaired / right-to-left text, the text filter and HDR comfort. */
function SubtitleFineTuning({ style, set, filter, setFilter }: {
  style: SubtitleStyle; set: (p: Partial<SubtitleStyle>) => void; filter: SubtitleTextFilter; setFilter: (f: Partial<SubtitleTextFilter>) => void;
}) {
  const range = (k: RangeField, label: string, min: number, max: number, def: number, unit = '') => (
    <Field label={`${label}: ${style[k] ?? def}${unit}`}>
      <input type="range" min={min} max={max} value={style[k] ?? def} aria-label={label} onChange={(e) => set({ [k]: Number(e.target.value) })} />
    </Field>
  );
  const colour = (k: ColourField, label: string, def: string) => (
    <Field label={label}>
      <span className="row gap-sm">
        <input type="color" value={style[k] ?? def} aria-label={label} onChange={(e) => set({ [k]: e.target.value })} />
        {style[k] && k !== 'hdrTextColor' && <button type="button" className="btn btn-ghost btn-sm" onClick={() => set({ [k]: null } as never)}>{tr('settings.usePreset')}</button>}
      </span>
    </Field>
  );
  return (
    <details className="subtitle-fine">
      <summary>{tr('settings.fineTune')}</summary>
      <div className="subtitle-fields">
        {range('fontScale', tr('settings.textSize'), 50, 200, 100, ' %')}
        {colour('textColor', tr('settings.textColour'), '#ffffff')}
        {colour('outlineColor', tr('settings.outlineColour'), '#000000')}
        {range('outlineWidth', tr('settings.outlineWidth'), 1, 5, 2)}
        {colour('backgroundColor', tr('settings.boxColour'), '#000000')}
        {range('backgroundOpacity', tr('settings.boxOpacity'), 0, 100, style.background === 'boxSolid' ? 100 : 62, ' %')}
        {range('cornerRadius', tr('settings.boxCorners'), 0, 16, 0, ' px')}
        {range('shadowOpacity', tr('settings.shadowOpacity'), 0, 100, 90, ' %')}
        {range('shadowBlur', tr('settings.shadowBlur'), 0, 10, 5)}
      </div>
      <div className="switch-group">
        <Switch checked={style.bold !== false} onChange={(v) => set({ bold: v })} label={tr('settings.boldText')} />
        <Switch checked={!!style.stripSdh} onChange={(v) => set({ stripSdh: v })} label={tr('settings.hideHearingImpairedCues')} hint={tr('settings.removesMusicSighsAnd')} />
        <Switch checked={style.rtlFix !== false} onChange={(v) => set({ rtlFix: v })} label={tr('settings.fixRightToLeft')} hint={tr('settings.arabicHebrewAndPersian')} />
        {/* Last, so its "Show them as" choice sits right under it. */}
        <Switch checked={!!filter.profanity} onChange={(v) => setFilter({ profanity: v })} label={tr('settings.hideSwearWords')} hint={tr('settings.hideSwearWordsHint')} />
      </div>
      {filter.profanity && (
        <div className="subtitle-fields">
          <Field label={tr('settings.swearWordStyle')}>
            <select className="select" value={filter.mask ?? 'first'} onChange={(e) => setFilter({ mask: e.target.value === 'full' ? 'full' : 'first' })}>
              <option value="first">{tr('settings.swearWordFirstLetter')}</option>
              <option value="full">{tr('settings.swearWordStars')}</option>
            </select>
          </Field>
        </div>
      )}
      <WordReplacements list={filter.replacements ?? []} onChange={(replacements) => setFilter({ replacements })} />
      <h3>{tr('settings.hdrComfort')}</h3>
      <p className="muted small">{tr('settings.brightWhiteSubtitlesCan')}</p>
      <div className="switch-group">
        <Switch checked={!!style.hdrStyleEnabled} onChange={(v) => set({ hdrStyleEnabled: v })} label={tr('settings.dimSubtitlesDuringHdr')} />
        {style.hdrStyleEnabled && <Switch checked={!!style.hdrDimPlayerControls} onChange={(v) => set({ hdrDimPlayerControls: v })} label={tr('settings.dimThePlayerControls')} />}
      </div>
      {style.hdrStyleEnabled && (
        <div className="subtitle-fields">
          {colour('hdrTextColor', tr('settings.hdrSubtitleColour'), '#ffffff')}
          {range('hdrBrightness', tr('settings.hdrBrightness'), 0, 100, 70, ' %')}
        </div>
      )}
    </details>
  );
}

/** The viewer's own subtitle word replacements (plain text, whole words): saved when a row is left or removed. */
function WordReplacements({ list, onChange }: { list: { from: string; to: string }[]; onChange: (l: { from: string; to: string }[]) => void }) {
  const [rows, setRows] = useState(list);
  const saved = JSON.stringify(list);
  useEffect(() => setRows(JSON.parse(saved) as typeof list), [saved]);
  const commit = (next: typeof rows) => {
    const clean = next.map((r) => ({ from: r.from.trim(), to: r.to.trim() })).filter((r) => r.from);
    if (JSON.stringify(clean) !== saved) onChange(clean);
  };
  const edit = (i: number, patch: Partial<{ from: string; to: string }>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <>
      <h3>{tr('settings.wordReplacements')}</h3>
      <p className="muted small">{tr('settings.wordReplacementsHint')}</p>
      {rows.map((r, i) => (
        <div key={i} className="word-replacement">
          <input className="input" value={r.from} maxLength={60} placeholder={tr('settings.replaceWord')} aria-label={tr('settings.replaceWord')} onChange={(e) => edit(i, { from: e.target.value })} onBlur={() => commit(rows)} />
          <Icon name="chevronRight" size={16} />
          <input className="input" value={r.to} maxLength={60} placeholder={tr('settings.replaceWith')} aria-label={tr('settings.replaceWith')} onChange={(e) => edit(i, { to: e.target.value })} onBlur={() => commit(rows)} />
          <button type="button" className="btn-icon" aria-label={tr('settings.removeReplacement', { from: r.from || '…' })} title={tr('item.delete')} onClick={() => { const next = rows.filter((_, j) => j !== i); setRows(next); commit(next); }}>
            <Icon name="trash" size={16} />
          </button>
        </div>
      ))}
      {rows.length < 50 && (
        <button type="button" className="btn btn-sm" onClick={() => setRows([...rows, { from: '', to: '' }])}>
          <Icon name="plus" size={14} /> {tr('settings.addReplacement')}
        </button>
      )}
    </>
  );
}

/** Music playback: crossfade and loudness levelling. */
function MusicSettings() {
  const { prefs, save } = usePrefs();
  const { user } = useApp();
  const xf = prefs.musicCrossfadeSec ?? 0;
  const [draft, setDraft] = useState(xf);
  useEffect(() => setDraft(xf), [xf]);
  const automix = prefs.automix ?? AUTOMIX_DEFAULT;
  return (
    <div className="settings-card" id="music">
      <h2>{tr('settings.music')} <HelpLink slug="music" label={tr('settings.music')} /></h2>
      <Switch
        checked={automix}
        onChange={(v) => void save({ automix: v })}
        label={tr('settings.automix')}
        hint={tr('settings.albumsPlaylistsQueuesAnd')}
      />
      <div className="form-row">
        <Field label={tr('settings.automixTransitions')} hint={tr('settings.autoPicksPerPair')}>
          <select className="select" value={prefs.automixStyle ?? 'auto'} disabled={!automix} onChange={(e) => void save({ automixStyle: e.target.value as NonNullable<UserPreferences['automixStyle']> })}>
            <option value="auto">{tr('player.auto')}</option>
            <option value="smooth">{tr('settings.smooth')}</option>
            <option value="energetic">{tr('settings.energetic')}</option>
            <option value="minimal">{tr('settings.minimal')}</option>
          </select>
        </Field>
      </div>
      <h3>{tr('eq.title')}</h3>
      <EqPanel />
      <Switch
        checked={advancedDjEnabled(user)}
        onChange={(v) => void save({ advancedDj: v })}
        label={tr('settings.advancedDj')}
        hint={tr('settings.showTheDjPage')}
      />
      <div className="form-row">
        <Field label={draft ? tr('settings.crossfadeSec', { n: draft }) : tr('settings.crossfadeOff')} hint={automix ? tr('settings.usedWhenAutomixIs') : tr('settings.blendTheEndOf')}>
          <input
            className="range"
            type="range"
            min={0}
            max={12}
            step={1}
            value={draft}
            onChange={(e) => setDraft(Number(e.target.value))}
            onPointerUp={() => draft !== xf && save({ musicCrossfadeSec: draft })}
            onKeyUp={() => draft !== xf && save({ musicCrossfadeSec: draft })}
            onBlur={() => draft !== xf && save({ musicCrossfadeSec: draft })}
            aria-label={tr('settings.crossfadeSeconds')}
          />
        </Field>
        <Field label={tr('settings.volumeLevellingReplaygain')}>
          <select className="select" value={prefs.replayGain ?? 'auto'} onChange={(e) => save({ replayGain: e.target.value as NonNullable<UserPreferences['replayGain']> })}>
            <option value="auto">{tr('settings.automaticAlbumGainFor')}</option>
            <option value="track">{tr('settings.trackGain')}</option>
            <option value="album">{tr('settings.albumGain')}</option>
            <option value="off">{tr('player.off')}</option>
          </select>
        </Field>
        <Field label={tr('settings.fullScreenPlayerOpens')}>
          <select className="select" value={prefs.nowPlayingView ?? 'cover'} onChange={(e) => save({ nowPlayingView: e.target.value as NonNullable<UserPreferences['nowPlayingView']> })}>
            <option value="cover">{tr('settings.cover')}</option>
            <option value="lyrics">{tr('settings.lyrics')}</option>
            <option value="visualizer">{tr('settings.visualiser')}</option>
            <option value="karaoke">{tr('settings.karaoke')}</option>
          </select>
        </Field>
        <Field label={tr('settings.visualiserStyle')}>
          <select className="select" value={prefs.visualizerStyle ?? 'ring'} onChange={(e) => save({ visualizerStyle: e.target.value as NonNullable<UserPreferences['visualizerStyle']> })}>
            <option value="ring">{tr('settings.coverRing')}</option>
            <option value="bars">{tr('settings.bars')}</option>
            <option value="wave">{tr('settings.waveform')}</option>
            <option value="particles">{tr('settings.starfield')}</option>
            <option value="ambient">{tr('settings.ambient')}</option>
          </select>
        </Field>
        <Field label={tr('settings.lyricsTimingAllTracks')} hint={tr('settings.positiveShowsLyricsEarlier')}>
          <select className="select" value={prefs.lyricsOffsetMs ?? 0} onChange={(e) => save({ lyricsOffsetMs: Number(e.target.value) })}>
            {[-1000, -500, -300, -200, -100, 0, 100, 200, 300, 500, 1000].map((v) => <option key={v} value={v}>{v > 0 ? '+' : ''}{(v / 1000).toFixed(1)} s</option>)}
          </select>
        </Field>
        <Field label={tr('settings.karaokeVocalLevel')}>
          <select className="select" value={prefs.karaokeVocalLevel ?? 15} onChange={(e) => save({ karaokeVocalLevel: Number(e.target.value) })}>
            {[0, 5, 10, 15, 20, 30, 50].map((v) => <option key={v} value={v}>{v === 0 ? tr('settings.vocalsOff') : `${v} %`}</option>)}
          </select>
        </Field>
        <Field label={tr('settings.tvMusicScreensaver')} hint={tr('settings.tvModeShowThe')}>
          <select className="select" value={prefs.musicScreensaverMinutes ?? 3} onChange={(e) => save({ musicScreensaverMinutes: Number(e.target.value) })}>
            {[0, 1, 3, 5, 10, 30].map((v) => <option key={v} value={v}>{v ? tr('settings.minutes', { n: v }) : tr('settings.off')}</option>)}
          </select>
        </Field>
      </div>
    </div>
  );
}

function Devices() {
  const toast = useToast();
  const confirm = useConfirm();
  const devices = useAsync(() => api.auth.devices(), []);
  const revoke = async (d: Device) => {
    if (!(await confirm({ title: tr('settings.signOutNamed', { name: deviceNameLabel(d.deviceName) }), get message() { return tr('settings.thatDeviceWillNeed'); }, get confirmLabel() { return tr('settings.signOutDevice'); }, danger: true }))) return;
    try {
      await api.auth.revokeDevice(d.id);
      devices.setData((l) => (l ?? []).filter((x) => x.id !== d.id));
    } catch (e) {
      toast.error(e);
    }
  };
  return (
    <div className="settings-card">
      <h2>{tr('settings.signedInDevices')}</h2>
      {devices.loading && !devices.data ? <Skeleton h={120} /> : !devices.data?.length ? <p className="muted">{tr('settings.noDevices')}</p> : (
        <ul className="device-list">
          {devices.data.map((d) => (
            <li key={d.id}>
              <Icon name={d.platform === 'web' ? 'monitor' : d.platform === 'ios' || d.platform === 'android' ? 'device' : 'tv'} size={22} />
              <div>
                <strong>{deviceNameLabel(d.deviceName)}</strong> {d.current && <Badge tone="success">{tr('settings.thisDevice')}</Badge>}
                <div className="muted">{platformLabel(d.platform)}{d.appVersion ? ` · v${d.appVersion}` : ''} {tr('web.settings.activeWhen', { when: relativeTime(d.lastSeenAt) })}</div>
              </div>
              {!d.current && <button className="btn btn-ghost btn-sm" onClick={() => revoke(d)}>{tr('settings.signOut')}</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TraktCard() {
  const toast = useToast();
  const confirm = useConfirm();
  const status = useAsync(() => api.trakt.status(), []);
  const [code, setCode] = useState<TraktDeviceCode | null>(null);
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const st = status.data;

  // Poll while a device code is waiting for approval.
  useEffect(() => {
    if (!code) return;
    const expiresAt = new Date(code.expiresAt).getTime();
    const every = Math.max(5, code.intervalSeconds || 5) * 1000;
    let stopped = false;
    const t = window.setInterval(async () => {
      if (Date.now() >= expiresAt) {
        window.clearInterval(t);
        setCode(null);
        setExpired(true);
        return;
      }
      try {
        const s = await api.trakt.status();
        if (stopped) return;
        if (s.connected) {
          window.clearInterval(t);
          setCode(null);
          status.setData(s);
          toast.success(s.username ? tr('settings.connectedToAs', { service: 'Trakt', name: s.username }) : tr('settings.connectedTo', { service: 'Trakt' }));
        }
      } catch {
        /* keep polling */
      }
    }, every);
    return () => {
      stopped = true;
      window.clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  const connect = async () => {
    setBusy(true);
    setExpired(false);
    try {
      setCode(await api.trakt.connect());
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  const setScrobble = async (scrobble: boolean) => {
    if (!st) return;
    status.setData({ ...st, scrobble });
    try {
      status.setData(await api.trakt.update({ scrobble }));
    } catch (e) {
      status.setData(st);
      toast.error(e);
    }
  };
  const disconnect = async () => {
    if (!(await confirm({ get title() { return tr('settings.disconnectTrakt'); }, get message() { return tr('settings.vibeWillStopScrobbling'); }, get confirmLabel() { return tr('settings.disconnect'); }, danger: true }))) return;
    setBusy(true);
    try {
      status.setData(await api.trakt.disconnect());
      toast.success(tr('settings.traktDisconnected'));
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="settings-card service-card">
      <div className="service-head">
        <span className="service-logo trakt-logo" aria-hidden="true">t</span>
        <div className="service-title">
          <h2>Trakt</h2>
          <p className="muted">{tr('settings.keepYourWatchHistory')}</p>
        </div>
        {st?.connected && <Badge tone="success"><Icon name="check" size={12} /> {tr('nav.connected')}</Badge>}
      </div>
      {status.loading && !st ? <Skeleton h={60} /> : status.error ? (
        <p className="form-error">{status.error} <button className="btn btn-ghost btn-sm" onClick={status.reload}>{tr('settings.retry')}</button></p>
      ) : !st ? null : !st.available ? (
        <div className="service-note"><Icon name="info" size={18} /> <span>{tr('settings.askYourServerAdmin')}</span></div>
      ) : st.connected ? (
        <>
          <p>{tr('settings.signedInAs')} <strong>{st.username ?? tr('settings.yourAccount', { service: 'Trakt' })}</strong>.</p>
          <Switch checked={st.scrobble} onChange={setScrobble} label={tr('settings.scrobbleWhatIWatch')} hint={tr('settings.startingPausingAndFinishing')} />
          <Switch checked={!!st.push} onChange={(push) => void api.trakt.update({ push }).then(status.setData).catch((e) => toast.error(e))} label={tr('settings.sendMyListAnd')} hint={tr('settings.addingToOrRemoving')} />
          <PullSync
            on={!!st.pull} lastAt={st.lastPullAt ?? null} last={st.lastPull ?? null} service="Trakt"
            onToggle={async (pull) => status.setData(await api.trakt.update({ pull }))}
            onSync={async () => { const r = await api.trakt.sync(); status.setData(await api.trakt.status()); return r; }}
          />
          <div className="form-actions">
            <button className="btn btn-ghost" onClick={disconnect} disabled={busy}>{busy ? <Spinner size={16} /> : <Icon name="logout" size={16} />} {tr('settings.disconnect')}</button>
          </div>
        </>
      ) : code ? (
        <div className="device-code">
          <p>{tr('settings.goTo')} <a href={code.verificationUrl} target="_blank" rel="noreferrer" className="link-strong">{code.verificationUrl.replace(/^https?:\/\//, '')} <Icon name="external" size={14} /></a> {tr('settings.onAnyDeviceAnd')}</p>
          <div className="device-code-value" aria-live="polite">
            {code.userCode}
            <button className="btn-icon" onClick={() => { void navigator.clipboard?.writeText(code.userCode); toast.success(tr('player.codeCopied')); }} aria-label={tr('player.copyCode')}><Icon name="copy" size={18} /></button>
          </div>
          <p className="muted device-code-wait"><Spinner size={14} /> {tr('settings.waitingForYouTo')}</p>
          <div className="form-actions"><button className="btn btn-ghost" onClick={() => setCode(null)}>{tr('player.cancel')}</button></div>
        </div>
      ) : (
        <>
          {expired && <p className="form-error">{tr('settings.thatCodeExpiredBefore')}</p>}
          <div className="form-actions">
            <button className="btn btn-primary" onClick={connect} disabled={busy}>{busy ? <Spinner size={16} /> : <Icon name="link" size={16} />} {tr('settings.connectTrakt')}</button>
          </div>
        </>
      )}
    </div>
  );
}

/** "Bring my watches in from <service>": the pull switch, Sync now and what the last sync changed. */
function PullSync({ on, lastAt, last, service, onToggle, onSync }: {
  on: boolean; lastAt: string | null; last: TrackingSyncResult | null; service: string;
  onToggle: (on: boolean) => Promise<void>; onSync: () => Promise<TrackingSyncResult>;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const sync = async () => {
    setBusy(true);
    try {
      const r = await onSync();
      toast.success(tr('settings.syncedFrom', { service, watched: r.watched, resumed: r.resumed, watchlist: r.watchlist, rated: r.rated }));
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="pull-sync">
      <Switch checked={on} onChange={(v) => void onToggle(v).catch((e) => toast.error(e))} label={tr('settings.bringHistoryIn', { service })}
        hint={tr('settings.bringHistoryHint')} />
      <div className="row gap-sm">
        <button className="btn btn-ghost btn-sm" onClick={() => void sync()} disabled={busy}>{busy ? <Spinner size={14} /> : <Icon name="refresh" size={14} />} {tr('settings.syncNow')}</button>
        {lastAt && <span className="muted small">{tr('settings.lastSync', { when: relativeTime(lastAt) })}{last ? ` · ${tr('settings.notInLibraries', { count: last.notInLibrary })}` : ''}</span>}
      </div>
    </div>
  );
}

function SimklCard() {
  const toast = useToast();
  const confirm = useConfirm();
  const status = useAsync(() => api.simkl.status(), []);
  const [pin, setPin] = useState<SimklPin | null>(null);
  const [busy, setBusy] = useState(false);
  const st = status.data;
  useEffect(() => {
    if (!pin) return;
    const t = window.setInterval(async () => {
      if (Date.now() >= new Date(pin.expiresAt).getTime()) {
        setPin(null);
        return;
      }
      const s = await api.simkl.status().catch(() => null);
      if (s?.connected) {
        setPin(null);
        status.setData(s);
        toast.success(tr('settings.connectedToSimkl'));
      }
    }, Math.max(5, pin.intervalSeconds) * 1000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin]);
  if (!st?.available) return null;
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="settings-card service-card">
      <div className="service-head">
        <span className="service-logo simkl-logo" aria-hidden="true">S</span>
        <div className="service-title">
          <h2>SIMKL</h2>
          <p className="muted">{tr('settings.trackMoviesShowsAnd')}</p>
        </div>
        {st.connected && <Badge tone="success"><Icon name="check" size={12} /> {tr('nav.connected')}</Badge>}
      </div>
      {st.connected ? (
        <>
          <Switch checked={st.push} onChange={(push) => void run(async () => status.setData(await api.simkl.update({ push })))} label={tr('settings.sendWhatIWatch')} hint={tr('settings.finishedTitlesGoTo')} />
          <PullSync on={st.pull} lastAt={st.lastPullAt} last={st.lastPull} service="SIMKL"
            onToggle={async (pull) => status.setData(await api.simkl.update({ pull }))}
            onSync={async () => { const r = await api.simkl.sync(); status.setData(await api.simkl.status()); return r; }} />
          <div className="form-actions">
            <button className="btn btn-ghost" disabled={busy} onClick={async () => {
              if (await confirm({ get title() { return tr('settings.disconnectSimkl'); }, get message() { return tr('settings.vibeWillStopSyncing'); }, get confirmLabel() { return tr('settings.disconnect'); }, danger: true })) void run(async () => status.setData(await api.simkl.disconnect()));
            }}><Icon name="logout" size={16} /> {tr('settings.disconnect')}</button>
          </div>
        </>
      ) : pin ? (
        <div className="device-code">
          <p>{tr('settings.goTo')} <a href={pin.verificationUrl} target="_blank" rel="noreferrer" className="link-strong">{pin.verificationUrl.replace(/^https?:\/\//, '')} <Icon name="external" size={14} /></a> {tr('settings.andEnter')}</p>
          <div className="device-code-value" aria-live="polite">{pin.userCode}</div>
          <p className="muted device-code-wait"><Spinner size={14} /> {tr('settings.waitingForYouTo2')}</p>
          <div className="form-actions"><button className="btn btn-ghost" onClick={() => { setPin(null); void api.simkl.cancelConnect().catch(() => undefined); }}>{tr('player.cancel')}</button></div>
        </div>
      ) : (
        <div className="form-actions">
          <button className="btn btn-primary" disabled={busy} onClick={() => void run(async () => setPin(await api.simkl.connect()))}><Icon name="link" size={16} /> {tr('settings.connectSimkl')}</button>
        </div>
      )}
    </div>
  );
}

function LastfmCard() {
  const toast = useToast();
  const confirm = useConfirm();
  const status = useAsync(() => api.lastfm.status(), []);
  const [waiting, setWaiting] = useState(false);
  const [busy, setBusy] = useState(false);
  const st = status.data;

  // After opening Last.fm's approval page, poll until the connection completes (gives up after 10 minutes).
  useEffect(() => {
    if (!waiting) return;
    const started = Date.now();
    let stopped = false;
    const t = window.setInterval(async () => {
      if (Date.now() - started > 10 * 60_000) {
        window.clearInterval(t);
        setWaiting(false);
        return;
      }
      try {
        const s = await api.lastfm.status();
        if (stopped) return;
        if (s.connected) {
          window.clearInterval(t);
          setWaiting(false);
          status.setData(s);
          toast.success(s.username ? tr('settings.connectedToAs', { service: 'Last.fm', name: s.username }) : tr('settings.connectedTo', { service: 'Last.fm' }));
        }
      } catch {
        /* keep polling */
      }
    }, 3000);
    return () => {
      stopped = true;
      window.clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting]);

  const connect = async () => {
    // Open the tab synchronously so pop-up blockers allow it, then point it at Last.fm.
    const tab = window.open('about:blank', '_blank');
    if (tab) tab.opener = null;
    setBusy(true);
    try {
      const { authUrl } = await api.lastfm.connect();
      const safe = safeExternalUrl(authUrl);
      if (!safe) throw new Error('Invalid authorization URL');
      if (tab) tab.location.href = safe;
      else window.open(safe, '_blank', 'noopener,noreferrer');
      setWaiting(true);
    } catch (e) {
      tab?.close();
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  const setScrobble = async (scrobble: boolean) => {
    if (!st) return;
    status.setData({ ...st, scrobble });
    try {
      status.setData(await api.lastfm.update({ scrobble }));
    } catch (e) {
      status.setData(st);
      toast.error(e);
    }
  };
  const disconnect = async () => {
    if (!(await confirm({ get title() { return tr('settings.disconnectLastFm'); }, get message() { return tr('settings.vibeWillStopScrobbling2'); }, get confirmLabel() { return tr('settings.disconnect'); }, danger: true }))) return;
    setBusy(true);
    try {
      status.setData(await api.lastfm.disconnect());
      toast.success(tr('settings.lastFmDisconnected'));
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="settings-card service-card">
      <div className="service-head">
        <span className="service-logo lastfm-logo" aria-hidden="true">fm</span>
        <div className="service-title">
          <h2>Last.fm</h2>
          <p className="muted">{tr('settings.scrobbleTheMusicYou')}</p>
        </div>
        {st?.connected && <Badge tone="success"><Icon name="check" size={12} /> {tr('nav.connected')}</Badge>}
      </div>
      {status.loading && !st ? <Skeleton h={60} /> : status.error ? (
        <p className="form-error">{status.error} <button className="btn btn-ghost btn-sm" onClick={status.reload}>{tr('settings.retry')}</button></p>
      ) : !st ? null : !st.available ? (
        <div className="service-note"><Icon name="info" size={18} /> <span>{tr('settings.askYourServerAdmin2')}</span></div>
      ) : st.connected ? (
        <>
          <p>{tr('settings.signedInAs')} <strong>{st.username ?? tr('settings.yourAccount', { service: 'Last.fm' })}</strong>.</p>
          <Switch checked={st.scrobble} onChange={setScrobble} label={tr('settings.scrobbleMusicIPlay')} hint={tr('settings.tracksShowAsNow')} />
          <div className="form-actions">
            <button className="btn btn-ghost" onClick={disconnect} disabled={busy}>{busy ? <Spinner size={16} /> : <Icon name="logout" size={16} />} {tr('settings.disconnect')}</button>
          </div>
        </>
      ) : waiting ? (
        <div className="device-code">
          <p>{tr('settings.approveVibeInThe')}</p>
          <p className="muted device-code-wait" aria-live="polite"><Spinner size={14} /> {tr('settings.waitingForLastFm')}</p>
          <div className="form-actions">
            <button className="btn btn-ghost" onClick={() => setWaiting(false)}>{tr('player.cancel')}</button>
            <button className="btn" onClick={connect} disabled={busy}><Icon name="external" size={16} /> {tr('settings.openLastFmAgain')}</button>
          </div>
        </div>
      ) : (
        <div className="form-actions">
          <button className="btn btn-primary" onClick={connect} disabled={busy}>{busy ? <Spinner size={16} /> : <Icon name="link" size={16} />} {tr('settings.connectLastFm')}</button>
        </div>
      )}
    </div>
  );
}

function Services() {
  const { user } = useApp();
  return (
    <>
      <TraktCard />
      <SimklCard />
      <HistoryImportCard />
      {!user?.isKids && (
        <Link to="/playlists/import" className="settings-card wrapped-promo">
          <span className="wrapped-promo-icon"><Icon name="playlist" size={22} /></span>
          <div>
            <h2>{tr('web.playlistImport.title')}</h2>
            <p className="muted">{tr('web.playlistImport.settingsCard')}</p>
          </div>
          <Icon name="chevronRight" size={20} />
        </Link>
      )}
      <LastfmCard />
      <ListenBrainzCard />
      <Link to="/wrapped" className="settings-card wrapped-promo">
        <span className="wrapped-promo-icon"><Icon name="sparkles" size={22} /></span>
        <div>
          <h2>{tr('settings.yourYearInReview')}</h2>
          <p className="muted">{tr('settings.hoursWatchedTopShows')}</p>
        </div>
        <Icon name="chevronRight" size={20} />
      </Link>
    </>
  );
}

/** Settings → Notifications: one switch per topic (requests only when the server takes them). */
function NotificationSettings() {
  const { prefs, save } = usePrefs();
  const { features } = useApp();
  const cur = { ...DEFAULT_NOTIFICATION_PREFS, ...prefs.notifications };
  const topics = NOTIFICATION_TOPICS.filter((k) => k !== 'requests' || features.requests);
  return (
    <div className="settings-card">
      <h2>{tr('settings.notifications')}</h2>
      <p className="muted">{tr('settings.notifications.intro')}</p>
      <div className="switch-group">
        {topics.map((k: NotificationTopic) => (
          <Switch key={k} checked={cur[k]} onChange={(v) => save({ notifications: { ...prefs.notifications, [k]: v } })}
            label={tr(`settings.notifications.${k}` as MessageKey)} hint={tr(`settings.notifications.${k}.hint` as MessageKey)} />
        ))}
      </div>
    </div>
  );
}

function LinkTab() {
  return (
    <div className="settings-card">
      <h2>{tr('settings.linkADevice')} <HelpLink slug="apps-and-devices" label={tr('settings.signingInWithA')} /></h2>
      <LinkDeviceForm />
    </div>
  );
}

interface Section { to: string; label: string; icon: IconName; keywords: string; title?: string; subtitle?: string }

export default function SettingsPage() {
  const { features, user, branding } = useApp();
  const { pathname } = useLocation();
  // Profile sessions have no password, 2FA or API keys of their own (account security is the owner's).
  const profileSession = !!user?.parentUserId;
  const account: Section[] = [
    { to: 'profile', get label() { return tr('settings.profile'); }, icon: 'user', keywords: 'name display picture avatar photo', get subtitle() { return tr('settings.yourNameAndPicture'); } },
    { to: 'profiles', get label() { return tr('settings.profiles'); }, icon: 'users', keywords: 'kids family household pin parental who watching', get subtitle() { return tr('settings.everyoneWhoWatchesOn'); } },
    ...(profileSession ? [] : [{ to: 'security', get label() { return tr('settings.security'); }, icon: 'lock' as IconName, keywords: 'password pin two factor 2fa totp api keys subsonic token delete account', get subtitle() { return tr('settings.passwordProfilePinTwo'); } }]),
    { to: 'devices', get label() { return tr('settings.devices'); }, icon: 'device', keywords: 'signed in sessions sign out phone tv browser', get title() { return tr('settings.signedInDevices'); }, get subtitle() { return tr('settings.everywhereYoureSignedIn'); } },
    ...(features.linkCodes && !profileSession ? [{ to: 'link', get label() { return tr('settings.linkADevice'); }, icon: 'link' as IconName, keywords: 'code tv sign in pair', get subtitle() { return tr('settings.signInOnA'); } }] : []),
  ];
  const prefsGroup: Section[] = [
    { to: 'display', get label() { return tr('settings.display'); }, icon: 'monitor', keywords: 'language interface romanian theme dark light mode density compact comfortable trailer previews autoplay motion effects lite poster badges ratings imdb rotten tomatoes 4k hdr quality', get subtitle() { return tr('settings.themeModeDensityPreviews'); } },
    { to: 'appearance', get label() { return tr('settings.themes'); }, icon: 'palette', keywords: 'appearance colours colors look theme', get subtitle() { return tr('settings.pickHowLooks', { server: branding.serverName }); } },
    { to: 'playback', get label() { return tr('player.stat.playback'); }, icon: 'play', keywords: 'quality bitrate audio subtitles language captions autoplay next skip intro music crossfade replaygain lyrics karaoke visualiser night mode dialogue device codecs radio host dj your dj voice commentary play rules', get subtitle() { return tr('settings.qualityLanguagesSubtitlesAudio'); } },
    { to: 'notifications', get label() { return tr('settings.notifications'); }, icon: 'bell', keywords: 'notifications alerts bell new movies series shows episodes music albums audiobooks books requests issues problems', get subtitle() { return tr('settings.notifications.subtitle'); } },
    ...(features.downloads && (user?.allowDownloads || user?.isAdmin) ? [{ to: 'downloads', get label() { return tr('settings.downloads'); }, icon: 'download' as IconName, keywords: 'offline sync auto download rules', get subtitle() { return tr('settings.keepTitlesOnYour'); } }] : []),
  ];
  const connected: Section[] = [
    { to: 'services', get label() { return tr('settings.connectedServices'); }, icon: 'globe', keywords: 'trakt last.fm lastfm listenbrainz scrobble', get subtitle() { return tr('settings.scrobbleAndSyncWith'); } },
    { to: '/wrapped', get label() { return tr('settings.yourYear'); }, icon: 'sparkles', keywords: 'wrapped review stats' },
  ];
  const abs = (x: Section) => ({ ...x, to: x.to.startsWith('/') ? x.to : `/settings/${x.to}` });
  const groups: SectionNavGroup[] = [
    { get label() { return tr('settings.account'); }, items: account.map(abs) },
    { get label() { return tr('settings.preferences'); }, items: prefsGroup.map(abs) },
    { get label() { return tr('nav.connected'); }, items: connected.map(abs) },
  ];
  const all = [...account, ...prefsGroup, ...connected];
  const seg = pathname.replace(/^\/settings\/?/, '').split('/')[0];
  const current = all.find((x) => x.to === seg);
  return (
    <div className="page settings-page">
      <div className="twopane">
        <SectionNav
          title={tr('nav.settings')}
          icon="settings"
          label={tr('settings.settingsSections')}
          groups={groups}
          footer={user?.isAdmin ? (
            <>
              <span>{tr('settings.serverWideSettingsFor')}</span>
              <Link to="/admin"><Icon name="shield" size={16} /> {tr('settings.serverAdministration')} <Icon name="chevronRight" size={14} /></Link>
            </>
          ) : undefined}
        />
        <div className="settings-content twopane-content">
          {current && (
            <header className="pane-head">
              <div>
                <h1>{current.title ?? current.label}</h1>
                {current.subtitle && <p>{current.subtitle}</p>}
              </div>
            </header>
          )}
          <Routes>
            <Route index element={<Navigate to="profile" replace />} />
            <Route path="profile" element={<Profile />} />
            <Route path="profiles" element={<ProfilesSettings />} />
            <Route path="security" element={<Security />} />
            <Route path="display" element={<Display />} />
            <Route path="appearance" element={<Appearance />} />
            <Route path="browsing" element={<Navigate to="/settings/display" replace />} />
            <Route path="playback" element={<><Playback /><SubtitleSettings /><AudioSettingsCard /><MusicSettings /><RadioHostSettings /><YourDjSettings /><DeviceCapabilitiesCard /></>} />
            <Route path="notifications" element={<NotificationSettings />} />
            <Route path="devices" element={<Devices />} />
            <Route path="downloads" element={<DownloadRulesSettings />} />
            <Route path="services" element={<Services />} />
            <Route path="link" element={<LinkTab />} />
          </Routes>
          {user?.isAdmin && current?.to === 'profile' && (
            <div className="settings-admin-card">
              <Icon name="shield" size={20} />
              <div><strong>{tr('settings.lookingForServerSettings')}</strong> {tr('settings.librariesUsersTranscodingAnd')}</div>
              <Link className="btn btn-sm" to="/admin">{tr('settings.openAdmin')}</Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
