// Status and pending queries over tracks stay fast when the planner statistics were taken on near-empty tables (a fresh
// install's first big scan, before statistics are refreshed): SQLite would otherwise scan the media path index once
// per track, which took about 90 s at 50k tracks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '../src/db.js';
import { soundStatus } from '../src/services/dj/soundAnalysis.js';
import { analysisStatus } from '../src/services/dj/analysis.js';

const NOW = new Date().toISOString();
const TRACKS = 20_000;

test('status counts stay fast with statistics taken on empty tables', () => {
  db.exec('ANALYZE');
  db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'sp-lib', 'Music', 'music', '[]', NOW);
  db.tx(() => {
    for (let i = 0; i < TRACKS; i++) {
      db.run("INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at) VALUES (?, 'sp-lib', 'track', ?, ?, ?, ?)", `sp-${i}`, `sp-${i}`, `sp-${i}`, NOW, NOW);
      db.run("INSERT INTO media (id, item_id, path, container, duration_ms, size, mtime) VALUES (?, ?, ?, 'mp3', 1, 1, 1)", `sp-${i}-m`, `sp-${i}`, `/sp/${i}.mp3`);
    }
  });
  for (const [name, fn] of [['sound', soundStatus], ['analysis', analysisStatus]] as const) {
    const t0 = performance.now();
    const s = fn() as { total: number };
    const ms = performance.now() - t0;
    console.log(`${name} status: ${Math.round(ms)} ms`);
    assert.equal(s.total, TRACKS);
    assert.ok(ms < 2000, `${name} status took ${Math.round(ms)} ms`);
  }
});
