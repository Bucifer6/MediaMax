/**
 * Heart state shared by every LikeButton (track rows, mini player, Now Playing, queue): one value per item id, so a
 * like made anywhere shows everywhere without waiting for a reload. Server `userdata.updated` events feed it too.
 */
const state = new Map<string, boolean>();
const listeners = new Set<() => void>();

export const likeStore = {
  get: (id: string): boolean | undefined => state.get(id),
  set(id: string, fav: boolean) {
    if (state.get(id) === fav) return;
    state.set(id, fav);
    listeners.forEach((fn) => fn());
  },
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  clear() {
    state.clear();
  },
};

/**
 * Flip a heart at once, then confirm with the server; if the server refuses, put it back and report the error.
 * Returns the state the heart ended in.
 */
export async function toggleLike(
  id: string,
  current: boolean,
  setFavorite: (id: string, fav: boolean) => Promise<{ favorite: boolean }>,
  onError: (e: unknown) => void,
): Promise<boolean> {
  likeStore.set(id, !current);
  try {
    const ud = await setFavorite(id, !current);
    likeStore.set(id, ud.favorite);
    return ud.favorite;
  } catch (e) {
    likeStore.set(id, current);
    onError(e);
    return current;
  }
}
