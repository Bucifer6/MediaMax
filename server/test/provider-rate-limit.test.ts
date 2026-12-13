// Provider rate limits: a 429 or 503 holds back every request to that service (longer each time it goes on, as long as
// a Retry-After asks), a request that would wait too long for a hold is not sent, the hold is logged once, and TMDB
// calls made together are spaced.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const hits: { path: string; at: number }[] = [];
let limited = 0;
let holdRefusals = 0;
let slowRefusals = 0;
let waitRefusals = 0;
let dateRefusals = 0;
const mock = http.createServer((req, res) => {
  hits.push({ path: req.url ?? '', at: Date.now() });
  const json = (status: number, headers: Record<string, string> = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(status === 200 ? '{"ok":true}' : '{"error":"slow down"}');
  };
  const url = req.url ?? '';
  if (url.startsWith('/limited/') && limited++ === 0) return json(429, { 'retry-after': '1' });
  if (url.startsWith('/hold/') && holdRefusals-- > 0) return json(503);
  if (url.startsWith('/long/')) return json(429, { 'retry-after': '120' });
  if (url.startsWith('/date/') && dateRefusals-- > 0) return json(429, { 'retry-after': new Date(Date.now() + 2500).toUTCString() });
  if (url.startsWith('/wait/') && waitRefusals-- > 0) return json(429, { 'retry-after': '1' });
  if (url.startsWith('/slow/') && slowRefusals-- > 0) return json(503);
  json(200);
});
await new Promise<void>((r) => mock.listen(0, '127.0.0.1', () => r()));
after(() => mock.close());
const base = `http://127.0.0.1:${(mock.address() as AddressInfo).port}`;
process.env.MEDIAMAX_TMDB_API_BASE = `${base}/3`;

const { providerFetch, setProviderHttpOptions, ProviderError, isUnavailable, inBackground, holdWaitLimits, parseRetryAfter } = await import('../src/services/metadata/http.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const settings = await import('../src/services/settings.ts');
const tmdb = await import('../src/services/metadata/tmdb.ts');

const timesOf = (prefix: string) => hits.filter((h) => h.path.startsWith(prefix)).map((h) => h.at);
const gapsOf = (times: number[]) => times.slice(1).map((t, i) => t - times[i]);
const logsAbout = (service: string) => recentLogLines(2000).filter((l) => l.includes(` metadata-http: ${service}: `));
const failure = (p: Promise<unknown>) => p.then(() => assert.fail('expected a failure'), (e: unknown) => e);

test('a 429 holds back the requests queued behind it for the Retry-After time, not only the one that got it', async () => {
  setProviderHttpOptions('mmtest', { base, minIntervalMs: 0 });
  hits.length = 0;
  const got = await Promise.all(['a', 'b', 'c'].map((k) => providerFetch('mmtest', `${base}/limited/${k}`, { ttlHours: 0 })));
  assert.ok(got.every((r) => r.status === 200 && (r.data as { ok: boolean }).ok));
  const first = hits[0].at;
  const early = hits.slice(1).filter((h) => h.at - first < 900);
  assert.deepEqual(early.map((h) => h.path), [], 'nothing else was sent while the service asked to wait');
  assert.equal(hits.length, 4, 'one 429, then each request once');
});

test('a run of 503s holds the service longer each time, and is logged once when it starts and once when it ends', async () => {
  setProviderHttpOptions('mmhold', { base, minIntervalMs: 0, holdMs: 50 });
  hits.length = 0;
  holdRefusals = 4;
  const got = await Promise.all(['a', 'b'].map((k) => providerFetch('mmhold', `${base}/hold/${k}`, { ttlHours: 0 })));
  assert.ok(got.every((r) => r.status === 200), 'both answered in the end');
  const gaps = gapsOf(timesOf('/hold/'));
  assert.equal(gaps.length, 5, 'four refusals, then each request once');
  // 50, 100, 200, 400 ms: each refusal doubles the hold (the old per-request backoff started again at each request).
  [50, 100, 200, 400].forEach((ms, i) => assert.ok(gaps[i] >= ms - 5, `gap ${i} is ${gaps[i]} ms, expected at least ${ms}`));
  const lines = logsAbout('mmhold');
  assert.equal(lines.filter((l) => l.includes('[WARN] metadata-http: mmhold: unavailable (HTTP 503)')).length, 1, lines.join('\n'));
  assert.equal(lines.filter((l) => l.includes('[INFO] metadata-http: mmhold: answering again')).length, 1, lines.join('\n'));
  assert.ok(!lines.some((l) => l.includes('[WARN]') && !l.includes('unavailable (HTTP 503)')), 'no other WARN');
  setProviderHttpOptions('mmhold', null);
});

test('a long Retry-After is honoured: the refused call and the ones after it fail at once, nothing more is sent', async () => {
  setProviderHttpOptions('mmlong', { base, minIntervalMs: 0 });
  hits.length = 0;
  const first = await failure(providerFetch('mmlong', `${base}/long/a`, { ttlHours: 0 }));
  assert.ok(first instanceof ProviderError && first.status === 429 && isUnavailable(first), String(first));
  assert.match((first as Error).message, /mmlong: rate limited \(HTTP 429\)/);
  const t = Date.now();
  const second = await failure(providerFetch('mmlong', `${base}/long/b`, { ttlHours: 0 }));
  const third = await failure(inBackground(() => providerFetch('mmlong', `${base}/long/c`, { ttlHours: 0 })));
  assert.ok(Date.now() - t < 500, 'not kept waiting');
  for (const e of [second, third]) {
    assert.ok(e instanceof ProviderError && e.held && isUnavailable(e), String(e));
    assert.match((e as Error).message, /mmlong: busy, not asked \(held 1\d\d s more\)/);
  }
  assert.equal(timesOf('/long/').length, 1, 'only the first request was sent');
  setProviderHttpOptions('mmlong', null);
});

test('a Retry-After given as an HTTP date is honoured', async () => {
  setProviderHttpOptions('mmdate', { base, minIntervalMs: 0 });
  hits.length = 0;
  dateRefusals = 1;
  const r = await providerFetch('mmdate', `${base}/date/a`, { ttlHours: 0 });
  assert.equal(r.status, 200);
  const gaps = gapsOf(timesOf('/date/'));
  assert.equal(gaps.length, 1);
  assert.ok(gaps[0] >= 1200, `waited ${gaps[0]} ms for a date 1.5-2.5 s ahead`);
  setProviderHttpOptions('mmdate', null);
});

test('Retry-After: seconds or an HTTP date, capped at an hour', () => {
  const now = Date.parse('2026-12-13T10:00:00Z');
  assert.equal(parseRetryAfter('0', now), 0);
  assert.equal(parseRetryAfter(' 120 ', now), 120_000);
  assert.equal(parseRetryAfter('Sun, 13 Dec 2026 10:00:30 GMT', now), 30_000);
  assert.equal(parseRetryAfter('Sun, 13 Dec 2026 09:00:00 GMT', now), 0, 'a date in the past');
  assert.equal(parseRetryAfter('999999', now), 3600_000);
  assert.equal(parseRetryAfter('soon', now), null);
  assert.equal(parseRetryAfter(null, now), null);
  assert.equal(parseRetryAfter('', now), null);
});

test('a background job waits longer for a held service than a request someone is waiting on', async () => {
  setProviderHttpOptions('mmwait', { base, minIntervalMs: 0 });
  const saved = { ...holdWaitLimits };
  holdWaitLimits.request = 300;
  try {
    hits.length = 0;
    waitRefusals = 1;
    const asked = await failure(providerFetch('mmwait', `${base}/wait/a`, { ttlHours: 0 }));
    assert.ok(isUnavailable(asked) && (asked as InstanceType<typeof ProviderError>).status === 429, 'the request reports the refusal at once');
    assert.equal(timesOf('/wait/').length, 1, 'its retry was not sent');
    const t = Date.now();
    const r = await inBackground(() => providerFetch('mmwait', `${base}/wait/b`, { ttlHours: 0 }));
    assert.equal(r.status, 200);
    assert.ok(Date.now() - t >= 800, 'the background job waited for the hold');
    assert.equal(timesOf('/wait/').length, 2);
  } finally {
    Object.assign(holdWaitLimits, saved);
    setProviderHttpOptions('mmwait', null);
  }
});

test('after a hold the gap between requests is doubled for a while', async () => {
  setProviderHttpOptions('mmslow', { base, minIntervalMs: 60, holdMs: 20 });
  hits.length = 0;
  slowRefusals = 1;
  await providerFetch('mmslow', `${base}/slow/a`, { ttlHours: 0 });
  await Promise.all(['b', 'c', 'd'].map((k) => providerFetch('mmslow', `${base}/slow/${k}`, { ttlHours: 0 })));
  const gaps = gapsOf(timesOf('/slow/')).slice(1); // the first gap is the hold itself
  assert.equal(gaps.length, 3);
  assert.ok(gaps.every((g) => g >= 115), `gaps ${gaps} after the hold, expected twice the 60 ms minimum`);
  setProviderHttpOptions('mmslow', null);
});

test('TMDB calls made at the same time are spaced, not sent in one burst', async () => {
  settings.updateSettings({ tmdbApiKey: 'test-key' });
  hits.length = 0;
  await Promise.all(['1', '2', '3', '4', '5'].map((id) => tmdb.tvExternalIds(id)));
  const times = hits.filter((h) => h.path.startsWith('/3/')).map((h) => h.at).sort((a, b) => a - b);
  assert.equal(times.length, 5);
  assert.ok(times[4] - times[0] >= 100, `5 calls over ${times[4] - times[0]} ms`);
});
