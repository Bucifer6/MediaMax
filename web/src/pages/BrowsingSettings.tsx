import type { UserPreferences } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useApp } from '../state/app';
import { useToast } from '../state/toast';
import { Switch } from '../components/ui';
import { t as tr } from '../i18n';

/**
 * Trailer previews (home banner and poster hover). Off unless the viewer turns them on: autoplaying video is opt-in
 * (research: no autoplay by default), and always off when the device asks for reduced motion.
 */
export function PreviewSetting() {
  const { user } = useApp();
  const save = useSavePrefs();
  if (!user) return null;
  return (
    <Switch
      checked={user.preferences.autoplayPreviews === true}
      onChange={(v) => void save({ autoplayPreviews: v })}
      label={tr('settings.browsing.playTrailerPreviews')}
      hint={tr('settings.browsing.playTrailersSilentlyIn')}
    />
  );
}

/** Theme songs and backdrop videos on movie and show pages (from the title's folder). On unless turned off. */
export function ThemeMediaSettings() {
  const { user } = useApp();
  const save = useSavePrefs();
  if (!user) return null;
  return (
    <>
      <Switch
        checked={user.preferences.themeSongs !== false}
        onChange={(v) => void save({ themeSongs: v })}
        label={tr('settings.browsing.playThemeSongs')}
        hint={tr('settings.browsing.playThemeSongsHint')}
      />
      <Switch
        checked={user.preferences.themeVideos !== false}
        onChange={(v) => void save({ themeVideos: v })}
        label={tr('settings.browsing.playBackdropVideos')}
        hint={tr('settings.browsing.playBackdropVideosHint')}
      />
    </>
  );
}

function useSavePrefs() {
  const { user, setUser } = useApp();
  const toast = useToast();
  return async (patch: Partial<UserPreferences>) => {
    if (!user) return;
    setUser({ ...user, preferences: { ...user.preferences, ...patch } });
    try {
      setUser(await api.auth.updateMe({ preferences: patch }));
    } catch (e) {
      setUser(user);
      toast.error(e);
    }
  };
}

/** Settings → Browsing (now part of Display): home-screen discovery preferences. */
export function BrowsingSettings() {
  return (
    <div className="settings-card">
      <h2>{tr('settings.browsing.browsing')}</h2>
      <div className="switch-group">
        <PreviewSetting />
        <ThemeMediaSettings />
      </div>
    </div>
  );
}
