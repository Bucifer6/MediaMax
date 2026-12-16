/**
 * Heart state shared by every LikeButton (track rows, mini player, Now Playing): one value per item id, so a like made
 * anywhere shows everywhere without waiting for a reload. Server `userdata.updated` events feed it too.
 * Mirrors web/src/utils/like.ts. No React or app imports here so it can be unit tested.
 */
const state = new Map<string, boolean>();
const pending = new Map<string, symbol>();
const listeners = new Set<() => void>();

export const likeStore = {
  get: (id: string): boolean | undefined => state.get(id),
  has: (id: string) => state.has(id),
  isPending: (id: string) => pending.has(id),
  /** Fresh data from the server (an item just fetched): replaces the stored value unless a toggle is in flight. */
  seed(id: string, fav: boolean) {
    if (!pending.has(id)) this.set(id, fav);
  },
  set(id: string, fav: boolean) {
    if (state.get(id) === fav) return;
    state.set(id, fav);
    listeners.forEach((fn) => fn());
  },
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
  /** Forget everything (sign-out, another user or profile): hearts then read from the items they are given. */
  clear() {
    state.clear();
    pending.clear();
    listeners.forEach((fn) => fn());
  },
};

/**
 * Flip a heart at once, then confirm with the server; if the server refuses, put it back and report the error.
 * A second tap while the first is still pending is ignored. Returns the state the heart ended in.
 */
export async function toggleLike(
  id: string,
  current: boolean,
  setFavorite: (id: string, fav: boolean) => Promise<{ favorite: boolean }>,
  onError: (e: unknown) => void,
): Promise<boolean> {
  if (pending.has(id)) return likeStore.get(id) ?? current;
  const request = Symbol();
  pending.set(id, request);
  likeStore.set(id, !current);
  try {
    const ud = await setFavorite(id, !current);
    if (pending.get(id) !== request) return current;
    pending.delete(id);
    likeStore.set(id, ud.favorite);
    return ud.favorite;
  } catch (e) {
    if (pending.get(id) !== request) return current;
    pending.delete(id);
    likeStore.set(id, current);
    onError(e);
    return current;
  }
}
