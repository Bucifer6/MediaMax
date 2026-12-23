import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { VideoPlayerScreen, type IntroChain, type PlayerTarget } from '@/player/VideoPlayerScreen';
import { ExternalPlayerScreen } from '@/player/ExternalPlayerScreen';
import { externalPlayerSupported, getExternalPlayer, usePlayerEngine } from '@/player/deviceSettings';
import { VibeEngineScreen } from '@/player/VibeEngineScreen';
import { EXTERNAL_DEFAULT, type ExternalPlayerSetting } from '@/player/external';
import { Loading } from '@/components/States';
import { useDownloads } from '@/state/downloads';
import { useApi, useCapabilities, useSession } from '@/state/session';

/** A crash here shows Close (iOS full-screen modals can't be swiped away), not only Try again. */
export { ScreenErrorBoundary as ErrorBoundary } from '@/components/ScreenErrorBoundary';

type Params = { id: string; start?: string; then?: string; intros?: string; nointro?: string; media?: string; thenMedia?: string; marathon?: string; engine?: string; audio?: string; sub?: string; from?: string };

/**
 * Video player route. Cinema mode: a movie started from the beginning first plays the server's intros
 * (trailers, then a pre-roll), chained as /player/<intro>?then=<movie>&intros=<rest>.
 *
 * With Settings › Playback › External player on (Android), videos open in VLC / Kodi / … instead (no cinema intros;
 * downloads still play here).
 */
export default function PlayerRoute() {
  const { id, start, then, intros, nointro, media, thenMedia, marathon, engine: engineParam, audio, sub, from } = useLocalSearchParams<Params>();
  // Tracks chosen on the title screen (?audio= / ?sub=): only for the title itself, not an intro or trailer before it.
  const audioPick = !then && audio != null && audio !== '' && Number.isFinite(Number(audio)) ? Number(audio) : undefined;
  const subPick: number | 'off' | undefined = then || sub == null || sub === '' ? undefined : sub === 'off' ? 'off' : Number.isFinite(Number(sub)) ? Number(sub) : undefined;
  /** The file whose tracks the title screen listed: the numbers are those of that one. */
  const pickedFrom = audioPick != null || subPick != null ? from || media : undefined;
  /** The choice, handed along the cinema-mode intro chain to the film. */
  const tracks = { ...(audio ? { audio } : {}), ...(sub ? { sub } : {}), ...(from ? { from } : {}) };
  const api = useApi();
  const { user } = useSession();
  const caps = useCapabilities();
  const downloads = useDownloads();
  const downloadsReady = !downloads.supported || downloads.ready;
  const downloaded = downloads.get(id)?.state === 'done';
  const [ext, setExt] = useState<ExternalPlayerSetting | null>(externalPlayerSupported ? null : EXTERNAL_DEFAULT);
  const [playHere, setPlayHere] = useState(false);
  useEffect(() => {
    if (!ext) void getExternalPlayer().then(setExt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const external = !!ext?.enabled && !then && !downloaded && !playHere;
  // Settings › Playback › Player engine = Vibe (Android): our own player view (ExoPlayer / mpv) for streamed titles.
  const engine = usePlayerEngine();
  // engine=standard: the Vibe engine failed on this title and the viewer chose the standard player for this play.
  const vibeEngine = engine.player === 'vibe' && engineParam !== 'standard' && !external && !then && !downloaded && !marathon;
  const wantsIntros = !!ext && downloadsReady && !external && !playHere && !then && !nointro && !downloaded && !caps.offline && start == null && user?.preferences.cinemaMode !== false;
  const [checked, setChecked] = useState(() => !!ext && downloadsReady && !wantsIntros);

  useEffect(() => {
    if (!ext || !downloadsReady) return;
    if (!wantsIntros) {
      setChecked(true);
      return;
    }
    let alive = true;
    (async () => {
      try {
        const item = await api.item(id);
        const pos = item.userData.positionMs ?? 0;
        const p = item.durationMs ? pos / item.durationMs : 0;
        const resumable = pos > 0 && p < 0.95 && (pos > 30000 || p > 0.01);
        const fresh = item.type === 'movie' && !resumable;
        const list = fresh ? await api.intros(id) : [];
        if (!alive) return;
        if (list.length) {
          const [first, ...rest] = list.map((x) => x.id);
          router.replace({ pathname: '/player/[id]', params: { id: first, then: id, ...(media ? { thenMedia: media } : {}), ...(rest.length ? { intros: rest.join(',') } : {}), ...tracks } } as never);
          return;
        }
      } catch {
        /* no intros — just play */
      }
      if (alive) setChecked(true);
    })();
    return () => {
      alive = false;
    };
  }, [id, wantsIntros, api, ext, downloadsReady]);

  const parsedStart = start != null && start !== '' && Number.isFinite(Number(start)) ? Number(start) : undefined;
  // One object per title: this route re-renders every 500 ms while a download runs (useDownloads), and a fresh
  // target each time would recreate the player's callbacks and keep resetting its progress and Up Next timers.
  const target = useMemo<PlayerTarget>(
    () => ({ kind: 'vod', itemId: id, startMs: parsedStart ?? (then ? 0 : undefined), mediaId: then ? undefined : media, from: pickedFrom, audio: audioPick, sub: subPick }),
    [id, parsedStart, then, media, pickedFrom, audioPick, subPick],
  );

  if (ext && external) {
    return <ExternalPlayerScreen key={id} itemId={id} startMs={parsedStart} mediaId={media} from={pickedFrom} audio={audioPick} sub={subPick} packageName={ext.packageName} onPlayHere={() => setPlayHere(true)} />;
  }
  if (!checked) {
    return <Loading style={{ flex: 1, backgroundColor: '#000' }} />;
  }
  if (vibeEngine && !intros) {
    return <VibeEngineScreen key={id} itemId={id} startMs={parsedStart} mediaId={media} from={pickedFrom} audio={audioPick} sub={subPick} />;
  }

  let chain: IntroChain | undefined;
  if (then) {
    const toMovie = () => router.replace({ pathname: '/player/[id]', params: { id: then, start: '0', nointro: '1', ...(thenMedia ? { media: thenMedia } : {}), ...tracks } } as never);
    chain = {
      skip: toMovie,
      next: () => {
        const [n, ...rest] = (intros ?? '').split(',').filter(Boolean);
        if (!n) return toMovie();
        router.replace({ pathname: '/player/[id]', params: { id: n, then, ...(thenMedia ? { thenMedia } : {}), ...(rest.length ? { intros: rest.join(',') } : {}), ...tracks } } as never);
      },
    };
  }
  return <VideoPlayerScreen key={id} target={target} intro={chain} marathonId={marathon ?? null} />;
}
