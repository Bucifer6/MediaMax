import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { PlaylistImportJob, PlaylistImportOpened, PlaylistImportPlaylistResult, PlaylistImportSource, PlaylistImportTrackResult, SourcePlaylistInfo } from '@mediamax/shared';
import { api, type PlaylistImportSignIn } from '../api/endpoints';
import { errorMessage, safeExternalUrl, withToken } from '../api/client';
import { useApp } from '../state/app';
import { useToast } from '../state/toast';
import { useAsync, useServerEvent } from '../hooks';
import { EmptyState, ErrorState, Field, PageHeader, ProgressBar, Skeleton, Spinner } from '../components/ui';
import { Icon, type IconName } from '../components/Icon';
import { t as tr } from '../i18n';
import {
  fileTooBig, fileTooBigText, foundLine, LIKED_ID, MAX_FILE_MB, signInEndedText, signInPollEnded, signInStateText, uploadErrorText, matchNoteText, MAX_PLAYLISTS, moreText, orderPlaylists, pendingSource, percent, phaseText, playlistName, playlistResultLine,
  playlistsCutText, rememberPending, resultName, resultsSummary, runErrorText, openErrorText, truncatedText, selectAll, serviceName, SETTINGS_PATH, signInErrorText, sourceTiles, tileHint, tileTitle,
  toggleSelected, trackLine, unreadableReason, type SourceTile, type TileId,
} from './playlistImportModel';
import '../styles/playlist-import.css';

type SignInTile = 'spotify' | 'tidal' | 'youtube' | 'plex';
/** Where the page is in the flow (a running or finished import is shown over the picker; see `view` below). */
type Flow =
  | { step: 'pick' }
  | { step: 'link' }
  | { step: 'file' }
  | { step: 'redirecting'; source: SignInTile }
  | { step: 'device'; start: Extract<PlaylistImportSignIn, { kind: 'device' }> }
  | { step: 'plex'; start: Extract<PlaylistImportSignIn, { kind: 'plex' }> }
  | { step: 'list'; sessionId: string; source: PlaylistImportSource | null; playlists: SourcePlaylistInfo[] | null; error?: string };

const LOGO: Record<TileId, IconName> = { spotify: 'music', tidal: 'audio', youtube: 'play', plex: 'play', link: 'link', file: 'upload' };
const session = (): Storage | null => {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
};

/**
 * Playlists → Import playlists: bring your own playlists from Spotify, Tidal, YouTube (sign in), Deezer / YouTube
 * (a pasted link), Plex (plex.tv PIN) or an export file. Pick a source → sign in / paste / upload → tick playlists →
 * import (runs on the server, progress here) → results, kept until "Done".
 */
export default function PlaylistImportPage() {
  const { user } = useApp();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const info = useAsync(() => api.playlistImport.info(), []);
  const [job, setJob] = useState<PlaylistImportJob | null>(null);
  const [flow, setFlow] = useState<Flow>({ step: 'pick' });
  const [notice, setNotice] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState('');
  const [file, setFile] = useState<File | null>(null);

  useEffect(() => {
    if (info.data) setJob(info.data.job);
  }, [info.data]);
  useServerEvent((ev) => {
    if (ev.type === 'playlistImport.updated') setJob(ev.job);
  });

  // Back from Spotify / Tidal: `?session=` (signed in) or `?error=` (a short code). Read once, then clean the address.
  const handled = useRef(false);
  useEffect(() => {
    if (handled.current) return;
    const sessionId = params.get('session');
    const error = params.get('error');
    if (!sessionId && !error) return;
    handled.current = true;
    if (sessionId) {
      const store = session();
      setFlow({ step: 'list', sessionId, source: store ? pendingSource(store, sessionId) : null, playlists: null });
    } else if (error) setNotice(signInErrorText(error));
    setParams((p) => { const n = new URLSearchParams(p); n.delete('session'); n.delete('error'); return n; }, { replace: true });
  }, [params, setParams]);

  // A signed-in session: list its playlists.
  const listKey = flow.step === 'list' && flow.playlists === null && !flow.error ? flow.sessionId : null;
  useEffect(() => {
    if (!listKey) return;
    let live = true;
    api.playlistImport.playlists(listKey)
      .then((lists) => live && setFlow((f) => (f.step === 'list' && f.sessionId === listKey ? { ...f, playlists: orderPlaylists(lists) } : f)))
      .catch((e) => live && setFlow((f) => (f.step === 'list' && f.sessionId === listKey ? { ...f, error: errorMessage(e) } : f)));
    return () => { live = false; };
  }, [listKey]);

  // Google device code / Plex PIN: wait for the person to sign in on the other page.
  const waiting = flow.step === 'device' ? flow.start : flow.step === 'plex' ? flow.start : null;
  useEffect(() => {
    if (!waiting) return;
    const source: PlaylistImportSource = waiting.kind === 'device' ? 'youtube' : 'plex';
    const ends = Date.parse(waiting.expiresAt);
    let live = true; // a poll still in flight when the person cancels changes nothing
    const timer = window.setInterval(async () => {
      if (Date.now() > ends) {
        window.clearInterval(timer);
        setFlow({ step: 'pick' });
        setNotice(tr('web.playlistImport.codeExpired'));
        return;
      }
      try {
        const st = await api.playlistImport.signInState(waiting.sessionId);
        if (!live) return;
        if (st.linked) {
          window.clearInterval(timer);
          setFlow({ step: 'list', sessionId: waiting.sessionId, source, playlists: null });
        } else if (st.error) {
          window.clearInterval(timer);
          setFlow({ step: 'pick' });
          setNotice(signInStateText(st));
        }
      } catch (e) {
        // Gone (evicted, server restarted) or import turned off: stop. A network blip or 5xx: keep waiting.
        if (!live || !signInPollEnded(e)) return;
        window.clearInterval(timer);
        setFlow({ step: 'pick' });
        setNotice(signInEndedText());
      }
    }, waiting.kind === 'device' ? 4000 : 3000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [waiting]);

  // Back to this page from the service through the browser's back button (restored from the back/forward cache):
  // the "Opening Spotify…" state would otherwise stay up with nothing to do.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setFlow((f) => (f.step === 'redirecting' ? { step: 'pick' } : f));
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  // While an import runs: progress comes as events; a slow poll covers a dropped connection.
  const running = job?.state === 'running';
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      api.playlistImport.info().then((i) => setJob(i.job)).catch(() => undefined);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [running]);

  const pick = async (tile: SourceTile) => {
    setNotice(null);
    if (tile.kind === 'link' || tile.kind === 'file') {
      setFlow({ step: tile.kind });
      return;
    }
    const source = tile.id as SignInTile;
    setBusy(true);
    try {
      const start = await api.playlistImport.signIn(source);
      if (start.kind === 'redirect') {
        const to = safeExternalUrl(start.url);
        if (!to) throw new Error(tr('web.playlistImport.error.failed'));
        const store = session();
        if (store) rememberPending(store, start.sessionId, source);
        setFlow({ step: 'redirecting', source });
        window.location.assign(to);
        return;
      }
      setFlow(start.kind === 'device' ? { step: 'device', start } : { step: 'plex', start });
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  const opened = (r: PlaylistImportOpened, source: PlaylistImportSource | null) => {
    setNotice(playlistsCutText(r));
    setSelected(r.playlists.length === 1 && r.playlists[0].readable ? [r.playlists[0].id] : []);
    setFlow({ step: 'list', sessionId: r.sessionId, source, playlists: orderPlaylists(r.playlists) });
  };
  const readLink = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      opened(await api.playlistImport.link(url.trim()), null);
      setUrl('');
    } catch (err) {
      toast.show(openErrorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };
  const readFile = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) return;
    if (fileTooBig(file.size)) {
      toast.show(fileTooBigText(), 'error');
      return;
    }
    setBusy(true);
    try {
      opened(await api.playlistImport.file(file), 'file');
      setFile(null);
    } catch (err) {
      toast.show(uploadErrorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };
  const startOver = () => {
    setNotice(null);
    setFlow({ step: 'pick' });
    setSelected([]);
  };
  const run = async () => {
    if (flow.step !== 'list' || !selected.length) return;
    setBusy(true);
    try {
      setJob(await api.playlistImport.run(flow.sessionId, selected));
      setFlow({ step: 'pick' });
      setSelected([]);
      setNotice(null);
    } catch (e) {
      toast.show(runErrorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const dismiss = async () => {
    setBusy(true);
    try {
      await api.playlistImport.dismiss();
      setJob(null);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  const d = info.data;
  let body;
  if (info.loading && !d) body = <Skeleton h={220} />;
  else if (info.error && !d) body = <ErrorState message={info.error} onRetry={info.reload} />;
  else if (!d) body = null;
  else if (!d.enabled) {
    body = (
      <EmptyState
        icon="playlist"
        title={tr('web.playlistImport.notAvailable')}
        message={user?.isKids ? tr('web.playlistImport.notForKids') : user?.isAdmin ? tr('web.playlistImport.turnedOffAdmin') : tr('web.playlistImport.turnedOff')}
        action={user?.isAdmin && !user.isKids ? <Link className="btn" to={SETTINGS_PATH}><Icon name="settings" size={16} /> {tr('admin.serverSettings.serverSettings')}</Link> : undefined}
      />
    );
  } else if (job && running) body = <Progress job={job} />;
  else if (flow.step === 'link') {
    body = (
      <form className="settings-card" onSubmit={readLink}>
        <h2>{tileTitle('link')}</h2>
        <Field label={tr('web.playlistImport.linkLabel')} hint={tr('web.playlistImport.linkHelp')}>
          <input className="input" type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.deezer.com/playlist/… · https://music.youtube.com/playlist?list=…" required autoFocus />
        </Field>
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={startOver}>{tr('web.playlistImport.startOver')}</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !url.trim()}>{busy ? <><Spinner size={16} /> {tr('web.playlistImport.reading')}</> : tr('web.playlistImport.read')}</button>
        </div>
      </form>
    );
  } else if (flow.step === 'file') {
    body = (
      <form className="settings-card" onSubmit={readFile}>
        <h2>{tileTitle('file')}</h2>
        <Field label={tr('web.playlistImport.fileLabel')} hint={`${tr('web.playlistImport.fileHelp')} ${tr('web.playlistImport.fileLimit', { max: MAX_FILE_MB })}`}>
          <input
            className="input" type="file" accept=".csv,.json,.m3u,.m3u8,.xspf,.jspf,.txt,text/csv,application/json" required
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </Field>
        {file && fileTooBig(file.size) && <p className="form-error">{fileTooBigText()}</p>}
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={startOver}>{tr('web.playlistImport.startOver')}</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !file || fileTooBig(file.size)}>{busy ? <><Spinner size={16} /> {tr('web.playlistImport.reading')}</> : tr('web.playlistImport.read')}</button>
        </div>
      </form>
    );
  } else if (flow.step === 'redirecting') {
    body = (
      <div className="settings-card">
        <p className="device-code-wait"><Spinner size={16} /> {tr('web.playlistImport.redirecting', { service: serviceName(flow.source) })}</p>
        <div className="form-actions"><button className="btn btn-ghost" onClick={startOver}>{tr('player.cancel')}</button></div>
      </div>
    );
  } else if (flow.step === 'device') {
    const s = flow.start;
    const link = safeExternalUrl(s.verificationUrl);
    body = (
      <div className="settings-card device-code">
        <h2>{tileTitle('youtube')}</h2>
        <p>{tr('web.playlistImport.deviceStep')}</p>
        {link && <p><a href={link} target="_blank" rel="noreferrer noopener" className="link-strong">{link.replace(/^https?:\/\//, '')} <Icon name="external" size={14} /></a></p>}
        <div className="device-code-value" aria-live="polite">
          {s.userCode}
          <button className="btn-icon" onClick={() => { void navigator.clipboard?.writeText(s.userCode); toast.success(tr('player.codeCopied')); }} aria-label={tr('player.copyCode')}><Icon name="copy" size={18} /></button>
        </div>
        <p className="muted device-code-wait"><Spinner size={14} /> {tr('web.playlistImport.waiting')}</p>
        <div className="form-actions"><button className="btn btn-ghost" onClick={startOver}>{tr('player.cancel')}</button></div>
      </div>
    );
  } else if (flow.step === 'plex') {
    const s = flow.start;
    const link = safeExternalUrl(s.authUrl);
    body = (
      <div className="settings-card device-code">
        <h2>{tileTitle('plex')}</h2>
        <p>{tr('web.playlistImport.plexStep')}</p>
        {link && <p><a href={link} target="_blank" rel="noreferrer noopener" className="link-strong">{tr('web.playlistImport.openPlex')} <Icon name="external" size={14} /></a></p>}
        <div className="device-code-value" aria-live="polite">{s.code}</div>
        <p className="muted device-code-wait"><Spinner size={14} /> {tr('web.playlistImport.waiting')}</p>
        <div className="form-actions"><button className="btn btn-ghost" onClick={startOver}>{tr('player.cancel')}</button></div>
      </div>
    );
  } else if (flow.step === 'list') {
    body = (
      <PlaylistPicker
        source={flow.source}
        playlists={flow.playlists}
        error={flow.error}
        selected={selected}
        onToggle={(id) => setSelected((cur) => toggleSelected(cur, id, flow.playlists ?? []))}
        onAll={() => setSelected(selectAll(flow.playlists ?? []))}
        onNone={() => setSelected([])}
        onBack={startOver}
        onRun={() => void run()}
        busy={busy}
      />
    );
  } else if (job) body = <Results job={job} onDone={() => void dismiss()} busy={busy} />;
  else {
    const tiles = sourceTiles(d.sources, !!user?.isAdmin);
    body = (
      <section className="settings-card" aria-labelledby="pi-choose">
        <h2 id="pi-choose">{tr('web.playlistImport.chooseSource')}</h2>
        <div className="pi-tiles">
          {tiles.map((tile) => <Tile key={tile.id} tile={tile} busy={busy} onPick={() => void pick(tile)} />)}
        </div>
      </section>
    );
  }

  return (
    <div className="page pi-page">
      <PageHeader
        eyebrow={<Link to="/playlists" className="pi-back"><Icon name="chevronLeft" size={14} /> {tr('nav.playlists')}</Link>}
        title={tr('web.playlistImport.title')}
        subtitle={tr('web.playlistImport.intro')}
      />
      {notice && (
        <div className="pi-notice" role="alert">
          <Icon name="alert" size={18} /> <span>{notice}</span>
          <button className="btn-icon" onClick={() => setNotice(null)} aria-label={tr('player.close')}><Icon name="x" size={16} /></button>
        </div>
      )}
      {body}
    </div>
  );
}

function Tile({ tile, busy, onPick }: { tile: SourceTile; busy: boolean; onPick: () => void }) {
  const inner = (
    <>
      <span className={`pi-logo pi-logo-${tile.id}`} aria-hidden="true"><Icon name={LOGO[tile.id]} size={20} /></span>
      <span className="pi-tile-text">
        <strong>{tileTitle(tile.id)}</strong>
        <span className="small">{tileHint(tile)}</span>
      </span>
      {tile.setupLink ? <Icon name="settings" size={16} /> : tile.available && <Icon name="chevronRight" size={16} />}
    </>
  );
  if (tile.setupLink) return <Link to={SETTINGS_PATH} className="pi-tile is-off">{inner}</Link>;
  return <button type="button" className={`pi-tile ${tile.available ? '' : 'is-off'}`} disabled={!tile.available || busy} onClick={onPick}>{inner}</button>;
}

function PlaylistPicker(p: {
  source: PlaylistImportSource | null; playlists: SourcePlaylistInfo[] | null; error?: string; selected: string[]; busy: boolean;
  onToggle: (id: string) => void; onAll: () => void; onNone: () => void; onBack: () => void; onRun: () => void;
}) {
  const lists = p.playlists;
  return (
    <section className="settings-card" aria-labelledby="pi-pick">
      <div className="pi-head">
        <div>
          <h2 id="pi-pick">{tr('web.playlistImport.choosePlaylists')}</h2>
          <p className="muted small">{tr('web.playlistImport.chooseHint', { max: MAX_PLAYLISTS })}</p>
        </div>
        {!!lists?.some((x) => x.readable) && (
          <div className="pi-head-actions">
            <button type="button" className="btn btn-sm btn-ghost" onClick={p.onAll}>{tr('web.playlistImport.selectAll')}</button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={p.onNone} disabled={!p.selected.length}>{tr('web.playlistImport.selectNone')}</button>
          </div>
        )}
      </div>
      {p.error ? (
        <p className="form-error">{p.error}</p>
      ) : !lists ? (
        <div className="pi-list">{[0, 1, 2].map((i) => <Skeleton key={i} h={52} />)}</div>
      ) : !lists.length ? (
        <EmptyState compact icon="playlist" title={tr('web.playlistImport.noPlaylists')} />
      ) : (
        <ul className="pi-list">
          {lists.map((pl) => {
            const on = p.selected.includes(pl.id);
            return (
              <li key={pl.id} className={`pi-row ${pl.readable ? '' : 'is-off'} ${on ? 'is-on' : ''}`}>
                <label>
                  <input type="checkbox" checked={on} disabled={!pl.readable} onChange={() => p.onToggle(pl.id)} />
                  <span className={`pi-row-icon ${pl.id === LIKED_ID ? 'is-liked' : ''}`} aria-hidden="true"><Icon name={pl.id === LIKED_ID ? 'heartFill' : 'playlist'} size={16} /></span>
                  <span className="pi-row-text">
                    <strong>{playlistName(pl)}</strong>
                    {pl.readable ? (
                      pl.trackCount != null && <span className="small muted">{tr('web.playlistImport.songs', { count: pl.trackCount })}</span>
                    ) : (
                      <span className="small pi-reason"><Icon name="lock" size={12} /> <span><strong>{tr('web.playlistImport.cantRead')}</strong> · {unreadableReason(p.source, pl)}</span></span>
                    )}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      <div className="form-actions">
        <button type="button" className="btn btn-ghost" onClick={p.onBack}>{tr('web.playlistImport.startOver')}</button>
        <button type="button" className="btn btn-primary" onClick={p.onRun} disabled={p.busy || !p.selected.length}>
          {p.busy ? <Spinner size={16} /> : <Icon name="download" size={16} />} {p.selected.length ? tr('web.playlistImport.importCount', { count: p.selected.length }) : tr('web.playlistImport.title')}
        </button>
      </div>
    </section>
  );
}

function Progress({ job }: { job: PlaylistImportJob }) {
  const pct = percent(job.progress);
  return (
    <section className="settings-card pi-progress" aria-live="polite">
      <div className="pi-head">
        <h2><Spinner size={18} /> {tr('web.playlistImport.running')}</h2>
        <span className="tabular muted">{pct}%</span>
      </div>
      <p>{phaseText(job.phase)}</p>
      <ProgressBar value={pct} size="lg" label={tr('web.playlistImport.progress')} />
      <p className="muted small">{tr('web.playlistImport.leaveHint')}</p>
    </section>
  );
}

function Results({ job, onDone, busy }: { job: PlaylistImportJob; onDone: () => void; busy: boolean }) {
  const csv = withToken(api.playlistImport.csvUrl());
  const failed = job.state === 'failed';
  const hasLists = job.results.some((r) => r.checkTotal > 0 || r.missingTotal > 0);
  return (
    <section className="settings-card pi-results" aria-labelledby="pi-results">
      <div className="pi-head">
        <div>
          <h2 id="pi-results">{failed ? tr('web.playlistImport.failed') : tr('web.playlistImport.results')}</h2>
          <p className={failed ? 'form-error' : 'muted'}>{resultsSummary(job)}</p>
        </div>
        <div className="pi-head-actions">
          {hasLists && <a className="btn btn-sm" href={csv} download><Icon name="download" size={14} /> {tr('web.playlistImport.downloadCsv')}</a>}
          <button type="button" className="btn btn-sm btn-primary" onClick={onDone} disabled={busy}>{tr('common.done')}</button>
        </div>
      </div>
      {job.results.map((r, i) => <ResultCard key={`${r.sourceId}:${i}`} r={r} csv={csv} />)}
    </section>
  );
}

function ResultCard({ r, csv }: { r: PlaylistImportPlaylistResult; csv: string }) {
  return (
    <article className={`pi-result ${r.error ? 'is-error' : ''}`}>
      <div className="pi-result-head">
        <span className={`pi-row-icon ${r.sourceId === LIKED_ID ? 'is-liked' : ''}`} aria-hidden="true"><Icon name={r.error ? 'alert' : r.sourceId === LIKED_ID ? 'heartFill' : 'playlist'} size={16} /></span>
        <div className="pi-result-text">
          <strong>{resultName(r)}</strong>
          {r.error ? <span className="form-error">{r.error}</span> : (
            <span className={`pi-result-line ${r.playlistId ? '' : 'is-none'}`}>
              <Icon name={r.playlistId ? 'check' : 'info'} size={14} /> <span>{playlistResultLine(r)} <span className="muted">· {foundLine(r)}</span></span>
            </span>
          )}
          {truncatedText(r) && <span className="muted small">{truncatedText(r)}</span>}
        </div>
        {r.playlistId && <Link className="btn btn-sm" to={`/item/${encodeURIComponent(r.playlistId)}`}>{tr('web.playlistImport.openPlaylist')}</Link>}
      </div>
      {r.checkTotal > 0 && (
        <TrackList title={tr('web.playlistImport.checkThese', { count: r.checkTotal })} hint={tr('web.playlistImport.checkHint')} tracks={r.check} total={r.checkTotal} csv={csv} notes />
      )}
      {r.missingTotal > 0 && <TrackList title={tr('web.playlistImport.notInLibrary', { count: r.missingTotal })} tracks={r.missing} total={r.missingTotal} csv={csv} />}
    </article>
  );
}

function TrackList({ title, hint, tracks, total, csv, notes }: { title: string; hint?: string; tracks: PlaylistImportTrackResult[]; total: number; csv: string; notes?: boolean }) {
  const more = moreText(tracks.length, total);
  return (
    <details className="pi-tracks">
      <summary>{title}</summary>
      {hint && <p className="muted small">{hint}</p>}
      <ol>
        {tracks.map((t, i) => (
          <li key={i}>
            <span>{trackLine(t)}</span>
            {notes && t.note && <span className="small pi-note">{matchNoteText(t.note)}</span>}
          </li>
        ))}
      </ol>
      {more && <a className="link-strong small" href={csv} download>{more}</a>}
    </details>
  );
}
