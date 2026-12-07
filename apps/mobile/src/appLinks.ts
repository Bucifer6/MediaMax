import Constants from 'expo-constants';
import { Alert, Linking } from 'react-native';

/**
 * The app's own privacy policy and support pages (not the media server's): set per brand in app.config.ts
 * (`privacyUrl` / `supportUrl`). The stock Vibe app links to vibems.uk; a white-label build without its own has none.
 */
const extra = (Constants.expoConfig?.extra ?? {}) as { privacyUrl?: string | null; supportUrl?: string | null };
export const PRIVACY_URL = extra.privacyUrl || null;
export const SUPPORT_URL = extra.supportUrl || null;

/** Open a page in the browser; if that fails, show the address so it can still be typed in. */
export function openAppLink(title: string, url: string | null) {
  if (!url) return;
  void Linking.openURL(url).catch(() => Alert.alert(title, url));
}
