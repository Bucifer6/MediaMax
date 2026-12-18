// Admin view of how much music is analysed for Radio/DJ (failures counted apart), and analysis after a scan.
import { beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { analysisStatus, ensureAnalysisColumns, newTracksPending } = await import('../src/services/dj/analysis.ts');
const { recognitionStatus } = await import('../src/services/music/recognise.ts');
const { analyseAfterScan, analyseAfterScans, ANALYSE_AFTER_SCAN_DELAY_MS } = await import('../src/services/dj/afterScan.ts');

const now = new Date().toISOString();
const LIB = 'cov-lib';
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB, 'Music', 'music', '[]', now);
ensureAnalysisColumns();

function track(id: string, analysis?: { error?: string; mtime?: number }) {
  db.insert('items', { id, library_id: LIB, type: 'track', title: id, sort_title: id, genres: '[]', duration_ms: 2000, added_at: now, updated_at: now });
  db.insert('media', { id: `${id}-m`, item_id: id, path: `/x/${id}.mp3`, container: 'mp3', duration_ms: 2000, size: 1, mtime: 5 });
  if (analysis) {
    db.run('INSERT INTO track_analysis (item_id, media_mtime, version, analyzed_at, error) VALUES (?, ?, ?, ?, ?)',
      id, analysis.mtime ?? 5, 6, now, analysis.error ?? null);
  }
}

beforeEach(() => {
  db.run("DELETE FROM items WHERE type = 'track'");
  track('good', {});
  track('bad', { error: 'cannot decode' });
  track('none');
});

test('analysisStatus counts failed analyses separately', () => {
  const s = analysisStatus();
  assert.equal(s.total, 3);
  assert.equal(s.analyzed, 2); // failed still counts as done for old clients' banner
  assert.equal(s.failed, 1);
});

test('a failure for an older version of the file is not counted as failed', () => {
  db.run("UPDATE track_analysis SET media_mtime = 1 WHERE item_id = 'bad'");
  assert.equal(analysisStatus().failed, 0);
});

test('recognitionStatus reports DJ analysis counts', () => {
  const r = recognitionStatus();
  assert.equal(r.djAnalysed, 1);
  assert.equal(r.djAnalysisFailed, 1);
  assert.equal(r.djAnalysisTotal, 3);
});

test('analyseAfterScan runs analysis only when new tracks are waiting', async () => {
  let runs = 0;
  const run = async () => { runs++; return true; };
  assert.equal(await analyseAfterScan(() => 0, run), false);
  assert.equal(runs, 0);
  assert.equal(await analyseAfterScan(() => 3, run), true);
  assert.equal(runs, 1);
});

test('after a burst of scans, analysis is asked for once, a quiet minute after the last', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    assert.equal(ANALYSE_AFTER_SCAN_DELAY_MS, 60_000);
    let runs = 0;
    let waiting = 4;
    const trigger = analyseAfterScans(() => waiting, async () => { runs++; return true; });
    trigger.poke();
    mock.timers.tick(30_000);
    trigger.poke(); // a watcher scan half a minute later
    mock.timers.tick(50_000);
    trigger.poke();
    mock.timers.tick(59_999);
    assert.equal(runs, 0, 'not while scans keep coming');
    mock.timers.tick(1);
    assert.equal(runs, 1);
    mock.timers.tick(10 * 60_000);
    assert.equal(runs, 1, 'once');
    // A scan that left nothing to analyse asks for nothing.
    waiting = 0;
    trigger.poke();
    mock.timers.tick(60_000);
    assert.equal(runs, 1);
    // stop() (server shutdown) drops a waiting trigger.
    waiting = 2;
    trigger.poke();
    trigger.stop();
    mock.timers.tick(60_000);
    assert.equal(runs, 1);
  } finally {
    mock.timers.reset();
  }
});

test('a debounced trigger that fires while analysis runs checks again after the run instead of asking for another', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let runs = 0;
    let busy = true; // the dj-analysis task is running: tracks it has not reached yet still count as waiting
    const trigger = analyseAfterScans(() => 3, async () => { runs++; return true; }, 60_000, () => {}, () => busy);
    trigger.poke();
    mock.timers.tick(60_000);
    assert.equal(runs, 0, 'not while the analysis runs');
    mock.timers.tick(5 * 60_000);
    assert.equal(runs, 0, 'still running');
    busy = false;
    mock.timers.tick(60_000);
    assert.equal(runs, 1, 'checked again once the run is over');
    mock.timers.tick(10 * 60_000);
    assert.equal(runs, 1, 'once');
    // stop() drops a re-armed trigger too.
    busy = true;
    trigger.poke();
    mock.timers.tick(60_000);
    trigger.stop();
    busy = false;
    mock.timers.tick(10 * 60_000);
    assert.equal(runs, 1);
  } finally {
    mock.timers.reset();
  }
});

test('a track with two media rows is not waiting when its analysis matches one of them', () => {
  assert.equal(newTracksPending(), 1, "only 'none'");
  db.insert('items', { id: 'dual', library_id: LIB, type: 'track', title: 'dual', sort_title: 'dual', genres: '[]', duration_ms: 2000, added_at: now, updated_at: now });
  db.insert('media', { id: 'dual-m1', item_id: 'dual', path: '/x/dual.mp3', container: 'mp3', duration_ms: 2000, size: 1, mtime: 100 });
  db.insert('media', { id: 'dual-m2', item_id: 'dual', path: '/x/dual.flac', container: 'flac', duration_ms: 2000, size: 1, mtime: 200 });
  assert.equal(newTracksPending(), 2, 'no analysis yet');
  db.run('INSERT INTO track_analysis (item_id, media_mtime, version, analyzed_at) VALUES (?, ?, ?, ?)', 'dual', 100, 6, now);
  assert.equal(newTracksPending(), 1, 'analysed for one of its files');
  db.run("UPDATE track_analysis SET media_mtime = 50 WHERE item_id = 'dual'");
  assert.equal(newTracksPending(), 2, 'neither file is the one analysed');
});
