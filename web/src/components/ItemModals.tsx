import { useEffect, useRef, useState } from 'react';
import type { ArtworkKind, ArtworkOptionsResponse, EpisodeOrder, Item, Marker, PlaylistKind, UpdateItemRequest } from '@mediamax/shared';
import { PLAYLIST_KINDS, playlistKindOf } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useToast } from '../state/toast';
import { Field, Img, Modal, Spinner } from './ui';
import { Icon } from './Icon';
import { formatClock, parseClock } from '../utils/format';
import { CONTENT_RATINGS, itemTitle } from '../utils/items';
import { FixMatchPanel, canFixMatch } from './FixMatch';
import { t as tr } from '../i18n';

/* ---------------- Add to playlist / collection ---------------- */
/** The playlist kind most of these items belong in (ties: music, podcasts, audiobooks, other media). */
export function itemsPlaylistKind(items: Item[]): PlaylistKind | undefined {
  const n = new Map<PlaylistKind, number>();
  for (const it of items) n.set(playlistKindOf(it.type), (n.get(playlistKindOf(it.type)) ?? 0) + 1);
  let best: PlaylistKind | undefined;
  for (const k of PLAYLIST_KINDS) if ((n.get(k) ?? 0) > (best ? n.get(best)! : 0)) best = k;
  return best;
}

export function AddToContainerModal({ open, onClose, items, kind }: { open: boolean; onClose: () => void; items: Item[]; kind: 'playlist' | 'collection' }) {
  const toast = useToast();
  const [lists, setLists] = useState<Item[] | null>(null);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const svc = kind === 'playlist' ? api.playlists : api.collections;
  // Playlists hold one kind of media: only the ones of the items' kind are offered, and a new one gets that kind.
  const mediaKind = kind === 'playlist' ? itemsPlaylistKind(items) : undefined;

  useEffect(() => {
    if (!open) return;
    setLists(null);
    (kind === 'playlist' ? api.playlists.list('mine', mediaKind) : api.collections.list()).then((l) => setLists(l.filter((x) => !x.smart && !x.generated))).catch(() => setLists([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, kind, mediaKind]);

  const ids = items.map((i) => i.id);
  const add = async (list: Item) => {
    setBusy(true);
    try {
      await svc.addItems(list.id, ids);
      toast.success(tr('web.itemModals.addedToTitle', { title: itemTitle(list) }));
      onClose();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  const create = async () => {
    if (!title.trim()) return;
    setBusy(true);
    try {
      const list = kind === 'playlist' ? await api.playlists.create({ title: title.trim(), itemIds: ids, kind: mediaKind }) : await svc.create({ title: title.trim(), itemIds: ids });
      toast.success(tr('web.itemModals.createdTitle', { title: list.title }));
      setTitle('');
      onClose();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={kind === 'playlist' ? tr('item.addToPlaylist') : tr('item.addToCollection')} size="sm">
      <form className="inline-form" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <input className="input" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kind === 'playlist' ? tr('web.itemModals.newPlaylistName') : tr('web.itemModals.newCollectionName')} />
        <button className="btn btn-primary" disabled={busy || !title.trim()}>
          <Icon name="plus" size={16} /> {tr('admin.serverImport.create')}
        </button>
      </form>
      <div className="pick-list">
        {lists === null ? (
          <div className="center-pad"><Spinner /></div>
        ) : lists.length === 0 ? (
          <p className="muted center-pad">{kind === 'playlist' ? tr('web.itemModals.noPlaylistsYet') : tr('web.itemModals.noCollectionsYet')}</p>
        ) : (
          lists.map((l) => (
            <button key={l.id} className="pick-item" onClick={() => add(l)} disabled={busy}>
              <span className="pick-art"><Img src={l.posterUrl ?? l.thumbUrl} width={80} fallback={<Icon name={kind === 'playlist' ? 'playlist' : 'collection'} size={18} />} /></span>
              <span className="pick-text">
                <span>{itemTitle(l)}</span>
                <small>{tr('web.itemDetail.items', { count: l.childCount })}</small>
              </span>
              <Icon name="plus" size={16} />
            </button>
          ))
        )}
      </div>
    </Modal>
  );
}

/* ---------------- Change artwork ---------------- */
type ArtKind = ArtworkKind;

/** Kinds a provider can offer alternatives for, by item type (server: services/metadata/artworkOptions.ts kindsFor). */
export function pickableKinds(type: Item['type']): ArtKind[] {
  if (type === 'movie' || type === 'show') return ['poster', 'backdrop', 'logo', 'thumb'];
  if (type === 'season' || type === 'collection') return ['poster', 'backdrop'];
  if (type === 'episode') return ['thumb'];
  return [];
}

/** Language / text label for an option: "EN", "No text". */
const langLabel = (l: string | null) => (l ? l.toUpperCase() : tr('web.artwork.noText'));

export function UploadArtworkModal({ open, onClose, item, onUpdated }: { open: boolean; onClose: () => void; item: Item; onUpdated: (i: Item) => void }) {
  const toast = useToast();
  const pickable = pickableKinds(item.type);
  const [kind, setKind] = useState<ArtKind>(pickable[0] ?? 'poster');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [opts, setOpts] = useState<ArtworkOptionsResponse | null>(null);
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    if (!file) return setPreview(null);
    const u = URL.createObjectURL(file);
    setPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  useEffect(() => {
    setPicked(null);
    setOpts(null);
    if (!open || !pickable.includes(kind)) return;
    let live = true;
    api.items.artworkOptions(item.id, kind).then((r) => live && setOpts(r)).catch((e) => {
      if (!live) return;
      setOpts({ kind, options: [], reason: 'none' });
      toast.error(e);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item.id, kind]);

  const current: Record<ArtKind, string | null> = { poster: item.posterUrl, backdrop: item.backdropUrl, logo: item.logoUrl, thumb: item.thumbUrl };
  const done = (updated: Item) => {
    onUpdated(updated);
    toast.success(tr('web.itemModals.artworkUpdated'));
    setFile(null);
    setPicked(null);
    onClose();
  };
  const submit = async () => {
    if (!file && !picked) return;
    setBusy(true);
    try {
      done(file ? await api.items.uploadImage(item.id, kind, file) : await api.items.chooseArtwork(item.id, kind, picked!));
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  const pickFile = (f: File | null) => {
    setFile(f);
    if (f) setPicked(null);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={tr('web.artwork.title')}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>{tr('player.cancel')}</button>
          <button className="btn btn-primary" onClick={submit} disabled={(!file && !picked) || busy}>
            {busy ? <Spinner size={18} /> : file ? tr('web.profileEditor.upload') : tr('web.artwork.use')}
          </button>
        </>
      }
    >
      <div className="segmented">
        {(['poster', 'backdrop', 'logo', 'thumb'] as ArtKind[]).map((k) => (
          <button key={k} className={kind === k ? 'active' : ''} onClick={() => { setKind(k); pickFile(null); }}>{FIELD_LABELS[k]}</button>
        ))}
      </div>
      {pickable.includes(kind) && (
        <section className="art-choose" aria-label={tr('web.artwork.available')}>
          <h3 className="art-choose-title">{tr('web.artwork.available')}{opts?.options.length ? <span className="muted"> · {opts.options.length}</span> : null}</h3>
          {!opts ? (
            <div className="center-pad"><Spinner /></div>
          ) : opts.options.length === 0 ? (
            <p className="muted small art-choose-empty">{tr(`web.artwork.${opts.reason ?? 'none'}` as 'web.artwork.none')}</p>
          ) : (
            <div className={`art-grid art-grid-${kind}`} role="radiogroup" aria-label={FIELD_LABELS[kind]}>
              {opts.options.map((o) => {
                const on = picked === o.id;
                return (
                  <button
                    key={o.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={`art-opt ${on ? 'on' : ''} ${o.current ? 'current' : ''}`}
                    onClick={() => { setPicked(on ? null : o.id); setFile(null); }}
                    title={[o.source === 'tmdb' ? 'TMDB' : 'fanart.tv', langLabel(o.language), o.width && o.height ? `${o.width}×${o.height}` : ''].filter(Boolean).join(' · ')}
                  >
                    <Img src={o.previewUrl} width={kind === 'poster' ? 240 : 400} />
                    <span className="art-opt-meta">
                      <span>{o.source === 'tmdb' ? 'TMDB' : 'fanart.tv'}</span>
                      <span>{langLabel(o.language)}</span>
                      {o.width ? <span>{o.width}px</span> : null}
                    </span>
                    {o.current && <span className="art-opt-current">{tr('web.artwork.current')}</span>}
                    {on && <span className="art-opt-check" aria-hidden><Icon name="check" size={14} /></span>}
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}
      <label className={`dropzone art-${kind} ${pickable.includes(kind) ? 'dropzone-compact' : ''}`}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files[0];
          if (f) pickFile(f);
        }}
      >
        {preview ? <img src={preview} alt="" /> : !pickable.includes(kind) && current[kind] ? <Img src={current[kind]} width={600} /> : null}
        <span className="dropzone-label">
          <Icon name="upload" size={22} /> {file ? file.name : pickable.includes(kind) ? tr('web.artwork.uploadOwn') : tr('web.itemModals.dropAnImageOr')}
        </span>
        <input type="file" accept="image/*" hidden onChange={(e) => pickFile(e.target.files?.[0] ?? null)} />
      </label>
    </Modal>
  );
}

/* ---------------- Edit metadata ---------------- */
const MARKER_TYPES: Marker['type'][] = ['intro', 'credits', 'recap', 'preview', 'commercial'];
const FIELD_LABELS: Record<string, string> = {
  get title() { return tr('admin.branding.title'); }, get sortTitle() { return tr('web.itemModals.sortTitle'); }, get originalTitle() { return tr('web.itemModals.originalTitle'); }, get tagline() { return tr('admin.branding.tagline'); }, get year() { return tr('web.library.year'); },
  get communityRating() { return tr('roulette.rating'); }, get contentRating() { return tr('web.smartListModal.contentRating'); }, get overview() { return tr('admin.overview.overview'); }, get genres() { return tr('roulette.genres'); }, get studios() { return tr('web.itemModals.studios'); },
  get releaseDate() { return tr('web.library.releaseDate'); }, get people() { return tr('item.castCrew'); }, get trailerUrl() { return tr('common.trailer'); }, get poster() { return tr('web.itemModals.poster'); }, get backdrop() { return tr('web.itemModals.backdrop'); }, get logo() { return tr('admin.branding.logo'); }, get thumb() { return tr('web.itemModals.thumbnail'); },
};

function LockToggle({ locked, onToggle, label }: { locked: boolean; onToggle: () => void; label: string }) {
  return (
    // A span (not a button) so it isn't the label's labelled control: clicking the label text still focuses the input.
    <span
      role="button"
      tabIndex={0}
      className={`lock-toggle ${locked ? 'locked' : ''}`}
      onClick={(e) => { e.preventDefault(); onToggle(); }}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); } }}
      title={locked ? tr('web.itemModals.isLockedMetadataRefreshes', { label }) : tr('web.itemModals.lockSoMetadataRefreshes', { label: label.toLowerCase() })}
      aria-pressed={locked}
      aria-label={locked ? tr('web.itemModals.unlock', { label }) : tr('web.itemModals.lock2', { label })}
    >
      <Icon name="lock" size={12} /> {locked ? tr('web.itemModals.locked') : tr('web.itemModals.lock')}
    </span>
  );
}

export function EditMetadataModal({ open, onClose, item, onUpdated, initialView = 'form' }: { open: boolean; onClose: () => void; item: Item; onUpdated: (i: Item) => void; /** 'match' opens straight on Fix match. */ initialView?: 'form' | 'match' }) {
  const toast = useToast();
  const init = () => ({
    title: item.title,
    sortTitle: item.sortTitle,
    originalTitle: item.originalTitle ?? '',
    year: item.year?.toString() ?? '',
    overview: item.overview ?? '',
    tagline: item.tagline ?? '',
    contentRating: item.contentRating ?? '',
    genres: item.genres.join(', '),
    studios: item.studios.join(', '),
    communityRating: item.communityRating?.toString() ?? '',
  });
  const [f, setF] = useState(init);
  const [markers, setMarkers] = useState<{ type: Marker['type']; start: string; end: string }[]>([]);
  const [locked, setLocked] = useState<Set<string>>(() => new Set(item.lockedFields ?? []));
  const autoLocked = useRef(new Set<string>());
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<'form' | 'match'>('form');
  const [episodeOrder, setEpisodeOrder] = useState<EpisodeOrder>(item.episodeOrder ?? 'aired');
  const [occasion, setOccasion] = useState<'auto' | 'christmas' | 'none'>(item.occasion ?? 'auto');

  useEffect(() => {
    if (!open) return;
    setView(initialView === 'match' && canFixMatch(item) ? 'match' : 'form');
    setEpisodeOrder(item.episodeOrder ?? 'aired');
    setOccasion(item.occasion ?? 'auto');
    setF(init());
    setLocked(new Set(item.lockedFields ?? []));
    autoLocked.current = new Set();
    setMarkers((item.markers ?? []).map((m) => ({ type: m.type, start: formatClock(m.startMs), end: formatClock(m.endMs) })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item.id]);

  const set = (k: keyof ReturnType<typeof init>, v: string) => {
    setF((x) => ({ ...x, [k]: v }));
    // Edited fields lock automatically (once) so a refresh doesn't undo the edit; admins can unlock again.
    if (!autoLocked.current.has(k)) {
      autoLocked.current.add(k);
      setLocked((l) => (l.has(k) ? l : new Set(l).add(k)));
    }
  };
  const toggleLock = (k: string) =>
    setLocked((l) => {
      const n = new Set(l);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  const label = (k: keyof ReturnType<typeof init>, text: string) => (
    <span className="field-label-row">{text} <LockToggle locked={locked.has(k)} onToggle={() => toggleLock(k)} label={text} /></span>
  );
  const formKeys = Object.keys(init());
  const otherLocked = [...locked].filter((k) => !formKeys.includes(k));
  const playable = item.type === 'movie' || item.type === 'episode' || item.type === 'video';

  const submit = async () => {
    const orig = init();
    const body: UpdateItemRequest = {};
    const changed: string[] = [];
    const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
    const num = (s: string) => (s.trim() === '' ? null : Number(s));
    const str = (s: string) => (s.trim() === '' ? null : s.trim());
    (Object.keys(f) as (keyof typeof f)[]).forEach((k) => {
      if (f[k] === orig[k]) return;
      changed.push(k);
      switch (k) {
        case 'title':
        case 'sortTitle':
          body[k] = f[k].trim();
          break;
        case 'year':
        case 'communityRating':
          body[k] = num(f[k]);
          break;
        case 'genres':
        case 'studios':
          body[k] = list(f[k]);
          break;
        default:
          body[k] = str(f[k]);
      }
    });
    if (playable) {
      const parsed: Marker[] = [];
      for (const m of markers) {
        const s = parseClock(m.start);
        const e = parseClock(m.end);
        if (s == null || e == null || e <= s) {
          toast.show(tr('web.itemModals.invalidTypeMarkerTimes', { type: tr(`web.itemModals.marker.${m.type}`) }), 'error');
          return;
        }
        parsed.push({ type: m.type, startMs: s, endMs: e });
      }
      const before = JSON.stringify(item.markers ?? []);
      if (JSON.stringify(parsed) !== before) body.markers = parsed;
    }
    if (item.type === 'show' && episodeOrder !== (item.episodeOrder ?? 'aired')) body.episodeOrder = episodeOrder;
    if ((item.type === 'album' || item.type === 'track') && occasion !== (item.occasion ?? 'auto')) body.occasion = occasion === 'auto' ? null : occasion;
    const lockedList = [...locked];
    const before = [...new Set(item.lockedFields ?? [])];
    // Always send when edits were made (the server otherwise auto-locks every edited field).
    if (changed.length || lockedList.length !== before.length || lockedList.some((k) => !before.includes(k))) body.lockedFields = lockedList;
    if (!Object.keys(body).length) return onClose();
    setBusy(true);
    try {
      const updated = await api.items.update(item.id, body);
      onUpdated(updated);
      toast.success(body.episodeOrder ? tr('web.itemModals.savedReMatchingEpisodes') : tr('web.itemModals.metadataSaved'));
      onClose();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  if (view === 'match') {
    return (
      <Modal open={open} onClose={onClose} title={`${item.type === 'track' ? tr('web.itemModals.identifyBySound') : tr('web.itemModals.fixMatch')} — ${item.title}`} size="lg">
        <FixMatchPanel item={item} onCancel={() => setView('form')} onDone={(i) => { onUpdated(i); onClose(); }} />
      </Modal>
    );
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tr('web.itemModals.editTitle', { title: item.title })}
      size="lg"
      footer={
        <>
          <span className="muted small"><Icon name="lock" size={12} /> {tr('web.itemModals.lockedFieldsAreKept')}</span>
          <span className="spacer" />
          <button className="btn btn-ghost" onClick={onClose}>{tr('player.cancel')}</button>
          <button className="btn btn-primary" onClick={submit} disabled={busy}>{busy ? <Spinner size={18} /> : tr('settings.audio.save')}</button>
        </>
      }
    >
      <div className="form-grid">
        {(canFixMatch(item) || item.type === 'show') && (
          <div className="form-row">
            {item.type === 'show' ? (
              <Field label={tr('web.itemModals.episodeOrder')} hint={tr('web.itemModals.dvdAndAbsoluteOrders')}>
                <select className="select" value={episodeOrder} onChange={(e) => setEpisodeOrder(e.target.value as EpisodeOrder)}>
                  <option value="aired">{tr('web.itemModals.airedOrder')}</option>
                  <option value="dvd">{tr('web.itemModals.dvdOrder')}</option>
                  <option value="absolute">{tr('web.itemModals.absoluteOrderAnime')}</option>
                </select>
              </Field>
            ) : <span />}
            {canFixMatch(item) && (
              <div className="field">
                <span className="field-label">{item.type === 'track' ? tr('web.itemModals.untaggedOrWronglyTagged') : tr('web.itemModals.wrongTitleOrArtwork')}</span>
                <button type="button" className="btn" onClick={() => setView('match')}>{item.type === 'track' ? <><Icon name="audio" size={16} /> {tr('item.identifyBySound')}</> : <><Icon name="search" size={16} /> {tr('item.fixMatch')}</>}</button>
              </div>
            )}
          </div>
        )}
        {(item.type === 'album' || item.type === 'track') && (
          <div className="form-row">
            <Field label={tr('web.itemModals.field.christmas')}>
              <select className="select" value={occasion} onChange={(e) => setOccasion(e.target.value as 'auto' | 'christmas' | 'none')}>
                <option value="auto">{tr('web.itemModals.christmasAuto')}</option>
                <option value="christmas">{tr('web.itemModals.christmasYes')}</option>
                <option value="none">{tr('web.itemModals.christmasNo')}</option>
              </select>
            </Field>
            <span />
          </div>
        )}
        <div className="form-row">
          <Field label={label('title', tr('web.itemModals.field.title'))}><input className="input" value={f.title} onChange={(e) => set('title', e.target.value)} /></Field>
          <Field label={label('sortTitle', tr('web.itemModals.field.sortTitle'))}><input className="input" value={f.sortTitle} onChange={(e) => set('sortTitle', e.target.value)} /></Field>
        </div>
        <div className="form-row">
          <Field label={label('originalTitle', tr('web.itemModals.field.originalTitle'))}><input className="input" value={f.originalTitle} onChange={(e) => set('originalTitle', e.target.value)} /></Field>
          <Field label={label('tagline', tr('web.itemModals.field.tagline'))}><input className="input" value={f.tagline} onChange={(e) => set('tagline', e.target.value)} /></Field>
        </div>
        <div className="form-row form-row-3">
          <Field label={label('year', tr('web.itemModals.field.year'))}><input className="input" type="number" min="1800" max="2200" value={f.year} onChange={(e) => set('year', e.target.value)} /></Field>
          <Field label={label('communityRating', tr('web.itemModals.field.communityRating'))}><input className="input" type="number" step="0.1" min="0" max="10" value={f.communityRating} onChange={(e) => set('communityRating', e.target.value)} /></Field>
          <Field label={label('contentRating', tr('web.itemModals.field.contentRating'))}>
            <input className="input" list="mm-ratings" value={f.contentRating} onChange={(e) => set('contentRating', e.target.value)} />
            <datalist id="mm-ratings">{CONTENT_RATINGS.map((r) => <option key={r} value={r} />)}</datalist>
          </Field>
        </div>
        <Field label={label('overview', tr('web.itemModals.field.overview'))}><textarea className="textarea" rows={5} value={f.overview} onChange={(e) => set('overview', e.target.value)} /></Field>
        <div className="form-row">
          <Field label={label('genres', tr('web.itemModals.field.genres'))} hint={tr('web.itemModals.commaSeparated')}><input className="input" value={f.genres} onChange={(e) => set('genres', e.target.value)} /></Field>
          <Field label={label('studios', tr('web.itemModals.field.studios'))} hint={tr('web.itemModals.commaSeparated')}><input className="input" value={f.studios} onChange={(e) => set('studios', e.target.value)} /></Field>
        </div>
        {otherLocked.length > 0 && (
          <div className="field">
            <span className="field-label">{tr('web.itemModals.otherLockedFields')}</span>
            <div className="badge-row">
              {otherLocked.map((k) => (
                <button key={k} type="button" className="lock-toggle locked" onClick={() => toggleLock(k)} title={tr('web.itemModals.clickToUnlock')}>
                  <Icon name="lock" size={12} /> {FIELD_LABELS[k] ?? k} <Icon name="x" size={12} />
                </button>
              ))}
            </div>
          </div>
        )}
        {playable && (
          <div className="field">
            <span className="field-label">{tr('web.itemModals.markers')} <small className="muted">{tr('web.itemModals.hMmSsOr')}</small></span>
            <div className="marker-list">
              {markers.map((m, i) => (
                <div key={i} className="marker-row">
                  <select className="select" value={m.type} onChange={(e) => setMarkers((ms) => ms.map((x, j) => (j === i ? { ...x, type: e.target.value as Marker['type'] } : x)))}>
                    {MARKER_TYPES.map((t) => <option key={t} value={t}>{tr(`web.itemModals.marker.${t}`)}</option>)}
                  </select>
                  <input className="input" value={m.start} onChange={(e) => setMarkers((ms) => ms.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))} placeholder="0:30" aria-label={tr('web.itemModals.start')} />
                  <span className="muted">→</span>
                  <input className="input" value={m.end} onChange={(e) => setMarkers((ms) => ms.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))} placeholder="1:45" aria-label={tr('web.itemModals.end')} />
                  <button className="btn-icon" onClick={() => setMarkers((ms) => ms.filter((_, j) => j !== i))} aria-label={tr('web.itemModals.removeMarker')}><Icon name="trash" size={16} /></button>
                </div>
              ))}
              <button className="btn btn-sm" onClick={() => setMarkers((ms) => [...ms, { type: ms.some((x) => x.type === 'intro') ? 'credits' : 'intro', start: '', end: '' }])}>
                <Icon name="plus" size={14} /> {tr('web.itemModals.addMarker')}
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
