// The optional Beat This! model: its feature front end and postprocessing (against the reference implementation's
// numbers), how its beats refine the DSP grid, the pinned download, background analysis and the admin routes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { BT_BANDS, BT_BORDER, BT_CHUNK, beatsFromLogits, btFrames, chunkPlan, gridFromBeats, inferLogits, logMel, melFilters, peakTimes } from '../src/services/dj/beatThis.ts';
import { createBeatModel, setBeatModel } from '../src/services/dj/beatModel.ts';

const ffmpeg = process.env.MEDIAMAX_FFMPEG ?? 'ffmpeg';
const hasFfmpeg = spawnSync(ffmpeg, ['-version']).status === 0;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-beatmodel-'));

test('mel filterbank matches the reference (torchaudio slaney, 30 Hz–11 kHz, 128 bands)', () => {
  const f = melFilters();
  assert.equal(f.length, 128);
  // reference values from @jgorset/beat-this preprocessing.json (exported from torchaudio)
  const near = (a: [number, number], b: [number, number]) => a[0] === b[0] && Math.abs(a[1] - b[1]) < 1e-4;
  assert.ok(near(f[0][0], [2, 0.5115262866]) && near(f[0][1], [3, 0.6454877853]) && f[0].length === 2, JSON.stringify(f[0]));
  assert.ok(near(f[1][0], [3, 0.3545122147]) && near(f[1][1], [4, 0.8025019765]), JSON.stringify(f[1]));
  assert.equal(f[64].length, 5);
  assert.ok(near(f[64][0], [93, 0.3323864341]) && near(f[64][4], [97, 0.0669106618]));
  assert.equal(f[127].length, 26);
  assert.ok(near(f[127][0], [485, 0.0292457528]) && near(f[127][25], [510, 0.0631650090]));
});

test('log-mel features: 50 frames a second, centred frames, the tone lands in its band', () => {
  const sr = 22050, pcm = new Float32Array(sr * 2);
  for (let i = 0; i < pcm.length; i++) pcm[i] = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / sr);
  const mel = logMel(pcm);
  const frames = btFrames(pcm.length);
  assert.equal(frames, 101);
  assert.equal(mel.length, frames * BT_BANDS);
  const mid = mel.subarray(50 * BT_BANDS, 51 * BT_BANDS);
  let best = 0;
  for (let b = 1; b < BT_BANDS; b++) if (mid[b] > mid[best]) best = b;
  // 1 kHz is slaney mel 15: band (15 - mel(30 Hz)) / (mel(11 kHz) - mel(30 Hz)) · 129 - 1 ≈ 37
  assert.ok(best >= 36 && best <= 38, `1 kHz peaks in band ${best}`);
  assert.ok(mel.every((v) => Number.isFinite(v) && v >= 0));
  assert.equal(logMel(new Float32Array(1000)).length, btFrames(1000) * BT_BANDS); // shorter than one FFT: still finite frames
});

test('model windows cover every frame exactly once, with borders dropped', async () => {
  for (const frames of [10, 1487, 1488, 1489, 1500, 3000, 7777]) {
    const plan = chunkPlan(frames);
    assert.ok(plan.every((c) => c.count <= BT_CHUNK));
    const mel = new Float32Array(frames * BT_BANDS);
    for (let f = 0; f < frames; f++) mel[f * BT_BANDS] = f; // band 0 carries the frame number
    const seen = new Uint16Array(frames);
    const { beat } = await inferLogits(mel, async (win, n) => {
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = win[i * BT_BANDS];
      return { beat: out, downbeat: out };
    });
    // every frame got its own feature back (padding frames are zeros and are never kept)
    for (let f = 0; f < frames; f++) {
      if (beat[f] === f) seen[f]++;
    }
    assert.equal(seen.reduce((a, b) => a + b, 0), frames, `${frames} frames`);
  }
  assert.equal(BT_BORDER, 6);
});

test('peak picking: positive 7-frame maxima, plateaus merged, downbeats snapped to beats', () => {
  const beat = new Float32Array(300).fill(-5), down = new Float32Array(300).fill(-5);
  for (let f = 10; f < 300; f += 25) beat[f] = 3;
  beat[110] = -1; // a negative peak never counts
  beat[160] = 3; beat[161] = 3; // a plateau: one beat between the two frames
  for (let f = 11; f < 300; f += 100) down[f] = 2; // one frame off the beat
  const { beats, downbeats } = beatsFromLogits(beat, down);
  assert.deepEqual(beats.slice(0, 4), [0.2, 0.7, 1.2, 1.7]);
  assert.ok(!beats.includes(2.2), 'negative logit');
  assert.ok(beats.includes(3.21), JSON.stringify(beats));
  // 0.22 → the beat at 0.2; 2.22 has no beat (2.2 was negative) → the nearer of 1.7 and 2.7; 4.22 → 4.2
  assert.deepEqual(downbeats, [0.2, 2.7, 4.2]);
  assert.deepEqual(peakTimes(new Float32Array([0, 1, 0])), [0.02]);
});

const grid = (bpm: number, first: number, n: number, jitter = 0) => {
  let s = 7;
  const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296) * 2 - 1;
  return Array.from({ length: n }, (_, i) => first + (i * 60) / bpm + jitter * rnd());
};

test('the model fixes the DSP tempo level, beat phase and bar phase', () => {
  // drum and bass read at half time by the DSP: the model's 172 BPM beats win
  const b = grid(172, 0.31, 400, 0.008);
  const d = b.filter((_, i) => i % 4 === 2);
  const g = gridFromBeats(b, d, { bpm: 86, beatOffsetMs: 310 })!;
  assert.equal(g.bpm, 172);
  assert.ok(g.changed.includes('tempo'));
  const period = 60000 / 172;
  const dbOff = (((g.downbeatMs! - (310 + 2 * period)) % (4 * period)) + 4 * period) % (4 * period);
  assert.ok(Math.min(dbOff, 4 * period - dbOff) < 20, `downbeat ${g.downbeatMs}`);
  // the DSP grid on the off-beat: the beats move it back on the beat, tempo kept
  const h = grid(124, 0.5, 300, 0.005);
  const g2 = gridFromBeats(h, h.filter((_, i) => i % 4 === 0), { bpm: 124, beatOffsetMs: 500 + 242 })!;
  assert.equal(g2.bpm, 124);
  assert.ok(g2.changed.includes('phase'));
  const circ = (x: number, p: number) => { const m = ((x % p) + p) % p; return Math.min(m, p - m); };
  assert.ok(circ(g2.beatOffsetMs - 500, 60000 / 124) < 15, `beat phase ${g2.beatOffsetMs}`);
  assert.ok(g2.fit > 0.95);
  // DSP already right: nothing but the downbeat to report
  const g3 = gridFromBeats(h, h.filter((_, i) => i % 4 === 0), { bpm: 124, beatOffsetMs: 500 })!;
  assert.deepEqual(g3.changed, ['downbeat']);
  // too few downbeats or no agreement on the bar: no downbeat, the energy vote decides
  assert.equal(gridFromBeats(h, h.slice(0, 5).filter((_, i) => i % 4 === 0), { bpm: 124, beatOffsetMs: 500 })!.downbeatMs, null);
  assert.equal(gridFromBeats(h, h.filter((_, i) => i % 2 === 0), { bpm: 124, beatOffsetMs: 500 })!.downbeatMs, null);
});

test('the model is ignored where it disagrees in other ways or has no steady beat', () => {
  const h = grid(124, 0.5, 300);
  assert.equal(gridFromBeats(h.slice(0, 10), [], { bpm: 124, beatOffsetMs: 500 }), null, 'too few beats');
  assert.equal(gridFromBeats(h, [], { bpm: 100, beatOffsetMs: 0 }), null, '124 against 100: not a metrical level');
  let t = 0;
  const rubato = Array.from({ length: 200 }, (_, i) => (t += 0.3 + 0.3 * Math.abs(Math.sin(i * 1.7))));
  assert.equal(gridFromBeats(rubato, [], { bpm: 120, beatOffsetMs: 0 }), null, 'no steady tempo');
  // no DSP tempo (e.g. it found no beat): the model's tempo is used
  const g = gridFromBeats(h, [], { bpm: null, beatOffsetMs: null })!;
  assert.ok(Math.abs(g.bpm - 124) < 0.5);
});

async function serve(body: Buffer) {
  const srv = http.createServer((_q, r) => {
    r.writeHead(200, { 'content-length': body.length });
    r.end(body);
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  return { url: `http://127.0.0.1:${(srv.address() as { port: number }).port}/model.onnx`, close: () => srv.close() };
}

test('download: pinned by SHA-256, a mismatch installs nothing, remove deletes it', async () => {
  const body = crypto.randomBytes(4096);
  const sha256 = crypto.createHash('sha256').update(body).digest('hex');
  const s = await serve(body);
  try {
    const bad = createBeatModel({ dataDir: path.join(tmp, 'bad'), pin: { url: s.url, sha256: 'f'.repeat(64), bytes: body.length }, unsupported: null, detect: async () => ({ beats: [], downbeats: [] }) });
    bad.startDownload();
    await bad.downloadDone();
    assert.equal(bad.ready(), false);
    const st = bad.status({ beatModel: true }, { refined: 0, analyzed: 0 });
    assert.match(st.model.error ?? '', /SHA-256 mismatch/);
    assert.deepEqual(fs.readdirSync(path.join(tmp, 'bad', 'dj', 'models')), [], 'no partial file left');

    const big = createBeatModel({ dataDir: path.join(tmp, 'big'), pin: { url: s.url, sha256, bytes: 100 }, unsupported: null, detect: async () => ({ beats: [], downbeats: [] }) });
    big.startDownload();
    await big.downloadDone();
    assert.match(big.status({ beatModel: true }, { refined: 0, analyzed: 0 }).model.error ?? '', /larger than expected/);

    const ok = createBeatModel({ dataDir: path.join(tmp, 'ok'), pin: { url: s.url, sha256, bytes: body.length }, unsupported: null, detect: async () => ({ beats: [], downbeats: [] }) });
    assert.equal(ok.usable({ beatModel: true }), false, 'not downloaded yet');
    ok.startDownload();
    await ok.downloadDone();
    assert.equal(ok.ready(), true);
    assert.equal(ok.usable({ beatModel: true }), true);
    assert.equal(ok.usable({ beatModel: false }), false, 'turned off');
    await ok.deleteModel();
    assert.equal(ok.ready(), false);

    const no = createBeatModel({ dataDir: path.join(tmp, 'no'), pin: { url: s.url, sha256, bytes: body.length }, unsupported: 'No build here' });
    assert.throws(() => no.startDownload(), /No build here/);
    assert.equal(no.status({ beatModel: true }, { refined: 0, analyzed: 0 }).unsupported, 'No build here');
  } finally {
    s.close();
  }
});

/** A 124 BPM kick track from D0 = 0.5 s, rendered by ffmpeg (kick on every beat, accented on the downbeat). */
function kickTrack(file: string, bars = 40) {
  const beat = 60 / 124, d0 = 0.5;
  const u = `mod(t-${d0},${beat.toFixed(5)})`;
  const expr = `gte(t,${d0})*0.8*sin(2*PI*55*${u})*exp(-18*${u})+0.08*(2*random(0)-1)*exp(-90*mod(t-${d0 + beat / 2},${beat.toFixed(5)}))`;
  const dur = (d0 + bars * 4 * beat + 1).toFixed(2);
  const r = spawnSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc=exprs='${expr}':s=22050:d=${dur}`, '-ac', '1', '-c:a', 'pcm_s16le', file]);
  if (r.status !== 0) throw new Error(String(r.stderr));
  return { beat, d0, durS: Number(dur) };
}

test('background analysis refines tracks with the model; requests never wait for it; routes are admin-only', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const { db } = await import('../src/db.ts');
  const { analyseAll, analyseOnDemand, getAnalysis, beatModelCounts } = await import('../src/services/dj/analysis.ts');
  const { updateSettings, getSettings } = await import('../src/services/settings.ts');
  const { createUser, issueToken } = await import('../src/services/auth.ts');
  const { buildApp } = await import('../src/app.ts');
  const file = path.join(tmp, 'kick.wav');
  const k = kickTrack(file);
  const now = new Date().toISOString();
  const mtime = fs.statSync(file).mtimeMs | 0;
  db.run('INSERT OR IGNORE INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'lib-bm', 'Music', 'music', JSON.stringify([tmp]), now);
  for (const id of ['bm-1', 'bm-2', 'bm-3']) {
    const f = path.join(tmp, `${id}.wav`);
    fs.copyFileSync(file, f);
    db.run('INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at, duration_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, 'lib-bm', 'track', id, id, now, now, Math.round(k.durS * 1000));
    db.run('INSERT INTO media (id, item_id, path, container, duration_ms, size, mtime) VALUES (?,?,?,?,?,?,?)', `m-${id}`, id, f, 'wav', Math.round(k.durS * 1000), 1, mtime);
  }
  // The "model" hears bars starting on the second kick (a pickup beat): the analysis must follow it.
  const beats = Array.from({ length: Math.floor((k.durS - 1 - k.d0) / k.beat) }, (_, i) => k.d0 + i * k.beat);
  const calls: string[] = [];
  const body = crypto.randomBytes(2048);
  const s = await serve(body);
  const model = createBeatModel({
    dataDir: path.join(tmp, 'bm-data'), unsupported: null,
    pin: { url: s.url, sha256: crypto.createHash('sha256').update(body).digest('hex'), bytes: body.length },
    detect: async (f) => {
      calls.push(path.basename(f));
      if (f.endsWith('bm-3.wav')) throw new Error('model exploded');
      return { beats, downbeats: beats.filter((_, i) => i % 4 === 1) };
    },
  });
  setBeatModel(model);
  const admin = await createUser({ username: 'bmadmin', password: 'pw-123456', isAdmin: true });
  const user = await createUser({ username: 'bmuser', password: 'pw-123456', isAdmin: false });
  const A = { authorization: `Bearer ${issueToken(admin.id, { deviceId: 'bm-a', deviceName: 'test', platform: 'web' }).token}` };
  const U = { authorization: `Bearer ${issueToken(user.id, { deviceId: 'bm-u', deviceName: 'test', platform: 'web' }).token}` };
  const app = await buildApp();
  try {
    // off: plain DSP analysis, the model is never asked
    assert.equal(await analyseAll(), 3);
    assert.equal(calls.length, 0);
    assert.equal(getAnalysis('bm-1')?.beatSource, 'dsp');

    assert.equal((await app.inject({ url: '/api/v1/dj/beat-model', headers: U })).statusCode, 403);
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/dj/beat-model/download', headers: A })).statusCode, 400, 'off: no download');
    updateSettings({ djAnalysis: { beatModel: true, beatModelThreads: 999 } });
    assert.equal(getSettings().djAnalysis?.beatModelThreads, 64, 'threads clamped');
    const dl = await app.inject({ method: 'POST', url: '/api/v1/dj/beat-model/download', headers: A });
    assert.equal(dl.statusCode, 200, dl.body);
    await model.downloadDone();
    const st = (await app.inject({ url: '/api/v1/dj/beat-model', headers: A })).json();
    assert.equal(st.enabled, true);
    assert.equal(st.model.ready, true);
    assert.deepEqual(st.tracks, { refined: 0, analyzed: 3 });

    // on: the next background run refines the tracks the model hasn't seen (they count as upgrades)
    assert.equal(await analyseAll(), 3);
    assert.deepEqual(calls.sort(), ['bm-1.wav', 'bm-2.wav', 'bm-3.wav']);
    const a = getAnalysis('bm-1')!;
    assert.equal(a.beatSource, 'beat-this');
    assert.ok(a.bpm && Math.abs(a.bpm - 124) < 0.5, `bpm ${a.bpm}`);
    const bar = 4 * k.beat * 1000, want = (k.d0 + k.beat) * 1000;
    const off = ((((a.downbeatMs ?? 0) - want) % bar) + bar) % bar;
    assert.ok(Math.min(off, bar - off) < 30, `downbeat ${a.downbeatMs} should be on the second kick (${want.toFixed(0)} ms + bars)`);
    assert.equal(getAnalysis('bm-3')?.beatSource, 'dsp', 'a model failure keeps the DSP grid');
    assert.match((await app.inject({ url: '/api/v1/dj/beat-model', headers: A })).json().lastError, /bm-3\.wav: model exploded/);
    assert.deepEqual(beatModelCounts(), { refined: 2, analyzed: 3 });
    // nothing left: a failed track is not retried until its file changes
    calls.length = 0;
    assert.equal(await analyseAll(), 0);
    assert.equal(calls.length, 0);

    // a changed file is analysed on demand without the model (requests don't wait), then refined in the background
    db.run('UPDATE media SET mtime = mtime + 1 WHERE item_id = ?', 'bm-2');
    const od = await analyseOnDemand('bm-2');
    assert.equal(od?.beatSource, 'dsp');
    assert.equal(calls.length, 0);
    assert.equal(await analyseAll(), 1);
    assert.deepEqual(calls, ['bm-2.wav']);
    assert.equal(getAnalysis('bm-2')?.beatSource, 'beat-this');

    const del = await app.inject({ method: 'DELETE', url: '/api/v1/dj/beat-model', headers: A });
    assert.equal(del.json().model.ready, false);
  } finally {
    s.close();
    updateSettings({ djAnalysis: { beatModel: false } });
    await app.close();
    setBeatModel(null);
  }
});
