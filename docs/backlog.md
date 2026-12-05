# Backlog

Noticed but deliberately not done. Severity: High / Medium / Low.

- Medium — AutoSync alignment runs on the request thread (~0.3–0.6 s per film); move it to `server/src/threadpool.ts` if several viewers use it at once.
- Medium — `server/test/livetv-followups.test.ts` hangs on Windows (also on main); find the open handle.
- Low — AniSkip for anime without a MAL id in the NFO needs an id mapping (TMDB/TVDB → MAL); arm.haglund.dev was unreachable when tried.
- Low — Mobile player: AutoSync and admin "Mark segment" are web-only for now (the server endpoints are client-neutral).
- Low — Web: libass (ASS) only takes AutoSync's constant offset; rate / group fixes need the text renderer.
- Low — Web: the HDR comfort colour doesn't reach libass (ASS drawn with the file's own styles).
- Low — Parental guide URL and rating-poster template: block private / LAN addresses (admin-set today, so admin-trusted).
- Medium — Trakt custom lists and MDBList two-way watchlist sync are not imported yet (watchlist, history, ratings and resume points are).
- Low — Mobile: studio logos and rating posters are web-only for now (the API serves them to every client).
- Low — MDBList list rows show nothing on the very first Home load after a restart (the list loads in the background).
- Low — `server/test/date-added.test.ts:66` is flaky: `path LIKE '%S01E01.mkv'` matches two shows' episodes, so either row can come back (pre-existing).
- Low — Trakt and SIMKL share near-identical sign-in polling, status and pull-all code, and three copies of "item → outside ids"; fold into tracking.ts when a third service arrives.
- Low — After a Trakt / SIMKL sync, open apps don't get `userdata.updated` events (they refresh on the next load); a 50k-episode first sync runs as one blocking transaction.
- Low — Mobile: SIMKL connect is web-only for now.
- Low — TV focus trailers don't continue into the detail page yet (the trailer restarts there); mobile TV app has no ambient mode or focus trailers.
- Low — Letterbox auto-zoom can't sample cross-origin streams (canvas taint): it stays at 1× there.
- Low — Pillarbox (side bars) detection; only top/bottom bars are removed.
- Low — Watch together: no per-socket rate limit on syncplay.buffering toggles; `syncplay.command` action / itemId aren't allow-listed (pre-existing).
- Low — Mobile volume swipe changes the player volume (capped by the device volume) and does nothing while casting.
- Medium — Source tokens live in memory (a server restart means re-opening the stream list); fine for now.
- Low — Web source player uses the browser's own `<video>`: MKV / HEVC streams the browser can't decode don't play there, and external subtitles need CORS + WebVTT; route them through the main player later.
- Low — Debrid cloud library as a catalog row, and Discover / Home rows for shows from catalog plugins (movies only open the picker today).
- Low — Mobile: source catalogs and auto-play aren't shown yet (the stream picker is).
- Low — Stremio add-on subtitles are a server-wide subtitle provider, so they aren't gated by the per-user external-sources switch.
- Low — `safeFetch` asks for gzip and drops Content-Length; a gzip-encoding video host would break ranges through the proxy (pre-existing helper).
- Low — Account owners can't switch external sources on for their own (non-Kids) profiles; an admin does it in Users.
- High — Native engine screen is minimal (no track menus, scrubber previews, skip markers, watch together); see docs/NATIVE_PLAYER.md next steps.
- Medium — libmpv adds ~50 MB per ABI to Android APKs; consider per-ABI splits / an App Bundle for store builds.
- Medium — Owner action: add the Android signing-key secrets so releases attach self-updating APKs (docs/PUBLISHING.md).
- Low — iOS Live Activities for downloads and the alternate app icon picker (deferred, see decisions).
- Low — New-episode alerts are planned when the app opens (no background refresh): alerts for episodes announced while the app stays closed are missed.
- Medium — QSV GPU subtitle burn-in over D3D11 (Intel 11th gen+) and Linux uses the new shared-device layout without a real-hardware run; check Admin → Transcoding → Re-run detection on such a machine.
- Low — The detect step's overlay test only checks ffmpeg's exit code, not that the subtitle appears in the picture.
- Low — 6 server tests fail on Windows only (Windows paths in remote-workers / buildArgs tests), also on main.
- Low — `remote-workers.test.ts` worker-check sweep builds no GPU-overlay or DXVA2 commands; add a case with `method.overlay.works` and `qsvApi: 'dxva2'`.
- Low — The Docker image with `jellyfin-ffmpeg8=8.1.3-2-bookworm` was not built locally (no Docker here); the package and its `/usr/lib/jellyfin-ffmpeg` path were checked; CI's release build is the first real build.
