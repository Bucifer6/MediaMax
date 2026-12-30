// For tests that count how often a password or PIN is checked (util/scryptThreads.ts).
import { keyThreads } from '../src/util/scryptThreads.ts';

/** Counts from now on, until `end`. `checked`: what was given, in the order in which it is checked. */
export async function keyChecks() {
  const { start } = keyThreads;
  const counted = { count: 0, checked: [] as string[], end };
  keyThreads.start = () => {
    const thread = start();
    const post = thread.postMessage.bind(thread);
    thread.postMessage = (m: { secret: string }) => {
      counted.count++;
      counted.checked.push(m.secret);
      post(m);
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
