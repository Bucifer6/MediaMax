import { useState } from 'react';
import type { Item, PlaylistKind } from '@mediamax/shared';
import { PLAYLIST_KINDS } from '@mediamax/shared';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/endpoints';
import { useApp } from '../state/app';
import { useToast } from '../state/toast';
import { useAsync } from '../hooks';
import { PosterCard, CardSkeleton } from '../components/Cards';
import { Avatar, EmptyState, ErrorState, Modal, Field, PageHeader } from '../components/ui';
import { Icon } from '../components/Icon';
import { SmartListModal } from '../components/SmartListModal';
import { MadeForYouExtras } from '../components/MadeForYou';
import { madeForYouVisible } from '../utils/madeForYou';
import { t as tr } from '../i18n';
import '../styles/screens-browse.css';

const KIND_LABEL: Record<PlaylistKind, () => string> = {
  music: () => tr('playlist.kind.music'),
  podcasts: () => tr('playlist.kind.podcasts'),
  audiobooks: () => tr('playlist.kind.audiobooks'),
  video: () => tr('playlist.kind.video'),
};

export default function ContainersPage({ kind }: { kind: 'playlists' | 'collections' }) {
  const { user } = useApp();
  const toast = useToast();
  const res = useAsync(() => (kind === 'playlists' ? api.playlists.list('mine') : api.collections.list()), [kind]);
  // Playlists also list what the server made for this listener and what others shared (both optional rows).
  const made = useAsync(() => (kind === 'playlists' ? api.playlists.list('made').catch(() => []) : Promise.resolve([])), [kind]);
  const sharedBy = useAsync(() => (kind === 'playlists' ? api.playlists.list('shared').catch(() => []) : Promise.resolve([])), [kind]);
  // Made for you also carries the New releases card and, for new listeners, what unlocks the mixes.
  const mfy = useAsync(() => (kind === 'playlists' ? api.music.madeForYou().catch(() => null) : Promise.resolve(null)), [kind]);
  const extras = { newReleases: mfy.data?.newReleases ?? null, locked: mfy.data?.locked ?? [] };
  const hasExtras = madeForYouVisible({ items: [], ...extras });
  const showMade = !!made.data?.length || hasExtras;
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [smart, setSmart] = useState(false);
  const [title, setTitle] = useState('');
  const [overview, setOverview] = useState('');
  const canCreate = kind === 'playlists' || user?.isAdmin;
  // Playlists are kept apart by what they hold (music, podcasts, audiobooks, other media): one tab each, in the URL.
  const [params, setParams] = useSearchParams();
  const asked = params.get('kind');
  const pk: PlaylistKind = (PLAYLIST_KINDS as readonly string[]).includes(asked ?? '') ? (asked as PlaylistKind) : 'music';
  // An empty playlist without a kind yet takes anything, so it shows under every tab.
  const ofKind = (l: Item[] | null | undefined) => (l ?? []).filter((p) => !p.playlistKind || p.playlistKind === pk);
  const mine = ofKind(res.data);
  const sharedOfKind = ofKind(sharedBy.data);
  const madeShown = pk === 'music' && showMade;

  const create = async () => {
    try {
      if (kind === 'playlists') await api.playlists.create({ title, kind: pk });
      else await api.collections.create({ title, overview: overview || undefined });
      setCreating(false);
      setTitle('');
      setOverview('');
      res.reload();
      toast.success(tr('admin.serverImport.created'));
    } catch (e) {
      toast.error(e);
    }
  };

  return (
    <div className="page containers-page">
      <PageHeader
        title={kind === 'playlists' ? tr('nav.playlists') : tr('nav.collections')}
        subtitle={res.data?.length ? <span className="tabular">{kind === 'playlists' ? tr('web.containers.playlistCount', { count: res.data.length }) : tr('web.containers.collectionCount', { count: res.data.length })}</span> : kind === 'playlists' ? tr('web.containers.yourMixesOfMovies') : tr('web.containers.relatedTitlesGrouped')}
        actions={canCreate && (
          <>
            {kind === 'playlists' && !user?.isKids && (
              <Link className="btn btn-ghost" to="/playlists/import">
                <Icon name="download" size={16} /> {tr('web.playlistImport.title')}
              </Link>
            )}
            <button className="btn btn-ghost" onClick={() => setSmart(true)}>
              <Icon name="wand" size={16} /> {kind === 'playlists' ? tr('web.containers.newSmartPlaylist') : tr('web.containers.newSmartCollection')}
            </button>
            <button className="btn btn-primary" onClick={() => setCreating(true)}>
              <Icon name="plus" size={16} /> {kind === 'playlists' ? tr('web.containers.newPlaylist') : tr('web.containers.newCollection')}
            </button>
          </>
        )}
      />
      {kind === 'playlists' && (
        <div className="segmented pl-kinds" role="radiogroup" aria-label={tr('playlist.kinds')}>
          {PLAYLIST_KINDS.map((k) => (
            <button key={k} role="radio" aria-checked={pk === k} className={pk === k ? 'active' : ''} onClick={() => setParams(k === 'music' ? {} : { kind: k }, { replace: true })}>
              {KIND_LABEL[k]()}
            </button>
          ))}
        </div>
      )}
      {res.loading && !res.data ? (
        <div className="grid grid-poster">{Array.from({ length: 8 }).map((_, i) => <CardSkeleton key={i} shape={kind === 'playlists' ? 'square' : 'poster'} />)}</div>
      ) : res.error ? (
        <ErrorState message={res.error} onRetry={res.reload} />
      ) : !res.data?.length && !(made.data?.length || sharedBy.data?.length) ? (
        <>
          <EmptyState
            icon={kind === 'playlists' ? 'playlist' : 'collection'}
            title={kind === 'playlists' ? tr('web.containers.noPlaylistsYet') : tr('web.containers.noCollectionsYet')}
            message={kind === 'playlists' ? tr('web.containers.buildPlaylistsFromAny') : tr('web.containers.collectionsGroupRelatedTitles')}
          />
          {/* A new listener: what unlocks the mixes (and the New releases card), under the empty state. */}
          {hasExtras && (
            <section aria-labelledby="pl-made-h">
              <h2 className="tp-h2" id="pl-made-h">{tr('web.playlist.madeForYou')}</h2>
              <div className="mfy-extras"><MadeForYouExtras {...extras} /></div>
            </section>
          )}
        </>
      ) : kind === 'playlists' ? (
        <>
          <section aria-labelledby="pl-mine-h">
            <h2 className="tp-h2" id="pl-mine-h">{tr('web.playlist.yourPlaylists')}</h2>
            {mine.length ? (
              <ContainerGrid items={mine} shape="square" />
            ) : (
              <EmptyState icon="playlist" title={tr('playlist.kindEmpty')} message={tr('playlist.kindEmptyMessage')} />
            )}
          </section>
          {madeShown && (
            <section aria-labelledby="pl-made-h">
              <h2 className="tp-h2" id="pl-made-h">{tr('web.playlist.madeForYou')}</h2>
              {!!made.data?.length && <ContainerGrid items={made.data} shape="square" />}
              {hasExtras && <div className="mfy-extras"><MadeForYouExtras {...extras} /></div>}
            </section>
          )}
          {!!sharedOfKind.length && (
            <section aria-labelledby="pl-shared-h">
              <h2 className="tp-h2" id="pl-shared-h">{tr('web.playlist.sharedByOthers')}</h2>
              <ContainerGrid items={sharedOfKind} shape="square" owner />
            </section>
          )}
        </>
      ) : (
        <ContainerGrid items={res.data ?? []} shape="poster" />
      )}
      {canCreate && (
        <SmartListModal
          open={smart}
          onClose={() => setSmart(false)}
          kind={kind === 'playlists' ? 'playlist' : 'collection'}
          onSaved={(it) => { res.reload(); navigate(`/item/${it.id}`); }}
        />
      )}
      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title={kind === 'playlists' ? tr('web.containers.newPlaylist') : tr('web.containers.newCollection')}
        size="sm"
        footer={<><button className="btn btn-ghost" onClick={() => setCreating(false)}>{tr('player.cancel')}</button><button className="btn btn-primary" disabled={!title.trim()} onClick={create}>{tr('admin.serverImport.create')}</button></>}
      >
        <div className="form-grid">
          <Field label={tr('admin.branding.title')}><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus /></Field>
          {kind === 'collections' && <Field label={tr('web.smartListModal.description')}><textarea className="textarea" rows={3} value={overview} onChange={(e) => setOverview(e.target.value)} /></Field>}
        </div>
      </Modal>
    </div>
  );
}

function ContainerGrid({ items, shape, owner }: { items: Item[]; shape: 'square' | 'poster'; owner?: boolean }) {
  return (
    <div className={`grid grid-${shape}`}>
      {items.map((i) => (
        <div key={i.id} className="grid-cell">
          <PosterCard item={i} width="100%" shape={shape} />
          {i.smart && <span className="smart-chip" title={tr('web.containers.smartListUpdatesAutomatically')}><Icon name="wand" size={12} /> {tr('item.smart')}</span>}
          {owner && i.ownerName && (
            <div className="pl-owner"><Avatar name={i.ownerName} size={20} /><span>{tr('web.playlist.byOwner', { name: i.ownerName })}</span></div>
          )}
        </div>
      ))}
    </div>
  );
}
