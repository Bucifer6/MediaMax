// Admin → Overview bandwidth: per-session rate, LAN/remote split, per-minute history and the admin-only route.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import type { ActiveSession } from '@mediamax/shared';

const { sessionKbps, bandwidthOf, BandwidthHistory } = await import('../src/services/bandwidth.ts');
const { recordSent, throughputOf, forgetThroughput } = await import('../src/services/throughput.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');

const base: ActiveSession = {
  id: 's', userId: 'u', userName: 'U', deviceName: 'D', platform: 'web', itemId: 'i', channelId: null, title: 'T', subtitle: null, posterUrl: null,
  method: 'direct', state: 'playing', positionMs: 0, durationMs: null, startedAt: new Date().toISOString(), remoteAddress: '192.168.1.20', transcodeInfo: null, details: null,
};
const details = (local: boolean, bitrate: number | null, outputBitrate: number | null) => ({
  client: { local }, stream: { bitrate, outputBitrate, reasons: [] },
}) as unknown as ActiveSession['details'];
const s = (p: Partial<ActiveSession>): ActiveSession => ({ ...base, ...p });

test('a session sends its output bitrate when re-encoding, its source bitrate otherwise, nothing when paused', () => {
  assert.equal(sessionKbps(s({ details: details(true, 20000, null) })), 20000);
  assert.equal(sessionKbps(s({ method: 'transcode', details: details(true, 20000, 6000) })), 6000);
  assert.equal(sessionKbps(s({ method: 'transcode', transcodeInfo: { videoCodec: 'h264', audioCodec: 'aac', bitrate: 4000, hwAccel: 'none' } })), 4000);
  assert.equal(sessionKbps(s({ state: 'paused', details: details(true, 20000, null) })), 0);
  assert.equal(sessionKbps(s({})), null);
});

test('a measured rate wins over the bitrate estimate', () => {
  assert.equal(sessionKbps(s({ details: details(true, 20000, null), throughput: { rateKbps: 7300, connectionKbps: 90000 } })), 7300);
  assert.equal(sessionKbps(s({ details: details(true, 20000, null), throughput: { rateKbps: null, connectionKbps: null } })), 20000);
  assert.equal(sessionKbps(s({ state: 'paused', throughput: { rateKbps: 7300, connectionKbps: null } })), 0);
});

test('throughput: rate over the last 30 s, connection speed from big segments only', () => {
  const now = 1_000_000;
  // 6 s segments of 3 MB (4 Mbps), each sent in 300 ms (80 Mbps); a small playlist-sized one is ignored for speed.
  for (let i = 0; i < 6; i++) recordSent('tp', 3_000_000, 300, now - 33_000 + i * 6000);
  recordSent('tp', 2000, 50, now - 1000);
  const t = throughputOf('tp', now);
  assert.equal(t.connectionKbps, 80000);
  // 5 segments fall in the window: 15 MB over the ~27 s since the first of them, about the 4 Mbps they play at.
  assert.ok(t.rateKbps! > 3800 && t.rateKbps! < 4600, String(t.rateKbps));
  // Young session: the start-up burst is spread over at least 10 s.
  recordSent('young', 9_000_000, 900, now - 1000);
  assert.equal(throughputOf('young', now).rateKbps, 7200);
  // Nothing in the last 30 s: no rate; the speed is still known.
  assert.equal(throughputOf('tp', now + 120_000).rateKbps, null);
  forgetThroughput('tp');
  assert.deepEqual(throughputOf('tp', now), { rateKbps: null, connectionKbps: null });
});

test('totals split home network and remote, leave out paused streams and count unknown rates', () => {
  const now = bandwidthOf([
    s({ details: details(true, 20000, null) }),
    s({ method: 'transcode', details: details(false, 20000, 6000) }),
    s({ remoteAddress: '8.8.8.8', transcodeInfo: null, details: null, method: 'remux' }),
    s({ state: 'paused', details: details(false, 9000, null) }),
    s({ remoteAddress: '8.8.4.4', method: 'transcode', transcodeInfo: { videoCodec: 'h264', audioCodec: 'aac', bitrate: 3000, hwAccel: 'none' } }),
  ]);
  assert.deepEqual(now, { totalKbps: 29000, localKbps: 20000, remoteKbps: 9000, streams: 4, unknown: 1 });
});

test('history keeps one average per minute and drops the oldest', () => {
  const h = new BandwidthHistory(3);
  const at = (min: number, sec = 0) => Date.UTC(2026, 0, 1, 0, min, sec);
  const bw = (local: number, remote: number) => ({ totalKbps: local + remote, localKbps: local, remoteKbps: remote, streams: 1, unknown: 0 });
  h.add(bw(1000, 0), at(0, 0));
  h.add(bw(3000, 400), at(0, 30));
  assert.deepEqual(h.list(), [{ t: at(0), local: 2000, remote: 200 }]);
  for (let m = 1; m <= 4; m++) h.add(bw(m, m), at(m));
  assert.deepEqual(h.list().map((x) => x.t), [at(2), at(3), at(4)]);
  assert.equal(h.list()[2].local, 4);
});

test('the bandwidth route is for admins only', async () => {
  const app = await buildApp();
  after(() => app.close());
  const admin = await createUser({ username: 'bw-admin', password: 'pass1234', isAdmin: true });
  const viewer = await createUser({ username: 'bw-viewer', password: 'pass1234' });
  const dev = { deviceId: 'bw', deviceName: 'test', platform: 'web' as const };
  const tok = async (id: string) => (await issueToken(id, dev)).token;
  const get = async (id: string) => app.inject({ method: 'GET', url: '/api/v1/system/bandwidth', headers: { authorization: `Bearer ${await tok(id)}` } });
  assert.equal((await get(viewer.id)).statusCode, 403);
  const r = await get(admin.id);
  assert.equal(r.statusCode, 200);
  const body = r.json();
  assert.deepEqual(body.now, { totalKbps: 0, localKbps: 0, remoteKbps: 0, streams: 0, unknown: 0 });
  assert.ok(Array.isArray(body.history));
  assert.ok('remoteMaxKbps' in body);
});
