// Who makes room for a film that is starting, or whose player runs short (services/room.ts): the rule, the 20 s of a minute,
// and who is told what. With films made up here; the real jobs: room-jobs.test.ts.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Gives, Past, RoomMember, RoomView } from '../src/services/room.ts';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { conversionTest } = await import('../src/services/pauseControl.ts');
const { RoomBudget, joinRoom, lookAtRoom, planRoom, roomTried, runningShort } = await import('../src/services/room.ts');
const { filmTiming } = await import('../src/services/transcoder.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { sleep, until } = await import('./film-fake.ts');

type View = RoomView & Past;
/** A film in the middle, on this server, that has 12 s ahead of its player: it neither asks nor gives. */
const v = (id: string, o: Partial<View> = {}): View => ({
  id, film: { id }, machine: 'local', viewer: `viewer of ${id}`, leadMs: 12_000, handMs: null, sinceStartMs: 600_000, short: false,
  waitedOn: false, waitingMs: 0, spare: false, held: [], stillSince: null, canPause: true, hadEnough: false, shortLately: false, served: false, letGoMs: Infinity, ...o,
});
/** One that has just been started. */
const starting = (id: string, o: Partial<View> = {}) => v(id, { leadMs: 0, sinceStartMs: 1000, waitedOn: true, waitingMs: 1000, ...o });
const held = (all: View[], left: (viewer: string) => number = () => 20_000) => [...planRoom(all, left).hold.keys()];
const asks = (all: View[]) => [...planRoom(all, () => 20_000).asking];

/* ---------------------------------- the rule ---------------------------------- */

test('a film that starts holds the one with 20 s ahead of its player: not one with 12 s, not one elsewhere, not one that is waited for', () => {
  const all = [
    starting('new'), v('far', { leadMs: 20_000 }), v('near'), v('elsewhere', { leadMs: 20_000, machine: 'worker' }),
    v('waited for', { leadMs: 20_000, waitedOn: true, waitingMs: 100 }), v('unable', { leadMs: 20_000, canPause: false }),
  ];
  assert.deepEqual(held(all), ['far']);
  assert.deepEqual(asks(all), ['new']);
  assert.deepEqual(held(all.slice(1)), [], 'nobody asks');
  // On a worker the same.
  assert.deepEqual(held([starting('new', { machine: 'worker' }), ...all.slice(1)]), ['elsewhere']);
});

test('ahead: it gives way from 16 s on, down to 8 s, though the other one still asks', () => {
  const at = (leadMs: number, was: Gives[] = []) => held([starting('new'), v('far', { leadMs, held: was })]).length > 0;
  assert.deepEqual([15_999, 16_000].map((ms) => at(ms)), [false, true]);
  assert.deepEqual([16_000, 8001, 8000].map((ms) => at(ms, ['lead'])), [true, true, false]);
  assert.equal(held([starting('new'), v('far', { leadMs: 12_000, held: ['lead'], waitedOn: true, waitingMs: 1 })]).length, 0, 'as soon as a player waits for it');
});

test('film in hand: it gives way from 30 s on, down to 16 s, also while its player waits for a part', () => {
  const at = (handMs: number | null, was: Gives[] = []) => held([starting('new'), v('other', { leadMs: 4000, handMs, waitedOn: true, waitingMs: 5000, held: was })]).length > 0;
  assert.deepEqual([31_000, 30_000, 29_999, null].map((ms) => at(ms)), [true, true, false, false]);
  assert.deepEqual([17_000, 16_001, 16_000, 15_000, null].map((ms) => at(ms, ['hand'])), [true, true, false, false, false]);
});

test('each reason has its own end: one held for what is ahead goes on when its player waits, whatever it has in hand, short of 30 s', () => {
  const at = (o: Partial<View>) => planRoom([starting('new'), v('other', o)], () => 20_000).hold.get('other')?.why;
  assert.deepEqual(at({ leadMs: 20_000, handMs: 40_000 }), ['lead', 'hand']);
  assert.deepEqual(at({ leadMs: 20_000, handMs: 20_000 }), ['lead']);
  assert.deepEqual(at({ leadMs: 4000, handMs: 20_000, held: ['lead'] }), undefined);
  assert.deepEqual(at({ leadMs: 12_000, handMs: 20_000, held: ['lead'], waitedOn: true }), undefined);
  assert.deepEqual(at({ leadMs: 12_000, handMs: 20_000, held: ['lead', 'hand'], waitedOn: true }), ['hand']);
  assert.deepEqual(at({ leadMs: 12_000, handMs: 20_000, held: ['hand'] }), ['hand']);
});

test('a film asks in its first 20 s with less than 8 s ahead of its player, and whenever that runs short', () => {
  const asking = (o: Partial<View>) => asks([v('it', o)]).length > 0;
  assert.deepEqual([0, 7999, 8000].map((leadMs) => asking({ leadMs, sinceStartMs: 5000 })), [true, true, false]);
  assert.deepEqual([19_999, 20_000].map((sinceStartMs) => asking({ leadMs: 0, sinceStartMs })), [true, false]);
  assert.equal(asking({ leadMs: 0, short: true }), true);
  // Without anybody waiting for it, too: the player has yet to ask.
  assert.equal(asking({ leadMs: 0, sinceStartMs: 1000, waitedOn: false }), true);
});

test('once it has had 8 s ahead since its start a film asks again only with less than 4 s, or when it runs short', () => {
  const asking = (o: Partial<View>) => asks([v('it', { sinceStartMs: 5000, hadEnough: true, ...o })]).length > 0;
  assert.deepEqual([7999, 4000, 3999].map((leadMs) => asking({ leadMs })), [false, false, true]);
  assert.equal(asking({ leadMs: 3999, sinceStartMs: 20_000 }), false);
  assert.equal(asking({ leadMs: 7000, sinceStartMs: 60_000, short: true }), true);
});

test('running short goes on for a moment: whoever has just got a part asks for the next one', () => {
  assert.deepEqual([true, false].map((shortLately) => asks([v('it', { leadMs: 4000, shortLately })]).length), [1, 0]);
});

test('a film that has just been let go is left alone for 2 s, except for one that nobody has been held for since its start', () => {
  const at = (letGoMs: number, served: boolean) => held([starting('new', { served }), v('far', { leadMs: 20_000, letGoMs })]).length > 0;
  assert.deepEqual([0, 1999, 2000].map((ms) => at(ms, true)), [false, false, true]);
  assert.equal(at(0, false), true);
});

test('running short: a player waits for a part, and is known to have less than 10 s in hand', () => {
  assert.deepEqual([0, 9999, 10_000, null].map((ms) => runningShort(true, ms)), [true, true, false, false]);
  assert.equal(runningShort(false, 0), false);
});

test('a film that could give way doesn\'t ask, not even in its first 20 s, and whether or not it can be paused', () => {
  assert.deepEqual(asks([starting('it', { handMs: 31_000 }), starting('one that is held', { handMs: 17_000, held: ['hand'] }), starting('fixed', { handMs: 31_000, canPause: false })]), []);
  assert.deepEqual(asks([starting('it', { handMs: 29_000 })]), ['it']);
});

test('one that nobody watches is held at once, and asks for nothing', () => {
  const all = [starting('new'), v('prepared', { leadMs: 0, sinceStartMs: 1000, spare: true })];
  assert.deepEqual(held(all), ['prepared']);
  assert.deepEqual(asks(all), ['new']);
  assert.deepEqual(held([all[1]]), []);
});

test('a quality that the player has left makes room for another film, but not while somebody waits for a part of it', () => {
  const at = (o: Partial<View>) => planRoom([starting('new'), v('left', { leadMs: 0, spare: true, ...o })], () => 20_000).hold.get('left')?.why;
  assert.deepEqual(at({}), ['spare']);
  assert.equal(at({ waitedOn: true, waitingMs: 100 }), undefined);
  assert.equal(at({ waitedOn: true, waitingMs: 100, held: ['spare'] }), undefined, 'as soon as somebody does');
  assert.deepEqual(at({ waitedOn: true, waitingMs: 100, handMs: 40_000 }), ['hand'], 'like any other');
});

test('the qualities of one film never make room for each other, whatever they could give: a film alone is never held', () => {
  const film = {};
  const one = starting('one', { film });
  for (const o of [{ leadMs: 40_000 }, { leadMs: 40_000, spare: true }, { spare: true, waitedOn: true, waitingMs: 100 }, { spare: true, waitedOn: true, handMs: 20_000, held: ['hand'] }] as Partial<View>[]) {
    assert.deepEqual(held([one, v('other', { film, ...o })]), [], JSON.stringify(o));
  }
  assert.deepEqual(held([one, v('other', { film, leadMs: 40_000 }), v('another film', { leadMs: 40_000 })]), ['another film']);
});

test('four films started together hold nobody', () => {
  const all = ['a', 'b', 'c', 'd'].map((id) => starting(id));
  assert.deepEqual(held(all), []);
  assert.equal(asks(all).length, 4);
});

test('whoever waits for a film for 20 s gets it, whatever it has in hand and whoever asks', () => {
  const at = (waitingMs: number) => held([starting('new'), v('other', { handMs: 60_000, held: ['hand'], waitedOn: true, waitingMs })]).length > 0;
  assert.deepEqual([19_999, 20_000, 25_000].map(at), [true, false, false]);
});

test('nobody is held for a viewer whose 20 s are used up; for the next one they are', () => {
  const all = [starting('new'), starting('newer'), v('far', { leadMs: 20_000 })];
  assert.deepEqual(held(all, () => 0), []);
  const hold = planRoom(all, (viewer) => (viewer === 'viewer of newer' ? 1 : 0)).hold;
  assert.deepEqual(hold.get('far')?.for.map((a) => a.id), ['newer']);
});

/* ------------------------------ 20 s of any minute ------------------------------ */

test('20 s for each viewer in any minute, as it goes by', () => {
  const b = new RoomBudget();
  assert.equal(b.left('a', 0), 20_000);
  b.spend('a', 5000, 5000); // 0 to 5
  b.spend('a', 5000, 30_000); // 25 to 30
  assert.equal(b.left('a', 30_000), 10_000);
  assert.equal(b.left('b', 30_000), 20_000);
  for (let at = 40_500; at <= 50_000; at += 500) b.spend('a', 500, at); // 40 to 50
  assert.equal(b.left('a', 50_000), 0);
  assert.equal(b.left('a', 60_000), 0);
  // Second by second they come back, as they were used.
  assert.deepEqual([62_000, 65_000, 85_000, 88_000, 90_000, 105_000, 110_000].map((at) => b.left('a', at)), [2000, 5000, 5000, 8000, 10_000, 15_000, 20_000]);
  b.spend('a', 30_000, 200_000);
  assert.equal(b.left('a', 200_000), 0, 'never below nothing');
});

/* --------------------------------- all of them --------------------------------- */

const realNow = filmTiming.now;
let clock = 1_000_000;
const leaving: (() => void)[] = [];
afterEach(() => {
  for (const leave of leaving.splice(0)) leave();
  filmTiming.now = realNow;
  conversionTest.room = true;
  // Nobody has used up anything when the next one begins.
  clock += 600_000;
});

/** A film that takes part, as its job would. What it is told is kept; it may be changed at any time. */
function film(id: string, o: Partial<RoomView> = {}) {
  const { hadEnough: _h, shortLately: _s, served: _v, letGoMs: _l, sinceStartMs, ...view } = v(id, o);
  // `obeys`: its converter stands still as soon as it is told to. Otherwise the test says when it does.
  const f = { view: view as Omit<RoomView, 'sinceStartMs'>, startedAt: clock - sinceStartMs, gone: false, obeys: true, told: [] as string[], leave: () => {} };
  const member: RoomMember = {
    view: () => (f.gone ? null : { ...f.view, sinceStartMs: clock - f.startedAt }),
    hold: (why) => {
      f.told.push(why.join('+') || 'on');
      f.view.held = why;
      f.view.stillSince = why.length && f.obeys ? clock : null;
    },
  };
  filmTiming.now = () => clock;
  f.leave = joinRoom(member);
  leaving.push(f.leave);
  return f;
}
const newFilm = (id: string, o: Partial<RoomView> = {}) => film(id, { leadMs: 0, sinceStartMs: 0, waitedOn: true, waitingMs: 0, ...o });
/** Time goes by, looked at every half a second. */
const pass = (seconds: number) => {
  for (let i = 0; i < seconds * 2; i++) {
    clock += 500;
    lookAtRoom();
  }
};
const lines = (word: string) => recentLogLines().filter((l) => l.includes('Room: ') && l.includes(word)).map((l) => l.slice(l.indexOf('Room: ')));

test('a film is told once that it is held, and once that it goes on; each is said once, with both names and why', () => {
  const far = film('told-far', { leadMs: 20_000 });
  const near = film('told-near');
  const it = newFilm('told-new', { sinceStartMs: 1000 });
  lookAtRoom();
  pass(3);
  assert.deepEqual([far.told, near.told, it.told], [['lead'], [], []]);
  it.view.leadMs = 8000;
  pass(3);
  assert.deepEqual(far.told, ['lead', 'on']);
  assert.deepEqual(lines('told-'), [
    'Room: told-new asks for it (1 s after a start, 0 s ahead, unknown in hand, a player waits for it)',
    'Room: told-far is held for told-new (20 s ahead, unknown in hand)',
    'Room: told-far is let go, held for told-new until now (nobody needs room any more)',
  ]);
});

test('why somebody is let go: another quality of his own film that asks is not what he was held for', async () => {
  const own = {};
  const far = film('own-far', { film: own, leadMs: 300_000 });
  newFilm('own-other', { film: own });
  const it = newFilm('own-new');
  lookAtRoom();
  it.leave();
  await sleep(0);
  assert.deepEqual(far.told, ['lead', 'on']);
  assert.match(lines('own-far is let go')[0], /nobody needs room any more/);
});

test('without a look from anybody else a start is noticed at once, and the rest within half a second', async () => {
  const far = film('self-far', { leadMs: 20_000 });
  const it = newFilm('self-new');
  await sleep(0);
  assert.deepEqual(far.told, ['lead']);
  it.view.leadMs = 8000;
  await until('it goes on', () => far.told.length === 2);
});

test('around 8 s ahead of its player a film doesn\'t have the others held and let go again and again', () => {
  const far = film('edge-far', { leadMs: 300_000 });
  const it = newFilm('edge-new');
  lookAtRoom();
  for (const leadMs of [7000, 8000, 7000, 8000, 4000, 9000, 5000]) {
    it.view.leadMs = leadMs;
    pass(0.5);
  }
  assert.deepEqual([far.told, lines('edge-new asks').length], [['lead', 'on'], 1]);
  it.view.leadMs = 3000;
  pass(0.5);
  assert.deepEqual(far.told, ['lead', 'on', 'lead'], 'below 4 s');
  // And then up to 8 s again.
  it.view.leadMs = 7000;
  pass(0.5);
  assert.equal(far.told.length, 3);
  it.view.leadMs = 8000;
  lookAtRoom();
  assert.deepEqual(far.told, ['lead', 'on', 'lead', 'on'], 'at once');
  // A skip to a place where 5 s are finished is a new start.
  it.view.leadMs = 5000;
  pass(0.5);
  assert.equal(far.told.length, 4);
  it.startedAt = clock;
  lookAtRoom();
  assert.equal(far.told.at(-1), 'lead');
});

test('whoever has been let go is not held again for 2 s; for a film that starts meanwhile he is', async () => {
  const far = film('rest-far', { leadMs: 300_000 });
  const it = newFilm('rest-new');
  lookAtRoom();
  pass(1);
  it.view.leadMs = 8000;
  pass(0.5);
  it.view.leadMs = 0;
  pass(1.5);
  assert.deepEqual(far.told, ['lead', 'on']);
  pass(0.5);
  assert.deepEqual(far.told, ['lead', 'on', 'lead']);
  it.view.leadMs = 8000;
  lookAtRoom();
  it.view.leadMs = 0;
  lookAtRoom();
  assert.equal(far.told.length, 4);
  // (Its start was noted before the others were let go.)
  const other = newFilm('rest-newer', { sinceStartMs: 1500 });
  lookAtRoom();
  assert.equal(far.told.length, 5);
  // (He is held now, so it is no matter any more who asks.)
  other.leave();
  pass(1);
  assert.equal(far.told.length, 5);
});

test('a fast converter that is let go, and is far ahead again within a second, stays at work for 2 s', () => {
  const far = film('cycle-far', { leadMs: 16_000 });
  newFilm('cycle-new');
  lookAtRoom();
  far.view.leadMs = 8000;
  pass(0.5);
  far.view.leadMs = 20_000;
  pass(1.5);
  assert.deepEqual(far.told, ['lead', 'on']);
  pass(0.5);
  assert.deepEqual(far.told, ['lead', 'on', 'lead']);
});

test('a player that runs short waits for one part after the other: the others stay held in between', () => {
  const far = film('drip-far', { leadMs: 300_000 });
  const it = film('drip-it', { leadMs: 0, short: true, waitedOn: true });
  lookAtRoom();
  for (let part = 0; part < 4; part++) {
    pass(1.5);
    Object.assign(it.view, { short: false, waitedOn: false, leadMs: 4000 });
    pass(1);
    Object.assign(it.view, { short: true, waitedOn: true, leadMs: 0 });
  }
  lookAtRoom();
  assert.deepEqual([far.told, lines('drip-it asks').length], [['lead'], 1]);
  Object.assign(it.view, { short: false, waitedOn: false, leadMs: 4000 });
  pass(1.5);
  assert.deepEqual(far.told, ['lead']);
  pass(1);
  assert.deepEqual(far.told, ['lead', 'on'], '2 s later it has no need any more');
  // With 8 s ahead that is so at once, and stays so.
  it.view.short = true;
  pass(1);
  assert.deepEqual(far.told, ['lead', 'on'], 'it has just been let go');
  pass(1);
  assert.equal(far.told.length, 3);
  Object.assign(it.view, { short: false, leadMs: 8000 });
  lookAtRoom();
  assert.equal(far.told.length, 4);
  it.view.leadMs = 4000;
  pass(3);
  assert.equal(far.told.length, 4);
});

test('whoever is held goes on at once when the one that asked is gone, or has nothing more to convert', async () => {
  const far = film('gone-far', { leadMs: 20_000 });
  const first = newFilm('gone-1');
  lookAtRoom();
  first.leave();
  await sleep(0);
  assert.deepEqual(far.told, ['lead', 'on']);
  first.leave();
  const second = newFilm('gone-2');
  lookAtRoom();
  second.gone = true;
  lookAtRoom();
  assert.deepEqual(far.told, ['lead', 'on', 'lead', 'on']);
  // The held one itself: told so while it has anything to be told, and not counted as held after that.
  const third = newFilm('gone-3');
  lookAtRoom();
  far.gone = true;
  pass(1);
  assert.deepEqual(far.told.slice(4), ['lead', 'on']);
  assert.equal(roomTried('gone-3', clock), true);
  assert.equal(third.told.length, 0);
});

test('one film ends and another begins in one go, or all of them end: the others are told nothing in between', async () => {
  const far = film('turn-far', { leadMs: 300_000 });
  const first = newFilm('turn-1');
  lookAtRoom();
  first.leave();
  const second = newFilm('turn-2');
  await sleep(0);
  assert.deepEqual(far.told, ['lead']);
  second.leave();
  far.leave();
  await sleep(0);
  assert.deepEqual(far.told, ['lead']);
});

test('after 20 s nobody is held for that viewer until the minute is over; what was used comes back as it went', async () => {
  const far = film('min-far', { leadMs: 300_000 });
  const it = newFilm('min-new', { viewer: 'somebody', short: true });
  lookAtRoom();
  pass(19.5);
  assert.deepEqual(far.told, ['lead']);
  assert.equal(roomTried('min-new', clock), false);
  pass(0.5);
  assert.deepEqual(far.told, ['lead', 'on']);
  assert.equal(roomTried('min-new', clock), true);
  assert.match(lines('min-far is let go')[0], /the 20 s of this minute are used up/);
  // Another film of the same viewer doesn't have its own.
  newFilm('min-second', { viewer: 'somebody' });
  pass(39.5);
  assert.deepEqual(far.told, ['lead', 'on']);
  // Somebody else does.
  const other = newFilm('min-else', { viewer: 'somebody else' });
  lookAtRoom();
  assert.deepEqual(far.told, ['lead', 'on', 'lead']);
  other.leave();
  await sleep(0);
  assert.deepEqual(far.told, ['lead', 'on', 'lead', 'on']);
  pass(2);
  assert.equal(far.told.at(-1), 'lead', 'a minute after the first of the 20 s');
  assert.ok(it.told.length === 0);
});

test('the time counts once, however many films are held for a viewer or ask for him, and only while one is', () => {
  const it = newFilm('once-1', { viewer: 'he', short: true });
  newFilm('once-2', { viewer: 'he', short: true });
  pass(30);
  const far = ['once-a', 'once-b', 'once-c'].map((id) => film(id, { leadMs: 300_000 }));
  lookAtRoom();
  pass(19.5);
  assert.deepEqual(far.map((f) => f.told), [['lead'], ['lead'], ['lead']]);
  pass(0.5);
  assert.deepEqual(far.map((f) => f.told), [['lead', 'on'], ['lead', 'on'], ['lead', 'on']]);
  assert.equal(it.told.length, 0);
});

test('the 20 s are used up only while the converter of a film that is held really stands still', () => {
  const far = film('deaf-far', { leadMs: 300_000 });
  far.obeys = false;
  newFilm('deaf-new', { short: true });
  lookAtRoom();
  pass(30);
  assert.deepEqual([far.told, roomTried('deaf-new', clock)], [['lead'], true], 'it has no room yet');
  // The answer to the key comes between two looks.
  clock += 300;
  far.view.stillSince = clock;
  assert.equal(roomTried('deaf-new', clock), false);
  clock += 200;
  lookAtRoom();
  pass(19.5);
  assert.deepEqual([far.told, roomTried('deaf-new', clock)], [['lead'], false]);
  clock += 300;
  lookAtRoom();
  assert.deepEqual([far.told, roomTried('deaf-new', clock)], [['lead', 'on'], true], '20 s after it');
});

test('a film that stood still before, because it was far ahead: only the time from its hold on is used up', () => {
  const far = film('before-far', { leadMs: 300_000, stillSince: clock - 60_000 });
  far.obeys = false;
  newFilm('before-new', { short: true });
  lookAtRoom();
  far.view.stillSince = clock - 60_000;
  pass(19.5);
  assert.deepEqual([far.told, roomTried('before-new', clock)], [['lead'], false]);
  pass(0.5);
  assert.deepEqual(far.told, ['lead', 'on']);
});

test('of several films that are held one that stands still is enough', () => {
  const [deaf, far] = ['some-deaf', 'some-far'].map((id) => film(id, { leadMs: 300_000 }));
  deaf.obeys = false;
  newFilm('some-new', { short: true });
  lookAtRoom();
  assert.equal(roomTried('some-new', clock), false);
  pass(19.5);
  assert.deepEqual([deaf.told, far.told], [['lead'], ['lead']]);
  pass(0.5);
  assert.deepEqual([deaf.told, far.told], [['lead', 'on'], ['lead', 'on']]);
});

test('one film that has trouble keeps nobody else held, and nobody else from being held; it is said once', () => {
  const trouble = newFilm('bad-view');
  Object.defineProperty(trouble, 'view', { get: () => { throw new Error('no such view'); } });
  const stubborn = film('bad-hold', { leadMs: 20_000 });
  Object.defineProperty(stubborn.told, 'push', { value: () => { throw new Error('no such hold'); } });
  const far = film('bad-far', { leadMs: 20_000 });
  const it = newFilm('bad-new');
  pass(2);
  it.leave();
  pass(2);
  assert.deepEqual(far.told, ['lead', 'on']);
  const said = recentLogLines().filter((l) => /something is wrong with a conversion/.test(l));
  assert.deepEqual(said.map((l) => /\((.*)\)/.exec(l)![1]).sort(), ['no such hold', 'no such view']);
});

test('switched off for a test, nobody is held; that a film asks is still known', () => {
  conversionTest.room = false;
  const far = film('off-far', { leadMs: 20_000 });
  newFilm('off-new');
  pass(2);
  assert.deepEqual(far.told, []);
  assert.equal(roomTried('off-new', clock), true);
  conversionTest.room = true;
  lookAtRoom();
  assert.equal(roomTried('off-new', clock), false);
});

test('nothing left to try: no other film there, none with enough, none that can be paused, or the 20 s are used up', () => {
  const it = newFilm('try-new', { sinceStartMs: 600_000, short: true });
  assert.equal(roomTried('try-new', clock), true, 'alone');
  const beside = film('try-near');
  assert.equal(roomTried('try-new', clock), true, 'beside one with 12 s ahead');
  beside.view.leadMs = 20_000;
  beside.view.canPause = false;
  assert.equal(roomTried('try-new', clock), true, 'none can be paused');
  beside.view.canPause = true;
  assert.equal(roomTried('try-new', clock), true, 'it isn\'t held yet');
  lookAtRoom();
  assert.equal(roomTried('try-new', clock), false, 'it is held');
  assert.equal(roomTried('try-near', clock), false, 'it doesn\'t ask itself');
  assert.equal(roomTried('nobody', clock), false);
  clock += 19_000;
  assert.equal(roomTried('try-new', clock), false);
  clock += 1000;
  assert.equal(roomTried('try-new', clock), true, 'used up, whether or not anybody has looked since');
  it.view.short = false;
  clock += 60_000;
  assert.equal(roomTried('try-new', clock), false, 'it doesn\'t ask any more');
});

test('the clock behind it runs only while a film takes part, and keeps no process alive', () => {
  const made: { unref: boolean; over: boolean }[] = [];
  const { setInterval: real, clearInterval: realClear } = globalThis;
  globalThis.setInterval = (() => {
    const t = { unref: false, over: false };
    made.push(t);
    return { unref: () => { t.unref = true; }, t };
  }) as never;
  globalThis.clearInterval = ((x: { t: { over: boolean } }) => { x.t.over = true; }) as never;
  try {
    const [a, b] = [film('clock-a'), film('clock-b')];
    assert.deepEqual(made, [{ unref: true, over: false }]);
    a.leave();
    assert.equal(made[0].over, false);
    b.leave();
    assert.deepEqual(made, [{ unref: true, over: true }]);
    film('clock-c').leave();
    assert.deepEqual(made[1], { unref: true, over: true });
  } finally {
    globalThis.setInterval = real;
    globalThis.clearInterval = realClear;
  }
});
