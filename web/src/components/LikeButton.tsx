import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { Item } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { realtime } from '../api/ws';
import { useToast } from '../state/toast';
import { likeStore, toggleLike } from '../utils/like';
import { Icon } from './Icon';
import { t as tr } from '../i18n';

// One subscription for every heart: a like made on another device updates the hearts we already know about.
realtime.subscribe((ev) => {
  if (ev.type === 'userdata.updated' && likeStore.has(ev.itemId)) likeStore.seed(ev.itemId, ev.userData.favorite);
});

/**
 * A heart that likes a song (it joins Liked Songs). Optimistic; every heart for the same item stays in step.
 * `onChange` hears the optimistic flip and, if the server refuses, the rollback.
 */
export function LikeButton({ item, size = 'md', className = '', onChange }: { item: Pick<Item, 'id' | 'userData'>; size?: 'sm' | 'md'; className?: string; onChange?: (fav: boolean) => void }) {
  const toast = useToast();
  const prop = item.userData?.favorite ?? false;
  const fav = useSyncExternalStore(likeStore.subscribe, () => likeStore.get(item.id) ?? prop);
  // First sight of an item records it; a later fetch that says something different replaces what we remember.
  const seen = useRef<boolean | null>(null);
  useEffect(() => {
    if (seen.current === null) { if (!likeStore.has(item.id)) likeStore.seed(item.id, prop); }
    else if (seen.current !== prop) likeStore.seed(item.id, prop);
    seen.current = prop;
  }, [item.id, prop]);
  const label = fav ? tr('music.unlike') : tr('music.like');
  const click = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (likeStore.isPending(item.id)) return;
    onChange?.(!fav);
    const end = await toggleLike(item.id, fav, api.items.setFavorite, (err) => toast.error(err));
    if (end === fav) onChange?.(fav);
  };
  return (
    <button
      type="button"
      className={`btn-icon like-btn ${size === 'sm' ? 'btn-icon-sm' : ''} ${fav ? 'liked' : ''} ${className}`}
      aria-pressed={fav}
      aria-label={label}
      title={label}
      onClick={(e) => void click(e)}
    >
      <Icon name={fav ? 'heartFill' : 'heart'} size={size === 'sm' ? 16 : 20} />
    </button>
  );
}
