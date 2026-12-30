/**
 * Vibe Worker, the program for another PC, once packaged.ts has settled where it is and what it was started as. It runs once on a computer. So first comes the
 * lock, and only then the parts: as they load they already open its log and its database.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { folders, how } from './packaged.js';

const SQLITE_BUSY = 5;
/** How often it looks whether its FFmpeg is still there. */
const LOOK_MS = 60_000;

/**
 * The lock that says that it runs: a transaction on a file, which nobody else can begin meanwhile. The system lets go of it however this program ends, so nothing
 * stays behind that would keep the next one from starting. null: another one has it.
 */
function onlyOne(): DatabaseSync | null {
  const file = new DatabaseSync(path.join(folders.settings, 'running.db'), { timeout: 0 });
  try {
    file.exec('BEGIN EXCLUSIVE');
    return file;
  } catch (e) {
    file.close();
    if ((e as { errcode?: number }).errcode === SQLITE_BUSY) return null;
    throw e;
  }
}

export async function startApp(): Promise<void> {
  if ('testCards' in how) {
    console.error('This version of Vibe Worker cannot test graphics cards by themselves.');
    process.exitCode = 1;
    return;
  }
  const lock = onlyOne();
  if (!lock) {
    console.error('Vibe Worker already runs on this computer.');
    process.exitCode = 5;
    return;
  }
  // (Held here as well, or the lock would go as soon as the memory of what nobody uses any more is taken back.)
  process.on('exit', () => lock.close());

  const [{ config }, { logger }, { raiseToNormal }] = await Promise.all([import('../config.js'), import('../util/log.js'), import('./main.js'), import('../db.js')]);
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
