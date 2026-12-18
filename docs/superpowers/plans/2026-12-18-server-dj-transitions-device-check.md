# Server DJ transitions: listening check on your phones

Date: 2026-12-18. For the app's owner. Spec: `docs/superpowers/specs/2026-12-18-server-dj-transitions-design.md`.

The tests can't hear. This list is what to listen for on real phones. Each transition should now sound like the web's:
a real bass swap, a filter fade, an echo-out, with the tempo matched. If a clip can't be had, you hear the old
volume fade instead, and the music never stops.

## Before you start

- [ ] The server is the new build, and the app is the new build.
- [ ] First check, on Wi-Fi: turn Automix on and listen to two changes between songs the server has analysed. You should
  hear a real effect (the bass moving across, a filter sweep or an echo), not only one song getting quieter while the
  other gets louder. If every change is a plain volume fade, stop here and tell the developer: the phone is not getting
  the server's mixes.
- [ ] Use songs the server has analysed (they have a tempo and mix points). Pick a playlist with at least 8 songs.
- [ ] Do the lists below on an iPhone and an Android phone. Do each part with the app in front, then with the screen off.
- [ ] Do the Wi-Fi round, then the mobile-data round.

## What "right" and "wrong" sound like

- Right: the music changes smoothly. You hear the effect (bass moving from one song to the other, a filter sweep, an echo
  tail) and the next song carries on at its own tempo with no bump.
- Wrong: a click or pop, a tiny repeat of a beat ("flam", a double hit), a jump forwards or back, a gap of silence,
  both songs loud on top of each other for a moment after the change, the next song a few tenths of a second off the
  beat of the old one, or the old song heard faintly under the new one.

## 1. Automix (music player, Automix on)

- [ ] Bass swap: the old song's bass drops out as the new song's bass comes in. No click where the sound moves on or off the clip.
- [ ] Filter fade: the old song gets thinner and fades. Smooth, no steps you can hear.
- [ ] Echo out: the old song ends in an echo tail on the beat, the new song starts clean.
- [ ] Tempo match: the two songs stay on the same beat through the mix. Afterwards the new song eases back to its own tempo without a jump in pitch (the key should not change at any point).
- [ ] The next song is not early or late: it starts where the mix said it would, and carries on in time after the clip hands back (about 8 s after the transition ends).
- [ ] Two songs at the same tempo (no tempo change needed): at the moment the clip hands back, no double hit and no
  "swishy", hollow sound for a moment. Listen for this with drums, where it is easiest to hear.
- [ ] Two songs of different loudness (one clearly louder than the other, with ReplayGain levelling on, the default): the
  level moves smoothly from the old song's to the new song's during the mix. No sudden jump up or down in the middle.
- [ ] Now Playing shows the effect name ("Bass swap", "Filter fade", "Echo out") during the mix, in your language. Try one other language.
- [ ] Do 10 changes in a row. Count how many sound wrong, and how many fall back to a plain fade (a plain fade is acceptable but should be rare on Wi-Fi).

## 2. Your DJ

- [ ] Start Your DJ. Listen through 5 changes: same checks as Automix.
- [ ] "Switch it up" in the middle of a song: the music carries on, no clip plays by itself afterwards.

## 3. DJ screen (booth)

- [ ] Start a DJ set. Listen through 5 changes, same checks.
- [ ] The queue on the DJ screen shows the effect name for the change that is playing.
- [ ] Skip while a mix is running, near its end (the clip is on B already): the music continues on the new song with no clip left playing.
- [ ] Skip well before the mix starts: the next change still works.

## 4. Things you do to it during a mix (the important ones)

Do each one a few times, during the lead (old song still plain), during the effect, and during the tail (new song plain).

- [ ] Pause from the app, then play again: the music pauses and resumes; nothing keeps playing on its own.
- [ ] Pause from the lock screen / notification / CarPlay / Android Auto, then play: same.
- [ ] Skip (next) from the app and from the lock screen.
- [ ] Previous from the app and from the lock screen.
- [ ] Seek with the slider in the app. Avoid seeking in the first second after the new song takes over (see Known gaps).
- [ ] Seek from the lock screen / notification / CarPlay: the music follows where you put it (no jump back to the clip).
- [ ] Never: a silent player, a song playing twice at once, or sound that carries on after you paused.

## 5. Offline and slow network

- [ ] Airplane mode on, then let Automix change songs: a plain volume fade, music never stops.
- [ ] Turn airplane mode on while a mix is just starting: the music carries on (fade at worst).
- [ ] Mobile data on a weak signal: a late clip becomes a fade; the music never stalls waiting.
- [ ] Back online: the next changes use clips again.
- [ ] Server turned off or asked to render too much (two phones at once): the phone fades, no error shown.

## 6. Lock screen and car

- [ ] Music player (Automix, Your DJ): the lock screen keeps showing the old song, with its right time, until the mix has finished, then shows the new song with the right time, title and art.
- [ ] DJ screen: the lock screen shows the old song until the mix is about half way through, then the new song, with the right time, title and art.
- [ ] CarPlay / Android Auto now playing shows the same: old song, then new song, no wrong titles.
- [ ] After the clip hands back, the new song's time keeps counting correctly.
- [ ] Android: with the screen off for a minute, the music keeps going through the changes (the system may stop the clip and use a fade; both are fine, silence is not).

## 7. Other things that should be unchanged

- [ ] Volume, ReplayGain levelling, the Radio Host ducking and the sleep timer's fade still work during a mix.
- [ ] A song counted as played once, not twice, across a mix (check play counts).
- [ ] Cast: casting a song uses no clips (as before).

## 8. FLAC over HTTP on iOS

- [ ] On the iPhone, with the server reached over plain HTTP (not HTTPS), clips play. Listen for the effects. If every change is a plain fade on iPhone but clips work on Android, iOS is probably refusing the FLAC file.
  If so, tell the developer, and pass this on: the fix is to make the app ask for `format: 'wav'` on iOS (the server
  already supports it). Bigger files, same sound.

## Known gaps to listen for

These are known and judged rare. Tell me if they are not rare for you.

- [ ] A seek of the new song from outside the app (lock screen, CarPlay) in the first second or so after the new song takes over, while the app is lining it up. The app can't tell this from its own correction, so it may ignore your seek.
- [ ] DJ screen only: now and then, the old song can be heard faintly under the new song for a few seconds near the end
  of a mix (about 8 s after the effect ends). Note the two songs and the effect.
- [ ] The first change after the app starts may not get a clip (a plain fade instead). Later changes should.
- [ ] DJ screen: around the point where the clip hands back (about 8 s after the effect ends), the music stops by
  itself for a moment, or stops and does not come back until you press play. Note which phone, screen on or off, and the
  songs.
- [ ] iOS FLAC over HTTP (section 8).

## Write down

For each failure: phone, iOS or Android, screen on or off, Wi-Fi or data, which effect, which songs, and which of the "wrong" sounds above.
