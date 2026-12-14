// The Smart TV launcher page (tv/shared/start.js, packaged into the Samsung, LG and Hisense apps): which addresses it
// tries for what was typed. The real script runs in a sandbox; every server check fails, so it tries them all in order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../../tv/shared/start.js', import.meta.url), 'utf8');

function launcher() {
  const tried: string[] = [];
  const el = () => ({ value: '', textContent: '', focus() {}, click() {}, addEventListener() {}, onclick: null as null | (() => void) });
  const els: Record<string, ReturnType<typeof el>> = { url: el(), err: el(), go: el() };
  const store = () => ({ getItem: () => null, setItem() {}, removeItem() {} });
  class XMLHttpRequest {
    onerror: (() => void) | null = null;
    ontimeout: (() => void) | null = null;
    open(_method: string, url: string) { tried.push(url.replace(/\/api\/v1\/system\/info$/, '')); }
    send() { this.onerror?.(); }
    abort() {}
  }
  vm.runInNewContext(source, {
    URL, XMLHttpRequest, navigator: { userAgent: 'test' }, location: { search: '', protocol: 'file:' },
    localStorage: store(), sessionStorage: store(), window: { addEventListener() {}, location: {} },
    document: { getElementById: (id: string) => els[id], addEventListener() {}, activeElement: null },
  });
  return (typed: string) => {
    tried.length = 0;
    els.url.value = typed;
    els.go.onclick!();
    return { tried: [...tried], error: els.err.textContent };
  };
}

test('a server on the internet is tried over https only, never plain http, unless http:// is typed', () => {
  const type = launcher();
  assert.deepEqual(type('vibe.example.com').tried, ['https://vibe.example.com']);
  assert.deepEqual(type('vibe.example.com:8920').tried, ['https://vibe.example.com:8920']);
  assert.deepEqual(type('vibe.example.com:443').tried, ['https://vibe.example.com']);
  assert.deepEqual(type('vibe.example.com:80').tried, ['https://vibe.example.com'], ':80 is http\'s port: https on its own');
  assert.match(type('vibe.example.com').error, /type http:\/\/ in front/, 'says how to reach a plain-http home server');
  assert.deepEqual(type('203.0.113.10').tried, ['https://203.0.113.10'], 'a public IP (here a documentation address) is on the internet too');
  assert.match(type('vibe.example.com').error, /answers over https:\/\//);
  assert.deepEqual(type('http://vibe.example.com:8484').tried, ['http://vibe.example.com:8484'], 'typed http:// is honoured');
  assert.deepEqual(type('https://vibe.example.com').tried, ['https://vibe.example.com']);
});

test('a home-network address is tried over plain http on the default port, as before', () => {
  const type = launcher();
  assert.deepEqual(type('192.168.1.20').tried, ['http://192.168.1.20:8484']);
  assert.deepEqual(type('10.0.0.5').tried, ['http://10.0.0.5:8484']);
  assert.deepEqual(type('172.20.1.2').tried, ['http://172.20.1.2:8484']);
  assert.deepEqual(type('100.100.1.2').tried, ['http://100.100.1.2:8484'], 'Tailscale addresses');
  assert.deepEqual(type('nas.local').tried, ['http://nas.local:8484']);
  assert.deepEqual(type('media').tried, ['http://media:8484']);
  assert.deepEqual(type('[fd00::5]').tried, ['http://[fd00::5]:8484']);
  assert.deepEqual(type('nas.tail1234.ts.net').tried, ['http://nas.tail1234.ts.net:8484'], 'Tailscale names');
  assert.deepEqual(type('nas.localdomain').tried, ['http://nas.localdomain:8484']);
  assert.deepEqual(type('nas.tail1234.ts.net:8096').tried, ['http://nas.tail1234.ts.net:8096', 'https://nas.tail1234.ts.net:8096']);
  assert.deepEqual(type('192.168.1.20:8096').tried, ['http://192.168.1.20:8096', 'https://192.168.1.20:8096']);
  assert.match(type('192.168.1.20').error, /same network/);
  assert.deepEqual(type('172.32.1.2').tried, ['https://172.32.1.2'], 'just outside the private range');
});
