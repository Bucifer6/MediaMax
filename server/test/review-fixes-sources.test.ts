// Review fixes for external sources: resolver runs are rationed on every route and shared per token, used tokens
// survive the per-user cap, profiles inherit the owner's switch (never Kids), forwarding headers are dropped,
// subtitles go through the server as WebVTT, and safeFetch drops credentials on a cross-origin redirect.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const { createUser, getUser } = await import('../src/services/auth.ts');
const { createProfile } = await import('../src/services/profiles.ts');
const src = await import('../src/services/sources.ts');
const { safeFetch } = await import('../src/util/net.ts');

let seen: http.IncomingHttpHeaders = {};
const target = http.createServer((req, res) => {
  seen = req.headers;
  res.end('ok');
});
let targetBase = '';
const origin = http.createServer((req, res) => {
  if (req.url === '/cross') res.writeHead(302, { Location: `${targetBase}/x` });
  else if (req.url === '/same') res.writeHead(302, { Location: '/landed' });
  else {
    seen = req.headers;
    res.writeHead(200);
  }
  res.end();
});
let originBase = '';

let resolverCalls = 0;
let allowed: ReturnType<typeof getUser>;
const regs: (() => void)[] = [];

before(async () => {
  await new Promise<void>((r) => target.listen(0, '127.0.0.1', r));
  await new Promise<void>((r) => origin.listen(0, '127.0.0.1', r));
  targetBase = `http://127.0.0.1:${(target.address() as AddressInfo).port}`;
  originBase = `http://127.0.0.1:${(origin.address() as AddressInfo).port}`;
  allowed = getUser((await createUser({ username: 'rf-allowed', password: 'pass1234', allowExternalSources: true })).id);
  const p = src.sourcesContext('rf.p');
  p.api.registerStreamProvider({
    id: 'p', name: 'P',
    streams: async (q) => (q.imdbId === 'tt0000001'
      ? Array.from({ length: 100 }, (_, i) => ({ name: `s${i}`, url: `https://example.invalid/${i}.mp4` }))
      : [{
        name: 'torrent', resolve: { kind: 'infohash', value: 'a'.repeat(40) },
        headers: { 'X-Token': 't', 'X-Forwarded-For': '1.2.3.4', 'X-Real-IP': '1.2.3.4', Forwarded: 'for=1.2.3.4', Host: 'evil' },
        subtitles: [{ url: 'http://insecure/a.srt' }, { url: 'https://subs.example/b.srt', language: 'en' }],
      }]),
  });
  const r = src.sourcesContext('rf.r');
  r.api.registerResolver({
    id: 'r', name: 'R', kinds: ['infohash'],
    resolve: async () => {
      resolverCalls++;
      await new Promise((ok) => setTimeout(ok, 50));
      return { url: 'https://example.invalid/resolved.mp4' };
    },
  });
  regs.push(p.unregister, r.unregister);
});
after(() => {
  regs.forEach((u) => u());
  target.close();
  origin.close();
});

const torrentQ = { type: 'movie' as const, imdbId: 'tt0000002', tmdbId: null, title: 'T', year: null };

test('resolveToken: one resolver run for parallel requests, charged to the resolve budget', async () => {
  src.resetSourceLimits();
  const t = (await src.findStreams(allowed, torrentQ, null)).streams[0].token;
  const all = await Promise.all([src.resolveToken(allowed, t), src.resolveToken(allowed, t), src.playFor(allowed, t)]);
  assert.equal(resolverCalls, 1);
  assert.equal(all[0].url, 'https://example.invalid/resolved.mp4');
  for (let i = 0; i < 29; i++) src.takeBudget(allowed.id, 'resolve');
  const t2 = (await src.findStreams(allowed, torrentQ, null)).streams[0].token;
  await assert.rejects(() => src.resolveToken(allowed, t2), /Too many/, 'play / speed test cannot bypass the budget');
  await src.resolveToken(allowed, t);
  assert.equal(resolverCalls, 1, 'a resolved token is cached, not charged again');
  src.resetSourceLimits();
});

test('provider headers: no forwarding / Host headers; subtitles proxied by the server', async () => {
  src.resetSourceLimits();
  const t = (await src.findStreams(allowed, torrentQ, null)).streams[0].token;
  const r = await src.resolveToken(allowed, t);
  assert.deepEqual(Object.keys(r.headers), ['X-Token']);
  const play = await src.playFor(allowed, t);
  assert.deepEqual(play.subtitles, [{ url: `/api/v1/sources/subtitle/${t}/0`, language: 'en' }]);
  await assert.rejects(() => src.sourceSubtitle(allowed, t, 1), /not found/i, 'the http one was dropped');
  await assert.rejects(() => src.sourceSubtitle({ ...allowed, isKids: true }, t, 0), /Kids/);
});

test('SRT → WebVTT', () => {
  assert.equal(src.toWebVtt('﻿1\r\n00:00:01,500 --> 00:00:02,000\r\nHello\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,250\r\nWorld\r\n'),
    'WEBVTT\n\n00:00:01.500 --> 00:00:02.000\nHello\n\n00:00:03.000 --> 00:00:04.250\nWorld\n');
  assert.equal(src.toWebVtt('WEBVTT\n\n00:01.000 --> 00:02.000\nx\n'), 'WEBVTT\n\n00:01.000 --> 00:02.000\nx\n');
});

test('per-user token cap evicts idle tokens, never one in use', async () => {
  const q = { type: 'movie' as const, imdbId: 'tt0000001', tmdbId: null, title: 'M', year: null };
  const first = (await src.findStreams(allowed, q, null)).streams;
  for (let i = 0; i < 5; i++) await src.findStreams(allowed, q, null);
  await src.resolveToken(allowed, first[0].token); // playing
  await src.findStreams(allowed, q, null); // 100 more: the cap evicts the oldest
  await src.resolveToken(allowed, first[0].token);
  await assert.rejects(() => src.resolveToken(allowed, first[1].token), /expired/);
});

test('profiles inherit the owner account switch; Kids profiles never get it', async () => {
  const off = getUser((await createUser({ username: 'rf-off', password: 'pass1234' })).id);
  const pOn = await createProfile(allowed, allowed.id, { displayName: 'Partner' });
  const pKids = await createProfile(allowed, allowed.id, { displayName: 'Kid', isKids: true });
  const pOff = await createProfile(off, off.id, { displayName: 'Other' });
  assert.equal(getUser(pOn.id).allowExternalSources, true);
  assert.equal(getUser(pKids.id).allowExternalSources, false);
  assert.equal(getUser(pOff.id).allowExternalSources, false);
});

test('safeFetch: credentials and custom headers dropped on a cross-origin redirect, kept on the same origin', async () => {
  process.env.MEDIAMAX_ALLOW_PRIVATE_URLS = '1';
  try {
    const headers = { Authorization: 'Bearer s', Cookie: 'c=1', 'X-Emby-Token': 'tok', Referer: 'r' };
    await (await safeFetch(`${originBase}/cross`, { headers })).text();
    assert.equal(seen.authorization, undefined);
    assert.equal(seen.cookie, undefined);
    assert.equal(seen['x-emby-token'], undefined);
    assert.equal(seen.referer, 'r');
    await (await safeFetch(`${originBase}/same`, { headers })).text();
    assert.equal(seen.authorization, 'Bearer s');
    assert.equal(seen['x-emby-token'], 'tok');
  } finally {
    delete process.env.MEDIAMAX_ALLOW_PRIVATE_URLS;
  }
});
