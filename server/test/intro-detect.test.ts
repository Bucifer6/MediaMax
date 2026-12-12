// Intro detection: an episode compared with its season (intro found or not) is not fingerprinted again until its file
// or the season changes, and a new episode is compared with the first few others only (not the whole season).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { detectAll, detectSeason } = await import('../src/services/introdetect.ts');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-introdetect-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

// A stand-in ffmpeg: logs which fingerprint it was asked for ("intro" or "credits" (-ss), and the file) and prints the
// raw fingerprint stored next to the "episode" in <file>.intro / <file>.credits.
const calls = path.join(dir, 'calls.txt');
const fake = path.join(dir, 'fake-ffmpeg.sh');
fs.writeFileSync(fake, `#!/bin/sh
kind=intro
while [ $# -gt 0 ]; do
  case "$1" in
    -ss) kind=credits ;;
    -i) shift; file="$1" ;;
  esac
  shift
done
echo "$kind $file" >> "${calls}"
[ -f "$file.$kind" ] && cat "$file.$kind"
exit 0
`, { mode: 0o755 });
const real = config.ffmpeg;
config.ffmpeg = fake;
after(() => (config.ffmpeg = real));

let seed = 1;
const random = (n: number) => Array.from({ length: n }, () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0));
const raw = (points: number[]) => {
  const b = Buffer.alloc(points.length * 4);
  points.forEach((p, i) => b.writeUInt32LE(p, i * 4));
  return b;
};
/** Fingerprint calls so far for files under `prefix`. */
const callsFor = (prefix: string) => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').split('\n').filter((l) => l.includes(prefix)) : []);

const now = new Date().toISOString();
db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('id-shows', 'Shows', 'shows', '[]', 0, ?)", now);

/** A season of episodes; `intro`: points every episode shares (after a different lead-in each), else none. */
function season(id: string, count: number, o: { intro?: number[]; credits?: number[]; durationSec?: number; markers?: (i: number) => object[] } = {}) {
  db.run("INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at) VALUES (?, 'id-shows', 'season', ?, ?, ?, ?)", id, id, id, now, now);
  for (let i = 1; i <= count; i++) addEpisode(id, i, o);
}
function addEpisode(seasonId: string, i: number, o: { intro?: number[]; credits?: number[]; durationSec?: number; markers?: (i: number) => object[] } = {}) {
  const id = `${seasonId}-e${i}`;
  const file = path.join(dir, `${id}.mkv`);
  fs.writeFileSync(file, '');
  fs.writeFileSync(`${file}.intro`, raw([...random(40 + i * 7), ...(o.intro ?? []), ...random(300)]));
  fs.writeFileSync(`${file}.credits`, raw([...random(30 + i * 5), ...(o.credits ?? []), ...random(50)]));
  db.run("INSERT INTO items (id, library_id, parent_id, type, title, sort_title, idx, markers, added_at, updated_at) VALUES (?, 'id-shows', ?, 'episode', ?, ?, ?, ?, ?, ?)",
    id, seasonId, id, id, i, JSON.stringify(o.markers?.(i) ?? []), now, now);
  db.run('INSERT INTO media (id, item_id, path, duration_ms, mtime) VALUES (?, ?, ?, ?, 1700)', `${id}-m`, id, file, (o.durationSec ?? 600) * 1000);
}
const markersOf = (id: string) => JSON.parse(db.get<{ markers: string }>('SELECT markers FROM items WHERE id = ?', id)!.markers);

test('a season with no intro to find is fingerprinted once, not again every day, until a new episode arrives', async () => {
  season('docs', 3);
  await detectAll();
  assert.equal(callsFor('docs-').length, 3, 'each episode fingerprinted once');
  assert.deepEqual(markersOf('docs-e1'), []);

  await detectAll();
  await detectAll();
  assert.equal(callsFor('docs-').length, 3, 'nothing new to compare: not fingerprinted again');

  // A new episode: the season is compared again (it may share an intro with the earlier ones).
  addEpisode('docs', 4);
  await detectAll();
  assert.equal(callsFor('docs-').length, 7);
  await detectAll();
  assert.equal(callsFor('docs-').length, 7);

  // A replaced file is compared again too (with the 3 others).
  db.run("UPDATE media SET mtime = 1800 WHERE item_id = 'docs-e2'");
  await detectAll();
  assert.equal(callsFor('docs-').length, 11);
  assert.equal(callsFor('docs-e2').length, 3);
  await detectAll();
  assert.equal(callsFor('docs-').length, 11);
});

test('a new episode in a season that has its markers is compared with the first few episodes only', async () => {
  const intro = random(200); // ~25 s
  const credits = random(160); // ~20 s
  const have = (i: number) => (i < 12 ? [{ type: 'intro', startMs: 5000, endMs: 30000 }, { type: 'credits', startMs: 1_500_000, endMs: 1_800_000 }] : []);
  season('drama', 12, { intro, credits, durationSec: 1800, markers: have });

  assert.equal(await detectSeason('drama'), 1);

  const intros = callsFor('drama-').filter((l) => l.startsWith('intro'));
  const credit = callsFor('drama-').filter((l) => l.startsWith('credits'));
  assert.equal(intros.length, 5, `the new episode and 4 to compare it with: ${intros.join(', ')}`);
  assert.equal(credit.length, 4, `the new episode and 3 to compare it with: ${credit.join(', ')}`);
  const found = markersOf('drama-e12');
  const introMarker = found.find((m: any) => m.type === 'intro');
  assert.ok(introMarker, JSON.stringify(found));
  // Lead-in of 40 + 12 × 7 points before the shared part.
  assert.ok(Math.abs(introMarker.startMs - 124 * 123.8) < 1000, JSON.stringify(introMarker));
  assert.ok(found.some((m: any) => m.type === 'credits'), JSON.stringify(found));
  assert.deepEqual(markersOf('drama-e1').map((m: any) => m.type), ['intro', 'credits'], 'the others are left as they were');
});

test('a forced re-scan of a season compares every episode again', async () => {
  const before = callsFor('docs-').length;
  await detectSeason('docs', true);
  assert.ok(callsFor('docs-').length >= before + 4);
});
