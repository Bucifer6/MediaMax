/**
 * Who this worker is, and which server is its own: the keys by which it is known there (services/workers/proof.ts), and what it has to know of a server to recognise it
 * again. In the settings of its own data folder, as the pause is (guest.ts).
 */
import { getKv, setKv } from '../services/settings.js';
import { isKey, newKeys } from '../services/workers/proof.js';
import { isObject, objectOr } from '../util/misc.js';
import type { ServerAddress } from './main.js';

const KEYS = 'workerIdentity';
const SERVER = 'workerServer';

/** They are only good once they are stored: when that fails this throws. */
const makeKeys = () => {
  const keys = newKeys();
  setKv(KEYS, { format: 1, ...keys });
  return keys;
};
/** Made when they are needed first. */
export function identity(): { privateKey: string; publicKey: string } {
  const { privateKey, publicKey }: { privateKey?: unknown; publicKey?: unknown } = objectOr(getKv<unknown>(KEYS, null));
  return typeof privateKey === 'string' && isKey(publicKey) ? { privateKey, publicKey } : makeKeys();
}

/** From now on this is another computer to every server. Only for one that has the same keys as another computer, once somebody has pressed to pair it anew. */
export function renewIdentity(): void {
  makeKeys();
}

/** `key`: the public one, by which the server is known. `at`: where it was reached. */
export interface PairedServer { id: string; name: string; key: string; at: ServerAddress }
/** A request to join went there, and nobody knows its answer yet. `until`: when nobody can approve it any more, by the clock on the wall. */
export type AskedServer = PairedServer & { until: number };

const isServer = (v: unknown): v is PairedServer => {
  const { id, name, key, at }: { [member in keyof PairedServer]?: unknown } = objectOr(v);
  return typeof id === 'string' && typeof name === 'string' && isKey(key) && isObject(at) && typeof (at as Partial<ServerAddress>).url === 'string';
};
const stored = (): { paired?: unknown; asked?: unknown } => objectOr(getKv<unknown>(SERVER, null));
/** (What a later version has stored there as well stays.) */
const store = (news: { paired?: PairedServer | null; asked: AskedServer | null }) => setKv(SERVER, { paired: null, ...stored(), format: 1, ...news });

/** The server that has approved this computer. */
export function pairedServer(): PairedServer | null {
  const { paired } = stored();
  return isServer(paired) ? paired : null;
}
/** This one is the paired server from now on; null: none is. Whatever was asked is over with that. */
export const keepServer = (s: PairedServer | null): void => store({ paired: s, asked: null });

/** null: none, or its time is over. `over`: that one as well. */
export function askedServer({ over = false } = {}): AskedServer | null {
  const { asked } = stored();
  return isServer(asked) && (over || (asked as AskedServer).until > Date.now()) ? (asked as AskedServer) : null;
}
/** The paired server stays as it is, beside this one. */
export const noteAsked = (s: AskedServer): void => store({ asked: s });
/** `its`: only when it is this one that is written down. */
export function forgetAsked(its?: AskedServer): void {
  const { asked } = stored();
  const { key, until }: Partial<AskedServer> = objectOr(asked);
  if (asked && (!its || (key === its.key && until === its.until))) store({ asked: null });
}
