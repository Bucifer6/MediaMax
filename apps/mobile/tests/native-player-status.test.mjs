// Status events of Vibe's Android player view (modules/mediamax-player). The Kotlin is only built by CI, so these checks
// read the sources, like car-buttons.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../modules/mediamax-player/android/src/${p}`, import.meta.url), 'utf8');

test('mpv tells JS about time-pos once a second, not on every frame', () => {
  // time-pos is observed as a double, so mpv sends it on every video frame; each report() was an onStatus event over
  // the bridge and a re-render of VibeEngineScreen, 24 to 60 times a second.
  const mpv = read('mpv/java/tv/mediamax/player/MpvEngine.kt');
  const handler = mpv.slice(mpv.indexOf('override fun eventProperty(property: String, value: Double)'), mpv.indexOf('override fun eventProperty(property: String, value: Boolean)'));
  assert.match(handler, /"time-pos" -> \{\s*val second = value\.toLong\(\) != position\.toLong\(\)\s*position = value\s*if \(!second\) return@post\s*\}/);
  assert.match(handler, /report\(\)/);
});

test('the view\'s ticker runs only while playing', () => {
  const view = read('main/java/tv/mediamax/player/MediaMaxPlayerView.kt');
  assert.match(view, /override fun run\(\) \{\s*if \(paused\) return/);
  assert.match(view, /private fun tick\(on: Boolean\) \{\s*main\.removeCallbacks\(ticker\)\s*if \(on && isAttachedToWindow\) main\.post\(ticker\)\s*\}/);
  assert.match(view, /fun setPaused\(v: Boolean\) \{\s*paused = v\s*engine\?\.setPaused\(v\)\s*tick\(!v\)\s*\}/);
  assert.match(view, /fun pauseForBackground\(\) \{\s*paused = true\s*engine\?\.setPaused\(true\)\s*tick\(false\)\s*\}/);
  assert.match(view, /super\.onAttachedToWindow\(\)\s*tick\(!paused\)/);
  // Detached or released: no ticker left behind.
  assert.match(view, /override fun onDetachedFromWindow\(\) \{\s*main\.removeCallbacks\(ticker\)/);
  assert.match(view, /fun release\(\) \{[^}]*main\.removeCallbacks\(ticker\)/);
});
