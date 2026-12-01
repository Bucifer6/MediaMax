// Subtitle OCR (transcoding phase 5): the PGM stream, finding and cutting text blocks, telling repeated frames from
// new ones, the ffmpeg command, Tesseract language choice and output, OCR clean-up, cue building, the job pipeline
// (with stand-in programs), the burn-in choice for clients, and a real run on a small PGS file when Tesseract is
// installed (skipped otherwise).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { db } = await import('../src/db.ts');
const img = await import('../src/services/subocr/image.ts');
const text = await import('../src/services/subocr/text.ts');
const engine = await import('../src/services/subocr/engine.ts');
const queue = await import('../src/services/subocr/queue.ts');
const { subtitleTrackList } = await import('../src/services/subtitles.ts');
const { getSettings, updateSettings } = await import('../src/services/settings.ts');

const here = path.dirname(fileURLToPath(import.meta.url));

/** A white frame with dark rectangles ("text") at the given boxes. */
function frame(w: number, h: number, boxes: { x: number; y: number; w: number; h: number; v?: number }[] = []): img.GrayFrame {
  const data = new Uint8Array(w * h).fill(255);
  for (const b of boxes) for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) data[y * w + x] = b.v ?? 0;
  return { width: w, height: h, data };
}

/* ----------------------------------- PGM ----------------------------------- */

test('PGM frames: encode, parse, and split from a pipe however the chunks are cut', () => {
  const a = frame(7, 5, [{ x: 1, y: 1, w: 2, h: 2 }]);
  const b = frame(4, 3, [{ x: 0, y: 0, w: 1, h: 1, v: 9 }]);
  const enc = img.encodePgm(a);
  assert.deepEqual([...img.parsePgm(enc).data], [...a.data]);
  assert.deepEqual(img.pgmHeader(Buffer.from('P5\n# comment\n7 5\n255\n')), { width: 7, height: 5, maxval: 255, dataOffset: 21 });
  assert.equal(img.pgmHeader(Buffer.from('P5\n7 5')), null, 'header not complete yet');
  assert.throws(() => img.pgmHeader(Buffer.from('P6\n7 5\n255\n')), /binary PGM/);
  const stream = Buffer.concat([enc, img.encodePgm(b), enc]);
  for (const size of [1, 3, 13, 40, stream.length]) {
    const s = new img.PgmStream();
    const out: img.GrayFrame[] = [];
    for (let i = 0; i < stream.length; i += size) out.push(...s.push(stream.subarray(i, i + size)));
    assert.deepEqual(out.map((f) => [f.width, f.height]), [[7, 5], [4, 3], [7, 5]], `chunks of ${size}`);
    assert.deepEqual([...out[1].data], [...b.data]);
    assert.equal(s.pending, 0);
  }
});

/* ------------------------------- finding text ------------------------------- */

test('text blocks: bounding box, top sign and two-line dialogue, specks dropped', () => {
  assert.equal(img.inkBox(frame(100, 60)), null, 'blank');
  assert.deepEqual(img.inkBox(frame(100, 60, [{ x: 10, y: 5, w: 3, h: 2 }, { x: 50, y: 40, w: 10, h: 4 }])), { x: 10, y: 5, w: 50, h: 39 });
  // 1080-line canvas: a sign at the top, two dialogue lines (12 px apart) at the bottom, and a 2-pixel speck.
  const f = frame(1920, 1080, [{ x: 800, y: 80, w: 300, h: 40 }, { x: 600, y: 900, w: 700, h: 45 }, { x: 650, y: 957, w: 600, h: 45 }, { x: 5, y: 500, w: 1, h: 2 }]);
  const regions = img.inkRegions(f);
  assert.deepEqual(regions, [{ x: 800, y: 80, w: 300, h: 40 }, { x: 600, y: 900, w: 700, h: 102 }]);
  assert.deepEqual(regions.map((r) => img.isTopRegion(1080, r)), [true, false]);
  assert.equal(img.ocrScale(1080, regions[1]), 1);
  assert.equal(img.ocrScale(576, regions[1]), 2, 'DVD-sized pictures are enlarged');
  assert.equal(img.ocrScale(1080, { x: 0, y: 0, w: 100, h: 30 }), 2, 'small blocks are enlarged');
  assert.equal(img.ocrMargin(1080), 16);
  assert.equal(img.ocrMargin(360), 8);
});

test('crops keep a white margin beyond the edges and scale up smoothly', () => {
  const f = frame(10, 10, [{ x: 0, y: 0, w: 2, h: 2 }]);
  const c = img.cropText(f, { x: 0, y: 0, w: 2, h: 2 }, 3);
  assert.equal(c.width, 8);
  assert.equal(c.height, 8);
  assert.equal(c.data[0], 255, 'padding is white');
  assert.equal(c.data[3 * 8 + 3], 0, 'the text pixel moved by the margin');
  const big = img.cropText(f, { x: 0, y: 0, w: 2, h: 2 }, 3, 2);
  assert.deepEqual([big.width, big.height], [16, 16]);
  assert.equal(big.data[7 * 16 + 7], 0);
  assert.ok(big.data[5 * 16 + 5] > 0 && big.data[5 * 16 + 5] < 255, 'bilinear edge');
});

test('repeats and fades are one screen change; the clearest frame is kept; blanks end it', () => {
  const W = 200;
  const H = 120;
  const a = frame(W, H, [{ x: 20, y: 90, w: 150, h: 15 }]);
  const aFaint = frame(W, H, [{ x: 20, y: 90, w: 150, h: 15, v: 180 }]);
  const b = frame(W, H, [{ x: 30, y: 10, w: 60, h: 12 }]);
  assert.ok(img.inkSignature(a, img.inkBox(a)!).equals(img.inkSignature(aFaint, img.inkBox(aFaint)!)), 'same shape, other brightness');
  assert.ok(img.inkWeight(a, img.inkBox(a)!) > img.inkWeight(aFaint, img.inkBox(aFaint)!));
  const c = new engine.EventCollector(60_000);
  const out = [
    c.push(frame(W, H), 0), c.push(aFaint, 1000), c.push(a, 1100), c.push(a, 2999), c.push(frame(W, H), 3000),
    c.push(b, 4000), c.push(frame(W, H), 4294967295),
  ].filter(Boolean) as engine.RawEvent[];
  assert.deepEqual(out.map((e) => [e.startMs, e.endMs, e.blocks.length, e.blocks[0].top]), [[1000, 3000, 1, false], [4000, 9000, 1, true]]);
  // The kept picture is the dark one (the fade's last step), cut with a margin.
  const block = out[0].blocks[0].image;
  assert.equal(Math.min(...block.data), 0);
  assert.equal(c.finish(null), null);
});

/* --------------------------------- ffmpeg ---------------------------------- */

test('ffmpeg command: one subtitle stream drawn as PGM frames, nothing else decoded', () => {
  const args = engine.ocrExtractArgs('/media/Film.mkv', 3);
  const s = args.join(' ');
  assert.match(s, /-discard:v all -discard:a all -i \/media\/Film\.mkv/);
  assert.ok(args.includes('[0:3]premultiply=inplace=1,format=gray,negate,showinfo[ocr]'));
  assert.match(s, /-map \[ocr\] -fps_mode passthrough -c:v pgm -f image2pipe pipe:1$/);
  const side = engine.ocrExtractArgs('/media/Film.sup', null).join(' ');
  assert.ok(!side.includes('-discard'));
  assert.ok(side.includes('[0:s:0]premultiply'));
  assert.equal(engine.parseShowinfoTime('[Parsed_showinfo_3 @ 0x56] n:   9 pts:   5500 pts_time:5.5     duration:      0 fmt:gray'), 5500);
  assert.equal(engine.parseShowinfoTime('[Parsed_showinfo_3 @ 0x56] n:   2 pts:1103399 pts_time:12.26 duration'), 12260);
  assert.equal(engine.parseShowinfoTime('[Parsed_showinfo_3 @ 0x56] color_range:pc color_space:unknown'), null);
});

/* ---------------------------------- text ----------------------------------- */

test('Tesseract language: the track\'s own data, else English with the missing data named', () => {
  const installed = ['eng', 'ron', 'srp_latn', 'chi_tra'];
  assert.deepEqual(text.pickTesseractLanguage('rum', installed), { code: 'ron', missing: null });
  assert.deepEqual(text.pickTesseractLanguage('ro', installed), { code: 'ron', missing: null });
  assert.deepEqual(text.pickTesseractLanguage('srp', installed), { code: 'srp_latn', missing: null });
  assert.deepEqual(text.pickTesseractLanguage('chi', installed), { code: 'chi_tra', missing: null });
  assert.deepEqual(text.pickTesseractLanguage('ger', installed), { code: 'eng', missing: 'deu' });
  assert.deepEqual(text.pickTesseractLanguage(null, installed), { code: 'eng', missing: null });
  assert.deepEqual(text.pickTesseractLanguage('fre', ['deu']), { code: 'deu', missing: 'fra' });
  assert.deepEqual(text.pickTesseractLanguage('eng', []), { code: null, missing: 'eng' });
  assert.deepEqual(text.splitPages('One\n\fTwo\nlines\n\f\f', 3), ['One\n', 'Two\nlines\n', '']);
  assert.equal(text.splitPages('One\n\f', 2), null, 'pages missing');
});

test('OCR clean-up: pipes, English I, dashes, stray marks and empty lines', () => {
  assert.equal(text.cleanOcrText('| thought you said\n|t was wi|| be fine.\n'), 'I thought you said\nIt was will be fine.');
  assert.equal(text.cleanOcrText("—  l'm   here, l think.\nlt's late."), "- I'm here, I think.\nIt's late.");
  assert.equal(text.cleanOcrText('the |ast time'), 'the last time');
  assert.equal(text.cleanOcrText("l'homme et l'enfant", 'fre'), "l'homme et l'enfant", 'English rules only for English');
  assert.equal(text.cleanOcrText('_ \n~~\nHello there. _\n\n'), 'Hello there.');
  assert.equal(text.cleanOcrText("''Quoted''\n?!"), '"Quoted"\n?!');
  assert.equal(text.cleanOcrText(''), '');
});

test('cues: a sign that stays across dialogue changes is one cue; blips dropped; endless cues cut; SRT tags the top', () => {
  const cues = text.buildCues([
    { startMs: 1000, endMs: 3000, regions: [{ text: 'EXIT', top: true }, { text: 'Go!', top: false }] },
    { startMs: 3000, endMs: 5000, regions: [{ text: 'EXIT', top: true }, { text: 'Now.', top: false }] },
    { startMs: 5100, endMs: 5150, regions: [{ text: 'blip', top: false }] },
    { startMs: 6000, endMs: 7000, regions: [{ text: '', top: false }] },
    { startMs: 8000, endMs: 90_000, regions: [{ text: 'Forever', top: false }] },
  ]);
  assert.deepEqual(cues, [
    { startMs: 1000, endMs: 5000, text: 'EXIT', top: true },
    { startMs: 1000, endMs: 3000, text: 'Go!', top: false },
    { startMs: 3000, endMs: 5000, text: 'Now.', top: false },
    { startMs: 8000, endMs: 28_000, text: 'Forever', top: false },
  ]);
  assert.equal(text.ocrSrt(cues.slice(0, 2)), '1\n00:00:01,000 --> 00:00:05,000\n{\\an8}EXIT\n\n2\n00:00:01,000 --> 00:00:03,000\nGo!\n');
});

/* --------------------------------- pipeline -------------------------------- */

const now = new Date().toISOString();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-ocr-'));
const video = path.join(tmp, 'Film.2001.mkv');
fs.writeFileSync(video, 'not really a video');
const PGS = { index: 3, codec: 'hdmv_pgs_subtitle', language: 'eng', title: null, default: false, forced: false, external: false };
const VOB = { index: 4, codec: 'dvd_subtitle', language: 'ger', title: 'Signs', default: false, forced: true, external: false };
db.insert('libraries', { id: 'ocr-lib', name: 'Movies', type: 'movies', paths: JSON.stringify([tmp]), created_at: now });
db.insert('items', { id: 'ocr-film', library_id: 'ocr-lib', type: 'movie', title: 'Film', sort_title: 'Film', year: 2001, added_at: now, updated_at: now });
db.insert('media', { id: 'ocr-media', item_id: 'ocr-film', path: video, duration_ms: 600_000, audio: '[]', subs: JSON.stringify([{ index: 2, codec: 'subrip', language: 'eng', title: null, default: false, forced: false, external: false }, PGS, VOB]) });
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function fakeDeps(texts: string[], log: string[] = []): queue.OcrDeps {
  const block = (top: boolean) => ({ top, box: { x: 0, y: 0, w: 4, h: 4 }, image: frame(8, 8) });
  return {
    languages: async () => ['eng'],
    read: async (input, index, opts) => {
      log.push(`read:${path.basename(input)}:${index}`);
      opts.onTime?.(300_000);
      await opts.onEvent({ startMs: 1000, endMs: 2500, blocks: [block(false)] });
      await opts.onEvent({ startMs: 3000, endMs: 4000, blocks: [block(true), block(false)] });
      return 2;
    },
    recognise: async (images, language) => {
      log.push(`ocr:${images.length}:${language}`);
      return texts.slice(0, images.length);
    },
  };
}

test('pipeline: a bitmap track becomes a linked text track, titled after its source; converting again replaces it', async () => {
  assert.throws(() => queue.enqueueOcr('ocr-film', 2), /No bitmap subtitle track/);
  const jobs = queue.enqueueOcr('ocr-film');
  assert.deepEqual(jobs.map((j) => [j.streamIndex, j.format, j.status]), [[3, 'pgs', 'queued'], [4, 'vobsub', 'queued']]);
  const log: string[] = [];
  assert.equal(await queue.processOcrJob(jobs[0].id, fakeDeps(['| think so.\n', 'EXIT\n', 'Run!\n'], log)), 'done');
  assert.deepEqual(log, ['read:Film.2001.mkv:3', 'ocr:3:eng']);
  const job = queue.getOcrJob(jobs[0].id)!;
  assert.equal(job.status, 'done');
  assert.equal(job.cues, 3);
  assert.equal(job.ocrLanguage, 'eng');
  let subs = JSON.parse(db.get<{ subs: string }>('SELECT subs FROM media WHERE id = ?', 'ocr-media')!.subs);
  const copy = subs.find((s: { ocrOf?: number }) => s.ocrOf === 3);
  assert.ok(copy, 'linked to its source');
  assert.equal(copy.title, 'English (OCR)');
  assert.equal(copy.language, 'eng');
  assert.equal(fs.readFileSync(copy.path, 'utf8'), '1\n00:00:01,000 --> 00:00:02,500\nI think so.\n\n2\n00:00:03,000 --> 00:00:04,000\n{\\an8}EXIT\n\n3\n00:00:03,000 --> 00:00:04,000\nRun!\n');

  // German forced track without German language data: read as English, said so, saved as forced and titled after the source.
  assert.equal(await queue.processOcrJob(jobs[1].id, fakeDeps(['Ausgang', 'Halt', 'Los'])), 'done');
  assert.match(queue.getOcrJob(jobs[1].id)!.error ?? '', /no "deu" language data/);
  subs = JSON.parse(db.get<{ subs: string }>('SELECT subs FROM media WHERE id = ?', 'ocr-media')!.subs);
  const signs = subs.find((s: { ocrOf?: number }) => s.ocrOf === 4);
  assert.equal(signs.title, 'Signs (OCR)');
  assert.equal(signs.forced, true);

  // Converting again replaces the copy; nothing readable is a skip, not an error.
  queue.enqueueOcr('ocr-film', 3);
  assert.equal(await queue.processOcrJob(jobs[0].id, fakeDeps(['Again.', '', ''])), 'done');
  subs = JSON.parse(db.get<{ subs: string }>('SELECT subs FROM media WHERE id = ?', 'ocr-media')!.subs);
  assert.equal(subs.filter((s: { ocrOf?: number }) => s.ocrOf === 3).length, 1);
  queue.enqueueOcr('ocr-film', 3);
  assert.equal(await queue.processOcrJob(jobs[0].id, fakeDeps(['', '', ''])), 'skipped');
  assert.match(queue.getOcrJob(jobs[0].id)!.error ?? '', /No text was recognised/);

  const item = await queue.ocrItemStatus('ocr-film');
  assert.deepEqual(item.tracks.map((t) => [t.index, t.textIndex != null, t.job?.status]), [[3, true, 'skipped'], [4, true, 'done']]);
});

test('runner: works through the queue one job at a time; a cancelled job doesn\'t stop the others', async () => {
  const [a, b] = queue.enqueueOcr('ocr-film');
  const order: string[] = [];
  const deps = fakeDeps(['One.', 'Two.', 'Three.'], order);
  const slow: queue.OcrDeps = {
    ...deps,
    read: async (input, index, opts) => {
      if (index === 3) {
        // The first job is cancelled while it reads.
        queue.cancelOcrJob(a.id);
        await new Promise((r) => setTimeout(r, 5));
        if (opts.signal?.aborted) throw new Error('stopped');
      }
      return deps.read(input, index, opts);
    },
  };
  assert.equal(await queue.runOcrQueue(() => {}, { deps: slow }), 1);
  assert.equal(queue.ocrRunning(), false);
  assert.equal(queue.getOcrJob(a.id), null, 'cancelled job is gone');
  assert.equal(queue.getOcrJob(b.id)!.status, 'done');
  assert.ok(order.includes('read:Film.2001.mkv:4'));
});

test('scheduled task: only tracks without a copy, in languages Tesseract can read (and the server\'s languages)', async () => {
  db.insert('items', { id: 'ocr-film2', library_id: 'ocr-lib', type: 'movie', title: 'Film 2', sort_title: 'Film 2', added_at: now, updated_at: now });
  const video2 = path.join(tmp, 'Film.2.mkv');
  fs.writeFileSync(video2, 'not a video either');
  db.insert('media', { id: 'ocr-media2', item_id: 'ocr-film2', path: video2, duration_ms: 1000, audio: '[]', subs: JSON.stringify([
    { ...PGS, index: 5, language: 'rum' }, { ...PGS, index: 6, language: 'jpn' }, { ...PGS, index: 7, language: null }, { ...PGS, index: 8, codec: 'dvb_teletext' },
  ]) });
  assert.equal(queue.enqueueMissingOcr(['eng', 'ron']), 2, 'Romanian and the unknown-language track; Japanese has no data, teletext is text');
  assert.equal(queue.enqueueMissingOcr(['eng', 'ron']), 0, 'already queued');
  db.run("DELETE FROM subtitle_ocr_jobs WHERE media_id = 'ocr-media2'");
  updateSettings({ subtitles: { ...getSettings().subtitles!, languages: ['ro'] } });
  assert.equal(queue.enqueueMissingOcr(['eng', 'ron']), 1, 'only the server\'s subtitle languages');
  updateSettings({ subtitles: { ...getSettings().subtitles!, languages: [] } });
  db.run("DELETE FROM subtitle_ocr_jobs WHERE media_id = 'ocr-media2'");
  assert.equal(queue.enqueueMissingOcr(['eng', 'ron'], { filter: () => false }), 0, 'disk-friendly filter');
});

test('playback: a bitmap track with a text copy is not offered for burn-in (setting on by default)', () => {
  assert.deepEqual(getSettings().subtitles?.ocr, { scheduled: false, preferOverBurnIn: true });
  const subs = [PGS, VOB, { index: 2000, codec: 'subrip', language: 'eng', title: 'English (OCR)', default: false, forced: false, external: true, ocrOf: 3 }];
  const pick = (formats: string[] | null, preferOcr: boolean) => {
    const r = subtitleTrackList('', 'm1', subs, formats as never, { preferOcr });
    return { tracks: r.tracks.map((t) => t.index), burnIn: r.burnIn.map((t) => t.index) };
  };
  assert.deepEqual(pick(['srt', 'vtt'], true), { tracks: [2000], burnIn: [4] }, 'the PGS track is shown as its text copy');
  assert.deepEqual(pick(['srt', 'vtt'], false), { tracks: [2000], burnIn: [3, 4] }, 'setting off: burn-in stays available');
  assert.deepEqual(pick(['srt', 'vtt', 'pgs'], true), { tracks: [3, 2000], burnIn: [4] }, 'clients that draw PGS keep the picture track');
  assert.equal(subtitleTrackList('', 'm1', subs, ['srt'], { preferOcr: true }).tracks[0].ocrOf, 3);
  updateSettings({ subtitles: { ...getSettings().subtitles!, ocr: { scheduled: true, preferOverBurnIn: false } } });
  assert.deepEqual(getSettings().subtitles?.ocr, { scheduled: true, preferOverBurnIn: false });
  updateSettings({ subtitles: { ...getSettings().subtitles!, ocr: { preferOverBurnIn: 'x' } as never } });
  assert.deepEqual(getSettings().subtitles?.ocr, { scheduled: true, preferOverBurnIn: false }, 'invalid values keep the stored ones');
  updateSettings({ subtitles: { ...getSettings().subtitles!, ocr: { scheduled: false, preferOverBurnIn: true } } });
});

/* ------------------------------- a real run -------------------------------- */

const tesseract = engine.resolveTesseract();
test('real run: ffmpeg + Tesseract read a small PGS file (640x360, two cues, one at the top)', { skip: !tesseract && 'Tesseract is not installed' }, async () => {
  const sup = path.join(here, 'fixtures', 'ocr-sample.sup');
  const events: engine.RawEvent[] = [];
  await engine.readBitmapTrack(sup, null, { durationMs: 6000, onEvent: (e) => { events.push(e); } });
  assert.deepEqual(events.map((e) => [e.startMs, e.endMs, e.blocks.map((b) => b.top)]), [[0, 2000, [false]], [2500, 4500, [true]]]);
  const texts = await engine.recognise(events.flatMap((e) => e.blocks.map((b) => b.image)), 'eng', path.join(tmp, 'rec'));
  assert.deepEqual(texts.map((t) => text.cleanOcrText(t)), ['Where were you last night?', 'EXIT']);
});

/* --------------------------------- routes ---------------------------------- */

test('routes: admins only; a title\'s bitmap tracks with their copy and job; titles without bitmap tracks are refused', async () => {
  const { createUser, issueToken } = await import('../src/services/auth.ts');
  const { buildApp } = await import('../src/app.ts');
  const app = await buildApp();
  try {
    const admin = await createUser({ username: 'ocr-admin', password: 'pass1234', isAdmin: true });
    const viewer = await createUser({ username: 'ocr-viewer', password: 'pass1234' });
    const auth = (id: string) => ({ authorization: `Bearer ${issueToken(id, { deviceId: `d-${id}`, deviceName: 'test', platform: 'web' }).token}` });
    assert.equal((await app.inject({ url: '/api/v1/admin/subtitles/ocr', headers: auth(viewer.id) })).statusCode, 403);
    const st = await app.inject({ url: '/api/v1/admin/subtitles/ocr', headers: auth(admin.id) });
    assert.equal(st.statusCode, 200);
    assert.equal(typeof st.json().engine.ready, 'boolean');
    const item = (await app.inject({ url: '/api/v1/items/ocr-film/subtitles/ocr', headers: auth(admin.id) })).json();
    assert.deepEqual(item.tracks.map((t: { index: number; format: string }) => [t.index, t.format]), [[3, 'pgs'], [4, 'vobsub']]);
    db.insert('items', { id: 'ocr-plain', library_id: 'ocr-lib', type: 'movie', title: 'Plain', sort_title: 'Plain', added_at: now, updated_at: now });
    db.insert('media', { id: 'ocr-plain-m', item_id: 'ocr-plain', path: path.join(tmp, 'plain.mkv'), audio: '[]', subs: '[]' });
    const q = await app.inject({ method: 'POST', url: '/api/v1/admin/subtitles/ocr/queue', headers: auth(admin.id), payload: { itemId: 'ocr-plain' } });
    assert.equal(q.statusCode, 400);
    assert.match(q.json().message, /no bitmap subtitles/);
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/admin/subtitles/ocr/queue', headers: auth(viewer.id), payload: { itemId: 'ocr-film' } })).statusCode, 403);
  } finally {
    await app.close();
  }
});
