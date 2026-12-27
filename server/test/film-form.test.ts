// The form of a film, its codec and its container, is settled once, before its first part: by the first entry of the list. All its
// qualities and every later machine keep to it. The rule by itself, then films that the fake converter (film-fake.ts) makes on
// graphics cards that only a made-up hardware test knows. What a film begins with on the machine that gets it: keep-up-memory.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { HlsRendition, HwDetectReport, HwMethodResult, TranscodeVideoCodec } from '@mediamax/shared';
import type { TranscodeOptions } from '../src/services/transcoder.ts';
import { fakeConverter, option } from './film-fake.ts';
import { CARD, FILM, FMP4, ask, cleanup, filmJob, workerJob } from './film-jobs.ts';

const { createRenditionManager, renditionRequest } = await import('../src/services/abr.ts');
const { formOf, judgeHeader } = await import('../src/services/filmForm.ts');
const { FilmInHand } = await import('../src/services/filmInHand.ts');
const { softwareTarget } = await import('../src/services/gpuSelect.ts');
const { getSettings, updateSettings } = await import('../src/services/settings.ts');
const { setDetectReport } = await import('../src/services/transcoder.ts');
const reg = await import('../src/services/workers/registry.ts');

test('the first entry settles the form: H.264 is MPEG-TS unless its sound needs fMP4', () => {
  assert.deepEqual(formOf({ hw: 'nvenc', codec: 'h264' }, false), { codec: 'h264', segmentType: 'mpegts' });
  assert.deepEqual(formOf({ hw: 'none', codec: 'hevc' }, false), { codec: 'h264', segmentType: 'mpegts' }, 'a processor');
  assert.deepEqual(formOf({ hw: 'nvenc', codec: 'hevc' }, false), { codec: 'hevc', segmentType: 'fmp4' });
  assert.deepEqual(formOf({ hw: 'nvenc', codec: 'h264' }, true), { codec: 'h264', segmentType: 'fmp4' });
});

test('a header is judged only when another machine made it', () => {
  const sent = { bytes: Buffer.from('a header'), maker: 'card 1' };
  assert.equal(judgeHeader(null, Buffer.from('a header'), 'card 1'), 'first');
  assert.equal(judgeHeader(sent, Buffer.from('a header'), 'card 1'), 'same-maker');
  assert.equal(judgeHeader(sent, Buffer.from('A header'), 'card 1'), 'same-maker', 'whatever is in it');
  assert.equal(judgeHeader(sent, Buffer.from('a header'), 'card 2'), 'same');
  assert.equal(judgeHeader(sent, Buffer.from('a headeR'), 'card 2'), 'different', 'one byte');
  assert.equal(judgeHeader(sent, Buffer.from('a header.'), 'card 2'), 'different', 'one byte more');
  // Card 2 has written the same one once.
  const both = { ...sent, alike: ['card 2'] };
  assert.equal(judgeHeader(both, Buffer.from('A header'), 'card 2'), 'same-maker');
  assert.equal(judgeHeader(both, Buffer.from('A header'), 'card 3'), 'different');
});

/* ------------------------------------ films ----------------------------------- */

/** A graphics card, by its place, and what the hardware test says that it makes. */
function card(place: number, ...makes: TranscodeVideoCodec[]): HwMethodResult {
  const encode = (codec: TranscodeVideoCodec) => ({ works: makes.includes(codec), error: null, fps: 200, encoder: `${codec}_nvenc` });
  return {
    id: `nvenc:${place}`, hwAccel: 'nvenc', label: 'NVENC', device: null, gpuIndex: place, deviceName: 'NVIDIA GeForce RTX 4070', deviceKey: `pci:${place}`, available: true, works: makes.includes('h264'), error: null,
    encode: { h264: encode('h264'), hevc: encode('hevc'), av1: encode('av1') }, decode: null, tenBit: null, toneMapping: { path: null, tried: [] }, fps: 200, recommended: false, notes: [],
  };
}
/** There was a new hardware test, and these are the cards. */
const tested = (...methods: HwMethodResult[]) => setDetectReport({
  ranAt: '', durationMs: 0, platform: process.platform, arch: 'x64', ffmpeg: { path: '', version: null, hwaccels: [], encoders: [], filters: [] }, devices: [], methods,
  recommendation: { id: '', hwAccel: 'none', device: null, gpuIndex: null, reason: '' },
} satisfies HwDetectReport);
/** Until the end of the test this server has these cards. A film goes to the first one, then to the next, and last to the processor. */
function cards(...methods: HwMethodResult[]) {
  const { transcoding } = getSettings();
  cleanup.push(() => {
    setDetectReport(null);
    updateSettings({ transcoding });
  });
  updateSettings({ transcoding: {
    ...transcoding, mode: 'advanced', balancing: 'priority', softwareFallback: true,
    targets: methods.map(({ deviceKey, gpuIndex }) => ({ id: `card-${gpuIndex}`, enabled: true, hwAccel: 'nvenc', deviceKey: deviceKey!, gpuIndex: gpuIndex!, softwareDecode: false })),
  } });
  tested(...methods);
}
/** Until the end of the test the admin's list lets this card make these only. */
function limit(place: number, ...codecs: TranscodeVideoCodec[]) {
  const { transcoding } = getSettings();
  updateSettings({ transcoding: { ...transcoding, targets: transcoding.targets.map((t) => (t.gpuIndex === place ? { ...t, conditions: { codecs } } : t)) } });
}
/** What its player would like best. */
const HEVC = { videoCodec: 'hevc' } as const;
/** For a player that takes a header with each part. */
const headers = () => ({ film: { viewer: 'header-per-part', handCounts: false, midFilm: false, headerPerPart: true, hand: new FilmInHand(4000, 0) } });
const encoders = (fake: ReturnType<typeof fakeConverter>) => fake.runs.map((run) => option(run, '-c:v'));
/** And on which card. */
const makers = (fake: ReturnType<typeof fakeConverter>) => fake.runs.map((run) => [option(run, '-c:v'), option(run, '-init_hw_device')]);

for (const [sound, o, segmentType] of [['AAC', {}, 'mpegts'], ['E-AC-3', FMP4, 'fmp4']] as const) {
  test(`a HEVC card further down the list changes nothing about an H.264 film with ${sound} sound`, async () => {
    cards(card(1, 'h264'), card(2, 'h264', 'hevc'));
    const fake = fakeConverter((run) => (run === 1 ? { FAKE_FAIL_AT: 0 } : {}));
    const job = filmJob({ ...HEVC, ...o });
    assert.equal(job.segmentType, segmentType);
    job.start(0);
    await ask(job, 0);
    assert.deepEqual([job.entry.physicalKey, encoders(fake)], ['local:pci:2', ['h264_nvenc', 'h264_nvenc']]);
  });
}

test('a HEVC film that has gone on in H.264 stays in it, although the next card makes HEVC', async () => {
  cards(card(1, 'h264', 'hevc'), card(2, 'h264', 'hevc'));
  // HEVC fails at once. Later on this card doesn't make H.264 any more either. (The next one is of the same kind, so its header in
  // H.264 is the same as well, wherever in the film it begins.)
  const fake = fakeConverter((run) => ({ FAKE_HEADER: 'the header', ...(run === 1 || run === 3 ? { FAKE_FAIL_AT: 0 } : {}) }));
  const job = filmJob(HEVC);
  assert.equal(job.segmentType, 'fmp4');
  job.start(0);
  await job.initSegment();
  await ask(job, 0);
  await ask(job, 300);
  assert.equal(encoders(fake)[0], 'hevc_nvenc');
  assert.ok(fake.runs.length > 3 && !encoders(fake).slice(1).includes('hevc_nvenc'), encoders(fake).join());
});

test('with a header for each part a film can go on in H.264 after parts have gone out, but never back in AV1', async () => {
  cards(card(1, 'h264', 'av1'), card(2, 'h264', 'av1'));
  // AV1 fails at part 3. Later on this card doesn't make H.264 any more either.
  const fake = fakeConverter((run) => (run === 1 ? { FAKE_FAIL_AT: 3 } : run === 3 ? { FAKE_FAIL_AT: 0 } : {}));
  const job = filmJob({ videoCodec: 'av1', ...headers() });
  assert.deepEqual([job.segmentType, job.headerPerPart], ['fmp4', true]);
  job.start(0);
  for (const n of [0, 1, 2, 3]) {
    await job.partHeader(n);
    await ask(job, n);
  }
  assert.deepEqual([job.entry.physicalKey, encoders(fake)], ['local:pci:1', ['av1_nvenc', 'h264_nvenc']]);
  await ask(job, 300);
  // The next card is there for AV1, and goes on in H.264 as well.
  assert.deepEqual([job.entry.physicalKey, encoders(fake)], ['local:pci:2', ['av1_nvenc', 'h264_nvenc', 'h264_nvenc', 'h264_nvenc']]);
  assert.equal(job.headerPerPart, true, 'settled with its first codec');
});

for (const [why, limited, ...makes] of [['its settings leave that out', true, 'h264', 'av1'], ['that has failed the hardware test', false, 'av1']] as const) {
  test(`with a header for each part: once a film is in H.264, a card that is in the list for AV1 only is passed over (${why})`, async () => {
    cards(card(1, 'h264', 'av1'), card(2, ...makes), card(3, 'h264', 'av1'));
    if (limited) limit(2, 'av1');
    // Card 1 fails in AV1 at part 1, and in H.264 at part 2.
    const fake = fakeConverter((run) => (run < 3 ? { FAKE_FAIL_AT: run } : {}));
    const job = filmJob({ videoCodec: 'av1', ...headers() });
    job.start(0);
    for (const n of [0, 1, 2]) await ask(job, n);
    assert.deepEqual(makers(fake), [['av1_nvenc', 'cuda=cu:1'], ['h264_nvenc', 'cuda=cu:1'], ['h264_nvenc', 'cuda=cu:3']]);
  });
}

test('with one header for all parts a film begins anew on such a card, in AV1, as long as nothing has gone out', async () => {
  cards(card(1, 'h264', 'av1'), card(2, 'h264', 'av1'));
  limit(2, 'av1');
  const fake = fakeConverter((run) => (run < 3 ? { FAKE_FAIL_AT: 0 } : {}));
  const job = filmJob({ videoCodec: 'av1' });
  job.start(0);
  await ask(job, 0);
  assert.deepEqual(makers(fake), [['av1_nvenc', 'cuda=cu:1'], ['h264_nvenc', 'cuda=cu:1'], ['av1_nvenc', 'cuda=cu:2']]);
});

test('with a header for each part: a quality whose PC is gone passes over such a card too when another quality has gone down to H.264', async () => {
  const fake = fakeConverter();
  let down = false;
  const w = await workerJob('Gone shed', { ...headers(), form: { codec: 'av1', segmentType: 'fmp4' }, filmStaysH264: () => down });
  const onlyAv1 = { ...CARD, codec: 'av1' as const, noH264: true };
  Object.assign(w.job, { chain: [{ ...w.job.entry, hw: 'nvenc', codec: 'av1' }, onlyAv1, softwareTarget()], hw: 'nvenc', codec: 'av1' });
  w.job.start(0);
  for (const what of ['init', 0] as const) await w.put(what, 'by the worker '.padEnd(300, '.'));
  await ask(w.job, 0);
  assert.equal(option(w.starts()[0], '-c:v'), 'av1_nvenc');
  down = true;
  reg.onWorkerMessage(w.worker.id, { type: 'job.error', jobId: w.starts()[0].jobId, message: 'the worker disconnected' });
  await ask(w.job, 1);
  assert.deepEqual([w.job.entry.entryId, encoders(fake)], ['software', ['libx264']]);
});

const LADDER: HlsRendition[] = [
  { id: 0, height: 720, width: 1280, videoKbps: 4000, bandwidth: 4_500_000, label: '720p' },
  { id: 1, height: 480, width: 854, videoKbps: 1500, bandwidth: 1_800_000, label: '480p' },
  { id: 2, height: 360, width: 640, videoKbps: 700, bandwidth: 900_000, label: '360p' },
];
let films = 0;
/**
 * A film in Auto: ask for a part of one of its qualities as a player does, by the name in that quality's list. Answers the name.
 * If the list has a header with that part, it is asked for too, and has to be that of the run that made the part.
 */
function inAuto(o: Partial<TranscodeOptions> = HEVC) {
  const m = createRenditionManager(`film-${process.pid}-form-${++films}`, { ...FILM, ...o }, LADDER, 0, 0);
  cleanup.push(() => m.stop());
  const read = async (name: string) => {
    const file = await renditionRequest(m, name, '');
    assert.ok(file?.kind === 'file' && fs.statSync(file.path).size > 0, `${name} has something in it`);
    return fs.readFileSync(file.path, 'utf8');
  };
  return async (quality: number, n: number) => {
    const list = await renditionRequest(m, `r${quality}.m3u8`, '');
    const lines = list?.kind === 'playlist' ? list.body.split('\n') : [];
    const at = lines.findIndex((line) => line.startsWith(`r${quality}_seg${n}.`));
    assert.ok(at > 0, `part ${n} is in the list`);
    const own = lines[at - 2].match(/^#EXT-X-MAP:URI="(r\d+_seg\d+_init\.mp4)"$/)?.[1];
    assert.equal(!!own, !!o.film?.headerPerPart && o.videoCodec === 'av1', 'a header with each part');
    const [part, header] = await Promise.all([read(lines[at]), own ? read(own) : null]);
    if (header) assert.equal(header.match(/run from \d+/)![0], part.match(/run from \d+/)![0]);
    return lines[at];
  };
}

test('Auto: the card is gone between two qualities, and the second one has the names its list gives', async () => {
  cards(card(1, 'h264', 'hevc'));
  const fake = fakeConverter();
  const part = inAuto();
  assert.equal(await part(0, 0), 'r0_seg0.m4s');
  tested(card(1));
  assert.equal(await part(1, 3), 'r1_seg3.m4s');
  assert.deepEqual(encoders(fake), ['hevc_nvenc', 'libx264']);
});

test('Auto: a card that comes back doesn\'t turn an H.264 film into HEVC', async () => {
  cards(card(1));
  const fake = fakeConverter();
  const part = inAuto();
  assert.equal(await part(0, 0), 'r0_seg0.ts');
  tested(card(1, 'h264', 'hevc'));
  assert.equal(await part(1, 3), 'r1_seg3.ts');
  assert.deepEqual(encoders(fake), ['libx264', 'h264_nvenc']);
});

test('Auto, with a header for each part: when one quality has gone down to H.264, the others begin in that', async () => {
  cards(card(1, 'h264', 'av1'));
  const fake = fakeConverter((run) => (run === 1 ? { FAKE_FAIL_AT: 3 } : {}));
  const part = inAuto({ videoCodec: 'av1', ...headers() });
  for (const n of [0, 1, 2, 3, 4]) await part(0, n);
  assert.deepEqual(encoders(fake), ['av1_nvenc', 'h264_nvenc']);
  assert.equal(await part(1, 5), 'r1_seg5.m4s');
  // Only two are there at a time: the third one ends the first, which is then made anew.
  await part(2, 6);
  await part(0, 7);
  assert.deepEqual([encoders(fake), fake.runs.map((run) => run.from)], [['av1_nvenc', 'h264_nvenc', 'h264_nvenc', 'h264_nvenc', 'h264_nvenc'], [0, 3, 5, 6, 7]]);
});

test('Auto, with a header for each part: after that a quality goes to a card that may make H.264', async () => {
  cards(card(1, 'h264', 'av1'), card(2, 'h264', 'av1'));
  limit(1, 'av1');
  const fake = fakeConverter((run) => (run === 1 ? { FAKE_FAIL_AT: 1 } : {}));
  const part = inAuto({ videoCodec: 'av1', ...headers() });
  for (const n of [0, 1]) await part(0, n);
  await part(1, 2);
  assert.deepEqual(makers(fake), [['av1_nvenc', 'cuda=cu:1'], ['h264_nvenc', 'cuda=cu:1'], ['h264_nvenc', 'cuda=cu:2']]);
});

test('Auto, with a header for each part: a quality that began in AV1 goes on in H.264 when another one has gone down to it meanwhile', async () => {
  cards(card(1, 'h264', 'av1'));
  const fake = fakeConverter((run) => (run === 2 ? { FAKE_FAIL_AT: 2 } : {}));
  const part = inAuto({ videoCodec: 'av1', ...headers() });
  await part(0, 0);
  await part(1, 2);
  assert.deepEqual(encoders(fake), ['av1_nvenc', 'av1_nvenc', 'h264_nvenc']);
  await part(0, 300);
  assert.deepEqual(encoders(fake), ['av1_nvenc', 'av1_nvenc', 'h264_nvenc', 'h264_nvenc']);
  // What it has made in AV1 stays, with its header.
  await part(0, 0);
  assert.equal(fake.parts.filter((n) => n === 0).length, 1);
});

test('Auto: a HEVC film has one header for all its parts, and each of its qualities begins in HEVC', async () => {
  cards(card(1, 'h264', 'hevc'));
  const fake = fakeConverter((run) => (run === 1 ? { FAKE_FAIL_AT: 0 } : {}));
  const part = inAuto({ ...HEVC, ...headers() });
  await part(0, 0);
  assert.equal(await part(1, 3), 'r1_seg3.m4s');
  assert.deepEqual(encoders(fake), ['hevc_nvenc', 'h264_nvenc', 'hevc_nvenc']);
});

test('Basic mode: a card that makes only HEVC gives an H.264 film to the processor, and the dashboard says why', async () => {
  cards(card(0, 'hevc'));
  updateSettings({ transcoding: { ...getSettings().transcoding, mode: 'basic', hwAccel: 'nvenc' } });
  const fake = fakeConverter();
  const job = filmJob({ ...HEVC, form: { codec: 'h264', segmentType: 'mpegts' } });
  job.start(0);
  await ask(job, 0);
  assert.deepEqual([encoders(fake), job.info!.hwFallback], [['libx264'], 'nvenc: h264_nvenc failed the hardware test, used software']);
});
