/**
 * Whether the signed-in user or profile picked a fade length on this phone (src/player/fadeChoice.ts), shared by the
 * music provider and Settings → Playback so both show and play the same fade (crossfade.ts effectiveFadeSec).
 * Read once per user from AsyncStorage when either mounts; false until then, so the phone plays 5 s meanwhile.
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { getJSON, setJSON } from '@/api/storage';
import { FadeChoiceStore, fadeChoiceOwner } from '@/player/fadeChoice';
import { useSession } from './session';

const store = new FadeChoiceStore({ get: (key) => getJSON<unknown>(key, null), set: (key, value) => setJSON(key, value) });

function useOwner(): string | null {
  const { server, user } = useSession();
  return fadeChoiceOwner(server?.id, user?.id);
}

/** Whether a fade was picked on this phone by the signed-in user or profile. */
export function useFadeChosen(): boolean {
  const owner = useOwner();
  useEffect(() => {
    void store.load(owner);
  }, [owner]);
  return useSyncExternalStore(store.subscribe, () => store.get(owner));
}

/** Records that the signed-in user or profile picked a fade in this phone's Crossfade sheet. */
export function useMarkFadeChosen(): () => Promise<void> {
  const owner = useOwner();
  return useCallback(() => store.choose(owner), [owner]);
}
