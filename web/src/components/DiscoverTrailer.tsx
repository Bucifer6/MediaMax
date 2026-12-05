import { useEffect, useState } from 'react';
import type { DiscoverResult } from '@mediamax/shared';
import { seerrApi } from '../api/seerr';
import { trailerEmbed } from '../utils/decide';
import { EmptyState, Modal, Spinner } from './ui';
import { t as tr } from '../i18n';

/** Movies and TMDB shows (numeric TMDB id) can have a trailer; music and books can't. */
export const hasDiscoverTrailer = (r: DiscoverResult) => (r.mediaType === 'movie' || r.mediaType === 'show') && /^\d+$/.test(r.tmdbId);

/** The trailer of a Discover title (not in the library yet), looked up on TMDB by the server and played in a dialog. */
export function DiscoverTrailer({ target, onClose }: { target: DiscoverResult | null; onClose: () => void }) {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    setUrl(undefined);
    if (!target || !hasDiscoverTrailer(target)) return;
    let live = true;
    seerrApi.trailer(target.mediaType as 'movie' | 'show', target.tmdbId).then((r) => live && setUrl(r.url), () => live && setUrl(null));
    return () => {
      live = false;
    };
  }, [target?.mediaType, target?.tmdbId]);
  const embed = url ? trailerEmbed(url) : null;
  return (
    <Modal open={!!target} onClose={onClose} size="xl" className="trailer-modal" title={target ? tr('roulette.trailerOf', { title: target.title }) : tr('common.trailer')}>
      {!target ? null : url === undefined ? (
        <div className="trailer-frame" style={{ display: 'grid', placeItems: 'center' }}><Spinner /></div>
      ) : embed?.kind === 'youtube' ? (
        <iframe className="trailer-frame" src={embed.src} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen title={tr('common.trailer')} />
      ) : (
        <div style={{ padding: 24 }}><EmptyState icon="video" title={tr('web.discoverCards.noTrailer', { title: target.title })} /></div>
      )}
    </Modal>
  );
}
