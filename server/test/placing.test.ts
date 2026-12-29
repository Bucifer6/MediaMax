// The facts for the rule that says who converts a film (services/placing.ts): what every device has to spare by the hardware reports and by
// what has its place there, and which computers have too little memory or take no films just now. With computers that a test makes up; the
// rule by itself: share.test.ts. Which devices stand for choice: gpu-select.test.ts.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { Leaving, ResolvedTarget } from '../src/services/gpuSelect.ts';
import type { Question } from '../src/services/share.ts';
import type { TranscodeOptions } from '../src/services/transcoder.ts';

const { betterElsewhere, fasterInList, figuresMatter, inRuleOrder, lastChoices, memoryNeeds, notNow, noteChoice, question, toSpareAt } = await import('../src/services/placing.ts');
const { db } = await import('../src/db.ts');
const { jobLoad } = await import('../src/services/gpuSelect.ts');
const { speedMemory } = await import('../src/services/keepUp.ts');
const { getSettings } = await import('../src/services/settings.ts');
const { forgetThroughput, recordSent } = await import('../src/services/throughput.ts');
const { getDetectReport, workKind } = await import('../src/services/transcoder.ts');
const { networkCards } = await import('../src/services/workers/line.ts');
const { FULL_HD, TO_UHD, UHD_HDR, card, entriesOf, helper, processor, takesPlace, thisServer } = await import('./computers.ts');

/* ---------------------------------- houses ---------------------------------- */

/**
 * Films start one after the other, and each takes its place where the rule puts it: "helper card 2.50, 1.25*; refused" is the device, named
 * once for films in a row, and what it has to spare then. `*`: well enough, `°`: as good as it gets. `names`: by worker id.
 */
function filmByFilm(t: TestContext, count: number, offered: ResolvedTarget[], names: Record<string, string> = {}, limit = 4): string {
  let [here, before, said] = [0, '', ''];
  for (let n = 0; n < count; n++) {
    const [first] = inRuleOrder(offered, { opts: FULL_HD, room: here < limit ? 'yes' : 'no' });
    const device = first ? `${first.entry.workerId ? names[first.entry.workerId] : 'server'} ${first.entry.hw === 'none' ? 'processor' : 'card'} ` : 'refused';
    said += (device === before ? ', ' : `${n ? '; ' : ''}${device}`) + (first ? `${first.place.toSpare.toFixed(2)}${{ 3: '', 4: '*', 5: '°' }[first.place.step]}` : '');
    before = device;
    if (!first) continue;
    takesPlace(t, first.entry);
    if (!first.entry.workerId) here++;
  }
  return said;
}
const ofServer = () => entriesOf(getDetectReport(false)!);
const FOUR_CORES = processor({ threads: 4, fullHd: 2.5 });
const EIGHT_CORES = processor({ threads: 8, fullHd: 4.8 });

test('film by film: a server with 4 cores, a PC with a card and 4 cores, one with 8 cores', (t) => {
  thisServer(t, [FOUR_CORES]);
  const [a, b] = [helper(t, 'A', [card({ fullHd: 10 }), FOUR_CORES]), helper(t, 'B', [EIGHT_CORES])];
  assert.equal(filmByFilm(t, 13, [...ofServer(), ...a.entries(), ...b.entries()], { [a.id]: 'A', [b.id]: 'B' }),
    'A card 10.00, 5.00, 3.33, 2.50, 2.00, 1.67; B processor 4.80; A processor 2.50; B processor 2.40, 1.60; server processor 2.50; A card 1.43*, 1.25*');
});

test('film by film: the same while the PC with the card is away', (t) => {
  thisServer(t, [FOUR_CORES]);
  const b = helper(t, 'B', [EIGHT_CORES]);
  assert.equal(filmByFilm(t, 6, [...ofServer(), ...b.entries()], { [b.id]: 'B' }), 'B processor 4.80, 2.40, 1.60; server processor 2.50; B processor 1.20*; server processor 1.25*');
});

test('film by film: a server with a card and 4 cores, a helper with 4 cores', (t) => {
  thisServer(t, [card({ fullHd: 10 }), FOUR_CORES]);
  const a = helper(t, 'A', [FOUR_CORES]);
  assert.equal(filmByFilm(t, 7, [...ofServer(), ...a.entries()], { [a.id]: 'helper' }), 'server card 10.00, 5.00, 3.33, 2.50; helper processor 2.50, 1.25*; refused');
});

test('film by film: a helper on a line of 100 Mbit/s gets three films on its card, the next go elsewhere', (t) => {
  thisServer(t, [FOUR_CORES]);
  const [a, b] = [helper(t, 'A', [card({ fullHd: 10 })], { mbps: 100 }), helper(t, 'B', [FOUR_CORES])];
  assert.equal(filmByFilm(t, 5, [...ofServer(), ...a.entries(), ...b.entries()], { [a.id]: 'A', [b.id]: 'B' }), 'A card 5.56, 2.78, 1.85; B processor 2.50; server processor 2.50');
});

test('film by film: the helpers share this server\'s own line, and what goes to viewers is on it as well', async (t) => {
  const { speed } = networkCards;
  t.after(() => void (networkCards.speed = speed));
  networkCards.speed = async () => 100;
  thisServer(t, [FOUR_CORES]);
  const [a, b] = ['A', 'B'].map((name) => helper(t, name, [card({ fullHd: 10 })], { here: '192.168.1.2' }));
  await new Promise((resolve) => setImmediate(resolve));
  const goes = (count: number) => filmByFilm(t, count, [...ofServer(), ...a.entries(), ...b.entries()], { [a.id]: 'A', [b.id]: 'B' });
  assert.equal(goes(2), 'A card 5.56, 2.78');
  // 20 Mbit/s.
  t.after(() => forgetThroughput('viewer'));
  recordSent('viewer', 25_000_000);
  const line = (leaving?: Leaving) => ask([...a.entries()], FULL_HD, leaving).serverLine;
  assert.deepEqual([line(), line({ sessions: new Set(['viewer']) })], [{ mbps: 100, usedMbps: 56 }, { mbps: 100, usedMbps: 36 }]);
  assert.equal(goes(1), 'server processor 2.50');
});

/* ------------------------------- one question ------------------------------- */

const ask = (offered: ResolvedTarget[], opts: TranscodeOptions = FULL_HD, leaving?: Leaving): Question => question(offered, { opts, leaving, room: 'yes' });
/** How fast each device does the asking film, and those that are there. */
const speeds = (q: Question) => q.devices.map((d) => [rounded(d.speed), d.films.map((film) => rounded(film.speed))]);
const rounded = (speed: number) => Number(speed.toFixed(2));

test('films have shown that a device needs a smaller picture: it is asked only when nobody else does a film of the larger size comfortably, with as many there as then, and nobody is refused by it', (t) => {
  t.after(() => speedMemory.clear());
  thisServer(t, [FOUR_CORES]);
  const pc = helper(t, 'PC', [card({ fullHd: 10 }), EIGHT_CORES]);
  const [graphics, cpu] = pc.entries();
  const all = [...ofServer(), graphics, cpu];
  const film = {} as TranscodeOptions['film'];
  const small = { ...FULL_HD, maxHeight: 720, bitrate: 3000 };
  const asked = (opts: TranscodeOptions, leaving?: Leaving) => ask(all, opts, leaving).devices.map((d) => d.onlyWhenBusy);
  const goes = (room: Question['serverRoom'], offered = all) => inRuleOrder(offered, { opts: FULL_HD, room }).map(({ entry: { workerId, hw } }) => `${workerId ? 'PC' : 'here'} ${hw}`);
  assert.deepEqual(goes('yes'), ['PC nvenc', 'PC none', 'here none']);
  speedMemory.learn(graphics.physicalKey, workKind(FULL_HD, 'nvenc', 'h264'), { height: 720 }, 2, 1080);
  assert.deepEqual(asked(FULL_HD), [false, false, false], 'alone it did that');
  const there = takesPlace(t, graphics);
  takesPlace(t, graphics, { ...FULL_HD, film });
  assert.deepEqual([asked(FULL_HD), asked(small), asked(UHD_HDR)], [[false, true, false], [false, false, false], [false, false, false]]);
  assert.deepEqual([asked(FULL_HD, { film }), asked({ ...FULL_HD, film }), asked(FULL_HD, { film, ending: (id) => id === there })], [[false, true, false], [false, true, false], [false, false, false]]);
  assert.deepEqual([goes('yes'), goes('no'), goes('no', [graphics])], [['PC none', 'here none', 'PC nvenc'], ['PC none', 'PC nvenc'], ['PC nvenc']]);
});

test('a card that is in the list twice has its films once', (t) => {
  thisServer(t, [card({ fullHd: 10 }), FOUR_CORES]);
  const [its] = ofServer();
  const [one, two] = ['one', 'two'].map((entryId) => ({ ...its, entryId }));
  takesPlace(t, one);
  takesPlace(t, two);
  assert.deepEqual(speeds(ask([one, two])), [[10, [10, 10]], [10, [10, 10]]]);
  assert.deepEqual(inRuleOrder([one, two], { opts: FULL_HD, room: 'yes' }).map(({ entry, place }) => [entry.entryId, place.toSpare.toFixed(2)]), [['one', '3.33'], ['two', '3.33']]);
});

test('the asking film\'s own work isn\'t there for it, nor what ends with this start', (t) => {
  thisServer(t, [FOUR_CORES]);
  const a = helper(t, 'A', [EIGHT_CORES]);
  const [its] = a.entries();
  const film = {} as TranscodeOptions['film'];
  takesPlace(t, its, { ...FULL_HD, film });
  const ends = takesPlace(t, its);
  const [work, used] = [[4.8], (n: number) => ({ mbps: null, usedMbps: n * 18 })];
  for (const [leaving, films] of [[undefined, 2], [{ film }, 1], [{ film, ending: (id: string) => id === ends }, 0]] as [Leaving | undefined, number][]) {
    const q = ask([its], FULL_HD, leaving);
    assert.deepEqual([speeds(q), q.lines.get(a.id), q.serverLine], [[[4.8, Array(films).fill(work[0])]], used(films), used(films)], `${films} left`);
  }
});

test('what a helper could carry where a list decides: the asking film\'s own work isn\'t there for it, nor what ends with this start', (t) => {
  const [its] = helper(t, 'A', [processor({ fullHd: 1.6 })]).entries();
  const film = {} as TranscodeOptions['film'];
  const spare = (leaving?: Leaving) => rounded(toSpareAt(its, { opts: FULL_HD, leaving, room: 'yes' }));
  assert.equal(spare(), Infinity, 'its first one it can have');
  takesPlace(t, its, { ...FULL_HD, film });
  const ends = takesPlace(t, its);
  const ending = (id: string) => id === ends;
  assert.deepEqual([spare(), spare({ film }), spare({ ending }), spare({ film, ending })], [0.53, 0.8, 0.8, Infinity]);
});

test('the kind of film is asked of each device by itself, and a film that is there counts by its own', (t) => {
  thisServer(t, [card({ fullHd: 10, hdr4k: 3 }), FOUR_CORES]);
  const [graphics, cpu] = ofServer();
  takesPlace(t, graphics, UHD_HDR);
  assert.deepEqual(speeds(ask([graphics, cpu])), [[10, [3]], [2.5, []]]);
  const q = ask([graphics, cpu], UHD_HDR);
  assert.deepEqual([speeds(q), q.film.above1080, q.devices.map((d) => d.films.map((film) => film.above1080))], [[[3, [3]], [0.85, []]], true, [[true], []]]);
});

test('what other programs leave counts for a helper\'s processor, not for its card, nor for this server', (t) => {
  thisServer(t, [card(), processor()]);
  const [half, older] = [helper(t, 'Half', [card(), processor()], { guest: { free: 0.5 } }), helper(t, 'Older', [card(), processor()], { guest: null })];
  assert.deepEqual(ask([...ofServer(), ...half.entries(), ...older.entries()]).devices.map((d) => [d.card, d.free]), [[true, 1], [false, 1], [true, 1], [false, 0.5], [true, 1], [false, 1]]);
});

test('a film that is playing goes to a helper that does it badly rather than nowhere', (t) => {
  thisServer(t, [FOUR_CORES]);
  const offered = helper(t, 'A', [processor({ fullHd: 0.8 })]).entries();
  const goes = (playing?: boolean) => inRuleOrder(offered, { opts: FULL_HD, room: 'yes', playing }).map(({ entry }) => entry);
  assert.deepEqual([goes(), goes(false), goes(true)], [[], [], offered]);
});

test('by a list a film that is too slow goes to the next one that does it well enough and so much faster, by the plain figures also where nothing else is', (t) => {
  thisServer(t, [FOUR_CORES]);
  const entries = Object.entries({ A: 0.9, B: 1.2, C: 1.6 }).map(([name, fullHd]) => helper(t, name, [processor({ fullHd })]).entries()[0]);
  const [a, b, c] = entries;
  const goes = (now: number, rest = entries) => fasterInList(rest, now, { opts: FULL_HD, playing: true, room: 'no' });
  // (Of A nothing is known but its figure, and that is below 1.0.)
  assert.deepEqual([goes(0.5), goes(0.96), goes(0.97), goes(1.28), goes(1.29)], [b, b, c, c, null]);
  assert.deepEqual([goes(0.5, [c, b]), goes(0.5, [a]), goes(0.5, [])], [c, null, null]);
  takesPlace(t, b);
  assert.equal(goes(0.5), c, 'with a film there already B would have 0.6 left');
  assert.equal(goes(0.5, [ofServer()[0]])?.workerId, null, 'this server too, at its limit or not');
});

test('the computer of a film takes none just now: it goes to whoever does it best, comfortably or at least well enough, or to the next one in the list that does; this server only below its limit', (t) => {
  thisServer(t, [FOUR_CORES]);
  const [here] = ofServer();
  const [a, b, c] = Object.entries({ A: 0.9, B: 1.2, C: 1.6 }).map(([name, fullHd]) => helper(t, name, [processor({ fullHd })]).entries()[0]);
  const goes = (offered: ResolvedTarget[], byRule: boolean, room: 'yes' | 'no' = 'yes') => betterElsewhere(offered, { opts: FULL_HD, playing: true, room }, byRule);
  assert.deepEqual([goes([a, b, c, here], true), goes([a, b, c, here], false)], [c, b]);
  assert.deepEqual([goes([a, b], true), goes([a, b], false)], [b, b], 'well enough');
  assert.deepEqual([goes([a, here], true), goes([a, here], false)], [here, here]);
  for (const byRule of [true, false]) {
    assert.deepEqual([goes([a, here], byRule, 'no'), goes([a], byRule), goes([], byRule)], [null, null, null], byRule ? 'the rule' : 'a list');
  }
});

test('a helper is looked up once for one question, however many devices and films it has', (t) => {
  thisServer(t, [card(), processor()]);
  const both = [helper(t, 'A', [card(), card({ key: 'pci:2', gpuIndex: 1 }), processor()]), helper(t, 'B', [card(), processor()])];
  const offered = both.flatMap((h) => h.entries());
  for (const its of offered) for (let n = 0; n < 2; n++) takesPlace(t, its);
  const reads = t.mock.method(db, 'get').mock;
  const { devices } = ask(offered);
  assert.deepEqual(devices.map((d) => d.films.length), [2, 2, 2, 2, 2]);
  assert.equal(reads.calls.filter((call) => call.arguments[1] === 'transcodeWorkers').length, 2, 'where the reports are stored');
});

test('nor is it looked up once more to see whether one of its figures keeps films away, or when it gets one', (t) => {
  const measured = Date.parse(card({ fullHd: 1 }).speed!.fullHd!.at);
  t.mock.timers.enable({ apis: ['Date'], now: measured });
  thisServer(t, [card({ fullHd: 10 })]);
  const both = ['A', 'B'].map((name) => helper(t, name, [card({ fullHd: 0.6 }), processor({ threads: 8, fullHd: 0.6 })], { mbps: 94 }));
  const slowLine = helper(t, 'C', [card({ fullHd: 10 }), processor({ fullHd: 10 })], { mbps: 10 });
  const offered = [...both, slowLine].flatMap((h) => h.entries());
  const reads = t.mock.method(db, 'get').mock;
  for (const [days, asked] of [[1, 0], [30, 2]] as const) {
    t.mock.timers.setTime(measured + days * 86_400_000);
    reads.resetCalls();
    inRuleOrder(offered, { opts: FULL_HD, room: 'yes' });
    noteChoice('film', offered[0], FULL_HD, 'comfortable');
    assert.equal(reads.calls.filter((call) => call.arguments[1] === 'transcodeWorkers').length, 3, `day ${days}`);
    assert.deepEqual([...both, slowLine].map((h) => h.toMeasure.length), [asked, asked, 0]);
  }
});

test('a computer that comes last does so with all of its devices', (t) => {
  thisServer(t, [FOUR_CORES]);
  const [chosen, plays, other] = [helper(t, 'Chosen', [card(), processor()], { use: 'busy' }), helper(t, 'Plays', [processor()], { guest: { fullScreen: true } }), helper(t, 'Other', [processor()], { use: 'auto' })];
  const offered = [...ofServer(), ...chosen.entries(), ...plays.entries(), ...other.entries()];
  assert.deepEqual(ask(offered).devices.map((d) => !!d.onlyWhenBusy), [false, true, true, true, false]);
  const first = () => inRuleOrder(offered, { opts: FULL_HD, room: 'yes' })[0].entry.workerId;
  assert.equal(first(), other.id);
  for (let n = 0; n < 2; n++) for (const its of [...ofServer(), ...other.entries()]) takesPlace(t, its);
  assert.equal(first(), chosen.id, 'when the others have enough to do');
});

/* ------------------------------ what isn't known ------------------------------ */

test('nobody has been measured, and no line is known: assumed figures, never zero or nothing', (t) => {
  thisServer(t, [card(), processor({ threads: 8 })]);
  const a = helper(t, 'A', [card(), processor({ threads: 8 })]);
  const offered = [...ofServer(), ...a.entries()];
  assert.deepEqual(speeds(ask(offered)), [[4, []], [4, []], [4, []], [4, []]]);
  assert.deepEqual([ask(offered).lines, ask(offered).serverLine], [new Map([[a.id, { mbps: null, usedMbps: 0 }]]), { mbps: null, usedMbps: 0 }]);
  // The same card at both: a 4K HDR film is for the one that is here.
  assert.deepEqual(speeds(ask(offered, UHD_HDR)).map(([speed]) => speed), [2, 1.36, 2, 1.36]);
  assert.deepEqual(inRuleOrder(offered, { opts: UHD_HDR, room: 'yes' }).map(({ entry }) => [entry.workerId, entry.hw]).slice(0, 2), [[null, 'nvenc'], [a.id, 'nvenc']]);
});

test('a film whose file says little is one in Full HD, which needs 20 Mbit/s for its source and what is made of it', (t) => {
  thisServer(t, [card({ fullHd: 10, hdr4k: 3 }), FOUR_CORES]);
  const a = helper(t, 'A', [EIGHT_CORES]);
  const offered = [...ofServer(), ...a.entries()];
  const usual = ask(offered);
  for (const nothing of [null, undefined, 0, NaN] as (number | null)[]) {
    const says = { sourceWidth: nothing, sourceHeight: nothing, sourceKbps: nothing, frameRate: nothing };
    assert.deepEqual(ask(offered, { ...FULL_HD, ...says }), { ...usual, film: { ...usual.film, mbps: 28 } }, `${nothing}`);
    assert.equal(ask(offered, { ...FULL_HD, ...says, bitrate: nothing as number }).film.mbps, 29, `${nothing}, also for what is made`);
  }
});

/* ---------------------------------- memory ---------------------------------- */

const GB = 1e9;
/** Whether a helper with so much free memory (null: not known) takes a film in Full HD, one in 4K HDR and one that is made into a 4K picture. */
const takes = (its: ResolvedTarget) => [FULL_HD, UHD_HDR, TO_UHD].map((opts) => notNow(its, { opts }) === null);

test('a helper takes a film only with enough free memory for it; when that isn\'t known it does', (t) => {
  thisServer(t, [processor()]);
  const a = helper(t, 'A', [card(), processor()]);
  for (const [freeMemory, expected] of [[4 * GB, [true, true, true]], [1.5 * GB, [true, true, false]], [1 * GB, [true, false, false]], [0.4 * GB, [false, false, false]], [null, [true, true, true]]] as [number | null, boolean[]][]) {
    a.is({ freeMemory });
    assert.deepEqual(a.entries().map(takes), [expected, expected], `its card and its processor, with ${freeMemory}`);
  }
  assert.equal(notNow({ ...a.entries()[0], workerId: null }, { opts: TO_UHD }), null, 'nobody asks this server');
  assert.deepEqual(takes(helper(t, 'Older', [processor()], { guest: null }).entries()[0]), [true, true, true]);
});

test('two films at the same moment: the second goes by what the first will need there, until the helper can have told of it', (t) => {
  let now = performance.now();
  t.mock.method(performance, 'now', () => now);
  thisServer(t, [processor()]);
  const [a, other] = [helper(t, 'A', [card(), processor()], { guest: { freeMemory: 2 * GB } }), helper(t, 'Other', [processor()], { guest: { freeMemory: 2 * GB } })];
  const [graphics, cpu] = a.entries();
  assert.deepEqual(takes(graphics), [true, true, true]);
  const first = takesPlace(t, graphics, UHD_HDR);
  for (const its of [graphics, cpu]) assert.deepEqual(takes(its), [true, false, false], `on its ${its.hw}: 0.7 GB are left`);
  assert.deepEqual(takes(other.entries()[0]), [true, true, true], 'another computer has its own');
  assert.equal(notNow(graphics, { opts: UHD_HDR, leaving: { ending: (id) => id === first } }), null, 'unless it ends with this start');

  now += memoryNeeds.justTakenMs - 1;
  // Its next run there is nothing new.
  takesPlace(t, graphics, UHD_HDR, { id: first });
  assert.deepEqual(takes(graphics), [true, false, false]);
  now += 1;
  assert.deepEqual(takes(graphics), [true, true, true], 'by now the figure is one with that film');
  // On the processor it is a new converter.
  takesPlace(t, cpu, UHD_HDR, { id: first });
  assert.deepEqual(takes(graphics), [true, false, false]);
  jobLoad.delete(first);
  assert.deepEqual(takes(graphics), [true, true, true]);
});

test('a film that waits for Play has its memory there as well', (t) => {
  thisServer(t, [processor()]);
  const [its] = helper(t, 'A', [processor()], { guest: { freeMemory: 1 * GB } }).entries();
  takesPlace(t, its, UHD_HDR, { prepared: () => true });
  assert.deepEqual(takes(its), [false, false, false]);
});

test('a computer that takes no films just now', (t) => {
  thisServer(t, [processor()]);
  const a = helper(t, 'A', [processor()]);
  const [its] = a.entries();
  const now = (guest: Parameters<typeof a.is>[0]) => {
    a.is(guest);
    return takes(its);
  };
  const [none, all] = [[false, false, false], [true, true, true]];
  assert.deepEqual([now({ paused: true }), now({ battery: true }), now({ inUse: true, onlyWhenUnused: true })], [none, none, none]);
  assert.deepEqual([now({ inUse: true }), now({ onlyWhenUnused: true }), now({ fullScreen: true }), now({})], [all, all, all, all]);
});

/* ------------------------------- what was chosen ------------------------------- */

test('the last fifty choices are kept, the latest last', (t) => {
  thisServer(t, [processor()]);
  const [its] = ofServer();
  for (let n = 0; n < 60; n++) noteChoice(`film-${n}`, its, FULL_HD, 'comfortable', { id: its.entryId, toSpare: n, step: 3 });
  assert.deepEqual([lastChoices().length, lastChoices()[0].id], [50, 'film-10']);
  noteChoice('film-60', its, FULL_HD, 'by the settings');
  const { at, ...last } = lastChoices().at(-1)!;
  assert.deepEqual(last, { id: 'film-60', to: 'CPU (a processor, 4 threads)', toSpare: null, why: 'by the settings' });
  assert.ok(Date.now() - Date.parse(at) < 60_000);
  assert.deepEqual([lastChoices()[0].id, lastChoices().at(-2)!.toSpare], ['film-11', 59]);
});

/* ----------------------------- whether anybody asks ----------------------------- */

test('how fast this server is matters only where a film could go to another computer by it, or Automatic is chosen', (t) => {
  thisServer(t, [processor()]);
  const matters = (o: Partial<ReturnType<typeof getSettings>['transcoding']>) => figuresMatter({ ...getSettings().transcoding, targets: [], ...o });
  const own = { id: 'own', enabled: true, hwAccel: 'none' as const };
  const inList = (o: object = {}) => ({ mode: 'advanced' as const, targets: [own, { ...own, id: 'theirs', workerId: 'w1', ...o }] });
  assert.equal(matters({ mode: 'basic' }), false, 'a server alone');
  assert.equal(matters({ mode: 'advanced', targets: [own] }), false);
  assert.equal(matters({ mode: 'advanced', targets: [own], balancing: 'automatic' }), true);
  assert.deepEqual([matters(inList()), matters(inList({ enabled: false })), matters({ ...inList(), balancing: 'automatic', mode: 'basic' })], [true, false, false], 'only the list that is in use');

  for (const [use, expected] of [[undefined, false], ['never', false], ['auto', true], ['busy', true]] as const) {
    const a = helper(t, `A: ${use}`, [processor()], { use });
    assert.equal(matters({ mode: 'basic' }), expected, `${use}`);
    a.leaves();
    assert.equal(matters({ mode: 'basic' }), expected, `${use}, and it is away`);
    // (The next one has to be the only one.)
    a.isRemoved();
  }
});
