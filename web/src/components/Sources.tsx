/**
 * Bring your own sources on the web: the stream picker (detail pages), catalog rows from source plugins (Discover)
 * and the simple player for a picked stream. Shown only when the server has source plugins and the admin allowed
 * this user (never on Kids profiles); everything plays through the server (/api/v1/sources/play/<token>).
 */
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import '../styles/player.css';
import type { Item, PlaybackInfo, SourceCatalogRow, SourceStream, SourceStreamsResponse } from '@mediamax/shared';
import { attachStream, type Attached } from '../player/engine';
import { api } from '../api/endpoints';
import { withToken, errorMessage } from '../api/client';
import { useApp } from '../state/app';
import { useToast } from '../state/toast';
import { Icon } from './Icon';
import { Badge, Img, Spinner } from './ui';
import { t as tr } from '../i18n';
import { keepSourceSession } from '../utils/sourceSession';
import '../styles/sources.css';

/** Whether this viewer gets external sources at all. */
export function useSourcesAvailable(): boolean {
  const { system, user } = useApp();
  return !!system?.externalSources && !!user && !user.isKids && (!!user.allowExternalSources || user.isAdmin);
}

const fmtSize = (b: number | null) => (b ? (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.round(b / 1024 ** 2)} MB`) : null);

export function StreamPicker({ item, query }: { item?: Item; query?: { imdbId: string; type: 'movie' | 'episode'; title: string; season?: number; episode?: number } }) {
  const available = useSourcesAvailable();
  const navigate = useNavigate();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<(SourceStreamsResponse & { autoPlayToken?: string | null }) | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [speeds, setSpeeds] = useState<Record<string, string>>({});
  const test = async (s: SourceStream) => {
    setSpeeds((m) => ({ ...m, [s.token]: '…' }));
    try {
      const r = await api.sources.speedtest(s.token);
      setSpeeds((m) => ({ ...m, [s.token]: `${r.mbps} Mbit/s` }));
    } catch (e) {
      setSpeeds((m) => ({ ...m, [s.token]: errorMessage(e) }));
    }
  };
  useEffect(() => {
    if (!open || data) return;
    const ctrl = new AbortController();
    api.sources.streams(item ? { itemId: item.id } : { ...query! }, ctrl.signal).then((d) => {
      setData(d);
      // The viewer's auto-play rule (Settings → Playback → Other sources) picked a stream: play it.
      const auto = d.autoPlayToken ? d.streams.find((s) => s.token === d.autoPlayToken) : undefined;
      if (auto) void play(auto);
    }).catch((e) => {
      toast.show(errorMessage(e));
      setOpen(false);
    });
    return () => ctrl.abort();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!available || (item && item.type !== 'movie' && item.type !== 'episode')) return null;
  const play = async (s: SourceStream) => {
    setBusy(s.token);
    try {
      const p = await api.sources.resolve(s.token);
      const title = item?.title ?? query?.title ?? '';
      navigate(`/watch/source?u=${encodeURIComponent(p.url)}&t=${encodeURIComponent(title)}&m=${encodeURIComponent(p.mimeType)}${p.subtitles.map((x) => `&s=${encodeURIComponent(x.url)}`).join('')}`);
    } catch (e) {
      toast.show(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  if (!open) {
    return <button className="btn btn-glass" onClick={() => setOpen(true)}><Icon name="globe" size={16} /> {tr('web.sources.moreSources')}</button>;
  }
  return (
    <section className="stream-picker" aria-label={tr('web.sources.sources')}>
      <div className="stream-picker-head">
        <strong>{tr('web.sources.sources')}</strong>
        <button className="btn-icon" onClick={() => setOpen(false)} aria-label={tr('web.sources.closeSources')}><Icon name="x" size={16} /></button>
      </div>
      {!data ? <Spinner size={20} /> : (
        <ul>
          {data.local && item && (
            <li className="sp-local">
              <button onClick={() => navigate(`/play/${item.id}`)}><Icon name="play" size={14} /> <strong>{tr('web.sources.yourLibrary')}</strong><span className="muted small">{tr('web.sources.originalFile')}</span></button>
            </li>
          )}
          {data.streams.map((s) => (
            <li key={s.token}>
              <button onClick={() => void play(s)} disabled={!!busy} aria-busy={busy === s.token}>
                {busy === s.token ? <Spinner size={14} /> : <Icon name="play" size={14} />}
                <span className="sp-name">{s.name}</span>
                <span className="sp-badges">
                  {s.quality && <Badge tone="quality">{s.quality}</Badge>}
                  {s.hdr.map((h) => <Badge key={h} tone="quality">{h}</Badge>)}
                  {s.audio.slice(0, 2).map((a) => <Badge key={a} tone="muted">{a}</Badge>)}
                  {fmtSize(s.sizeBytes) && <Badge tone="muted">{fmtSize(s.sizeBytes)}</Badge>}
                  {s.needsResolve && <Badge tone={s.cached ? 'success' : 'muted'}>{s.cached ? tr('web.sources.cached') : tr('web.sources.needsResolving')}</Badge>}
                </span>
                <span className="muted small sp-provider">{s.providerName}{speeds[s.token] ? ` · ${speeds[s.token]}` : ''}</span>
              </button>
              <button className="btn btn-ghost btn-sm sp-speed" onClick={() => void test(s)} disabled={!!busy} title={tr('web.sources.measureHowFastThis')}>{tr('player.speed')}</button>
            </li>
          ))}
          {!data.streams.length && <li className="muted small">{tr('web.sources.noOtherSourcesFound')}</li>}
          {data.errors.map((e) => <li key={e.provider} className="muted small">{e.provider}: {e.message}</li>)}
        </ul>
      )}
    </section>
  );
}

/** Discover: rows from catalog plugins; titles in the library link to them, others open the stream picker. */
export function SourceCatalogs() {
  const available = useSourcesAvailable();
  const [rows, setRows] = useState<SourceCatalogRow[]>([]);
  const [pick, setPick] = useState<SourceCatalogRow['items'][number] | null>(null);
  useEffect(() => {
    if (!available) return;
    api.sources.catalogs().then(setRows).catch(() => setRows([]));
  }, [available]);
  if (!available || !rows.length) return null;
  return (
    <section className="source-catalogs" aria-label={tr('web.sources.fromYourSources')}>
      {rows.map((r) => (
        <div key={r.id} className="source-row">
          <h2 className="section-title">{r.title}</h2>
          <div className="source-row-items">
            {r.items.map((x) => (x.libraryItemId ? (
              <Link key={x.id} to={`/item/${x.libraryItemId}`} className="ext-source-card" title={x.title}>
                {x.posterUrl ? <Img src={x.posterUrl} width={200} alt={x.title} /> : <span className="ext-source-card-fallback">{x.title}</span>}
                <span className="ext-source-card-title">{x.title}</span>
              </Link>
            ) : (
              <button key={x.id} className="ext-source-card" title={x.title} onClick={() => setPick(x)} disabled={!x.imdbId || x.type !== 'movie'}>
                {x.posterUrl ? <Img src={x.posterUrl} width={200} alt={x.title} /> : <span className="ext-source-card-fallback">{x.title}</span>}
                <span className="ext-source-card-title">{x.title}</span>
              </button>
            )))}
          </div>
        </div>
      ))}
      {pick?.imdbId && (
        <div className="source-pick-modal" role="dialog" aria-label={pick.title} onClick={() => setPick(null)}>
          <div onClick={(e) => e.stopPropagation()}>
            <h3>{pick.title}{pick.year ? ` (${pick.year})` : ''}</h3>
            <StreamPicker key={pick.id} query={{ imdbId: pick.imdbId, type: 'movie', title: pick.title }} />
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * /watch/source: a picked stream in the browser's own player (the URL is the server's proxy). Opened with `u` (a stream
 * picked in the stream picker) or with `ref` + `tk` (a plugin's search result: film, episode or live channel, started
 * with POST /sources/start; HLS through hls.js, so live channels play in every browser).
 */
export default function SourcePlayerPage() {
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const ref = sp.get('ref');
  const live = sp.get('live') === '1';
  const [started, setStarted] = useState<{ url: string; token: string; info: PlaybackInfo } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const url = ref ? started?.url ?? '' : sp.get('u') ?? '';
  const ok = /^\/api\/v1\/sources\/play\/[\w-]+$/.test(url);
  const videoRef = useRef<HTMLVideoElement>(null);
  // A search result: start it (its token may have expired: the ref finds it again).
  useEffect(() => {
    if (!ref) return;
    let cancelled = false;
    setFailed(null);
    api.sources.start({ token: sp.get('tk') ?? undefined, ref }).then((pi) => {
      if (cancelled) {
        api.playback.stop(pi.sessionId).catch(() => {});
        return;
      }
      setStarted({ url: pi.url.replace(/\?.*$/, ''), token: pi.sourceToken, info: pi });
    }).catch((e) => !cancelled && setFailed(errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [ref]); // eslint-disable-line react-hooks/exhaustive-deps
  // HLS (live channels) through hls.js; anything else straight into the element.
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !ok) return;
    if (!started?.info.isHls) {
      v.src = withToken(url);
      void v.play().catch(() => undefined);
      return;
    }
    let att: Attached | null = null;
    let gone = false;
    void attachStream(v, started.info, { live: live || started.info.durationMs == null, onFatal: (_k, msg) => setFailed(msg) }).then((a) => {
      if (gone) return a.destroy();
      att = a;
      void v.play().catch(() => undefined);
    });
    return () => {
      gone = true;
      att?.destroy();
    };
  }, [url, ok, started, live]);
  // The stream's play session (stream limit, now playing): kept by stream token while this page is open, ended when it
  // closes (utils/sourceSession.ts). A session id in the URL is never reused: it may be stale after a reload.
  useEffect(() => {
    if (!ok) return;
    const streamToken = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1));
    const keeper = keepSourceSession(streamToken, {
      send: (beat, keepalive) => api.sources.heartbeat(streamToken, beat, keepalive),
      read: () => {
        const v = videoRef.current;
        return {
          positionMs: v ? Math.round(v.currentTime * 1000) : 0,
          durationMs: v && Number.isFinite(v.duration) && v.duration > 0 ? Math.round(v.duration * 1000) : undefined,
          playing: !!v && !v.paused,
        };
      },
      events: window,
    });
    return keeper.release;
  }, [url, ok]);
  return (
    <div className="source-player">
      <div className="source-player-top">
        <button className="btn-icon btn-icon-lg" onClick={() => navigate(-1)} aria-label={tr('player.back')}><Icon name="arrowLeft" size={26} /></button>
        <strong>{sp.get('t')}</strong>
        {(live || (started && started.info.durationMs == null && started.info.isHls)) && <span className="live-pill small"><span className="live-dot" /> {tr('web.livePlayer.live')}</span>}
      </div>
      {failed ? <p className="form-error">{failed}</p> : ref && !started ? <Spinner /> : ok ? (
        // eslint-disable-next-line jsx-a11y/media-has-caption
        <video ref={videoRef} controls autoPlay playsInline>
          {/* The server's subtitle route (same origin, WebVTT), like the stream itself. */}
          {sp.getAll('s').filter((s) => /^\/api\/v1\/sources\/subtitle\/[\w-]+\/\d+$/.test(s)).map((s, i) => (
            <track key={s} src={withToken(s)} kind="subtitles" default={i === 0} />
          ))}
        </video>
      ) : <p className="form-error">{tr('web.sources.thatStreamLinkIs')}</p>}
    </div>
  );
}
