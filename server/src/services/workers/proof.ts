/**
 * How a server and a computer that is to help it prove to each other who they are, for both programs: each has a pair of keys of its own (Ed25519), signs
 * what the two have said on this very line, and gives its private half to nobody.
 *
 * While a computer asks to join, it first promises its random number (promiseOf) and says it only when it has the server's. So neither side can choose its
 * number to suit the code of six digits that both then show (codeOf), and which people compare. With its number the computer signs all of that (openSays), for
 * only its private half shows that the key is its own. At every later line both prove themselves (serverSays, workerSays) with new random numbers, so that
 * nothing said on one line is good on another one.
 *
 * Every byte of this is fixed: programs of different versions have to work out the same ones. Keys, random numbers, promises and proofs travel as base64url
 * without "=".
 */
import crypto from 'node:crypto';
import net from 'node:net';
import { plainAddress } from '../../util/net.js';

/** The version of the way in which the two find each other, join and prove themselves. */
export const JOIN_PROTOCOL = 1;

/** What the two have told each other on this line. Keys (the public halves) and random numbers are their 32 bytes. */
export interface Talk {
  serverId: string;
  server: Buffer;
  worker: Buffer;
  workerNonce: Buffer;
  serverNonce: Buffer;
  /** What the server says of its end of this line (addressOf). When somebody stands between the two, the worker has reached another one. */
  address: string;
}

/** The private half as PKCS8, the public one as its 32 bytes. */
export function newKeys(): { privateKey: string; publicKey: string } {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  return { privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'), publicKey: publicKey.export({ format: 'jwk' }).x! };
}

/**
 * Whether this is a public key, a random number or a promise as it travels: 32 bytes. (Their last character has two bits too many. Only one way to write them
 * counts, since a computer is known by the text of its key.)
 */
export const isKey = (text: unknown): text is string => typeof text === 'string' && text.length === 43 && Buffer.from(text, 'base64url').toString('base64url') === text;

/** Fields one after the other, each with its length before it, so that none can be taken for a part of the next. */
const pack = (...fields: (string | Buffer)[]): Buffer => Buffer.concat(fields.flatMap((field) => {
  const bytes = Buffer.from(field);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  return [length, bytes];
}));
const hash = (bytes: Buffer): Buffer => crypto.createHash('sha256').update(bytes).digest();

/** What a worker says before its random number. */
export const promiseOf = (worker: Buffer, workerNonce: Buffer): Buffer => hash(pack('vibe worker pairing 1: promise', worker, workerNonce));

/** The six digits that both sides show. */
export function codeOf(t: Talk): string {
  const bytes = hash(pack('vibe worker pairing 1: code', t.worker, t.server, t.workerNonce, t.serverNonce, t.address));
  return String(bytes.readUIntBE(0, 6) % 1_000_000).padStart(6, '0');
}

/** What a worker signs when it says its random number. */
export const openSays = (t: Talk): Buffer => pack('vibe worker pairing 1: open', t.serverId, t.server, t.worker, t.workerNonce, t.serverNonce, t.address);

const lineOf = (who: 'server' | 'worker', t: Talk, last: string): Buffer =>
  pack(`vibe worker line 1: ${who}`, t.serverId, t.server, t.worker, t.workerNonce, t.serverNonce, t.address, last);
/** What the server signs. `state`: what the worker's key is to it. */
export const serverSays = (t: Talk, state: 'known' | 'unknown' | 'removed'): Buffer => lineOf('server', t, state);
/** What the worker signs. `startId`: another one at each start of its program. */
export const workerSays = (t: Talk, startId: string): Buffer => lineOf('worker', t, startId);

export const signed = (bytes: Buffer, privateKey: string): string =>
  crypto.sign(null, bytes, crypto.createPrivateKey({ key: Buffer.from(privateKey, 'base64url'), format: 'der', type: 'pkcs8' })).toString('base64url');

/** Whether the owner of this key has signed these bytes. Whatever has come from the network can be asked about: it never throws. */
export function proves(bytes: Buffer, publicKey: Buffer, signature: unknown): boolean {
  if (typeof signature !== 'string') return false;
  try {
    const key = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicKey.toString('base64url') }, format: 'jwk' });
    return crypto.verify(null, bytes, key, Buffer.from(signature, 'base64url'));
  } catch {
    return false;
  }
}

/**
 * One end of a line, as both sides write it: 192.168.1.20:8484, [fe80::1]:8484. An IPv4 address never in the form of an IPv6 one, and no zone, which is each
 * computer's own name for its network card. '' when the address or the port isn't known, as of a line that is closed already. Two of those are the same text, but
 * nothing says that they are the same end: whoever compares two addresses looks first whether there is one at all.
 */
export function addressOf(ip: string | undefined, port: number | undefined): string {
  if (!ip || !port) return '';
  const address = plainAddress(ip.replace(/%.*$/, '').toLowerCase());
  return net.isIPv6(address) ? `[${address}]:${port}` : `${address}:${port}`;
}
