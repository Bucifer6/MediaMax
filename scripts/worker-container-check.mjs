/**
 * Whether a computer can help a server that runs in a container with a published port. It asks to join there, a person agrees to the address, which is another
 * one than the server's own, an administrator approves by the API, and its hardware report arrives. Then the container is made anew with the same data, and its line
 * has to be back without a question.
 *
 *   node scripts/worker-container-check.mjs http://127.0.0.1:8486
 *
 * Run where `server/dist` lies in the current folder (the repository after a build, /app in the image), with a data folder of its own (VIBE_DATA), for a server
 * that hasn't been set up yet. It says `ready` when the container may be made anew, and `back` when all is well. Whatever goes wrong, it ends within 5 minutes.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [url] = process.argv.slice(2);
if (!url) {
  console.error('Usage: node scripts/worker-container-check.mjs <address of the server>');
  process.exit(2);
}
// (How fast its devices are isn't asked here.)
process.env.VIBE_CONVERSION_TEST = 'no-speed';
/** What it is waiting for. */
let step = 'the server';
setTimeout(() => {
  console.error(`not ok: waited too long for ${step}`);
  process.exit(1);
}, 300_000).unref();
const until = async (what, ok) => {
  step = what;
  for (;;) {
    const it = await ok();
    if (it) return it;
    await new Promise((r) => setTimeout(r, 250));
  }
};

let token = null;
const api = async (way, { method = 'GET', body } = {}) => {
  const answer = await fetch(`${url}/api/v1${way}`, { method, headers: { ...(body && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
  assert.ok(answer.ok, `${method} ${way}: ${answer.status} ${answer.ok ? '' : await answer.text()}`);
  return answer.json();
};
const server = (file) => import(pathToFileURL(path.resolve('server/dist/worker', file)).href);
const { join } = await server('joining.js');
const { pairedServer } = await server('identity.js');
const { startWorker } = await server('main.js');
const { provenWay } = await server('link.js');

await until('the server', () => fetch(`${url}/health`).then((r) => r.ok, () => false));
({ token } = await api('/setup', { method: 'POST', body: { serverName: 'Home', username: 'admin', password: 'only-for-this-check' } }));
await api('/admin/workers/asking', { method: 'PUT', body: { mayAsk: true } });

/** Asks to join. What a person is told, one after the other. */
const asks = (at) => {
  const said = [];
  join({ at, name: 'Garage PC' }, (s) => said.push(s));
  return (state) => until(`it to say ${state}`, () => {
    const last = said.at(-1);
    if (last.state === state) return last;
    assert.ok(['asking', 'waiting'].includes(last.state), `it says ${JSON.stringify(last)}`);
    return null;
  });
};
const typed = { url, found: false };
const { says } = await asks(typed)('otherAddress');
console.log(`ok: the server names another address, ${says}`);
const hears = asks({ ...typed, agreed: true });
const { code } = await hears('waiting');
const { requests: [request] } = await api('/admin/workers/asking');
assert.equal(request.code, code);
await api(`/admin/workers/asking/${request.id}/approve`, { method: 'POST' });
await hears('approved');
console.log('ok: approved');

const program = await startWorker({ server: () => pairedServer().at, way: provenWay(pairedServer) });
const isLetIn = () => {
  assert.notEqual(program.link.state, 'refused', JSON.stringify(program.link));
  return program.link.state === 'connected';
};
await until('its line', isLetIn);
await until('its hardware report', async () => (await api('/admin/workers')).some((w) => w.paired === 'approved' && w.online && w.report && !w.detecting));
console.log('ready: its hardware report is there');
await until('its line to be lost', () => program.link.state === 'lost');
await until('its line to be back', isLetIn);
await until('the server to say so', async () => (await api('/admin/workers')).some((w) => w.paired === 'approved' && w.online));
assert.deepEqual((await api('/admin/workers/asking')).requests, []);
console.log('back: without a question');
await program.stop();
process.exit(0);
