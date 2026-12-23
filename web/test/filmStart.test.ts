// The answer to a start (src/player/filmStart.ts): whether it still counts, and which tracks the player shows with it. And
// Auto's step up to the main file (src/player/mainStep.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileFields, fileTracks, newFollow } from '../src/player/fileFollow.ts';
import { answerOf, kindOver, linkedTracks, olderTracks, streamHas, subtitleRestarts, subtitlesChanged, tracksAfter } from '../src/player/filmStart.ts';
import { afterRefusal, copyCutOff, fileAfter, mainAbove, stepKind, subtitleLost } from '../src/player/mainStep.ts';
import { buildPlaybackRequest, SUBTITLE_FORMATS } from '../src/player/warmupCore.ts';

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
  const asked = (audio: string | null, sub: string | null) => fileFields(linkedTracks(listed, audio, sub, SUBTITLE_FORMATS).follow, 'start');
  assert.deepEqual(asked('2', 'off'), { tracksFrom: 'm', audioStreamIndex: 2, subtitleShown: null });
  assert.deepEqual(asked('2', '4'), { tracksFrom: 'm', audioStreamIndex: 2, subtitleShown: 4 });
  assert.deepEqual(asked(null, '4'), { tracksFrom: 'm', subtitleShown: 4 });
  assert.deepEqual(asked('2', '9'), { tracksFrom: 'm', audioStreamIndex: 2 });
});

test('nothing picked, or nothing that is there: the same request as the warm-up', () => {
  for (const [file, audio, sub] of [[listed, null, null], [listed, '9', '9'], [listed, 'x', ''], [undefined, '2', 'off']]) assert.deepEqual(linkedTracks(file, audio, sub, SUBTITLE_FORMATS), { follow: newFollow(), burn: false });
});

/** A film with every kind of subtitle; the DVB one has a text copy made by OCR. */
const sub = (index: number, codec: string, more: object = {}) => ({ index, codec, language: 'de', default: false, forced: false, ...more });
const mixed = {
  id: 'm', audioStreams: [{ index: 1 }],
  subtitleStreams: [sub(2, 'subrip'), sub(3, 'ass'), sub(4, 'hdmv_pgs_subtitle'), sub(5, 'dvd_subtitle', { default: true }), sub(6, 'dvb_subtitle'), sub(7, 'dvb_teletext'), sub(2000, 'subrip', { ocrOf: 6 })],
} as any;

test('a subtitle this player can\'t draw is asked for in the picture when it was picked on the title page', () => {
  const asked = (pick: string | null, drawn: string[] = SUBTITLE_FORMATS) => {
    const { follow, burn } = linkedTracks(mixed, null, pick, drawn);
    const { subtitleShown, subtitleStreamIndex, burnSubtitles } = buildPlaybackRequest({ startMs: 0, file: fileFields(follow, 'start'), burn, maxBitrate: null, auto: true, kbps: null, profile: () => ({}) as any, comforts: {} });
    return [subtitleShown, subtitleStreamIndex, burnSubtitles];
  };
  assert.deepEqual(asked('5'), [5, 5, true], 'VobSub');
  for (const n of [2, 3, 4, 7]) assert.deepEqual(asked(String(n)), [n, undefined, undefined], `${n}: the player draws it`);
  assert.deepEqual(asked('off'), [null, undefined, undefined]);
  assert.deepEqual(asked(null), [undefined, undefined, undefined], 'the file\'s default one, which nobody picked');
  assert.deepEqual(asked('6'), [2000, undefined, undefined], 'the text copy, as in the player\'s menu');
  // A Cast device draws text only.
  assert.deepEqual(asked('4', []), [4, 4, true]);
  assert.deepEqual(asked('2', []), [2, undefined, undefined]);
});

/* ------------------------------ tracks on screen ------------------------------ */

test('the film\'s first answer says what plays', () => {
  const t = tracksAfter(newFollow(), answer('c', 2, 4, [4, 5]), false);
  assert.deepEqual(shown(t), [2, 4, false]);
  assert.equal(t.newFile, true);
  assert.deepEqual(fileFields(t.follow, 'carry'), { mediaId: 'c', tracksFrom: 'c', audioStreamIndex: 2, subtitleShown: 4 });
  // Tracks picked on the title page, matched in the copy.
  assert.deepEqual(shown(tracksAfter(linkedTracks(listed, '2', '3', SUBTITLE_FORMATS).follow, answer('c', 1, 5, [4, 5]), false)), [1, 5, false]);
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

test('a subtitle burned in from the first start, by the title page\'s pick', () => {
  const { follow, burn } = linkedTracks(mixed, null, '5', SUBTITLE_FORMATS);
  const t = tracksAfter(follow, answer('c', 1, 7, [2, 3]), burn);
  assert.deepEqual(shown(t), [1, 7, true]);
  assert.deepEqual(fileFields(t.follow, 'carry'), { mediaId: 'c', tracksFrom: 'c', audioStreamIndex: 1, subtitleShown: 7 });
});

/* ------------------------------ an older server ------------------------------ */

/** Its answer says nothing about tracks. English is the film's default sound; it draws nothing for this player but text. */
const older = {
  sessionId: 's', mediaId: 'm', originalLanguage: 'ja',
  audioStreams: [{ index: 1, language: 'en', default: true }, { index: 2, language: 'fr' }, { index: 3, language: 'ja' }],
  subtitles: [{ index: 4, language: 'en', default: false, forced: false }, { index: 6, language: 'fr', default: false, forced: false }],
} as any;
/** Sound, subtitle and whether it is in the picture, as the player shows them after an answer. */
const withOlder = (before: ReturnType<typeof newFollow>, prefs: object, burn = false, pi = older) => {
  const t = tracksAfter(before, pi, burn);
  const now = olderTracks(t.follow, pi, prefs);
  return { on: [now.audio, t.burned ? t.subtitle : now.subtitle, t.burned], follow: fileTracks(t.follow, t.burned ? { audio: now.audio } : now) };
};

test('an older server: the sound it plays is the one shown, though the answer doesn\'t say which', () => {
  const french = { audioLanguage: 'fr', subtitleMode: 'off' } as const;
  const first = withOlder(newFollow(), french);
  assert.deepEqual(first.on, [2, null, false], 'the preferred language, not the default track');
  assert.deepEqual(fileFields(first.follow, 'carry'), { mediaId: 'm', tracksFrom: 'm', audioStreamIndex: 2, subtitleShown: null });
  assert.deepEqual(withOlder(first.follow, french).on, [2, null, false], 'and after a skip');
  assert.equal(withOlder(newFollow(), { audioLanguage: 'original' }).on[0], 3);
  assert.equal(withOlder(newFollow(), { audioLanguage: 'nl' }).on[0], 1, 'no such track: the default one');
  assert.equal(withOlder(newFollow(), {}, false, { ...older, audioStreams: [] }).on[0], undefined);
  // Whether or not a subtitle is known already: picked on the title page, Off, or in the picture.
  assert.deepEqual(withOlder(newFollow({ from: 'm', subtitle: 4 }), french).on, [2, 4, false]);
  assert.deepEqual(withOlder(newFollow({ from: 'm', subtitle: null }), french).on, [2, null, false]);
  assert.deepEqual(withOlder(newFollow({ from: 'm', subtitle: 5 }), french, true).on, [2, 5, true]);
  // A sound track the viewer picked wins.
  assert.deepEqual(withOlder(newFollow({ from: 'm', audio: 3 }), french).on, [3, null, false]);
});

test('an older server: the viewer\'s settings choose the subtitle for the sound that plays', () => {
  // Only for a foreign language.
  const smart = { audioLanguage: 'fr', subtitleMode: 'auto', subtitleLanguage: null } as const;
  assert.deepEqual(withOlder(newFollow(), smart).on, [2, 4, false]);
  assert.deepEqual(withOlder(newFollow({ from: 'm', audio: 1 }), smart).on, [1, null, false]);
});

test('an older server: a subtitle from the title page that it doesn\'t offer leaves the choice to the settings', () => {
  const always = { subtitleMode: 'always', subtitleLanguage: 'fr' } as const;
  const first = withOlder(newFollow({ from: 'm', subtitle: 9 }), always);
  assert.deepEqual(first.on, [1, 6, false]);
  // Only at the start: later on one that is gone is off, as Off stays off.
  assert.deepEqual(withOlder(first.follow, always, false, { ...older, subtitles: older.subtitles.slice(0, 1) }).on, [1, null, false]);
  assert.deepEqual(withOlder(fileTracks(first.follow, { subtitle: null }), always).on, [1, null, false]);
});

/* ------------------------------ a subtitle picked ------------------------------ */

test('a subtitle picked needs a new stream when one goes into the picture or out of it', () => {
  const copy = tracksAfter(newFollow(), answer('c', 2, 4, [4, 5]), false).follow;
  assert.equal(subtitleRestarts(copy, false, false, null, false), null, 'the player draws both itself');
  assert.equal(subtitleRestarts(copy, true, false, null, false), 'carry');
  assert.equal(subtitleRestarts(copy, false, true, null, true), 'carry');
  assert.equal(subtitleRestarts(copy, false, false, 'carry', false), null, 'the answer keeps what was picked meanwhile');
  assert.equal(subtitleRestarts(copy, false, false, 'start', false), 'carry', 'another file has other numbers');
  // An older server doesn't say which file plays.
  assert.equal(subtitleRestarts(newFollow(), false, false, 'carry', false), null);
});

test('Off or another subtitle, picked before the stream with a burned-in one is there, counts', () => {
  const { follow } = tracksAfter(newFollow(), answer('c', 2, 4, [4, 5]), false);
  // The German picture subtitle was picked last and its stream has no answer yet.
  const asked = fileTracks(follow, { subtitle: 7 });
  for (const later of [null, 5]) {
    assert.equal(subtitleRestarts(asked, false, false, 'carry', true), 'carry');
    const t = tracksAfter(fileTracks(asked, { subtitle: later }), answer('c', 2, later, [4, 5]), false);
    assert.deepEqual(shown(t), [2, later, false]);
  }
});

test('Off or another subtitle, picked while the main file is asked for in place of a copy that failed, counts', () => {
  const copy = tracksAfter(newFollow(), answer('c', 2, 4, [4, 5]), false).follow;
  const main = fileAfter(copy, 'c', null)!;
  for (const later of [null, 5]) {
    const picked = fileTracks(main, { subtitle: later });
    // The answer on its way is for number 4 of the copy, and has the main file's numbers.
    assert.equal(subtitleRestarts(picked, false, false, 'carry', false), 'carry');
    assert.deepEqual(fileFields(picked, 'carry'), { mediaId: 'm', tracksFrom: 'c', audioStreamIndex: 2, subtitleShown: later });
  }
  // Once it plays, the player draws what is picked.
  const plays = tracksAfter(main, answer('m', 1, 3, [3, 4]), false).follow;
  assert.equal(subtitleRestarts(plays, false, false, null, false), null);
  assert.equal(subtitleRestarts(plays, false, false, 'carry', false), null, 'a skip in it');
});

test('a subtitle picked while Auto\'s step up has no answer: the main file is asked for again, with it', () => {
  const copy = fileTracks(tracksAfter(newFollow(), copyFor(true), false).follow, { subtitle: 3 });
  assert.equal(subtitleRestarts(copy, false, false, 'main', false), 'main');
  assert.equal(subtitleRestarts(copy, false, true, 'main', true), 'main', 'one goes out of the picture');
  assert.deepEqual(fileFields(copy, 'main'), { mediaId: 'm', tracksFrom: 'c', audioStreamIndex: 1, subtitleShown: 3 });
  // Into the picture: of the file that has it.
  assert.equal(subtitleRestarts(copy, true, false, 'main', false), 'carry');
});

/* ------------------------------ a subtitle downloaded or deleted ------------------------------ */

// Downloads are numbered by their place in the list, so one more or less shifts the others: every one also has a key.
const own = { index: 4 };
const dl = (index: number, key: string) => ({ index, key });
const title = (copy: object[], main: object[] = [{ index: 3 }]) => [{ id: 'm', subtitleStreams: main }, { id: 'c', subtitleStreams: copy }] as any;
/** The copy plays with this subtitle on. */
const on = (subtitle: number | null | undefined) => fileTracks(tracksAfter(newFollow(), answer('c', 2, null, []), false).follow, { subtitle });
/** The number to show after a change in the copy, or 'nothing to do'. */
const after = (subtitle: number | null, before: object[], now: object[], added?: string, burn = false) => {
  const c = subtitlesChanged(on(subtitle), burn, title(before), title(now), 'c', added);
  if (c) assert.deepEqual(fileFields(c.follow, 'carry'), { mediaId: 'c', tracksFrom: 'c', audioStreamIndex: 2, subtitleShown: c.follow.subtitle });
  return c ? c.follow.subtitle : 'nothing to do';
};

test('a downloaded subtitle is shown, whatever number it gets', () => {
  assert.equal(after(4, [own], [own, dl(2000, 'en')], 'en'), 2000);
  assert.equal(after(null, [own, dl(2000, 'fr')], [own, dl(2000, 'en'), dl(2001, 'fr')], 'en'), 2000, 'English takes the number French had');
  assert.equal(after(2000, [own, dl(2000, 'fr')], [own, dl(2000, 'en'), dl(2001, 'fr')], 'en'), 2000, 'French was on');
  assert.equal(after(2000, [own, dl(2000, 'en-11')], [own, dl(2000, 'en-10'), dl(2001, 'en-11')], 'en-10'), 2000, 'a second one in the same language');
  assert.equal(after(2000, [own, dl(2000, 'en-11')], [own, dl(2000, 'en-11'), dl(2001, 'en-12')], 'en-12'), 2001);
  assert.equal(after(4, [own, dl(2000, 'en')], [own, dl(2000, 'en')], 'en'), 2000, 'downloaded again');
});

test('only the server knows which one is new when there are several', () => {
  const now = [own, dl(2000, 'nl'), dl(2001, 'it'), dl(2002, 'fr')];
  assert.equal(after(2000, [own, dl(2000, 'fr')], now, 'it'), 2001, 'somebody else downloaded Dutch meanwhile');
  assert.equal(after(2000, [own, dl(2000, 'fr')], now), 2002, 'nobody says: what was on stays on');
  assert.equal(after(null, [own], [own, dl(2000, 'ocr')]), 2000, 'a single one can only be the new one');
});

test('a deleted subtitle goes off when it was the one shown; the others keep being shown', () => {
  const both = [own, dl(2000, 'en'), dl(2001, 'fr')];
  assert.equal(after(2001, both, [own, dl(2000, 'fr')]), 2000, 'the one before it was deleted');
  assert.equal(after(2000, both, [own, dl(2000, 'fr')]), null, 'the next one has its number now');
  assert.equal(after(2000, both, [own, dl(2000, 'en')]), 2000);
  assert.equal(after(4, both, [own, dl(2000, 'fr')]), 4);
  assert.equal(after(null, both, [own, dl(2000, 'fr')]), null);
});

test('a burned-in subtitle stays in the picture', () => {
  const change = (subtitle: number, before: object[], now: object[], added?: string) => {
    const c = subtitlesChanged(on(subtitle), true, title(before), title(now), 'c', added)!;
    return [c.follow.subtitle, c.burn];
  };
  assert.deepEqual(change(4, [own], [own, dl(2000, 'en')], 'en'), [4, true]);
  assert.deepEqual(change(3001, [own, dl(3000, 'a'), dl(3001, 'b')], [own, dl(3000, 'b')]), [3000, true]);
  assert.deepEqual(change(3000, [own, dl(3000, 'a'), dl(3001, 'b')], [own, dl(3000, 'b')]), [null, false]);
});

test('a change in a file that no longer plays leaves the one that does alone', () => {
  const before = title([own], [{ index: 3 }, dl(2000, 'nl')]);
  assert.equal(subtitlesChanged(on(4), false, before, title([own], [{ index: 3 }, dl(2000, 'it'), dl(2001, 'nl')]), 'm', 'it'), null);
  assert.equal(subtitlesChanged(on(4), false, before, title([own], [{ index: 3 }, dl(2000, 'it'), dl(2001, 'nl')]), undefined, 'it'), null, 'no file named: the main one');
  assert.equal(subtitlesChanged(on(4), false, before, before.slice(0, 1), 'c'), null, 'the file is gone');
  assert.equal(subtitlesChanged(on(4), false, before, before, 'c'), null, 'nothing changed');
});

test('a download before the server has said which file plays goes with the main one', () => {
  const c = subtitlesChanged(newFollow(), false, title([own]), title([own], [{ index: 3 }, dl(2000, 'en')]), undefined, 'en')!;
  assert.deepEqual(fileFields(c.follow, 'start'), { tracksFrom: 'm', subtitleShown: 2000 });
});

test('until the answer the player lists the old numbers: they are translated', () => {
  const before = [own, dl(2000, 'en'), dl(2001, 'fr')];
  const less = subtitlesChanged(on(null), false, title(before), title([own, dl(2000, 'fr')]), 'c')!;
  assert.deepEqual([4, 2000, 2001, 9].map(less.numberNow), [4, null, 2000, null]);
  assert.equal(less.added, null);
  const again = subtitlesChanged(on(null), false, title(before), title(before), 'c', 'en')!;
  assert.deepEqual([4, 2000, 2001].map(again.numberNow), [4, 2000, 2001]);
  assert.equal(again.added, 2000, 'downloaded again: another text');
});

test('an older server sends no keys: the numbers are all there is', () => {
  assert.equal(after(4, [own], [own, { index: 2000 }]), 2000);
  assert.equal(after(2000, [own, { index: 2000 }], [own]), null);
  assert.equal(after(4, [own, { index: 2000 }], [own]), 4);
});

/* ------------------------------ a seek on a Cast device ------------------------------ */

test('a repackaged stream has the film from where it was asked for to what is made', async () => {
  const pi = (method: string, streamStartMs?: number) => ({ method, isHls: method !== 'direct', streamStartMs }) as any;
  const parts = (n: number, end = '') => async () => `#EXTM3U\n#EXT-X-TARGETDURATION:4\n${'#EXTINF:4.000000,\nseg.ts?token=x\n'.repeat(n)}${end}`;
  const never = async () => assert.fail('no need to ask');
  const remux = pi('remux', 300_000);
  assert.equal(await streamHas(remux, 290_000, never), false, 'before its beginning');
  assert.equal(await streamHas(remux, 310_000, parts(5)), true);
  assert.equal(await streamHas(remux, 330_000, parts(5)), false, 'not made yet');
  assert.equal(await streamHas(remux, 330_000, parts(5, '#EXT-X-ENDLIST\n')), true, 'the film ends there');
  assert.equal(await streamHas(remux, 310_000, async () => '{"error":"session_ended"}'), false);
  assert.equal(await streamHas(remux, 310_000, () => Promise.reject(new Error('no network'))), false);
  for (const whole of [pi('direct'), pi('transcode', 0)]) assert.equal(await streamHas(whole, 330_000, never), true);
});

test('a playlist that never comes counts as a place the stream doesn\'t have, and its request is ended', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let asked!: AbortSignal;
  // As fetch does: it settles on the abort only.
  const hangs = (signal: AbortSignal) => new Promise<string>((_, reject) => { asked = signal; signal.addEventListener('abort', () => reject(new Error('aborted'))); });
  const has = streamHas({ method: 'remux', isHls: true, streamStartMs: 300_000 }, 310_000, hangs);
  t.mock.timers.tick(3000);
  assert.equal(asked.aborted, false, 'a slow server is waited for');
  t.mock.timers.tick(2000);
  assert.equal(asked.aborted, true);
  assert.equal(await has, false);
});

/* ------------------------------ Auto goes up to the main file ------------------------------ */

const copyFor = (speedOnly: boolean) => ({ ...answer('c', 1, 4, [3, 4]), mainFile: { mediaId: 'm', bitrate: 60_000, speedOnly } });

test('Auto may go up to the main file when only the speed was against it, unless a version was picked or a copy failed', () => {
  const pi = copyFor(true);
  const follow = tracksAfter(newFollow(), pi, false).follow;
  assert.equal(mainAbove(follow, pi), 60_000);
  assert.equal(mainAbove(follow, copyFor(false)), null);
  assert.equal(mainAbove(follow, { ...pi, mainFile: undefined }), null, 'an older server');
  assert.equal(mainAbove({ ...follow, picked: 'c' }, pi), null);
  assert.equal(mainAbove({ ...follow, stay: 'm' }, pi), null);
  assert.equal(mainAbove(follow, null), null);
});

test('only that step names the main file; every other one carries on with the file that plays', () => {
  assert.deepEqual((['step', 'original', 'main'] as const).map(stepKind), ['carry', 'carry', 'main']);
});

test('a subtitle picked while the main file is on its way is asked for with it, and is the one shown', () => {
  let follow = tracksAfter(newFollow(), copyFor(true), false).follow;
  assert.deepEqual(fileFields(follow, stepKind('main')), { mediaId: 'm', tracksFrom: 'c', audioStreamIndex: 1, subtitleShown: 4 });
  follow = fileTracks(follow, { subtitle: 3 });
  // The first answer would be the subtitle that was on before: it is not used, and the main file is asked for again.
  assert.deepEqual(fileFields(follow, stepKind('main')), { mediaId: 'm', tracksFrom: 'c', audioStreamIndex: 1, subtitleShown: 3 });
  assert.deepEqual(shown(tracksAfter(follow, answer('m', 2, 7, [6, 7]), false)), [2, 7, false]);
});

test('the main file has no subtitle like the one that is on: the settings chose instead', () => {
  const track = (index: number, language: string | null, forced = false) => ({ index, language, title: null, default: false, forced, url: '' });
  const listed = [track(3, 'fre'), track(4, 'eng'), track(5, 'eng', true), track(6, null)];
  const main = (subtitleIndex: number | null | undefined) => ({ subtitleIndex, subtitles: [track(7, 'en'), track(8, 'fr'), track(9, 'und')] });
  assert.equal(subtitleLost(4, listed, main(7)), false, 'eng is en');
  assert.equal(subtitleLost(3, listed, main(7)), true, 'English instead of French');
  assert.equal(subtitleLost(3, listed, main(null)), true, 'none instead of French');
  assert.equal(subtitleLost(5, listed, main(7)), true, 'a full one instead of the forced one');
  assert.equal(subtitleLost(6, listed, main(9)), false, 'neither says its language');
  assert.equal(subtitleLost(null, listed, main(null)), false, 'off is off');
  assert.equal(subtitleLost(4, listed, main(undefined)), false, 'an older server');
});

test('the main file fails after Auto went up to it: back to the copy, which played', () => {
  const up = tracksAfter(tracksAfter(newFollow(), copyFor(true), false).follow, answer('m', 2, 7, [6, 7]), false).follow;
  // Sound and subtitle by the numbers of the main file, where they were last read.
  assert.deepEqual(fileFields(fileAfter(up, 'm', 'c')!, 'carry'), { mediaId: 'c', tracksFrom: 'm', audioStreamIndex: 2, subtitleShown: 7 });
  assert.deepEqual(fileFields(fileAfter(up, 'm', null)!, 'carry'), { mediaId: 'm', tracksFrom: 'm', audioStreamIndex: 2, subtitleShown: 7, forceTranscode: true });
  // The copy itself failed.
  const copy = tracksAfter(newFollow(), copyFor(true), false).follow;
  assert.equal(fileFields(fileAfter(copy, 'c', 'c')!, 'carry').mediaId, 'm');
  // The main file didn't even start.
  assert.equal(fileFields(fileAfter(copy, 'm', 'c')!, 'carry').mediaId, 'c');
});

test('a sound or subtitle picked before the copy is back is a number of the main file, which the menu still lists', () => {
  const up = tracksAfter(tracksAfter(newFollow(), copyFor(true), false).follow, answer('m', 1, 6, [6, 7]), false).follow;
  const back = fileAfter(up, 'm', 'c')!;
  assert.deepEqual(fileFields(fileTracks(back, { audio: 2 }), 'carry'), { mediaId: 'c', tracksFrom: 'm', audioStreamIndex: 2, subtitleShown: 6 });
  for (const subtitle of [7, null]) {
    const picked = fileTracks(back, { subtitle });
    assert.equal(subtitleRestarts(picked, false, false, 'carry', false), 'carry');
    assert.deepEqual(fileFields(picked, 'carry'), { mediaId: 'c', tracksFrom: 'm', audioStreamIndex: 1, subtitleShown: subtitle });
  }
  // The copy plays again: its numbers from here on, and the main file isn't tried again.
  const again = tracksAfter(back, copyFor(true), false).follow;
  assert.deepEqual(fileFields(fileTracks(again, { audio: 2 }), 'carry'), { mediaId: 'c', tracksFrom: 'c', audioStreamIndex: 2, subtitleShown: 4 });
  assert.equal(mainAbove(again, copyFor(true)), null);
  assert.deepEqual(fileFields(fileAfter(again, 'c', null)!, 'carry'), { mediaId: 'c', tracksFrom: 'c', audioStreamIndex: 1, subtitleShown: 4, forceTranscode: true }, 'the main file has failed already');
});

test('Auto\'s own step up is refused: the copy goes on instead of a message, and only stream_failed is the main file\'s fault', () => {
  const step = (code: string | null, mainShown = false) => afterRefusal(code, { kind: 'main', copy: 'c', shown: mainShown, left: true });
  for (const code of ['rate_limited', 'transcoder_busy', 'forbidden', 'not_found', 'network', null]) assert.equal(step(code), 'copy', String(code));
  // `fileAfter` says the copy then, for the rest of the film.
  assert.deepEqual([step('stream_failed'), step('stream_failed', true)], ['file', 'file']);
  // The copy asked for again after that, or anything the viewer asked for.
  for (const kind of ['carry', 'start'] as const) {
    assert.equal(afterRefusal('network', { kind, copy: 'c', shown: true, left: true }), 'error');
    assert.equal(afterRefusal('stream_failed', { kind, copy: null, shown: true, left: false }), 'error');
    assert.equal(afterRefusal('stream_failed', { kind, copy: null, shown: false, left: false }), 'file');
    assert.equal(afterRefusal('stream_failed', { kind, copy: null, shown: true, left: true }), 'file', 'the copy that played is gone, the main file isn\'t');
  }
});

test('the main file refused: only when the server had begun with it is the copy\'s stream gone', () => {
  assert.deepEqual(['stream_failed', 'rate_limited', 'transcoder_busy', 'forbidden', null].map(copyCutOff), [true, false, false, false, false]);
});
