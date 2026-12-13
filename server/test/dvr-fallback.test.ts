/**
 * DVR in fallback mode (Live TV sources "fallback"): a channel two sources carry is one channel, and a recording of it
 * may use either source's tuners. Conflicts are planned over every copy of the channel; a running recording counts
 * against the source it records from. At record time a recording takes the copy it is counted on when that has a tuner
 * free, else another copy no higher-priority recording needs; a resumed part goes on from its copy. The flags are
 * checked again when recordings are due. Separate mode keeps one source per channel, as before.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { db, dbTrace } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { updateSettings, getSettings } = await import('../src/services/settings.ts');
const auth = await import('../src/services/auth.ts');
const dvr = await import('../src/services/dvr.ts');
const live = await import('../src/services/livetv/livetv.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { nowIso } = await import('../src/util/misc.ts');

const recRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-dvr-fallback-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-dvr-fallback-work-'));
updateSettings({ dvr: { ...getSettings().dvr, recordingsPath: recRoot, commercialDetection: false }, liveTvSourceMode: 'failover' } as any);

// A stand-in ffmpeg: notes its arguments, then "records" (writes nothing) until it is stopped.
const fake = path.join(work, 'ffmpeg.sh');
const argsFile = path.join(work, 'args.txt');
fs.writeFileSync(fake, `#!/bin/sh\necho "$@" >> "${argsFile}"\nexec sleep 60\n`, { mode: 0o755 });
const realFfmpeg = config.ffmpeg;
config.ffmpeg = fake;
after(() => {
  dvr.stopActiveRecordings();
  config.ffmpeg = realFfmpeg;
  fs.rmSync(recRoot, { recursive: true, force: true });
  fs.rmSync(work, { recursive: true, force: true });
});

// Two tuners of one connection each on the same aerial, both carrying "News" (1); A is the older source. Each also has a
// channel the other doesn't carry. C has no connection limit and carries "Sport" (4), as A does.
const created = new Date().toISOString();
for (const [id, name, max] of [['fb-a', 'Tuner A', 1], ['fb-b', 'Tuner B', 1], ['fb-c', 'Unlimited C', null]] as const) {
  db.run("INSERT INTO live_sources (id, name, type, url, enabled, max_connections, created_at) VALUES (?, ?, 'm3u', 'http://127.0.0.1:9', 1, ?, ?)", id, name, max, created);
}
const URL_A = 'http://192.0.2.1/a/news.ts';
const URL_B = 'http://192.0.2.2/b/news.ts';
for (const [id, src, name, num, url] of [
  ['news-a', 'fb-a', 'News', 1, URL_A], ['news-b', 'fb-b', 'News', 1, URL_B],
  ['solo-a', 'fb-a', 'Only A', 2, 'http://192.0.2.1/a/2.ts'], ['solo-b', 'fb-b', 'Only B', 3, 'http://192.0.2.2/b/3.ts'],
  ['sport-a', 'fb-a', 'Sport', 4, 'http://192.0.2.1/a/4.ts'], ['sport-c', 'fb-c', 'Sport', 4, 'http://192.0.2.3/c/4.ts'],
] as const) {
  db.run('INSERT INTO channels (id, source_id, remote_id, name, stream_url, number) VALUES (?, ?, ?, ?, ?, ?)', id, src, id, name, url, num);
}

const admin = await auth.createUser({ username: 'fb-admin', password: 'pw-123456', isAdmin: true });
const A = () => auth.getUser(admin.id)!;
const at = (min: number) => new Date(Date.now() + min * 60000).toISOString();
let n = 0;
/** Schedule a recording of `channelId` from `from` to `to` minutes from now (no padding). */
const schedule = (channelId: string, from: number, to: number, priority = 90) =>
  dvr.scheduleRecording(A(), { channelId, title: `Show ${++n}`, start: at(from), end: at(to), paddingBeforeMin: 0, paddingAfterMin: 0 }, null, priority).id;
const conflict = (id: string) => dvr.listRecordings(A()).find((r) => r.id === id)!.conflict;
const row = (id: string) => db.get('SELECT * FROM recordings WHERE id = ?', id)!;
/** A recording due now, started by the next tick. */
function due(id: string, channelId: string, priority = 90, createdAt = created) {
  db.run("INSERT INTO recordings (id, channel_id, channel_name, title, start, end, status, priority, created_by, created_at) VALUES (?, ?, 'News', ?, ?, ?, 'scheduled', ?, ?, ?)",
    id, channelId, `Due ${id}`, at(-1), at(60), priority, admin.id, createdAt);
}
/** A recording between two parts (its stream dropped, or the server restarted) that was recording from `via`. */
function resumable(id: string, channelId: string, via: string, priority = 90) {
  const p1 = path.join(recRoot, id, 'part1.ts');
  fs.mkdirSync(path.dirname(p1), { recursive: true });
  fs.writeFileSync(p1, Buffer.alloc(1000));
  db.run(`INSERT INTO recordings (id, channel_id, channel_name, title, start, end, status, path, parts, via_channel_id, priority, created_by, created_at)
    VALUES (?, ?, 'News', ?, ?, ?, 'recording', ?, ?, ?, ?, ?, ?)`,
    id, channelId, `Resumed ${id}`, at(-10), at(60), p1, JSON.stringify([{ path: p1, startedAt: at(-10) }]), via, priority, admin.id, created);
}
/** Schedule like `schedule`, without the tick scheduleRecording runs (which would resume a recording between parts). */
function upcoming(id: string, channelId: string, from: number, to: number, priority = 90) {
  db.run("INSERT INTO recordings (id, channel_id, channel_name, title, start, end, status, priority, created_by, created_at) VALUES (?, ?, 'x', ?, ?, ?, 'scheduled', ?, ?, ?)",
    id, channelId, id, at(from), at(to), priority, admin.id, nowIso());
  dvr.updateRecording(A(), id, { priority }); // checks the flags
  return id;
}
/** Someone watching live on a source (not a recording: the plan doesn't know about it). */
const viewer = (sourceId: string, on: boolean) => live.trackUpstream(sourceId, on ? 1 : -1);
const logged = (text: string) => recentLogLines(80).some((l) => l.includes(text));
const waitUntil = async (fn: () => boolean, ms = 10000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
};
/** The arguments the fake ffmpeg was last started with. */
const lastArgs = () => (fs.existsSync(argsFile) ? fs.readFileSync(argsFile, 'utf8').trim().split('\n').pop() ?? '' : '');
async function startedWith(url: string) {
  await waitUntil(() => lastArgs().includes(url));
  return lastArgs();
}
/** Cancel a running recording and wait until its ffmpeg has let its tuner go. */
async function stop(id: string) {
  const src = db.get<{ source_id: string }>('SELECT c.source_id FROM recordings r JOIN channels c ON c.id = r.via_channel_id WHERE r.id = ?', id)!.source_id;
  dvr.cancelRecording(A(), id);
  await waitUntil(() => live.activeUpstreams(src) === 0);
}
const clearScheduled = () => db.run("DELETE FROM recordings WHERE status = 'scheduled'");

test('fallback mode: two overlapping recordings of a channel two tuners carry both fit; of three only the lowest priority conflicts', () => {
  const low = schedule('news-a', 60, 120, 40);
  const first = schedule('news-a', 60, 120, 90);
  assert.equal(conflict(low), false);
  assert.equal(conflict(first), false, 'two recordings: one on each tuner');
  const second = schedule('news-a', 90, 150, 80);
  assert.equal(conflict(first), false);
  assert.equal(conflict(second), false);
  assert.equal(conflict(low), true, 'the third, scheduled first but lowest in priority, has no tuner left');
  // Raised above the others, it takes a tuner and the lowest of the other two loses its own.
  dvr.updateRecording(A(), low, { priority: 95 });
  assert.equal(conflict(low), false);
  assert.equal(conflict(first), false);
  assert.equal(conflict(second), true);
  clearScheduled();
});

test('separate mode: only the channel\'s own source counts, so the second overlapping recording conflicts as before', () => {
  updateSettings({ liveTvSourceMode: 'separate' });
  try {
    const first = schedule('news-a', 60, 120, 90);
    const second = schedule('news-a', 90, 150, 80);
    assert.equal(conflict(first), false);
    assert.equal(conflict(second), true);
    updateSettings({ liveTvSourceMode: 'failover' });
    dvr.updateRecording(A(), second, { priority: 80 }); // conflicts are re-checked with it
    assert.equal(conflict(second), false, 'fallback mode: the other tuner has room');
  } finally {
    updateSettings({ liveTvSourceMode: 'failover' });
    clearScheduled();
  }
});

test('a copy on a source without a connection limit always has room', () => {
  const ids = [schedule('sport-a', 60, 120), schedule('sport-a', 60, 120), schedule('sport-a', 60, 120)];
  assert.deepEqual(ids.map(conflict), [false, false, false]);
  clearScheduled();
});

test('a recording due while its own tuner is busy records from the other tuner, and counts against that one', async () => {
  // Planned while both tuners were free: "Only B" fits.
  const onB = schedule('solo-b', 5, 30);
  assert.equal(conflict(onB), false);
  // A live viewer holds tuner A.
  live.trackUpstream('fb-a', 1);
  try {
    due('rec-busy', 'news-a');
    await dvr.tick();
    const r = row('rec-busy');
    assert.equal(r.status, 'recording');
    assert.equal(r.via_channel_id, 'news-b', 'the copy it records from is kept with it');
    const args = await startedWith(URL_B);
    assert.ok(!args.includes(URL_A), 'not from the busy tuner');
    assert.equal(live.activeUpstreams('fb-b'), 1, 'tuner B is in use by the recording');
    const line = recentLogLines(50).find((l) => l.includes('Recording "Due rec-busy" from "Tuner B"'));
    assert.ok(line, 'the log says which source it used');
    assert.match(line!, /"Tuner A" has no tuner or connection free/);
    assert.doesNotMatch(line!, /192\.0\.2/, 'no stream address in the log');
    // The API still shows the channel that was scheduled; nothing about the other copy.
    const api = dvr.listRecordings(A()).find((x) => x.id === 'rec-busy')!;
    assert.equal(api.channelId, 'news-a');
    assert.ok(!JSON.stringify(api).includes('news-b'));
  } finally {
    live.trackUpstream('fb-a', -1);
  }

  // While it runs, tuner B is taken and tuner A is free: a channel only B carries no longer fits (checked again when the
  // recording started somewhere else than planned), one only A carries does.
  assert.equal(conflict(onB), true, 'it counts against the source it records from');
  const onA = schedule('solo-a', 5, 30);
  assert.equal(conflict(onA), false, 'the running recording does not count against its own channel\'s source');
  // "News", below "Only A" in priority, finds both tuners taken; with "Only A" gone it fits once (on A), not twice.
  const news1 = schedule('news-a', 10, 20, 70);
  const news2 = schedule('news-a', 10, 20, 60);
  assert.equal(conflict(news1), true, 'A is taken by the higher-priority "Only A"');
  assert.equal(conflict(news2), true);
  db.run('DELETE FROM recordings WHERE id = ?', onA);
  dvr.updateRecording(A(), news1, { priority: 70 });
  assert.equal(conflict(news1), false, 'with "Only A" gone, A has room for one "News"');
  assert.equal(conflict(news2), true, 'and only one');
  clearScheduled();
  await stop('rec-busy');
});

test('separate mode: a recording due while its own tuner is busy is recorded from its own channel, as before', async () => {
  updateSettings({ liveTvSourceMode: 'separate' });
  live.trackUpstream('fb-a', 1);
  try {
    due('rec-sep', 'news-a');
    await dvr.tick();
    assert.equal(row('rec-sep').via_channel_id, 'news-a');
    await startedWith(URL_A);
    assert.equal(live.activeUpstreams('fb-b'), 0);
  } finally {
    live.trackUpstream('fb-a', -1);
    updateSettings({ liveTvSourceMode: 'failover' });
  }
  await stop('rec-sep');
});

test('a recording due now takes the copy the plan gives it, keeping its own tuner for a later recording only that one carries', async () => {
  // "Only A" starts in 5 minutes and outranks "News": the plan puts it on A, and "News" on B, although A is free now.
  const later = schedule('solo-a', 5, 60, 90);
  due('rec-plan', 'news-a', 50);
  await dvr.tick();
  assert.equal(row('rec-plan').via_channel_id, 'news-b');
  await startedWith(URL_B);
  assert.ok(recentLogLines(50).some((l) => l.includes('Recording "Due rec-plan" from "Tuner B"') && l.includes('stays free for other recordings')));
  assert.equal(conflict(later), false);
  clearScheduled();
  await stop('rec-plan');
});

test('a resumed recording goes on from the copy it was recording from, keeping its own tuner for a higher-priority recording', async () => {
  // It was recording "News" from B (A was busy then). "Only A" outranks it and starts in 5 minutes, planned on A.
  const onlyA = schedule('solo-a', 5, 60, 90);
  resumable('rec-res', 'news-a', 'news-b', 50);
  dvr.updateRecording(A(), onlyA, { priority: 90 }); // flags checked with the resumable one counted on B
  assert.equal(conflict(onlyA), false);
  await dvr.tick();
  const r = row('rec-res');
  assert.equal(r.via_channel_id, 'news-b', 'not back to A, which "Only A" needs');
  assert.equal(JSON.parse(r.parts).length, 2, 'a new part');
  await startedWith(URL_B);
  assert.equal(live.activeUpstreams('fb-a'), 0);
  assert.equal(live.activeUpstreams('fb-b'), 1);
  assert.equal(conflict(onlyA), false, 'the higher-priority recording keeps its tuner');
  clearScheduled();
  await stop('rec-res');
});

test('a resumed recording whose tuner is busy moves only to a copy no higher-priority recording needs', async () => {
  viewer('fb-b', true);
  try {
    // "Only A" outranks it: A stays for "Only A", and it tries B anyway.
    const onlyA = schedule('solo-a', 5, 60, 90);
    resumable('rec-res2', 'news-a', 'news-b', 50);
    await dvr.tick();
    assert.equal(row('rec-res2').via_channel_id, 'news-b');
    await startedWith(URL_B);
    assert.ok(logged('Recording "Resumed rec-res2": "Tuner B" has no tuner or connection free and no other source\'s copy can be used now; trying it anyway'));
    assert.equal(conflict(onlyA), false);
    clearScheduled();
    dvr.cancelRecording(A(), 'rec-res2');
    await waitUntil(() => live.activeUpstreams('fb-b') === 1);

    // Nothing needs A: it goes on from A, and the flags are checked again.
    resumable('rec-res3', 'news-a', 'news-b', 50);
    await dvr.tick();
    assert.equal(row('rec-res3').via_channel_id, 'news-a');
    await startedWith(URL_A);
    const later = schedule('solo-a', 5, 60, 40);
    assert.equal(conflict(later), true, 'it counts on A now');
    clearScheduled();
  } finally {
    viewer('fb-b', false);
  }
  await stop('rec-res3');
});

test('a resumed recording whose own channel is gone goes on from the copy it was recording from, and counts there', async () => {
  // Its own channel's source was removed while it recorded from B.
  resumable('rec-gone', 'gone-a', 'news-b', 50);
  const onlyB = schedule('solo-b', 5, 60, 90);
  assert.equal(conflict(onlyB), true, 'B is taken by the running recording');
  await dvr.tick();
  const r = row('rec-gone');
  assert.equal(r.status, 'recording');
  assert.equal(r.via_channel_id, 'news-b');
  await startedWith(URL_B);
  clearScheduled();
  await stop('rec-gone');
});

test('a running recording whose copy is gone counts on no source, not on its own channel\'s', () => {
  resumable('rec-via-gone', 'news-a', 'gone-b', 50);
  try {
    assert.equal(conflict(upcoming('up-a', 'solo-a', 5, 60)), false);
    assert.equal(conflict(upcoming('up-b', 'solo-b', 5, 60)), false);
  } finally {
    db.run("DELETE FROM recordings WHERE id = 'rec-via-gone'");
    clearScheduled();
  }
});

test('live viewer on A: a high-priority recording only B carries keeps B from a lower-priority one due with it or before it', async () => {
  viewer('fb-a', true);
  try {
    // Both due; the low one was scheduled first (the order the rows come in), the high one starts first.
    due('lo1', 'news-a', 40, at(-30));
    due('hi1', 'solo-b', 90, at(-20));
    await dvr.tick();
    assert.equal(row('hi1').status, 'recording');
    assert.equal(row('hi1').via_channel_id, 'solo-b');
    assert.equal(row('lo1').status, 'recording');
    assert.equal(row('lo1').via_channel_id, 'news-a', 'tries the busy tuner rather than take B');
    dvr.cancelRecording(A(), 'lo1');
    await stop('hi1');
    await waitUntil(() => live.activeUpstreams('fb-a') === 1);

    // The high one starts in 10 minutes: the low one due now still leaves B to it.
    const hi = schedule('solo-b', 10, 60, 90);
    due('lo2', 'news-a', 40);
    await dvr.tick();
    assert.equal(row('lo2').via_channel_id, 'news-a');
    assert.equal(conflict(hi), false);
    clearScheduled();
    dvr.cancelRecording(A(), 'lo2');
    await waitUntil(() => live.activeUpstreams('fb-a') === 1);
  } finally {
    viewer('fb-a', false);
  }
});

test('two recordings of one channel due together, live viewer on A: the higher priority takes the free tuner', async () => {
  viewer('fb-a', true);
  try {
    due('lo3', 'news-a', 40, at(-30));
    due('hi3', 'news-a', 90, at(-20));
    await dvr.tick();
    assert.equal(row('hi3').via_channel_id, 'news-b', 'started first, and moved to the free tuner');
    assert.equal(row('lo3').via_channel_id, 'news-a');
    dvr.cancelRecording(A(), 'lo3');
    await stop('hi3');
    await waitUntil(() => live.activeUpstreams('fb-a') === 1);
  } finally {
    viewer('fb-a', false);
  }
});

test('live viewer on B: a recording planned on B doesn\'t take A from a higher-priority one only A carries', async () => {
  viewer('fb-b', true);
  try {
    due('lo4', 'news-a', 50, at(-30));
    due('hi4', 'solo-a', 90, at(-20));
    await dvr.tick();
    assert.equal(row('hi4').status, 'recording');
    assert.equal(row('hi4').via_channel_id, 'solo-a');
    assert.equal(row('lo4').via_channel_id, 'news-b', 'its planned copy, tried anyway');
    dvr.cancelRecording(A(), 'lo4');
    await stop('hi4');
    await waitUntil(() => live.activeUpstreams('fb-b') === 1);
  } finally {
    viewer('fb-b', false);
  }
});

test('conflict flags are checked again before a recording starts: a backup that went away leaves the lower one a conflict', async () => {
  for (const change of ['disable B', 'separate mode'] as const) {
    due(`hi-${change}`, 'news-a', 90, at(-30));
    due(`lo-${change}`, 'news-a', 50, at(-20));
    dvr.updateRecording(A(), `hi-${change}`, { priority: 90 });
    assert.equal(conflict(`lo-${change}`), false, 'one on each tuner');
    if (change === 'disable B') db.run("UPDATE live_sources SET enabled = 0 WHERE id = 'fb-b'");
    else updateSettings({ liveTvSourceMode: 'separate' });
    try {
      await dvr.tick();
      assert.equal(row(`hi-${change}`).status, 'recording');
      assert.equal(row(`hi-${change}`).via_channel_id, 'news-a');
      assert.equal(row(`lo-${change}`).status, 'failed', change);
      assert.match(row(`lo-${change}`).error, /busy with higher-priority recordings/);
      assert.equal(live.activeUpstreams('fb-a'), 1, 'one tuner, one recording');
    } finally {
      db.run("UPDATE live_sources SET enabled = 1 WHERE id = 'fb-b'");
      updateSettings({ liveTvSourceMode: 'failover' });
    }
    await stop(`hi-${change}`);
  }
});

test('separate mode: a resumed part that recorded from B goes on from its own channel, and the flags are checked again', async () => {
  resumable('rec-sep2', 'news-a', 'news-b', 50);
  const onlyA = upcoming('up-sep', 'solo-a', 5, 60, 90);
  assert.equal(conflict(onlyA), false, 'fallback mode: the running recording counts on B');
  updateSettings({ liveTvSourceMode: 'separate' });
  try {
    await dvr.tick();
    assert.equal(row('rec-sep2').via_channel_id, 'news-a', 'separate mode: its own channel only');
    await startedWith(URL_A);
    assert.equal(conflict(onlyA), true, 'it takes A now');
  } finally {
    updateSettings({ liveTvSourceMode: 'failover' });
    clearScheduled();
  }
  await stop('rec-sep2');
});

test('a failure while checking the flags again after a start leaves the recording running and ending normally', async () => {
  const lower = schedule('solo-b', 5, 60, 40);
  due('rec-throw', 'news-a', 90);
  dvr.updateRecording(A(), lower, { priority: 40 }); // flags up to date before the tick
  viewer('fb-a', true);
  const realRun = db.run;
  db.run = function (this: typeof db, sql: string, ...params: any[]) {
    if (sql.startsWith('UPDATE recordings SET conflict')) throw new Error('database is locked');
    return realRun.call(this, sql, ...params);
  } as typeof db.run;
  try {
    await dvr.tick();
  } finally {
    db.run = realRun;
    viewer('fb-a', false);
  }
  assert.equal(row('rec-throw').status, 'recording');
  assert.equal(row('rec-throw').via_channel_id, 'news-b');
  await startedWith(URL_B);
  assert.ok(logged('Checking recording conflicts again failed: database is locked'));
  // Its ffmpeg has its handlers: cancelling it lets the tuner go and saves it.
  await stop('rec-throw');
  await waitUntil(() => row('rec-throw').status !== 'recording');
  clearScheduled();
});

test('the plan looks up the other copies of every channel that needs one in one query, through the index, and agrees with channelCopies', () => {
  for (let i = 1; i <= 6; i++) db.run("INSERT INTO channels (id, source_id, remote_id, name, stream_url, number) VALUES (?, 'fb-a', ?, ?, ?, ?)", `p${i}-a`, `p${i}-a`, `P${i}`, `http://192.0.2.1/a/p${i}.ts`, 10 + i);
  try {
    const ids = [1, 2, 3, 4, 5, 6].map((i) => schedule(`p${i}-a`, 60, 120, 90));
    assert.equal(ids.filter(conflict).length, 5, 'A has one tuner and no other source carries them');
    const prev = dbTrace.start;
    let reads = 0;
    dbTrace.start = (sql) => {
      if (sql.includes('lower(trim(')) reads++;
    };
    try {
      dvr.updateRecording(A(), ids[0]!, { priority: 90 });
    } finally {
      dbTrace.start = prev;
    }
    assert.ok(reads <= 2, `${reads} queries for 5 channels`);
    // Both copy lookups (this one and live playback's) find copies through the index, not by reading every channel.
    const seen: string[] = [];
    dbTrace.start = (sql) => {
      if (sql.includes('lower(trim(') && !seen.includes(sql)) seen.push(sql);
    };
    try {
      live.channelCopyIds([{ id: 'news-a', source_id: 'fb-a' }]);
      live.channelCopies(db.get('SELECT * FROM channels WHERE id = ?', 'news-a')!);
    } finally {
      dbTrace.start = prev;
    }
    const lookups = seen.filter((sql) => sql.includes('c.hidden = 0'));
    assert.equal(lookups.length, 2);
    for (const sql of lookups) {
      const params = sql.includes('json_each') ? ['["news-a"]'] : ['fb-a', 'news-a'];
      const plan = db.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params).map((r: any) => r.detail).join('; ');
      assert.match(plan, /SEARCH c USING INDEX channels_dup_key/, plan);
    }
    const all = ['news-a', 'news-b', 'solo-a', 'solo-b', 'sport-a', 'sport-c', 'p1-a'];
    const ofIds = (m: Map<string, { id: string }[]>) => all.map((id) => m.get(id)!.map((c) => c.id));
    const rows = all.map((id) => db.get('SELECT * FROM channels WHERE id = ?', id)!);
    assert.deepEqual(ofIds(live.channelCopyIds(rows)), rows.map((r) => live.channelCopies(r).map((c) => c.id)));
    assert.deepEqual(live.channelCopyIds(rows).get('news-a')!.map((c) => c.id), ['news-a', 'news-b']);
    updateSettings({ liveTvSourceMode: 'separate' });
    try {
      assert.deepEqual(ofIds(live.channelCopyIds(rows)), all.map((id) => [id]));
    } finally {
      updateSettings({ liveTvSourceMode: 'failover' });
    }
  } finally {
    clearScheduled();
    db.run("DELETE FROM channels WHERE id LIKE 'p_-a'");
  }
});
