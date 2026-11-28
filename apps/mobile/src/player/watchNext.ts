/**
 * Android TV / Google TV: keep the home screen's "Play Next" row in step with Vibe's Continue watching and Next up
 * rows (MediaMaxMedia.syncWatchNext). Each entry opens the player by deep link. Artwork URLs are Vibe's public image
 * URLs, so no sign-in token is ever stored outside the app.
 */
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import type { HomeRow } from '@/api/types';
import { MediaMaxMedia } from '../../modules/mediamax-media';
import { watchNextEntries } from './watchNextEntries';

const scheme = (): string => {
  const s = Constants.expoConfig?.scheme;
  return (Array.isArray(s) ? s[0] : s) || 'kinora';
};

/** Signed out / another profile: take this profile's entries off the home screen. */
export function clearWatchNext() {
  if (Platform.OS !== 'android' || !Platform.isTV || !MediaMaxMedia?.syncWatchNext) return;
  void Promise.resolve(MediaMaxMedia.syncWatchNext([])).catch(() => undefined);
}

export function syncWatchNext(rows: HomeRow[], baseUrl: string) {
  if (Platform.OS !== 'android' || !Platform.isTV || !MediaMaxMedia?.syncWatchNext) return;
  void Promise.resolve(MediaMaxMedia.syncWatchNext(watchNextEntries(rows, baseUrl, scheme()))).catch(() => undefined);
}
