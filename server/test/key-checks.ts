// For tests that look at how passwords and PINs are checked (util/scryptThreads.ts).
import { keyThreads } from '../src/util/scryptThreads.ts';

/**
 * Counts from now on, until `end`. `checked`: what was given, in the order in which it is checked. `hold`: the next one that is given like this isn't checked
 * before `letGo`, so that something can change meanwhile.
 */
export async function keyChecks() {
  const { start } = keyThreads;
  const held: (() => void)[] = [];
  const counted = {
    count: 0, checked: [] as string[], hold: null as string | null, end,
    letGo() {
      counted.hold = null;
      for (const go of held.splice(0)) go();
    },
  };
  keyThreads.start = () => {
    const thread = start();
    const post = thread.postMessage.bind(thread);
    thread.postMessage = (m: { secret: string }) => {
      counted.count++;
      counted.checked.push(m.secret);
      if (m.secret === counted.hold) {
        counted.hold = null;
        held.push(() => post(m));
      } else post(m);
    };
    return thread;
  };
  await keyThreads.end();
  async function end() {
    keyThreads.start = start;
    await keyThreads.end();
  }
  return counted;
}
