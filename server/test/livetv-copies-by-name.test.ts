/**
 * Two HDHomeRuns that number the same channels differently (an aerial device and a cable one): in fallback mode the
 * second is still a backup, matched by name, unless it has two channels of that name and neither has the number. When
 * nothing else could be tried, the log says why. A server shutdown stops the channels kept warm after their last
 * viewer left (on Windows their ffmpeg outlived the server and kept the tuner).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-livename-'));
const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const live = await import('../src/services/livetv/livetv.ts');
const { updateSettings } = await import('../src/services/settings.ts');
const { createUser, issueToken, authenticate } = await import('../src/services/auth.ts');
const { stopSession } = await import('../src/services/playback.ts');
const { recentLogLines } = await import('../src/util/log.ts');

const admin = await createUser({ username: 'nameadmin', password: 'pw-123456', isAdmin: true, displayName: 'Name Admin' });
const dev = (id: string) => authenticate(issueToken(admin.id, { deviceId: id, deviceName: id, platform: 'web' }).token)!;
const servers: http.Server[] = [];
after(() => {
  live.stopAllLive();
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

let TS = Buffer.alloc(188 * 10, 0x47);
if (hasFfmpeg) {
  const f = path.join(tmp, 'ch.ts');
  execFileSync(config.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10', '-f', 'lavfi', '-i', 'sine', '-t', '12',
    '-c:v', 'libx264', '-g', '10', '-c:a', 'aac', '-f', 'mpegts', '-y', f]);
  TS = fs.readFileSync(f);
}

/** A fake HDHomeRun with two tuners and this lineup ([number, name]); `error` refuses every stream with it. */
async function fakeHdhr(name: string, lineup: [string, string][]) {
  const state = { error: null as string | null, open: 0, requests: 0 };
  const srv = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    if (req.url === '/discover.json') return res.end(JSON.stringify({ FriendlyName: name, ModelNumber: 'HDHR5-4DT', TunerCount: 2, DeviceID: name }));
    if (req.url === '/lineup.json') {
      return res.end(JSON.stringify(lineup.map(([n, g]) => ({ GuideNumber: n, GuideName: g, URL: `${base}/auto/v${n}`, HD: 1, VideoCodec: 'H264', AudioCodec: 'AAC' }))));
    }
    if (req.url === '/status.json') {
      const busy = !!state.error;
      return res.end(JSON.stringify([0, 1].map((i) => (busy ? { Resource: `tuner${i}`, VctNumber: '9', VctName: 'Other', TargetIP: '192.168.1.20' } : { Resource: `tuner${i}` }))));
    }
    if (req.url?.startsWith('/auto/')) {
      state.requests++;
      if (state.error) {
        res.writeHead(503, { 'X-HDHomeRun-Error': state.error, 'Content-Type': 'text/plain' });
        return res.end(state.error);
      }
      state.open++;
      res.on('close', () => state.open--);
      res.writeHead(200, { 'Content-Type': 'video/mp2t' });
      res.write(TS);
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  servers.push(srv);
  return { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, state };
}

async function addDevice(name: string, lineup: [string, string][]) {
  const fake = await fakeHdhr(name, lineup);
  const src = live.createSource({ name, type: 'hdhomerun', url: fake.url });
  await live.refreshSource(src.id);
  return { ...fake, src };
}
const row = (sourceId: string, number: string) => db.get('SELECT * FROM channels WHERE source_id = ? AND number = ?', sourceId, number)!;
const copiesOf = (r: any) => live.channelCopies(r).map((c: any) => `${c.source_id === A.src.id ? 'A' : 'B'}${c.number}`);

updateSettings({ liveTvSourceMode: 'failover' });
// A (aerial) and B (cable) carry the same channels under other numbers; B has two "Kanal D" and two "TVR 1".
const A = await addDevice('HDHomeRun A', [['1', 'TVR 1'], ['2', 'PRO TV HD'], ['5', 'Kanal D'], ['9', 'Only On A']]);
const B = await addDevice('HDHomeRun B', [['1', 'TVR 1'], ['7', 'TVR 1'], ['102', 'Pro TV HD '], ['101', 'Kanal D'], ['103', 'Kanal D']]);

test('copies are matched by name when the numbers differ, by name and number when a source has the name twice', () => {
  assert.deepEqual(copiesOf(row(A.src.id, '2')), ['A2', 'B102'], 'another number, same name (case and spaces aside)');
  assert.deepEqual(copiesOf(row(B.src.id, '102')), ['B102', 'A2'], 'both ways');
  assert.deepEqual(copiesOf(row(A.src.id, '1')), ['A1', 'B1'], 'the one with the same number, not B7');
  assert.deepEqual(copiesOf(row(A.src.id, '5')), ['A5'], 'two of that name on B, neither numbered 5: no guess');
  assert.deepEqual(copiesOf(row(B.src.id, '101')), ['B101', 'A5'], "A's only Kanal D backs up each of B's");
  assert.deepEqual(copiesOf(row(A.src.id, '9')), ['A9']);

  // The DVR's batch lookup agrees with the single one.
  const rows = [['A', '1'], ['A', '2'], ['A', '5'], ['A', '9'], ['B', '7'], ['B', '101'], ['B', '102']].map(([s, n]) => row(s === 'A' ? A.src.id : B.src.id, n!));
  const batch = live.channelCopyIds(rows.map((r) => ({ id: r.id, source_id: r.source_id })));
  for (const r of rows) assert.deepEqual(batch.get(r.id)!.map((c) => c.id), live.channelCopies(r).map((c: any) => c.id), `${r.name} ${r.number}`);

  // A hidden copy, or one on a source that is turned off, is no backup.
  db.run('UPDATE channels SET hidden = 1 WHERE id = ?', row(B.src.id, '102').id);
  assert.deepEqual(copiesOf(row(A.src.id, '2')), ['A2']);
  db.run('UPDATE channels SET hidden = 0 WHERE id = ?', row(B.src.id, '102').id);
});

test('nothing else to try: the log says why (no such channel, two of that name, hidden, turned off, separate mode)', () => {
  assert.equal(live.noBackupReason(row(A.src.id, '9')), 'no other source ("HDHomeRun B") has a channel named "Only On A"');
  assert.equal(live.noBackupReason(row(A.src.id, '5')), '"HDHomeRun B" has more than one channel named "Kanal D" and none numbered 5');
  // A copy there after all (B's own TVR 1 numbered 1; B's only "PRO TV HD"): no reason to give.
  assert.equal(live.noBackupReason(row(A.src.id, '1')), null);
  assert.equal(live.noBackupReason(row(A.src.id, '2')), null);
  // One of B's two Kanal D hidden: the other is its only visible one, so it is a copy.
  db.run('UPDATE channels SET hidden = 1 WHERE id = ?', row(B.src.id, '103').id);
  assert.equal(live.noBackupReason(row(A.src.id, '5')), null);
  assert.deepEqual(copiesOf(row(A.src.id, '5')), ['A5', 'B101']);
  db.run('UPDATE channels SET hidden = 0 WHERE id = ?', row(B.src.id, '103').id);
  db.run('UPDATE channels SET hidden = 1 WHERE id = ?', row(B.src.id, '102').id);
  assert.equal(live.noBackupReason(row(A.src.id, '2')), 'it is hidden on "HDHomeRun B"');
  db.run('UPDATE channels SET hidden = 0 WHERE id = ?', row(B.src.id, '102').id);
  live.updateSource(B.src.id, { enabled: false } as any);
  assert.equal(live.noBackupReason(row(A.src.id, '2')), '"HDHomeRun B" is turned off');
  live.updateSource(B.src.id, { enabled: true } as any);
  updateSettings({ liveTvSourceMode: 'separate' });
  assert.match(live.noBackupReason(row(A.src.id, '2'))!, /set to Separate/);
  updateSettings({ liveTvSourceMode: 'failover' });
});

test('every tuner on A in use: B plays the channel it numbers differently', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  A.state.error = '805 All Tuners In Use';
  const t0 = Date.now();
  const asked = A.state.requests;
  const pi = await live.playChannel(dev('name-1'), row(A.src.id, '2').id, { forceHls: true }, '127.0.0.1');
  assert.ok(live.liveJobBySession.get(pi.sessionId)!.opts.input.startsWith(B.url), 'B serves it');
  assert.equal(A.state.requests, asked, "A's status said every tuner was busy: B was tried first, A not asked");

  // Kanal D has no backup on B (two of that name): the viewer is told the tuners are in use, and the log says why.
  await assert.rejects(live.playChannel(dev('name-2'), row(A.src.id, '5').id, { forceHls: true }, '127.0.0.1'), (e: any) => e.code === 'tuner_busy');
  assert.ok(logSince(t0).some((l) => l.includes('Kanal D: not tried on another source: "HDHomeRun B" has more than one channel named "Kanal D"')));
  A.state.error = null;

  // The viewer leaves: the channel is kept warm (its tuner stays open). Shutdown stops it, tuner and all.
  stopSession(pi.sessionId, 'stopped');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(B.state.open, 1, 'kept warm for flipping back');
  assert.ok(live.stopAllLive() >= 1);
  await until(() => B.state.open === 0, 5000);
  assert.equal(live.stopAllLive(), 0, 'nothing left');
});
