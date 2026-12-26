// Backups are read and compressed without blocking the server, and the archive appears only when it is complete.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { config } = await import('../src/config.ts');
const { createBackup, backupPath, deleteBackup } = await import('../src/services/backup.ts');
const { extractTarGz, writeTarGz } = await import('../src/util/tar.ts');

test('a backup with a lot of artwork lets the server keep answering, and holds every file', async () => {
  const art = path.join(config.dataDir, 'artwork', 'bk');
  fs.mkdirSync(art, { recursive: true });
  // Random bytes don't compress: about a second of gzip work, enough to see whether timers still run.
  const files = Array.from({ length: 12 }, (_, i) => {
    const f = path.join(art, `poster-${i}.jpg`);
    fs.writeFileSync(f, crypto.randomBytes(2 * 1024 * 1024));
    return f;
  });

  let ticks = 0;
  const timer = setInterval(() => ticks++, 5);
  const made = await createBackup('manual');
  clearInterval(timer);
  assert.ok(ticks >= 5, `timers ran ${ticks} times while the backup was written`);

  const dir = path.dirname(backupPath(made.id));
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('.')), [], 'no snapshot or part file left behind');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-bk-'));
  extractTarGz(fs.readFileSync(backupPath(made.id)), out, { maxFiles: 200000, maxBytes: 1024 * 1024 * 1024 });
  assert.ok(fs.existsSync(path.join(out, 'backup.json')));
  for (const f of files) assert.ok(fs.readFileSync(path.join(out, 'artwork', 'bk', path.basename(f))).equals(fs.readFileSync(f)), f);
  deleteBackup(made.id);
  fs.rmSync(art, { recursive: true, force: true });
  fs.rmSync(out, { recursive: true, force: true });
});

test('checking a backup before a restore keeps what it unpacks to the server\'s own account', { skip: process.platform === 'win32' && 'POSIX modes' }, async (t) => {
  const { stageRestore } = await import('../src/services/backup.ts');
  const { createUser } = await import('../src/services/auth.ts');
  const admin = await createUser({ username: 'restore-modes', password: 'pass1234', isAdmin: true });
  const made = await createBackup('manual');
  const check = path.join(config.dataDir, '.restore-check');
  const modes = new Set<string>();
  const real = fs.writeFileSync;
  t.mock.method(fs, 'writeFileSync', (file: any, ...rest: any[]) => {
    (real as any)(file, ...rest);
    if (String(file).startsWith(check + path.sep)) modes.add(`${(fs.statSync(check).mode & 0o777).toString(8)} ${(fs.statSync(file).mode & 0o777).toString(8)}`);
  });
  await stageRestore(fs.readFileSync(backupPath(made.id)), admin);
  assert.deepEqual([...modes], ['700 600']);
  assert.equal(fs.existsSync(check), false);
  fs.rmSync(path.join(config.dataDir, 'restore-pending.tar.gz'));
});

test('a destination that fails (disk full) ends the archive with its error instead of hanging', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-bk-fail-'));
  const entries = Array.from({ length: 5 }, (_, i) => {
    const f = path.join(dir, `f${i}`);
    fs.writeFileSync(f, Buffer.alloc(200_000, i));
    return { name: `f${i}`, file: f };
  });
  // The destination fails while the first file is read, before any wait for the gzip stream to drain.
  const outcome = await Promise.race([
    writeTarGz(entries, path.join(dir, 'missing', 'out.tar.gz')).then(() => 'written', (e: NodeJS.ErrnoException) => e.code),
    new Promise((r) => setTimeout(() => r('hung'), 5000).unref()),
  ]);
  assert.equal(outcome, 'ENOENT');
  fs.rmSync(dir, { recursive: true, force: true });
});
