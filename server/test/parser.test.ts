import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMovieName, parseEpisodeName, parseSeasonFolder, parseShowFolder, isExtra, parseSubtitleName } from '../src/services/parser.ts';

test('movie names', () => {
  assert.deepEqual(parseMovieName('Inception (2010).mkv').title, 'Inception');
  assert.equal(parseMovieName('Inception (2010).mkv').year, 2010);
  const scene = parseMovieName('The.Matrix.1999.1080p.BluRay.x264-GROUP.mkv');
  assert.equal(scene.title, 'The Matrix');
  assert.equal(scene.year, 1999);
  assert.equal(parseMovieName('Blade Runner 2049 (2017) [tmdbid-335984].mkv').tmdbId, '335984');
  assert.equal(parseMovieName('Blade Runner 2049 (2017) [tmdbid-335984].mkv').title, 'Blade Runner 2049');
  assert.equal(parseMovieName('Some Film tt0111161.mp4').imdbId, 'tt0111161');
  assert.equal(parseMovieName('Untitled Home Movie.mp4').year, null);
  // A year-like number in the title, right before the real year.
  const br = parseMovieName('Blade.Runner.2049.2017.1080p.BluRay.x264.mkv');
  assert.deepEqual([br.title, br.year], ['Blade Runner 2049', 2017]);
  const ww = parseMovieName('Wonder.Woman.1984.2020.2160p.mkv');
  assert.deepEqual([ww.title, ww.year], ['Wonder Woman 1984', 2020]);
  for (const [n, title, year] of [['2001.A.Space.Odyssey.1968.1080p.mkv', '2001 A Space Odyssey', 1968], ['1917.2019.1080p.mkv', '1917', 2019],
    ['Movie.2009.REMASTERED.2019.1080p.mkv', 'Movie', 2009], ['Home.Alone.2.1992.mkv', 'Home Alone 2', 1992]] as const) {
    const p = parseMovieName(n);
    assert.deepEqual([p.title, p.year], [title, year], n);
  }
});

test('episode names with absolute numbering (anime releases)', () => {
  for (const [n, show, episode, title] of [
    ['[SubsPlease] Frieren - 01 (1080p) [ABCD1234].mkv', 'Frieren', 1, null],
    ['One Piece - 1071 [1080p].mkv', 'One Piece', 1071, null],
    ['Show Name - 012.mkv', 'Show Name', 12, null],
    ['[Erai-raws] Show - 05v2 [1080p].mkv', 'Show', 5, null],
    ['Bleach - 001 - The Day I Became a Shinigami.mkv', 'Bleach', 1, 'The Day I Became a Shinigami'],
    ['Show - 05 - The Title (720p).mkv', 'Show', 5, 'The Title'],
  ] as const) {
    const e = parseEpisodeName(n);
    assert.deepEqual([e.show, e.season, e.episode, e.title], [show, null, episode, title], n);
  }
  // Not episode numbers: a year, a resolution, a number that starts the title.
  for (const n of ['Show - 2019 Special.mkv', 'Show - 1080p.mkv', 'Show - 24 Hours.mkv', 'Doctor Who - 50th Anniversary.mkv']) {
    assert.equal(parseEpisodeName(n).episode, null, n);
  }
  assert.equal(parseEpisodeName('05 - The Fifth One.mkv').episode, 5, 'a leading number still wins');
});

test('episode names', () => {
  const e = parseEpisodeName('Breaking.Bad.S02E05.Breakage.720p.mkv');
  assert.equal(e.season, 2);
  assert.equal(e.episode, 5);
  assert.equal(e.show, 'Breaking Bad');
  assert.equal(e.title, 'Breakage');
  const multi = parseEpisodeName('Show - S01E01E02 - Double.mkv');
  assert.equal(multi.episode, 1);
  assert.equal(multi.episodeEnd, 2);
  const x = parseEpisodeName('Friends 3x07.avi');
  assert.deepEqual([x.season, x.episode], [3, 7]);
  const daily = parseEpisodeName('The Daily Show 2024-03-01.mkv');
  assert.equal(daily.airDate, '2024-03-01');
  assert.equal(parseEpisodeName('05 - The Fifth One.mkv').episode, 5);
});

test('season and show folders', () => {
  assert.equal(parseSeasonFolder('Season 01'), 1);
  assert.equal(parseSeasonFolder('S3'), 3);
  assert.equal(parseSeasonFolder('Specials'), 0);
  assert.equal(parseSeasonFolder('Random'), null);
  assert.deepEqual(parseShowFolder('The Office (US) (2005)').year, 2005);
  assert.equal(parseShowFolder('Doctor Who (2005) [tvdbid-78804]').tvdbId, '78804');
});

test('extras and subtitles', () => {
  assert.ok(isExtra('Movie (2010)/Extras/behind.mkv'));
  assert.ok(isExtra('Movie (2010)/movie-sample.mkv'));
  assert.ok(!isExtra('Movie (2010)/Movie (2010).mkv'));
  // Emby/Kodi theme videos and theme music are not titles.
  assert.ok(isExtra('Oppenheimer (2023)/backdrops/theme.mp4'));
  assert.ok(isExtra('Before (2024)/Season 1/backdrops/theme.mkv'));
  assert.ok(isExtra('backdrops/theme.mp4'));
  assert.ok(isExtra('Show/theme-music/theme.mp3'));
  assert.ok(isExtra('Movie (2010)/Sample/movie.mkv'));
  assert.ok(!isExtra('SpongeBob/Season 8/SpongeBob.S08E18.Free.Samples.mkv'));
  assert.ok(!isExtra('Backdrop (2019)/Backdrop (2019).mkv'));
  assert.deepEqual(parseSubtitleName('Movie.en.forced.srt', 'Movie'), { language: 'en', forced: true, default: false, title: null });
  assert.equal(parseSubtitleName('Other.en.srt', 'Movie'), null);
});
