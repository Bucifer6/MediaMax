# Phone app: a plain music player (DJ stays on the server)

Date: 2026-12-18. Status: approved by the owner (5-second default fade, all calls below).

## Intent and why

The owner wants the phone app (Expo, `apps/mobile`; the same app also runs on Apple TV and Android TV) to be a solid everyday music player that works on any phone: songs play one after another, with an optional fade between them, and with recommendations worth playing. The DJ features (beat-matched blends, effects, an AI DJ host, a two-deck DJ screen) proved too much for many phones and stay on the server, i.e. in the web app, unchanged.

Earlier today a different approach was built: the server renders each DJ transition as a clip the phone streams (draft PR Bucifer6/MediaMax#221, branch `claude/vigilant-archimedes-q4eh8n`). That PR is **shelved, unmerged**. This work starts again from `main`.

## Goals

1. The phone app has no DJ features: no Automix blends, no Your DJ, no DJ screen, no "Play as mix" / Mix / Endless.
2. **Fade between songs** stays as one optional setting: Off, or 1–12 seconds (the existing "Crossfade seconds" setting and its `musicCrossfadeSec` preference), 5 seconds by default. An equal-power volume fade, as today's crossfade plan does.
3. **Gapless album playback** works whenever the next song continues the same album, whether fades are on or off. (Today it only works while Automix is on.)
4. Radio and Made for You keep working, unchanged in what they recommend.
5. Everything else that works today keeps working: ReplayGain, sleep timer fade, lock screen / Control Center, CarPlay / Android Auto, Cast, offline downloads, the visualizer, lyrics.

## Non-goals

- No change to the server, the web app or `shared/` (types, locales, `djOverlap.ts`). The web app keeps every DJ feature; the server keeps every `/dj/*` endpoint, so older app versions keep working.
- No change to what the recommendation engine picks. Improving it waits for the owner's description of what disappoints them today.
- No new native code (CarPlay / Android Auto native modules stay as they are), so the change can ship as an app update the usual way.
- The app's admin screens that configure server DJ features for the web (AI DJ settings, DJ restrictions) stay: they administer the server, not the phone's player.

## Anti-goals (a failure even if it "works")

- Fades or gapless joins get worse than today, or songs cut off / overlap wrongly.
- The lock screen, car screen or Cast shows the wrong song or stops responding.
- A user's saved preferences from an older version (Automix on, a mix style, Your DJ settings) crash the app or leave it in a hidden mode.
- Music goes silent between songs.

## Constraints

- Every mix cue / seek of an expo-audio player goes through `seekExact` (enforced by `tests/automix.test.mjs`; that test moves with the code that keeps the machinery).
- Pure logic stays free of React Native imports and is tested in Node (`apps/mobile/tests/*.test.mjs`, `npm test` in `apps/mobile`); `npm run typecheck` stays clean.
- Locale files in the app are generated from `shared/src/locales` by `node scripts/sync-types.mjs`; never edit the app copies alone. This work removes no strings (unused app strings are harmless and the web shares the catalogue).
- Shared API types are copied into `apps/mobile/src/api/types.ts`; the app keeps reading old preference keys without error even though it no longer uses them.

## Approaches considered

1. **Plain player on the existing two-player machinery (chosen).** Keep the standby player, `crossfadePlan`, `isGaplessJoin`, the preload timing, `BlendRunner` (simplified to a plain volume crossing), `swapAtEnd` / `completeBlend` / `abortBlend`, and delete everything that only serves beat-matching, effects, tempo, the AI host and the DJ screen. Keeps the proven fade and gapless code and its lock-screen handover; the cost is careful surgery in `src/state/music.tsx`.
2. **Hide the DJ features behind a flag and leave the code.** Smallest diff, but the app stays as complex and as fragile on weak phones, which is the reason for the change.
3. **Rewrite the player from scratch around a single player plus a fade.** Cleanest result, but it throws away working lock-screen, car, Cast and gapless handling and is the riskiest.

The owner approved the direction ("a plain player with one Fade setting; take Automix, Your DJ and the DJ screen off the phone; keep Made for You and Radio front and centre; DJ stays on the web; shelve the PR"). Approach 1 is the builder's call within it.

## What the phone app looks like afterwards

- **Settings → Playback, music section:** "Crossfade seconds" (Off, 1–12 s; 5 s by default) and ReplayGain, as today. Removed: the Automix toggle, Transition style, Advanced DJ, the Radio Host section (voice, mute, level), the Your DJ section (commentary, Play rules).
- **Now Playing / mini player:** no "Mixing into…", "Mix · Endless" text, Normal / DJ mix chips, Your DJ strip or panel, host captions or DJ mini player.
- **Library tab:** no Your DJ tile and no DJ button. Where the Your DJ tile was, a **Radio** tile opens the existing Radio screen (if the tab already links Radio, just remove the tile).
- **Album / playlist / artist / library pages:** no "Mix", "Play as mix" or "Start DJ mix" buttons; Play and Shuffle remain.
- **Routes removed:** `/dj` and `/your-dj` (and their screens).
- **CarPlay / Android Auto:** the "Mix it up" button always shuffles (it no longer switches Your DJ); the now-playing `dj` flag is always false.
- **Radio:** as today, always in plain radio mode (the `/dj/mix` request's mode is always `'radio'`), with no personal Play-rules preset sent; the server still applies admin-enforced restrictions. Top-ups as today.
- **Made for You:** as today.

## Playback rules

- **Preload:** for local playback (not Cast) the next song is always loaded on the standby player about 15 s before the current one ends, whatever the Fade setting. This is what most phones do today, because Automix is on by default. *(builder-check call)*
- **Gapless join** = today's `isGaplessJoin`: shuffle off, the next song is the next track of the same album, and, when both songs have been analysed, no real silence between them. It plays with no fade and no gap; the standby song takes over when the current one ends. A same-album pair the analysis shows has real silence between them just starts when the current song ends (no fade), keeping the album's own pause. With shuffle on, two songs from the same album are treated like any other pair. Analysis is used when present; playback never waits for it. *(builder-check call)*
- **Fade N > 0, not a gapless join:** an equal-power crossfade of N seconds, capped at a third of the shorter track (today's `crossfadePlan` rule), starting N seconds before the end.
- **Fade Off, not a gapless join:** the preloaded next song starts when the current one ends.
- **Every queue fades the same way:** Radio, Made for You, playlists, albums and Random play all follow the Fade setting. (Random play was kept un-blended only to tell it apart from an Automix mix; that distinction is gone.) *(builder-check call)*
- **Mix sessions are gone:** no Mix, Play as mix or Endless, so `mixSession` and the Endless top-ups go. Radio's own top-ups must keep working; the builder confirms they don't depend on `mixSession` and reworks them if they do. *(builder-check call)*
- **Radio requests** always use mode `'radio'`. Today phones with Automix on (the default) ask for `'mix'`, which narrows picks to songs whose tempo can be beat-matched (`server/src/services/dj/mix.ts`, `tempoPool`). Without blends that narrowing has no purpose, so Radio's picks widen to the plain similarity choice the server already makes for Automix-off users. No personal Play-rules preset is sent; the server still applies admin-enforced restrictions. *(builder-check call)*
- Pause, seek, skip, Previous, a queue change or a track change during a fade behave as today's crossfade does (a cut keeps the current track at full level; skip completes it).
- **Casting:** no fades (as today). The builder confirms whether the Cast path's song handover depends on the local standby / `automixLocal` gating and keeps it working either way. *(builder-check call)*
- **Old preferences:** `automix`, `automixStyle`, `advancedDj`, `djRules`, `radioHost`, `yourDj` and the `vibe.host.muted` storage key are no longer read. **Default fade is 5 seconds** for anyone who never chose one (`musicCrossfadeSec` unset reads as 5 in the app; the settings sheet shows 5 selected). Anyone who chose a value, Off (0) included, keeps it. *(owner's decision)*

## Owner decision, 2026-12-18: the 5 s default on the phone only

The final review found that the "unset reads as 5" rule above can never apply: the server always sends `musicCrossfadeSec` as a number and fills in 0 for anyone who never chose one (`server/src/services/auth.ts` `DEFAULT_PREFS` and the preference clean-up), so "never chose" and "chose Off" look the same. The owner chose a phone-only default, with no server, web or `shared/` change:

- The phone plays the server's 0 as 5 s until the listener picks a value in the phone's own Crossfade sheet (Settings → Playback). From then on the phone follows the stored preference, Off included.
- Whether a value was picked is a per-device flag, kept per server and signed-in user or profile (AsyncStorage `vibe.music.fadeChosen.<serverId>.<userId>`), so two profiles on one phone don't share it. Until the flag has been read the phone plays 5 s.
- A non-zero value (for example 8 s set on the website) is always played as it is.
- The cost: Off chosen on the website, or in an older app version, plays and shows as 5 s on a phone until Off is picked again on that phone.
- Code: `effectiveFadeSec` in `apps/mobile/src/player/crossfade.ts`, the flag in `src/player/fadeChoice.ts` and `src/state/fadeChoice.ts`.

## Verification

Node tests for the pure parts (the gapless decision, the fade plan, the handover / blend runner, the preference fallback) plus `npm run typecheck`. Fades and gapless joins depend on real devices, so acceptance is the owner's own test on their phones (iPhone and Android, lock screen, CarPlay / Android Auto, Cast) from a short checklist; the pull request stays a draft until then.

## Left to the builder

- Exactly which helpers in `src/player/automix.ts` survive (expected: `crossfadePlan`, `isGaplessJoin`, `automixApplies`-style gating, `nextQueueIndex`, `trackEndLoadsNext`, `automixAction`, `prepareBlend`, `BlendRunner` without phase / recue / tempo, `seekExact`, `pausedFromOutside`, `previousAction`, `deckOf`, `fxGains` for the equal-power curve), whether to rename the module (e.g. `crossfade.ts`), and which tests to rewrite versus delete.
- How `DjProvider` and its consumers (`useDjSounding` in TV ambient / theme song, `TakeOverAudio`, `NavBar`, `MiniPlayer`, `CarBridge`) are unwound.
- Whether `src/state/music.tsx` sheds the third (clip / host voice) player and the ducker entirely (expected: yes).
- Keeping `trackAnalysis` / `analysisFor` for the visualizer.
- Updating `CODEMAP.md` and `docs/` mentions of phone Automix / Your DJ / DJ screen.
