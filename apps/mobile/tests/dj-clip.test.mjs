// Server-rendered DJ transitions on the DJ screen (src/state/dj.tsx): the pure helpers it uses from
// src/player/serverClip.ts, and how they are wired in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AUTOMIX_LATE_MS, djJoin, shapeDjTracks } from '../src/player/automix.ts';
import { CLIP_PAUSE_HOLD_MS, CLIP_SEEK_SETTLE_MS, clipHostVerdict, clipPlans, djClipPlan, outsidePauseHold, rawJoins } from '../src/player/serverClip.ts';

const item = (id) => ({ id, type: 'track', title: id, durationMs: 240000, parentId: null, index: null });
const ana = (id, bpm, extra = {}) => ({
  itemId: id, bpm, bpmConfidence: 0.9, beatOffsetMs: 120, downbeatMs: 120, timbre: null, key: null, camelot: '8A', energy: 0.6, loudnessDb: -9,
  cueInMs: 120, cueOutMs: 238000, introEndMs: null, outroStartMs: null, durationMs: 240000, analyzedAt: '', phrases: null, ...extra,
});
const fade = (extra = {}) => ({ mixOutMs: 200000, mixInMs: 500, crossfadeMs: 6000, tempoRatio: 1, style: 'fade', keyMatch: 'unknown', bpmDelta: null, ...extra });
const blend = (extra = {}) => fade({ style: 'blend', crossfadeMs: 16000, tempoRatio: 1.04, fx: 'bassSwap', swapAtMs: 8000, beatMs: 480, ...extra });
const mt = (id, bpm, transition = null) => ({ item: item(id), analysis: ana(id, bpm), transition, reason: '' });

test('rawJoins: the server\'s transitions of a batch, with the track each was planned from (shapeDjTracks\' pairing)', () => {
  const t1 = blend({ mixInMs: 1000 });
  const t2 = blend({ fx: 'echo', mixInMs: 2000 });
  // the start: the first track has no transition
  const start = [mt('a', 124), mt('b', 126, t1), mt('c', 125, t2)];
  assert.deepEqual(rawJoins(start, null), [['b', { from: 'a', tr: t1 }], ['c', { from: 'b', tr: t2 }]]);
  // a top-up: the first new track mixes in from the last one already listed
  const t3 = blend({ mixInMs: 3000 });
  assert.deepEqual(rawJoins([mt('d', 124, t3), mt('e', 124)], start[2]), [['d', { from: 'c', tr: t3 }]], 'a track with no server transition has none');
  assert.deepEqual(rawJoins([], start[2]), []);
});

test('djClipPlan: the clip plan for the pair the server planned; none for another pair (a track was dropped between)', () => {
  const a = mt('a', 124), b = mt('b', 126);
  const raw = { from: 'a', tr: blend({ pitchShiftSemitones: 1 }) };
  const clip = djClipPlan(raw, a, b, 'auto');
  assert.deepEqual(clip, clipPlans(raw.tr, a.item, a.analysis, b.item, b.analysis, 'auto', { musicRules: false }).clip);
  assert.equal(clip.pitchShiftSemitones, undefined, 'never key-shifted');
  assert.equal(djClipPlan(raw, mt('x', 124), b, 'auto'), null, 'planned from another track');
  assert.equal(djClipPlan(undefined, a, b, 'auto'), null);
  assert.equal(djClipPlan({ from: 'a', tr: fade() }, a, b, 'auto'), null, 'a plain fade needs no clip');
});

test('the DJ screen\'s shaped transition is the clip\'s fallback, and both cue B at the same mix-in', () => {
  const styles = ['auto', 'smooth', 'energetic', 'minimal'];
  const plans = [
    blend(), blend({ fx: 'echo' }), blend({ fx: 'filter' }), blend({ fx: 'none', crossfadeMs: 32000 }), blend({ crossfadeMs: 31000, mixOutMs: 180000 }),
    fade({ fx: 'filter', crossfadeMs: 9000 }), fade({ fx: 'bassSwap', swapAtMs: 3000 }), fade({ style: 'cut', fx: 'echo', crossfadeMs: 4000 }),
    blend({ tempoRatio: 1, mixInMs: 64000 }),
  ];
  let clips = 0;
  for (const style of styles) {
    for (const [i, tr] of plans.entries()) {
      // several pairs, so Auto's per-pair variety is covered
      for (const [ia, ib] of [['a', 'b'], ['c', 'd'], ['e', 'f'], ['g', 'h'], ['i', 'j'], ['k', 'l']]) {
        const A = mt(`${ia}${i}`, 124), B = mt(`${ib}${i}`, 125, tr);
        const shaped = shapeDjTracks([B], A, style)[0].transition;
        const both = clipPlans(tr, A.item, A.analysis, B.item, B.analysis, style, { musicRules: false });
        assert.deepEqual(both.fallback, shaped, `${style} ${i}: the fallback is what the decks play today`);
        assert.deepEqual(shaped, djJoin(A, B, style));
        if (!both.clip) continue;
        clips++;
        assert.equal(both.clip.mixInMs, shaped.mixInMs, `${style} ${i}: B's deck is cued for both`);
        assert.ok(both.clip.mixOutMs <= shaped.mixOutMs, `${style} ${i}: the clip starts no later than the fallback`);
      }
    }
  }
  assert.ok(clips > 50);
});

test('clipHostVerdict: the clip carries on only while it still fits what the decks play', () => {
  const ok = { phase: 'onClip', committed: true, onA: true, pairOk: true, fade: 'clip', aMs: 200500, mixOutMs: 200000, bOn: true };
  assert.equal(clipHostVerdict(ok), 'ok');
  assert.equal(clipHostVerdict({ ...ok, pairOk: false }), 'abandon', 'another pair (skip, a dropped track, a new mix)');
  assert.equal(clipHostVerdict({ ...ok, fade: 'other' }), 'abandon', 'a blend begun without the clip (Mix now, the track ended, a fallback fade first)');
  assert.equal(clipHostVerdict({ ...ok, onA: false, fade: 'other', phase: 'aligningOut' }), 'abandon', 'the next transition started during the tail');
  // the decks' blend never got going (B not ready): back on the songs
  const lead = { ...ok, phase: 'crossIn', fade: 'none', aMs: 199000 };
  assert.equal(clipHostVerdict(lead), 'ok', 'the lead');
  assert.equal(clipHostVerdict({ ...lead, phase: 'onClip', aMs: 200000 + AUTOMIX_LATE_MS }), 'ok');
  assert.equal(clipHostVerdict({ ...lead, phase: 'onClip', aMs: 200001 + AUTOMIX_LATE_MS }), 'abandon');
  assert.equal(clipHostVerdict({ ...lead, phase: 'onClip', aMs: null }), 'ok', 'no reading: no verdict');
  assert.equal(clipHostVerdict({ ...lead, committed: false, phase: 'aligningIn', aMs: 300000 }), 'ok', 'not committed: the runner decides');
  // the hand-out needs B playing
  const out = { ...ok, phase: 'aligningOut', onA: false, fade: 'none', aMs: null };
  assert.equal(clipHostVerdict(out), 'ok');
  assert.equal(clipHostVerdict({ ...out, bOn: false }), 'abandon');
  assert.equal(clipHostVerdict({ ...out, phase: 'crossOut', bOn: false }), 'abandon');
  assert.equal(clipHostVerdict({ ...ok, bOn: false }), 'ok', 'B is not needed before the hand-out');
  assert.equal(clipHostVerdict({ ...ok, phase: 'loading', committed: false, fade: 'none', bOn: false }), 'ok');
});

test('outsidePauseHold: short under a committed clip; the lock-screen deck\'s own runner seek is never a pause', () => {
  const base = { committed: false, ownSeek: false, settledAt: null, now: 10000 };
  assert.equal(outsidePauseHold(base, 1500), 1500, 'no clip: today\'s hold');
  assert.equal(outsidePauseHold({ ...base, committed: true }, 1500), CLIP_PAUSE_HOLD_MS);
  assert.equal(CLIP_PAUSE_HOLD_MS, 300);
  // B owns the lock screen in aligningOut while the runner seeks it
  assert.equal(outsidePauseHold({ ...base, committed: true, ownSeek: true }, 1500), null, 'on its way');
  assert.equal(outsidePauseHold({ ...base, committed: true, settledAt: 10000 - CLIP_SEEK_SETTLE_MS + 1 }, 1500), null, 'settling');
  assert.equal(outsidePauseHold({ ...base, committed: true, settledAt: 10000 - CLIP_SEEK_SETTLE_MS }, 1500), CLIP_PAUSE_HOLD_MS, 'settled: counted again');
  assert.equal(outsidePauseHold({ ...base, ownSeek: true }, 1500), null);
});

/* ------------------------------------------- Wiring in the DJ screen ------------------------------------------- */

test('DJ screen wiring: clips asked for only when the server renders them, played under the decks, stopped whenever the music changes', () => {
  const dj = readFileSync(new URL('../src/state/dj.tsx', import.meta.url), 'utf8');
  const client = readFileSync(new URL('../src/api/client.ts', import.meta.url), 'utf8');
  assert.match(client, /djClip\(body: DjClipRequest, signal\?: AbortSignal\)/);
  // the server's say-so, read once per start (a failure: no clips)
  assert.match(dj, /clipsRef\.current = false;[\s\S]{0,200}\.djStatus\(\)\n\s*\.then\(\(st\) => \{\n\s*if \(!stale\(\)\) clipsRef\.current = !!st\.clips;/);
  // the server's own transitions are kept before both shapings
  assert.match(dj, /for \(const \[id, raw\] of rawJoins\(batch, null\)\) rawTransRef\.current\.set\(id, raw\);\n\s*tracksRef\.current = shapeDjTracks\(batch, null, djStyle\(\)\);/);
  assert.match(dj, /for \(const \[id, raw\] of rawJoins\(fresh, last\)\) rawTransRef\.current\.set\(id, raw\);\n\s*const add = shapeDjTracks\(fresh, last, djStyle\(\)\);/);
  // requests: online and signed in, the server renders clips, A at 1×, due; a stale clip never plays
  assert.match(dj, /if \(!a \|\| !cur \|\| !nx \|\| clipRef\.current \|\| !clipsRef\.current \|\| !onlineRef\.current\) return;/);
  assert.match(dj, /if \(!plan \|\| live\.rate !== 1 \|\| !clipRequestDue\(plan, posMs, live\.rate\)\) return;/);
  assert.match(dj, /if \(!q \|\| !clipMatches\(sent, cur\.item\.id, nx\.item\.id, q\)\) \{/);
  // positions: media ms in, stream ms out
  assert.match(dj, /return d\.player\.isLoaded \? d\.offsetMs \+ d\.player\.currentTime \* 1000 : null;/);
  assert.match(dj, /clipSeek\(k, 'b', b\.player, c\.ms - b\.offsetMs\);/);
  assert.match(dj, /seeking: \(ph === 'aligningIn' && k\.seeking === 'clip'\) \|\| \(ph === 'aligningOut' && k\.seeking === 'b'\),/);
  // levels: the decks × their share, the clip × its share × ReplayGain × the host duck
  assert.match(dj, /d\.volume = v \* duckRef\.current\.value \* songShare\(\);/);
  assert.match(dj, /mix\.clip \* clipGain\(k\.res, clipMs, k\.gainA, k\.gainB\) \* duckRef\.current\.value/);
  // the decks run the clip's plan while it is committed, cued for the earlier mix-out
  assert.match(dj, /const tr = underClip\?\.plan \?\? nextTrack\.transition \?\?/);
  assert.match(dj, /const cueBy = mixOut != null && clipOut != null \? Math\.min\(mixOut, clipOut\) : mixOut;/);
  // the clip steps before the fade; it is stopped on pause, Mix now, skip, stop / a new mix (teardown)
  assert.ok(dj.indexOf('stepClip(now);') > 0 && dj.indexOf('stepClip(now);') < dj.indexOf('if (fadeRef.current) {\n      stepFade();'));
  assert.match(dj, /if \(phaseRef\.current !== 'playing' && phaseRef\.current !== 'loading'\) return;\n\s*\/\/[^\n]*\n\s*abandonClip\(\);/, 'pause');
  assert.match(dj, /const teardown = \(phase: 'idle' \| 'ended'\) => \{\n\s*abandonClip\(\);/, 'stop, a new mix, the end');
  assert.match(dj, /\/\/ A server clip stops: Mix now is today's 8 s fade\.\n\s*abandonClip\(\);/);
  // skip stops the clip only when it drops the clip's own B (before the fade); mid-fade and in the tail it plays on
  assert.match(dj, /if \(skipped && \(clipRef\.current\?\.sent\.to === skipped \|\| clipReqRef\.current\?\.key\.endsWith\(`>\$\{skipped\}`\)\)\) abandonClip\(\);/);
  assert.doesNotMatch(dj, /skipNext: \(\) => \{\n\s*(\/\/[^\n]*\n\s*)*abandonClip\(\);/, 'not on every skip');
  // the lock-screen pause hold: short under a clip, the runner's own seek of B's deck not counted
  assert.match(dj, /const hold = outsidePauseHold\(\{ committed: !!k\?\.runner\.committed\(\), ownSeek: ownDeck && k\?\.seeking === 'b', settledAt: ownDeck \? k!\.bSettledAt : null, now \}, 1500\);/);
  assert.match(dj, /if \(which === 'b'\) k\.bSettledAt = Date\.now\(\);/);
  // the queue names the clip's effect while it plays (as the music player's "Mixing into")
  assert.match(dj, /clipFx: clipRef\.current\?\.runner\.committed\(\)\n\s*\? \{ itemId: clipRef\.current\.sent\.to, transition: clipRef\.current\.plan, label: clipLabel\(clipRef\.current\.res\.transition\) \}/);
  assert.match(readFileSync(new URL('../app/dj.tsx', import.meta.url), 'utf8'), /clip=\{dj\.clipFx\?\.itemId === tr\.item\.id \? dj\.clipFx : null\}/);
  // B's tempo ease waits for the clip to hand over; an outside seek is followed
  assert.match(dj, /if \(k && f\.clipKey === k\.key && k\.runner\.committed\(\)\) k\.heldEase = \{ deck: f\.to \};/);
  assert.match(dj, /if \(k\.watch\.check\(now, onA \? 'a' : 'b', off, !onA && k\.seeking === 'b'\)\) return abandonClip\(\);/);
  // Android in the background: the clip player's updates step the scheduler too
  assert.match(dj, /\[playerA, playerB, clipPlayer\]\.map\(\(p\) => p\.addListener\('playbackStatusUpdate'/);
});
