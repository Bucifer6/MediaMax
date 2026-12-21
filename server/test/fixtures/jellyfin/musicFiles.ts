/** Jellyfin apps: real tagged audio files in two music libraries (the viewer sees `lib` only). */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { db } from '../../../src/db.ts';
import { config } from '../../../src/config.ts';
import { scanLibrary } from '../../../src/services/scanner.ts';

export interface MusicFiles { lib: string; secretLib: string; dir: string; track(title: string): string; hidden: string }

const ff = (...args: string[]) => {
  const r = spawnSync(config.ffmpeg, ['-v', 'error', '-y', ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
};
const hasMp3 = () => spawnSync(config.ffmpeg, ['-hide_banner', '-encoders'], { encoding: 'utf8' }).stdout.includes('libmp3lame');

export async function makeMusicFiles(p: string): Promise<MusicFiles> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `mm-${p}-music-`));
  const secretDir = fs.mkdtempSync(path.join(os.tmpdir(), `mm-${p}-secret-`));
  const album = path.join(dir, 'Alpha Band', 'First Album');
  fs.mkdirSync(album, { recursive: true });
  const make = (file: string, title: string, n: number, extra: string[] = [], codec: string[] = []) =>
    ff('-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', ...codec, '-metadata', 'artist=Alpha Band', '-metadata', 'album=First Album',
      '-metadata', `title=${title}`, '-metadata', `track=${n}`, ...extra, file);
  make(path.join(album, '01 - First.flac'), 'First', 1);
  fs.writeFileSync(path.join(album, '01 - First.lrc'), '[00:01.50]Hello\n[00:03.00]World');
  if (hasMp3()) make(path.join(album, '02 - Second.mp3'), 'Second', 2, [], ['-c:a', 'libmp3lame']);
  else make(path.join(album, '02 - Second.flac'), 'Second', 2);
  make(path.join(album, '03 - Third.flac'), 'Third', 3, ['-metadata', 'LYRICS=Plain words']);
  make(path.join(album, '04 - Fourth.flac'), 'Fourth', 4);
  make(path.join(album, '05 - Fifth.flac'), 'Fifth', 5);
  const sa = path.join(secretDir, 'Secret Artist', 'Secret Album');
  fs.mkdirSync(sa, { recursive: true });
  ff('-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-metadata', 'artist=Secret Artist', '-metadata', 'album=Secret Album', '-metadata', 'title=Secret Song', path.join(sa, 'Secret Song.flac'));
  const now = new Date().toISOString();
  const lib = `${p}-lib`;
  const secretLib = `${p}-secret`;
  db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES (?, ?, 'music', ?, 0, ?)", lib, lib, JSON.stringify([dir]), now);
  db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES (?, ?, 'music', ?, 0, ?)", secretLib, secretLib, JSON.stringify([secretDir]), now);
  await scanLibrary(lib);
  await scanLibrary(secretLib);
  const find = (l: string, title: string) =>
    db.get<{ id: string }>("SELECT id FROM items WHERE library_id = ? AND type = 'track' AND title = ?", l, title)!.id;
  return { lib, secretLib, dir, track: (title) => find(lib, title), hidden: find(secretLib, 'Secret Song') };
}
