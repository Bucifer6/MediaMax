import { test } from 'node:test';
import assert from 'node:assert/strict';
import { currentDownloadUri, validAudioFile, localLoadState, LOCAL_LOAD_TIMEOUT_MS } from '../src/state/localAudio.ts';

test('a saved song follows Documents after an upgrade, keeping its server and profile', () => {
  const documents = 'file:///new/Documents/';
  const song = { serverId: 's', userId: 'u', id: 'song-1', fileUri: 'file:///old/Documents/downloads/s/u/song-1.m4a' };
  const uri = currentDownloadUri(song, documents);
  assert.equal(uri, documents + 'downloads/s/u/song-1.m4a');
  assert.equal(currentDownloadUri({ ...song, fileUri: uri }, documents), uri);
  for (const mismatch of [{ userId: 'other' }, { serverId: 'other' }, { id: 'different' }]) {
    assert.equal(currentDownloadUri({ ...song, ...mismatch }, documents), null);
  }
  const legacy = { ...song, fileUri: 'file:///old/Documents/downloads/s/song-1.mp3' };
  assert.equal(currentDownloadUri(legacy, documents), null);
  assert.equal(currentDownloadUri({ ...legacy, legacy: true }, documents), documents + 'downloads/s/song-1.mp3');
});

test('missing, empty, truncated and rejected downloads do not leave playback waiting', () => {
  assert.equal(validAudioFile({ exists: false, size: 0 }, 100), false);
  assert.equal(validAudioFile({ exists: true, size: 0 }, 0), false);
  assert.equal(validAudioFile({ exists: true, size: 50 }, 100), false);
  assert.equal(validAudioFile({ exists: true, size: 100 }, 100), true);
  assert.equal(localLoadState(false, 50), 'waiting');
  assert.equal(localLoadState(false, 50, true), 'failed');
  assert.equal(localLoadState(false, LOCAL_LOAD_TIMEOUT_MS), 'failed');
  assert.equal(localLoadState(true, LOCAL_LOAD_TIMEOUT_MS), 'ready');
});
