/**
 * An HDHomeRun that refuses a channel says why in X-HDHomeRun-Error: 805 (every tuner in use) → tuner_busy, 806 (tune
 * failed) and 807 (no video) → no_signal, each sending the viewer to the same channel on another device; the channel
 * fails at once instead of after the start timeout. Every tuner taken partly by channels this server keeps warm: those
 * are given up and the device asked once more. A refresh stores each channel's video codec and the device's tuner
 * count (kept when the limit was set by hand), without waiting long for a device that doesn't answer.
 */
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-liveref-'));
const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const live = await import('../src/services/livetv/livetv.ts');
const { updateSettings } = await import('../src/services/settings.ts');
const { createUser, updateUser, issueToken, authenticate } = await import('../src/services/auth.ts');
const { _setParentalClock } = await import('../src/services/parental.ts');
const { stopSession } = await import('../src/services/playback.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { buildApp } = await import('../src/app.ts');

const admin = await createUser({ username: 'refadmin', password: 'pw-123456', isAdmin: true, displayName: 'Ref Admin' });
const dev = (id: string, deviceName = id) => authenticate(issueToken(admin.id, { deviceId: id, deviceName, platform: 'web' }).token)!;
const servers: http.Server[] = [];
const sessions: string[] = [];
after(() => {
  for (const id of sessions) stopSession(id, 'stopped');
  for (const s of servers) {
    s.close();
    s.closeAllConnections();
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});
const hasFfmpeg = (() => {
  try {
    execFileSync(config.ffmpeg, ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
const until = async (fn: () => boolean, ms = 10000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
};
const logSince = (t0: number) => recentLogLines(1000).map(String).filter((l) => Date.parse(l.slice(0, 24)) >= t0);

// 12 s of MPEG-TS for the streams: ffmpeg copies it into HLS segments.
let TS = Buffer.alloc(188 * 10, 0x47);
if (hasFfmpeg) {
  const f = path.join(tmp, 'ch.ts');
  execFileSync(config.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10', '-f', 'lavfi', '-i', 'sine', '-t', '12',
    '-c:v', 'libx264', '-g', '10', '-c:a', 'aac', '-f', 'mpegts', '-y', f]);
  TS = fs.readFileSync(f);
}

/**
 * A fake HDHomeRun with `tuners` tuners: discover.json (TunerCount, or 404 when null), lineup.json (three TV channels
 * named after `prefix` and a radio service), status.json (the tuners in use) and streams that stay open (`hold`) while
 * a tuner is free. `error` refuses every stream with that X-HDHomeRun-Error; `external` tuners are taken by other apps.
 */
async function fakeHdhr(name: string, o: { prefix?: string; tunerCount?: number | null; discoverDelayMs?: number } = {}) {
  const state = { error: null as string | null, external: 0, open: 0, requests: 0, tuners: 2, tunerCount: o.tunerCount === undefined ? 2 : o.tunerCount, hold: true };
  const p = o.prefix ?? '';
  const srv = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    if (req.url === '/discover.json') {
      if (state.tunerCount == null) {
        res.statusCode = 404;
        return res.end();
      }
      const answer = () => res.end(JSON.stringify({ FriendlyName: name, ModelNumber: 'HDHR5-4DT', TunerCount: state.tunerCount, DeviceID: name }));
      return o.discoverDelayMs ? void setTimeout(answer, o.discoverDelayMs) : answer();
    }
    if (req.url === '/lineup.json') {
      return res.end(JSON.stringify([
        { GuideNumber: '1', GuideName: `${p}TVR 1`, URL: `${base}/auto/v1`, VideoCodec: 'MPEG2', AudioCodec: 'MPEG' },
        { GuideNumber: '2', GuideName: `${p}Pro TV`, URL: `${base}/auto/v2`, HD: 1, VideoCodec: 'H264', AudioCodec: 'AAC' },
        { GuideNumber: '3', GuideName: `${p}Antena 1`, URL: `${base}/auto/v3`, HD: 1, VideoCodec: 'HEVC', AudioCodec: 'AAC' },
        { GuideNumber: '50', GuideName: `${p}Radio X`, URL: `${base}/auto/v50`, AudioCodec: 'MPEG' },
      ]));
    }
    if (req.url === '/status.json') {
      const used = state.open + state.external;
      return res.end(JSON.stringify(Array.from({ length: state.tuners }, (_, i) =>
        i < used ? { Resource: `tuner${i}`, VctNumber: '2', VctName: 'Pro TV', TargetIP: '192.168.1.20' } : { Resource: `tuner${i}` })));
    }
    if (req.url?.startsWith('/auto/')) {
      state.requests++;
      const refusal = state.error ?? (state.open + state.external >= state.tuners ? '805 All Tuners In Use' : null);
      if (refusal) {
        res.writeHead(503, { 'X-HDHomeRun-Error': refusal, 'Content-Type': 'text/plain' });
        return res.end(refusal);
      }
      state.open++;
      res.on('close', () => state.open--);
      res.writeHead(200, { 'Content-Type': 'video/mp2t' });
      res.write(TS);
      if (!state.hold) res.end();
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  servers.push(srv);
  return { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, state };
}

async function addDevice(name: string, o: Parameters<typeof fakeHdhr>[1] = {}) {
  const fake = await fakeHdhr(name, o);
  const src = live.createSource({ name, type: 'hdhomerun', url: fake.url });
  await live.refreshSource(src.id);
  return { ...fake, src };
}
const channelId = (name: string) => live.listChannels(admin, { kind: 'tv', limit: 100 } as any).items.find((c) => c.name === name)!.id;

updateSettings({ liveTvSourceMode: 'failover' });
const A = await addDevice('HDHomeRun A');
const B = await addDevice('HDHomeRun B');

test('hdhrRefusal reads the status and X-HDHomeRun-Error once; hdhrError maps 804/805, 806, 807 and other codes', async () => {
  A.state.error = '805 All Tuners In Use';
  assert.deepEqual(await live.hdhrRefusal(`${A.url}/auto/v2`, 'test'), { status: 503, code: 805, text: 'All Tuners In Use' });
  A.state.error = null;
  A.state.hold = true;
  // A free tuner streams to the question: the answer is read and the stream closed at once.
  assert.deepEqual(await live.hdhrRefusal(`${A.url}/auto/v2`, 'test'), { status: 200, code: null, text: null });
  await until(() => A.state.open === 0, 3000);
  assert.equal(await live.hdhrRefusal('http://127.0.0.1:9/auto/v2', 'test', 1000), null, 'no answer: null');

  const src = { name: 'HDHomeRun A' } as any;
  const err = (code: number | null, text: string | null = null) => live.hdhrError(src, 'Pro TV', { status: 503, code, text });
  for (const c of [804, 805]) assert.deepEqual([err(c)?.code, err(c)?.statusCode], ['tuner_busy', 503]);
  assert.match(err(805)!.message, /All the tuners on "HDHomeRun A" are in use/);
  assert.deepEqual([err(806)?.code, err(806)?.statusCode], ['no_signal', 502]);
  assert.equal(err(806)!.message, '"HDHomeRun A" could not tune "Pro TV": check the aerial or cable.');
  assert.equal(err(807)!.code, 'no_signal');
  assert.equal(err(807)!.message, '"Pro TV" has no picture on "HDHomeRun A" right now (no signal, or the channel is encrypted).');
  assert.deepEqual([err(811, 'Something Else')?.code, err(811, 'Something Else')?.message], ['stream_failed', '"HDHomeRun A" refused "Pro TV": 811 Something Else']);
  assert.equal(err(null), null, 'no code: not mapped');
  assert.equal(live.isTunerFailure(err(807)), true, 'no signal sends the viewer to another device');
});

test('a refresh stores each channel\'s video codec and the tuner count as the connection limit', async () => {
  const rows = db.all('SELECT name, video_codec, radio FROM channels WHERE source_id = ? ORDER BY number', A.src.id);
  assert.deepEqual(rows.map((r) => [r.name, r.video_codec, r.radio]), [['TVR 1', 'mpeg2video', 0], ['Pro TV', 'h264', 0], ['Antena 1', 'hevc', 0], ['Radio X', null, 1]]);
  assert.equal(live.getSourceRow(A.src.id).max_connections, 2);

  // The device's count is followed (a model with more tuners)…
  A.state.tunerCount = 4;
  await live.refreshSource(A.src.id);
  assert.equal(live.getSourceRow(A.src.id).max_connections, 4);
  // …but a limit set by hand is kept, and a device that doesn't say leaves it as it is.
  db.run('UPDATE live_sources SET max_connections = 1 WHERE id = ?', A.src.id);
  await live.refreshSource(A.src.id);
  assert.equal(live.getSourceRow(A.src.id).max_connections, 1);
  db.run('UPDATE live_sources SET max_connections = 4 WHERE id = ?', A.src.id);
  A.state.tunerCount = null;
  await live.refreshSource(A.src.id);
  assert.equal(live.getSourceRow(A.src.id).max_connections, 4);
  A.state.tunerCount = 2;
  await live.refreshSource(A.src.id);
  assert.equal(live.getSourceRow(A.src.id).max_connections, 2);

  // A slow discover.json does not hold the refresh up: the channels are there, the limit stays unknown.
  const slow = await fakeHdhr('Slow', { prefix: 'S ', discoverDelayMs: 4000 });
  const t0 = Date.now();
  const src = live.createSource({ name: 'HDHomeRun Slow', type: 'hdhomerun', url: slow.url });
  await live.refreshSource(src.id);
  assert.ok(Date.now() - t0 < 3500, `refresh took ${Date.now() - t0} ms`);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM channels WHERE source_id = ?', src.id).n, 4);
  assert.equal(live.getSourceRow(src.id).max_connections, null);
  live.updateSource(src.id, { enabled: false } as any);
});

test('every tuner in use on the first device: the second one plays the channel at once', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  A.state.error = '805 All Tuners In Use';
  const before = A.state.requests;
  const t0 = Date.now();
  const pi = await live.playChannel(dev('ref-1'), channelId('Pro TV'), { forceHls: true }, '127.0.0.1');
  sessions.push(pi.sessionId);
  assert.ok(Date.now() - t0 < 10000, `started in ${Date.now() - t0} ms (not after the 30 s start timeout)`);
  assert.ok(live.liveJobBySession.get(pi.sessionId)!.opts.input.startsWith(B.url), 'B serves it');
  assert.equal(A.state.requests - before, 2, "A was asked by ffmpeg, then once for why");
  assert.ok(logSince(t0).some((l) => l.includes('Pro TV: All the tuners on "HDHomeRun A" are in use') && l.includes('trying "HDHomeRun B"')));
  stopSession(pi.sessionId, 'stopped');
  A.state.error = null;
});

test('no signal on either device: no_signal with the last device\'s reason, and one warning naming the viewer and device', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  A.state.error = '807 No Video Data';
  B.state.error = '806 Tune Failed';
  const t0 = Date.now();
  await assert.rejects(live.playChannel(dev('ref-2', 'Living room TV'), channelId('TVR 1'), { forceHls: true }, '127.0.0.1'), (e: any) => {
    assert.equal(e.code, 'no_signal');
    assert.equal(e.statusCode, 502);
    assert.equal(e.message, '"HDHomeRun B" could not tune "TVR 1": check the aerial or cable.');
    return true;
  });
  const lines = logSince(t0);
  assert.ok(lines.some((l) => l.includes('"TVR 1" has no picture on "HDHomeRun A"') && l.includes('trying "HDHomeRun B"')), 'A had no signal: B was tried');
  const warns = lines.filter((l) => l.includes('[WARN]'));
  assert.deepEqual(warns.map((l) => l.replace(/^.*?\[WARN\] [\w-]+: /, '')), ['Live "TVR 1" did not start for Ref Admin on Living room TV (web): "HDHomeRun B" could not tune "TVR 1": check the aerial or cable.']);
  A.state.error = null;
  B.state.error = null;
});

test('both devices busy: tuner_busy, and the log names what holds the tuners', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  A.state.error = '805 All Tuners In Use';
  B.state.external = 2;
  const t0 = Date.now();
  await assert.rejects(live.playChannel(dev('ref-3'), channelId('Antena 1'), { forceHls: true }, '127.0.0.1'), (e: any) => e.code === 'tuner_busy' && e.statusCode === 503 && /All the tuners on "HDHomeRun B" are in use/.test(e.message));
  await until(() => logSince(t0).some((l) => l.includes('"HDHomeRun B" refused a stream with every tuner in use (tuner0: Pro TV for 192.168.1.20; tuner1: Pro TV for 192.168.1.20)')), 3000);
  assert.ok(!logSince(t0).some((l) => l.includes('"HDHomeRun A" refused a stream with every tuner in use')), "A's status.json shows free tuners: nothing to name");
  A.state.error = null;
  B.state.external = 0;
});

test('the restream (MPEG-TS) reads X-HDHomeRun-Error too: no signal on one device, the next serves; none: no_signal', async () => {
  live.updateSource(A.src.id, { proxyStreams: true });
  live.updateSource(B.src.id, { proxyStreams: true });
  const app = await buildApp();
  try {
    const tok = issueToken(admin.id, { deviceId: 'ref-ts', deviceName: 'ts', platform: 'web' }).token;
    A.state.error = '807 No Video Data';
    B.state.hold = false;
    const ok = await app.inject({ method: 'GET', url: `/api/v1/livetv/stream/${channelId('Pro TV')}?token=${tok}` });
    assert.equal(ok.statusCode, 200);
    B.state.error = '807 No Video Data';
    const none = await app.inject({ method: 'GET', url: `/api/v1/livetv/stream/${channelId('Pro TV')}?token=${tok}` });
    assert.equal(none.statusCode, 502);
    assert.equal(none.json().error, 'no_signal');
    assert.match(none.json().message, /"Pro TV" has no picture on "HDHomeRun B"/);
    A.state.error = '805 All Tuners In Use';
    B.state.error = '805 All Tuners In Use';
    const busy = await app.inject({ method: 'GET', url: `/api/v1/livetv/stream/${channelId('Pro TV')}?token=${tok}` });
    assert.equal(busy.statusCode, 503);
    assert.equal(busy.json().error, 'tuner_busy');
  } finally {
    await app.close();
    A.state.error = null;
    B.state.error = null;
    B.state.hold = true;
  }
});

test('the restream keeps to the viewing schedule and the stream limit, with and without a session', { timeout: 30000 }, async () => {
  const viewer = await createUser({ username: 'refviewer', password: 'pw-123456', displayName: 'Viewer' });
  const token = (deviceId: string) => issueToken(viewer.id, { deviceId, deviceName: deviceId, platform: 'web' }).token;
  const [t1, t2] = [token('rv-1'), token('rv-2')];
  const app = await buildApp();
  await app.listen({ port: 0, host: '127.0.0.1' });
  const port = (app.server.address() as AddressInfo).port;
  const path = `/api/v1/livetv/stream/${channelId('Pro TV')}`;
  const refused = async (url: string, tok: string) => {
    const r = await app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${tok}` } });
    return [r.statusCode, r.json().error];
  };
  const open = (url: string, tok: string) => new Promise<http.IncomingMessage>((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: url, headers: { authorization: `Bearer ${tok}` } }, resolve).on('error', reject);
  });
  mock.timers.enable({ apis: ['setInterval'] });
  try {
    await updateUser(viewer.id, { viewingSchedule: [{ days: [1], start: '08:00', end: '09:00' }], maxStreams: 1 } as any, admin.id);
    _setParentalClock(() => new Date('2026-01-05T08:30:00')); // a Monday
    const pi = await live.playChannel(authenticate(t1)!, channelId('Pro TV'), { deviceProfile: { containers: ['ts'] } } as any, '127.0.0.1');
    sessions.push(pi.sessionId);
    const mine = `${path}?session=${pi.sessionId}`;
    // One stream allowed and one playing: a second device is refused, also when it names a session that doesn't exist.
    assert.deepEqual(await refused(path, t2), [429, 'stream_limit']);
    assert.deepEqual(await refused(`${path}?session=none`, t2), [429, 'stream_limit']);
    const withSession = await open(mine, t1);
    assert.equal(withSession.statusCode, 200);
    await updateUser(viewer.id, { maxStreams: null } as any, admin.id);
    const alone = await open(path, t2);
    assert.equal(alone.statusCode, 200);

    // Still inside the window: both go on. The window closes: both end.
    const ended = [withSession, alone].map((r) => new Promise<void>((resolve) => r.on('error', () => undefined).on('close', () => resolve()).resume()));
    mock.timers.tick(20000);
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual([withSession.destroyed, alone.destroyed], [false, false]);
    _setParentalClock(() => new Date('2026-01-05T09:00:00'));
    assert.deepEqual(await refused(path, t2), [403, 'outside_viewing_hours']);
    assert.deepEqual(await refused(mine, t1), [403, 'outside_viewing_hours']);
    mock.timers.tick(20000);
    assert.equal(await Promise.race([Promise.all(ended).then(() => 'ended'), new Promise((r) => setTimeout(r, 3000, 'still open'))]), 'ended');
    await until(() => A.state.open === 0 && B.state.open === 0, 3000);
  } finally {
    mock.timers.reset();
    _setParentalClock(null);
    app.server.closeAllConnections();
    await app.close();
  }
});

test("tuners taken partly by this server's warm channels: those are given up and the device asked once more", { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const C = await addDevice('HDHomeRun C', { prefix: 'C ' });
  assert.equal(live.getSourceRow(C.src.id).max_connections, 2);
  C.state.external = 1; // another app holds one of its two tuners: the server's own count (1 of 2) says there is room
  const first = await live.playChannel(dev('warm-1'), channelId('C TVR 1'), { forceHls: true }, '127.0.0.1');
  const warmJob = live.liveJobBySession.get(first.sessionId)!;
  stopSession(first.sessionId, 'stopped'); // kept warm for flipping back: it still holds the other tuner
  assert.equal(warmJob.killed, false);
  assert.equal(C.state.open, 1);

  const t0 = Date.now();
  const second = await live.playChannel(dev('warm-2'), channelId('C Pro TV'), { forceHls: true }, '127.0.0.1');
  sessions.push(second.sessionId);
  assert.equal(warmJob.killed, true, 'the warm channel was given up');
  assert.ok(live.liveJobBySession.get(second.sessionId)!.opts.input.endsWith('/auto/v2'));
  const lines = logSince(t0);
  assert.equal(lines.filter((l) => l.includes('C Pro TV: every tuner on "HDHomeRun C" is in use; stopped 1 channel(s) kept warm there, trying again')).length, 1);
  assert.ok(!lines.some((l) => l.includes('[WARN]') && l.includes('did not start')));

  // Still refused once the warm channel is gone: asked once more only, then the viewer is told.
  const warmJob2 = live.liveJobBySession.get(second.sessionId)!;
  stopSession(second.sessionId, 'stopped');
  assert.equal(warmJob2.killed, false, 'kept warm');
  C.state.error = '805 All Tuners In Use';
  const asked = C.state.requests;
  const t1 = Date.now();
  await assert.rejects(live.playChannel(dev('warm-4'), channelId('C TVR 1'), { forceHls: true }, '127.0.0.1'), (e: any) => e.code === 'tuner_busy');
  assert.equal(warmJob2.killed, true);
  assert.equal(C.state.requests - asked, 4, 'two starts, each followed by one question');
  assert.equal(logSince(t1).filter((l) => l.includes('trying again')).length, 1);
  assert.equal(logSince(t1).filter((l) => l.includes('[WARN]') && l.includes('did not start for Ref Admin on warm-4')).length, 1);
  C.state.error = null;
});
