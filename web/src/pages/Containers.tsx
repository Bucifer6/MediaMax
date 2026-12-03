import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/endpoints';
import { useApp } from '../state/app';
import { useToast } from '../state/toast';
import { useAsync } from '../hooks';
import { PosterCard, CardSkeleton } from '../components/Cards';
import { EmptyState, ErrorState, Modal, Field, PageHeader } from '../components/ui';
import { Icon } from '../components/Icon';
import { SmartListModal } from '../components/SmartListModal';
import { t as tr } from '../i18n';
import '../styles/screens-browse.css';

export default function ContainersPage({ kind }: { kind: 'playlists' | 'collections' }) {
  const { user } = useApp();
  const toast = useToast();
  const res = useAsync(() => (kind === 'playlists' ? api.playlists.list() : api.collections.list()), [kind]);
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [smart, setSmart] = useState(false);
  const [title, setTitle] = useState('');
  const [overview, setOverview] = useState('');
  const canCreate = kind === 'playlists' || user?.isAdmin;

  const create = async () => {
    try {
      if (kind === 'playlists') await api.playlists.create({ title });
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
            <button className="btn btn-ghost" onClick={() => setSmart(true)}>
              <Icon name="wand" size={16} /> {kind === 'playlists' ? tr('web.containers.newSmartPlaylist') : tr('web.containers.newSmartCollection')}
            </button>
            <button className="btn btn-primary" onClick={() => setCreating(true)}>
              <Icon name="plus" size={16} /> {kind === 'playlists' ? tr('web.containers.newPlaylist') : tr('web.containers.newCollection')}
            </button>
          </>
        )}
      />
      {res.loading && !res.data ? (
        <div className="grid grid-poster">{Array.from({ length: 8 }).map((_, i) => <CardSkeleton key={i} shape={kind === 'playlists' ? 'square' : 'poster'} />)}</div>
      ) : res.error ? (
        <ErrorState message={res.error} onRetry={res.reload} />
      ) : !res.data?.length ? (
        <EmptyState
          icon={kind === 'playlists' ? 'playlist' : 'collection'}
          title={kind === 'playlists' ? tr('web.containers.noPlaylistsYet') : tr('web.containers.noCollectionsYet')}
          message={kind === 'playlists' ? tr('web.containers.buildPlaylistsFromAny') : tr('web.containers.collectionsGroupRelatedTitles')}
        />
      ) : (
        <div className={`grid grid-${kind === 'playlists' ? 'square' : 'poster'}`}>
          {res.data.map((i) => (
            <div key={i.id} className="grid-cell">
              <PosterCard item={i} width="100%" shape={kind === 'playlists' ? 'square' : 'poster'} />
              {i.smart && <span className="smart-chip" title={tr('web.containers.smartListUpdatesAutomatically')}><Icon name="wand" size={12} /> {tr('item.smart')}</span>}
            </div>
          ))}
        </div>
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
