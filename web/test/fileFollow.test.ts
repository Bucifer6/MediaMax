// Which file and track numbers a player sends (shared/src/fileFollow.ts): the server may answer with another file of the
// title than the main one, and every number after that is one of the file that plays.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileAnswered, fileFields, fileTracks, newFollow, playedFile, type FileAnswer } from '../src/player/fileFollow.ts';

const ans = (mediaId: string, speedOnly = false): FileAnswer => ({ mediaId, audioIndex: 2, subtitleIndex: null, mainFile: { mediaId: 'm', bitrate: 60000, speedOnly } });

test('first start says "none"; the answer names file and tracks; a skip names them back', () => {
  let f = newFollow();
  assert.deepEqual(fileFields(f, 'start'), { tracksFrom: 'none' });
  f = fileAnswered(f, ans('c'));
  assert.deepEqual(fileFields(f, 'carry'), { mediaId: 'c', tracksFrom: 'c', audioStreamIndex: 2, subtitleShown: null });
  assert.deepEqual(fileFields(f, 'start'), { tracksFrom: 'c', audioStreamIndex: 2, subtitleShown: null });
  assert.deepEqual(fileFields(f, 'main'), { mediaId: 'm', tracksFrom: 'c', audioStreamIndex: 2, subtitleShown: null });
});

test('tracks picked on the title page go with the file they were listed for', () => {
  assert.deepEqual(fileFields(newFollow({ from: 'm', audio: 3, subtitle: null }), 'start'), { tracksFrom: 'm', audioStreamIndex: 3, subtitleShown: null });
});

test('subtitles switched off without a request are off after the next skip', () => {
  const f = fileTracks(fileAnswered(newFollow(), { ...ans('c'), subtitleIndex: 4 }), { subtitle: null });
  assert.deepEqual(fileFields(f, 'carry'), { mediaId: 'c', tracksFrom: 'c', audioStreamIndex: 2, subtitleShown: null });
});

test('a version the viewer picked stays with every request', () => {
  const f = fileAnswered(newFollow({ picked: 'c' }), ans('c'));
  for (const k of ['start', 'carry'] as const) assert.equal(fileFields(f, k).mediaId, 'c');
});

test('an older server answers without the new fields: the file is known, the numbers stay', () => {
  assert.deepEqual(fileFields(fileAnswered(newFollow(), { mediaId: 'm' }), 'carry'), { mediaId: 'm', tracksFrom: 'm' });
  assert.deepEqual(fileFields(fileAnswered(newFollow({ from: 'm', audio: 3, subtitle: null }), { mediaId: 'm' }), 'carry'), { mediaId: 'm', tracksFrom: 'm', audioStreamIndex: 3, subtitleShown: null });
});

test('playedFile: the playing one, else the first', () => {
  const m = { id: 'm' }, c = { id: 'c' };
  assert.deepEqual([playedFile([m, c], 'c'), playedFile([m, c], 'gone'), playedFile([m, c], null), playedFile([], 'c')], [c, m, m, undefined]);
});

test('a track picked before the first answer belongs to the file the app listed', () => {
  // The title page's file, or none known: the server then reads the number in the main file.
  assert.deepEqual(fileFields(fileTracks(newFollow({ from: 'm', subtitle: 5 }), { audio: 3 }), 'carry'), { tracksFrom: 'm', audioStreamIndex: 3, subtitleShown: 5 });
  assert.deepEqual(fileFields(fileTracks(newFollow(), { audio: 3 }), 'carry'), { tracksFrom: 'none', audioStreamIndex: 3 });
});

test('a picked track leaves the other one alone', () => {
  const f = fileAnswered(newFollow(), { ...ans('c'), subtitleIndex: 4 });
  assert.deepEqual(fileFields(fileTracks(f, { audio: 1 }), 'carry'), { mediaId: 'c', tracksFrom: 'c', audioStreamIndex: 1, subtitleShown: 4 });
  assert.deepEqual(fileFields(fileTracks(f, { subtitle: 5 }), 'carry'), { mediaId: 'c', tracksFrom: 'c', audioStreamIndex: 2, subtitleShown: 5 });
});

test('a film without sound has no number to send', () => {
  assert.deepEqual(fileFields(fileAnswered(newFollow(), { ...ans('m'), audioIndex: null }), 'carry'), { mediaId: 'm', tracksFrom: 'm', subtitleShown: null });
});

test('after a copy failed the main file is named every time; converted when it can\'t be played either', () => {
  const f = { ...fileAnswered(newFollow(), ans('c')), stay: 'm' };
  for (const k of ['start', 'carry', 'main'] as const) assert.deepEqual(fileFields(f, k), { mediaId: 'm', tracksFrom: 'c', audioStreamIndex: 2, subtitleShown: null });
  assert.deepEqual(fileFields({ ...f, convert: true }, 'carry'), { mediaId: 'm', tracksFrom: 'c', audioStreamIndex: 2, subtitleShown: null, forceTranscode: true });
});

test('back to the main file before the server said which one that is: it chooses', () => {
  assert.deepEqual(fileFields(newFollow(), 'main'), { tracksFrom: 'none' });
});
