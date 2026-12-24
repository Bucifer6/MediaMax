// Pick up where you left off on the phone (src/player/musicResume.ts, a copy of shared/src/musicResume.ts) and how
// the music state wires it: restored paused, nothing loads until Play, Play starts at the saved place.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromSaved, resumeKey, resumeStartMs, toSaved } from '../src/player/musicResume.ts';
import { pluginItem, isPluginItem } from '../src/player/pluginItem.ts';
import { keepReadyIds } from '../src/player/keepReady.ts';

test('a saved queue reads back; the key is per server and profile', () => {
  const now = Date.now();
  const s = toSaved([{ id: 'a', type: 'track' }, { id: 'b', type: 'track' }], 1, 42000, false, now);
  assert.equal(fromSaved(JSON.parse(JSON.stringify(s)), now).queue[1].id, 'b');
  assert.notEqual(resumeKey('srv1', 'u1'), resumeKey('srv2', 'u1'));
  assert.equal(resumeStartMs(42000, 200000), 42000);
});

test('plugin songs keep their ref, so a remembered queue can play them again; they are never kept-ready', () => {
  const it = pluginItem({ ref: 'p:x:1', token: 't', provider: 'p:x', providerName: 'X', kind: 'track', title: 'Song', subtitle: 'Band', album: null, year: null, durationMs: 1000, posterUrl: null, overview: null, live: false, season: null, episode: null });
  assert.equal(it.id, 'ext:p:x:1');
  assert.ok(isPluginItem(it));
  assert.equal(it.grandparentTitle, 'Band');
  const back = fromSaved(JSON.parse(JSON.stringify(toSaved([it], 0, 0, false))));
  assert.equal(back.queue[0].external.ref, 'p:x:1');
  assert.deepEqual(keepReadyIds([{ id: 'a', type: 'track' }, it, { id: 'c', type: 'track' }], 0, 'off', 5, () => false), ['c']);
});

test('the music state restores paused and loads only on Play', () => {
  const src = readFileSync(new URL('../src/state/music.tsx', import.meta.url), 'utf8');
  assert.match(src, /if \(parkedRef\.current\.id === current\.id\) return;/, 'the load effect waits for Play');
  assert.match(src, /startOverride\.current = \{ id: item\.id, ms: resumeStartMs\(parked\.ms, item\.durationMs\) \}/, 'at the kept place');
  assert.match(src, /stRef\.current\.queue\.length\) return;/, 'something already playing wins over the restore');
});
