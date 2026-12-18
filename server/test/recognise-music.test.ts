// "Recognise music": song identification (AcoustID, ids only for tagged tracks) and per-song tags from MusicBrainz,
// ListenBrainz and Last.fm. Every external service is a local mock; no real network calls.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-recognise-'));

const { db } = await import('../src/db.ts');
const { recogniseMusic, recognitionStatus } = await import('../src/services/music/recognise.ts');
const acoustid = await import('../src/services/music/acoustid.ts');
const { updateMusicSettings } = await import('../src/services/music/settings.ts');
const { setProviderHttpOptions, clearCache } = await import('../src/services/metadata/http.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { updateMetadataSettings } = await import('../src/services/metadata/config.ts');
const { updateSettings } = await import('../src/services/settings.ts');
const { familySourceCounts, getFeatureMap, refreshFeatureMap } = await import('../src/services/music/featureMap.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');

/* --------------------------------- mock services -------------------------------- */

const R = (n: string) => `${n}${n}${n}${n}${n}${n}${n}${n}-${n}${n}${n}${n}-4${n}${n}${n}-8${n}${n}${n}-${n.repeat(12)}`;
const DOWN = R('d'); // MusicBrainz answers 503 for this recording
const hits: string[] = [];
let acoustidScore = 0.95;
let acoustidRecording = R('6');
let acoustidBusy = 0; // AcoustID answers 503 to this many lookups

function route(p: string, q: URLSearchParams): { status?: number; json?: unknown } {
  if (p.startsWith('/mb/ws/2/recording/')) {
    const id = p.slice('/mb/ws/2/recording/'.length);
    if (id === DOWN) return { status: 503, json: { error: 'down' } };
    if (id.startsWith('bad00000-')) return { status: 500, json: { error: 'broken' } };
    return { json: { id, genres: [{ name: 'house', count: 5 }], tags: [{ name: 'seen live', count: 3 }] } };
  }
  if (p === '/mb/ws/2/recording') {
    const found = (q.get('query') ?? '').includes('"Found Song"');
    return { json: { recordings: found ? [{ id: R('5'), score: 100, title: 'Found Song', 'artist-credit': [{ name: 'Finder' }] }] : [] } };
  }
  if (p === '/lb/1/metadata/recording/') {
    const out: Record<string, unknown> = {};
    for (const id of (q.get('recording_mbids') ?? '').split(',')) out[id] = { tag: { recording: [{ tag: 'deep house', count: 2 }], artist: [{ tag: 'rock', count: 9 }] } };
    return { json: out };
  }
  if (p === '/lastfm/2.0/') {
    if (q.get('artist') === 'Vanishing') db.run("DELETE FROM items WHERE id = 't-vanish'"); // removed by a scan mid-run
    if (q.get('api_key') !== 'lf-key') return { json: { error: 10, message: 'Invalid API key' } };
    return { json: { toptags: { tag: [{ name: 'house', count: 100 }, { name: 'female vocalists', count: 50 }] } } };
  }
  if (p === '/acoustid/v2/lookup') {
    if (acoustidBusy > 0 && acoustidBusy--) return { status: 503, json: { status: 'error', error: { message: 'busy' } } };
    return { json: { status: 'ok', results: [{ id: R('a'), score: acoustidScore, recordings: [{ id: acoustidRecording, title: 'Other Title', artists: [{ id: R('b'), name: 'Someone Else' }] }] }] } };
  }
  return { status: 404, json: {} };
}

let server: http.Server;
before(async () => {
  server = http.createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    hits.push(u.pathname + u.search);
    const r = route(u.pathname, u.searchParams);
    res.writeHead(r.status ?? 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(r.json ?? {}));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const [id, p] of Object.entries({ musicbrainz: '/mb/ws/2', listenbrainz: '/lb', lastfm: '/lastfm', acoustid: '/acoustid' })) setProviderHttpOptions(id, { base: base + p, minIntervalMs: 0, holdMs: 10 });
  const fake = path.join(TMP, 'fpcalc');
  fs.writeFileSync(fake, '#!/bin/sh\nif [ "$1" = "-version" ]; then echo "fpcalc version 1.5.1"; exit 0; fi\necho \'{"duration": 2.0, "fingerprint": "AQADtFakeFingerprint"}\'\n', { mode: 0o755 });
  process.env.MEDIAMAX_FPCALC = fake;
  await acoustid.detectFingerprinter(true);
});
after(() => {
  server?.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

/* ------------------------------------ fixtures ------------------------------------ */

const now = new Date().toISOString();
const LIB = 'rec-lib';
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB, 'Music', 'music', '[]', now);
db.insert('items', { id: 'rec-artist', library_id: LIB, type: 'artist', title: 'Artist', sort_title: 'artist', added_at: now, updated_at: now });
db.insert('items', { id: 'rec-album', library_id: LIB, type: 'album', title: 'Album', sort_title: 'album', parent_id: 'rec-artist', genres: '[]', added_at: now, updated_at: now });

function track(id: string, o: { mbid?: string; artist?: string; title?: string } = {}) {
  db.insert('items', {
    id, library_id: LIB, type: 'track', title: o.title ?? id, sort_title: id, parent_id: 'rec-album', grandparent_id: 'rec-artist', genres: '[]', duration_ms: 2000,
    external_ids: JSON.stringify(o.mbid ? { musicbrainzRecording: o.mbid } : {}),
    extra: JSON.stringify({ tags: { artist: o.artist ?? 'Artist', title: o.title ?? id } }),
    added_at: now, updated_at: now,
  });
  db.insert('media', { id: `${id}-m`, item_id: id, path: path.join(TMP, `${id}.mp3`), container: 'mp3', duration_ms: 2000, size: 1, mtime: 1 });
  return id;
}
const row = (id: string) => db.get<Record<string, any>>('SELECT * FROM items WHERE id = ?', id)!;
const sources = (id: string) => db.all<{ source: string }>('SELECT DISTINCT source FROM track_genres WHERE item_id = ? ORDER BY source', id).map((r) => r.source);
const checks = (id: string) => db.all<{ source: string; ref: string | null }>('SELECT source, ref FROM recognition_checks WHERE item_id = ? ORDER BY source', id).map((r) => ({ ...r }));
const hitsFor = (prefix: string) => hits.filter((h) => h.startsWith(prefix));

function useSources(o: { musicbrainz: boolean; lastfm: boolean }) {
  updateMetadataSettings({ providers: { musicbrainz: { enabled: o.musicbrainz, apiKey: null } } as any });
  updateSettings({ lastfm: { apiKey: o.lastfm ? 'lf-key' : null, sharedSecret: null } });
}

beforeEach(() => {
  db.run("DELETE FROM items WHERE type = 'track'");
  db.run('DELETE FROM acoustid_results');
  clearCache();
  refreshFeatureMap();
  hits.length = 0;
  acoustidScore = 0.95;
  acoustidRecording = R('6');
  acoustidBusy = 0;
  updateMusicSettings({ recognition: { enabled: true }, acoustid: { apiKey: null, autoIdentify: false, autoApplyScore: 0 } });
  useSources({ musicbrainz: true, lastfm: true });
});

/* -------------------------------------- tests -------------------------------------- */

test('no network when recognition is off', async () => {
  track('t-off', { mbid: R('1') });
  updateMusicSettings({ recognition: { enabled: false }, acoustid: { apiKey: 'acoustid-key', autoIdentify: true, autoApplyScore: 0.9 } });
  const r = await recogniseMusic(() => undefined);
  assert.equal(hits.length, 0);
  assert.deepEqual(r, { identified: 0, tagged: 0, artists: 0, errors: 0, busy: 0 });
});

test('no network when musicbrainz is disabled and no lastfm key', async () => {
  track('t-none', { mbid: R('1') });
  useSources({ musicbrainz: false, lastfm: false });
  const r = await recogniseMusic(() => undefined);
  assert.equal(hits.length, 0);
  assert.deepEqual(r, { identified: 0, tagged: 0, artists: 0, errors: 0, busy: 0 });
  assert.deepEqual(checks('t-none'), []);
});

test('tags a tagged track by recording id from all three sources', async () => {
  const id = track('t-all', { mbid: R('1'), artist: 'Some Artist', title: 'Some Song' });
  const progress: number[] = [];
  const r = await recogniseMusic((p) => progress.push(p));
  assert.equal(hitsFor(`/mb/ws/2/recording/${R('1')}`).length, 1);
  assert.equal(hitsFor('/lb/1/metadata/recording/').length, 1);
  const lf = new URL(hitsFor('/lastfm/2.0/')[0], 'http://x').searchParams;
  assert.deepEqual([lf.get('method'), lf.get('artist'), lf.get('track'), lf.has('mbid')], ['track.gettoptags', 'Some Artist', 'Some Song', false], 'Last.fm is asked by artist and title only');
  assert.deepEqual(sources(id), ['lastfm', 'listenbrainz', 'musicbrainz']);
  assert.deepEqual(checks(id), [{ source: 'lastfm', ref: R('1') }, { source: 'listenbrainz', ref: R('1') }, { source: 'musicbrainz', ref: R('1') }]);
  assert.equal(getFeatureMap().byId(id)!.family, 'Electronic');
  assert.deepEqual(r, { identified: 0, tagged: 1, artists: 0, errors: 0, busy: 0 });
  track('t-all-untouched', { artist: 'X', title: 'Y' });
  assert.deepEqual(recognitionStatus(), { tracks: 2, identified: 1, withSongGenres: 1, artistsLinked: 0, soundAnalysed: 0, soundTotal: 2, learned: 0, learnerAccuracy: null, djAnalysed: 0, djAnalysisTotal: 2, djAnalysisFailed: 0 });
  assert.equal(progress.at(-1), 100);
  assert.ok(progress.every((p, i) => p >= 0 && p <= 100 && (i === 0 || p >= progress[i - 1])), `progress is monotonic: ${progress}`);
});

test('a 503 from MusicBrainz does not mark checked and does not stop Last.fm', async () => {
  const id = track('t-down', { mbid: DOWN });
  const r = await recogniseMusic(() => undefined);
  assert.ok(r.busy >= 1, 'counted as not answered');
  assert.equal(r.errors, 0, 'not as an error');
  const summary = recentLogLines(2000).filter((l) => l.includes('[INFO] recognise: Recognise music:')).at(-1) ?? '';
  assert.match(summary, /not answered \(asked again next run\): musicbrainz \d+/, summary);
  assert.doesNotMatch(summary, /failed:/, summary);
  const c = checks(id).map((x) => x.source);
  assert.ok(!c.includes('musicbrainz'));
  assert.ok(c.includes('lastfm'));
  assert.ok(sources(id).includes('lastfm'));
});

test('a provider is given up on for the run after 5 errors in a row', async () => {
  for (let n = 1; n <= 7; n++) track(`t-broken-${n}`, { mbid: `bad00000-0000-4000-8000-00000000000${n}` });
  const r = await recogniseMusic(() => undefined);
  const asked = new Set(hitsFor('/mb/ws/2/recording/').map((h) => h.split('?')[0]));
  assert.equal(asked.size, 5);
  assert.equal(r.errors, 5);
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) n FROM recognition_checks WHERE source = 'lastfm'")!.n, 7, 'other providers carry on');
});

test('a track deleted during the run does not stop the run', async () => {
  track('t-vanish', { mbid: R('7'), artist: 'Vanishing', title: 'Gone' });
  track('t-stays', { mbid: R('8'), artist: 'Staying', title: 'Here' });
  const r = await recogniseMusic(() => undefined);
  assert.equal(db.get("SELECT 1 FROM items WHERE id = 't-vanish'"), undefined);
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) n FROM recognition_checks WHERE item_id = 't-vanish'")!.n, 0);
  assert.deepEqual(checks('t-stays').map((c) => c.source), ['lastfm', 'listenbrainz', 'musicbrainz']);
  assert.equal(r.errors, 0);
});

test('a rerun makes no calls', async () => {
  track('t-rerun-1', { mbid: R('2') });
  track('t-rerun-2', { artist: 'Nobody', title: 'Unknown Song' });
  track('t-rerun-3', { artist: 'Finder', title: 'Found Song' });
  await recogniseMusic(() => undefined);
  const n = hits.length;
  assert.equal(hitsFor(`/mb/ws/2/recording/${R('5')}`).length, 1, 'a recording found by search is looked up');
  assert.equal(checks('t-rerun-3').find((c) => c.source === 'musicbrainz')!.ref, R('5'));
  assert.equal(checks('t-rerun-2').find((c) => c.source === 'musicbrainz')!.ref, null);
  clearCache();
  await recogniseMusic(() => undefined);
  assert.equal(hits.length, n);
});

test('a changed recording id is re-fetched', async () => {
  const id = track('t-change', { mbid: R('3') });
  await recogniseMusic(() => undefined);
  assert.equal(hitsFor(`/mb/ws/2/recording/${R('4')}`).length, 0);
  db.run('UPDATE items SET external_ids = ? WHERE id = ?', JSON.stringify({ musicbrainzRecording: R('4') }), id);
  await recogniseMusic(() => undefined);
  assert.equal(hitsFor(`/mb/ws/2/recording/${R('4')}`).length, 1);
  assert.equal(checks(id).find((c) => c.source === 'musicbrainz')!.ref, R('4'));
});

test('a tagged track gets its recording id but keeps its title', async () => {
  const id = track('t-ident', { artist: 'Tagged Artist', title: 'My Title' });
  updateMusicSettings({ acoustid: { apiKey: 'acoustid-key', autoIdentify: true, autoApplyScore: 0 } });
  const r = await recogniseMusic(() => undefined);
  assert.equal(hitsFor('/acoustid/v2/lookup').length, 1);
  const t = row(id);
  assert.equal(JSON.parse(t.external_ids).musicbrainzRecording, R('6'));
  assert.equal(JSON.parse(t.external_ids).acoustid, R('a'));
  assert.equal(t.title, 'My Title');
  const pm = JSON.parse(t.provider_meta ?? '{}');
  assert.equal(pm.identified.score, 0.95);
  assert.equal(pm.credits, undefined);
  assert.equal(r.identified, 1);
  // The tag step then uses the new recording id.
  assert.equal(hitsFor(`/mb/ws/2/recording/${R('6')}`).length, 1);
});

test('a tagged track below 0.9 is not applied', async () => {
  const id = track('t-low', { artist: 'Tagged Artist', title: 'Low Title' });
  acoustidScore = 0.85;
  updateMusicSettings({ acoustid: { apiKey: 'acoustid-key', autoIdentify: true, autoApplyScore: 0 } });
  const r = await recogniseMusic(() => undefined);
  assert.equal(hitsFor('/acoustid/v2/lookup').length, 1);
  assert.equal(JSON.parse(row(id).external_ids).musicbrainzRecording, undefined);
  assert.equal(row(id).title, 'Low Title');
  assert.equal(r.identified, 0);
});

test('identification is skipped when autoIdentify is false', async () => {
  track('t-noauto', { artist: 'Tagged Artist', title: 'No Auto' });
  updateMusicSettings({ acoustid: { apiKey: 'acoustid-key', autoIdentify: false, autoApplyScore: 0 } });
  await recogniseMusic(() => undefined);
  assert.equal(hitsFor('/acoustid/v2/lookup').length, 0);
});

const lastSummary = () => recentLogLines(2000).filter((l) => l.includes('[INFO] recognise: Recognise music:')).at(-1) ?? '';

test('the summary line says whether identification ran, and why not', async () => {
  track('t-why-1', { mbid: R('1') });
  await recogniseMusic(() => undefined);
  assert.match(lastSummary(), /Recognise music: identification off \(no AcoustID key\); tagged 1, linked 0 artist\(s\)$/);

  db.run("DELETE FROM recognition_checks WHERE item_id = 't-why-1'");
  updateMusicSettings({ acoustid: { apiKey: 'acoustid-key', autoIdentify: false, autoApplyScore: 0 } });
  await recogniseMusic(() => undefined);
  assert.match(lastSummary(), /identification off \(automatic identification is off\); tagged 1/);

  track('t-why-2', { artist: 'Tagged Artist', title: 'Why Two' });
  updateMusicSettings({ acoustid: { apiKey: 'acoustid-key', autoIdentify: true, autoApplyScore: 0 } });
  await recogniseMusic(() => undefined);
  assert.match(lastSummary(), /Recognise music: identified 1 of 1 checked; tagged/);
});

test('an AcoustID that turns lookups away is asked again in the next run, not in 30 days', async () => {
  const id = track('t-busy-id', { artist: 'Tagged Artist', title: 'Busy Id' });
  updateMusicSettings({ acoustid: { apiKey: 'acoustid-key', autoIdentify: true, autoApplyScore: 0 } });
  acoustidBusy = 3; // every try of this run's lookup
  const r = await recogniseMusic(() => undefined);
  assert.equal(r.identified, 0);
  assert.equal(hitsFor('/acoustid/v2/lookup').length, 3);
  assert.equal(db.get("SELECT 1 FROM acoustid_results WHERE item_id = ? AND status = 'error'", id), undefined, 'not stored as a failed identification');
  assert.match(lastSummary(), /Recognise music: identification: 1 not answered \(asked again next run\); tagged/);
  const again = await recogniseMusic(() => undefined);
  assert.equal(hitsFor('/acoustid/v2/lookup').length, 4, 'looked up again');
  assert.equal(again.identified, 1);
  assert.equal(JSON.parse(row(id).external_ids).musicbrainzRecording, R('6'));
});

test('the missing-fingerprinter hint fits the platform', () => {
  assert.match(acoustid.fingerprinterHint('win32'), /fpcalc\.exe.*VIBE_FPCALC/);
  assert.match(acoustid.fingerprinterHint('darwin'), /brew install chromaprint/);
  assert.match(acoustid.fingerprinterHint('linux'), /libchromaprint-tools.*VIBE_FPCALC/);
});

test('GET /admin/music reports recognition status and PUT toggles it', async () => {
  track('t-route', { mbid: R('1') });
  const admin = await createUser({ username: 'rec-admin', password: 'pass1234', isAdmin: true });
  const headers = { authorization: `Bearer ${issueToken(admin.id, { deviceId: 'rec-d', deviceName: 't', platform: 'web' }).token}` };
  const app = await buildApp();
  try {
    const put = await app.inject({ method: 'PUT', url: '/api/v1/admin/music', headers, payload: { recognition: { enabled: false } } });
    assert.equal(put.statusCode, 200);
    const got = (await app.inject({ method: 'GET', url: '/api/v1/admin/music', headers })).json();
    assert.equal(got.settings.recognition.enabled, false);
    assert.equal(typeof got.recognition.tracks, 'number');
    assert.equal(got.recognition.tracks, 1);
    assert.equal(got.recognition.identified, 1);
  } finally {
    await app.close();
  }
});

test('familySourceCounts: a track with no local genres gets its family from online tags', async () => {
  track('t-cover', { mbid: R('1') });
  assert.deepEqual(familySourceCounts(true), { own: 0, online: 0, album: 0, artist: 0, learned: 0, none: 1 });
  await recogniseMusic(() => undefined);
  assert.deepEqual(familySourceCounts(false), { own: 0, online: 0, album: 0, artist: 0, learned: 0, none: 1 });
  assert.deepEqual(familySourceCounts(true), { own: 0, online: 1, album: 0, artist: 0, learned: 0, none: 0 });
});
