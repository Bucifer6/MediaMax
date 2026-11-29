import { useState } from 'react';
import type { LbRecommendationList, LbRecommendedTrack, ListenBrainzStatus } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useToast } from '../state/toast';
import { useAsync } from '../hooks';
import { useMusic } from '../player/music';
import { Row } from './Row';
import { Img, Spinner, Switch, useConfirm } from './ui';
import { Icon } from './Icon';
import { t as tr } from '../i18n';
import '../styles/music.css';

/** Settings → Connected services: ListenBrainz token (write-only), self-hosted server URL, scrobbling and love/hate feedback. */
export function ListenBrainzCard() {
  const toast = useToast();
  const confirm = useConfirm();
  const status = useAsync(() => api.listenbrainz.status(), []);
  const [token, setToken] = useState('');
  const [server, setServer] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const st: ListenBrainzStatus | undefined = status.data;

  const save = async (body: Parameters<typeof api.listenbrainz.save>[0], ok?: string) => {
    setBusy(true);
    try {
      status.setData(await api.listenbrainz.save(body));
      if (ok) toast.success(ok);
      setToken('');
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  const connect = (e: React.FormEvent) => {
    e.preventDefault();
    void save({ token: token.trim() || undefined, serverUrl: server ?? st?.serverUrl ?? null }, tr('settings.connectedTo', { service: 'ListenBrainz' }));
  };
  const disconnect = async () => {
    if (!(await confirm({ get title() { return tr('settings.listenbrainz.disconnectListenbrainz'); }, get message() { return tr('settings.listenbrainz.vibeForgetsYourToken'); }, get confirmLabel() { return tr('settings.disconnect'); }, danger: true }))) return;
    try {
      status.setData(await api.listenbrainz.disconnect());
      toast.success(tr('settings.listenbrainz.listenbrainzDisconnected'));
    } catch (e) {
      toast.error(e);
    }
  };

  return (
    <div className="settings-card service-card" id="listenbrainz">
      <div className="service-head">
        <span className="service-logo lb-logo" aria-hidden="true">{tr('web.ratingBadges.lb')}</span>
        <div>
          <h2>ListenBrainz</h2>
          <p className="muted">{tr('settings.listenbrainz.openSourceListenHistory')}</p>
        </div>
      </div>
      {status.loading && !st ? <Spinner size={18} /> : st?.connected ? (
        <>
          <p>{tr('settings.listenbrainz.connectedAs')} <strong>{st.username ?? tr('settings.listenbrainz.yourAccount')}</strong>{st.serverUrl ? <> {tr('settings.listenbrainz.on')} <span className="mono small">{st.serverUrl}</span></> : null}.</p>
          {st.lastError && <div className="service-note warn"><Icon name="alert" size={18} /> <span>{st.lastError}</span></div>}
          {st.pending > 0 && (
            <div className="service-note"><Icon name="clock" size={18} /> <span>{tr('settings.listenbrainz.pending', { count: st.pending })}</span>
              <button className="btn btn-sm" onClick={async () => status.setData(await api.listenbrainz.flush())}>{tr('settings.listenbrainz.sendNow')}</button>
            </div>
          )}
          <Switch checked={st.scrobble} onChange={(v) => void save({ scrobble: v })} label={tr('settings.listenbrainz.submitListens')} hint={tr('settings.listenbrainz.playingNowWhenA')} disabled={busy} />
          <Switch checked={st.feedback} onChange={(v) => void save({ feedback: v })} label={tr('settings.listenbrainz.sendLovesAndHates')} hint={tr('settings.listenbrainz.favouritesAnd4Ratings')} disabled={busy} />
          <form className="lb-token-row" onSubmit={connect}>
            <input className="input" type="password" autoComplete="off" placeholder={tr('settings.listenbrainz.replaceToken')} value={token} onChange={(e) => setToken(e.target.value)} aria-label={tr('settings.listenbrainz.newUserToken')} />
            <button className="btn" disabled={busy || !token.trim()}>{tr('settings.listenbrainz.replaceToken2')}</button>
          </form>
          <div className="row-gap">
            <button className="btn btn-ghost btn-danger" onClick={() => void disconnect()}><Icon name="x" size={16} /> {tr('settings.disconnect')}</button>
          </div>
        </>
      ) : (
        <form className="lb-connect" onSubmit={connect}>
          <label className="field">
            <span className="field-label">{tr('settings.listenbrainz.userToken')}</span>
            <input className="input" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder={tr('settings.listenbrainz.pasteYourToken')} />
            <span className="field-hint">{tr('settings.listenbrainz.findItOnListenbrainz')} <em>{tr('settings.listenbrainz.userToken')}</em>. {tr('settings.listenbrainz.storedNeverShown')}</span>
          </label>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowAdvanced((v) => !v)}><Icon name={showAdvanced ? 'chevronUp' : 'chevronDown'} size={14} /> {tr('settings.listenbrainz.selfHostedServer')}</button>
          {showAdvanced && (
            <label className="field">
              <span className="field-label">{tr('settings.listenbrainz.apiUrl')}</span>
              <input className="input" value={server ?? ''} onChange={(e) => setServer(e.target.value)} placeholder="https://api.listenbrainz.org" />
              <span className="field-hint">{tr('settings.listenbrainz.leaveEmptyForListenbrainz')}</span>
            </label>
          )}
          <button className="btn btn-primary" disabled={busy || !token.trim()}>{busy ? <Spinner size={16} /> : <Icon name="link" size={16} />} {tr('settings.listenbrainz.connectListenbrainz')}</button>
        </form>
      )}
    </div>
  );
}

const KIND_ORDER: LbRecommendationList['kind'][] = ['weekly-jams', 'daily-jams', 'weekly-exploration', 'cf', 'other'];

/** Music library page: "From ListenBrainz" — the user's generated playlists matched to library tracks. */
export function ListenBrainzRow() {
  const toast = useToast();
  const music = useMusic();
  const res = useAsync(() => api.listenbrainz.recommendations(), []);
  const [tab, setTab] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [requested, setRequested] = useState<Record<string, boolean>>({});
  const data = res.data;
  if (!data?.connected) return null;
  const lists = [...data.lists].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)).filter((l) => l.tracks.length);
  if (!lists.length) {
    return data.error ? <p className="muted small lb-error"><Icon name="alert" size={14} /> {tr('web.listenBrainz.listenbrainzError', { error: data.error })}</p> : null;
  }
  const list = lists.find((l) => l.id === tab) ?? lists[0];
  const inLib = list.tracks.filter((t) => t.item);
  const missing = list.tracks.filter((t) => !t.item);
  const play = (t?: LbRecommendedTrack) => {
    const items = inLib.map((x) => x.item!);
    if (items.length) music.playQueue(items, t ? Math.max(0, items.findIndex((x) => x.id === t.item!.id)) : 0);
  };
  const saveAsPlaylist = async () => {
    setSaving(true);
    try {
      const r = await api.listenbrainz.saveAsPlaylist(list.id);
      toast.success(tr('settings.listenbrainz.savedPlaylist', { count: r.count }));
    } catch (e) {
      toast.error(e);
    } finally {
      setSaving(false);
    }
  };
  const requestArtist = async (t: LbRecommendedTrack) => {
    const mbid = t.artistMbids[0];
    if (!mbid) return;
    try {
      await api.requests.create({ mediaType: 'artist', externalId: mbid, title: t.artist });
      setRequested((s) => ({ ...s, [mbid]: true }));
      toast.success(tr('settings.listenbrainz.requested', { name: t.artist }));
    } catch (e) {
      toast.error(e);
    }
  };
  return (
    <section className="lb-row">
      <div className="lb-row-head">
        <h2 className="section-title"><span className="lb-mark" aria-hidden="true">{tr('web.ratingBadges.lb')}</span> {tr('settings.listenbrainz.fromListenbrainz')}</h2>
        <div className="chip-row">
          {lists.map((l) => (
            <button key={l.id} className={`chip ${l.id === list.id ? 'active' : ''}`} onClick={() => setTab(l.id)} data-nav>{shortTitle(l)}</button>
          ))}
        </div>
        <span className="spacer" />
        <button className="btn btn-sm btn-primary" onClick={() => play()} disabled={!inLib.length} data-nav><Icon name="play" size={14} /> {tr('settings.listenbrainz.playCount', { count: inLib.length })}</button>
        <button className="btn btn-sm" onClick={() => void saveAsPlaylist()} disabled={!inLib.length || saving} data-nav>{saving ? <Spinner size={14} /> : <Icon name="playlist" size={14} />} {tr('settings.listenbrainz.saveAsPlaylist')}</button>
      </div>
      <p className="muted small">{tr('settings.listenbrainz.inLibrary', { count: inLib.length, total: list.tracks.length })}</p>
      {inLib.length > 0 && (
        <Row title="" className="lb-tracks">
          {inLib.map((t) => (
            <button key={t.item!.id} className="lb-track" onClick={() => play(t)} data-nav title={`${t.title} — ${t.artist}`}>
              <span className="lb-track-art"><Img src={t.item!.posterUrl} width={200} fallback={<Icon name="music" size={22} />} /><span className="lb-track-play"><Icon name="play" size={18} /></span></span>
              <strong>{t.item!.title}</strong>
              <small className="muted">{t.item!.music?.displayArtist ?? t.item!.grandparentTitle ?? t.artist}</small>
            </button>
          ))}
        </Row>
      )}
      {missing.length > 0 && (
        <details className="lb-missing">
          <summary>{tr('settings.listenbrainz.notInLibrary', { count: missing.length })}</summary>
          <ul>
            {missing.slice(0, 30).map((t, i) => (
              <li key={`${t.recordingMbid}-${i}`}>
                <span><strong>{t.title || tr('settings.listenbrainz.unknownTrack')}</strong> <span className="muted">— {t.artist || tr('settings.listenbrainz.unknownArtist')}</span></span>
                {data.canRequest && t.artistMbids[0] && (requested[t.artistMbids[0]] ? <span className="muted small"><Icon name="check" size={14} /> {tr('settings.listenbrainz.requested')}</span> : (
                  <button className="btn btn-sm btn-ghost" onClick={() => void requestArtist(t)}><Icon name="plus" size={14} /> {tr('settings.listenbrainz.requestArtist')}</button>
                ))}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function shortTitle(l: LbRecommendationList): string {
  if (l.kind === 'weekly-jams') return tr('web.listenBrainz.weeklyJams');
  if (l.kind === 'weekly-exploration') return tr('web.listenBrainz.weeklyExploration');
  if (l.kind === 'daily-jams') return tr('web.listenBrainz.dailyJams');
  if (l.kind === 'cf') return tr('admin.hardwareDetect.recommended');
  return l.title;
}
