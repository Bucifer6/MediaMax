// Copies the shared API contract into the mobile app (Metro can't easily import outside its root), and the pure
// LRC lyrics library (shared/src/lrc.ts) to the server, web and mobile app, which each compile it on their own.
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
mkdirSync('apps/mobile/src/api', { recursive: true });
copyFileSync('shared/src/types.ts', 'apps/mobile/src/api/types.ts');
console.log('Synced shared/src/types.ts -> apps/mobile/src/api/types.ts');
for (const dest of ['server/src/services/lrc.ts', 'web/src/lyrics/lrc.ts', 'apps/mobile/src/player/lrc.ts']) {
  mkdirSync(dest.replace(/\/[^/]+$/, ''), { recursive: true });
  copyFileSync('shared/src/lrc.ts', dest);
  console.log(`Synced shared/src/lrc.ts -> ${dest}`);
}
// Playback preferences (track choice, auto-skip, subtitle clean-up, HDR colours, AutoSync maps) for every player.
for (const dest of ['server/src/services/playerPrefs.ts', 'web/src/player/playerPrefs.ts', 'apps/mobile/src/player/playerPrefs.ts']) {
  copyFileSync('shared/src/playerPrefs.ts', dest);
  console.log(`Synced shared/src/playerPrefs.ts -> ${dest}`);
}
// Subtitle text filter (swear words, the viewer's word replacements) for every player; standalone, like playerPrefs.ts.
for (const dest of ['server/src/services/profanity.ts', 'web/src/player/profanity.ts', 'apps/mobile/src/player/profanity.ts']) {
  copyFileSync('shared/src/profanity.ts', dest);
  console.log(`Synced shared/src/profanity.ts -> ${dest}`);
}
// Which file of a title a player is on, which file its track numbers belong to, and what it shows with an answer. How
// often it tells the server of a skip, and asks for a subtitle that is still being read.
for (const f of ['fileFollow.ts', 'filmStart.ts', 'skipReports.ts', 'subtitlePoll.ts']) for (const dir of ['web/src/player', 'apps/mobile/src/player']) {
  copyFileSync(`shared/src/${f}`, `${dir}/${f}`);
  console.log(`Synced shared/src/${f} -> ${dir}/${f}`);
}
// How an admin page asks again and again for something of the server that changes by itself, web and phone.
for (const dest of ['web/src/admin/askAgain.ts', 'apps/mobile/src/admin/askAgain.ts']) {
  copyFileSync('shared/src/askAgain.ts', dest);
  console.log(`Synced shared/src/askAgain.ts -> ${dest}`);
}
// What a settings page sends when it is saved, web and phone.
for (const dest of ['web/src/admin/settingsPatch.ts', 'apps/mobile/src/admin/settingsPatch.ts']) {
  copyFileSync('shared/src/settingsPatch.ts', dest);
  console.log(`Synced shared/src/settingsPatch.ts -> ${dest}`);
}
// What Admin says of another computer that helps convert films, web and phone.
for (const dest of ['web/src/admin/computerLines.ts', 'apps/mobile/src/admin/computerLines.ts']) {
  copyFileSync('shared/src/computerLines.ts', dest);
  console.log(`Synced shared/src/computerLines.ts -> ${dest}`);
}
// What both go by when such a computer asks to help, or is to be added.
for (const dest of ['web/src/admin/askToHelp.ts', 'apps/mobile/src/admin/askToHelp.ts']) {
  copyFileSync('shared/src/askToHelp.ts', dest);
  console.log(`Synced shared/src/askToHelp.ts -> ${dest}`);
}
// What the page of Vibe Worker is told by the program behind it, and what it can ask of it.
for (const dest of ['server/src/worker/workerPage.ts', 'web/worker/workerPage.ts']) {
  copyFileSync('shared/src/workerPage.ts', dest);
  console.log(`Synced shared/src/workerPage.ts -> ${dest}`);
}
// One request at a time about something that an admin page shows, web and phone.
for (const dest of ['web/src/admin/oneAtATime.ts', 'apps/mobile/src/admin/oneAtATime.ts']) {
  copyFileSync('shared/src/oneAtATime.ts', dest);
  console.log(`Synced shared/src/oneAtATime.ts -> ${dest}`);
}
// A paused Chromecast and a skip that needs a new stream.
for (const dest of ['web/src/player/castPause.ts', 'apps/mobile/src/cast/pause.ts']) {
  copyFileSync('shared/src/castPause.ts', dest);
  console.log(`Synced shared/src/castPause.ts -> ${dest}`);
}
// Interface translations: the translator and every language's catalogue.
for (const dir of ['server/src/services/i18n', 'web/src/i18n', 'apps/mobile/src/i18n']) {
  mkdirSync(`${dir}/locales`, { recursive: true });
  copyFileSync('shared/src/i18n.ts', `${dir}/core.ts`);
  for (const f of readdirSync('shared/src/locales')) copyFileSync(`shared/src/locales/${f}`, `${dir}/locales/${f}`);
  console.log(`Synced shared/src/i18n.ts + locales -> ${dir}`);
}
// The same source-time overlap checks after a server plan or local cue changes.
for (const dest of ['server/src/services/dj/djOverlap.ts', 'web/src/player/djOverlap.ts', 'apps/mobile/src/player/djOverlap.ts']) {
  copyFileSync('shared/src/djOverlap.ts', dest);
}
// The music player's remembered queue and position (pick up where you left off), web and phone.
for (const dest of ['web/src/player/musicResume.ts', 'apps/mobile/src/player/musicResume.ts']) {
  copyFileSync('shared/src/musicResume.ts', dest);
  console.log(`Synced shared/src/musicResume.ts -> ${dest}`);
}
// Which songs of a radio's top-up go into the queue, web and phone.
for (const dest of ['web/src/player/radioQueue.ts', 'apps/mobile/src/player/radioQueue.ts']) {
  copyFileSync('shared/src/radioQueue.ts', dest);
  console.log(`Synced shared/src/radioQueue.ts -> ${dest}`);
}
// Watch-together clock offset, expected room position and drift correction.
for (const dest of ['server/src/services/syncClock.ts', 'web/src/player/syncClock.ts', 'apps/mobile/src/player/syncClock.ts']) {
  copyFileSync('shared/src/syncClock.ts', dest);
  console.log(`Synced shared/src/syncClock.ts -> ${dest}`);
}
// The stem separation DSP and model runner (shared/src/stems/) for the browser worker and the server's separation process.
for (const dir of ['web/src/stems', 'server/src/services/separation']) {
  mkdirSync(dir, { recursive: true });
  for (const f of ['dsp.ts', 'model.ts']) {
    copyFileSync(`shared/src/stems/${f}`, `${dir}/${f}`);
    console.log(`Synced shared/src/stems/${f} -> ${dir}/${f}`);
  }
}
