import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { DiscoverResult, MediaRequest, RequestMediaType, RequestOptions, RequestQuotaKind, RequestTvInfo, SeasonMode } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { seerrApi } from '../api/seerr';
import { ApiRequestError, errorMessage } from '../api/client';
import { useToast } from '../state/toast';
import { useAsync } from '../hooks';
import { Badge, Dropdown, Field, Img, Modal, Skeleton, Spinner } from './ui';
import { Icon, type IconName } from './Icon';
import { notifyRequestsChanged, parseSeasons } from '../utils/requests';
import { formatLocale, t as tr } from '../i18n';
import { DiscoverTrailer, hasDiscoverTrailer } from './DiscoverTrailer';
import '../styles/requests.css';

export const TYPE_LABEL: Record<RequestMediaType, string> = { get movie() { return tr('roulette.movie'); }, show: 'TV', get artist() { return tr('item.artist'); }, get album() { return tr('web.smartListModal.album'); }, get book() { return tr('web.itemDetail.book'); } };
export const TYPE_ICON: Record<RequestMediaType, IconName> = { movie: 'film', show: 'shows', artist: 'music', album: 'music', book: 'book' };
export const keyOf = (r: DiscoverResult) => `${r.mediaType}:${r.externalId ?? r.tmdbId}`;
const quotaKindOf = (t: RequestMediaType): RequestQuotaKind => (t === 'movie' ? 'movie' : t === 'show' ? 'show' : t === 'book' ? 'book' : 'music');

/** May the viewer request this kind at all (permissions from /requests/options)? */
export function canRequestType(opts: RequestOptions | null, t: RequestMediaType): boolean {
  if (!opts) return true;
  const p = opts.permissions;
  if (!p) return t === 'movie' ? opts.movies : t === 'show' ? opts.shows : t === 'book' ? opts.books : opts.music;
  const k = t === 'movie' ? 'movie' : t === 'show' ? 'show' : t === 'book' ? 'book' : 'music';
  return p[k] !== 'none';
}

/** Friendly text for the errors POST /requests can return. */
export function requestErrorText(e: unknown): string {
  if (e instanceof ApiRequestError) {
    if (e.status === 429) return tr('web.discoverCards.quotaReached', { message: e.message });
    if (e.status === 409) return tr('web.discoverCards.alreadyRequestedOrAvailable', { message: e.message });
    if (e.status === 400 && /tmdb/i.test(e.message)) return tr('web.discoverCards.tmdbIsntConfiguredOn', { message: e.message });
    if (e.status === 403) return e.message || tr('web.discoverCards.requestsAreTurnedOff');
  }
  return errorMessage(e);
}

export interface CardActions {
  onRequest: (r: DiscoverResult) => void;
  onWatchlist?: (r: DiscoverResult) => void;
  onBlacklist?: (r: DiscoverResult) => void;
}

export function DiscoverCard({ r, opts, actions }: { r: DiscoverResult; opts: RequestOptions | null; actions: CardActions }) {
  const [trailer, setTrailer] = useState(false);
  const withTrailer = hasDiscoverTrailer(r);
  const status = r.requestStatus && r.requestStatus !== 'declined' ? r.requestStatus : null;
  const square = r.mediaType === 'artist' || r.mediaType === 'album';
  const allowed = canRequestType(opts, r.mediaType) && !r.blacklisted;
  const moreSeasons = r.mediaType === 'show' && !!r.availableItemId && allowed && /^\d+$/.test(r.tmdbId);
  const art = (
    <div className="card-art" style={square ? { aspectRatio: '1 / 1' } : undefined}>
      <Img src={r.posterUrl} width={260} alt={r.title} fallback={<div className="card-fallback"><Icon name={TYPE_ICON[r.mediaType]} size={28} /><span>{r.title}</span></div>} />
      <span className="discover-type">{TYPE_LABEL[r.mediaType]}</span>
      {r.blacklisted ? (
        <span className="discover-badge"><Badge tone="danger"><Icon name="ban" size={12} /> {tr('web.discoverCards.blacklisted')}</Badge></span>
      ) : r.availableItemId ? (
        <span className="discover-badge"><Badge tone="success"><Icon name="check" size={12} /> {tr('web.discoverCards.inLibrary')}</Badge></span>
      ) : status ? (
        <span className="discover-badge"><Badge tone={status === 'pending' ? 'warning' : 'primary'}>{status === 'pending' ? tr('web.discoverCards.pending') : status === 'available' ? tr('web.discoverCards.available') : tr('settings.listenbrainz.requested')}</Badge></span>
      ) : null}
    </div>
  );
  const sub = [r.subtitle, r.year, r.rating ? `★ ${r.rating.toFixed(1)}` : null].filter(Boolean).join(' · ');
  const video = r.mediaType === 'movie' || r.mediaType === 'show';
  const menu = [
    ...(video && actions.onWatchlist && /^\d+$/.test(r.tmdbId) ? [{ label: r.onWatchlist ? tr('web.discoverCards.removeFromWatchlist') : tr('web.discoverCards.addToWatchlist'), icon: (r.onWatchlist ? 'heartFill' : 'heart') as IconName, onClick: () => actions.onWatchlist!(r) }] : []),
    ...(actions.onBlacklist && opts?.canManage ? [{ label: r.blacklisted ? tr('web.discoverCards.removeFromBlacklist') : tr('web.requests.blacklist'), icon: 'ban' as IconName, onClick: () => actions.onBlacklist!(r) }] : []),
  ];
  return (
    <div className={`card card-poster discover-card ${r.blacklisted ? 'is-blacklisted' : ''}`} style={{ width: '100%' }}>
      <div style={{ position: 'relative' }}>
        {r.availableItemId ? (
          <Link to={`/item/${r.availableItemId}`} className="discover-art-link" data-nav title={tr('web.discoverCards.titleInYourLibrary', { title: r.title })}>{art}</Link>
        ) : (
          <button type="button" className="discover-art-link" onClick={() => actions.onRequest(r)} data-nav title={status || !allowed ? r.title : tr('web.discoverCards.request', { title: r.title })} disabled={!!status || !allowed}>
            {art}
          </button>
        )}
        {(menu.length > 0 || withTrailer) && (
          <div className="disc-card-tools">
            {withTrailer && (
              <button className="btn-icon" onClick={() => setTrailer(true)} aria-label={tr('web.discoverCards.watchTrailer', { title: r.title })} title={tr('common.trailer')}>
                <Icon name="video" size={16} />
              </button>
            )}
            {menu.length > 0 && (
              <Dropdown
                trigger={({ onClick }) => <button className={`btn-icon ${r.onWatchlist ? 'on' : ''}`} onClick={onClick} aria-label={tr('web.discoverCards.moreForTitle', { title: r.title })}><Icon name={r.onWatchlist ? 'heartFill' : 'more'} size={16} /></button>}
                items={menu}
              />
            )}
          </div>
        )}
        {trailer && <DiscoverTrailer target={r} onClose={() => setTrailer(false)} />}
      </div>
      <div className="card-meta">
        <div className="card-title" title={r.title}>{r.title}</div>
        <div className="card-sub" title={sub}>{sub || ' '}</div>
      </div>
      {moreSeasons ? (
        <button className="btn btn-sm discover-action" onClick={() => actions.onRequest(r)}><Icon name="plus" size={14} /> {tr('web.discoverCards.requestSeasons')}</button>
      ) : r.availableItemId ? (
        <Link to={`/item/${r.availableItemId}`} className="btn btn-sm discover-action"><Icon name="play" size={14} /> {tr('web.requests.view')}</Link>
      ) : status ? (
        <span className="btn btn-sm discover-action" aria-disabled="true"><Icon name="clock" size={14} /> {status === 'pending' ? tr('web.discoverCards.pending') : tr('settings.listenbrainz.requested')}</span>
      ) : allowed ? (
        <button className="btn btn-sm btn-primary discover-action" onClick={() => actions.onRequest(r)}><Icon name="plus" size={14} /> {tr('web.yourDjPanel.request')}</button>
      ) : null}
    </div>
  );
}

/** Watchlist / blacklist actions with optimistic updates, shared by Discover and person pages. */
export function useCardActions(update: (r: DiscoverResult, patch: Partial<DiscoverResult>) => void, onRequest: (r: DiscoverResult) => void): CardActions {
  const toast = useToast();
  return {
    onRequest,
    onWatchlist: async (r) => {
      try {
        if (r.onWatchlist) {
          await seerrApi.removeWatchlist(r.mediaType, r.tmdbId);
          update(r, { onWatchlist: false });
          toast.success(tr('web.discoverCards.removedTitleFromYour', { title: r.title }));
        } else {
          const w = await seerrApi.addWatchlist(r);
          update(r, { onWatchlist: true, ...(w.requestId ? { requestId: w.requestId, requestStatus: r.requestStatus ?? 'pending' } : {}) });
          toast.success(w.requestId ? tr('web.discoverCards.addedToYourWatchlist', { title: r.title }) : tr('web.discoverCards.addedToYourWatchlist2', { title: r.title }));
          if (w.requestId) notifyRequestsChanged();
        }
      } catch (e) {
        toast.error(e);
      }
    },
    onBlacklist: async (r) => {
      try {
        if (r.blacklisted) {
          await seerrApi.removeBlacklist(r.mediaType, r.externalId ?? r.tmdbId);
          update(r, { blacklisted: false });
          toast.success(tr('web.requests.titleCanBeRequested', { title: r.title }));
        } else {
          await seerrApi.addBlacklist({ mediaType: r.mediaType, externalId: r.externalId ?? r.tmdbId, title: r.title });
          update(r, { blacklisted: true });
          toast.success(tr('web.discoverCards.blacklistedTitle', { title: r.title }));
        }
      } catch (e) {
        toast.error(e);
      }
    },
  };
}

const SEASON_MODES: { value: SeasonMode; label: string }[] = [
  { value: 'all', get label() { return tr('web.requests.allSeasons'); } }, { value: 'first', get label() { return tr('web.discoverCards.firstSeason'); } }, { value: 'latest', get label() { return tr('web.discoverCards.latestSeason'); } }, { value: 'specific', get label() { return tr('web.discoverCards.specificSeasons'); } },
];
const SEASON_TONE = { available: 'success', partial: 'accent', requested: 'primary', pending: 'warning', missing: 'muted' } as const;

/** The request dialog: seasons with per-season availability, 4K when permitted, quota, note. */
export function RequestModal({ target, opts, onClose, onDone }: { target: DiscoverResult | null; opts: RequestOptions | null; onClose: () => void; onDone: (r: DiscoverResult, req: MediaRequest) => void }) {
  const toast = useToast();
  const [seasonMode, setSeasonMode] = useState<SeasonMode>('all');
  const [picked, setPicked] = useState<number[]>([]);
  const [seasonText, setSeasonText] = useState('');
  const [monitor, setMonitor] = useState<'all' | 'future'>('all');
  const [also4k, setAlso4k] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [trailer, setTrailer] = useState(false);
  const isShow = target?.mediaType === 'show';
  const tv = useAsync<RequestTvInfo | null>(() => (target && isShow ? seerrApi.tv(target.tmdbId).catch(() => null) : Promise.resolve(null)), [target?.tmdbId, isShow]);
  const quota = useAsync(() => (target ? seerrApi.quota().catch(() => opts?.quotas ?? null) : Promise.resolve(null)), [target]);
  useEffect(() => {
    setSeasonMode('all');
    setPicked([]);
    setSeasonText('');
    setMonitor('all');
    setAlso4k(false);
    setNote('');
    setError(null);
    setTrailer(false);
  }, [target]);
  // Partially available show: preselect the missing seasons.
  const free = (tv.data?.seasons ?? []).filter((s) => s.status === 'missing' || s.status === 'partial').map((s) => s.seasonNumber);
  const someTaken = (tv.data?.seasons ?? []).some((s) => s.status !== 'missing');
  useEffect(() => {
    if (tv.data && someTaken) {
      setSeasonMode('specific');
      setPicked(free);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tv.data]);
  if (!target) return null;
  const type = target.mediaType;
  const useTable = isShow && !!tv.data?.seasons.length;
  const seasons = !isShow || seasonMode !== 'specific' ? [] : useTable ? picked : parseSeasons(seasonText) ?? [];
  const seasonsInvalid = isShow && seasonMode === 'specific' && seasons.length === 0;
  const can4k = (type === 'movie' && opts?.can4k.movie) || (type === 'show' && opts?.can4k.show);
  const level = opts?.permissions ? opts.permissions[type === 'movie' ? 'movie' : type === 'show' ? 'show' : type === 'book' ? 'book' : 'music'] : 'request';
  const q = quota.data?.[quotaKindOf(type)] ?? null;
  const regular = (tv.data?.seasons ?? []).map((s) => s.seasonNumber);
  const units = !isShow ? 1 : seasonMode === 'specific' ? seasons.length : seasonMode === 'all' ? Math.max(1, regular.filter((n) => free.includes(n) || !someTaken).length) : 1;
  const overQuota = !!q && q.remaining !== null && q.remaining < units;
  const nothingLeft = isShow && !!tv.data && free.length === 0 && tv.data.seasons.length > 0;

  const submit = async () => {
    if (seasonsInvalid || overQuota) return;
    setBusy(true);
    setError(null);
    try {
      const req = await api.requests.create({
        tmdbId: target.tmdbId, externalId: target.externalId ?? target.tmdbId, mediaType: type, title: target.title,
        ...(isShow ? { seasonMode, seasons } : {}),
        ...(type === 'artist' ? { monitor } : {}),
        ...(can4k && also4k ? { also4k: true } : {}),
        note: note.trim() || undefined,
      });
      toast.success(req.status === 'pending' ? tr('web.artistMusic.requested', { title: target.title }) : tr('web.discoverCards.approved', { title: target.title, value: req.status === 'processing' ? ` ${tr('web.discoverCards.andSentForDownload')}` : '' }));
      notifyRequestsChanged();
      onDone(target, req);
    } catch (e) {
      setError(requestErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  const unit = isShow ? 'season' : type === 'movie' ? 'movie' : type === 'book' ? 'book' : 'music';
  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={tr(`web.discoverCards.requestType.${type}`)}
      footer={
        <>
          {hasDiscoverTrailer(target) && (
            <button className="btn btn-ghost" style={{ marginRight: 'auto' }} onClick={() => setTrailer(true)} aria-label={tr('web.discoverCards.watchTrailer', { title: target.title })}>
              <Icon name="video" size={16} /> {tr('common.trailer')}
            </button>
          )}
          <button className="btn btn-ghost" onClick={onClose}>{tr('player.cancel')}</button>
          <button className="btn btn-primary" onClick={() => void submit()} disabled={busy || seasonsInvalid || overQuota || nothingLeft}>
            {busy ? <Spinner size={16} /> : <Icon name="plus" size={16} />} {level === 'auto' ? tr('web.yourDjPanel.request') : tr('web.discoverCards.requestNeedsApproval')}
          </button>
        </>
      }
    >
      <div className="request-modal">
        <div className="request-modal-poster"><Img src={target.posterUrl} width={200} alt="" fallback={<Icon name={TYPE_ICON[type]} size={28} />} /></div>
        <div className="form-grid">
          <div>
            <h3 className="request-modal-title">{target.title} {target.year && <span className="muted">({target.year})</span>}</h3>
            {target.subtitle && <p className="muted" style={{ margin: '2px 0 0' }}>{type === 'book' ? tr('web.requests.by') : ''}{target.subtitle}</p>}
            {target.overview && <p className="muted request-modal-overview">{target.overview}</p>}
          </div>
          {isShow && (
            <fieldset className="request-seasons">
              <legend className="field-label">{tr('web.requests.seasons')}</legend>
              {!someTaken && (
                <div className="segmented" role="radiogroup" aria-label={tr('web.requests.seasons')}>
                  {SEASON_MODES.map((m) => (
                    <button key={m.value} type="button" role="radio" aria-checked={seasonMode === m.value} className={seasonMode === m.value ? 'active' : ''} onClick={() => setSeasonMode(m.value)}>{m.label}</button>
                  ))}
                </div>
              )}
              {tv.loading && !tv.data ? <Skeleton h={100} /> : useTable ? (
                <div className="season-wrap">
                  <table className="season-table">
                    <thead><tr><th /><th>{tr('item.season')}</th><th>{tr('item.episodes')}</th><th>{tr('admin.guideAdmin.status')}</th></tr></thead>
                    <tbody>
                      {tv.data!.seasons.map((s) => {
                        const open = s.status === 'missing' || s.status === 'partial';
                        const on = !open ? false : seasonMode === 'specific' ? picked.includes(s.seasonNumber) : seasonMode === 'all' || (seasonMode === 'first' ? s.seasonNumber === regular[0] : s.seasonNumber === regular[regular.length - 1]);
                        return (
                          <tr key={s.seasonNumber} className={open ? '' : 'is-off'}>
                            <td><input type="checkbox" checked={on} disabled={!open} aria-label={s.name} onChange={(e) => {
                              setSeasonMode('specific');
                              const base = seasonMode === 'specific' ? picked : regular.filter((n) => free.includes(n) && (seasonMode === 'all' || (seasonMode === 'first' ? n === regular[0] : n === regular[regular.length - 1])));
                              setPicked((e.target.checked ? [...base, s.seasonNumber] : base.filter((n) => n !== s.seasonNumber)).sort((a, b) => a - b));
                            }} /></td>
                            <td>{s.name}</td>
                            <td>{s.libraryEpisodes ? `${s.libraryEpisodes}/` : ''}{s.episodeCount}</td>
                            <td><Badge tone={SEASON_TONE[s.status]}>{s.status === 'partial' ? tr('web.discoverCards.partlyInLibrary') : s.status === 'available' ? tr('web.discoverCards.inLibrary2') : s.status}</Badge></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : seasonMode === 'specific' && (
                <Field label={tr('web.discoverCards.seasonNumbers')} hint={tr('web.discoverCards.commaSeparatedRangesWork')}>
                  <input className="input" value={seasonText} onChange={(e) => setSeasonText(e.target.value)} placeholder="1, 2" inputMode="numeric" autoFocus />
                </Field>
              )}
              {nothingLeft && <p className="muted">{tr('web.discoverCards.everySeasonIsAlready')}</p>}
            </fieldset>
          )}
          {type === 'artist' && (
            <fieldset className="request-seasons">
              <legend className="field-label">{tr('web.library.albums')}</legend>
              <div className="segmented" role="radiogroup" aria-label={tr('web.discoverCards.albumsToMonitor')}>
                <button type="button" role="radio" aria-checked={monitor === 'all'} className={monitor === 'all' ? 'active' : ''} onClick={() => setMonitor('all')}>{tr('web.requests.allAlbums')}</button>
                <button type="button" role="radio" aria-checked={monitor === 'future'} className={monitor === 'future' ? 'active' : ''} onClick={() => setMonitor('future')}>{tr('web.discoverCards.futureAlbumsOnly')}</button>
              </div>
            </fieldset>
          )}
          {can4k && (
            <label className="check-inline request-4k">
              <input type="checkbox" checked={also4k} onChange={(e) => setAlso4k(e.target.checked)} /> {tr('web.discoverCards.alsoRequestIn4k')}
            </label>
          )}
          {q && !q.exempt && q.limit > 0 && (
            <div className={`quota-note ${overQuota ? 'is-out' : ''}`} role="status">
              <Icon name={overQuota ? 'alert' : 'clock'} size={16} />
              <span>
                {overQuota
                  ? q.remaining ? tr('web.discoverCards.needsSeasonsButLeft', { count: units, remaining: q.remaining }) : tr(`web.discoverCards.usedAllRequests.${unit}`, { limit: q.limit, days: q.days })
                  : tr(`web.discoverCards.requestsLeft.${unit}`, { remaining: q.remaining, count: q.limit, days: q.days, value: isShow && units > 1 ? ` ${tr('web.discoverCards.thisUses', { units })}` : '' })}
                {q.resetsAt && overQuota ? ` ${tr('web.discoverCards.nextOneFreesUp', { toLocaleDateString: new Date(q.resetsAt).toLocaleDateString(formatLocale()) })}` : ''}
              </span>
            </div>
          )}
          {level === 'auto' && <p className="muted" style={{ margin: 0, fontSize: '0.84rem' }}><Icon name="zap" size={13} /> {tr('web.discoverCards.approvedAutomatically')}</p>}
          <Field label={tr('admin.invites.note')} hint={tr('web.discoverCards.optionalForTheAdmins')}>
            <textarea className="textarea" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder={tr('web.discoverCards.eGThe2019')} />
          </Field>
          {error && (
            <div className="callout-warning" role="alert">
              <Icon name="alert" size={18} />
              <p>{error}</p>
            </div>
          )}
        </div>
      </div>
      {trailer && <DiscoverTrailer target={target} onClose={() => setTrailer(false)} />}
    </Modal>
  );
}
