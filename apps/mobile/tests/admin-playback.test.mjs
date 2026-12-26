// Pure helpers of the playback admin screens: transcoding, subtitles, AI (run: npm test in apps/mobile).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncLocale } from '../src/i18n/index.ts';
import {
  codecOrderValue,
  conditionCount,
  etaText,
  healthTone,
  hwBadge,
  hwLabel,
  hwText,
  hwToneMapping,
  isCurrentMethod,
  isLocalUrl,
  llmPresets,
  methodOptions,
  optionKey,
  parseLanguages,
  phaseLabel,
  ttsPresets,
  workerCommand,
} from '../src/admin/playback.ts';

syncLocale('en');

const method = (p = {}) => ({
  id: 'm',
  label: 'Intel Quick Sync',
  hwAccel: 'qsv',
  available: true,
  works: true,
  recommended: false,
  device: '/dev/dri/renderD128',
  deviceName: 'Intel UHD 770',
  gpuIndex: null,
  deviceKey: null,
  qsvApi: null,
  ...p,
});

test('hwText translates known detection texts and keeps unknown ones', () => {
  assert.equal(hwText('ffmpeg exited with code 1'), 'ffmpeg exited with code 1');
  assert.equal(hwText('No NVIDIA GPU found.'), 'No NVIDIA GPU found.');
  assert.equal(hwText('something ffmpeg printed'), 'something ffmpeg printed');
  assert.match(hwText('NVIDIA NVENC on RTX 3060 encodes H.264 and HEVC at 412 fps.'), /RTX 3060/);
  syncLocale('ro');
  assert.notEqual(hwText('No NVIDIA GPU found.'), 'No NVIDIA GPU found.', 'translated in Romanian');
  syncLocale('en');
  assert.notEqual(hwLabel('Software (CPU)'), '', 'CPU label translated');
  assert.equal(hwLabel('NVIDIA NVENC'), 'NVIDIA NVENC');
});

test('without a card that works a computer converts with its processor, whichever version says so', () => {
  const sentences = ['Converts with its processor.', 'No working hardware encoder was found, so transcoding stays on the CPU.'];
  const says = { en: 'Converts with its processor.', es: 'Convierte con su procesador.', fr: 'Convertit avec son processeur.', it: 'Converte con il suo processore.', ro: 'Convertește cu procesorul său.' };
  for (const [locale, text] of Object.entries(says)) {
    syncLocale(locale);
    assert.deepEqual(sentences.map(hwText), [text, text]);
  }
  syncLocale('en');
});

test('a card whose turn in the hardware test has not come yet is not called broken', () => {
  const waits = { works: false, skipped: true };
  assert.deepEqual(hwBadge(method({ works: false, incomplete: true, encode: { h264: waits } })), { tone: 'muted', text: 'not tested' });
  assert.deepEqual(hwBadge(method({ works: false, incomplete: true, encode: { h264: { works: false } } })), { tone: 'danger', text: 'Failed' });
  assert.deepEqual(hwBadge(method({ works: false, encode: { h264: waits } })), { tone: 'danger', text: 'Failed' });
  assert.deepEqual(hwBadge(method({ incomplete: true, encode: { h264: { works: true } } })), { tone: 'success', text: 'Works' });
  assert.deepEqual(hwBadge(method({ available: false, works: false, encode: { h264: waits } })), { tone: 'muted', text: 'Not available' });
  // Its line for tone mapping doesn't either.
  assert.deepEqual(hwToneMapping({ path: null, tried: [] }), { tone: 'muted', text: 'not tested' });
  assert.deepEqual(hwToneMapping({ path: null, tried: [{ path: 'opencl', works: false }] }), { tone: 'danger', text: 'none works' });
  assert.deepEqual(hwToneMapping({ path: 'vaapi', tried: [{ path: 'vaapi', works: true }] }), { tone: 'success', text: 'vaapi' });
});

test('isCurrentMethod matches the basic setting and the advanced entries', () => {
  const basic = { hwAccel: 'qsv', vaapiDevice: '/dev/dri/renderD128', gpuIndex: 0, mode: 'basic' };
  assert.equal(isCurrentMethod(method(), basic), true);
  assert.equal(isCurrentMethod(method({ device: '/dev/dri/renderD129' }), basic), false);
  assert.equal(isCurrentMethod(method({ hwAccel: 'vaapi' }), basic), false);
  assert.equal(isCurrentMethod(method({ qsvApi: 'dxva2' }), basic), false, 'D3D11 is the default');
  const adv = { ...basic, mode: 'advanced', targets: [{ id: 't', hwAccel: 'qsv', vaapiDevice: '/dev/dri/renderD128', gpuIndex: null, workerId: null }] };
  assert.equal(isCurrentMethod(method(), adv), true);
  assert.equal(isCurrentMethod(method({ deviceKey: 'a' }), { ...adv, targets: [{ ...adv.targets[0], deviceKey: 'b' }] }), false, 'device keys decide');
});

test('methodOptions lists working methods with stable keys; workers get a prefix', () => {
  const report = { methods: [method(), method({ id: 'x', works: false })] };
  const opts = methodOptions(report);
  assert.equal(opts.length, 1);
  assert.equal(opts[0].key, optionKey({ hwAccel: 'qsv', vaapiDevice: '/dev/dri/renderD128', workerId: null }));
  assert.match(opts[0].label, /Intel UHD 770/);
  const w = methodOptions(report, 'w1', 'Gaming PC: ');
  assert.ok(w[0].label.startsWith('Gaming PC: '));
  assert.equal(w[0].patch.workerId, 'w1');
  assert.notEqual(w[0].key, opts[0].key);
  assert.deepEqual(methodOptions(null), []);
});

test('codec order keeps H.264 last; condition count ignores empty values', () => {
  assert.equal(codecOrderValue(undefined), 'hevc,h264');
  assert.equal(codecOrderValue(['h264', 'av1', 'hevc']), 'av1,hevc,h264');
  assert.equal(codecOrderValue(['h264']), 'h264');
  assert.equal(conditionCount(undefined), 0);
  assert.equal(conditionCount({ codecs: [], range: 'any', burnIn: 'with', minSourceHeight: 1080, userIds: ['u'] }), 3);
});

test('worker command, languages, local URLs', () => {
  assert.equal(workerCommand('http://10.0.0.2:8484/', 'k1'), 'vibe worker --server http://10.0.0.2:8484 --key k1');
  assert.equal(workerCommand('http://10.0.0.2:8484', 'k1', true), 'vibe.exe worker --server http://10.0.0.2:8484 --key k1');
  assert.deepEqual(parseLanguages('ro, EN ,fr ro'), ['ro', 'en', 'fr']);
  assert.deepEqual(parseLanguages('  '), []);
  assert.equal(isLocalUrl('http://localhost:11434'), true);
  assert.equal(isLocalUrl('http://192.168.1.5:1234/v1'), true);
  assert.equal(isLocalUrl('https://api.openai.com/v1'), false);
});

test('provider health, job phases and ETA', () => {
  const now = Date.parse('2026-01-01T12:00:00Z');
  assert.equal(healthTone({ enabled: false }, { ok: true, lastUsedAt: 'x' }, now), 'idle');
  assert.equal(healthTone({ enabled: true }, undefined, now), 'idle');
  assert.equal(healthTone({ enabled: true }, { ok: false, cooldownUntil: '2026-01-01T12:05:00Z', lastError: 'HTTP 429' }, now), 'cooling');
  assert.equal(healthTone({ enabled: true }, { ok: false, lastError: 'timeout' }, now), 'error');
  assert.equal(healthTone({ enabled: true }, { ok: true, lastUsedAt: '2026-01-01T11:00:00Z' }, now), 'ok');
  assert.match(phaseLabel('transcribing 3/12'), /3/);
  assert.equal(phaseLabel('something new'), 'something new');
  assert.equal(phaseLabel(null), '');
  assert.equal(etaText(null), '');
  assert.match(etaText(30), /30/);
  assert.match(etaText(600), /10/);
});

test('presets make new providers with unique ids and paid caps', () => {
  const groq = llmPresets().find((p) => p.id === 'groq');
  const a = groq.make();
  const b = groq.make();
  assert.notEqual(a.id, b.id);
  assert.equal(a.kind, 'openai');
  assert.equal(a.dailyCap, null);
  const openai = llmPresets().find((p) => p.id === 'openai').make();
  assert.equal(openai.paid, true);
  assert.equal(openai.dailyCap, 200);
  const piper = ttsPresets().find((p) => p.id === 'piper').make();
  assert.equal(piper.kind, 'piper');
  assert.equal(piper.url, '');
});
