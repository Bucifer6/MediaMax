/**
 * Lyrics for the now-playing track. Synced lyrics highlight and auto-scroll the current line, with karaoke
 * word-by-word highlighting (enhanced LRC / SYLT word timing, or a wipe across the line when only line times exist).
 * The user can nudge the timing per track (saved on the server, added to their global offset), and switch to the
 * server's karaoke mix when the track has AI stems (prepared in the web app).
 */
import React, { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';
import type { Lyrics, StemsJob, StemsStatus, TrackStems } from '@/api/types';
import { Chip } from '@/components/Chip';
import { Focusable } from '@/components/Focusable';
import { T } from '@/components/Text';
import { useMusic } from '@/state/music';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { lyricStateAt, wordFills, type LrcLine } from './lrc';
import { t as tr } from '@/i18n';

/** Fetch lyrics; `null` = none (404 or error), `undefined` = loading. */
export function useLyrics(itemId: string | null): Lyrics | null | undefined {
  const { api } = useSession();
  const [lyrics, setLyrics] = useState<Lyrics | null | undefined>(undefined);
  useEffect(() => {
    setLyrics(itemId ? undefined : null);
    if (!itemId || !api) return;
    const ctrl = new AbortController();
    api
      .lyrics(itemId, ctrl.signal)
      .then((l) => !ctrl.signal.aborted && setLyrics(l?.lines?.length ? l : null))
      .catch(() => !ctrl.signal.aborted && setLyrics(null));
    return () => ctrl.abort();
  }, [itemId, api]);
  return lyrics;
}

/**
 * Smooth playback clock: the player reports its position a few times a second; between reports the time is
 * extrapolated so the karaoke wipe moves continuously.
 */
function useSmoothTime(positionMs: number, playing: boolean, stepMs = 60): number {
  const base = useRef({ pos: positionMs, at: Date.now() });
  const [now, setNow] = useState(positionMs);
  useEffect(() => {
    base.current = { pos: positionMs, at: Date.now() };
    setNow(positionMs);
  }, [positionMs]);
  useEffect(() => {
    if (!playing) return;
    const iv = setInterval(() => setNow(base.current.pos + Math.min(1500, Date.now() - base.current.at)), stepMs);
    return () => clearInterval(iv);
  }, [playing, stepMs]);
  return now;
}

/**
 * The synced line being sung, on the same extrapolated clock, checked every 100 ms; the view re-renders only when the
 * line changes (it used to re-render every line on each 60 ms tick).
 */
function useActiveLine(lines: LrcLine[], synced: boolean, positionMs: number, playing: boolean, offset: number): number {
  const [active, setActive] = useState(-1);
  useEffect(() => {
    if (!synced) return setActive(-1);
    const at = Date.now();
    const tick = () => setActive(lyricStateAt(lines, Math.max(0, positionMs + (playing ? Math.min(1500, Date.now() - at) : 0) + offset)).index);
    tick();
    if (!playing) return;
    const iv = setInterval(tick, 100);
    return () => clearInterval(iv);
  }, [lines, synced, positionMs, playing, offset]);
  return active;
}

/** What the line being sung needs for its clock; only that line reads it, so the others stay as they are. */
const LyricsClock = createContext({ positionMs: 0, playing: false, offset: 0 });

/** The current line, word by word: sung words in the theme colour, the word being sung fading in. */
function KaraokeLine({ line, lines, size, color }: { line: LrcLine; lines: LrcLine[]; size: number; color: string }) {
  const clock = useContext(LyricsClock);
  const timeMs = Math.max(0, useSmoothTime(clock.positionMs, clock.playing) + clock.offset);
  const st = lyricStateAt(lines, timeMs);
  const fills = st.line === line ? wordFills(line, st) : wordFills(line, { progress: 0, wordIndex: -1, wordProgress: 0 });
  return (
    <T style={{ fontSize: size, lineHeight: size * 1.35, fontWeight: '800', color: '#fff' }}>
      {fills.map((w, i) => (
        <T key={i} style={{ fontSize: size, lineHeight: size * 1.35, fontWeight: '800', color: w.fill >= 1 ? color : '#fff', opacity: w.fill > 0 && w.fill < 1 ? 0.55 + 0.45 * w.fill : 1 }}>
          {w.text}
        </T>
      ))}
    </T>
  );
}

/** One line of the lyrics. Memoised: the view re-renders with every position report, a line only when its state changes. */
const LyricLine = memo(function LyricLine({ line, lines, index, state, size, synced, lineY, onSeekLine }: {
  line: LrcLine;
  lines: LrcLine[];
  index: number;
  state: 'past' | 'active' | 'next';
  size: number;
  synced: boolean;
  /** Where each line sits in the scroll (for keeping the active one in view). */
  lineY: { current: number[] };
  onSeekLine?: (startMs: number) => void;
}) {
  const t = useTheme();
  const isActive = state === 'active';
  const style = { fontSize: size, lineHeight: size * 1.35, fontWeight: '800' as const, color: !synced || isActive ? '#fff' : state === 'past' ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.6)' };
  const text = line.text.trim() ? line.text : '♪';
  return (
    <View onLayout={(e) => (lineY.current[index] = e.nativeEvent.layout.y)}>
      {synced && onSeekLine && line.startMs != null ? (
        // Tap (or select on TV) a line to jump there.
        <Focusable onPress={() => onSeekLine(line.startMs!)} focusScale={t.isTV ? 1.03 : 1} ring={false} style={{ paddingVertical: 2 }}>
          {({ focused }) =>
            isActive && line.text.trim() ? (
              <KaraokeLine line={line} lines={lines} size={size} color={t.colors.primary} />
            ) : (
              <T style={[style, focused ? { color: t.colors.primary } : null]}>{text}</T>
            )
          }
        </Focusable>
      ) : (
        <T style={style}>{text}</T>
      )}
    </View>
  );
});

export function LyricsView({ lyrics, positionMs, onSeek, height: fixedHeight }: { lyrics: Lyrics | null | undefined; positionMs: number; onSeek?: (ms: number) => void; height?: number }) {
  const t = useTheme();
  const m = useMusic();
  const { api, user } = useSession();
  const scroller = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const lineY = useRef<number[]>([]);
  const [height, setHeight] = useState(0);
  const userScrolledAt = useRef(0);
  /** Scrolled to the active line once: later moves are animated, the first one (panel opened, layout changed) is not. */
  const placed = useRef(false);
  const [trackOffset, setTrackOffset] = useState(0);
  useEffect(() => setTrackOffset(lyrics?.userOffsetMs ?? 0), [lyrics]);
  const offset = trackOffset + (user?.preferences.lyricsOffsetMs ?? 0);
  const lines = useMemo(() => (lyrics?.lines ?? []) as LrcLine[], [lyrics]);
  const synced = !!lyrics?.synced;
  const active = useActiveLine(lines, synced, positionMs, m.playing, offset);
  const clock = useMemo(() => ({ positionMs, playing: m.playing, offset }), [positionMs, m.playing, offset]);
  // Stable for the memoised lines (the player hands over a new seek with every position report).
  const seekRef = useRef(onSeek);
  seekRef.current = onSeek;
  const offsetRef = useRef(offset);
  offsetRef.current = offset;
  const seekLine = useCallback((startMs: number) => seekRef.current?.(Math.max(0, startMs - offsetRef.current)), []);

  // Keep the active line about a third of the way down, unless the user just scrolled.
  useEffect(() => {
    if (active < 0 || !height || Date.now() - userScrolledAt.current < 4000) return;
    const y = lineY.current[active];
    if (y == null) return;
    scroller.current?.scrollTo({ y: Math.max(0, y - height / 3), animated: placed.current });
    placed.current = true;
  }, [active, height]);

  const nudge = (d: number) => {
    if (!lyrics || !api) return;
    const next = trackOffset + d;
    setTrackOffset(next);
    api.setLyricsOffset(lyrics.itemId, next).catch(() => undefined);
  };

  if (lyrics === undefined) return <ActivityIndicator color="#fff" style={{ marginTop: t.space.xl }} />;
  if (!lyrics)
    return (
      <View style={{ flex: 1 }}>
        <T color="rgba(255,255,255,0.7)" center style={{ marginTop: t.space.xl }}>
          {tr('web.karaokeLyrics.noLyricsForThis')}
        </T>
        <KaraokeBar itemId={m.current?.type === 'track' ? m.current.id : null} />
      </View>
    );

  const size = t.isTV ? t.s(30) : t.wide ? 26 : 22;
  return (
    <View style={fixedHeight ? { height: fixedHeight } : { flex: 1 }}>
      <ScrollView
        ref={scroller}
        style={fixedHeight ? { height: fixedHeight } : { flex: 1 }}
        onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
        onScrollBeginDrag={() => (userScrolledAt.current = Date.now())}
        contentContainerStyle={{ paddingVertical: t.space.lg, paddingBottom: height / 2, gap: t.isTV ? t.s(12) : 10 }}
        showsVerticalScrollIndicator={false}
      >
        <LyricsClock.Provider value={clock}>
          {lines.map((l, i) => (
            <LyricLine key={i} line={l} lines={lines} index={i} state={!synced || i > active ? 'next' : i === active ? 'active' : 'past'} size={size} synced={synced} lineY={lineY} onSeekLine={onSeek ? seekLine : undefined} />
          ))}
        </LyricsClock.Provider>
      </ScrollView>
      {synced ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: t.space.sm, paddingTop: t.space.sm }}>
          <T variant="small" color="rgba(255,255,255,0.65)">{tr('app.lyrics.timing')}</T>
          <Chip label="−0.1s" onPress={() => nudge(-100)} />
          <T variant="small" weight="700" color="#fff">{offset > 0 ? '+' : ''}{(offset / 1000).toFixed(1)}s</T>
          <Chip label="+0.1s" onPress={() => nudge(100)} />
        </View>
      ) : null}
      <KaraokeBar itemId={lyrics.itemId} />
    </View>
  );
}

const VOCAL_LEVELS = [0, 15, 30];

const JOB_PHASE: Record<StemsJob['phase'], string> = {
  get waiting() { return tr('web.nowPlaying.waitingForTheServer'); }, get 'runtime-download'() { return tr('web.nowPlaying.downloadingTheAiRuntime'); }, get 'model-download'() { return tr('web.nowPlaying.downloadingTheAiModel'); },
  get 'loading-model'() { return tr('web.nowPlaying.loadingTheAiModel'); }, get decoding() { return tr('web.nowPlaying.decodingTheTrack'); }, get separating() { return tr('app.lyrics.separatingVocals'); }, get saving() { return tr('app.lyrics.savingStems'); },
};

/**
 * Karaoke on phones, tablets and TVs (Android TV, Fire TV and Apple TV): plays the server's karaoke mix
 * (GET /items/:id/karaoke.mp3?vocals=) when the track has AI stems. The mix is a plain MP3 loaded through the music
 * provider's `setAltSource`, the same expo-audio path (URL + Authorization header) as every track, so tvOS needs no
 * code of its own: no Web Audio, no microphone. The chips are D-pad stops under the lyrics in Now Playing. When the
 * server separates (StemsStatus.engine 'server'), an administrator can prepare the track from here and follow the
 * job; otherwise preparing happens in the web app on a computer.
 */
export function KaraokeBar({ itemId }: { itemId: string | null }) {
  const t = useTheme();
  const m = useMusic();
  const { api, user } = useSession();
  const [stems, setStems] = useState<TrackStems | null>(null);
  const [status, setStatus] = useState<StemsStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setStems(null);
    setError(null);
    if (!itemId || !api) return;
    let off = false;
    api.trackStems(itemId).then((s) => !off && setStems(s)).catch(() => undefined);
    if (user?.isAdmin) api.stemsStatus().then((s) => !off && setStatus(s)).catch(() => undefined);
    return () => {
      off = true;
    };
  }, [itemId, api, user?.isAdmin]);
  // Follow a server job while one is queued / running.
  const job = stems?.job ?? null;
  useEffect(() => {
    if (!job || !itemId || !api) return;
    const tm = setTimeout(() => {
      api.trackStems(itemId).then((s) => {
        setStems(s);
        if (!s.job && !s.ready && s.error) setError(s.error);
      }).catch(() => undefined);
    }, 1500);
    return () => clearTimeout(tm);
  }, [job, itemId, api, stems]);
  if (!itemId || !api) return null;
  if (!stems?.ready) {
    const canServer = !!status?.canPrepare && status.engine === 'server';
    if (job) {
      const pct = job.total ? ` · ${Math.round((job.done / job.total) * 100)}%` : '';
      return (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: t.space.sm, paddingTop: t.space.sm }}>
          <ActivityIndicator size="small" color="#fff" />
          <T variant="small" color="rgba(255,255,255,0.75)">{JOB_PHASE[job.phase] ?? tr('app.lyrics.preparing')}{pct}</T>
          {canServer ? <Chip icon="close-outline" label={tr('player.cancel')} selected={false} onPress={() => api.cancelStemsOnServer(itemId).then(() => api.trackStems(itemId)).then(setStems).catch(() => undefined)} /> : null}
        </View>
      );
    }
    if (canServer) {
      return (
        <View style={{ alignItems: 'center', gap: t.space.xs, paddingTop: t.space.sm }}>
          <Chip icon="color-wand-outline" label={tr('app.lyrics.prepareKaraokeAi')} selected={false} onPress={() => {
            setError(null);
            api.prepareStemsOnServer(itemId).then(setStems).catch((e: Error) => setError(e.message));
          }} />
          {error || stems?.error ? <T variant="small" center color="#ff8a80">{error || stems?.error}</T> : null}
        </View>
      );
    }
    return (
      <T variant="small" center color="rgba(255,255,255,0.55)" style={{ paddingTop: t.space.sm }}>
        {tr('app.lyrics.karaokePrepareThisTrack')}
      </T>
    );
  }
  const preferred = user?.preferences.karaokeVocalLevel ?? 15;
  const on = !!m.altSource;
  const level = on ? Number(/vocals=(\d+)/.exec(m.altSource!)?.[1] ?? preferred) : null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: t.space.sm, paddingTop: t.space.sm }}>
      <Chip icon="mic-outline" label={on ? tr('app.lyrics.karaokeOn') : tr('settings.karaoke')} selected={on} onPress={() => m.setAltSource(on ? null : api.karaokeMixPath(itemId, preferred))} />
      {on
        ? VOCAL_LEVELS.map((v) => (
            <Chip key={v} label={v === 0 ? tr('app.lyrics.noVocals') : tr('app.lyrics.vocals', { value: v })} selected={level === v} onPress={() => m.setAltSource(api.karaokeMixPath(itemId, v))} />
          ))
        : null}
    </View>
  );
}
