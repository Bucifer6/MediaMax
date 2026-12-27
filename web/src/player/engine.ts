import type { default as HlsPlayer, FragmentLoaderConstructor, FragmentLoaderContext, LoaderCallbacks, LoaderConfiguration, LoaderContext } from 'hls.js';
import { CONVERTER_HEADER, type ConverterWord, type PlaybackInfo } from '@mediamax/shared';
import { getToken } from '../api/client';
import { supportsMse, supportsNativeHls } from './deviceProfile';
import { answerCode, GIVEN_UP, hlsRecovery, PAST_END, START_AGAIN, type FatalCause } from './hlsRecovery';
import { t as tr } from '../i18n';

export interface AttachOptions {
  /** Called on unrecoverable errors. `kind` lets callers decide on fallbacks. */
  onFatal: (kind: 'hls' | 'mpegts' | 'native' | 'unsupported', message: string, cause?: FatalCause) => void;
  live?: boolean;
  /**
   * A film in the video player, which has another file to go to and plays on to the end of what is loaded: errors that
   * hls.js would try again for ever, or only log, are told or recovered from as well.
   */
  film?: boolean;
  /** hls.js gives a film a new source to get over an error: it stands at 0 until the picture is back at `at` (seconds of the stream). */
  onReload?: (at: number) => void;
  /**
   * Our ABR (abr.ts) drives quality: hls.js's own level switching is disabled after the manifest loads, and the stream
   * starts on the first variant of the master playlist (the server lists the best fit for the measured bandwidth first).
   */
  manualLevels?: boolean;
  /**
   * Called for each media fragment: bytes and transfer time (first → last byte, ms), for bandwidth estimation; and which variant it is
   * of, with what the server says about its converter.
   */
  onFragment?: (bytes: number, ms: number, about: { level: number; word: ConverterWord | null }) => void;
  /** The variant being played changed (index into `levels()`). */
  onLevelSwitched?: (level: number) => void;
  /** Seconds into the stream to start loading at (resume), so hls.js doesn't fetch fragment 0 first. */
  startPosition?: number;
}

export interface EngineLevel {
  bitrate: number;
  width: number;
  height: number;
}

export interface StreamStats {
  videoCodec?: string | null;
  audioCodec?: string | null;
  /** Bitrate of the variant being played (bits/s). */
  bitrate?: number | null;
  /** Estimated network throughput (bits/s). */
  bandwidth?: number | null;
}

export interface Attached {
  destroy: () => void;
  engine: 'hls.js' | 'native-hls' | 'mpegts' | 'native';
  /** Engine-level details for the stats overlay (hls.js / mpegts.js only). */
  stats?: () => StreamStats;
  /** Variants of a multi-variant HLS stream (hls.js only), lowest bitrate first. */
  levels?: () => EngineLevel[];
  /**
   * Switch variant at the next fragment boundary (hls.js `nextLevel`). `now`: at once, dropping the buffer. `gently`: after the
   * fragment on its way, dropping nothing at all.
   */
  setLevel?: (level: number, how?: 'now' | 'gently') => void;
  currentLevel?: () => number;
  /** The media fragment being downloaded right now: bytes so far and ms since its first byte (null when idle). */
  inflight?: () => { bytes: number; ms: number } | null;
}

function absolute(url: string) {
  return new URL(url, window.location.origin).href;
}

const WORDS: readonly ConverterWord[] = ['helping', 'slow', 'free'];
/** `request`: hls.js's XMLHttpRequest for a part. */
function converterWord(request: unknown): ConverterWord | null {
  const word = (request as Partial<XMLHttpRequest> | null | undefined)?.getResponseHeader?.(CONVERTER_HEADER);
  return WORDS.find((w) => w === word) ?? null;
}

function sameOrigin(url: string) {
  try {
    return new URL(url, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

function isTs(info: PlaybackInfo) {
  return /mp2t|mpegts/i.test(info.mimeType) || /\.ts(\?|$)/i.test(info.url);
}

/**
 * `load` run once and shared by every caller; a failed load is forgotten, so the next call tries again (a chunk that
 * failed to download once, on a Wi-Fi blip, must not leave playback broken until the page is reloaded).
 */
export function loadOnce<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () =>
    (pending ??= load().catch((e: unknown) => {
      pending = null;
      throw e;
    }));
}

const loadHls = loadOnce(() => import('hls.js'));

/**
 * hls.js gives up a header that is on its way after a skip or a step to another size, and takes that for a failure of the part it
 * loads by then: that part is given up too, and never asked for again, or every 100 ms together with its header, which then never
 * gets here over a slow line. So hls.js isn't told that a header was given up. Nothing waits for that one any more.
 */
function partLoader(Hls: typeof HlsPlayer) {
  return class extends Hls.DefaultConfig.loader {
    load(context: LoaderContext, config: LoaderConfiguration, callbacks: LoaderCallbacks<LoaderContext>) {
      const header = (context as FragmentLoaderContext).frag.sn === 'initSegment';
      super.load(context, config, header ? { ...callbacks, onAbort: undefined } : callbacks);
    }
  } as unknown as FragmentLoaderConstructor;
}

/** Start fetching the hls.js chunk in parallel with POST /playback so it is ready when stream info arrives. */
export function preloadHls() {
  if (typeof window !== 'undefined' && ('MediaSource' in window || 'ManagedMediaSource' in window)) {
    loadHls().catch(() => undefined); // playback asks again, and reports the error
  }
}

/** Attach a PlaybackInfo stream to a media element using the best engine available. */
export async function attachStream(el: HTMLMediaElement, info: PlaybackInfo, opts: AttachOptions): Promise<Attached> {
  const url = info.url;
  if (info.isHls) {
    const Hls = (await loadHls()).default;
    if (Hls.isSupported()) {
      const token = getToken();
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: opts.live ? 30 : 90,
        maxBufferLength: 30,
        startPosition: opts.startPosition ?? -1,
        fLoader: partLoader(Hls),
        // Only this server gets the session token: a provider's own HLS (Live TV, not proxied) is another host.
        xhrSetup: (xhr, reqUrl) => {
          if (token && sameOrigin(reqUrl)) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
        },
      });
      /** The last part that was loaded, and from where on a film is loaded to its end once a part past that was refused. */
      let last: { sn: number; start: number } | null = null;
      let reach: number | undefined;
      const recovery = hlsRecovery({
        media: () => hls.recoverMediaError(),
        // Without the playlist itself there is nothing to go on loading, and hls.js would never say so.
        network: () => (opts.film && !hls.levels.length ? hls.loadSource(url) : hls.startLoad()),
        fatal: (message, cause) => opts.onFatal('hls', message, reach === undefined ? cause : { ...cause, reach }),
      });
      hls.on(Hls.Events.ERROR, (_e, data) => {
        const status = opts.film ? data.response?.code : undefined;
        const again = status === GIVEN_UP && answerCode(data.networkDetails) === START_AGAIN;
        if (status === PAST_END) {
          // hls.js would ask its other qualities for the same place first.
          hls.stopLoad();
          // The film ends in the part before, when that is there. After a skip it can end anywhere before this place.
          if (data.frag) reach = last?.sn === Number(data.frag.sn) - 1 ? last.start : data.frag.start;
        } else if (status === GIVEN_UP) hls.stopLoad();
        else if (!data.fatal) return;
        recovery.error(data.type, data.details || 'Playback error', status, again);
      });
      hls.on(Hls.Events.FRAG_BUFFERED, (_e, data) => {
        const { sn, start } = data.frag;
        if (sn !== 'initSegment') last = { sn, start };
        recovery.healthy();
      });
      const picture = opts.film ? watchPicture(el, (message) => recovery.error('mediaError', message)) : null;
      if (picture) {
        // hls.js also does this without being asked.
        const reload = hls.recoverMediaError.bind(hls);
        hls.recoverMediaError = () => {
          opts.onReload?.(el.currentTime);
          reload();
          picture.goOn();
        };
      }
      if (opts.manualLevels) {
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (hls.levels.length > 1) hls.loadLevel = hls.firstLevel;
        });
      }
      if (opts.onFragment) {
        hls.on(Hls.Events.FRAG_LOADED, (_e, data) => {
          const st = data.frag.stats;
          if (data.frag.sn === 'initSegment' || !st.loaded) return;
          const first = st.loading.first || st.loading.start;
          opts.onFragment!(st.loaded, Math.max(1, st.loading.end - first), { level: data.frag.level, word: converterWord(data.networkDetails) });
        });
      }
      if (opts.onLevelSwitched) hls.on(Hls.Events.LEVEL_SWITCHED, (_e, data) => opts.onLevelSwitched!(data.level));
      // Fragment in flight, for ABR decisions before a slow download completes.
      let loading: { stats: { loaded: number; loading: { first: number } } } | null = null;
      hls.on(Hls.Events.FRAG_LOADING, (_e, data) => {
        if (data.frag.sn !== 'initSegment') loading = data.frag;
      });
      hls.on(Hls.Events.FRAG_LOADED, () => {
        loading = null;
      });
      /** The part that hls.js would give up for another variant's playlist, and the variant to go on with after it. */
      let coming: { level: number; sn: number | 'initSegment' } | null = null;
      let after: number | null = null;
      hls.on(Hls.Events.FRAG_LOADING, (_e, data) => {
        if (data.frag.sn !== 'initSegment') coming = data.frag;
      });
      // From here on the part stays. FRAG_BUFFERED is too late: hls.js has asked for the next part by the time it tells that.
      hls.on(Hls.Events.FRAG_PARSED, (_e, data) => {
        if (data.frag.sn !== coming?.sn || data.frag.level !== coming.level) return;
        coming = null;
        if (after !== null) hls.loadLevel = after;
        after = null;
      });
      hls.loadSource(url);
      hls.attachMedia(el);
      return {
        engine: 'hls.js',
        destroy: () => {
          picture?.destroy();
          recovery.destroy();
          hls.destroy();
        },
        levels: () => hls.levels.map((l) => ({ bitrate: l.bitrate, width: l.width, height: l.height })),
        setLevel: (level: number, how?: 'now' | 'gently') => {
          if (level < 0 || level >= hls.levels.length) return;
          const waited = after !== null;
          after = null;
          // (A second step while the part before the first one still hasn't come: it won't.)
          if (how === 'now' || (how && waited)) hls.currentLevel = level;
          else if (!how) hls.nextLevel = level;
          else if (coming) after = level;
          else hls.loadLevel = level;
        },
        currentLevel: () => hls.currentLevel,
        inflight: () => {
          const st = loading?.stats;
          if (!st || !st.loading.first) return null;
          return { bytes: st.loaded, ms: performance.now() - st.loading.first };
        },
        stats: () => {
          const lvl = hls.levels[hls.currentLevel] ?? hls.levels[0];
          return {
            // Dolby Vision 8.x: hvc1 in CODECS plus dvh1 in SUPPLEMENTAL-CODECS.
            videoCodec: lvl?.videoCodec ? (lvl.supplemental?.videoCodec ? `${lvl.videoCodec} + ${lvl.supplemental.videoCodec}` : lvl.videoCodec) : null,
            audioCodec: lvl?.audioCodec ?? null,
            bitrate: lvl?.bitrate ?? null,
            bandwidth: Number.isFinite(hls.bandwidthEstimate) ? hls.bandwidthEstimate : null,
          };
        },
      };
    }
    if (supportsNativeHls()) {
      // Some TV/WebKit players choose the end of a growing EVENT playlist
      // even when the initial metadata reported time zero. Check once at
      // first playback, never after a subsequent pause or a manual seek.
      const start = opts.startPosition;
      const onFirstPlay = () => {
        if (start != null && Math.abs(el.currentTime - start) > 2) el.currentTime = start;
      };
      if (!opts.live && start != null) el.addEventListener('playing', onFirstPlay, { once: true });
      el.src = url;
      // The element is the HLS player here: its error (session gone, segment 404) is the stream failing for good.
      const onErr = () => opts.onFatal('hls', el.error?.message || tr('web.engine.couldNotPlay'), undecodable(el));
      el.addEventListener('error', onErr);
      return {
        engine: 'native-hls',
        destroy: () => {
          el.removeEventListener('error', onErr);
          el.removeEventListener('playing', onFirstPlay);
          detach(el);
        },
      };
    }
    opts.onFatal('unsupported', tr('web.engine.noHls'));
    return { engine: 'native', destroy: () => {} };
  }

  if (isTs(info) && el instanceof HTMLVideoElement) {
    const mpegts = (await import('mpegts.js')).default;
    if (supportsMse() && mpegts.isSupported()) {
      const player = mpegts.createPlayer(
        { type: 'mpegts', isLive: opts.live ?? true, url: absolute(url) },
        { enableWorker: true, liveBufferLatencyChasing: true, lazyLoad: false, autoCleanupSourceBuffer: true },
      );
      player.on(mpegts.Events.ERROR, (type: string, detail: string) => opts.onFatal('mpegts', `${type}: ${detail}`));
      player.attachMediaElement(el);
      player.load();
      return {
        engine: 'mpegts',
        stats: () => {
          const mi = (player.mediaInfo ?? {}) as { videoCodec?: string; audioCodec?: string };
          const si = (player.statisticsInfo ?? {}) as { speed?: number };
          return { videoCodec: mi.videoCodec ?? null, audioCodec: mi.audioCodec ?? null, bandwidth: si.speed ? si.speed * 8 * 1024 : null };
        },
        destroy: () => {
          try {
            player.pause();
            player.unload();
            player.detachMediaElement();
            player.destroy();
          } catch {
            /* ignore */
          }
        },
      };
    }
    opts.onFatal('mpegts', tr('web.engine.noMpegts'));
    return { engine: 'native', destroy: () => {} };
  }

  el.src = url;
  const onErr = () => opts.onFatal('native', el.error?.message || tr('web.engine.couldNotPlay'), undecodable(el));
  el.addEventListener('error', onErr);
  return {
    engine: 'native',
    destroy: () => {
      el.removeEventListener('error', onErr);
      detach(el);
    },
  };
}

/**
 * A film that hls.js feeds. `broken`: the picture can't be decoded, which hls.js only logs while enough is loaded. `goOn`:
 * play on with a new source, unless the viewer had paused. The browser itself stops the picture for the error and again for
 * the new source, so `paused` doesn't tell.
 */
function watchPicture(el: HTMLMediaElement, broken: (message: string) => void) {
  let playing = false;
  const on: Record<string, () => void> = {
    play: () => (playing = true),
    pause: () => {
      if (!el.error) playing = false;
    },
    error: () => {
      if (undecodable(el).decode) broken(el.error?.message || tr('web.engine.couldNotPlay'));
    },
  };
  for (const name in on) el.addEventListener(name, on[name]);
  return {
    goOn: () => {
      if (playing) void el.play().catch(() => undefined);
    },
    destroy: () => {
      for (const name in on) el.removeEventListener(name, on[name]);
    },
  };
}

/** MEDIA_ERR_DECODE. A file that can't be loaded and one of an unknown kind have the same code (4), so neither counts. */
const undecodable = (el: HTMLMediaElement): FatalCause => ({ decode: el.error?.code === 3 });

function detach(el: HTMLMediaElement) {
  try {
    el.pause();
    el.removeAttribute('src');
    el.load();
  } catch {
    /* ignore */
  }
}
