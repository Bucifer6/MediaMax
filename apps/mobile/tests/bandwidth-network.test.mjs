// Auto-quality bandwidth estimate (src/player/bandwidth.ts): remembered per server AND per network, a finite figure on a
// slow link, and a forced re-probe for the player's stall step-down.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// bandwidth.ts reaches AsyncStorage (@/api/storage) and expo-network (@/utils/connectivity), neither of which loads in
// plain Node: swap both for in-memory stand-ins driven through globalThis. (Hooks registered later run first.)
const mod = (src) => `data:text/javascript,${encodeURIComponent(src)}`;
const STORAGE = mod(`const m = (globalThis.__store ??= new Map());
export async function getJSON(k, d) { return m.has(k) ? JSON.parse(m.get(k)) : d; }
export async function setJSON(k, v) { m.set(k, JSON.stringify(v)); }`);
const CONNECTIVITY = mod(`export async function getConditions() { return { online: true, wifi: globalThis.__wifi, charging: false }; }`);
register(
  mod(`export async function resolve(s, c, next) {
  if (s === '@/api/storage') return { url: ${JSON.stringify(STORAGE)}, shortCircuit: true };
  if (s === '@/utils/connectivity') return { url: ${JSON.stringify(CONNECTIVITY)}, shortCircuit: true };
  return next(s, c);
}`),
);

// A fake link: each request takes latency + size / speed. `coldMs` more for the next request only (the TCP and TLS
// handshakes of a fresh connection); requests after the first `failAfter` (counted from on()) answer 500.
const link = { bps: 200e6, latencyMs: 10, requests: 0, fail: false, coldMs: 0, failAfter: Infinity, sent: 0 };
globalThis.fetch = (url, init = {}) =>
  new Promise((resolve, reject) => {
    link.requests++;
    if (link.fail) return resolve({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) });
    if (++link.sent > link.failAfter) return resolve({ ok: false, status: 500, arrayBuffer: async () => new ArrayBuffer(0) });
    const bytes = Number(new URL(url).searchParams.get('bytes'));
    const setup = link.coldMs;
    link.coldMs = 0;
    const tm = setTimeout(() => resolve({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(bytes) }), setup + link.latencyMs + (bytes * 8 * 1000) / link.bps);
    init.signal?.addEventListener('abort', () => {
      clearTimeout(tm);
      reject(new Error('aborted'));
    });
  });
const server = (baseUrl) => ({ baseUrl, absolute: (p) => `${baseUrl}${p}`, headers: () => ({}) });
const on = (net, bps, latencyMs) => {
  globalThis.__wifi = net === 'wifi';
  Object.assign(link, { bps, latencyMs, fail: false, coldMs: 0, failAfter: Infinity, sent: 0 });
};
const probe = async (fn) => {
  const before = link.requests;
  const bps = await fn();
  return { bps, requests: link.requests - before };
};

const { measureBandwidth, rememberedBandwidth } = await import('../src/player/bandwidth.ts');

test('a Wi-Fi figure is not reused on cellular; each network keeps its own', async () => {
  const api = server('https://home.example.net');
  on('wifi', 200e6, 10);
  const wifi = await probe(() => measureBandwidth(api));
  assert.ok(wifi.bps > 50e6, `Wi-Fi measured ${wifi.bps}`);
  on('cell', 4e6, 80);
  const cell = await probe(() => measureBandwidth(api));
  assert.ok(cell.requests > 0, 'moving to cellular probes again');
  assert.ok(cell.bps > 2e6 && cell.bps < 6e6, `cellular measured ${cell.bps}`);
  // Back home and out again: both figures are still fresh, so no new requests.
  on('wifi', 200e6, 10);
  assert.deepEqual(await probe(() => measureBandwidth(api)), { bps: wifi.bps, requests: 0 });
  on('cell', 4e6, 80);
  assert.deepEqual(await probe(() => measureBandwidth(api)), { bps: cell.bps, requests: 0 });
  assert.equal(await rememberedBandwidth(api), cell.bps);
  on('wifi', 200e6, 10);
  assert.equal(await rememberedBandwidth(api), wifi.bps);
});

test('the saved figures are per network after an app restart too', async () => {
  const fresh = await import('../src/player/bandwidth.ts?restart');
  const api = server('https://home.example.net');
  on('wifi', 1e6, 10);
  const wifi = await probe(() => fresh.measureBandwidth(api));
  assert.equal(wifi.requests, 0);
  assert.ok(wifi.bps > 50e6);
  on('cell', 1e6, 10);
  const cell = await probe(() => fresh.measureBandwidth(api));
  assert.equal(cell.requests, 0);
  assert.ok(cell.bps < 6e6);
});

test('a slow link gives a low figure, not "no measurement" (= unlimited)', async () => {
  // The second, larger request runs past the time limit: the warm-up's own rate is the answer.
  on('cell', 0.8e6, 150);
  const slow = await probe(() => measureBandwidth(server('https://slow.example.net')));
  assert.ok(Number.isFinite(slow.bps) && slow.bps > 0 && slow.bps < 1e6, `measured ${slow.bps}`);
});

test('a fast link far away is not taken for a slow one', async () => {
  // Every request waits ~450 ms for its first byte (another continent, satellite): a slow warm-up, a fast link.
  on('cell', 30e6, 450);
  const far = await probe(() => measureBandwidth(server('https://far.example.net')));
  assert.ok(far.bps > 15e6, `30 Mbps at 450 ms measured ${far.bps}`);
  on('wifi', 20e6, 450);
  const far2 = await probe(() => measureBandwidth(server('https://far2.example.net')));
  assert.ok(far2.bps > 10e6, `20 Mbps at 450 ms measured ${far2.bps}`);
});

test("a fresh connection's handshakes don't turn a fast link into a slow one", async () => {
  on('cell', 30e6, 200);
  link.coldMs = 400; // two more round trips before the warm-up's first byte
  const cold = await probe(() => measureBandwidth(server('https://cold.example.net')));
  assert.ok(cold.bps > 5e6, `measured ${cold.bps}`);
});

test('a second request that fails keeps the warm-up figure', async () => {
  on('wifi', 20e6, 30);
  link.failAfter = 1;
  const r = await probe(() => measureBandwidth(server('https://flaky.example.net')));
  assert.equal(r.requests, 2);
  assert.ok(r.bps > 1e6 && r.bps < 20e6, `measured ${r.bps}`);
});

test('force re-probes past a fresh figure, and the next caller gets the forced one', async () => {
  const api = server('https://force.example.net');
  on('wifi', 100e6, 10);
  const first = await probe(() => measureBandwidth(api));
  assert.ok(first.bps > 30e6);
  // The neighbour starts a download: same Wi-Fi, much slower.
  on('wifi', 3e6, 10);
  assert.equal((await probe(() => measureBandwidth(api))).requests, 0, 'without force the fresh figure is used');
  const forced = await probe(() => measureBandwidth(api, { force: true }));
  assert.ok(forced.requests > 0);
  assert.ok(forced.bps < 5e6, `forced probe measured ${forced.bps}`);
  assert.deepEqual(await probe(() => measureBandwidth(api)), { bps: forced.bps, requests: 0 });
});

test('a failing probe falls back to an old figure for the same network, else null', async () => {
  // Measured an hour ago on this Wi-Fi: too old to skip the probe, better than nothing when the probe fails.
  const store = globalThis.__store;
  const saved = JSON.parse(store.get('mm.bandwidth') ?? '{}');
  saved['https://old.example.net|wifi'] = { bps: 7_000_000, at: Date.now() - 60 * 60 * 1000 };
  store.set('mm.bandwidth', JSON.stringify(saved));
  const api = server('https://old.example.net');
  on('wifi', 3e6, 10);
  link.fail = true;
  assert.deepEqual(await probe(() => measureBandwidth(api)), { bps: 7_000_000, requests: 1 });
  on('cell', 3e6, 10);
  link.fail = true;
  assert.equal(await measureBandwidth(api), null, 'nothing known for cellular');
});
