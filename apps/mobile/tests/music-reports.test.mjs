// Progress reports of the music player (src/state/music.tsx report()). The provider needs React Native, so these
// checks read its source, like keep-ready.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/state/music.tsx', import.meta.url), 'utf8');
const report = src.slice(src.indexOf('const report = useCallback('), src.indexOf('/** Set up the lock screen'));

test('every report counts for the 10 s throttle, also a book played from a download (no session)', () => {
  // The status listener reports when the last report is 10 s old; a book with no session returned before the time was
  // set, so its position was saved (and the sync queue written) 4 times a second.
  assert.match(src, /Date\.now\(\) - lastReportAtRef\.current >= 10_000\) \{\s*reportRef\.current\('playing'\)/);
  const set = report.indexOf('lastReportAtRef.current = Date.now();');
  assert.ok(set >= 0, 'report() sets lastReportAtRef');
  assert.ok(set < report.indexOf('return;'), 'before any return');
});

test('a stop report is about the item that played, not the one loading next', () => {
  // currentRef is already the next item when the load effect stops the last one: the server falls back to itemId when
  // the session is gone, and would count (and scrobble) the next song with the last one's position.
  assert.match(report, /itemId: s\.itemId \?\? undefined/);
  assert.doesNotMatch(report, /itemId: cur/);
  // A downloaded book's position goes to the book the player holds.
  assert.match(report, /const held = playerItemRef\.current;\s*if \(!s && !remote && held\?\.spoken && positionMs > 0\) downloadsRef\.current\.updateLocalPosition\(held\.id, positionMs\);/);
  assert.doesNotMatch(report, /updateLocalPosition\(cur/);
  // The player's item changes where its source does: a load, and the standby taking over after the last stop report.
  assert.match(src, /playerItemRef\.current = \{ id: current\.id, spoken: isSpoken \};\s*player\.replace\(/);
  assert.match(src, /report\('stopped'\);\s*clearArm\(\);\s*playerItemRef\.current = \{ id: into\.id, spoken: isSpokenAudio\(into\.type\) \};/);
  // A downloaded book that is left keeps where it was (no session, so nothing else reports its stop).
  assert.match(src, /if \(session\.current \|\| filePlayRef\.current \|\| playerItemRef\.current\?\.spoken\) report\('stopped'\);/);
});
