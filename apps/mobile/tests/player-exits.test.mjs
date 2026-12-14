// Every full-screen screen keeps a way out (owner report 2026-12-13: a player error in a light theme had an invisible
// Close and no back control, on an iOS full-screen modal that can't be swiped away), and a player failure stays put
// until the viewer acts. Source-text checks of VideoPlayerScreen.tsx, the full-screen routes and the StillWatching card.
// Run: npm test in apps/mobile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const screen = read('../src/player/VideoPlayerScreen.tsx');

/** The source of `{error ? ( … ) : null}`, the player's error overlay. */
function errorOverlay() {
  const at = screen.indexOf('{error ? (');
  assert.ok(at >= 0, 'the error overlay');
  return screen.slice(at, screen.indexOf(') : null}', screen.indexOf('</ScrollView>', at)));
}

/** A hook call's body, from `name(` to its first line that closes it at two-space indent. */
function hookBody(name) {
  const at = screen.indexOf(`${name}((`);
  assert.ok(at >= 0, name);
  return screen.slice(at, screen.indexOf('\n  }', at));
}

test('error overlay: Close and (phones) a back chevron both leave; Retry retries; nothing theme-dark on the scrim', () => {
  const o = errorOverlay();
  assert.ok((o.match(/onPress=\{exit\}/g) ?? []).length >= 2, 'Close and the chevron');
  assert.match(o, /<Button label=\{tx\('player\.close'\)\} variant="overlay" onPress=\{exit\} \/>/);
  assert.match(o, /<Button label=\{tx\('settings\.retry'\)\}[^>]*onPress=\{retry\}/);
  assert.doesNotMatch(o, /variant="secondary"/, 'secondary follows the theme: near-black on the scrim in light themes');
  assert.doesNotMatch(o, /variant="ghost"/);
  assert.match(o, /accessibilityLabel=\{tx\('web\.miniPlayer\.closePlayer'\)\}/);
});

test('error overlay: a long message scrolls and the buttons wrap', () => {
  const o = errorOverlay();
  assert.match(o, /<ScrollView contentContainerStyle=\{\{ flexGrow: 1,/);
  assert.match(o, /flexWrap: 'wrap'/);
});

test('Back from the error leaves the player before anything else can take the key (a hidden Up Next card)', () => {
  assert.match(hookBody('useBackHandler'), /useBackHandler\(\(\) => \{[\s\S]{0,200}?if \(error\) \{\s*exit\(\);\s*return true;\s*\}/);
});

test('remote keys under the error: no play toggle, channel list or seek; only channel changes and Stop', () => {
  const tv = hookBody('useTVRemote');
  const guard = tv.slice(tv.indexOf('if (error) {'), tv.indexOf('return;', tv.indexOf('if (error) {')) + 'return;'.length);
  assert.ok(guard.length > 20, 'useTVRemote checks the error first');
  assert.ok(tv.indexOf('if (error) {') < tv.indexOf("type === 'playPause'"));
  assert.doesNotMatch(guard, /togglePlay|setSheet|seekBy|poke/);
  const native = hookBody('useNativeRemoteKeys');
  assert.match(native, /useNativeRemoteKeys\(\(key\) => \{\s*if \(error\) \{[\s\S]{0,240}?return;\s*\}/);
  const nguard = native.slice(native.indexOf('if (error) {'), native.indexOf('return;', native.indexOf('if (error) {')));
  assert.doesNotMatch(nguard, /togglePlay|setSheet|seekBy|numberEntry|router\.push/);
});

test('buttons on the player\'s fixed dark surfaces use the overlay variant', () => {
  // The only secondary buttons left are in the subtitle-delay sheet, which follows the theme.
  const secondaries = [...screen.matchAll(/variant="secondary"/g)].map((m) => m.index);
  const sheetAt = screen.indexOf("<Sheet visible={sheet === 'sync'}");
  for (const i of secondaries) assert.ok(i > sheetAt, `a secondary button at ${screen.slice(0, i).split('\n').length} is not in the sync sheet`);
  assert.match(screen, /label=\{tx\('player\.skipToMovie'\)\} icon="play-skip-forward" variant="overlay"/);
  assert.match(screen, /<Button label=\{tx\('player\.cancel'\)\} variant="overlay" size="sm" onPress=\{onCancel\} \/>/, 'Up Next card');
  const marathon = read('../src/player/marathon.tsx');
  assert.match(marathon, /<Button label=\{tr\('settings\.downloadRules\.stop'\)\} variant="overlay"/, '"Are you still watching?" Stop');
  assert.match(marathon, /<T tone="muted" on=\{DARK_BACKDROP\}/);
  // The external player's screen is black too (Android, Settings → Playback → External player). Its variants are a
  // ternary, so the quoted 'secondary' is checked as well as the attribute.
  const ext = read('../src/player/ExternalPlayerScreen.tsx');
  assert.doesNotMatch(ext, /'secondary'|variant="secondary"/, 'External player: Done / Play here instead');
  assert.match(ext, /<T tone="muted" on=\{DARK_BACKDROP\}/);
  assert.match(ext, /<Loading style=\{\{ flex: 1, backgroundColor: '#000' \}\} on=\{DARK_BACKDROP\}/);
  assert.match(read('../src/player/VibeEngineScreen.tsx'), /<Loading style=\{\{ flex: 1, backgroundColor: '#000' \}\} on=\{DARK_BACKDROP\}/);
  assert.match(read('../src/components/States.tsx'), /<T tone="muted" on=\{on\}>\{label\}<\/T>/);
  // A source plugin's stream (1.0.28): its error overlay is black too.
  const sp = read('../app/source-player.tsx');
  assert.doesNotMatch(sp, /variant="secondary"/, 'source player: Back on the error overlay');
  assert.match(sp, /<Button label=\{tr\('player\.back'\)\} variant="overlay" onPress=\{\(\) => leave\(\)\} \/>/);
  assert.match(sp, /<FocusRingColor\.Provider value="#FFFFFF">/, 'a white TV focus ring on black');
});

test('the players leave with leave() (back, else Home), never a bare router.back(): a Play Next tile has nothing behind', () => {
  for (const f of ['VideoPlayerScreen', 'VibeEngineScreen', 'ExternalPlayerScreen']) {
    const s = read(`../src/player/${f}.tsx`);
    assert.doesNotMatch(s, /router\.back\(\)/, f);
    assert.match(s, /from '@\/utils\/leave'/, f);
  }
  const vibe = read('../src/player/VibeEngineScreen.tsx');
  assert.match(vibe, /useBackHandler\(\(\) => \{\s*leave\(\);\s*return true;\s*\}\);/);
  assert.match(vibe, /<Button label=\{tr\('player\.back'\)\} onPress=\{\(\) => leave\(\)\} \/>/);
  assert.match(read('../src/player/ExternalPlayerScreen.tsx'), /if \(close\) leave\(\);/);
  const sp = read('../app/source-player.tsx');
  assert.doesNotMatch(sp, /router\.back\(\)/, 'source player');
  assert.match(sp, /from '@\/utils\/leave'/, 'source player');
});

test('fail(): a steady error: unloads the player, ends the session, and nothing in flight counts any more', () => {
  const at = screen.indexOf('failRef.current = (message) => {');
  assert.ok(at >= 0);
  const body = screen.slice(at, screen.indexOf('\n  };', at));
  assert.match(body, /errorRef\.current = message;\s*setError\(message\);/);
  assert.match(body, /loadGen\.current\+\+;/);
  assert.match(body, /player\.replace\(null\);/);
  assert.match(body, /endSession\(pi\);/);
  assert.match(body, /if \(!isLive && sourceReady\.current\) report\('paused'\);/, 'the resume point first');
  // A failed play request goes straight to it, in the interface language when the server names the problem.
  assert.match(screen, /fail\(liveStartErrorText\(e, tx\('app\.externalPlayerScreen\.playbackFailed'\)\)\);/);
});

test('automatic paths neither clear nor re-trigger the error', () => {
  assert.match(screen, /if \(s === 'readyToPlay'\) \{[\s\S]{0,200}?if \(attachedGen\.current === loadGen\.current\) setError\(null\);/);
  assert.match(screen, /useEventListener\(player, 'sourceLoad'[\s\S]{0,200}?if \(attachedGen\.current === loadGen\.current\) setError\(null\);/);
  assert.match(screen, /active: \(\) => playedGen\.current === loadGen\.current && !castingRef\.current && !errorRef\.current/, 'the stall watch sleeps under the error');
  assert.match(screen, /if \(castingRef\.current \|\| errorRef\.current\) return;/, 'no Up Next / autoplay under the error');
});

test('casting a live channel: server codes in the interface language, as without casting', () => {
  assert.match(screen, /setError\(liveStartErrorText\(e, tx\('app\.videoPlayerScreen\.couldNotStartCasting'\)\)\);/);
});

test('a channel whose copy played on this screen is never marked as needing the re-encode by a failed reconnect', () => {
  const at = screen.indexOf('const recover = (');
  assert.ok(at >= 0);
  assert.match(screen.slice(at, screen.indexOf('\n  };', at)), /copyPlayed: copyPlayedFor\.current === channelId[ ,]/);
  // Only a live load asked for as sent (not re-encoded, not catch-up) counts, and only once it plays.
  assert.match(screen, /copy = catchup \|\| reencode \? null : channelId;/);
  assert.match(screen, /attachedGen\.current = gen;\s*attachedCopy\.current = copy;/);
  // A load the server re-encoded anyway (it names the bitrate) is a re-encode playing, not the copy.
  assert.match(screen, /if \(isPlaying && attachedGen\.current === loadGen\.current\) \{[\s\S]{0,160}?if \(isLive && !catchup && infoRef\.current\?\.maxBitrate\) reencodePlayedFor\.current = channelId;\s*else if \(attachedCopy\.current\) copyPlayedFor\.current = attachedCopy\.current;/);
});

test('a re-encode that played: a failed reconnect of it reconnects, and is never asked for again re-encoded', () => {
  // 1.0.32 lowers live TV on a slow link by re-encoding it, and names the bitrate; the app also asks for the re-encode
  // of a channel it could not play as sent. That a re-encode played is not the copy playing (a copy at home may still
  // not decode here), but a reconnect of a re-encode that fails before its first frame is the network's; and asking for
  // the re-encode would change nothing, yet be remembered for the app session.
  const at = screen.indexOf('const recover = (');
  const body = screen.slice(at, screen.indexOf('\n  };', at));
  assert.match(body, /const reencodeLoad = isLive && !!infoRef\.current\?\.maxBitrate;/);
  assert.match(body, /copyPlayed: copyPlayedFor\.current === channelId \|\| \(reencodeLoad && reencodePlayedFor\.current === channelId\),/);
  assert.match(body, /reencoded: reencodeLoad \|\| reencodeFor\.current === channelId \|\| liveReencodeRemembered\(key\),/);
});

test('a copy that fails after a re-encode of the channel played here is re-encoded for this screen, not the app session', () => {
  // The server re-encoded it for a slow link, then on a reconnect over a faster one returned the copy, which failed
  // before its first frame: that may be the network's, so the re-encode is asked for again here but not remembered (the
  // next tune at home would be re-encoded for the rest of the app session).
  const at = screen.indexOf('const recover = (');
  const body = screen.slice(at, screen.indexOf('\n  };', at));
  assert.match(body, /if \(action === 'reencode'\) \{\s*reencodeFor\.current = channelId;[\s\S]{0,400}?if \(reencodePlayedFor\.current !== channelId\) rememberLiveReencode\(key\);\s*void load\(0\);/);
  assert.equal((body.match(/rememberLiveReencode\(/g) ?? []).length, 1, 'remembered in one place only');
});

test('Retry: a fresh reconnect budget, and a live channel goes back to what the device decodes', () => {
  const at = screen.indexOf('const retry = () => {');
  assert.ok(at >= 0);
  const body = screen.slice(at, screen.indexOf('\n  };', at));
  assert.match(body, /reconnects\.current\.reset\(\);/);
  assert.match(body, /reencodeFor\.current = null;\s*reencodePlayedFor\.current = null;\s*forgetLiveReencode\(liveReencodeKey\(api\.baseUrl, channelId\)\);/);
  assert.match(body, /void load\(/);
});

test('live play requests send what this device decodes (player and multiview)', () => {
  assert.match(screen, /liveDecodeCapabilities\(nativeCapabilities\(\), currentPlatform\(\), await getLiveDecode\(\)\)/);
  assert.match(screen, /\.\.\.\(capabilities \? \{ capabilities \} : \{\}\)/);
  const mv = read('../app/live/multiview.tsx');
  assert.match(mv, /liveDecodeCapabilities\(nativeCapabilities\(\), currentPlatform\(\), await getLiveDecode\(\)\)/);
  assert.match(mv, /api\.playChannel\(channel\.id, \{[\s\S]{0,200}?\.\.\.\(capabilities \? \{ capabilities \} : \{\}\)/);
  assert.match(mv, /liveStartErrorText\(e, /);
});

test('"Decode live TV on this device" sits in Settings → Playback → This device', () => {
  const pb = read('../app/settings/playback.tsx');
  assert.match(pb, /<SettingSection title=\{tr\('settings\.thisDevice'\)\}>[\s\S]{0,300}?label=\{tr\('settings\.liveDecode\.label'\)\} toggle=\{liveDecode\}/);
  assert.match(pb, /tr\('settings\.liveDecode\.hint'\)/);
  const ds = read('../src/player/deviceSettings.ts');
  assert.match(ds, /export const getLiveDecode = async \(\) => liveDecodeIn\(/);
});

test('every full-screen modal route has an error boundary with Close', () => {
  const layout = read('../app/_layout.tsx');
  const modals = [...layout.matchAll(/<Stack\.Screen name="([^"]+)" options=\{\{ presentation: 'fullScreenModal'/g)].map((m) => m[1]);
  assert.deepEqual(modals.sort(), ['live/[id]', 'live/multiview', 'photo/[id]', 'player/[id]', 'settings/wrapped']);
  // Now Playing is one on iPads, TVs and foldables (presentation: npPresentation); the source player is full-bleed.
  assert.match(layout, /<Stack\.Screen name="music" options=\{\{ presentation: npPresentation/);
  for (const route of [...modals, 'music', 'source-player']) {
    assert.match(read(`../app/${route}.tsx`), /export \{ ScreenErrorBoundary as ErrorBoundary \} from '@\/components\/ScreenErrorBoundary';/, route);
  }
  assert.match(read('../src/components/ScreenErrorBoundary.tsx'), /<CrashScreen \{\.\.\.props\} onLeave=\{\(\) => leave\(\)\} \/>/);
  const crash = read('../src/components/CrashScreen.tsx');
  assert.match(crash, /\{onLeave \? \(/);
  assert.match(crash, /onPress=\{onLeave\}/);
});

test('Wrapped and the photo viewer can be closed while loading and on an error, not only from the content', () => {
  const wrapped = read('../app/settings/wrapped.tsx');
  assert.match(wrapped, /\{!stories && !t\.isTV \? \(\s*<Focusable onPress=\{\(\) => leave\('\/\(tabs\)\/settings'\)\}/);
  assert.doesNotMatch(wrapped, /router\.back\(\)/);
  const photo = read('../app/photo/[id].tsx');
  assert.ok((photo.match(/onPress=\{\(\) => leave\(\)\}/g) ?? []).length >= 3, 'error, loading and the viewer');
  assert.doesNotMatch(photo, /router\.back\(\)/);
  const loading = photo.slice(photo.indexOf('if (!settled || !list.length) {'));
  assert.match(loading.slice(0, loading.indexOf('\n  }')), /<Loading \/>[\s\S]*?onPress=\{\(\) => leave\(\)\}/);
});
