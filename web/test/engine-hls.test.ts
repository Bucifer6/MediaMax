// The hls.js branch of player/engine.ts: what goes on after an error, in the video player (`film`) and everywhere else.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import Hls, { type Loader, type LoaderCallbacks, type LoaderContext } from 'hls.js';
import { attachStream, type AttachOptions } from '../src/player/engine.ts';

class FakeMedia extends EventTarget {
  src = '';
  paused = true;
  currentTime = 0;
  error: { message: string; code: number } | null = null;
  plays = 0;
  async play() {
    this.plays++;
    this.paused = false;
    this.dispatchEvent(new Event('play'));
  }
  pause() {
    this.paused = true;
    this.dispatchEvent(new Event('pause'));
  }
  /** As in Chromium: the picture has stopped by the time the error is told, and 'pause' only comes after it. */
  fail(code: number) {
    this.error = { code, message: 'PIPELINE_ERROR_DECODE' };
    this.paused = true;
    this.dispatchEvent(new Event('error'));
    if (this.error) this.dispatchEvent(new Event('pause'));
  }
  /** Another source, as hls.js sets it. */
  load() {
    this.error = null;
    this.paused = true;
    this.currentTime = 0;
  }
}

/** A stream in hls.js, which notes what it is told to do and does nothing. */
async function attach(t: TestContext, opts: Partial<AttachOptions>, levels = 1) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const el = new FakeMedia();
  const done: string[] = [];
  const fatals: unknown[] = [];
  const heard: [string, (event: string, data: object) => void][] = [];
  t.mock.method(Hls, 'isSupported', () => true);
  // Its own parts listen with themselves as the context.
  t.mock.method(Hls.prototype, 'on', (event: string, listener: (event: string, data: object) => void, context?: object) => {
    if (!context) heard.push([event, listener]);
  });
  let hls!: Hls;
  t.mock.method(Hls.prototype, 'loadSource', function (this: Hls) {
    hls = this;
    done.push('loadSource');
  });
  t.mock.method(Hls.prototype, 'attachMedia', () => {});
  t.mock.method(Hls.prototype, 'startLoad', () => done.push('startLoad'));
  t.mock.method(Hls.prototype, 'stopLoad', () => done.push('stopLoad'));
  t.mock.method(Hls.prototype, 'recoverMediaError', () => {
    done.push('recoverMediaError');
    el.load();
  });
  t.mock.getter(Hls.prototype, 'levels', () => Array(levels).fill({}));
  for (const how of ['loadLevel', 'nextLevel', 'currentLevel'] as const) t.mock.setter(Hls.prototype, how, (level: number) => done.push(`${how} ${level}`));
  const attached = await attachStream(el as unknown as HTMLMediaElement, { isHls: true, url: '/film.m3u8' } as never, {
    onFatal: (kind, message, cause) => fatals.push([kind, message, cause]), ...opts,
  });
  t.after(() => attached.destroy());
  done.length = 0;
  const tell = (event: string, data: object) => heard.forEach(([e, listener]) => e === event && listener(event, data));
  return {
    el, done, fatals, attached, hls,
    error: (data: object) => tell(Hls.Events.ERROR, data),
    buffered: (sn: number, start: number) => tell(Hls.Events.FRAG_BUFFERED, { frag: { sn, start } }),
    loading: (sn: number | 'initSegment', level = 2) => tell(Hls.Events.FRAG_LOADING, { frag: { sn, level } }),
    parsed: (sn: number | 'initSegment', level = 2) => tell(Hls.Events.FRAG_PARSED, { frag: { sn, level } }),
    loaded: (sn: number | 'initSegment', level: number, networkDetails?: unknown) =>
      tell(Hls.Events.FRAG_LOADED, { frag: { sn, level, stats: { loaded: 1000, loading: { start: 0, first: 100, end: 300 } } }, networkDetails }),
    wait: (ms: number) => t.mock.timers.tick(ms),
  };
}

const refused = (sn: number, start: number) => ({ type: 'networkError', details: 'fragLoadError', fatal: false, response: { code: 416 }, frag: { sn, start } });

test('a film past its real end: loading stops, and the end says from where on it is all there', async (t) => {
  const s = await attach(t, { film: true });
  s.buffered(24, 96);
  s.error(refused(25, 100));
  assert.deepEqual(s.done, ['stopLoad']);
  assert.deepEqual(s.fatals, [['hls', 'fragLoadError', { status: 416, decode: false, reach: 96 }]]);
});

test('a skip past the real end: only what is loaded up to there is the end of the film', async (t) => {
  const s = await attach(t, { film: true });
  s.buffered(11, 44);
  s.error(refused(75, 300));
  assert.deepEqual(s.fatals, [['hls', 'fragLoadError', { status: 416, decode: false, reach: 300 }]]);
});

test('a part the server has given up on: the stream has failed at once; any other answer hls.js asks for again', async (t) => {
  for (const [code, done, fatals] of [[410, ['stopLoad'], [['hls', 'fragLoadError', { status: 410, decode: false }]]], [503, [], []]] as const) {
    await t.test(String(code), async (u) => {
      const s = await attach(u, { film: true });
      s.buffered(24, 96);
      s.error({ ...refused(30, 120), response: { code } });
      s.wait(30_000);
      assert.deepEqual([s.done, s.fatals], [done, fatals]);
    });
  }
});

test('a film that has to be started again: the stream ends at once and says so, for a part, a level and the manifest', async (t) => {
  const answer = (error: string) => JSON.stringify({ error, message: 'x', statusCode: 410 });
  // hls.js asks for parts as bytes, and the browser throws when their answer is read as text. Playlists are text.
  const bytes = (body: string) => ({
    response: new TextEncoder().encode(body).buffer,
    get responseText(): string { throw new Error('InvalidStateError'); },
  });
  const text = (body: string) => ({ response: body, responseText: body });
  for (const [details, xhr] of [['fragLoadError', bytes], ['levelLoadError', text], ['manifestLoadError', text]] as const) {
    for (const [error, cause] of [['start_again', { status: 410, decode: false, again: true }], ['conversion_failed', { status: 410, decode: false }]] as const) {
      await t.test(`${details}, ${error}`, async (u) => {
        const s = await attach(u, { film: true });
        const refusal = { type: 'networkError', details, fatal: false, response: { code: 410 }, networkDetails: xhr(answer(error)) };
        s.error(refusal);
        assert.deepEqual(s.done.splice(0), ['stopLoad']);
        // A part and its header are asked for together, so a second refusal can still come.
        s.error(refusal);
        s.wait(30_000);
        assert.deepEqual(s.fatals, [['hls', details, cause]]);
        assert.deepEqual(s.done, ['stopLoad'], 'nothing is asked for again');
      });
    }
  }
});

test('without its playlist a film asks for that again; with it, for the parts', async (t) => {
  for (const [levels, again] of [[0, 'loadSource'], [1, 'startLoad']] as const) {
    await t.test(again, async (u) => {
      const s = await attach(u, { film: true }, levels);
      s.error({ type: 'networkError', details: 'manifestLoadError', fatal: true });
      s.wait(1000);
      assert.deepEqual(s.done, [again]);
    });
  }
});

test('previews, music and Live TV: hls.js\'s own errors are left to it, and a retry goes on loading', async (t) => {
  for (const opts of [{}, { live: true }]) {
    await t.test(JSON.stringify(opts), async (u) => {
      const s = await attach(u, opts, 0);
      s.error(refused(25, 100));
      assert.deepEqual([s.done, s.fatals], [[], []]);
      s.error({ type: 'networkError', details: 'manifestLoadError', fatal: true, response: { code: 416 } });
      s.wait(1000);
      assert.deepEqual([s.done, s.fatals], [['startLoad'], []]);
      await s.el.play();
      s.el.fail(3);
      assert.deepEqual([s.done, s.fatals, s.el.plays], [['startLoad'], [], 1]);
    });
  }
});

test('a picture the browser can\'t decode: tried again twice, playing on, then the file is given up', async (t) => {
  const s = await attach(t, { film: true });
  await s.el.play();
  for (const plays of [2, 3]) {
    s.el.fail(3);
    assert.deepEqual([s.done.splice(0), s.el.plays, s.el.paused, s.fatals], [['recoverMediaError'], plays, false, []]);
  }
  s.el.fail(3);
  assert.deepEqual(s.fatals, [['hls', 'PIPELINE_ERROR_DECODE', { status: undefined, decode: true }]]);
  assert.deepEqual(s.done, []);
});

test('hls.js loads a film again by itself after an error: it plays on too, and the player learns the place', async (t) => {
  const places: number[] = [];
  const s = await attach(t, { film: true, onReload: (at) => places.push(at) });
  await s.el.play();
  s.el.currentTime = 51.4;
  s.hls.recoverMediaError();
  assert.deepEqual([s.el.plays, s.el.paused, s.el.currentTime, places], [2, false, 0, [51.4]]);
});

test('music that hls.js loads again is left as it is', async (t) => {
  const s = await attach(t, {});
  await s.el.play();
  s.hls.recoverMediaError();
  assert.deepEqual([s.el.plays, s.el.paused], [1, true]);
});

test('a film the viewer paused stays paused, and other errors of the element are hls.js\'s', async (t) => {
  const s = await attach(t, { film: true });
  await s.el.play();
  s.el.pause();
  s.el.fail(3);
  assert.deepEqual([s.done.splice(0), s.el.plays, s.el.paused], [['recoverMediaError'], 1, true]);
  s.el.fail(4);
  assert.deepEqual([s.done, s.fatals], [[], []]);
  s.attached.destroy();
  s.el.fail(3);
  assert.deepEqual([s.done, s.fatals, s.el.plays], [[], [], 1], 'not after the stream is gone');
});

/* ------------------------------------- Auto: another size ------------------------------------ */

test('another size, gently: right after the part that is on its way, which stays', async (t) => {
  const s = await attach(t, { film: true }, 3);
  s.loading(4);
  s.attached.setLevel!(1, 'gently');
  s.loaded(4, 2);
  assert.deepEqual(s.done, [], 'hls.js would still give it up');
  s.parsed('initSegment');
  assert.deepEqual(s.done, [], 'that is no part');
  s.parsed(4);
  assert.deepEqual(s.done.splice(0), ['loadLevel 1'], 'before it asks for the next part, which it does with the end of this one');
  s.loading(5, 1);
  s.buffered(4, 16);
  s.parsed(5, 1);
  s.buffered(5, 20);
  assert.deepEqual(s.done, [], 'once');
  s.attached.setLevel!(0, 'gently');
  assert.deepEqual(s.done, ['loadLevel 0'], 'nothing is on its way');
});

test('hls.js asks for the next part before it tells that the last one is in the buffer: that next one is on its way', async (t) => {
  const s = await attach(t, { film: true }, 3);
  s.loading(4);
  s.parsed(4);
  s.loading(5);
  s.buffered(4, 16);
  s.attached.setLevel!(1, 'gently');
  assert.deepEqual(s.done, []);
  s.parsed(5);
  assert.deepEqual(s.done, ['loadLevel 1']);
});

test('a part that was given up for another one, after a skip: what still comes of it changes nothing', async (t) => {
  const s = await attach(t, { film: true }, 3);
  s.loading(4);
  s.loading(90);
  s.attached.setLevel!(1, 'gently');
  s.parsed(4);
  assert.deepEqual(s.done, []);
  s.parsed(90);
  assert.deepEqual(s.done, ['loadLevel 1']);
});

test('a part that never comes: the next step doesn\'t wait for it', async (t) => {
  const s = await attach(t, { film: true }, 3);
  s.loading(4);
  s.attached.setLevel!(1, 'gently');
  s.attached.setLevel!(0, 'gently');
  assert.deepEqual(s.done, ['currentLevel 0']);
  s.parsed(4);
  assert.deepEqual(s.done, ['currentLevel 0'], 'the first one is forgotten');
});

test('any other step takes the place of a gentle one', async (t) => {
  for (const [how, as] of [['now', 'currentLevel 2'], [undefined, 'nextLevel 2']] as const) {
    await t.test(as, async (u) => {
      const s = await attach(u, { film: true }, 3);
      s.loading(4);
      s.attached.setLevel!(1, 'gently');
      s.attached.setLevel!(2, how);
      s.parsed(4);
      assert.deepEqual(s.done, [as]);
    });
  }
});

test('what the server says about its converter comes with each part, and says which size it is about', async (t) => {
  const heard: unknown[] = [];
  const s = await attach(t, { onFragment: (...it) => heard.push(it) }, 3);
  const xhr = (value: string | null) => ({ getResponseHeader: (name: string) => (name === 'X-Kinora-Converter' ? value : null) });
  s.loaded('initSegment', 2, xhr('slow'));
  s.loaded(3, 2, xhr('helping'));
  s.loaded(4, 2, xhr(null));
  s.loaded(5, 1, xhr('a word of a newer server'));
  s.loaded(6, 1);
  assert.deepEqual(heard, [['helping', 2], [null, 2], [null, 1], [null, 1]].map(([word, level]) => [1000, 200, { level, word }]));
});

/* --------------------------------- A header before each part --------------------------------- */

/** What is asked for over a slow line, with `-` when it is given up and `+` when it is there. Parts never get there. */
function slowLine(asked: string[], headerTakes: number) {
  const playlist = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-TARGETDURATION:4', '#EXT-X-PLAYLIST-TYPE:VOD',
    ...Array.from({ length: 90 }, (_, i) => `#EXT-X-MAP:URI="seg${i}_init.mp4"\n#EXTINF:4,\nseg${i}.m4s`), '#EXT-X-ENDLIST'].join('\n');
  const none = () => ({ start: 0, first: 0, end: 0 });
  return class implements Loader<LoaderContext> {
    context: LoaderContext | null = null;
    stats = { aborted: false, loaded: 0, retry: 0, total: 0, chunkCount: 0, bwEstimate: 0, loading: none(), parsing: none(), buffering: none() };
    private callbacks: LoaderCallbacks<LoaderContext> | null = null;
    private timer: NodeJS.Timeout | undefined;
    private get name() {
      return this.context!.url.split('/').at(-1)!;
    }
    load(context: LoaderContext, _config: unknown, callbacks: LoaderCallbacks<LoaderContext>) {
      Object.assign(this, { context, callbacks });
      asked.push(this.name);
      const list = this.name.endsWith('.m3u8');
      if (!list && !this.name.endsWith('_init.mp4')) return;
      this.timer = setTimeout(() => {
        if (!list) asked.push(`+ ${this.name}`);
        callbacks.onSuccess({ url: context.url, data: list ? playlist : new ArrayBuffer(8) }, this.stats, context, null);
      }, list ? 0 : headerTakes);
    }
    abort() {
      if (this.stats.aborted) return;
      clearTimeout(this.timer);
      this.stats.aborted = true;
      asked.push(`- ${this.name}`);
      this.callbacks?.onAbort?.(this.stats, this.context!, null);
    }
    destroy() {
      clearTimeout(this.timer);
      this.callbacks = null;
    }
  };
}

test('a skip while a header is on its way: the part skipped to and its header are asked for once, and stay', async (t) => {
  const asked: string[] = [];
  const page = globalThis as { self?: unknown; location?: unknown };
  const was = { self: page.self, location: page.location, loader: Hls.DefaultConfig.loader };
  Object.assign(page, { self: globalThis, location: new URL('http://vibe.test/') });
  Hls.DefaultConfig.loader = slowLine(asked, 400);
  const el = Object.assign(new FakeMedia(), { readyState: 0, seeking: false, ended: false, buffered: { length: 0, start: () => 0, end: () => 0 } });
  t.mock.method(Hls, 'isSupported', () => true);
  t.mock.method(Hls.prototype, 'attachMedia', function (this: Hls) {
    this.trigger(Hls.Events.MEDIA_ATTACHED, { media: el as unknown as HTMLMediaElement });
  });
  const attached = await attachStream(el as unknown as HTMLMediaElement, { isHls: true, url: 'http://vibe.test/film.m3u8' } as never, {
    film: true, onFatal: (_kind, message) => asked.push(message),
  });
  t.after(() => {
    attached.destroy(); // hls.js still looks for `self`
    Object.assign(page, { self: was.self, location: was.location });
    Hls.DefaultConfig.loader = was.loader;
  });
  const until = async (what: string) => {
    for (const end = Date.now() + 10_000; !asked.includes(what); await sleep(5)) assert.ok(Date.now() < end, `${what} was never asked for: ${asked}`);
  };
  await until('seg0.m4s');
  Object.assign(el, { currentTime: 200, seeking: true });
  el.dispatchEvent(new Event('seeking'));
  await until('+ seg50_init.mp4');
  assert.deepEqual(asked, ['film.m3u8', 'seg0_init.mp4', 'seg0.m4s', '- seg0.m4s', '- seg0_init.mp4', 'seg50_init.mp4', 'seg50.m4s', '+ seg50_init.mp4']);
});
