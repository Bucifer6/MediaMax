/**
 * Who this worker is, and which server is its own: the keys by which it is known there (services/workers/proof.ts), and what it has to know of a server to recognise it
 * again. In the settings of its own data folder, as the pause is (guest.ts).
 */
import { db } from '../db.js';
import { getKv, setKv } from '../services/settings.js';
import { isKey, newKeys } from '../services/workers/proof.js';
import { isObject, objectOr } from '../util/misc.js';
import type { ServerAddress } from './main.js';

const KEYS = 'workerIdentity';
const SERVER = 'workerServer';

export interface Keys { privateKey: string; publicKey: string }
const isKeys = (v: unknown): v is Keys => {
  const { privateKey, publicKey }: { [member in keyof Keys]?: unknown } = objectOr(v);
  return typeof privateKey === 'string' && isKey(publicKey);
};
const storeKeys = ({ privateKey, publicKey }: Keys) => setKv(KEYS, { format: 1, privateKey, publicKey });
/** Those of the request that is open now, when it isn't made under this computer's own. */
let ofRequest: Keys | null = null;

/** The computer's own are made when they are needed first. They are only good once they are stored: when that fails this throws. */
export function identity(): Keys {
  if (ofRequest) return ofRequest;
  const kept = getKv<unknown>(KEYS, null);
  if (isKeys(kept)) return kept;
  const keys = newKeys();
  storeKeys(keys);
  return keys;
}

/**
 * The next request comes from another computer, for every server. Only for one that has the same keys as another computer, once somebody has pressed to pair it anew.
 * The new keys are written down with the request (noteAsked) and take the place of the old ones only together with its yes (keepServer): without one this is the same
 * computer as before (forgetAsked). `its`: those of a request that was still open when the program ended.
 */
export function renewIdentity(its: Keys = newKeys()): void {
  ofRequest = its;
}

/** `key`: the public one, by which the server is known. `at`: where it was reached. */
export interface PairedServer { id: string; name: string; key: string; at: ServerAddress }
/** A request to join went there, and nobody knows its answer yet. `until`: when nobody can approve it any more, by the clock on the wall. `keys`: it has some of its own. */
export type AskedServer = PairedServer & { until: number; keys?: Keys };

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
/** This one is the paired server from now on; null: none is. Whatever was asked is over with that, and its address is the stored one, whoever has typed it. */
export function keepServer(s: PairedServer | null): void {
  db.tx(() => {
    if (s && ofRequest) storeKeys(ofRequest);
    store({ paired: s && { ...s, at: { ...s.at, typed: undefined } }, asked: null });
  });
  ofRequest = null;
}

/** null: none, or its time is over. `over`: that one as well. */
export function askedServer({ over = false } = {}): AskedServer | null {
  const { asked } = stored();
  if (!isServer(asked)) return null;
  const { until, keys } = asked as AskedServer;
  return (over || until > Date.now()) && (keys === undefined || isKeys(keys)) ? (asked as AskedServer) : null;
}
/** The paired server stays as it is, beside this one. */
export const noteAsked = (s: AskedServer): void => store({ asked: { ...s, ...(ofRequest && { keys: ofRequest }) } });
/** `its`: only when it is this one that is written down. Without it the request is over in any case, and this computer has its own keys again. */
export function forgetAsked(its?: AskedServer): void {
  if (!its) ofRequest = null;
  const { asked } = stored();
  const { key, until }: Partial<AskedServer> = objectOr(asked);
  if (asked && (!its || (key === its.key && until === its.until))) store({ asked: null });
}
