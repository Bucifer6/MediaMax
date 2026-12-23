// The answer to a start (src/player/filmStart.ts): whether it still counts, and which tracks the player shows with it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileFields, fileTracks, newFollow } from '../src/player/fileFollow.ts';
import { answerOf, kindOver, linkedTracks, subtitleAfterChange, tracksAfter } from '../src/player/filmStart.ts';

/** What the server answers; `subs`: the subtitles the player draws itself. */
const answer = (mediaId: string, audioIndex: number | null, subtitleIndex: number | null, subs: number[] = []) =>
  ({ sessionId: `s-${mediaId}`, mediaId, audioIndex, subtitleIndex, subtitles: subs.map((index) => ({ index })), mainFile: { mediaId: 'm', bitrate: 60_000, speedOnly: false } }) as any;
const shown = (t: ReturnType<typeof tracksAfter>) => [t.audio, t.subtitle, t.burned];
const settled = <T>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<T>((a, b) => ([resolve, reject] = [a, b]));
  return { promise, resolve, reject };
};

/* ------------------------------ which answer counts ------------------------------ */

test('the answer of a start that was replaced meanwhile is dropped and its session ended', async () => {
  const ended: string[] = [];
  let replaced = false;
  const ask = settled<any>();
  const got = answerOf(ask.promise, () => replaced, (id) => ended.push(id));
  replaced = true;
  ask.resolve(answer('c', 1, null));
  assert.equal(await got, null);
  assert.deepEqual(ended, ['s-c']);
});

test('the server refuses a replaced start: no error; any other refusal is one', async () => {
  const ended: string[] = [];
  let replaced = false;
  const ask = settled<any>();
  const got = answerOf(ask.promise, () => replaced, (id) => ended.push(id));
  replaced = true;
  ask.reject(new Error('Could not start stream: stopped'));
  assert.equal(await got, null);
  await assert.rejects(answerOf(Promise.reject(new Error('busy')), () => false, (id) => ended.push(id)), /busy/);
  const pi = answer('c', 1, null);
  assert.equal(await answerOf(Promise.resolve(pi), () => false, (id) => ended.push(id)), pi);
  assert.deepEqual(ended, []);
});

test('a skip while the server still chooses for a new quality asks it to choose too', () => {
  assert.equal(kindOver('start', 'carry'), 'start');
  assert.equal(kindOver('start', 'main'), 'start');
  for (const before of ['carry', 'main', null] as const) for (const kind of ['start', 'carry', 'main'] as const) assert.equal(kindOver(before, kind), kind);
});

/* ------------------------------ tracks of the title page ------------------------------ */

const listed = { id: 'm', audioStreams: [{ index: 1 }, { index: 2 }], subtitleStreams: [{ index: 3 }, { index: 4 }] } as any;

test('?audio= and ?sub= count when the listed file has them', () => {
  assert.deepEqual(fileFields(linkedTracks(listed, '2', 'off'), 'start'), { tracksFrom: 'm', audioStreamIndex: 2, subtitleShown: null });
  assert.deepEqual(fileFields(linkedTracks(listed, '2', '4'), 'start'), { tracksFrom: 'm', audioStreamIndex: 2, subtitleShown: 4 });
  assert.deepEqual(fileFields(linkedTracks(listed, null, '4'), 'start'), { tracksFrom: 'm', subtitleShown: 4 });
  assert.deepEqual(fileFields(linkedTracks(listed, '2', '9'), 'start'), { tracksFrom: 'm', audioStreamIndex: 2 });
});

test('nothing picked, or nothing that is there: the same request as the warm-up', () => {
  for (const f of [linkedTracks(listed, null, null), linkedTracks(listed, '9', '9'), linkedTracks(listed, 'x', ''), linkedTracks(undefined, '2', 'off')]) assert.deepEqual(f, newFollow());
});

/* ------------------------------ tracks on screen ------------------------------ */

test('the film\'s first answer says what plays', () => {
  const t = tracksAfter(newFollow(), answer('c', 2, 4, [4, 5]), false);
  assert.deepEqual(shown(t), [2, 4, false]);
  assert.equal(t.newFile, true);
  assert.deepEqual(fileFields(t.follow, 'carry'), { mediaId: 'c', tracksFrom: 'c', audioStreamIndex: 2, subtitleShown: 4 });
  // Tracks picked on the title page, matched in the copy.
  assert.deepEqual(shown(tracksAfter(linkedTracks(listed, '2', '3'), answer('c', 1, 5, [4, 5]), false)), [1, 5, false]);
});

test('the same file: what is on screen stays, also what was picked while the answer was on its way', () => {
  const { follow } = tracksAfter(newFollow(), answer('c', 2, 4, [4, 5]), false);
  const t = tracksAfter(fileTracks(follow, { subtitle: null }), answer('c', 2, 4, [4, 5]), false);
  assert.deepEqual(shown(t), [2, null, false]);
  assert.equal(t.newFile, false);
  assert.equal(fileFields(t.follow, 'carry').subtitleShown, null);
  assert.deepEqual(shown(tracksAfter(fileTracks(follow, { subtitle: 5 }), answer('c', 2, 4, [4, 5]), false)), [2, 5, false]);
  // A Cast device isn't offered every subtitle: then none is on.
  const cast = tracksAfter(follow, answer('c', 2, 6, [6]), false);
  assert.deepEqual(shown(cast), [2, null, false]);
  assert.equal(fileFields(cast.follow, 'start').subtitleShown, null);
});

test('another file: its own numbers', () => {
  const { follow } = tracksAfter(newFollow(), answer('c', 2, 4, [4, 5]), false);
  const t = tracksAfter(follow, answer('m', 1, 3, [3, 4]), false);
  assert.deepEqual(shown(t), [1, 3, false], 'number 4 is another subtitle there');
  assert.equal(t.newFile, true);
  assert.deepEqual(fileFields(t.follow, 'carry'), { mediaId: 'm', tracksFrom: 'm', audioStreamIndex: 1, subtitleShown: 3 });
});

test('a burned-in subtitle keeps being one, by its number in the file that plays', () => {
  const { follow } = tracksAfter(newFollow(), answer('c', 2, null, [4]), false);
  const same = tracksAfter(fileTracks(follow, { subtitle: 7 }), answer('c', 2, 7), true);
  assert.deepEqual(shown(same), [2, 7, true]);
  const other = tracksAfter(same.follow, answer('m', 1, 9), true);
  assert.deepEqual(shown(other), [1, 9, true]);
  assert.equal(fileFields(other.follow, 'carry').subtitleShown, 9);
});

test('no match for the burned-in subtitle: nothing is burned in, now or by the next request', () => {
  const { follow } = tracksAfter(fileTracks(newFollow(), { subtitle: 7 }), answer('c', 2, 7), true);
  assert.deepEqual(shown(tracksAfter(follow, answer('m', 1, 3, [3, 4]), true)), [1, 3, false], 'the viewer\'s settings chose one that the player draws');
  assert.deepEqual(shown(tracksAfter(follow, answer('m', 1, null, [3, 4]), true)), [1, null, false]);
  assert.deepEqual(shown(tracksAfter(follow, answer('c', 2, null, [4]), true)), [2, null, false], 'deleted meanwhile');
});

test('an older server doesn\'t say: the player\'s own rules choose the subtitle', () => {
  const pi = { sessionId: 's', mediaId: 'm', subtitles: [{ index: 3 }] } as any;
  const t = tracksAfter(linkedTracks(listed, '2', null), pi, false);
  assert.deepEqual(shown(t), [2, undefined, false]);
  assert.deepEqual(shown(tracksAfter(t.follow, pi, true)), [2, undefined, true]);
});

/* ------------------------------ a subtitle downloaded or deleted ------------------------------ */

const title = (main: number[], copy: number[]) => [{ id: 'm', subtitleStreams: main.map((index) => ({ index })) }, { id: 'c', subtitleStreams: copy.map((index) => ({ index })) }] as any;

test('a downloaded subtitle is found in the file that plays', () => {
  assert.equal(subtitleAfterChange(title([3, 2000], [4]), title([3, 2000], [4, 2000]), 'c', 4), 2000);
  assert.equal(subtitleAfterChange(title([3], [4]), title([3, 2000], [4]), 'c', 4), undefined, 'the main file\'s');
  assert.equal(subtitleAfterChange(title([3], [4]), title([3, 2000], [4]), undefined, null), 2000, 'before the server has said which file plays');
});

test('a deleted subtitle goes off when it was the one shown', () => {
  assert.equal(subtitleAfterChange(title([2000], [4, 2000]), title([2000], [4]), 'c', 2000), null);
  assert.equal(subtitleAfterChange(title([2000], [4, 2000]), title([2000], [4]), 'c', 4), undefined);
  assert.equal(subtitleAfterChange(title([2000], [4, 2000]), title([], [4, 2000]), 'c', 2000), undefined, 'the main file\'s has the same number');
});

test('the file that plays is gone from the title: nothing to compare', () => {
  assert.equal(subtitleAfterChange(title([3], [4]), title([3], []).slice(0, 1), 'c', 4), undefined);
});
