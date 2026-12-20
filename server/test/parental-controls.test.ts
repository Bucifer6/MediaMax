// Parental controls beyond the rating limit (Emby parity): blocked tags, allowed tags (matched against genres, the
// show's/album's included) and the viewing schedule, which refuses playback outside its windows.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { createUser, getUser, issueToken, updateUser } = await import('../src/services/auth.ts');
const { createProfile } = await import('../src/services/profiles.ts');
const { getSession, stopAllSessions, stopSessionsOutsideSchedule } = await import('../src/services/playback.ts');
const parental = await import('../src/services/parental.ts');
const { buildApp } = await import('../src/app.ts');

const app = await buildApp();
const now = new Date().toISOString();
let adminId = '';
let adminAuth: Record<string, string>;

const tokenFor = (userId: string, device = `pc-${userId}`) => ({ authorization: `Bearer ${issueToken(userId, { deviceId: device, deviceName: 't', platform: 'web' }).token}` });
const get = (url: string, headers: Record<string, string>) => app.inject({ method: 'GET', url, headers });
const play = (id: string, headers: Record<string, string>) => app.inject({
  method: 'POST', url: `/api/v1/playback/${id}`, headers,
  payload: { deviceProfile: { maxBitrate: null, maxWidth: 1920, videoCodecs: ['h264'], audioCodecs: ['aac'], containers: ['mp4'], supportsHls: true } },
});
const patchUser = (id: string, payload: object) => app.inject({ method: 'PATCH', url: `/api/v1/users/${id}`, headers: adminAuth, payload });

function item(id: string, type: string, genres: string[], o: { parent?: string; grandparent?: string; title?: string } = {}) {
  const title = o.title ?? `PC ${id}`;
  db.insert('items', {
    id, library_id: 'pc-lib', type, title, sort_title: title.toLowerCase(), genres: JSON.stringify(genres),
    parent_id: o.parent ?? null, grandparent_id: o.grandparent ?? null, added_at: now, updated_at: now,
  });
  if (type === 'movie' || type === 'episode') {
    db.run('INSERT INTO media (id, item_id, path, container, duration_ms, size, bitrate, width, height, video_codec, audio, subs, mtime, probed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      `${id}-m`, id, `/nowhere/${id}.mp4`, 'mp4', 600_000, 1_000_000, 2_000, 1280, 720, 'h264',
      JSON.stringify([{ index: 1, codec: 'aac', language: 'eng', title: null, channels: 2, default: true }]), '[]', 1, now);
  }
}

before(async () => {
  adminId = (await createUser({ username: 'pc-admin', password: 'pass1234', isAdmin: true })).id;
  adminAuth = tokenFor(adminId);
  db.insert('libraries', { id: 'pc-lib', name: 'Everything', type: 'movies', paths: '[]', created_at: now });
  item('pc-horror', 'movie', ['Horror', 'Thriller'], { title: 'PC Scary Film' });
  item('pc-family', 'movie', ['Family', 'Animation'], { title: 'PC Happy Film' });
  item('pc-plain', 'movie', [], { title: 'PC Plain Film' });
  // A horror show whose season and episode carry no genres of their own.
  item('pc-show', 'show', ['Horror'], { title: 'PC Scary Show' });
  item('pc-season', 'season', [], { parent: 'pc-show' });
  item('pc-ep', 'episode', [], { parent: 'pc-season', grandparent: 'pc-show', title: 'PC Scary Episode' });
  item('pc-kshow', 'show', ['Family'], { title: 'PC Kids Show' });
  item('pc-kseason', 'season', [], { parent: 'pc-kshow' });
  item('pc-kep', 'episode', [], { parent: 'pc-kseason', grandparent: 'pc-kshow', title: 'PC Kids Episode' });
});

after(async () => {
  parental._setParentalClock(null);
  stopAllSessions();
  await app.close();
});

const listIds = async (h: Record<string, string>) => (await get('/api/v1/items?libraryId=pc-lib&limit=100', h)).json().items.map((i: { id: string }) => i.id).sort();
const searchIds = async (h: Record<string, string>, q = 'PC ') => (await get(`/api/v1/search?q=${encodeURIComponent(q)}`, h)).json().items.map((i: { id: string }) => i.id).sort();

test('tags and schedules are checked and tidied when saved', () => {
  assert.deepEqual(parental.normaliseTags([' Horror ', 'horror', 'Crime', ''], 'blocked'), ['Horror', 'Crime']);
  assert.deepEqual(parental.normaliseTags(null, 'allowed'), []);
  assert.throws(() => parental.normaliseTags('Horror', 'blocked'), /must be a list/);
  assert.throws(() => parental.normaliseTags([3], 'blocked'), /must be text/);
  assert.throws(() => parental.normaliseTags(Array.from({ length: 51 }, (_, n) => `t${n}`), 'blocked'), /At most 50/);
  assert.throws(() => parental.normaliseTags(['x'.repeat(65)], 'blocked'), /not a valid tag/);
  assert.throws(() => parental.normaliseTags(['bad\u0000tag'], 'blocked'), /not a valid tag/);
  assert.deepEqual(parental.normaliseSchedule([{ days: [5, 1, 1], start: '08:00', end: '24:00' }]), [{ days: [1, 5], start: '08:00', end: '24:00' }]);
  assert.throws(() => parental.normaliseSchedule([{ days: [7], start: '08:00', end: '09:00' }]), /days must be 0/);
  assert.throws(() => parental.normaliseSchedule([{ days: [], start: '08:00', end: '09:00' }]), /days must be 0/);
  assert.throws(() => parental.normaliseSchedule([{ days: [1], start: '8:00', end: '09:00' }]), /start must be a time/);
  assert.throws(() => parental.normaliseSchedule([{ days: [1], start: '08:00', end: '24:30' }]), /end must be a time/);
  assert.throws(() => parental.normaliseSchedule([{ days: [1], start: '20:00', end: '08:00' }]), /after the start/);
  assert.throws(() => parental.normaliseSchedule(Array.from({ length: 29 }, () => ({ days: [1], start: '08:00', end: '09:00' }))), /At most 28/);
});

test('a window covers its days from the start up to (not including) the end, in local time', () => {
  const s = [{ days: [1, 2], start: '08:00', end: '12:30' }, { days: [6], start: '00:00', end: '24:00' }];
  const at = (y: number, m: number, d: number, h: number, min: number) => new Date(y, m - 1, d, h, min);
  // 2026-12-21 is a Monday, 2026-12-23 a Wednesday, 2026-12-26 a Saturday.
  assert.equal(parental.withinSchedule(s, at(2026, 12, 21, 8, 0)), true);
  assert.equal(parental.withinSchedule(s, at(2026, 12, 21, 12, 29)), true);
  assert.equal(parental.withinSchedule(s, at(2026, 12, 21, 12, 30)), false);
  assert.equal(parental.withinSchedule(s, at(2026, 12, 21, 7, 59)), false);
  assert.equal(parental.withinSchedule(s, at(2026, 12, 23, 10, 0)), false, 'not on a Wednesday');
  assert.equal(parental.withinSchedule(s, at(2026, 12, 26, 23, 59)), true, 'all day Saturday');
  assert.equal(parental.withinSchedule([], at(2026, 12, 23, 3, 0)), true, 'no schedule, no limit');
});

test('the admin user editor validates the new fields', async () => {
  const u = await createUser({ username: 'pc-valid', password: 'pass1234' });
  for (const [payload, msg] of [
    [{ blockedTags: 'Horror' }, /must be a list/],
    [{ allowedTags: [1, 2] }, /must be text/],
    [{ viewingSchedule: [{ days: [9], start: '08:00', end: '09:00' }] }, /days must be 0/],
    [{ viewingSchedule: [{ days: [1], start: '25:00', end: '26:00' }] }, /start must be a time/],
    [{ viewingSchedule: [{ days: [1], start: '10:00', end: '09:00' }] }, /after the start/],
  ] as const) {
    const r = await patchUser(u.id, payload);
    assert.equal(r.statusCode, 400, JSON.stringify(payload));
    assert.match(r.json().message, msg);
  }
  const ok = await patchUser(u.id, { blockedTags: ['Horror', 'horror'], allowedTags: [], viewingSchedule: [{ days: [0, 6], start: '09:00', end: '20:00' }] });
  assert.equal(ok.statusCode, 200);
  assert.deepEqual(ok.json().blockedTags, ['Horror']);
  assert.deepEqual(ok.json().allowedTags, []);
  assert.deepEqual(ok.json().viewingSchedule, [{ days: [0, 6], start: '09:00', end: '20:00' }]);
  // Creating a user takes them too, and null clears them.
  const c = await app.inject({ method: 'POST', url: '/api/v1/users', headers: adminAuth, payload: { username: 'pc-created', password: 'pass1234', blockedTags: ['Crime'] } });
  assert.equal(c.statusCode, 200);
  assert.deepEqual(c.json().blockedTags, ['Crime']);
  const cleared = await patchUser(c.json().id, { blockedTags: null });
  assert.deepEqual(cleared.json().blockedTags, []);
});

test('a blocked tag hides titles from lists, search and detail pages and refuses playback', async () => {
  const u = await createUser({ username: 'pc-blocked', password: 'pass1234', blockedTags: ['horror'] });
  const h = tokenFor(u.id);
  assert.deepEqual(await listIds(h), ['pc-family', 'pc-kshow', 'pc-plain'], 'tags match genres whatever their case');
  const found = await searchIds(h);
  assert.ok(!found.includes('pc-horror') && !found.includes('pc-show') && !found.includes('pc-ep'), found.join());
  assert.ok(found.includes('pc-family'));
  assert.equal((await get('/api/v1/items/pc-horror', h)).statusCode, 404);
  assert.equal((await play('pc-horror', h)).statusCode, 404);
  // The show's genre counts for its seasons and episodes.
  assert.equal((await get('/api/v1/items/pc-ep', h)).statusCode, 404);
  assert.equal((await get('/api/v1/items/pc-season', h)).statusCode, 404);
  assert.equal((await play('pc-ep', h)).statusCode, 404);
  assert.equal((await get('/api/v1/items/pc-kep', h)).statusCode, 200);
  // Genre suggestions for this user leave the blocked one out.
  const genres: string[] = (await get('/api/v1/genres?libraryId=pc-lib', h)).json();
  assert.ok(!genres.includes('Horror') && genres.includes('Family'), genres.join());
});

test('allowed tags show only titles with one of them (or whose show has one)', async () => {
  const u = await createUser({ username: 'pc-allowed', password: 'pass1234', allowedTags: ['Family'] });
  const h = tokenFor(u.id);
  assert.deepEqual(await listIds(h), ['pc-family', 'pc-kshow']);
  assert.equal((await get('/api/v1/items/pc-kep', h)).statusCode, 200, 'an episode of an allowed show');
  assert.equal((await get('/api/v1/items/pc-plain', h)).statusCode, 404, 'untagged titles are not allowed');
  assert.equal((await get('/api/v1/items/pc-ep', h)).statusCode, 404);
  const children = (await get('/api/v1/items/pc-kseason/children', h)).json().items.map((i: { id: string }) => i.id);
  assert.deepEqual(children, ['pc-kep']);
  // Blocked wins over allowed.
  await updateUser(u.id, { blockedTags: ['Animation'] }, adminId);
  assert.deepEqual(await listIds(h), ['pc-kshow']);
});

test('administrators are never restricted by tags or the schedule', async () => {
  await updateUser(adminId, { blockedTags: ['Horror'], allowedTags: ['Family'], viewingSchedule: [{ days: [1], start: '08:00', end: '09:00' }] }, adminId);
  assert.ok((await listIds(adminAuth)).includes('pc-horror'));
  assert.equal(parental.watchingAllowed(getUser(adminId), new Date(2026, 11, 23, 3, 0)), true);
  await updateUser(adminId, { blockedTags: [], allowedTags: [], viewingSchedule: [] }, adminId);
});

test('a profile keeps to its owner\'s tags as well as its own', async () => {
  const owner = await createUser({ username: 'pc-owner', password: 'pass1234', blockedTags: ['Thriller'], allowedTags: ['Horror', 'Family'] });
  const kid = await createProfile(getUser(owner.id), owner.id, { displayName: 'Kid', isKids: false, allowedTags: ['family'], blockedTags: ['Animation'] });
  assert.deepEqual(kid.allowedTags, ['family']);
  const eff = getUser(kid.id);
  assert.deepEqual(eff.blockedTags, ['Animation', 'Thriller']);
  assert.deepEqual(eff.allowedTags, ['family']);
  assert.deepEqual(await listIds(tokenFor(kid.id)), ['pc-kshow']);
  // Allowed lists with nothing in common: nothing tagged is shown (not everything).
  const r = await app.inject({ method: 'PATCH', url: `/api/v1/profiles/${kid.id}`, headers: tokenFor(owner.id, 'pc-owner-dev'), payload: { allowedTags: ['Crime'] } });
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual(await listIds(tokenFor(kid.id)), []);
});

test('the viewing schedule refuses playback outside its windows and allows it inside', async () => {
  const u = await createUser({ username: 'pc-sched', password: 'pass1234', viewingSchedule: [{ days: [1], start: '08:00', end: '12:00' }] });
  const h = tokenFor(u.id);
  const monday = (hh: number, mm = 0) => new Date(2026, 11, 21, hh, mm);
  assert.equal(parental.watchingAllowed(getUser(u.id), monday(9)), true);
  assert.equal(parental.watchingAllowed(getUser(u.id), monday(12)), false);
  assert.throws(() => parental.assertWatchingAllowed(getUser(u.id), monday(7, 59)), (e: { statusCode: number; message: string }) => e.statusCode === 403 && e.message === 'Watching is not allowed at this time');

  parental._setParentalClock(() => monday(13));
  const refused = await play('pc-family', h);
  assert.equal(refused.statusCode, 403);
  assert.equal(refused.json().error, 'outside_viewing_hours');
  assert.equal(refused.json().message, 'Watching is not allowed at this time');
  // Browsing still works.
  assert.equal((await get('/api/v1/items/pc-family', h)).statusCode, 200);

  parental._setParentalClock(() => monday(10));
  const ok = await play('pc-family', h);
  assert.equal(ok.statusCode, 200, ok.body);
  const sessionId = ok.json().sessionId as string;
  assert.ok(getSession(sessionId));
  // The window ends: the next direct-play request is refused and the reaper stops the session.
  parental._setParentalClock(() => monday(12, 1));
  const direct = await get(`/api/v1/stream/direct/pc-family-m?session=${sessionId}`, h);
  assert.equal(direct.statusCode, 403);
  stopSessionsOutsideSchedule();
  assert.equal(getSession(sessionId), undefined);
  parental._setParentalClock(null);
});

test('a profile keeps to its owner\'s schedule too', async () => {
  const owner = await createUser({ username: 'pc-sched-owner', password: 'pass1234', viewingSchedule: [{ days: [0, 1, 2, 3, 4, 5, 6], start: '07:00', end: '21:00' }] });
  const kid = await createProfile(getUser(owner.id), owner.id, { displayName: 'Night owl', viewingSchedule: [{ days: [0, 1, 2, 3, 4, 5, 6], start: '18:00', end: '24:00' }] });
  const at = (hh: number) => new Date(2026, 11, 21, hh, 0);
  assert.equal(parental.watchingAllowed(getUser(kid.id), at(19)), true);
  assert.equal(parental.watchingAllowed(getUser(kid.id), at(22)), false, 'the owner\'s window has ended');
  assert.equal(parental.watchingAllowed(getUser(kid.id), at(10)), false, 'the profile\'s own has not begun');
  assert.equal(parental.watchingAllowed(getUser(owner.id), at(10)), true);
});
