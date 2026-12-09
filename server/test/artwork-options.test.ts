// Change artwork: the posters / backdrops / logos TMDB has for a title are listed (preferred language first, the
// current picture marked), and only a picture the server listed can be chosen; choosing it locks the field.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

let imageCalls: string[] = [];
const tmdbMock = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const send = (code: number, body: unknown) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (url.pathname === '/3/movie/603/images') {
    imageCalls.push(url.searchParams.get('include_image_language') ?? '');
    return send(200, {
      posters: [
        { file_path: '/en-low.jpg', iso_639_1: 'en', width: 1000, height: 1500, vote_count: 2, vote_average: 5 },
        { file_path: '/fr.jpg', iso_639_1: 'fr', width: 2000, height: 3000, vote_count: 10, vote_average: 5.5 },
        { file_path: '/en-top.jpg', iso_639_1: 'en', width: 2000, height: 3000, vote_count: 40, vote_average: 5.8 },
        { file_path: '/textless.jpg', iso_639_1: null, width: 2000, height: 3000, vote_count: 5, vote_average: 5.2 },
        { file_path: '../../etc/passwd', iso_639_1: 'en', width: 1, height: 1, vote_count: 99, vote_average: 10 },
      ],
      backdrops: [
        { file_path: '/bd-en.jpg', iso_639_1: 'en', width: 3840, height: 2160, vote_count: 9, vote_average: 5.6 },
        { file_path: '/bd-clean.jpg', iso_639_1: null, width: 1920, height: 1080, vote_count: 1, vote_average: 5 },
      ],
      logos: [],
    });
  }
  send(404, {});
});
await new Promise<void>((r) => tmdbMock.listen(0, '127.0.0.1', () => r()));
process.env.MEDIAMAX_TMDB_API_BASE = `http://127.0.0.1:${(tmdbMock.address() as AddressInfo).port}/3`;
process.env.MEDIAMAX_TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p/';

const { db } = await import('../src/db.ts');
const settings = await import('../src/services/settings.ts');
const { artworkOptions, chooseArtwork, kindsFor } = await import('../src/services/metadata/artworkOptions.ts');
const { registerImage } = await import('../src/services/images.ts');

db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('ao', 'Movies', 'movies', '[]', 1, '2026-01-01')");
db.run(
  "INSERT INTO items (id, library_id, type, title, sort_title, year, external_ids, poster, added_at, updated_at) VALUES ('m1', 'ao', 'movie', 'The Matrix', 'Matrix', 1999, ?, ?, '2026-01-01', '2026-01-01')",
  JSON.stringify({ tmdb: '603' }), registerImage('https://image.tmdb.org/t/p/w780/textless.jpg'),
);
db.run("INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at) VALUES ('m2', 'ao', 'movie', 'Home Video', 'Home Video', '2026-01-01', '2026-01-01')");
const row = (id: string) => db.get<{ poster: string | null; backdrop: string | null; locked_fields: string }>('SELECT poster, backdrop, locked_fields FROM items WHERE id = ?', id)!;
const sourceOf = (imageId: string | null) => db.get<{ source: string }>('SELECT source FROM images WHERE id = ?', imageId?.split('.')[0] ?? null)?.source;

test.after(() => tmdbMock.close());

test('without a TMDB key or fanart.tv there is nothing to browse', async () => {
  settings.updateSettings({ tmdbApiKey: '' });
  const r = await artworkOptions('m1', 'poster');
  assert.deepEqual(r, { kind: 'poster', options: [], reason: 'noProviders' });
});

test('posters come in the metadata language first, best voted first, with the current one marked', async () => {
  settings.updateSettings({ tmdbApiKey: 'test-key', metadataLanguage: 'en-US' });
  imageCalls = [];
  const r = await artworkOptions('m1', 'poster');
  assert.equal(imageCalls[0], 'en,null', 'asks for the metadata language, English and textless');
  assert.equal(r.reason, undefined);
  assert.equal(r.options.length, 4, 'a malformed path is dropped');
  const order = r.options.map((o) => o.previewUrl);
  assert.ok(r.options[0].current, 'the current picture opens the list');
  assert.equal(sourceOf(order[0].split('/').pop()!), 'https://image.tmdb.org/t/p/w342/textless.jpg', 'previews are small and served by this server');
  const rest = r.options.slice(1).map((o) => sourceOf(o.previewUrl.split('/').pop()!)?.split('/').pop());
  assert.deepEqual(rest, ['en-top.jpg', 'en-low.jpg', 'fr.jpg']);
  assert.ok(r.options.every((o) => o.source === 'tmdb' && o.previewUrl.startsWith('/api/v1/images/')));
});

test('backdrops prefer pictures without text', async () => {
  const r = await artworkOptions('m1', 'backdrop');
  assert.deepEqual(r.options.map((o) => o.language), [null, 'en']);
});

test('choosing an offered picture uses the full-size file and locks the field; anything else is refused', async () => {
  const r = await artworkOptions('m1', 'poster');
  const fr = r.options.find((o) => o.language === 'fr')!;
  chooseArtwork('m1', 'poster', fr.id);
  assert.equal(sourceOf(row('m1').poster), 'https://image.tmdb.org/t/p/original/fr.jpg');
  assert.deepEqual(JSON.parse(row('m1').locked_fields), ['poster']);

  assert.throws(() => chooseArtwork('m1', 'poster', 'made-up'), /no longer on offer/);
  assert.throws(() => chooseArtwork('m1', 'backdrop', fr.id), /no longer on offer/, 'an option is only good for the kind it was listed for');
  assert.throws(() => chooseArtwork('m2', 'poster', fr.id), /no longer on offer/, 'nor for another item');
});

test('an unmatched title, or a kind the type has no pictures for, says so', async () => {
  assert.equal((await artworkOptions('m2', 'poster')).reason, 'notMatched');
  assert.deepEqual(kindsFor('episode'), ['thumb']);
  assert.equal((await artworkOptions('m1', 'logo')).reason, 'none');
});
