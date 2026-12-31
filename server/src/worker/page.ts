/**
 * The page of Vibe Worker, on the computer that helps: its files, what it shows, and what it can ask of the program. A small server of its own with nothing of the
 * server's API, on 127.0.0.1 only.
 *
 * Two others can reach it as well. Another website in that computer's browser: so it answers under its own address only, takes nothing that comes from another one,
 * and can't be shown inside another page. And another person on that computer: everybody may see the state and pause, and for everything else the page needs the
 * secret of its tab (pageKeys.ts).
 */
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import path from 'node:path';
import type { HwDetectReport } from '@mediamax/shared';
import { logger } from '../util/log.js';
import { isObject } from '../util/misc.js';
import { helloProof, isSecret, makeSecret, ticketNonce } from './pageKeys.js';
import type { PageAction, WorkerPage } from './workerPage.js';

const log = logger('worker');

const HOST = '127.0.0.1';
const FIRST_PORT = 8485;
/** How long somebody at a port has to take a connection from this same computer. */
const ANSWER_MS = 1000;
const MAX_BODY = 16 * 1024;

const HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'cache-control': 'no-store',
};
/** What is answered to a request that can't be read, by Node's word for why. Any other: 400. */
const UNREADABLE: Record<string, number> = { HPE_HEADER_OVERFLOW: 431, HPE_CHUNK_EXTENSIONS_OVERFLOW: 413, ERR_HTTP_REQUEST_TIMEOUT: 408 };
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png',
};
const ACTIONS: Record<PageAction, true> = {
  name: true, search: true, address: true, connect: true, goOn: true, stop: true, askAgain: true, test: true, onlyWhenUnused: true, continue: true, mode: true, forget: true,
};
const isAction = (what: string): what is PageAction => Object.hasOwn(ACTIONS, what);

export interface PageDeps {
  /** The folder of the page. */
  files: string;
  key: Buffer;
  /** Another one at each start of the program. */
  startId: string;
  state(access: 'view' | 'full'): WorkerPage;
  /**
   * What it does by and by isn't waited for: the state tells of it. While that runs, the same press again doesn't get here, unless another action was begun in between.
   * What is over at once (nothing is returned) does get here a second time, by a double click or from another tab. So `act` has to see to it that this does no harm:
   * `continue`, which moves on by one, says in its body at which step it was pressed (`step`, a `PageStep`), and counts only there.
   */
  act(what: PageAction, body: Record<string, unknown>): Promise<void> | void;
  pause(on: boolean): void;
  report(): HwDetectReport | null;
  /** The icon of a session says how the computer is used, and hears what it has to show. */
  session?(body: unknown): unknown;
  /** The icon says which graphics cards work in its session. */
  cards?(body: unknown): void;
  /** Where it begins to look for a port. */
  firstPort?: number;
}

/** What is answered instead of what was asked for. */
class Refusal extends Error {
  constructor(readonly status: number) {
    super(`refused: ${status}`);
  }
}

/** Every file of the page by its address. Whatever is asked for is looked up in here and never on the disk. */
function filesIn(folder: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const entry of fs.readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    found.set(`/${path.relative(folder, file).split(path.sep).join('/')}`, file);
  }
  return found;
}

async function bodyOf(req: http.IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = [];
  let bytes = 0;
  try {
    for await (const part of req.iterator({ destroyOnReturn: false })) {
      parts.push(part);
      if ((bytes += part.length) > MAX_BODY) break;
    }
    if (bytes <= MAX_BODY) return JSON.parse(Buffer.concat(parts).toString() || '{}');
  } catch {
    throw new Refusal(400);
  }
  req.resume(); // (Read to its end all the same: the browser asks for the next thing on this line.)
  throw new Refusal(413);
}
async function objectOf(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const body = await bodyOf(req);
  if (!isObject(body)) throw new Refusal(400);
  return body as Record<string, unknown>;
}

/**
 * Whether somebody takes a connection at this port. On Windows a program can have a port for every address while another one gets the same port for 127.0.0.1, and
 * neither hears of it.
 */
function isTaken(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const line = net.connect({ port, host: HOST, timeout: ANSWER_MS });
    const is = (taken: boolean) => () => {
      line.destroy();
      resolve(taken);
    };
    line.once('connect', is(true)).once('timeout', is(false)).on('error', is(false));
  });
}
/** EACCES: Windows keeps whole ranges of ports for itself. */
const isPassedOver = (e: unknown) => ['EADDRINUSE', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '');

/** Lets it listen at the first port that is free. */
async function listen(server: http.Server, first: number): Promise<number> {
  for (let port = first; ; port++) {
    if (await isTaken(port)) continue;
    try {
      await once(server.listen(port, HOST), 'listening');
      return (server.address() as AddressInfo).port;
    } catch (e) {
      if (!isPassedOver(e)) throw e;
    }
  }
}

/** `askedAgoMs`: since somebody has last looked at the state, so whether the page is open. Infinity: nobody has. */
export async function startPage(d: PageDeps): Promise<{ port: number; askedAgoMs(): number; close(): Promise<void> }> {
  const files = filesIn(d.files);
  // (A request without `Host` is refused here as any other, instead of by Node, which would leave out the headers.)
  const server = http.createServer({ requireHostHeader: false });
  const port = await listen(server, d.firstPort ?? FIRST_PORT);
  const origin = `http://${HOST}:${port}`;
  let askedAt = -Infinity;

  /** Each is taken once. They are kept for as long as the program runs: there are few, and the clock can be set back. */
  const usedTickets = new Set<string>();
  const takeTicket = (ticket: unknown) => {
    const nonce = ticketNonce(d.key, { startId: d.startId, port }, ticket);
    if (nonce === null || usedTickets.has(nonce)) throw new Refusal(403);
    usedTickets.add(nonce);
  };
  const isFull = (req: http.IncomingMessage) => isSecret(d.key, port, req.headers['x-vibe-tab']);
  const needFull = (req: http.IncomingMessage) => {
    if (!isFull(req)) throw new Refusal(403);
  };

  /**
   * The action that was begun last, until it is over: pressed twice, or in two tabs, it is the same press. Only the last one of all: whoever connects, stops and
   * connects again means it.
   */
  let last: { what: PageAction; body: string } | null = null;
  function begin(what: PageAction, body: Record<string, unknown>) {
    const mine = { what, body: JSON.stringify(body) };
    if (last?.what === what && last.body === mine.body) return;
    last = null;
    const work = d.act(what, body);
    if (!work) return;
    last = mine;
    void work.catch((e: Error) => log.warn(`"${what}" on the page failed: ${e.message}`)).finally(() => {
      if (last === mine) last = null;
    });
  }

  /** What is answered to a request under /local/, as JSON. undefined: nothing but that it is done. */
  async function local(req: http.IncomingMessage, at: string, query: string): Promise<unknown> {
    const { origin: from, 'sec-fetch-site': site, 'x-vibe-worker': icon } = req.headers;
    if (site !== undefined && site !== 'same-origin' && site !== 'none') throw new Refusal(403);
    // (A browser says where such a request comes from. Another program doesn't, so the icon says who it is.)
    if (req.method !== 'GET' && !(from === origin || (from === undefined && icon !== undefined))) throw new Refusal(403);
    switch (`${req.method} ${at}`) {
      case 'GET /local/hello': {
        const challenge = new URLSearchParams(query).get('c');
        if (!challenge) throw new Refusal(400);
        return { proof: helloProof(d.key, port, challenge) };
      }
      case 'GET /local/state': {
        askedAt = performance.now();
        return isFull(req) ? d.state('full') : { ...d.state('view'), access: 'view', full: null } satisfies WorkerPage;
      }
      case 'GET /local/report':
        needFull(req);
        return d.report();
      case 'POST /local/open':
        takeTicket((await objectOf(req)).ticket);
        return { secret: makeSecret(d.key, port) };
      case 'POST /local/pause': {
        const { on } = await objectOf(req);
        if (typeof on !== 'boolean') throw new Refusal(400);
        return d.pause(on);
      }
      case 'POST /local/session':
        if (!d.session) break;
        return d.session(await bodyOf(req));
      case 'POST /local/cards':
        takeTicket(req.headers['x-vibe-ticket']);
        if (!d.cards) break;
        return d.cards(await bodyOf(req));
    }
    const what = /^\/local\/do\/(.*)$/.exec(at)?.[1];
    if (req.method !== 'POST' || what === undefined) throw new Refusal(404);
    needFull(req);
    if (!isAction(what)) throw new Refusal(404);
    begin(what, await objectOf(req));
  }

  async function answer(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const [, at, query] = /^([^?]*)\??(.*)$/.exec(req.url ?? '')!;
    if (req.headers.host !== `${HOST}:${port}`) {
      // People type that name.
      if (req.headers.host !== `localhost:${port}` || req.method !== 'GET' || at !== '/') throw new Refusal(403);
      res.writeHead(302, { location: `${origin}/` }).end();
      return;
    }
    if (at!.startsWith('/local/')) {
      const said = JSON.stringify(await local(req, at!, query!)) as string | undefined;
      if (said === undefined) res.writeHead(204).end();
      else res.writeHead(200, { 'content-type': 'application/json' }).end(said);
      return;
    }
    const file = req.method === 'GET' ? files.get(at === '/' ? '/index.html' : at!) : undefined;
    if (!file) throw new Refusal(404);
    const content = await fs.promises.readFile(file);
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(content);
  }

  const onRequest = (req: http.IncomingMessage, res: http.ServerResponse) => {
    for (const [name, value] of Object.entries(HEADERS)) res.setHeader(name, value);
    answer(req, res).catch((e: Error) => {
      if (!(e instanceof Refusal)) log.warn(`The page couldn't be answered: ${e.message}`);
      res.writeHead(e instanceof Refusal ? e.status : 500).end();
    });
  };
  server.on('request', onRequest);
  // (Node would answer these two by itself, without the headers. The first: a request with an `Expect` that it doesn't know.)
  server.on('checkExpectation', onRequest);
  server.on('clientError', (e: NodeJS.ErrnoException, line) => {
    if (!line.writable) return; // (It is closed, or about to be.)
    const status = UNREADABLE[e.code ?? ''] ?? 400;
    const head = Object.entries({ ...HEADERS, connection: 'close' }).map(([name, value]) => `${name}: ${value}\r\n`).join('');
    line.end(`HTTP/1.1 ${status} ${http.STATUS_CODES[status]}\r\n${head}\r\n`, () => line.destroy());
  });
  // A connection that it couldn't take is no reason to end the program with all its films.
  server.on('error', (e) => log.warn(`The page couldn't take a connection: ${e.message}`));

  return {
    port,
    askedAgoMs: () => performance.now() - askedAt,
    close: () => new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  };
}
