# Server-rendered DJ transitions for the apps — design

Date: 2026-12-18 · Status: approved by the owner in conversation (approach and design); written up here

## Intent

DJ mixes in the phone app should sound like the web's: a real EQ bass swap, filter fades, echo-outs, tempo matched
with the key kept. The phone app can only change volume (expo-audio has no EQ, filters or delay), so today it plays
every effect as a volume shape (`apps/mobile/src/player/automix.ts`, `fxGains`). The owner does not want the phones to
run a DJ engine ("it will not work on many mobile phones"): **the server does the mixing**. It already has the web's
effects as an ffmpeg graph (`server/src/services/dj/render.ts`, used today only by `GET /dj/transition-preview`).

## Goals

- Automix and Your DJ in the music player (`apps/mobile/src/state/music.tsx`) and the DJ screen
  (`apps/mobile/src/state/dj.tsx`) play each transition as a clip the server rendered with the full effects.
- Each song stays its own item: lock screen, CarPlay / Android Auto, skip, pause, Previous, play counts / scrobbles,
  ReplayGain, sleep timer and the Radio Host duck behave as today.
- Joins between a song and a clip are inaudible (no click, jump, flam or gap).
- When no clip can be had (offline, server busy or old, render failed or late), the transition is today's phone fade
  (the owner's choice). Music never stops or waits for the server.
- Works on every phone the app supports, and on Android TV / Apple TV (same app code), with no new native code.

## Non-goals

- A DJ engine on the phone (rejected by the owner). The existing volume-only blend stays only as the fallback.
- Rendering whole sets as one continuous stream (rejected: skip latency, offline impossible, per-listener ffmpeg).
- Changing the server's transition planner or the web player.
- Cast (Chromecast etc.): keeps its own path.

## Anti-goals

- A transition that holds the music up while the server renders.
- A noticeable load on a small home server (NAS) from one or a few listeners.
- Lock screen / car screens showing the wrong song or position during or after a transition.
- Serving media to accounts that may not have it remotely (home-network-only accounts).

## Approaches considered

1. **Effects engine on the phone** (react-native-audio-api, all or transitions only) — first chosen, then dropped by the
   owner: phones vary too much; native code needs a store release.
2. **Whole set as one server stream** (like a radio station) — perfect joins, but skips wait on the stream buffer, the
   lock screen shows one item, and offline is impossible. Rejected.
3. **Server renders each transition as a short clip; the phone plays A → clip → B** — the server's existing renderer,
   songs stay separate items, fades as the fallback. **Chosen.**

## Design

### What the listener hears and sees

Song A plays as today. About 30 s before the change the phone asks the server for the transition clip (A's end mixed
into B's start). The music moves onto the clip during a stretch where the clip is still plain A, the effects play
(bass swap, filter fade, echo-out, tempo match), and the music moves onto B's own stream during a stretch where the
clip is plain B. The lock screen and car show A until the transition's midpoint-equivalent they show today (today's
`completeBlend` moment), then B. If anything isn't ready, the change is today's fade.

### Server: render a transition clip

A new route renders one transition and serves it (shape left to the builder; e.g. `POST /dj/render` returning an id
and the timings, then `GET /dj/render/:id` for the audio):

- **Input:** the two track ids and the transition the phone means to play (a `DjTransition` that came from the
  server's own planner: `/dj/transitions`, a DJ mix or a Your DJ session). The server re-checks it (both tracks
  visible to the user, positions inside the tracks, crossfade length and tempo ratio within the planner's limits,
  `pitchShiftSemitones` within ±2) and renders that, so the clip matches what the phone's queue says.
- **Render:** `buildTransitionGraph` + `renderTransition` with a lead and a tail of plain audio around the transition
  (about 6–8 s each), the tempo glide back to 1.0 inside the tail, `rubberband` when the ffmpeg build has it.
- **Output timings** the phone needs: where in A the clip starts (`aStartMs`), the clip length, where the transition
  proper starts and ends inside the clip, and where in B (B's own track time, rate 1.0 again) the clip ends, so the
  phone can cue B's stream to continue it. These come from the same arithmetic as `buildTransitionGraph`'s `bTrack`.
- **Format:** sample-exact with no encoder delay at the start (FLAC or WAV; MP3's encoder delay would shift the joins).
  The builder may pick by connection (e.g. a compact format on mobile data) as long as the start is sample-exact or
  the delay is known and returned.
- **Access:** `requireUser`, `assertCanSee` per track, `assertRemoteAllowed` (media bytes), like the preview route.
- **Load:** its own small limit of renders at once (separate from previews' 2; a few, configurable), a queue with a
  short wait, and a clear "busy" answer the phone treats as "use the fade". Finished clips are kept in the server's
  cache folder (`config.cacheDir`), keyed by the two files and the transition, with a size cap and oldest-first
  eviction, so Previous / repeat / the next listener of the same pair don't render again. A listener who goes away
  stops the render (as previews do).
- **Discovery:** the phone learns the server can render (e.g. a flag in `/dj/status` or capabilities); an older server
  without it means fades, without errors.

### Phone: playing A → clip → B

A third expo-audio player (the clip player) joins the music player's two (`playerA` / `playerB` in `state/music.tsx`)
and the DJ screen's two decks. For each transition:

1. **Plan:** when server mixing is possible (online, signed in, server can render, not Cast), the clip plays the
   web's shaping of the server plan (`sanitizePlan` with tempo, EQ, filter and echo; **no key shift**, `pitch: false`,
   because B's own stream continues in its original key), so phone mixes sound like the web's. The fallback is
   `phonePlan` of the same plan, as today: it keeps the blend's end and B's mix-in and only starts A later, so both
   share B's cue. Labels show the clip's effect once the clip is loaded, else the fallback's label.
2. **Request** the clip early enough to cover render time (about 30 s before the clip starts, longer than today's
   15 s standby preload), load it paused on the clip player.
3. **Song players keep running, muted.** A and B play through the clip exactly as in today's blend (B started at
   its mix-in at the matched rate, gliding back to 1.0 the way the render does), only at volume 0. Their positions
   stay true, so the lock screen and car show the right song and time, the media session stays "playing" on Android,
   and `completeBlend` happens at today's moment. A is already buffered and B would stream anyway, so the extra data
   is the clip itself.
4. **Hand-in:** when A reaches the clip's start, start the clip player muted; during the plain-A lead, check the clip
   against A's position (as the blend's phase check does today, `seekExact` for every cue) and, once they agree within
   a few ms, cross A down and the clip up in a very short equal-power crossover (tens of ms). Too far off, or the
   clip not playing by the time the transition proper begins → stay on A and play the fallback fade.
5. **Hand-out:** during the plain-B tail (B's muted player is at rate 1.0 by then), check the clip against B the
   same way, cross the clip down and B up, stop the clip.
6. **Bookkeeping:** A's and B's play reporting, ReplayGain, duck and sleep factors apply to whichever player is audible
   (the clip gets A's level before the transition, B's after, crossing during it). Pause / seek / skip / track change
   during the clip: stop the clip and continue as today's `cut` / `complete` would.

The pure parts (when to request, the hand-in / hand-out windows and position maths, the clip-or-fade choice, level
crossing) live in React-Native-free files next to `automix.ts` with Node tests (`apps/mobile/tests/*.test.mjs`).
Android in the background steps JS only on ~250 ms status updates: the lead and tail give the swaps room for that.

### Fallback (owner's choice: fades)

Offline, no server support, busy, render failed, clip not loaded in time, positions won't line up → today's
volume-only blend, unchanged. Downloaded songs while online still get clips (the server has the files).

### Settings

No new setting: server mixing is used whenever Automix / Your DJ / the DJ screen mix and the server can render.
(The builder may add an off switch under Settings → Playback if useful for troubleshooting; five locales.)

## Decided by the owner

- No DJ engine on the phones; the server mixes.
- Offline (and whenever a clip can't be had): today's fades.
- Per-transition clips with songs kept as their own items (the design above as proposed).

## My calls (owner may correct)

- The phone sends the transition it intends to play; the server validates and renders it (keeps the queue's labels
  and timings true), rather than the server re-planning from ids.
- Request ~30 s ahead; lead / tail ~6–8 s; swap only once positions agree within a few ms.
- Sample-exact clip format; server-side clip cache with a size cap; separate render limit from previews.
- TVs use it too (same app code); Cast does not.
- No key shift in clips (B's stream can't continue a shifted key); the web's plan shaping, not `phonePlan`'s.
- A and B keep playing muted under the clip (true lock screen / car positions, Android media session stays alive).

## Left to the builder

- Route shape and names; exact cache key, cap and render limit defaults; format per connection.
- Exact lead / tail / crossover lengths and alignment tolerance.
- How the clip player is stepped from `drive()` in `state/music.tsx` and from the DJ screen's loop in `state/dj.tsx`.
- Labels: "Bass swap", "Filter fade", "Echo out" on Now Playing / the DJ queue when a clip plays (five locales).
- CODEMAP.md and the code-to-test table updated for the new route and phone flow.
