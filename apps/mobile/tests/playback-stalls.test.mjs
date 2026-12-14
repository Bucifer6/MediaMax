// Stalls in the native video player (src/player/stallAbr.ts, wired in VideoPlayerScreen.tsx): counted for the
// server's diagnostics, not reported as pauses, and Auto quality stepping down on streams the player can't adapt itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  LONG_STALL_MS, STALL_GRACE_MS, STALL_WINDOW_MS, STEP_DOWN_COOLDOWN_MS, progressStateFor, restartStreamKbps, stallLog, stepDownBps, stepDownDue,
} from '../src/player/stallAbr.ts';

const screen = readFileSync(new URL('../src/player/VideoPlayerScreen.tsx', import.meta.url), 'utf8');
/** The body of `useEventListener(player, '<event>', …)`. */
const listener = (event) => {
  const at = screen.indexOf(`useEventListener(player, '${event}'`);
  assert.ok(at >= 0, `${event} listener`);
  return screen.slice(at, screen.indexOf('\n  });', at));
};
/** The body of `const <name> = …` up to the next blank line. */
const block = (name) => {
  const at = screen.search(new RegExp(`const ${name} = `));
  assert.ok(at >= 0, name);
  return screen.slice(at, screen.indexOf('\n\n', at));
};

test('stall log: counts and times stalls, an open one up to now', () => {
  let now = 1000;
  const log = stallLog(() => now);
  assert.deepEqual(log.totals(), { stalls: 0, stallMs: 0 });
  assert.equal(log.openSince(), null);
  log.begin();
  now += 3000;
  log.begin(); // still the same stall
  assert.deepEqual(log.totals(), { stalls: 1, stallMs: 3000 });
  assert.equal(log.openSince(), 1000);
  log.end();
  assert.equal(log.openSince(), null);
  now += 10_000;
  log.end(); // nothing open
  log.begin();
  now += 1500;
  log.end();
  assert.deepEqual(log.totals(), { stalls: 2, stallMs: 4500 });
  assert.deepEqual(log.starts(), [1000, 14_000]);
});

test('a stall (status loading) is not a pause; playing again is reported', () => {
  assert.equal(progressStateFor(false, 'loading'), null);
  assert.equal(progressStateFor(false, 'readyToPlay'), 'paused');
  assert.equal(progressStateFor(false, 'idle'), 'paused');
  assert.equal(progressStateFor(true, 'readyToPlay'), 'playing');
});

test('step-down is due after two stalls within a minute, past the start-up grace, with a cooldown', () => {
  const since = 0;
  const due = (starts, now, lastTry = null) => stepDownDue(starts, { now, playingSince: since, lastTry });
  assert.equal(due([10_000], 11_000), false, 'one stall is not enough');
  assert.equal(due([10_000, 30_000], 31_000), true);
  assert.equal(due([1000, 30_000], 31_000), false, 'the first stall was the start-up fill');
  assert.equal(due([STALL_GRACE_MS, 30_000], 31_000), true);
  assert.equal(due([10_000, 10_000 + STALL_WINDOW_MS + 1], 10_000 + STALL_WINDOW_MS + 2), false, 'too far apart');
  assert.equal(stepDownDue([10_000, 30_000], { now: 31_000, playingSince: null, lastTry: null }), false, 'never played');
  // After a check: stalls before it don't count again, and nothing happens during the cooldown.
  assert.equal(due([10_000, 30_000, 40_000], 41_000, 31_000), false);
  const later = 31_000 + STEP_DOWN_COOLDOWN_MS;
  assert.equal(due([10_000, 30_000, later + 1000, later + 2000], later + 3000, 31_000), true);
  assert.equal(due([10_000, 30_000, 40_000, 50_000], 51_000, 31_000), false, 'cooldown');
});

test('one stall still going after LONG_STALL_MS is due too', () => {
  // AVPlayer waits for a full buffer when the link is far below the stream: e.g. 70 s stalls with 15 s of play
  // between them, whose starts are never within a minute of each other.
  const starts = [20_000, 105_000, 190_000];
  for (const t of starts) assert.equal(stepDownDue(starts.filter((x) => x <= t), { now: t, playingSince: 0, lastTry: null }), false);
  const open = (since, now, lastTry = null, playingSince = 0) => stepDownDue([since], { now, playingSince, lastTry, openSince: since });
  assert.equal(open(20_000, 20_000 + LONG_STALL_MS), true);
  assert.equal(open(20_000, 20_000 + LONG_STALL_MS - 1), false, 'not long yet');
  assert.equal(stepDownDue([20_000], { now: 40_000, playingSince: 0, lastTry: null, openSince: null }), false, 'it ended');
  assert.equal(open(2000, 2000 + LONG_STALL_MS), false, 'the start-up fill');
  assert.equal(open(60_000, 60_000 + LONG_STALL_MS, 10_000), false, 'cooldown after the last check');
  assert.equal(open(140_000, 140_000 + LONG_STALL_MS, 10_000), true);
  assert.equal(open(140_000, 300_000, 150_000), false, 'checked during this stall already');
});

test('what a restart stream asks of the connection', () => {
  assert.equal(restartStreamKbps({ method: 'direct', sourceBitrate: 60_000, maxBitrate: null }, 20e6), 60_000);
  assert.equal(restartStreamKbps({ method: 'remux', sourceBitrate: 40_000, maxBitrate: 8000 }, null), 40_000);
  // A single transcode was started at 0.8 × the measurement, under the caps and the source.
  assert.equal(restartStreamKbps({ method: 'transcode', sourceBitrate: 60_000, maxBitrate: null }, 10e6), 8000);
  assert.equal(restartStreamKbps({ method: 'transcode', sourceBitrate: 60_000, maxBitrate: 4000 }, 10e6), 4000);
  // Started without a measurement, the server encoded at its own default bitrate (8000 unless the admin changed it)
  // under the caps: only a cap bounds it. Assuming the source (60000) made a "step-down" reload at 24000.
  assert.equal(restartStreamKbps({ method: 'transcode', sourceBitrate: 60_000, maxBitrate: null }, null), null);
  assert.equal(restartStreamKbps({ method: 'transcode', sourceBitrate: 60_000, maxBitrate: 6000 }, null), 6000);
  assert.equal(restartStreamKbps({ method: 'transcode', sourceBitrate: 3000, maxBitrate: 6000 }, null), 3000);
  assert.equal(restartStreamKbps({ method: 'transcode', sourceBitrate: null, maxBitrate: null }, null), null);
  // A live re-encode runs at the server's fixed quality, which it names. At the lowest (720) with a 600 kbps link,
  // 0.8 × the measurement (480) understated it, and each new measurement "stepped down" to the same stream again.
  assert.equal(restartStreamKbps({ method: 'live', sourceBitrate: null, maxBitrate: 720 }, 600e3), 720);
  assert.equal(restartStreamKbps({ method: 'live', sourceBitrate: null, maxBitrate: 8000 }, 2e6), 8000, 'joined a higher quality: the server had no room');
  assert.equal(restartStreamKbps({ method: 'live', sourceBitrate: null, maxBitrate: 4000 }, null), 4000);
  // The copy names no bitrate (and answers no adaptiveMode): nothing to step down from.
  assert.equal(restartStreamKbps({ method: 'live', sourceBitrate: null, maxBitrate: null }, 2e6), null);
  // The guard then stops a step-down that rejoined the same job from looping.
  assert.equal(stepDownBps(1e6, restartStreamKbps({ method: 'live', sourceBitrate: null, maxBitrate: 4000 }, 1e6), { last: { gen: 3, fromKbps: 4000 }, gen: 3 }), null);
});

test('reload lower only when the fresh measurement is below what the stream needs', () => {
  assert.equal(stepDownBps(5e6, 8000), 5e6, '4 Mbps usable < 8 Mbps stream');
  assert.equal(stepDownBps(20e6, 8000), null, 'the link is fine: something else stalled');
  assert.equal(stepDownBps(null, 8000), null, 'no measurement');
  assert.equal(stepDownBps(5e6, null), null, 'stream bitrate unknown');
  // The load a step-down started did not lower the stream (the server sent the same file again): stop trying.
  const last = { gen: 4, fromKbps: 60_000 };
  assert.equal(stepDownBps(5e6, 60_000, { last, gen: 4 }), null);
  assert.equal(stepDownBps(2e6, 4000, { last: { gen: 4, fromKbps: 8000 }, gen: 4 }), 2e6, 'it did lower it');
  // Any other load since (a dropout reconnect that measured a good link again and went back to the file) may step
  // down from the same bitrate again; the old guard kept it stalling for the rest of the film.
  assert.equal(stepDownBps(3e6, 60_000, { last, gen: 7 }), 3e6);
});

test('wiring: a stall is not reported as a pause, and resuming is reported at once', () => {
  const body = listener('playingChange');
  assert.match(body, /progressStateFor\(isPlaying, player\.status\)/);
  assert.doesNotMatch(body, /report\('paused'\)/);
});

test('wiring: stalls are counted from the player status and sent with progress', () => {
  assert.match(listener('statusChange'), /s === 'loading'[\s\S]*noteStall\(\)/);
  assert.match(listener('statusChange'), /stalls\.current\.end\(\)/);
  assert.match(listener('playingChange'), /stalls\.current\.end\(\)/);
  assert.match(block('report'), /\.\.\.stalls\.current\.totals\(\)/);
  // Not a stall: before this load has played, a seek, a reload waiting to run, casting.
  const note = block('noteStall');
  for (const guard of [/castingRef\.current/, /playedGen\.current !== loadGen\.current/, /seekReload\.current\?\.pending\(\)/, /pendingStartRef\.current != null/, /seekAt\.current/]) assert.match(note, guard);
  // A session ending on a reload or a reconnect hands over its stalls first.
  assert.match(block('endSession'), /sessionProgress[\s\S]*\.finally\(\(\) => api\.stopSession/);
});

test('wiring: a Chromecast session starts with no stalls of its own, not the phone\'s', () => {
  const at = screen.indexOf('castLoadRef.current = async');
  assert.ok(at >= 0);
  const castLoad = screen.slice(at, screen.indexOf('\n  };', at));
  assert.match(castLoad, /endSession\(prev\)[\s\S]*infoRef\.current = pi;[\s\S]*stalls\.current = stallLog\(\);/);
});

test('wiring: a pause made during a stall is reported once the buffer is back and playback has not resumed', () => {
  const status = listener('statusChange');
  assert.match(status, /const stalled = stalls\.current\.openSince\(\) != null;\s*stalls\.current\.end\(\);/);
  assert.match(status, /if \(\(stalled \|\| [^)]*\) && s === 'readyToPlay'\)[\s\S]*setTimeout\([\s\S]*gen === loadGen\.current && !castingRef\.current && !player\.playing && player\.status === 'readyToPlay'\) report\('paused'\)[\s\S]*RESUME_AFTER_STALL_MS\)/);
});

test('wiring: leaving the app during a stall is not reported as a pause', () => {
  // Control Center, the app switcher or locking the phone while the player buffers: `playing` is false (playingChange
  // ran), but the stall is not a pause, so no pause webhook / Home Assistant 'paused' / Trakt pause and resume pair.
  const at = screen.indexOf("AppState.addEventListener('change'");
  assert.ok(at >= 0, 'AppState listener');
  const body = screen.slice(at, screen.indexOf('\n    });', at));
  assert.doesNotMatch(body, /report\(playingRef\.current \? 'playing' : 'paused'\)/);
  // A stall still open counts as playing (the server was told 'playing' before it began); not the phone's while casting.
  assert.match(body, /const stalled = !castingRef\.current && stalls\.current\.openSince\(\) != null;/);
  // TV pauses the player itself when leaving: that is a pause, stalled or not.
  assert.match(body, /const pausedHere = Platform\.isTV && !castingRef\.current;\s*if \(pausedHere\)[\s\S]*player\.pause\(\)/);
  assert.match(body, /report\(playingRef\.current \|\| \(stalled && !pausedHere\) \? 'playing' : 'paused'\);/);
});

test('wiring: a step-down reload never starts playback the viewer paused during the stall', () => {
  // A pause from the lock screen, AirPods out or the media notification during a stall raises no event (playing was
  // already false; expo-video keeps status 'loading' until the buffer refills, VideoPlayerObserver.swift
  // onTimeControlStatusChanged, VideoPlayer.kt playerStateToPlayerStatus). So the reload asks for play() only when
  // playback is moving; otherwise load() leaves the native player's own play / pause as it is.
  const step = block('maybeStepDown');
  assert.match(step, /void load\(resumeAt\(\), \{ audio: audioIndex, measuredBps: bps, paused: !playingRef\.current \}\);/);
  assert.doesNotMatch(step, /paused:[^}]*player\.status/);
  // load() plays only when not told to stay paused, and never pauses or stops the native player itself, so replace()
  // keeps AVPlayer.rate / ExoPlayer.playWhenReady: a stall plays on in the lower stream, a pause stays paused.
  const loadBody = block('load');
  assert.match(loadBody, /player\.replace\(\{[\s\S]*\}\);\s*if \(!opts\.paused\) player\.play\(\);/);
  assert.doesNotMatch(loadBody, /player\.pause\(\)|player\.playing = /);
  // The reloaded session hears it is paused when the lower stream comes up paused, as after a stall.
  assert.match(listener('statusChange'), /if \(\(stalled \|\| steppedDown\.current\?\.gen === loadGen\.current\) && s === 'readyToPlay'\)/);
});

test('wiring: live TV is started at the measured bandwidth and steps down like a single transcode', () => {
  // 1.0.32: the server re-encoded every live channel at 8 Mbps, and a phone on mobile data froze. The live start now
  // sends what the connection carries, and a re-encoded channel (adaptiveMode 'restart', maxBitrate) can step down.
  const loadBody = block('load');
  assert.match(loadBody, /measured = \(opts\.auto \?\? autoRef\.current\) \? opts\.measuredBps \?\? \(await measureBandwidth\(api\)\) : null;\s*if \(stale\(null\)\) return;\s*const reencode/);
  assert.match(loadBody, /api\.playChannel\(channelId, \{[\s\S]*\.\.\.\(measured && measured >= 1000 \? \{ measuredBandwidth: Math\.round\(measured \/ 1000\) \} : \{\}\),/);
  assert.doesNotMatch(block('maybeStepDown'), /method === 'live'/);
});

test('wiring: catch-up is never stepped down, and a re-encode the server chose is not taken for the copy', () => {
  // A catch-up reload asks for the programme's start again and gets no position back: a step-down started the
  // programme over. 1.0.32 servers answer 'restart' for a re-encoded catch-up, so the app checks it itself.
  assert.match(block('maybeStepDown'), /if \(!autoRef\.current \|\| !pi \|\| pi\.adaptiveMode !== 'restart' \|\| offlineUri \|\| catchup\) return;/);
  // Lowered for the connection, the server re-encodes a channel this device could decode and says the bitrate: that it
  // played must not mark the channel as one whose copy plays here (failurePolicy would then never try the re-encode).
  assert.match(block('load'), /copy = catchup \|\| reencode \|\| pi\.maxBitrate \? null : channelId;/);
});

test('wiring: Auto quality steps down only on restart streams, with a fresh probe', () => {
  const step = block('maybeStepDown');
  assert.match(step, /!autoRef\.current/);
  assert.match(step, /adaptiveMode !== 'restart'/);
  assert.match(step, /stepDownDue\(/);
  assert.match(step, /measureBandwidth\(api, \{ force: true \}\)/);
  assert.match(step, /stepDownBps\(/);
  assert.match(step, /load\(resumeAt\(\), \{ audio: audioIndex, measuredBps/);
  // The reload uses that measurement instead of the remembered figure.
  assert.match(screen, /opts\.measuredBps \?\? \(await measureBandwidth\(api\)\)/);
});

test('wiring: the step-down answer is checked against the state when it lands', () => {
  const step = block('maybeStepDown');
  // A cast started or a pause made while the probe ran (up to 2.5 s): no second receiver load, no play over a pause.
  assert.match(step, /\.then\(\(fresh\) => \{\s*if \(gen !== loadGen\.current \|\| !autoRef\.current \|\| castingRef\.current\) return;/);
  assert.match(step, /paused: !playingRef\.current \}/);
  // The guard against a step-down that did not lower the stream holds for the load that step-down started only.
  assert.match(step, /stepDownBps\(fresh, streamKbps, \{ last: steppedDown\.current, gen \}\)/);
  assert.match(step, /void load\([^\n]*\);\s*\n(\s*\/\/[^\n]*\n)*\s*steppedDown\.current = \{ gen: loadGen\.current, fromKbps: streamKbps \};/);
});

test('wiring: one long stall is checked too, and the timer goes with the screen', () => {
  assert.match(block('noteStall'), /setTimeout\(maybeStepDown, LONG_STALL_MS\)/);
  assert.match(block('maybeStepDown'), /openSince: stalls\.current\.openSince\(\)/);
  assert.match(screen, /loadGen\.current\+\+; \/\/ a load still in flight stops its own session\s*\n\s*if \(longStall\.current\) clearTimeout\(longStall\.current\);/);
});
