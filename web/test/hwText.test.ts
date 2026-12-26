// Hardware detection report texts (written in English by server/src/services/hwdetect.ts) are shown in the viewer's
// language; raw ffmpeg output inside them is kept, and text the table doesn't know passes through unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

const i18n = await import('../src/i18n/index.ts');
const { hwBadge, hwText, hwToneMapping } = await import('../src/utils/hwText.ts');

const FORMS = [
  // recommendation.reason (older servers and workers say the second)
  'Converts with its processor.',
  'No working hardware encoder was found, so transcoding stays on the CPU.',
  'Intel Quick Sync on Intel iHD driver for Intel(R) Gen Graphics - 24.1.0 () encodes H.264 and HEVC and AV1 at 412 fps. HDR tone-mapping: vaapi.',
  'NVIDIA NVENC on NVIDIA GeForce RTX 3060 encodes H.264 and HEVC at 900 fps.',
  'VA-API (Intel/AMD, Linux) encodes H.264.',
  'Apple VideoToolbox on Apple M2 encodes H.264 and AV1. HDR tone-mapping: videotoolbox.',
  // unavailable
  'This ffmpeg build has no h264_vaapi encoder.',
  'This ffmpeg build has no libx264 encoder.',
  'No /dev/dri/renderD* device found. In Docker, pass --device /dev/dri (and add the render group).',
  'No Intel GPU found (Quick Sync needs an Intel iGPU or Arc card).',
  'No /dev/dri render device found.',
  'No NVIDIA GPU found (nvidia-smi not available). In Docker, use the NVIDIA Container Toolkit (--gpus all).',
  'No V4L2 memory-to-memory encoder found (/dev/video*). Raspberry Pi 5 has no hardware H.264 encoder.',
  'Rockchip RK3588 detected, but this ffmpeg build has no rkmpp encoders — use an ffmpeg-rockchip / jellyfin-ffmpeg build.',
  'No Rockchip MPP device (/dev/mpp_service) found.',
  'Not a Rockchip device (and this ffmpeg build has no rkmpp encoders).',
  'No NVIDIA GPU found.',
  'No Intel GPU found.',
  'No AMD GPU found.',
  'ffmpeg not found at /usr/lib/jellyfin-ffmpeg/ffmpeg',
  // test errors
  'not tested',
  'V4L2 M2M (Raspberry Pi / ARM) has no AV1 encoder',
  'Rockchip MPP (RK3588 …) has no H264 encoder',
  'HEVC/AV1 are only encoded with hardware',
  'av1_qsv is not in this ffmpeg build',
  'H.264 encoding failed, so this was not tried',
  'Timed out after 20s',
  'ffmpeg exited with code 1',
  'ffmpeg exited with code null',
  'No H.264 test clip',
  'No 10-bit test clip (needs libx265)',
  'No HDR test clip (needs libx265)',
  'V4L2 M2M (Raspberry Pi / ARM) decodes on the CPU',
  'ffmpeg has no tonemap_opencl filter',
  'ffmpeg has no hwupload_cuda, tonemap_cuda filter',
  // notes
  'h264_vaapi only works in low-power mode (-low_power 1).',
  'Subtitles are burned in on the CPU: the GPU overlay test failed.',
  'Hardware decoding failed; encoding still works (frames are decoded on the CPU).',
  '10-bit HEVC could not be decoded on this device.',
  'AMD on Linux uses VA-API through Mesa (radeonsi).',
  'No HDR tone-mapping path works; HDR sources would look washed out on SDR screens.',
  'Runs over DXVA2: the D3D11 test failed (unknown error). This is normal for 6th–10th gen Intel graphics.',
  'Runs over DXVA2: the D3D11 test failed (Error creating a MFX session: -9. | Device creation failed: -1313558101.). This is normal for 6th–10th gen Intel graphics.',
  'Also tried over DXVA2: failed.',
  'Also tried over DXVA2: Timed out after 20s.',
  'Could not create the H.264 test clip: ffmpeg exited with code 1',
  'Could not create the HDR10 test clip: Unknown encoder \'libx265\'',
  '10-bit and tone-mapping tests need libx265 in ffmpeg to create the HDR test clip.',
  'ffmpeg was not found.',
];

test('every server form comes back in Spanish', async () => {
  i18n.syncLocale('es');
  await i18n.ensureLocale('es');
  for (const s of FORMS) {
    const out = hwText(s);
    assert.notEqual(out, s, s);
    assert.doesNotMatch(out, /admin\.(hwText|hardwareDetect|plugins)\./, `missing key for: ${s}`);
  }
  i18n.syncLocale('en');
});

test('without a card that works a computer converts with its processor, whichever version says so', async () => {
  const says = { en: 'Converts with its processor.', es: 'Convierte con su procesador.', fr: 'Convertit avec son processeur.', it: 'Converte con il suo processore.', ro: 'Convertește cu procesorul său.' } as const;
  for (const [locale, text] of Object.entries(says)) {
    i18n.syncLocale(locale as keyof typeof says);
    await i18n.ensureLocale(locale as keyof typeof says);
    assert.deepEqual(FORMS.slice(0, 2).map(hwText), [text, text]);
  }
  i18n.syncLocale('en');
});

test('a card whose turn in the hardware test hasn\'t come yet is not called broken', () => {
  const method = (h264: object, more: object = {}) => ({ available: true, works: false, encode: { h264 }, ...more }) as unknown as Parameters<typeof hwBadge>[0];
  const waits = { works: false, skipped: true };
  assert.deepEqual(hwBadge(method(waits, { incomplete: true })), { tone: 'muted', text: 'not tested' });
  assert.deepEqual(hwBadge(method({ works: false }, { incomplete: true })), { tone: 'danger', text: 'Failed' });
  assert.deepEqual(hwBadge(method(waits)), { tone: 'danger', text: 'Failed' });
  assert.deepEqual(hwBadge(method({ works: true }, { works: true, incomplete: true })), { tone: 'success', text: 'Works' });
  assert.deepEqual(hwBadge(method(waits, { available: false })), { tone: 'muted', text: 'Not available' });
  // Its line for tone mapping doesn't either.
  assert.deepEqual(hwToneMapping({ path: null, tried: [] }), { tone: 'muted', text: 'not tested' });
  const failed = { path: 'opencl' as const, works: false, error: 'no', fps: null };
  assert.deepEqual(hwToneMapping({ path: null, tried: [failed] }), { tone: 'danger', text: 'none works' });
  assert.deepEqual(hwToneMapping({ path: 'vaapi', tried: [failed, { ...failed, path: 'vaapi', works: true, error: null }] }), { tone: 'success', text: 'vaapi' });
});

test('raw tool output and names inside a text are kept', async () => {
  i18n.syncLocale('es');
  await i18n.ensureLocale('es');
  assert.match(hwText('This ffmpeg build has no h264_vaapi encoder.'), /h264_vaapi/);
  assert.match(hwText('ffmpeg not found at /opt/ffmpeg/bin/ffmpeg'), /\/opt\/ffmpeg\/bin\/ffmpeg/);
  assert.match(hwText('NVIDIA NVENC on NVIDIA GeForce RTX 3060 encodes H.264 and HEVC at 900 fps.'), /NVIDIA NVENC.*NVIDIA GeForce RTX 3060.*H\.264.*HEVC.*900/);
  const dx = hwText('Runs over DXVA2: the D3D11 test failed (Error creating a MFX session: -9.). This is normal for 6th–10th gen Intel graphics.');
  assert.match(dx, /\(Error creating a MFX session: -9\.\)/);
  // A nested text of ours is translated too.
  assert.doesNotMatch(hwText('Also tried over DXVA2: Timed out after 20s.'), /Timed out/);
  i18n.syncLocale('en');
});

test('unknown text (an ffmpeg error snippet) passes through unchanged', () => {
  i18n.syncLocale('es');
  for (const s of ['Device creation failed: -22. | Failed to set value \'vaapi=va:/dev/dri/renderD128\'', 'spawn ffmpeg ENOENT', 'Something else entirely.']) {
    assert.equal(hwText(s), s);
  }
  i18n.syncLocale('en');
});
