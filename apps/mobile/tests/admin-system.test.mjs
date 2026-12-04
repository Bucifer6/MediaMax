import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  activeBanCount,
  addToList,
  barHeights,
  confirmWordMatches,
  connectionCheck,
  durationLabel,
  errorRate,
  parseBanDuration,
  plainMarkdown,
  proxySnippets,
  scenarioLabel,
  urlHost,
} from '../src/admin/system.ts';

test('proxySnippets fills in the domain and upstream', () => {
  const list = proxySnippets('media.example.com', 'vibe:8484');
  assert.deepEqual(
    list.map((s) => s.id),
    ['nginx', 'caddy', 'traefik', 'npm', 'apache', 'haproxy', 'cloudflared'],
  );
  assert.match(list[0].code, /server_name media\.example\.com;/);
  assert.match(list[0].code, /proxy_pass http:\/\/vibe:8484;/);
  const npm = list.find((s) => s.id === 'npm').code;
  assert.match(npm, /http {2}\/ {2}vibe/);
  assert.match(npm, /Port: +8484/);
  // A half-typed address does not throw.
  assert.ok(proxySnippets('x', 'vibe:').length === 7);
});

test('urlHost and addToList', () => {
  assert.equal(urlHost('https://media.example.com:8443/x'), 'media.example.com:8443');
  assert.equal(urlHost('not a url'), null);
  assert.equal(urlHost(null), null);
  assert.deepEqual(addToList(['loopback'], ' 10.0.0.5, loopback 172.18.0.0/16 '), ['loopback', '10.0.0.5', '172.18.0.0/16']);
  assert.deepEqual(addToList(['a'], '  '), ['a']);
});

test('connectionCheck matches the web admin', () => {
  assert.deepEqual(connectionCheck({ forwardedFor: null, proxyTrusted: false }, 'direct'), { kind: 'direct', tone: 'success' });
  assert.deepEqual(connectionCheck({ forwardedFor: null, proxyTrusted: false }, 'proxy'), { kind: 'proxyButDirect', tone: 'warning' });
  assert.deepEqual(connectionCheck({ forwardedFor: '1.2.3.4', proxyTrusted: true }, 'proxy'), { kind: 'trusted', tone: 'success' });
  assert.deepEqual(connectionCheck({ forwardedFor: '1.2.3.4', proxyTrusted: false }, 'proxy'), { kind: 'untrusted', tone: 'danger' });
  assert.deepEqual(connectionCheck({ forwardedFor: '1.2.3.4', proxyTrusted: false }, 'direct'), { kind: 'untrustedDirectMode', tone: 'warning' });
  assert.deepEqual(connectionCheck({ forwardedFor: '1.2.3.4', proxyTrusted: true }, 'builtin'), { kind: 'trusted', tone: 'success' });
});

test('plainMarkdown keeps the words', () => {
  const md = '## New\n\n- **Faster** scans\n- See [notes](https://x.y) and `npm ci`\n\n\n\n> quoted';
  assert.equal(plainMarkdown(md), 'New\n\n• Faster scans\n• See notes and npm ci\n\nquoted');
  assert.equal(plainMarkdown('a *b* c'), 'a b c');
});

test('confirmWordMatches', () => {
  assert.ok(confirmWordMatches('  Restore ', 'restore'));
  assert.ok(!confirmWordMatches('restor', 'restore'));
  assert.ok(!confirmWordMatches('', ''));
});

test('security numbers', () => {
  assert.equal(activeBanCount({ crowdsec: null, fail2ban: null }), null);
  assert.equal(activeBanCount({ crowdsec: { decisions: [1, 2] }, fail2ban: { jails: [{ currentlyBanned: 3 }, { currentlyBanned: 1 }] } }), 6);
  assert.equal(errorRate(null), 0);
  assert.equal(errorRate({ requests24h: 0, status: { s4xx: 1, s5xx: 1 } }), 0);
  assert.equal(errorRate({ requests24h: 10, status: { s4xx: 2, s5xx: 1 } }), 0.3);
  assert.equal(scenarioLabel('crowdsecurity/ssh-bf'), 'ssh-bf');
  assert.equal(durationLabel('3h59m12.345s'), '3h59m12s');
  assert.deepEqual(parseBanDuration('4h'), { count: 4, unit: 'hours' });
  assert.deepEqual(parseBanDuration('365d'), { count: 365, unit: 'days' });
  assert.equal(parseBanDuration('soon'), null);
  assert.deepEqual(barHeights([0, 5, 10]), [0.02, 0.5, 1]);
  assert.deepEqual(barHeights([0, 0]), [0.02, 0.02]);
});
