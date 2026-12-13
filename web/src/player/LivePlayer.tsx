import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import '../styles/player.css';
import type { Channel, PlaybackInfo, Program } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useApp } from '../state/app';
import { useToast } from '../state/toast';
import { useMusic } from './music';
import { attachStream, preloadHls, type Attached } from './engine';
import { liveDecodeCapabilities } from './capabilities';
import { liveErrorMessage, startWatchStep, watchPicture, type PlayStep } from './liveStart';
import { SeekBar, VolumeControl } from './controls';
import { absoluteUrl, castContentType, claimCast, useCast } from './cast';
import { Icon } from '../components/Icon';
import { Img, ProgressBar, Spinner } from '../components/ui';
import { programProgress } from '../components/Cards';
import { catchupLink } from '../components/ProgramModal';
import { isTypingTarget, useNow, useServerEvent } from '../hooks';
import { formatClock, formatTime } from '../utils/format';
import { subtitleStyleOf } from './subtitleStyle';
import { SubtitleOverlay } from './subtitles/SubtitleOverlay';
import { activeLiveCues } from './subtitles/live';
import { rememberChannel } from '../livetv/recent';
import '../styles/epg.css';
import type { TextCue } from './subtitles/types';
import { t as tr } from '../i18n';
import { holdLiveStall, reconnectBudget, watchStall } from './reconnect';
import { bufferAhead } from './videoPair';

export default function LivePlayer() {
  const { channelId = '' } = useParams();
  const [sp] = useSearchParams();
  const catchup = sp.get('catchup');
  const catchupDur = Number(sp.get('dur')) || 60;
  const catchupTitle = sp.get('title');
  const navigate = useNavigate();
  const toast = useToast();
  const music = useMusic();
  const { features, user, system } = useApp();
  const cast = useCast(true);
  const castRef = useRef(cast);
  castRef.current = cast;
  const castingRef = useRef(false);
  const castSidRef = useRef<string | null>(null);
  const [casting, setCasting] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const attached = useRef<Attached | null>(null);
  const sessionRef = useRef<string | null>(null);
  /** Bumped by every play() and on channel change/unmount, so a late in-flight play() knows it was overtaken. */
  const genRef = useRef(0);
  /** The step the current stream was started with, and whether it has played (a later failure is a dropout, not a codec problem). */
  const stepRef = useRef<PlayStep>(false);
  const startedRef = useRef(false);
  // A live stall being held until a few seconds are in (holdLiveStall): its cancel function; and where the picture was
  // when the last hold ended, so a stream that has really stopped is not held again and again (watchStall reconnects it).
  // While held the element is paused but the viewer is still watching: data-live-hold says so to the TV remote's
  // Play/Pause keys (tv/spatial.ts), and heldPaused() is "paused" as the viewer sees it.
  const holdRef = useRef<(() => void) | null>(null);
  const holdEndRef = useRef(-1);
  const catchupRef = useRef(catchup);
  catchupRef.current = catchup;
  const endHold = () => {
    holdRef.current?.();
    holdRef.current = null;
    if (videoRef.current) delete videoRef.current.dataset.liveHold;
  };
  const heldPaused = (v: HTMLVideoElement) => v.paused && !holdRef.current;
  const reconnects = useRef(reconnectBudget());
  const [channel, setChannel] = useState<Channel | null>(null);
  const [lineup, setLineup] = useState<Channel[]>([]);
  const [info, setInfo] = useState<PlaybackInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [buffering, setBuffering] = useState(true);
  const [paused, setPaused] = useState(false);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [controls, setControls] = useState(true);
  const [zap, setZap] = useState<{ index: number; typed?: string } | null>(null);
  const [showList, setShowList] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [positionMs, setPositionMs] = useState(0);
  const [durMs, setDurMs] = useState(0);
  const [schedule, setSchedule] = useState<Program[]>([]);
  const now = useNow(15000);
  // Closed captions carried in the stream (hls.js exposes CEA-608/708 and WebVTT renditions as text tracks).
  const subStyle = subtitleStyleOf(user?.preferences.subtitleStyle);
  const [ccCount, setCcCount] = useState(0);
  /** Active caption cues, drawn by our overlay (the tracks stay "hidden": the platform never renders them). */
  const [liveCues, setLiveCues] = useState<TextCue[]>([]);
  const [ccOn, setCcOn] = useState(() => user?.preferences.subtitleMode === 'always');
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const list = v.textTracks;
    const captionTracks = () => Array.from(list).filter((t) => t.kind === 'captions' || t.kind === 'subtitles');
    const apply = () => {
      const tracks = captionTracks();
      setCcCount(tracks.length);
      tracks.forEach((t, i) => {
        const on = ccOn && i === 0;
        if (t.mode !== 'hidden') t.mode = 'hidden';
        t.oncuechange = on ? () => setLiveCues(activeLiveCues(t.activeCues)) : null;
        if (on) setLiveCues(activeLiveCues(t.activeCues));
      });
    };
    apply();
    list.addEventListener('addtrack', apply);
    list.addEventListener('removetrack', apply);
    return () => {
      list.removeEventListener('addtrack', apply);
      list.removeEventListener('removetrack', apply);
    };
  }, [ccOn, subStyle.position, info?.sessionId]);

  // Channel lineup for zapping.
  useEffect(() => {
    api.livetv.channels({ limit: 1000, withEpg: true }).then((r) => setLineup(r.items)).catch(() => {});
  }, []);

  const report = useCallback((state: 'playing' | 'paused' | 'stopped', keepalive = false) => {
    const sid = sessionRef.current;
    if (!sid) return;
    api.playback.progress(sid, { positionMs: Math.round((videoRef.current?.currentTime ?? 0) * 1000), state, sessionId: sid }, keepalive).catch(() => {});
  }, []);
  const endSession = useCallback((keepalive = false) => {
    const sid = sessionRef.current;
    if (!sid) return;
    api.playback.stop(sid, keepalive).catch(() => {});
    sessionRef.current = null;
  }, []);

  const reportCast = useCallback((state: 'playing' | 'paused' | 'stopped', keepalive = false) => {
    const sid = castSidRef.current;
    if (!sid) return;
    api.playback.progress(sid, { positionMs: Math.round(castRef.current.remote.currentTime * 1000), state, sessionId: sid }, keepalive).catch(() => {});
  }, []);
  const endCastSession = useCallback((keepalive = false) => {
    const sid = castSidRef.current;
    if (!sid) return;
    reportCast('stopped', keepalive);
    api.playback.stop(sid, keepalive).catch(() => {});
    castSidRef.current = null;
  }, [reportCast]);
  const channelRef = useRef(channel);
  channelRef.current = channel;
  const scheduleRef = useRef<Program[]>([]);

  /** Play the channel on the Cast device (HLS, LIVE stream type unless it's catch-up). */
  const playCastRef = useRef<() => Promise<void>>(async () => {});
  playCastRef.current = async () => {
    setError(null);
    endCastSession();
    try {
      const pi = await api.livetv.play(channelId, {
        forceHls: true,
        catchupStart: catchup ?? undefined,
        catchupDurationMin: catchup ? catchupDur : undefined,
      });
      if (!castingRef.current) {
        api.playback.stop(pi.sessionId).catch(() => {});
        return;
      }
      castSidRef.current = pi.sessionId;
      setInfo(pi);
      setBuffering(false);
      const ch = channelRef.current;
      const t = Date.now();
      const prog = scheduleRef.current.find((p) => new Date(p.start).getTime() <= t && new Date(p.end).getTime() > t);
      const base = system?.publicUrl;
      claimCast('live');
      await castRef.current.load({
        url: absoluteUrl(pi.url, base)!,
        contentType: castContentType(pi.mimeType, pi.isHls),
        live: !catchup,
        kind: 'generic',
        title: catchup ? catchupTitle ?? pi.title : prog?.title ?? pi.title ?? ch?.name ?? tr('nav.liveTv'),
        subtitle: ch?.name ?? pi.subtitle,
        imageUrl: absoluteUrl(prog?.iconUrl ?? ch?.logoUrl ?? pi.posterUrl, base),
      });
      reportCast('playing');
    } catch (e) {
      setError(liveErrorMessage(e));
    }
  };

  // Start-up watchdog: a stream that attached but never shows a frame (a codec the TV's browser can't decode, a stalled
  // remux) used to spin for ever with no error, as no engine reports it. After 20 s with the clock not moving, or with
  // sound but no picture (an MPEG-2 channel in a browser that can't decode it: the clock moves, the video stays black),
  // step down: MPEG-TS → HLS remux → re-encoded HLS; after that, say what was tried so the cause can be read off the
  // screen (a re-encode with sound but no picture keeps its sound).
  const startTimer = useRef(0);
  const watchStart = (v: HTMLVideoElement, gen: number, me: Attached, isHls: boolean, direct: boolean, step: PlayStep) => {
    window.clearTimeout(startTimer.current);
    const from = v.currentTime;
    startTimer.current = window.setTimeout(() => {
      if (gen !== genRef.current || castingRef.current || (heldPaused(v) && v.readyState >= 2)) return;
      // Radio, a stream straight from the provider (maybe an audio-only station) or a channel not loaded yet: the
      // picture says nothing (watchPicture).
      const ch = channelRef.current;
      const picture = watchPicture({ loaded: !!ch, radio: !!ch?.radio, direct, videoWidth: v.videoWidth });
      const next = startWatchStep({ moved: v.currentTime > from + 0.5, picture, isHls, step, catchup: !!catchup });
      if (next === null) return;
      if (next !== 'error') {
        void play(next);
        return;
      }
      const st = me.stats?.();
      const what = [me.engine, st?.videoCodec, st?.audioCodec].filter(Boolean).join(', ');
      setError(`${tr('web.engine.couldNotPlay')} (${what})`);
      setBuffering(false);
    }, 20000);
  };
  useEffect(() => () => window.clearTimeout(startTimer.current), []);

  /** Start the channel again after a mid-stream failure or freeze; false once the reconnect budget is spent. */
  const reconnect = () => {
    if (castingRef.current || !reconnects.current.take()) return false;
    void playRef.current(stepRef.current);
    return true;
  };
  const playRef = useRef<(step?: PlayStep) => Promise<void>>(async () => {});

  // Mid-stream watchdog: a live playlist that stops advancing (the channel's connection dropped) or a decoder that
  // silently stops raises no error in any engine, so the picture froze with a spinner for ever. Catch-up is not
  // restarted here: it would start the programme from the beginning.
  useEffect(() => {
    const v = videoRef.current;
    if (!v || catchup) return;
    // A held stall still counts as playing, so a stream that has really stopped is reconnected 30 s in, hold or not.
    const watched = { get currentTime() { return v.currentTime; }, get paused() { return heldPaused(v); }, get ended() { return v.ended; } };
    return watchStall(watched, () => {
      if (!reconnect()) {
        setError(tr('web.player.streamStopped'));
        setBuffering(false);
      }
    }, { active: () => startedRef.current && !castingRef.current });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId, catchup]);

  // false: the server's choice; true: HLS remux; 'reencode': video re-encoded to progressive H.264 (any channel).
  const play = useCallback(async (step: PlayStep = false) => {
    const forceHls = step !== false;
    const v = videoRef.current;
    if (!v) return;
    if (castingRef.current) {
      await playCastRef.current();
      return;
    }
    const gen = ++genRef.current;
    const stale = () => gen !== genRef.current || castingRef.current;
    stepRef.current = step;
    startedRef.current = false;
    setError(null);
    setBuffering(true);
    endSession();
    attached.current?.destroy();
    attached.current = null;
    endHold();
    holdEndRef.current = -1;
    try {
      preloadHls();
      const pi = await api.livetv.play(channelId, {
        forceHls: forceHls || undefined,
        // What this player decodes, so the server copies the channel when it can and re-encodes only when it can't
        // (MPEG-2 here; interlaced tuner channels on TV browsers, which can stall on them without an error, unless
        // "Decode live TV on this device" is on). 'always' is the last step after a stream this player couldn't show.
        capabilities: liveDecodeCapabilities(),
        reencode: step === 'reencode' ? 'always' : undefined,
        catchupStart: catchup ?? undefined,
        catchupDurationMin: catchup ? catchupDur : undefined,
      });
      if (stale()) {
        // Overtaken (zapped, unmounted or casting started) while this request was in flight.
        api.playback.stop(pi.sessionId).catch(() => {});
        return;
      }
      sessionRef.current = pi.sessionId;
      setInfo(pi);
      const me = await attachStream(v, pi, {
        live: !catchup,
        onFatal: (kind, msg) => {
          if (gen !== genRef.current) return;
          // It had been playing: the connection dropped (server restarted, Wi-Fi blip, provider hiccup). Start the
          // channel again the same way rather than stepping down or giving up.
          if (startedRef.current && reconnect()) return;
          if ((kind === 'mpegts' || kind === 'native') && !forceHls) {
            void play(true);
            return;
          }
          // An HLS remux the browser can't decode (MPEG-2 from a tuner, say): one more try with the video re-encoded.
          if (kind === 'hls' && step !== 'reencode' && !catchup) {
            void play('reencode');
            return;
          }
          setError(msg);
        },
      });
      if (stale()) {
        me.destroy();
        if (sessionRef.current === pi.sessionId) endSession();
        return;
      }
      attached.current = me;
      // The server's own streams are /api/v1/livetv/…; anything else comes straight from the provider.
      watchStart(v, gen, me, !!pi.isHls, !pi.url.startsWith('/api/'), step);
      await v.play().catch(() => setPaused(true));
    } catch (e) {
      if (gen !== genRef.current) return;
      // The server's refusal (all tuners in use, no signal, encoders busy) is shown as it is: a re-encode would only
      // ask for another tuner or encoder (liveStart.ts).
      setError(liveErrorMessage(e));
      setBuffering(false);
    }
  }, [channelId, catchup, catchupDur, endSession]);
  playRef.current = play;

  useEffect(() => {
    music.pause();
    let cancelled = false;
    setChannel(null);
    if (!catchup) rememberChannel(user?.id, channelId);
    api.livetv.channel(channelId).then((c) => !cancelled && setChannel(c)).catch(() => {});
    const s = new Date(Date.now() - 2 * 3600000).toISOString();
    const e = new Date(Date.now() + 6 * 3600000).toISOString();
    api.livetv.programs(channelId, s, e).then((p) => !cancelled && setSchedule(p)).catch(() => setSchedule([]));
    void play(false);
    return () => {
      cancelled = true;
      genRef.current++;
      endSession();
      attached.current?.destroy();
      attached.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId, catchup]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onPlay = () => {
      // Played from outside the player (media keys, the browser's media controls) during a hold: the hold is over.
      if (holdRef.current) endHold();
      setPaused(false);
      report('playing');
    };
    const onPause = () => {
      if (holdRef.current) return; // held for a stall: still "playing" to the viewer and the server
      setPaused(true);
      report('paused');
    };
    const onWait = () => {
      setBuffering(true);
      if (catchupRef.current || castingRef.current || !startedRef.current || holdRef.current || v.seeking) return;
      if (v.currentTime < holdEndRef.current + 1) return;
      holdRef.current = holdLiveStall(() => bufferAhead(v), () => {
        holdRef.current = null;
        delete v.dataset.liveHold;
        holdEndRef.current = v.currentTime;
        v.play().catch(() => {
          setPaused(true);
          setBuffering(false);
        });
      });
      v.dataset.liveHold = '1';
      v.pause();
    };
    const onPlaying = () => {
      if (!holdRef.current) setBuffering(false);
    };
    const onTime = () => {
      if (v.currentTime > 0.5) startedRef.current = true;
      setPositionMs(v.currentTime * 1000);
      if (isFinite(v.duration)) setDurMs(v.duration * 1000);
    };
    v.addEventListener('play', onPlay);
    v.addEventListener('pause', onPause);
    v.addEventListener('waiting', onWait);
    v.addEventListener('playing', onPlaying);
    v.addEventListener('canplay', onPlaying);
    v.addEventListener('timeupdate', onTime);
    const iv = window.setInterval(() => !v.paused && report('playing'), 10000);
    const unload = () => endSession(true);
    window.addEventListener('pagehide', unload);
    return () => {
      v.removeEventListener('play', onPlay);
      v.removeEventListener('pause', onPause);
      v.removeEventListener('waiting', onWait);
      v.removeEventListener('playing', onPlaying);
      v.removeEventListener('canplay', onPlaying);
      v.removeEventListener('timeupdate', onTime);
      window.clearInterval(iv);
      window.removeEventListener('pagehide', unload);
      endHold();
    };
  }, [report, endSession]);

  useEffect(() => {
    const v = videoRef.current;
    if (castingRef.current) {
      castRef.current.setVolume(volume);
      castRef.current.setMuted(muted);
    } else if (v) {
      v.volume = volume;
      v.muted = muted;
    }
  }, [volume, muted]);

  /* ---------------- Google Cast ---------------- */
  scheduleRef.current = schedule;
  useEffect(() => {
    if (cast.connected && !castingRef.current) {
      castingRef.current = true;
      setCasting(true);
      endHold();
      videoRef.current?.pause();
      endSession();
      attached.current?.destroy();
      attached.current = null;
      void playCastRef.current();
    } else if (!cast.connected && castingRef.current) {
      castingRef.current = false;
      setCasting(false);
      endCastSession();
      void play(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cast.connected]);
  useEffect(() => {
    if (!casting) return;
    setPaused(cast.remote.isPaused);
    if (catchup) setPositionMs(cast.remote.currentTime * 1000);
    if (castSidRef.current) reportCast(cast.remote.isPaused ? 'paused' : 'playing');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [casting, cast.remote.isPaused, catchup && cast.remote.currentTime]);
  useEffect(() => {
    if (!casting) return;
    const iv = window.setInterval(() => !castRef.current.remote.isPaused && reportCast('playing'), 10000);
    const unload = () => endCastSession(true);
    window.addEventListener('pagehide', unload);
    return () => {
      window.clearInterval(iv);
      window.removeEventListener('pagehide', unload);
    };
  }, [casting, reportCast, endCastSession]);
  useEffect(() => () => {
    if (castingRef.current) {
      castRef.current.stop();
      castingRef.current = false;
    }
    const sid = castSidRef.current;
    if (sid) {
      api.playback.stop(sid).catch(() => {});
      castSidRef.current = null;
    }
  }, []);

  useEffect(() => {
    const h = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', h);
    return () => document.removeEventListener('fullscreenchange', h);
  }, []);

  /* ---------------- zapping ---------------- */
  const curIndex = lineup.findIndex((c) => c.id === channelId);
  const zapTimer = useRef<number | null>(null);
  // Leaving the player mid-zap must not navigate back into it when the timer fires.
  useEffect(() => () => {
    if (zapTimer.current) window.clearTimeout(zapTimer.current);
  }, []);
  const commitZap = useCallback((index: number) => {
    const target = lineup[index];
    setZap(null);
    if (target && target.id !== channelId) navigate(`/watch/live/${target.id}`, { replace: true });
  }, [lineup, channelId, navigate]);
  const startZap = (delta: number) => {
    if (!lineup.length) return;
    const base = zap?.index ?? (curIndex >= 0 ? curIndex : 0);
    const index = (base + delta + lineup.length) % lineup.length;
    setZap({ index });
    if (zapTimer.current) window.clearTimeout(zapTimer.current);
    zapTimer.current = window.setTimeout(() => commitZap(index), 1100);
  };
  const typeNumber = (d: string) => {
    const typed = ((zap?.typed ?? '') + d).slice(-4);
    const idx = lineup.findIndex((c) => String(c.number) === typed);
    setZap({ index: idx >= 0 ? idx : zap?.index ?? Math.max(0, curIndex), typed });
    if (zapTimer.current) window.clearTimeout(zapTimer.current);
    zapTimer.current = window.setTimeout(() => {
      if (idx >= 0) commitZap(idx);
      else setZap(null);
    }, 1500);
  };

  const exit = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    if (window.history.length > 1) navigate(-1);
    else navigate('/livetv');
  };
  const toggleFs = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void shellRef.current?.requestFullscreen?.().catch(() => {});
  };
  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (castingRef.current) {
      castRef.current.playOrPause();
      return;
    }
    if (holdRef.current) {
      // Pause pressed while a stall is held (the button shows Pause): stay paused, as asked.
      endHold();
      setPaused(true);
      setBuffering(false);
      report('paused');
      return;
    }
    if (v.paused) void v.play();
    else v.pause();
  };

  // Pause / resume from the admin dashboard (or another of this user's devices).
  useServerEvent((ev) => {
    if (ev.type !== 'remote.command' || !videoRef.current) return;
    const isPaused = castingRef.current ? castRef.current.remote.isPaused : heldPaused(videoRef.current);
    if (ev.action === 'togglePause' || (ev.action === 'pause' && !isPaused) || (ev.action === 'play' && isPaused)) togglePlay();
  });

  const hideTimer = useRef<number | null>(null);
  const poke = useCallback(() => {
    setControls(true);
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setControls(false), 3500);
  }, []);
  useEffect(() => poke(), [poke, channelId]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || e.metaKey || e.ctrlKey) return;
      let handled = true;
      switch (e.key) {
        case 'ArrowUp':
        case 'PageUp':
        case 'ChannelUp':
          startZap(-1);
          break;
        case 'ArrowDown':
        case 'PageDown':
        case 'ChannelDown':
          startZap(1);
          break;
        case 'Enter':
          if (zap) commitZap(zap.index);
          else handled = false;
          break;
        case ' ':
        case 'k':
          togglePlay();
          break;
        case 'f':
          toggleFs();
          break;
        case 'm':
          setMuted((m) => !m);
          break;
        case 'c':
          if (ccCount) setCcOn((x) => !x);
          else handled = false;
          break;
        case 'g':
          navigate('/livetv/guide');
          break;
        case 'i':
        case 'l':
          setShowList((s) => !s);
          break;
        case 'ArrowLeft':
          if (catchup && castingRef.current) castRef.current.seek(castRef.current.remote.currentTime - 10);
          else if (catchup && videoRef.current) videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - 10);
          else handled = false;
          break;
        case 'ArrowRight':
          if (catchup && castingRef.current) castRef.current.seek(castRef.current.remote.currentTime + 10);
          else if (catchup && videoRef.current) videoRef.current.currentTime += 10;
          else handled = false;
          break;
        case 'Escape':
        case 'Backspace':
          if (zap) setZap(null);
          else if (showList) setShowList(false);
          else if (!document.fullscreenElement) exit();
          else handled = false;
          break;
        default:
          if (/^[0-9]$/.test(e.key)) typeNumber(e.key);
          else handled = false;
      }
      if (handled) {
        e.preventDefault();
        poke();
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  const nowProg = schedule.find((p) => new Date(p.start).getTime() <= now && new Date(p.end).getTime() > now) ?? channel?.nowPlaying ?? null;
  const nextProg = schedule.find((p) => new Date(p.start).getTime() > now) ?? channel?.next ?? null;
  const zapCh = zap ? lineup[zap.index] : null;
  const canDvr = features.dvr && (user?.allowDvr ?? true);

  const recordNow = async () => {
    if (!nowProg) return;
    try {
      await api.dvr.record({ channelId, programId: nowProg.id });
      toast.success(tr('web.livePlayer.recordingTitle', { title: nowProg.title }));
      setSchedule((s) => s.map((p) => (p.id === nowProg.id ? { ...p, recordingId: 'pending' } : p)));
    } catch (e) {
      toast.error(e);
    }
  };

  return (
    <div ref={shellRef} className={`player live-player ${controls ? 'show-controls' : 'hide-controls'}`} onMouseMove={poke} onTouchStart={poke}>
      <video ref={videoRef} className="player-video" playsInline onClick={togglePlay} onDoubleClick={toggleFs} />
      {ccOn && !casting && (
        <SubtitleOverlay track={null} video={videoRef.current} streamStartMs={0} delayMs={0} style={subStyle} textFilter={user?.preferences.subtitleFilter} tv={document.documentElement.classList.contains('tv')} controlsVisible={controls} liveCues={liveCues} />
      )}
      {buffering && !error && !casting && <div className="player-center"><Spinner size={56} /></div>}
      {casting && (
        <div className="cast-overlay">
          <div className="cast-overlay-body" role="status">
            <Icon name="cast" size={40} />
            <small>{tr('player.castingTo')}</small>
            <strong>{cast.deviceName ?? tr('web.livePlayer.yourCastDevice')}</strong>
            <span className="muted">{channel?.name ?? ''}</span>
            <button className="btn btn-glass btn-sm" onClick={cast.disconnect}><Icon name="x" size={14} /> {tr('player.stopCasting')}</button>
          </div>
        </div>
      )}
      {error && (
        <div className="player-error">
          <Icon name="alert" size={40} />
          <h2>{tr('web.livePlayer.channelUnavailable')}</h2>
          <p>{error}</p>
          <div className="row-gap">
            <button className="btn btn-primary" onClick={() => play(false)}><Icon name="refresh" size={16} /> {tr('settings.retry')}</button>
            <button className="btn" onClick={() => play(true)}>{tr('web.livePlayer.retryAsHls')}</button>
            <button className="btn btn-ghost" onClick={exit}>{tr('player.exit')}</button>
          </div>
        </div>
      )}

      <div className="player-top">
        <button className="btn-icon btn-icon-lg" onClick={exit} aria-label={tr('player.back')}><Icon name="arrowLeft" size={26} /></button>
        <span className="live-ch-logo"><Img src={channel?.logoUrl} width={120} fallback={<Icon name="tv" />} /></span>
        <div className="player-titles">
          <div className="player-title">{channel ? `${channel.number != null ? channel.number + ' · ' : ''}${channel.name}` : tr('nav.liveTv')}</div>
          <div className="player-subtitle">{catchup ? tr('web.livePlayer.catchUp2', { value: catchupTitle ?? formatTime(catchup) }) : nowProg?.title ?? ''}</div>
        </div>
        {catchup ? <span className="badge badge-accent">{tr('web.livePlayer.catchUp')}</span> : <span className="live-pill"><span className="live-dot" /> {tr('web.livePlayer.live')}</span>}
        {info && <span className={`badge player-method method-${info.method}`}>{info.isHls ? tr('web.livePlayer.hls') : tr('web.livePlayer.mpegTs')}</span>}
      </div>

      {zapCh && (
        <div className="zapper">
          <span className="zap-num">{zap?.typed ?? zapCh.number ?? ''}</span>
          <span className="zap-logo"><Img src={zapCh.logoUrl} width={160} fallback={<Icon name="tv" size={28} />} /></span>
          <div className="zap-info">
            <strong>{zapCh.name}</strong>
            {zapCh.nowPlaying && (
              <>
                <span>{zapCh.nowPlaying.title}</span>
                <ProgressBar value={programProgress(zapCh.nowPlaying.start, zapCh.nowPlaying.end, now)} />
              </>
            )}
          </div>
          <div className="zap-arrows"><Icon name="chevronUp" /><Icon name="chevronDown" /></div>
        </div>
      )}

      {showList && (
        <aside className="live-list" onClick={(e) => e.stopPropagation()}>
          <div className="queue-head"><h3>{tr('admin.overview.channels')}</h3><button className="btn-icon" onClick={() => setShowList(false)} aria-label={tr('web.livePlayer.closeTheChannelList')}><Icon name="x" /></button></div>
          <ul>
            {lineup.map((c) => (
              <li key={c.id}>
                <button className={`live-list-item ${c.id === channelId ? 'current' : ''}`} onClick={() => navigate(`/watch/live/${c.id}`, { replace: true })} aria-current={c.id === channelId ? 'true' : undefined}>
                  <span className="ch-num">{c.number ?? ''}</span>
                  <span className="ch-logo"><Img src={c.logoUrl} width={80} fallback={<span className="ch-logo-text">{c.name.slice(0, 3)}</span>} /></span>
                  <span className="ch-info">
                    <span className="ch-name">{c.name}</span>
                    {c.nowPlaying && <span className="ch-now">{c.nowPlaying.title}</span>}
                    {c.nowPlaying && <ProgressBar value={programProgress(c.nowPlaying.start, c.nowPlaying.end, now)} />}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>
      )}

      <div className="player-bottom" onClick={(e) => e.stopPropagation()}>
        {catchup ? (
          <div className="player-seek-row">
            <span className="player-time">{formatClock(positionMs)}</span>
            <SeekBar positionMs={positionMs} durationMs={durMs || catchupDur * 60000} onSeek={(ms) => { if (castingRef.current) castRef.current.seek(ms / 1000); else if (videoRef.current) videoRef.current.currentTime = ms / 1000; }} />
            <span className="player-time">{formatClock(durMs || catchupDur * 60000)}</span>
          </div>
        ) : nowProg ? (
          <div className="live-now">
            <div className="live-now-text">
              <span className="live-now-kicker"><span className="live-pill small"><span className="live-dot" /> {tr('web.livePlayer.live')}</span> {Math.max(1, Math.round((new Date(nowProg.end).getTime() - now) / 60000))} {tr('web.peekCard.minLeft')}</span>
              <strong>{nowProg.title}</strong>
              {(nowProg.subtitle || nowProg.episodeNum) && <span className="live-now-sub">{[nowProg.episodeNum, nowProg.subtitle].filter(Boolean).join(' · ')}</span>}
            </div>
            <div className="live-now-bar">
              <span className="tabular">{formatTime(nowProg.start)}</span>
              <ProgressBar value={programProgress(nowProg.start, nowProg.end, now)} label={tr('web.livePlayer.programmeProgress')} />
              <span className="tabular">{formatTime(nowProg.end)}</span>
            </div>
            {nextProg && (
              <button className="live-next" onClick={() => navigate(`/livetv/guide?program=${encodeURIComponent(nextProg.id)}`)} title={tr('web.livePlayer.openInTheGuide')}>
                <span className="live-next-label">{tr('web.livePlayer.next')} {formatTime(nextProg.start)}</span> <span className="live-next-title">{nextProg.title}</span>
              </button>
            )}
          </div>
        ) : null}
        <div className="player-controls">
          <div className="pc-left">
            <button className="btn-icon btn-icon-lg" onClick={togglePlay} aria-label={paused ? tr('common.play') : tr('player.pause')}><Icon name={paused ? 'play' : 'pause'} size={30} /></button>
            <button className="btn-icon" onClick={() => startZap(-1)} aria-label={tr('web.livePlayer.channelUp')} title={tr('web.livePlayer.channelUp2')}><Icon name="chevronUp" size={24} /></button>
            <button className="btn-icon" onClick={() => startZap(1)} aria-label={tr('web.livePlayer.channelDown')} title={tr('web.livePlayer.channelDown2')}><Icon name="chevronDown" size={24} /></button>
            <VolumeControl volume={volume} muted={muted} onVolume={setVolume} onMute={setMuted} />
          </div>
          <div className="pc-right">
            {!catchup && channel?.hasArchive && nowProg && (
              <button className="btn btn-glass btn-sm" onClick={() => navigate(catchupLink(channelId, nowProg))}><Icon name="rewind10" size={16} /> {tr('web.livePlayer.startOver')}</button>
            )}
            {catchup && <button className="btn btn-glass btn-sm" onClick={() => navigate(`/watch/live/${channelId}`, { replace: true })}><span className="live-dot" /> {tr('web.livePlayer.goLive')}</button>}
            {canDvr && nowProg && !catchup && (
              <button className="btn btn-glass btn-sm" onClick={recordNow} disabled={!!nowProg.recordingId}>
                <Icon name="record" size={12} className="text-danger" /> {nowProg.recordingId ? tr('web.livePlayer.recording') : tr('web.livePlayer.record')}
              </button>
            )}
            {ccCount > 0 && (
              <button className={`btn-icon ${ccOn ? 'active' : ''}`} onClick={() => setCcOn((x) => !x)} aria-label={ccOn ? tr('web.livePlayer.turnCaptionsOff') : tr('web.livePlayer.turnCaptionsOn')} aria-pressed={ccOn} title={tr('web.livePlayer.captionsC')}><Icon name="subtitles" size={22} /></button>
            )}
            <button className={`btn-icon ${showList ? 'active' : ''}`} onClick={() => setShowList((s) => !s)} aria-label={tr('web.sourceForm.channelList')} aria-expanded={showList} title={tr('web.livePlayer.channelsL')}><Icon name="list" size={22} /></button>
            <button className="btn-icon" onClick={() => navigate('/livetv/guide')} aria-label={tr('nav.guide')} title={tr('nav.guide')}><Icon name="guide" size={22} /></button>
            {!catchup && <button className="btn-icon" onClick={() => navigate(`/watch/multiview?ch=${encodeURIComponent(channelId)}`)} aria-label={tr('web.livePlayer.multiview')} title={tr('web.livePlayer.multiview')}><Icon name="grid" size={22} /></button>}
            {(cast.available || cast.connected) && (
              <button
                className={`btn-icon ${cast.connected ? 'active' : ''}`}
                onClick={cast.toggle}
                aria-label={cast.connected ? tr('web.castMenu.stopCastingTo', { value: cast.deviceName ?? tr('web.livePlayer.yourCastDevice') }) : tr('web.livePlayer.castToADevice')}
                title={cast.connected ? tr('web.livePlayer.castingTo', { value: cast.deviceName ?? tr('web.livePlayer.yourCastDevice') }) : tr('web.livePlayer.cast')}
              >
                <Icon name="cast" size={22} />
              </button>
            )}
            {!casting && 'pictureInPictureEnabled' in document && document.pictureInPictureEnabled && (
              <button className="btn-icon" onClick={() => void videoRef.current?.requestPictureInPicture().catch(() => {})} aria-label={tr('player.pip')} title={tr('player.pip')}><Icon name="pip" size={22} /></button>
            )}
            <button className="btn-icon" onClick={toggleFs} aria-label={fullscreen ? tr('web.livePlayer.exitFullscreen') : tr('player.fullscreen')} title={tr('web.livePlayer.fullscreenF')}><Icon name={fullscreen ? 'fullscreenExit' : 'fullscreen'} size={22} /></button>
          </div>
        </div>
      </div>
    </div>
  );
}
