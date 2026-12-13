// Native player odds and ends: subtitle track changes only when they change (src/player/nativeTracks.ts), the screen
// size sent as maxOutputHeight (src/player/outputHeight.ts, src/api/profiles.ts), and a live channel that fails to
// start trying once more re-encoded (VideoPlayerScreen.tsx).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sameSubtitleTrack } from '../src/player/nativeTracks.ts';
import { maxOutputHeightFor, onOuterDisplay } from '../src/player/outputHeight.ts';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const screen = read('../src/player/VideoPlayerScreen.tsx');

test('same subtitle track: off and off, or the same language, label and id', () => {
  const en = { language: 'en', label: 'English' };
  assert.equal(sameSubtitleTrack(null, null), true);
  assert.equal(sameSubtitleTrack(undefined, null), true);
  assert.equal(sameSubtitleTrack(null, en), false);
  assert.equal(sameSubtitleTrack(en, null), false);
  assert.equal(sameSubtitleTrack(en, { language: 'en', label: 'English' }), true);
  assert.equal(sameSubtitleTrack(en, { language: 'en', label: 'English SDH' }), false);
  assert.equal(sameSubtitleTrack({ ...en, id: '1:0' }, { ...en, id: '2:0' }), false, 'Android tells same-named tracks apart by id');
});

test('wiring: the subtitle track is only set when it changes', () => {
  const at = screen.indexOf('// Server subtitles: fetch + parse VTT.');
  const effect = screen.slice(at, screen.indexOf('let alive = true;', at));
  assert.doesNotMatch(effect, /player\.subtitleTrack = null;/, 'no unconditional "off" on every subtitle change');
  assert.match(effect, /sameSubtitleTrack\(player\.subtitleTrack, /);
});

test('output height: the screen rounded up to a standard height, at least 720', () => {
  const phone = (displayHeight, screenShortPx, external = false) => maxOutputHeightFor({ displayHeight, screenShortPx, isTV: false, external });
  assert.equal(phone(1179, 1179), 1440, 'iPhone 15 Pro');
  assert.equal(phone(750, 750), 1080, 'iPhone SE');
  assert.equal(phone(640, 640), 720);
  assert.equal(phone(1080, 1080), 1080);
  assert.equal(phone(2400, 1080), 1080, 'Android reports a phone\'s long side: the screen\'s short side wins');
  assert.equal(phone(0, 1080), 1080, 'no native figure');
  assert.equal(phone(2048, 2048), 2160, 'big iPad');
  assert.equal(phone(2880, 2880), null, 'taller than any rendition: no limit');
  assert.equal(phone(1179, 1179, true), null, 'AirPlay: the picture is on another screen');
  // A TV box draws its interface at 1080p on a 4K panel: only the native (panel) height counts.
  assert.equal(maxOutputHeightFor({ displayHeight: 2160, screenShortPx: 1080, isTV: true, external: false }), 2160);
  assert.equal(maxOutputHeightFor({ displayHeight: 0, screenShortPx: 1080, isTV: true, external: false }), null);
});

test('foldables are not capped by the outer screen in use when playback starts', () => {
  // iPhone Duo folded: outer display 1398 px → 1440p; unfolding onto the 1878 px inner display must not stay at 1440p.
  assert.equal(maxOutputHeightFor({ displayHeight: 1398, screenShortPx: 1398, isTV: false, external: false }), 1440);
  assert.equal(maxOutputHeightFor({ displayHeight: 1398, screenShortPx: 1398, isTV: false, external: false, outerDisplay: true }), null);
});

test('outer display: Android reports the hinge off the fold as unknown, the iPhone Duo by the screen size', () => {
  assert.equal(onOuterDisplay({ os: 'android', hinge: null, screenShort: 360 }), false, 'no hinge');
  assert.equal(onOuterDisplay({ os: 'android', hinge: 'unknown', screenShort: 344 }), true, 'Galaxy Z Fold folded');
  assert.equal(onOuterDisplay({ os: 'android', hinge: 'fullyOpen', screenShort: 411 }), false, 'a Flip open');
  assert.equal(onOuterDisplay({ os: 'android', hinge: 'partiallyOpen', screenShort: 690 }), false, 'a Fold half open');
  assert.equal(onOuterDisplay({ os: 'ios', hinge: 'closed', screenShort: 466 }), true, 'iPhone Duo folded');
  assert.equal(onOuterDisplay({ os: 'ios', hinge: 'partiallyOpen', screenShort: 466 }), true, 'iPhone Duo tent pose');
  assert.equal(onOuterDisplay({ os: 'ios', hinge: 'fullyOpen', screenShort: 669 }), false, 'iPhone Duo open');
});

test('a Flip\'s folding display (1080 × 2640 px) keeps its 1080 cap; a Fold\'s inner display gets 2160', () => {
  const flip = { displayHeight: 2640, screenShortPx: 1080, isTV: false, external: false };
  assert.equal(maxOutputHeightFor({ ...flip, outerDisplay: onOuterDisplay({ os: 'android', hinge: 'fullyOpen', screenShort: 411 }) }), 1080);
  assert.equal(maxOutputHeightFor({ ...flip, outerDisplay: onOuterDisplay({ os: 'android', hinge: 'partiallyOpen', screenShort: 411 }) }), 1080);
  const fold = { displayHeight: 2176, screenShortPx: 1812, isTV: false, external: false };
  assert.equal(maxOutputHeightFor({ ...fold, outerDisplay: onOuterDisplay({ os: 'android', hinge: 'fullyOpen', screenShort: 690 }) }), 2160);
  // Folded, on its 904 px cover screen: no cap, so unfolding doesn't keep the film at 1080p.
  assert.equal(maxOutputHeightFor({ displayHeight: 2316, screenShortPx: 904, isTV: false, external: false, outerDisplay: onOuterDisplay({ os: 'android', hinge: 'unknown', screenShort: 344 }) }), null);
});

test('wiring: the profile carries maxOutputHeight, left out during AirPlay', () => {
  const profiles = read('../src/api/profiles.ts');
  assert.match(profiles, /videoDeviceProfile\(maxBitrate\?: number \| null, opts: \{ external\?: boolean \} = \{\}\)/);
  assert.match(profiles, /maxOutputHeightFor\(\{ displayHeight: n\.displayHeight,[^}]*external: !!opts\.external, outerDisplay: outerDisplay\(screenShort\) \}\)/);
  assert.match(profiles, /onOuterDisplay\(\{ os: Platform\.OS, hinge: getHinge\(\)\?\.status, screenShort \}\)/);
  assert.match(read('../src/player/warmup.ts'), /videoDeviceProfile\(o\.auto \? null : o\.bitrate, \{ external: o\.external \}\)/);
  assert.match(screen, /external: player\.isExternalPlaybackActive,/);
});

test('wiring: a live channel that fails to start is tried once more with the video re-encoded', () => {
  const status = screen.slice(screen.indexOf("useEventListener(player, 'statusChange'"));
  const onError = status.slice(0, status.indexOf("if (s === 'readyToPlay')"));
  assert.match(onError, /if \(s === 'error' && attachedGen\.current === loadGen\.current\) \{[\s\S]{0,300}?recover\('player', /);
  assert.doesNotMatch(onError, /setError\(/, 'the player error goes through recover() (failurePolicy.ts), not straight to the overlay');
  const at = screen.indexOf('const recover = ');
  assert.ok(at >= 0);
  const recover = screen.slice(at, screen.indexOf('\n  };', at));
  assert.match(recover, /failureAction\(\{/);
  assert.match(recover, /if \(action === 'reencode'\) \{[\s\S]{0,200}?reencodeFor\.current = channelId;\s*rememberLiveReencode\(key\);\s*void load\(0\);\s*return true;/);
  assert.match(recover, /if \(action === 'fail'\) fail\(message\);/);
  // Asked for at once on this tune, and on any later tune of the channel this app session.
  assert.match(screen, /const reencode = reencodeFor\.current === channelId \|\| liveReencodeRemembered\(liveReencodeKey\(api\.baseUrl, channelId\)\);/);
  assert.match(screen, /api\.playChannel\(channelId, \{[\s\S]{0,300}?\.\.\.\(reencode \? \{ reencode: 'always' \} : \{\}\)/);
});

test('wiring: a live channel that just keeps loading, with no error, gets the same retry after 20 s', () => {
  // AVPlayer can sit on a copied channel it can't start without ever raising an error; the web player waits 20 s too.
  assert.match(screen, /\nconst LIVE_START_MS = 20_000;/);
  assert.match(
    screen,
    /useEffect\(\(\) => \{\s*if \(!info \|\| !isLive \|\| catchup \|\| casting\) return;\s*const gen = attachedGen\.current;\s*const timer = setTimeout\(\(\) => \{[\s\S]{0,200}?if \(gen === loadGen\.current && playedGen\.current !== gen && !castingRef\.current && !errorRef\.current && player\.status !== 'readyToPlay'\) recoverRef\.current\('noPicture', [^;]*\);\s*\}, LIVE_START_MS\);\s*return \(\) => clearTimeout\(timer\);[\s\S]{0,120}?\}, \[info\]\);/,
  );
});
