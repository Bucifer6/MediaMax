import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const { db } = await import('../src/db.ts');
const { fetchProcessed } = await import('../src/services/subtitleProviders/index.ts');
const { refreshMediaSubs } = await import('../src/services/subtitleProviders/storage.ts');
const { extractSubtitle, extractArgs } = await import('../src/services/subtitles.ts');
const { createZip } = await import('../src/util/zip.ts');

const manifest = (url: string) => `<?xml version="1.0"?>\n<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT10S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011"><Period><AdaptationSet mimeType="text/vtt"><Representation id="1" bandwidth="1"><BaseURL>${url}</BaseURL></Representation></AdaptationSet></Period></MPD>\n`;

test('a downloaded subtitle that is really a DASH manifest is refused', async () => {
  const provider = { id: 'p', name: 'P', search: async () => [], download: async () => ({ data: createZip([{ name: 'Movie.2010.srt', data: manifest('http://127.0.0.1:9/x') }]), fileName: 'x.zip' }) };
  await assert.rejects(fetchProcessed(provider as never, { id: '1', language: 'en', release: null } as never, { season: null, episode: null, releaseName: null }), /Unsupported subtitle/);
});

test('a sidecar that is a manifest never reaches FFmpeg, and text sidecars are read with their own demuxer', async (t) => {
  const hits: string[] = [];
  const srv = http.createServer((req, res) => {
    hits.push(req.url ?? '');
    res.end('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nINTERNAL\n');
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  t.after(() => srv.close());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr14-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const video = path.join(dir, 'Movie.2010.mkv');
  fs.writeFileSync(video, '');
  fs.writeFileSync(path.join(dir, 'Movie.2010.en.srt'), manifest(`http://127.0.0.1:${(srv.address() as { port: number }).port}/internal`));
  db.run("INSERT INTO items (id, type, title, sort_title, added_at, updated_at) VALUES ('sr14-item', 'movie', 'M', 'm', '2026', '2026')");
  db.run("INSERT INTO media (id, item_id, path, mtime, subs) VALUES ('sr14-media', 'sr14-item', ?, 1, '[]')", video);
  refreshMediaSubs('sr14-media');
  const subs = JSON.parse(db.get<{ subs: string }>("SELECT subs FROM media WHERE id = 'sr14-media'")!.subs) as { index: number; external?: boolean }[];
  const sidecar = subs.find((s) => s.external);
  assert.ok(sidecar, 'the sidecar is listed');
  await assert.rejects(async () => extractSubtitle('sr14-media', sidecar.index, 'vtt').done, /not a subtitle/);
  assert.deepEqual(hits, []);
  const args = extractArgs('/x/Movie.srt', null, 'vtt', 'subrip', '/tmp/out.vtt');
  assert.deepEqual(args.slice(args.indexOf('-i') - 2, args.indexOf('-i')), ['-f', 'srt']);
});
