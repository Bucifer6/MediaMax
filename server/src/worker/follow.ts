/**
 * A paired worker finds its server again when that has got another address: it looks for it on the home network (search.ts), and tries what it finds, or what somebody
 * types, by turns with the address that it knows. Which one is right only the server's proof shows, so an address is stored when the worker is let in there, and
 * nothing before that.
 */
import type { ServerAddress, WorkerProgram } from './main.js';
import { searchServers, type ServerSearch } from './search.js';

/** lostMs: how long it is without its server before it searches. aloneMs: how long an address is left alone where it was refused. (Tests shorten them.) */
export const followTiming = { lostMs: 30_000, aloneMs: 300_000 };

/** `server` and `tried` are what startWorker wants. */
export interface Follower {
  /** Where the next try goes. Each call is a turn of that address, so only startWorker may ask, once for each try: whoever only wants to show the address would have it passed over. */
  server(): ServerAddress;
  /** Somebody has typed this address of the server: it is tried at once. null: what was typed counts no more. */
  typed(at: ServerAddress | null): void;
  tried(at: ServerAddress, how: 'in' | 'refused' | 'unreachable'): void;
  close(): void;
}

/** `paired`: the server's id and the address that is stored; `keep` stores another one. `program`: asked only once a try has ended, or an address was typed. */
export function followServer({ paired, keep, program, search = searchServers }: {
  paired: () => { id: string; at: ServerAddress } | null; keep: (at: ServerAddress) => void; program: () => Pick<WorkerProgram, 'lostMs' | 'tryNow'>; search?: typeof searchServers;
}): Follower {
  let last = paired();
  /** (It can be forgotten while the program is still being stopped.) */
  const its = () => {
    last = paired() ?? last;
    if (!last) throw new Error('There is no server to follow');
    return last;
  };
  let typedAt: ServerAddress | null = null;
  let searching: ServerSearch | null = null;
  let begins: NodeJS.Timeout | undefined;
  let closed = false;
  /** Where it was refused, for as long as that address is left alone. */
  const alone = new Map<string, NodeJS.Timeout>();
  /** When each address had its last turn: the higher, the later. */
  const turns = new Map<string, number>();
  let turn = 0;
  /** The new addresses at which the server was found when the search last had news. */
  let seen = new Set<string>();

  const letTry = (url: string) => {
    clearTimeout(alone.get(url));
    alone.delete(url);
  };
  // ('this-pc': only the server's own word says whether it lets this computer help.)
  const foundAt = (): ServerAddress[] => (searching?.found() ?? []).filter(({ state, url }) => (state === 'ready' || state === 'this-pc') && url !== its().at.url).map(({ url }) => ({ url, found: true }));

  const server = () => {
    const { at } = its();
    // (What was typed stands for a stored address that is the same: somebody may have agreed to it since.)
    const all = [...(typedAt ? [typedAt] : []), ...(typedAt?.url === at.url ? [] : [at]), ...foundAt().filter(({ url }) => url !== typedAt?.url)];
    const free = all.filter(({ url }) => !alone.has(url));
    const turnOf = ({ url }: ServerAddress) => turns.get(url) ?? 0;
    const next = free.length ? free.reduce((a, b) => (turnOf(b) < turnOf(a) ? b : a)) : at;
    turns.set(next.url, ++turn);
    return next;
  };

  const lookAtFound = () => {
    const now = foundAt().map(({ url }) => url);
    const isNews = now.some((url) => !seen.has(url) && !alone.has(url));
    seen = new Set(now);
    if (isNews) program().tryNow();
  };
  const begin = () => {
    // (Who has chosen https isn't led to a plain address.)
    if (!searching && !/^https:/i.test(its().at.url)) searching = search({ how: 'paired', serverId: its().id, onChange: lookAtFound });
  };
  const endSearch = () => {
    clearTimeout(begins);
    searching?.stop();
    searching = null;
    seen.clear();
  };

  return {
    server,
    typed: (at) => {
      typedAt = at;
      if (!at) return;
      letTry(at.url);
      turns.set(at.url, -1);
      program().tryNow();
    },
    tried: (at, how) => {
      if (closed) return;
      if (how === 'in') {
        const { at: stored } = its();
        if (at.url !== stored.url || at.found !== stored.found || at.agreed !== stored.agreed) keep(at);
        typedAt = null;
        letTry(at.url);
        return endSearch();
      }
      if (how === 'refused') {
        letTry(at.url);
        alone.set(at.url, setTimeout(letTry, followTiming.aloneMs, at.url).unref());
      }
      clearTimeout(begins);
      begins = setTimeout(begin, Math.max(0, followTiming.lostMs - (program().lostMs ?? 0))).unref();
    },
    close: () => {
      closed = true;
      endSearch();
      for (const url of [...alone.keys()]) letTry(url);
    },
  };
}
