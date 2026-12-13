import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('a DJ mode mix counts as music playing for the TV theme song and the ambient screen', () => {
  const dj = src('src/state/dj.tsx');
  assert.match(dj, /const sounding = snap\.phase === 'loading' \|\| snap\.phase === 'playing';/);
  assert.match(dj, /<SoundingCtx\.Provider value=\{sounding\}>\{children\}<\/SoundingCtx\.Provider>/, 'its own context, so they do not re-render 4 times a second');
  assert.match(src('src/tv/Ambient.tsx'), /musicPlaying: !!music\.playing \|\| djSounding/);
  assert.match(src('src/tv/ThemeSong.tsx'), /musicPlaying: \(!!music\.current && music\.playing\) \|\| djSounding/);
});
