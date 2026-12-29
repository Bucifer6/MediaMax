// Pure helpers of the playback admin screens: transcoding, subtitles, AI (run: npm test in apps/mobile).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncLocale } from '../src/i18n/index.ts';
import {
  asideSince,
  BALANCING,
  balancingsFor,
  cardAsideText,
  codecOrderValue,
  conditionCount,
  etaText,
  healthTone,
  hwAside,
  hwBadge,
  hwLabel,
  hwReason,
  hwRecommended,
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
import { formatTime } from '../src/utils/format.ts';
import { en } from '../src/i18n/locales/en.ts';
import { es } from '../src/i18n/locales/es.ts';
import { fr } from '../src/i18n/locales/fr.ts';
import { it } from '../src/i18n/locales/it.ts';
import { ro } from '../src/i18n/locales/ro.ts';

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

test('what the hardware test recommends is good news only when something can convert; else the line says why not', () => {
  const said = (reason, ...works) => hwReason({ methods: works.map((w) => method({ works: w })), recommendation: { reason } });
  assert.deepEqual(said('Converts with its processor.', false, true), { tone: 'success', text: 'Converts with its processor.' });
  const why = {
    en: ['ffmpeg not found at /opt/ffmpeg', 'This ffmpeg build has no libx264 encoder.'],
    ro: ['ffmpeg nu a fost găsit la /opt/ffmpeg', 'Această versiune de ffmpeg nu are encoderul libx264.'],
  };
  for (const [locale, texts] of Object.entries(why)) {
    syncLocale(locale);
    assert.deepEqual(why.en.map((reason) => said(reason, false, false)), texts.map((text) => ({ tone: 'danger', text })));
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

const CARD = { deviceKey: 'pci:a', name: 'NVIDIA GeForce RTX 4070', since: '2026-12-26T14:05:00.000Z', processor: true };

test('a card that is set aside: since when, and that the processor goes on only when it does', () => {
  const [its, alone] = [CARD, { ...CARD, processor: false }];
  assert.equal(cardAsideText(its, '14:05', 'computer'), "NVIDIA GeForce RTX 4070 hasn't worked since 14:05. This computer goes on with its processor.");
  assert.equal(cardAsideText(its, '14:05', 'server'), "NVIDIA GeForce RTX 4070 hasn't worked since 14:05. This server goes on with its processor.");
  for (const where of ['computer', 'server']) assert.equal(cardAsideText(alone, '14:05', where), "NVIDIA GeForce RTX 4070 hasn't worked since 14:05.");
  const says = {
    es: ['NVIDIA GeForce RTX 4070 ha dejado de funcionar (14:05).', 'Este equipo sigue con su procesador.', 'Este servidor sigue con su procesador.'],
    fr: ['NVIDIA GeForce RTX 4070 ne fonctionne plus depuis 14:05.', 'Cet ordinateur continue avec son processeur.', 'Ce serveur continue avec son processeur.'],
    it: ['NVIDIA GeForce RTX 4070 non funziona più (14:05).', 'Questo computer continua con il suo processore.', 'Questo server continua con il suo processore.'],
    ro: ['NVIDIA GeForce RTX 4070 nu mai funcționează (14:05).', 'Acest calculator continuă cu procesorul său.', 'Acest server continuă cu procesorul său.'],
  };
  for (const [locale, [since, computer, server]] of Object.entries(says)) {
    syncLocale(locale);
    assert.deepEqual([cardAsideText(alone, '14:05', 'computer'), cardAsideText(its, '14:05', 'computer'), cardAsideText(its, '14:05', 'server')], [since, `${since} ${computer}`, `${since} ${server}`]);
  }
  syncLocale('en');
});

test('since when a card is set aside: a clock time, with the date when that isn\'t today', () => {
  const at = new Date(2026, 11, 26, 14, 5);
  const said = (now) => asideSince(at.toISOString(), now);
  assert.equal(said(new Date(2026, 11, 26, 23, 59)), formatTime(at));
  for (const now of [new Date(2026, 11, 27, 0, 1), new Date(2027, 11, 26, 14, 5)]) {
    assert.match(said(now), /26/);
    assert.ok(said(now).endsWith(formatTime(at)), said(now));
  }
});

test('a card that is set aside doesn\'t count as working, whichever way it converts', () => {
  const found = (deviceKey, deviceName = 'NVIDIA GeForce RTX 4070') => ({ label: 'NVIDIA NVENC', deviceKey, deviceName });
  assert.deepEqual([found('pci:a'), found('pci:b'), found(null)].map((m) => hwAside(m, [CARD])), [true, false, false], 'another one of the same name works');
  // One that its computer has no key for is known by its name.
  const nameless = { ...CARD, deviceKey: null };
  assert.deepEqual([found(null), found(null, 'NVIDIA GeForce RTX 3060'), found('pci:a')].map((m) => hwAside(m, [nameless])), [true, false, false]);
  assert.equal(hwAside({ ...found(null), deviceName: null }, [{ ...nameless, name: 'NVIDIA NVENC' }]), true);
  // Servers up to now don't say which are.
  assert.equal(hwAside(found('pci:a'), undefined), false);
});

test('a card that is set aside isn\'t recommended, not in the line above the results either, until it is back', () => {
  const found = (deviceKey, recommended) => ({ label: 'NVIDIA NVENC', deviceKey, deviceName: 'NVIDIA GeForce RTX 4070', recommended, works: true });
  const methods = [found('pci:a', true), found('pci:b', false)];
  const reason = 'NVIDIA NVENC on NVIDIA GeForce RTX 4070 encodes H.264 and HEVC at 900 fps.';
  const said = (cards) => [hwReason({ methods, recommendation: { reason } }, cards), ...methods.map((m) => hwRecommended(m, cards))];
  assert.deepEqual(said([CARD]), [null, false, false], 'nor is another one in its place: that is for a hardware test to say');
  // The other one failed: that takes nothing away. And servers up to now don't say which have.
  for (const cards of [[{ ...CARD, deviceKey: 'pci:b' }], [], undefined]) assert.deepEqual(said(cards), [{ tone: 'success', text: reason }, true, false]);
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

test('load balancing: Automatic is offered first, then the ways of before, each with a name and a hint in every language', () => {
  assert.deepEqual(BALANCING, ['automatic', 'priority', 'least-busy', 'proportional']);
  for (const [code, texts] of Object.entries({ en, es, fr, it, ro })) {
    const missing = BALANCING.flatMap((b) => [`admin.targets.balancing.${b}`, `admin.targets.balancing.${b}.hint`]).filter((key) => !(key in texts));
    assert.deepEqual(missing, [], `${code}: texts missing`);
  }
});

test('load balancing: only the ways that the server knows are offered, in the app\'s order, and always the one that is set', () => {
  const before = ['priority', 'least-busy', 'proportional'];
  assert.deepEqual(balancingsFor(['proportional', 'priority', 'automatic', 'least-busy'], 'priority'), BALANCING);
  assert.deepEqual(balancingsFor(undefined, 'least-busy'), before, 'an older server, or one that hasn\'t answered yet');
  assert.deepEqual(balancingsFor(undefined, 'automatic'), BALANCING, 'it is set');
  assert.deepEqual(balancingsFor([...BALANCING, 'by-the-moon'], 'priority'), BALANCING, 'a newer server: one that this app has no name for');
  assert.deepEqual(balancingsFor(['priority'], 'proportional'), ['priority', 'proportional']);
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
