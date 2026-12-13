/**
 * A video taking over the sound: the music player and a DJ mode mix are paused when a video screen opens (and again
 * when `source` changes, e.g. a live channel change), so no two soundtracks play at once. DJ mode plays on its own
 * decks (src/state/dj.tsx), so pausing the music player alone would leave a mix playing under the film.
 *
 * A component rather than a hook: a loaded DJ mix, even a paused one, publishes its state four times a second, and
 * only this leaf re-renders for it, not the player screen around it. Renders nothing.
 */
import { useEffect, useRef } from 'react';
import { useDj } from '@/state/dj';
import { useMusicRef } from '@/state/music';

export function TakeOverAudio({ source }: { /** Take over again when this changes. */ source?: unknown }) {
  const musicRef = useMusicRef();
  const dj = useDj();
  const djRef = useRef(dj);
  djRef.current = dj;
  useEffect(() => {
    musicRef.current.pause();
    // A no-op unless a mix is loading or playing. Paused, not stopped: the mini player resumes it after the film.
    djRef.current.pause();
  }, [musicRef, source]);
  return null;
}
