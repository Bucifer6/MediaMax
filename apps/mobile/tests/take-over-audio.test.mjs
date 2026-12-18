// Video takes over the sound (src/player/TakeOverAudio.tsx): every screen that plays video pauses the music player.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('the take-over pauses the music player', () => {
  const src = read('src/player/TakeOverAudio.tsx');
  assert.match(src, /useEffect\(\(\) => \{\s*musicRef\.current\.pause\(\);\s*\}, \[musicRef, source\]\);/);
  assert.doesNotMatch(src, /state\/dj|djRef/);
});

test('every video screen takes over through it, none pauses only the music', () => {
  for (const p of ['app/source-player.tsx', 'app/live/multiview.tsx', 'src/player/VideoPlayerScreen.tsx', 'src/player/VibeEngineScreen.tsx']) {
    const src = read(p);
    assert.match(src, /<TakeOverAudio\b[^>]*\/>/, `${p} mounts TakeOverAudio`);
    assert.doesNotMatch(src, /\bmusic(Ref\.current)?\.pause\(\)/, `${p} pauses the music itself`);
  }
  // A live channel change takes over again.
  assert.match(read('src/player/VideoPlayerScreen.tsx'), /<TakeOverAudio source=\{channelId\} \/>/);
});
