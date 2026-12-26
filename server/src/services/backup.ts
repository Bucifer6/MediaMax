import fs from 'node:fs';
import path from 'node:path';
import type { BackupInfo, User } from '@mediamax/shared';
import { config, DB_FILE, LEGACY_DB_FILES } from '../config.js';
import { db } from '../db.js';
import { ownerOnly } from '../util/ownerOnly.js';
import { getSettings, serverId } from './settings.js';
import { extractTarGz, walkFiles, writeTarGz } from '../util/tar.js';
import { badRequest, notFound } from '../util/errors.js';
import { logActivity } from './activity.js';
import { restoreFolders, validateSnapshot } from '../util/restore.js';
import { logger } from '../util/log.js';

const log = logger('backup');
/** Folders (under the data dir) included in backups. Caches, transcodes, trickplay and media are not. */
const BACKUP_DIRS = restoreFolders;
const backupsDir = () => {
  const d = path.join(config.dataDir, 'backups');
  fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  ownerOnly(d, 0o700);
  return d;
};
// New downloads use Vibe; archives made before the rename remain listed and usable.
const ID_RE = /^(?:vibe|mediamax)-[\w-]+\.tar\.gz$/;

export function listBackups(): BackupInfo[] {
  return fs.readdirSync(backupsDir()).filter((f) => ID_RE.test(f)).map((f) => {
    const st = fs.statSync(path.join(backupsDir(), f));
    const reason = f.match(/-(manual|scheduled|pre-restore)\.tar\.gz$/)?.[1] ?? 'manual';
    return { id: f, createdAt: st.mtime.toISOString(), sizeBytes: st.size, reason };
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function backupPath(id: string): string {
  if (!ID_RE.test(id)) throw notFound('Backup not found');
  const dir = backupsDir();
  const p = path.join(dir, id);
  // ID_RE already allows no separator or '..'; the containment check says so in the form code scanning recognises
  // (CodeQL js/path-injection does not take a character-class allow-list as a sanitiser).
  if (!p.startsWith(dir + path.sep)) throw notFound('Backup not found');
  if (!fs.existsSync(p)) throw notFound('Backup not found');
  return p;
}

/** Backups run one at a time (they share the snapshot's file names and the disk). */
let queue: Promise<unknown> = Promise.resolve();

/**
 * Snapshot the database (VACUUM INTO, on this thread) and write it with the data folders into a .tar.gz, read and
 * compressed without blocking the server. The archive appears under its name only when complete.
 */
export function createBackup(reason: 'manual' | 'scheduled' | 'pre-restore' = 'manual', actor?: User): Promise<BackupInfo> {
  const run = queue.then(() => writeBackup(reason, actor));
  queue = run.catch(() => undefined);
  return run;
}

async function writeBackup(reason: 'manual' | 'scheduled' | 'pre-restore', actor?: User): Promise<BackupInfo> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const tmpDb = path.join(backupsDir(), `.snapshot-${stamp}.db`);
  fs.rmSync(tmpDb, { force: true });
  // Consistent online snapshot of the database.
  db.exec(`VACUUM INTO '${tmpDb.replace(/'/g, "''")}'`);
  const manifest = path.join(backupsDir(), `.manifest-${stamp}.json`);
  const part = path.join(backupsDir(), `.partial-${stamp}.tar.gz`);
  fs.writeFileSync(manifest, JSON.stringify({ format: 1, serverId: serverId(), version: config.version, createdAt: new Date().toISOString(), reason }));
  try {
    const entries = [
      { name: 'backup.json', file: manifest },
      { name: DB_FILE, file: tmpDb },
      ...BACKUP_DIRS.flatMap((d) => walkFiles(path.join(config.dataDir, d), d)),
    ];
    const id = `vibe-${stamp}-${reason}.tar.gz`;
    // A backup holds the database (password hashes, two-factor secrets, service keys): for the server's account only.
    await writeTarGz(entries, part, 0o600);
    fs.renameSync(part, path.join(backupsDir(), id));
    logActivity('backup', `Backup created (${reason})`, { userId: actor?.id, userName: actor?.displayName });
    pruneAutomatic();
    return listBackups().find((b) => b.id === id)!;
  } finally {
    fs.rmSync(tmpDb, { force: true });
    fs.rmSync(manifest, { force: true });
    fs.rmSync(part, { force: true });
  }
}

function pruneAutomatic() {
  const keep = Math.max(1, getSettings().backups.keep);
  const auto = listBackups().filter((b) => b.reason === 'scheduled');
  for (const b of auto.slice(keep)) fs.rmSync(path.join(backupsDir(), b.id), { force: true });
}

export function deleteBackup(id: string) {
  fs.rmSync(backupPath(id), { force: true });
}

/** Validate an archive and stage it; it's applied on the next start (see bootstrap-restore.ts). */
export async function stageRestore(archive: Buffer, actor: User): Promise<{ restartRequired: true }> {
  const check = path.join(config.dataDir, '.restore-check');
  fs.rmSync(check, { recursive: true, force: true });
  try {
    fs.mkdirSync(check, { mode: 0o700 });
    extractTarGz(archive, check, { maxFiles: 200000, maxBytes: 8 * 1024 * 1024 * 1024 }, 0o600);
    const mf = path.join(check, 'backup.json');
    const snapshot = [DB_FILE, ...LEGACY_DB_FILES].map(f => path.join(check, f)).find(f => fs.existsSync(f));
    if (!fs.existsSync(mf) || !snapshot) throw badRequest('That file is not a Vibe backup');
    const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
    if (m.format !== 1) throw badRequest('Unsupported backup format');
    try { validateSnapshot(snapshot); } catch { throw badRequest('Invalid Vibe database snapshot'); }
  } finally {
    fs.rmSync(check, { recursive: true, force: true });
  }
  await createBackup('pre-restore', actor);
  const pending = path.join(config.dataDir, 'restore-pending.tar.gz');
  fs.writeFileSync(pending + '.tmp', archive, { mode: 0o600 });
  fs.renameSync(pending + '.tmp', pending);
  logActivity('backup', 'Restore staged — it will be applied when Vibe restarts', { userId: actor.id, userName: actor.displayName, severity: 'warning' });
  log.warn('Restore staged; restart Vibe to apply it');
  return { restartRequired: true };
}
