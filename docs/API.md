# Vibe REST API (v1)

All types referenced below live in [`shared/src/types.ts`](../shared/src/types.ts).

* Base path: `/api/v1`
* Auth: `Authorization: Bearer <token>`. `?token=<token>` in the address only opens media (`<video>`, HLS segments, images, subtitles, downloads), and so does a media token (`mmd_…`/`mmu_…` from `GET /auth/url-token`) wherever it is sent, a header included: GET/HEAD only, never as an administrator; any other method is refused with 403 `url_token_media_only` before the route runs, and so is a JSON answer. The WebSocket takes only a one-time `?ticket=` from `POST /auth/ws-ticket` (since 1.0.24 `?token=` is refused).
* CORS: browsers may use the whole API (with credentials) only from the server's own address, its Public URL and `NetworkSettings.allowedOrigins` (Admin → Network → Other websites). Other sites get `/system/info`, URLs carrying `?token=` (GET/HEAD; any method under `/plugins/`) and `/rest/` (Subsonic), without credentials.
* Also accepted on every request (optional): headers `X-Kinora-Device-Id`, `X-Kinora-Device-Name`, `X-Kinora-Platform`, `X-Kinora-Version` (the original `X-MediaMax-*` names are accepted too; when both are sent the `X-Kinora-*` value wins; likewise `X-Kinora-Token` / `X-MediaMax-Token` as an alternative to the bearer header). `Platform`: `web`, `ios`, `android`, `tvos`, `androidtv`, `roku`, `other` (unknown values are stored as `other`).
* JSON in/out. Errors are `ApiError` with an HTTP status.
* 🔓 = public, 🔑 = any signed-in user, 🛡️ = admin only.

## System & setup
| Method | Path | Body | Returns |
|---|---|---|---|
| GET 🔓 | `/system/info` | | `SystemInfo` |
| POST 🔓 | `/setup` | `SetupRequest` (only while `setupRequired`) | `AuthResponse` |
| GET 🛡️ | `/system/stats` | | `DashboardStats` |
| GET 🛡️ | `/system/browse?path=/media` | | `DirectoryEntry[]` (folder picker for library paths) |
| GET 🛡️ | `/system/logs?lines=500` | | `{ lines: string[] }` |

First-run setup is open to a client on the home network that opened the server by an IP address, a home-network name
(`*.local`, `*.lan`, a single word…) or its public address. Opened any other way (a reverse proxy's domain before a
public address is saved, from the internet, or a name an attacker re-pointed at the server: DNS rebinding),
`SetupRequest.setupCode` must carry the one-time code the server prints in its log at start and keeps in
`setup-code.txt` in its data folder (owner-only, removed once set up); `SystemInfo.setupCodeRequired` says when.
Without it: 403 `setup_code_required`; wrong: 403 `setup_code_invalid`; 5 wrong codes from one address: 429
`account_locked` for 15 minutes. Other websites can't set a server up at all.

## Branding & themes
| Method | Path | Body | Returns |
|---|---|---|---|
| GET 🔓 | `/branding` | | `Branding` |
| PUT 🛡️ | `/branding` | `Partial<Branding>` (no `revision`) | `Branding` |
| POST 🛡️ | `/branding/assets/:kind` | multipart file field `file`; `kind`: `BrandingAssetKind` | `Branding` |
| DELETE 🛡️ | `/branding/assets/:kind` | | `Branding` |
| POST 🛡️ | `/branding/themes` | `Theme` (id optional) | `Branding` |
| PUT 🛡️ | `/branding/themes/:id` | `Theme` | `Branding` |
| DELETE 🛡️ | `/branding/themes/:id` | | `Branding` |
| GET 🔓 | `/branding/custom.css` | | `text/css` (customCss + theme CSS variables) |
| GET 🛡️ | `/branding/looks` | | Starter looks (theme + accent presets) |
| POST 🛡️ | `/branding/looks/:id/apply` | | `Branding` (applies the starter look) |

Clients must: fetch `/branding` before showing the login screen; apply the user's
`preferences.themeId` if `allowUserThemes` else `defaultThemeId`; re-fetch when
the WebSocket emits `branding.updated`.

## Auth
| Method | Path | Body | Returns |
|---|---|---|---|
| POST 🔓 | `/auth/login` | `LoginRequest` | `AuthResponse` |
| GET 🔓 | `/auth/profiles` | | `PublicProfile[]`: only users with `showOnSignIn` (default off), empty if `features.profilePicker` or `signInScreen.showUsers` is off, and (by default, `signInScreen.homeNetworkOnly`) for clients outside the home network |
| POST 🔓 | `/auth/profile-login` | `PinLoginRequest` | `AuthResponse` (only for users the sign-in screen lists to this client) |
| POST 🔓 | `/auth/link/request` | `LinkCodeRequest` | `LinkCodeResponse` (TV shows the code) |
| GET 🔓 | `/auth/link/poll?pollToken=` | | `LinkPollResponse` (poll every 3s) |
| POST 🔑 | `/auth/link/approve` | `{ code }` | `{ ok: true, deviceName }` |
| POST 🔑 | `/auth/logout` | | `{ ok: true }` |
| GET 🔑 | `/auth/me` | | `User` |
| PATCH 🔑 | `/auth/me` | `UpdateMeRequest` | `User` (a new `password` or `pin` needs `currentPassword`; see below) |
| GET 🔑 | `/auth/devices` | | `Device[]` (own; admin sees all with `?all=true`) |
| DELETE 🔑 | `/auth/devices/:id` | | `{ ok: true }` (revokes token) |
| GET 🔓 | `/auth/password-link/:token` | | `PasswordLinkPreview` (one-time set-password links, e.g. from an Emby, Jellyfin or Plex import) |
| POST 🔓 | `/auth/password-link/:token` | `UsePasswordLinkRequest` | `AuthResponse` (sets the password, signs other sessions out; single use) |

Sign-in errors carry a stable `error` code for clients to translate (the `message` stays English): 401 `invalid_credentials`
(wrong username / password), 401 `pin_invalid` (wrong PIN, sign-in screen and profile switching), 429 `account_locked`
(15 minutes after 5 wrong passwords for the account from one address (IPv6: one /64), 50 wrong two-step codes from
anywhere, or 5 wrong PINs), 429 `too_many_attempts` (too many tries from one address), 429 `pin_locked`
(profile switching). The 429s add `retryAfter` (seconds) to the body and a `Retry-After` header.

A new password, PIN or two-step sign-in needs the account's current password (403 `current_password_required` or
"Current password is incorrect"). An account without one (single sign-on only, or a passwordless home profile) needs a
sign-in made on that device in the last 10 minutes instead: single sign-on for an SSO account, otherwise a password, PIN
or passwordless sign-in. A session approved with a link code, a profile switch, an invite or first-run setup doesn't
count. Without one: 403 `fresh_sign_in_required` (sign out, sign in again, retry). An SSO account that has a password may
also change it within 10 minutes of a single sign-on on that device, without the current one. An administrator can
always reset it (`PATCH /users/:id`).

## Users 🛡️
`GET /users` → `User[]` · `POST /users` `CreateUserRequest` → `User` · `PATCH /users/:id` `UpdateUserRequest` → `User` · `DELETE /users/:id`
`showOnSignIn` lists an account on the public sign-in picker (`GET /auth/profiles`); off by default.

### Import from another server (Emby / Jellyfin / Plex) 🛡️
`:source` is `emby`, `jellyfin` or `plex`. The secret (`apiKey`: Emby/Jellyfin API key or the Plex owner's `X-Plex-Token`) is write-only.

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/admin/import/:source/config` | | `ImportConfig` (secret masked as `••••`) |
| PUT | `/admin/import/:source/config` | `Partial<ImportConfig>` (`••••` keeps the stored secret) | `ImportConfig` |
| POST | `/admin/import/:source/test` | `{ url?, apiKey? }` (unsaved form values) | `ImportTestResult` (`{ ok, message, serverName?, version?, users? }`) |
| GET | `/admin/import/:source/preview?quick=&updateExisting=&mergeExisting=&includeDisabled=&importWatched=&importResume=&importFavorites=&importPlaylists=&importCollections=&importHistory=` | | `ImportPreview` (dry run, changes nothing; `quick=1` = count-only requests, no matching) |
| POST | `/admin/import/:source/run` | `ImportOptions` | `ImportJob` (runs in the background; 409 if any import is running) |
| GET | `/admin/import/job` | | `ImportJob \| null` (running or last finished, any source, with set-password links) |

The original Emby paths still work as aliases for `:source = emby`: `/admin/emby-import/config|test|preview|run|job`
(the `Emby*` type names are aliases of the `Import*` ones). Progress is pushed to admins as the WebSocket event
`{ type: 'import.updated', job }` (Emby imports also send the older `{ type: 'embyImport.updated', job }`).
`allowRequest4k` (default false) lets a non-admin tick "Also request in 4K" when a 4K Radarr/Sonarr exists.

## Playlist import
Each person imports their own music playlists (Playlists → Import playlists). Except the sign-in callback (see below), every route needs a signed-in user: a session token, or an API key (`X-Api-Key` or `?api_key=`, acting as its user); a media token (in the address or a header) is refused with 403 `url_token_media_only` everywhere but `job.csv`. Except `GET /playlist-import`, the user must not be a
kids profile and the admin switch `playlistImport.enabled` (default on) must be on; otherwise 403 `forbidden`. `GET /playlist-import` always answers for a signed-in user: with the switch off or on a kids profile it returns 200 with `enabled: false`. The settings
live in `PUT /settings` under `playlistImport` (`enabled`, `spotify.clientId`, `tidal.clientId` / `clientSecret`,
`google.clientId` / `clientSecret` / `apiKey`; secrets are write-only, `••••` keeps the stored value). Sources
(`PlaylistImportSource`, the job's `source`): `spotify`, `tidal`, `youtube`, `plex` (sign-in), `deezer` / `youtube` (a pasted
link: the link's service) and `file`.

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/playlist-import` | | `PlaylistImportInfo` (which sources are set up, whether the user may import, the last job result) |
| POST | `/playlist-import/signin/:source` | | `:source` is `spotify`, `tidal`, `youtube` or `plex`. Redirect sources return `{ kind: 'redirect', url, sessionId }` and set an HttpOnly cookie (`mm_pi_<source>`) so only the same browser can finish; `youtube` / `plex` return a device code and `sessionId` |
| GET | `/playlist-import/signin/:sessionId` | | Sign-in state (waiting, ready, or an error code); polled for device-code sign-ins |
| GET | `/playlist-import/callback/:source` | `?code&state&error` | No MediaMax sign-in: Spotify / Tidal send the browser here (`state` plus the cookie identify the session). Redirects to `/playlists/import?session=<id>` or `?error=<denied\|expired\|other_browser\|signin_failed\|disabled>`; never a token |
| GET | `/playlist-import/sessions/:sessionId/playlists` | | The playlists of a signed-in or opened source: name, song count, and whether each can be read (with a reason) |
| POST | `/playlist-import/link` | `{ url }` | `PlaylistImportOpened` (`{ sessionId, playlists }`) for a public Deezer or YouTube / YouTube Music playlist (read during the request). 409 `still_reading` while another link or file of the same user is being read |
| POST | `/playlist-import/file` | multipart field `file` (25 MB; larger is a 413) | `PlaylistImportOpened` for an export file (CSV, JSON, M3U, M3U8, XSPF, JSPF). A JSON file is read in slices and refused (400, "too large or complex") over 600,000 objects/arrays, 3,000,000 values, 10,000 keys in one object or 64 levels of nesting. At most 500 playlists are read from one file; a file with more gets `playlistsCut: 500` (the page says so). A Google Takeout playlist CSV lists its video count; the videos are looked up by the import job. 409 `still_reading` as for `link` |
| POST | `/playlist-import/run` | `{ sessionId, playlistIds }` (at most 50; more is a 400) | The running job; 409 `conflict` if the user already has one running (or the session is already being imported), 429 `busy` when the server has 3 running. Progress is pushed to that user as the WebSocket event `{ type: 'playlistImport.updated', job }`. A finished playlist's result has `truncated: true` when the source had more than the 10,000 songs that are read, or, with `lookupLimit: 2500` too, when a Google Takeout playlist had more videos than are looked up without the admin's Google API key (one oEmbed request each, about 10 minutes; with the key, 50 a request and up to 10,000) |
| DELETE | `/playlist-import/job` | | `{ ok: true }` (dismisses the last result); 409 `conflict` while the job runs |
| GET | `/playlist-import/job.csv` | | CSV of the last job's check-these and missing songs; also accepts a media-URL `?token=` so the browser can open it |

Sessions hold the sign-in in server memory for at most 30 minutes, even while an import reads from them (the import then
reports the playlists it hadn't read yet as ended); a file or link session, which holds no token, lasts while its import
runs. Sessions belong to one user; another user's or an unknown session id is a 404 `not_found`. Opening a fourth session while three are in
use is a 429 `rate_limited`. Errors carry a stable code (the body's `error` field) that clients translate: `bad_request`, `forbidden`,
`api_key_not_allowed`, `not_found`, `conflict`, `still_reading`, `busy`, `rate_limited`, and 502 for a service that
failed (`upstream_error`, `signin_expired` — the sign-in must be done again — `source_unreadable`, `plex_error`). The
sign-in state's `code` is `denied`, `expired` or `failed`; the callback's `?error=` is `denied`, `expired`,
`other_browser`, `signin_failed` or `disabled`.

## Libraries
| Method | Path | Body | Returns |
|---|---|---|---|
| GET 🔑 | `/libraries` | | `Library[]` (only those the user may see; admins also get `skippedNames`: files the last scan skipped because their names aren't valid UTF-8, `{ count, paths: [{ path, files? }] }` capped at 200, invalid bytes shown as `\xNN`) |
| POST 🛡️ | `/libraries` | `CreateLibraryRequest` | `Library` |
| PATCH 🛡️ | `/libraries/:id` | `UpdateLibraryRequest` | `Library` |
| DELETE 🛡️ | `/libraries/:id` | | `{ ok: true }` |
| POST 🛡️ | `/libraries/:id/scan` | `{ refreshMetadata?: boolean }` | `{ ok: true }` (async; progress via WS) |
| POST 🛡️ | `/libraries/scan` | | scans all |

## Items
| Method | Path | Body / Query | Returns |
|---|---|---|---|
| GET 🔑 | `/items` | `ItemQuery` as query string | `Paged<Item>` |
| GET 🔑 | `/items/:id` | | `Item` (with `media`, `markers`) |
| GET 🔑 | `/items/:id/children` | `sort`, `order`, `limit`, `offset` | `Paged<Item>` (seasons of a show, episodes of a season, albums, tracks, collection/playlist members) |
| GET 🔑 | `/items/:id/similar?limit=12` | | `Item[]` (movies/shows: the recommendation engine's similarity, see Discovery) |
| GET 🔑 | `/items/:id/next` | | `Item \| null` (next episode/track) |
| POST/DELETE 🔑 | `/items/:id/played` | | `UserItemData` (cascades to children) |
| POST/DELETE 🔑 | `/items/:id/favorite` | | `UserItemData` |
| POST 🔑 | `/items/:id/rating` | `{ rating: number \| null }` | `UserItemData` (👍 = 10, 👎 = 2) |
| POST/DELETE 🔑 | `/items/:id/watchlist` | | `UserItemData` (My List) |
| POST/DELETE 🔑 | `/items/:id/not-interested` | | `UserItemData` |
| POST 🔑 | `/items/:id/progress` | `ProgressReport` | `UserItemData` (≥90% ⇒ marked played) |
| PATCH 🛡️ | `/items/:id` | `UpdateItemRequest` | `Item` |
| POST 🛡️ | `/items/:id/refresh` | | `Item` (re-fetch metadata: TMDB, then the built-in providers, then plugins) |
| GET 🛡️ | `/items/:id/match?provider=&q=&year=` | | `MatchSearchResponse` (Fix match search; see Metadata providers) |
| POST 🛡️ | `/items/:id/match` | `ApplyMatchRequest` `{ provider, id }` | `Item` (re-fetched from that match) |
| POST 🛡️ | `/items/:id/images/:kind` | multipart `file` (`poster`/`backdrop`/`logo`/`thumb`) | `Item` |
| DELETE 🛡️ | `/items/:id` | | `{ ok: true }` (removes from DB only) |
| GET 🔑 | `/genres?libraryId=` | | `string[]` |
| GET 🔑 | `/home` | | `HomeResponse` (driven by `Branding.homeRows`) |
| GET 🔑 | `/search?q=&limit=` | | `SearchResponse` |
| GET 🔓 | `/images/:imageId?w=` | | image bytes (cached) |

`GET /items/:id/next` on a show or season returns its next-up episode (in progress → next unwatched → first).

`Item.people` (cast and crew) is only returned on single-item responses such as `GET /items/:id`; lists (library pages,
children, Home rows, search, My List and similar) leave it out to keep payloads small.

### Collections & playlists
* `GET /collections` → `Item[]` · `POST /collections` 🛡️ `CreateCollectionRequest` → `Item` · `POST /collections/:id/items` 🛡️ `{ itemIds }` · `DELETE /collections/:id/items/:itemId` 🛡️ · `DELETE /collections/:id` 🛡️
* `GET /playlists` → `Item[]` (own) · `POST /playlists` `CreatePlaylistRequest` → `Item` · `POST /playlists/:id/items` `{ itemIds }` · `DELETE /playlists/:id/items/:itemId` · `DELETE /playlists/:id`
* Members of either: `GET /items/:id/children`.

## Playback & streaming
| Method | Path | Body | Returns |
|---|---|---|---|
| POST 🔑 | `/playback/:itemId` | `PlaybackRequest` | `PlaybackInfo` |
| POST 🔑 | `/playback/sessions/:sessionId/progress` | `ProgressReport` | `{ ok: true }` (send every ~10s and on pause/stop); with `sourceToken`, `{ ok, sessionId }` (see source plugins) |
| DELETE 🔑 | `/playback/sessions/:sessionId` | | `{ ok: true }` (stop, kills transcode) |
| GET 🔑 | `/stream/direct/:mediaId` | Range supported | file bytes |
| GET 🔑 | `/stream/hls/:sessionId/master.m3u8` | | HLS playlist |
| GET 🔑 | `/stream/hls/:sessionId/:segment` | | `segN.ts` (H.264, MPEG-TS) or `segN.m4s` + `init.mp4` (HEVC/AV1, fMP4; the playlist has `#EXT-X-MAP`), or a `segN_init.mp4` for each segment: see *A header with each part* below |
| GET 🔑 | `/stream/subtitles/:mediaId/:index.vtt` | | WebVTT (also without extension) |
| GET 🔑 | `/stream/subtitles/:mediaId/:index.{srt,ass,ssa,sup}` | `?partial=1&at=` | The track in its original format for client-side renderers (SSA is served as ASS; `.sup` = raw PGS). Only the selected stream is extracted (cached per file version). With `partial=1` the response returns after ≤1.5 s with what has been read so far, cut at the last complete cue, plus `X-Subtitle-Complete: 0\|1` and `X-Subtitle-Progress: 0..1`; poll until complete. Add `at=<ms>` (where in the film the viewer is) and the lines there come first, with a gap before them until the rest has been read. Bitmap tracks can't be converted to text (400) |
| GET 🔑 | `/stream/subtitles/:mediaId/fonts` | | `SubtitleFont[]`: font attachments of the media file (MKV), for libass |
| GET 🔑 | `/stream/subtitles/:mediaId/fonts/:name` | | the font file (`font/ttf`, `font/otf`, …) |
| GET 🔑 | `/playback/bandwidth-test` | `?bytes=N` | `N` random (incompressible) bytes, clamped to 8 KiB…`streaming.bandwidthTestMaxBytes` (20 MB); `Cache-Control: no-store, no-transform`. Rate-limited per user (30 requests / 200 MB per minute → 429). Time the body to estimate throughput |
| GET 🔑 | `/stream/hls/:sessionId/r<N>.m3u8`, `r<N>_seg<n>.ts\|m4s`, `r<N>_init.mp4`, `r<N>_seg<n>_init.mp4` | | Adaptive transcodes: rendition playlists and segments referenced by `master.m3u8`. A segment can come with `X-Kinora-Converter`: see *Adaptive streaming* below |
| GET 🔑 | `/stream/download/:itemId` | | original file as attachment (needs `allowDownloads`) |
| GET 🛡️ | `/sessions` | | `ActiveSession[]` (`transcodeInfo.notes`: what there is to say about a film's conversion, in English: *"The segment disk is full"*, *"Faster setting used: …"*, *"Picture lowered to 720p: …"*, *"Reading the file is slower than playback: …"*, *"4K HDR is too much for this server's processor: …"*, *"Moved from Garage PC: …"*; `transcodeInfo.computer`: the name of the computer that converts it, missing when that is this server) |
| DELETE 🛡️ | `/sessions/:id` | `?reason=` | `{ ok: true }` |

`PlaybackInfo.url` is server-relative and already contains `?token=`; prepend the server base URL.
A transcode's playlist covers the whole film, so a player seeks by asking for the segment it needs. A remux's playlist grows: to seek
past its end, call `POST /playback/:itemId` again with `startMs`.

**Several files of a title.** Without `mediaId` the main (widest) file plays. An app that can play another one sends `tracksFrom`: the id
of the file `audioStreamIndex`, `subtitleStreamIndex` and `subtitleShown` were read from (`subtitleShown`: the subtitle on screen, null =
off, left out = the viewer's own settings), or `'none'` when it knows no file yet. When the main file's picture would need converting,
the server may then play an equal copy instead. The answer names the file (`mediaId`), its tracks (`audioIndex`, `subtitleIndex`; null =
off) and `mainFile { mediaId, bitrate, speedOnly }` (`speedOnly`: only the measured connection speed was against the main file), and
`reasons` says so first, for example *"Playing the 1080p version: the 4K file would need converting"*. Take the track numbers from this
answer: another file has others. With `mediaId` that file always plays, and without `tracksFrom` everything is as before.

**A smaller picture.** When the server can't convert a film as fast as it plays, it may make the picture smaller. A client that can go on
when the size changes in the middle of a stream with one variant, without a new playlist, says so with `midFilmSize: true`. Without it, and
always with `adaptive: true`, the size of the picture is only changed by the client. The next film can start smaller for any client; `reasons` then has a line like
*"Starting at 720p: this server could not keep up at 1080p"*, or with the name of another computer in place of *this server*.

**A header with each part.** When a graphics card or a PC fails, another one can go on with a converted film. In fMP4 it writes another
stream header, and may make another codec (H.264 instead of AV1). A client that can go on then says so with `headerPerPart: true`, also
with `adaptive: true`. The playlist then has an `#EXT-X-MAP` line before every segment, with a header of its own: `seg5_init.mp4`, in
Auto `r1_seg5_init.mp4`. Ask for a header together with its segment: the server takes the two as one request, and answers a header that
doesn't come as it does the segment (see below). MPEG-TS has no such headers, and a HEVC film keeps one for the whole film for now.

**Progress reports of a converted film.** `playbackRate` (0.25 to 4) when the player isn't at normal speed. `seeked: true` as soon as the
viewer skips within the stream: only `positionMs`, `state` and `playbackRate` count then, nothing is saved, and an unknown session
answers `{ ok: false }`.

**Segments that don't come.** For a converted film `/stream/hls/:sessionId/:segment` answers 503 `not_ready` with `Retry-After: 1` when
the segment isn't there after 30 s (ask again), 503 `segment_disk_full` while the disk for segments is full (ask again later), 410
`conversion_failed` when the server has given up (start again with another file or quality), and 416 `past_end` when the film ends before
this segment (the file claims to be longer than it is). 410 `start_again`, also for a header: the film can't go on in this session,
because what converts it has failed or is gone and nothing else can go on in the same stream; nothing is wrong with the file. Call
`POST /playback/:itemId` again at the same place, with the same file, quality and tracks. Do so at once, but not for ever: Vibe's own
players stop after 5 times in 10 minutes. The answer comes when the player has used up its film, as far as the server can tell by its
requests and progress reports, or otherwise 15 s after it first asked for the missing segment. Until then that request waits, or gets
503 `not_ready`. Segments that are finished, the playlist and progress reports go on working in the old session.

**Client-rendered subtitles.** Send `subtitleFormats` (e.g. `["srt","vtt","ass","pgs"]`) with the playback request.
Every `SubtitleTrack` then carries `format`, `codec`, `isImage`, `rawUrl` (original format) and, for ASS, `fontsUrl`;
bitmap formats listed in `subtitleFormats` are included in `subtitles` (with `url` = `rawUrl`). Bitmap tracks the client
can't render are listed in `PlaybackInfo.burnInSubtitles`; play one with `subtitleStreamIndex` + `burnSubtitles: true`.
Without `subtitleFormats` the response is unchanged (text tracks as WebVTT).

**Adaptive streaming.** Send `adaptive: true` (the client plays multi-variant HLS) and `measuredBandwidth` (kbps, from
`/playback/bandwidth-test` or playback). The direct-play decision uses 80 % of the measured bandwidth; LAN clients are
unlimited unless they measured less, others are capped by `streaming.remoteMaxBitrate`. A transcode then answers with a
master playlist of renditions (`PlaybackInfo.renditions`, best fit for the measurement listed first as
`startRendition`, `adaptiveMode: "renditions"`). Renditions are encoded lazily: the encoder for `r<N>` starts at the
first segment requested and stops after `streaming.renditionIdleSeconds` without requests, or about two segments after
the player has settled on another rendition (it served 2 segments); all renditions share the
segment grid (forced keyframes every `segmentSeconds`), so players switch between them seamlessly. With one hardware
encoder session, a switch restarts the encoder at the new bitrate. `adaptiveMode: "restart"` means the client re-requests
playback with a new `measuredBandwidth` to change quality; `bandwidthLimited: true` marks a transcode chosen only because of
bandwidth (the client may return to direct play when the connection recovers). `maxBitrate`, `sourceBitrate` and
`isLocal` describe the limits that applied. Settings: `ServerSettings.streaming` (`adaptive`, `renditionIdleSeconds`,
`remoteMaxBitrate`, `bandwidthTestMaxBytes`).

A segment of a rendition can come with the header `X-Kinora-Converter`, about the server's converter at that size, since a
player can't tell a slow converter from a slow connection. `helping`: slower than the film, but a faster setting or a faster
computer is on its way or has only just come, so don't change the size yet. `slow`: slower, and nothing makes it faster at this
size. `free`: nothing the server knows speaks against the next larger size. Without the header there is nothing to say. When a
player goes on with a smaller rendition while the converter was slower than the film, the next films like it begin with what the
server manages.

## Live TV / IPTV
| Method | Path | Body | Returns |
|---|---|---|---|
| GET 🛡️ | `/livetv/sources` | | `LiveSource[]` |
| POST 🛡️ | `/livetv/sources` | `CreateLiveSourceRequest` | `LiveSource` (refresh kicked off) |
| PATCH 🛡️ | `/livetv/sources/:id` | `UpdateLiveSourceRequest` | `LiveSource` |
| DELETE 🛡️ | `/livetv/sources/:id` | | `{ ok: true }` |
| POST 🛡️ | `/livetv/sources/test` | `CreateLiveSourceRequest` | `TestSourceResponse` |
| POST 🛡️ | `/livetv/sources/:id/refresh` | | `{ ok: true }` (channels + EPG + VOD/series) |
| GET 🛡️ | `/livetv/tuners/discover` | | `DiscoveredTuner[]` (SAT>IP via SSDP, HDHomeRun via UDP 65001; ~2.5 s) |
| GET 🛡️ | `/livetv/sources/:id/recordings` | | `TunerRecording[]` (TVHeadend finished recordings) |
| GET 🛡️ | `/livetv/sources/:id/recordings/:recId/file` | `Range` supported | the recording file, proxied from TVHeadend |

Tuner sources (`type` `tvheadend`, `satip`, `enigma2`) take driver settings in `options` (`LiveSourceOptions`: `profile`, `authType`, `satipMode`, `fritzLists`, `playlistUrl`, `rtspTransport`, `descriptionUrl`, `bouquets`, `streamPort`, `useTranscoding`, `transcodePort`, `streamAuth`, `guideDays`, `maxStreams`). They are always restreamed (`proxyStreams` is forced on); `LiveSource` adds `options`, `tunerCount` and `deviceInfo`, and `maxConnections` is the effective stream limit. `POST /livetv/sources/test` returns `tunerCount`, `deviceInfo`, `bouquets` (Enigma2), `profiles` (TVHeadend) and `warnings`; send `sourceId` to test an existing source with its saved password. See [TUNERS.md](TUNERS.md).
| GET 🔑 | `/livetv/categories?sourceId=` | | `ChannelCategory[]` |
| PATCH 🛡️ | `/livetv/categories/:id` | `{ hidden?, sortOrder?, name? }` | `ChannelCategory` |
| GET 🔑 | `/livetv/channels` | `ChannelQuery` | `Paged<Channel>` |
| GET 🔑 | `/livetv/channels/:id` | | `Channel` |
| PATCH 🛡️ | `/livetv/channels/:id` | `{ number?, name?, hidden?, epgChannelId?, logoUrl? }` | `Channel` (a bare `epgChannelId` is looked up in the guides by priority) |
| PUT 🛡️ | `/livetv/channels/:id/match` | `SetChannelMatchRequest` | `ChannelMatch` |
| POST/DELETE 🔑 | `/livetv/channels/:id/favorite` | | `{ favorite }` |
| GET 🔑 | `/livetv/channels/:id/programs?start=&end=` | | `Program[]` |
| GET 🔑 | `/livetv/guide?start=&end=&categoryId=&favorite=&offset=&limit=` | | `GuideResponse` (default: now-30m → +6h) |
| POST 🔑 | `/livetv/channels/:id/play` | `LivePlayRequest` | `PlaybackInfo` |
| GET 🔑 | `/livetv/stream/:channelId` | `?catchupStart=&duration=` | proxied MPEG-TS |
| GET 🔑 | `/livetv/hls/:sessionId/:file` | | remuxed HLS |

**Live quality.** `POST /livetv/channels/:id/play` may carry `measuredBandwidth` (kbps, the player's measured throughput; anything but null or a positive number up to 10,000,000 → 400). A channel the server serves as HLS (one it restreams, or an MPEG-TS stream it remuxes for this player) is re-encoded at the highest of 1080p 8 Mbps, 720p 4 Mbps, 480p 1.5 Mbps or 360p 720 kbps that fits 80 % of it, the user's max bitrate and, outside the LAN, the remote limit (these two apply without a measurement too); below 360p it still gets 360p. MPEG-TS players (`deviceProfile.containers` with `ts`) keep the plain restream of an MPEG-TS channel, and a provider's HLS the player fetches itself is never re-encoded only to lower it. Each quality of a channel is its own job with its own upstream (and encoder). The viewer's own quality is tried on every copy of the channel first (fallback mode; a copy refused for want of an encoder passes to the next, which may need none). Only when none has a connection or an encoder left for it (a provider refusing one more stream while the channel runs on it counts too) does the viewer, instead of a 503, join a job of the channel already running on any copy: the nearest quality at or below its own, then the ones above, and the copy last for a player that decodes the channel itself; only a copy or a re-encode someone is watching, so no encoder more. With nothing to join, a player that decodes the channel itself and was to be re-encoded only to lower it gets the full-rate copy on a copy with a connection left. Served either way, the stream can exceed the user's max bitrate and the remote limit: a picture rather than an error when the server is full. A re-encode answers `maxBitrate` (the encode's video kbps) and, unless it is catch-up or already 360p, `adaptiveMode: "restart"`: the player may ask again with a lower `measuredBandwidth` after stalls.

Xtream VOD & series are imported into virtual libraries (`iptv-movies`, `iptv-shows`) so they
browse, search, resume and play exactly like local media through `/items` and `/playback`.

## DVR
`GET /dvr/recordings?status=` → `Recording[]` (a recording resumed after a server restart is joined into one file when it ends: `gapSeconds` is the time lost; `leftoverParts` lists parts that could not be joined, kept on disk and deleted with the recording) · `POST /dvr/recordings` `CreateRecordingRequest` → `Recording` · `DELETE /dvr/recordings/:id` (cancel or delete) · `GET /dvr/rules` → `RecordingRule[]` · `POST /dvr/rules` · `PATCH /dvr/rules/:id` · `DELETE /dvr/rules/:id`.

## Admin
* `GET/PUT /settings` 🛡️ `ServerSettings`
* Masked secrets: a secret sent back as `"••••"` (or left out) keeps the stored value only while the service's address
  keeps its scheme, host and port: a changed *arr or AI provider URL, AI DJ voice URL, OIDC issuer, Subs.ro base URL,
  ListenBrainz server, Emby/Jellyfin/Plex import URL, Home Assistant broker, Security dashboard CrowdSec Local API,
  Live TV source (`PATCH /livetv/sources/:id`, Xtream/tuner password) or notification agent server (ntfy, Gotify,
  e-mail host and port) gets 400 `secret_required` ("The address changed: enter the … again"). *arr Test
  (`POST /arr/test`), the Live TV source test, the import test, the notification agent test and the broker test follow
  the same rule. Plugin settings are not covered (Vibe can't tell which of a plugin's fields is an address).
* `GET /tasks` 🛡️ `ScheduledTask[]` · `POST /tasks/:id/run` 🛡️
* `GET /activity?limit=&offset=` 🛡️ `Paged<ActivityEntry>`
* `POST /settings/webhooks/test` 🛡️ `{ url }`

### Smart home & storage
* `GET /status/now-playing` (any user; API key via `X-Api-Key` or `?api_key=`) → `NowPlayingStatus { watching, activeStreams, transcodes, bandwidthKbps, sessions[], recentlyAdded[] }`. Admins see every stream, other users their own.
* `GET /integrations/home-assistant` 🛡️ → `{ settings: HomeAssistantSettings (password masked "••••"), status: HomeAssistantStatus }` · `PUT` 🛡️ same body → reconnects.
* `POST /integrations/home-assistant/test` 🛡️ `HomeAssistantSettings` (unsaved allowed) → `HomeAssistantTestResult` · `POST /integrations/home-assistant/discovery` 🛡️ → re-publish discovery.
* `POST /integrations/home-assistant/webhook` 🛡️ `{ haUrl, webhookId, events? }` → adds a `format: "home-assistant"` webhook · `POST /integrations/home-assistant/webhook/test` 🛡️ `{ url }`.
* `GET /storage` 🛡️ → `StorageStatus` (settings, window, postponed tasks, per-library mounts / disks / power state, watcher info) · `PUT /storage` 🛡️ `Partial<StorageSettings>` · `POST /storage/run-deferred` 🛡️ `{ diskKey? }`.

## Hardware transcoding detection (🛡️)
| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/admin/transcoding/detect` | | `{ report: HwDetectReport \| null, cardsAside? }` — the last run in this server session |
| POST | `/admin/transcoding/detect` | | `{ report: HwDetectReport, cardsAside? }` — runs now (concurrent calls share one run; takes seconds to a minute) |
| GET | `/admin/transcoding/load` | | `{ counts, balancings? }` — conversions running on each entry of the Advanced list now, by its id (`software`: the CPU), and the values that `transcoding.balancing` can have on this server. Older servers have no `balancings`: they know `priority`, `least-busy` and `proportional`, and store any other value as `priority` |

`cardsAside: CardAsideInfo[]` (from 1.0.64) are this server's graphics cards that have failed in a film and get no new conversions until they
pass a test of their own: `{ deviceKey, name, since, processor }`. `deviceKey` is that of the card's results in the report, `processor` says
whether the computer's processor converts instead (never while a worker is offline or its processor can't make H.264, nor while another
graphics card of the Advanced list takes the films). Each `TranscodeWorkerInfo` has the same list for its own cards.

`HwDetectReport` = `{ ranAt, durationMs, platform, arch, ffmpeg: { version, hwaccels, encoders, filters }, devices: HwDevice[],
methods: HwMethodResult[], recommendation: { id, hwAccel, device, gpuIndex, reason } }`. Each `HwMethodResult` has `available`
(device/encoder present), `works` (H.264 encode), `error`, `encode.{h264,hevc,av1}` / `decode` / `tenBit` test results
(`{ works, error, fps, skipped? }`), `toneMapping: { path, tried[] }` and `notes`. Apply one by saving `transcoding.hwAccel`
plus `vaapiDevice` (VA-API/QSV on Linux) or `gpuIndex` (NVENC, QSV/AMF on Windows) with `PUT /settings`.
Related settings in `ServerSettings.transcoding`: `preferredCodecs` (e.g. `["hevc","h264"]`), `allowHevcEncoding`,
`allowAv1Encoding`, `hardwareToneMapping`, `gpuIndex`. `ActiveSession.transcodeInfo` adds `hwFallback` (why a session left
the hardware path) and `toneMap`.

## Other computers that convert films (🛡️)
| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/admin/workers` | | `TranscodeWorkerInfo[]` |
| POST | `/admin/workers` | `{ name }` | `{ worker, key }`: pairs one. The key is only shown here. An administrator signed in on a device: an API key gets 403 `api_key_not_allowed` |
| PATCH | `/admin/workers/:id` | `{ name?, use?, paused? }` | `TranscodeWorkerInfo`. What isn't given stays as it is. `use`: `auto`, `busy` (only when the server is busy) or `never`. `paused`: 409 `worker_offline` while it isn't connected, 409 `worker_too_old` up to 1.0.66 |
| DELETE | `/admin/workers/:id` | | `{ ok: true }`: it isn't let in any more, at once |
| POST | `/admin/workers/:id/detect` | | `{ ok: true }`: its hardware test begins, and its report comes about a minute later. 400 `worker_offline` |
| POST | `/admin/workers/:id/update` | | `{ ok: true }`: it is asked to come to this server's version. 409 `worker_offline`, or `worker_cant_update` when it has that already or can't update itself |
| GET | `/admin/workers/asking` | | `ComputersAsking`: computers that ask to join, see below |
| PUT | `/admin/workers/asking` | `{ mayAsk }` | `ComputersAsking`. Whether new computers may ask to join. `false` also ends the requests that wait |
| POST | `/admin/workers/asking/:id/approve` | | `TranscodeWorkerInfo`: from now on it helps. An administrator signed in on a device: an API key gets 403 `api_key_not_allowed`. Compare the code first |
| POST | `/admin/workers/asking/:id/decline` | | `{ ok: true }`. It can ask again |

`ComputersAsking` is new after 1.0.68: `{ out, mayAsk, requests, seen, limited, download }`. `requests`: who waits, the oldest first, with `id` (of
the request), `name`, `address`, `version`, the six digits `code` that the computer shows as well, `expiresAt` (10 minutes after it has asked), and
`before`, `helpsAlready` and `namesake` when a computer that is known already could be the same. `seen`: who looks for a server and hasn't asked
yet. `limited`: who has asked too often in the last 10 minutes. `out`: Vibe Worker can be had; `download { version, url }`, null when it isn't
known. To approve or decline a request that isn't there gets 404 `request_unknown`, 409 `request_approved` (somebody was faster) or 410
`request_gone` (that computer no longer asks).

An unknown id gets 404 `worker_unknown`. `PATCH` with `use` or `paused` is new after 1.0.66: an older server takes such a
request for a new name. So send them only when its answer has the field.

`TranscodeWorkerInfo` has what the worker last said of itself (`host`, `platform`, `version`, `report`, …), and after 1.0.66 also:

- `use`: what was chosen, null: nothing yet. `last`: `lostOften` or `fullScreen`, why it gets films only when nobody else does
  them comfortably (where the list decides: only after all other entries that have room); null: nothing of the kind.
- `state`: the first that holds of `new`, `asleep`, `away` (these two with `since`), `paused`, `battery`, `inUse`, `testing`,
  `converting`, `ready`; `films`: how many it has to convert.
- `paused` (missing: it can't be paused), and `gone { why, at }` while it isn't there.
- `processor { name, cores, fullHd, works?, error? }` and `cards [{ name, works, fullHd, fourKHdr, error? }]`: what it converts
  with. (`works` of the processor is missing until it has been tried.) `fullHd` and `fourKHdr` say how many times as fast as it
  plays such a film is converted there; null: not known. Divided by 1.5 and rounded down that is the number of films side by side
  that the pages show.
- `networkMbps`: how fast the line between the two is, the slower of its two ways; null: not measured.

After 1.0.68 also:

- `paired`: `command`, or `approved` for Vibe Worker. `address`: where its line comes from, or came from last.
- `update`: it has an older version than this server. `wanted`: it waits for `POST …/update`, or hasn't begun; `running`; `notYet`: the version can't be
  had yet or couldn't be fetched, and it tries again by itself (`updateReason`: why, in that computer's own words); `serverFirst`: only a newer one
  can be had, so update this server; `failed`. Missing: it has this version, isn't there, or can't update itself.

## Discovery: recommendations, My List, calendar, notifications
| Method | Path | Body / Query | Returns |
|---|---|---|---|
| GET 🔑 | `/watchlist?limit=100&offset=` | | `Paged<Item>` (newest first) |
| POST/DELETE 🔑 | `/items/:id/watchlist` | | `UserItemData` (adding clears "not interested") |
| POST/DELETE 🔑 | `/items/:id/not-interested` | | `UserItemData` (also removes it from My List) |
| GET 🔑 | `/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD` | default: last 7 days → next 30, max 120 days | `CalendarResponse` |
| GET 🔑 | `/notifications?limit=50&unread=true` | | `NotificationsResponse` |
| POST 🔑 | `/notifications/read` | `{ ids?: string[] }` (omit for all) | `{ unread }` |

* `UserItemData.inWatchlist` and `UserItemData.notInterested` come with every item.
* **Home row types** (`HomeRowType`, set in `Branding.homeRows`): `recommended`, `because` (row has `seedItemId`; title placeholder
  `{title}`), `top10` (`{server}` placeholder; clients show big rank numbers), `trending`, `watchlist` (`link.page = 'watchlist'`), and
  `upcoming` (`calendar: CalendarEntry[]`, one per item, `link.page = 'calendar'`). Rows with too little data are left out.
* **How recommendations are scored.** Each movie/show is a weighted feature vector: genres (shared weight, so many-genre titles
  aren't favoured), the first 8 billed actors, directors/creators, studios/networks and decade. A viewer's taste profile sums the
  vectors of their titles, weighted by signal: watched (1, or up to 1.5 for many episodes; older plays fade over ~4 months), in
  progress 0.5, favourite +1.5, 👍/rating ≥ 8 +1.5, My List +0.4, 👎/rating ≤ 4 → −2, "not interested" → negative. Candidates
  (capped at a few hundred) come from SQL: titles sharing top genres, the top people (indexed `item_people` table), titles watched by
  viewers with overlapping history (cosine similarity of watch sets on this server, episodes rolled up to shows), and popular titles.
  Score = profile match (normalised) + 0.6 × collaborative + 0.15 × community rating + a small freshness bonus. Watched, in-progress
  and "not interested" titles are excluded, and every query applies library access and parental limits.
* **Because you watched** picks one of the viewer's 3 most recent finished movies (or shows with ≥ 3 finished episodes), rotating
  daily, and ranks by the same similarity (cosine of feature vectors) plus "people who watched X also watched Y".
* **Top 10**: distinct viewers over the last 7 days (plays break ties), episodes roll up to their show, plays under 2 minutes
  ignored. **Trending**: plays in the last 14 days, each worth e^(−age / 72 h); hides the viewer's "not interested" titles.
* Results are cached per viewer for 10 minutes and dropped when they play, rate, favourite or change My List.
* **Calendar**: when a show's TMDB metadata refreshes, its `next_episode_to_air`, status, `in_production` and `last_air_date` are
  stored; the daily **Refresh TV schedules** task keeps them current. `CalendarResponse.tmdbConfigured` is false without a TMDB key
  (recently added episodes still appear). `CalendarEntry.following` = the viewer watched the show or has it on My List.
* **Notifications**: when a scan adds episodes of a show you've watched (or have on My List), you get one notification per show
  ("3 new episodes of …"), pushed live as the `notification` WebSocket event.
* **Trailer previews**: `POST /playback/:trailerId` with `{ preview: true }` (trailer extras only) starts a muted-preview session that
  runs beside other playback on the device, isn't in history/stats, the admin dashboard, scrobbles or webhooks. Stop it with
  `DELETE /playback/sessions/:id`. Users can turn previews off with the `autoplayPreviews` preference.

## WebSocket
`POST /api/v1/auth/ws-ticket` (signed in with a session, not a media token) → `{ ticket }`, then `GET /api/v1/ws?ticket=` within
30 s; a ticket works once. Without a valid ticket the socket gets `{ type: 'error' }` and closes with code 4001. The server sends
`ServerEvent` JSON frames, the client may send `ClientEvent`.
SyncPlay (watch together): `syncplay.create` → server replies `syncplay.state` with a `code`; friends send `syncplay.join` with the room id or code; any member's `syncplay.command` is broadcast to everyone in the room.
Clock: `syncplay.ping { sentAt }` → `syncplay.pong { sentAt, serverAt }` (clients estimate the server offset from the shortest
round trips, `syncClock.ts`). Buffering: `syncplay.buffering { room, buffering }` marks the member; while anyone buffers during
playback the room has `waiting: true` and its clock is held (`positionMs` frozen), and it restarts for everyone when all are
ready or the buffering member leaves. Clients keep in step every 2 s: drift under 120 ms is left alone, up to 2.5 s is closed
with a playback rate within ±5 %, beyond that they seek.
Phone remote: `remote.key` (`up`/`down`/`left`/`right`/`ok`/`back`/`home`/`playPause`/`rewind`/`forward`/`info`/`text`/`backspace`/`submit`) is delivered only to a TV the sending device is QR-paired with. `remote.command` also reaches a paired TV of another user, limited to transport/track actions (`setAudioTrack`, `setSubtitleTrack` with `trackIndex`, `skipSegment`) and `playItem` for titles that user may watch. Paired phones receive `pair.targets` (with the TV's `remote.state`); TVs receive `pair.request` for another account's phone; both sides get `pair.updated`.

## Phone ↔ TV pairing, second screen, song ID
* `POST /pair/start` (TV) → `PairStartResponse` (6-char `code`, one-time QR `token`, `path` = `/pair?c=&t=`, ~5 min). Rate limited per device.
* `POST /pair/claim {code|token}` (phone) → `PairClaimResponse`: same user → `paired`; another user → `pending` + `requestId` (TV must be online). Wrong codes are rate limited per user and address.
* `GET /pair/requests` (TV: pending requests) · `POST /pair/requests/:id {accept}` (only the TV the request is for) · `GET /pair/requests/:id` (phone: status).
* `GET /pair/pairings` · `DELETE /pair/pairings/:id` (either side) · `GET /pair/targets` (TVs this device is paired with).
* `GET /pair/targets/:deviceId/now` → `SecondScreenInfo` (item, show, season episodes, next, trickplay via `/pair/targets/:deviceId/trickplay/:mediaId/:n.jpg`); `GET /pair/targets/:deviceId/browse?q=&parentId=`. Built as the TV's user; a guest never gets file details, progress or history.
* `POST /pair/targets/:deviceId/identify-song` · `POST /songid/items/:id {positionMs, audioIndex?, mediaId?}` (`mediaId`: the file that plays; 404 when it isn't one of the title's) · `POST /songid/clip` (multipart `file`, microphone recording) → `SongIdResponse`.

## Profiles, avatars & parental controls
* `PublicProfile.pinLength` / `User.pinLength` — PIN pads auto-submit at this length (fallback 4).
* `POST /auth/me/avatar` (multipart `file`) → `User` · `DELETE /auth/me/avatar` · admin: `POST|DELETE /users/:id/avatar`.
* `ServerSettings.blockUnratedForRestricted` hides unrated titles from users with a `maxContentRating`.
* `blockedTags`, `allowedTags` and `viewingSchedule` (`ViewingWindow[]`: `days` 0–6 with 0 = Sunday, `start`/`end` "HH:MM"
  in server time, end after start, "24:00" allowed) on `User`, `CreateUserRequest` / `UpdateUserRequest` (`POST /users`,
  `PATCH /users/:id`), `Profile` and `CreateProfileRequest`. At most 50 tags per list and 28 windows; `null` clears a list;
  400 for anything else. Tags match an item's genres or its parent's/grandparent's, ignoring ASCII case, everywhere the
  access rules apply (404 for a hidden item). Outside every window, starting playback (`POST /playback/:id`, Live TV,
  source streams, `/stream/direct`, HLS segments, Subsonic `stream`) answers 403 `outside_viewing_hours` ("Watching is not
  allowed at this time"), and the session reaper stops running sessions with that reason (`session.terminated`).
  Administrators are exempt; a profile also keeps to its owner's lists and schedule (`User` shows the effective tags).

## Account profiles ("Who's watching?")
A profile is a managed user owned by an account (`User.parentUserId` = the owner's id). It has no password or username sign-in:
a device signs in as the owner and switches. Profile users carry `ownerName`, `isKids`, `profileColor`, `avatarId`, `hideUnrated`;
owners carry `profileCount` (> 0 → show the picker after sign-in). A profile's effective limits never exceed the owner's
(library intersection, stricter rating, owner's stream limit shared by the account, never admin).

| Method | Path | Body | Returns |
|---|---|---|---|
| GET 🔓 | `/avatars` | | `BuiltinAvatar[]` |
| GET 🔓 | `/avatars/:id.svg` | | SVG image |
| GET 🔑 | `/auth/account/profiles` | | `AccountProfile[]` — owner first, `current` marks this session |
| POST 🔑 | `/auth/profiles/:id/switch` | `SwitchProfileRequest` `{ pin?, password? }` | `AuthResponse` for the target, on this device; the previous session on the device ends. 401 `pin_required` / `pin_invalid`, 429 `pin_locked` after 5 wrong PINs (15 min). Works from the owner's or any profile's session of the account; a profile with a PIN needs it. A kids profile switching to a grown-up profile without a PIN needs the account owner's password: 401 `password_required` / `password_invalid`, 429 `account_locked` after 5 wrong; 403 `pin_needed` when the owner has no password (SSO only) |
| GET 🔑 | `/profiles/settings` | | `ProfileSettings` |
| GET 👤 | `/profiles` | | `Profile[]` (the owner's) |
| POST 👤 | `/profiles` | `CreateProfileRequest` | `Profile` — 409 `profile_limit` over `maxPerAccount` |
| GET / PATCH / DELETE 👤 | `/profiles/:id` | `UpdateProfileRequest` | `Profile` (owner or admin) |
| POST / DELETE 👤 | `/profiles/:id/avatar` | multipart `file` | `Profile` |
| GET / POST 🛡️ | `/users/:id/profiles` | `CreateProfileRequest` | profiles of any account |

👤 = the account owner's own session (or an admin). Profile sessions get 403 `profile_session` on these, on `/auth/me/2fa/*`,
`/auth/api-keys*`, `/auth/link/approve`, and on `PATCH /auth/me` with `password`, `pin` or `displayName` (preferences,
`avatarId` and `profileColor` are allowed). `POST /auth/logout` from a profile signs the whole account out of that device.
`PATCH /auth/me` also takes `avatarId` / `profileColor` for anyone (the owner's picker tile).
* Request permissions: `requestPermissions: null` inherits the owner's (never `manageRequests`); owners can only lower
  levels, admins can set anything. Kids profiles start with none. `requestQuotas` (admin only): null = counts toward the
  owner's quota together with the owner and every other sharing profile.
* Kids: `maxContentRating` defaults to `ProfileSettings.kidsDefaultRating`, `hideUnrated` to `kidsHideUnrated`; Live TV
  only when `kidsLiveTv` is on (channels have no ratings). `kidsTheme` sets the profile's theme to the built-in `kids` theme.
* `ServerSettings.profiles: ProfileSettings` (`PUT /settings`) — `enabled`, `maxPerAccount` (incl. the owner, default 6),
  `kidsLiveTv`, `kidsDefaultRating`, `kidsHideUnrated`.
* Deleting an account deletes its profiles; disabling it or changing its password signs its profiles out too.
* Sessions, stats, activity and request lists name profiles "Owner › Profile".

## Extra item endpoints
* `GET /items?ancestorId=` — children *and* grandchildren (all tracks of an artist, all episodes of a show), grouped by parent when `sort=index`.
* `Item.lockedFields` on `GET /items/:id`.
* `GET /stream/download/:itemId?quality=original|1080p|720p|480p` — non-original returns a fragmented H.264/AAC MP4 (no Content-Length; `X-Kinora-Duration-Ms` header, also sent as `X-MediaMax-Duration-Ms`).
* `GET /dvr/defaults` → `DvrDefaults` (any signed-in user).
* `POST /items/:id/detect-intros` 🛡️ — re-run intro/credits detection now for an episode's season, a season or every season of a show → `{ ok, updated, item }`.

## Help Centre
* `GET /help` → `HelpIndex` (articles for the caller; admin articles only for admins) · `GET /help/search?q=` → `HelpSearchResponse` · `GET /help/:slug` → article · `GET /help/whats-new` → release notes (404 when none).
* `GET /admin/diagnostics.zip` 🛡️ — redacted diagnostics bundle (settings, logs, hardware report, counts). See [HELP.md](HELP.md).

## DLNA media server
When Settings → DLNA is on, the server announces itself over SSDP and serves UPnP descriptions and SOAP control on its HTTP port (no Vibe token; LAN clients only): `GET /dlna/description.xml`, `GET /dlna/ContentDirectory.xml`, `GET /dlna/ConnectionManager.xml`, `POST /dlna/control/ContentDirectory`, `POST /dlna/control/ConnectionManager`, `GET /dlna/stream/:file`, `GET /dlna/subtitle/:mediaId/:file`.

## Trickplay (seek-bar previews)
* `GET /items/:id/trickplay[?mediaId=]` → `TrickplayInfo` (404 until generated). Thumbnail *n* (time = n × intervalMs) is on sheet `floor(n / (columns×rows))` at column `n % columns`, row `floor(n / columns) % rows`.
* `GET /trickplay/:mediaId/:sheet.jpg?token=` — sprite sheet.
* Generated by the **Generate scrub previews** task when `ServerSettings.trickplay.enabled`.

## Statistics
* `GET /stats/me?year=2026` → `UserStats` (omit `year` for all time) — powers the "Wrapped" screen.
* `GET /stats/me/wrapped?year=2026|all` → `WrappedStory` (your own history only) — the animated Wrapped story.
* `GET /stats/users/:id?year=` 🛡️ → `UserStats` · `GET /stats/server?days=30` 🛡️ → `ServerStats`.

## Online subtitles (OpenSubtitles, Subs.ro, plugin providers)
* `mediaId` in search, download, delete and OCR is the file of the title they are about (left out: the main file; 404 when it isn't one of
  the title's). In a title's `subtitleStreams` a file next to the video or a download has a `key` that names it for good; its `index` changes
  with the next download or delete. The addresses of such subtitles end in `&v=<key>.<time of download>`, so an old one still finds its file.
* `GET /items/:id/subtitles/search?languages=ro,en&mediaId=` → `RemoteSubtitle[]` from every enabled provider, merged. Each result has
  `provider`/`providerName`, a release-match `score` (0-100; 100 = OpenSubtitles file-hash match, ~70-80 same group + source,
  30-40 same source) with `scoreReasons`, and `unavailableReason` when it can't be downloaded here (e.g. RAR without unrar/7z).
  Sorted by score, then provider priority, then downloads.
* `POST /items/:id/subtitles/download` `{ fileId, provider?, language, hearingImpaired?, forced?, release?, score?, mediaId? }` → `Item` with
  `addedSubtitle`, the `key` of the new one (`provider` defaults to `opensubtitles`). Archives are unpacked (season packs: the SxxEyy file), the text is converted to
  UTF-8 (Windows-1250 / ISO-8859-2 / ISO-8859-16 detected), Romanian ş/ţ become ș/ț, mojibake and advert cues are removed, and
  with `subtitles.sync` the file is re-timed with alass. Saved in the data folder or as a `Name.ro.srt` sidecar (`subtitles.saveMode`).
* `DELETE /items/:id/subtitles/:index?mediaId=` 🛡️ removes a downloaded subtitle (data folder 2000+, sidecars Vibe wrote 3000+).
* `GET /admin/subtitles/providers` 🛡️ → `SubtitleProviderInfo[]` (priority order) · `GET /admin/subtitles/tools?refresh=1` 🛡️ →
  `SubtitleToolsReport` (alass / unrar / 7z paths found on PATH).
* Configure `ServerSettings.openSubtitles` (API key, optional account) and `ServerSettings.subtitles` (provider order, Subs.ro key
  and base URL, automatic languages, `minScore` for the automatic task, `sync`, `saveMode`). Plugins add providers with
  `ctx.subtitles.registerProvider` (see PLUGINS.md).
* Subtitles from pictures (OCR): `GET /items/:id/subtitles/ocr?mediaId=` 🛡️ · `POST /admin/subtitles/ocr/queue { itemId, index?, mediaId? }` 🛡️.
* `POST /items/:id/subtitles/autosync` `{ mediaId, subtitleIndex, referenceIndex }` → `AutoSyncResponse` (`map`, `score`, `scoreBefore`):
  lines `subtitleIndex` up with a correctly timed text track of the same file (`referenceIndex`, any language) — constant delay,
  frame-rate drift (23.976/24/25/29.97/30) and per-cue-group drift (±3 s after a long gap). Nothing is saved: players apply `map`
  to the cue times in place (`t' = t·ratio + offsetMs`, then the last group with `fromMs ≤ t'` adds its `offsetMs`). A `score` below
  ~0.3 means no reliable match. Both tracks must be text (400 otherwise).

## Skip segments & parental guide
* Playback: `PlaybackInfo.markers` include crowdsourced segments (`source: 'introdb' | 'aniskip'`) for the types the file has no
  marker for, when the admin enabled `ServerSettings.skipSegments.introDb` / `.aniSkip` (both off by default). Lookups wait ≤1.2 s;
  answers are cached for a week (misses a day). IntroDB is keyed by the movie's / series' IMDb id (+ season / episode); AniSkip by a
  MyAnimeList id from the NFO (`<uniqueid type="mal">`, season-level, or show-level for season 1).
* `POST /items/:id/markers` 🛡️ `{ type: 'intro'|'recap'|'credits', startMs, endMs, upstream? }` → `SubmitMarkerResponse`: replaces that
  type's marker for everyone (`source: 'user'`); with `upstream` it is also sent to IntroDB using `skipSegments.introDbApiKey`
  (write-only). Lengths: intro 5–300 s, recap 5–480 s, credits 5–900 s.
* `GET /items/:id/parental-guide` → `ParentalGuide` (`contentRating`, `categories[]` of violence / nudity / profanity / alcohol /
  frightening with `none|mild|moderate|severe`). Severities come from `skipSegments.parentalGuideUrl` (a URL template with `{imdb}`
  answering like imdbapi.dev's `/titles/{id}/parentsGuide`); without it `categories` is empty.

## AI: language model, automatic subtitles, Ask, recaps
* `ServerSettings.ai` (`AiSettings`, via `GET`/`PUT /settings` 🛡️): `llm` (shared model; `apiKey` write-only, mirrored to
  `aiDj.llm` for older clients), `features` (`dj`, `ask`, `recaps`, `autoSubtitles`), `autoSubtitles`, `ask`, `recaps`.
* `GET /ai/features` → `{ ask, recaps, askUsesModel, recapsUseModel }` (what apps should show).
* `POST /ask` `AskRequest { q, filter?, remove?, limit? }` → `AskResponse { filter, chips, items, by, semantic, likeItem, tookMs }`.
  Send an earlier `filter` with chip keys in `remove` to drop parts without re-asking the model. 403 when Ask is switched off.
* `GET /items/:id/recap?force=1` → `RecapResponse` for an episode about to play (`available`, `reason`, `episodes`, `text`,
  `bullets`, `by`, `clip`). Only episodes this user watched before it are used.
* 🛡️ `GET /ai/status` → `AiStatus` · `POST /ai/test` · `GET /ai/subtitles` → `AutoSubtitleStatus` + `models` ·
  `POST /ai/subtitles/queue { itemId, language, mediaId? }` → `AutoSubtitleJob` · `POST /ai/subtitles/run` (ignores the night window) ·
  `POST /ai/subtitles/stop` · `DELETE /ai/subtitles/jobs/:id` · `POST /ai/subtitles/clear { status }` ·
  `POST /ai/whisper/download { what: 'binary' | 'model', model? }` · `POST /ai/embeddings/build`.
* Scheduled tasks: `auto-subtitles` (Generate missing subtitles, every 30 min while switched on, works only inside the
  window) and `ask-embeddings` (Build search embeddings).
* **Provider chains.** `ai.llmProviders: AiLlmProvider[]` and `ai.ttsProviders: AiTtsProvider[]` are ordered fallback
  chains used by every AI feature (the single `ai.llm` / `aiDj.tts` of older servers become one-item chains on first
  read; `ai.llm` keeps mirroring the first enabled Ollama/OpenAI-compatible provider, and an older client that edits
  it updates that provider). LLM `kind`: `openai` (any OpenAI-compatible API: Ollama `/v1`, LM Studio, llama.cpp,
  LocalAI, Groq, OpenRouter, Mistral, Cerebras, DeepSeek, OpenAI), `ollama` (native `/api/chat`), `anthropic`
  (Messages API, `x-api-key` + `anthropic-version`), `gemini` (`…/v1beta/models/<model>:generateContent`,
  `x-goog-api-key`). TTS `kind`: `piper` (local program, or a Piper HTTP server when `url` is set), `kokoro`, `openai`
  (`/audio/speech`), `elevenlabs`. Each provider has `enabled`, `paid`, `dailyCap` (calls per UTC day).
  Every call tries the enabled providers in order; a network error, timeout, 5xx, 429, 401/402/403 or unusable output
  cools the provider down (1 → 5 → 15 → 60 min; auth/quota errors start at 15 min; `Retry-After` is honoured) and the
  next one is tried; after the last the feature uses its built-in fallback (templates, rules, device voice, or no
  talk). Fallback is silent: nothing reaches listeners, it is logged and kept as health. Keys are write-only: GET
  returns `hasKey` and never `apiKey`; on PUT an omitted key (or `••••`) keeps the stored one, `""`/`null` removes it.
  `ai.llm.maxRequestsPerDay` still caps all model calls together.
* 🛡️ `GET /ai/health` → `AiHealthResponse { providers: AiProviderHealth[], events: AiFallbackEvent[] }` (newest first,
  200 max; in memory) · `POST /ai/providers/test { kind: 'llm'|'tts', providerId }` → `{ ok, ms, sample?, error? }`
  (one explicit call that ignores cooldown and caps; save first; the TTS `sample` is a voice clip URL).
* `ai.weatherLocation: { name, lat, lon } | null` (radio host weather; Open-Meteo, CC BY 4.0, non-commercial, cached
  30 min, coordinates rounded to 0.01°) and `ai.onlineFacts` (MusicBrainz + Wikidata artist facts, 1 request/s,
  User-Agent `Vibe/<version> ( https://github.com/Bucifer6/MediaMax )`, cached 30 days) are off by default: no outbound request is
  made unless set. `ai.djTrackCooldownDays` (default 7): Your DJ replays a track it chose only after this.

## Trakt
* `GET /trakt` → `TraktStatus` · `POST /trakt/connect` → `TraktDeviceCode` (show `userCode` + `verificationUrl`; poll `GET /trakt` until `connected`) · `PATCH /trakt` `{ scrobble }` · `DELETE /trakt`.
* Admin sets `ServerSettings.trakt.clientId/clientSecret` (create an app at trakt.tv/oauth/applications). Playback start/pause/stop and "mark watched" are scrobbled automatically.
* Two-way (opt-in, both off by default): `PATCH /trakt` also takes `{ pull, push }`; `POST /trakt/sync` → `TrackingSyncResult` pulls watched movies/episodes, resume points
  (`/sync/playback`), the watchlist (→ My List) and ratings now (also every 6 h, task `tracking-sync`). Imports only add — never
  un-watch, remove or overwrite the viewer's own rating — and are never pushed back. With `push` on, My List and rating changes are sent
  (`/sync/watchlist`, `/sync/watchlist/remove`, `/sync/ratings`, `/sync/ratings/remove`).
* `GET /items/:id/comments?sort=likes|newest` → `TraktComment[]` (movie, show or episode; needs only the app's client id; cached 6 h).

## SIMKL
* `GET /simkl` → `SimklStatus` · `POST /simkl/connect` → `SimklPin` (show `userCode` at `verificationUrl`; poll `GET /simkl`) ·
  `PATCH /simkl` `{ push?, pull? }` · `DELETE /simkl/connect` (cancel a pending PIN) · `POST /simkl/sync` → `TrackingSyncResult` · `DELETE /simkl`. Admin sets `ServerSettings.simkl.clientId`.
  Push: plays → `/sync/history`, My List additions → `/sync/add-to-list` (plantowatch). Pull: `/sync/all-items/{movies,shows,anime}`.

## Ratings, logos & posters
* `Item.ratings` may carry MDBList sources (`trakt`, `audience`, `letterboxd`, `mal` plus imdb / rottenTomatoes / metacritic / tmdb)
  when `ServerSettings.mdblist` has a key and `ratings` on (daily task `mdblist-ratings`, ≤900 titles/day, refreshed monthly).
* Home row type `mdblist` (`HomeRowConfig.mdblistList` = list URL, `user/slug` or numeric id): the list's titles in the viewer's libraries.
* `Item.companies` (`ItemCompany[]`: studios for movies, networks for shows, TMDB ids + logos) → link to `/discover?list=studio-<id>` / `network-<id>`.
* `Item.ratingPosterUrl` when `ServerSettings.ratingPosters.urlTemplate` is set (`{imdb}`, `{tmdb}`, `{type}`; write-only): a proxied
  `/api/v1/images/<id>`, so the poster service's key never reaches clients. `SystemInfo.ratingPosterScreens` says where to use it.
* `GET /items/:id/episode-ratings` (shows) → `EpisodeRatings`: IMDb per episode through OMDb when enabled (one cached request per
  season), else TMDB scores for the seasons in the library.

## Lyrics
* `GET /items/:id/lyrics` → `Lyrics`. 404 when none. Sources, first synced hit wins (a plain hit keeps looking for a synced one):
  1. edits saved in Vibe (`source: "user"`), 2. `Song.lrc` / `Song.LRC` / `Song.mp3.lrc`, then `Song.txt` (`"lrc"` / `"txt"`),
  3. embedded tags (`"embedded"`): ID3 SYLT (synced, word timing), ID3 USLT / `lyrics-<lang>`, Vorbis `LYRICS` / `UNSYNCEDLYRICS`, MP4 `©lyr`;
  plain text that is really LRC is parsed as synced, 4. LRCLIB when enabled (Server settings → Metadata; `"lrclib"`, cached).
  Lines carry `startMs`, optional `endMs` and `words: [{ startMs, text }]` (enhanced LRC `<mm:ss.xx>` / SYLT syllables).
  Also returned: `lrc` (the lyrics as LRC text), `meta`, `userOffsetMs` (the caller's saved offset for this track; add
  `UserPreferences.lyricsOffsetMs`; + = show lyrics earlier), `canEdit`, `editedAt`.
* `PUT /items/:id/lyrics` 🛡️ `SaveLyricsRequest { lrc? | lines?, writeSidecar? }` → `SaveLyricsResponse` (adds `wroteSidecar`, `sidecarError`).
  `writeSidecar` writes `Song.lrc` next to the audio file only when `ServerSettings.karaoke.writeLrcSidecars` is on and the folder is writable.
* `DELETE /items/:id/lyrics` 🛡️ forgets the edit (back to files / tags / LRCLIB).
* `PUT /items/:id/lyrics/offset` `{ offsetMs }` → `{ offsetMs }` — the caller's own timing offset for a track (−30000…30000; 0 removes it).

## Karaoke stems (AI vocal separation)
See [KARAOKE.md](KARAOKE.md). Requires `ServerSettings.karaoke.stemsEnabled`. Separation runs on the server (`StemsStatus.engine: 'server'`: `POST /items/:id/stems/prepare`, onnxruntime-node) or, where the server can't, in an administrator's browser (`engine: 'browser'`: the begin / part / finish upload below).

| Method | Path | Notes |
|---|---|---|
| GET | `/stems/status` | `StemsStatus` (model state, `engine` (`server` / `browser`), `native` (onnxruntime-node support, download, last backend, GPU problem, queue), onnxruntime-web availability, `canPrepare`) |
| POST | `/stems/model/download` 🛡️ | start the one-time model download (SHA-256 verified) |
| POST | `/stems/model/cancel` 🛡️ | cancel it |
| DELETE | `/stems/model` 🛡️ | delete the cached model |
| GET | `/stems/model` 🛡️ | the verified model bytes (fetched by the separation worker) |
| GET | `/stems/ort/:file` | onnxruntime-web runtime files (`ort*.mjs` / `ort*.wasm`), same origin, no auth |
| POST | `/stems/ort/download` | Admin: download the AI runtime now (otherwise it is fetched with the model on first use); progress in `StemsStatus.ortDownload` |
| GET | `/items/:id/stems` | `TrackStems` (`ready`, `preparing`, model, backend, frames…; `job` while a server separation is queued / running: state, phase, done / total, queue position; `error` when the last one failed) |
| POST | `/items/:id/stems/prepare` 🛡️ | separate on the server: queued (no-op when already queued / running) → `TrackStems` with `job`. The native runtime and the model are downloaded on first use. 400 when `engine` is `browser` |
| DELETE | `/items/:id/stems/prepare` 🛡️ | cancel that → `{ cancelled }` |
| GET | `/items/:id/stems/source` 🛡️ | the track decoded to 44.1 kHz stereo FLAC (input for the worker) |
| POST | `/items/:id/stems/begin` 🛡️ | `{ frames, sampleRate: 44100, model, backend }` → `{ token }` |
| PUT | `/items/:id/stems/part?token&stem&frame` 🛡️ | body: interleaved stereo s16le (`application/octet-stream`, ≤ 64 MB) for `stem` ∈ vocals, drums, bass, other |
| POST | `/items/:id/stems/finish?token` 🛡️ | encodes FLAC stems → `TrackStems` |
| DELETE | `/items/:id/stems` 🛡️ | remove a track's stems |
| GET | `/items/:id/stems/:stem` | one stem (FLAC, Range) |
| GET | `/items/:id/karaoke.mp3?vocals=0..100&inst=0..100` | server-side mix (vocals default 15 %, instruments 100 %; 5 % steps), cached and seekable (Range). `vocals=0` = instrumental, `inst=0` = vocals only |

## Metadata providers (🛡️)
Built-in providers, configured on Server settings → Metadata (see [METADATA.md](METADATA.md) for keys and costs).
Settings are stored separately from `ServerSettings` (settings key `metadata`).

| Method | Path | Body / Query | Returns |
|---|---|---|---|
| GET | `/admin/metadata` | | `MetadataSettingsResponse` `{ settings, providers, cache }` — keys/PINs are `"••••"` when set |
| PUT | `/admin/metadata` | `Partial<MetadataSettings>` | `MetadataSettingsResponse` (send `"••••"` to keep a stored key, `null` to remove it) |
| POST | `/admin/metadata/:provider/test` | `{ apiKey?, pin? }` (unsaved form values; `"••••"` = stored) | `MetadataTestResult` `{ ok, message, ms }` (always a live request) |
| DELETE | `/admin/metadata/cache?provider=` | | `{ ok: true }` |
| GET | `/items/:id/match?provider=&q=&year=` | | `MatchSearchResponse` `{ providers, provider, results: MatchCandidate[] }` |
| POST | `/items/:id/match` | `{ provider, id }` | `Item` |

`MetadataSettings`:
```jsonc
{
  "providers": {                       // BuiltinProviderId → config
    "tvdb":        { "enabled": true,  "apiKey": "••••", "pin": null },
    "fanart":      { "enabled": true,  "apiKey": "••••" },
    "audiodb":     { "enabled": false, "apiKey": null },
    "audnexus":    { "enabled": true,  "apiKey": null },
    "openlibrary": { "enabled": true,  "apiKey": null },
    "googlebooks": { "enabled": true,  "apiKey": null },   // key optional
    "lrclib":      { "enabled": true,  "apiKey": null },
    "omdb":        { "enabled": true,  "apiKey": "••••" },
    "musicbrainz": { "enabled": true,  "apiKey": null }
  },
  "order": ["tmdb", "tvdb", "musicbrainz", "audnexus", "omdb", "fanart", "audiodb", "googlebooks", "openlibrary", "lrclib"],
  "artwork": { "movie": "auto", "show": "fanart", "artist": "audiodb", "album": "auto", "audiobook": "audnexus" },
  "cacheTtlHours": 168
}
```
* Providers only fill **empty, unlocked** fields, in `order` (TMDB always runs first for movies/shows). Artwork: `auto` fills
  gaps; naming a provider lets it replace downloaded (remote) art for that type. Local and locked art is never replaced.
* Fix match: `provider` is one of the item type's searchable providers (`movie` → `tmdb`; `show` → `tmdb`, `tvdb`;
  `artist`/`album` → `musicbrainz`; `audiobook` → `audnexus` (query = ASIN), `googlebooks`, `openlibrary`). Applying drops the
  old match's ids and downloaded art and refreshes in replace mode (unlocked fields take the new match's values).
* New `Item` fields: `ratings?: { imdb?, rottenTomatoes?, metacritic?, tmdb? }` (imdb/tmdb 0–10, RT/MC 0–100);
  `episodeOrder?: 'aired' | 'dvd' | 'absolute'` (shows; set with `PATCH /items/:id` `{ episodeOrder }`, which re-matches
  the episodes); on `GET /items/:id`: `extraArt?: { clearArtUrl, discArtUrl, bannerUrl }`, `artistInfo?: { formedYear,
  country, mood, style }`, and Audnexus `chapters` for audiobooks without embedded chapters.
* "Refresh all metadata" (task `refresh-metadata`, or `POST /libraries/:id/scan { refreshMetadata: true }`) runs TMDB and
  every enabled provider for movies, shows, artists, albums and audiobooks, with progress.

## Single sign-on (OpenID Connect)
* `SystemInfo.oidc` is non-null when SSO is configured — show a button labelled `buttonLabel`.
* Open `GET /api/v1/auth/oidc/start?redirect=<url>&deviceId=&deviceName=&platform=` **in a browser**. After sign-in the
  browser is sent to `<redirect>#token=<token>` (or `#error=<message>`). `redirect` must be on the server's own origin /
  `publicUrl`, or use the `kinora://` scheme (the legacy `mediamax://` is accepted too) (native apps: open with an auth session and read the fragment).
* Configure `ServerSettings.oidc` (issuer, client id/secret, auto-create users, admin group, allowed group). Register
  `<publicUrl>/api/v1/auth/oidc/callback` as the redirect URI at your provider.

## Audiobooks
* Library type `audiobooks`: folders `Author/Book/parts…` or `Author/Book.m4b`. Items: `audiobook` (container, author in
  `parentTitle` and `people`, narrator as `people` role "Narrator") → `bookpart` (playable).
* `Item.chapters` (on `GET /items/:id`) lists embedded chapters. `GET /items/:bookId/next` resumes the right part.

## Podcasts
* `GET /podcasts` → `PodcastSubscription[]` · `POST /podcasts` `SubscribePodcastRequest` · `PATCH /podcasts/:id` `{ autoDownload }` ·
  `POST /podcasts/:id/refresh` · `DELETE /podcasts/:id` (subscriber or admin).
* `GET /podcasts/search?q=` → `PodcastSearchResult[]` (iTunes directory; a pasted URL is returned as-is).
* `POST /podcasts/import` `{ opml }` → `{ added, skipped, failed }`.
* Shows are `podcast` items with `podcastepisode` children in an automatic **Podcasts** library; play/resume/mark played
  like any item. `GET /items/:podcastId/next` = in-progress or newest unplayed episode. Feeds refresh hourly.

## Last.fm
* `GET /lastfm` → `LastfmStatus` (also completes a pending connection) · `POST /lastfm/connect` → `LastfmAuthStart` (open
  `authUrl`, then poll `GET /lastfm`) · `PATCH /lastfm` `{ scrobble }` · `DELETE /lastfm`.
* Admin sets `ServerSettings.lastfm.apiKey/sharedSecret` (create an API account at last.fm/api/account/create).
  "Now playing" is sent on start; tracks are scrobbled after half their length or 4 minutes.

## ListenBrainz
* `GET /listenbrainz` → `ListenBrainzStatus` (token always `"••••"`, `pending` = queued listens) · `PUT /listenbrainz`
  `ListenBrainzUpdate` `{ token?, serverUrl?, scrobble?, feedback? }` (validates the token with `/1/validate-token`; a
  non-admin's `serverUrl` must be a public address) · `DELETE /listenbrainz` (also drops queued listens) ·
  `POST /listenbrainz/flush` (send queued listens now).
* `GET /listenbrainz/recommendations?refresh=1` → `LbRecommendations` (generated playlists + CF recommendations, each track
  with `item` when in the library, `match: 'mbid' | 'fuzzy' | null`; cached 1 h) ·
  `POST /listenbrainz/recommendations/:listId/playlist` → `{ id, count }` (saves the in-library tracks as a playlist).

## Music: discography, related artists, identify by sound
* `GET /music/artists/:id/discography` → `DiscographyResponse`: library albums in release-type `sections`, `appearsOn`
  (tracks of other album artists crediting this artist), `missing` (MusicBrainz release groups not in the library, filtered
  by the admin's `missingHide`; each with `releaseGroupMbid` — request with `POST /requests { mediaType: 'album',
  externalId: <releaseGroupMbid> }`), `canRequest`.
* `GET /music/artists/:id/related` → `RelatedArtistsResponse` (`members`, `memberOf`, `collaborations`, `related` from
  MusicBrainz artist-rels; `similar` from ListenBrainz labs; `itemId` when the artist is in the library).
* 🛡️ `GET /items/:id/identify` → `IdentifyResponse` (stored AcoustID candidates; `available`/`reason`) ·
  `POST /items/:id/identify` (fingerprint + AcoustID lookup now) · `POST /items/:id/identify/apply` `{ candidate }` → `Item`.
* 🛡️ `GET /admin/music` → `MusicSettingsResponse` (`settings`, `fingerprinter`, `untagged` count) · `PUT /admin/music`
  `Partial<MusicSettings>` (`acoustid.apiKey` is write-only; `"••••"` keeps it) · `POST /admin/music/identify-untagged`
  (runs the `identify-untagged` task).
* Items: albums and tracks carry `music` (`MusicInfo`: `releaseTypes`, `releaseStatus`, `originalYear`, `label`,
  `catalogNumber`, `barcode`, `compilation`, `discTitles`; tracks: `displayArtist`, `credits` [`ArtistCredit`: name,
  artistId, mbid, joinPhrase] on `GET /items/:id`, album children and search) and MusicBrainz ids in `externalIds`
  (`musicbrainzArtist`, `musicbrainzRelease`, `musicbrainzReleaseGroup`, `musicbrainzRecording`, `musicbrainzReleaseTrack`,
  `musicbrainzWork`, `acoustid`). Search also matches tracks by featured artists.


## Requests (Discover)
* `GET /discover?q=&type=movie|show|all&page=` → `DiscoverResponse` (TMDB; trending when `q` is empty; shows availability and request state).
* `GET /discover/arr?kind=music|books&q=` → `DiscoverResponse` — searches Lidarr (`/api/v1/artist/lookup` + `/api/v1/album/lookup`)
  or Readarr (`/api/v1/book/lookup`); no TMDB key needed. Results have `mediaType` `artist`, `album` or `book` and an `externalId`
  (MusicBrainz artist/album id, Readarr foreign book id).
* `GET /requests/options` → `RequestOptions` (`music`/`books` when a Lidarr/Readarr exists, `can4k.movie/show` for this user, `tmdb`).
* `GET /requests?status=&mine=true` → `MediaRequest[]` (non-admins see their own). While a request is in an *arr queue,
  `download` is `{ progress, status, timeLeft, instance }` (matched by TMDB/TVDB/MusicBrainz/foreign book id).
* `POST /requests` `CreateMediaRequest`:
  `{ mediaType: 'movie'|'show'|'artist'|'album'|'book', tmdbId | externalId, title?, seasonMode?: 'all'|'first'|'latest'|'specific', seasons?, monitor?: 'all'|'future', also4k?, note? }`.
  `also4k` needs a 4K Radarr/Sonarr and an admin or a user with `allowRequest4k`. Weekly limits and auto-approve apply to every kind.
* `POST /requests/:id/approve` 🧑‍⚖️ (optional `EditMediaRequest` body, applied first) · `POST /requests/:id/decline` 🧑‍⚖️ `{ reason }` (`note` still accepted) ·
  `POST /requests/:id/retry` 🧑‍⚖️ · `DELETE /requests/:id?removeFromArr=true` (own pending, or manager; `removeFromArr` deletes the movie/series from
  every Radarr/Sonarr, files kept) → `{ ok, removedFrom }`. 🧑‍⚖️ = admin or a user with `requestPermissions.manageRequests`.
  Approval sends the title to the first enabled non-4K instance of its kind (and the 4K instance when `also4k`); the request
  becomes `processing`, or `failed` with `error` when every instance refused.
* `POST /requests/arr/test` 🛡️ `{ url, apiKey, kind? }` → `ArrOptions` (legacy; use `POST /arr/test`).

### Permissions, quotas, approval workflow (Overseerr parity)
* `User.requestPermissions: RequestPermissions` — `movie|show|movie4k|show4k|music|book: 'none'|'request'|'auto'`, `manageRequests`,
  `reportIssues`, `watchlistAutoRequest`. `User.requestQuotas: RequestQuotas | null` (null = server default). Both are accepted by
  `POST /users`, `PATCH /users/:id` and `PATCH /users/bulk` 🛡️ `BulkUpdateUsersRequest` (`{ userIds, requestPermissions?, requestQuotas?, allow*? }`).
  `allowRequest4k` is kept (derived) and old clients toggling it update the 4K permissions. Requests a user may not make → **403**
  (`code: request_permission`, or `blacklisted`); over quota → **429** (`code: request_limit`).
* `ServerSettings.requests` adds `defaultPermissions`, `defaultQuotas`, `quotaExemptManagers` (default true), `quotaExemptAutoApprove`,
  `autoApproveMinRating` (0 = off) and `hideAvailable`. `autoApproveUserIds`/`weeklyLimit` are deprecated fallbacks.
* `GET /requests/options` adds `permissions`, `quotas` (`Record<kind, RequestQuotaStatus>`: `limit, days, used, remaining, resetsAt, exempt`),
  `canManage`, `hideAvailable`. `GET /requests/quota` → the quotas alone.
* `GET /requests?status=&mediaType=&userId=&sort=requested|updated|title|status&order=asc|desc&mine=true` — managers see everyone's.
  `MediaRequest` adds `arr` (overrides, managers only), `quotaUnits`, `commentCount`, `declineReason`.
* `GET /requests/:id` · `PATCH /requests/:id` 🧑‍⚖️ `EditMediaRequest` `{ seasonMode?, seasons?, also4k?, arr?: { instanceId, instance4kId, qualityProfileId, rootFolderPath, languageProfileId, tags } }`
  (pending/failed/declined only) · `GET /requests/:id/arr-options` 🧑‍⚖️ → `RequestArrChoices` (instances with defaults and their profiles/folders/tags).
* `POST /requests/bulk` 🧑‍⚖️ `{ ids, action: 'approve'|'decline'|'retry'|'delete', note?, removeFromArr? }` → `{ ok: string[], failed: { id, error }[] }`.
* `GET /requests/:id/activity` → `RequestActivity[]` (timeline: created, approved, processing, failed, available, declined, edited, retried, comment) ·
  `POST /requests/:id/comments` `{ body }` (requester or manager).
* `GET /requests/tv/:tmdbId` → `RequestTvInfo` — seasons with `episodeCount`, `libraryEpisodes`, `status: available|partial|requested|pending|missing`.
  `POST /requests` for a show only requests seasons that are neither in the library nor already requested (409 when none are left).
* Blacklist 🧑‍⚖️: `GET /requests/blacklist` · `POST /requests/blacklist` `{ mediaType, externalId, title?, reason? }` · `DELETE /requests/blacklist/:type/:id`.

### Discover extras
* `GET /discover?…&hideAvailable=true` · `GET /discover/sliders?hideAvailable=` → `DiscoverSlider[]` (watchlist, recently-added, recently-requested, trending,
  popular/upcoming/top movies & shows) · `GET /discover/list/:key?page=` (`trending`, `popular-movies`, `popular-shows`, `upcoming-movies`, `upcoming-shows`,
  `top-movies`, `top-shows`, `movie-genre-<id>`, `show-genre-<id>`, `studio-<id>`, `network-<id>`) → `DiscoverResponse & { title }` ·
  `GET /discover/genres` · `GET /discover/people?q=` · `GET /discover/person/:id` → `DiscoverPerson` (cast/crew as Discover cards).
  `DiscoverResult` adds `blacklisted` (managers only see these), `onWatchlist`, `partiallyAvailable`.
* Watchlist: `GET /discover/watchlist` → `DiscoverWatchlistEntry[]` · `POST /discover/watchlist` `{ mediaType, tmdbId }` (auto-requests with the
  `watchlistAutoRequest` permission; the failure reason is kept in `autoRequestError`) · `DELETE /discover/watchlist/:type/:tmdbId`.

### Issues
* `GET /issues?status=open|resolved&kind=&mine=true` (managers: all; others: own) · `GET /issues/count` → `{ open }` · `GET /issues/:id` (with `comments`).
* `POST /issues` `{ itemId, kind: 'video'|'audio'|'subtitle'|'other', message, season?, episode? }` (needs `reportIssues`; episodes are filed against
  their show with season/episode set) · `POST /issues/:id/comments` `{ body }` · `POST /issues/:id/resolve` · `POST /issues/:id/reopen` ·
  `DELETE /issues/:id` (manager, or the reporter while there are no comments).

### Notifications for requests & issues
* In-app notifications (`AppNotification.kind` `request` | `issue`, with `link`) go to managers (new request, failed, new issue) and to the
  requester/reporter (approved, declined with reason, available, replies, resolved).
* `ServerSettings.notificationAgents: NotificationAgent[]` — `{ id, kind: discord|slack|telegram|ntfy|gotify|pushover|email|webhook, name, enabled,
  events: NotifyEvent[], config }`; secret config fields read back as `••••` (saving the mask keeps them). `GET /notify/agents/kinds` 🛡️ lists the fields;
  `POST /notify/agents/test` 🛡️ (a saved agent by id, or a draft) → `{ ok, message }`.
* Webhook events `request.approved`, `request.declined`, `request.failed`, `issue.created`, `issue.resolved` join `request.created` / `request.available`.
* `ServerSettings.requests`: `enabled`, `autoApproveUserIds`, `weeklyLimit`. Download managers live in `ServerSettings.arr`
  (below); the old `requests.radarr` / `requests.sonarr` are migrated once and still read as a fallback.
  Webhooks: `request.created`, `request.available`.

## *arr suite: Radarr, Sonarr, Lidarr, Readarr, Bazarr
`ServerSettings.arr: ArrInstance[]` — `{ id, kind: 'radarr'|'sonarr'|'lidarr'|'readarr'|'bazarr', name, url, apiKey, enabled, is4k?,
qualityProfileId?, rootFolderPath?, languageProfileId? (Sonarr v3), metadataProfileId? (Lidarr/Readarr), tags?, seasonFolders?, monitor?,
searchOnAdd?, pathMappings?: { remotePath, localPath }[] }`. Saved with `PUT /settings`. **API keys are write-only**: reads return
`"••••"` when a key is set, and saving `"••••"` keeps the stored key. Instance URLs may be LAN/private addresses.
API prefixes: Radarr/Sonarr `/api/v3`, Lidarr/Readarr `/api/v1`, Bazarr `/api` (header `X-Api-Key`).
Redirects are followed within the same origin and from http to https of the same host name only. An address that leads to another
host is a 502 `arr_redirected` that names the host; the API key is not sent there.

All 🛡️:
* `POST /arr/test` `ArrTestRequest { id?, kind, url, apiKey }` → `ArrOptions` (`ok`, `message`, `version`, `qualityProfiles`,
  `rootFolders`, `tags`, `metadataProfiles`, `languageProfiles`). Pass the instance `id` with `apiKey: "••••"` to test with the saved key.
* `GET /arr/queue` → `ArrListResponse<ArrQueueItem>` (cached 10 s) · `GET /arr/calendar?days=14` → `ArrListResponse<ArrCalendarEntry>` (30 s) ·
  `GET /arr/wanted` → `ArrListResponse<ArrWantedEntry>` (top 50 missing per instance, 30 s) ·
  `GET /arr/health` → `ArrHealthResponse` (health checks + disk space, Bazarr included, 30 s).
  Each response holds one `section` per enabled instance: `{ instance, ok, error, items }`. An unreachable instance is
  `ok: false` with an `error`; the others are unaffected.
* `POST /arr/:instanceId/search` `ArrSearchRequest { ids, command?, seasonNumber? }` → `{ ok, command, commandId }`. Default command
  per kind: `MoviesSearch`, `EpisodeSearch`, `AlbumSearch`, `BookSearch`; also `SeriesSearch`, `SeasonSearch`, `ArtistSearch`, `AuthorSearch`.
* `GET /arr/item/:itemId` → `ArrItemInfo { matches: ArrItemMatch[], bazarr }` — the movie/show/artist in each instance
  (TMDB id → Radarr, TVDB id → Sonarr, name → Lidarr) with `webUrl` ("Open in …") and `searchCommand` ("Search for upgrade").
* `POST /arr/item/:itemId/subtitles` → `{ ok, message }` — asks Bazarr to search missing subtitles for a movie (via its Radarr id)
  or a show (via its Sonarr id; episodes and seasons use their show).
* `GET /arr/webhook` → `ArrWebhookInfo { path, url, token }` · `POST /arr/webhook/regenerate` → new `ArrWebhookInfo`.

### *arr webhooks
`POST /arr/webhook/:token` 🔓 — the token is a random secret (stored in the settings table, compared in constant time; a wrong
token is a 401 and an `AUTH_FAIL reason=arr_webhook` security event). Set it up in each app:

1. **Settings → Connect → + → Webhook**. Name "Vibe", URL = `GET /arr/webhook`'s `url` (or your server address + `path`),
   method POST, no username/password.
2. Triggers — Radarr: On File Import, On File Upgrade, On Rename, On Movie Delete, On Movie File Delete (On Grab optional).
   Sonarr: On File Import, On File Upgrade, On Import Complete, On Rename, On Series Delete, On Episode File Delete.
   Lidarr: On Release Import, On Upgrade, On Rename, On Track Retag, On Artist Delete, On Album Delete.
   Readarr: On Release Import, On Upgrade, On Rename, On Book Retag, On Author Delete, On Book Delete, On Book File Delete.
3. **Test** (logged under Activity as "webhook test received"), then **Save**.

Handling, by `eventType`:
* `Download` (import/upgrade), `Rename`, `Retag`, `ImportComplete`, `MovieDelete`, `MovieFileDelete`, `SeriesDelete`,
  `EpisodeFileDelete`, `ArtistDelete`, `AlbumDelete`, `TrackFileDelete`, `AuthorDelete`, `BookDelete`, `BookFileDelete` →
  the affected folders are taken from `movie.folderPath`, `series.path`, `artist.path`, `author.path`/`book.path` and the
  folders of any listed files (`movieFile.path`, or `relativePath` joined to the title folder; `episodeFile`, `trackFiles`,
  `bookFiles`). Each path is mapped through the sending instance's `pathMappings` (longest `remotePath` prefix wins;
  Windows paths compare case-insensitively), and the library whose folder contains it is rescanned. Events for the same
  library within ~10 s collapse into one scan; afterwards the request availability check runs, so requests flip to
  `available` straight away. If no library contains the path, a warning is logged suggesting a path mapping.
* `Test` → logged. `Grab` → logged, queue cache refreshed. `Health`, `HealthRestored`, `ApplicationUpdate`,
  `ManualInteractionRequired` → logged, health cache refreshed. Anything else is ignored with `200`.
* The sending instance is recognised by `instanceName` / `applicationUrl`; otherwise all instances of that kind's mappings are tried.
* Response: `{ ok, event, kind, libraries, paths }`.

## Smart collections & playlists
* `POST /smart/preview` `{ filter, limit }` → `Paged<Item>` · `POST /smart` `CreateSmartListRequest` → `Item` ·
  `PUT /smart/:id` `{ title?, overview?, filter? }`. Smart collections are admin-only; smart playlists belong to their creator.
* Children (`GET /items/:id/children`) are computed live for the viewer. `Item.smart` holds the `SmartFilter`.
* Rule fields: genre, studio, person, year, rating, durationMin, addedDays (lte = within N days, gte = older),
  contentRating, played, favorite, inProgress, library, type, title, resolution (4K/1080p/720p/480p/SD).

## Plugins
See [PLUGINS.md](PLUGINS.md). Management (🛡️): `GET /admin/plugins` → `PluginInfo[]` · `GET /admin/plugins/catalog?refresh=true` →
`PluginCatalogEntry[]` · `POST /admin/plugins/install` `{ id, version? }` · `POST /admin/plugins/upload` (multipart `file`, .tar.gz) ·
`POST /admin/plugins/:id/enable|disable` · `PUT /admin/plugins/:id/settings` `{ key: value }` · `DELETE /admin/plugins/:id`.
Repositories: `ServerSettings.plugins.repositories`. Plugin routes: `/api/v1/plugins/<id>/<path>`; admin pages:
`PluginInfo.adminPageUrl` (render in a sandboxed iframe).

## Security & sharing
* **API keys** (for Home Assistant, scripts): `GET/POST /auth/api-keys` (`{ name }` → `CreatedApiKey`, key shown once) ·
  `DELETE /auth/api-keys/:id`. Send `X-Api-Key: mmk_…` (or `?api_key=`); the key acts as its owner.
* **Two-factor (TOTP)**: `POST /auth/me/2fa/setup` → `TotpSetup` · `POST /auth/me/2fa/enable` `{ code, currentPassword }` → `TotpEnabled`
  (recovery codes; an account with a password gets 403 `current_password_required` without it, one without a password
  403 `fresh_sign_in_required` unless it signed in on that device in the last 10 minutes) ·
  `POST /auth/me/2fa/disable` `{ code }` · admin reset `DELETE /users/:id/2fa`. Sign-in returns 401 `totp_required` until
  `LoginRequest.totpCode` / `PinLoginRequest.totpCode` is sent (a PIN never replaces the second factor).
* **Invites**: `GET/POST /invites` 🛡️ (`CreateInviteRequest` → `Invite` with `url`) · `DELETE /invites/:code` 🛡️ ·
  `GET /invites/:code/preview` 🔓 → `InvitePreview` · `POST /invites/:code/accept` 🔓 `AcceptInviteRequest` → `AuthResponse`.
  New users get the invite's `template` (libraries, rating limit, permissions, `maxStreams`, `allowRemote`).
* **Per-user limits**: `User.maxStreams` (429 `stream_limit` when exceeded) and `User.allowRemote` (403 `remote_not_allowed` off-LAN).

## Backups, remote access, metrics (🛡️)
* `GET/POST /admin/backups` → `BackupInfo[]` / new backup · `GET /admin/backups/:id/download` · `DELETE /admin/backups/:id` ·
  `POST /admin/backups/:id/restore` or `POST /admin/backups/restore-upload` (multipart) → `{ restartRequired: true }`;
  the restore is applied on the next start (a `pre-restore` backup is taken first). `POST /admin/restart` exits so Docker/systemd restarts it.
* `GET /admin/updates` → `UpdateStatus` (current and latest version, release notes, install kind, whether Update now works here,
  manual steps otherwise). `POST /admin/updates/check` asks GitHub now. `POST /admin/updates/install` (Windows setup installs only)
  downloads the release's setup program, verifies it against `SHA256SUMS.txt` and runs it; `409` elsewhere. Admin sockets get
  `update.status` events with download progress. Releases come from `VIBE_UPDATE_REPO` (default `Bucifer6/MediaMax`).
  Scheduled backups: `ServerSettings.backups`.
* `GET /admin/remote-access` → `RemoteAccessStatus` · `POST /admin/remote-access/refresh`. UPnP port mapping: `ServerSettings.remoteAccess`
  (needs host networking in Docker).
* `GET /metrics` — Prometheus text format (admin token or API key).

## Audiobooks extras
* Bookmarks: `GET/POST /items/:id/bookmarks` (`{ positionMs, note? }` → `Bookmark`) · `DELETE /items/:id/bookmarks/:bookmarkId`.
* Series: `Item.series = { name, index }` (from `series`/`mvnm` tags or `Author/Series/01 - Book` folders); `GET /items?series=<name>`.

## Subsonic / OpenSubsonic
`/rest/<method>.view` (GET or form POST, `f=json` or XML). Auth: `u` + `p` (plain or `enc:<hex>`) or OpenSubsonic `apiKey`
(a Vibe API key). Salted-token auth (`t`/`s`) returns error 41 (passwords are never stored in plaintext). Implemented:
ping, getLicense, getOpenSubsonicExtensions, getUser, getMusicFolders, getGenres, getIndexes, getArtists, getArtist, getAlbum,
getSong, getMusicDirectory, getAlbumList2, getRandomSongs, getSongsByGenre, search3, getStarred2, star, unstar, scrobble,
getPlaylists, getPlaylist, createPlaylist, updatePlaylist, deletePlaylist, getLyrics, getLyricsBySongId, getNowPlaying,
getScanStatus, stream (raw or `format=mp3|opus&maxBitRate=`), download, getCoverArt.
Conversions run 3 at a time per account and 12 in all; past that, and for accounts that may not transcode, `stream`
sends the original file (`format` and `maxBitRate` are preferences in the Subsonic API).
OpenSubsonic fields: songs carry `musicBrainzId` (recording), `artists` / `albumArtists` (credited artists, `id` when in the
library), `displayArtist` (as tagged); albums `musicBrainzId` (release), `releaseTypes`, `originalReleaseDate`, `recordLabels`,
`isCompilation`, `discTitles`, `artists`; artists `musicBrainzId`. `scrobble` (with `time`) feeds Last.fm and ListenBrainz.

## Remote control ("Play on…")
* `GET /remote/targets` → `RemoteTarget[]` — your other online devices and what they're playing.
* Players send `{ type: 'remote.state', state: RemotePlayerState | null }` over the WebSocket on change and every ~10 s (`mediaId`: the file its
  `audioIndex` and `subtitleIndex` belong to; left out: the main one).
* Controllers send `{ type: 'remote.command', targetDeviceId, action, itemId?, channelId?, positionMs?, volume? }`; the target device
  receives `remote.command` (with `fromDeviceName`) and applies it. Everyone gets `remote.targets` pushes when devices come and go.
  Only the same user's devices can be controlled.

## Play to devices (DLNA / UPnP renderers, Sonos, Kodi)
The server discovers renderers on the LAN (SSDP `MediaRenderer:1` / Sonos `ZonePlayer:1`, mDNS `_xbmc-jsonrpc-h._tcp`), controls them
(AVTransport / RenderingControl SOAP, Kodi JSON-RPC) and tracks the playback as a normal session (watch progress, scrobbling,
dashboard, stream limits). Types: `Renderer`, `RendererState`, `RendererPlayRequest`, `RendererCommandRequest`, `RendererSettings`.
* 🔑 `GET /renderers` → `Renderer[]` (cached; a stale cache starts a background search). Empty when the feature is off.
* 🔑 `POST /renderers/discover` → `Renderer[]` — search now (SSDP + mDNS, ~3 s; at most every 10 s).
* 🔑 `POST /renderers/:id/play` `RendererPlayRequest` → `RendererState` — `{ itemId, startMs?, mediaId?, audioStreamIndex?, subtitleStreamIndex?, tracksFrom?, queueItemIds? }`
  (`tracksFrom`: the file the track numbers were read from; the like tracks are found when another file plays).
  An album / playlist / season id plays its children. `startMs` defaults to the resume point. 409 `renderer_busy` when the device is
  playing for another user; 403 when a transcode is needed and the user may not transcode; 400 for video on an audio-only device.
* 🔑 `POST /renderers/:id/{pause|resume|stop|next|previous}`, `POST /renderers/:id/seek` `{ positionMs }`,
  `POST /renderers/:id/volume` `{ volume?: 0–100, muted? }` → `RendererState`. Only the user who started playback (or an admin).
* 🔑 `GET /renderers/:id/state` → `RendererState` (poll ~1.5 s while playing). `GET /renderers/:id/icon` proxies the device icon.
* 🛡️ `GET /admin/renderers` → `RendererAdminView`; `PUT /admin/renderers/settings` `Partial<RendererSettings>`;
  `POST /admin/renderers/manual` `ManualRendererRequest` (`{ kind: 'kodi', host, port?, username?, password? }` or
  `{ kind: 'dlna', descriptionUrl }`, private addresses only unless `allowPublicHosts`); `DELETE /admin/renderers/manual/:id`.
* 🔓 `GET /renderers/stream/:key/:token.:ext` — what devices fetch. The token is an HMAC-signed claim (one media file, format,
  start offset, expiry); it is refused from non-LAN addresses and stops working when the playback ends. `.srt` tokens serve
  subtitles (also announced via DIDL `sec:CaptionInfoEx` and the `CaptionInfo.sec` header for Samsung / LG).

## Editions & extras
* `MediaSource.edition` — e.g. "Director's Cut" (from `{edition-…}` or `Movie (2010) - Director's Cut.mkv`); several editions are
  several `media` entries on one movie.
* `GET /items/:id/extras` → `Item[]` (type `video`, `extraType` trailer/featurette/behindthescenes/deleted/interview/scene/short/other),
  from Plex/Jellyfin-style folders (`Trailers/`, `Featurettes/`, `Behind The Scenes/`, `Extras/`…) or `-trailer`-style suffixes.
  Extras never appear in library lists or search.

## DVR priorities, rule filters and tuner conflicts

Recordings and rules carry a `priority` (0–100, higher wins). Manual recordings default to 90 and rules to 50 (0–99), so `PATCH /dvr/recordings/:id {"priority":100}` always makes a recording win. "Make top priority" in the apps does this.

Rules (`POST /dvr/rules`) accept these optional fields:

| Field | Meaning |
|---|---|
| `daysOfWeek` | `[0..6]` (0 = Sunday); only match programmes starting on these days |
| `timeFrom` / `timeTo` | `"HH:MM"` 24-hour window (server local time); may wrap past midnight, e.g. `22:00`–`02:00` |
| `skipRepeats` | default `true`; skip episodes already recorded (by episode number, else title + subtitle) |
| `priority` | rule priority, passed on to the recordings it schedules |

Every change to the schedule (create, cancel, rule delete, rule run) re-checks each live source's `maxConnections`. Recordings are given slots in order: recordings already in progress first, then by priority, then oldest first. A recording that cannot get a slot has `conflict: true`, and a `recording.updated` event is sent. If it is still in conflict at start time, it fails with a clear error. Cancelling another recording frees its slot straight away.

## TV guide (EPG) providers

Guides are their own entity, `EpgSource` (all endpoints 🛡️ admin). Kinds: `xmltv` (URL or local file, gzip and xz detected from the file's magic bytes; the iptv-org / epg.pw presets are `xmltv` with `config.preset`), `schedulesdirect`, `hdhomerun`, and `provider` (a live source's own guide, created automatically). See [EPG.md](EPG.md) for setup.

| Method | Path | Body / query | Returns |
|---|---|---|---|
| GET | `/livetv/epg-sources` | | `EpgSource[]` (highest priority first, with `report`) |
| POST | `/livetv/epg-sources` | `CreateEpgSourceRequest` | `EpgSource` (refresh kicked off; Schedules Direct logins are checked first, 400 on bad credentials) |
| GET | `/livetv/epg-sources/:id` | | `EpgSource` |
| PATCH / PUT | `/livetv/epg-sources/:id` | `UpdateEpgSourceRequest` | `EpgSource` |
| DELETE | `/livetv/epg-sources/:id` | | `{ ok: true }` (guide data removed; channels fall back to other guides) |
| POST | `/livetv/epg-sources/:id/refresh` | | `{ ok: true }`; 429 for Schedules Direct within 15 min of the last refresh |
| GET | `/livetv/epg-sources/:id/sd/status` | | `SdStatus` (account expiry, lineups, system status) |
| GET | `/livetv/epg-sources/:id/sd/headends?country=USA&postalcode=10001` | | `SdHeadend[]` |
| PUT / DELETE | `/livetv/epg-sources/:id/sd/lineups/:lineup` | | `{ status: SdStatus, changesRemaining }` |
| GET | `/livetv/epg-presets` | | `EpgPreset[]` (built-in iptv-org / epg.pw guides by country) |
| GET | `/livetv/epg-channels?q=&epgSourceId=&limit=` | | `EpgGuideChannel[]` across all guides, ranked by name similarity |
| GET | `/livetv/epg-preview?epgSourceId=&epgChannelId=&offsetHours=` | | `{ now, next, upcoming: Program[] }` |
| GET | `/livetv/matching?filter=all\|matched\|unmatched\|low\|missing&sourceId=&search=&offset=&limit=` | | `MatchingResponse` (`items`, `counts`, `thresholds`) |
| PUT | `/livetv/channels/:id/match` | `{ epgSourceId, epgChannelId }` or `{ none: true }` or `{ epgChannelId: null }` (back to automatic), plus `offsetHours` | `ChannelMatch` |
| POST | `/livetv/matching/accept-all` | `{ sourceId?, minConfidence? }` | `{ accepted }` |
| POST | `/livetv/matching/rematch` | | `{ ok: true }` |

`GET /livetv/channels?guideStatus=true` (admins) adds `hasGuide` to each channel. `Channel` also carries `epgSourceId`, `guideStatus` and `epgOffsetHours`.

**Credentials are write-only.** A Schedules Direct `config.password` is accepted on create/update, stored only as the SHA1 hex digest SD's `/token` call expects, and never returned. Responses only say `config.hasPassword`. Provider-guide URLs (which contain Xtream credentials) are returned redacted.

**Priority merging.** A higher `priority` wins per channel and lower guides fill gaps: for each channel, the highest-priority guide with an automatic match that has programmes is used. A manual match always wins. Each guide's data is staged and swapped in only after the guide loads, so a broken guide keeps its previous programmes and never empties the EPG. Defaults: global guides 50, URLs from a live source's `epgUrl` 100, 99… (in field order), the provider's own guide 0.

**`epgUrl` compatibility.** A live source's `epgUrl` field still works: each URL becomes an `xmltv` guide with `managedBy: "epgUrl"` and `ownerSourceId` set, applying only to that source. Existing fields are migrated on startup. These guides, and the `provider` guide, can only change `priority` and `enabled`; edit the URLs on the live source. They refresh with their live source. Other guides refresh on their own `refreshIntervalHours` from the "Refresh Live TV & IPTV" scheduled task (Schedules Direct: at least 12 h).

**Matching.** Channel names are normalised: country prefixes (`UK:`, `|US|`, `[DE]`), quality tags (HD/FHD/UHD/4K/HEVC…), `+1`, punctuation, number words, and camelCase guide ids (`BBCOne.uk@HD`). Candidates are then tried in order: exact guide id (tvg-id, confidence 1.0), tuner guide number (HDHomeRun sources, 0.99), callsign (0.96), exact normalised name (0.95), and fuzzy similarity (token Dice, trigram Dice and Jaro-Winkler). Mismatched numbers, countries and near-ties are penalised. A match at 0.80 or above is applied (`auto`). One from 0.50 to 0.80 waits as a suggestion (`review`). A `+1` channel matched to its base channel gets a +60 min shift automatically. Manual matches live in `channels.custom` (`epgSourceId`, `epgChannelId`, `epgNone`, `epgOffsetHours`), so they survive refreshes.

**Time shift.** `offsetHours` (−24…24, quarter-hour steps) per channel is served from shifted programme copies, so the guide, now/next, search and the DVR all see shifted times. For XMLTV guides with the wrong time zone, set `config.timezone` (an IANA zone or `+01:00`): the file's offsets are ignored and its times are read as wall-clock times in that zone.

**Quality report.** `EpgSource.report` gives `channels`, `programmes`, `matchedChannels` (channels using this guide), `daysAhead`, `lastDurationMs` and `warnings` (e.g. one URL of a multi-URL guide failed). Failures are in `lastError`.

**Big guides.** Guides with more than 3000 channels store programmes only for channels that are matched or suggested. A manual match to another channel of such a guide triggers a refresh.

## Commercial and preview markers

`Marker.type` can also be `preview` ("next time on" scenes) or `commercial` (ad breaks). Players show "Skip ad break" or "Skip preview". When auto-skip is on, intros, recaps and ad breaks are skipped automatically.

- **Sidecar EDL:** a Kodi/MythTV/comskip `.edl` file next to any video (same base name) is imported on every scan. Each line is `start end action`, in seconds. Actions `0` (cut) and `3` (commercial) become `commercial` markers.
- **DVR:** with `settings.dvr.commercialDetection` on, finished recordings are passed to comskip (the `VIBE_COMSKIP` environment variable, default `comskip` on PATH; `dvr.comskipPath` is no longer used). If `dvr.comskipIni` is not set, Vibe supplies an EDL-only ini. The resulting `.edl` is imported straight away and deleted along with the recording.

## IPTV multiview

`POST /livetv/channels/:id/play` with `{"multiview": true}` starts a multiview tile. Normally a new playback on a device replaces that device's previous one. Multiview tiles from the same device run side by side instead, up to 4 (the oldest is stopped beyond that). Any normal playback on the device still replaces them all. Each tile counts toward the user's `maxStreams`. It uses a provider connection only when nobody else is already watching that channel, because tuners are shared. Catch-up streams cannot be multiview tiles.

The web app's multiview is at `/watch/multiview?ch=<id>,<id>,…`. Click a tile (or press 1–4 or Tab) to move the sound to it, double-click a tile to open it in the full player, and press F for full screen.

## ReplayGain / loudness levelling

Music tracks carry `replayGain: { trackGainDb, trackPeak, albumGainDb, albumPeak }` when the file has `REPLAYGAIN_*` tags. Opus `R128_*_GAIN` tags are converted to the ReplayGain −18 LUFS reference. The OpenSubsonic `replayGain` field on songs carries the same values, so Symfonium, Feishin and similar apps can level volume. Each user picks a mode with the `replayGain` preference (`off`, `track`, `album`, or `auto`, the default, which uses album gain when playing an album in order and track gain otherwise). Tags are read on scan; run a full refresh to pick them up for files that were already scanned.

## Cinema mode (trailers and pre-rolls)

`GET /items/:id/intros` returns the videos to play before a movie: up to `settings.cinema.trailers` local trailers for *other* movies (unwatched ones only, when `unwatchedOnly` is set), then one random clip from `cinema.prerollLibraryId`. It returns `[]` when cinema mode is off, when the item is not a movie, or when the user has turned off the `cinemaMode` preference. Results respect parental limits and library access. The web player chains intros as `/play/<intro>?then=<movie>&intros=<rest>`, and "Skip to movie" jumps straight to the feature.

## DJ mode

Vibe analyses every music track and can build and play continuous, beat-matched mixes.

**Analysis.** The scheduled task "Analyse music for DJ mode" runs every 6 hours. `POST /dj/analyze` (admin) runs it now, and `GET /dj/status` reports `{analyzed, total, running}`. `GET /items/:id/analysis` returns a `TrackAnalysis` and analyses the track on demand (about 0.5 s per track). Each track gets:

- tempo (`bpm`, with `bpmConfidence`) and a beat grid (`beatOffsetMs`)
- musical key and its Camelot code (`key`, `camelot`)
- `energy` (0–1) and `loudnessDb`
- cue-in/out (leading and trailing silence skipped)
- intro end and outro start
- `downbeatMs` (bar 1, beat 1) and `phrases`: the song's structure as `{startMs, endMs, type, bars, energy}` with
  `type` = `intro`, `verse`, `buildup`, `drop`, `breakdown` or `outro`, on 8/16/32-bar boundaries

Analysis is pure TypeScript DSP on PCM decoded by ffmpeg. Tempo comes from spectral-flux onsets, autocorrelation and a beat-grid fit across the whole track. Key comes from chroma matched against Krumhansl–Kessler profiles. Tracks without a steady beat get `bpm: null`.

**Optional beat model.** With *Beat detection* turned on (Server settings → AI DJ, `djAnalysis.beatModel`), the server downloads the Beat This! model (about 83 MB, SHA-256 pinned) and the native AI runtime. Background analysis runs then refine each track's grid with it: the tempo's metrical level (half / double time), the beat phase and the bar phase. They refine a capped batch of tracks per run, about 10 s per track on 4 CPU cores. On-demand analysis never waits for the model. `TrackAnalysis.beatSource` is `beat-this` when the grid came from the model, else `dsp`.

| Method | Path | Notes |
|---|---|---|
| GET | `/dj/beat-model` 🛡️ | `BeatModelStatus`: enabled, model and runtime download state, refined / analysed track counts, last error |
| POST | `/dj/beat-model/download` 🛡️ | start the model (and runtime) download; 400 while the setting is off |
| POST | `/dj/beat-model/cancel` 🛡️ | cancel the model download |
| DELETE | `/dj/beat-model` 🛡️ | delete the downloaded model |

Phrases (adapted from OpenDJ, MIT): per-beat low/mid/high energy from a 3-band waveform, the downbeat phase where
big energy changes line up, a multi-scale novelty curve between bars (a checkerboard kernel on the bar self-similarity)
with a prior for 16/8/4-bar lines, then sections labelled by relative energy, bass and slope (a full-energy section is
a drop, the quieter one after a drop a breakdown, a rising one before a drop a build). Sections longer than 32 bars are
split into 16-bar phrases.

**Cue points.** `TrackAnalysis.cues` `{ mixInMs, introEndMs, mixOutMs, endMs }` are the automix / DJ cues: where to
start the track, where its intro ends (the "post": vocals start, so a host may talk over the intro until then), where
to start mixing out, and where the audible part ends.

**Re-analysis is lazy.** When the algorithm changes (analysis version 3 added phrases, version 4 the beat-grid and key
fixes with cue points), existing analyses stay in use.
They are upgraded on demand (the track a mix continues from, the tracks a new mix picks — a few per request, one at a
time in the background — and `GET /items/:id/analysis`), and the scheduled task upgrades at most 150 per run (new or
changed files are never capped), so a library is never re-analysed all at once. `GET /dj/status` counts outdated
analyses as analysed.

**Mixes.** `POST /dj/mix` with a `DjMixRequest` returns a `DjMix`.

- **Seed:** `seedItemId` is a track, album, artist or playlist. Without one, the mix starts from a favourite or a highly rated track.
- **Filters:** `genres`, `libraryId`, `bpmMin`/`bpmMax`. Half and double time count, so 70 BPM matches 140.
- **Shape:** `curve` is `steady`, `build`, `peak`, `wave` or `chill`; `durationMin` sets the length.
- **Mixing rules:** `harmonic` (default true), `allowKeyShift` (default false — when true, allows ±1 or ±2 semitone harmonic key shifting on players that support independent pitch shifting), `artistGap` (default 3), `preferFavorites` (default true).
- **Transitions:** `transitions` is `auto` (default), `smooth`, `energetic` or `minimal`; `maxStretchPct` (default 6, 1–16) limits both the folded BPM gap and the actual playback-rate change. Mix mode filters by this limit within the requested style before sampling. Generated sets can finish early when no match remains. Explicitly ordered queues retain unmatched songs with a fade or cut.
- **Mix scoring:** key 30, rhythm 25, target energy 20, MFCC texture 15, style/embedding 10. Turning off harmonic matching redistributes its weight. Taste and set preferences are separate. The top 16 finalists are checked against actual overlap windows, filtering out unavoidable dual-vocal cuts whenever clean transitions exist.
- **Analysis v6:** optional `mixProfile` carries a gated mono loudness estimate (`lufs`) and two-second windows from time zero. Entries are `[low, mid, high, estimated vocal presence, swing, rms]` in percent (loudness-weighted band densities, `-1` for unknown swing with 8th- and 16th-note swing detection, and relative per-window RMS). Section labeling checks recurrence so cold-start drops are not mislabeled as intros. Competing leads or very different grooves favour another bar or a short cut. Existing analyses continue to work during background upgrades.
- **Continuous mode:** send `history` (ids already played or queued) plus `count` to get the next tracks. Tracks are never repeated, and the energy curve keeps moving.
- **DJ rules:** `rules` (`DjRules`) or `presetId`; default the active preset. The user's admin-enforced restrictions always apply on top (also to every continuous top-up). See **DJ rules** below.

Tracks are ordered by scoring each candidate on:

- key compatibility on the Camelot wheel (same key, ±1, relative major/minor, or a +2 "energy boost")
- tempo distance
- distance from the energy-curve target (by percentile within the library)
- genre overlap
- favourites and ratings

Every track after the first carries a `transition` describing how to mix into it:

- **When:** start the incoming track at `mixInMs` (its first downbeat — bar 1 of its intro phrase) when the outgoing track reaches `mixOutMs`: the start of its outro phrase when it has one (8–64 bars), else its last 32 (short tracks 16) bars on an 8-bar line, else a bar line. `phraseAligned`, `outPhrase` and `inPhrase` say which (e.g. outro → intro).
- **How long:** `crossfadeMs`, whole phrases of 4/8/16/32 bars for beat-matched blends, shaped by the outro/intro length and the preference.
- **Tempo:** play the incoming track at `tempoRatio` during the blend (within `maxStretchPct`, half/double time aware), key locked, then glide back to its own tempo (or stay, per player setting).
- **Style:** `blend` (beat-matched), `fade`, or `cut` for a clashing key and tempo. `keyMatch` and `bpmDelta` are included for display.
- **Effect:** `fx` is `bassSwap` (the lows change over at `swapAtMs`, a phrase line of the incoming track near the middle, while mids/highs crossfade), `filter` (high-pass sweeps the outgoing track out, low-pass opens the incoming one), `echo` (a 3/4-beat feedback echo of the outgoing track, its dry signal cut on a beat, the new track drops in; `beatMs` times it) or `none`. `reason` explains the pick. The chooser: beat-matched dance/hip-hop → bass swap; energy falling or a breakdown → filter fade; tempos too far apart or keys clashing → echo-out; acoustic or no steady beat → plain crossfade; `energetic` prefers swaps and echo-outs, `smooth` filter fades and longer blends, `minimal` plain short fades.

`GET /dj/transition-preview?from=<id>&to=<id>&transitions=auto&maxStretchPct=8` renders that transition with ffmpeg
(8 s of A, the transition, 10 s of B) as MP3, so it can be heard on any client. The graph uses complementary 2×
Butterworth low/high-pass splits with per-band volume automation for the bass swap, a stepped `highpass` sweep via
`asendcmd` for the filter fade and `aecho` taps for the echo-out. Tempo matching uses `rubberband` (pitch-preserving)
when the ffmpeg build has it, otherwise `atempo`, which also keeps the pitch (it is a WSOLA-style time-stretch, not a
resampler) and glides back to 1.0 with `asendcmd`. The `X-DJ-Transition` header reports style, effect and stretch filter.
Two previews render at once on the server; another answers 503 with `Retry-After`.
The server does not render whole mixes otherwise: the web and mobile apps mix on the device.

**Plan many transitions (lite automix).** `POST /dj/transitions` `DjTransitionsRequest { pairs: [{from, to}] (≤50),
transitions?, maxStretchPct? }` → `{ transitions: (DjTransition | null)[] }` in the same order: stored analyses only (no
on-demand analysis, no AI, no network); `null` when either id isn't a track the user may see; an unanalysed side gets a
plain fade.

**Order a source as a mix.** `POST /dj/order` `DjOrderRequest { itemIds? (≤5000; albums/artists/playlists expand),
source? { type: library|genre|artist|album|playlist|folder, id, path?, libraryId? }, limit? (≤500, default 100),
history?, startItemId?, harmonic?, curve?, rules?, presetId? }` → `DjOrderResponse { items, analyses, total, remaining }`:
each next track is the best by key, tempo, timbre and an energy arc, artists spread out; page with `history`. Local
only. DJ rules (and enforced restrictions) filter the candidates; `items: []` when nothing matches.

**DJ rules.** `DjRules { includeGenres, excludeGenres, includeArtists, excludeArtists (names any case, or ids),
sources (DjOrderSource[]), yearMin, yearMax, bpmMin, bpmMax, energyMin, energyMax (0–1; from the analysis, unanalysed
tracks are left out while set), cleanOnly (explicit tag/rating/"(Explicit)" title), minRating (user rating 0–10),
maxDurationSec }`. Presets live in `UserPreferences.djRules { activePresetId, presets: DjRulePreset[] }` (`PATCH
/auth/me`). `GET /dj/rules` → `DjRulesResponse { effective, enforced, presets, activePresetId }`. Admins enforce
restrictions per user with 🛡️ `GET`/`PUT /users/:id/dj-restrictions` (body/response `DjRules`, `{}` = none); they are
intersected with whatever the user asks (the user can narrow, never loosen) in `/dj/order`, `/dj/mix`, Your DJ and
continuous mixes.

The web app's DJ page (`/dj`) runs two decks on Web Audio. Each deck has a small mixer strip — a Linkwitz-Riley
200 Hz band split (bass swap), high/low-pass filters (filter fade) and a send into a shared beat-synced echo — and every
control is automated on the audio clock. Tempo matching keeps the key: the browser's pitch-preserving playback where
available (Chromium, Firefox, Safari), else Vibe's WSOLA AudioWorklet (adapted from OpenDJ): the deck plays at the
matched rate without pitch preservation and the worklet shifts the pitch back by 1/rate with a fixed 1024-frame latency
on both decks. Without either (very old TV browsers), tracks play at their own tempo. DJ settings: transition feel,
key-lock engine, largest tempo change (±8 % default) and "glide back over N bars" or "stay at the matched tempo". It
preloads the next track at its mix-in point and tops up non-stop mixes automatically. Phrase markers are drawn under
each deck. The phone and TV apps play the same plan on two expo-audio players; they have no EQ or delay, so each
effect is approximated with the two volumes on the same timing (bass swap = volume swap on the phrase line).

## AI DJ

The AI DJ is free by default and works offline. Admins can connect free or cheap AI services under **Server settings → AI DJ**.

- **Ask in plain words:** `POST /dj/mix {"prompt": "chilled 90s house for a Sunday morning"}`. The built-in parser understands:
  - genres, including synonyms (EDM, hip hop/rap, R&B, DnB…), matched against your library's genres
  - decades and years ("90s", "the eighties", "since 2015")
  - moods, mapped to energy curves (chill, party, workout, build-up, waves)
  - tempo ("fast", "124 bpm"), mix length, and "nothing over 5 minutes"
  - "like/start with \<artist, album or song\>"

  The response adds `summary`, `understoodBy` (`llm`/`rules`), `continuous` and the resolved `request`; reuse that request for continuous top-ups. If the filters match nothing, they are relaxed instead of failing.
- **Language model (optional):** configured once for every AI feature as the provider chain `ai.llmProviders` (**Admin → AI**); `ai.llm` / `aiDj.llm` mirror its first Ollama/OpenAI-compatible provider for older clients. Kinds include `ollama`, `openai` (any OpenAI-compatible API), `anthropic` and `gemini`:
  - **Self-hosted, free:** LM Studio, llama.cpp, LocalAI, vLLM.
  - **Hosted free tiers:** Groq, Google Gemini (`…/v1beta/openai`), OpenRouter `:free` models, Mistral, Cerebras.
  - **Very cheap hosted:** DeepSeek, OpenAI mini models.

  Model replies are validated (genres must exist in your library) and merged with the parser's results. `maxRequestsPerDay` (default 300) caps calls from all AI features together so free tiers stay free; `ai.features.dj = false` keeps the DJ on its built-in brain. Over the cap, the built-in DJ takes over silently. API keys are write-only: settings reads return `••••`.
- **The host:** `POST /dj/host {previousItemId?, nextItemId, position, prompt?, hour}` returns `{text, audioUrl, by}`. Text comes from varied templates or the model. The model is told to use only the facts it is given: title, artist, year, BPM, key, energy, your play count and favourite status.
- **Voice:** the TTS provider chain in `ai.ttsProviders` (Admin → AI; see **Provider chains** above). The legacy
  `aiDj.tts` (`device` / `piper` / `openai`) is migrated into it. With no voice, or when every voice fails, the browser,
  phone or TV speaks the text itself.

  Clips are cached as MP3 and served from `GET /dj/voice/:file`. Clients duck the music to about 30% while the host speaks.
- **Test the setup (admin):** `POST /dj/ai/test {kind: "llm"|"tts"}` → `{ok, reply, ms, usage}` for the language model, `{ok, audioUrl}` for the server voice.
- **Taste:** `POST /dj/feedback {itemId, kind: 'skip'|'love'}`. Skipped tracks and artists are played less for 60 days, and "love" also favourites the track.
- **Sounds-like:** analysis v2 adds a 26-number timbre fingerprint (MFCC 1–12 mean and deviation, spectral centroid and flatness). Mixes prefer tracks that sound like the previous one and the seed. `GET /dj/status` reports `ai: {enabled, llm, serverVoice, hostName, chattiness}`.

### Your DJ

A personal set from the listener's own library in themed segments. Sessions are in memory (6 h idle); 403 when the
AI DJ is switched off.

- `POST /dj/session` `{ rules?, presetId?, hour? }` → `DjSession { id, segment {id, kind, title, reason}, items, analyses,
  reasons (per item id), intro (DjBreak | null), note }`. Segment kinds: `on-repeat` (most played in 30 days),
  `throwbacks` (heavy plays long ago, not for 4+ months), `forgotten` (favourites / rated ≥8 not played lately),
  `rare` (deep cuts by artists you play, else rarely played), `recent` (added in 45 days), `genre`, `decade`, `mood`
  (time of day + analysed energy), `request`. 4–6 tracks per batch, ordered with the mix scoring.
- `POST /dj/session/:id/more { history }` → the next batch (a request segment continues up to 3 batches, otherwise the
  next segment). `POST /dj/session/:id/switch { history }` → always a different segment kind.
- `POST /dj/session/:id/request { text, history }` → `DjSession` (kind `request`), or `{ ok: false, message }` (HTTP 200)
  when nothing within the rules matches. Understood by the language-model chain, else the built-in parser.
- `GET /dj/session/suggestions?hour=H` → `{ chips: string[3] }` from history and the time of day.
- Anti-repeat: tracks the DJ handed out are not chosen again for `ai.djTrackCooldownDays` (relaxed only when a small
  library runs dry), artists the DJ served 3+ times in 3 h rest, tracks skipped twice in 60 days stay out.
- A playback of a track a session handed this user in the last 12 h is flagged `play_history.source = 'yourdj'`;
  such plays don't count for On repeat, throwbacks, play-count facts or stats-style lines.
- `UserPreferences.yourDj { commentary: 'off' | 'intros' | 'full' }` (default full).

### Radio Host

- `UserPreferences.radioHost` (`RadioHostPrefs { enabled (default false), chattiness: off|intros|light|chatty,
  categories { announce, facts, jokes, weather, time, stats }, voice }`).
- `POST /dj/break` `DjBreakRequest { mode: 'radio'|'yourdj', previousItemId?, nextItemId, sessionId?, tracksSinceBreak,
  msSinceBreak, introMs?, hour?, minute?, chattiness? }` → `{ break: DjBreak | null }`. Ask ~30 s before the transition;
  most calls return null. `DjBreak { id, kind: frontsell|backsell|link|full|segment-intro, text (captions), placement:
  over-intro|gap|over-outro, maxMs, audioUrl (null = device speech), durationMs, slots, by }`.
- Planner: a frontsell over the next intro fits min(10 s, introMs − 1 s) at ~3 words/s; without a usable intro it talks
  in the gap or over the outro; full breaks (≤40 s, gap) at most 1 (light) / 3 (chatty) an hour; time checks and weather
  near :00 / :30. Slots: announce, local facts (year, album, genre, date added, real play counts), online facts (opt-in),
  weather (opt-in), time, a curated clean joke pool, Your DJ segment intros. Nothing is repeated within a session; jokes
  (5 days), facts (3 days) and phrases (1 day) are remembered per listener.
- With a language model the talking points are rewritten in 1–2 sentences within the word budget, using only the
  facts given (replies with numbers that are not in the facts are rejected); otherwise templates with many variants.
  Speech comes from the TTS chain (cached clips at `GET /dj/voice/:file`), else `audioUrl: null`. Any failure is
  silent (templates, device voice or no talk). Clients duck the music about −12 dB while the host speaks.
- `GET /dj/status` → `ai` also reports `yourDj`, `radioHost`, `weather`, `onlineFacts`.

## Security dashboard (admin)

- `GET /admin/security[?refresh=1]` returns a `SecurityOverview`, cached for 15 s. It covers sign-in failures from Vibe's security log (24 h and 7 d, by reason, top IPs, targeted users, an hourly histogram and recent events), proxy stats from the Caddy JSON or Nginx combined access log (24 h), the HTTPS certificate (expiry, issuer, trust), CrowdSec active decisions and alerts, and fail2ban jails with their banned IPs. Any part that isn't configured is `null`.
- `GET/PUT /admin/security/settings` reads and writes `SecurityDashboardSettings`. Defaults come from the `VIBE_PROXY_KIND`, `VIBE_PROXY_LOG`, `VIBE_PUBLIC_HOST`, `VIBE_CROWDSEC_URL`, `VIBE_CROWDSEC_MACHINE_ID`, `VIBE_CROWDSEC_PASSWORD` and `VIBE_FAIL2BAN_SOCKET` environment variables. The CrowdSec password is write-only.
- `POST /admin/security/ban {ip, tool: 'crowdsec'|'fail2ban', jail?, duration?, reason?}` bans an IP or CIDR. Your own address is refused.
- `GET /admin/network` returns `NetworkStatus`: the saved `NetworkSettings` (mode `direct`|`proxy`|`builtin`, trusted proxies, built-in HTTPS domain/email/ports/staging/HSTS), any `VIBE_TRUSTED_PROXIES` override, how this request arrived (`you`), and the built-in Caddy status (binary, version, running, last error, recent log, certificate).
- `PUT /admin/network` saves a partial `NetworkSettings` (an administrator signed in on a device: an API key gets 403 `api_key_not_allowed`). Trusted-proxy changes apply immediately; choosing `builtin` validates the domain and starts Caddy (400 if no Caddy binary is found).
- `POST /admin/security/unban {ip, tool?, jail?}` unbans an address. Without `tool` it removes the address from CrowdSec and every fail2ban jail, and returns `removedFrom`.

## Help us decide (Movie Match, Roulette, Random marathon)

Every route needs a signed-in user; items are filtered with the viewer's (for Match: every member's) access rules. Types are in `shared/src/types.ts` ("Help us decide").

- **Roulette:** `GET /roulette/moods` → `RouletteMoodPreset[]`. `POST /roulette/spin` with `RouletteSpinRequest` (`kind: movie|series`, `libraryIds`, `genres`, `maxRuntimeMin`, `decade`, `minRating`, `unwatchedOnly`, `fromMyList`, `mood`, `weighted` (default true), `randomEpisode`, `excludeIds`, `seed`) → `{pick, episode, decoys[≤20], poolSize}`. For series, `episode` is next up when started, else S1E1, or random with `randomEpisode`.
- **Marathon:** `POST /marathon` (`CreateMarathonRequest`: roulette filters, optional `showId`, `stillWatching: {enabled, afterItems, afterMinutes}`) → `MarathonNextResponse {marathon, item, stillWatchingCheck}`. `POST /marathon/:id/next {finishedItemId?, skippedItemId?, itemsSinceInput?, msSinceInput?}` → the next pick (never repeats, never disliked; `item: null` when exhausted) and whether to ask "Are you still watching?" first. `GET /marathon/:id`, `DELETE /marathon/:id`. Marathons are private to the user, kept in memory for 12 h.
- **Movie Match:** `POST /match` (`CreateMatchRequest`: `kind: movies|shows|both`, `libraryIds`, `genres`, `maxRuntimeMin`, `unwatchedByAll` (default true), `rule: all|majority`) → `MatchSessionState` (with `code`). `POST /match/join {code}`, `GET /match/:id`, `GET /match/:id/deck?offset&limit` (limit 1–60, default 20) → `{cards, total, myVotes, next, offset}`: the cards at deck positions [offset asked, `next`) this member may open, in deck order. Positions never move during a session; a card taken out (no longer openable by a member, or out of reach of a joining profile) keeps its place and is not sent, so page from `next`. The returned `offset` is `next` less the cards sent (what the 1.0.28 / 1.0.29 apps page with). A vote on a card taken out is accepted and ignored, `POST /match/:id/vote {itemId, vote: yes|no|super}` → `{state, match}`, `POST /match/:id/extend`, `GET /match/:id/results`, `POST /match/:id/leave`, `POST /match/:id/end` (host), `POST /match/:id/play {itemId}` (a matched title → `remote.command playItem` to the device that started the session). Only members can read a session (403 otherwise).
- **WebSocket events:** `match.state {session}` on every change (joins, votes, members going on/offline), `match.found {sessionId, match}` to every member at once, `match.ended {sessionId, reason: host|expired}`.

## Bring your own sources (source plugins)
Only for users with `allowExternalSources` (admin-set in Users; never Kids profiles; admins always). `SystemInfo.externalSources`
says whether any source plugin is installed.
* `GET /sources/streams?itemId=` (or `?type=movie|episode&imdbId=&tmdbId=&season=&episode=&title=`) → `SourceStreamsResponse` +
  `autoPlayToken` (from the viewer's `sourceAutoplay`: `manual` / `first` / `regex` = first stream containing one of the
  `|`-separated words in `sourceAutoplayRegex`, plain text). Streams carry an opaque `token` bound to the user (6 h); URLs and
  headers never leave the server. Providers have 10 s; failures are listed in `errors`.
* `POST /sources/resolve { token, session? }` → `SourcePlay` (`url` = `/api/v1/sources/play/<token>`, mime type, https
  subtitles); runs the resolver plugin when the stream needs one (60 s; failures are 502 with the resolver's message), 409
  `no_resolver` when none can, 422 for HLS playlists (not supported through the proxy yet), 429 after 30 resolves per user in
  10 minutes. Always checks the home-network-only switch (403 `remote_not_allowed`) and the account's stream limit (429
  `stream_limit`). With `session: true` (players that keep a session alive, below) it also starts a play session (`sessionId`)
  that counts towards the stream limit and shows as now playing (history rows: `source = 'external'` with the title). Without
  it (older players, which never stop a session) no session is started: the previous behaviour.
* `POST /sources/heartbeat { token, positionMs, durationMs?, state: playing|paused|stopped, subtitleIndex? }` →
  `{ ok, sessionId }`, every ~15 s and when the player opens or comes back. Keeps the token's session alive, or registers a new
  one when it ended while the stream plays on (reaped while a tab was frozen, stopped by a remounted player…), and answers
  the id to use from now on. `sessionId: null`: none can be held right now (the account is at its stream limit: the stream that
  is already playing keeps being served, but no second session is created; or another playback holds this device); keep
  sending heartbeats. `state: "stopped"` ends the session; the proxy's byte requests then don't start a new one (a later
  heartbeat that plays does). After an administrator stopped the session, the token answers 403 `session_terminated` (here and
  on the proxy) until it is resolved again. `POST /playback/sessions/:sessionId/progress` with `sourceToken` does the same
  (`{ ok, sessionId }`; servers that don't know `sourceToken` answer `{ ok }` for the session in the path). The proxy's
  requests also keep the session alive and bring it back within the same rules. An idle session is reaped like a direct-play
  session (5 min, 30 min paused).
* `GET /sources/play/:token` (add `?token=` for `<video>`): the stream with Range support and the provider's headers. Remote URLs
  are SSRF-guarded (private / LAN addresses refused, also after redirects) unless the provider / resolver set `allowPrivateUrls`.
* `POST /sources/speedtest { token }` → `{ bytes, seconds, mbps }` (reads ≤8 MB or 10 s; 6 per user per 10 minutes).
  The play proxy only serves media content types (else `application/octet-stream`) with `Content-Security-Policy: sandbox`.
* `GET /sources/catalogs` → `SourceCatalogRow[]`; `libraryItemId` links titles the viewer can see in the library.

## App updates (sideloaded Android builds)
* `GET /apps/latest?flavor=phone|tv&channel=stable|beta` → `{ build: AppUpdateInfo | null }`: the newest release (stable, or with
  pre-releases) that carries `vibe-android-<flavor>-<version>.apk`, from the server's update repository
  (`MEDIAMAX_UPDATE_REPO`). Cached an hour per channel. The app compares `version` with its own and offers the download.
