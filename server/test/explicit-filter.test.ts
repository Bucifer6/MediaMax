import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createUser, getUser } = await import('../src/services/auth.ts');
const { createProfile, updateProfile } = await import('../src/services/profiles.ts');
const { db, syncExplicit } = await import('../src/db.ts');
const { accessClause, assertCanSee } = await import('../src/services/items.ts');
const { applyTrackAdvisories } = await import('../src/services/metadata/builtin.ts');
const { refreshFeatureMap, getFeatureMap } = await import('../src/services/music/featureMap.ts');
const { allowedTracks } = await import('../src/services/music/allowed.ts');

const t0 = new Date().toISOString();
const LIB = 'xf-lib';
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB, 'Music', 'music', '[]', t0);
const item = (id: string, type: string, parent: string | null, extra: object = {}, pm: object = {}) => {
  db.insert('items', { id, library_id: LIB, type, title: id, sort_title: id, parent_id: parent, extra: JSON.stringify(extra), provider_meta: JSON.stringify(pm), added_at: t0, updated_at: t0 });
  if (type === 'track') {
    db.insert('media', { id: `${id}-m`, item_id: id, path: `/music/${id}.flac`, container: 'flac', duration_ms: 1000, size: 1, mtime: 1 });
    syncExplicit(id);
  }
};
item('xf-artist', 'artist', null);
// Mixed album: one explicit track (from its tags), one clean.
item('xf-mixed', 'album', 'xf-artist');
item('xf-m1', 'track', 'xf-mixed', { advisory: 'explicit' });
item('xf-m2', 'track', 'xf-mixed');
// All-explicit album (one from tags, one from Deezer's track list).
item('xf-all', 'album', 'xf-artist');
item('xf-a1', 'track', 'xf-all', { advisory: 'explicit' });
item('xf-a2', 'track', 'xf-all');
// The track's own "clean" tag beats a provider's "explicit".
item('xf-clean', 'album', 'xf-artist');
item('xf-c1', 'track', 'xf-clean', { advisory: 'clean' }, { advisory: 'explicit' });
// Malformed JSON never breaks the flag.
db.insert('items', { id: 'xf-bad', library_id: LIB, type: 'track', title: 'bad', sort_title: 'bad', parent_id: 'xf-clean', extra: '{not json', provider_meta: '{}', added_at: t0, updated_at: t0 });
syncExplicit('xf-bad');

const visible = (u: Parameters<typeof accessClause>[0], ids: string[]) => {
  const a = accessClause(u);
  return db.all<{ id: string }>(`SELECT i.id FROM items i WHERE i.id IN (${ids.map(() => '?').join(',')}) AND ${a.sql} ORDER BY i.id`, ...ids, ...a.params).map((r) => r.id);
};

test('explicit flag: tags and Deezer advisories set items.explicit; a track\'s own tag wins', () => {
  applyTrackAdvisories('xf-all', [{ title: 'xf-a2', position: 2, advisory: 'explicit' }]);
  const flag = (id: string) => db.get<{ explicit: number }>('SELECT explicit FROM items WHERE id = ?', id)!.explicit;
  assert.deepEqual(['xf-m1', 'xf-m2', 'xf-a1', 'xf-a2', 'xf-c1', 'xf-bad'].map(flag), [1, 0, 1, 1, 0, 0]);
  applyTrackAdvisories('xf-all', [{ title: 'xf-a2', position: 2, advisory: null }]);
  assert.equal(flag('xf-a2'), 0, 'a cleared provider advisory clears the flag');
  applyTrackAdvisories('xf-all', [{ title: 'xf-a2', position: 2, advisory: 'explicit' }]);
});

test('kids profiles skip explicit music by default; the switch hides tracks, all-explicit albums, playback and DJ picks', async () => {
  const owner = await createUser({ username: 'xf-owner', password: 'pass1234' });
  const ownerUser = getUser(owner.id);
  const kid = await createProfile(ownerUser, owner.id, { displayName: 'Kid', isKids: true });
  assert.equal(kid.hideExplicit, true, 'on by default for kids profiles');
  const grown = await createProfile(ownerUser, owner.id, { displayName: 'Grown-up' });
  assert.equal(grown.hideExplicit, false, 'off by default for other profiles');

  const ids = ['xf-mixed', 'xf-m1', 'xf-m2', 'xf-all', 'xf-a1', 'xf-a2', 'xf-clean', 'xf-c1'];
  assert.deepEqual(visible(getUser(grown.id), ids), [...ids].sort());
  const kidUser = getUser(kid.id);
  assert.equal(kidUser.hideExplicit, true);
  assert.deepEqual(visible(kidUser, ids), ['xf-c1', 'xf-clean', 'xf-m2', 'xf-mixed'], 'explicit tracks and the all-explicit album are hidden; the mixed album keeps its clean track');
  assert.throws(() => assertCanSee(kidUser, 'xf-m1'), /not found/i, 'an explicit track cannot be opened or played');

  refreshFeatureMap();
  const bits = allowedTracks(kidUser);
  const map = getFeatureMap();
  const allowed = (id: string) => !!bits[map.byId(id)!.idx];
  assert.deepEqual(['xf-m1', 'xf-m2', 'xf-a1', 'xf-c1'].map(allowed), [false, true, false, true], 'DJ, radio and mixes never pick explicit tracks');

  // Turning it off (and a grown-up profile becoming a kids profile turns it on).
  await updateProfile(ownerUser, kid.id, { hideExplicit: false });
  assert.equal(visible(getUser(kid.id), ids).length, ids.length);
  const now = await updateProfile(ownerUser, grown.id, { isKids: true });
  assert.equal(now.hideExplicit, true);
});
