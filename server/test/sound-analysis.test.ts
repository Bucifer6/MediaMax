// Stage 2: measuring and storing every song's sound (track_sound), from the DJ analysis and as a back-fill.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { db, UNKNOWN_DURATION_RETRY } from '../src/db.ts';
import { analyseAll, analyseTrack, getAnalysis } from '../src/services/dj/analysis.ts';
import { SOUND_DIM, SOUND_VERSION } from '../src/services/dj/sound.ts';
import { decodeExcerpts, decodeVector, encodeVector, saveSound, soundAll, soundStatus } from '../src/services/dj/soundAnalysis.ts';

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
/** A 44.1 kHz mono IEEE-float WAV (format 3): FFmpeg passes NaN and Inf samples in such files straight through. */
function floatWav(name: string, seconds: number, sample: (i: number) => number) {
  const n = Math.round(44100 * seconds);
  const b = Buffer.alloc(44 + n * 4);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(3, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(44100, 24);
  b.writeUInt32LE(44100 * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(32, 34); b.write('data', 36); b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) b.writeFloatLE(sample(i), 44 + i * 4);
  const f = path.join(tmp, name);
  fs.writeFileSync(f, b);
  return f;
}
const tone = (i: number) => 0.4 * Math.sin((2 * Math.PI * 220 * i) / 44100) + 0.1 * Math.sin((2 * Math.PI * 3 * i) / 44100) * Math.sin(i);
const rows = (id: string) => db.all<any>('SELECT * FROM track_sound WHERE item_id = ?', id);

test('vectors round-trip through the BLOB and wrong sizes decode to null', () => {
  const v = Array.from({ length: SOUND_DIM }, (_, i) => i / 7 - 3);
  const back = decodeVector(encodeVector(v))!;
  assert.equal(back.length, SOUND_DIM);
  v.forEach((x, i) => assert.ok(Math.abs(back[i] - x) < 1e-5));
  assert.equal(decodeVector(null), null);
  assert.equal(decodeVector(new Uint8Array(SOUND_DIM * 4 - 4)), null);
  assert.equal(decodeVector(new Uint8Array(SOUND_DIM * 4 + 4)), null);
});

test('a stored vector holding NaN or Inf decodes to null (treated as missing, measured again)', { skip }, async () => {
  for (const bad of [NaN, Infinity, -Infinity]) {
    const v = Array.from({ length: SOUND_DIM }, () => 0.5);
    v[3] = bad;
    assert.equal(decodeVector(encodeVector(v)), null, String(bad));
  }
  // A track whose stored vector is unusable is pending again and gets a fresh measurement.
  addTrack('snd-bad', makeFile('bad.wav'));
  const v = Array.from({ length: SOUND_DIM }, () => 0.5);
  v[7] = NaN;
  db.run('INSERT INTO track_sound (item_id, media_mtime, version, vector, analyzed_at) VALUES (?, 100, ?, ?, ?)', 'snd-bad', SOUND_VERSION, encodeVector(v), now);
  assert.equal(await soundAll(undefined, undefined, (p) => p.endsWith('bad.wav')), 1);
  assert.ok(decodeVector(rows('snd-bad')[0].vector)!.every(Number.isFinite));
  db.run('DELETE FROM items WHERE id = ?', 'snd-bad');
});

test('the background analysis stores a sound vector with the DJ analysis', { skip }, async () => {
  addTrack('snd-1', makeFile('a.wav'));
  await analyseTrack('snd-1', { withSound: true });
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

test('on-demand analysis does not measure the sound; the next soundAll does', { skip }, async () => {
  const only = (p: string) => p.endsWith('od.wav');
  addTrack('snd-od', makeFile('od.wav'));
  await analyseTrack('snd-od');
  assert.ok(getAnalysis('snd-od'), 'the DJ analysis is stored');
  assert.equal(rows('snd-od').length, 0, 'no sound measured on the request path');
  assert.equal(await soundAll(undefined, undefined, only), 1, 'pending for the background measurement');
  assert.equal(decodeVector(rows('snd-od')[0].vector)!.length, SOUND_DIM);
  // A changed file analysed on demand keeps its old measurement until the background run measures it again.
  db.run('UPDATE media SET mtime = mtime + 1 WHERE item_id = ?', 'snd-od');
  await analyseTrack('snd-od');
  assert.equal(rows('snd-od')[0].media_mtime, 100);
  assert.equal(await soundAll(undefined, undefined, only), 1);
  assert.equal(rows('snd-od')[0].media_mtime, 101);
});

test('analyseAll measures the sound of a new file with its analysis', { skip }, async () => {
  addTrack('snd-all', makeFile('all.wav'));
  assert.equal(await analyseAll(undefined, undefined, (p) => p.endsWith('all.wav')), 1);
  assert.ok(getAnalysis('snd-all'));
  const r = rows('snd-all');
  assert.equal(r.length, 1);
  assert.equal(r[0].error, null);
  assert.equal(decodeVector(r[0].vector)!.length, SOUND_DIM);
});

test('soundStatus counts measured tracks', { skip }, () => {
  const s = soundStatus();
  assert.equal(s.analysed, 5);
  assert.equal(s.total, 6);
});

test('decoded excerpts of a float file with NaN samples hold only finite samples', { skip }, async () => {
  const f = floatWav('nan-dec.wav', 12, (i) => (i % 4096 ? tone(i) : NaN));
  const [pcm] = await decodeExcerpts(f, [{ startMs: 0, lengthMs: 12_000 }]);
  assert.ok(pcm.length > 11025 * 11);
  assert.ok(pcm.every(Number.isFinite));
});

test('float files with NaN samples are measured (or fail) quickly and never hang the run', { skip }, async () => {
  const sparse = floatWav('sparse-nan.wav', 40, (i) => (i % 4096 ? tone(i) : NaN));
  const all = floatWav('all-nan.wav', 40, () => NaN);
  for (const [id, f] of [['snd-nan-sparse', sparse], ['snd-nan-all', all]] as const) {
    db.run('INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at, duration_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, 'snd-lib', 'track', id, id, now, now, 40000);
    db.run('INSERT INTO media (id, item_id, path, container, duration_ms, size, mtime) VALUES (?,?,?,?,?,?,?)', `${id}-m`, id, f, 'wav', 40000, 1, 100);
  }
  const t0 = performance.now();
  await analyseTrack('snd-nan-sparse', { withSound: true });
  await analyseTrack('snd-nan-all', { withSound: true });
  assert.ok(performance.now() - t0 < 30_000, `${(performance.now() - t0).toFixed(0)} ms`);
  const sparseRow = rows('snd-nan-sparse')[0];
  assert.equal(sparseRow.error, null, 'the rare NaN samples are zeroed: the tone is measured');
  assert.ok(decodeVector(sparseRow.vector)!.every(Number.isFinite));
  assert.equal(rows('snd-nan-all').length, 1, 'all-NaN audio stores one row (an error) and is not retried');
  // The excerpt path (soundAll) too.
  db.run('DELETE FROM track_sound WHERE item_id IN (?, ?)', 'snd-nan-sparse', 'snd-nan-all');
  assert.equal(await soundAll(undefined, undefined, (p) => p.endsWith('-nan.wav')), 2);
  assert.equal(rows('snd-nan-sparse')[0].error, null);
  assert.equal(rows('snd-nan-all').length, 1);
  db.run('DELETE FROM items WHERE id IN (?, ?)', 'snd-nan-sparse', 'snd-nan-all');
});

test('a song whose stored duration is 0 is analysed and measured from its decoded length', { skip }, async () => {
  const f = floatWav('nodur.wav', 40, tone);
  db.run('INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at, duration_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', 'snd-nodur', 'snd-lib', 'track', 'x', 'x', now, now, 0);
  db.run('INSERT INTO media (id, item_id, path, container, duration_ms, size, mtime) VALUES (?,?,?,?,?,?,?)', 'snd-nodur-m', 'snd-nodur', f, 'wav', 0, 1, 100);
  const a = await analyseTrack('snd-nodur', { withSound: true });
  assert.ok(a && Math.abs(a.durationMs - 40_000) < 500, `durationMs ${a?.durationMs}`);
  assert.ok(a.cueOutMs > 30_000, `cueOutMs ${a.cueOutMs}`);
  const r = rows('snd-nodur')[0];
  assert.equal(r.error, null, 'measured from the decoded PCM');
  assert.equal(decodeVector(r.vector)!.length, SOUND_DIM);
});

test('songs that failed only because their duration was unknown are tried again once', () => {
  const add = (id: string, dur: number | null) => {
    db.run('INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, 'snd-lib', 'track', id, id, now, now);
    db.run('INSERT INTO media (id, item_id, path, container, duration_ms, size, mtime) VALUES (?,?,?,?,?,?,?)', `${id}-m`, id, `/x/${id}.flac`, 'flac', dur, 1, 100);
    db.run("INSERT INTO track_sound (item_id, media_mtime, version, vector, analyzed_at, error) VALUES (?, 100, ?, NULL, ?, 'Silent or too short to measure')", id, SOUND_VERSION, now);
    db.run('INSERT INTO track_analysis (item_id, media_mtime, version, bpm, duration_ms, cue_out_ms, analyzed_at) VALUES (?, 100, 4, 120, ?, ?, ?)', id, dur ?? 0, dur ?? 0, now);
  };
  add('snd-u0', 0);
  add('snd-unull', null);
  add('snd-known', 150_000);
  db.exec(UNKNOWN_DURATION_RETRY);
  assert.equal(rows('snd-u0').length, 0);
  assert.equal(rows('snd-unull').length, 0);
  assert.equal(rows('snd-known').length, 1, 'a real failure with a known duration stays done');
  const analysed = (id: string) => db.all('SELECT 1 FROM track_analysis WHERE item_id = ?', id).length;
  assert.equal(analysed('snd-u0'), 0, 'its DJ analysis (duration 0, cue out at 0) is redone too');
  assert.equal(analysed('snd-known'), 1);
  db.run("DELETE FROM items WHERE id IN ('snd-u0', 'snd-unull', 'snd-known')");
});

test('a song deleted while it is being decoded is skipped without an error', { skip }, async () => {
  addTrack('snd-del', makeFile('del.wav'));
  const p = analyseTrack('snd-del', { withSound: true });
  db.run('DELETE FROM items WHERE id = ?', 'snd-del'); // while FFmpeg decodes
  assert.equal(await p, null);
  assert.equal(rows('snd-del').length, 0);
  assert.equal(db.all('SELECT 1 FROM track_analysis WHERE item_id = ?', 'snd-del').length, 0);
  // A deletion during a failing analysis (undecodable file) is skipped too.
  fs.writeFileSync(path.join(tmp, 'junk.wav'), Buffer.alloc(5000, 7));
  addTrack('snd-del2', path.join(tmp, 'junk.wav'));
  const p2 = analyseTrack('snd-del2', { withSound: true });
  db.run('DELETE FROM items WHERE id = ?', 'snd-del2');
  assert.equal(await p2, null);
  assert.equal(db.all('SELECT 1 FROM track_analysis WHERE item_id = ?', 'snd-del2').length, 0);
});

test('re-analysing a track (a beat-model or version upgrade) keeps its current sound measurement', { skip }, async () => {
  addTrack('snd-keep', makeFile('keep.wav'));
  await analyseTrack('snd-keep', { withSound: true });
  assert.equal(rows('snd-keep')[0].error, null);
  db.run("UPDATE track_sound SET analyzed_at = 'kept' WHERE item_id = ?", 'snd-keep');
  await analyseTrack('snd-keep', { useModel: true, withSound: true });
  assert.equal(rows('snd-keep')[0].analyzed_at, 'kept', 'current for this file and version: not measured again');
  // An older measurement version, or a changed file, is measured again.
  db.run('UPDATE track_sound SET version = ? WHERE item_id = ?', SOUND_VERSION - 1, 'snd-keep');
  await analyseTrack('snd-keep', { withSound: true });
  assert.notEqual(rows('snd-keep')[0].analyzed_at, 'kept');
  assert.equal(rows('snd-keep')[0].version, SOUND_VERSION);
  db.run("UPDATE track_sound SET analyzed_at = 'kept' WHERE item_id = ?", 'snd-keep');
  db.run('UPDATE media SET mtime = 101 WHERE item_id = ?', 'snd-keep');
  await analyseTrack('snd-keep', { withSound: true });
  assert.notEqual(rows('snd-keep')[0].analyzed_at, 'kept');
  assert.equal(rows('snd-keep')[0].media_mtime, 101);
  db.run('DELETE FROM items WHERE id = ?', 'snd-keep');
});
