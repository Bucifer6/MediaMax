// The web device profile's size limits: maxWidth is what the browser DECODES (never below 1920), the screen only caps a
// transcode (maxOutputHeight, off TVs). A 1280×720 TV viewport sent maxWidth 1280, so a 1080p MKV was transcoded for
// "resolution exceeds 1280" instead of remuxed (owner log 2026-12-13). Also: the TV's video capabilities are used while
// the audio check is still out, a MediaCapabilities call that never answers doesn't hold the profile back, and one that
// answers after the limit is not lost for the page (the detection runs again).
import { test } from 'node:test';
import assert from 'node:assert/strict';

/* ---------- a minimal browser: everything MSE is asked about is supported unless `refuse` matches ---------- */
const env = {
  ua: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  screen: { width: 1920, height: 1080 },
  dpr: 1,
  tvMode: false,
  refuse: /^$/,
  /** navigator.mediaCapabilities.decodingInfo: undefined = none; a function answers each configuration. */
  decodingInfo: undefined as undefined | ((c: { video?: unknown; audio?: unknown }) => Promise<{ supported: boolean }>),
};
const store = new Map<string, string>();
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    get userAgent() { return env.ua; },
    languages: ['en'],
    language: 'en',
    get mediaCapabilities() { return env.decodingInfo ? { decodingInfo: env.decodingInfo } : undefined; },
  },
});
const MS = { isTypeSupported: (t: string) => !env.refuse.test(t) };
(globalThis as Record<string, unknown>).window = {
  MediaSource: MS,
  get screen() { return env.screen; },
  get devicePixelRatio() { return env.dpr; },
  setTimeout,
  clearTimeout,
  matchMedia: () => ({ matches: false }),
};
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
(globalThis as Record<string, unknown>).document = {
  documentElement: { lang: 'en', classList: { contains: (c: string) => c === 'tv' && env.tvMode } },
  createElement: () => ({ canPlayType: (t: string) => (env.refuse.test(t) ? '' : 'probably') }),
};

const { screenLimits, detectDeviceProfile, headerPerPart, midFilmSize, takesAnotherSize } = await import('../src/player/deviceProfile.ts');
const { initCapabilities, resetCapabilities, mediaCapsTiming, videoCaps } = await import('../src/player/capabilities.ts');
const { initAudioCaps } = await import('../src/player/audioCaps.ts');

const DEFAULT_ANSWER_MS = mediaCapsTiming.answerMs;
const until = async (ok: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

const WEBOS = 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/94.0.4606.128 Safari/537.36 WebAppManager';
const FIRE_TV_SILK = 'Mozilla/5.0 (Linux; Android 9; AFTMM Build/PS7633) AppleWebKit/537.36 (KHTML, like Gecko) Silk/124.3.1 like Chrome/124.0.6367.219 Safari/537.36';

test('screenLimits: maxWidth is a decode limit (never below 1920); the screen only caps a transcode, and never on a TV', () => {
  const cases: [string, { width: number; height: number; dpr: number; tv: boolean }, { maxWidth: number; maxOutputHeight?: number }][] = [
    ['TV browser, 1280×720 CSS viewport (the owner\'s log line)', { width: 1280, height: 720, dpr: 1, tv: true }, { maxWidth: 1920 }],
    ['TV browser, 1920×1080', { width: 1920, height: 1080, dpr: 1, tv: true }, { maxWidth: 1920 }],
    ['TV browser, 1920×1080 at DPR 2 (4K panel)', { width: 1920, height: 1080, dpr: 2, tv: true }, { maxWidth: 3840 }],
    ['1366×768 laptop', { width: 1366, height: 768, dpr: 1, tv: false }, { maxWidth: 1920, maxOutputHeight: 1080 }],
    ['1280×800 laptop', { width: 1280, height: 800, dpr: 1, tv: false }, { maxWidth: 1920, maxOutputHeight: 1080 }],
    ['iPhone in Safari, 390×844 @3', { width: 390, height: 844, dpr: 3, tv: false }, { maxWidth: 1920, maxOutputHeight: 1440 }],
    ['Android phone in Chrome, 360×800 @3', { width: 360, height: 800, dpr: 3, tv: false }, { maxWidth: 1920, maxOutputHeight: 1080 }],
    ['small phone, 320×568 @2', { width: 320, height: 568, dpr: 2, tv: false }, { maxWidth: 1920, maxOutputHeight: 720 }],
    ['1920×1080 desktop', { width: 1920, height: 1080, dpr: 1, tv: false }, { maxWidth: 1920, maxOutputHeight: 1080 }],
    ['2560×1440 @1.5', { width: 2560, height: 1440, dpr: 1.5, tv: false }, { maxWidth: 3840, maxOutputHeight: 2160 }],
    ['3840×2160 @1', { width: 3840, height: 2160, dpr: 1, tv: false }, { maxWidth: 3840, maxOutputHeight: 2160 }],
    ['2560×1440 @2: taller than 2160, no cap', { width: 2560, height: 1440, dpr: 2, tv: false }, { maxWidth: 3840 }],
    ['DPR 0 (unknown) counts as 1', { width: 1366, height: 768, dpr: 0, tv: false }, { maxWidth: 1920, maxOutputHeight: 1080 }],
  ];
  for (const [what, s, want] of cases) {
    const got = screenLimits(s);
    assert.deepEqual(got, want, what);
    assert.ok((got.maxWidth ?? 0) >= 1920, `${what}: maxWidth ${got.maxWidth} is below 1920`);
  }
});

test('an LG webOS TV with a 1280×720 viewport sends maxWidth 1920 (not 1280) and no screen cap, before any capability check', () => {
  env.ua = WEBOS;
  env.screen = { width: 1280, height: 720 };
  env.dpr = 1;
  env.tvMode = true;
  const p = detectDeviceProfile();
  assert.equal(p.maxWidth, 1920);
  assert.equal(p.maxOutputHeight, undefined);
  assert.equal(p.maxHeight, undefined);
  assert.equal(p.player, 'webos-mse');
  // Video containers stay out on TVs (MKV/MP4 become a cheap remux to fMP4/HLS through MSE).
  assert.ok(!p.containers?.includes('mp4') && !p.containers?.includes('mkv'), p.containers?.join(','));
});

test('a 1366×768 laptop sends maxWidth 1920 and caps transcodes at 1080; a Fire TV browser in TV mode has no screen cap', () => {
  env.ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  env.screen = { width: 1366, height: 768 };
  env.tvMode = false;
  let p = detectDeviceProfile();
  assert.equal(p.maxWidth, 1920);
  assert.equal(p.maxOutputHeight, 1080);
  assert.equal(p.player, 'html5');
  assert.ok(p.containers?.includes('mp4'));
  env.ua = FIRE_TV_SILK;
  env.screen = { width: 960, height: 540 };
  env.dpr = 2;
  env.tvMode = true;
  p = detectDeviceProfile();
  assert.equal(p.maxWidth, 1920);
  assert.equal(p.maxOutputHeight, undefined, 'TV mode: the CSS viewport is not the panel');
  env.dpr = 1;
});

test('a TV\'s video capabilities are used while the audio check is still out; the profile is cached once both are in', async () => {
  env.ua = WEBOS;
  env.screen = { width: 1280, height: 720 };
  env.tvMode = true;
  env.decodingInfo = async () => ({ supported: true });
  resetCapabilities();
  const vc = await initCapabilities();
  assert.equal(vc.maxHeight, 2160);
  const p = detectDeviceProfile();
  assert.equal(p.maxHeight, 2160, 'video caps not dropped while audio caps are late');
  assert.equal(p.maxWidth, 3840);
  assert.equal(p.videoRange?.hdr10, true);
  assert.notEqual(detectDeviceProfile(), p, 'not cached before the audio check');
  await initAudioCaps();
  const full = detectDeviceProfile();
  assert.equal(full.maxHeight, 2160);
  assert.ok(full.maxAudioChannels);
  assert.equal(detectDeviceProfile(), full, 'cached once both are in');
});

test('a TV whose MediaCapabilities never answers still finishes detection: 1080p, no HDR claim', async () => {
  env.ua = WEBOS;
  env.decodingInfo = () => new Promise(() => {});
  mediaCapsTiming.answerMs = 5;
  try {
    resetCapabilities();
    const t0 = Date.now();
    const vc = await initCapabilities();
    assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
    assert.equal(vc.maxHeight, 1080);
    assert.equal(vc.videoRange.hdr10, false);
    assert.equal(vc.videoRange.hlg, false);
    assert.equal(videoCaps(), vc);
    const p = detectDeviceProfile();
    assert.equal(p.maxHeight, 1080);
    assert.equal(p.maxWidth, 1920);
  } finally {
    mediaCapsTiming.answerMs = DEFAULT_ANSWER_MS;
    env.decodingInfo = undefined;
    resetCapabilities();
  }
});

test('the limit per MediaCapabilities question only stops a hung pipeline: several seconds, not one', () => {
  assert.ok(DEFAULT_ANSWER_MS >= 5000, `${DEFAULT_ANSWER_MS} ms`);
  assert.ok(mediaCapsTiming.rerunFactor > 1);
});

test('an HEVC-only TV whose first answer is late (pipeline warm-up): detected again, HDR10 claimed after all', async () => {
  env.ua = WEBOS;
  env.screen = { width: 1280, height: 720 };
  env.tvMode = true;
  env.refuse = /av01|vp09/;
  let calls = 0;
  env.decodingInfo = (c) => {
    const n = calls++;
    const hevc = /hvc1/.test((c.video as { contentType?: string } | undefined)?.contentType ?? '');
    return new Promise((r) => setTimeout(() => r({ supported: hevc }), n === 0 ? 60 : 1));
  };
  mediaCapsTiming.answerMs = 30;
  try {
    resetCapabilities();
    const first = await initCapabilities();
    // Before: the late first answer (HEVC PQ) counted as "no" for the page, so every HDR10 film was tone-mapped.
    assert.equal(first.videoRange.hdr10, false, 'not confirmed in time');
    await until(() => videoCaps() !== first);
    const vc = videoCaps()!;
    assert.equal(vc.videoRange.hdr10, true);
    assert.equal(vc.videoRange.hlg, true);
    assert.equal(vc.maxHeight, 2160);
    assert.equal(await initCapabilities(), vc, 'later callers get the re-run');
  } finally {
    mediaCapsTiming.answerMs = DEFAULT_ANSWER_MS;
    env.decodingInfo = undefined;
    env.refuse = /^$/;
    resetCapabilities();
  }
});

test('a TV that answers every question a little after the limit: the re-run claims 2160p, HDR and the DV profiles MediaCapabilities confirms; the profile is rebuilt', async () => {
  env.ua = WEBOS;
  env.screen = { width: 1280, height: 720 };
  env.tvMode = true;
  // Dolby Vision 7 (dual layer) and 10 (AV1): base layer only (a "no" with DV metadata, a "yes" without).
  env.decodingInfo = (c) => {
    const v = (c.video ?? {}) as { contentType?: string; hdrMetadataType?: string };
    const supported = !(v.hdrMetadataType === 'smpteSt2094-10' && /\.07\.|dav1/.test(v.contentType ?? ''));
    return new Promise((r) => setTimeout(() => r({ supported }), 45));
  };
  mediaCapsTiming.answerMs = 30;
  try {
    await initAudioCaps();
    resetCapabilities();
    const first = await initCapabilities();
    // Every answer late: 1080p, no HDR, and Dolby Vision as MSE says (7 and 10 included).
    assert.equal(first.maxHeight, 1080);
    assert.equal(first.videoRange.hdr10, false);
    assert.deepEqual(first.videoRange.dolbyVisionProfiles, ['5', '8.1', '8.4', '7', '10']);
    const before = detectDeviceProfile();
    assert.equal(before.maxHeight, 1080);
    assert.equal(detectDeviceProfile(), before, 'cached');
    await until(() => videoCaps() !== first);
    const vc = videoCaps()!;
    assert.equal(vc.maxHeight, 2160);
    assert.equal(vc.videoRange.hdr10, true);
    assert.equal(vc.videoRange.hlg, true);
    assert.deepEqual(vc.videoRange.dolbyVisionProfiles, ['5', '8.1', '8.4'], 'MediaCapabilities, not the MSE fallback');
    const after = detectDeviceProfile();
    assert.notEqual(after, before, 'the cached profile was dropped');
    assert.equal(after.maxHeight, 2160);
    assert.equal(after.maxWidth, 3840);
    assert.equal(after.videoRange?.hdr10, true);
    // Once: a re-run whose answers are late too doesn't start another.
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(videoCaps(), vc);
  } finally {
    mediaCapsTiming.answerMs = DEFAULT_ANSWER_MS;
    env.decodingInfo = undefined;
    resetCapabilities();
  }
});

test('a hung pipeline: no answer ever comes, so no re-run', async () => {
  env.ua = WEBOS;
  env.decodingInfo = () => new Promise(() => {});
  mediaCapsTiming.answerMs = 5;
  try {
    resetCapabilities();
    const vc = await initCapabilities();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(videoCaps(), vc);
  } finally {
    mediaCapsTiming.answerMs = DEFAULT_ANSWER_MS;
    env.decodingInfo = undefined;
    resetCapabilities();
  }
});

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
for (const [name, ua, takes] of [
  ['Chrome on Windows', CHROME, true],
  ['Edge', `${CHROME} Edg/141.0.0.0`, true],
  ['Opera', `${CHROME} OPR/122.0.0.0`, true],
  ['Chrome on Android', 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36', true],
  ['Samsung Internet', 'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36', true],
  ['Chrome without a window', CHROME.replace('Chrome/', 'HeadlessChrome/'), true],
  ['Firefox', 'Mozilla/5.0 (X11; Linux x86_64; rv:144.0) Gecko/20100101 Firefox/144.0', false],
  ['Safari on a Mac, or any browser on an iPad', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15', false],
  ['Chrome on an iPhone', `${IPHONE} CriOS/141.0.7390.41 Mobile/15E148 Safari/604.1`, false],
  ['Edge on an iPhone', `${IPHONE} Version/18.0 EdgiOS/141.0.3537.60 Mobile/15E148 Safari/605.1.15`, false],
  ['Firefox on an iPhone', `${IPHONE} FxiOS/144.0 Mobile/15E148 Safari/605.1.15`, false],
  ['the Edge from before Chromium', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/70.0.3538.102 Safari/537.36 Edge/18.19042', false],
  ['a Samsung TV', 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 8.0) AppleWebKit/537.36 (KHTML, like Gecko) 108.0.5359.1/8.0 TV Safari/537.36 Chrome/108.0.5359.1', false],
  ['an LG TV', 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.270 Safari/537.36 WebAppManager', false],
  ['a Hisense TV', 'Mozilla/5.0 (Linux; Android 11) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/88.0.4324.152 Safari/537.36 VIDAA/6.0(Hisense;SmartTV)', false],
] as const) {
  test(`another size of the picture in the middle of a film: ${name} ${takes ? 'takes it' : 'isn\'t asked to take it'}`, () => {
    assert.equal(takesAnotherSize(ua, true, false), takes);
    assert.equal(takesAnotherSize(ua, false, false), false, 'without hls.js');
    assert.equal(takesAnotherSize(ua, true, true), false, 'as a TV');
  });
}

test('and what this page itself says', () => {
  const { ua } = env;
  const says = (o: Partial<typeof env>) => {
    Object.assign(env, { ua: CHROME, tvMode: false }, o);
    return midFilmSize();
  };
  assert.deepEqual([says({}), says({ tvMode: true }), says({ ua: IPHONE })], [true, false, false]);
  Object.assign(env, { ua, tvMode: false });
});

test('a header with each part of a film: the same players take that', () => {
  const { ua } = env;
  const says = (o: Partial<typeof env>) => {
    Object.assign(env, { ua: CHROME, tvMode: false }, o);
    return headerPerPart();
  };
  assert.deepEqual([says({}), says({ tvMode: true }), says({ ua: IPHONE })], [true, false, false]);
  Object.assign(env, { ua, tvMode: false });
});
