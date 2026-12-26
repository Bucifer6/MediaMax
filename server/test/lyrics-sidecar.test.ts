// A song's .lrc file is read without blocking the server (the music folder may be a slow network share).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { db } = await import('../src/db.ts');
const { getLyrics } = await import('../src/services/lyrics.ts');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lys-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const now = new Date().toISOString();
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'lys-lib', 'Music', 'music', JSON.stringify([dir]), now);
db.insert('items', { id: 'lys-t', library_id: 'lys-lib', type: 'track', title: 'Song', sort_title: 'song', added_at: now, updated_at: now });
db.insert('media', { id: 'lys-m', item_id: 'lys-t', path: path.join(dir, 'Song.mp3') });
fs.writeFileSync(path.join(dir, 'Song.mp3'), Buffer.alloc(16));
fs.writeFileSync(path.join(dir, 'Song.lrc'), '[00:01.00]from the sidecar');

test('the sidecar is found with the blocking file calls out of reach', async (t) => {
  const inDir = (p: unknown) => String(p).startsWith(dir);
  for (const name of ['statSync', 'readFileSync', 'existsSync'] as const) {
    const real = fs[name] as (...a: unknown[]) => unknown;
    t.mock.method(fs, name, (...a: unknown[]) => {
      if (inDir(a[0])) throw new Error(`${name} blocks the server`);
      return real.apply(fs, a);
    });
  }
  const l = await getLyrics('lys-t');
  assert.equal(l?.source, 'lrc');
  assert.equal(l?.lines[0].text, 'from the sidecar');
});
