import { test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { resolveTrackStyles, saveTrackGenres, loadTrackGenres } = await import('../src/services/music/trackGenres.ts');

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
