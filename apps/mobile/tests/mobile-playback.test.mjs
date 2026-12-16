import { test } from 'node:test';
import assert from 'node:assert/strict';
import { currentArtworkUri, localArtwork, saveCover } from '../src/state/localAudio.ts';
import { djPlayer } from '../src/car/djPlayer.ts';
import { damageReport } from '../src/state/damage.ts';

test('iOS artwork moves with Documents and stays inside the correct server, profile and song', () => {
  const record = { id: 'x', serverId: 's', userId: 'u', fileUri: null };
  const restore = (path, r = record) => currentArtworkUri(r, 'file:///new/Documents/', 'poster', 'file:///old/Documents/downloads/' + path);
  assert.equal(restore('s/u/x.poster.jpg'), 'file:///new/Documents/downloads/s/u/x.poster.jpg');
  for (const path of ['s/u/x.backdrop.jpg', 's/u/y.poster.jpg', 's/v/x.poster.jpg', 's/x.poster.jpg', 'z/u/x.poster.jpg']) assert.equal(restore(path), null);
  assert.equal(restore('s/x.poster.jpg', { ...record, legacy: true }), 'file:///new/Documents/downloads/s/x.poster.jpg');
  assert.equal(localArtwork({ posterUri: null, backdropUri: 'file:///saved.jpg' }), 'file:///saved.jpg');
});

test('a missing poster falls back to the next distinct image without interrupting playback', async () => {
  const paths = [];
  const uri = await saveCover({ posterUrl: 'broken', thumbUrl: 'broken', backdropUrl: 'album' }, async (path) => {
    paths.push(path);
    if (path === 'broken') throw new Error('404');
    return 'file:///album.jpg';
  });
  assert.equal(uri, 'file:///album.jpg');
  assert.deepEqual(paths, ['broken','album']);
});

test('DJ feedback follows the audible deck in both directions and never the paused music queue', () => {
  const deck = (id, positionMs) => ({ track: { item: { id, type: 'track' } }, playing: true, positionMs });
  const mix = { active: true, liveDeck: 'A', decks: { A: deck('a', 30000), B: deck('b', 4000) } };
  assert.equal(djPlayer(mix).current, null);
  for (const liveDeck of ['A','B']) {
    for (const audibleItemId of ['a','b']) {
      const p = djPlayer({ ...mix, liveDeck, audibleItemId });
      assert.equal(p.current.id, audibleItemId);
      assert.equal(p.positionMs, audibleItemId === 'a' ? 30000 : 4000);
      assert.deepEqual(p.queue, [p.current]);
    }
  }
  assert.equal(djPlayer({ active: false }), null);
});

test('damage state is shared, rejects stale responses, ignores double taps and rolls back failures', async () => {
  const initial = Promise.withResolvers();
  const request = Promise.withResolvers();
  let reports = 0;
  const api = { damagedState: () => initial.promise, reportDamaged: () => { reports++; return request.promise; }, cancelDamaged: async () => { throw Error('offline'); } };
  const car = damageReport(api, 'song');
  const phone = damageReport(api, 'song');
  const unsubscribe = phone.subscribe(() => {});
  const result = car.toggle();
  await phone.toggle();
  assert.equal(reports, 1);
  request.resolve();
  await result;
  initial.resolve({ reported: false });
  await Promise.resolve();
  assert.equal(phone.read(), true);
  assert.equal(damageReport({ ...api }, 'song').read(), false);
  await assert.rejects(phone.toggle(), /offline/);
  assert.equal(car.read(), true);
  unsubscribe();
});
