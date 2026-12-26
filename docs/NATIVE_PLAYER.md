# Native player engine (Android / Android TV, iOS later)

Status: **first step shipped** (branch `claude/phase5-native-engine`). The standard player (expo-video) stays the
default; Vibe's own engine is opt-in per device: Settings → Playback → **Player engine**.

## Why a separate module
expo-video owns its ExoPlayer and gives no hooks for a second engine, a libass overlay, Dolby Vision bitstream
processing, audio processors or buffer tuning. `apps/mobile/modules/mediamax-player` is our own Expo module with one
native view (`MediaMaxPlayerView`) and pluggable engines.

## What works now
| Piece | Where |
|---|---|
| Media3 / ExoPlayer engine (headers, sidecar WebVTT / SRT, decoder fallback, FFmpeg audio extension) | `android/src/main/.../ExoEngine.kt` |
| libmpv engine (`dev.jdtech.mpv:libmpv`): every FFmpeg container, ASS / PGS / VobSub drawn by mpv, hwdec modes | `android/src/mpv/.../MpvEngine.kt` |
| Engine choice + automatic switch to mpv when ExoPlayer fails to parse / decode (3xxx / 4xxx errors), once per title | `MediaMaxPlayerView.kt` |
| Hardware decoding modes: auto-safe, hw-copy (`mediacodec-copy`), hw-direct (`mediacodec`), sw | `PlayerEngine.kt` `HwDec` |
| Build flag: `VIBE_MPV=0` leaves libmpv out (~50 MB per ABI); the mpv engine then reports itself unavailable | `android/build.gradle` |
| Player screen for the engine: direct play with mpv's formats (no transcoding, no subtitle burn-in), progress reports, auto-next | `src/player/VibeEngineScreen.tsx` |
| TV display: resolution matching (optional), "Start" vs "Start and stop" switching, a display-mode banner | `mediamax-media/.../DisplayMatch.kt`, `src/player/remoteKeys.ts` |

## Licensing
libmpv-android's binaries are **GPL-3.0-or-later** (mpv + FFmpeg). The Android app already bundles a GPL-3.0 FFmpeg
decoder (`VIBE_FFMPEG`), so Android builds were already GPL binaries; mpv doesn't change that. Shipping them means
offering the corresponding source (this repo + the libraries' sources). iOS must not use a GPL build (App Store).

## Next steps (in order)
1. **Feature parity in `VibeEngineScreen`**: audio / subtitle track lists (`track-list` from mpv, Media3 `Tracks`),
   the shared scrubber + trickplay, skip markers, watch together, casting hand-off. Then make "Automatic" the default
   on Android TV.
2. **libass on ExoPlayer** (`io.github.peerless2012:ass-media`, MIT) in overlay mode, with a raster scale (1:1 – 1/4)
   for weak boxes, so ASS keeps HDR passthrough without switching to mpv.
3. **Dolby Vision**: DV7 → DV8.1 and DV RPU / HDR10+ SEI stripping need libdovi (Rust) built for Android ABIs and a
   Media3 `MediaCodecVideoRenderer` that rewrites NAL units; no maintained AAR exists today.
4. **Audio**: Media3 `AudioProcessor`s for gain, centre boost and skip-silence; per-route lip-sync delay memory
   (`AudioDeviceCallback`), tunneled playback; buffer budgets and an on-disk VOD cache (`SimpleCache`).
5. **iOS / tvOS**: MPVKit (LGPL build) behind the same JS interface; report `ass` / `pgs` in the device profile.

Every step is checked by CI (`.github/workflows/apps.yml` builds Android phone, Android TV, iOS and tvOS for a pull
request and on `main`; a branch without a pull request only when the workflow is started by hand); none of it can be run
on a device from the build machine.
