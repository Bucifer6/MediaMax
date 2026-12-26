/**
 * Movie Match: deck access (libraries, rating caps, kids profiles, "unwatched by everyone"), the match rules
 * (all / majority / super like), join / leave / reconnect, events, "Play on" the host, and endpoint auth.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import type { ServerEvent } from '@mediamax/shared';

const { db } = await import('../src/db.ts');
const auth = await import('../src/services/auth.ts');
const profiles = await import('../src/services/profiles.ts');
const match = await import('../src/services/decide/match.ts');
const { seededRng } = await import('../src/services/decide/common.ts');
const { events } = await import('../src/services/events.ts');
const { buildApp } = await import('../src/app.ts');

const now = new Date().toISOString();
db.insert('libraries', { id: 'lib-m', name: 'Movies', type: 'movies', paths: '[]', created_at: now });
db.insert('libraries', { id: 'lib-x', name: 'Private', type: 'movies', paths: '[]', created_at: now });
db.insert('libraries', { id: 'lib-tv', name: 'TV', type: 'shows', paths: '[]', created_at: now });
const item = (id: string, lib: string, type: string, rating: string | null, extra: Record<string, unknown> = {}) =>
  db.insert('items', { id, library_id: lib, type, title: id, sort_title: id, content_rating: rating, added_at: now, updated_at: now, genres: '["Comedy"]', ...extra });
for (let i = 0; i < 40; i++) item(`pg-${String(i).padStart(2, '0')}`, 'lib-m', 'movie', 'PG', { community_rating: 5 + (i % 5), duration_ms: (80 + i) * 60000 });
for (let i = 0; i < 10; i++) item(`r-${i}`, 'lib-m', 'movie', 'R', { community_rating: 9 });
item('private-1', 'lib-x', 'movie', 'PG');
item('show-1', 'lib-tv', 'show', 'TV-PG');
item('show-1-s1', 'lib-tv', 'season', null, { parent_id: 'show-1', idx: 1 });
item('show-1-e1', 'lib-tv', 'episode', null, { parent_id: 'show-1-s1', grandparent_id: 'show-1', idx: 1, parent_idx: 1 });

const host = await auth.createUser({ username: 'host', password: 'pass1234' });
const friend = await auth.createUser({ username: 'friend', password: 'pass1234' });
const third = await auth.createUser({ username: 'third', password: 'pass1234' });
const fourth = await auth.createUser({ username: 'fourth', password: 'pass1234' });
const limited = await auth.createUser({ username: 'limited', password: 'pass1234', libraryIds: ['lib-m'] });
const kidProfile = await profiles.createProfile(auth.getUser(host.id), host.id, { displayName: 'Kiddo', isKids: true });
const kid = auth.getUser(kidProfile.id);

const app = await buildApp();
after(() => app.close());

// Fake WebSocket clients capture events.
const inbox = new Map<string, ServerEvent[]>();
const fakeClient = (userId: string, deviceRowId: string, deviceName = 'Device') => {
  inbox.set(deviceRowId, []);
  const c = { id: deviceRowId, userId, isAdmin: false, deviceRowId, deviceName, platform: 'web' as const, remoteState: null, send: (e: ServerEvent) => inbox.get(deviceRowId)!.push(e) };
  events.add(c);
  return c;
};

const S = (o: Partial<import('@mediamax/shared').MatchSettings> = {}) => match.normalizeSettings(o);

test('deck: only items every member may see — libraries, rating caps and kids profiles', () => {
  const all = match.buildDeck([auth.getUser(host.id)], S({ kind: 'movies' }), [], 100, seededRng(1), true);
  assert.ok(all.includes('r-0'));
  assert.ok(all.includes('private-1'));
  const withKid = match.buildDeck([auth.getUser(host.id), kid], S({ kind: 'movies' }), [], 100, seededRng(1), true);
  assert.ok(withKid.length > 0);
  assert.ok(!withKid.some((id) => id.startsWith('r-')), 'R-rated titles never reach a group with a kids profile');
  const withLimited = match.buildDeck([auth.getUser(host.id), limited], S({ kind: 'movies' }), [], 100, seededRng(1), true);
  assert.ok(!withLimited.includes('private-1'), 'a library one member cannot open is left out');
  const shows = match.buildDeck([limited], S({ kind: 'shows' }), [], 100, seededRng(1), true);
  assert.deepEqual(shows, []);
  const both = match.buildDeck([auth.getUser(host.id)], S({ kind: 'both' }), [], 100, seededRng(1), true);
  assert.ok(both.includes('show-1'));
});

test('deck: "unwatched by everyone", disliked titles, filters, size and determinism', () => {
  db.insert('user_data', { user_id: friend.id, item_id: 'pg-00', played: 1 });
  db.insert('user_data', { user_id: third.id, item_id: 'pg-01', not_interested: 1 });
  db.insert('user_data', { user_id: friend.id, item_id: 'show-1-e1', played: 1 });
  const group = [auth.getUser(host.id), auth.getUser(friend.id), auth.getUser(third.id)];
  const deck = match.buildDeck(group, S({ kind: 'both', unwatchedByAll: true }), [], 100, seededRng(2), true);
  assert.ok(!deck.includes('pg-00'), 'watched by one member');
  assert.ok(!deck.includes('show-1'), 'a show one member has started');
  assert.ok(!deck.includes('pg-01'), 'not interested');
  const keep = match.buildDeck(group, S({ kind: 'movies', unwatchedByAll: false }), [], 100, seededRng(2), true);
  assert.ok(keep.includes('pg-00'));
  const short = match.buildDeck(group, S({ kind: 'movies', maxRuntimeMin: 90 }), [], 100, seededRng(2), true);
  assert.ok(short.length > 0 && short.every((id) => (db.get<{ d: number }>('SELECT duration_ms d FROM items WHERE id = ?', id)!.d) <= 90 * 60000));
  const sixty = match.buildDeck(group, S({ unwatchedByAll: false }), [], 20, seededRng(3), true);
  assert.equal(sixty.length, 20);
  assert.equal(new Set(sixty).size, 20, 'no duplicates');
  assert.deepEqual(match.buildDeck(group, S({ unwatchedByAll: false }), [], 20, seededRng(3), true), sixty, 'same seed → same deck');
  const more = match.buildDeck(group, S({ unwatchedByAll: false }), sixty, 20, seededRng(4), true);
  assert.ok(!more.some((id) => sixty.includes(id)), 'extensions never repeat a card');
});

test('join codes: drawn at random, six characters; each person gets ten wrong ones per ten minutes', (t) => {
  match._resetMatches();
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  t.mock.method(Math, 'random', () => 0);
  const st = match.createMatch(auth.getUser(host.id), null, { kind: 'movies', unwatchedByAll: false, seed: 7 } as any);
  assert.match(st.code, /^[A-Z2-9]{6}$/);
  assert.notEqual(st.code, 'AAAAAA', 'the code does not come from Math.random');
  const wrong = st.code === 'ZZZZZZ' ? 'YYYYYY' : 'ZZZZZZ';
  const f = auth.getUser(friend.id);
  for (let i = 0; i < 10; i++) assert.throws(() => match.joinMatch(f, wrong), { statusCode: 404 });
  assert.throws(() => match.joinMatch(f, wrong), (e: any) => e.statusCode === 429 && e.retryAfter > 0);
  assert.throws(() => match.joinMatch(f, st.code), { statusCode: 429 });
  assert.equal(match.joinMatch(auth.getUser(third.id), st.code).members.length, 2, 'only for the person who guessed');
  t.mock.timers.tick(10 * 60_000 + 1);
  assert.equal(match.joinMatch(f, st.code).members.length, 3);
});

test('match rules: all, majority, super likes', () => {
  assert.equal(match.isMatch('all', 1, ['yes']), false, 'a group of one never matches');
  assert.equal(match.isMatch('all', 2, ['yes']), false);
  assert.equal(match.isMatch('all', 2, ['yes', 'super']), true);
  assert.equal(match.isMatch('all', 3, ['yes', 'yes', 'no']), false);
  assert.equal(match.isMatch('majority', 3, ['yes', 'yes']), true);
  assert.equal(match.isMatch('majority', 4, ['yes', 'yes']), false, 'exactly half is not a majority');
  assert.equal(match.isMatch('majority', 4, ['super', 'yes', 'no', 'no']), true, 'a super like counts twice');
  assert.equal(match.isMatch('majority', 2, ['super']), false, 'needs two different people');
  assert.equal(match.enthusiasm(2, 1, 1), 3);
});

test('session: create, join by code, same deck order, vote → "It\'s a match!" event to everyone, results ranked', async () => {
  match._resetMatches();
  const hostDev = fakeClient(host.id, 'dev-host-tv', 'Living room TV');
  fakeClient(friend.id, 'dev-friend');
  const st = match.createMatch(auth.getUser(host.id), { rowId: 'dev-host-tv', name: 'Living room TV' }, { kind: 'movies', unwatchedByAll: false, seed: 7 } as any);
  assert.match(st.code, /^[A-Z2-9]{6}$/);
  assert.equal(st.hostDeviceOnline, true);
  assert.ok(st.deckSize >= 40);
  const joined = match.joinMatch(auth.getUser(friend.id), st.code.toLowerCase());
  assert.equal(joined.members.length, 2);
  const d1 = match.matchDeck(auth.getUser(host.id), st.id, 0, 10).cards.map((c) => c.id);
  const d2 = match.matchDeck(auth.getUser(friend.id), st.id, 0, 10).cards.map((c) => c.id);
  assert.deepEqual(d1, d2, 'everyone swipes the same deck in the same order');
  const [a, b] = d1;
  assert.equal(match.voteMatch(auth.getUser(host.id), st.id, a, 'yes').match, null);
  assert.ok(inbox.get('dev-friend')!.some((e) => e.type === 'match.state'), 'state is broadcast to members');
  const r = match.voteMatch(auth.getUser(friend.id), st.id, a, 'super');
  assert.equal(r.match?.itemId, a);
  for (const dev of ['dev-host-tv', 'dev-friend']) assert.ok(inbox.get(dev)!.some((e) => e.type === 'match.found' && e.match.itemId === a), `${dev} got the match`);
  match.voteMatch(auth.getUser(host.id), st.id, b, 'yes');
  match.voteMatch(auth.getUser(friend.id), st.id, b, 'yes');
  const res = match.matchResults(auth.getUser(host.id), st.id);
  assert.deepEqual(res.map((x) => x.itemId), [a, b], 'ranked by enthusiasm (super like first)');
  assert.equal(res[0].enthusiasm, 3);
  // Play on the host's TV.
  inbox.get('dev-host-tv')!.length = 0;
  const p = match.playOnHost(auth.getUser(friend.id), st.id, a, 'Phone');
  assert.equal(p.deviceName, 'Living room TV');
  assert.ok(inbox.get('dev-host-tv')!.some((e) => e.type === 'remote.command' && e.action === 'playItem' && e.itemId === a));
  assert.throws(() => match.playOnHost(auth.getUser(friend.id), st.id, d1[5], 'Phone'), /Only a match/);
  events.remove(hostDev);
  assert.throws(() => match.playOnHost(auth.getUser(friend.id), st.id, a, 'Phone'), /not online/);
  // Cursor / reconnect: state comes back with your place.
  assert.equal(match.getMatch(auth.getUser(friend.id), st.id).myCursor, 2);
  assert.throws(() => match.getMatch(auth.getUser(third.id), st.id), /Join the session/);
  assert.throws(() => match.voteMatch(auth.getUser(friend.id), st.id, 'private-nope', 'yes'), /not in this deck/);
});

test('session: a kids profile joining removes cards it may not see, for everyone', () => {
  match._resetMatches();
  const st = match.createMatch(auth.getUser(host.id), null, { kind: 'movies', unwatchedByAll: false } as any);
  const before = match.matchDeck(auth.getUser(host.id), st.id, 0, 60);
  assert.ok(before.cards.some((c) => c.contentRating === 'R') || before.total >= 50);
  const s2 = match.joinMatch(kid, st.code);
  const after = match.matchDeck(auth.getUser(host.id), st.id, 0, 60).cards;
  assert.ok(after.length > 0);
  assert.ok(!after.some((c) => c.contentRating === 'R'));
  assert.equal(s2.members.length, 2);
});

test('session: someone joining later never sees matches they may not open (titles, art, results, events)', () => {
  match._resetMatches();
  fakeClient(limited.id, 'dev-limited');
  const st = match.createMatch(auth.getUser(host.id), null, { kind: 'movies', unwatchedByAll: false } as any);
  match.joinMatch(auth.getUser(friend.id), st.code);
  const deck = match.matchDeck(auth.getUser(host.id), st.id, 0, 60).cards.map((c) => c.id);
  const target = deck.includes('private-1') ? 'private-1' : deck.find((id) => id.startsWith('r-'))!;
  const open = deck.find((id) => id.startsWith('pg-'))!;
  for (const id of [target, open]) for (const u of [host, friend]) match.voteMatch(auth.getUser(u.id), st.id, id, 'yes');
  assert.ok(match.matchResults(auth.getUser(host.id), st.id).some((m) => m.itemId === target));
  const viewer = target === 'private-1' ? auth.getUser(limited.id) : kid;
  const joined = match.joinMatch(viewer, st.code);
  for (const ms of [joined.matches, match.matchResults(viewer, st.id), match.getMatch(viewer, st.id).matches]) {
    assert.ok(!ms.some((m) => m.itemId === target), 'a hidden match is left out');
    assert.ok(ms.some((m) => m.itemId === open), 'matches they may open still show');
  }
  if (viewer.id === limited.id) {
    const sent = inbox.get('dev-limited')!.filter((e) => e.type === 'match.state');
    assert.ok(sent.length && sent.every((e) => e.type === 'match.state' && !e.session.matches.some((m) => m.itemId === target)), 'broadcasts too');
  }
  assert.ok(match.matchResults(auth.getUser(host.id), st.id).some((m) => m.itemId === target), 'the host still sees it');
});

test('session: leave re-evaluates (the rest may now all agree), majority mode, host ends', () => {
  match._resetMatches();
  const st = match.createMatch(auth.getUser(host.id), null, { kind: 'movies', unwatchedByAll: false, rule: 'all' } as any);
  match.joinMatch(auth.getUser(friend.id), st.code);
  match.joinMatch(auth.getUser(third.id), st.code);
  const card = match.matchDeck(auth.getUser(host.id), st.id, 0, 1).cards[0].id;
  match.voteMatch(auth.getUser(host.id), st.id, card, 'yes');
  match.voteMatch(auth.getUser(friend.id), st.id, card, 'yes');
  assert.equal(match.getMatch(auth.getUser(host.id), st.id).matches.length, 0);
  match.leaveMatch(auth.getUser(third.id), st.id);
  assert.deepEqual(match.getMatch(auth.getUser(host.id), st.id).matches.map((m) => m.itemId), [card]);
  // Rejoining (reconnect from another device) keeps you in, no duplicates.
  match.joinMatch(auth.getUser(friend.id), st.code);
  assert.equal(match.getMatch(auth.getUser(host.id), st.id).members.length, 2);
  assert.throws(() => match.endMatch(auth.getUser(friend.id), st.id), /Only the host/);
  match.endMatch(auth.getUser(host.id), st.id);
  assert.throws(() => match.getMatch(auth.getUser(host.id), st.id), /ended/);

  const mj = match.createMatch(auth.getUser(host.id), null, { kind: 'movies', unwatchedByAll: false, rule: 'majority' } as any);
  for (const u of [friend, third, fourth]) match.joinMatch(auth.getUser(u.id), mj.code);
  const c2 = match.matchDeck(auth.getUser(host.id), mj.id, 0, 1).cards[0].id;
  match.voteMatch(auth.getUser(host.id), mj.id, c2, 'super');
  assert.equal(match.voteMatch(auth.getUser(friend.id), mj.id, c2, 'yes').match?.itemId, c2, 'super + yes is a majority of 4');
});

test('session: deck extends as people near the end', () => {
  match._resetMatches();
  const st = match.createMatch(auth.getUser(host.id), null, { kind: 'movies', unwatchedByAll: false } as any);
  const small = match.extendMatch(auth.getUser(host.id), st.id);
  assert.ok(small.deckSize >= st.deckSize);
});

test('endpoints: auth required, join by code, vote, results', async () => {
  match._resetMatches();
  for (const url of ['/api/v1/match', '/api/v1/match/join', '/api/v1/roulette/spin', '/api/v1/marathon']) {
    const r = await app.inject({ method: 'POST', url, payload: {} });
    assert.equal(r.statusCode, 401, url);
  }
  const login = async (username: string) => (await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username, password: 'pass1234', deviceId: `d-${username}`, deviceName: `${username} phone` } })).json().token as string;
  const th = await login('host');
  const tf = await login('friend');
  const tt = await login('third');
  const call = (t: string, method: string, url: string, payload?: unknown) => app.inject({ method: method as any, url: `/api/v1${url}`, headers: { authorization: `Bearer ${t}` }, ...(payload !== undefined ? { payload: payload as any } : {}) });
  const created = (await call(th, 'POST', '/match', { kind: 'movies', unwatchedByAll: false })).json();
  assert.ok(created.code);
  assert.equal((await call(tf, 'POST', '/match/join', { code: 'NOPE00' })).statusCode, 404);
  assert.equal((await call(tf, 'POST', '/match/join', { code: created.code })).statusCode, 200);
  assert.equal((await call(tt, 'GET', `/match/${created.id}/deck`)).statusCode, 403, 'non-members cannot read the deck');
  const deck = (await call(tf, 'GET', `/match/${created.id}/deck?limit=5`)).json();
  assert.equal(deck.cards.length, 5);
  assert.equal(deck.next, 5, 'where the next page starts');
  assert.equal((await call(th, 'POST', `/match/${created.id}/vote`, { itemId: deck.cards[0].id, vote: 'yes' })).statusCode, 200);
  const v = (await call(tf, 'POST', `/match/${created.id}/vote`, { itemId: deck.cards[0].id, vote: 'yes' })).json();
  assert.equal(v.match.itemId, deck.cards[0].id);
  assert.equal((await call(tf, 'POST', `/match/${created.id}/vote`, { itemId: deck.cards[1].id, vote: 'maybe' })).statusCode, 400);
  assert.equal((await call(tf, 'GET', `/match/${created.id}/results`)).json().length, 1);
  assert.equal((await call(tf, 'POST', `/match/${created.id}/end`)).statusCode, 403);
  assert.equal((await call(th, 'POST', `/match/${created.id}/end`)).statusCode, 200);
});

test('session: a card deleted mid-session keeps its place but is never sent again: the cursor passes it and the deck can be finished', () => {
  match._resetMatches();
  fakeClient(friend.id, 'dev-friend-deleted');
  const h = auth.getUser(host.id);
  const st = match.createMatch(h, null, { kind: 'movies', unwatchedByAll: false, seed: 11 } as any);
  match.joinMatch(auth.getUser(friend.id), st.code);
  const first = match.matchDeck(h, st.id, 0, 5).cards.map((c) => c.id);
  const friendsHand = match.matchDeck(auth.getUser(friend.id), st.id, 0, 20).cards.map((c) => c.id);
  const dead = first[2];
  for (const c of first.slice(0, 2)) match.voteMatch(h, st.id, c, 'no');
  db.run('DELETE FROM items WHERE id = ?', dead);
  const size = match.getMatch(h, st.id).deckSize;
  assert.equal(match.getMatch(h, st.id).myCursor, 2, 'the cursor stops on the deleted card until its page is fetched');
  inbox.get('dev-friend-deleted')!.length = 0;
  const page = match.matchDeck(h, st.id, 2, 20);
  assert.ok(!page.cards.some((c) => c.id === dead));
  assert.equal(page.cards[0].id, first[3], 'the next card is sent after it');
  assert.equal(page.next, 22, 'the next page starts after the slice read, the deleted card\'s place included');
  assert.equal(page.offset, 3, 'offset + cards sent = next (the 1.0.28 / 1.0.29 apps page with that)');
  assert.equal(page.cards.length, 19);
  assert.equal(page.total, size, 'deck positions stay');
  assert.equal(match.getMatch(h, st.id).myCursor, 3, 'the cursor passes it');
  assert.ok(inbox.get('dev-friend-deleted')!.some((e) => e.type === 'match.state'), 'everyone hears of it');
  // The friend read it before it went: their vote on it is taken and changes nothing, so their pages stay right.
  assert.ok(friendsHand.includes(dead));
  assert.equal(match.voteMatch(auth.getUser(friend.id), st.id, dead, 'yes').match, null);
  assert.deepEqual(match.matchDeck(auth.getUser(friend.id), st.id, 0, 20).cards.map((c) => c.id), friendsHand.filter((id) => id !== dead), 'the friend\'s first page, without it');
  assert.throws(() => match.voteMatch(h, st.id, 'never-dealt', 'yes'), /not in this deck/);
  // Swipe on from the cursor: the host gets to the end of the deck.
  for (let i = 0, s = match.getMatch(h, st.id); i < 10 && s.myCursor < s.deckSize; i++, s = match.getMatch(h, st.id)) {
    for (const c of match.matchDeck(h, st.id, s.myCursor, 20).cards) match.voteMatch(h, st.id, c.id, 'no');
  }
  const end = match.getMatch(h, st.id);
  assert.equal(end.myCursor, end.deckSize);
  assert.ok(end.members.find((m) => m.userId === host.id)!.done);
});

test('session: a card deleted after every member was sent it never becomes a match', () => {
  match._resetMatches();
  fakeClient(friend.id, 'dev-friend-held');
  const h = auth.getUser(host.id);
  const f = auth.getUser(friend.id);
  const st = match.createMatch(h, null, { kind: 'movies', unwatchedByAll: false, seed: 12 } as any);
  match.joinMatch(f, st.code);
  const hand = match.matchDeck(h, st.id, 0, 20).cards.map((c) => c.id);
  assert.deepEqual(match.matchDeck(f, st.id, 0, 20).cards.map((c) => c.id), hand, 'both hold the same page');
  const dead = hand[0];
  const size = match.getMatch(h, st.id).deckSize;
  const row = db.get<Record<string, unknown>>('SELECT * FROM items WHERE id = ?', dead)!;
  db.run('DELETE FROM items WHERE id = ?', dead);
  try {
    inbox.get('dev-friend-held')!.length = 0;
    // Paging only moves forward, so no page read takes it out: the first vote on it does.
    assert.equal(match.voteMatch(h, st.id, dead, 'yes').match, null);
    assert.equal(match.voteMatch(f, st.id, dead, 'yes').match, null, 'no match on a card that is gone');
    assert.ok(!inbox.get('dev-friend-held')!.some((e) => e.type === 'match.found'), 'nothing announced');
    assert.ok(inbox.get('dev-friend-held')!.some((e) => e.type === 'match.state'), 'everyone hears of it');
    assert.equal(match.matchResults(h, st.id).length, 0);
    assert.equal(match.getMatch(h, st.id).myCursor, 1, 'the host passes it');
    assert.equal(match.getMatch(f, st.id).myCursor, 1, 'and so does the friend');
    assert.equal(match.getMatch(h, st.id).deckSize, size, 'deck positions stay');
    assert.ok(!match.matchDeck(h, st.id, 0, 20).cards.some((c) => c.id === dead));
    // The rest of the page still counts.
    match.voteMatch(h, st.id, hand[1], 'yes');
    assert.equal(match.voteMatch(f, st.id, hand[1], 'yes').match?.itemId, hand[1]);
  } finally {
    db.insert('items', row as never);
  }
});

test('session: a card a member may no longer see (their rating cap went down) leaves the deck for everyone, keeping its place', () => {
  match._resetMatches();
  const h = auth.getUser(host.id);
  const st = match.createMatch(h, null, { kind: 'movies', unwatchedByAll: false } as any);
  match.joinMatch(auth.getUser(friend.id), st.code);
  const before = match.matchDeck(h, st.id, 0, 60);
  const rated = before.cards.filter((c) => c.contentRating === 'R').length;
  assert.ok(rated > 0);
  db.run('UPDATE users SET max_rating = ? WHERE id = ?', 'PG', friend.id);
  try {
    const page = match.matchDeck(auth.getUser(friend.id), st.id, 0, 60);
    const rest = before.cards.filter((c) => c.contentRating !== 'R').map((c) => c.id);
    assert.deepEqual(page.cards.map((c) => c.id), rest, 'the other cards, in the same order');
    assert.equal(page.total, before.total, 'deck positions stay');
    assert.equal(page.next, before.next);
    const hosts = match.matchDeck(h, st.id, 0, 60);
    assert.deepEqual(hosts.cards.map((c) => c.id), rest, 'taken out for the host too');
    assert.equal(match.getMatch(auth.getUser(friend.id), st.id).myCursor, before.cards.findIndex((c) => c.contentRating !== 'R'), 'cursors pass them');
  } finally {
    db.run('UPDATE users SET max_rating = NULL WHERE id = ?', friend.id);
  }
});
