// DVR: a recording resumed after a restart is saved as one file (parts joined, gap noted); when joining fails nothing
// is lost and the leftover part is tracked and deleted with the recording; parts left by older versions are found.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';

const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { updateSettings, getSettings } = await import('../src/services/settings.ts');
const { createUser } = await import('../src/services/auth.ts');
const { finishRecording, attachLegacyOrphanParts, listRecordings, cancelRecording, tick, stopActiveRecordings } = await import('../src/services/dvr.ts');
const { bus } = await import('../src/services/events.ts');

const recRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-rec-parts-'));
updateSettings({ dvr: { ...getSettings().dvr, recordingsPath: recRoot, commercialDetection: false } } as any);
const admin = await createUser({ username: 'dvradmin', password: 'pw-123456', isAdmin: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-rec-src-'));

/** A small MPEG-TS clip (> 100 KB, the minimum for a part to count) with H.264 video + AAC audio. */
function makeTs(file: string, seconds: number, freq = 440) {
  const r = spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=320x240:r=25:d=${seconds}`, '-f', 'lavfi', '-i', `sine=f=${freq}:d=${seconds}`,
    '-shortest', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-b:v', '1M', '-c:a', 'aac', '-f', 'mpegts', file]);
  assert.equal(r.status, 0, String(r.stderr));
  assert.ok(fs.statSync(file).size > 100_000);
}
function duration(file: string): number {
  const r = spawnSync(config.ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
  return Number(String(r.stdout).trim());
}
const t = (min: number) => new Date(Date.parse('2026-03-01T20:00:00Z') + min * 60000).toISOString();

function insertRecording(id: string, title: string, fields: Record<string, unknown>) {
  db.run("INSERT INTO recordings (id, channel_id, channel_name, title, start, end, status, created_by, created_at) VALUES (?, 'ch', 'Channel', ?, ?, ?, 'recording', ?, ?)",
    id, title, t(0), t(30), admin.id, t(0));
  for (const [k, v] of Object.entries(fields)) db.run(`UPDATE recordings SET ${k} = ? WHERE id = ?`, v as any, id);
}
const rec = (id: string) => listRecordings(admin).find((r) => r.id === id)!;
const row = (id: string) => db.get('SELECT * FROM recordings WHERE id = ?', id)!;

test('two parts are joined into one file, the parts removed, the gap noted and the file imported', async () => {
  const dir = path.join(recRoot, 'Evening News');
  fs.mkdirSync(dir, { recursive: true });
  const p1 = path.join(dir, 'Evening News (2026-03-01 2000).ts');
  const p2 = path.join(dir, 'Evening News (2026-03-01 2000) - part 2.ts');
  makeTs(p1, 3);
  makeTs(p2, 2, 880);
  const parts = [{ path: p1, startedAt: t(0), endedAt: t(10) }, { path: p2, startedAt: t(14), endedAt: t(30) }];
  insertRecording('rec-join', 'Evening News', { path: p2, parts: JSON.stringify(parts) });
  let completed = 0;
  bus.on('recording.completed', () => completed++);

  await finishRecording('rec-join', 0, '');

  const r = row('rec-join');
  assert.equal(r.status, 'completed');
  assert.equal(r.path, p1, 'the recording keeps its normal name');
  assert.ok(fs.existsSync(p1));
  assert.ok(!fs.existsSync(p2), 'part 2 was removed after joining');
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('.')), [], 'no temporary files left');
  assert.ok(Math.abs(duration(p1) - 5) < 0.5, `joined duration ${duration(p1)}`);
  assert.equal(r.parts, null);
  assert.equal(r.leftover_parts, null);
  assert.equal(r.size_bytes, fs.statSync(p1).size);
  const api = rec('rec-join');
  assert.equal(api.gapSeconds, 240, 'interrupted for 4 minutes');
  assert.deepEqual(api.leftoverParts, []);
  assert.ok(api.itemId, 'imported into the Recordings library');
  assert.equal(db.get('SELECT path FROM media WHERE item_id = ?', api.itemId)!.path, p1);
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) n FROM media WHERE path = ?', p2)!.n, 0);
  assert.equal(completed, 1);

  // Only people allowed to record see the Recordings library and what is in it (owner, 2026-12-11).
  const { getUser } = await import('../src/services/auth.ts');
  const { allowedLibraryIds, itemsByIds } = await import('../src/services/items.ts');
  const libId = db.get<{ library_id: string }>('SELECT library_id FROM items WHERE id = ?', api.itemId)!.library_id;
  assert.equal(db.get<{ dvr: number }>('SELECT dvr FROM libraries WHERE id = ?', libId)!.dvr, 1);
  const viewer = getUser((await createUser({ username: 'rec-viewer', password: 'pw-123456', allowDvr: false })).id);
  const recorder = getUser((await createUser({ username: 'rec-recorder', password: 'pw-123456', allowDvr: true })).id);
  assert.ok(!allowedLibraryIds(viewer).includes(libId));
  assert.deepEqual(itemsByIds(viewer, [api.itemId!]), []);
  assert.ok(allowedLibraryIds(recorder).includes(libId));
  assert.equal(itemsByIds(recorder, [api.itemId!]).length, 1);
  // Kids profiles never record, but those of an account that may see recordings within their rating limit.
  const { createProfile } = await import('../src/services/profiles.ts');
  const kidsOf = async (owner: typeof viewer) => getUser((await createProfile(owner, owner.id, { displayName: `${owner.username} kids`, isKids: true })).id);
  const recorderKids = await kidsOf(recorder);
  const viewerKids = await kidsOf(viewer);
  assert.equal(recorderKids.allowDvr, false);
  assert.ok(allowedLibraryIds(recorderKids).includes(libId));
  assert.ok(!allowedLibraryIds(viewerKids).includes(libId));
  db.run("UPDATE items SET content_rating = 'TV-MA' WHERE id = ?", api.itemId);
  assert.deepEqual(itemsByIds(recorderKids, [api.itemId!]), [], 'above the kids rating limit');
  db.run("UPDATE items SET content_rating = 'TV-Y' WHERE id = ?", api.itemId);
  assert.equal(itemsByIds(recorderKids, [api.itemId!]).length, 1);
});

test('when the parts cannot be joined nothing is lost: the leftover is tracked, shown and deleted with the recording', async () => {
  const dir = path.join(recRoot, 'Film');
  fs.mkdirSync(dir, { recursive: true });
  const p1 = path.join(dir, 'Film (2026-03-01 2000).ts');
  const p2 = path.join(dir, 'Film (2026-03-01 2000) - part 2.ts');
  makeTs(p1, 3);
  // A damaged part (not a readable stream).
  fs.writeFileSync(p2, Buffer.alloc(300_000, 0x5a));
  const p1Size = fs.statSync(p1).size;
  insertRecording('rec-bad', 'Film', { path: p2, parts: JSON.stringify([{ path: p1, startedAt: t(0), endedAt: t(5) }, { path: p2, startedAt: t(7) }]) });

  await finishRecording('rec-bad', 0, '');

  const r = row('rec-bad');
  assert.equal(r.status, 'completed');
  assert.ok(fs.existsSync(p1) && fs.existsSync(p2), 'both parts are still on disk');
  assert.equal(fs.statSync(p1).size, p1Size, 'part 1 untouched');
  assert.equal(fs.statSync(p2).size, 300_000, 'part 2 untouched');
  assert.equal(r.path, p1, 'the readable part is the recording');
  assert.deepEqual(JSON.parse(r.leftover_parts), [p2]);
  const api = rec('rec-bad');
  assert.equal(api.gapSeconds, 120);
  assert.deepEqual(api.leftoverParts, [{ name: path.basename(p2), sizeBytes: 300_000 }]);

  // Deleting the recording deletes every part, and library items made from them.
  await import('../src/services/scanner.ts').then((s) => s.scanLibrary(db.get("SELECT id FROM libraries WHERE name = 'Recordings'")!.id));
  assert.ok(db.get('SELECT 1 FROM media WHERE path = ?', p2), 'the leftover part stays visible in the library meanwhile');
  cancelRecording(admin, 'rec-bad');
  assert.ok(!fs.existsSync(p1) && !fs.existsSync(p2));
  assert.equal(db.get('SELECT 1 FROM recordings WHERE id = ?', 'rec-bad'), undefined);
  assert.equal(db.get('SELECT 1 FROM media WHERE path IN (?, ?)', p1, p2), undefined);
});

test('cancelling a recording between two parts keeps what was recorded (saved as cancelled), as when it is running', async () => {
  const dir = path.join(recRoot, 'Late News');
  fs.mkdirSync(dir, { recursive: true });
  const p1 = path.join(dir, 'Late News (2026-03-01 2000).ts');
  makeTs(p1, 3);
  // The stream dropped and the next part has not started yet: still "recording", one part on disk, no ffmpeg.
  insertRecording('rec-gap', 'Late News', { path: p1, parts: JSON.stringify([{ path: p1, startedAt: t(0), endedAt: t(10) }]) });
  const saved = new Promise<void>((resolve) => bus.on('recording.completed', (r: any) => r.id === 'rec-gap' && resolve()));

  cancelRecording(admin, 'rec-gap');
  await saved;

  const r = row('rec-gap');
  assert.equal(r.status, 'cancelled');
  assert.ok(fs.existsSync(p1), 'the recorded part is kept');
  assert.equal(r.path, p1);
  assert.ok(rec('rec-gap').itemId, 'and can be watched from the Recordings library');
});

test('a recording resumed after a restart records a new part and joins it when the programme ends', async (tt) => {
  // The "channel": an HTTP server sending a short TS clip. The programme ends seconds from now, so the clip ending is
  // the programme ending (a stream that stops long before the end is resumed instead: see the next test).
  const clip = path.join(work, 'live.ts');
  makeTs(clip, 2, 660);
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'video/mp2t', 'content-length': fs.statSync(clip).size });
    fs.createReadStream(clip).pipe(res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  tt.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/live.ts`;
  db.run("INSERT INTO live_sources (id, name, type, url, created_at) VALUES ('src-rp', 'Src', 'm3u', 'http://x', ?)", t(0));
  db.run("INSERT INTO channels (id, source_id, remote_id, name, stream_url) VALUES ('ch-rp', 'src-rp', '1', 'Chan', ?)", url);

  // State after a restart: still 'recording', the first part on disk, no ffmpeg (rows from before parts were tracked
  // only have `path`).
  const start = new Date(Date.now() - 10 * 60000).toISOString();
  const end = new Date(Date.now() + 10000).toISOString();
  const stamp = start.slice(0, 16).replace('T', ' ').replace(':', '');
  const p1 = path.join(recRoot, 'Quiz', `Quiz (${stamp}).ts`);
  fs.mkdirSync(path.dirname(p1), { recursive: true });
  makeTs(p1, 3);
  fs.utimesSync(p1, new Date(Date.now() - 5 * 60000), new Date(Date.now() - 5 * 60000));
  db.run("INSERT INTO recordings (id, channel_id, channel_name, title, start, end, status, path, created_by, created_at) VALUES ('rec-res', 'ch-rp', 'Chan', 'Quiz', ?, ?, 'recording', ?, ?, ?)",
    start, end, p1, admin.id, start);

  const done = new Promise<void>((resolve) => bus.on('recording.completed', (r: any) => r.id === 'rec-res' && resolve()));
  await tick();
  const during = row('rec-res');
  const parts = JSON.parse(during.parts);
  assert.equal(parts.length, 2);
  assert.equal(parts[0].path, p1);
  assert.equal(parts[1].path, p1.replace(/\.ts$/, ' - part 2.ts'));
  await done;

  const r = row('rec-res');
  assert.equal(r.status, 'completed');
  assert.equal(r.path, p1);
  assert.deepEqual(fs.readdirSync(path.dirname(p1)), [path.basename(p1)], 'one file, parts removed');
  // Part 1 (3 s) + part 2: the channel asked again whenever it closed the stream (reconnect at EOF), up to the
  // programme's end (ffmpeg's -t, at least 10 s).
  assert.ok(duration(p1) > 4.4 && duration(p1) < 13.8, `joined duration ${duration(p1)}`);
  assert.ok(r.gap_seconds >= 290 && r.gap_seconds <= 320, `gap ${r.gap_seconds}`);
  assert.equal(r.title, 'Quiz', 'no "(resumed)" in the title');
});

test('a stream that drops long before the programme ends is resumed as a new part, not saved as complete', async (tt) => {
  const clip = path.join(work, 'drop.ts');
  makeTs(clip, 2, 440);
  let requests = 0;
  const server = http.createServer((_req, res) => {
    requests++;
    res.writeHead(200, { 'content-type': 'video/mp2t', 'content-length': fs.statSync(clip).size });
    fs.createReadStream(clip).pipe(res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  tt.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/live.ts`;
  db.run("INSERT INTO live_sources (id, name, type, url, created_at) VALUES ('src-drop', 'Src', 'm3u', 'http://x', ?)", t(0));
  db.run("INSERT INTO channels (id, source_id, remote_id, name, stream_url) VALUES ('ch-drop', 'src-drop', '1', 'Chan', ?)", url);
  db.run("INSERT INTO recordings (id, channel_id, channel_name, title, start, end, status, created_by, created_at) VALUES ('rec-drop', 'ch-drop', 'Chan', 'Drop', ?, ?, 'scheduled', ?, ?)",
    new Date(Date.now() - 1000).toISOString(), new Date(Date.now() + 20 * 60000).toISOString(), admin.id, t(0));
  await tick();
  // The clip ends after ~2 s: the recording stays "recording" (not completed) and is not finished.
  for (let i = 0; i < 100 && requests < 1; i++) await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => setTimeout(r, 4000));
  assert.equal(row('rec-drop').status, 'recording', 'kept for resuming');
  stopActiveRecordings();
  db.run("UPDATE recordings SET status = 'cancelled' WHERE id = 'rec-drop'");
});

test('parts left by older versions ("(resumed)" files) are attached to their recording; unrelated files are not', () => {
  const stamp = '2026-02-01 1800';
  const orig = path.join(recRoot, 'Match', `Match (${stamp}).ts`);
  const resumedDir = path.join(recRoot, 'Match (resumed)');
  const resumed = path.join(resumedDir, `Match (resumed) (${stamp}).ts`);
  const unrelated = path.join(recRoot, 'Match', `Match (2026-02-08 1800).ts`);
  for (const f of [orig, resumed, unrelated]) fs.mkdirSync(path.dirname(f), { recursive: true }), fs.writeFileSync(f, 'x');
  db.run("INSERT INTO recordings (id, channel_id, channel_name, title, start, end, status, path, created_by, created_at) VALUES ('rec-old', 'ch', 'C', 'Match', ?, ?, 'completed', ?, ?, ?)",
    '2026-02-01T18:00:00.000Z', '2026-02-01T20:00:00.000Z', resumed, admin.id, t(0));
  attachLegacyOrphanParts();
  attachLegacyOrphanParts(); // idempotent
  assert.deepEqual(JSON.parse(row('rec-old').leftover_parts), [orig]);
  assert.deepEqual(rec('rec-old').leftoverParts?.map((p) => p.name), [path.basename(orig)]);
  cancelRecording(admin, 'rec-old');
  assert.ok(!fs.existsSync(orig) && !fs.existsSync(resumed));
  assert.ok(fs.existsSync(unrelated), 'a file that cannot be attributed is left alone');
});

/** Schedule a recording on a channel with this stream URL that is due now, run the scheduler, wait until it failed. */
async function recordUntilFailed(id: string, streamUrl: string) {
  db.run("INSERT OR IGNORE INTO live_sources (id, name, type, url, created_at) VALUES ('src-fail', 'Src', 'm3u', 'http://x', ?)", t(0));
  db.run("INSERT INTO channels (id, source_id, remote_id, name, stream_url) VALUES (?, 'src-fail', ?, 'Chan', ?)", `ch-${id}`, id, streamUrl);
  db.run("INSERT INTO recordings (id, channel_id, channel_name, title, start, end, status, created_by, created_at) VALUES (?, ?, 'Chan', ?, ?, ?, 'scheduled', ?, ?)",
    id, `ch-${id}`, `Show ${id}`, new Date(Date.now() - 60000).toISOString(), new Date(Date.now() + 20 * 60000).toISOString(), admin.id, t(0));
  const failed = new Promise<void>((resolve) => bus.on('recording.failed', (r: any) => r.id === id && resolve()));
  await tick();
  await failed;
  return row(id);
}

test('HTTP-only reconnect options are passed for http(s) channels only (not rtsp/udp/rtp, where ffmpeg rejects them)', async (tt) => {
  // A stand-in ffmpeg that records its arguments and fails.
  const fake = path.join(work, 'fake-ffmpeg.sh');
  const argsFile = path.join(work, 'args.txt');
  fs.writeFileSync(fake, `#!/bin/sh\necho "$@" >> "${argsFile}"\nexit 1\n`, { mode: 0o755 });
  const real = config.ffmpeg;
  config.ffmpeg = fake;
  tt.after(() => (config.ffmpeg = real));
  for (const [id, url, wantReconnect] of [['rec-rtsp', 'rtsp://192.0.2.1:554/?src=1&freq=11494', false], ['rec-udp', 'udp://239.0.0.1:1234', false], ['rec-http', 'http://192.0.2.1/live.ts', true]] as const) {
    fs.rmSync(argsFile, { force: true });
    const r = await recordUntilFailed(id, url);
    assert.equal(r.status, 'failed');
    const args = fs.readFileSync(argsFile, 'utf8');
    assert.ok(args.includes(url));
    assert.equal(args.includes('-reconnect'), wantReconnect, `${url}: ${args}`);
  }
});

test('a recording whose ffmpeg cannot be started fails instead of staying "recording" forever', async (tt) => {
  const real = config.ffmpeg;
  config.ffmpeg = path.join(work, 'no-such-ffmpeg');
  tt.after(() => (config.ffmpeg = real));
  const r = await recordUntilFailed('rec-noffmpeg', 'http://192.0.2.1/live.ts');
  assert.equal(r.status, 'failed');
  assert.match(r.error, /ENOENT|Could not run ffmpeg/);
});

const waitUntil = async (fn: () => boolean, ms = 10000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
};
const sizeOf = (f: string) => (fs.existsSync(f) ? fs.statSync(f).size : 0);

test('a programme recorded again after a cancelled (kept) recording of it gets its own file; deleting the old one keeps the new one', async (tt) => {
  const clip = path.join(work, 'again.ts');
  makeTs(clip, 2, 330);
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'video/mp2t', 'content-length': fs.statSync(clip).size });
    fs.createReadStream(clip).pipe(res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  tt.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/live.ts`;
  db.run("INSERT INTO live_sources (id, name, type, url, created_at) VALUES ('src-again', 'Src', 'm3u', 'http://x', ?)", t(0));
  db.run("INSERT INTO channels (id, source_id, remote_id, name, stream_url) VALUES ('ch-again', 'src-again', '1', 'Chan', ?)", url);
  const start = new Date(Date.now() - 60000).toISOString();
  const end = new Date(Date.now() + 20 * 60000).toISOString();
  const kept = path.join(recRoot, 'Again', `Again (${start.slice(0, 16).replace('T', ' ').replace(':', '')}).ts`);
  fs.mkdirSync(path.dirname(kept), { recursive: true });
  const keptBytes = Buffer.alloc(200_000, 1);
  fs.writeFileSync(kept, keptBytes);
  // Recorded, cancelled part-way and kept; then the viewer pressed Record again on the same airing.
  for (const [id, status, file] of [['rec-cancelled', 'cancelled', kept], ['rec-again', 'scheduled', null]] as const) {
    db.run("INSERT INTO recordings (id, channel_id, channel_name, title, start, end, status, path, created_by, created_at) VALUES (?, 'ch-again', 'Chan', 'Again', ?, ?, ?, ?, ?, ?)",
      id, start, end, status, file, admin.id, start);
  }

  await tick();
  const again = row('rec-again');
  assert.equal(again.status, 'recording');
  assert.equal(again.path, kept.replace(/\.ts$/, ' (2).ts'), 'a file of its own');
  await waitUntil(() => sizeOf(again.path) > 100_000);
  assert.ok(fs.readFileSync(kept).equals(keptBytes), 'the kept recording was not written over');

  cancelRecording(admin, 'rec-cancelled');
  assert.ok(!fs.existsSync(kept), "the cancelled recording's file is deleted with it");
  assert.ok(fs.existsSync(again.path), 'the new recording is left alone');

  const saved = new Promise<void>((resolve) => bus.on('recording.completed', (r: any) => r.id === 'rec-again' && resolve()));
  cancelRecording(admin, 'rec-again');
  await saved;
  assert.equal(row('rec-again').status, 'cancelled');
  assert.equal(row('rec-again').path, again.path);
  assert.ok(fs.existsSync(again.path));
});

test('deleting one of two recordings that list the same file (made by older versions) keeps the file and item for the other', () => {
  const shared = path.join(recRoot, 'Shared', 'Shared (2026-03-01 2000).ts');
  fs.mkdirSync(path.dirname(shared), { recursive: true });
  fs.writeFileSync(shared, 'x');
  db.run("INSERT INTO items (id, type, title, sort_title, added_at, updated_at) VALUES ('it-shared', 'video', 'Shared', 'shared', ?, ?)", t(0), t(0));
  for (const [id, status] of [['rec-share-a', 'cancelled'], ['rec-share-b', 'completed']]) {
    db.run("INSERT INTO recordings (id, channel_id, channel_name, title, start, end, status, path, item_id, created_by, created_at) VALUES (?, 'ch', 'C', 'Shared', ?, ?, ?, ?, 'it-shared', ?, ?)",
      id, t(0), t(30), status, shared, admin.id, t(0));
  }
  cancelRecording(admin, 'rec-share-a');
  assert.equal(db.get('SELECT 1 FROM recordings WHERE id = ?', 'rec-share-a'), undefined);
  assert.ok(fs.existsSync(shared), 'still listed by the other recording');
  assert.ok(db.get("SELECT 1 FROM items WHERE id = 'it-shared'"));
  cancelRecording(admin, 'rec-share-b');
  assert.ok(!fs.existsSync(shared));
  assert.equal(db.get("SELECT 1 FROM items WHERE id = 'it-shared'"), undefined);
});

test('a recording that cannot start fails on its own; recordings due with it still start, long Chinese titles included', async (tt) => {
  const fake = path.join(work, 'fake-ffmpeg-start.sh');
  const argsFile = path.join(work, 'args-start.txt');
  fs.writeFileSync(fake, `#!/bin/sh\necho "$@" >> "${argsFile}"\nexit 1\n`, { mode: 0o755 });
  const real = config.ffmpeg;
  config.ffmpeg = fake;
  tt.after(() => (config.ffmpeg = real));
  // "Blocked": a file stands where the programme's folder goes. The long title is 90 characters, 270 bytes in UTF-8
  // (a file or folder name holds 255).
  fs.writeFileSync(path.join(recRoot, 'Blocked'), 'not a folder');
  const long = '新闻联播'.repeat(22) + '晚间';
  db.run("INSERT INTO live_sources (id, name, type, url, created_at) VALUES ('src-start', 'Src', 'm3u', 'http://x', ?)", t(0));
  const start = new Date(Date.now() - 60000).toISOString();
  const end = new Date(Date.now() + 20 * 60000).toISOString();
  for (const [id, title] of [['rec-blocked', 'Blocked'], ['rec-long', long]]) {
    db.run("INSERT INTO channels (id, source_id, remote_id, name, stream_url) VALUES (?, 'src-start', ?, 'Chan', ?)", `ch-${id}`, id, `http://192.0.2.1/${id}.ts`);
    db.run("INSERT INTO recordings (id, channel_id, channel_name, title, start, end, status, created_by, created_at) VALUES (?, ?, 'Chan', ?, ?, ?, 'scheduled', ?, ?)",
      id, `ch-${id}`, title, start, end, admin.id, start);
  }
  const longFailed = new Promise<void>((resolve) => bus.on('recording.failed', (r: any) => r.id === 'rec-long' && resolve()));

  await tick();

  const blocked = row('rec-blocked');
  assert.equal(blocked.status, 'failed');
  assert.match(blocked.error, /^Could not start: /);
  await longFailed;
  const args = fs.readFileSync(argsFile, 'utf8');
  assert.ok(args.includes('http://192.0.2.1/rec-long.ts'), 'ffmpeg was started for the long title');
  const line = args.trim().split('\n').pop()!;
  const out = line.slice(line.indexOf(recRoot));
  assert.ok(Buffer.byteLength(path.basename(path.dirname(out))) <= 200, path.dirname(out));
  assert.ok(Buffer.byteLength(path.basename(out)) <= 255, path.basename(out));
  assert.equal(row('rec-long').error, 'ffmpeg exited with 1', 'failed in ffmpeg (the fake one), not before');
});

after(() => {
  stopActiveRecordings();
  fs.rmSync(recRoot, { recursive: true, force: true });
  fs.rmSync(work, { recursive: true, force: true });
});
