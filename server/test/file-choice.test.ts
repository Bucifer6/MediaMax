// Which file of a title plays (services/fileChoice.ts): marks in names, equal copies, matching tracks, rules 1 to 6.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AudioStream, SubtitleStream } from '@mediamax/shared';
import { chooseFile, interchangeable, matchAudio, matchSubtitle, nameMarks, sizeClass, type Assessed, type CopyRow } from '../src/services/fileChoice.ts';
import { resolutionLabel } from '../src/services/sessionDetails.ts';

const row = (o: Partial<CopyRow> = {}): CopyRow => ({
  id: 'r', path: '/films/X (2001)/X (2001) 1080p.mkv', remote_url: null, probed_at: '2026-12-01T00:00:00.000Z', duration_ms: 7_200_000,
  width: 1920, height: 1080, bitrate: 8000, size: 7_000_000_000, edition: null, ...o,
});
const audio = (o: Partial<AudioStream> = {}): AudioStream => ({ index: 1, codec: 'aac', language: null, title: null, channels: 2, default: false, ...o });
const sub = (o: Partial<SubtitleStream> = {}): SubtitleStream => ({ index: 1, codec: 'subrip', language: null, title: null, default: false, forced: false, external: false, ...o });
const film = (o: Partial<Assessed> = {}): Assessed => ({
  id: 'x', order: 0, sizeClass: 1080, bitrate: 8000, method: o.picture === 'converted' ? 'transcode' : 'direct', picture: 'kept',
  hdrShown: false, sourceHdr: false, out: { sizeClass: 1080, hdr: false }, channels: 2, objects: false, tracks: null, space: true, ...o,
});

test('marks: the same film under different release names has the same marks', () => {
  const same = [
    ['The Final Cut (2004) 2160p.mkv', 'The.Final.Cut.2004.1080p.BluRay.x264.mkv'],
    ['Dune Part Two (2024) - 2160p.mkv', 'Dune.Part.2.2024.1080p.mkv'],
    ['La vie ou la mort (1987) 4K.mkv', 'La.vie.ou.la.mort.1987.1080p.mkv'],
  ];
  for (const [a, b] of same) assert.equal(nameMarks(a, null), nameMarks(b, null), `${a} / ${b}`);
});
test('marks: another cut, 3D, disc and part never match the plain film', () => {
  for (const n of ['X (2001) Extended.mkv', 'X.2001.UNRATED.mkv', 'X (2001) IMAX.mkv', 'X.2001.3D.HSBS.mkv', 'X.2001.Half-OU.mkv', 'X (2001) - Open Matte.mkv',
    'X (2001) CD2.mkv', 'X (2001) - part2.mkv', 'X (2001) Remastered.mkv', "X (2001) Director's Cut.mkv", 'X.2001.Directors.Cut.mkv'])
    assert.notEqual(nameMarks(n, null), nameMarks('X (2001) 1080p.mkv', null), n);
  assert.equal(nameMarks('/films/X Extended/X (2001).mkv', null), '');
  assert.notEqual(nameMarks('X (2001) CD1.mkv', null), nameMarks('X (2001) CD2.mkv', null));
  assert.equal(nameMarks('X (2001).mkv', 'Extended'), nameMarks('X (2001) extended.mkv', null));
});
test('marks: every one of them, however its words are separated', () => {
  const marks: Record<string, string[]> = {
    extended: ['X (2001) [Extended].mkv', 'X_2001_EXTENDED_1080p.mkv', 'X.2001.ExtendedCut.mkv', 'X.2001.ExtendedEdition.mkv'],
    unrated: ['X.2001.Unrated.mkv', 'X.2001.UnratedCut.mkv'],
    uncut: ['X (2001) - Uncut.mkv'],
    theatrical: ['X.2001.Theatrical.Cut.mkv'],
    "director's cut": ["X (2001) Director's Cut.mkv", 'X (2001) Director’s Cut.mkv', 'X.2001.Directors.Cut.mkv', 'X.2001.DirectorsCut.mkv', 'X (2001) Director Cut.mkv'],
    'final cut': ['X.2001.Final-Cut.mkv'],
    ultimate: ['X (2001) Ultimate Edition.mkv'],
    'special edition': ['X.2001.Special.Edition.mkv'],
    remastered: ['X.2001.REMASTERED.mkv'],
    imax: ['X.2001.IMAX.mkv'],
    'open matte': ['X.2001.OpenMatte.mkv', 'X (2001) Open-Matte.mkv'],
    'fan edit': ['X (2001) Fan Edit.mkv', 'X.2001.FanEdit.mkv'],
    '3d': ['3D', 'SBS', 'HSBS', 'H-SBS', 'Half-SBS', 'OU', 'HOU', 'H-OU', 'Half-OU', 'MVC',
      '3-D', '3_D', 'F-SBS', 'FSBS', 'Full-SBS', 'FullSBS', 'FOU', 'F-OU', 'Full-OU', 'TAB', 'HTAB', 'H-TAB', 'Half-TAB', 'FTAB', 'Full-TAB',
      'BD3D', '3DBD', '3DBluRay', '3D-Blu-ray', 'BluRay3D', 'Side by Side', 'Half-Side-by-Side', 'Over Under', 'Over-and-Under', 'Top Bottom', 'Top-and-Bottom',
      'TopBottom'].map((k) => `X.2001.${k}.mkv`),
    // Joined or not, the same marks.
    '3d 3d': ['3D.Half.OU', '3D HSBS', 'SBS3D', '3DSBS', '3DHSBS', 'Half-SBS3D', '3DOU', 'HOU3D', '3DHTAB', '3D-TAB'].map((k) => `X.2001.${k}.mkv`),
    'disc 2': ['CD2', 'cd 2', 'Disc.02', 'Disk II', 'DVD-Two', 'CD2of2', 'cd2of3', 'CD 2 of 2', 'Disc.2of12'].map((k) => `X (2001) ${k}.mkv`),
    'part 4': ['Part 4', 'part04', 'Pt.IV', 'Part Four', 'Part4of4', 'Part Four of Five'].map((k) => `X (2001) ${k}.mkv`),
  };
  for (const [mark, names] of Object.entries(marks)) for (const n of names) assert.equal(nameMarks(n, null), mark, n);
  assert.equal(nameMarks('X.2001.Extended.Directors.Cut.IMAX.CD1.mkv', 'Extended'), "director's cut disc 1 extended imax");
});
test('marks: only whole words, and a year or a picture size is no disc number', () => {
  for (const n of ['The Bourne Ultimatum (2007).mkv', 'Louder (2001).mkv', 'Party (1996) 1080p.mkv', 'The.Best.Part.2004.1080p.mkv', 'X.2001.DVD.1080p.x264.mkv', 'Departed 2.mkv', 'X (2001) DVDRip.mkv',
    'Tabou (2012).mkv', 'Rocky III 1982.mkv', 'Rocky.3.DVDRip.mkv', '300 (2006).mkv', 'The Blind Side (2009).mkv', 'Undercover (2001) BD BluRay.mkv', 'The.Cut.2014.mkv'])
    assert.equal(nameMarks(n, null), '', n);
  assert.equal(nameMarks('D:\\Films\\X Extended\\X (2001).mkv', null), '');
});
test('marks: accents written in one or two characters, or left out, are the same name', () => {
  const name = 'Où est la main (1987).mkv';
  assert.equal(nameMarks(name.normalize('NFC'), null), nameMarks(name.normalize('NFD'), null));
  assert.equal(nameMarks(name, null), nameMarks('Ou.est.la.main.1987.1080p.mkv', null));
});
test('marks: a mark word in the title never hides a real mark', () => {
  const differ: [flat: string, other: string, edition?: string][] = [
    ['Saw 3D (2010) 2160p.mkv', 'Saw.3D.2010.1080p.3D.HSBS.BluRay.mkv'],
    ['Saw 3D (2010) HEVC-1080p.mkv', 'Saw 3D (2010) 3D HSBS H264-1080p.mkv'],
    ['Saw 3D (2010).mkv', 'Saw 3D (2010) {edition-3D}.mkv', '3D'],
    ['Saw 3D.mkv', 'Saw 3D HSBS.mkv'],
    ['Saw.3D.2010.1080p.mkv', 'Saw.3D.HSBS.2010.1080p.mkv'],
    ['Piranha.3D.2010.1080p.BluRay.x265.mkv', 'Piranha.3D.2010.3D.HSBS.1080p.BluRay.x264.mkv'],
    ['Step Up 3D (2010) - 2160p.mkv', 'Step.Up.3D.2010.1080p.BluRay.Half-OU.mkv'],
    ['Step Up 3D (2010) - 1080p.mkv', 'Step.Up.3D.2010.1080p.3D.BluRay.Half-OU.x264.mkv'],
    ['La vie ou la mort (1987) 4K.mkv', 'La.vie.ou.la.mort.1987.3D.HSBS.1080p.mkv'],
    ['La vie ou la mort (1987).mkv', 'La.vie.ou.la.mort.1987.HSBS.mkv'],
    // One 3D word in each name, because only one title has it: files of one folder may use two titles of the film.
    ['Step Up 3D (2010) 2160p.mkv', 'Step.Up.3.2010.3D.1080p.BluRay.mkv'],
    ['Step Up 3D.mkv', 'Step Up 3 (2010) 3D.mkv'],
    ['La vie ou la mort (1987).mkv', 'Life.or.Death.1987.HSBS.mkv'],
    ['Dune Part Two (2024).mkv', 'Dune Part Two (2024) - part2.mkv'],
    ['The Final Cut (2004).mkv', 'The Final Cut (2004) - Final Cut.mkv', 'Final Cut'],
    ['The Ultimate Gift (2006).mkv', 'The Ultimate Gift (2006) {edition-Ultimate Edition}.mkv', 'Ultimate Edition'],
  ];
  for (const [flat, other, edition = null] of differ) {
    const a = row({ path: `/films/X/${flat}` }), b = row({ path: `/films/X/${other}`, edition });
    assert.deepEqual(interchangeable(a, b), { why: edition ? 'edition' : 'marks' }, `${flat} / ${other}`);
    assert.deepEqual(interchangeable(b, a), { why: edition ? 'edition' : 'marks' }, `${other} / ${flat}`);
  }
});
test('marks: ordinary titles that look like 3D still match across release names, and never their 3D copy', () => {
  const same: [a: string, b: string][] = [
    ['Tab Hunter Confidential (2015) 1080p.mkv', 'Tab.Hunter.Confidential.2015.2160p.WEB-DL.mkv'],
    ['Side by Side (2012).mkv', 'Side.by.Side.2012.1080p.BluRay.x264.mkv'],
    ['Rocky III 1982.mkv', 'Rocky.3.1982.1080p.BluRay.DTS.mkv'],
    ['300 (2006).mkv', '300.2006.2160p.UHD.BluRay.mkv'],
    ['Jaws 3-D (1983).mkv', 'Jaws.3D.1983.1080p.BluRay.mkv'],
  ];
  for (const [a, b] of same) {
    assert.equal(interchangeable(row({ path: `/films/X/${a}` }), row({ path: `/films/X/${b}` })), null, `${a} / ${b}`);
    for (const tag of ['3-D', 'FSBS', 'F-OU', 'HTAB', 'Top.Bottom', '3DBD', 'SBS3D'])
      assert.deepEqual(interchangeable(row({ path: `/films/X/${a}` }), row({ path: `/films/X/${b.replace('.mkv', `.${tag}.mkv`)}` })), { why: 'marks' }, `${a} / ${b} ${tag}`);
  }
  assert.deepEqual(interchangeable(row({ path: '/films/X.2001.CD1of2.mkv' }), row({ path: '/films/X.2001.CD2of2.mkv' })), { why: 'marks' });
});
test('marks: a mark word in the title, and an edition written in name and column, still match the same film', () => {
  const same: [a: string, b: string, editionOfB?: string][] = [
    ['The Final Cut (2004) 2160p.mkv', 'The.Final.Cut.2004.1080p.BluRay.x264.mkv'],
    ['Dune Part Two (2024) - 2160p.mkv', 'Dune.Part.2.2024.1080p.mkv'],
    ['Dune Part Two.mkv', 'Dune Part Two (2024).mkv'],
    ['La vie ou la mort (1987) 4K.mkv', 'La.vie.ou.la.mort.1987.1080p.mkv'],
    ['Step Up 3D (2010) - 2160p.mkv', 'Step.Up.3D.2010.1080p.BluRay.x264.mkv'],
    ['Step Up 3D.mkv', 'Step Up 3D [2010].mkv'],
    ['Blade.Runner.The.Final.Cut.1982.1080p.mkv', 'Blade Runner (1982) - Final Cut.mkv', 'Final Cut'],
    ['The.Ultimate.Gift.2006.Ultimate.Edition.mkv', 'The Ultimate Gift (2006) {edition-Ultimate Edition}.mkv', 'Ultimate Edition'],
  ];
  for (const [a, b, edition = null] of same) assert.equal(interchangeable(row({ path: `/films/X/${a}` }), row({ path: `/films/X/${b}`, edition })), null, `${a} / ${b}`);
});

/** Versions that run as long as the film, so only the name tells them apart: each mark in the ways it is written. */
const VERSIONS: Record<string, string[]> = {
  'black and white': ['Black & White', 'Black and White', 'Black.White', 'BlackAndWhite', 'Black N White', 'B&W', 'B and W', 'BW', 'Monochrome', 'Grayscale', 'Grey Scale'],
  'black and chrome': ['Black & Chrome', 'Black and Chrome', 'Black.And.Chrome', 'BlackChrome'],
  noir: ['Noir', 'Noir Edition'],
  'justice is gray': ['Justice Is Gray', 'Justice.is.Grey'],
  colorized: ['Colorized', 'Colourised', 'Colorised', 'COLOURIZED', 'In Color', 'In Colour', 'InColor', 'Color Version', 'Colour-Version'],
  'minus color': ['Minus Color', 'Minus Colour', 'Minus-Color'],
  orthochromatic: ['Orthochromatic', 'Orthochromatic Edition'],
  'sing-along': ['Sing-Along', 'Sing Along', 'Singalong', 'Sing-A-Long', 'Karaoke'],
  rifftrax: ['RiffTrax', 'Riff Trax', 'Riffed'],
  commentary: ['Commentary', "Director's Commentary", 'Kommentar', 'Commentaire', 'Comentarios', 'Commento'],
  'burned-in subtitles': ['KORSUB', 'KOR.SUB', 'KorSubs', 'KORSUBBED', 'Kor Subtitles', 'HARDSUB', 'Hard-Sub', 'HardSubs', 'Hardsubbed',
    'HardSubtitled', 'Hard Subtitles', 'VOSTFR.HARDSUB', 'HARDCODED', 'Hard.Coded.Subs', 'HardcodedSubtitles', 'Hardcoded Subtitles', 'HC', 'HCSUB', 'HCSUBS', 'HC-SUBS', 'HC Subbed'],
  'cinema recording': ['CAM', 'HDCAM', 'HD-CAM', 'HQCAM', 'CAMRip', 'CAM-Rip', 'HDCAMRip', 'TELESYNC', 'Tele-Sync', 'TELECINE', 'HDTS', 'HD-TS', 'HD_TS', 'HDTC', 'HD-TC', 'TSRip', 'TS-Rip',
    'TCRip', 'TC Rip', 'HDTSRip', 'HDTCRip', 'HD-TS-Rip', 'HD.TSRip'],
  workprint: ['Workprint', 'Work Print'],
  'rough cut': ['Rough Cut', 'RoughCut'],
  'assembly cut': ['Assembly Cut', 'Assembly.Edition'],
  'alternate version': ['Alternate Cut', 'Alternative Cut', 'Alternate Ending', 'Alternative.Ending', 'Alternate Version', 'Alternative Edition'],
  reconstructed: ['Reconstructed', 'Reconstruction'],
  despecialized: ['Despecialized', 'De-Specialised', 'Despecialized Edition'],
  uncensored: ['Uncensored'],
  censored: ['Censored'],
};
test('marks: a version that runs as long as the film never stands in for it, however its name says so', () => {
  const main = row({ path: '/films/X (2001)/X (2001) 2160p.mkv' });
  for (const [mark, labels] of Object.entries(VERSIONS)) for (const label of labels) for (const name of [`X (2001) 1080p ${label}.mp4`, `X (2001) - ${label}.mp4`, `X.2001.1080p.${label.replace(/ /g, '.')}.x264.mkv`]) {
    assert.equal(nameMarks(name, null), mark, name);
    const other = row({ path: `/films/X (2001)/${name}` });
    assert.deepEqual([interchangeable(main, other), interchangeable(other, main)], [{ why: 'marks' }, { why: 'marks' }], name);
  }
});
test('marks: two files of the same version match, also when one of them says so in its edition', () => {
  for (const [a, b, edition] of [
    ['Mad Max Fury Road (2015) - Black & Chrome.mkv', 'Mad.Max.Fury.Road.2015.Black.and.Chrome.1080p.mp4', null],
    ['Mad Max Fury Road (2015) - Black & Chrome.mkv', 'Mad Max Fury Road (2015) {edition-Black and Chrome Edition}.mp4', 'Black and Chrome Edition'],
    ['Logan (2017) - Noir 2160p.mkv', 'Logan (2017) {edition-Noir}.mp4', 'Noir'],
    ['Godzilla Minus One (2023) - Minus Color.mkv', 'Godzilla.Minus.One.Minus.Color.2023.1080p.mkv', null],
    ['Shin Godzilla (2016) Orthochromatic 2160p.mkv', 'Shin Godzilla (2016) {edition-Orthochromatic}.mp4', 'Orthochromatic'],
    ['Night of the Living Dead (1968) - In Color.mkv', 'Night of the Living Dead (1968) {edition-Color Version}.mp4', 'Color Version'],
    ['Alien 3 (1992) Assembly Cut.mkv', 'Alien 3 (1992) {edition-Assembly Cut}.mp4', 'Assembly Cut'],
  ] as const) assert.equal(interchangeable(row({ path: `/films/X/${a}` }), row({ path: `/films/X/${b}`, edition })), null, `${a} / ${b}`);
  assert.deepEqual(interchangeable(row({ path: '/films/X/X (2001) Censored.mkv' }), row({ path: '/films/X/X (2001) Uncensored.mkv' })), { why: 'marks' });
});
test('marks: ordinary names of one film match, also when its title, its source or its extension looks like such a version', () => {
  const same: [a: string, b: string][] = [
    ['Cam (2018) 2160p.mkv', 'Cam.2018.1080p.NF.WEB-DL.x264.mp4'],
    ['Film Noir (2007) 2160p.mkv', 'Film.Noir.2007.1080p.BluRay.x264.mkv'],
    ['Young Black and White (2001).mkv', 'Young.Black.&.White.2001.1080p.mkv'],
    ['Rough Cut (1980).mkv', 'Rough.Cut.1980.1080p.BluRay.mkv'],
    ['Censored Voices (2015).mkv', 'Censored.Voices.2015.1080p.WEB.mkv'],
    ['Karaoke (1996) 4K.mkv', 'Karaoke.1996.1080p.mkv'],
    ['Reconstruction (2003).mkv', 'Reconstruction.2003.1080p.mkv'],
    ['Camelot (1967) 2160p.mkv', 'Camelot.1967.1080p.BluRay.mkv'],
    ['Monochromatic (2010).mkv', 'Monochromatic (2010) - 1080p.mkv'],
    ['Life in Color (2021) 2160p.mkv', 'Life.in.Color.2021.1080p.WEB-DL.x264.mkv'],
    ['Godzilla Minus One (2023) 2160p.mkv', 'Godzilla.Minus.One.2023.1080p.BluRay.x264.mkv'],
    ['Color of Night (1994) 2160p.mkv', 'Color.of.Night.1994.1080p.BluRay.x264.mkv'],
    ['TC 2000 (1993).mkv', 'TC.2000.1993.1080p.BluRay.mkv'],
    // A colour, a depth of colour or a sound track's language, not a version.
    ['X (2001) 2160p.mkv', 'X.2001.1080p.10-bit.Color.KOR.x264.mkv'],
    ['X (2001) 2160p.mkv', 'X (2001) 1080p.ts'],
    ['X (2001) 2160p HDR.mkv', 'X.2001.HD.ts'],
    ['X.2001.2160p.UHD.HDR10.HEVC.mkv', 'X.2001.1080p.HDTV.H264.ts'],
    ['X (2001) - 2160p.mkv', 'X (2001) - HD.ts'],
    ['X.2001.2160p.DTS-HD.MA.mkv', 'X.2001.1080p.DTS.mkv'],
  ];
  for (const [a, b] of same) {
    const x = row({ path: `/films/X/${a}` }), y = row({ path: `/films/X/${b}` });
    assert.deepEqual([interchangeable(x, y), interchangeable(y, x)], [null, null], `${a} / ${b}`);
  }
  // The title holds the word, and this copy is such a version all the same.
  for (const [a, b] of [['Life in Color (2021).mkv', 'Life in Color (2021) - In Color.mkv'], ['Cam (2018).mkv', 'Cam.2018.1080p.HDCAM.x264.mp4'], ['Film Noir (2007).mkv', 'Film Noir (2007) - Noir.mkv'], ['Cam (2018).ts', 'Cam.2018.HD-TS.ts']])
    assert.deepEqual(interchangeable(row({ path: `/films/X/${a}` }), row({ path: `/films/X/${b}` })), { why: 'marks' }, `${a} / ${b}`);
});

test('interchangeable: length, edition, unread, remote', () => {
  const main = row({ duration_ms: 7_200_000 });
  assert.equal(interchangeable(main, row({ duration_ms: 7_202_000 })), null);
  assert.deepEqual(interchangeable(main, row({ duration_ms: 7_186_000 })), { why: 'length', seconds: -14 });
  assert.deepEqual(interchangeable(main, row({ duration_ms: null })), { why: 'no-length' });
  assert.deepEqual(interchangeable(main, row({ duration_ms: 0 })), { why: 'no-length' });
  assert.deepEqual(interchangeable(main, row({ duration_ms: 7_200_000, edition: 'Extended' })), { why: 'edition' });
  assert.deepEqual(interchangeable(main, row({ probed_at: null })), { why: 'unread' });
  assert.deepEqual(interchangeable(main, row({ path: null, remote_url: 'http://x' })), { why: 'remote' });
});
test('interchangeable: the other reasons, and the most telling one first', () => {
  const main = row();
  assert.deepEqual(interchangeable(main, row({ path: null })), { why: 'missing' });
  assert.deepEqual(interchangeable(main, row({ path: null, remote_url: 'http://x', probed_at: null })), { why: 'remote' });
  assert.deepEqual(interchangeable(main, row({ path: '/films/X.2001.EXTENDED.mkv' })), { why: 'marks' });
  assert.deepEqual(interchangeable(main, row({ path: '/films/X.2001.EXTENDED.mkv', duration_ms: 8_000_000 })), { why: 'marks' });
  assert.deepEqual(interchangeable(row({ duration_ms: null }), row()), { why: 'no-length' });
  // Just over the limit never reads as "2 s longer", which would be allowed.
  assert.deepEqual(interchangeable(main, row({ duration_ms: 7_202_001 })), { why: 'length', seconds: 3 });
  assert.equal(interchangeable(main, row({ duration_ms: 7_198_000 })), null);
});
test('interchangeable: one edition written in two ways is the same edition, another one never is', () => {
  // The scanner fills the column for some spellings of a name only.
  const extended = row({ path: '/films/X (2001) - Extended.mkv', edition: 'Extended' });
  assert.equal(interchangeable(extended, row({ path: '/films/X.2001.EXTENDED.1080p.mkv' })), null);
  assert.equal(interchangeable(extended, row({ path: '/films/X (2001) Extended Edition.mkv', edition: 'Extended Edition' })), null);
  assert.equal(interchangeable(row({ edition: "Director's Cut" }), row({ edition: 'directors cut' })), null);
  assert.equal(interchangeable(row({ edition: 'Criterion' }), row({ edition: 'criterion' })), null);
  assert.deepEqual(interchangeable(row(), row({ edition: 'Criterion' })), { why: 'edition' });
  assert.deepEqual(interchangeable(row({ edition: 'Criterion' }), row({ edition: '40th Anniversary' })), { why: 'edition' });
  assert.deepEqual(interchangeable(extended, row({ path: '/films/X (2001) - Extended Redux.mkv', edition: 'Extended Redux' })), { why: 'edition' });
});

test('size classes are those of the resolution labels', () => {
  const label: Record<number, string> = { 2160: '4K', 1440: '1440p', 1080: '1080p', 720: '720p', 576: '576p', 480: '480p' };
  for (const w of [640, 720, 1099, 1100, 1280, 1699, 1700, 1920, 2199, 2200, 2560, 3199, 3200, 3840])
    for (const h of [469, 470, 480, 559, 560, 576, 699, 700, 804, 999, 1000, 1080, 1299, 1300, 1600, 1999, 2000, 2160]) {
      const c = sizeClass(w, h);
      if (c) assert.equal(label[c], resolutionLabel(w, h), `${w}x${h}`);
      else assert.ok(w < 1100 && h < 470, `${w}x${h}`);
    }
  assert.equal(sizeClass(1920, 800), 1080);
  assert.equal(sizeClass(null, 1080), 1080);
  assert.equal(sizeClass(640, 360), 0);
  assert.equal(sizeClass(null, null), 0);
});

test('tracks: same language and kind, never the commentary', () => {
  const eng = audio({ index: 1, language: 'eng' }), com = audio({ index: 2, language: 'eng', title: 'Director commentary' }), fre = audio({ index: 3, language: 'fre' });
  assert.equal(matchAudio(eng, [com, fre, { ...eng, index: 7 }])?.index, 7);
  assert.equal(matchAudio(eng, [com, fre]), null);
  assert.equal(matchAudio(com, [{ ...com, index: 5 }, { ...eng, index: 6 }])?.index, 5);
  assert.equal(matchAudio(fre, [audio({ index: 4, language: 'fra' })])?.index, 4);
  assert.equal(matchAudio(audio({ language: 'eng', title: 'Audio Description' }), [com]), null);
  assert.equal(matchAudio(audio({ language: null }), [eng]), null);
  assert.equal(matchAudio(audio({ language: 'eng', channels: 6 }), [audio({ index: 1, language: 'eng', channels: 2 }), audio({ index: 2, language: 'eng', channels: 6 })])?.index, 2);
  const forced = sub({ index: 1, language: 'eng', forced: true });
  assert.equal(matchSubtitle(forced, [sub({ index: 4, language: 'eng' })]), null);
  assert.equal(matchSubtitle(sub({ language: 'eng', title: 'English SDH' }), [sub({ index: 4, language: 'eng' }), sub({ index: 5, language: 'eng', title: 'SDH' })])?.index, 5);
  assert.equal(matchSubtitle(sub({ language: 'ger' }), [sub({ index: 6, language: 'deu' })])?.index, 6);
});
test('tracks: no language only matches no language, most channels when none has as many, the first of equals', () => {
  assert.equal(matchAudio(audio({ language: 'und' }), [audio({ index: 1, language: 'eng' }), audio({ index: 2, language: null }), audio({ index: 3, language: 'mul' })])?.index, 2);
  const eng = (index: number, channels: number, title: string | null = null) => audio({ index, language: 'eng', channels, title });
  assert.equal(matchAudio(eng(9, 8), [eng(1, 2), eng(2, 6), eng(3, 6)])?.index, 2);
  assert.equal(matchAudio(eng(9, 2, 'Isolated score'), [eng(1, 2), eng(2, 2, 'Commentary'), eng(3, 2, 'Music only')])?.index, 3);
  assert.equal(matchAudio(eng(9, 2, 'Descriptive commentary'), [eng(1, 2, 'Commentary'), eng(2, 2, 'Narration')])?.index, 2);
  assert.equal(matchAudio(eng(9, 2), []), null);
  const s = (index: number, title: string | null = null) => sub({ index, language: 'eng', title });
  assert.equal(matchSubtitle(s(9), [s(1, 'SDH'), s(2, 'Commentary'), s(3), s(4)])?.index, 3);
  assert.equal(matchSubtitle(s(9), [s(1, 'English [CC]')]), null);
  assert.equal(matchSubtitle(s(9, 'Commentary'), [s(1), s(2, 'Commentary by the cast')])?.index, 2);
});
test('tracks: commentary, description and music are told from the normal sound in every language', () => {
  const titles: Record<string, Record<'commentary' | 'description' | 'music', string[]>> = {
    en: { commentary: ['Commentary by the cast', 'Director and writers'], description: ['Audio Description', 'Descriptive Audio', 'English AD'], music: ['Music & Effects', 'Music and Effects', 'M & E', 'M&E', 'M and E', 'Isolated Score'] },
    es: { commentary: ['Comentarios', 'Comentario del director'], description: ['Audiodescripción', 'Narración'], music: ['Música y efectos'] },
    ro: { commentary: ['Comentariu', 'Comentariul regizorului'], description: ['Audiodescriere', 'Descriere audio'], music: ['Muzică și efecte'] },
    pt: { commentary: ['Comentários', 'Faixa comentada pelo diretor', 'Diretor e elenco'], description: ['Audiodescrição'], music: ['Música e efeitos'] },
    de: { commentary: ['Kommentar', 'Regiekommentar', 'Audiokommentar'], description: ['Audiodeskription', 'Hörfilm', 'Hoerfilmfassung', 'Ho\u0308rfilm'], music: ['Musik und Effekte', 'Nur Musik'] },
    fr: { commentary: ['Commentaires du réalisateur', 'Le réalisateur'], description: ['Audiodescription'], music: ['Musique et effets'] },
    it: { commentary: ['Commento', 'Con il regista'], description: ['Audiodescrizione'], music: ['Musica ed effetti'] },
  };
  const sound = (language: string, title: string | null, channels = 2) => audio({ language, title, channels });
  for (const [l, kinds] of Object.entries(titles)) {
    const all = Object.entries(kinds).flatMap(([kind, names]) => names.map((name) => ({ kind, name })));
    for (const a of all) {
      // With as many channels as the picked track, where the real sound has more.
      assert.equal(matchAudio(sound(l, null), [sound(l, a.name), sound(l, 'Dolby Atmos', 8)])?.channels, 8, `${l}: ${a.name}`);
      assert.equal(matchAudio(sound(l, a.name), [sound(l, null)]), null, `${l}: ${a.name}`);
      for (const b of all) assert.equal(!!matchAudio(sound(l, a.name), [sound(l, b.name)]), a.kind === b.kind, `${l}: ${a.name} / ${b.name}`);
    }
    for (const name of kinds.commentary.filter((n) => /ment/i.test(n))) {
      assert.equal(matchSubtitle(sub({ language: l }), [sub({ language: l, title: name })]), null, `${l}: ${name}`);
      assert.ok(matchSubtitle(sub({ language: l, title: name }), [sub({ language: l }), sub({ language: l, title: kinds.commentary[0] })])?.title, `${l}: ${name}`);
    }
  }
  for (const name of ['English 5.1', 'Dolby Atmos', 'Stereo', 'VFF', 'VFQ', 'VO', 'Castellano', 'Español (Latinoamérica)', 'Română', 'Português (Brasil)', 'Deutsch', 'Français', 'Italiano', 'DTS-HD MA 7.1',
    'Surround', 'Original', 'Dubbed', 'Region 1', 'Mono 1.0', 'AC3 5.1 @ 640 kbps'])
    for (const [from, to] of [[null, name], [name, null]]) {
      assert.ok(matchAudio(sound('eng', from), [sound('eng', to)]), name);
      assert.ok(matchSubtitle(sub({ language: 'eng', title: from }), [sub({ language: 'eng', title: to })]), name);
    }
});
test('tracks: of two dubs in one language, the one that was picked', () => {
  const pairs: [a: Partial<AudioStream>, b: Partial<AudioStream>][] = [
    [{ language: 'fre', title: 'VFF' }, { language: 'fre', title: 'VFQ' }],
    [{ language: 'es' }, { language: 'es-419' }],
    [{ language: 'es', title: 'Español' }, { language: 'es-419', title: 'Español' }],
    [{ language: 'por', title: 'Dublado' }, { language: 'por' }],
  ];
  for (const [a, b] of pairs) for (const [picked, other] of [[a, b], [b, a]]) for (const list of [[picked, other], [other, picked]]) {
    // The copy writes the title a little differently, and has other numbers.
    const copy = list.map((t, i) => ({ ...t, index: i + 5, title: t.title && ` ${t.title.toUpperCase()} ` }));
    const want = list.indexOf(picked) + 5;
    assert.equal(matchAudio(audio(picked), copy.map(audio))?.index, want, JSON.stringify(list));
    assert.equal(matchSubtitle(sub(picked as Partial<SubtitleStream>), (copy as Partial<SubtitleStream>[]).map(sub))?.index, want, JSON.stringify(list));
  }
  const fre = (index: number, title: string | null, o: Partial<AudioStream> = {}) => audio({ index, language: 'fre', title, ...o });
  // The title and the exact language come before the channels.
  assert.equal(matchAudio(fre(9, 'VFQ', { channels: 6 }), [fre(1, 'VFF', { channels: 6 }), fre(2, 'VFQ')])?.index, 2);
  assert.equal(matchAudio(audio({ language: 'es-419', title: 'Latino' }), [audio({ index: 1, language: 'es', title: 'Latino' }), audio({ index: 2, language: 'es-419' })])?.index, 2);
  // An MP4 file says "fra" where an MKV file says "fre".
  assert.equal(matchAudio(fre(9, 'VFQ'), [fre(1, 'VFF', { language: 'fra' }), fre(2, 'VFQ', { language: 'fra' })])?.index, 2);
  assert.equal(matchSubtitle(sub({ language: 'fre', title: 'VFQ' }), [sub({ index: 1, language: 'fra', title: 'VFF' }), sub({ index: 2, language: 'fra', title: 'VFQ' })])?.index, 2);
  // Two tracks without a title are not alike for that: the channels decide.
  assert.equal(matchAudio(fre(9, null, { channels: 6 }), [fre(1, null), fre(2, 'Surround', { channels: 6 })])?.index, 2);
  // The copy has only another dub: as before.
  assert.equal(matchAudio(fre(9, 'VFQ', { channels: 6 }), [fre(1, 'VFF'), fre(2, 'VFI', { channels: 6 })])?.index, 2);
  assert.equal(matchSubtitle(sub({ language: 'fre', title: 'VFQ' }), [sub({ index: 1, language: 'fre', title: 'VFF' }), sub({ index: 2, language: 'fre' })])?.index, 1);
});
test('tracks: a track matched into the list of its own file is itself', () => {
  const sounds = [{}, { codec: 'ac3' }, { title: 'VFF' }, { title: 'VFQ' }, { title: 'VFQ', channels: 6 }, { channels: 6 }, { language: 'fr-CA' }, { title: 'Commentaire' }, { title: 'Commentaire 2' }, { language: null }]
    .map((o, i) => audio({ index: i + 1, language: 'fre', ...o }));
  for (const t of sounds) assert.equal(matchAudio(t, sounds)?.index, t.index);
  // Read a second time: all but the one that differs in nothing the match looks at.
  for (const t of sounds.filter((x) => x.codec !== 'ac3')) assert.equal(matchAudio({ ...t }, sounds)?.index, t.index);
  const subs = [{}, { codec: 'hdmv_pgs_subtitle' }, { title: 'VFF' }, { title: 'VFQ' }, { forced: true }, { title: 'SDH' }, { language: 'fr-CA' }, { title: 'Commentaire' }, { language: null }]
    .map((o, i) => sub({ index: i + 1, language: 'fre', ...o }));
  for (const t of subs) assert.equal(matchSubtitle(t, subs)?.index, t.index);
  for (const t of subs.filter((x) => x.codec === 'subrip')) assert.equal(matchSubtitle({ ...t }, subs)?.index, t.index);
});

test('rule 1: a main file that keeps its picture is played, whatever else exists', () => {
  assert.deepEqual(chooseFile(film({ id: 'm', picture: 'kept' }), [film({ id: 'c', picture: 'kept' })], { byHand4k: false }), { id: 'm', rule: 1, notUsed: [] });
});
test('rule 3: a 1080p copy that plays replaces a 4K file that would be converted', () => {
  const m = film({ id: 'm', sizeClass: 2160, picture: 'converted', out: { sizeClass: 2160, hdr: false } });
  const c = film({ id: 'c', sizeClass: 1080, picture: 'kept' });
  assert.equal(chooseFile(m, [c], { byHand4k: false }).id, 'c');
  assert.deepEqual(chooseFile(m, [c], { byHand4k: true }), { id: 'm', rule: 6, notUsed: [{ id: 'c', why: { why: 'size' } }] });
});
test('rule 3: too small, too few channels, Atmos lost, no space, wrong tracks: not used, with the reason', () => {
  const m = film({ id: 'm', picture: 'converted', out: { sizeClass: 1080, hdr: false }, channels: 6 });
  const left = (o: Partial<Assessed>) => chooseFile(m, [film({ id: 'c', picture: 'kept', channels: 6, ...o })], { byHand4k: false }).notUsed[0]?.why;
  assert.deepEqual(left({ sizeClass: 720 }), { why: 'size' });
  assert.deepEqual(left({ channels: 2 }), { why: 'sound' });
  assert.deepEqual(left({ method: 'remux', space: false }), { why: 'space' });
  assert.deepEqual(left({ tracks: { why: 'audio' } }), { why: 'audio' });
  assert.deepEqual(chooseFile({ ...m, objects: true }, [film({ id: 'c', picture: 'kept', channels: 6, objects: false })], { byHand4k: false }).notUsed[0].why, { why: 'sound' });
});
test('rule 3: a main file that would play badly because converting is not permitted gives way too', () => {
  const m = film({ id: 'm', sizeClass: 2160, picture: 'refused', out: { sizeClass: 2160, hdr: true } });
  assert.deepEqual(chooseFile(m, [film({ id: 'c' })], { byHand4k: false }), { id: 'c', rule: 3, notUsed: [] });
  assert.deepEqual(chooseFile(m, [film({ id: 'c', picture: 'refused' })], { byHand4k: false }), { id: 'm', rule: 6, notUsed: [{ id: 'c', why: { why: 'converts' } }] });
});
test('rule 3: a small conversion is matched by an equally small copy, and room only matters for a repackaged one', () => {
  const m = film({ id: 'm', sizeClass: 2160, picture: 'converted', out: { sizeClass: 720, hdr: false } });
  assert.equal(chooseFile(m, [film({ id: 'c', sizeClass: 720 })], { byHand4k: false }).id, 'c');
  assert.equal(chooseFile(m, [film({ id: 'c', sizeClass: 576 })], { byHand4k: false }).id, 'm');
  assert.equal(chooseFile(m, [film({ id: 'c', method: 'direct', space: false })], { byHand4k: false }).id, 'c');
});
test('rule 4: size, then HDR the device shows, then direct play, then bitrate, then today’s order', () => {
  const m = film({ id: 'm', picture: 'converted', out: { sizeClass: 1080, hdr: false } });
  const pick = (...c: Partial<Assessed>[]) => chooseFile(m, c.map((o, i) => film({ id: String(i), order: i + 1, picture: 'kept', ...o })), { byHand4k: false }).id;
  assert.equal(pick({ sizeClass: 1080 }, { sizeClass: 1440, method: 'remux' }), '1');
  assert.equal(pick({ method: 'direct' }, { method: 'remux', hdrShown: true }), '1');
  assert.equal(pick({ method: 'remux', bitrate: 9000 }, { method: 'direct', bitrate: 4000 }), '1');
  assert.equal(pick({ bitrate: 4000 }, { bitrate: 9000 }), '1');
  assert.equal(pick({}, {}), '0');
  // By the order given to each file, not by its place in the list.
  assert.equal(pick({ order: 5 }, { order: 2 }), '1');
});
test('rule 5: when all need converting, convert the 1080p copy, not the 4K HDR one', () => {
  const m = film({ id: 'm', sizeClass: 2160, sourceHdr: true, picture: 'converted', out: { sizeClass: 1080, hdr: false } });
  const c = film({ id: 'c', sizeClass: 1080, picture: 'converted' });
  const rule = (main: Assessed, copy: Assessed) => chooseFile(main, [copy], { byHand4k: false }).rule;
  assert.equal(rule(m, c), 5);
  assert.equal(rule({ ...m, out: { sizeClass: 2160, hdr: false } }, c), 6);
  assert.equal(rule({ ...m, out: { sizeClass: 1080, hdr: true } }, c), 6);
  assert.equal(rule(m, film({ id: 'c', sizeClass: 720, picture: 'converted' })), 6);
  assert.equal(rule(m, { ...c, picture: 'refused' }), 6);
  assert.equal(rule(m, { ...c, sizeClass: 2160, sourceHdr: true }), 6);
  assert.equal(rule({ ...m, sourceHdr: false }, { ...c, sourceHdr: true }), 6);
  assert.equal(rule(m, { ...c, sizeClass: 2160 }), 5);
  assert.deepEqual(chooseFile(m, [{ ...c, picture: 'kept', method: 'remux', space: false }], { byHand4k: false }), { id: 'm', rule: 6, notUsed: [{ id: 'c', why: { why: 'space' } }] });
});
test('rule 5: the least work first, and only with the languages and the sound', () => {
  const m = film({ id: 'm', sizeClass: 2160, sourceHdr: true, picture: 'converted', out: { sizeClass: 720, hdr: false }, channels: 6 });
  const choose = (...c: Partial<Assessed>[]) => chooseFile(m, c.map((o, i) => film({ id: String(i), order: i + 1, picture: 'converted', channels: 6, ...o })), { byHand4k: false });
  assert.equal(choose({ sizeClass: 720, sourceHdr: true }, { sizeClass: 1440 }).id, '1');
  assert.equal(choose({ sizeClass: 1080 }, { sizeClass: 720 }).id, '1');
  assert.equal(choose({ bitrate: 4000 }, { bitrate: 9000 }).id, '1');
  assert.equal(choose({}, {}).id, '0');
  assert.equal(choose({ channels: 2 }, { sizeClass: 1440 }).id, '1');
  assert.equal(choose({ tracks: { why: 'subtitle' } }).rule, 6);
  // Converting isn't permitted, so not of a copy either.
  assert.equal(chooseFile({ ...m, picture: 'refused' }, [film({ id: 'c', picture: 'converted', channels: 6 })], { byHand4k: false }).rule, 6);
  // A 1080p main file is not worth swapping for another conversion.
  assert.equal(chooseFile({ ...m, sizeClass: 1080 }, [film({ id: 'c', picture: 'converted', channels: 6 })], { byHand4k: false }).rule, 6);
});
test('rule 6: every copy is listed with its first reason; a fifth copy is not looked at', () => {
  const m = film({ id: 'm', sizeClass: 1080, picture: 'converted', channels: 6 });
  const bad = { picture: 'converted', method: 'remux', space: false } as const;
  assert.deepEqual(chooseFile(m, [
    film({ id: 'a', ...bad, tracks: { why: 'subtitle' }, sizeClass: 480, channels: 2 }),
    film({ id: 'b', ...bad, sizeClass: 480, channels: 2 }),
    film({ id: 'c', ...bad, channels: 2 }),
    film({ id: 'd', ...bad, picture: 'kept', channels: 6 }),
    film({ id: 'e', channels: 6 }),
  ], { byHand4k: false }), {
    id: 'm', rule: 6,
    notUsed: [{ id: 'a', why: { why: 'subtitle' } }, { id: 'b', why: { why: 'size' } }, { id: 'c', why: { why: 'sound' } }, { id: 'd', why: { why: 'space' } }],
  });
  assert.deepEqual(chooseFile(m, [film({ id: 'c', picture: 'converted', channels: 6 })], { byHand4k: false }).notUsed, [{ id: 'c', why: { why: 'converts' } }]);
  assert.deepEqual(chooseFile(m, [], { byHand4k: false }), { id: 'm', rule: 6, notUsed: [] });
});
test('numbers from a copy that the main file can’t match: that copy stays, converted if needed', () => {
  const m = film({ id: 'm', picture: 'kept', tracks: { why: 'audio' } }), c = film({ id: 'c', picture: 'converted' });
  assert.deepEqual(chooseFile(m, [c], { byHand4k: false, from: 'c' }), { id: 'c', rule: 'tracks', notUsed: [] });
  assert.equal(chooseFile(m, [c], { byHand4k: false, from: 'm' }).id, 'm');
});
test('numbers from the fifth copy: it is playing, so it stays too', () => {
  const m = film({ id: 'm', picture: 'converted', tracks: { why: 'audio' } });
  const copies = ['1', '2', '3', '4', '5'].map((id) => film({ id, picture: 'converted' }));
  assert.deepEqual(chooseFile(m, copies, { byHand4k: false, from: '5' }), { id: '5', rule: 'tracks', notUsed: [] });
});
test('numbers from a copy that the main file can match, or from a file that is gone: the usual rules', () => {
  const m = film({ id: 'm', picture: 'kept' }), c = film({ id: 'c' });
  assert.equal(chooseFile(m, [c], { byHand4k: false, from: 'c' }).rule, 1);
  assert.equal(chooseFile({ ...m, tracks: { why: 'audio' } }, [c], { byHand4k: false, from: 'gone' }).id, 'm');
  assert.equal(chooseFile({ ...m, tracks: { why: 'audio' } }, [c], { byHand4k: false, from: 'none' }).id, 'm');
});
