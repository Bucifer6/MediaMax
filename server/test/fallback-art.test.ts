// Titles without artwork get some: a movie or video with no poster from metadata (or no metadata at all) gets a
// frame as its backdrop and a poster drawn from it with the title; a show gets one from its first episode's still.
// Real artwork always wins, and the fallback never hides the title from the missing-metadata retries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const settings = await import('../src/services/settings.ts');
const { fillFallbackArt } = await import('../src/services/fallbackArt.ts');
const { wrapTitle, framePoster } = await import('../src/services/music/covers.ts');
const { rowToItem } = await import('../src/services/items.ts');
const { registerImage, imageUrl } = await import('../src/services/images.ts');

const noFfmpeg = spawnSync(config.ffmpeg, ['-version']).status !== 0 && 'no ffmpeg';
const sizeOf = (f: string) => String(spawnSync(config.ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f]).stdout).trim();
const grab = async (file: string, at: number, dest: string) =>
  spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-ss', String(at), '-i', file, '-frames:v', '1', dest]).status === 0 && fs.existsSync(dest);
const item = (id: string) => rowToItem(db.get('SELECT * FROM items WHERE id = ?', id)!);
const sourceOf = (url: string | null) => db.get<{ source: string }>('SELECT source FROM images WHERE id = ?', url!.split('/').pop()!.split('.')[0])!.source;

test('titles are wrapped over at most three lines', () => {
  assert.deepEqual(wrapTitle('Sintel'), ['Sintel']);
  assert.deepEqual(wrapTitle('The Lord of the Rings: The Return of the King'), ['The Lord of', 'the Rings: The', 'Return of the…']);
  assert.deepEqual(wrapTitle('Supercalifragilisticexpialidocious'), ['Supercalifragilisti…']);
});

test('movies and videos without artwork get a frame backdrop and a drawn poster; real artwork wins', { skip: noFfmpeg }, async () => {
  settings.updateSettings({ tmdbApiKey: null });
  const dir = path.join(config.dataDir, 'fa-media');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'Big Buck Bunny (2008).mkv');
  assert.equal(spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:d=4', '-c:v', 'mpeg4', file]).status, 0);
  db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('fa', 'Review films', 'movies', '[]', 1, '2026-01-01')");
  const add = (id: string, type: string, title: string, year: number | null) => {
    db.run("INSERT INTO items (id, library_id, type, title, sort_title, year, added_at, updated_at) VALUES (?, 'fa', ?, ?, ?, ?, '2026-01-01', '2026-01-01')", id, type, title, title, year);
    const own = path.join(dir, `${id}.mkv`);
    fs.copyFileSync(file, own);
    db.run('INSERT INTO media (id, item_id, path, duration_ms) VALUES (?, ?, ?, 4000)', `${id}-m`, id, own);
  };
  add('fa-bbb', 'movie', 'Big Buck Bunny', 2008);
  add('fa-vid', 'video', 'Vibe Playback', null);
  add('fa-real', 'movie', 'Sintel', 2010);
  const real = registerImage(path.join(dir, 'real.jpg'));
  spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=red:s=200x300', '-frames:v', '1', path.join(dir, 'real.jpg')]);
  db.run("UPDATE items SET poster = ? WHERE id = 'fa-real'", real);

  assert.equal(await fillFallbackArt(grab), 2);
  const bbb = item('fa-bbb');
  assert.ok(bbb.posterUrl && bbb.backdropUrl, 'poster and backdrop');
  assert.equal(sizeOf(sourceOf(bbb.posterUrl)), '400,600', 'a 2:3 poster');
  assert.equal(sizeOf(sourceOf(bbb.backdropUrl)), '320,180', 'the frame as backdrop');
  assert.ok(item('fa-vid').posterUrl);
  assert.equal(item('fa-real').posterUrl, imageUrl(real), 'real artwork untouched');
  assert.equal(db.get<{ poster: string | null }>("SELECT poster FROM items WHERE id = 'fa-bbb'")!.poster, null, 'the poster column stays empty for metadata retries');

  // Nothing left to do on the next run; artwork found later replaces the fallback.
  assert.equal(await fillFallbackArt(grab), 0);
  db.run("UPDATE items SET poster = ? WHERE id = 'fa-bbb'", real);
  assert.equal(item('fa-bbb').posterUrl, imageUrl(real));
});

test('a movie still waiting for its metadata is left until the lookup has run', { skip: noFfmpeg }, async () => {
  settings.updateSettings({ tmdbApiKey: 'k' });
  try {
    db.run("INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at) VALUES ('fa-wait', 'fa', 'movie', 'Waiting', 'Waiting', '2026-01-01', '2026-01-01')");
    const copy = path.join(config.dataDir, 'fa-media', 'Waiting.mkv');
    fs.copyFileSync(path.join(config.dataDir, 'fa-media', 'Big Buck Bunny (2008).mkv'), copy);
    db.run("INSERT INTO media (id, item_id, path, duration_ms) VALUES ('fa-wait-m', 'fa-wait', ?, 4000)", copy);
    assert.equal(await fillFallbackArt(grab), 0);
    db.run("UPDATE items SET metadata_fetched_at = '2026-01-02' WHERE id = 'fa-wait'");
    assert.equal(await fillFallbackArt(grab), 1);
  } finally {
    settings.updateSettings({ tmdbApiKey: null });
  }
});

test('a show without a poster gets one from its first episode still', { skip: noFfmpeg }, async () => {
  const still = path.join(config.dataDir, 'fa-media', 'still.jpg');
  spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180', '-frames:v', '1', still]);
  db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('fs', 'Shows', 'shows', '[]', 0, '2026-01-01')");
  db.run("INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at) VALUES ('fs-show', 'fs', 'show', 'Home Movies', 'Home Movies', '2026-01-01', '2026-01-01')");
  db.run("INSERT INTO items (id, library_id, type, title, sort_title, parent_id, grandparent_id, idx, parent_idx, thumb, added_at, updated_at) VALUES ('fs-e1', 'fs', 'episode', 'E1', 'E1', 'fs-s1', 'fs-show', 1, 1, ?, '2026-01-01', '2026-01-01')", registerImage(still));
  assert.equal(await fillFallbackArt(grab), 1);
  assert.equal(sizeOf(sourceOf(item('fs-show').posterUrl)), '400,600');
});

test('a poster is only drawn from a frame in the data folder', { skip: noFfmpeg }, async () => {
  const outside = path.join(os.tmpdir(), `vibe-outside-${process.pid}.jpg`);
  spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180', '-frames:v', '1', outside]);
  try {
    assert.ok(fs.existsSync(outside));
    assert.equal(await framePoster(outside, 'Elsewhere', 2020), null);
    assert.equal(await framePoster(path.join(config.dataDir, '..', path.basename(outside)), 'Escape', 2020), null, 'no .. out of it');
  } finally {
    fs.rmSync(outside, { force: true });
  }
});
