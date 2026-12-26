import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { extractTarGz } from './tar.js';

export const restoreFolders = ['assets', 'avatars', 'artwork', 'plugins', 'plugin-data', 'subtitles'];

export function validateSnapshot(file: string) {
  const snapshot = new DatabaseSync(file, { readOnly: true });
  try {
    if (snapshot.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok' ||
        !snapshot.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='users'").get()) {
      throw new Error('Invalid Vibe database snapshot');
    }
  } finally {
    snapshot.close();
  }
}

type Journal = { id: string; existed: boolean[]; database: string };

export function applyPendingRestore(data: string, database: string, databaseNames: string[]) {
  const pending = path.join(data, 'restore-pending.tar.gz');
  const journalPath = path.join(data, '.restore-journal.json');
  const staging = path.join(data, '.restore-staging');
  const targets = [database, database + '-wal', database + '-shm', database + '-journal', ...restoreFolders.map(d => path.join(data, d))];
  const discard = (file: string) => fs.rmSync(file, { recursive: true, force: true });

  function finish(journal: Journal, rollback: boolean) {
    if (!/^[a-f0-9-]{36}$/.test(journal.id) || journal.database !== database ||
        journal.existed.length !== targets.length || !journal.existed.every(v => typeof v === 'boolean')) {
      throw new Error('Restore journal does not match the configured database');
    }
    for (const [i, target] of targets.entries()) {
      const old = target + '.restore-old-' + journal.id;
      if (rollback && fs.existsSync(old)) {
        discard(target);
        fs.renameSync(old, target);
      } else if (rollback && !journal.existed[i]) {
        discard(target);
      } else if (!rollback) discard(old);
    }
    discard(database + '.restore-new-' + journal.id);
    discard(staging);
    fs.unlinkSync(journalPath);
  }

  // Removing the pending archive commits the restore. Until then every replaced destination has a local rollback copy.
  if (fs.existsSync(journalPath)) {
    finish(JSON.parse(fs.readFileSync(journalPath, 'utf8')), fs.existsSync(pending));
  }
  if (!fs.existsSync(pending)) return;
  const journal: Journal = { id: randomUUID(), existed: targets.map(p => fs.existsSync(p)), database };
  if (restoreFolders.some(folder => {
    const root = path.join(data, folder);
    return database === root || database.startsWith(root + path.sep);
  })) throw new Error('The live database must be outside the folders being replaced');
  const prepared = database + '.restore-new-' + journal.id;
  discard(staging);
  fs.writeFileSync(journalPath + '.tmp', JSON.stringify(journal), { mode: 0o600 });
  fs.renameSync(journalPath + '.tmp', journalPath);
  try {
    fs.mkdirSync(staging, { mode: 0o700 });
    extractTarGz(fs.readFileSync(pending), staging, { maxFiles: 200000, maxBytes: 8 * 1024 * 1024 * 1024 });
    const inside = databaseNames.map(name => path.join(staging, name)).find(file => fs.existsSync(file));
    if (!inside) throw new Error('Backup has no database');
    fs.copyFileSync(inside, prepared, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(prepared, 0o600);
    validateSnapshot(prepared);
    for (const [i, target] of targets.entries()) {
      if (journal.existed[i]) fs.renameSync(target, target + '.restore-old-' + journal.id);
      const replacement = i === 0 ? prepared : i >= 4 ? path.join(staging, restoreFolders[i - 4]) : undefined;
      if (replacement && fs.existsSync(replacement)) fs.renameSync(replacement, target);
    }
    fs.unlinkSync(pending);
  } catch (error) {
    finish(journal, true);
    // Preserve the submitted archive for diagnosis and allow a clean boot with the previous installation.
    fs.renameSync(pending, path.join(data, 'restore-failed-' + journal.id + '.tar.gz'));
    throw error;
  }
  finish(journal, false);
}
