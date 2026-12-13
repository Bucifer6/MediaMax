// Movie Match deck paging on the swipe screen (src/utils/matchDeck.ts): a card the member can no longer open never
// makes the screen reload the deck over and over (run: npm test in apps/mobile).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DECK_PAGE, deckLoad, deckSpot, deckThrough, nextDeckOffset } from '../src/utils/matchDeck.ts';

/**
 * A server holding a deck of `size` cards, some of which this member can no longer open (`dead`). `prunes`: the
 * current server, which takes such cards out of the deck when their page is fetched; else an older one, which only
 * leaves them out of the page.
 */
function server(size, dead, prunes) {
  let deck = Array.from({ length: size }, (_, i) => `c${i}`);
  const votes = new Set();
  const state = () => {
    const i = deck.findIndex((id) => !votes.has(id));
    return { myCursor: i < 0 ? deck.length : i, deckSize: deck.length };
  };
  const page = (from) => {
    let ids = deck.slice(from, from + DECK_PAGE);
    if (prunes && ids.some((id) => dead.has(id))) {
      deck = deck.filter((id) => !dead.has(id));
      ids = deck.slice(from, from + DECK_PAGE);
    }
    const myVotes = Object.fromEntries(ids.filter((id) => votes.has(id)).map((id) => [id, 'no']));
    return { offset: Math.min(from, deck.length), total: deck.length, cards: ids.filter((id) => !dead.has(id)), myVotes };
  };
  return { state, page, vote: (id) => votes.add(id) };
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

test('the next page starts at the end of the slice asked for, never further back', () => {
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

test('the current server takes the card out of the deck: the member gets to the end', () => {
  const srv = server(30, new Set(['c3', 'c25']), true);
  const r = swipe(srv);
  assert.equal(r.loads, 2);
  assert.deepEqual(srv.state(), { myCursor: 28, deckSize: 28 });
  assert.equal(r.offset, 28);
  assert.equal(r.through, true);
});
