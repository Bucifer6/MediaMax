// Server log lines (Admin → Activity → Server log) are coloured by their [LEVEL] tag, not by words in the message.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { logLineLevel } from '../src/utils/logLevel.ts';

test('the level comes from the tag, not from words in the message', () => {
  // The owner's lines: INFO lines that mention errors were shown red, one with "warning" amber.
  assert.equal(logLineLevel('2026-12-13T09:31:02.118Z [INFO] transcoder: input failed: Error opening input: Server returned 5XX Server Error reply'), 'info');
  assert.equal(logLineLevel('2026-12-13T09:32:13.275Z [INFO] recognise: Recognise music: identified 0, tagged 78, linked 155 artist(s), 364 error(s)'), 'info');
  assert.equal(logLineLevel('2026-12-13T09:33:00.000Z [INFO] scanner: Hardware warning cleared'), 'info');
  assert.equal(logLineLevel('2026-12-13T09:34:00.000Z [WARN] metadata-http: musicbrainz: rate limited (HTTP 503)'), 'warn');
  assert.equal(logLineLevel('2026-12-13T09:35:00.000Z [ERROR] watchdog: server blocked 3.7 s'), 'error');
  assert.equal(logLineLevel('2026-12-13T09:36:00.000Z [DEBUG] recognise: musicbrainz: busy'), 'debug');
  assert.equal(logLineLevel('2026-12-13T09:37:00.000Z [FATAL] server: stopping'), 'error');
});

test('a line with a stack keeps its tag; a line without one has no level', () => {
  assert.equal(logLineLevel('2026-12-13T09:38:00.000Z [WARN] tasks: run failed Error: boom\n    at run (tasks.ts:1:1)\n    at ERROR handler'), 'warn');
  assert.equal(logLineLevel('    at Error (file.ts:1:1) [ERROR]'), null);
  assert.equal(logLineLevel('garbage'), null);
  assert.equal(logLineLevel(''), null);
  assert.equal(logLineLevel('2026-12-13 [error] lower case is not a tag the server writes'), null);
});
