// For the tests of how computers that help reach this server: a container that it seems to run in, a go-between on the way to it, and the computer's end of a
// line. Lines are gone when the next test begins.
import { after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import net, { type AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { addressOf, proves, serverSays, signed, workerSays, type newKeys, type Talk } from '../src/services/workers/proof.ts';
import { until } from './film-fake.ts';

/** Whether this server runs in a container, whatever the computer is that runs the tests. It doesn't when the next test begins. */
export const runsIn = { container: false };
delete process.env.KUBERNETES_SERVICE_HOST;
const { existsSync } = fs;
mock.method(fs, 'existsSync', (p: fs.PathLike) => (['/.dockerenv', '/run/.containerenv'].includes(String(p)) ? runsIn.container && p === '/.dockerenv' : existsSync(p)));
afterEach(() => {
  runsIn.container = false;
  delete process.env.KUBERNETES_SERVICE_HOST;
});

const servers: net.Server[] = [];
after(() => {
  for (const s of servers) s.close();
});
/**
 * A go-between on this computer to the server at `port`, with a port of its own. `header`: it adds this one to what the computer asks for. `holds`: of what the computer sends it
 * passes on so many pieces, the first being that request, and all the rest once it is told to go on (`goesOn`).
 */
export async function between(port: number, { header, holds = Infinity }: { header?: string; holds?: number } = {}): Promise<{ port: number; goesOn: () => void }> {
  const held = new Set<() => void>();
  const server = net.createServer((client) => {
    const line = net.connect(port, '127.0.0.1');
    let pieces = 0;
    const pass = (piece: Buffer) => {
      line.write(pieces === 0 && header ? piece.toString('latin1').replace('\r\n', `\r\n${header}\r\n`) : piece, 'latin1');
      if (++pieces < holds) return void client.once('data', pass);
      client.pause();
      held.add(() => client.pipe(line));
    };
    client.once('data', pass);
    line.pipe(client);
    for (const [one, other] of [[client, line], [line, client]]) one.on('error', () => {}).on('close', () => other.destroy());
  });
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    port: (server.address() as AddressInfo).port,
    goesOn: () => {
      for (const go of held) go();
      held.clear();
    },
  };
}
/** One that only passes everything on. `names`: it says for whom it stands. Answers its port. */
export const goBetween = async (port: number, names?: string): Promise<number> => (await between(port, { header: names && `X-Forwarded-For: ${names}` })).port;

/* --------------------------- the computer's end of a line --------------------------- */

const lines = new Set<WebSocket>();
afterEach(() => {
  for (const ws of lines) ws.terminate();
  lines.clear();
});
function dial(port: number, way: string, headers: Record<string, string>): WebSocket {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${way}`, { headers });
  lines.add(ws);
  return ws;
}

/** A line to the server at `port` that is open. It hears what the server says, and answers its questions whether it is still there. */
export async function lineTo(port: number, way: string, headers: Record<string, string> = {}) {
  const ws = dial(port, way, headers);
  const heard: any[] = [];
  const abouts: any[] = [];
  let end: [number, string] | null = null;
  ws.on('close', (code, why) => (end = [code, String(why)]));
  const line = {
    ws, heard,
    /** What it was told of itself and of this server (`about`), which can come at any time. */
    abouts,
    /** Its port here, and the server's address as it was reached. */
    own: 0, dialled: '',
    /** How often the server has asked whether it is still there. */
    pings: 0,
    /** It no longer answers that. */
    silent: false,
    say: (m: unknown) => ws.send(typeof m === 'string' ? m : JSON.stringify(m)),
    /** The code and the word that it was closed with, once it is. */
    closed: async () => {
      await until('the line to be closed', () => !!end);
      return end!;
    },
  };
  ws.on('message', (m) => {
    const said = JSON.parse(String(m));
    if (said.type === 'about') return void abouts.push(said);
    if (said.type !== 'ping') return void heard.push(said);
    line.pings++;
    if (!line.silent) line.say({ type: 'pong' });
  });
  const [{ socket }] = await once(ws, 'upgrade');
  Object.assign(line, { own: socket.localPort, dialled: addressOf(socket.remoteAddress, socket.remotePort) });
  if (ws.readyState !== WebSocket.OPEN) await once(ws, 'open');
  return line;
}

type Line = Awaited<ReturnType<typeof lineTo>>;
type Keys = ReturnType<typeof newKeys>;

/** The computer with these keys says who it is on its line to /workers/link, and hears what it is to the server (`state`), which has proved itself with that. */
export async function greets(line: Line, keys: Keys) {
  const mine = crypto.randomBytes(32);
  line.say({ type: 'link', v: 1, key: keys.publicKey, nonce: mine.toString('base64url') });
  await until('the server to say who it is', () => line.heard.length > 0);
  const [said] = line.heard.splice(0);
  const bytes = (text: string) => Buffer.from(text, 'base64url');
  const talk: Talk = { serverId: said.id, server: bytes(said.key), worker: bytes(keys.publicKey), workerNonce: mine, serverNonce: bytes(said.nonce), address: said.address };
  assert.ok(proves(serverSays(talk, said.state), talk.server, said.proof), 'the server has signed all that');
  return Object.assign(line, { said, talk, state: said.state as string });
}
/** Its hello after that. `signs`: what it signs instead of what is true; `key`: with whose key. `more`: what it says besides the usual, or without it. */
export function saysHello(g: Awaited<ReturnType<typeof greets>>, keys: Keys, startId: string, more: object = {}, signs: { startId?: string; key?: Keys } & Partial<Talk> = {}): void {
  const { startId: signedStart = startId, key = keys, ...talk } = signs;
  const proof = signed(workerSays({ ...g.talk, ...talk }, signedStart), key.privateKey);
  g.say({
    type: 'hello', proof, version: '1.0.69', host: 'garage', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: `http://${g.dialled}`, runs: [], startId, oneAddress: true, port: g.own, ...more,
  });
}

/** What the server answers instead of a line. null: it lets this one in. `retryAfter`: in how many seconds to try again, as it says in the header. */
export async function refusal(port: number, way: string, headers: Record<string, string> = {}): Promise<{ status: number; error: string; retryAfter: number | null } | null> {
  const ws = dial(port, way, headers);
  ws.on('error', () => {});
  const answer = await new Promise<IncomingMessage | null>((resolve) => ws.once('unexpected-response', (_request, r) => resolve(r)).once('open', () => resolve(null)));
  if (!answer) return null;
  let text = '';
  for await (const d of answer) text += d;
  const { 'retry-after': after } = answer.headers;
  return { status: answer.statusCode!, error: JSON.parse(text).error, retryAfter: after === undefined ? null : Number(after) };
}
