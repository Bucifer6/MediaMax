import { useSyncExternalStore } from 'react';
import { damageReport } from './damage';
import { useSession } from './session';

const idle = { subscribe: () => () => {}, read: () => false };

export function useDamageReport(id?: string | null) {
  const { api } = useSession();
  const state = api && id ? damageReport(api, id) : idle;
  return useSyncExternalStore(state.subscribe, state.read);
}
