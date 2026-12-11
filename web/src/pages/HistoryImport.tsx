import { useEffect, useState, type FormEvent } from 'react';
import type { ImportSource, SelfImportJob, SelfImportPlexPin, SelfImportPlexServer } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useToast } from '../state/toast';
import { useAsync, useServerEvent } from '../hooks';
import { Badge, Field, Segmented, Skeleton, Spinner, Switch } from '../components/ui';
import { Icon } from '../components/Icon';
import { t as tr } from '../i18n';

const LABEL: Record<ImportSource, string> = { plex: 'Plex', jellyfin: 'Jellyfin', emby: 'Emby' };

/**
 * Settings → Services → Import my watch history: bring your own watched titles, resume points, favourites and play
 * history from Plex (sign in with a plex.tv/link code), Jellyfin or Emby (your username and password there, used once).
 */
export function HistoryImportCard() {
  const toast = useToast();
  const info = useAsync(() => api.historyImport.info(), []);
  const [source, setSource] = useState<ImportSource>('plex');
  const [job, setJob] = useState<SelfImportJob | null>(null);
  const [url, setUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState<SelfImportPlexPin | null>(null);
  const [servers, setServers] = useState<SelfImportPlexServer[] | null>(null);
  const [serverId, setServerId] = useState('');
  const [want, setWant] = useState({ importWatched: true, importResume: true, importFavorites: true, importHistory: true });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (info.data?.job) setJob(info.data.job);
  }, [info.data]);
  useServerEvent((ev) => {
    if (ev.type === 'selfImport.updated') setJob(ev.job);
  });

  // Wait for the Plex code to be linked, then list the account's servers.
  useEffect(() => {
    if (!pin || servers) return;
    const ends = Date.parse(pin.expiresAt);
    const t = window.setInterval(async () => {
      if (Date.now() > ends) {
        window.clearInterval(t);
        setPin(null);
        toast.error(tr('web.historyImport.plexCodeExpired'));
        return;
      }
      try {
        const st = await api.historyImport.plexPinState(pin.pinId);
        if (!st.linked) return;
        window.clearInterval(t);
        setServers(st.servers);
        setServerId(st.servers.find((x) => x.owned)?.id ?? st.servers[0]?.id ?? '');
      } catch {
        /* keep waiting */
      }
    }, 3000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin, servers]);

  const running = job?.status === 'running';
  const pickSource = (s: ImportSource) => {
    setSource(s);
    setPin(null);
    setServers(null);
  };
  const startPlex = async () => {
    setBusy(true);
    try {
      setServers(null);
      setPin(await api.historyImport.plexPin());
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  const run = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    try {
      const body = source === 'plex'
        ? { source, pinId: pin?.pinId, serverId, ...want }
        : { source, url: url.trim() || undefined, username: username.trim(), password, ...want };
      const started = await api.historyImport.run(body);
      // A quick failure can come by server event before this reply: keep the finished state, not "running".
      setJob((cur) => (cur?.id === started.id && cur.status !== 'running' ? cur : started));
      setPassword('');
      if (source === 'plex') {
        setPin(null);
        setServers(null);
      }
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  const d = info.data;
  const options = (
    <div className="switch-group">
      <Switch checked={want.importWatched} onChange={(v) => setWant({ ...want, importWatched: v })} label={tr('web.historyImport.watched')} />
      <Switch checked={want.importResume} onChange={(v) => setWant({ ...want, importResume: v })} label={tr('web.historyImport.inProgress')} />
      {source !== 'plex' && <Switch checked={want.importFavorites} onChange={(v) => setWant({ ...want, importFavorites: v })} label={tr('web.historyImport.favourites')} />}
      <Switch checked={want.importHistory} onChange={(v) => setWant({ ...want, importHistory: v })} label={tr('web.historyImport.playHistory')} hint={tr('web.historyImport.playHistoryHint')} />
    </div>
  );

  return (
    <div className="settings-card service-card">
      <div className="service-head">
        <span className="service-logo" aria-hidden="true"><Icon name="download" size={18} /></span>
        <div className="service-title">
          <h2>{tr('web.historyImport.title')}</h2>
          <p className="muted">{tr('web.historyImport.intro')}</p>
        </div>
        {running && <Badge tone="primary"><Spinner size={12} /> {tr('web.historyImport.running')}</Badge>}
      </div>
      {info.loading && !d ? <Skeleton h={60} /> : !d ? null : !d.enabled ? (
        <div className="service-note"><Icon name="info" size={18} /> <span>{tr('web.historyImport.turnedOff')}</span></div>
      ) : (
        <>
          <Segmented<ImportSource> value={source} onChange={pickSource} label={tr('web.historyImport.from')} options={(['plex', 'jellyfin', 'emby'] as ImportSource[]).map((s) => ({ value: s, label: LABEL[s] }))} />
          {source === 'plex' ? (
            !pin ? (
              <p><button className="btn btn-primary" onClick={startPlex} disabled={busy || running}>{tr('web.historyImport.signInWithPlex')}</button></p>
            ) : !servers ? (
              <div className="service-note">
                <Spinner size={18} />
                <span>
                  {tr('web.historyImport.plexLinkStep')} <strong className="mono" style={{ fontSize: '1.4em', letterSpacing: '0.15em' }}>{pin.code}</strong>
                  {' · '}<a href={pin.authUrl} target="_blank" rel="noreferrer noopener">{tr('web.historyImport.openPlexSignIn')}</a>
                </span>
              </div>
            ) : !servers.length ? (
              <p className="form-error">{tr('web.historyImport.noPlexServers')}</p>
            ) : (
              <>
                <Field label={tr('web.historyImport.plexServer')}>
                  <select className="select" value={serverId} onChange={(e) => setServerId(e.target.value)}>
                    {servers.map((x) => <option key={x.id} value={x.id}>{x.name}{x.owned ? ` (${tr('web.historyImport.yours')})` : ''}</option>)}
                  </select>
                </Field>
                {options}
                <p><button className="btn btn-primary" onClick={() => void run()} disabled={busy || running || !serverId}>{tr('web.historyImport.start')}</button></p>
              </>
            )
          ) : (
            <form onSubmit={run}>
              <Field label={tr('web.historyImport.serverAddress')} hint={d.configured[source] ? tr('web.historyImport.addressOptional') : tr('web.historyImport.addressHint')}>
                <input className="input" type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder={source === 'jellyfin' ? 'https://jellyfin.example.com' : 'https://emby.example.com'} required={!d.configured[source]} />
              </Field>
              <div className="form-row">
                <Field label={tr('web.historyImport.username', { service: LABEL[source] })}>
                  <input className="input" autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} required />
                </Field>
                <Field label={tr('web.historyImport.password', { service: LABEL[source] })} hint={tr('web.historyImport.passwordHint')}>
                  <input className="input" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
                </Field>
              </div>
              {options}
              <p><button className="btn btn-primary" type="submit" disabled={busy || running || !username.trim()}>{tr('web.historyImport.start')}</button></p>
            </form>
          )}
          {job && <JobSummary job={job} />}
        </>
      )}
    </div>
  );
}

function JobSummary({ job }: { job: SelfImportJob }) {
  if (job.status === 'running') return <p className="muted"><Spinner size={14} /> {job.phase}…</p>;
  if (job.status === 'error') return <p className="form-error">{tr('web.historyImport.failed', { service: LABEL[job.source] })}: {job.error}</p>;
  return (
    <div className="service-note" style={{ display: 'block' }}>
      <p><Icon name="check" size={16} /> {tr('web.historyImport.done', { server: job.serverName ?? LABEL[job.source], watched: job.watched, resume: job.resume, favorites: job.favorites, history: job.history })}</p>
      {job.unmatched > 0 && (
        <details>
          <summary>{tr('web.historyImport.notFound', { n: job.unmatched })}</summary>
          <ul className="small muted">{job.unmatchedSamples.map((x) => <li key={x}>{x}</li>)}</ul>
        </details>
      )}
      {job.notes.length > 0 && <ul className="small muted">{job.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
    </div>
  );
}
