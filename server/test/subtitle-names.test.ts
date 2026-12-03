// Sidecar subtitle languages: codes and full language names ("Movie.English.srt", "Subs/2_Romanian.srt"), so a
// preferred subtitle language finds them (a track without a language is never picked by the smart choice).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseSubtitleName } from '../src/services/parser.ts';

const { sidecarSubs } = await import('../src/services/subtitleProviders/storage.ts');
const lang = (file: string, base = 'Movie') => parseSubtitleName(file, base)?.language ?? null;

test('codes keep working', () => {
  assert.equal(lang('Movie.en.srt'), 'en');
  assert.equal(lang('Movie.eng.srt'), 'eng');
  assert.equal(lang('Movie.pt-br.srt'), 'pt');
  assert.deepEqual(parseSubtitleName('Movie.en.forced.srt', 'Movie'), { language: 'en', forced: true, default: false, title: null });
});

test('full language names, in English or in the language itself, accents optional', () => {
  for (const [file, code] of [
    ['Movie.English.srt', 'en'], ['Movie.Romanian.srt', 'ro'], ['Movie.Română.srt', 'ro'], ['Movie.romana.srt', 'ro'],
    ['Movie.Spanish.srt', 'es'], ['Movie.Español.srt', 'es'], ['Movie.French.srt', 'fr'], ['Movie.Français.srt', 'fr'],
    ['Movie.Italian.srt', 'it'], ['Movie.Italiano.srt', 'it'], ['Movie.German.srt', 'de'], ['Movie.Deutsch.srt', 'de'],
    ['Movie.Portuguese.srt', 'pt'], ['Movie.Brazilian.srt', 'pt'], ['Movie.Dutch.srt', 'nl'], ['Movie.Hungarian.srt', 'hu'],
  ] as const) assert.equal(lang(file), code, file);
  const sdh = parseSubtitleName('Movie.English.SDH.srt', 'Movie')!;
  assert.deepEqual([sdh.language, sdh.title], ['en', 'SDH']);
  const forced = parseSubtitleName('Movie.Romanian.forced.srt', 'Movie')!;
  assert.deepEqual([forced.language, forced.forced], ['ro', true]);
  assert.equal(lang('Movie.Directors Cut.srt'), null, 'other words are not a language');
});

test('Subs folders: "English.srt", "2_English.srt", "en.srt", release names', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subnames-'));
  try {
    const video = path.join(dir, 'Film (2020).mkv');
    fs.writeFileSync(video, '');
    fs.mkdirSync(path.join(dir, 'Subs'));
    for (const f of ['English.srt', '2_English.srt', '3_Romanian.srt', 'en.srt', 'Film (2020).ro.srt', 'Film.2020.1080p.BluRay.Spanish.srt', 'The.Movie.srt'])
      fs.writeFileSync(path.join(dir, 'Subs', f), '1\n00:00:01,000 --> 00:00:02,000\nHi\n');
    const byName = Object.fromEntries(sidecarSubs(video).map((s) => [path.basename(s.path!), s.language]));
    assert.deepEqual(byName, {
      'English.srt': 'eng', '2_English.srt': 'eng', '3_Romanian.srt': 'rum', 'en.srt': 'eng', 'Film (2020).ro.srt': 'rum',
      'Film.2020.1080p.BluRay.Spanish.srt': 'spa', 'The.Movie.srt': null,
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
