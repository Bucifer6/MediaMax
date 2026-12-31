/**
 * What the page of Vibe Worker asks of the program behind it (server/src/worker/page.ts).
 *
 * Everybody on that computer may look. To change something a tab needs a secret: the icon opens the page with a ticket behind the `#` of its address, and the
 * tab gets the secret for it. It outlives a reload and a restart of the program, but not the tab.
 */
import type { HwDetectReport } from '@mediamax/shared';
import type { PageAction, WorkerPage } from './workerPage';

const KEPT_AS = 'vibe.worker.tab';
/** The program is on this same computer: whoever takes longer isn't there. */
const ANSWER_MS = 5000;

// (A browser that is to store nothing throws here. Then the secret lasts until the page is loaded again.)
let secret: string | null = null;
try {
  secret = sessionStorage.getItem(KEPT_AS);
} catch { /* as above */ }
function keep(given: string) {
  secret = given;
  try {
    sessionStorage.setItem(KEPT_AS, given);
  } catch { /* as above */ }
}

/** The last question had no answer. */
let unanswered = false;

const ask = (what: string, { withSecret = false, body }: { withSecret?: boolean; body?: object } = {}) => fetch(`/local/${what}`, {
  signal: AbortSignal.timeout(ANSWER_MS),
  headers: withSecret && secret ? { 'x-vibe-tab': secret } : {},
  ...(body && { method: 'POST', body: JSON.stringify(body) }),
});

async function look(withSecret: boolean): Promise<WorkerPage> {
  const page = (await (await ask('state', { withSecret })).json()) as WorkerPage;
  if (!page.startId) throw new Error('This is not Vibe Worker.');
  return page;
}

/**
 * What there is to show now. While the program is away another one can take its port, and must not be given the secret: so after a question without an answer the
 * next one goes without it, until Vibe Worker answers.
 */
export async function state(): Promise<WorkerPage> {
  try {
    if (unanswered) await look(false);
    const page = await look(true);
    unanswered = false;
    return page;
  } catch (e) {
    unanswered = true;
    throw e;
  }
}

/** (After a question without an answer it asks for the state first, as above.) */
async function answered(what: string, more: { withSecret?: boolean; body?: object }): Promise<Response> {
  if (unanswered) await state();
  const answer = await ask(what, more).catch((e: unknown) => {
    unanswered = true;
    throw e;
  });
  if (!answer.ok) throw new Error(`${what}: ${answer.status}`);
  return answer;
}

/** Resolved when it has begun: what comes of it is in the state. */
export async function act(what: PageAction, body: object = {}): Promise<void> {
  await answered(`do/${what}`, { withSecret: true, body });
}

/** Everybody on this computer may do that. */
export async function pause(on: boolean): Promise<void> {
  await answered('pause', { body: { on } });
}

/** All that the hardware test has found. */
export const report = async (): Promise<HwDetectReport | null> => (await answered('report', { withSecret: true })).json() as Promise<HwDetectReport | null>;

/** Takes the ticket out of the address, for the secret. One that isn't taken any more, as after a reload, changes nothing. */
export async function open(): Promise<void> {
  const ticket = /^#ticket=(.+)$/.exec(location.hash)?.[1];
  if (!ticket) return;
  const answer = await ask('open', { body: { ticket } });
  if (answer.ok) keep(((await answer.json()) as { secret: string }).secret);
  history.replaceState(null, '', location.pathname);
}
