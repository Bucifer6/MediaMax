// Movie Match deck paging on the swipe page (src/utils/matchDeck.ts): positions never move, a card taken out of the
// deck never makes the page skip a card, and an empty hand while the server waits for a vote reloads once from the
// cursor instead of "Loading cards…" for ever (run: npm test -w web).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DECK_PAGE, deckLoad, deckSpot, deckThrough, freshCards, mergeDeck, nextDeckOffset } from '../src/utils/matchDeck.ts';

type Card = { id: string };

/**
 * A server holding a deck of `size` positions. Cards in `gone` have been taken out: they keep their place, are not sent,
 * and a vote on them is taken and ignored. `next`: whether the server reports where the next page starts.
 */
function server(size: number, gone: Set<string>, next = true) {
  const deck = Array.from({ length: size }, (_, i) => `c${i}`);
  const votes = new Set<string>();
  const state = () => {
    const i = deck.findIndex((id) => !gone.has(id) && !votes.has(id));
    return { myCursor: i < 0 ? deck.length : i, deckSize: deck.length };
  };
  const page = (from: number) => {
    const ids = deck.slice(from, from + DECK_PAGE);
    const cards = ids.filter((id) => !gone.has(id)).map((id) => ({ id }));
    const myVotes = Object.fromEntries(cards.filter((c) => votes.has(c.id)).map((c) => [c.id, 'no' as const]));
    return { offset: from, total: deck.length, cards, myVotes, ...(next ? { next: from + ids.length } : {}) };
  };
  return { deck, state, page, vote: (id: string) => void (gone.has(id) || votes.add(id)) };
}

/** The page's load effect and the member swiping, until nothing is left to do; `fail` holds votes that don't count. */
function swipe(srv: ReturnType<typeof server>, start: { cards: Card[]; offset: number }, fail = new Set<string>()) {
  let { cards, offset } = start;
  let spent: string | null = null;
  const swiped: string[] = [];
  for (let steps = 0; ; steps++) {
    assert.ok(steps < 500, 'the page settles');
    const step = deckLoad(srv.state(), cards.length, offset, false, spent);
    if (step) {
      const d = srv.page(step.from);
      cards = mergeDeck(cards, d, step.replace);
      offset = nextDeckOffset(d);
      if (step.replace && !freshCards(d).length) spent = deckSpot({ myCursor: step.from, deckSize: d.total });
      continue;
    }
    const top = cards.shift();
    if (!top) break;
    swiped.push(top.id);
    if (fail.delete(top.id)) continue; // a vote that failed (the card has left the hand)
    srv.vote(top.id);
  }
  return { swiped, offset, through: deckThrough(srv.state(), cards.length, offset, spent) };
}

test('the next page starts at the end of the slice read; without `next`, after the cards sent', () => {
  assert.equal(nextDeckOffset({ offset: 20, next: 40, cards: [{ id: 'a' }] as never }), 40);
  assert.equal(nextDeckOffset({ offset: 20, cards: [{ id: 'a' }, { id: 'b' }] as never }), 22);
});

test('what to load: the next page, else one reload from the cursor per place', () => {
  const s = { myCursor: 25, deckSize: 30 };
  assert.equal(deckLoad(s, 5, 0, false, null), null, 'enough cards in hand');
  assert.deepEqual(deckLoad(s, 4, 20, false, null), { from: 25, replace: false });
  assert.deepEqual(deckLoad({ myCursor: 3, deckSize: 30 }, 0, 20, false, null), { from: 20, replace: false });
  assert.deepEqual(deckLoad(s, 0, 30, false, null), { from: 25, replace: true });
  assert.equal(deckLoad(s, 1, 30, false, null), null, 'a card still to swipe');
  assert.equal(deckLoad(s, 0, 30, true, null), null, 'a vote on its way');
  assert.equal(deckLoad(s, 0, 30, false, deckSpot(s)), null, 'already came back empty from here');
  assert.deepEqual(deckLoad(s, 0, 30, false, deckSpot({ myCursor: 25, deckSize: 20 })), { from: 25, replace: true }, 'the deck changed since');
  assert.equal(deckLoad({ myCursor: 30, deckSize: 30 }, 0, 30, false, null), null, 'through the deck');
});

test('through the deck, or nothing left this member can be sent', () => {
  assert.equal(deckThrough({ myCursor: 30, deckSize: 30 }, 0, 30, null), true);
  assert.equal(deckThrough({ myCursor: 30, deckSize: 30 }, 1, 30, null), false, 'a card in hand');
  assert.equal(deckThrough({ myCursor: 25, deckSize: 30 }, 0, 30, null), false, 'loading cards');
  assert.equal(deckThrough({ myCursor: 25, deckSize: 30 }, 0, 30, deckSpot({ myCursor: 25, deckSize: 30 })), true);
  assert.equal(deckThrough({ myCursor: 25, deckSize: 30 }, 0, 20, deckSpot({ myCursor: 25, deckSize: 30 })), false, 'pages still to load');
});

test('a page adds its fresh cards after the hand, each once; a reload replaces the hand', () => {
  const d = { cards: [{ id: 'b' }, { id: 'c' }, { id: 'd' }], myVotes: { c: 'yes' } };
  assert.deepEqual(mergeDeck([{ id: 'a' }, { id: 'b' }], d, false).map((c) => c.id), ['a', 'b', 'd']);
  assert.deepEqual(mergeDeck([{ id: 'a' }], d, true).map((c) => c.id), ['b', 'd']);
});

test('cards taken out behind the page read never make it skip a card', () => {
  const gone = new Set<string>();
  const srv = server(60, gone);
  // Two pages in hand (deck positions 0–39), then cards in hand and further on are taken out.
  const hand = [...srv.page(0).cards, ...srv.page(20).cards];
  for (const id of ['c25', 'c31', 'c44']) gone.add(id);
  const r = swipe(srv, { cards: hand, offset: 40 });
  assert.deepEqual(r.swiped.filter((id) => !gone.has(id)), srv.deck.filter((id) => !gone.has(id)), 'every card left, once, in deck order');
  assert.ok(r.through);
});

test('a vote that failed: the card comes back from the cursor once, then the member gets to the end', () => {
  const srv = server(30, new Set());
  const r = swipe(srv, { cards: [], offset: 0 }, new Set(['c12']));
  assert.equal(r.swiped.filter((id) => id === 'c12').length, 2, 'shown again');
  assert.deepEqual(srv.state(), { myCursor: 30, deckSize: 30 });
  assert.ok(r.through);
});

test('an older server without `next`: the page starts early, never skips, and settles', () => {
  const gone = new Set(['c5', 'c25']);
  const srv = server(30, gone, false);
  const r = swipe(srv, { cards: [], offset: 0 });
  assert.deepEqual(r.swiped, srv.deck.filter((id) => !gone.has(id)));
  assert.ok(r.through);
});
