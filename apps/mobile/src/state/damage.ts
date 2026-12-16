import type { MediaMaxClient } from '@/api/client';

// The current session owns this state. A late response from the previous profile
// must never change a button on the new profile, even for the same song.
type Client = Pick<MediaMaxClient, 'damagedState' | 'reportDamaged' | 'cancelDamaged'>;
const sessions = new WeakMap<Client, Map<string, ReturnType<typeof createReport>>>();

function createReport(api: Client, id: string) {
  const listeners = new Set<() => void>();
  let reported = false;
  let pending = false;
  let revision = 0;
  const set = (next: boolean) => {
    reported = next;
    listeners.forEach((notify) => notify());
  };
  return {
    read: () => reported,
    subscribe(notify: () => void) {
      listeners.add(notify);
      if (listeners.size === 1 && !pending) {
        const at = ++revision;
        api.damagedState(id).then((r) => { if (at === revision) set(r.reported); }, () => undefined);
      }
      return () => { listeners.delete(notify); };
    },
    async toggle() {
      if (pending) return;
      ++revision;
      pending = true;
      const was = reported;
      set(!was);
      try {
        await (was ? api.cancelDamaged(id) : api.reportDamaged(id));
        return !was;
      } catch (e) {
        set(was);
        throw e;
      } finally {
        pending = false;
      }
    },
  };
}

export function damageReport(api: Client, id: string) {
  let entries = sessions.get(api);
  if (!entries) sessions.set(api, entries = new Map());
  let report = entries.get(id);
  if (!report) entries.set(id, report = createReport(api, id));
  return report;
}
