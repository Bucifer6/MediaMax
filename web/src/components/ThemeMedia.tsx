import { useEffect, useRef, useState } from 'react';
import type { Item } from '@mediamax/shared';
import { API_BASE, withToken } from '../api/client';
import { useApp } from '../state/app';
import { useMusic } from '../player/music';
import { useMediaQuery } from './Preview';

/**
 * Theme media on a movie's or show's page, from its folder (Emby/Jellyfin/Kodi layout): a theme song (theme.mp3,
 * theme-music/) fades in under the page, and a backdrop video (backdrops/) plays silently over the backdrop image.
 * Each has a switch in Settings → Display; both are on unless turned off. Nothing plays while music is playing, and
 * backdrop videos stay off when the device asks for reduced motion.
 */

const THEME_VOLUME = 0.5;
const FADE_MS = 1500;

const themeUrl = (item: Item, kind: 'song' | 'video', n: number) => withToken(`${API_BASE}/items/${encodeURIComponent(item.id)}/theme/${kind}/${n}`);
const pick = (count: number) => Math.floor(Math.random() * count);

export function useThemePrefs() {
  const { user } = useApp();
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  return {
    songs: user?.preferences.themeSongs !== false,
    videos: user?.preferences.themeVideos !== false && !reduced,
  };
}

/** Volume from `from` to `to` over FADE_MS; returns a cancel function. */
function fade(a: HTMLAudioElement, to: number, done?: () => void): () => void {
  const from = a.volume;
  const start = performance.now();
  let raf = 0;
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / FADE_MS);
    a.volume = Math.max(0, Math.min(1, from + (to - from) * t));
    if (t < 1) raf = requestAnimationFrame(step);
    else done?.();
  };
  raf = requestAnimationFrame(step);
  return () => cancelAnimationFrame(raf);
}

/** Play one of the item's theme songs while the page is open (and `active`), fading in and out. */
export function useThemeSong(item: Item | null | undefined, active: boolean) {
  const { songs } = useThemePrefs();
  const music = useMusic();
  const musicOn = !!music.current && music.playing;
  const count = item?.themes?.songs ?? 0;
  const id = item?.id;
  useEffect(() => {
    if (!item || !count || !songs || !active || musicOn) return;
    const a = new Audio(themeUrl(item, 'song', pick(count)));
    a.volume = 0;
    let cancel = () => {};
    let stopped = false;
    a.play().then(() => {
      if (!stopped) cancel = fade(a, THEME_VOLUME);
    }).catch(() => undefined); // autoplay refused (no interaction yet): stay silent
    return () => {
      stopped = true;
      cancel();
      // Fade out rather than cut off; the element is dropped when it ends.
      if (!a.paused) fade(a, 0, () => a.pause());
      else a.pause();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, count, songs, active, musicOn]);
}

/** A silent backdrop video over the backdrop image, shown once it is actually playing. */
export function ThemeVideo({ item, active }: { item: Item; active: boolean }) {
  const { videos } = useThemePrefs();
  const count = item.themes?.videos ?? 0;
  const [n] = useState(() => pick(Math.max(1, count)));
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (active) void v.play().catch(() => undefined);
    else v.pause();
  }, [active]);
  if (!count || !videos || failed) return null;
  return (
    <video
      ref={ref}
      className={`tp-theme-video ${playing && active ? 'on' : ''}`}
      src={themeUrl(item, 'video', Math.min(n, count - 1))}
      muted
      loop
      playsInline
      autoPlay
      preload="auto"
      aria-hidden="true"
      tabIndex={-1}
      onPlaying={() => setPlaying(true)}
      onError={() => setFailed(true)}
    />
  );
}
