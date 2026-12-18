// Whether the listener picked a fade length on this phone (src/player/fadeChoice.ts), kept per signed-in user or
// profile, and the fade the phone plays for a user as the server sends it (run: npm test in apps/mobile).
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FADE_CHOSEN_KEY, FadeChoiceStore, fadeChoiceOwner, fadeChosenKey } from '../src/player/fadeChoice.ts';
import { effectiveFadeSec } from '../src/player/crossfade.ts';
import { syncLocale } from '../src/i18n/index.ts';
import { crossfadeLabel } from '../src/player/crossfadeLabel.ts';

const crossfadeLabelOf = (pref, chosen) => crossfadeLabel(effectiveFadeSec(pref, chosen));

/** In-memory storage, as AsyncStorage through getJSON / setJSON. */
function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  const reads = [];
  return {
    data,
    reads,
    get: async (key) => {
      reads.push(key);
      return data.has(key) ? data.get(key) : null;
    },
    set: async (key, value) => void data.set(key, value),
  };
}

/** A user as GET /auth/me sends it: the server fills musicCrossfadeSec with 0 for anyone who never chose one. */
const me = {
  id: 'u1', username: 'ann', displayName: 'Ann', isAdmin: false, isKids: false,
  preferences: {
    audioLanguage: null, subtitleLanguage: null, subtitleMode: 'auto', autoplayNext: true, skipIntros: false, maxBitrate: null,
    themeId: null, replayGain: 'auto', musicCrossfadeSec: 0,
  },
};

test('the flag is kept per server and user or profile', () => {
  assert.equal(FADE_CHOSEN_KEY, 'vibe.music.fadeChosen');
  assert.equal(fadeChoiceOwner('srv1', 'u1'), 'srv1.u1');
  assert.equal(fadeChoiceOwner('srv1', null), null, 'nobody signed in');
  assert.equal(fadeChoiceOwner(undefined, 'u1'), null);
  assert.equal(fadeChosenKey('srv1.u1'), 'vibe.music.fadeChosen.srv1.u1');
  assert.notEqual(fadeChosenKey(fadeChoiceOwner('srv1', 'u1')), fadeChosenKey(fadeChoiceOwner('srv1', 'kid')));
});

test('choose stores the flag under that user only; a new store reads it back', async () => {
  const storage = fakeStorage();
  const store = new FadeChoiceStore(storage);
  const ann = fadeChoiceOwner('srv1', 'u1');
  const kid = fadeChoiceOwner('srv1', 'kid');
  await store.load(ann);
  await store.load(kid);
  assert.equal(store.get(ann), false);
  await store.choose(ann);
  assert.equal(store.get(ann), true);
  assert.equal(store.get(kid), false, 'another profile on this phone is not affected');
  assert.deepEqual([...storage.data], [['vibe.music.fadeChosen.srv1.u1', true]]);
  const again = new FadeChoiceStore(storage);
  await again.load(ann);
  await again.load(kid);
  assert.equal(again.get(ann), true);
  assert.equal(again.get(kid), false);
});

test('false until the read completes; read once per user; listeners hear the change', async () => {
  const ann = fadeChoiceOwner('srv1', 'u1');
  const storage = fakeStorage({ [fadeChosenKey(ann)]: true });
  const store = new FadeChoiceStore(storage);
  let heard = 0;
  const off = store.subscribe(() => heard++);
  const pending = store.load(ann);
  assert.equal(store.get(ann), false, 'not read yet: 5 s plays meanwhile');
  void store.load(ann);
  await pending;
  assert.equal(store.get(ann), true);
  assert.equal(heard, 1);
  await store.load(ann);
  assert.deepEqual(storage.reads, [fadeChosenKey(ann)], 'read once');
  off();
  await store.choose(ann);
  assert.equal(heard, 1, 'unsubscribed');
  assert.equal(store.get(null), false, 'nobody signed in');
  await store.load(null);
  await store.choose(null);
  assert.equal(storage.reads.length, 1);
});

test('a slow read that finds nothing does not undo a choice made meanwhile; a failing storage reads as not chosen', async () => {
  const ann = fadeChoiceOwner('srv1', 'u1');
  let release;
  const slow = { get: () => new Promise((r) => (release = r)), set: async () => undefined };
  const store = new FadeChoiceStore(slow);
  const pending = store.load(ann);
  await store.choose(ann);
  release(null);
  await pending;
  assert.equal(store.get(ann), true);
  const broken = new FadeChoiceStore({ get: async () => { throw new Error('disk'); }, set: async () => { throw new Error('disk'); } });
  await broken.load(ann);
  assert.equal(broken.get(ann), false);
  await broken.choose(ann);
  assert.equal(broken.get(ann), true, 'still chosen for this run of the app');
});

test('a user straight from /auth/me (musicCrossfadeSec 0) plays a 5 s fade until Off is picked on this phone', async () => {
  syncLocale('en');
  const store = new FadeChoiceStore(fakeStorage());
  const owner = fadeChoiceOwner('srv1', me.id);
  const pending = store.load(owner);
  // What the music provider and Settings compute (src/state/music.tsx, app/settings/playback.tsx).
  const fade = () => effectiveFadeSec(me.preferences.musicCrossfadeSec, store.get(owner));
  assert.equal(fade(), 5, 'before the flag is read');
  await pending;
  assert.equal(fade(), 5, 'never picked on this phone');
  assert.equal(crossfadeLabelOf(me.preferences.musicCrossfadeSec, store.get(owner)), 'Crossfade · 5 s');
  // The listener picks Off: the preference 0 is stored and the flag set.
  await store.choose(owner);
  assert.equal(fade(), 0);
  assert.equal(crossfadeLabelOf(0, store.get(owner)), 'Crossfade · off (gapless)');
  assert.equal(crossfadeLabelOf(8, false), crossfadeLabel(8), 'a value set on the web shows as is');
});

test('the provider and Settings both read the flag and show the same effective fade', () => {
  const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const music = src('src/state/music.tsx');
  assert.match(music, /import \{ useFadeChosen \} from '@\/state\/fadeChoice';/);
  assert.match(music, /const fadeSec = effectiveFadeSec\(user\?\.preferences\.musicCrossfadeSec, fadeChosen\);/);
  const pb = src('app/settings/playback.tsx');
  assert.match(pb, /const fadeChosen = useFadeChosen\(\);/);
  assert.match(pb, /const fadeSec = effectiveFadeSec\(p\.musicCrossfadeSec, fadeChosen\);/);
  assert.match(pb, /value=\{crossfadeLabel\(fadeSec\)\}/, 'the row shows the effective value');
  assert.match(pb, /selected: n === fadeSec/, 'the sheet selects the effective value');
  assert.match(pb, /markFadeChosen\(\)/, 'picking a value sets the flag');
  const hook = src('src/state/fadeChoice.ts');
  assert.match(hook, /fadeChoiceOwner\(server\?\.id, user\?\.id\)/, 'keyed per server and user');
});
