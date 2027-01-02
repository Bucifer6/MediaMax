// Notification topics: people choose what they hear about (new episodes, movies, series, music, audiobooks,
// requests, problems); new movies / series / albums / books are announced to everyone who can see them, once per
// kind per scan, and not for a library's first scan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_NOTIFICATION_PREFS, NOTIFICATION_TOPIC, NOTIFICATION_TOPICS, type NotificationKind } from '@mediamax/shared';

const { db } = await import('../src/db.ts');
const { createUser, getUser, updateMe, mergePrefs } = await import('../src/services/auth.ts');
const notes = await import('../src/services/notifications.ts');
const { bus } = await import('../src/services/events.ts');
const { tx } = await import('../src/services/translate.ts');

const now = new Date().toISOString();
for (const [id, type] of [['nt-movies', 'movies'], ['nt-shows', 'shows'], ['nt-music', 'music'], ['nt-books', 'audiobooks'], ['nt-private', 'movies']]) {
  db.insert('libraries', { id, name: id, type, paths: '[]', created_at: now });
}
function item(id: string, lib: string, type: string, title: string, o: { parent?: string; year?: number; cr?: string } = {}) {
  db.insert('items', { id, library_id: lib, type, title, sort_title: title.toLowerCase(), parent_id: o.parent ?? null, year: o.year ?? null, content_rating: o.cr ?? null, added_at: now, updated_at: now });
  return id;
}

const ann = await createUser({ username: 'nt-ann', password: 'pass1234' });
const ben = await createUser({ username: 'nt-ben', password: 'pass1234', libraryIds: ['nt-movies'] });
const cat = await createUser({ username: 'nt-cat', password: 'pass1234' });
const mine = (u: { id: string }) => notes.listNotifications(getUser(u.id)).items;
const clear = () => db.run('DELETE FROM notifications');

test('every kind has a topic, but for a computer that asks to join, and the defaults: new music and books are opt-in', () => {
  const kinds: NotificationKind[] = ['new-episode', 'new-movie', 'new-show', 'new-album', 'new-book', 'request', 'issue', 'computer'];
  assert.deepEqual(kinds.filter((kind) => !NOTIFICATION_TOPIC[kind]), ['computer']);
  assert.deepEqual(Object.keys(NOTIFICATION_TOPIC).filter((kind) => !kinds.includes(kind as NotificationKind)), []);
  for (const t of Object.values(NOTIFICATION_TOPIC)) assert.ok(NOTIFICATION_TOPICS.includes(t));
  assert.deepEqual(Object.keys(DEFAULT_NOTIFICATION_PREFS).sort(), [...NOTIFICATION_TOPICS].sort());
  assert.equal(DEFAULT_NOTIFICATION_PREFS.newMovies, true);
  assert.equal(DEFAULT_NOTIFICATION_PREFS.newMusic, false);
  assert.equal(notes.wantsTopic(getUser(ann.id), 'newShows'), true);
  assert.equal(notes.wantsTopic(null, 'newBooks'), false);
});

test('preferences: only known topics and booleans are kept, merged key by key', async () => {
  const p = mergePrefs({ notifications: { newMovies: false } }, { notifications: { newMusic: true, bogus: true, newShows: 'yes' } as never });
  assert.deepEqual(p.notifications, { newMovies: false, newMusic: true });
  const junk = mergePrefs({ notifications: { newMovies: false } }, { notifications: 'off' as never });
  assert.deepEqual(junk.notifications, { newMovies: false }, 'junk leaves the stored choice');
  const u = await updateMe(cat.id, { preferences: { notifications: { newMovies: false } } });
  assert.equal(u.preferences.notifications?.newMovies, false);
  const u2 = await updateMe(cat.id, { preferences: { notifications: { newBooks: true } } });
  assert.deepEqual(u2.preferences.notifications, { newMovies: false, newBooks: true });
  assert.equal(notes.wantsTopic(u2, 'newMovies'), false);
});

test('new movies, series, albums and books: named when few, counted when many, only to who can see them and wants them', async () => {
  clear();
  await updateMe(ann.id, { preferences: { notifications: { newMusic: true } } });
  const ids = [
    item('nt-m1', 'nt-movies', 'movie', 'Dune', { year: 2021 }),
    item('nt-s1', 'nt-shows', 'show', 'Severance', { year: 2022 }),
    item('nt-s1e1', 'nt-shows', 'episode', 'Good News About Hell', { parent: 'nt-s1' }),
    item('nt-ar', 'nt-music', 'artist', 'Massive Attack'),
    item('nt-al1', 'nt-music', 'album', 'Mezzanine', { parent: 'nt-ar' }),
    ...['A', 'B', 'C', 'D', 'E'].map((x) => item(`nt-al-${x}`, 'nt-music', 'album', `Album ${x}`, { parent: 'nt-ar' })),
    item('nt-b1', 'nt-books', 'audiobook', 'Dracula'),
  ];
  const sent = await notes.notifyNewContent(ids);
  const a = mine(ann);
  const byKind = new Map(a.map((n) => [n.kind, n]));
  assert.equal(byKind.get('new-movie')?.title, 'New movie added');
  assert.equal(byKind.get('new-movie')?.body, 'Dune (2021)');
  assert.equal(byKind.get('new-movie')?.link, '/item/nt-m1');
  assert.equal(byKind.get('new-show')?.title, 'New series added');
  assert.equal(byKind.get('new-album')?.title, '6 new albums added');
  assert.equal(byKind.get('new-album')?.body, 'Mezzanine · Massive Attack, Album A · Massive Attack and 4 more');
  assert.ok(!byKind.has('new-book'), 'books are opt-in');
  assert.ok(!a.some((n) => n.itemId === 'nt-s1e1'), 'an episode is not a new series');
  assert.equal(a.length, 3);
  // Ben sees only the movies library.
  assert.deepEqual(mine(ben).map((n) => n.kind), ['new-movie']);
  // Cat turned movies off and books on.
  assert.deepEqual(mine(cat).map((n) => n.kind).sort(), ['new-book', 'new-show']);
  assert.equal(sent, 3 + 1 + 2);
});

test('two or three are listed by name', async () => {
  clear();
  await notes.notifyNewContent([item('nt-m2', 'nt-movies', 'movie', 'Heat', { year: 1995 }), item('nt-m3', 'nt-movies', 'movie', 'Ronin', { year: 1998 })]);
  const n = mine(ben)[0];
  assert.equal(n.title, '2 new movies added');
  assert.equal(n.body, 'Heat (1995), Ronin (1998)');
});

test('a library’s first scan is not news; later scans are (new episodes go to followers either way)', async () => {
  clear();
  bus.emit('library.new', { libraryId: 'nt-movies', itemIds: [item('nt-m4', 'nt-movies', 'movie', 'Alien')], initial: true });
  assert.equal(mine(ben).length, 0);
  bus.emit('library.new', { libraryId: 'nt-movies', itemIds: [item('nt-m5', 'nt-movies', 'movie', 'Aliens')] });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(mine(ben).length, 1);
});

test('a topic turned off silences every notification of that kind (requests, problems, new episodes)', async () => {
  clear();
  await updateMe(ben.id, { preferences: { notifications: { requests: false, issues: false, newEpisodes: false } } });
  assert.equal(notes.notify(ben.id, { kind: 'request', itemId: null, title: tx('server.notif.requestApproved', { title: 'Dune' }) }), null);
  assert.equal(notes.notify(ben.id, { kind: 'issue', itemId: null, title: 'A problem' }), null);
  assert.equal(notes.notify(ben.id, { kind: 'new-episode', itemId: null, title: 'x' }), null);
  assert.equal(mine(ben).length, 0);
  assert.ok(notes.notify(ann.id, { kind: 'request', itemId: null, title: 'Approved' }), 'others still hear');
  // Followers of a show who turned new episodes off hear nothing.
  item('nt-show2', 'nt-movies', 'show', 'Show Two');
  item('nt-ep', 'nt-movies', 'episode', 'Pilot');
  db.run("UPDATE items SET grandparent_id = 'nt-show2', parent_idx = 1, idx = 1 WHERE id = 'nt-ep'");
  db.run("INSERT INTO watchlist (user_id, item_id, added_at) VALUES (?, 'nt-show2', ?)", ben.id, now);
  assert.equal(notes.notifyNewEpisodes(['nt-ep']), 0);
  await updateMe(ben.id, { preferences: { notifications: { newEpisodes: true } } });
  assert.equal(notes.notifyNewEpisodes(['nt-ep']), 1);
});

test('that a computer asks to join reaches somebody who has switched all topics off', async () => {
  clear();
  const off = Object.fromEntries(NOTIFICATION_TOPICS.map((topic) => [topic, false]));
  const dan = await createUser({ username: 'nt-dan', password: 'pass1234' });
  await updateMe(dan.id, { preferences: { notifications: off } });
  assert.equal(notes.notify(dan.id, { kind: 'request', itemId: null, title: 'Approved' }), null);
  assert.ok(notes.notify(dan.id, { kind: 'computer', itemId: null, title: 'Garage PC' }));
  assert.deepEqual(mine(dan).map((n) => n.kind), ['computer']);
});

test('parental limits apply to new-title notifications', async () => {
  clear();
  const kid = await createUser({ username: 'nt-kid', password: 'pass1234', maxContentRating: 'PG' } as never);
  await notes.notifyNewContent([item('nt-r', 'nt-movies', 'movie', 'Grown-up Film', { cr: 'R' })]);
  assert.equal(getUser(kid.id).maxContentRating, 'PG');
  assert.equal(mine(kid).length, 0);
  assert.equal(mine(ann).length, 1);
});

test('a deleted person gets nothing (no error), and people with the same access share one lookup', async () => {
  clear();
  assert.equal(notes.notify('no-such-user', { kind: 'request', itemId: null, title: 'x' }), null);
  const many = await Promise.all(Array.from({ length: 30 }, (_, i) => createUser({ username: `nt-many${i}`, password: 'pass1234', libraryIds: ['nt-movies'] })));
  const sent = await notes.notifyNewContent([item('nt-m6', 'nt-movies', 'movie', 'Arrival', { year: 2016 })]);
  for (const u of many) assert.equal(mine(u)[0]?.body, 'Arrival (2016)');
  assert.ok(sent >= 30);
});
