/**
 * What Vibe Worker is before any other part of it is loaded: where its folders are and how it was started. Many modules read arguments, environment and
 * folders while they load, and a Vibe server on the same PC can have set those for the whole computer. So this is the entry's first import
 * (worker-entry.ts), it loads no other module of ours, and it ends the program where that has no business.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const windows = process.platform === 'win32';

/** There is no log yet. */
function complain(what: string): void {
  try {
    fs.writeSync(2, `${what}\n`); // (On Windows process.stderr could still be writing when the program ends.)
  } catch {
    /* nobody reads it */
  }
}

/* ------------------------------ how it was started ------------------------------ */

const said = process.argv.slice(2);
// (The first two are the program itself. The second is what its starter calls it, and that can be any word.)
process.argv.length = 2;
process.argv[1] = process.execPath;

/** `testCards`: it only tries the graphics cards, and writes into this file what has come of it. Everything else that it is started with means nothing. */
export const how: { run: 'background' | 'tray' } | { testCards: string } = (() => {
  const cards = said.indexOf('--test-cards');
  if (cards >= 0 && said[cards + 1]) return { testCards: said[cards + 1] };
  return { run: said.includes('--tray') ? 'tray' : 'background' };
})();

for (const name of Object.keys(process.env)) if (/^((VIBE|KINORA|MEDIAMAX)_.*|PORT)$/i.test(name)) delete process.env[name];

/* ---------------------------------- its folders --------------------------------- */

/**
 * Where its folders are. A test of the cards gets a place of its own, which goes at the end. It lies beside the file for the result: whoever has started the test and
 * has to end it hard takes both away.
 */
function whereTheyAre(): string {
  if ('testCards' in how) {
    const own = fs.mkdtempSync(path.join(path.dirname(path.resolve(how.testCards)), 'its-own-'));
    process.on('exit', () => {
      try {
        fs.rmSync(own, { recursive: true, force: true });
      } catch (e) {
        // (What came of the test counts all the same.)
        complain(`Vibe Worker can't take away ${own}: ${(e as Error).message}`);
      }
    });
    return own;
  }
  return windows ? process.env.ProgramData ?? 'C:\\ProgramData' : path.join(os.homedir(), '.vibe-worker-app');
}
const base = whereTheyAre();
const page = path.join(base, 'Vibe Worker Page');
/** Setup says who may open which of them. `settings` has the key by which the server knows this computer, `key` the one that opens the page for changes. */
export const folders = {
  settings: path.join(base, 'Vibe Worker'),
  page,
  key: path.join(page, 'key'),
  logs: path.join(page, 'logs'),
  program: path.dirname(process.execPath),
};

/** For tests, out of test.json among its settings, where only administrators write. `thisComputer`: it may join a server on the same PC. `debug`: its log says more. */
export const trial: { thisComputer?: true; debug?: true } = (() => {
  const file = path.join(folders.settings, 'test.json');
  try {
    // (PowerShell 5.1 begins a file in UTF-8 with a byte order mark.)
    const its = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as Record<string, unknown> | null;
    return { ...(its?.thisComputer === true && { thisComputer: true }), ...(its?.debug === true && { debug: true }) };
  } catch (e) {
    // (Nearly everywhere there is none.)
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') complain(`Vibe Worker can't read ${file}, and goes on without it: ${(e as Error).message}`);
    return {};
  }
})();

Object.assign(process.env, {
  MEDIAMAX_DATA: folders.settings,
  MEDIAMAX_DB: path.join(folders.settings, 'worker.db'),
  MEDIAMAX_LOG_DIR: folders.logs,
  // Only the server's own background detection: a worker looks at its cards by itself (main.ts).
  MEDIAMAX_NO_HWDETECT: '1',
  // Never another one, also when this one is gone: the installed one can be of any age and make.
  MEDIAMAX_FFMPEG: path.join(folders.program, windows ? 'ffmpeg.exe' : 'ffmpeg'),
  ...(trial.debug && { MEDIAMAX_LOG_LEVEL: 'debug' }),
});

/* ------------------------------ where it doesn't run ----------------------------- */

/** Ends the program because its folders aren't for it. */
export function refuse(why: string): never {
  complain(why);
  process.exit(4);
}

// The names of a server's database (config.ts DB_FILE, LEGACY_DB_FILES).
for (const name of ['vibe.db', 'mediamax.db']) {
  if (fs.existsSync(path.join(folders.settings, name))) refuse(`${folders.settings} belongs to a Vibe server (${name} is in it). Vibe Worker leaves it alone.`);
}
for (const folder of [folders.settings, folders.page]) {
  // With a file, for fs.access doesn't look at what an account may do on Windows.
  const attempt = path.join(folder, `.may-write-${process.pid}`);
  try {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(attempt, '');
    fs.rmSync(attempt);
  } catch (e) {
    refuse(`Vibe Worker can't write into ${folder}: ${(e as Error).message}`);
  }
}
