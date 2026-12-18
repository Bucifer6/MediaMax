// DJ clips: validation, the cache, the shared render and the render limit.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DjTransition } from '@mediamax/shared';

const { config } = await import('../src/config.ts');
const clips = await import('../src/services/dj/clips.ts');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'djclips-'));
const runs = path.join(dir, 'runs');
const pidFile = path.join(dir, 'pid');
const delayFile = path.join(dir, 'delay');
fs.writeFileSync(delayFile, 'short');
const fake = path.join(dir, 'ffmpeg.sh');
fs.writeFileSync(fake, `#!/bin/sh\nfor a; do last="$a"; done\ncase "$last" in *.flac) echo x >> ${runs}; echo $$ > ${pidFile}; [ "$(cat ${delayFile})" = long ] && exec sleep 20; sleep 0.2; printf flac > "$last";; *) exit 1;; esac\n`, { mode: 0o755 });
const real = config.ffmpeg;
config.ffmpeg = fake;
const clipDir = path.join(config.cacheDir, 'dj-clips');
const runCount = () => (fs.existsSync(runs) ? fs.readFileSync(runs, 'utf8').split('\n').filter(Boolean).length : 0);
const reset = () => {
  fs.rmSync(runs, { force: true });
  fs.rmSync(pidFile, { force: true });
  fs.rmSync(clipDir, { recursive: true, force: true });
  fs.writeFileSync(delayFile, 'short');
};
after(() => {
  config.ffmpeg = real;
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(clipDir, { recursive: true, force: true });
});

const srcFile = (name: string) => {
  const p = path.join(dir, `${name}.flac`);
  fs.writeFileSync(p, name);
  return { id: name, path: p, durationMs: 200000 };
};
const A = srcFile('a');
const B = srcFile('b');
const tr = (over: Partial<DjTransition> = {}): DjTransition => ({
  mixOutMs: 150000, mixInMs: 8000, crossfadeMs: 12000, tempoRatio: 1.03, style: 'blend', keyMatch: 'perfect', bpmDelta: 3, ...over,
});
const opts = { leadMs: 6000, tailMs: 8000, format: 'flac' as const };
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const until = async (ok: () => boolean, ms: number) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) if (ok()) return true;
  return ok();
};
const skip = process.platform === 'win32' && 'shell script ffmpeg';

test('validation rejects what a clip cannot be made of', () => {
  const bad = (t: DjTransition) => assert.throws(() => clips.validateClipTransition(t, 200000, 200000), { statusCode: 400 });
  bad(tr({ crossfadeMs: 299 }));
  bad(tr({ crossfadeMs: 48001 }));
  bad(tr({ mixOutMs: -1 }));
  bad(tr({ mixOutMs: 200001 }));
  bad(tr({ mixInMs: -1 }));
  bad(tr({ mixInMs: 200000 }));
  bad(tr({ tempoRatio: 1.17 }));
  bad(tr({ tempoRatio: 0.83 }));
  assert.doesNotThrow(() => clips.validateClipTransition(tr({ style: 'fade', tempoRatio: 1.5 }), 200000, 200000));
});

test('validation drops key shift and trims the crossfade to the end of A', () => {
  const out = clips.validateClipTransition(tr({ pitchShiftSemitones: 2, mixOutMs: 195000, crossfadeMs: 12000 }), 200000, 200000);
  assert.equal(out.pitchShiftSemitones, undefined);
  assert.equal('pitchShiftSemitones' in out, false);
  assert.equal(out.crossfadeMs, 5000);
});

test('clipLimits clamps', () => {
  assert.deepEqual(clips.clipLimits(), { leadMs: 6000, tailMs: 8000 });
  assert.deepEqual(clips.clipLimits(500, 60000), { leadMs: 2000, tailMs: 12000 });
});

test('the same clip twice renders once; concurrent calls share a render', { skip }, async () => {
  reset();
  const m1 = await clips.renderClip(A, B, tr(), opts);
  const m2 = await clips.renderClip(A, B, tr(), opts);
  assert.equal(m1.id, m2.id);
  assert.equal(runCount(), 1);
  assert.equal(m1.format, 'flac');
  assert.equal(m1.from, 'a');
  assert.equal(clips.getClip(m1.id)?.meta.id, m1.id);
  reset();
  const [c1, c2] = await Promise.all([clips.renderClip(A, B, tr(), opts), clips.renderClip(A, B, tr(), opts)]);
  assert.equal(c1.id, c2.id);
  assert.equal(runCount(), 1);
});

test('a different transition is a different clip', { skip }, async () => {
  reset();
  const m1 = await clips.renderClip(A, B, tr(), opts);
  const m2 = await clips.renderClip(A, B, tr({ crossfadeMs: 10000 }), opts);
  assert.notEqual(m1.id, m2.id);
  assert.equal(runCount(), 2);
});

test('a busy server answers 503 after the queue wait', { skip }, async () => {
  reset();
  clips.setClipRenderLimitForTest(1);
  clips.setClipQueueWaitForTest(300);
  fs.writeFileSync(delayFile, 'long');
  const ctrl = new AbortController();
  const first = clips.renderClip(A, B, tr(), { ...opts, signal: ctrl.signal }).catch(() => null);
  assert.ok(await until(() => fs.existsSync(pidFile), 5000));
  const t0 = Date.now();
  await assert.rejects(clips.renderClip(A, B, tr({ crossfadeMs: 9000 }), opts), { statusCode: 503 });
  assert.ok(Date.now() - t0 < 1500);
  ctrl.abort();
  await first;
  clips.setClipRenderLimitForTest(2);
  clips.setClipQueueWaitForTest(8000);
});

test('aborting the only waiter kills the render and leaves no files', { skip }, async () => {
  reset();
  fs.writeFileSync(delayFile, 'long');
  const ctrl = new AbortController();
  const p = clips.renderClip(A, B, tr(), { ...opts, signal: ctrl.signal }).catch((e) => e);
  assert.ok(await until(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').trim() !== '', 5000));
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  assert.ok(alive(pid));
  ctrl.abort();
  assert.ok((await p) instanceof Error);
  assert.ok(await until(() => !alive(pid), 3000), 'ffmpeg stopped');
  await new Promise((r) => setTimeout(r, 100));
  const left = fs.existsSync(clipDir) ? fs.readdirSync(clipDir) : [];
  assert.deepEqual(left, []);
});

test('one of two waiters leaving does not stop the render', { skip }, async () => {
  reset();
  const ctrl = new AbortController();
  const p1 = clips.renderClip(A, B, tr(), { ...opts, signal: ctrl.signal }).catch((e) => e);
  const p2 = clips.renderClip(A, B, tr(), opts);
  ctrl.abort();
  assert.ok((await p1) instanceof Error);
  assert.equal((await p2).from, 'a');
  assert.equal(runCount(), 1);
});

test('pruneClips removes the oldest first', () => {
  reset();
  fs.mkdirSync(clipDir, { recursive: true });
  const ids = ['1', '2', '3'].map((c) => c.repeat(32));
  ids.forEach((id, i) => {
    fs.writeFileSync(path.join(clipDir, `${id}.flac`), Buffer.alloc(1000));
    fs.writeFileSync(path.join(clipDir, `${id}.json`), '{}');
    const t = new Date(Date.now() - (3 - i) * 10000);
    fs.utimesSync(path.join(clipDir, `${id}.flac`), t, t);
    fs.utimesSync(path.join(clipDir, `${id}.json`), t, t);
  });
  clips.pruneClips(2100);
  assert.deepEqual(fs.readdirSync(clipDir).sort(), [`${ids[1]}.flac`, `${ids[1]}.json`, `${ids[2]}.flac`, `${ids[2]}.json`].sort());
  clips.pruneClips(0);
  assert.deepEqual(fs.readdirSync(clipDir), []);
});

test('getClip refuses anything but a clip id', () => {
  assert.equal(clips.getClip('../x'), null);
  assert.equal(clips.getClip('a'.repeat(32)), null);
});
