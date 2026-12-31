// The computer's side of Vibe Worker for the tests, in a process of its own with its own folder, as on another computer: it asks a server to join, is told what a
// person would be told, and then helps that server as the app does, with fake converters. And servers that say what a test wants. For worker-app-line.test.ts and
// worker-between.test.ts.
import { after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { serverSays, signed, type newKeys } from '../src/services/workers/proof.ts';
import { FAKE, removeAll, until } from './film-fake.ts';
import { upToDate } from './worker-program.ts';
type Joining = import('../src/worker/joining.ts').Joining;
type JoiningLimits = (typeof import('../src/worker/joining.ts'))['joiningLimits'];
type PairedServer = import('../src/worker/identity.ts').PairedServer;
type AskedServer = import('../src/worker/identity.ts').AskedServer;
type ServerAddress = import('../src/worker/main.ts').ServerAddress;
type LinkNow = import('../src/worker/main.ts').LinkNow;
type WorkerTiming = (typeof import('../src/worker/main.ts'))['workerTiming'];
type LinkTiming = (typeof import('../src/worker/link.ts'))['linkTiming'];

const COMPUTER = `
  const real = Date.now;
  let ahead = 0;
  Date.now = () => real() + ahead;
  // The names of the home network, which has none here. One of them has a public address as well.
  const { default: dns } = await import('node:dns');
  const { lookup } = dns;
  const names = { nas: ['127.0.0.1'], both: ['2001:db8::20', '192.168.1.20'] };
  dns.lookup = (name, o, found) => {
    if (!(name in names)) return lookup(name, o, found);
    const all = names[name].map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
    process.nextTick(() => (o.all ? found(null, all) : found(null, all[0].address, all[0].family)));
  };
  // Its lines go to a server on this computer, wherever their name leads (it says where), and out from one of its own addresses, if it is told which.
  const { default: net } = await import('node:net');
  const { connect } = net;
  let from;
  // While this is a list, the program hears nothing of the end of a line: that waits here.
  let ends = null;
  const heldUp = (line) => {
    const { emit } = line;
    line.emit = (...what) => {
      if (!ends || !['end', 'close', 'error'].includes(what[0])) return emit.apply(line, what);
      return !!ends.push(() => emit.apply(line, what));
    };
    return line;
  };
  net.connect = (o) => {
    if (!o.headers?.['Sec-WebSocket-Key']) return connect(o);
    const finds = o.lookup && ((name, how, found) => o.lookup(name, how, (e, its, family) => {
      if (e) return found(e, its);
      const all = Array.isArray(its) ? its : [{ address: its, family }];
      process.send({ dials: all.map(({ address }) => address) });
      if (how.all) found(null, [{ address: '127.0.0.1', family: 4 }]);
      else found(null, '127.0.0.1', 4);
    }));
    return heldUp(connect({ ...o, ...(from && { localAddress: from }), ...(finds && { lookup: finds }) }));
  };
  // It tells of all that it asks for, a line too, and whether it knew then that it had none.
  const { default: http } = await import('node:http');
  const { request } = http;
  http.request = (to, ...more) => {
    process.send({ asks: { url: to.pathname ?? to.path, knows: !!own && own.link.state !== 'connected' } });
    return request(to, ...more);
  };
  const { db } = await import('./src/db.ts');
  const { askedServer, forgetAsked, identity, keepServer, noteAsked, pairedServer, renewIdentity } = await import('./src/worker/identity.ts');
  const { join, joiningLimits } = await import('./src/worker/joining.ts');
  const usual = { ...joiningLimits };
  // (As the app does it at its start.)
  const before = askedServer({ over: true });
  if (before?.keys) renewIdentity(before.keys);
  const stored = () => ({ now: Date.now(), key: identity().publicKey, paired: pairedServer(), asked: askedServer() });
  let pairing;

  /** It helps the server that is stored, as the app does: that program, and what tells it where its server is. (It searches nowhere.) */
  let own;
  let follower;
  const says = () => own && process.send({ link: own.link, line: own.line });
  const begins = async ({ report, cards, converter, fake, timing, again }) => {
    const { spawn } = await import('node:child_process');
    const { converterSpawn, setDetectReport } = await import('./src/services/transcoder.ts');
    const { hardwareTest } = await import('./src/services/hwdetect.ts');
    const { startWorker, workerTiming } = await import('./src/worker/main.ts');
    const { followServer } = await import('./src/worker/follow.ts');
    const { linkTiming, provenWay } = await import('./src/worker/link.ts');
    converterSpawn.run = (_file, args, options) => spawn(process.execPath, [converter, ...args], { ...options, env: { ...process.env, ...fake } });
    setDetectReport(report);
    hardwareTest.cards = async () => structuredClone(cards);
    Object.assign(workerTiming, timing);
    Object.assign(linkTiming, again);
    follower = followServer({ paired: pairedServer, keep: (at) => keepServer({ ...pairedServer(), at }), program: () => own, search: () => ({ found: () => [], stop: () => {} }) });
    own = await startWorker({ server: follower.server, way: provenWay(pairedServer), tried: follower.tried, changed: says });
    says();
  };
  const leaves = async () => {
    await (await import('./src/worker/link.ts')).leaveForGood(own);
    follower.close();
  };

  process.on('message', async ({ join: o, stop, sleptMs = 0, keeps, notes, forgets, renews, limits, fullDisk, comesFrom, holdsEnds, helps, tryNow, leaves: forGood, tell }) => {
    ahead += sleptMs;
    if (limits) Object.assign(joiningLimits, usual, limits);
    if (fullDisk === false) db.exec('DROP TRIGGER IF EXISTS disk_full');
    if (fullDisk) db.exec("CREATE TRIGGER disk_full BEFORE INSERT ON settings WHEN NEW.key = 'workerServer' BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END");
    try {
      if (keeps !== undefined) keepServer(keeps);
    } catch (e) {
      console.log(e.message);
    }
    if (notes) noteAsked(notes);
    if (forgets) forgetAsked();
    if (renews) renewIdentity();
    if (comesFrom) from = comesFrom;
    if (holdsEnds) ends ??= [];
    else if (holdsEnds === false && ends) {
      const all = ends;
      ends = null;
      for (const goesOn of all) goesOn();
    }
    if (o) pairing = join(o, (said) => process.send({ said, stored: stored() }));
    if (stop) {
      pairing?.stop();
      follower?.close();
      void own?.stop();
    }
    if (helps) await begins(helps);
    if (tryNow) own.tryNow();
    if (forGood) await leaves();
    if (tell) process.send({ stored: stored() });
  });
  process.on('disconnect', () => process.exit());
  process.send({ stored: stored() });
`;

/** `now`: its clock. */
export interface Stored { now: number; key: string; paired: PairedServer | null; asked: AskedServer | null }
/** `comesFrom`: the address that its lines go out from. `holdsEnds`: as long as that is so, the program hears nothing of the end of a line. `helps`: it begins to help its server. `leaves`: it leaves it for good. */
export interface Told {
  join?: { at: ServerAddress; name: string; serverId?: string }; stop?: true; sleptMs?: number; keeps?: PairedServer | null; notes?: AskedServer; forgets?: true; renews?: true; limits?: Partial<JoiningLimits>;
  fullDisk?: boolean; comesFrom?: string; holdsEnds?: boolean; helps?: object; tryNow?: true; leaves?: true; tell?: true;
}

const folders = new Set<string>();
const programs = new Set<{ end: () => Promise<unknown> }>();
after(async () => {
  for (const { end } of programs) await end();
  for (const folder of folders) await removeAll(folder);
});
/** Those that are there. */
export const computers = new Set<{ tell: (word: Told) => void }>();

/** A folder for the program on a computer that is to help. */
export const newFolder = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mm-worker-joins-'));

/** The program on a computer that is to help. `folder`: that of a program before it, as after a restart. */
export async function computer(folder = newFolder()) {
  folders.add(folder);
  const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '-e', COMPUTER], {
    cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env: { ...process.env, MEDIAMAX_DATA: folder, VIBE_CONVERSION_TEST: 'no-speed' },
  });
  let log = '';
  p.stdout!.on('data', (d) => (log += d));
  p.stderr!.on('data', (d) => (log += d));
  const over = once(p, 'exit');
  /** What a person was told, and what was stored then. */
  const said: (Joining & { stored: Stored })[] = [];
  const answers: Stored[] = [];
  /** How its line to its server was, one after the other, each once. */
  const links: LinkNow[] = [];
  /** Where its lines were to go: what the server's name leads to. */
  const dials: string[] = [];
  /** All that it has asked its server for, a line too, and whether it knew then that it had none. */
  const asked: { url: string; knows: boolean }[] = [];
  let line: { down: number | null; up: number | null } | null = null;
  p.on('message', (m: { said?: Joining; stored: Stored; link?: LinkNow; line?: typeof line; dials?: string[]; asks?: (typeof asked)[number] }) => {
    if (m.link) {
      if (JSON.stringify(links.at(-1)) !== JSON.stringify(m.link)) links.push(m.link);
      line = m.line!;
    } else if (m.dials) dials.push(...m.dials);
    else if (m.asks) asked.push(m.asks);
    else if (m.said) said.push({ ...m.said, stored: m.stored });
    else answers.push(m.stored);
  });
  const tell = (word: Told) => void (p.connected && p.send(word));
  const answer = async () => {
    await until('the program to answer', () => {
      if (p.exitCode !== null) assert.fail(`It has ended: ${log}`);
      return answers.length > 0;
    }, 30_000);
    return answers.shift()!;
  };
  const pc = {
    folder, said, tell, links, dials, asked,
    /** What the last test of its line has shown. */
    line: () => line,
    /** What is stored there now, once it has done what it is told. */
    stored: (word: Told = {}) => {
      tell({ ...word, tell: true });
      return answer();
    },
    /** Somebody presses, and nothing was said before that. */
    asks: (to: ServerAddress, more: { serverId?: string } = {}) => {
      said.length = 0;
      pc.asksAgain(to, more);
    },
    /** The same, and what was said before is still there. */
    asksAgain: (to: ServerAddress, more: { serverId?: string } = {}) => tell({ join: { at: to, name: 'Garage PC', ...more } }),
    /** What was said last, once it is this. */
    hears: async <S extends Joining['state']>(state: S) => {
      await until(`it to say ${state}`, () => said.at(-1)?.state === state).catch((e: Error) => assert.fail(`${e.message}. It has said ${JSON.stringify(said)}\n${log}`));
      return said.at(-1) as Joining & { state: S; stored: Stored };
    },
    states: () => said.map(({ state }) => state),
    /**
     * It begins to help the server that is stored there. `fake`: how its converters behave (fake-converter.mjs); `timing`: its limits (workerTiming); `again`: when it
     * comes again after a refusal (linkTiming).
     */
    helps: async ({ fake = {}, timing = {}, again = {} }: { fake?: Record<string, string>; timing?: Partial<WorkerTiming>; again?: Partial<LinkTiming> } = {}) => {
      links.length = 0;
      return pc.stored({ helps: { ...upToDate(), converter: FAKE, fake: { FAKE_PART_MS: '200', ...fake }, timing, again } });
    },
    /** Its line, once it is like this. `why`: and refused for this. */
    is: async (state: LinkNow['state'], why?: string, ms = 20_000) => {
      const now = () => links.at(-1) as { state: string; why?: string; says?: string } | undefined;
      await until(`its line to be ${why ?? state}`, () => now()?.state === state && now()?.why === why, ms).catch((e: Error) => assert.fail(`${e.message}. It was ${JSON.stringify(links)}\n${log}`));
      return now()!;
    },
    log: () => log,
    /** It is ended hard, at once. */
    end: () => {
      computers.delete(pc);
      p.kill('SIGKILL');
      return over;
    },
  };
  computers.add(pc);
  programs.add(pc);
  await answer();
  return pc;
}
export type Computer = Awaited<ReturnType<typeof computer>>;

/** A server at an address of its own that answers a request like this, and a line like this. `on`: at this port. */
export async function pretends(t: TestContext, answers: http.RequestListener, line?: (ws: WebSocket, says: (m: object) => void) => void, on = 0): Promise<number> {
  const server = http.createServer(answers);
  const wss = new WebSocketServer(line ? { server } : { noServer: true });
  wss.on('connection', (ws) => line!(ws.on('error', () => {}), (m) => ws.send(JSON.stringify(m))));
  server.listen(on, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    for (const ws of wss.clients) ws.terminate();
    server.close();
    server.closeAllConnections();
  });
  return (server.address() as AddressInfo).port;
}
export const json = (res: http.ServerResponse, status: number, body: object) => void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));

const bytes = (text: string) => Buffer.from(text, 'base64url');
/**
 * What a server with this id and these keys says to a computer that has said who it is (`link`). `address`: at which it says that it was reached; `state`: what the computer is to
 * it. `signs`: whose private key it has, if not its own.
 */
export function saysWhoItIs(link: { key: string; nonce: string }, { id, keys, address, state = 'known', signs = keys }: { id: string; keys: ReturnType<typeof newKeys>; address: string; state?: 'known' | 'unknown' | 'removed'; signs?: ReturnType<typeof newKeys> }) {
  const nonce = crypto.randomBytes(32);
  const talk = { serverId: id, server: bytes(keys.publicKey), worker: bytes(link.key), workerNonce: bytes(link.nonce), serverNonce: nonce, address };
  return { type: 'server', v: 1, id, key: keys.publicKey, nonce: nonce.toString('base64url'), address, state, proof: signed(serverSays(talk, state), signs.privateKey) };
}
