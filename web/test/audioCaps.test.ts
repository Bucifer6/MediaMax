// Audio capability detection must finish even when a TV's MediaCapabilities never answers: an unanswered question is
// "unknown" (null), not a refusal, so multichannel AAC / E-AC-3 stay claimed and Atmos isn't.
import { test } from 'node:test';
import assert from 'node:assert/strict';

Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    userAgent: 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/94.0.4606.128 Safari/537.36 WebAppManager',
    mediaCapabilities: { decodingInfo: () => new Promise(() => {}) },
  },
});
(globalThis as Record<string, unknown>).window = { MediaSource: { isTypeSupported: (t: string) => /ac-3|ec-3|mp4a/.test(t) } };
(globalThis as Record<string, unknown>).document = { createElement: () => ({ canPlayType: () => '' }) };

const { mediaCapsTiming } = await import('../src/player/capabilities.ts');
const { initAudioCaps } = await import('../src/player/audioCaps.ts');

test('a TV media pipeline that never answers: audio detection still finishes, unanswered counts as unknown', async () => {
  mediaCapsTiming.answerMs = 5;
  const t0 = Date.now();
  const ac = await initAudioCaps();
  assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
  assert.deepEqual(ac.audioCodecs, ['ac3', 'eac3']);
  assert.ok(ac.multichannelAudioCodecs.includes('aac'), 'no answer is not a refusal');
  assert.ok(ac.multichannelAudioCodecs.includes('eac3'));
  assert.equal(ac.atmos, false, 'Atmos needs a yes');
  // A TV that decodes Dolby through MSE passes it on to the soundbar.
  assert.equal(ac.maxAudioChannels, 6);
});
