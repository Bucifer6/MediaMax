/**
 * Plays a movie's or show's theme song while its page is on screen on a TV (see themePlan.ts): fades in, fades out
 * when the page is covered (the player, another title) or closed, and never over music. The audio player is created
 * per song and removed when it stops.
 */
import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import { useIsFocused } from 'expo-router';
import { useEffect, useMemo } from 'react';
import type { Item } from '@/api/types';
import { useDjSounding } from '@/state/dj';
import { useMusic } from '@/state/music';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { fadeVolume, THEME_FADE_MS, THEME_VOLUME, themeSongIndex } from './themePlan';

const STEP_MS = 50;

function fade(p: AudioPlayer, to: number, done?: () => void): () => void {
  const from = p.volume;
  let ms = 0;
  const timer = setInterval(() => {
    ms += STEP_MS;
    try {
      p.volume = fadeVolume(from, to, ms);
    } catch {
      /* removed */
    }
    if (ms >= THEME_FADE_MS) {
      clearInterval(timer);
      done?.();
    }
  }, STEP_MS);
  return () => clearInterval(timer);
}

export function useThemeSong(item: Item | null | undefined) {
  const t = useTheme();
  const { api, user } = useSession();
  const music = useMusic();
  const djSounding = useDjSounding();
  const screenFocused = useIsFocused();
  const random = useMemo(() => Math.random(), [item?.id]);
  const n = themeSongIndex({
    isTV: t.isTV, themeSongs: user?.preferences.themeSongs, item, screenFocused,
    musicPlaying: (!!music.current && music.playing) || djSounding, random,
  });
  const id = item?.id;
  useEffect(() => {
    if (n == null || !id || !api) return;
    let player: AudioPlayer | null = null;
    let stopFade = () => {};
    try {
      const path = `/api/v1/items/${encodeURIComponent(id)}/theme/song/${n}`;
      // The sign-in header too: the address's media token can be one the server stopped accepting (a restart).
      player = createAudioPlayer({ uri: api.withAuthQuery(path), headers: api.headersFor(path) });
      player.volume = 0;
      player.play();
      stopFade = fade(player, THEME_VOLUME);
    } catch {
      return;
    }
    const p = player;
    return () => {
      stopFade();
      // Fade out rather than cut off, then let the player go.
      fade(p, 0, () => {
        try {
          p.pause();
          p.remove();
        } catch {
          /* already gone */
        }
      });
    };
  }, [n, id, api]);
}
