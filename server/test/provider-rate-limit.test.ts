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
let zeroRefusals = 0;
let decayCount = 0;
/** 503s still to come for a path prefix (`/total/…` → refuse.total); Infinity refuses every request. */
const refuse: Record<string, number> = {};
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
  if (url.startsWith('/zero/') && zeroRefusals > 0) {
    // First "Retry-After: 0", then a date already past (a server whose clock runs ahead of the service's).
    return json(429, { 'retry-after': zeroRefusals-- % 2 === 0 ? '0' : new Date(Date.now() - 5000).toUTCString() });
  }
  if (url.startsWith('/decay/') && ++decayCount % 10 === 0) return json(429); // every 10th request, no Retry-After
  const seg = url.split('/')[1] ?? '';
  if (refuse[seg] > 0) {
    refuse[seg]--;
    return json(503);
  }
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
const warnsAbout = (service: string) => logsAbout(service).filter((l) => l.includes('[WARN]'));
const backAgain = (service: string) => logsAbout(service).filter((l) => l.includes(`[INFO] metadata-http: ${service}: answering again`));

/** Run with Date.now moved forward by what `at(ms)` sets (holds and their 10-minute windows without real waiting). */
async function withClock(fn: (at: (ms: number) => void) => Promise<void>) {
  const realNow = Date.now;
  let offset = 0;
  Date.now = () => realNow() + offset;
  try {
    await fn((ms) => (offset = ms));
  } finally {
    Date.now = realNow;
  }
}
/** One request that is refused: `maxHoldWaitMs: 0` stops the call at the hold that refusal starts. */
const refusedOnce = (service: string, path: string) => failure(providerFetch(service, `${base}/${path}`, { ttlHours: 0, maxHoldWaitMs: 0 }));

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
  assert.equal(parseRetryAfter('1.5', now), 1500, 'decimal seconds (Date.parse would read a year 2001 date)');
  assert.equal(parseRetryAfter('-1', now), null);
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
  slowRefusals = 1;
  // When each request is let go, not when it arrives: one that is a little late on its way makes the gap after it look too short.
  const sent: number[] = [];
  const { fetch } = globalThis;
  globalThis.fetch = (...request) => {
    sent.push(Date.now());
    return fetch(...request);
  };
  try {
    await providerFetch('mmslow', `${base}/slow/a`, { ttlHours: 0 });
    await Promise.all(['b', 'c', 'd'].map((k) => providerFetch('mmslow', `${base}/slow/${k}`, { ttlHours: 0 })));
  } finally {
    globalThis.fetch = fetch;
  }
  const gaps = gapsOf(sent).slice(1); // the first gap is the hold itself
  assert.equal(gaps.length, 3);
  assert.ok(gaps.every((g) => g >= 115), `gaps ${gaps} after the hold, expected twice the 60 ms minimum`);
  setProviderHttpOptions('mmslow', null);
});

test('a request waits for holds at most its limit in all, not per try', async () => {
  setProviderHttpOptions('mmtotal', { base, minIntervalMs: 0, holdMs: 450 });
  const saved = { ...holdWaitLimits };
  holdWaitLimits.request = 1000;
  hits.length = 0;
  refuse.total = 3;
  try {
    const t = Date.now();
    const e = await failure(providerFetch('mmtotal', `${base}/total/a`, { ttlHours: 0 }));
    const took = Date.now() - t;
    assert.ok(e instanceof ProviderError && e.status === 503 && !e.held && isUnavailable(e), String(e));
    assert.equal(timesOf('/total/').length, 2, 'the third try would have waited past the limit (450 + 900 ms): not sent');
    assert.ok(took < 1000, `the call took ${took} ms, its limit is 1000 ms`);
  } finally {
    Object.assign(holdWaitLimits, saved);
    refuse.total = 0;
    setProviderHttpOptions('mmtotal', null);
  }
});

test('a Retry-After of 0 or a date already past still holds the service, longer each time', async () => {
  setProviderHttpOptions('mmzero', { base, minIntervalMs: 0, holdMs: 50 });
  hits.length = 0;
  zeroRefusals = 2;
  const r = await providerFetch('mmzero', `${base}/zero/a`, { ttlHours: 0 });
  assert.equal(r.status, 200);
  const gaps = gapsOf(timesOf('/zero/'));
  assert.equal(gaps.length, 2);
  assert.ok(gaps[0] >= 45 && gaps[1] >= 95, `retries after ${gaps} ms, expected at least 50 and 100`);
  setProviderHttpOptions('mmzero', null);
});

test('single refusals between runs of answers do not pile up: each hold starts from the first step and a busy loop skips nothing', async () => {
  setProviderHttpOptions('mmdecay', { base, minIntervalMs: 0, holdMs: 50 });
  const saved = { ...holdWaitLimits };
  holdWaitLimits.request = 300;
  hits.length = 0;
  decayCount = 0;
  try {
    let next = 0;
    let failed = 0;
    const worker = async () => {
      while (next < 60) {
        const i = next++;
        await providerFetch('mmdecay', `${base}/decay/${i}`, { ttlHours: 0 }).catch(() => failed++);
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    assert.equal(failed, 0, 'no lookup failed or was left unsent');
    const times = timesOf('/decay/');
    assert.equal(times.length, 66, 'six refusals (every 10th request), each tried again');
    // Without decay the holds would go 50, 100, 200, 400, 800 ms (16 × the first step at the 5th refusal).
    const afterRefusal = [10, 20, 30, 40, 50, 60].map((n) => times[n] - times[n - 1]);
    assert.ok(afterRefusal.every((g) => g >= 45 && g < 200), `gaps after each refusal: ${afterRefusal} ms, expected about 50`);
  } finally {
    Object.assign(holdWaitLimits, saved);
    setProviderHttpOptions('mmdecay', null);
  }
});

test('a run of refusals that ended without an answer is dropped after 10 quiet minutes: the next one starts from the first step, with a WARN', async () => {
  setProviderHttpOptions('mmstale', { base, minIntervalMs: 0, holdMs: 20 });
  hits.length = 0;
  await withClock(async (at) => {
    refuse.stale = Infinity;
    for (let i = 0; i < 6; i++) {
      at(i * 1000);
      await refusedOnce('mmstale', `stale/${i}`); // holds 20 … 640 ms; the job gives up without an answer
    }
    assert.equal(warnsAbout('mmstale').length, 1);
    refuse.stale = 1;
    at(5000 + 11 * 60_000);
    const r = await providerFetch('mmstale', `${base}/stale/morning`, { ttlHours: 0 });
    assert.equal(r.status, 200);
    const gap = gapsOf(timesOf('/stale/morning'))[0];
    assert.ok(gap >= 15 && gap < 300, `the morning retry waited ${gap} ms; the first step is 20 ms (the night's 7th would be 1280)`);
    assert.equal(warnsAbout('mmstale').length, 2, 'the new run is logged again');
  });
  refuse.stale = 0;
  setProviderHttpOptions('mmstale', null);
});

test('an answer long after a run of refusals ended without one does not carry that run on', async () => {
  setProviderHttpOptions('mmstale2', { base, minIntervalMs: 0, holdMs: 20 });
  hits.length = 0;
  await withClock(async (at) => {
    refuse.stale2 = Infinity;
    for (let i = 0; i < 6; i++) {
      at(i * 1000);
      await refusedOnce('mmstale2', `stale2/${i}`);
    }
    refuse.stale2 = 0;
    at(5000 + 11 * 60_000);
    assert.equal((await providerFetch('mmstale2', `${base}/stale2/answer`, { ttlHours: 0 })).status, 200);
    refuse.stale2 = 1;
    at(5000 + 16 * 60_000);
    assert.equal((await providerFetch('mmstale2', `${base}/stale2/later`, { ttlHours: 0 })).status, 200);
    const gap = gapsOf(timesOf('/stale2/later'))[0];
    assert.ok(gap >= 15 && gap < 300, `the retry waited ${gap} ms; the first step is 20 ms (the night's 7th would be 1280)`);
  });
  refuse.stale2 = 0;
  setProviderHttpOptions('mmstale2', null);
});

test('a run of refusals that starts too soon after a WARN is still logged as a WARN once it goes on past 10 minutes', async () => {
  setProviderHttpOptions('mmlate', { base, minIntervalMs: 0, holdMs: 20 });
  await withClock(async (at) => {
    refuse.late = Infinity;
    await refusedOnce('mmlate', 'late/a');
    refuse.late = 0;
    at(1000);
    assert.equal((await providerFetch('mmlate', `${base}/late/b`, { ttlHours: 0 })).status, 200);
    assert.equal(warnsAbout('mmlate').length, 1);
    assert.equal(backAgain('mmlate').length, 1);
    // A second run from 2 min: within 10 min of the WARN, so not logged at first.
    refuse.late = Infinity;
    for (const min of [2, 4, 6, 8, 9.5]) {
      at(min * 60_000);
      await refusedOnce('mmlate', `late/${min}`);
    }
    assert.equal(warnsAbout('mmlate').length, 1, 'not yet');
    at(10 * 60_000 + 1000);
    await refusedOnce('mmlate', 'late/10');
    const warns = warnsAbout('mmlate');
    assert.equal(warns.length, 2, warns.join('\n'));
    assert.match(warns[1], /mmlate: unavailable \(HTTP 503\); still refusing after 8 min/);
    at(11 * 60_000);
    await refusedOnce('mmlate', 'late/11');
    assert.equal(warnsAbout('mmlate').length, 2, 'once per 10 min');
    refuse.late = 0;
    at(11.5 * 60_000);
    assert.equal((await providerFetch('mmlate', `${base}/late/c`, { ttlHours: 0 })).status, 200);
    const back = backAgain('mmlate');
    assert.equal(back.length, 2, 'its end is logged too');
    assert.match(back[1], /answering again after 9 min 30 s/);
  });
  setProviderHttpOptions('mmlate', null);
});

test('TMDB calls made at the same time are spaced, not sent in one burst', async () => {
  settings.updateSettings({ tmdbApiKey: 'test-key' });
  hits.length = 0;
  await Promise.all(['1', '2', '3', '4', '5'].map((id) => tmdb.tvExternalIds(id)));
  const times = hits.filter((h) => h.path.startsWith('/3/')).map((h) => h.at).sort((a, b) => a - b);
  assert.equal(times.length, 5);
  assert.ok(times[4] - times[0] >= 100, `5 calls over ${times[4] - times[0]} ms`);
});
