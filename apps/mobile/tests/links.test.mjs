import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { sameOrigin } from '../src/api/client.ts';
import { isWebLink, linkServer, passwordCheck, sameServer } from '../src/utils/links.ts';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('linkServer takes the first trimmed value', () => {
  assert.equal(linkServer(undefined), '');
  assert.equal(linkServer(' https://media.example.com '), 'https://media.example.com');
  assert.equal(linkServer(['http://a', 'http://b']), 'http://a');
});

test('sameServer ignores scheme, case and trailing slashes', () => {
  assert.ok(sameServer('https://Media.example.com/', 'http://media.example.com'));
  assert.ok(sameServer('192.168.1.5:8096', 'http://192.168.1.5:8096//'));
  assert.ok(!sameServer('https://a.example.com', 'https://b.example.com'));
  assert.ok(!sameServer('', 'https://a.example.com'));
});

test('passwordCheck follows the web rules', () => {
  assert.deepEqual(passwordCheck('', ''), { tooShort: false, mismatch: false, ok: false });
  assert.deepEqual(passwordCheck('short', ''), { tooShort: true, mismatch: false, ok: false });
  assert.deepEqual(passwordCheck('longenough', 'longenougX'), { tooShort: false, mismatch: true, ok: false });
  assert.deepEqual(passwordCheck('longenough', 'longenough'), { tooShort: false, mismatch: false, ok: true });
});

/** addServer of session.tsx, run with stand-ins: what it answers, what is saved, which sign-ins it removed. */
async function addServer(input, opts, { saved, answers }) {
  const src = read('../src/state/session.tsx');
  const from = src.indexOf('const addServer = useCallback(') + 'const addServer = useCallback('.length;
  const body = stripTypeScriptTypes(`const f = ${src.slice(from, src.indexOf('[device, activate, persistServers]', from)).trim().replace(/,$/, '')};`);
  const serversRef = { current: saved };
  const removed = [];
  const deps = {
    device: {}, serversRef, sameOrigin, Platform: { OS: 'android' }, tr: (key) => key,
    probeServer: async (url) => ({ baseUrl: url, info: answers }),
    secureRemove: async (k) => removed.push(k), setJSON: async () => {}, forgetRecentSearches: async () => {},
    tokenKey: (id) => `token:${id}`, userKey: (id) => `user:${id}`,
    persistServers: async (list) => (serversRef.current = list), setUser() {}, setStatus() {}, activate: async () => {},
  };
  const run = new Function(...Object.keys(deps), `${body}; return f;`)(...Object.values(deps));
  const error = await run(input, opts).then(() => null, (e) => e.message);
  return { error, servers: serversRef.current, removed };
}

test('a link never changes the address of a saved server; adding it by hand does', async () => {
  const saved = [{ id: 'srv', name: 'Home', url: 'https://home.example.com', userName: 'Ana' }];
  const answers = { id: 'srv', name: 'Home' };
  const link = await addServer('https://other.example.com', { fromLink: true }, { saved, answers });
  assert.equal(link.error, 'app.connect.linkSavedServer');
  assert.deepEqual(link.servers, saved);
  assert.deepEqual(link.removed, []);

  // By hand: the server moved, and is signed in to again.
  const typed = await addServer('https://other.example.com', undefined, { saved, answers });
  assert.equal(typed.error, null);
  assert.equal(typed.servers[0].url, 'https://other.example.com');
  assert.deepEqual(typed.removed, ['token:srv']);

  // A link to the saved address, or to a server that isn't saved, connects.
  const same = await addServer('https://home.example.com', { fromLink: true }, { saved, answers });
  assert.equal(same.error, null);
  assert.deepEqual(same.removed, []);
  const other = await addServer('https://new.example.com', { fromLink: true }, { saved, answers: { id: 'new', name: 'New' } });
  assert.equal(other.error, null);
  assert.deepEqual(other.servers.map((s) => s.url), ['https://new.example.com', 'https://home.example.com']);

  assert.match(read('../src/components/AccountLink.tsx'), /addServer\(target, \{ fromLink: true \}\)/);
});

test('only web addresses open from the plugin catalogue and the download managers', () => {
  for (const url of ['https://example.com/x', 'http://192.168.1.5:7878/wiki', 'HTTPS://example.com']) assert.ok(isWebLink(url), url);
  for (const url of ['javascript:alert(1)', 'intent://x#Intent;end', 'file:///etc/hosts', 'tel:123', 'example.com', ' https://example.com', '', null, undefined, 7]) assert.ok(!isWebLink(url), String(url));
  for (const page of ['plugins', 'downloads']) assert.match(read(`../app/admin/${page}.tsx`), /const open = \(url: string\) => \{\n  if \(isWebLink\(url\)\) void Linking\.openURL\(url\)/, page);
});

test('music sends the sign-in only to the server itself, on every way a song is loaded', () => {
  const src = read('../src/state/music.tsx');
  assert.doesNotMatch(src, /\.headers\(false\)/);
  assert.equal(src.match(/headersFor\(/g).length, 2);
});
