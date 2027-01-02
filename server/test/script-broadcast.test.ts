import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { test } from 'node:test';
import { carriesBroadcast, mustType } from '../../scripts/lib/broadcast.mjs';

/* What worker-whole-way.mjs goes by when Vibe Worker's page doesn't find the server: only where the network carries no broadcast may an address be typed. Anywhere
   else a search that is broken would pass. */

const SHOWN = 'No server found';
const TO = '192.168.77.255';

test('an address is typed only where a broadcast of the script itself gets lost as well', () => {
  assert.equal(mustType({ found: false, carried: false, to: TO, shown: SHOWN }), true);
  assert.equal(mustType({ found: true, carried: true, to: TO, shown: SHOWN }), false);
});

test('a page that finds nothing where broadcasts arrive is a fault, and it is said what the page shows', () => {
  assert.throws(() => mustType({ found: false, carried: true, to: TO, shown: SHOWN }), (e: Error) => e.message.includes(TO) && e.message.includes(SHOWN));
});

test("a server that is found although the script's own broadcast is lost is a fault of the script: it couldn't tell one from the other any more", () => {
  assert.throws(() => mustType({ found: true, carried: false, to: TO, shown: SHOWN }), /the script/);
});

/* (The loopback of Linux carries broadcasts as a network does.) */
const [HERE, EVERYBODY] = ['127.0.0.1', '127.255.255.255'];
const onLinux = process.platform === 'linux' ? false : 'the loopback carries broadcasts on Linux only';

test('a broadcast that arrives is heard', { skip: onLinux }, async () => {
  assert.equal(await carriesBroadcast(HERE, EVERYBODY), true);
});

test('one that gets lost is not, and neither is what somebody else sends', { skip: onLinux }, async (t) => {
  const { send } = dgram.Socket.prototype;
  const lost: unknown[] = [];
  t.mock.method(dgram.Socket.prototype, 'send', function (this: dgram.Socket, what: Buffer, port: number, to: string, sent: (e: Error | null) => void) {
    lost.push([port > 0, to]);
    Reflect.apply(send, this, [Buffer.from('of somebody else'), port, to, sent]);
  });
  assert.equal(await carriesBroadcast(HERE, EVERYBODY, 0.5), false);
  assert.ok(lost.length > 1, 'one alone can get lost anywhere');
  assert.deepEqual(lost[0], [true, EVERYBODY]);
});

test('a broadcast that could not even be sent is no answer', { skip: onLinux }, async (t) => {
  // (An address that this computer doesn't have.)
  await assert.rejects(carriesBroadcast('198.51.100.7', EVERYBODY, 0.5), /EADDRNOTAVAIL/);
  t.mock.method(dgram.Socket.prototype, 'send', (...a: unknown[]) => process.nextTick(a.at(-1) as (e: Error) => void, new Error('send ENETUNREACH')));
  await assert.rejects(carriesBroadcast(HERE, EVERYBODY, 0.5), /ENETUNREACH/);
});
