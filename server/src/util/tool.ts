import { spawn, type ChildProcess } from 'node:child_process';

/** What a program said and how it ended. `status` is null when it couldn't be started or was ended here. */
export interface ToolResult { status: number | null; stdout: string; stderr: string }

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
 */
export function askTool(bin: string, args: string[], timeoutMs: number): Promise<ToolResult> {
  return new Promise((resolve) => {
    const said = { stdout: '', stderr: '' };
    let p: ChildProcess;
    try {
      // (Nothing to read: PowerShell and wmic wait for the end of an input that stays open.)
      p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    } catch {
      resolve({ status: null, ...said });
      return;
    }
    const leave = () => end(p);
    // Closing the terminal ends everything in it (SIGHUP), but doesn't reach the program in its own group. With that one gone
    // the signal does what it would have done here, unless somebody else listens for it (another program that is being asked).
    const hangUp = () => {
      end(p);
      process.off('SIGHUP', hangUp);
      if (!process.listenerCount('SIGHUP')) process.kill(process.pid, 'SIGHUP');
    };
    const done = (status: number | null) => {
      clearTimeout(timer);
      process.off('exit', leave);
      process.off('SIGHUP', hangUp);
      resolve({ status, ...said });
    };
    const giveUp = () => {
      end(p);
      // Whatever still holds them open: nobody listens any more.
      p.stdout?.destroy();
      p.stderr?.destroy();
      done(null);
    };
    const timer = setTimeout(giveUp, timeoutMs);
    process.on('exit', leave);
    if (process.platform !== 'win32') process.on('SIGHUP', hangUp);
    for (const name of ['stdout', 'stderr'] as const) {
      p[name]?.setEncoding('utf8').on('data', (d: string) => {
        said[name] += d;
        if (said[name].length > MAX_SAID) giveUp();
      });
    }
    p.on('error', () => done(null));
    p.on('close', (code) => done(code));
  });
}
