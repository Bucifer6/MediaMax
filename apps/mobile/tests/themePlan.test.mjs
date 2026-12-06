// Theme songs on TV title pages (src/tv/themePlan.ts; run: npm test in apps/mobile).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fadeVolume, THEME_FADE_MS, themeSongIndex } from '../src/tv/themePlan.ts';

const movie = { type: 'movie', themes: { songs: 3, videos: 0 } };
const base = { isTV: true, item: movie, screenFocused: true, musicPlaying: false };

test('a TV movie or show page with a theme song plays one (on by default)', () => {
  assert.equal(themeSongIndex(base), 0);
  assert.equal(themeSongIndex({ ...base, themeSongs: true, random: 0.99 }), 2);
  assert.equal(themeSongIndex({ ...base, item: { type: 'show', themes: { songs: 1, videos: 2 } }, random: 0.7 }), 0);
});

test('nothing plays off TVs, when switched off, covered, over music, or without a song', () => {
  assert.equal(themeSongIndex({ ...base, isTV: false }), null);
  assert.equal(themeSongIndex({ ...base, themeSongs: false }), null);
  assert.equal(themeSongIndex({ ...base, screenFocused: false }), null);
  assert.equal(themeSongIndex({ ...base, musicPlaying: true }), null);
  assert.equal(themeSongIndex({ ...base, item: { type: 'movie', themes: { songs: 0, videos: 1 } } }), null);
  assert.equal(themeSongIndex({ ...base, item: { type: 'movie' } }), null);
  assert.equal(themeSongIndex({ ...base, item: { type: 'episode', themes: { songs: 1, videos: 0 } } }), null);
  assert.equal(themeSongIndex({ ...base, item: null }), null);
});

test('the fade runs from start to end volume over THEME_FADE_MS', () => {
  assert.equal(fadeVolume(0, 0.5, 0), 0);
  assert.equal(fadeVolume(0, 0.5, THEME_FADE_MS / 2), 0.25);
  assert.equal(fadeVolume(0, 0.5, THEME_FADE_MS * 2), 0.5);
  assert.equal(fadeVolume(0.5, 0, THEME_FADE_MS), 0);
});
