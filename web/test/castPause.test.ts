// A skip on a paused Cast device that needs a new stream (src/player/castPause.ts, used by VideoPlayer.tsx and cast.ts).
// The app plays by the same rules: every case of them is in apps/mobile/tests/cast-pause.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { castPause } from '../src/player/castPause.ts';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const player = read('../src/player/VideoPlayer.tsx');
const cast = read('../src/player/cast.ts');
const between = (text: string, from: string, to: string) => {
  const at = text.indexOf(from);
  assert.ok(at >= 0, from);
  return text.slice(at, text.indexOf(to, at));
};

/** One stream, from the skip to the device's answer. `asking` happens while the server answers, `loading` while the device loads. */
const skip = async (hold: ReturnType<typeof castPause>, { keep = true, asking, loading }: { keep?: boolean; asking?: () => void; loading?: () => void } = {}) => {
  const said: string[] = [];
  let done!: () => void;
  const device = {
    loadMedia: (m: { url: string; autoplay: boolean }) => {
      said.push(`${m.url} ${m.autoplay ? 'playing' : 'paused'}`);
      return new Promise<void>((resolve) => (done = resolve));
    },
    play: async () => void said.push('play'),
    pause: async () => void said.push('pause'),
  };
  const into = hold.streamAsked(keep);
  asking?.();
  const loaded = into(device, { url: 'film' }, () => null);
  loading?.();
  done();
  said.push((await loaded) ? 'is paused' : 'plays');
  return said;
};

test('a skip leaves a paused Cast device paused; the last Play or Pause counts, wherever it was pressed', async () => {
  const hold = castPause();
  assert.deepEqual(await skip(hold), ['film playing', 'plays']);
  hold.asked(true);
  assert.deepEqual(await skip(hold), ['film paused', 'is paused']);
  assert.deepEqual(await skip(hold, { asking: () => hold.asked(false) }), ['film playing', 'plays']);
  assert.deepEqual(await skip(hold, { loading: () => hold.asked(true) }), ['film playing', 'pause', 'is paused'], 'pressed while the stream loads');
  hold.said('playing');
  assert.deepEqual(await skip(hold), ['film playing', 'plays'], 'played with the TV\'s own remote');
  hold.asked(true);
  assert.deepEqual(await skip(hold, { keep: false }), ['film playing', 'plays'], 'another quality or sound track: it plays, as before');
});

test('the rules are the app\'s', () => {
  assert.equal(read('../src/player/castPause.ts'), read('../../shared/src/castPause.ts'), 'run npm run sync-types');
});

test('wiring: only a skip keeps the pause, and every Play and Pause for the Cast device is remembered', () => {
  assert.match(between(player, 'const seekTo = useCallback(', 'endedEarly.current = false;'), /if \(!has\) return start\(\{ \.\.\.optsRef\.current, kind: 'carry', startMs: target, keepPause: true \}\);/);
  const start = between(player, 'startCastRef.current = async (', '\n  };');
  assert.match(start, /castHold\.current\.streamAsked\(!!opts\.keepPause\);[\s\S]*await answerOf\(/, 'before the server is asked');
  assert.match(start, /optsRef\.current = \{ \.\.\.opts, keepPause: undefined \};/, 'the next start is no skip');
  assert.match(start, /if \(stale\(\)\) return;[\s\S]*reportCast\(paused \? 'paused' : 'playing'\);/);
  assert.match(between(player, 'const castPlay = ', '\n  };'), /castHold\.current\.asked\(!play\);[\s\S]*castRef\.current\.setPaused\(!play\);/);
  assert.match(between(player, 'const togglePlay = useCallback(', '\n  }, ['), /if \(castingRef\.current\) \{[\s\S]*castPlay\(play\);[\s\S]*return;/);
  assert.match(between(player, 'const sync = useSyncPlay({', '\n  });'), /if \(action !== 'seek'\) castPlay\(action === 'play'\);/, 'the room\'s too');
  assert.match(between(player, '// Mirror the remote player', '// Progress every 10s'), /castHold\.current\.said\(/, 'and the TV\'s own remote');
  assert.doesNotMatch(player, /\.playOrPause\(/, 'a toggle would undo what was asked for');
});

test('wiring: a stream loads paused only where that is asked for; music and live TV play', () => {
  assert.match(cast, /req\.autoplay = m\.autoplay \?\? true;/);
  for (const f of ['music.tsx', 'LivePlayer.tsx']) assert.doesNotMatch(between(read(`../src/player/${f}`), 'castRef.current.load({', '});'), /autoplay/, f);
});

test('wiring: a skip doesn\'t wait for the playlist without end', () => {
  assert.match(between(player, 'const seekTo = useCallback(', 'endedEarly.current = false;'), /streamHas\(pi, target, \(signal\) => fetch\(pi\.url, \{ signal \}\)/);
});
