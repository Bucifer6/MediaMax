import { useEffect, useSyncExternalStore } from 'react';
import type { Item } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { realtime } from '../api/ws';
import { useToast } from '../state/toast';
import { likeStore, toggleLike } from '../utils/like';
import { Icon } from './Icon';
import { t as tr } from '../i18n';

/** A heart that likes a song (it joins Liked Songs). Optimistic; every heart for the same item stays in step. */
export function LikeButton({ item, size = 'md', className = '' }: { item: Pick<Item, 'id' | 'userData'>; size?: 'sm' | 'md'; className?: string }) {
  const toast = useToast();
  useEffect(() => realtime.subscribe((ev) => { if (ev.type === 'userdata.updated') likeStore.set(ev.itemId, ev.userData.favorite); }), []);
  const fav = useSyncExternalStore(likeStore.subscribe, () => likeStore.get(item.id) ?? item.userData?.favorite ?? false);
  const label = fav ? tr('music.unlike') : tr('music.like');
  return (
    <button
      type="button"
      className={`btn-icon like-btn ${size === 'sm' ? 'btn-icon-sm' : ''} ${fav ? 'liked' : ''} ${className}`}
      aria-pressed={fav}
      aria-label={label}
      title={label}
      onClick={(e) => { e.stopPropagation(); void toggleLike(item.id, fav, api.items.setFavorite, (err) => toast.error(err)); }}
    >
      <Icon name={fav ? 'heartFill' : 'heart'} size={size === 'sm' ? 16 : 20} />
    </button>
  );
}
