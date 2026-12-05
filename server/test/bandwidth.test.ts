// Admin → Overview bandwidth: per-session rate, LAN/remote split, per-minute history and the admin-only route.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import type { ActiveSession } from '@mediamax/shared';

const { sessionKbps, bandwidthOf, BandwidthHistory } = await import('../src/services/bandwidth.ts');
const { recordSent, throughputOf, forgetThroughput, segmentSending, segmentRequested, FlowMeter } = await import('../src/services/throughput.ts');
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

test('throughput: rate over the last 30 s; HLS connection speed from segment N to the request for N+1', () => {
  const now = 1_000_000;
  // Filling the buffer: 3 MB segments fetched back to back, each downloaded in 300 ms (80 Mbps).
  let at = now - 60_000;
  for (let i = 0; i < 4; i++) {
    segmentRequested('tp', at);
    segmentSending('tp', 3_000_000, at);
    at += 300;
  }
  segmentRequested('tp', at);
  // Steady state: one segment every 6 s (4 Mbps) — says nothing about the connection.
  for (let i = 0; i < 6; i++) {
    at = now - 33_000 + i * 6000;
    segmentRequested('tp', at);
    segmentSending('tp', 3_000_000, at);
  }
  const t = throughputOf('tp', now);
  assert.equal(t.connectionKbps, 80000);
  // 5 segments in the last 30 s: about the 4 Mbps they play at.
  assert.ok(t.rateKbps! > 3800 && t.rateKbps! < 5000, String(t.rateKbps));
  // A small (playlist-sized) segment or a parallel fetch gives no speed sample.
  segmentSending('small', 2000, now);
  segmentRequested('small', now + 500);
  segmentSending('par', 3_000_000, now);
  segmentRequested('par', now + 5);
  assert.equal(throughputOf('small', now + 500).connectionKbps, null);
  assert.equal(throughputOf('par', now + 500).connectionKbps, null);
  // Young session: the start-up burst is spread over at least 10 s.
  recordSent('young', 9_000_000, now - 1000);
  assert.equal(throughputOf('young', now).rateKbps, 7200);
  // Nothing in the last 30 s: no rate; the speed is still known.
  assert.equal(throughputOf('tp', now + 120_000).rateKbps, null);
  assert.equal(throughputOf('tp', now + 120_000).connectionKbps, 80000);
  forgetThroughput('tp');
  assert.deepEqual(throughputOf('tp', now), { rateKbps: null, connectionKbps: null });
});

test('direct play: speed of runs of full-socket flow, not the start-up fill, the trickle or disk-paced writes', () => {
  const speeds: number[] = [];
  let total = 0;
  const fm = new FlowMeter(0, (b) => { total += b; }, (k) => speeds.push(k));
  // 0–1 s: buffers on the way fill at disk speed (40 MB): skipped.
  for (let t = 0; t < 1000; t += 10) fm.write(400_000, true, t);
  // 1–4 s: the player fills its buffer at 50 Mbps (6250 bytes per ms), socket full.
  for (let t = 1000; t < 4000; t += 10) fm.write(62_500, true, t);
  // 4–10 s: the player's buffer is full: no reads, no writes. Then 10–20 s: it pulls at the video's 5 Mbps, which
  // still fills the socket now and then — a slower run that must not lower the estimate.
  for (let t = 10_000; t < 20_000; t += 100) fm.write(62_500, true, t);
  // 21–24 s (after a pause): disk-paced (socket never full): not the network's speed.
  for (let t = 21_000; t < 24_000; t += 10) fm.write(30_000, false, t);
  fm.end(24_000);
  assert.ok(total > 40_000_000);
  assert.equal(speeds.length, 2, JSON.stringify(speeds));
  assert.equal(Math.round(speeds[0]), 50_000);
  assert.equal(Math.round(speeds[1]), 5_000);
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
