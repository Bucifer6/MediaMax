# Third-party notices

Vibe includes code adapted from the following projects. Their licences are reproduced or referenced below.
Packages installed from npm carry their own licence files in `node_modules`.

## OpenDJ

- What: DJ phrase detection (song structure on 8/16/32-bar lines), phrase-aligned mix points, the transition styles
  (EQ bass swap, filter fade, echo-out) and the WSOLA key-lock time-stretch.
- Where: `server/src/services/dj/phrases.ts`, parts of `server/src/services/dj/mix.ts` (`chooseFx`, `bassSwapPoint`)
  and `server/src/services/dj/render.ts`, `web/src/player/djWsola.ts`, `web/src/player/djKeylock.worklet.ts`,
  `web/src/player/djMixer.ts`.
- Source: Adapted from OpenDJ (MIT, github.com/Bucifer6/OpenDJ) — `public/js/audio/analysis-core.js`,
  `public/js/automix.js`, `public/js/audio/worklets.js`.
- Licence: MIT License

  Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
  documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
  rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
  persons to whom the Software is furnished to do so, subject to the following conditions:

  The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
  Software.

  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
  WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
  COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
  OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Lyrics, karaoke and visualisers

Vibe itself is MIT licensed (see [LICENSE](LICENSE)). This file lists third-party code and models used by the
lyrics, karaoke and visualiser features. Other dependencies are listed in each workspace's `package.json` and carry
their own licences; FFmpeg is run as a separate program (LGPL/GPL).

### OpenDJ — adapted source code

- Project: OpenDJ, <https://github.com/Bucifer6/OpenDJ> — MIT License.
- Adapted from OpenDJ (MIT, github.com/Bucifer6/OpenDJ):
  - LRC parser / writer, word-timing state and helpers → `shared/src/lrc.ts` (copied to `server/src/services/lrc.ts`,
    `web/src/lyrics/lrc.ts`, `apps/mobile/src/player/lrc.ts`)
  - ID3 SYLT → lines, lyrics source order, text decoding → `server/src/services/id3.ts`, `server/src/services/lyrics.ts`
  - Lyrics editor model (tap-to-sync) → `web/src/lyrics/editorModel.ts`, `web/src/lyrics/LyricsEditor.tsx`
  - Karaoke display → `web/src/lyrics/KaraokeLyrics.tsx`
  - Stem DSP (FFT, HT-Demucs STFT/iSTFT, chunking, overlap-add), ONNX runner and stub → `shared/src/stems/*` (copied
    to `web/src/stems/` and `server/src/services/separation/`); separation worker and preparation flow → `web/src/stems/*`
  - Native separation process (onnxruntime-node, GPU providers, CPU fallback) and its queue →
    `server/src/services/separation/child.ts`, `native.ts`
  - Model download / SHA-256 verification / tar extraction and the per-track stem cache → `server/src/services/stems.ts`
  - Mid/side "quick stems" split → `web/src/player/karaokeFx.ts`
  - Cover art + spectrum ring + beat pulse visualiser → `web/src/visualizer/styles.ts` (`ring`), `withAlpha`
- Licence text (MIT): Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
  associated documentation files, to deal in the Software without restriction, including without limitation the
  rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, subject to
  the copyright notice and this permission notice being included in all copies or substantial portions of the
  Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.

### ONNX Runtime for Node.js (`onnxruntime-node` and `onnxruntime-common` 1.31.1)

- Used by the server to run the AI stem-separation model natively (CPU; DirectML / Core ML / CUDA GPUs). Not shipped
  with Vibe: the server downloads the pinned npm tarballs the first time a track is separated on the server, verifies
  their SHA-512 integrity and keeps only `package.json`, the `dist/` JavaScript and this platform's
  `bin/napi-v6/<platform>/<arch>/` binaries (on Windows these include Microsoft's DirectML runtime, `DirectML.dll`).
  Its install-script dependencies (`adm-zip`, `global-agent`) are not downloaded.
- MIT License, © Microsoft Corporation — <https://github.com/microsoft/onnxruntime>.

### ONNX Runtime Web (`onnxruntime-web` 1.23.2)

- Used to run the AI stem-separation model in the browser (WebGPU / WebAssembly). Not shipped with Vibe: the
  server downloads the pinned npm tarball the first time AI separation is used, verifies its SHA-512 integrity, keeps
  only `dist/ort*.mjs` / `ort*.wasm` and serves them same-origin (`/api/v1/stems/ort/…`). Not bundled into the web app.
- MIT License, © Microsoft Corporation — <https://github.com/microsoft/onnxruntime>.
- Its own npm dependencies are not downloaded (the browser build bundles what it needs).

### HT-Demucs model (downloaded on demand, not bundled)

- Stem-separation model from Meta's Demucs, <https://github.com/facebookresearch/demucs> — code and pretrained
  weights released under the MIT License.
- Default download: the ONNX export published as the npm package `demucs@1.0.0`
  (<https://registry.npmjs.org/demucs/-/demucs-1.0.0.tgz>, packaged by github.com/bakkot/demucs-js), member
  `package/htdemucs.onnx`. Pinned: archive SHA-256 `83aadd00d48cd2a0c2e81e2a35616f4fa41a41f5c07efcc4a5c1959377b4ec42`,
  model SHA-256 `da9e5101ee0804d04933974b59d8aae9c862e80e14f2f24e7c74cae76bdbe748` (174,263,526 bytes).
- Downloaded only after an administrator enables *AI stem separation*. The export's packager describes the weights as
  being for personal and research use; check the terms before commercial use, or set *Model URL* to a model whose
  licence suits you.

### Beat This! beat and downbeat model (downloaded on demand, not bundled)

- Beat This! by Francesco Foscarin, Jan Schlüter and Gerhard Widmer (Institute of Computational Perception, JKU Linz),
  <https://github.com/CPJKU/beat_this> — code and pretrained weights released under the MIT License. Paper: "Beat this!
  Accurate beat tracking without DBN postprocessing", ISMIR 2024.
- Download: the `final0` checkpoint as exported to ONNX by Johannes Gorset's `@jgorset/beat-this` (MIT,
  <https://github.com/jgorset/beat-this>), release asset
  <https://github.com/jgorset/beat-this/releases/download/v1.0.0/beat-this.onnx>. Pinned: SHA-256
  `5d8a94ce99fb33a6b26df6f6d8076decd52b8fd9439e3206d9b8bcdb1c2881bd` (83,008,106 bytes).
- The input features, model windows and peak picking (`server/src/services/dj/beatThis.ts`) follow the upstream
  package 1.1.0 and that port, both MIT. Downloaded only after an administrator turns on *Beat detection* under Server
  settings → AI DJ.

### LRCLIB

- Optional online lyrics source (<https://lrclib.net>), off unless enabled under Server settings → Metadata. Lyrics
  retrieved from it remain subject to their rights holders' terms.

## ASS subtitle renderer (`jassub` 2.5.38, bundled in the web app)

- What: renders styled ASS/SSA subtitles in the web player (a Web Worker running libass compiled to WebAssembly).
- Where: served from the web build as jassub's worker and `.wasm` files; used by `web/src/player/subtitles/assRenderer.ts`.
- Source: jassub (github.com/ThaUnknown/jassub), which bundles:
  - **libass** — ISC licence
  - **FreeType** — FreeType Licence (FTL) or GPL-2.0-or-later (used here under the FTL)
  - **HarfBuzz** — MIT ("Old MIT") licence
  - **FriBidi** — LGPL-2.1-or-later
  - jassub's own code — MIT
- Licence expression declared by the package: `LGPL-2.1-or-later AND (FTL OR GPL-2.0-or-later) AND MIT AND
  MIT-Modern-Variant AND ISC AND NTP AND Zlib AND BSL-1.0`.
- LGPL note: FriBidi is used unmodified and runs inside a separately loaded WebAssembly module, so it can be replaced
  with a modified build; its source is available from github.com/fribidi/fribidi. jassub's licence files are served
  next to the worker in the web build.

## FFmpeg audio decoder for Android (`org.jellyfin.media3:media3-ffmpeg-decoder` 1.9.0+1, in the Android / Android TV apps)

- What: Media3's FFmpeg decoder extension, built by the Jellyfin project with FFmpeg's audio decoders. The Android
  player (expo-video / Media3) uses it to decode DTS, DTS-HD, TrueHD, MP2 and other audio formats in software when the
  device has no decoder and no passthrough for them.
- Where: native libraries (`libffmpegJNI.so`) in the Android APKs; added by `apps/mobile/modules/mediamax-media/android/build.gradle`.
- Source: github.com/jellyfin/jellyfin-androidx-media (build scripts), github.com/androidx/media (extension, Apache-2.0),
  ffmpeg.org (FFmpeg).
- Licence: the artifact is published under **GPL-3.0**, so Android APKs that include it are distributed under the
  GPL-3.0 as a whole (Vibe's own MIT code is GPL-compatible; its source is this repository). Build without it with
  `VIBE_FFMPEG=0` (then DTS / TrueHD are transcoded by the server, as before).

## libmpv for Android (`dev.jdtech.mpv:libmpv` 1.1.0, in the Android / Android TV apps)

- What: the mpv playback engine (with its FFmpeg and libass), offered by the Android player as an alternative engine
  for formats and subtitles the built-in player can't handle.
- Where: native libraries in the Android APKs; added by `apps/mobile/modules/mediamax-player/android/build.gradle`.
- Source: github.com/jarnedemeulemeester/libmpv-android (packaging), github.com/mpv-player/mpv, ffmpeg.org, github.com/libass/libass.
- Licence: **GPL-3.0-or-later** as built, so Android APKs that include it are distributed under the GPL-3.0 as a whole,
  as with the FFmpeg decoder above (Vibe's own MIT code is GPL-compatible; its source is this repository). Build
  without it with `VIBE_MPV=0`.

## Outfit and Figtree typefaces (bundled in the web app and the mobile / TV apps)

- What: the Vibe type pairing: Outfit (display) and Figtree (UI and body).
- Where: the web app self-hosts the variable fonts from `@fontsource-variable/outfit` and `@fontsource-variable/figtree`
  (`web/src/styles/fonts.css`); the iOS, Android and TV apps bundle static weights in `apps/mobile/assets/fonts/`
  (Figtree 400–900 and 400 / 700 italic, Outfit 500–800, taken from `@expo-google-fonts/figtree` 0.4.1 and
  `@expo-google-fonts/outfit` 0.4.3).
- Source: github.com/Outfitio/Outfit-Fonts (Copyright 2021 The Outfit Project Authors), github.com/erikdkennedy/figtree
  (Copyright 2022 The Figtree Project Authors).
- Licence: SIL Open Font License, Version 1.1. The full licence texts ship next to the font files
  (`apps/mobile/assets/fonts/OFL-Outfit.txt`, `OFL-Figtree.txt`) and in the npm packages. The fonts are unmodified and
  are not sold on their own.
