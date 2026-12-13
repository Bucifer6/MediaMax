/**
 * Movie Match paging against the real service: deck positions never move during a session. A card taken out (a member
 * can no longer open it, or a stricter profile joins) keeps its place, is never sent again, takes a vote without
 * effect and counts as passed, so every client keeps paging right while others are part-way through the deck: the web
 * page and the current app (with their own paging helpers), and the 1.0.28 / 1.0.29 app already on phones (its paging
 * rules, from its swipe screen). Each simulated client only knows what the server tells it: its own responses and the
 * match.state events it is sent.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Item, MatchDeckResponse, MatchSessionState, MatchVote, ServerEvent } from '@mediamax/shared';

const { db } = await import('../src/db.ts');
const auth = await import('../src/services/auth.ts');
const profiles = await import('../src/services/profiles.ts');
const match = await import('../src/services/decide/match.ts');
const { events } = await import('../src/services/events.ts');
const web = await import('../../web/src/utils/matchDeck.ts');
const app = await import('../../apps/mobile/src/utils/matchDeck.ts');
const { appendNew } = await import('../../apps/mobile/src/utils/paging.ts');

const now = new Date().toISOString();
db.insert('libraries', { id: 'lib-m', name: 'Movies', type: 'movies', paths: '[]', created_at: now });
for (let i = 0; i < 120; i++) {
  const id = `m-${String(i).padStart(3, '0')}`;
  db.insert('items', { id, library_id: 'lib-m', type: 'movie', title: id, sort_title: id, content_rating: i % 3 === 0 ? 'R' : 'PG', added_at: now, updated_at: now, genres: '["Comedy"]', community_rating: 5 + (i % 5) });
}
const isR = (id: string) => db.get<{ r: string }>('SELECT content_rating r FROM items WHERE id = ?', id)?.r === 'R';

const host = (await auth.createUser({ username: 'host', password: 'pass1234' })).id;
const friend = (await auth.createUser({ username: 'friend', password: 'pass1234' })).id;
const third = (await auth.createUser({ username: 'third', password: 'pass1234' })).id;
const kid = (await profiles.createProfile(auth.getUser(host), host, { displayName: 'Kiddo', isKids: true })).id;
const U = (id: string) => auth.getUser(id);

/** A member's rating cap goes down to PG mid-session (R cards are then out of their reach) until `restore`. */
const capToPg = (uid: string) => db.run('UPDATE users SET max_rating = ? WHERE id = ?', 'PG', uid);
const restoreCap = (uid: string) => db.run('UPDATE users SET max_rating = NULL WHERE id = ?', uid);

function session(seed: number, ...members: string[]): { id: string; code: string } {
  match._resetMatches();
  const st = match.createMatch(U(host), null, { kind: 'movies', unwatchedByAll: false, seed } as never);
  for (const m of members) match.joinMatch(U(m), st.code);
  return { id: st.id, code: st.code };
}

/** The cards still in the deck, in deck order (read as the host, who may open every card). */
function liveDeck(sid: string): string[] {
  const out: string[] = [];
  for (let from = 0, total = 1; from < total; ) {
    const r = match.matchDeck(U(host), sid, from, 60);
    out.push(...r.cards.map((c) => c.id));
    total = r.total;
    from = r.next!;
  }
  return out;
}

/** The card at each deck position (null: taken out), read as the host. */
const positions = (sid: string) => Array.from({ length: match.getMatch(U(host), sid).deckSize }, (_, i) => match.matchDeck(U(host), sid, i, 1).cards[0]?.id ?? null);

/* ------------------------------ simulated clients ------------------------------ */

type Kind = 'web' | 'app' | 'app-1.0.29';
interface Client {
  kind: Kind;
  uid: string;
  sid: string;
  state: MatchSessionState;
  /** New state objects received (vote answers, refreshes, match.state events): each re-runs the load effect. */
  version: number;
  inbox: ServerEvent[];
  cards: Item[];
  offset: number;
  spent: string | null;
  lastEffect: string;
  /** The member's vote on every card. */
  says: MatchVote;
  /** Cards voted on, in the order swiped (a vote on a card that was taken out meanwhile included). */
  swiped: string[];
  refused: number;
  loads: number;
  loadsInARow: number;
  maxLoadsInARow: number;
}

let device = 0;
/** A member opens the swipe screen: the session, then a page from their cursor (as every client does). */
function open(kind: Kind, uid: string, sid: string, says: MatchVote = 'no'): Client {
  const inbox: ServerEvent[] = [];
  events.add({ id: `sim-${++device}`, userId: uid, isAdmin: false, deviceRowId: `sim-${device}`, deviceName: kind, platform: 'web', remoteState: null, send: (e: ServerEvent) => inbox.push(e) } as never);
  const c: Client = { kind, uid, sid, state: match.getMatch(U(uid), sid), version: 1, inbox, cards: [], offset: 0, spent: null, lastEffect: '', says, swiped: [], refused: 0, loads: 0, loadsInARow: 0, maxLoadsInARow: 0 };
  load(c, c.state.myCursor, true);
  return c;
}

function setState(c: Client, s: MatchSessionState) {
  c.state = s;
  c.version++;
}

function load(c: Client, from: number, replace: boolean) {
  answer(c, match.matchDeck(U(c.uid), c.sid, from, web.DECK_PAGE), from, replace);
}

/** A page answer reaching the screen (it may have been served a while before). */
function answer(c: Client, r: MatchDeckResponse, from: number, replace: boolean) {
  c.loads++;
  c.maxLoadsInARow = Math.max(c.maxLoadsInARow, ++c.loadsInARow);
  const fresh = r.cards.filter((x) => !r.myVotes[x.id]);
  if (c.kind === 'web') {
    c.cards = web.mergeDeck(c.cards, r, replace);
    c.offset = web.nextDeckOffset(r);
    if (replace && !fresh.length) c.spent = web.deckSpot({ myCursor: from, deckSize: r.total });
  } else if (c.kind === 'app') {
    c.cards = replace ? fresh : appendNew(c.cards, fresh);
    c.offset = app.nextDeckOffset(r);
    if (replace && !fresh.length) c.spent = app.deckSpot(from, r.total);
  } else {
    // 1.0.28 / 1.0.29: offset = r.offset + r.cards.length, fresh cards appended without repeats.
    c.cards = replace ? fresh : [...c.cards, ...fresh.filter((x) => !c.cards.some((y) => y.id === x.id))];
    c.offset = r.offset + r.cards.length;
  }
}

/** The screen's load effect: the page it asks for, if any. */
function wants(c: Client): { from: number; replace: boolean } | null {
  const s = c.state;
  if (c.kind === 'web') return web.deckLoad(s, c.cards.length, c.offset, false, c.spent);
  if (c.kind === 'app') return app.deckLoad(s, c.cards.length, c.offset, false, c.spent);
  if (c.cards.length >= 4) return null;
  if (c.offset < s.deckSize) return { from: Math.max(c.offset, s.myCursor), replace: false };
  if (!c.cards.length && s.myCursor < s.deckSize) return { from: s.myCursor, replace: true };
  return null;
}

/** What the screen shows with no card left: "You're through the deck" (else "Loading cards…"). */
function through(c: Client): boolean {
  if (c.cards.length) return false;
  if (c.kind === 'web') return web.deckThrough(c.state, 0, c.offset, c.spent);
  if (c.kind === 'app') return app.deckThrough(c.state, c.offset, c.spent);
  return c.state.myCursor >= c.state.deckSize;
}

function swipe(c: Client) {
  const item = c.cards[0];
  c.cards = c.cards.slice(1);
  c.loadsInARow = 0;
  try {
    const r = match.voteMatch(U(c.uid), c.sid, item.id, c.says);
    c.swiped.push(item.id);
    setState(c, r.state);
  } catch {
    c.refused++;
    // web: a toast and the session fetched again; current app: a 400 drops the card; 1.0.28 / 1.0.29: back on top.
    if (c.kind === 'app-1.0.29') c.cards = [item, ...c.cards];
    else setState(c, match.getMatch(U(c.uid), c.sid));
  }
}

/** The match.state events sent to this screen so far. */
function deliver(c: Client) {
  for (const e of c.inbox.splice(0)) if (e.type === 'match.state' && e.session.id === c.sid) setState(c, e.session);
}

/** The inputs of the screen's load effect: React runs it again only when one of them changed. */
const effectKey = (c: Client) => `${c.version}|${c.cards.length}|${c.offset}|${c.spent}`;

/** One thing the member does: a page the screen asks for, else a swipe; false when there is nothing to do. */
function step(c: Client): boolean {
  deliver(c);
  const key = effectKey(c);
  if (key !== c.lastEffect) {
    c.lastEffect = key;
    const next = wants(c);
    if (next) {
      load(c, next.from, next.replace);
      return true;
    }
  }
  if (!c.cards.length) return false;
  swipe(c);
  return true;
}

function until(c: Client, done: (c: Client) => boolean) {
  for (let i = 0; !done(c); i++) {
    assert.ok(i < 500 && step(c), `${c.kind} gets there`);
  }
}

/** Everyone swipes (in turns) until nobody has anything left to do. */
function run(...clients: Client[]) {
  for (let i = 0; ; i++) {
    assert.ok(i < 3000, 'the clients settle (nobody loads or swipes for ever)');
    let busy = false;
    for (const c of clients) busy = step(c) || busy;
    if (!busy) return;
  }
}

/** Through the deck on the server and on the screen, every card still in the deck swiped once and in deck order. */
function finished(c: Client) {
  const live = liveDeck(c.sid);
  const s = match.getMatch(U(c.uid), c.sid);
  assert.equal(c.refused, 0, `${c.kind}: no vote refused`);
  assert.equal(s.myCursor, s.deckSize, `${c.kind}: through the deck`);
  assert.ok(s.members.find((m) => m.userId === c.uid)!.done, `${c.kind}: done`);
  assert.ok(through(c), `${c.kind}: the screen says "You're through the deck", not "Loading cards…"`);
  assert.equal(new Set(c.swiped).size, c.swiped.length, `${c.kind}: no card swiped twice`);
  const inDeck = new Set(live);
  assert.deepEqual(c.swiped.filter((id) => inDeck.has(id)), live, `${c.kind}: every card left in the deck, in deck order`);
  assert.ok(c.maxLoadsInARow <= 8, `${c.kind}: no reload loop (${c.maxLoadsInARow} pages in a row)`);
}

/* ------------------------------------ tests ------------------------------------ */

for (const kind of ['web', 'app', 'app-1.0.29'] as const) {
  test(`${kind}: a member who already holds cards that another member then takes out keeps every other card and gets to the end`, () => {
    const { id } = session(21, friend);
    const h = open(kind, host, id);
    // Two pages read: the host holds cards from the second one.
    until(h, (c) => c.offset >= 40);
    const doomed = h.cards.map((c) => c.id).filter(isR);
    assert.ok(doomed.length >= 2, 'R cards in hand, read before they go');
    const before = positions(id);
    capToPg(friend);
    try {
      // The friend's app pages past them: they go for everyone, behind the host's offset.
      const f = open('app', friend, id);
      until(f, (c) => c.offset >= 60);
      const live = new Set(liveDeck(id));
      assert.ok(doomed.every((d) => !live.has(d)), 'taken out');
      assert.ok(doomed.every((d) => h.cards.some((c) => c.id === d)), 'still in the host\'s hand');
      const after = positions(id);
      before.forEach((was, i) => assert.equal(after[i], isR(was!) && i < 60 ? null : was, `position ${i} keeps its card (or none, where an R card went)`));
      run(h, f);
      finished(h);
      finished(f);
      assert.ok(doomed.every((d) => h.swiped.includes(d)), 'the host swiped them: taken and ignored');
      assert.ok(!f.swiped.some(isR), 'the friend is never sent a card out of their reach');
    } finally {
      restoreCap(friend);
    }
  });

  test(`${kind}: the member who can no longer open a card is never stuck on it`, () => {
    const { id } = session(22, friend);
    const h = open('web', host, id);
    const f = open(kind, friend, id);
    until(f, (c) => c.swiped.length >= 3);
    // Their rating cap goes down with a page in hand: what they hold stays theirs to swipe, nothing later reaches them.
    const held = new Set([...f.swiped, ...f.cards.map((c) => c.id)]);
    capToPg(friend);
    try {
      run(h, f);
      finished(f);
      finished(h);
      assert.ok(f.swiped.filter(isR).every((d) => held.has(d)), 'no R card sent after the cap went down');
      assert.ok(liveDeck(id).filter(isR).every((d) => held.has(d)), 'every other R card left the deck for everyone');
    } finally {
      restoreCap(friend);
    }
  });
}

test('a stricter profile joining mid-session keeps deck positions for members already paging', () => {
  const { id, code } = session(23, friend, third);
  const h = open('web', host, id);
  const f = open('app-1.0.29', friend, id);
  const t = open('app', third, id);
  for (const c of [h, f, t]) until(c, (x) => x.offset >= 40);
  const before = positions(id);
  const held = [...h.cards, ...f.cards, ...t.cards].map((c) => c.id).filter(isR);
  assert.ok(held.length > 0, 'R cards in hands');
  match.joinMatch(U(kid), code);
  const after = positions(id);
  assert.ok(after.length >= before.length);
  before.forEach((was, i) => assert.equal(after[i], isR(was!) ? null : was, `position ${i}: the same card, or none where an R card was`));
  assert.ok(after.slice(before.length).every((x) => x && !isR(x)), 'cards added at the end are fine for the kid');
  const k = open('app', kid, id);
  run(h, f, t, k);
  for (const c of [h, f, t, k]) finished(c);
  assert.ok(!k.swiped.some(isR));
});

test('a match stays a match when its card goes; a card that went can never become one', () => {
  const { id } = session(24, friend);
  const page = match.matchDeck(U(host), id, 0, 20).cards.map((c) => c.id);
  const [matchedR, laterR] = page.filter(isR);
  // Host and friend agree on an R card; the host also says yes to a later R card.
  match.voteMatch(U(host), id, matchedR, 'yes');
  assert.equal(match.voteMatch(U(friend), id, matchedR, 'yes').match?.itemId, matchedR);
  match.voteMatch(U(host), id, laterR, 'yes');
  const h = open('web', host, id, 'yes');
  const f = open('app', friend, id, 'yes');
  assert.ok(f.cards.some((c) => c.id === laterR), 'the friend holds the later card');
  capToPg(friend);
  try {
    // The friend's phone reads the deck again: both R cards are out of their reach now.
    match.matchDeck(U(friend), id, 0, 20);
    const live = liveDeck(id);
    assert.ok(!live.includes(matchedR) && !live.includes(laterR), 'both left the deck');
    const m = match.matchResults(U(host), id).find((x) => x.itemId === matchedR);
    assert.ok(m, 'the match is still found');
    assert.equal(m!.yes, 2, 'with its votes');
    assert.ok(match.getMatch(U(host), id).matches.some((x) => x.itemId === matchedR));
    assert.ok(!match.matchResults(U(friend), id).some((x) => x.itemId === matchedR), 'not shown to the member who may not open it');
    // Everyone says yes to everything from here; the friend's yes to the later card, still in hand, is taken and ignored.
    run(h, f);
    assert.ok(f.swiped.includes(laterR));
    assert.equal(match.voteMatch(U(host), id, laterR, 'yes').match, null);
    const results = match.matchResults(U(host), id).map((x) => x.itemId);
    assert.ok(!results.includes(laterR), 'a card that went never becomes a match');
    const left = liveDeck(id);
    assert.ok(results.length > 1 && results.every((x) => x === matchedR || left.includes(x)), 'matches: the one found before, and cards still in the deck');
    assert.throws(() => match.voteMatch(U(host), id, 'never-dealt', 'yes'), /not in this deck/, 'a card never in the deck is still refused');
    finished(h);
    finished(f);
  } finally {
    restoreCap(friend);
  }
});

test('the deck is topped up when the cards left to swipe run low, cards taken out not counted', () => {
  const { id } = session(25, friend);
  const deck = match.matchDeck(U(host), id, 0, 60).cards.map((c) => c.id);
  assert.equal(deck.length, 60);
  // A place with more than 10 deck positions ahead but 10 or fewer cards once the R ones are out.
  const at = [...Array(50).keys()].reverse().find((i) => deck.slice(i).filter((x) => !isR(x)).length <= 10);
  assert.ok(at !== undefined, 'such a place in the deck');
  for (const c of deck.slice(0, at)) match.voteMatch(U(host), id, c, 'no');
  assert.equal(match.getMatch(U(host), id).deckSize, 60, 'not topped up yet: more than 10 cards ahead');
  capToPg(friend);
  try {
    match.matchDeck(U(friend), id, at, 60);
    assert.equal(match.getMatch(U(host), id).deckSize, 90, 'topped up once the R cards ahead are out');
  } finally {
    restoreCap(friend);
  }
});

/* ------------------------- requests answered out of turn ------------------------- */

/** Deletes items from the library for the length of `fn` (the rows are put back after, for the tests that follow). */
function withDeleted(ids: string[], fn: () => void) {
  const rows = ids.map((id) => db.get<Record<string, unknown>>('SELECT * FROM items WHERE id = ?', id)!);
  for (const id of ids) db.run('DELETE FROM items WHERE id = ?', id);
  try {
    fn();
  } finally {
    for (const r of rows) db.insert('items', r as never);
  }
}

for (const kind of ['web', 'app', 'app-1.0.29'] as const) {
  test(`${kind}: a page of cards that all went, answered after the state it broadcast, does not leave the screen on "Loading cards…"`, () => {
    const { id } = session(26, friend);
    const f = open(kind, friend, id);
    assert.equal(f.cards.length, 20);
    // Positions 20 to 39 are deleted (a library clean-up) before anyone reads them again.
    withDeleted(match.matchDeck(U(host), id, 20, 20).cards.map((c) => c.id), () => {
      while (f.cards.length > 3) swipe(f);
      // Three cards left: the screen asks for the page at 20 ...
      deliver(f);
      f.lastEffect = effectKey(f);
      const req = wants(f);
      assert.deepEqual(req, { from: 20, replace: false });
      // ... and the last three swipes are answered while it loads.
      while (f.cards.length) swipe(f);
      const r = match.matchDeck(U(friend), id, req!.from, web.DECK_PAGE);
      assert.equal(r.cards.length, 0, 'every card of the page went');
      assert.equal(r.next, 40);
      assert.equal(r.offset + r.cards.length, r.next, 'offset + cards sent is where the next page starts');
      // The state that request broadcast reaches the screen first: its effect runs while the page is still loading, so
      // it asks for nothing. Then the (empty) page arrives.
      deliver(f);
      f.lastEffect = effectKey(f);
      answer(f, r, req!.from, req!.replace);
      run(f);
      finished(f);
    });
  });

  test(`${kind}: a card swiped while the next page is on its way is not sent back with that page`, () => {
    const { id } = session(27, friend, third);
    capToPg(third);
    try {
      // The third member's phone reads the first page: its R cards go for everyone.
      match.matchDeck(U(third), id, 0, web.DECK_PAGE);
      const f = open(kind, friend, id);
      const r0 = match.matchDeck(U(friend), id, 0, web.DECK_PAGE);
      assert.ok(r0.cards.length < 20, 'cards taken out of the first page');
      assert.equal(r0.offset + r0.cards.length, r0.next);
      while (f.cards.length > 3) swipe(f);
      deliver(f);
      f.lastEffect = effectKey(f);
      const req = wants(f)!;
      assert.equal(req.from, 20, 'the next page starts after the first');
      // The user swipes the next card before the page request is served; the vote reaches the server after it.
      const card = f.cards[0];
      f.cards = f.cards.slice(1);
      const r = match.matchDeck(U(friend), id, req.from, web.DECK_PAGE);
      setState(f, match.voteMatch(U(friend), id, card.id, f.says).state);
      f.swiped.push(card.id);
      answer(f, r, req.from, req.replace);
      assert.ok(!f.cards.some((c) => c.id === card.id), 'the card just swiped is not back in the hand');
      run(f);
      finished(f);
    } finally {
      restoreCap(third);
    }
  });
}
