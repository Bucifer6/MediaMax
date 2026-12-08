// Stage 2: measuring and storing every song's sound (track_sound), from the DJ analysis and as a back-fill.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { db } from '../src/db.ts';
import { analyseTrack } from '../src/services/dj/analysis.ts';
import { SOUND_DIM, SOUND_VERSION } from '../src/services/dj/sound.ts';
import { decodeVector, encodeVector, saveSound, soundAll, soundStatus } from '../src/services/dj/soundAnalysis.ts';

const ffmpeg = process.env.MEDIAMAX_FFMPEG ?? 'ffmpeg';
const hasFfmpeg = spawnSync(ffmpeg, ['-version']).status === 0;
const skip = !hasFfmpeg && 'ffmpeg not installed';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-sound-'));
const now = new Date().toISOString();
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'snd-lib', 'Music', 'music', JSON.stringify([tmp]), now);

/** A 150 s file: a sine mixed with noise (or digital silence). */
function makeFile(name: string, silent = false) {
  const f = path.join(tmp, name);
  const args = silent
    ? ['-f', 'lavfi', '-i', 'anullsrc=r=22050:cl=mono', '-t', '150']
    : ['-f', 'lavfi', '-i', 'sine=frequency=220:duration=150', '-f', 'lavfi', '-i', 'anoisesrc=d=150:a=0.1:r=22050', '-filter_complex', 'amix=inputs=2:duration=first'];
  const r = spawnSync(ffmpeg, ['-v', 'error', '-y', ...args, '-ac', '1', '-c:a', 'pcm_s16le', f]);
  assert.equal(r.status, 0, String(r.stderr));
  return f;
}
function addTrack(id: string, file: string) {
  db.run('INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at, duration_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, 'snd-lib', 'track', id, id, now, now, 150000);
  db.run('INSERT INTO media (id, item_id, path, container, duration_ms, size, mtime) VALUES (?,?,?,?,?,?,?)', `${id}-m`, id, file, 'wav', 150000, 1, 100);
}
const rows = (id: string) => db.all<any>('SELECT * FROM track_sound WHERE item_id = ?', id);

test('vectors round-trip through the BLOB and wrong sizes decode to null', () => {
  const v = Array.from({ length: SOUND_DIM }, (_, i) => i / 7 - 3);
  const back = decodeVector(encodeVector(v))!;
  assert.equal(back.length, SOUND_DIM);
  v.forEach((x, i) => assert.ok(Math.abs(back[i] - x) < 1e-5));
  assert.equal(decodeVector(null), null);
  assert.equal(decodeVector(new Uint8Array(SOUND_DIM * 4 - 4)), null);
});

test('analyseTrack stores a sound vector with the DJ analysis', { skip }, async () => {
  addTrack('snd-1', makeFile('a.wav'));
  await analyseTrack('snd-1');
  const r = rows('snd-1');
  assert.equal(r.length, 1);
  assert.equal(r[0].version, SOUND_VERSION);
  assert.equal(r[0].error, null);
  assert.equal(decodeVector(r[0].vector)!.length, SOUND_DIM);
});

test('soundAll back-fills a track that only has a DJ analysis, from excerpts', { skip }, async () => {
  const f = makeFile('b.wav');
  addTrack('snd-2', f);
  const f2 = path.join(tmp, 'b2.wav');
  fs.copyFileSync(f, f2);
  addTrack('snd-3', f2);
  assert.equal(await soundAll(undefined, 1), 1, 'limit 1: only one of the two pending tracks');
  assert.equal(rows('snd-2').length + rows('snd-3').length, 1);
  assert.equal(await soundAll(), 1);
  assert.equal(decodeVector(rows('snd-2')[0].vector)!.length, SOUND_DIM);
  assert.equal(decodeVector(rows('snd-3')[0].vector)!.length, SOUND_DIM);
  assert.equal(await soundAll(), 0, 'nothing pending any more');
});

test('a silent file stores one error and is not retried until the file changes', { skip }, async () => {
  addTrack('snd-silent', makeFile('s.wav', true));
  const before = soundStatus().analysed;
  assert.equal(await soundAll(undefined, undefined, (p) => p.endsWith('s.wav')), 1);
  const r = rows('snd-silent');
  assert.equal(r.length, 1);
  assert.ok(r[0].error);
  assert.equal(r[0].vector, null);
  assert.equal(soundStatus().analysed, before, 'a failed track is not counted as measured');
  assert.equal(await soundAll(undefined, undefined, (p) => p.endsWith('s.wav')), 0);
  db.run('UPDATE media SET mtime = mtime + 1 WHERE item_id = ?', 'snd-silent');
  assert.equal(await soundAll(undefined, undefined, (p) => p.endsWith('s.wav')), 1);
});

test('a track deleted before its sound is saved is skipped without an error', () => {
  assert.doesNotThrow(() => saveSound('snd-gone', 1, new Array(SOUND_DIM).fill(0.5)));
  assert.doesNotThrow(() => saveSound('snd-gone', 1, null, 'x'));
  assert.equal(rows('snd-gone').length, 0);
});

test('soundStatus counts measured tracks', { skip }, () => {
  const s = soundStatus();
  assert.equal(s.analysed, 3);
  assert.equal(s.total, 4);
});
