import { test } from 'node:test';
import assert from 'node:assert/strict';

// Minimal browser globals for the module under test.
const store = new Map<string, string>();
const hist = { length: 3, state: null as unknown, replaced: '' as string, went: 0 };
Object.assign(globalThis, {
  sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
  history: { get length() { return hist.length; }, get state() { return hist.state; }, replaceState: (_s: unknown, _t: string, url: string) => { hist.replaced = url; }, go: (n: number) => { hist.went = n; } },
});
const { captureWrapperHome, switchTvWrapperServer, wrapperStepsBack } = await import('../src/tv/wrapperHome.ts');

test('outside the wrapper apps there is no Switch server', () => {
  captureWrapperHome({ search: '?tv=1', pathname: '/', hash: '' } as Location);
  assert.equal(wrapperStepsBack(), null);
  assert.equal(switchTvWrapperServer(), false);
});

test('wrapper=1 remembers the start page and goes back to it through history', () => {
  hist.length = 3; // [launcher entry?, start page, web app]
  captureWrapperHome({ search: '?tv=1&wrapper=1', pathname: '/', hash: '' } as Location);
  assert.equal(hist.replaced, '/?tv=1');
  assert.equal(wrapperStepsBack(), 1);
  hist.length = 6; // three in-app navigations later
  assert.equal(switchTvWrapperServer(), true);
  assert.equal(hist.went, -4);
});
