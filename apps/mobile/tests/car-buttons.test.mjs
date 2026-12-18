// A song's Now Playing buttons in the car (Mix it up, Start radio, Report damaged): every command the car can send is
// handled by the bridge, and both car apps (CarPlay, Android Auto) send the same names. The native code is only built
// by CI, so these checks read the sources.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const BUTTONS = ['mixItUp', 'radio', 'reportDamaged'];

test('CarPlay native queue buttons reflect the phone and use its existing shuffle and repeat controls', () => {
  const swift = read('modules/mediamax-car/ios/CarPlayController.swift');
  const record = read('modules/mediamax-car/ios/CarShared.swift');
  const bridge = read('src/car/CarBridge.tsx');
  assert.match(swift, /if track && !dj \{[^]*CPNowPlayingShuffleButton[^]*"command": "shuffle", "itemId": itemId[^]*CPNowPlayingRepeatButton[^]*"command": "repeat", "itemId": itemId/);
  assert.match(record, /@Field var shuffle: Bool/);
  assert.match(record, /@Field var repeatMode: String/);
  assert.match(swift, /currentShuffleType = shuffle \? \.items : \.off/);
  assert.match(swift, /currentRepeatType = .*\.one.*\.all.*\.off/);
  assert.match(bridge, /case 'shuffle':\s*case 'repeat':\s*if \(m.spoken \|\| cur\?\.type !== 'track' \|\| isStation\(cur\)\) break;/);
  assert.match(bridge, /m.setShuffle\(!m.shuffle\);\s*else m.cycleRepeat\(\)/);
  assert.match(bridge, /const key = JSON.stringify\([^\n]*shuffle, repeatMode/);
  assert.match(bridge, /queueLength: queue.length,\s*shuffle,\s*repeatMode,/);
  assert.match(bridge, /car\.invalidate\('queue'\)/);
});

test('every car command is handled by the bridge', () => {
  const union = /export type CarCommand = ([^;]+);/.exec(read('modules/mediamax-car/index.ts'))[1];
  const commands = [...union.matchAll(/'(\w+)'/g)].map((m) => m[1]);
  for (const b of BUTTONS) assert.ok(commands.includes(b), `${b} is a CarCommand`);
  const bridge = read('src/car/CarBridge.tsx');
  for (const c of commands) assert.match(bridge, new RegExp(`case '${c}':`), `CarBridge handles ${c}`);
});

test('the buttons show only for a library song, and the bridge tells the car which song that is', () => {
  const bridge = read('src/car/CarBridge.tsx');
  assert.match(bridge, /const track = current\?\.type === 'track' && !isStation\(current\);/);
  assert.match(bridge, /track,\s*reported: isReported,/);
  // Report damaged starts from what the server knows (it may have been reported from the phone) and a tap toggles.
  assert.match(bridge, /useDamageReport\(needsProfilePick \? null : trackId\)/);
  assert.match(bridge, /damageReport\(a, id\)\.toggle\(\)/);
});

test('Mix it up always shuffles', () => {
  const bridge = read('src/car/CarBridge.tsx');
  assert.match(bridge, /case 'mixItUp':\s*(\/\/[^\n]*\s*)?m\.setShuffle\(true\);\s*break;/);
  assert.doesNotMatch(bridge, /yourDj|djSwitch/);
  assert.match(bridge, /dj: false,/);
});

test('CarPlay sends the same command names and reads the same fields', () => {
  const swift = read('modules/mediamax-car/ios/CarPlayController.swift');
  for (const b of BUTTONS) assert.match(swift, new RegExp(`"${b}"`), `CarPlay sends ${b}`);
  const shared = read('modules/mediamax-car/ios/CarShared.swift');
  assert.match(shared, /@Field var track/);
  assert.match(shared, /@Field var reported/);
});

test('Android Auto sends the same command names, with a label in every app language', () => {
  const kt = read('modules/mediamax-car/android/src/main/java/tv/mediamax/car/MediaMaxCarService.kt');
  for (const b of BUTTONS) assert.match(kt, new RegExp(`"${b}"`), `Android Auto sends ${b}`);
  const records = read('modules/mediamax-car/android/src/main/java/tv/mediamax/car/CarRecords.kt');
  assert.match(records, /\btrack\b/);
  assert.match(records, /\breported\b/);
  const names = ['mediamax_car_mix_it_up', 'mediamax_car_start_radio', 'mediamax_car_report_damaged', 'mediamax_car_reported'];
  for (const dir of ['values', 'values-es', 'values-fr', 'values-it', 'values-ro']) {
    const xml = read(`modules/mediamax-car/android/src/main/res/${dir}/strings.xml`);
    for (const n of names) assert.match(xml, new RegExp(`<string name="${n}">[^<]+</string>`), `${dir} has ${n}`);
  }
});

test('Android Auto: only allowed controllers may use the song buttons (any app can connect to the service)', () => {
  // Report damaged writes to the server with the user's sign-in; radio and Mix it up replace the queue. Browsing
  // already checks the allow-list (CarControllers.kt); seeking stays open like play / pause.
  const kt = read('modules/mediamax-car/android/src/main/java/tv/mediamax/car/MediaMaxCarService.kt');
  const custom = kt.slice(kt.indexOf('override fun onCustomCommand('));
  assert.match(custom, /JS_COMMANDS\[customCommand\.customAction\]\?\.let \{ command ->[^]*?if \(!canBrowse\(controller\)\) \{\s*CarControllers\.logRefused\(controller\)\s*return Futures\.immediateFuture\(SessionResult\(SessionError\.ERROR_PERMISSION_DENIED\)\)\s*\}[^]*?CarBridge\.emit\("onCommand", mapOf\("command" to command/);
});

test('CarPlay song buttons reject a stale tap after a transition', () => {
  const bridge = read('src/car/CarBridge.tsx');
  assert.doesNotMatch(bridge, /djPlayer|useDj/);
  assert.match(bridge, /itemId && itemId !== cur\?\.id/);
  assert.match(bridge, /case 'like':[\s\S]*toggleLike\(cur.id/);
  const swift = read('modules/mediamax-car/ios/CarPlayController.swift');
  assert.match(swift, /command: "like", itemId: itemId, selected: liked/);
  assert.match(swift, /command: "reportDamaged", itemId: itemId, selected: reported/);
  assert.match(swift, /if out.count < 5/);
});
