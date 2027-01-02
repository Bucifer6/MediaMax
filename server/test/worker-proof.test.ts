// How the server and a computer that wants to help it prove to each other who they are (workers/proof.ts): the bytes, exactly, since both programs have to
// make the same ones for years; the code of six digits that people compare; and that nothing else than the right proof is taken for one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { addressOf, codeOf, isKey, newKeys, openSays, promiseOf, proves, serverSays, signed, workerSays, type Talk } from '../src/services/workers/proof.ts';

const all = (byte: number, bytes = 32) => Buffer.alloc(bytes, byte);
const TALK: Talk = { serverId: 'c2VydmVyLWlk', server: all(2), worker: all(1), workerNonce: all(3), serverNonce: all(4), address: '192.168.1.20:8096' };
const sha256 = (bytes: Buffer) => crypto.createHash('sha256').update(bytes).digest('hex');
const publicKey = (keys: { publicKey: string }) => Buffer.from(keys.publicKey, 'base64url');

test('the bytes that both programs work out are always the same ones', () => {
  assert.equal(promiseOf(TALK.worker, TALK.workerNonce).toString('hex'), 'f640c982bcb15fea014acb30c16903e554a9d265f00b3fb5858069076c523a44');
  assert.equal(codeOf(TALK), '712984');
  assert.equal(openSays(TALK).length, 212);
  assert.equal(sha256(openSays(TALK)), 'ced2077aa396b08a0b3c2234c3e6569fec2b57aa410f32645664a413c1103f77');
  assert.equal(serverSays(TALK, 'known').length, 220);
  assert.equal(sha256(serverSays(TALK, 'known')), 'c47883e2936c26afcc95bc1b6503fdb7b8f782388ddaf5bc1c0b7dd930de3d5f');
  assert.equal(sha256(workerSays(TALK, 'one')), 'dfe83c1d53532445c447cda3e820e9eb99363b0d86f62eb8a2512cf9950b1975');
});

test('a code has six digits, also one that begins with zeros', () => {
  assert.equal(codeOf({ ...TALK, serverNonce: all(9) }), '048025');
  assert.equal(codeOf({ ...TALK, serverNonce: all(57) }), '009621');
});

test('new keys: each time others, as text, and what one half signs the other one proves', () => {
  const [keys, others] = [newKeys(), newKeys()];
  assert.ok(isKey(keys.publicKey) && isKey(others.publicKey));
  assert.notEqual(keys.publicKey, others.publicKey);
  assert.match(keys.privateKey, /^[\w-]+$/);
  const signature = signed(serverSays(TALK, 'known'), keys.privateKey);
  assert.match(signature, /^[\w-]{86}$/);
  assert.equal(proves(serverSays(TALK, 'known'), publicKey(keys), signature), true);
  assert.equal(proves(serverSays(TALK, 'known'), publicKey(others), signature), false, 'the key of somebody else');
});

test('a proof is good for this talk only: not with one bit of it changed, in the other role, for another state or at another address', () => {
  const [server, worker] = [newKeys(), newKeys()];
  const talk: Talk = { ...TALK, server: publicKey(server), worker: publicKey(worker) };
  const proofs = [
    { says: serverSays as (t: Talk, last: string) => Buffer, by: server, last: 'known', others: ['unknown', 'removed', ''] },
    { says: workerSays, by: worker, last: 'known', others: ['known2', ''] },
    { says: openSays as (t: Talk, last: string) => Buffer, by: worker, last: '', others: [] },
  ];
  for (const { says, by, last, others } of proofs) {
    const signature = signed(says(talk, last), by.privateKey);
    const holds = (bytes: Buffer, proof = signature) => proves(bytes, publicKey(by), proof);
    assert.equal(holds(says(talk, last)), true);

    for (const [field, value] of Object.entries(talk) as [keyof Talk, string | Buffer][]) {
      const bytes = Buffer.from(value);
      for (const bit of [0, (bytes.length - 1) * 8]) {
        const changed = Buffer.from(bytes);
        changed[bit >> 3] ^= 1 << (bit & 7);
        assert.equal(holds(says({ ...talk, [field]: typeof value === 'string' ? changed.toString() : changed }, last)), false, `${says.name}: bit ${bit} of ${field}`);
      }
    }
    const proof = Buffer.from(signature, 'base64url');
    proof[40] ^= 1;
    assert.equal(holds(says(talk, last), proof.toString('base64url')), false, `${says.name}: one bit of the signature`);
    for (const other of others) assert.equal(holds(says(talk, other)), false, `${says.name}: ${other || 'nothing'} instead of ${last}`);
    for (const address of ['192.168.1.21:8096', '192.168.1.20:8097', '[fe80::1]:8096']) assert.equal(holds(says({ ...talk, address }, last)), false, `${says.name}: ${address}`);
    assert.equal(holds(says({ ...talk, server: talk.worker, worker: talk.server }, last)), false, `${says.name}: the two keys exchanged`);
  }
  // What the one has signed is no word of the other one, whatever is the same in both.
  assert.equal(proves(workerSays(talk, 'known'), publicKey(server), signed(serverSays(talk, 'known'), server.privateKey)), false);
  assert.equal(proves(serverSays(talk, 'known'), publicKey(worker), signed(workerSays(talk, 'known'), worker.privateKey)), false);
  assert.equal(proves(workerSays(talk, ''), publicKey(worker), signed(openSays(talk), worker.privateKey)), false, 'nor is what it says to ask that of a line on which it helps');
});

test('what is no signature or no key proves nothing, and nothing throws', () => {
  const keys = newKeys();
  const bytes = serverSays(TALK, 'known');
  const signature = signed(bytes, keys.privateKey);
  assert.equal(proves(bytes, publicKey(keys), signature), true);
  const odd = [undefined, null, true, 5, {}, [signature], Buffer.from(signature, 'base64url'), '', 'no signature', all(7, 10).toString('base64url'), all(7, 64).toString('base64url'), signature.slice(1), `${signature}AAAA`, 'x'.repeat(100_000)];
  for (const what of odd) assert.equal(proves(bytes, publicKey(keys), what), false, String(what).slice(0, 100));
  for (const key of [publicKey(keys).subarray(0, 31), Buffer.concat([publicKey(keys), all(0, 1)]), Buffer.alloc(0), all(0xff)]) assert.equal(proves(bytes, key, signature), false, `a key of ${key.length} bytes`);
});

test('a key, a random number or a promise is 32 bytes, written in one way only', () => {
  // (Its last character stands for two bits that are nothing: these four all give the same bytes.)
  const [text, ...twins] = ['8', '9', '-', '_'].map((last) => `${'_'.repeat(42)}${last}`);
  assert.equal(new Set([text, ...twins].map((t) => Buffer.from(t, 'base64url').toString('hex'))).size, 1);
  assert.equal(isKey(text), true);
  for (const twin of twins) assert.equal(isKey(twin), false, twin);
  for (const what of [undefined, null, 5, {}, all(1), [text], '', text.slice(1), `${text}A`, `${text}=`, `/${text.slice(1)}`, ` ${text.slice(1)}`, 'ä'.repeat(43)]) assert.equal(isKey(what), false, String(what));
});

test('an address, as both ends of a line write it', () => {
  assert.equal(addressOf('192.168.1.20', 8484), '192.168.1.20:8484');
  assert.equal(addressOf('::ffff:192.168.1.20', 8484), '192.168.1.20:8484');
  assert.equal(addressOf('::FFFF:192.168.1.20', 8484), '192.168.1.20:8484');
  assert.equal(addressOf('fe80::1%12', 8484), '[fe80::1]:8484');
  assert.equal(addressOf('FE80::AB%eth0', 443), '[fe80::ab]:443');
  // (A line that is closed already has no address any more.)
  assert.deepEqual([addressOf(undefined, 8484), addressOf('192.168.1.20', undefined), addressOf(undefined, undefined)], ['', '', '']);
});
