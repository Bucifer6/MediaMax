/**
 * What worker-whole-way.mjs waits with, and what it says when the wrong one converts a film. Apart from the script, so that it can be tried without a Windows
 * (server/test/script-whole-way.test.ts).
 */
import { sleep } from '../screenshots/lib/server.mjs';
import { halt, round, until } from './programs.mjs';

/** As `until`, for what takes a program or a server to look. One that fails to look is asked again: only when nothing comes in time it is told how the last look failed. */
export async function comes(test, seconds, what) {
  let failed = null;
  try {
    return await until(async () => {
      try {
        const it = await test();
        failed = null;
        if (it) return it;
      } catch (e) {
        failed = e;
      }
      await sleep(300);
      return null;
    }, seconds, what);
  } catch (e) {
    if (e === halt.why || !failed) throw e;
    throw new Error(`${e.message}. The last look failed: ${failed.message}`);
  }
}

/**
 * By what it was decided who converts a film, in words: how fast each one is, by its test, and where the last films went. It is given what the server says of that in
 * its diagnostics (conversions.json).
 */
export function whoCouldHave({ server, computers, lastChoices }) {
  const fast = ({ devices }) => devices.filter(({ works }) => works)
    .map(({ name, speed }) => `${name}: ${speed?.fullHd ? `${round(speed.fullHd.times, 2)} times as fast as a Full HD film plays` : 'not measured, so it counts by its threads'}`).join(', ') || 'nothing that works';
  const helpers = computers.map((c) => `${c.name} (${c.state}${c.takesNew ? '' : ', takes no films'}${c.onlyWhenBusy ? `, only when nobody else does it well: ${c.onlyWhenBusy}` : ''}) has ${fast(c)}, and other programs leave ${Math.round(c.free * 100)} % of its processor`);
  const went = lastChoices.slice(-5).map(({ to, toSpare, why }) => `${to}${toSpare === null ? '' : `, ${round(toSpare, 2)} to spare`} (${why})`);
  return `${helpers.join('. ') || 'There is no computer that helps'}. The server has ${fast(server)}. The last films went to: ${went.join('; ') || 'nobody'}`;
}
