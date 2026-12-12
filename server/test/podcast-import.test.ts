// Podcasts: an episode whose file URL doesn't parse is skipped instead of failing the whole feed, and an OPML import
// subscribes a few feeds at a time instead of one after another.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.MEDIAMAX_ALLOW_PRIVATE_URLS = '1'; // the feeds are served from 127.0.0.1
const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { parseFeed } = await import('../src/services/podcasts.ts');
const { buildApp } = await import('../src/app.ts');

const feed = (title: string, urls: string[]) => `<?xml version="1.0"?><rss><channel><title>${title}</title>${urls
  .map((u, n) => `<item><title>Episode ${n}</title><guid>${title}-${n}</guid><enclosure url="${u}" type="audio/mpeg" length="1"/></item>`).join('')}</channel></rss>`;
const BAD = feed('Bad Link', ['http://[bad/one.mp3', 'https://example.com/two.mp3']);

let inFlight = 0;
let most = 0;
const server = http.createServer((req, res) => {
  inFlight++;
  most = Math.max(most, inFlight);
  setTimeout(() => {
    inFlight--;
    const m = /^\/feed\/(\w+)\.xml$/.exec(req.url ?? '');
    if (!m) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': 'application/rss+xml' }).end(m[1] === 'bad' ? BAD : feed(`Show ${m[1]}`, [`https://example.com/${m[1]}.mp3`]));
  }, 150);
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const user = await createUser({ username: 'podimp', password: 'pass1234' });
const headers = { authorization: `Bearer ${issueToken(user.id, { deviceId: 'pi', deviceName: 'test', platform: 'web' }).token}` };
const app = await buildApp();
after(async () => {
  await app.close();
  server.close();
});

test("an episode whose file URL doesn't parse is skipped; the rest of the feed is kept", async () => {
  assert.deepEqual(parseFeed(BAD).episodes.map((e) => e.url), ['https://example.com/two.mp3']);
  const r = await app.inject({ method: 'POST', url: '/api/v1/podcasts', headers, payload: { feedUrl: `${base}/feed/bad.xml` } });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().episodeCount, 1);
});

test('an OPML import subscribes a few feeds at a time and reports each one', async () => {
  most = 0;
  const names = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8'];
  const outlines = [...names.map((n) => `${base}/feed/${n}.xml`), `${base}/missing-1`, `${base}/feed/bad.xml`, `${base}/missing-2`]
    .map((u) => `<outline type="rss" xmlUrl="${u}"/>`).join('');
  const t0 = Date.now();
  const r = await app.inject({ method: 'POST', url: '/api/v1/podcasts/import', headers, payload: { opml: `<opml><body>${outlines}</body></opml>` } });
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual(r.json(), { added: 8, skipped: 1, failed: [`${base}/missing-1`, `${base}/missing-2`] });
  assert.ok(most > 1 && most <= 4, `${most} at once`);
  assert.ok(Date.now() - t0 < 11 * 150, 'faster than one after another');
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) n FROM podcast_feeds WHERE created_by = ?', user.id)!.n, 9);
});
