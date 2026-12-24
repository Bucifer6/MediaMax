// Native HLS (player/engine.ts): browsers without Media Source Extensions (iPhone Safari before iOS 17.1) play HLS in
// the element itself. A stream that fails there must reach onFatal, or the players never reconnect or show an error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachStream } from '../src/player/engine.ts';

class FakeMedia extends EventTarget {
  src = '';
  currentTime = 0;
  error: { message: string; code?: number } | null = null;
  pause() {}
  removeAttribute(name: string) {
    if (name === 'src') this.src = '';
  }
  load() {}
}

test('native HLS: a stream error is fatal for the player, and is not reported after destroy', async (t) => {
  const g = globalThis as unknown as { document?: unknown };
  const had = 'document' in g;
  const prev = g.document;
  // hls.js isn't supported without MSE (as in node), and the element says it plays HLS itself.
  g.document = { createElement: () => ({ canPlayType: (type: string) => (type === 'application/vnd.apple.mpegurl' ? 'maybe' : '') }) };
  t.after(() => {
    if (had) g.document = prev;
    else delete g.document;
  });
  const el = new FakeMedia();
  const fatals: [string, string][] = [];
  const a = await attachStream(el as unknown as HTMLMediaElement, { isHls: true, url: '/stream/master.m3u8', mimeType: 'application/vnd.apple.mpegurl' } as never, {
    onFatal: (kind, msg) => fatals.push([kind, msg]),
  });
  assert.equal(a.engine, 'native-hls');
  assert.equal(el.src, '/stream/master.m3u8');
  el.error = { message: 'segment 404' };
  el.dispatchEvent(new Event('error'));
  assert.deepEqual(fatals, [['hls', 'segment 404']]);
  a.destroy();
  assert.equal(el.src, '');
  el.dispatchEvent(new Event('error'));
  assert.equal(fatals.length, 1, 'no report once the stream is gone');
});

test('a growing movie starts at its requested stream time, without affecting live TV or later seeks', async (t) => {
  const g = globalThis as unknown as { document?: unknown };
  const prev = g.document;
  g.document = { createElement: () => ({ canPlayType: () => 'maybe' }) };
  t.after(() => { if (prev === undefined) delete g.document; else g.document = prev; });
  for (const [startPosition, live, expected] of [[0, false, 0], [95, false, 95], [0, true, 480]] as const) {
    const el = new FakeMedia();
    const a = await attachStream(el as unknown as HTMLMediaElement, { isHls: true, url: '/film.m3u8' } as never,
      { onFatal: () => assert.fail(), startPosition, live });
    el.currentTime = 480;
    el.dispatchEvent(new Event('playing'));
    assert.equal(el.currentTime, expected);
    el.currentTime = 900;
    el.dispatchEvent(new Event('playing'));
    assert.equal(el.currentTime, 900);
    a.destroy();
  }
});

test('the element says whether it could not decode the stream or not load it', async (t) => {
  const g = globalThis as unknown as { document?: unknown };
  const prev = g.document;
  g.document = { createElement: () => ({ canPlayType: () => 'maybe' }) };
  t.after(() => { if (prev === undefined) delete g.document; else g.document = prev; });
  for (const isHls of [true, false]) {
    const el = new FakeMedia();
    const told: unknown[] = [];
    await attachStream(el as unknown as HTMLMediaElement, { isHls, url: isHls ? '/film.m3u8' : '/film.mp4', mimeType: 'video/mp4' } as never,
      { onFatal: (kind, _msg, why) => told.push([kind, why?.decode]) });
    // MEDIA_ERR_NETWORK, MEDIA_ERR_DECODE, MEDIA_ERR_SRC_NOT_SUPPORTED (also a 404).
    for (const code of [2, 3, 4]) {
      el.error = { message: '', code };
      el.dispatchEvent(new Event('error'));
    }
    const kind = isHls ? 'hls' : 'native';
    assert.deepEqual(told, [[kind, false], [kind, true], [kind, false]]);
  }
});
