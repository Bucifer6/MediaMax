// When the scheduler starts "Scan all libraries": sooner again after a scheduled run failed (a share was offline), and
// behind a long CPU-heavy task (thumbnails, music analysis) only until it is a whole extra interval overdue. New music
// from any scan (library.new) is analysed for DJ mode a quiet moment later, through the same one-heavy-task gate.
process.env.MEDIAMAX_NO_WATCH = '1';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const tasks = await import('../src/services/tasks.ts');
const { getKv, setKv } = await import('../src/services/settings.ts');
const { bus } = await import('../src/services/events.ts');
const { newTracksPending } = await import('../src/services/dj/analysis.ts');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-sched-'));
const root = path.join(work, 'Shows');
fs.mkdirSync(root);
db.run('INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES (?, ?, ?, ?, 0, ?)', 'sc-lib', 'Shows', 'shows', JSON.stringify([root]), '2026-01-01');

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const HOUR = 3600_000;
type State = { lastRunAt: string; lastDurationMs: number; lastResult: string; lastError: string | null; retryAt?: string };
const scanState = () => getKv<State>('task:scan-libraries', null as any);
async function until(cond: () => boolean, ms: number) {
  for (const t0 = Date.now(); !cond() && Date.now() - t0 < ms;) await new Promise((r) => setTimeout(r, 25));
}
/** Run the scheduler's first check (and let what it starts run for a moment). */
async function schedulerCheck(wait: () => boolean, ms = 5000) {
  tasks.schedulerTiming.firstCheckMs = 10;
  tasks.startScheduler();
  try {
    await until(wait, ms);
  } finally {
    tasks.stopScheduler();
  }
}

// Every other task ran just now: only "Scan all libraries" can be due.
for (const t of tasks.listTasks()) if (t.id !== 'scan-libraries') setKv(`task:${t.id}`, { lastRunAt: new Date().toISOString(), lastDurationMs: 1, lastResult: 'ok', lastError: null });

test('a scheduled scan that failed is started again after half an hour, not a whole interval later', async () => {
  const failedAt = ago(60_000);
  setKv('task:scan-libraries', { lastRunAt: failedAt, lastDurationMs: 1, lastResult: 'error', lastError: 'Could not read: Shows', retryAt: new Date(Date.now() + 29 * 60_000).toISOString() });
  await schedulerCheck(() => scanState().lastRunAt !== failedAt, 500);
  assert.equal(scanState().lastRunAt, failedAt, 'not yet');

  setKv('task:scan-libraries', { ...scanState(), lastRunAt: ago(31 * 60_000), retryAt: ago(1000) }); // half an hour later
  const before = scanState().lastRunAt;
  await schedulerCheck(() => scanState().lastRunAt !== before);
  assert.notEqual(scanState().lastRunAt, before, 'tried again');
  assert.equal(scanState().lastResult, 'ok');
  assert.equal(scanState().retryAt, undefined);
});

test('the scheduled scan waits for a long CPU-heavy task, but not once it is a whole interval overdue', { skip: process.platform === 'win32' ? 'needs a shell script as ffmpeg' : false }, async () => {
  // A thumbnail job that takes "hours": ffmpeg answers only once the test lets it.
  const stop = path.join(work, 'stop');
  const fake = path.join(work, 'ffmpeg');
  fs.writeFileSync(fake, `#!/bin/sh\nwhile [ ! -e "${stop}" ]; do sleep 0.05; done\nexit 1\n`, { mode: 0o755 });
  const real = config.ffmpeg;
  config.ffmpeg = fake;
  const clip = path.join(work, 'Elsewhere S01E01.mkv');
  fs.writeFileSync(clip, 'x');
  db.run("INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at) VALUES ('sc-ep', 'sc-lib', 'episode', 'E1', 'e1', '2026-01-01', '2026-01-01')");
  db.run("INSERT INTO media (id, item_id, path, duration_ms) VALUES ('sc-m', 'sc-ep', ?, 60000)", clip);
  try {
    void tasks.runTask('episode-thumbnails', undefined, { run: true });
    assert.equal(tasks.isTaskRunning('episode-thumbnails'), true);

    // Due (the interval is 6 hours), but less than an extra interval late: it waits for the heavy task.
    const due = ago(7 * HOUR);
    setKv('task:scan-libraries', { lastRunAt: due, lastDurationMs: 1, lastResult: 'ok', lastError: null });
    await schedulerCheck(() => scanState().lastRunAt !== due, 500);
    assert.equal(scanState().lastRunAt, due, 'held back');

    // More than twice the interval since the last scan: it starts anyway.
    const overdue = ago(13 * HOUR);
    setKv('task:scan-libraries', { lastRunAt: overdue, lastDurationMs: 1, lastResult: 'ok', lastError: null });
    await schedulerCheck(() => scanState().lastRunAt !== overdue);
    assert.notEqual(scanState().lastRunAt, overdue, 'started while the thumbnails still run');
    assert.equal(tasks.isTaskRunning('episode-thumbnails'), true);
  } finally {
    fs.writeFileSync(stop, '');
    await until(() => !tasks.isTaskRunning('episode-thumbnails'), 10_000);
    config.ffmpeg = real;
  }
});

// A music library whose new tracks are waiting for DJ analysis (their files are missing: analysis fails fast, which
// still counts as done for that file).
const music = path.join(work, 'Music');
fs.mkdirSync(music);
db.run('INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES (?, ?, ?, ?, 0, ?)', 'sc-music', 'Music', 'music', JSON.stringify([music]), '2026-01-01');
function newTrack(id: string) {
  db.run("INSERT INTO items (id, library_id, type, title, sort_title, duration_ms, added_at, updated_at) VALUES (?, 'sc-music', 'track', ?, ?, 2000, '2026-01-01', '2026-01-01')", id, id, id);
  db.run('INSERT INTO media (id, item_id, path, container, duration_ms, size, mtime) VALUES (?, ?, ?, ?, 2000, 1, 5)', `${id}-m`, id, path.join(music, `${id}.mp3`), 'mp3');
}
const analysisState = () => getKv<State | null>('task:dj-analysis', null);
const announce = (itemIds: string[]) => bus.emit('library.new', { libraryId: 'sc-music', itemIds });

test('new music from any scan is analysed once, a quiet moment after a burst of scans', async () => {
  newTrack('sc-t1');
  assert.ok(newTracksPending() > 0);
  const before = analysisState()!.lastRunAt;
  tasks.schedulerTiming.analyseAfterScanMs = 100;
  tasks.schedulerTiming.firstCheckMs = 60_000; // only the after-scan request starts anything
  tasks.startScheduler();
  try {
    // Three watcher scans in a row.
    for (let i = 0; i < 3; i++) {
      announce(['sc-t1']);
      await new Promise((r) => setTimeout(r, 30));
    }
    assert.equal(tasks.isTaskRunning('dj-analysis'), false, 'waits for the scans to settle');
    await until(() => analysisState()!.lastRunAt !== before && !tasks.isTaskRunning('dj-analysis'), 10_000);
    const ran = analysisState()!.lastRunAt;
    assert.notEqual(ran, before, 'analysed');
    assert.equal(newTracksPending(), 0);
    // Nothing waiting: a later scan asks for nothing.
    announce(['sc-t1']);
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(analysisState()!.lastRunAt, ran, 'once');
  } finally {
    tasks.stopScheduler();
  }
});

test('analysis after a scan waits for a CPU-heavy task that is running', { skip: process.platform === 'win32' ? 'needs a shell script as ffmpeg' : false }, async () => {
  const stop = path.join(work, 'stop-2');
  const fake = path.join(work, 'ffmpeg-2');
  fs.writeFileSync(fake, `#!/bin/sh\nwhile [ ! -e "${stop}" ]; do sleep 0.05; done\nexit 1\n`, { mode: 0o755 });
  const real = config.ffmpeg;
  config.ffmpeg = fake;
  newTrack('sc-t2');
  const before = analysisState()!.lastRunAt;
  tasks.schedulerTiming.analyseAfterScanMs = 50;
  tasks.schedulerTiming.firstCheckMs = 60_000;
  try {
    // The episode left without a thumbnail by the test above: thumbnails run again, for "hours".
    void tasks.runTask('episode-thumbnails', undefined, { run: true });
    assert.equal(tasks.isTaskRunning('episode-thumbnails'), true);
    tasks.startScheduler();
    try {
      announce(['sc-t2']);
      await new Promise((r) => setTimeout(r, 500));
      assert.equal(tasks.isTaskRunning('dj-analysis'), false, 'held back');
      assert.equal(analysisState()!.lastRunAt, before);
    } finally {
      tasks.stopScheduler();
    }
    fs.writeFileSync(stop, '');
    await until(() => !tasks.isTaskRunning('episode-thumbnails'), 10_000);
    config.ffmpeg = real;
    // The request stays: the scheduler's next check, with the heavy task done, starts it.
    await schedulerCheck(() => analysisState()!.lastRunAt !== before && !tasks.isTaskRunning('dj-analysis'), 10_000);
    assert.notEqual(analysisState()!.lastRunAt, before, 'analysed once the heavy task finished');
  } finally {
    fs.writeFileSync(stop, '');
    await until(() => !tasks.isTaskRunning('episode-thumbnails'), 10_000);
    config.ffmpeg = real;
  }
});

test('a scan while DJ analysis runs asks for no second run for the tracks that run still has to reach', { skip: process.platform === 'win32' ? 'needs a shell script as ffmpeg' : false }, async () => {
  const stop = path.join(work, 'stop-3');
  const fake = path.join(work, 'ffmpeg-3');
  fs.writeFileSync(fake, `#!/bin/sh\nwhile [ ! -e "${stop}" ]; do sleep 0.05; done\nexit 1\n`, { mode: 0o755 });
  const real = config.ffmpeg;
  config.ffmpeg = fake;
  newTrack('sc-t3');
  newTrack('sc-t4');
  tasks.schedulerTiming.analyseAfterScanMs = 50;
  tasks.schedulerTiming.firstCheckMs = 60_000;
  let ran: string;
  try {
    // The analysis run has both new tracks in its list, and is still decoding.
    const run = tasks.runTask('dj-analysis', undefined, { run: true });
    assert.equal(tasks.isTaskRunning('dj-analysis'), true);
    tasks.startScheduler();
    try {
      announce(['sc-t3', 'sc-t4']);
      await new Promise((r) => setTimeout(r, 300)); // the trigger fires while the run is decoding
      assert.ok(newTracksPending() > 0);
      fs.writeFileSync(stop, '');
      await run;
      ran = analysisState()!.lastRunAt;
      assert.equal(newTracksPending(), 0, 'the run reached them');
      await new Promise((r) => setTimeout(r, 300)); // the re-armed trigger finds nothing waiting
    } finally {
      tasks.stopScheduler();
    }
  } finally {
    fs.writeFileSync(stop, '');
    await until(() => !tasks.isTaskRunning('dj-analysis'), 10_000);
    config.ffmpeg = real;
  }
  // Nothing was left asked for: the scheduler's next check starts no second run.
  await schedulerCheck(() => analysisState()!.lastRunAt !== ran, 1000);
  assert.equal(analysisState()!.lastRunAt, ran, 'one run');
  assert.equal(tasks.isTaskRunning('dj-analysis'), false);
});

test('without the scheduler (MEDIAMAX_NO_SCHEDULER), Scan all libraries still starts DJ analysis for new music', async () => {
  newTrack('sc-t5');
  assert.ok(newTracksPending() > 0);
  const before = analysisState()!.lastRunAt;
  await tasks.runTask('scan-libraries'); // fails naming the empty Music folder, after the analysis was started
  await until(() => analysisState()!.lastRunAt !== before && !tasks.isTaskRunning('dj-analysis'), 10_000);
  assert.notEqual(analysisState()!.lastRunAt, before, 'analysed');
  assert.equal(newTracksPending(), 0);
});
