import { test } from 'node:test';
import assert from 'node:assert/strict';

const { searchReplies } = await import('../src/services/dlna.ts');

const search = (st: string) => `M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 1\r\nST: ${st}\r\n\r\n`;

test('DLNA answers M-SEARCH only from the home network (no replies to, or reflected off, internet addresses)', () => {
  for (const from of ['203.0.113.7', '8.8.8.8', '100.64.1.2', '::ffff:198.51.100.4']) assert.deepEqual(searchReplies(search('ssdp:all'), from), [], from);
  assert.equal(searchReplies(search('ssdp:all'), '192.168.1.20').length, 5);
  assert.equal(searchReplies(search('urn:schemas-upnp-org:device:MediaServer:1'), '10.0.0.3').length, 1);
  assert.equal(searchReplies(search('urn:schemas-upnp-org:device:MediaRenderer:1'), '10.0.0.3').length, 0);
  assert.deepEqual(searchReplies('NOTIFY * HTTP/1.1\r\nNT: upnp:rootdevice\r\n\r\n', '192.168.1.20'), []);
});

test('DLNA LOCATION is this server on the asker\'s network, not the first interface', () => {
  const [reply] = searchReplies(search('upnp:rootdevice'), '127.0.0.1');
  assert.match(reply, /^LOCATION: http:\/\/127\.0\.0\.1:\d+\/dlna\/description\.xml\r$/m);
  assert.match(reply, /^ST: upnp:rootdevice\r$/m);
});
