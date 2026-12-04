import { createAudioPlayer } from 'expo-audio';
import type { MediaMaxClient } from '@/api/client';

/**
 * Play a short server audio sample (an AI voice test line: /api/v1/dj/voice/…) once. The player is released when the
 * clip ends, or after a minute at the latest.
 */
export function playSample(api: MediaMaxClient, path: string): void {
  const player = createAudioPlayer({ uri: api.withAuthQuery(path) });
  let done = false;
  const release = () => {
    if (done) return;
    done = true;
    try {
      sub.remove();
      player.remove();
    } catch {
      /* already gone */
    }
  };
  const sub = player.addListener('playbackStatusUpdate', (s) => {
    if (s.didJustFinish) release();
  });
  setTimeout(release, 60000);
  player.play();
}
