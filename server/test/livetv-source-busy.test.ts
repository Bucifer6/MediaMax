/**
 * An IPTV provider's connection limit (M3U / Xtream max_connections; Xtream sets it from the account) is not "all the
 * tuners in use": it gets its own code, source_busy, so the players show the server's text (the provider's name and how
 * many connections it allows) instead of their translated "All the tuners are in use…". A tuner box at its limit is
 * still tuner_busy. Both still send the viewer to the same channel on another source.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const live = await import('../src/services/livetv/livetv.ts');
const { HttpError } = await import('../src/util/errors.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');

const now = new Date().toISOString();
db.insert('live_sources', { id: 'busy-xt', name: 'MyProvider', type: 'xtream', url: 'http://127.0.0.1:9', max_connections: 1, proxy_streams: 1, created_at: now });
db.insert('live_sources', { id: 'busy-m3u', name: 'Playlist', type: 'm3u', url: 'http://127.0.0.1:9', max_connections: 2, proxy_streams: 1, created_at: now });
db.insert('live_sources', { id: 'busy-hd', name: 'HDHR', type: 'hdhomerun', url: 'http://127.0.0.1:9', max_connections: 2, proxy_streams: 1, created_at: now });
db.insert('channels', { id: 'busy-c1', source_id: 'busy-xt', remote_id: '1', name: 'One', stream_url: 'http://127.0.0.1:9/1.ts' });

const refusal = (id: string): HttpError => {
  try {
    live.checkConnectionLimit(live.getSourceRow(id));
  } catch (e) {
    return e as HttpError;
  }
  throw new Error(`${id} was not refused`);
};

test('at its limit: an IPTV source says source_busy with its name and count, a tuner says tuner_busy; both fail over', () => {
  live.trackUpstream('busy-xt', 1);
  live.trackUpstream('busy-m3u', 2);
  live.trackUpstream('busy-hd', 2);
  try {
    const xt = refusal('busy-xt');
    assert.deepEqual([xt.statusCode, xt.code], [503, 'source_busy']);
    assert.equal(xt.message, 'All 1 connection(s) to "MyProvider" are in use. Stop another live stream and try again.');
    assert.equal(refusal('busy-m3u').code, 'source_busy');
    const hd = refusal('busy-hd');
    assert.deepEqual([hd.statusCode, hd.code], [503, 'tuner_busy']);
    // The next source is still tried (playChannel, the restream route).
    assert.equal(live.isTunerFailure(xt), true);
    assert.equal(live.isTunerFailure(hd), true);
    assert.equal(live.isTunerFailure(new HttpError(503, 'x', 'transcoder_busy')), false);
  } finally {
    live.trackUpstream('busy-xt', -1);
    live.trackUpstream('busy-m3u', -2);
    live.trackUpstream('busy-hd', -2);
  }
  // Below the limit: no refusal.
  assert.doesNotThrow(() => live.checkConnectionLimit(live.getSourceRow('busy-xt')));
});

test('the restream answers 503 source_busy with the provider text', async () => {
  const user = await createUser({ username: 'busyviewer', password: 'pw-123456', isAdmin: true, displayName: 'Busy Viewer' });
  const tok = issueToken(user.id, { deviceId: 'busy-dev', deviceName: 'TV', platform: 'web' }).token;
  const app = await buildApp();
  live.trackUpstream('busy-xt', 1);
  try {
    const r = await app.inject({ method: 'GET', url: `/api/v1/livetv/stream/busy-c1?token=${tok}` });
    assert.equal(r.statusCode, 503, r.body);
    assert.equal(r.json().error, 'source_busy');
    assert.match(r.json().message, /All 1 connection\(s\) to "MyProvider" are in use/);
  } finally {
    live.trackUpstream('busy-xt', -1);
    await app.close();
  }
});
