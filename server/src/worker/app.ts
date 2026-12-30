/**
 * Vibe Worker, the program for another PC, once packaged.ts has settled where it is and what it was started as. It runs once on a computer. So first comes the
 * lock, and only then the parts: as they load they already open its log and its database.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { folders, how, refuse } from './packaged.js';

/** What SQLite says when another one has the lock, when a database can only be read, and when it can't be opened. */
const [SQLITE_BUSY, SQLITE_READONLY, SQLITE_CANTOPEN] = [5, 8, 14];
/** SQLite's own number for an error, without the finer one that can be in it. null: it isn't SQLite's. */
const sqliteCode = (e: unknown) => ((e as { errcode?: number }).errcode ?? 0) & 0xff || null;

/**
 * packaged.ts has looked with a file of its own whether it can write into its folders. What is in there already can be closed to this account all the same, and
 * for an administrator Windows can let such a file through and no database. That is no other fault than there: it ends in the same way. Everything else is thrown.
 */
function refuseWhatIsClosed(e: unknown): never {
  const { code, path: at, message } = e as NodeJS.ErrnoException;
  const sqlite = sqliteCode(e);
  if (sqlite === SQLITE_READONLY || sqlite === SQLITE_CANTOPEN) refuse(`Vibe Worker can't use ${folders.settings}: ${message}`);
  if (at && (code === 'EACCES' || code === 'EPERM')) refuse(`Vibe Worker can't use ${at}: ${message}`);
  throw e;
}

/** How often it looks whether its FFmpeg is still there. */
const LOOK_MS = 60_000;

/**
 * The lock that says that it runs: a transaction on a file, which nobody else can begin meanwhile. The system lets go of it however this program ends, so nothing
 * stays behind that would keep the next one from starting. null: another one has it.
 */
function onlyOne(): DatabaseSync | null {
  const file = new DatabaseSync(path.join(folders.settings, 'running.db'), { timeout: 0 });
  try {
    // (In a file that can only be read a transaction begins without a lock and without a word. Only what it writes is refused.)
    file.exec('BEGIN EXCLUSIVE; PRAGMA user_version = 1');
    return file;
  } catch (e) {
    file.close();
    if (sqliteCode(e) === SQLITE_BUSY) return null;
    throw e;
  }
}

export async function startApp(): Promise<void> {
  if ('testCards' in how) {
    console.error('This version of Vibe Worker cannot test graphics cards by themselves.');
    process.exitCode = 1;
    return;
  }
  let lock: DatabaseSync | null;
  try {
    lock = onlyOne();
  } catch (e) {
    refuseWhatIsClosed(e);
  }
  if (!lock) {
    console.error('Vibe Worker already runs on this computer.');
    process.exitCode = 5;
    return;
  }
  // (Held here as well, or the lock would go as soon as the memory of what nobody uses any more is taken back.)
  process.on('exit', () => lock.close());

  const parts = Promise.all([import('../config.js'), import('../util/log.js'), import('./main.js'), import('../db.js')]);
  const [{ config }, { logger }, { raiseToNormal }] = await parts.catch(refuseWhatIsClosed);
  const log = logger('worker');
  if (process.platform === 'win32') raiseToNormal();
  log.debug(`Its folders: ${JSON.stringify(folders)}`);
  log.info(`Vibe Worker ${config.version} runs ${how.run === 'tray' ? 'in the tray' : 'in the background'}`);

  let complete = true;
  const look = () => {
    const there = fs.existsSync(config.ffmpeg);
    if (there === complete) return;
    complete = there;
    const name = path.basename(config.ffmpeg);
    if (there) log.info(`${name} is there again`);
    else log.error(`A part of Vibe Worker is missing (${name}). A virus scanner may have removed it. Run the setup program again.`);
  };
  look();
  setInterval(look, LOOK_MS); // (It also keeps the program up.)
}
