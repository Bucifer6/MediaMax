import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Alert } from 'react-native';
import type { Item } from '@/api/types';
import { useApi } from '@/state/session';
import { likeStore, toggleLike } from '@/state/likes';
import { on } from '@/utils/events';
import { useTheme } from '@/theme';
import { Focusable } from './Focusable';
import { Icon } from './Icon';
import { t as tr } from '@/i18n';

// One subscription for every heart: a like made on another device updates the hearts we already know about.
on('userdata', ({ itemId, userData }) => {
  if (likeStore.has(itemId)) likeStore.seed(itemId, userData.favorite);
});

/**
 * A heart that likes a song (it joins Liked Songs). Optimistic; every heart for the same item stays in step.
 * `onChange` hears the optimistic flip and, if the server refuses, the rollback.
 * `color`/`mutedColor`: for hearts on dark backgrounds (Now Playing).
 */
export function LikeButton({ item, size, color, mutedColor, onChange }: { item: Pick<Item, 'id' | 'userData'>; size?: number; color?: string; mutedColor?: string; onChange?: (fav: boolean) => void }) {
  const t = useTheme();
  const api = useApi();
  const prop = item.userData?.favorite ?? false;
  const fav = useSyncExternalStore(likeStore.subscribe, () => likeStore.get(item.id) ?? prop);
  // First sight of an item records it; a later fetch that says something different replaces what we remember.
  const seen = useRef<boolean | null>(null);
  useEffect(() => {
    if (seen.current === null) {
      if (!likeStore.has(item.id)) likeStore.seed(item.id, prop);
    } else if (seen.current !== prop) likeStore.seed(item.id, prop);
    seen.current = prop;
  }, [item.id, prop]);
  const label = fav ? tr('music.unlike') : tr('music.like');
  const press = async () => {
    if (likeStore.isPending(item.id)) return;
    onChange?.(!fav);
    const end = await toggleLike(item.id, fav, (id, f) => api.setFavorite(id, f), (e) => Alert.alert(e instanceof Error ? e.message : String(e)));
    if (end === fav) onChange?.(fav);
  };
  const px = size ?? (t.isTV ? t.s(24) : 22);
  return (
    <Focusable onPress={() => void press()} ringRadius={999} accessibilityLabel={label} accessibilityState={{ selected: fav }} style={{ padding: t.isTV ? t.s(10) : 8, borderRadius: 999 }}>
      <Icon name={fav ? 'heart' : 'heart-outline'} size={px} color={fav ? color ?? t.colors.primary : mutedColor ?? t.colors.textMuted} />
    </Focusable>
  );
}
