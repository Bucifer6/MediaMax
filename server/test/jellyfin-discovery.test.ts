/** Jellyfin apps: UDP network discovery on port 7359. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';

const { createUser } = await import('../src/services/auth.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { discoveryReply, syncJellyfinDiscovery, stopJellyfinDiscovery, _discoverySocket } = await import('../src/services/jellyfin/discovery.ts');
const { serverGuid } = await import('../src/services/jellyfin/ids.ts');

after(() => stopJellyfinDiscovery());

test('discoveryReply answers only the discovery question from the home network', () => {
  const r = discoveryReply('who is JellyfinServer?', '192.168.1.20');
  assert.ok(r);
  const b = JSON.parse(r);
  assert.match(b.Address, /^http:\/\/.+:\d+\/jellyfin$/);
  assert.match(b.Id, /^[0-9a-f]{32}$/);
  assert.equal(typeof b.Name, 'string');
  assert.equal(b.EndpointAddress, null);
  assert.ok(Buffer.byteLength(r) < 1024);
  assert.equal(discoveryReply('who is JellyfinServer?', '203.0.113.7'), null);
  assert.equal(discoveryReply('hello', '192.168.1.20'), null);
});

/**
 * Asks on 127.0.0.1:7359 and returns this process's answer, or null. Other test files run in parallel processes
 * and may hold port 7359 too (with Jellyfin on, reuseAddr): their answers carry another server id and are ignored.
 */
function ask(): Promise<string | null> {
  const id = serverGuid();
  return new Promise((resolve) => {
    const c = dgram.createSocket('udp4');
    const done = (v: string | null) => { clearTimeout(t); c.close(); resolve(v); };
    const t = setTimeout(() => done(null), 700);
    c.on('message', (m) => {
      try {
        if (JSON.parse(m.toString()).Id === id) done(m.toString());
      } catch {
        /* not a discovery answer */
      }
    });
    c.send('Who is JellyfinServer?', 7359, '127.0.0.1');
  });
}

test('the socket follows the switch', async (t) => {
  const admin = await createUser({ username: 'jf-disc', password: 'pass1234', isAdmin: true });
  setJellyfinEnabled(true, admin);
  await new Promise((r) => setTimeout(r, 200));
  const on = await ask();
  if (on === null) return t.skip('UDP 7359 could not be bound here');
  assert.equal(JSON.parse(on).EndpointAddress, null);
  setJellyfinEnabled(false, admin);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(await ask(), null);
});

// Node names the resource 'UDPWrap'; referencing the socket once proves the count sees it.
test('the discovery socket never keeps the process alive', async (t) => {
  const admin = await createUser({ username: 'jf-disc-unref', password: 'pass1234', isAdmin: true });
  const udp = () => process.getActiveResourcesInfo().filter((r) => r === 'UDPWrap').length;
  const before = udp();
  setJellyfinEnabled(true, admin);
  await new Promise((r) => setTimeout(r, 100));
  const sock = _discoverySocket();
  if (!sock) return t.skip('UDP 7359 is in use on this machine');
  try {
    assert.equal(udp(), before);
    sock.ref();
    assert.equal(udp(), before + 1); // the counter sees a referenced socket
    sock.unref();
    assert.equal(udp(), before);
  } finally {
    setJellyfinEnabled(false, admin);
  }
});
