// Admin view of how much music is analysed for Radio/DJ (failures counted apart), and analysis after a scan.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { analysisStatus, ensureAnalysisColumns } = await import('../src/services/dj/analysis.ts');
const { recognitionStatus } = await import('../src/services/music/recognise.ts');
const { analyseAfterScan } = await import('../src/services/dj/afterScan.ts');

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
