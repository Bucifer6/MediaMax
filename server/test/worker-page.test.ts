// The page of Vibe Worker on that PC (worker/page.ts, worker/pageKeys.ts): who gets what of it. Every request is made here byte by byte, as another program or
// another website's page on that PC could send it.
import { after, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { HwDetectReport } from '@mediamax/shared';
import type { PageStep, WorkerPage } from '../src/worker/workerPage.ts';
import { removeAll, sleep, until } from './film-fake.ts';

const { startPage } = await import('../src/worker/page.ts');
const { helloProof, makeTicket } = await import('../src/worker/pageKeys.ts');
type PageDeps = Parameters<typeof startPage>[0];

const KEY = Buffer.alloc(32, 1);
const [MINUTE, HOUR] = [60_000, 3_600_000];

/* ------------------------------ the page's folder ------------------------------ */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vibe-page-'));
after(() => removeAll(dir));
const files = path.join(dir, 'page');
fs.mkdirSync(path.join(files, 'assets'), { recursive: true });
fs.writeFileSync(path.join(files, 'index.html'), '<!doctype html><title>Vibe Worker</title>');
fs.writeFileSync(path.join(files, 'assets', 'app.js'), 'export {};');
fs.writeFileSync(path.join(files, 'assets', 'app.css'), 'body{}');
fs.writeFileSync(path.join(files, 'assets', 'font.woff2'), 'font');
fs.writeFileSync(path.join(dir, 'secret.txt'), 'not for the page');

/* --------------------------- the program behind the page --------------------------- */

const REPORT = { ranAt: 'today' } as unknown as HwDetectReport;
/** What only somebody with the secret may see is in here whoever asks: the page's server has to keep it back by itself. */
const pageAt = (step: PageStep, access: 'view' | 'full'): WorkerPage => ({
  version: '1.0.0', startId: 'start1', access, step, name: 'Garage PC', serverName: 'Vibe at home', status: null,
  full: {
    mode: 'background', server: null, onlyWhenUnused: true, sleepsAfterMin: 30, search: null, typed: null, confirm: null,
    pairing: { code: '482913', ended: null, againInMs: null }, hardware: null,
  },
});

/** What the page has asked of the program, in order. */
type Asked = [what: string, body?: unknown][];
async function page(t: TestContext, more: Partial<PageDeps> = {}) {
  const asked: Asked = [];
  const running = await startPage({
    files, key: KEY, startId: 'start1', firstPort: 0,
    state: (access) => pageAt('approval', access),
    act: (what, body) => void asked.push([what, body]),
    pause: (on) => void asked.push(['pause', on]),
    report: () => REPORT,
    session: (body) => {
      asked.push(['session', body]);
      return { films: 2 };
    },
    cards: (body) => void asked.push(['cards', body]),
    ...more,
  });
  t.after(() => running.close());
  const { port } = running;
  return { ...running, asked, origin: `http://127.0.0.1:${port}`, ticket: (o: Partial<Parameters<typeof makeTicket>[1]> = {}) => makeTicket(KEY, { startId: 'start1', port, ...o }) };
}
type Page = Awaited<ReturnType<typeof page>>;

/* ------------------------------ requests ------------------------------ */

interface Answer { status: number; headers: http.IncomingHttpHeaders; text: string }
/** As it is written: the path isn't tidied up, and there is no header but `Host` and the length of the body that isn't named. */
function ask(port: number, method: string, at: string, headers: http.OutgoingHttpHeaders = {}, body?: string | object): Promise<Answer> {
  const bytes = body === undefined ? undefined : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: at, agent: false, headers: { host: `127.0.0.1:${port}`, ...(bytes && { 'content-length': bytes.length }), ...headers } }, async (res) => {
      let text = '';
      for await (const part of res.setEncoding('utf8')) text += part;
      resolve({ status: res.statusCode!, headers: res.headers, text });
    });
    req.on('error', reject).end(bytes);
  });
}
const get = (p: Page, at: string, headers?: http.OutgoingHttpHeaders) => ask(p.port, 'GET', at, headers);
/** As the page itself sends it. */
const post = (p: Page, at: string, body?: string | object, headers?: http.OutgoingHttpHeaders) => ask(p.port, 'POST', at, { origin: p.origin, 'sec-fetch-site': 'same-origin', ...headers }, body);
/** What comes back for something that no client would send, until the line is closed from over there. */
async function written(port: number, text: string): Promise<Answer> {
  const line = net.connect(port, '127.0.0.1').setEncoding('utf8');
  let heard = '';
  line.on('data', (d) => (heard += d)).write(text);
  await once(line, 'close');
  const [head, ...body] = heard.split('\r\n\r\n');
  const [first, ...headers] = head!.split('\r\n');
  return { status: Number(/^HTTP\/1\.1 (\d{3}) /.exec(first!)?.[1]), headers: Object.fromEntries(headers.map((h) => h.split(/: (.*)/, 2))), text: body.join('\r\n\r\n') };
}
const open = (p: Page, ticket: unknown) => post(p, '/local/open', { ticket });
async function secretOf(p: Page): Promise<string> {
  const { status, text } = await open(p, p.ticket());
  assert.equal(status, 200);
  return (JSON.parse(text) as { secret: string }).secret;
}
const accessWith = async (p: Page, secret: string) => (JSON.parse((await get(p, '/local/state', { 'x-vibe-tab': secret })).text) as WorkerPage).access;
/** Whether somebody with this secret may change something. */
const lets = async (p: Page, secret: string) => {
  const access = await accessWith(p, secret);
  const { status } = await post(p, '/local/do/test', {}, { 'x-vibe-tab': secret });
  assert.deepEqual([access, status], access === 'full' ? ['full', 204] : ['view', 403]);
  return access === 'full';
};

/* ------------------------------ what the two sides work out ------------------------------ */

test('a ticket and the proof of the key are the ones that the icon works out too', () => {
  assert.equal(makeTicket(KEY, { startId: 'start1', port: 8485, at: 1767081600000, nonce: Buffer.alloc(16, 2) }),
    't1.1767081600000.AgICAgICAgICAgICAgICAg.uaaZnIDPmaJGRO77qfrsR8DRi7D6NwT3yU8kmTFxQvg');
  assert.equal(helloProof(KEY, 8485, 'abc'), '09yHnSSPrWGV5ryouTqYWXwkn-C2Sr1po21oN6uH9k0');
});

test('whoever asks with a word of its own hears the proof for the port it has asked', async (t) => {
  const p = await page(t);
  const { status, text } = await get(p, '/local/hello?c=a%20b-1');
  assert.equal(status, 200);
  assert.deepEqual(JSON.parse(text), { proof: helloProof(KEY, p.port, 'a b-1') });
  assert.equal((await get(p, '/local/hello')).status, 400);
});

/* ------------------------------ files ------------------------------ */

test('the page and its files are there for everybody, and nothing outside its folder', async (t) => {
  const p = await page(t);
  const type = async (at: string) => {
    const { status, headers } = await get(p, at);
    return [status, headers['content-type']];
  };
  assert.match((await get(p, '/')).text, /<title>Vibe Worker/);
  assert.deepEqual(await type('/'), [200, 'text/html; charset=utf-8']);
  assert.deepEqual(await type('/?opened=1'), [200, 'text/html; charset=utf-8']);
  assert.deepEqual(await type('/assets/app.js'), [200, 'text/javascript; charset=utf-8']);
  assert.deepEqual(await type('/assets/app.css'), [200, 'text/css; charset=utf-8']);
  assert.deepEqual(await type('/assets/font.woff2'), [200, 'font/woff2']);
  assert.equal(fs.readFileSync(path.join(files, '..', 'secret.txt'), 'utf8'), 'not for the page'); // (There is something to get at.)
  for (const at of ['/../secret.txt', '/assets/../../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/..\\secret.txt', '//../secret.txt', '/assets', '/assets/', '/nothing.js', '/%']) {
    assert.equal((await get(p, at)).status, 404, at);
  }
  // What is put into the folder later isn't on the list.
  const later = path.join(files, 'later.js');
  fs.writeFileSync(later, '');
  t.after(() => fs.rmSync(later));
  assert.equal((await get(p, '/later.js')).status, 404);
});

/* ------------------------------ another website ------------------------------ */

test('only its own address is answered, and who types localhost is sent there', async (t) => {
  const p = await page(t);
  const secret = await secretOf(p);
  for (const host of ['evil.example', `evil.example:${p.port}`, '127.0.0.1', '127.0.0.1:1', `127.0.0.1:${p.port}.evil.example`, `[::1]:${p.port}`]) {
    for (const at of ['/', '/assets/app.js', '/local/state', '/local/hello?c=a']) assert.equal((await get(p, at, { host })).status, 403, `${host} ${at}`);
    assert.equal((await post(p, '/local/do/test', {}, { host, 'x-vibe-tab': secret })).status, 403, host);
  }
  const sent = await get(p, '/', { host: `localhost:${p.port}` });
  assert.deepEqual([sent.status, sent.headers.location], [302, `${p.origin}/`]);
  assert.equal((await get(p, '/local/state', { host: `localhost:${p.port}` })).status, 403);
  assert.equal((await ask(p.port, 'POST', '/', { host: `localhost:${p.port}` })).status, 403);
  assert.deepEqual(p.asked, []);
  // Whoever names no host at all: only a program can do that.
  const line = net.connect(p.port, '127.0.0.1').setEncoding('utf8');
  let heard = '';
  line.on('data', (d) => (heard += d)).end('GET /local/state HTTP/1.1\r\nConnection: close\r\n\r\n');
  await once(line, 'close');
  assert.match(heard, /^HTTP\/1\.1 403 /);
});

test('another website can neither look nor change anything', async (t) => {
  const p = await page(t);
  const secret = await secretOf(p);
  const tries: [string, http.OutgoingHttpHeaders][] = [
    ['another site', { origin: 'https://evil.example' }],
    ['another site that calls itself the icon', { origin: 'https://evil.example', 'x-vibe-worker': '1' }],
    ['a page without an origin of its own', { origin: 'null' }],
    ['a Vibe server on the same computer', { origin: 'http://127.0.0.1:8484' }],
    ['the same address without its port', { origin: 'http://127.0.0.1' }],
    ['localhost', { origin: `http://localhost:${p.port}` }],
    ['nobody says from where', {}],
    ['another site, by the word of the browser', { origin: p.origin, 'sec-fetch-site': 'cross-site' }],
    ['another port, by the word of the browser', { origin: p.origin, 'sec-fetch-site': 'same-site' }],
  ];
  const ticket = p.ticket();
  for (const [who, headers] of tries) {
    const all: [string, object, http.OutgoingHttpHeaders?][] = [
      ['/local/pause', { on: true }], ['/local/session', {}], ['/local/open', { ticket }], ['/local/do/forget', {}, { 'x-vibe-tab': secret }], ['/local/cards', {}, { 'x-vibe-ticket': ticket }],
    ];
    for (const [at, body, more] of all) assert.equal((await ask(p.port, 'POST', at, { ...headers, ...more }, body)).status, 403, `${who}: ${at}`);
  }
  for (const site of ['cross-site', 'same-site']) for (const at of ['/local/state', '/local/hello?c=a', '/local/report']) {
    assert.equal((await get(p, at, { 'sec-fetch-site': site, 'x-vibe-tab': secret })).status, 403, `${site}: ${at}`);
  }
  assert.deepEqual(p.asked, []);
  // The ones that may: the page itself, somebody who types the address, and the icon, which has no origin but says who it is. The ticket is still good.
  assert.equal((await get(p, '/local/state', { 'sec-fetch-site': 'none' })).status, 200);
  assert.equal((await post(p, '/local/pause', { on: true })).status, 204);
  assert.equal((await ask(p.port, 'POST', '/local/pause', { 'x-vibe-worker': '1' }, { on: false })).status, 204);
  assert.deepEqual(p.asked, [['pause', true], ['pause', false]]);
  assert.equal((await open(p, ticket)).status, 200);
});

test('every answer says that the page is nobody else\'s, and none lets another site read it', async (t) => {
  const p = await page(t);
  const all: [number, Answer][] = [
    [200, await get(p, '/')], [200, await get(p, '/local/state')], [204, await post(p, '/local/pause', { on: true })], [302, await get(p, '/', { host: `localhost:${p.port}` })],
    [400, await post(p, '/local/pause', 'on')], [403, await get(p, '/', { host: 'evil.example' })], [403, await post(p, '/local/pause', { on: true }, { origin: 'https://evil.example' })],
    [403, await ask(p.port, 'OPTIONS', '/local/pause', { origin: 'https://evil.example', 'access-control-request-method': 'POST' })], [404, await get(p, '/nothing')], [404, await get(p, '/local/nothing')],
    [413, await post(p, '/local/session', 'x'.repeat(16 * 1024 + 1))],
    // What is refused before there is a request to look at: an address that is too long, what isn't HTTP, and a body that isn't.
    [431, await get(p, `/?${'x'.repeat(17 * 1024)}`)], [400, await written(p.port, 'what is this?\r\n\r\n')],
    [400, await written(p.port, `POST /local/session HTTP/1.1\r\nHost: 127.0.0.1:${p.port}\r\nOrigin: ${p.origin}\r\nTransfer-Encoding: chunked\r\n\r\nno length\r\n`)],
    // Who expects something of the server is answered as everybody else.
    [200, await get(p, '/', { expect: 'x' })], [403, await get(p, '/', { expect: 'x', host: 'evil.example' })],
  ];
  for (const [status, answer] of all) {
    assert.equal(answer.status, status);
    const said = Object.fromEntries(Object.entries(answer.headers).filter(([name]) => /^(content-security|x-|referrer|cross-origin|cache|access-control)/.test(name)));
    assert.deepEqual(said, {
      'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'x-frame-options': 'DENY',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-resource-policy': 'same-origin',
      'cache-control': 'no-store',
    }, String(status));
  }
});

/* ------------------------------ another person on that PC ------------------------------ */

test('without the secret everybody sees the state and can pause, and nothing more at any step', async (t) => {
  let step: PageStep = 'welcome';
  const p = await page(t, { state: (access) => pageAt(step, access) });
  for (step of ['welcome', 'server', 'approval', 'hardware', 'done', 'status'] as const) {
    const { text } = await get(p, '/local/state');
    assert.deepEqual(JSON.parse(text), { ...pageAt(step, 'view'), full: null });
    assert.doesNotMatch(text, /482913/);
  }
  assert.equal((await post(p, '/local/do/forget')).status, 403);
  assert.equal((await get(p, '/local/report')).status, 403);
  assert.equal((await post(p, '/local/cards', {})).status, 403);
  assert.deepEqual(p.asked, []);
  assert.equal((await post(p, '/local/pause', { on: true })).status, 204);
  assert.deepEqual(JSON.parse((await post(p, '/local/session', { idleMs: 5 })).text), { films: 2 });
  assert.deepEqual(p.asked, [['pause', true], ['session', { idleMs: 5 }]]);
});

test('with the secret the page has everything', async (t) => {
  const p = await page(t);
  const tab = { 'x-vibe-tab': await secretOf(p) };
  assert.deepEqual(JSON.parse((await get(p, '/local/state', tab)).text), pageAt('approval', 'full'));
  assert.deepEqual(JSON.parse((await get(p, '/local/report', tab)).text), REPORT);
  assert.equal((await post(p, '/local/do/name', { name: 'Garage' }, tab)).status, 204);
  assert.equal((await post(p, '/local/do/search', undefined, tab)).status, 204);
  for (const at of ['nothing', 'toString', '__proto__', '', 'name/x']) assert.equal((await post(p, `/local/do/${at}`, {}, tab)).status, 404, at);
  assert.equal((await get(p, '/local/do/forget', tab)).status, 404);
  assert.deepEqual(p.asked, [['name', { name: 'Garage' }], ['search', {}]]);
});

test('a ticket is good once, for a minute, and only for this start and this port', async (t) => {
  const p = await page(t);
  const ticket = p.ticket();
  assert.equal((await open(p, ticket)).status, 200);
  assert.equal((await open(p, ticket)).status, 403);
  assert.equal((await post(p, '/local/cards', {}, { 'x-vibe-ticket': ticket })).status, 403);
  const forCards = p.ticket();
  assert.equal((await post(p, '/local/cards', { cards: [] }, { 'x-vibe-ticket': forCards })).status, 204);
  assert.equal((await open(p, forCards)).status, 403);
  assert.deepEqual(p.asked, [['cards', { cards: [] }]]);

  const good = p.ticket();
  const [, at, nonce, mac] = good.split('.');
  const bad: [string, unknown][] = [
    ['a minute old', p.ticket({ at: Date.now() - 61_000 })], ['from the future', p.ticket({ at: Date.now() + 61_000 })], ['of another start', p.ticket({ startId: 'start0' })],
    ['for another port', p.ticket({ port: p.port + 1 })], ['of another key', makeTicket(Buffer.alloc(32, 3), { startId: 'start1', port: p.port })],
    ['with another time', `t1.${Number(at) + 1}.${nonce}.${mac}`], ['with another number', `t1.${at}.${nonce.slice(1)}A.${mac}`], ['cut off', good.slice(0, -1)], ['with something behind it', `${good}=`],
    ['none', undefined], ['empty', ''], ['no text', 1],
  ];
  for (const [what, tried] of bad) assert.equal((await open(p, tried)).status, 403, what);
  assert.equal((await open(p, p.ticket({ at: Date.now() - 50_000 }))).status, 200);
  assert.equal((await open(p, good)).status, 200); // (None of these has used it up.)
});

test('the secret outlives a restart, for two hours and at its own port, and a ticket doesn\'t', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const first = await page(t);
  const [secret, ticket] = [await secretOf(first), first.ticket()];
  assert.equal(await lets(first, secret), true);
  await first.close();
  const again = await page(t, { startId: 'start2', firstPort: first.port });
  assert.equal(again.port, first.port);
  assert.equal((await open(again, ticket)).status, 403);
  assert.equal(await lets(again, secret), true);

  const beside = await page(t);
  assert.notEqual(beside.port, first.port);
  assert.equal(await lets(beside, secret), false);

  const [, until2h, nonce, mac] = secret.split('.');
  for (const wrong of [`s1.${Number(until2h) + HOUR}.${nonce}.${mac}`, secret.slice(0, -1), ticket, '', `${secret}, ${secret}`]) assert.equal(await lets(again, wrong), false, wrong);
  t.mock.timers.tick(2 * HOUR - MINUTE);
  assert.equal(await lets(again, secret), true);
  t.mock.timers.tick(MINUTE);
  assert.equal(await lets(again, secret), false);
});

test('a secret isn\'t good at the port that the page has to take after a restart', async (t) => {
  const first = await page(t);
  const secret = await secretOf(first);
  await first.close();
  const other = net.createServer().listen(first.port, '127.0.0.1');
  await once(other, 'listening');
  t.after(() => other.close());
  const again = await page(t, { firstPort: first.port });
  assert.notEqual(again.port, first.port);
  assert.equal(await lets(again, secret), false);
  assert.equal(await lets(again, await secretOf(again)), true);
});

/* ------------------------------ what is asked of the program ------------------------------ */

test('an action is answered when it has begun, and the same one again does nothing until it is over', async (t) => {
  const asked: Asked = [];
  const ends: (() => void)[] = [];
  const p = await page(t, {
    act: (what, body) => {
      asked.push([what, body]);
      return new Promise((resolve) => ends.push(resolve));
    },
  });
  const tab = { 'x-vibe-tab': await secretOf(p) };
  const press = async (what: string, body: object) => assert.equal((await post(p, `/local/do/${what}`, body, tab)).status, 204);
  await press('connect', { key: 'a' });
  await press('connect', { key: 'a' });
  assert.deepEqual(asked, [['connect', { key: 'a' }]]);
  // Another one isn't the same: a switch goes there, back, and there again.
  for (const on of [true, false, true]) await press('onlyWhenUnused', { on });
  assert.deepEqual(asked.slice(1), [true, false, true].map((on) => ['onlyWhenUnused', { on }]));
  ends.forEach((end) => end());
  await press('connect', { key: 'a' });
  assert.equal(asked.length, 5);
});

test('an action that is over at once counts each time: nobody but the program can tell whether the second press was meant', async (t) => {
  const p = await page(t);
  const tab = { 'x-vibe-tab': await secretOf(p) };
  for (let n = 0; n < 2; n++) assert.equal((await post(p, '/local/do/continue', { at: 'hardware' }, tab)).status, 204);
  assert.deepEqual(p.asked, Array(2).fill(['continue', { at: 'hardware' }]));
});

test('an action counts again as soon as another one was begun after it, also while it still runs', async (t) => {
  const asked: string[] = [];
  const p = await page(t, {
    act: (what) => {
      asked.push(what);
      if (what !== 'continue') return new Promise(() => {}); // (That one is over at once.)
    },
  });
  const tab = { 'x-vibe-tab': await secretOf(p) };
  const press = async (what: string) => assert.equal((await post(p, `/local/do/${what}`, { key: 'a' }, tab)).status, 204);
  for (const what of ['connect', 'stop', 'connect', 'connect', 'continue', 'connect', 'connect']) await press(what);
  assert.deepEqual(asked, ['connect', 'stop', 'connect', 'continue', 'connect']);
});

test('what goes wrong in the program ends neither the page nor the program', async (t) => {
  let failed = 0;
  const p = await page(t, {
    pause: () => {
      throw new Error('the disk is full');
    },
    act: async () => {
      failed++;
      throw new Error('there is no such server');
    },
  });
  const tab = { 'x-vibe-tab': await secretOf(p) };
  assert.equal((await post(p, '/local/pause', { on: true })).status, 500);
  assert.equal((await post(p, '/local/do/test', {}, tab)).status, 204);
  assert.equal((await post(p, '/local/do/test', {}, tab)).status, 204);
  assert.equal(failed, 2);
  assert.equal((await get(p, '/local/state')).status, 200);
});

test('an action that fails before it has begun is answered so, and counts again when it is pressed once more', async (t) => {
  let fails = true;
  const asked: string[] = [];
  const p = await page(t, {
    act: (what) => {
      asked.push(what);
      if (fails) throw new Error('the disk is full');
    },
  });
  const tab = { 'x-vibe-tab': await secretOf(p) };
  const press = async () => (await post(p, '/local/do/name', { name: 'Garage PC' }, tab)).status;
  assert.deepEqual([await press(), await press()], [500, 500]);
  assert.equal((await get(p, '/local/state')).status, 200);
  fails = false;
  assert.deepEqual([await press(), asked.length], [204, 3]);
});

test('a body is JSON, up to 16 KB', async (t) => {
  const p = await page(t);
  const tab = { 'x-vibe-tab': await secretOf(p) };
  const ofLength = (bytes: number) => JSON.stringify({ text: 'x'.repeat(bytes - 11) });
  assert.equal(ofLength(16 * 1024).length, 16 * 1024);
  for (const bytes of [16 * 1024 + 1, 4 * 1024 * 1024]) assert.equal((await post(p, '/local/do/address', ofLength(bytes), tab)).status, 413, String(bytes));
  for (const body of ['{', 'on', '[]', '"on"', 'null']) assert.equal((await post(p, '/local/do/address', body, tab)).status, 400, body);
  for (const body of [{}, { on: 'true' }, { on: 1 }]) assert.equal((await post(p, '/local/pause', body)).status, 400);
  assert.deepEqual(p.asked, []);
  assert.equal((await post(p, '/local/do/address', ofLength(16 * 1024), tab)).status, 204);
  assert.equal(p.asked.length, 1);
});

// (While more of it is on its way the line can break under the answer: on Windows what has arrived already is lost with it.)
test('a body that is too long is answered when all of it is there, not before', async (t) => {
  const p = await page(t);
  const line = net.connect(p.port, '127.0.0.1').setEncoding('utf8');
  let heard = '';
  line.on('data', (d) => (heard += d)).write(`POST /local/session HTTP/1.1\r\nhost: 127.0.0.1:${p.port}\r\norigin: ${p.origin}\r\ncontent-length: ${40 * 1024}\r\nconnection: close\r\n\r\n${'x'.repeat(20 * 1024)}`);
  await sleep(300);
  assert.equal(heard, '');
  line.write('x'.repeat(20 * 1024));
  await once(line, 'close');
  assert.match(heard, /^HTTP\/1\.1 413 /);
});

test('after a body that is too long the same line goes on', async (t) => {
  const p = await page(t);
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  t.after(() => agent.destroy());
  const lines = new Set<unknown>();
  const status = async (method: string, at: string, body?: Buffer) => {
    const req = http.request({ host: '127.0.0.1', port: p.port, method, path: at, agent, headers: { origin: p.origin } }).end(body);
    const [res] = await once(req, 'response') as [http.IncomingMessage];
    lines.add(req.socket);
    await once(res.resume(), 'end');
    return res.statusCode;
  };
  assert.equal(await status('POST', '/local/session', Buffer.alloc(4 * 1024 * 1024, 'x')), 413);
  assert.equal(await status('GET', '/local/state'), 200);
  assert.equal(lines.size, 1);
});

test('what this version has no use for isn\'t there', async (t) => {
  const p = await page(t, { session: undefined, cards: undefined });
  assert.equal((await post(p, '/local/session', {})).status, 404);
  assert.equal((await post(p, '/local/cards', {}, { 'x-vibe-ticket': p.ticket() })).status, 404);
});

test('it knows how long ago somebody has looked at the state', async (t) => {
  const p = await page(t);
  assert.equal(p.askedAgoMs(), Infinity);
  await get(p, '/');
  await get(p, '/local/state', { 'sec-fetch-site': 'cross-site' });
  assert.equal(p.askedAgoMs(), Infinity);
  await get(p, '/local/state');
  const ago = p.askedAgoMs();
  assert.ok(ago >= 0 && ago < 10_000, String(ago));
  await until('time goes by', () => p.askedAgoMs() >= ago + 50);
});

/* ------------------------------ the port ------------------------------ */

/** Which ports somebody in this process has tried to have from now on. `refused`: the error that comes for a port. */
function ports(t: TestContext, refused: (port: number) => string | null = () => null) {
  const tried: number[] = [];
  const { listen } = net.Server.prototype;
  t.mock.method(net.Server.prototype, 'listen', function (this: net.Server, ...args: unknown[]) {
    const port = Number(args[0]);
    tried.push(port);
    const code = refused(port);
    if (!code) return Reflect.apply(listen, this, args);
    process.nextTick(() => this.emit('error', Object.assign(new Error(`listen ${code}`), { code })));
    return this;
  });
  return tried;
}
async function taken(t: TestContext, host: string): Promise<number> {
  const other = net.createServer((line) => line.destroy()).listen(0, host);
  await once(other, 'listening');
  t.after(() => other.close());
  return (other.address() as AddressInfo).port;
}
const connects = async (host: string, port: number) => {
  const line = net.connect({ host, port, timeout: 3000 });
  try {
    return await new Promise<boolean>((resolve) => line.once('connect', () => resolve(true)).once('error', () => resolve(false)).once('timeout', () => resolve(false)));
  } finally {
    line.destroy();
  }
};

test('it takes 8485 or one after it, for this computer alone', async (t) => {
  const p = await page(t, { firstPort: undefined });
  assert.ok(p.port >= 8485 && p.port < 9485, String(p.port));
  assert.equal(await connects('127.0.0.1', p.port), true);
  assert.equal(await connects('127.0.0.2', p.port), false);
  assert.equal(await connects('::1', p.port), false);
});

test('where another program answers, also one that has the port for every address, it goes on to the next port without a try', async (t) => {
  for (const host of ['127.0.0.1', '0.0.0.0']) {
    const port = await taken(t, host);
    const tried = ports(t);
    const p = await page(t, { firstPort: port });
    assert.ok(p.port > port, host);
    assert.equal(tried.includes(port), false, host);
    assert.equal(tried.at(-1), p.port, host);
    assert.equal((await get(p, '/local/state')).status, 200, host);
  }
});

test('a port that can\'t be had, or not by this account, is passed over', async (t) => {
  for (const code of ['EADDRINUSE', 'EACCES']) {
    const free = await page(t);
    await free.close();
    const tried = ports(t, (port) => (port === free.port ? code : null));
    const p = await page(t, { firstPort: free.port });
    assert.equal(tried[0], free.port, code);
    assert.ok(p.port > free.port, code);
    assert.equal((await get(p, '/local/state')).status, 200, code);
  }
});

test('any other error at the port is thrown', async (t) => {
  ports(t, () => 'EADDRNOTAVAIL');
  await assert.rejects(page(t), { code: 'EADDRNOTAVAIL' });
});

test('closed, it lets its port go even while a browser keeps its line, or is in the middle of a request', async (t) => {
  const p = await page(t);
  const half = net.connect(p.port, '127.0.0.1').on('error', () => {});
  t.after(() => half.destroy());
  half.write(`POST /local/session HTTP/1.1\r\nHost: 127.0.0.1:${p.port}\r\nOrigin: ${p.origin}\r\nContent-Length: 9\r\nExpect: 100-continue\r\n\r\n`);
  await once(half, 'data'); // (It has begun with it.)
  const agent = new http.Agent({ keepAlive: true });
  t.after(() => agent.destroy());
  const [res] = await once(http.get({ host: '127.0.0.1', port: p.port, path: '/', agent }), 'response') as [http.IncomingMessage];
  res.resume();
  await once(res, 'end');
  await p.close();
  assert.equal(await connects('127.0.0.1', p.port), false);
  await p.close();
});
