// A TV whose MediaCapabilities answers the audio questions after the limit (a pipeline slow at start-up, not hung): the
// late answers are not lost for the page. The detection runs once more with a longer limit, so Atmos is claimed after
// all, and the device profile (cached with the audio capabilities in it) is told to build itself again.
import { test } from 'node:test';
import assert from 'node:assert/strict';

Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    userAgent: 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/94.0.4606.128 Safari/537.36 WebAppManager',
    // Every answer 45 ms after the question: Atmos (E-AC-3 with spatial rendering) yes, 8-channel AAC no.
    mediaCapabilities: {
      decodingInfo: (c: { audio?: { channels?: string; spatialRendering?: boolean } }) =>
        new Promise((r) => setTimeout(() => r({ supported: c.audio?.channels !== '8' }), 45)),
    },
  },
});
(globalThis as Record<string, unknown>).window = { MediaSource: { isTypeSupported: (t: string) => /ac-3|ec-3|mp4a/.test(t) } };
(globalThis as Record<string, unknown>).document = { createElement: () => ({ canPlayType: () => '' }) };

const { mediaCapsTiming, onCapabilitiesReset } = await import('../src/player/capabilities.ts');
const { audioCaps, initAudioCaps } = await import('../src/player/audioCaps.ts');

test('audio answers after the limit: Atmos claimed by the re-run, the device profile told to rebuild', async () => {
  mediaCapsTiming.answerMs = 30;
  let changed = 0;
  onCapabilitiesReset(() => changed++);
  const first = await initAudioCaps();
  assert.equal(first.atmos, false, 'not confirmed in time');
  assert.ok(first.multichannelAudioCodecs.includes('aac'), 'no answer is not a refusal');
  const end = Date.now() + 5000;
  while (audioCaps() === first) {
    if (Date.now() > end) throw new Error('no re-run after the late answers');
    await new Promise((r) => setTimeout(r, 10));
  }
  const ac = audioCaps()!;
  assert.equal(ac.atmos, true);
  assert.ok(ac.audioCodecs.includes('eac3-joc'));
  assert.ok(ac.multichannelAudioCodecs.includes('aac'));
  assert.equal(ac.maxAudioChannels, 6);
  assert.equal(changed, 1, 'the cached device profile is dropped');
  assert.equal(await initAudioCaps(), ac, 'later callers get the re-run');
  // Once: the re-run doesn't start another.
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(audioCaps(), ac);
  assert.equal(changed, 1);
});
