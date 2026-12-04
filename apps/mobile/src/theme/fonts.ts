/**
 * The bundled Vibe typefaces (Outfit display, Figtree body; static TTFs from Google Fonts, SIL Open Font License 1.1:
 * assets/fonts/OFL-*.txt). Loaded once at start-up; until they are ready text draws in the system font.
 */
import * as Font from 'expo-font';
import { useEffect, useState } from 'react';

const FILES: Record<string, number> = {
  Figtree_400Regular: require('../../assets/fonts/Figtree_400Regular.ttf'),
  Figtree_400Regular_Italic: require('../../assets/fonts/Figtree_400Regular_Italic.ttf'),
  Figtree_500Medium: require('../../assets/fonts/Figtree_500Medium.ttf'),
  Figtree_600SemiBold: require('../../assets/fonts/Figtree_600SemiBold.ttf'),
  Figtree_700Bold: require('../../assets/fonts/Figtree_700Bold.ttf'),
  Figtree_700Bold_Italic: require('../../assets/fonts/Figtree_700Bold_Italic.ttf'),
  Figtree_800ExtraBold: require('../../assets/fonts/Figtree_800ExtraBold.ttf'),
  Figtree_900Black: require('../../assets/fonts/Figtree_900Black.ttf'),
  Outfit_500Medium: require('../../assets/fonts/Outfit_500Medium.ttf'),
  Outfit_600SemiBold: require('../../assets/fonts/Outfit_600SemiBold.ttf'),
  Outfit_700Bold: require('../../assets/fonts/Outfit_700Bold.ttf'),
  Outfit_800ExtraBold: require('../../assets/fonts/Outfit_800ExtraBold.ttf'),
};

let ready = Object.keys(FILES).every((k) => Font.isLoaded(k));
let loading: Promise<void> | null = null;
const listeners = new Set<(v: boolean) => void>();

function load(): Promise<void> {
  if (!loading) {
    loading = Font.loadAsync(FILES)
      .then(() => {
        ready = true;
      })
      .catch(() => {
        // A font that fails to load leaves the system font in place (ready stays false).
      })
      .finally(() => listeners.forEach((l) => l(ready)));
  }
  return loading;
}

/** True once the bundled faces can be used. */
export function useVibeFonts(): boolean {
  const [v, setV] = useState(ready);
  useEffect(() => {
    if (ready) return setV(true);
    listeners.add(setV);
    void load();
    return () => {
      listeners.delete(setV);
    };
  }, []);
  return v;
}
