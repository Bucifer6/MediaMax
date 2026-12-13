// Movie Match deck paging on the swipe screen (src/utils/matchDeck.ts): a card the member can no longer open never
// makes the screen reload the deck over and over (run: npm test in apps/mobile).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DECK_PAGE, deckLoad, deckSpot, deckThrough, nextDeckOffset } from '../src/utils/matchDeck.ts';

/**
 * A server holding a deck of `size` cards, some of which this member can no longer open (`dead`). `current`: the
 * current server, which takes such a card out of the deck for everyone when its page is fetched (it keeps its place,
 * is never sent again, and cursors pass it) and says where the next page starts; else an older one, which only leaves
 * them out of the page.
 */
function server(size, dead, current) {
  const deck = Array.from({ length: size }, (_, i) => `c${i}`);
  const gone = new Set();
  const votes = new Set();
  const state = () => {
    const i = deck.findIndex((id) => !gone.has(id) && !votes.has(id));
    return { myCursor: i < 0 ? deck.length : i, deckSize: deck.length };
  };
  const page = (from) => {
    const ids = deck.slice(from, from + DECK_PAGE);
    if (current) for (const id of ids) if (dead.has(id)) gone.add(id);
    const cards = ids.filter((id) => !dead.has(id) && !gone.has(id));
    const myVotes = Object.fromEntries(cards.filter((id) => votes.has(id)).map((id) => [id, 'no']));
    return { offset: from, total: deck.length, cards, myVotes, ...(current ? { next: from + ids.length } : {}) };
  };
  return { deck, gone, state, page, vote: (id) => votes.add(id) };
}

/** The screen's load effect, run until it stops asking for pages; the member votes on every card they are sent. */
function swipe(srv, start = { cards: [], offset: 0, spent: null }) {
  let { cards, offset, spent } = start;
  let loads = 0;
  for (let step; (step = deckLoad(srv.state(), cards.length, offset, false, spent)); ) {
    assert.ok(++loads <= 10, 'the screen stops loading');
    const r = srv.page(step.from);
    const fresh = r.cards.filter((c) => !r.myVotes[c]);
    cards = step.replace ? fresh : [...cards, ...fresh.filter((c) => !cards.includes(c))];
    offset = nextDeckOffset(r);
    if (step.replace && !fresh.length) spent = deckSpot(step.from, r.total);
    for (const c of cards) srv.vote(c);
    cards = [];
  }
  return { loads, offset, spent, through: deckThrough(srv.state(), offset, spent) };
}

test('the next page starts at the end of the slice read, never further back', () => {
  assert.equal(nextDeckOffset({ offset: 0, total: 60, next: 20 }), 20, 'as the server says');
  assert.equal(nextDeckOffset({ offset: 25, total: 30, next: 30 }), 30);
  // Older servers: the end of the slice asked for.
  assert.equal(nextDeckOffset({ offset: 0, total: 60 }), DECK_PAGE);
  assert.equal(nextDeckOffset({ offset: 25, total: 30 }), 30, 'four cards sent out of five asked for');
  assert.equal(nextDeckOffset({ offset: 30, total: 29 }), 29, 'the deck got smaller');
});

test('what to load: the next page, else one reload from the cursor per spot', () => {
  const s = { myCursor: 25, deckSize: 30 };
  assert.equal(deckLoad(s, 4, 0, false, null), null, 'enough cards in hand');
  assert.deepEqual(deckLoad(s, 0, 20, false, null), { from: 25, replace: false });
  assert.deepEqual(deckLoad(s, 0, 30, false, null), { from: 25, replace: true });
  assert.equal(deckLoad(s, 1, 30, false, null), null, 'a card still to swipe');
  assert.equal(deckLoad(s, 0, 30, true, null), null, 'a vote on its way');
  assert.equal(deckLoad(s, 0, 30, false, deckSpot(25, 30)), null, 'already came back empty from here');
  assert.deepEqual(deckLoad(s, 0, 30, false, deckSpot(25, 20)), { from: 25, replace: true }, 'the deck changed since');
  assert.equal(deckLoad({ myCursor: 30, deckSize: 30 }, 0, 30, false, null), null, 'through the deck');
});

test('through the deck, or nothing left this member can be sent', () => {
  assert.equal(deckThrough({ myCursor: 30, deckSize: 30 }, 30, null), true);
  assert.equal(deckThrough({ myCursor: 25, deckSize: 30 }, 30, null), false, 'loading cards');
  assert.equal(deckThrough({ myCursor: 25, deckSize: 30 }, 30, deckSpot(25, 30)), true);
  assert.equal(deckThrough({ myCursor: 25, deckSize: 30 }, 20, deckSpot(25, 30)), false, 'pages still to load');
});

test('an older server: a card the member can no longer open stops the cursor, and the screen settles', () => {
  const srv = server(30, new Set(['c25']), false);
  const r = swipe(srv);
  assert.equal(r.loads, 3, 'two pages, then one reload from the cursor');
  assert.equal(srv.state().myCursor, 25);
  assert.equal(r.through, true, '"More cards" instead of "Loading cards…" for ever');
  // Back on the screen with every page loaded already: one reload, then nothing.
  assert.equal(swipe(srv, { cards: [], offset: 30, spent: null }).loads, 1);
});

test('the current server takes the card out of the deck, keeping its place: the member gets to the end', () => {
  const srv = server(30, new Set(['c3', 'c25']), true);
  const r = swipe(srv);
  assert.equal(r.loads, 2);
  assert.deepEqual(srv.state(), { myCursor: 30, deckSize: 30 }, 'positions stay; the cursor passes the cards taken out');
  assert.deepEqual([...srv.gone], ['c3', 'c25']);
  assert.equal(r.offset, 30);
  assert.equal(r.through, true);
});

test('cards another member takes out behind the pages read: nothing is skipped', () => {
  const srv = server(60, new Set(), true);
  // Two pages read (positions 0–39), the first swiped; then cards are taken out behind and ahead of the offset.
  for (const id of srv.page(0).cards) srv.vote(id);
  const hand = srv.page(20).cards;
  for (const id of ['c22', 'c35', 'c47']) srv.gone.add(id);
  let cards = [...hand];
  let offset = 40;
  const swiped = [];
  for (let step, n = 0; n < 50; n++) {
    if ((step = deckLoad(srv.state(), cards.length, offset, false, null))) {
      const r = srv.page(step.from);
      cards = [...cards, ...r.cards.filter((c) => !r.myVotes[c] && !cards.includes(c))];
      offset = nextDeckOffset(r);
    } else if (cards.length) {
      const c = cards.shift();
      swiped.push(c);
      srv.vote(c);
    } else break;
  }
  assert.deepEqual(swiped.filter((c) => !srv.gone.has(c)), srv.deck.slice(20).filter((c) => !srv.gone.has(c)), 'every card left from position 20 on, once, in order');
  assert.deepEqual(srv.state(), { myCursor: 60, deckSize: 60 });
});
