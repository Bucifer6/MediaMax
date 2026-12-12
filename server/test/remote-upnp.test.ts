import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import dgram from 'node:dgram';
import type { AddressInfo } from 'node:net';

/* A router on loopback: answers SSDP M-SEARCH and the WANIPConnection SOAP calls. */
let searches = 0;
const soapCalls: { action: string; body: string }[] = [];
const router = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (req.url === '/desc.xml') {
      res.end('<?xml version="1.0"?><root><device><friendlyName>Test Router</friendlyName><serviceList><service><serviceType>urn:schemas-upnp-org:service:WANIPConnection:1</serviceType><controlURL>/ctl</controlURL></service></serviceList></device></root>');
      return;
    }
    const action = String(req.headers.soapaction ?? '').replace(/^"[^#]*#|"$/g, '');
    soapCalls.push({ action, body });
    const out = action === 'GetExternalIPAddress' ? '<NewExternalIPAddress>203.0.113.1</NewExternalIPAddress>' : '';
    res.setHeader('Content-Type', 'text/xml');
    res.end(`<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:${action}Response>${out}</u:${action}Response></s:Body></s:Envelope>`);
  });
});
await new Promise<void>((r) => router.listen(0, '127.0.0.1', r));
const httpPort = (router.address() as AddressInfo).port;
const ssdp = dgram.createSocket('udp4');
ssdp.on('message', (msg, rinfo) => {
  if (!msg.toString().startsWith('M-SEARCH')) return;
  searches++;
  ssdp.send(`HTTP/1.1 200 OK\r\nST: urn:schemas-upnp-org:device:InternetGatewayDevice:1\r\nLOCATION: http://127.0.0.1:${httpPort}/desc.xml\r\n\r\n`, rinfo.port, rinfo.address);
});
await new Promise<void>((r) => ssdp.bind(0, '127.0.0.1', () => r()));
process.env.MEDIAMAX_UPNP_SSDP_ADDR = '127.0.0.1';
process.env.MEDIAMAX_UPNP_SSDP_PORT = String((ssdp.address() as AddressInfo).port);
after(() => {
  router.close();
  ssdp.close();
});

const { updateSettings } = await import('../src/services/settings.ts');
const remote = await import('../src/services/remote.ts');

test('UPnP forwards the port to this server\'s address on the router\'s network; calls at the same time run one after another', async () => {
  updateSettings({ remoteAccess: { upnp: true, externalPort: 18484 } });
  const [a, b] = await Promise.all([remote.refreshMapping(), remote.refreshMapping()]);
  assert.equal(a.mapped, true, a.error ?? '');
  assert.equal(b.mapped, true, b.error ?? '');
  assert.equal(a.router, 'Test Router');
  assert.equal(a.externalIp, '203.0.113.1');
  // One discovery (three search targets) for both calls: the second reused the router the first one found.
  assert.equal(searches, 3);
  const adds = soapCalls.filter((c) => c.action === 'AddPortMapping');
  assert.equal(adds.length, 2);
  // The router is on loopback here, so the address facing it is 127.0.0.1, whatever interface is listed first.
  for (const c of adds) assert.match(c.body, /<NewInternalClient>127\.0\.0\.1<\/NewInternalClient>/);
  assert.match(adds[0].body, /<NewExternalPort>18484<\/NewExternalPort>/);
});
