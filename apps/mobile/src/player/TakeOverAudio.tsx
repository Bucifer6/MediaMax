/**
 * A video taking over the sound: the music player is paused when a video screen opens (and again when `source`
 * changes, e.g. a live channel change), so no two soundtracks play at once. Renders nothing.
 */
import { useEffect } from 'react';
import { useMusicRef } from '@/state/music';

export function TakeOverAudio({ source }: { /** Take over again when this changes. */ source?: unknown }) {
  const musicRef = useMusicRef();
  useEffect(() => {
    musicRef.current.pause();
  }, [musicRef, source]);
  return null;
}
