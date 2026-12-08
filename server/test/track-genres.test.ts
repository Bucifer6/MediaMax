import { test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { resolveTrackStyles, saveTrackGenres, saveLearnedGenres, loadTrackGenres, withTrackGenres } = await import('../src/services/music/trackGenres.ts');

const t = (...names: string[]) => names.map((name) => ({ name }));
const names = (r: ReturnType<typeof resolveTrackStyles>) => r.styles.map((s) => s.style);

test('online junk tags are dropped', () => {
  const r = resolveTrackStyles({ sources: [
    { source: 'lastfm', tags: [{ name: 'seen live', count: 100 }, { name: 'british', count: 80 }] },
    { source: 'album', tags: t('Rock') },
  ] });
  assert.deepEqual(names(r), ['Rock']);
  assert.equal(r.family, 'Rock');
});

test('recording tags outvote an inherited album genre', () => {
  const r = resolveTrackStyles({ sources: [
    { source: 'album', tags: t('Rock') },
    { source: 'musicbrainz', tags: [{ name: 'house', count: 5 }] },
    { source: 'lastfm', tags: [{ name: 'house', count: 100 }, { name: 'deep house', count: 100 }] },
  ] });
  assert.equal(r.family, 'Electronic');
  assert.equal(r.styles[0].style, 'House');
  const rock = r.styles.find((s) => s.style === 'Rock');
  assert.ok(!rock || rock.weight < 0.25);
});

const own = [
  { source: 'own' as const, tags: t('Rock') },
  { source: 'musicbrainz' as const, tags: [{ name: 'house', count: 9 }] },
  { source: 'lastfm' as const, tags: [{ name: 'house', count: 100 }] },
  { source: 'listenbrainz' as const, tags: [{ name: 'house', count: 3 }] },
];
test('own tag is always kept', () => {
  const r = resolveTrackStyles({ sources: own });
  assert.ok(names(r).includes('Rock'));
  assert.equal(r.family, 'Electronic');
});
test('locked genres are exclusive', () => {
  assert.deepEqual(names(resolveTrackStyles({ sources: own, locked: true })), ['Rock']);
});

test('familySource names the source that weighs most in the deciding style', () => {
  assert.equal(resolveTrackStyles({ sources: own }).familySource, 'musicbrainz');
  assert.equal(resolveTrackStyles({ sources: own, locked: true }).familySource, 'own');
  assert.equal(resolveTrackStyles({ sources: [{ source: 'album', tags: t('Rock') }, { source: 'artist', tags: t('Rock') }] }).familySource, 'album');
  assert.equal(resolveTrackStyles({ sources: [{ source: 'album', tags: t('Rock') }, { source: 'artist', tags: t('House', 'Techno') }] }).familySource, 'album');
  assert.equal(resolveTrackStyles({ sources: [{ source: 'own', tags: t('Weird Unknown Style') }] }).familySource, null);
});

test('christmas from recording tags but not from artist', () => {
  assert.equal(resolveTrackStyles({ sources: [{ source: 'musicbrainz', tags: [{ name: 'christmas', count: 3 }, { name: 'pop', count: 2 }] }] }).christmas, true);
  assert.equal(resolveTrackStyles({ sources: [{ source: 'artist', tags: t('Christmas', 'Pop') }] }).christmas, false);
});

test('weights sum to 1 and at most 6 styles', () => {
  const tags = ['Rock', 'Pop', 'Jazz', 'House', 'Techno', 'Metal', 'Punk', 'Hip Hop', 'Funk', 'Disco'].map((name, i) => ({ name, count: 100 - i }));
  const r = resolveTrackStyles({ sources: [{ source: 'lastfm', tags }] });
  assert.ok(r.styles.length <= 6 && r.styles.length > 1);
  assert.ok(Math.abs(r.styles.reduce((a, s) => a + s.weight, 0) - 1) < 1e-9);
});

test('saveTrackGenres replaces and survives deletion', () => {
  const now = new Date().toISOString();
  db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'tg-lib', 'Music', 'music', '[]', now);
  db.insert('items', { id: 'tg-1', library_id: 'tg-lib', type: 'track', title: 'x', sort_title: 'x', added_at: now, updated_at: now });
  saveTrackGenres('tg-1', 'lastfm', [{ name: 'house', count: 5 }, { name: 'techno', count: 2 }]);
  assert.equal(loadTrackGenres(['tg-1']).get('tg-1')![0].tags.length, 2);
  saveTrackGenres('tg-1', 'lastfm', [{ name: 'house', count: 5 }]);
  assert.deepEqual(loadTrackGenres(['tg-1']).get('tg-1'), [{ source: 'lastfm', tags: [{ name: 'house', count: 5 }] }]);
  saveTrackGenres('tg-gone', 'lastfm', [{ name: 'house' }]);
  assert.equal(loadTrackGenres(['tg-gone']).size, 0);
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) n FROM track_genres WHERE item_id = 'tg-gone'")!.n, 0);
});

const xmas = (source: 'lastfm' | 'musicbrainz' | 'listenbrainz', tags: { name: string; count?: number }[]) =>
  resolveTrackStyles({ sources: [{ source, tags }] }).christmas;

test('online christmas: names and words that only contain a Christmas word do not count', () => {
  assert.equal(xmas('lastfm', [{ name: 'britpop', count: 100 }, { name: 'rock', count: 80 }, { name: 'noel gallagher', count: 3 }]), false);
  assert.equal(resolveTrackStyles({ sources: [
    { source: 'own', tags: t('Rock') },
    { source: 'lastfm', tags: [{ name: 'britpop', count: 100 }, { name: 'rock', count: 60 }, { name: 'noel gallagher', count: 3 }] },
  ] }).christmas, false);
  assert.equal(xmas('lastfm', [{ name: 'holiday', count: 100 }]), false, 'a bare holiday is not enough');
  assert.equal(xmas('lastfm', [{ name: 'noel', count: 100 }]), false, 'a bare noel is not enough');
  assert.equal(xmas('lastfm', [{ name: 'not christmas', count: 100 }]), false);
  assert.equal(xmas('lastfm', [{ name: 'non-christmas', count: 100 }, { name: 'pop', count: 10 }]), false);
  assert.equal(xmas('lastfm', [{ name: 'manoel', count: 100 }]), false);
  assert.equal(xmas('lastfm', [{ name: 'kein Weihnachten', count: 100 }]), false);
  assert.equal(xmas('lastfm', [{ name: 'christmas no 1', count: 100 }]), true, 'a negation after the Christmas word does not negate it');
});

test('online christmas: a whole-word Christmas tag counts only with real weight in its source', () => {
  assert.equal(xmas('lastfm', [{ name: 'pop', count: 100 }, { name: 'christmas', count: 50 }]), true);
  assert.equal(xmas('lastfm', [{ name: 'pop', count: 100 }, { name: 'rock', count: 90 }, { name: 'christmas', count: 5 }]), false);
  assert.equal(xmas('musicbrainz', [{ name: 'christmas music', count: 3 }, { name: 'pop', count: 1 }]), true);
  assert.equal(xmas('lastfm', [{ name: 'holiday music', count: 40 }, { name: 'pop', count: 60 }]), true);
  assert.equal(xmas('listenbrainz', [{ name: 'Weihnachten', count: 2 }, { name: 'schlager', count: 2 }]), true);
  // without counts every tag has an equal share
  assert.equal(xmas('lastfm', [{ name: 'christmas' }, { name: 'pop' }]), true);
  assert.equal(xmas('lastfm', [{ name: 'christmas' }, ...['pop', 'rock', 'jazz', 'soul', 'funk'].map((name) => ({ name }))]), false);
});

test('local christmas tags keep the stage 1a rules', () => {
  assert.equal(resolveTrackStyles({ sources: [{ source: 'own', tags: t('Holiday') }] }).christmas, true);
  assert.equal(resolveTrackStyles({ sources: [{ source: 'own', tags: t('Pop', 'Rock', 'Jazz', 'Soul', 'Christmas') }] }).christmas, true);
});

test('saveTrackGenres keeps the 20 heaviest tags of a source', () => {
  const now = new Date().toISOString();
  db.run('INSERT OR IGNORE INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'tg-lib', 'Music', 'music', '[]', now);
  db.insert('items', { id: 'tg-cap', library_id: 'tg-lib', type: 'track', title: 'x', sort_title: 'x', added_at: now, updated_at: now });
  const tags = Array.from({ length: 60 }, (_, i) => ({ name: `tag${i}`, count: (i * 37) % 60 + 1 })); // counts 1..60, shuffled
  saveTrackGenres('tg-cap', 'lastfm', tags);
  const stored = db.all<{ tag: string; count: number }>("SELECT tag, count FROM track_genres WHERE item_id = 'tg-cap'");
  assert.equal(stored.length, 20);
  assert.deepEqual(stored.map((r) => r.count).sort((a, b) => b - a), Array.from({ length: 20 }, (_, i) => 60 - i));
  // ties keep their input order
  saveTrackGenres('tg-cap', 'musicbrainz', Array.from({ length: 25 }, (_, i) => ({ name: `same${i}`, count: 1 })));
  const same = db.all<{ tag: string }>("SELECT tag FROM track_genres WHERE item_id = 'tg-cap' AND source = 'musicbrainz'").map((r) => r.tag).sort();
  assert.deepEqual(same, Array.from({ length: 20 }, (_, i) => `same${i}`).sort());
});

test('loadTrackGenres returns at most 20 tags per source, the heaviest', () => {
  const now = new Date().toISOString();
  db.run('INSERT OR IGNORE INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'tg-lib', 'Music', 'music', '[]', now);
  db.insert('items', { id: 'tg-old', library_id: 'tg-lib', type: 'track', title: 'x', sort_title: 'x', added_at: now, updated_at: now });
  for (let i = 0; i < 50; i++) db.run('INSERT INTO track_genres (item_id, source, tag, count) VALUES (?, ?, ?, ?)', 'tg-old', 'lastfm', `t${i}`, i + 1);
  db.run('INSERT INTO track_genres (item_id, source, tag, count) VALUES (?, ?, ?, ?)', 'tg-old', 'musicbrainz', 'house', 2);
  for (const map of [loadTrackGenres(['tg-old']), loadTrackGenres()]) {
    const list = map.get('tg-old')!;
    const lf = list.find((s) => s.source === 'lastfm')!;
    assert.equal(lf.tags.length, 20);
    assert.equal(Math.min(...lf.tags.map((x) => x.count!)), 31);
    assert.deepEqual(list.find((s) => s.source === 'musicbrainz')!.tags, [{ name: 'house', count: 2 }]);
  }
});

test('withTrackGenres pairs each row with its tags across chunks, and reads nothing when asked not to', () => {
  const rows = ['tg-cap', 'tg-none', 'tg-old', 'tg-1'].map((id) => ({ id }));
  const got = [...withTrackGenres(rows, true, 2)];
  assert.deepEqual(got.map(([r]) => r.id), rows.map((r) => r.id));
  assert.equal(got[1][1], undefined);
  assert.equal(got[2][1]!.find((s) => s.source === 'lastfm')!.tags.length, 20);
  assert.deepEqual(got[3][1], loadTrackGenres(['tg-1']).get('tg-1'));
  assert.ok([...withTrackGenres(rows, false, 2)].every(([, o]) => o === undefined));
});

test('a learned style names the family of an untagged song', () => {
  const r = resolveTrackStyles({ sources: [{ source: 'learned', tags: [{ name: 'House', count: 700 }] }] });
  assert.equal(r.family, 'Electronic');
  assert.equal(r.familySource, 'learned');
});

test('a trusted confident prediction outranks album and artist genres', () => {
  const sources = [
    { source: 'album' as const, tags: t('Rock') },
    { source: 'artist' as const, tags: t('Rock') },
    { source: 'learned' as const, tags: [{ name: 'House', count: 900 }] },
  ];
  assert.equal(resolveTrackStyles({ sources, trustLearned: true }).family, 'Electronic');
  assert.equal(resolveTrackStyles({ sources }).family, 'Rock');
});

test('a confident prediction split over two styles of one family still counts as high', () => {
  const r = resolveTrackStyles({ trustLearned: true, sources: [
    { source: 'album', tags: t('Rock') },
    { source: 'learned', tags: [{ name: 'House', count: 500 }, { name: 'Techno', count: 350 }] },
  ] });
  assert.equal(r.family, 'Electronic');
});

test('a prediction under the high mark keeps the low weight even when trusted', () => {
  const r = resolveTrackStyles({ trustLearned: true, sources: [
    { source: 'album', tags: t('Rock') },
    { source: 'learned', tags: [{ name: 'House', count: 790 }] },
  ] });
  assert.equal(r.family, 'Rock');
});

test('learned Christmas is reported separately and never as a style', () => {
  const xmas = (count: number) => resolveTrackStyles({ sources: [{ source: 'learned', tags: [{ name: 'House', count: 600 }, { name: 'Christmas', count }] }] });
  const hi = xmas(850);
  assert.equal(hi.learnedChristmas, true);
  assert.equal(hi.christmas, false);
  assert.deepEqual(names(hi), ['House']);
  assert.equal(xmas(700).learnedChristmas, false);
  assert.equal(resolveTrackStyles({ sources: [{ source: 'album', tags: t('Rock') }] }).learnedChristmas, false);
});

test('saveLearnedGenres replaces stale rows and skips deleted songs', () => {
  const now = new Date().toISOString();
  db.run('INSERT OR IGNORE INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'sl-lib', 'Music', 'music', '[]', now);
  for (const id of ['sl-a', 'sl-b', 'sl-c']) db.insert('items', { id, library_id: 'sl-lib', type: 'track', title: id, sort_title: id, added_at: now, updated_at: now });
  const learned = (id: string) => loadTrackGenres([id]).get(id)?.find((s) => s.source === 'learned')?.tags;
  saveTrackGenres('sl-a', 'lastfm', [{ name: 'rock', count: 3 }]);
  saveLearnedGenres(new Map([['sl-a', [{ name: 'House', count: 800 }, { name: 'Christmas', count: 100 }]], ['sl-b', [{ name: 'Jazz', count: 500 }]]]), { replaceAll: false });
  assert.deepEqual(learned('sl-a'), [{ name: 'House', count: 800 }, { name: 'Christmas', count: 100 }]);
  // Only the given ids are replaced; sl-gone does not exist.
  saveLearnedGenres(new Map([['sl-a', [{ name: 'Pop', count: 600 }]], ['sl-gone', [{ name: 'Pop', count: 600 }]]]), { replaceAll: false });
  assert.deepEqual(learned('sl-a'), [{ name: 'Pop', count: 600 }]);
  assert.deepEqual(learned('sl-b'), [{ name: 'Jazz', count: 500 }]);
  assert.equal(db.get('SELECT 1 FROM track_genres WHERE item_id = ?', 'sl-gone'), undefined);
  // replaceAll drops every learned row, including songs not in the map, and leaves online rows alone.
  saveLearnedGenres(new Map([['sl-c', [{ name: 'Blues', count: 900 }]]]), { replaceAll: true });
  assert.equal(learned('sl-a'), undefined);
  assert.equal(learned('sl-b'), undefined);
  assert.deepEqual(learned('sl-c'), [{ name: 'Blues', count: 900 }]);
  assert.equal(loadTrackGenres(['sl-a']).get('sl-a')!.find((s) => s.source === 'lastfm')!.tags.length, 1);
});
