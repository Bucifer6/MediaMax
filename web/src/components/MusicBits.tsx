import { Fragment, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { AcoustIdCandidate, ArtistCredit, IdentifyResponse, Item, RequestStatus } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useToast } from '../state/toast';
import { Badge, Spinner } from './ui';
import { Icon } from './Icon';
import { t as tr } from '../i18n';
import { conflictStatus, releaseAction } from '../utils/madeForYou';
export { ExplicitBadge } from './ExplicitBadge';
import '../styles/music.css';

/** Release type labels (MusicBrainz primary / secondary types). */
const TYPE_LABEL: Record<string, string> = {
  get album() { return tr('web.smartListModal.album'); }, ep: 'EP', get single() { return tr('web.musicBits.single'); }, get live() { return tr('nav.live'); }, get compilation() { return tr('web.musicBits.compilation'); }, get soundtrack() { return tr('web.musicBits.soundtrack'); }, get remix() { return tr('web.musicBits.remix'); }, get demo() { return tr('web.musicBits.demo'); },
  get broadcast() { return tr('web.musicBits.broadcast'); }, get other() { return tr('web.search.other'); }, get 'dj-mix'() { return tr('web.musicBits.djMix'); }, get mixtape() { return tr('web.musicBits.mixtape'); }, get spokenword() { return tr('web.musicBits.spokenWord'); }, get interview() { return tr('web.musicBits.interview'); }, get audiobook() { return tr('item.audiobook'); },
};
export const releaseTypeLabel = (t: string) => TYPE_LABEL[t] ?? t.replace(/\b\w/g, (c) => c.toUpperCase());
/** MusicBrainz release statuses other than "official". */
const STATUS_LABEL: Record<string, () => string> = {
  promotion: () => tr('web.musicBits.releaseStatus.promotion'), bootleg: () => tr('web.musicBits.releaseStatus.bootleg'),
  'pseudo-release': () => tr('web.musicBits.releaseStatus.pseudoRelease'), withdrawn: () => tr('web.musicBits.releaseStatus.withdrawn'),
  cancelled: () => tr('web.musicBits.releaseStatus.cancelled'),
};
const releaseStatusLabel = (s: string) => STATUS_LABEL[s.toLowerCase()]?.() ?? releaseTypeLabel(s);

/** Badges for an album's release types ("EP", "Live", "Compilation"); plain albums show none unless `all`. */
export function ReleaseTypeBadges({ types, all = false }: { types?: string[] | null; all?: boolean }) {
  const list = (types ?? []).filter((t, i) => all || i > 0 || t !== 'album');
  if (!list.length) return null;
  return <>{list.map((t) => <Badge key={t} className="badge-outline release-badge">{releaseTypeLabel(t)}</Badge>)}</>;
}

/**
 * Request an album by its MusicBrainz release-group id (Lidarr), or its request's status: Requested, In Lidarr or
 * Available. Used by the discography's "Missing from your library", by New releases and by "Missing from this chart".
 */
export function AlbumRequestButton({ mbid, title, status, isAdmin, onStatus, disabled }: {
  mbid: string;
  title: string;
  /** The request's status, or 'busy' while the page sends one (Request all). */
  status?: RequestStatus | 'busy' | null;
  isAdmin: boolean;
  /** Told the new status after a request from this button (the page's other rows for the album follow it). */
  onStatus?: (status: RequestStatus) => void;
  /** Not pressable now (the page is sending Request all, which may include this album). */
  disabled?: boolean;
}) {
  const toast = useToast();
  const [local, setLocal] = useState<RequestStatus | 'busy' | null>(null);
  const st = local ?? status ?? null;
  const request = async () => {
    setLocal('busy');
    try {
      const r = await api.requests.create({ mediaType: 'album', externalId: mbid, title });
      setLocal(r.status);
      onStatus?.(r.status);
      toast.success(r.status === 'pending' ? tr('web.artistMusic.requested', { title }) : tr('web.artistMusic.sentToLidarr', { title }));
    } catch (e) {
      // Already requested, or already in the library (409): show that instead of an error.
      const settled = conflictStatus(e);
      setLocal(settled);
      if (settled) onStatus?.(settled);
      else toast.error(e);
    }
  };
  const action = st === 'busy' ? 'request' : releaseAction(st);
  if (action !== 'request') {
    return <Badge tone={action === 'available' ? 'success' : 'accent'} className="missing-status">{action === 'requested' ? tr('settings.listenbrainz.requested') : action === 'available' ? tr('web.discoverCards.available') : tr('web.artistMusic.inLidarr')}</Badge>;
  }
  return (
    <button className="btn btn-sm" onClick={() => void request()} disabled={st === 'busy' || disabled} data-nav>
      {st === 'busy' ? <Spinner size={14} /> : <Icon name={isAdmin ? 'download' : 'plus'} size={14} />} {isAdmin ? tr('web.artistMusic.monitorInLidarr') : tr('web.yourDjPanel.request')}
    </button>
  );
}

/** "A feat. B & C" with each credited artist linking to its library page (others as plain text). */
export function ArtistCredits({ credits, fallback, className }: { credits?: ArtistCredit[] | null; fallback?: string | null; className?: string }) {
  if (!credits?.length) return fallback ? <span className={className}>{fallback}</span> : null;
  return (
    <span className={`artist-credits ${className ?? ''}`}>
      {credits.map((c, i) => (
        <Fragment key={`${c.name}-${i}`}>
          {c.artistId ? <Link to={`/item/${c.artistId}`} onClick={(e) => e.stopPropagation()}>{c.name}</Link> : <span>{c.name}</span>}
          {c.joinPhrase || (i < credits.length - 1 ? ', ' : '')}
        </Fragment>
      ))}
    </span>
  );
}

const MB = 'https://musicbrainz.org';

/** "View on MusicBrainz" / ListenBrainz / AcoustID links for an artist, album or track that has the ids. */
export function MusicBrainzLinks({ item }: { item: Item }) {
  const ids = item.externalIds ?? {};
  const links: { href: string; label: string }[] = [];
  if (item.type === 'artist' && ids.musicbrainzArtist) {
    links.push({ href: `${MB}/artist/${ids.musicbrainzArtist}`, get label() { return tr('web.songId.musicbrainz'); } });
    links.push({ href: `https://listenbrainz.org/artist/${ids.musicbrainzArtist}/`, label: 'ListenBrainz' });
  }
  if (item.type === 'album') {
    if (ids.musicbrainzRelease) links.push({ href: `${MB}/release/${ids.musicbrainzRelease}`, get label() { return tr('web.musicBits.musicbrainzRelease'); } });
    if (ids.musicbrainzReleaseGroup) links.push({ href: `${MB}/release-group/${ids.musicbrainzReleaseGroup}`, label: ids.musicbrainzRelease ? tr('web.musicBits.releaseGroup') : tr('web.songId.musicbrainz') });
  }
  if (item.type === 'track') {
    if (ids.musicbrainzRecording) links.push({ href: `${MB}/recording/${ids.musicbrainzRecording}`, get label() { return tr('web.songId.musicbrainz'); } });
    if (ids.musicbrainzRecording) links.push({ href: `https://listenbrainz.org/player/?recording_mbids=${ids.musicbrainzRecording}`, label: 'ListenBrainz' });
    if (ids.acoustid) links.push({ href: `https://acoustid.org/track/${ids.acoustid}`, get label() { return tr('admin.musicIdentification.acoustid'); } });
  }
  if (!links.length) return null;
  return (
    <div className="mb-links">
      {links.map((l) => (
        <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer" className="chip" data-nav>
          <Icon name="external" size={13} /> {l.label === 'MusicBrainz' ? tr('web.musicBits.viewOnMusicbrainz') : l.label}
        </a>
      ))}
    </div>
  );
}

/** Album facts from tags / MusicBrainz: original year, label, catalogue number, barcode. */
export function AlbumFacts({ item }: { item: Item }) {
  const m = item.music;
  if (!m) return null;
  const rows: [string, string][] = [];
  if (m.originalYear && m.originalYear !== item.year) rows.push([tr('web.musicBits.originallyReleased'), String(m.originalYear)]);
  if (m.label) rows.push([tr('web.musicBits.recordLabel'), m.label + (m.catalogNumber ? ` · ${m.catalogNumber}` : '')]);
  if (m.releaseStatus && m.releaseStatus !== 'official') rows.push([tr('admin.guideAdmin.status'), releaseStatusLabel(m.releaseStatus)]);
  if (m.barcode) rows.push([tr('web.musicBits.barcode'), m.barcode]);
  if (!rows.length) return null;
  return <>{rows.map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}</>;
}

const pct = (s: number) => `${Math.round(s * 100)}%`;

/** Fix match for tracks: fingerprint the file (Chromaprint) and look it up on AcoustID; nothing is written to the file. */
export function IdentifyBySound({ item, onDone, onCancel }: { item: Item; onDone: (i: Item) => void; onCancel: () => void }) {
  const toast = useToast();
  const [res, setRes] = useState<IdentifyResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.music.identifyStored(item.id).then(setRes).catch((e) => setError((e as Error).message));
  }, [item.id]);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setRes(await api.music.identify(item.id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const apply = async (c: AcoustIdCandidate) => {
    const key = `${c.acoustid}:${c.recordingMbid}`;
    setApplying(key);
    try {
      const updated = await api.music.applyIdentify(item.id, c);
      toast.success(tr('web.musicBits.identifiedAsTitle', { title: c.title ?? tr('web.musicBits.aMusicbrainzRecording') }));
      onDone(updated);
    } catch (e) {
      toast.error(e);
    } finally {
      setApplying(null);
    }
  };

  const credit = (c: AcoustIdCandidate) => c.artists.map((a, i) => a.name + (i < c.artists.length - 1 ? a.joinPhrase || ', ' : '')).join('');
  return (
    <div className="fm-panel identify-panel">
      <div className="fm-head">
        <button className="btn btn-sm btn-ghost" onClick={onCancel}><Icon name="arrowLeft" size={14} /> {tr('player.back')}</button>
        <span className="muted small">{tr('web.musicBits.listensToTheFirst')}</span>
      </div>
      {res && !res.available ? (
        <div className="service-note"><Icon name="info" size={18} /> <span>{res.reason}</span></div>
      ) : (
        <button className="btn btn-primary" onClick={() => void run()} disabled={busy || !res}>
          {busy ? <Spinner size={16} /> : <Icon name="audio" size={16} />} {res?.candidates.length ? tr('web.musicBits.listenAgain') : tr('web.itemModals.identifyBySound')}
        </button>
      )}
      {error && <p className="small" style={{ color: 'var(--c-danger)' }}>{error}</p>}
      <div className="fm-results">
        {busy && <div className="center-pad"><Spinner /> <span className="muted">{tr('web.musicBits.fingerprinting')}</span></div>}
        {!busy && res?.available && res.candidates.length === 0 && <p className="muted center-pad">{tr('web.musicBits.noMatchesYetPress')}</p>}
        {!busy && res?.candidates.map((c) => {
          const key = `${c.acoustid}:${c.recordingMbid}`;
          return (
            <button key={key} className="fm-result" onClick={() => void apply(c)} disabled={!!applying || (!c.title && !c.recordingMbid)}>
              <span className={`score-pill ${c.score >= 0.9 ? 'high' : c.score >= 0.6 ? 'mid' : 'low'}`} title={tr('web.musicBits.acoustidMatchScore')}>{pct(c.score)}</span>
              <span className="fm-text">
                <strong>{c.title ?? tr('web.musicBits.unnamedRecording')}</strong>
                <small className="muted">{[credit(c), c.releaseGroup ? `${c.releaseGroup.title}${c.releaseGroup.type ? ` (${releaseTypeLabel(c.releaseGroup.type)})` : ''}` : null].filter(Boolean).join(' · ') || tr('web.musicBits.noMusicbrainzDataLinked')}</small>
                <small className="muted mono">AcoustID {c.acoustid.slice(0, 8)}{c.recordingMbid ? ` ${tr('web.musicBits.recording', { value: c.recordingMbid.slice(0, 8) })}` : ''}</small>
              </span>
              <span className="spacer" />
              {applying === key ? <Spinner size={18} /> : <Icon name="check" size={16} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
