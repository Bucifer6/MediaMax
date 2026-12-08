// Recording tag lookups: MusicBrainz, ListenBrainz and Last.fm clients against local mocks.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

process.env.MEDIAMAX_DATA ??= path.join(os.tmpdir(), `mediamax-rt-${process.pid}`);
const { setProviderHttpOptions, clearCache } = await import('../src/services/metadata/http.ts');
const rt = await import('../src/services/music/recordingTags.ts');

const hits: { path: string; url: URL }[] = [];
let server: http.Server;
let mbSearch: unknown = { recordings: [] };
let lfFlaky = 0;
const M = (n: string) => `${n.repeat(8)}-0000-4000-8000-000000000000`;

before(async () => {
  server = http.createServer((req, res) => {
    const u = new URL(req.url!, 'http://x');
    hits.push({ path: u.pathname, url: u });
    const send = (status: number, json?: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(json === undefined ? '' : JSON.stringify(json));
    };
    if (u.pathname === '/mb/recording/' + M('1')) return send(200, { genres: [{ name: 'house', count: 3 }], tags: [{ name: 'deep house', count: 2 }, { name: 'x', count: 0 }] });
    if (u.pathname === '/mb/recording/' + M('4')) return send(404, { error: 'Not Found' });
    if (u.pathname === '/mb/recording/' + M('5')) return send(503, { error: 'busy' }, { 'retry-after': '0' });
    if (u.pathname === '/mb/recording') return send(200, mbSearch);
    if (u.pathname === '/lb/1/metadata/recording/') {
      const ids = (u.searchParams.get('recording_mbids') ?? '').split(',');
      return send(200, Object.fromEntries(ids.map((id) => [id, { tag: { recording: [{ tag: 'rock', count: 4 }, { tag: 'zero', count: 0 }], artist: [{ tag: 'nope', count: 9 }] } }])));
    }
    if (u.pathname === '/lf/2.0/') {
      const track = u.searchParams.get('track');
      if (track === 'Missing') return send(200, { error: 6, message: 'Track not found' });
      if (track === 'Flaky' && lfFlaky-- > 0) return send(200, { error: 11, message: 'Service Offline' });
      if (track === 'Single') return send(200, { toptags: { tag: { name: 'soul', count: 100 } } });
      return send(200, { toptags: { tag: [{ name: 'pop', count: 100 }, { name: 'zero', count: 0 }] } });
    }
    send(404);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const [id, p] of Object.entries({ musicbrainz: '/mb', listenbrainz: '/lb', lastfm: '/lf' })) setProviderHttpOptions(id, { base: base + p, minIntervalMs: 0 });
});
after(() => { server.close(); });
beforeEach(() => clearCache('musicbrainz'));

test('mbRecordingTags merges genres and tags', async () => {
  const r = await rt.mbRecordingTags(M('1'));
  assert.deepEqual(r, [{ name: 'house', count: 3 }, { name: 'deep house', count: 2 }]);
});

test('mbRecordingTags: a 503 throws, a 404 returns empty', async () => {
  await assert.rejects(() => rt.mbRecordingTags(M('5')));
  assert.deepEqual(await rt.mbRecordingTags(M('4')), []);
});

const rec = (over: Record<string, unknown>) => ({ id: M('a'), score: 98, title: 'Song', length: 200000, 'artist-credit': [{ name: 'Beyoncé', artist: { name: 'Beyoncé' } }], ...over });

test('mbFindRecording rejects a cover by another artist', async () => {
  mbSearch = { recordings: [rec({ score: 100, 'artist-credit': [{ name: 'Someone Else' }] })] };
  assert.equal(await rt.mbFindRecording({ artist: 'Beyonce', title: 'Song', durationMs: 200000 }), null);
});

test('mbFindRecording rejects a long live version', async () => {
  mbSearch = { recordings: [rec({ length: 245000 })] };
  assert.equal(await rt.mbFindRecording({ artist: 'Beyonce', title: 'Song', durationMs: 200000 }), null);
  // control: same artist and title, within 7 s, reaches the same checks and is accepted (fresh cache, same URL)
  clearCache('musicbrainz');
  mbSearch = { recordings: [rec({ length: 206000 })] };
  assert.equal(await rt.mbFindRecording({ artist: 'Beyonce', title: 'Song', durationMs: 200000 }), M('a'));
});

test('mbFindRecording accepts the matching recording', async () => {
  mbSearch = { recordings: [rec({ id: M('b'), length: 203000 })] };
  assert.equal(await rt.mbFindRecording({ artist: 'BEYONCE', title: 'Song ', durationMs: 201000 }), M('b'));
});

test('lbRecordingTags batches by 25', async () => {
  hits.length = 0;
  const ids = Array.from({ length: 30 }, (_, i) => `${String(i).padStart(8, '0')}-1111-4000-8000-000000000000`);
  const map = await rt.lbRecordingTags(ids);
  assert.equal(hits.filter((h) => h.path === '/lb/1/metadata/recording/').length, 2);
  assert.equal(map.size, 30);
  assert.deepEqual(map.get(ids[0]), [{ name: 'rock', count: 4 }]);
  assert.ok(map.get(ids[29]));
});

test('lastfmTrackTags returns [] for error 6 and tags otherwise', async () => {
  assert.deepEqual(await rt.lastfmTrackTags({ artist: 'A', title: 'Missing', apiKey: 'k' }), []);
  hits.length = 0;
  const r = await rt.lastfmTrackTags({ artist: 'A', title: 'Found', apiKey: 'secret' });
  assert.deepEqual(r, [{ name: 'pop', count: 100 }]);
  const q = hits.at(-1)!.url.searchParams;
  assert.equal(q.get('api_key'), 'secret');
  assert.equal(q.get('autocorrect'), '1');
});

test('mbFindRecording rejects a result without a score', async () => {
  const { score: _drop, ...noScore } = rec({ id: M('c') });
  mbSearch = { recordings: [noScore] };
  assert.equal(await rt.mbFindRecording({ artist: 'Beyonce', title: 'Song', durationMs: 200000 }), null);
});

test('lastfmTrackTags: a Last.fm error is not cached, so the next call asks again', async () => {
  lfFlaky = 1;
  await assert.rejects(() => rt.lastfmTrackTags({ artist: 'A', title: 'Flaky', apiKey: 'k' }), /error 11/);
  hits.length = 0;
  assert.deepEqual(await rt.lastfmTrackTags({ artist: 'A', title: 'Flaky', apiKey: 'k' }), [{ name: 'pop', count: 100 }]);
  assert.equal(hits.filter((h) => h.path === '/lf/2.0/').length, 1, 'the second call reached Last.fm');
});

test('lastfmTrackTags reads a single tag sent as an object', async () => {
  assert.deepEqual(await rt.lastfmTrackTags({ artist: 'A', title: 'Single', apiKey: 'k' }), [{ name: 'soul', count: 100 }]);
});
