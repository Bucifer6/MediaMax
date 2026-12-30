// Who converts a film (services/share.ts): film by film in houses made up here, then the rule's limits one by one, what becomes of a
// film at a skip and on a machine that is too slow for it, and what holds in any house. Only figures: no device, no converter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computerLines, filmsAtOnce } from '../../shared/src/computerLines.ts';
import { atSkip, fasterPlace, inOrder, shareLimits, toSpare, whoConverts, type DeviceNow, type Here, type Line, type Place, type Question } from '../src/services/share.ts';

/** What a film takes on the way to a helper and back, in Mbit/s. */
const FILM_MBPS = 19;

/* ---------------------------------- houses ---------------------------------- */

type Kind = 'Full HD' | '4K HDR';
/** `speed`: with a Full HD film alone on it. */
interface Device { id: string; workerId: string | null; card: boolean; speed: number }
const card = (id: string, workerId: string | null = null): Device => ({ id, workerId, card: true, speed: 10 });
const processor = (id: string, cores: 4 | 8, workerId: string | null = null): Device => ({ id, workerId, card: false, speed: cores === 4 ? 2.5 : 4.8 });
const work = (d: Device, kind: Kind) => ({ speed: d.speed * (kind === '4K HDR' ? 0.34 : 1), above1080: kind === '4K HDR' });

/** Films come one after the other, and each stays where the rule puts it. Every line manages 1000 Mbit/s. */
class House {
  private films: { on: Device; kind: Kind }[] = [];
  constructor(private devices: Device[], private readonly limit = 4) {}

  private question(kind: Kind, playing: boolean): Question {
    const used = (workerId?: string) => FILM_MBPS * this.films.filter(({ on }) => on.workerId !== null && (!workerId || on.workerId === workerId)).length;
    const helpers = [...new Set(this.devices.flatMap((d) => d.workerId ?? []))];
    return {
      film: { above1080: kind === '4K HDR', mbps: FILM_MBPS, playing },
      devices: this.devices.map((d) => ({
        id: d.id, workerId: d.workerId, card: d.card, speed: work(d, kind).speed, free: 1,
        films: this.films.filter(({ on }) => on === d).map((f) => work(d, f.kind)),
      })),
      lines: new Map(helpers.map((id): [string, Line] => [id, { mbps: 1000, usedMbps: used(id) }])),
      serverLine: { mbps: 1000, usedMbps: used() },
      serverRoom: this.films.filter(({ on }) => on.workerId === null).length < this.limit ? 'yes' : 'no',
    };
  }

  private put(kind: Kind, playing: boolean): Place | null {
    const place = whoConverts(this.question(kind, playing));
    if (place) this.films.push({ on: this.devices.find((d) => d.id === place.id)!, kind });
    return place;
  }

  start(...kinds: Kind[]): string {
    return inWords(kinds.map((kind) => this.put(kind, false)));
  }

  /** A device fails, and its films are placed again, one by one. */
  fails(id: string): string {
    const lost = this.films.filter(({ on }) => on.id === id);
    this.films = this.films.filter(({ on }) => on.id !== id);
    this.devices = this.devices.filter((d) => d.id !== id);
    return inWords(lost.map(({ kind }) => this.put(kind, true)));
  }
}

/** "helper 2.50, 1.25*; refused": the device, named once for films in a row, and what it had to spare. `*`: step 4, `°`: step 5. */
function inWords(places: (Place | null)[]): string {
  let before: string | undefined;
  return places.map((p, i) => {
    const same = i > 0 && p?.id === before;
    before = p?.id;
    return (same ? ', ' : i ? '; ' : '') + (p ? `${same ? '' : `${p.id} `}${p.toSpare.toFixed(2)}${{ 3: '', 4: '*', 5: '°' }[p.step]}` : 'refused');
  }).join('');
}

const fullHd = (n: number): Kind[] => Array<Kind>(n).fill('Full HD');
const serverAndTwo = () => [processor('server', 4), card('A card', 'A'), processor('A processor', 4, 'A'), processor('B', 8, 'B')];
const serverWithCard = () => [card('server card'), processor('server processor', 4), processor('helper', 4, 'A')];
const without = (id: string, devices: Device[]) => devices.filter((d) => d.id !== id);

for (const [name, house, films, expected] of [
  ['a server with 4 cores, a PC with a card and 4 cores, one with 8 cores', new House(serverAndTwo()), fullHd(13),
    'A card 10.00, 5.00, 3.33, 2.50, 2.00, 1.67; B 4.80; A processor 2.50; B 2.40, 1.60; server 2.50; A card 1.43*, 1.25*'],
  ['the same while the PC with the card is away', new House(serverAndTwo().filter((d) => d.workerId !== 'A')), fullHd(6),
    'B 4.80, 2.40, 1.60; server 2.50; B 1.20*; server 1.25*'],
  ['the same without the card', new House(without('A card', serverAndTwo())), fullHd(8),
    'B 4.80; A processor 2.50; B 2.40, 1.60; server 2.50; A processor 1.25*; B 1.20*; server 1.25*'],
  ['a server with a card and 4 cores, a helper with 4 cores', new House(serverWithCard()), fullHd(7),
    'server card 10.00, 5.00, 3.33, 2.50; helper 2.50, 1.25*; refused'],
  ['the same with a limit of 8', new House(serverWithCard(), 8), fullHd(9),
    'server card 10.00, 5.00, 3.33, 2.50, 2.00, 1.67; helper 2.50; server processor 2.50; server card 1.43*'],
  ['the same without the card, limit 4', new House(without('server card', serverWithCard())), fullHd(4),
    'helper 2.50; server processor 2.50; helper 1.25*; server processor 1.25*'],
  ['two with 4 cores, one of them the server', new House([processor('server', 4), processor('helper', 4, 'A')]), fullHd(8),
    'helper 2.50; server 2.50; helper 1.25*; server 1.25*, 0.83°; helper 0.83°; server 0.63°; refused'],
  ['a 4K HDR film, then two in Full HD: a server with 4 cores, a helper with 8', new House([processor('server', 4), processor('helper', 8, 'A')]), ['4K HDR', 'Full HD', 'Full HD'],
    'helper 1.63; server 2.50, 1.25*'],
  ['a 4K HDR film where everybody has 4 cores', new House([processor('server', 4), processor('A', 4, 'A'), processor('B', 4, 'B')]), ['4K HDR'],
    'server 0.85°'],
] as [string, House, Kind[], string][]) test(`film by film: ${name}`, () => assert.equal(house.start(...films), expected));

test("a helper's card fails: its six films are placed again one by one", () => {
  const house = new House(serverAndTwo());
  house.start(...fullHd(6));
  assert.equal(house.fails('A card'), 'B 4.80; A processor 2.50; B 2.40, 1.60; server 2.50; A processor 1.25*');
});

test("the server's card fails: its four films are placed again beside the two on the helper", () => {
  const house = new House(serverWithCard());
  house.start(...fullHd(6));
  assert.equal(house.fails('server card'), 'server processor 2.50, 1.25*, 0.83°; helper 0.83°');
});

/* ------------------------------- one question ------------------------------- */

/** Nothing else is on these: what they have to spare is their speed. */
const device = (id: string, workerId: string | null, isCard: boolean) => (speed: number, o: Partial<DeviceNow> = {}): DeviceNow => ({ id, workerId, card: isCard, speed, free: 1, films: [], ...o });
const server = device('server', null, false);
const serverCard = device('server card', null, true);
const helper = device('helper', 'A', false);
const helperCard = device('helper card', 'A', true);
/** Room below the limit, and no line measured. */
const question = (devices: DeviceNow[], o: Partial<Question> = {}): Question => ({
  film: { above1080: false, mbps: FILM_MBPS }, devices, lines: new Map(), serverLine: { mbps: null, usedMbps: 0 }, serverRoom: 'yes', ...o,
});
const above1080 = { film: { above1080: true, mbps: FILM_MBPS } };
const playing = { film: { above1080: false, mbps: FILM_MBPS, playing: true } };
/** The helper's line carries this film so many times over. */
const network = (times: number): Partial<Question> => ({ lines: new Map([['A', { mbps: times * FILM_MBPS, usedMbps: 0 }]]) });
/** `n` films that are as much work as the asking one. */
const films = (n: number, speed: number, above = false) => Array.from({ length: n }, () => ({ speed, above1080: above }));
const who = (devices: DeviceNow[], o?: Partial<Question>) => whoConverts(question(devices, o))?.id ?? 'refused';

test('to spare: the free share of a device, divided by the work of all its films with this one', () => {
  const all = (d: DeviceNow) => toSpare(d, question([d])).all;
  assert.equal(all(server(4)), 4);
  assert.equal(all(server(4, { free: 0.5 })), 2);
  // A quarter and a half of its time for the two that are there, a quarter for this one.
  assert.equal(all(server(4, { films: [...films(1, 4), ...films(1, 2)] })), 1);
});

test("to spare on a helper: the lowest of the device, its line and this server's own line, each with the films that use it", () => {
  const on = (d: DeviceNow, lines: [string, Line][], serverLine: Line) => toSpare(d, question([d], { lines: new Map(lines), serverLine }));
  const line = (times: number, usedBy = 0): Line => ({ mbps: times * FILM_MBPS, usedMbps: usedBy * FILM_MBPS });
  assert.deepEqual(on(helper(5), [['A', line(8, 1)]], line(12, 2)), { all: 4, network: 4 });
  assert.deepEqual(on(helper(5), [['A', line(12, 1)]], line(9, 2)), { all: 3, network: 3 });
  assert.deepEqual(on(helper(5), [['A', line(16, 1)]], line(24, 2)), { all: 5, network: 8 });
  assert.deepEqual(on(helper(5), [['B', line(1)]], line(8)), { all: 5, network: 8 }, "another computer's line is not its own");
  assert.deepEqual(on(server(5), [['A', line(1)]], line(1)), { all: 5, network: Infinity }, 'this server needs no line');
});

test('a line that was not measured is left out', () => {
  const unknown = { mbps: null, usedMbps: 500 };
  assert.deepEqual(toSpare(helper(5), question([], { lines: new Map([['A', unknown]]), serverLine: unknown })), { all: 5, network: Infinity });
  assert.deepEqual(toSpare(helper(5), question([])), { all: 5, network: Infinity });
});

test("comfortable: a card before a helper's processor, that before the server's, whoever has more to spare", () => {
  assert.equal(who([server(4), helper(3), helperCard(2)]), 'helper card');
  assert.equal(who([server(4), helper(3), helperCard(1.4)]), 'helper');
  assert.equal(who([server(4), helper(1.4), helperCard(1.4)]), 'server');
});

test("comfortable: the server's card keeps the film up to 1.25 times as much on a helper's", () => {
  assert.equal(who([serverCard(10), helperCard(12.5)]), 'server card');
  assert.equal(who([serverCard(10), helperCard(12.6)]), 'helper card');
});

test('comfortable: the server keeps the film with more than twice as much as the helper that would get it', () => {
  assert.equal(who([server(5), helper(2.5)]), 'helper');
  assert.equal(who([server(5.1), helper(2.5)]), 'server');
  assert.equal(who([server(5.1), helperCard(2.5)]), 'server', 'also from a card');
});

test('*Only when the server is busy*: such a device gets a film only when nobody else is comfortable', () => {
  const busy = { onlyWhenBusy: true };
  assert.equal(who([server(1.5), helperCard(10, busy)]), 'server');
  assert.equal(who([server(1.4), helperCard(10, busy)]), 'helper card');
  // Nobody is comfortable: it is one of them.
  assert.equal(who([server(1.2), helper(1.4, busy)]), 'helper');
});

test('nobody is comfortable: whoever has most to spare, with equal figures a card, then a helper', () => {
  assert.equal(who([server(1.4), helper(1), serverCard(1.45), helperCard(1.3)]), 'server card');
  assert.equal(who([helper(1.4), helperCard(1.4), serverCard(1.4), server(1.4)]), 'server card');
  assert.equal(who([server(1.4), helper(1.4), helperCard(1.4)]), 'helper card');
  assert.equal(who([helper(1.4, { id: 'first' }), helper(1.4, { id: 'second' })]), 'first');
});

test("nobody is comfortable: the server's processor leaves the film to a helper within 1.25 times whose network has 1.5", () => {
  assert.equal(who([server(1.3), helper(1.25)], network(1.4)), 'server');
  assert.equal(who([server(1.3), helper(1.25)], network(1.6)), 'helper');
  assert.equal(who([server(1.3), helper(1.03)], network(1.6)), 'server');
  // With equal figures the order decides, whatever the network.
  assert.equal(who([server(1.25), helper(1.25)], network(1.4)), 'helper');
  // The server's card doesn't.
  assert.equal(who([serverCard(1.3), helper(1.25)], network(1.6)), 'server card');
});

test('above 1080p a processor needs 1.3 to do well enough, for a film that is there already too; a card needs 1', () => {
  const step = (d: DeviceNow, o?: Partial<Question>) => whoConverts(question([d], o))?.step;
  assert.deepEqual([step(server(1.3), above1080), step(server(1.29), above1080), step(server(1.29))], [4, 5, 4]);
  // (Two films there: 1.3 for each, and 1.29.)
  assert.deepEqual([step(server(2.6, { films: films(1, 2.6, true) })), step(server(2.58, { films: films(1, 2.58, true) }))], [4, 5]);
  assert.deepEqual([step(serverCard(1), above1080), step(serverCard(0.99), above1080)], [4, 5]);
});

test('nobody does it well enough: the server, unless a helper has more than 1.25 times as much and a network of 1', () => {
  assert.equal(who([server(0.6), helper(0.75)]), 'server');
  assert.equal(who([server(0.6), helper(0.76)]), 'helper');
  assert.equal(who([server(0.6), helper(0.9)], network(1)), 'helper');
  assert.equal(who([server(0.6), helper(0.9)], network(0.95)), 'server');
});

test('the server is full: a helper with at least 1, else a new film is refused; one that is playing goes to the server', () => {
  const full = { serverRoom: 'no' } as const;
  assert.equal(who([server(5), helper(1)], full), 'helper');
  assert.equal(who([server(5), helper(1.1)], { ...full, ...above1080 }), 'helper', 'also with less than it should have above 1080p');
  assert.equal(who([server(2.5), helper(0.9)], full), 'refused');
  assert.equal(who([server(2.5), helper(0.9)], { ...full, ...playing }), 'server');
  assert.equal(who([server(2.5), helper(0.9)], { serverRoom: 'ignore' }), 'server');
});

test('no device of the server may convert: the same, but a film that is playing goes to the helper with most to spare', () => {
  const second = helper(0.8, { id: 'second', workerId: 'B' });
  assert.equal(who([second, helper(1)]), 'helper');
  assert.equal(who([second, helper(0.9)]), 'refused');
  assert.equal(who([second, helper(0.9)], playing), 'helper');
  assert.equal(who([], playing), 'refused');
});

test('a speed that is exactly a limit times n films reaches it, though their sum can come out a hair below', () => {
  let below = 0;
  for (let n = 2; n <= 12; n++) {
    const shared = (limit: number) => server(limit * n, { films: films(n - 1, limit * n) });
    const step = (limit: number, o?: Partial<Question>) => whoConverts(question([shared(limit)], o))?.step;
    assert.deepEqual([step(1.5), step(1.3, above1080), step(1)], [3, 4, 4], `${n} films`);
    assert.equal(fasterPlace('helper', 1, question([shared(1.25)]))?.id, 'server', `${n} films`);
    assert.deepEqual([step(1.499), step(1.299, above1080), step(0.999)], [4, 5, 5], `${n} films`);
    for (const limit of [1.5, 1.3, 1.25, 1]) if (toSpare(shared(limit), question([])).all < limit) below++;
  }
  assert.ok(below > 0, 'no sum came out below its limit: this has shown nothing');
});

test('the whole order: the answer first, then who would take the film without those before', () => {
  assert.equal(inWords(inOrder(question([server(2.5), helper(4.8), helperCard(10), serverCard(0.9)]))), 'helper card 10.00; helper 4.80; server 2.50; server card 0.90°');
  assert.equal(inWords(inOrder(question([server(2.5), helper(4.8), helperCard(0.9)], { serverRoom: 'no' }))), 'helper 4.80');
  assert.deepEqual(inOrder(question([])), []);
});

test('a place says when the server goes above its limit with the film, wherever it stands in the order', () => {
  const above = (o: Partial<Question>, ...devices: DeviceNow[]) => inOrder(question(devices, { ...playing, ...o })).map((p) => p.id + (p.aboveLimit ? ' above' : ''));
  const all = [serverCard(5), server(2.5), helper(1.2), helper(0.9, { id: 'weak', workerId: 'B' })];
  assert.deepEqual(above({ serverRoom: 'no' }, ...all), ['helper', 'server card above', 'server above', 'weak']);
  assert.deepEqual(above({ serverRoom: 'yes' }, ...all), ['server card', 'server', 'helper', 'weak']);
  // (Nobody does it well enough. With room that is all there is to say.)
  assert.deepEqual(above({ serverRoom: 'yes' }, server(0.9)), ['server']);
  // For a film that is too slow where it is the limit doesn't count.
  assert.equal(fasterPlace('helper', 0.5, question([server(2.5)], { ...playing, serverRoom: 'no' }))?.aboveLimit, undefined);
});

/* ---------------------------------- a skip ---------------------------------- */

const on = (d: DeviceNow, o: Partial<Here> = {}): Here => ({ id: d.id, takesNew: true, movedAway: false, movesFreely: true, ...o });
/** Where the film goes from the first of these devices. */
const skip = ([own, ...others]: DeviceNow[], here: Partial<Here> = {}, o?: Partial<Question>) => atSkip(on(own!, here), question([own!, ...others], o))?.id ?? 'stays';

test('a skip: a comfortable film stays, also beside an idle card, unless it had to leave a better kind of machine', () => {
  assert.equal(skip([server(2.5), helperCard(10)]), 'stays');
  assert.equal(skip([server(2.5), helperCard(10)], { movedAway: true }), 'helper card');
  assert.equal(skip([server(2.5), helperCard(1.6)], { movedAway: true }), 'helper card', 'also with less to spare there');
  assert.equal(skip([helper(2.5), helperCard(10)], { movedAway: true }), 'helper card');
  assert.equal(skip([server(2.5), helper(2.5)], { movedAway: true }), 'helper');
  assert.equal(skip([helper(2.5), server(6)], { movedAway: true }), 'stays', "the server's processor is no better kind");
  assert.equal(skip([helper(2.5), helper(5, { id: 'second' })], { movedAway: true }), 'stays', 'nor is another of the same kind');
  assert.equal(skip([server(2.5), helperCard(1.4)], { movedAway: true }), 'stays', 'nobody else is comfortable');
});

test('a skip: a film that is not comfortable goes where it has more to spare, if it can go on there without a stop', () => {
  assert.equal(skip([server(1.25), helperCard(10)]), 'helper card');
  assert.equal(skip([server(1.25), helperCard(10)], { movesFreely: false }), 'stays');
  // Comfortable is comfortable, for a film that is there as for a new one.
  assert.equal(skip([server(1.5), helperCard(10)]), 'stays');
  assert.equal(skip([server(1.49), helperCard(10)]), 'helper card');
  // *Only when the server is busy*, and somebody else does it comfortably.
  assert.equal(skip([server(1.25), helperCard(10, { onlyWhenBusy: true }), helper(4.8, { id: 'second', workerId: 'B' })]), 'second');
  // By the rule alone a new film would go to the other one.
  assert.equal(skip([helper(0.96), server(0.83)]), 'stays');
  assert.equal(who([helper(0.96), server(0.83)]), 'server');
  assert.equal(skip([server(1.25), helper(1)]), 'stays');
  assert.equal(who([server(1.25), helper(1)]), 'helper');
  // It is playing, so this server goes above its limit for it.
  assert.equal(skip([helper(0.9), server(2.5)], {}, { serverRoom: 'no' }), 'server');
  assert.equal(skip([helper(1), server(2.5)], {}, { serverRoom: 'no' }), 'stays', 'not as long as a helper does it well enough');
});

test('a skip: its machine takes no new films, so it leaves, but only for one that does it well enough', () => {
  const paused = { takesNew: false };
  assert.equal(skip([helper(4.8), server(2.5)], paused), 'server');
  assert.equal(skip([helper(4.8), server(1)], paused), 'server', 'also with less to spare there');
  assert.equal(skip([helper(4.8), server(0.9)], paused), 'stays');
  assert.equal(skip([helper(4.8), server(2.5)], { ...paused, movesFreely: false }), 'stays');
  // The server is above its limit: it leaves for a helper, not for the server's other device.
  assert.equal(skip([server(2.5), helper(1.2), serverCard(10)], paused, { serverRoom: 'no' }), 'helper');
});

test("a skip: a question without the film's own machine is a mistake, not an answer", () => {
  for (const here of [{}, { takesNew: false }, { movesFreely: false }]) {
    assert.throws(() => atSkip(on(helper(4.8), here), question([server(2.5)])), /own machine \(helper\) isn't in the question/, JSON.stringify(here));
  }
});

/* ---------------------------------- too slow --------------------------------- */

test('too slow: a film goes only where it gets 1.25 times as much, and well enough', () => {
  const from = (now: number, devices: DeviceNow[], o?: Partial<Question>) => fasterPlace('helper', now, question(devices, o))?.id ?? 'nowhere';
  assert.equal(from(0.85, [helper(0.85), server(1)]), 'nowhere');
  assert.equal(from(0.85, [helper(0.85), server(1.25)]), 'server');
  assert.equal(from(0.5, [helper(0.5), server(0.9)]), 'nowhere', 'faster, but too slow as well');
  // The figure of its machine promises more than the film gets there: it doesn't come back to it.
  assert.equal(from(0.85, [helper(4.8), server(1)]), 'nowhere');
  // The server's limit doesn't count.
  assert.equal(from(0.85, [helper(0.85), server(1.25)], { serverRoom: 'no' }), 'server');
  // The rule alone would take the second helper, which is too little.
  const second = helper(1, { id: 'second', workerId: 'B' });
  assert.equal(who([second, server(1.25)]), 'second');
  assert.equal(from(0.85, [helper(0.85), second, server(1.25)]), 'server');
});

/* ------------------------------- in any house ------------------------------- */

/** Numbers from 0 to 1 that are the same in every run (mulberry32). */
function numbers(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

test('the pages count films by the same limits: at once are as many as a device does comfortably, and one while the others are busy when it does that well enough', () => {
  const { comfortable, enough } = shareLimits;
  assert.deepEqual([comfortable - 0.01, comfortable, 2 * comfortable - 0.01, 2 * comfortable].map(filmsAtOnce), [0, 1, 1, 2]);
  const says = (speed: number) =>
    computerLines({ online: true, cards: [{ name: 'A card', works: true, fullHd: speed, fourKHdr: speed }] }, { time: String })[1].more!.map(({ key }) => key.replace('admin.workers.', ''));
  assert.deepEqual([enough - 0.01, enough, comfortable - 0.01, comfortable].map(says), [['smallerFilms'], ['filmWhenBusy'], ['filmWhenBusy'], ['films', 'films4k']]);
});

test('2000 houses by chance: what always holds', () => {
  const random = numbers(1);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const isHelper = (d: DeviceNow) => d.workerId !== null;
  /** How often what is said below has come up at all. */
  const seen = { refused: 0, aboveTheLimit: 0, helperThoughServerHasMore: 0, moved: 0, movedToLess: 0 };
  for (let i = 0; i < 2000; i++) {
    const above = random() < 0.3;
    /** In every other house nobody has enough to be comfortable. */
    const upTo = i % 2 ? 1 : 2.6;
    const make = (workerId: string | null, isCard: boolean): DeviceNow => {
      // Films and speed go together, so that what a device has to spare lies around the limits.
      const others = Math.floor(random() * 5);
      const speed = (0.4 + random() * upTo) * (others + 1);
      return {
        id: `${workerId ?? 'server'} ${isCard ? 'card' : 'processor'}`, workerId, card: isCard, speed, free: isCard || !workerId ? 1 : 0.7 + random() * 0.3,
        films: Array.from({ length: others }, () => ({ speed: speed * (0.8 + random() * 0.4), above1080: random() < 0.1 })), onlyWhenBusy: !!workerId && random() < 0.15,
      };
    };
    const computers = [null, ...['A', 'B', 'C'].slice(0, Math.floor(random() * 4))];
    const devices = computers.flatMap((c) => [...(random() < 0.9 ? [make(c, false)] : []), ...(random() < 0.4 ? [make(c, true)] : [])]);
    if (!devices.length) devices.push(make(null, false));
    const line = (): Line => ({ mbps: pick([null, 94, 300, 940]), usedMbps: Math.floor(random() * 5) * FILM_MBPS });
    const q = question(devices, {
      film: { above1080: above, mbps: FILM_MBPS }, lines: new Map(computers.flatMap((c) => (c ? [[c, line()]] : []))), serverLine: line(), serverRoom: random() < 0.6 ? 'yes' : 'no',
    });
    const all = (d: DeviceNow) => toSpare(d, q).all;
    const hint = `house ${i}: ${JSON.stringify({ ...q, lines: [...q.lines] })}`;

    const place = whoConverts(q);
    assert.deepEqual(inOrder(q)[0] ?? null, place, hint);
    if (!place) seen.refused++;
    // At its first skip nothing else has changed, so it stays.
    else assert.equal(atSkip(on(devices.find((d) => d.id === place.id)!), q), null, `from ${place.id}, where it has just been put, in ${hint}`);
    if (devices.some((d) => !isHelper(d))) {
      const kept = whoConverts({ ...q, film: { ...q.film, playing: true } });
      assert.ok(kept, `a film that is playing is refused in ${hint}`);
      if (!place) seen.aboveTheLimit++;
    }

    // Below what is comfortable a helper gets a film only from a server that doesn't do it well enough, or has at most 1.25 times as much.
    const chosen = devices.find((d) => d.id === place?.id);
    if (place && chosen && isHelper(chosen) && place.step !== 3 && q.serverRoom === 'yes') {
      const wellEnough = (d: DeviceNow) => all(d) >= (!d.card && (above || d.films.some((f) => f.above1080)) ? 1.3 : 1);
      for (const d of devices) if (!isHelper(d) && (place.step === 5 || wellEnough(d))) {
        assert.ok(all(d) <= 1.25 * place.toSpare + 1e-9, `${place.id} though ${d.id} has ${all(d)} in ${hint}`);
        if (all(d) > place.toSpare) seen.helperThoughServerHasMore++;
      }
    }

    // A film that runs on one of them, whose computer may take no new films by now.
    const own = pick(devices);
    const here = on(own, { takesNew: isHelper(own) ? random() < 0.7 : q.serverRoom === 'yes', movedAway: random() < 0.3 });
    const next = atSkip(here, q);
    if (!next) continue;
    seen.moved++;
    if (next.toSpare <= all(own)) {
      seen.movedToLess++;
      assert.ok(!here.takesNew || here.movedAway, `${own.id} has ${all(own)}, ${next.id} only ${next.toSpare} in ${hint}`);
    }
    // At the next skip nothing else has changed. (A helper that takes no new films is offered only to a film that is on it.)
    const later = here.takesNew || !isHelper(own) ? q : { ...q, devices: devices.filter((d) => d !== own) };
    const there = devices.find((d) => d.id === next.id)!;
    for (const movedAway of [false, here.movedAway]) {
      assert.equal(atSkip(on(there, { takesNew: isHelper(there) || q.serverRoom === 'yes', movedAway }), later), null, `from ${own.id} to ${next.id}, and on again in ${hint}`);
    }
  }
  for (const [what, times] of Object.entries(seen)) assert.ok(times >= 10, `${what}: only ${times} times, so this has shown little`);
});
