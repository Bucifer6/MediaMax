// Which file and track numbers a player sends (shared/src/fileFollow.ts): the server may answer with another file of the
// title than the main one, and every number after that is one of the file that plays.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterFailure, fileAnswered, fileFailed, fileFields, fileGone, fileShown, fileStopped, fileTracks, mainLeft, newFollow, playedFile, type FileAnswer, type FileFollow } from '../src/player/fileFollow.ts';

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

/* ------------------------------- a file that fails ------------------------------ */

test('a chosen copy failed: the main file for the rest of the film, then that file converted, then nothing', () => {
  const copy = fileAnswered(newFollow(), ans('c'));
  const main = fileFailed(copy)!;
  // The numbers are still those of the copy.
  for (const k of ['start', 'carry'] as const) assert.deepEqual(fileFields(main, k), { mediaId: 'm', tracksFrom: 'c', audioStreamIndex: 2, subtitleShown: null });
  const converted = fileFailed(fileAnswered(main, ans('m')))!;
  for (const k of ['start', 'carry'] as const) assert.deepEqual(fileFields(converted, k), { mediaId: 'm', tracksFrom: 'm', audioStreamIndex: 2, subtitleShown: null, forceTranscode: true });
  assert.equal(fileFailed(converted), null);
});

test('the main file that never started: converted next, whether it had an answer or not', () => {
  const main = fileFailed(fileAnswered(newFollow(), ans('c')))!;
  assert.deepEqual(fileFields(fileFailed(main)!, 'carry'), { mediaId: 'm', tracksFrom: 'c', audioStreamIndex: 2, subtitleShown: null, forceTranscode: true });
});

test('a version the viewer picked is converted, never replaced', () => {
  const f = fileFailed(fileAnswered(newFollow({ picked: 'c' }), ans('c')))!;
  for (const k of ['start', 'carry'] as const) assert.deepEqual(fileFields(f, k), { mediaId: 'c', tracksFrom: 'c', audioStreamIndex: 2, subtitleShown: null, forceTranscode: true });
  assert.equal(fileFailed(f), null);
});

test('an older server names no main file: the one that plays is converted', () => {
  const f = fileFailed(fileAnswered(newFollow(), { mediaId: 'm' }))!;
  assert.deepEqual(fileFields(f, 'carry'), { mediaId: 'm', tracksFrom: 'm', forceTranscode: true });
  assert.equal(fileFailed(f), null);
});

test('a film that fails again and again makes at most three starts', () => {
  const starts = (first: FileFollow, chosen: string) => {
    const asked: string[] = [];
    for (let f: FileFollow | null = first; f; f = fileFailed(f)) {
      const fields = fileFields(f, asked.length ? 'carry' : 'start');
      asked.push(`${fields.mediaId ?? 'any'}${fields.forceTranscode ? ' converted' : ''}`);
      assert.ok(asked.length < 9, 'it never ends');
      f = fileAnswered(f, ans(fields.mediaId ?? chosen));
    }
    return asked;
  };
  assert.deepEqual(starts(newFollow(), 'c'), ['any', 'm', 'm converted']);
  assert.deepEqual(starts(newFollow(), 'm'), ['any', 'm converted']);
  assert.deepEqual(starts(newFollow({ picked: 'c' }), 'c'), ['c', 'c converted']);
});

test('what to do when a film stops with an error', () => {
  const yes = () => true;
  const no = () => false;
  const never = () => assert.fail('no reconnect is used up');
  assert.equal(afterFailure({ shown: false, decode: false, canReconnect: never }), 'file', 'the network, before the first picture');
  assert.equal(afterFailure({ shown: true, decode: true, canReconnect: never }), 'file', 'it can\'t be decoded further on');
  assert.equal(afterFailure({ shown: true, decode: false, canReconnect: yes }), 'reconnect', 'the network, while playing');
  // A reconnect that fails before its own first picture: this file has been shown, so it isn't the file.
  assert.equal(afterFailure({ shown: true, decode: false, canReconnect: yes }), 'reconnect');
  assert.equal(afterFailure({ shown: true, decode: false, canReconnect: no }), 'error', 'too many of them');
  const request = (code: string | null, shown = false, other = false) => afterFailure({ shown, decode: false, mainLeft: other, request: { code }, canReconnect: never });
  assert.equal(request('stream_failed'), 'file');
  assert.equal(request('stream_failed', true), 'error', 'it has been shown, and there is no other file');
  assert.equal(request('stream_failed', true, true), 'file', 'it is gone, and the main file is there');
  for (const code of ['rate_limited', 'transcoder_busy', 'forbidden', 'not_found', 'network', null]) for (const other of [false, true]) assert.equal(request(code, true, other), 'error', String(code));
});

/**
 * What the player does each time a film that has been playing stops: its stream failed after a 'picture' or with 'nothing'
 * shown, or the start 'request' got no answer or was 'refused' because the server can't make a stream of the file.
 */
const goesOn = (first: FileFollow, stops: ('picture' | 'nothing' | 'request' | 'refused')[], reconnects = 5) => {
  let f = first;
  return stops.map((stop) => {
    const request = stop === 'request' ? { code: 'network' } : stop === 'refused' ? { code: 'stream_failed' } : undefined;
    if (!request) {
      f = fileAnswered(f, { mediaId: f.playing! });
      f = fileStopped(stop === 'picture' ? fileShown(f) : f);
    }
    return afterFailure({ shown: true, decode: false, gone: fileGone(f), mainLeft: mainLeft(f), request, canReconnect: () => reconnects-- > 0 });
  });
};

test('a copy that is gone while it plays: two reconnects that bring no picture, then the main file', () => {
  const copy = fileAnswered(newFollow(), ans('c'));
  assert.deepEqual(goesOn(copy, ['picture', 'nothing', 'nothing']), ['reconnect', 'reconnect', 'file']);
  const next = fileFailed(copy)!;
  assert.deepEqual(fileFields(next, 'carry'), { mediaId: 'm', tracksFrom: 'c', audioStreamIndex: 2, subtitleShown: null });
  // No reconnect was left for the second one, and the viewer pressed Retry.
  assert.deepEqual(goesOn(copy, ['picture', 'nothing', 'nothing'], 1), ['reconnect', 'error', 'file']);
});

test('a repackaged copy that is gone while it plays: the reconnect itself is refused, and the main file is next', () => {
  const copy = fileAnswered(newFollow(), ans('c'));
  assert.deepEqual(goesOn(copy, ['picture', 'refused']), ['reconnect', 'file']);
  assert.equal(fileFields(fileFailed(copy)!, 'carry').mediaId, 'm');
  // Nothing else to play: the message, as before.
  for (const f of [
    fileAnswered(newFollow(), ans('m')), fileAnswered(newFollow({ picked: 'c' }), ans('c')), { ...copy, stay: 'c' }, { ...copy, convert: true }, fileAnswered(newFollow(), { mediaId: 'c' }),
  ]) assert.deepEqual(goesOn(f, ['picture', 'refused']), ['reconnect', 'error']);
});

test('a picture in between: the connection dropped again, and the copy stays', () => {
  const copy = fileAnswered(newFollow(), ans('c'));
  assert.deepEqual(goesOn(copy, ['picture', 'nothing', 'picture', 'nothing', 'picture'], 9), Array(5).fill('reconnect'));
  // Also when that stream didn't fail but was replaced, by a skip.
  let f = fileStopped(fileAnswered(copy, ans('c')));
  f = fileAnswered(fileShown(fileAnswered(f, ans('c'))), ans('c'));
  assert.equal(fileGone(fileStopped(f)), false);
  assert.equal(fileGone(fileStopped(fileAnswered(fileStopped(f), ans('c')))), true);
});

test('no other file is left: reconnects until there are none left, then the message', () => {
  const stops = Array(7).fill('nothing');
  const asBefore = [...Array(5).fill('reconnect'), 'error', 'error'];
  const main = fileAnswered(newFollow(), ans('m'));
  assert.deepEqual(goesOn(main, stops), asBefore, 'the main file, or the only one');
  assert.deepEqual(goesOn(fileAnswered(newFollow({ picked: 'c' }), ans('c')), stops), asBefore, 'a version the viewer picked');
  assert.deepEqual(goesOn({ ...fileAnswered(newFollow(), ans('c')), stay: 'c' }, stops), asBefore, 'the main file failed before');
  assert.deepEqual(goesOn(fileAnswered(newFollow(), { mediaId: 'c' }), stops), asBefore, 'an older server names no main file');
});

test('a start request without an answer is the connection: the message, and it says nothing about the file', () => {
  const copy = fileAnswered(newFollow(), ans('c'));
  assert.deepEqual(goesOn(copy, ['picture', 'request', 'request', 'request', 'nothing', 'nothing']), ['reconnect', 'error', 'error', 'error', 'reconnect', 'file']);
});

test('streams without a picture are counted for one file only', () => {
  const twice = fileStopped(fileAnswered(fileStopped(fileAnswered(newFollow(), ans('c'))), ans('c')));
  assert.equal(fileGone(twice), true);
  assert.equal(fileGone(fileStopped(fileAnswered(twice, ans('d')))), false, 'another copy, for a new quality');
});
