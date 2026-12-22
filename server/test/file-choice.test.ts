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
    extended: ['X (2001) [Extended].mkv', 'X_2001_EXTENDED_1080p.mkv'],
    unrated: ['X.2001.Unrated.mkv'],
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
    '3d': ['3D', 'SBS', 'HSBS', 'H-SBS', 'Half-SBS', 'OU', 'HOU', 'H-OU', 'Half-OU', 'MVC'].map((k) => `X.2001.${k}.mkv`),
    '3d 3d': ['X.2001.3D.Half.OU.mkv', 'X (2001) 3D HSBS.mkv'],
    'disc 2': ['CD2', 'cd 2', 'Disc.02', 'Disk II', 'DVD-Two'].map((k) => `X (2001) ${k}.mkv`),
    'part 4': ['Part 4', 'part04', 'Pt.IV', 'Part Four'].map((k) => `X (2001) ${k}.mkv`),
  };
  for (const [mark, names] of Object.entries(marks)) for (const n of names) assert.equal(nameMarks(n, null), mark, n);
  assert.equal(nameMarks('X.2001.Extended.Directors.Cut.IMAX.CD1.mkv', 'Extended'), "director's cut disc 1 extended imax");
});
test('marks: only whole words, and a year or a picture size is no disc number', () => {
  for (const n of ['The Bourne Ultimatum (2007).mkv', 'Louder (2001).mkv', 'Party (1996) 1080p.mkv', 'The.Best.Part.2004.1080p.mkv', 'X.2001.DVD.1080p.x264.mkv', 'Departed 2.mkv', 'X (2001) DVDRip.mkv'])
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
test('numbers from a copy that the main file can match, or from a file that is gone: the usual rules', () => {
  const m = film({ id: 'm', picture: 'kept' }), c = film({ id: 'c' });
  assert.equal(chooseFile(m, [c], { byHand4k: false, from: 'c' }).rule, 1);
  assert.equal(chooseFile({ ...m, tracks: { why: 'audio' } }, [c], { byHand4k: false, from: 'gone' }).id, 'm');
  assert.equal(chooseFile({ ...m, tracks: { why: 'audio' } }, [c], { byHand4k: false, from: 'none' }).id, 'm');
});
