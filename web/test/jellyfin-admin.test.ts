// Jellyfin apps admin page helpers (run: npm test -w web).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { JellyfinWebState } from '@mediamax/shared';
import { mb, webLine, webPercent } from '../src/admin/jellyfinWeb.ts';

const w = (o: Partial<JellyfinWebState>): JellyfinWebState => ({ state: 'idle', received: 0, total: 0, error: null, version: '12.4.0', installedVersion: null, source: null, ...o });
test('webPercent', () => {
  assert.equal(webPercent(w({ state: 'downloading', received: 149_210_308, total: 298_420_617, source: 'download' })), 50);
  assert.equal(webPercent(w({ state: 'downloading', received: 5, source: 'download' })), null);
  assert.equal(webPercent(w({ state: 'ready', installedVersion: '12.4.0' })), 100);
  assert.equal(webPercent(w({})), null);
});
test('mb', () => { assert.equal(mb(298_420_617), '284.6'); assert.equal(mb(0), '0.0'); });
test('webLine: offline copies say checking; an older installed version says update', () => {
  assert.equal(webLine(w({ state: 'downloading', source: 'upload' })), 'checking');
  assert.equal(webLine(w({ state: 'downloading', source: 'file' })), 'checking');
  assert.equal(webLine(w({ state: 'downloading', source: 'download' })), 'downloading');
  assert.equal(webLine(w({ installedVersion: '12.3.0' })), 'update');
  assert.equal(webLine(w({ state: 'error', error: 'x', installedVersion: '12.3.0' })), 'update');
  assert.equal(webLine(w({ state: 'error', error: 'x' })), 'error');
});
test('the offline copy file input has an accessible name', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../src/admin/JellyfinApps.tsx', import.meta.url), 'utf8');
  const input = /<input\b[^>]*type="file"[^>]*>/.exec(src)?.[0];
  assert.ok(input, 'file input not found');
  assert.match(input, /aria-label=\{tr\('admin\.jellyfin\.web\.file'\)\}/);
});
test('the copy on the server: no typed path; the page names the fixed file and the request sends no body', async () => {
  const fs = await import('node:fs');
  const page = fs.readFileSync(new URL('../src/admin/JellyfinApps.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /admin\.jellyfin\.web\.path'/);
  assert.match(page, /tr\('admin\.jellyfin\.web\.offlinePath', \{ path: st\.offlinePath \}\)/);
  const endpoints = fs.readFileSync(new URL('../src/api/endpoints.ts', import.meta.url), 'utf8');
  assert.match(endpoints, /jellyfinWebFromFile: \(\) => http\.post<JellyfinWebState>\('\/admin\/jellyfin\/web\/from-file'\)/);
});
