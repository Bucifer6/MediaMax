import { spawn, type ChildProcess } from 'node:child_process';

/** What a program said and how it ended. `status` is null when it couldn't be started or was ended here. */
export interface ToolResult {
  status: number | null;
  stdout: string;
  stderr: string;
  /** Its time was up. */
  timedOut: boolean;
  /** It couldn't be started: the system's words. */
  failed: string | null;
  /** Only when it was given up: whether it is still there. (One that is stuck in a driver can't be ended.) */
  stillThere?: () => boolean;
}

/** More than this on either output and it isn't the answer to a question. */
const MAX_SAID = 1024 * 1024;

/**
 * Ends a program that has been started here. On Linux and macOS it leads a group of its own, which ends with it: the
 * program can be a script around the real one.
 */
function end(p: ChildProcess) {
  try {
    if (p.pid !== undefined && process.platform !== 'win32') process.kill(-p.pid, 'SIGKILL');
    else p.kill('SIGKILL');
  } catch { /* already gone */ }
}

/**
 * Asks a small program something (nvidia-smi, PowerShell, `ffmpeg -encoders`) while everything else goes on. Never
 * rejects. One that isn't done in `timeoutMs` is ended, also when it doesn't want to, and so is one that is still at it when
 * this process ends or its terminal is closed.
 *
 * `tail`: for a program that is at work rather than asked something. It may say any amount, and only that many characters from
 * the end of each output are kept.
 *
 * `atWork`: called with it as soon as it is started, for one that is watched or told something meanwhile. Its input is open then.
 * `giveUp` ends it as the end of its time does, and is only for as long as there is no answer.
 *
 * `cwd`: the folder in which it runs, else that of this program. (A `bin` that is a path from here has to be made whole then.)
 */
export function askTool(bin: string, args: string[], timeoutMs: number, tail?: number, atWork?: (p: ChildProcess, giveUp: () => void) => void, cwd?: string): Promise<ToolResult> {
  return new Promise((resolve) => {
    const said = { stdout: '', stderr: '' };
    let p: ChildProcess;
    try {
      // (Nothing to read: PowerShell and wmic wait for the end of an input that stays open.)
      p = spawn(bin, args, { stdio: [atWork ? 'pipe' : 'ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', cwd });
    } catch (e) {
      resolve({ status: null, ...said, timedOut: false, failed: (e as Error).message });
      return;
    }
    let timedOut = false;
    let stillThere: ToolResult['stillThere'];
    const leave = () => end(p);
    // Closing the terminal ends everything in it (SIGHUP), but doesn't reach the program in its own group. With that one gone
    // the signal does what it would have done here, unless somebody else listens for it (another program that is being asked).
    const hangUp = () => {
      end(p);
      process.off('SIGHUP', hangUp);
      if (!process.listenerCount('SIGHUP')) process.kill(process.pid, 'SIGHUP');
    };
    const done = (status: number | null, failed: string | null = null) => {
      clearTimeout(timer);
      process.off('exit', leave);
      process.off('SIGHUP', hangUp);
      resolve({ status, ...said, timedOut, failed, ...(stillThere ? { stillThere } : {}) });
    };
    const giveUp = () => {
      stillThere = () => p.exitCode === null && p.signalCode === null;
      end(p);
      // Whatever still holds them open: nobody listens any more.
      p.stdin?.destroy();
      p.stdout?.destroy();
      p.stderr?.destroy();
      // One that can't be ended doesn't keep this process going.
      p.unref();
      done(null);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      giveUp();
    }, timeoutMs);
    process.on('exit', leave);
    if (process.platform !== 'win32') process.on('SIGHUP', hangUp);
    for (const name of ['stdout', 'stderr'] as const) {
      p[name]?.setEncoding('utf8').on('data', (d: string) => {
        said[name] += d;
        if (tail) said[name] = said[name].slice(-tail);
        else if (said[name].length > MAX_SAID) giveUp();
      });
    }
    // (It also comes when a program couldn't be ended.)
    p.on('error', (e) => done(null, p.pid === undefined ? e.message : null));
    p.on('close', (code) => done(code));
    // It can be gone by the time a word gets there.
    p.stdin?.on('error', () => {});
    atWork?.(p, giveUp);
  });
}
