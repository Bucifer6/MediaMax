// The app's problem reports to its server log (src/utils/problemReports.ts): sent only while signed in, the same
// problem once a minute, at most 10 a minute, so a failing 600-song download cannot flood the log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportProblem, setProblemReporter } from '../src/utils/problemReports.ts';

test('nothing is sent signed out; the same problem once a minute; at most 10 a minute', () => {
  assert.equal(reportProblem('music', 'x', null, 'error', 0), false);
  const sent = [];
  setProblemReporter(async (r) => sent.push(r));
  assert.equal(reportProblem('download', 'Song A failed', 'a', 'error', 1000), true);
  assert.equal(reportProblem('download', 'Song A failed', 'a', 'error', 2000), false);
  for (let i = 0; i < 15; i++) reportProblem('download', `Song ${i} failed`, null, 'error', 3000);
  assert.equal(sent.length, 10);
  assert.deepEqual(sent[0], { level: 'error', area: 'download', message: 'Song A failed', itemId: 'a' });
  assert.equal(reportProblem('download', 'Song A failed', 'a', 'error', 62_000), true, 'again after a minute');
  setProblemReporter(null);
});

test('video, live TV, music and download failures are reported', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  assert.match(read('src/player/VideoPlayerScreen.tsx'), /reportProblem\(isLive \? 'live tv' : 'video'/);
  assert.match(read('src/state/music.tsx'), /reportProblem\('music'/);
  assert.match(read('src/state/downloads.tsx'), /reportProblem\('download'/);
  assert.match(read('src/state/session.tsx'), /api\.post\('\/client-log', r\)/);
});
