/**
 * channels.video_codec is read from an HDHomeRun's lineup only at a refresh, and a source is refreshed only when due (up
 * to 12 h). After the upgrade that added the column, players that say what they decode therefore got MPEG-2 channels
 * copied (sound, black picture) until then. A migration marks every HDHomeRun due, so the next Live TV refresh reads
 * the codecs (and the tuner count); other sources keep their schedule.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';

const { db, HDHR_REFRESH_DUE } = await import('../src/db.ts');
const live = await import('../src/services/livetv/livetv.ts');

/* A fake HDHomeRun: discover.json (3 tuners) and lineup.json (an MPEG-2 and an H.264 channel). No stream is asked. */
const srv = http.createServer((req, res) => {
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  if (req.url === '/discover.json') return void res.end(JSON.stringify({ FriendlyName: 'HDHR', ModelNumber: 'HDHR5-4DT', TunerCount: 3, DeviceID: 'X' }));
  if (req.url === '/lineup.json') {
    return void res.end(JSON.stringify([
      { GuideNumber: '1', GuideName: 'TVR 1', URL: `${base}/auto/v1`, VideoCodec: 'MPEG2', AudioCodec: 'MPEG' },
      { GuideNumber: '2', GuideName: 'Pro TV', URL: `${base}/auto/v2`, HD: 1, VideoCodec: 'H264', AudioCodec: 'AAC' },
    ]));
  }
  res.statusCode = 404;
  res.end();
});
await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
after(() => {
  srv.close();
  srv.closeAllConnections();
});
const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;

test('after the upgrade, every HDHomeRun is refreshed at the next Live TV refresh: channel codecs and tuner count are read', async () => {
  const src = live.createSource({ name: 'HDHomeRun', type: 'hdhomerun', url });
  await live.refreshSource(src.id);
  const codecs = () => db.all('SELECT name, video_codec FROM channels WHERE source_id = ? ORDER BY number', src.id).map((r) => [r.name, r.video_codec]);
  assert.deepEqual(codecs(), [['TVR 1', 'mpeg2video'], ['Pro TV', 'h264']]);

  // A server upgraded from 1.0.27: the channels were there without a codec, the source refreshed an hour ago, and an
  // IPTV source too.
  const hourAgo = new Date(Date.now() - 3600000).toISOString();
  db.run('UPDATE channels SET video_codec = NULL WHERE source_id = ?', src.id);
  db.run('UPDATE live_sources SET last_refresh_at = ?, max_connections = NULL WHERE id = ?', hourAgo, src.id);
  db.run("INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, last_refresh_at, created_at) VALUES ('bf-m3u', 'IPTV', 'm3u', 'http://127.0.0.1:9/list.m3u', 1, 1, ?, ?)", hourAgo, hourAgo);
  // Not due: without the migration the codecs stay unknown for hours (MPEG-2 copied to a browser that can't decode it).
  await live.refreshDueSources();
  assert.deepEqual(codecs(), [['TVR 1', null], ['Pro TV', null]]);

  db.exec(HDHR_REFRESH_DUE);
  assert.equal(live.getSourceRow(src.id).last_refresh_at, null, 'the HDHomeRun is due');
  assert.equal(live.getSourceRow('bf-m3u').last_refresh_at, hourAgo, 'other sources keep their schedule');
  await live.refreshDueSources();
  assert.deepEqual(codecs(), [['TVR 1', 'mpeg2video'], ['Pro TV', 'h264']]);
  assert.equal(live.getSourceRow(src.id).max_connections, 3, 'the tuner count is read at the same refresh');
  assert.ok(live.getSourceRow(src.id).last_refresh_at, 'refreshed');
  assert.equal(live.getSourceRow('bf-m3u').last_refresh_at, hourAgo, 'not refreshed');
});

test('the statement runs as a migration after the one that adds channels.video_codec', () => {
  const src = fs.readFileSync(new URL('../src/db.ts', import.meta.url), 'utf8');
  const list = src.slice(src.indexOf('const MIGRATIONS'), src.indexOf('function migrate('));
  const column = list.indexOf('ALTER TABLE channels ADD COLUMN video_codec TEXT;');
  assert.ok(column > 0, 'the video_codec migration');
  assert.ok(list.indexOf('HDHR_REFRESH_DUE,', column) > column, 'HDHR_REFRESH_DUE is a later migration');
});
