/** Pure playlist ownership / reorder rules for the playlist screen and cards (kept free of React so they are testable). */
import type { Item } from '@/api/types';

type PlaylistLike = Pick<Item, 'type' | 'mine' | 'generated' | 'smart' | 'shared' | 'ownerName'>;

export interface PlaylistPerms {
  /** The viewer owns this playlist (server-computed `mine`, never a name comparison). */
  owner: boolean;
  /** Plain (not generated, not smart): rename, share and reorder are possible. */
  plain: boolean;
  canShare: boolean;
  canRename: boolean;
  canReorder: boolean;
  canDelete: boolean;
  /** Someone else's shared playlist, or a generated one (Liked Songs, mixes): read-only but can be copied. */
  canCopy: boolean;
}

export function playlistPerms(item: PlaylistLike): PlaylistPerms {
  const isPlaylist = item.type === 'playlist';
  const owner = isPlaylist && !!item.mine;
  const plain = isPlaylist && !item.generated && !item.smart;
  return {
    owner,
    plain,
    canShare: owner && plain,
    canRename: owner && plain,
    canReorder: owner && plain,
    canDelete: owner && !item.generated,
    canCopy: isPlaylist && (!owner || !!item.generated),
  };
}

/** A copy of `list` with the element at `from` moved to `to` (out-of-range moves return the list unchanged). */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const next = list.slice();
  const [x] = next.splice(from, 1);
  next.splice(to, 0, x);
  return next;
}
