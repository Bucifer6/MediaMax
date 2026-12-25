import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncLocale } from '../src/i18n/index.ts';
import { videoNote } from '../src/admin/format.ts';

test('a note about a film\'s conversion is shown in the language of the interface, any other as the server wrote it', () => {
  const note = 'Picture lowered to 720p: this server could not convert 1080p as fast as it plays';
  syncLocale('ro');
  assert.notEqual(videoNote(note), note);
  assert.match(videoNote(note), /720p.*1080p/);
  assert.equal(videoNote('Hardware: QSV'), 'Hardware: QSV');
  syncLocale('en');
  assert.equal(videoNote(note), note);
});
