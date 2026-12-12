// Provider rate limits: a 429 holds back every request to that service, and TMDB calls made together are spaced.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const hits: { path: string; at: number }[] = [];
let limited = 0;
const mock = http.createServer((req, res) => {
  hits.push({ path: req.url ?? '', at: Date.now() });
  if (req.url?.startsWith('/limited/') && limited++ === 0) {
    res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '1' });
    return res.end('{"error":"slow down"}');
  }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end('{"ok":true}');
});
await new Promise<void>((r) => mock.listen(0, '127.0.0.1', () => r()));
after(() => mock.close());
const base = `http://127.0.0.1:${(mock.address() as AddressInfo).port}`;
process.env.MEDIAMAX_TMDB_API_BASE = `${base}/3`;

const { providerFetch, setProviderHttpOptions } = await import('../src/services/metadata/http.ts');
const settings = await import('../src/services/settings.ts');
const tmdb = await import('../src/services/metadata/tmdb.ts');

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

test('TMDB calls made at the same time are spaced, not sent in one burst', async () => {
  settings.updateSettings({ tmdbApiKey: 'test-key' });
  hits.length = 0;
  await Promise.all(['1', '2', '3', '4', '5'].map((id) => tmdb.tvExternalIds(id)));
  const times = hits.filter((h) => h.path.startsWith('/3/')).map((h) => h.at).sort((a, b) => a - b);
  assert.equal(times.length, 5);
  assert.ok(times[4] - times[0] >= 100, `5 calls over ${times[4] - times[0]} ms`);
});
