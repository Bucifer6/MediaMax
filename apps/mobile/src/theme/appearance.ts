/**
 * "Match system" appearance (per device): with no theme picked, show the server's light or dark theme to match the
 * device setting. On by default for new installs; installs that existed before keep the server default until the
 * user chooses it in Settings → Theme. An explicitly picked theme always wins.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useMemo, useState } from 'react';
import { useColorScheme } from 'react-native';
import type { Branding, Theme } from '@/api/types';
import { resolveTheme } from './defaults';
import { effectiveThemeId, initialMatchSystem } from './systemTheme';

const KEY = 'mediamax.appearance.matchSystem';
/** Present once the app has connected to a server: an install from before this setting existed. */
const EXISTING_INSTALL_KEY = 'mediamax.servers';

let matchSystem: boolean | null = null;
const listeners = new Set<(v: boolean) => void>();
let loading: Promise<void> | null = null;

function load(): Promise<void> {
  if (!loading) {
    loading = (async () => {
      try {
        const raw = await AsyncStorage.getItem(KEY);
        if (raw === 'true' || raw === 'false') matchSystem = raw === 'true';
        else {
          const existing = (await AsyncStorage.getItem(EXISTING_INSTALL_KEY)) != null;
          matchSystem = initialMatchSystem(existing);
          await AsyncStorage.setItem(KEY, String(matchSystem));
        }
      } catch {
        matchSystem = false;
      }
      listeners.forEach((l) => l(matchSystem!));
    })();
  }
  return loading;
}

export function setMatchSystem(v: boolean) {
  matchSystem = v;
  listeners.forEach((l) => l(v));
  void AsyncStorage.setItem(KEY, String(v)).catch(() => undefined);
}

/** Whether this device follows the system light/dark setting (false until loaded). */
export function useMatchSystem(): boolean {
  const [v, setV] = useState(matchSystem ?? false);
  useEffect(() => {
    listeners.add(setV);
    if (matchSystem === null) void load();
    else setV(matchSystem);
    return () => {
      listeners.delete(setV);
    };
  }, []);
  return v;
}

/** The theme to render: the user's pick, else (with "Match system") the theme matching the device, else the default. */
export function useResolvedTheme(branding: Branding | null, userThemeId: string | null | undefined): Theme {
  const match = useMatchSystem();
  const scheme = useColorScheme();
  const id = effectiveThemeId(branding, userThemeId, match, scheme === 'light' || scheme === 'dark' ? scheme : null);
  return useMemo(() => resolveTheme(branding, id), [branding, id]);
}
