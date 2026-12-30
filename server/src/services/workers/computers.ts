/**
 * What is stored of the computers that an administrator has approved, and the keys with which this server proves itself to them (proof.ts). Only the rows: what
 * a computer is and does is known to registry.ts, which has those that were paired by the command as well.
 *
 * They have a row of their own. In the other one, `transcodeWorkers`, every record has the hash of a command's key, and older versions of this server fail on
 * one that hasn't. Nor do they lie with what is chosen for them (helpers.ts): that is read at every start of a film, and these hold whole hardware reports.
 */
import { isObject, objectOr } from '../../util/misc.js';
import { getKv, setKv } from '../settings.js';
import { isKey, newKeys } from './proof.js';
import type { WorkerRecord } from './registry.js';

const KV = 'approvedComputers';
/** (The diagnostics file leaves out every row whose name ends in "Key".) */
const KEYS_KV = 'workerServerKey';

/** `publicKey`: by which it is known (proof.ts). `offered`: its devices that were put on the list of Advanced mode, by their keys. */
export type ApprovedComputer = Omit<WorkerRecord, 'keyHash'> & { publicKey: string; approvedBy: string; offered: string[] };

/** So many computers that were removed are known as such: they hear that, and not only that this server doesn't know them. */
const MOST_REMOVED = 50;
interface Removed { publicKey: string; name: string; at: string }

/** The entries of a stored list that have a key by which a computer is known, and a text in each of these members. */
const entriesOf = <T extends { publicKey: string }>(list: unknown, ...texts: (keyof T)[]): T[] =>
  (Array.isArray(list) ? list : []).filter((x): x is T => isObject(x) && isKey((x as Partial<T>).publicKey) && texts.every((name) => typeof (x as Partial<T>)[name] === 'string'));
/**
 * Always two lists, whatever a damaged row has instead, and each computer in them has its key, an id and a name (one that was removed: its key), for the registry
 * relies on those. Everything else in an entry is as it was stored. (A later version can have stored more there, and it stays.)
 */
const stored = (): { format: 1; computers: ApprovedComputer[]; removed: Removed[] } => {
  const row: { computers?: unknown; removed?: unknown } = objectOr(getKv<unknown>(KV, null));
  return { ...row, format: 1, computers: entriesOf<ApprovedComputer>(row.computers, 'id', 'name'), removed: entriesOf<Removed>(row.removed) };
};

export const approvedComputers = (): ApprovedComputer[] => stored().computers;

/** These are the approved computers from now on. `removed`: one that no longer is among them. (One that was removed and is approved again is known again.) */
export function saveApproved(computers: ApprovedComputer[], removed?: { publicKey: string; name: string }): void {
  const now = stored();
  const gone = [...now.removed, ...(removed ? [{ publicKey: removed.publicKey, name: removed.name, at: new Date().toISOString() }] : [])];
  setKv(KV, { ...now, computers, removed: gone.filter((r) => !computers.some((c) => c.publicKey === r.publicKey)).slice(-MOST_REMOVED) });
}

export const computerWithKey = (publicKey: string): ApprovedComputer | null => approvedComputers().find((c) => c.publicKey === publicKey) ?? null;

/** What a computer with this key is to this server. */
export function standing(publicKey: string): 'known' | 'unknown' | 'removed' {
  const { computers, removed } = stored();
  if (computers.some((c) => c.publicKey === publicKey)) return 'known';
  return removed.some((r) => r.publicKey === publicKey) ? 'removed' : 'unknown';
}

/**
 * This server's own keys, made when they are needed first. Computers know it by them, so they are only good once they are stored: when that fails this throws.
 */
export function serverKeys(): { privateKey: string; publicKey: string } {
  const { privateKey, publicKey }: { privateKey?: unknown; publicKey?: unknown } = objectOr(getKv<unknown>(KEYS_KV, null));
  if (typeof privateKey === 'string' && isKey(publicKey)) return { privateKey, publicKey };
  const keys = newKeys();
  setKv(KEYS_KV, { format: 1, ...keys });
  return keys;
}
