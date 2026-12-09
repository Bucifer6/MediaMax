// Online artist facts share the metadata fetcher's MusicBrainz queue: two queues of one request a second each made
// MusicBrainz answer 503 while a music library's metadata was being fetched. The MusicBrainz server is a local mock.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const { setProviderHttpOptions, providerFetch, baseUrl } = await import('../src/services/metadata/http.ts');
const { getSettings, updateSettings } = await import('../src/services/settings.ts');
const { artistFacts } = await import('../src/services/facts.ts');

const hits: { path: string; at: number }[] = [];
const server = http.createServer((req, res) => {
  hits.push({ path: req.url ?? '', at: Date.now() });
  res.setHeader('Content-Type', 'application/json');
  if (req.url?.startsWith('/ws/2/artist?')) {
    res.end(JSON.stringify({ artists: [{ id: 'a1b2c3d4-0000-0000-0000-000000000001', name: 'Test Band', score: 100 }] }));
  } else if (req.url?.startsWith('/ws/2/artist/')) {
    res.end(JSON.stringify({ type: 'Group', area: { name: 'Romania' }, 'life-span': { begin: '1999' } }));
  } else res.end(JSON.stringify({ artists: [] }));
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const GAP = 250;
setProviderHttpOptions('musicbrainz', { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}/ws/2`, minIntervalMs: GAP });
after(() => {
  setProviderHttpOptions('musicbrainz', null);
  server.close();
});

test('artist facts go through the shared MusicBrainz queue, never alongside the metadata fetcher', async () => {
  updateSettings({ ai: { ...getSettings().ai!, onlineFacts: true } });
  // A metadata lookup and a facts lookup at the same moment: every request still keeps the one-queue gap.
  const meta = providerFetch('musicbrainz', `${baseUrl('musicbrainz')}/artist?query=x&fmt=json`, { ttlHours: 0 });
  const facts = await artistFacts('Test Band', null, 10_000);
  await meta;
  assert.deepEqual(facts && { type: facts.type, area: facts.area, beginYear: facts.beginYear }, { type: 'Group', area: 'Romania', beginYear: 1999 });
  assert.equal(hits.length, 3, hits.map((h) => h.path).join(', '));
  // The queue spaces sends; arrivals jitter a little. Two separate queues would put requests ~0 ms apart.
  for (let i = 1; i < hits.length; i++) assert.ok(hits[i].at - hits[i - 1].at >= GAP * 0.7,`gap ${hits[i].at - hits[i - 1].at} ms before ${hits[i].path}`);
});
